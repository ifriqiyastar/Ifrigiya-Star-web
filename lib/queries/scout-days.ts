import { cache } from "react";

import { orLikeTerm } from "./search-term";
import { createClient } from "@/lib/supabase/server";

/** Identifiant impossible : rend un `in (…)` vide acceptable par PostgREST. */
const EMPTY_UUID = "00000000-0000-0000-0000-000000000000";

/**
 * Huit lignes par page (demande client) : les files du back-office se lisent
 * surtout sur telephone, ou chaque ligne est une rangee compacte de deux
 * lignes de texte — vingt d'entre elles faisaient une page qu'on ne parcourt
 * plus, on la fait defiler.
 */
export const SCOUT_DAYS_PAGE_SIZE = 8;

/**
 * La liste filtree des Scout Days, avec ses inscriptions et ses dates de
 * soumission.
 *
 * ⚠️ `cache()` (React), **et des arguments primitifs**. Deux frontieres de
 * l'ecran la lisent — le bandeau de chiffres et le tableau — et sans memo par
 * requete, les decouper aurait double la lecture. La memoisation de React
 * compare les arguments par identite : un objet `{ q, statut… }` construit a
 * chaque appel ne serait jamais reconnu, d'ou ces quatre parametres poses a
 * plat.
 */
export const fetchScoutDayList = cache(async function fetchScoutDayList(
  q: string | undefined,
  statut: string | undefined,
  paye: string | undefined,
  page: number,
) {
  const supabase = await createClient();

  let query = supabase
    .from("scout_days")
    .select(
      // Volontairement sans les colonnes de la migration 0040 : le tableau ne
      // les affiche pas, et les demander ferait echouer toute la liste en
      // 42703 tant que 0040 n'est pas appliquee. La file d'attente de
      // validation les lit dans sa propre requete, qui elle peut retourner
      // vide sans consequence.
      "id, organizer_id, title, description, event_date, start_time, location, capacity, is_paid, price_amount, price_currency, status, eligibility_criteria, created_at",
      { count: "exact" },
    )
    // Le dernier cree en tete, comme toutes les listes du back-office —
    // `created_at` et non `submitted_at`, qui viendrait de la migration 0040
    // et ferait echouer toute la liste la ou elle manque.
    .order("created_at", { ascending: false })
    .range((page - 1) * SCOUT_DAYS_PAGE_SIZE, page * SCOUT_DAYS_PAGE_SIZE - 1);

  if (statut) query = query.eq("status", statut);
  if (paye === "oui") query = query.eq("is_paid", true);
  if (paye === "non") query = query.eq("is_paid", false);
  // ⚠️ La recherche est DANS la requete. Elle filtrait en JavaScript les
  // lignes de la page deja decoupee : un evenement de la page 3 restait
  // introuvable, et `count` (pagination, pied du tableau) ignorait le filtre.
  if (q) {
    const term = orLikeTerm(q);
    query = query.or(`title.ilike.${term},location.ilike.${term}`);
  }

  const { data, error, count } = await query;
  const rows = data ?? [];
  const ids = rows.length ? rows.map((row) => row.id) : [EMPTY_UUID];

  const [{ data: registrations }, { data: submissions }] = await Promise.all([
    // Nombre d'inscrits par evenement : une seule requete, comptee en memoire.
    // PostgREST sait faire un count agrege, mais pas sans jointure imbriquee.
    supabase.from("scout_day_registrations").select("id, scout_day_id, status").in("scout_day_id", ids),
    // « Soumis le » lu A PART et pour les seules lignes affichees :
    // `submitted_at` vient de la migration 0040, et l'ajouter a la requete de
    // la liste la ferait echouer en entier en `42703` sur un projet ou elle
    // manque. Isolee, une erreur ne coute que la colonne, affichee « — ».
    supabase.from("scout_days").select("id, submitted_at").in("id", ids),
  ]);

  const countByEvent = new Map<string, { total: number; confirmed: number }>();
  for (const registration of registrations ?? []) {
    const current = countByEvent.get(registration.scout_day_id) ?? { total: 0, confirmed: 0 };
    current.total += 1;
    if (["confirme", "present"].includes(registration.status)) current.confirmed += 1;
    countByEvent.set(registration.scout_day_id, current);
  }

  return {
    rows,
    error,
    count: count ?? 0,
    countByEvent,
    totalRegistrations: (registrations ?? []).length,
    submittedAtById: new Map(
      (submissions ?? []).map((row) => [row.id as string, row.submitted_at as string | null]),
    ),
  };
});

/**
 * Les evenements qui attendent une validation — independants des filtres de
 * la liste, comme le calendrier. Le dernier soumis en tete.
 *
 * ⚠️ `cache()` (React) : la pastille de la tete de page, le bandeau de
 * chiffres et le panneau lui-meme la lisent, chacun sous sa frontiere.
 */
export const fetchPendingScoutDays = cache(async function fetchPendingScoutDays() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("scout_days")
    .select(
      "id, organizer_id, title, event_date, start_time, location, capacity, is_paid, price_amount, price_currency, submitted_at",
    )
    .eq("status", "en_attente_validation")
    .order("submitted_at", { ascending: false, nullsFirst: false })
    .limit(50);
  return data ?? [];
});

/**
 * Les evenements du mois affiche par le calendrier, filtres de la liste
 * exclus : c'est une vue d'ensemble, pas un reflet du tableau.
 */
export const fetchScoutDayMonth = cache(async function fetchScoutDayMonth(
  monthStart: string,
  monthEnd: string,
) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("scout_days")
    .select("id, title, event_date, start_time, location, status")
    .gte("event_date", monthStart)
    .lte("event_date", monthEnd)
    .order("event_date");
  return data ?? [];
});

/**
 * Y a-t-il seulement un professionnel capable de porter un evenement ?
 *
 * ⚠️⚠️ **Un COMPTE, pas la liste.** Cette fonction rendait jusqu'a mille
 * lignes de `professional_profiles`, serialisees dans la page a chaque
 * ouverture de l'ecran Scout Days, pour alimenter un `<select>` natif. Le
 * choix se fait desormais par recherche cote serveur
 * (`searchScoutDayOrganizers()`), et la page n'a plus besoin que de savoir
 * s'il faut afficher le formulaire ou l'explication « aucun professionnel
 * valide ».
 *
 * `head: true` ne transfere aucune ligne : seul l'en-tete `Content-Range`
 * revient.
 */
export const countScoutDayOrganizers = cache(async function countScoutDayOrganizers() {
  const supabase = await createClient();
  const { count } = await supabase
    .from("professional_profiles")
    .select("id", { count: "exact", head: true })
    .eq("status", "valide");
  return count ?? 0;
});
