"use server";

import { getRequestAdminI18n } from "@/lib/i18n/admin";
import type { AdminTranslations } from "@/lib/i18n/admin-shared";


import { REGISTRATION_STATUS } from "@/lib/labels";

import { revalidatePath } from "next/cache";

import { logAdminAction, requirePermission } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { makeErrors, fail, ok, type ActionResult } from "@/lib/actions/result";
import { cleanCriteria, type EligibilityCriteria } from "@/lib/football";
import { likeTerm, orSearchClause } from "@/lib/queries/search-term";
import { accountAvatarUrl, signAvatarUrls } from "@/lib/queries/profiles";
import { PROFESSIONAL_TYPE } from "@/lib/labels";
import type { RegistrationStatus, ScoutDayStatus } from "@/lib/labels";

/** Actions §12.3 — validation / moderation des Scout Days et des inscriptions. */

const REFRESH = () => revalidatePath("/[locale]/admin", "layout");

function getSTATUSMESSAGES(i18n: AdminTranslations): Record<ScoutDayStatus, string> {
  return {
  brouillon: i18n.t("Evenement repasse en brouillon."),
  en_attente_validation: i18n.t("Evenement remis en attente de validation."),
  publie: i18n.t("Evenement publie."),
  annule: i18n.t("Evenement annule."),
  cloture: i18n.t("Evenement cloture."),
};
}

/** Une coordonnee, ou `null` : un champ vide ne doit pas devenir `0`. */
const coordinate = (formData: FormData, key: string) => {
  const raw = formData.get(key);
  if (typeof raw !== "string" || !raw.trim()) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
};

const text = (formData: FormData, key: string) => {
  const value = formData.get(key);
  return typeof value === "string" && value.trim() ? value.trim() : null;
};

async function queueEventNotification(
  scoutDayId: string,
  title: string,
  body: string,
  createdBy: string,
) {
  const supabase = await createClient();
  const { error } = await supabase.from("admin_notification_campaigns").insert({
    title,
    body,
    target_type: "scout_day",
    target_value: scoutDayId,
    channels: ["in_app", "push"],
    status: "queued",
    created_by: createdBy,
  });
  if (error && error.code !== "42P01") console.error("queue scout day notification:", error.message);
}

/**
 * Une ecriture qui ne touche aucune ligne **reussit sans rien dire**.
 *
 * PostgREST n'echoue pas quand la RLS filtre la ligne visee : l'`update` porte
 * sur zero ligne, aucun trigger ne s'execute, et l'appelant recoit un succes.
 * C'est le piege deja paye sur `professional_documents` cote mobile, et il est
 * particulierement vicieux ici : le back-office annoncait « Scout Day valide et
 * publie » sans que le statut ait bouge, et l'evenement n'apparaissait jamais
 * chez les joueurs. `.select("id")` force PostgREST a renvoyer les lignes
 * touchees, donc a rendre le silence audible.
 */
const touched = (rows: { id: string }[] | null) => (rows?.length ?? 0) > 0;

/**
 * Construit `scout_days.eligibility_criteria` a partir du formulaire.
 *
 * Les cles sont **exactement** celles que lit le controle d'eligibilite du
 * §8.2 et que produit le formulaire de l'application mobile. Le back-office
 * ecrivait jusqu'ici `{ description: "<texte libre>" }` : lisible a l'ecran,
 * mais invisible du filtre — un Scout Day cree ici n'excluait donc personne,
 * quoi que l'administrateur ait saisi.
 *
 * `cleanCriteria()` retire les entrees vides : un `{"age_min": null}` se lit
 * comme « un critere existe ».
 */
