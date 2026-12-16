"use server";

import { getRequestAdminI18n } from "@/lib/i18n/admin";


import { PAYMENT_STATUS, SUBSCRIPTION_STATUS } from "@/lib/labels";

import { revalidatePath } from "next/cache";

import { logAdminAction, requirePermission } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isMissingRpc, makeErrors, fail, ok, type ActionResult } from "@/lib/actions/result";
import { addMonthsClamped, parsePremiumDuration } from "@/lib/premium-grant";
import type { PaymentStatus, SubscriptionStatus } from "@/lib/labels";

/** Actions §10.3 / §12.3 — suivi des paiements et des abonnements. */

const REFRESH = () => revalidatePath("/[locale]/admin", "layout");

/**
 * §10.3 — activation manuelle d'un paiement encaisse hors ligne (especes,
 * virement). Le statut dedie `active_manuellement` existe justement pour ne
 * pas confondre ces encaissements avec ceux du prestataire de paiement, et
 * les colonnes `manually_activated_by/at` gardent la trace de qui a valide.
 */
export async function activatePaymentManually(paymentId: string): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  const admin = await requirePermission("finance.manage");
  const supabase = await createClient();

  const now = new Date().toISOString();
  // ⚠️ `.select("id")` : PostgREST ne LÈVE PAS quand la RLS écarte la ligne
  // visée — la mise à jour touche zéro ligne et répond « succès ». Sans ce
  // retour, l'écran annonçait « Paiement activé » alors que rien n'avait
  // changé. C'est la première règle du dépôt, et elle manquait ici.
  const { data: updated, error } = await supabase
    .from("payments")
    .update({
      status: "active_manuellement",
      manually_activated_by: admin.userId,
      manually_activated_at: now,
      paid_at: now,
    })
    .eq("id", paymentId)
    .select("id");

  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!updated?.length) return fail(i18n.t("Ce paiement n'a pas pu etre active."));

  await logAdminAction("activate_payment_manually", "payment", paymentId);
  REFRESH();
  return ok(i18n.t("Paiement active manuellement."));
}

/**
 * §10.3 — l'administrateur enregistre l'encaissement d'une inscription qui
 * n'a encore AUCUNE ligne de paiement.
 *
 * ⚠️⚠️ PAR LA RPC, PAS PAR UN `insert` DANS `payments`. `record_scout_day_payment`
 * porte des gardes que l'écriture directe perdrait : elle refuse un événement
 * gratuit (une ligne de paiement y serait forcément une erreur de saisie qui
 * fausse le relevé), elle refuse une inscription déjà réglée, elle prend le
 * montant dans le TARIF de l'événement plutôt que d'une saisie — un montant
 * retapé divergerait du prix affiché au joueur — et elle pose
 * `active_manuellement`, le statut qui distingue un encaissement hors ligne
 * de celui d'un prestataire. L'application mobile appelle exactement la même
 * fonction depuis l'écran de l'organisateur : un seul comportement, deux
 * interfaces.
 *
 * ⚠️ La RPC autorise déjà l'administrateur en plus de l'organisateur
 * (`... or public.is_admin()`), donc aucune migration n'est nécessaire.
 */
export async function recordScoutDayPayment(registrationId: string): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("finance.manage");
  const supabase = await createClient();

  const { error } = await supabase.rpc("record_scout_day_payment", {
    p_registration_id: registrationId,
  });
  if (error) return fail(makeErrors(i18n.locale).describeError(error));

  await logAdminAction("record_scout_day_payment", "scout_day_registration", registrationId);
  REFRESH();
  return ok(i18n.t("Encaissement enregistre."));
}

/**
 * §10.3 — annuler un encaissement.
 *
 * ⚠️ La ligne n'est pas SUPPRIMÉE, elle passe à « rembourse » : un relevé
 * comptable ne se réécrit pas, il s'annule. La RPC permet ensuite de
 * réencaisser sans buter sur le garde « déjà réglée ».
 */
export async function cancelScoutDayPayment(paymentId: string): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("finance.manage");
  const supabase = await createClient();

  const { error } = await supabase.rpc("refund_scout_day_payment", {
    p_payment_id: paymentId,
  });
  if (error) return fail(makeErrors(i18n.locale).describeError(error));

  await logAdminAction("refund_scout_day_payment", "payment", paymentId);
  REFRESH();
  return ok(i18n.t("Encaissement annule."));
}

