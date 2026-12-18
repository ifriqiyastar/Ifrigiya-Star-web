import { cache } from "react";

import { fetchProfilesByIds, searchProfileIds } from "./profiles";
import { EMPTY_ID } from "./validations-shared";
import { createClient } from "@/lib/supabase/server";

/**
 * Une ligne du registre. Les six axes de la migration mobile 0091 — et les
 * quatre d'avant — sont lus par `AxisScores` sous leurs noms de colonnes :
 * d'ou l'index, qui les laisse passer sans les enumerer ici.
 */
export type EvaluationRow = {
  id: string;
  registration_id: string;
  evaluator_id: string;
  overall_score: number | null;
  comment: string | null;
  visible_to_player: boolean;
  created_at: string;
  [column: string]: unknown;
};

/** Huit lignes par page, comme les autres files du back-office. */
export const EVALUATIONS_PAGE_SIZE = 8;

export type EvaluationFilters = {
  /** Nom ou e-mail du joueur evalue. */
  q?: string;
  /** Identifiant du Scout Day. */
  evenement?: string;
  /** `publie` / `prive` — l'etat de diffusion du rapport. */
  visibilite?: string;
};

/** Les filtres de l'URL, pour l'ecran comme pour son export. */
export function evaluationFilters(
  read: (key: string) => string | null | undefined,
): EvaluationFilters {
  const str = (key: string) => read(key)?.trim() || undefined;
  return { q: str("q"), evenement: str("evenement"), visibilite: str("visibilite") };
}

/** Les parametres d'URL que l'export reprend. */
export function evaluationExportQuery(filters: EvaluationFilters) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) query.set(key, value);
  }
  return query;
}

/**
 * Les inscriptions visees par les filtres, ou `null` quand aucun filtre ne
 * porte sur elles.
 *
 * ⚠️ `scout_evaluations` NE CONNAIT NI LE JOUEUR NI L'EVENEMENT : elle ne
 * porte qu'un `registration_id`. Chercher un nom demande donc de resoudre
 * d'abord les comptes, puis leurs inscriptions, et de filtrer sur
 * `registration_id in (…)` — **dans la requete**, jamais sur la page deja
 * paginee, sinon `count` ignorerait le filtre et un rapport de la page 3
 * resterait introuvable. Meme mecanique que les paiements
 * (`lib/queries/payments.ts`), pour la meme raison.
 */
async function registrationsFor(filters: EvaluationFilters): Promise<string[] | null> {
  if (!filters.q && !filters.evenement) return null;
  const supabase = await createClient();

  let query = supabase.from("scout_day_registrations").select("id").limit(2000);
  if (filters.evenement) query = query.eq("scout_day_id", filters.evenement);
  if (filters.q) {
    const players = await searchProfileIds(filters.q);
    query = query.in("player_id", players.length ? players : [EMPTY_ID]);
  }

  const { data } = await query;
  return (data ?? []).map((row) => row.id as string);
}

/**
 * Le registre des evaluations, filtre et pagine.
 *
 * ⚠️ `cache()` (React), **arguments primitifs** : l'ecran le lit depuis deux
 * frontieres (le compteur du panneau et le tableau), et la memoisation de
 * React compare par identite — un objet de filtres reconstruit a chaque
 * appel ne serait jamais reconnu.
 */