function criteriaFrom(formData: FormData): EligibilityCriteria {
  const number = (key: string) => {
    const raw = text(formData, key);
    if (!raw) return undefined;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const list = (key: string) =>
    formData.getAll(key).map(String).map((value) => value.trim()).filter(Boolean);
  const country = text(formData, "country");
  const city = text(formData, "city");

  return cleanCriteria({
    age_min: number("age_min"),
    age_max: number("age_max"),
    positions: list("positions"),
    levels: list("levels"),
    countries: country ? [country] : undefined,
    cities: city ? [city] : undefined,
    free_agent_only: formData.get("free_agent_only") === "on",
    other: text(formData, "other") ?? undefined,
  });
}

/** Creation et modification complete d'un Scout Day. */
export async function saveScoutDay(formData: FormData): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  const admin = await requirePermission("events.manage");
  const supabase = await createClient();
  const id = text(formData, "id");
  const title = text(formData, "title");
  const eventDate = text(formData, "event_date");
  const location = text(formData, "location");
  const capacityRaw = text(formData, "capacity");
  const priceRaw = text(formData, "price_amount");
  const isPaid = formData.get("is_paid") === "on";

  if (!title || !eventDate || !location) {
    return fail(i18n.t("Titre, date et lieu sont obligatoires."));
  }
  const capacity = capacityRaw ? Number(capacityRaw) : null;
  const priceAmount = isPaid && priceRaw ? Number(priceRaw) : 0;
  if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1)) {
    return fail(i18n.t("La capacite doit etre un entier positif."));
  }
  if (!Number.isFinite(priceAmount) || priceAmount < 0) return fail(i18n.t("Le prix est invalide."));
  // `chk_scout_day_price` exige un montant strictement positif des que
  // l'evenement est payant : on le dit en francais plutot qu'en 23514.
  if (isPaid && priceAmount <= 0) {
    return fail(i18n.t("Un evenement payant demande un prix superieur a zero."));
  }

  const payload = {
    title,
    description: text(formData, "description"),
    event_date: eventDate,
    start_time: text(formData, "start_time"),
    end_time: text(formData, "end_time"),
    location,
    // Le point sur la carte va **par paire** : `chk_scout_day_coords` refuse
    // une latitude sans longitude. Vide des deux cotes = pas de point.
    location_address: text(formData, "location_address"),
    latitude: coordinate(formData, "latitude"),
    longitude: coordinate(formData, "longitude"),
    capacity,
    eligibility_criteria: criteriaFrom(formData),
    is_paid: isPaid,
    price_amount: priceAmount,
    price_currency: text(formData, "price_currency") ?? "TND",
    updated_at: new Date().toISOString(),
  };

  if (id) {
    const { data: previous } = await supabase
      .from("scout_days")
      .select("title, event_date, start_time, location")
      .eq("id", id)
      .maybeSingle();
    const { data: updated, error } = await supabase
      .from("scout_days")
      .update(payload)
      .eq("id", id)
      .select("id");
    if (error) return fail(makeErrors(i18n.locale).describeError(error));
    if (!touched(updated)) {
      return fail(i18n.t("Aucune ligne modifiee : l'evenement n'existe plus, ou le RLS ne vous laisse pas l'ecrire."));
    }
    await logAdminAction("update_scout_day", "scout_day", id, { previous, next: payload });
    if (
      previous &&
      (previous.event_date !== payload.event_date ||
        previous.start_time !== payload.start_time ||
        previous.location !== payload.location)
    ) {
      await queueEventNotification(
        id,
        `Modification du Scout Day : ${title}`,
        `La date, l'horaire ou le lieu de l'evenement a ete modifie. Consultez sa fiche.`,
        admin.userId,
      );
    }
    REFRESH();
    return ok(i18n.t("Scout Day mis a jour."));
  }

  // `scout_days.organizer_id` reference `professional_profiles(id)`, pas
  // `profiles(id)` : l'evenement est organise par un professionnel, que
  // l'administrateur designe. Poser `admin.userId` ici violait la cle
  // etrangere. On verifie la fiche avant l'insert pour renvoyer un message
  // clair plutot qu'un 23503.
  const organizerId = String(formData.get("organizer_id") ?? "").trim();
  if (!organizerId) return fail(i18n.t("Selectionnez le professionnel organisateur de l'evenement."));

  const { data: organizer } = await supabase
    .from("professional_profiles")
    .select("id")
    .eq("id", organizerId)
    .maybeSingle();
  if (!organizer) {
    return fail(
      i18n.t("Ce compte n'a pas de fiche professionnelle valide : il ne peut pas organiser un Scout Day."),
    );
  }

  const { data, error } = await supabase
    .from("scout_days")
    .insert({ ...payload, organizer_id: organizerId, status: "brouillon" })
    .select("id")
    .single();
  if (error) {
    // Le schema d'origine reserve la creation d'un Scout Day au professionnel
    // concerne (`organizer_id = auth.uid() and is_validated_professional()`) :
    // un administrateur n'etant ni l'un ni l'autre, l'insert est refuse tant
    // que la policy dediee n'est pas deployee. On nomme la migration au lieu
    // de renvoyer un refus RLS opaque — meme convention que les ecrans mobiles.
    if (error.code === "42501") {
      return fail(
        i18n.t("Creation refusee par le RLS Postgres : appliquez la migration 202608240002_admin_authoring_policies.sql, qui autorise l'administration a creer un Scout Day. Sans elle, seule la fiche du professionnel organisateur peut le faire."),
      );
    }
    return fail(makeErrors(i18n.locale).describeError(error));
  }
  await logAdminAction("create_scout_day", "scout_day", data.id, {
    ...payload,
    organizerId,
    createdByAdmin: admin.userId,
  });
  REFRESH();
  // ⚠️ L'avis a l'organisateur n'est PAS envoye d'ici : c'est le trigger
  // `trg_notify_scout_day_created_for_organizer` (migration mobile 0148) qui
  // le pose, parce qu'un administrateur ne peut pas ecrire une ligne de
  // `notifications` destinee a quelqu'un d'autre (RLS). Le message le dit
  // parce que c'est vrai depuis que 0148 est posee — s'il fallait revenir en
  // arriere sur la migration, cette phrase redeviendrait un mensonge.
  return ok(i18n.t("Scout Day cree en brouillon. L'organisateur en a ete informe."));
}