export async function setPaymentStatus(
  paymentId: string,
  status: PaymentStatus,
  reason?: string,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("finance.manage");
  const supabase = await createClient();

  // ⚠️ `.select("id")` comme pour l'activation manuelle ci-dessus : PostgREST
  // ne leve pas quand la RLS ecarte la ligne visee — zero ligne touchee, et la
  // reponse est un succes. L'ecran annoncait un encaissement que la base
  // n'avait pas enregistre, sur le seul ecran ou un chiffre engage de l'argent.
  const { data: updated, error } = await supabase
    .from("payments")
    .update({
      status,
      // `paid_at` est ce que lit la vue des revenus : il ne doit etre pose que
      // pour un encaissement effectif.
      paid_at: status === "reussi" ? new Date().toISOString() : null,
    })
    .eq("id", paymentId)
    .select("id");

  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!updated?.length) {
    return fail(i18n.t("Aucune ligne modifiee : le statut du paiement n'a pas ete enregistre."));
  }

  await logAdminAction(`payment_${status}`, "payment", paymentId, {
    status,
    reason: reason?.trim() || null,
  });
  REFRESH();
  return ok(i18n.t("Paiement : {0}.", { "0": i18n.labels.label(PAYMENT_STATUS, status) }));
}

export async function setSubscriptionStatus(
  subscriptionId: string,
  status: SubscriptionStatus,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("finance.manage");
  const supabase = await createClient();

  const { data: updated, error } = await supabase
    .from("subscriptions")
    .update({
      status,
      cancelled_at: status === "annulee" ? new Date().toISOString() : null,
    })
    .eq("id", subscriptionId)
    .select("id");

  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!updated?.length) {
    return fail(i18n.t("Aucune ligne modifiee : le statut de l'abonnement n'a pas ete enregistre."));
  }

  await logAdminAction(`subscription_${status}`, "subscription", subscriptionId, { status });
  REFRESH();
  return ok(i18n.t("Abonnement : {0}.", { "0": i18n.labels.label(SUBSCRIPTION_STATUS, status) }));
}

/* ------------------------------------------------------------ Premium offert */

/**
 * §10.2 — l'administration accorde une offre a un compte, pour une duree
 * choisie ou **sans date de fin**.
 *
 * Le back-office ne savait jusqu'ici que REAGIR a un abonnement deja la
 * (« Activer », « Annuler »). Un compte sans ligne dans `subscriptions` —
 * l'immense majorite — ne pouvait pas se voir offrir Premium autrement qu'en
 * ecrivant la ligne a la main dans l'editeur SQL de Supabase.
 *
 * ⚠️⚠️ PAR LA RPC QUAND ELLE EXISTE, ET C'EST L'ATOMICITE QUI EST EN JEU.
 * `uq_one_active_subscription_per_profile` interdit deux abonnements actifs
 * pour un meme compte : accorder Premium demande donc de clore l'abonnement
 * en cours PUIS d'inserer le nouveau. Depuis l'application ce sont deux
 * requetes HTTP distinctes — si la seconde echoue, le compte se retrouve avec
 * l'ancien abonnement annule et aucun nouveau, c'est-a-dire qu'un geste cense
 * OFFRIR un acces vient de le RETIRER. Dans la fonction, les deux temps sont
 * une seule transaction.
 *
 * ⚠️ AUCUNE LIGNE DE PAIEMENT N'EST ECRITE. Un Premium offert n'a rien
 * encaisse ; en poser une ferait entrer dans le releve un montant jamais
 * percu, et les revenus du tableau de bord cesseraient d'etre ce que la
 * plateforme a encaisse. La trace du geste vit dans l'abonnement lui-meme et
 * dans `logAdminAction()`.
 */