export const fetchEvaluationList = cache(async function fetchEvaluationList(
  q: string | undefined,
  evenement: string | undefined,
  visibilite: string | undefined,
  page: number,
  pageSize: number = EVALUATIONS_PAGE_SIZE,
) {
  const supabase = await createClient();
  const registrationIds = await registrationsFor({ q, evenement });

  let query = supabase
    .from("scout_evaluations")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false })
    .range((page - 1) * pageSize, page * pageSize - 1);

  if (registrationIds) {
    query = query.in("registration_id", registrationIds.length ? registrationIds : [EMPTY_ID]);
  }
  if (visibilite === "publie") query = query.eq("visible_to_player", true);
  if (visibilite === "prive") query = query.eq("visible_to_player", false);

  const { data, error, count } = await query;
  const rows = (data ?? []) as unknown as EvaluationRow[];

  // Les identites de la page, et rien de plus : l'ecran lisait jusqu'a mille
  // inscrits pour en nommer huit.
  const [{ data: registrations }, { data: evaluators }] = await Promise.all([
    supabase
      .from("scout_day_registrations")
      .select("id, player_id, scout_day_id")
      .in("id", rows.length ? rows.map((row) => String(row.registration_id ?? "")) : [EMPTY_ID]),
    supabase
      .from("professional_profiles")
      .select("id, contact_full_name, organization_name, professional_type")
      .in("id", rows.length ? rows.map((row) => String(row.evaluator_id ?? "")) : [EMPTY_ID]),
  ]);

  const registrationById = new Map((registrations ?? []).map((row) => [row.id as string, row]));
  const scoutDayIds = [
    ...new Set((registrations ?? []).map((row) => row.scout_day_id as string).filter(Boolean)),
  ];
  const [{ data: scoutDays }, players] = await Promise.all([
    supabase
      .from("scout_days")
      .select("id, title")
      .in("id", scoutDayIds.length ? scoutDayIds : [EMPTY_ID]),
    fetchProfilesByIds(
      (registrations ?? []).map((row) => row.player_id as string),
      { signAvatars: true },
    ),
  ]);

  return {
    rows,
    error,
    count: count ?? 0,
    registrationById,
    titleById: new Map((scoutDays ?? []).map((row) => [row.id as string, row.title as string])),
    evaluatorById: new Map((evaluators ?? []).map((row) => [row.id as string, row])),
    players,
  };
});

/** Les deux compteurs des tuiles : total et rapports publies. */
export const fetchEvaluationStats = cache(async function fetchEvaluationStats() {
  const supabase = await createClient();
  const [{ count: total }, { count: published }] = await Promise.all([
    supabase.from("scout_evaluations").select("id", { count: "exact", head: true }),
    supabase
      .from("scout_evaluations")
      .select("id", { count: "exact", head: true })
      .eq("visible_to_player", true),
  ]);
  return { total: total ?? 0, published: published ?? 0 };
});

/**
 * Les Scout Days proposes au filtre « Evenement », les plus recents d'abord.
 *
 * ⚠️ `cache()` : la barre de filtres et le formulaire de saisie la lisent
 * tous les deux, chacun sous sa frontiere.
 */
export const fetchEvaluationScoutDays = cache(async function fetchEvaluationScoutDays() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("scout_days")
    .select("id, title, event_date")
    .order("event_date", { ascending: false })
    .limit(200);
  return data ?? [];
});

/** Ce que le formulaire de saisie propose : inscriptions, evenements, signataires. */
export const fetchEvaluationFormOptions = cache(async function fetchEvaluationFormOptions() {
  const supabase = await createClient();
  const [{ data: registrations }, scoutDays, { data: evaluators }] = await Promise.all([
    supabase.from("scout_day_registrations").select("id, player_id, scout_day_id").limit(1000),
    fetchEvaluationScoutDays(),
    // Seuls les comptes professionnels valides peuvent signer un rapport.
    supabase
      .from("professional_profiles")
      .select("id, contact_full_name, organization_name, professional_type")
      .eq("status", "valide")
      .order("contact_full_name")
      .limit(1000),
  ]);

  const playerIds = [
    ...new Set((registrations ?? []).map((row) => row.player_id as string).filter(Boolean)),
  ];
  // La liste du formulaire n'a besoin que de noms : pas de vignettes a signer.
  const { data: profiles } = playerIds.length
    ? await supabase.from("profiles").select("id, full_name, email").in("id", playerIds)
    : { data: [] as { id: string; full_name: string | null; email: string | null }[] };

  return {
    registrations: registrations ?? [],
    scoutDays,
    evaluators: evaluators ?? [],
    playerNameById: new Map(
      (profiles ?? []).map((row) => [row.id, row.full_name || row.email || null]),
    ),
  };
});