/**
 * Changement de statut generique (annuler, cloturer, depublier, remettre en
 * relecture).
 *
 * La publication passe par `events.validate` et non `events.manage` : depuis
 * la migration 0040, seul un super administrateur peut amener un Scout Day a
 * `publie`, et `is_super_admin()` le refuserait de toute facon cote Postgres.
 * Demander la bonne permission ici evite d'aller chercher un 42501 pour
 * l'apprendre. Preferer `validateScoutDay()` pour une validation depuis la
 * file d'attente : elle trace le geste sous son propre nom dans le journal.
 */
export async function setScoutDayStatus(
  scoutDayId: string,
  status: ScoutDayStatus,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  const admin = await requirePermission(
    status === "publie" ? "events.validate" : "events.manage",
  );
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("scout_days")
    .update({ status })
    .eq("id", scoutDayId)
    .select("id");
  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!touched(data)) {
    return fail(i18n.t("Aucune ligne modifiee : l'evenement n'existe plus, ou le RLS ne vous laisse pas l'ecrire."));
  }

  await logAdminAction(`scout_day_${status}`, "scout_day", scoutDayId, { status });
  if (status === "annule") {
    await queueEventNotification(
      scoutDayId,
      "Scout Day annule",
      "L'evenement auquel vous etiez inscrit a ete annule. Consultez sa fiche pour les details.",
      admin.userId,
    );
  }
  REFRESH();
  return ok(getSTATUSMESSAGES(i18n)[status]);
}

/**
 * §8.1 — validation d'un Scout Day soumis par un professionnel.
 *
 * Le trigger `trg_enforce_scout_day_validation` (migration 0040) horodate la
 * validation et signe `validated_by` lui-meme : on ne pousse donc que le
 * statut. Il notifie aussi l'organisateur — inutile de doubler avec une
 * campagne, qui viserait les inscrits et non l'organisateur.
 */
export async function validateScoutDay(scoutDayId: string): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("events.validate");
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("scout_days")
    .update({ status: "publie" })
    .eq("id", scoutDayId)
    .select("id");
  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!touched(data)) {
    return fail(
      i18n.t("Aucune ligne modifiee : l'evenement n'existe plus, ou le RLS ne vous laisse pas l'ecrire. Rien n'a ete publie."),
    );
  }

  await logAdminAction("validate_scout_day", "scout_day", scoutDayId, { status: "publie" });
  REFRESH();
  return ok(i18n.t("Scout Day valide et publie."));
}

/**
 * Refus motive : l'evenement retourne en brouillon chez son organisateur avec
 * le motif, qu'il recevra en notification. Le motif est obligatoire cote base
 * (`validation_reason_required`) autant qu'ici — c'est la seule explication
 * que le professionnel obtiendra.
 */
export async function refuseScoutDay(
  scoutDayId: string,
  reason: string,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("events.validate");
  const motif = reason.trim();
  if (!motif) return fail(i18n.t("Indiquez le motif du refus : l'organisateur le recevra tel quel."));

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("scout_days")
    .update({ status: "brouillon", validation_reason: motif })
    .eq("id", scoutDayId)
    .select("id");
  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!touched(data)) {
    return fail(i18n.t("Aucune ligne modifiee : l'evenement n'existe plus, ou le RLS ne vous laisse pas l'ecrire."));
  }

  await logAdminAction("refuse_scout_day", "scout_day", scoutDayId, { reason: motif });
  REFRESH();
  return ok(i18n.t("Evenement refuse : l'organisateur est prevenu du motif."));
}