export async function grantPremium(
  profileId: string,
  formData: FormData,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("finance.manage");
  const supabase = await createClient();
  const errors = makeErrors(i18n.locale);

  const planId = String(formData.get("plan_id") ?? "").trim();
  if (!planId) return fail(i18n.t("Choisissez l'offre a accorder."));

  const duration = parsePremiumDuration(formData.get("duration"));
  // ⚠️ `null` ici veut dire « saisie invalide », pas « sans fin » : le second
  // est `{ months: null }`. Les confondre accorderait un acces perpetuel sur
  // un champ casse.
  if (!duration) return fail(i18n.t("Choisissez la duree de l'offre."));

  const { error } = await supabase.rpc("admin_grant_premium", {
    p_profile_id: profileId,
    p_plan_id: planId,
    p_months: duration.months,
  });

  if (error) {
    if (!isMissingRpc(error)) return fail(errors.describeError(error));
    // Degrade ouvert : la migration 202612160002 n'est pas passee. Le geste
    // reste possible, en deux temps et en le disant si le second echoue.
    const fallback = await grantPremiumWithoutRpc(supabase, profileId, planId, duration.months, i18n);
    if (!fallback.ok) return fallback;
  }

  await logAdminAction("grant_premium", "profile", profileId, {
    plan_id: planId,
    months: duration.months,
  });
  REFRESH();
  return ok(
    duration.months === null
      ? i18n.t("Offre accordee, sans date de fin.")
      : i18n.t("Offre accordee pour {0} mois.", { "0": duration.months }),
  );
}

/**
 * Le meme geste sans `admin_grant_premium()` : deux ecritures au lieu d'une
 * transaction.
 *
 * ⚠️ IL N'EST PAS ATOMIQUE, et c'est pour cela qu'il nomme precisement ce qui
 * a eu lieu quand la seconde ecriture echoue. Annoncer « l'offre n'a pas pu
 * etre accordee » apres avoir clos l'abonnement precedent laisserait
 * l'administrateur croire que rien n'a bouge, alors que le compte vient de
 * perdre son acces.
 */
async function grantPremiumWithoutRpc(
  supabase: Awaited<ReturnType<typeof createClient>>,
  profileId: string,
  planId: string,
  months: number | null,
  i18n: Awaited<ReturnType<typeof getRequestAdminI18n>>,
): Promise<ActionResult> {
  const errors = makeErrors(i18n.locale);

  // Les gardes de la fonction, redits ici : sans eux, une offre
  // professionnelle posee sur un joueur serait acceptee par la base — la cle
  // etrangere ne regarde pas le type de compte — et donnerait a ce joueur les
  // droits lus par `current_plan_features()`, dont l'acces a la base joueurs.
  const [profile, plan] = await Promise.all([
    supabase.from("profiles").select("role").eq("id", profileId).maybeSingle(),
    supabase
      .from("subscription_plans")
      .select("target_role, is_active")
      .eq("id", planId)
      .maybeSingle(),
  ]);
  if (profile.error) return fail(errors.describeError(profile.error));
  if (plan.error) return fail(errors.describeError(plan.error));
  if (!profile.data) return fail(i18n.t("Ce compte est introuvable."));
  if (!plan.data) return fail(i18n.t("Cette offre est introuvable."));
  if (plan.data.target_role !== profile.data.role) {
    return fail(i18n.t("Cette offre ne s'adresse pas a ce type de compte."));
  }
  if (!plan.data.is_active) return fail(i18n.t("Cette offre n'est plus proposee."));

  const now = new Date();
  const endsAt = months === null ? null : addMonthsClamped(now, months).toISOString();

  // Clore l'abonnement en cours : l'index unique partiel n'en tolere qu'un
  // seul actif. ⚠️ EXCEPTION ASSUMEE A LA REGLE `.select("id")` : zero ligne
  // touchee est ici le cas NORMAL — un compte sans abonnement — donc seule
  // l'erreur est un echec. C'est l'insertion qui suit qui est verifiee.
  const closed = await supabase
    .from("subscriptions")
    .update({ status: "annulee", cancelled_at: now.toISOString() })
    .eq("profile_id", profileId)
    .eq("status", "active")
    .select("id");
  if (closed.error) return fail(errors.describeError(closed.error));

  const created = await supabase
    .from("subscriptions")
    .insert({
      profile_id: profileId,
      plan_id: planId,
      status: "active",
      starts_at: now.toISOString(),
      ends_at: endsAt,
      // Un abonnement offert ne se renouvelle pas tout seul : a `ends_at`,
      // il s'arrete.
      auto_renew: false,
    })
    .select("id");

  const lost = closed.data?.length
    ? i18n.t(" L'abonnement precedent a ete clos : ce compte n'a plus d'offre active.")
    : "";
  if (created.error) return fail(errors.describeError(created.error) + lost);
  if (!created.data?.length) {
    return fail(i18n.t("Aucune ligne creee : l'offre n'a pas ete accordee.") + lost);
  }

  return ok("");
}