/**
 * Suppression d'un evenement : le schema autorise bien un DELETE admin sur
 * `scout_days`, et les inscriptions partent en cascade. Irreversible, donc
 * reserve aux evenements indesirables plutot qu'aux annulations (pour
 * lesquelles le statut `annule` existe et previent les inscrits).
 */
export async function deleteScoutDay(scoutDayId: string): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("events.manage");
  const supabase = await createClient();

  // `.select("id")` : PostgREST ne signale pas une ligne filtree par le RLS —
  // la suppression touche zero ligne et repond « succes ». Sans ce controle,
  // l'ecran annoncait « Evenement supprime » sur un evenement toujours la.
  const { data, error } = await supabase.from("scout_days").delete().eq("id", scoutDayId).select("id");
  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!data?.length) {
    return fail(i18n.t("La suppression n'a pas ete appliquee : l'evenement n'existe plus, ou la base de donnees a refuse l'operation."));
  }

  await logAdminAction("delete_scout_day", "scout_day", scoutDayId);
  REFRESH();
  return ok(i18n.t("Evenement supprime."));
}

export async function setRegistrationStatus(
  registrationId: string,
  status: RegistrationStatus,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("events.manage");
  const supabase = await createClient();

  // ⚠️ `.select("id")` : PostgREST ne LÈVE PAS quand la RLS ecarte la ligne —
  // zero ligne touchee, reponse « succes », et l'ecran annoncait « Inscription :
  // present » sans que rien n'ait change. Premiere regle du depot, elle
  // manquait ici comme elle manquait dans `activatePaymentManually`.
  const { data: updated, error } = await supabase
    .from("scout_day_registrations")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", registrationId)
    .select("id");
  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!updated?.length) return fail(i18n.t("Cette inscription n'a pas pu etre modifiee."));

  await logAdminAction(`registration_${status}`, "scout_day_registration", registrationId, {
    status,
  });
  REFRESH();
  return ok(i18n.t("Inscription : {0}.", { "0": i18n.labels.label(REGISTRATION_STATUS, status) }));
}

/**
 * Une entree de la liste d'organisateurs. Meme forme que celle du choix de
 * compte (`AccountPicker`), qui l'affiche.
 */
export type ScoutDayOrganizerOption = {
  id: string;
  name: string;
  email: string | null;
  role: string;
  subtitle: string;
  /** Vignette signee, ou `null` si le compte n'a pas de photo. */
  photoUrl: string | null;
};

/**
 * Les colonnes ou la recherche d'organisateur cherche le terme tape.
 * ⚠️ Pas exportee : un module « use server » n'exporte que des fonctions
 * asynchrones, et un `export const` ici rend le fichier entier sans exports
 * (piege deja paye dans `email-template.ts`, garde par
 * `tests/server-actions.test.cjs`).
 */
const ORGANIZER_SEARCH_COLUMNS = ["contact_full_name", "organization_name"] as const;

/** Les colonnes lues sur chaque organisateur propose. */
const ORGANIZER_COLUMNS = "id, contact_full_name, organization_name, professional_type, photo_url";

type OrganizerRow = {
  id: string;
  contact_full_name: string | null;
  organization_name: string | null;
  professional_type: string | null;
  photo_url: string | null;
};

/** Taille d'une page de resultats. ⚠️ Doit valoir `ORGANIZER_PAGE_SIZE` du
 *  formulaire, qui s'en sert pour annoncer que la liste est coupee. */
const ORGANIZER_PAGE_SIZE = 12;

/**
 * Les organisateurs possibles, cherches au fil de la frappe.
 *
 * ⚠️⚠️ **Remplace une liste deroulante qui portait jusqu'a mille comptes.**
 * `fetchScoutDayOrganizers()` serialisait tout le repertoire professionnel
 * dans la page a chaque ouverture de l'ecran, pour un `<select>` qui ne se
 * parcourait pas — il fallait deviner l'ordre alphabetique et faire defiler.
 * Et sa limite de 1 000 etait **muette** : le mille-et-unieme professionnel
 * devenait simplement impossible a designer, sans un mot a l'ecran. Meme
 * remede qu'a la diffusion de notifications, et meme composant.
 *
 * ⚠️ La recherche porte sur le **nom du contact** et le **nom de
 * l'organisation**, et sur rien d'autre : `professional_profiles` n'a pas de
 * colonne `email` (verifie sur la base, elle repond `42703`). L'invite du
 * champ le dit, sinon on cherche une adresse dans le vide.
 *
 * ⚠️ `status = 'valide'` reste le filtre : la cle etrangere
 * `scout_days.organizer_id` vise `professional_profiles(id)`, et la regle
 * metier veut un dossier actif. Depuis les migrations mobiles `0136`/`0137`,
 * « valide » veut dire « compte actif », pas « dossier controle ».
 */
export async function searchScoutDayOrganizers(query: string): Promise<ScoutDayOrganizerOption[]> {
  await requirePermission("events.manage");

  const term = query.trim();

  const i18n = await getRequestAdminI18n();
  const supabase = await createClient();

  // ⚠️ Un terme vide n'est PAS un refus : il rend la premiere page de
  // l'annuaire. Le panneau s'ouvre alors sur des noms a choisir plutot que
  // sur la consigne « tapez deux caracteres », qui oblige a toucher deux fois
  // pour ne rien voir.
  let byName = supabase
    .from("professional_profiles")
    .select(ORGANIZER_COLUMNS)
    .eq("status", "valide");
  if (term) byName = byName.or(orSearchClause(ORGANIZER_SEARCH_COLUMNS, term));

  // ⚠️⚠️ **L'ADRESSE N'EST PAS SUR `professional_profiles`** — sondee sur la
  // base, la colonne repond `42703`. Elle vit sur `profiles`, et les deux
  // tables partagent l'identifiant du compte. Chercher par e-mail demande
  // donc une seconde requete, pas une colonne de plus dans le `or(...)` : l'y
  // ajouter aurait rendu `42703` sur CHAQUE frappe, c'est-a-dire une
  // recherche qui ne rend plus rien du tout.
  const [named, byEmail] = await Promise.all([
    byName.order("contact_full_name").limit(ORGANIZER_PAGE_SIZE),
    term
      ? supabase
          .from("profiles")
          .select("id, email")
          .ilike("email", likeTerm(term))
          .limit(ORGANIZER_PAGE_SIZE)
      : Promise.resolve({ data: [] as { id: string; email: string | null }[] }),
  ]);

  const rows = [...((named.data ?? []) as OrganizerRow[])];
  const seen = new Set(rows.map((row) => row.id));
  // Les comptes trouves par leur adresse et pas deja par leur nom : une
  // requete de plus, et seulement s'il y en a.
  const missing = (byEmail.data ?? []).map((row) => row.id as string).filter((id) => !seen.has(id));
  if (missing.length) {
    const { data } = await supabase
      .from("professional_profiles")
      .select(ORGANIZER_COLUMNS)
      .eq("status", "valide")
      .in("id", missing)
      .limit(ORGANIZER_PAGE_SIZE);
    for (const row of (data ?? []) as OrganizerRow[]) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      rows.push(row);
    }
  }

  const page = rows.slice(0, ORGANIZER_PAGE_SIZE);
  if (!page.length) return [];

  // L'adresse de chaque ligne retenue : elle s'affiche, donc il faut aussi
  // celle des comptes trouves par leur nom. Une seule demande pour la page.
  const emails = new Map<string, string | null>(
    (byEmail.data ?? []).map((row) => [row.id as string, (row.email as string | null) ?? null]),
  );
  const unknown = page.map((row) => row.id).filter((id) => !emails.has(id));
  if (unknown.length) {
    const { data } = await supabase.from("profiles").select("id, email").in("id", unknown);
    for (const row of data ?? []) emails.set(row.id as string, (row.email as string | null) ?? null);
  }

  // ⚠️ Les vignettes sont SIGNEES, en une seule demande : `avatars` est prive
  // depuis la migration mobile `0051`, et l'URL publique stockee en base rend
  // 400 — une image vide, sans la moindre erreur.
  const signed = await signAvatarUrls(
    supabase,
    page.map((row) => row.photo_url),
  );

  return page.map((row) => {
    const organization = row.organization_name?.trim() || null;
    const type = row.professional_type
      ? i18n.labels.label(PROFESSIONAL_TYPE, row.professional_type)
      : null;
    return {
      id: row.id,
      name: row.contact_full_name?.trim() || organization || i18n.t("Professionnel"),
      email: emails.get(row.id) ?? null,
      role: "",
      // Ce qui distingue deux homonymes : pour qui ils travaillent, et a
      // quel titre.
      subtitle: [organization, type].filter(Boolean).join(" · "),
      photoUrl: (row.photo_url && signed.get(row.photo_url)) || accountAvatarUrl(null, row.photo_url),
    };
  });
}
