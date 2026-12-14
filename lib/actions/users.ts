"use server";

import { getRequestAdminDict, getRequestAdminI18n } from "@/lib/i18n/admin";
import type { AdminTranslations } from "@/lib/i18n/admin-shared";


import { ACCOUNT_STATUS, IDENTITY_STATUS } from "@/lib/labels";

import { revalidatePath } from "next/cache";

import { isSuperAdmin, logAdminAction, requirePermission } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { requestPasswordReset } from "@/lib/password-reset";
import {
  makeErrors,
  isMissingRpc,
  fail,
  ok,
  type ActionResult,
  type DbError,
} from "@/lib/actions/result";
import type {
  DocumentStatus,
  IdentityVerificationStatus,
  PlayerProfileStatus,
} from "@/lib/labels";

/**
 * Actions §12.1 — validations de comptes et cycle de vie.
 *
 * Chaque action refait un controle de permission : une Server Action est joignable par
 * un POST direct sans passer par l'interface. Le RLS Postgres reste la
 * derniere barriere (`public.is_admin()`), mais on ne s'y repose pas seul.
 * Toute action est ensuite tracee dans `admin_audit_log`.
 */

const REFRESH = () => revalidatePath("/[locale]/admin", "layout");

/**
 * Pose le statut metier d'un ou plusieurs comptes, joueurs comme
 * professionnels.
 *
 * ⚠️ Pourquoi une RPC et non un `update` : la migration mobile 0050 a revoque
 * `update` sur `player_profiles` / `professional_profiles` au role
 * `authenticated`, puis re-accorde colonne par colonne en laissant dehors
 * `status`, `status_reason`, `status_updated_by`, `status_updated_at` — sans
 * quoi un joueur se validait lui-meme et la revue du §6.1 devenait
 * decorative. Mais un privilege de colonne ne regarde que le **role
 * Postgres** : la session d'un administrateur est une session `authenticated`
 * comme une autre, donc refusee elle aussi, avec un
 * « 42501 permission denied for table player_profiles » qui ressemble a un
 * refus RLS sans en etre un. Remede de 0042 et 0044 : une fonction
 * `security definer`, ici `admin_set_profile_status()`
 * (202610050001_admin_profile_status.sql, ce depot).
 *
 * ⚠️ Et pas `service_role` : il rend `auth.uid()` nul, donc
 * `status_updated_by` resterait vide et la decision serait intracable — c'est
 * l'objection que 0042 opposait deja a la moderation par cle de service.
 *
 * Le repli sur l'ecriture directe sert les installations ou la fonction
 * n'existe pas : sans la migration 0050 ces colonnes sont encore ecrivables,
 * et refuser le geste leur ferait perdre ce qu'elles savaient faire.
 *
 * Rend les identifiants **reellement** modifies : PostgREST ne signale pas une
 * mise a jour qui n'a touche aucune ligne, et l'ecran annoncerait « profil
 * valide » sans que rien n'ait change.
 */
async function writeProfileStatus(
  profileIds: string[],
  status: PlayerProfileStatus,
  options: {
    reason?: string | null;
    /** Validation groupee : ne toucher que ce qui attend encore. */
    onlyPending?: boolean;
    /** Table visee par le repli seul — la RPC la deduit de `profiles.role`. */
    fallbackTable: "player_profiles" | "professional_profiles";
    adminId: string;
  },
): Promise<{ ids: string[]; error: null } | { ids: null; error: DbError }> {
  const supabase = await createClient();
  const reason = options.reason?.trim() || null;

  const { data, error } = await supabase.rpc("admin_set_profile_status", {
    p_profile_ids: profileIds,
    p_status: status,
    p_reason: reason,
    p_only_pending: options.onlyPending ?? false,
  });
  if (!error) return { ids: (data as string[] | null) ?? [], error: null };
  if (!isMissingRpc(error)) return { ids: null, error };

  let query = supabase
    .from(options.fallbackTable)
    .update({
      status,
      status_reason: reason,
      status_updated_by: options.adminId,
      status_updated_at: new Date().toISOString(),
    })
    .in("id", profileIds);
  if (options.onlyPending) query = query.eq("status", "en_attente_validation");

  const { data: rows, error: updateError } = await query.select("id");
  if (updateError) return { ids: null, error: updateError };
  return { ids: (rows ?? []).map((row) => row.id as string), error: null };
}

/** §12.1 — validation / refus / suspension d'un profil joueur. */
export async function setPlayerStatus(
  playerId: string,
  status: PlayerProfileStatus,
  reason?: string,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  const admin = await requirePermission("verifications.review");

  const { ids, error } = await writeProfileStatus([playerId], status, {
    // `status_reason` porte le motif affiche au joueur ; on le vide quand on
    // valide, sinon un ancien motif de refus resterait colle au profil.
    reason: status === "valide" ? null : reason,
    fallbackTable: "player_profiles",
    adminId: admin.userId,
  });

  if (error) return fail(describeStatusError(i18n, error));
  if (!ids.length) {
    return fail(i18n.t("Le dossier n'a pas change d'etat : il n'existe plus, ou il a ete traite ailleurs."));
  }

  await logAdminAction(`player_status_${status}`, "player_profile", playerId, {
    status,
    reason: reason ?? null,
  });
  REFRESH();
  return ok(
    status === "valide"
      ? i18n.t("Profil joueur valide.")
      : i18n.t("Statut du profil joueur mis a jour : {0}.", { "0": i18n.labels.label(ACCOUNT_STATUS, status) }),
  );
}

/**
 * Consigner le consentement d'un representant legal (§4.2).
 *
 * ⚠️⚠️ CE GESTE A CESSE D'ETRE OBLIGATOIRE LE 2026-11-30 (migration mobile
 * 0135, decision client). Jusque-la, la base REFUSAIT de passer un compte de
 * mineur en « valide » sans consentement enregistre, et personne ne pouvait
 * ecrire cette ligne : l'app mobile n'a aucun ecran de representant legal,
 * cet ecran-ci ne faisait que la LIRE, et la policy d'insertion n'ouvre la
 * table qu'au joueur lui-meme. L'administrateur cliquait « Approuver », la
 * base refusait, et le compte restait bloque pour toujours. Le trigger
 * `check_minor_requires_guardian()` est desormais desarme : l'administration
 * valide ces comptes directement.
 *
 * ⚠️ CE QUI N'A PAS BOUGE, et qu'il ne faut pas emporter avec : le plancher
 * de 16 ans (0133) et l'interdiction de messagerie professionnel ↔ mineur
 * (0132, regles 1.3 / 5.1.4 de l'App Store) restent appliques cote serveur.
 * Ce geste-ci reste le SEUL chemin trace pour consigner un consentement, et
 * reste recommande : c'est la seule preuve de ce qui a ete recueilli.
 *
 * Le parcours reel, arbitre avec le client le 2026-11-24 : l'administration
 * voit le mineur dans la file, le contacte, demande la piece d'identite d'un
 * parent et son accord, puis l'enregistre ici. Le consentement arrive donc par
 * telephone, par WhatsApp ou par courriel — d'ou le canal, qui n'est pas
 * decoratif : c'est lui qui dit par quel moyen l'accord a ete recueilli.
 *
 * ⚠️ Une RPC `security definer`, et non une policy d'insertion : une policy
 * laisserait poser le consentement sans dire QUI l'a consigne ni COMMENT, et
 * c'est exactement cette trace qui distingue un accord recueilli d'une case
 * cochee. La base impose donc le seul chemin trace.
 *
 * ⚠️ Rappelee avec le meme nom, elle met a jour au lieu d'ajouter un second
 * representant : deux clics ne font pas deux meres.
 */
export async function recordGuardianConsent(
  playerId: string,
  input: {
    fullName: string;
    relationship?: string;
    email?: string;
    phone?: string;
    channel?: string;
  },
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("verifications.review");

  const fullName = input.fullName.trim();
  // Le meme refus existe dans la base ; on evite l'aller-retour, et le message
  // est ici dans la langue de l'ecran.
  if (!fullName) return fail(i18n.t("Le nom du representant legal est obligatoire."));

  const supabase = await createClient();
  const trimmed = (value?: string) => {
    const out = value?.trim();
    return out ? out : null;
  };

  const { data, error } = await supabase.rpc("record_guardian_consent", {
    p_player_id: playerId,
    p_full_name: fullName,
    p_relationship: trimmed(input.relationship),
    p_email: trimmed(input.email),
    p_phone: trimmed(input.phone),
    p_channel: input.channel || "autre",
  });

  if (error) {
    return fail(
      makeErrors(i18n.locale).describeRpcError(
        error,
        "record_guardian_consent",
        i18n.t("Enregistrement du consentement indisponible"),
      ),
    );
  }
  // ⚠️ La RPC rend l'identifiant de la ligne ecrite. `null` signifierait
  // qu'elle n'a rien ecrit — le piege du `.select()` manquant, transpose a un
  // appel de fonction : sans ce controle, l'ecran annoncerait « consentement
  // enregistre » sur un dossier inchange.
  if (!data) return fail(i18n.t("Le consentement n'a pas ete enregistre."));

  await logAdminAction("guardian_consent_recorded", "player_profile", playerId, {
    guardian_id: data,
    channel: input.channel || "autre",
  });
  REFRESH();
  return ok(
    // ⚠️ Plus de « peut MAINTENANT etre valide » : depuis 0135 le dossier
    // pouvait deja l'etre, et la phrase laisserait croire a un deblocage.
    i18n.t("Consentement de {0} enregistre.", {
      "0": fullName,
    }),
  );
}

/**
 * Validation groupee de plusieurs profils joueurs (« Validation groupee » des
 * maquettes).
 *
 * Elle ne court-circuite rien : chaque ligne passe par la meme mise a jour que
 * le geste unitaire, donc par `verifications.review`, par les policies RLS et
 * par les triggers de `player_profiles`. Le compte rendu distingue les profils
 * reellement valides de ceux que Postgres a refuses — un « 3 valides » global
 * masquerait un echec silencieux.
 */
export async function bulkValidatePlayers(formData: FormData): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  const admin = await requirePermission("verifications.review");
  const ids = formData.getAll("ids").map(String).filter(Boolean);
  if (!ids.length) return fail(i18n.t("Selectionnez au moins un dossier."));

  const { ids: changed, error } = await writeProfileStatus(ids, "valide", {
    reason: null,
    onlyPending: true,
    fallbackTable: "player_profiles",
    adminId: admin.userId,
  });

  if (error) return fail(describeStatusError(i18n, error));

  const updated = changed.length;
  for (const id of changed) {
    await logAdminAction("player_status_valide", "player_profile", id, { bulk: true });
  }
  REFRESH();

  if (!updated) {
    // ⚠️⚠️ MIGRATION MOBILE `0136` — C'EST DESORMAIS LA REPONSE NORMALE, ET LE
    // MESSAGE D'ORIGINE MENTAIT. `writeProfileStatus(..., onlyPending: true)`
    // ne touche que les profils `en_attente_validation` ; depuis que la piece
    // d'identite est facultative, un joueur prend `valide` des l'inscription
    // et **aucun** n'atteint plus ce statut. Repondre « la selection a
    // peut-etre deja ete traitee ailleurs » envoyait chercher une cause qui
    // n'existe pas.
    //
    // ⚠️ Le formulaire de selection multiple est CONSERVE : il porte les cases
    // a cocher de toute la file. Un geste qui ne peut rien changer ne doit pas
    // etre propose sans explication — il en porte donc une, plutot qu'un
    // refus muet.
    return fail(
      i18n.t("Un joueur n'attend plus de validation pour acceder a l'application (migration 0136) : il n'y a rien a valider en masse. Ce qui s'examine, ce sont les pieces d'identite, dans leur propre file."),
    );
  }
  return updated === ids.length
    ? ok(i18n.t("{0} profil(s) joueur valide(s).", { "0": updated }))
    : ok(
        i18n.t("{0} profil(s) valide(s) sur {1} : les autres n'etaient plus en attente.", { "0": updated, "1": ids.length }),
      );
}

/** §12.1 — validation / refus / suspension d'un compte professionnel. */
export async function setProfessionalStatus(
  professionalId: string,
  status: PlayerProfileStatus,
  reason?: string,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  const admin = await requirePermission("verifications.review");

  const { ids, error } = await writeProfileStatus([professionalId], status, {
    reason: status === "valide" ? null : reason,
    fallbackTable: "professional_profiles",
    adminId: admin.userId,
  });

  if (error) return fail(describeStatusError(i18n, error));
  if (!ids.length) {
    return fail(i18n.t("Le dossier n'a pas change d'etat : il n'existe plus, ou il a ete traite ailleurs."));
  }

  await logAdminAction(`professional_status_${status}`, "professional_profile", professionalId, {
    status,
    reason: reason ?? null,
  });
  REFRESH();
  return ok(
    status === "valide"
      ? i18n.t("Compte professionnel valide.")
      : i18n.t("Statut du compte professionnel mis a jour : {0}.", { "0": i18n.labels.label(ACCOUNT_STATUS, status) }),
  );
}

/**
 * §12.1 — suivi du statut de verification des justificatifs professionnels.
 *
 * ⚠️⚠️ CE GESTE A CHANGE DE PORTEE AVEC LA MIGRATION MOBILE `0137`
 * (2026-12-14), exactement comme `setIdentityStatus()` avec `0136`.
 *
 * Avant : accepter un justificatif preparait la validation du COMPTE, qui
 * seule ouvrait la base joueurs.
 *
 * Depuis `0137` : les justificatifs sont **facultatifs**, un recruteur
 * accede a la base joueurs des son inscription, et accepter une piece ici
 * fait poser par le trigger `trg_sync_documents_verified` la colonne
 * `professional_profiles.documents_verified` — **la coche que voit un joueur
 * dans la conversation ou ce recruteur le demarche**. C'est desormais la
 * seule information qu'un joueur ait sur le serieux de son interlocuteur.
 *
 * ⚠️ Ne jamais ecrire `professional_profiles` d'ici : le trigger RECALCULE
 * depuis toutes les pieces du compte (un Kbis refuse apres une licence
 * acceptee ne doit pas retirer la coche), un `update` a plat divergerait.
 */
export async function setDocumentStatus(
  documentId: string,
  status: DocumentStatus,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  const admin = await requirePermission("verifications.review");
  const supabase = await createClient();

  const { data: updated, error } = await supabase
    .from("professional_documents")
    .update({ status, reviewed_by: admin.userId, reviewed_at: new Date().toISOString() })
    .eq("id", documentId)
    .select("id");

  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!updated?.length) {
    return fail(i18n.t("Aucune ligne modifiee : la decision sur le justificatif n'a pas ete enregistree."));
  }

  await logAdminAction(`document_${status}`, "professional_document", documentId, { status });
  REFRESH();
  return ok(status === "valide" ? i18n.t("Justificatif valide.") : i18n.t("Justificatif refuse."));
}

/**
 * §12.1 — revue du document d'identite (KYC).
 *
 * Attention : `identity_verifications.status` utilise l'enum
 * `identity_verification_status`, **distinct** de `player_profile_status`.
 *
 * ⚠️⚠️ CE GESTE A CHANGE DE PORTEE AVEC LA MIGRATION MOBILE `0136`
 * (2026-12-14), ET IL EST DEVENU **LE** GESTE DE LA VALIDATION D'UN JOUEUR.
 *
 * Avant : valider le KYC ne validait pas le compte — c'etait
 * `player_profiles.status` qui ouvrait l'acces a l'application, et les deux
 * gestes etaient proposes separement.
 *
 * Depuis `0136` : la piece d'identite est **facultative**, le compte est actif
 * sans elle, et `player_profiles.status` ne dit plus que « ce compte est
 * actif ». Ecrire `valide` ici fait poser par le trigger
 * `trg_sync_identity_verified` la colonne `player_profiles.identity_verified`,
 * c'est-a-dire **la coche « identite verifiee »** que voient les recruteurs
 * dans la recherche et sur la fiche du joueur.
 *
 * ⚠️ Donc : cette fonction n'ouvre aucun acces, et n'en a jamais besoin. Ne
 * pas y ajouter d'ecriture sur `player_profiles` — ni `status`, que `0050`
 * interdit au role `authenticated`, ni `identity_verified`, que seul le
 * trigger doit poser (deux ecritures concurrentes divergeraient a la premiere
 * piece refusee apres une piece acceptee).
 */
export async function setIdentityStatus(
  verificationId: string,
  status: IdentityVerificationStatus,
  rejectionReason?: string,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  const admin = await requirePermission("verifications.review");
  const supabase = await createClient();

  const { data: updated, error } = await supabase
    .from("identity_verifications")
    .update({
      status,
      rejection_reason: status === "refuse" ? (rejectionReason?.trim() || null) : null,
      reviewed_by: admin.userId,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", verificationId)
    .select("id");

  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!updated?.length) {
    return fail(i18n.t("Aucune ligne modifiee : la decision sur la piece d'identite n'a pas ete enregistree."));
  }

  await logAdminAction(`identity_${status}`, "identity_verification", verificationId, { status });
  REFRESH();
  return ok(i18n.t("Verification d'identite : {0}.", { "0": i18n.labels.label(IDENTITY_STATUS, status) }));
}

/**
 * Le refus le plus deroutant de la validation de compte.
 *
 * `notify_player_status_change()` / `notify_professional_status_change()`
 * choisissent le type de notification par un `case … end`, dont les branches
 * se resolvent **entre elles** avant la colonne cible : le resultat est `text`,
 * et il n'existe aucune conversion implicite vers un enum. Les triggers etant
 * `after update`, l'erreur remonte sur l'UPDATE lui-meme — passer un compte a
 * « valide » devient tout simplement impossible, a la main comme depuis cet
 * ecran. C'est ce que corrige la migration 0017, qui n'est pas dans la plage
 * appliquee (« 0016, 0018-0029 ») du depot mobile.
 */
function describeStatusError(i18n: AdminTranslations, error: { code?: string; message: string; hint?: string | null }) {
  if (error.code === "42804" || /notification_type/i.test(error.message)) {
    return i18n.t("Validation impossible : appliquez la migration 0017_notification_type_cast.sql (depot mobile). Sans elle, le trigger de notification refuse tout passage a « valide » ou « refuse » (42804).");
  }
  // Le repli direct a parle : la RPC manque ET 0050 est appliquee. Le message
  // generique de `describeError()` dit « il faut une fonction security definer »
  // sans dire laquelle — ici on la nomme.
  if (
    error.code === "42501" &&
    /permission denied for (?:table|column|relation)\s+"?(?:player|professional)_profiles/i.test(error.message)
  ) {
    return i18n.t("Validation impossible : appliquez la migration 202610050001_admin_profile_status.sql (ce depot). La migration mobile 0050 a retire au role « authenticated » le droit d'ecrire le statut d'un profil, session administrateur comprise ; la fonction admin_set_profile_status() le rend a l'administration (42501).");
  }
  return makeErrors(i18n.locale).describeError(error);
}

/** §12.1 — desactivation / reactivation d'un compte (reversible). */
export async function setAccountActive(
  profileId: string,
  isActive: boolean,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("users.write");
  const supabase = await createClient();

  // `profiles.is_active` n'est pas ecrivable par une session administrateur :
  // la migration 0025 a revoque ce privilege de colonne a `authenticated` pour
  // qu'un utilisateur ne se promeuve pas. La RPC de 0044 le rend a Postgres,
  // avec son propre controle `is_admin()`, et aligne le statut du profil
  // metier — que le resolveur d'onboarding mobile lit, lui, pour laisser
  // entrer ou non.
  const { data, error } = await supabase.rpc("admin_set_account_active", {
    p_profile_id: profileId,
    p_active: isActive,
    p_reason: null,
  });

  if (error) {
    return fail(
      makeErrors(i18n.locale).describeRpcError(
        error,
        "admin_set_account_active",
        isActive ? i18n.t("Reactivation indisponible") : i18n.t("Desactivation indisponible"),
      ),
    );
  }
  if (data === false) return fail(i18n.t("Compte introuvable."));

  await logAdminAction(isActive ? "reactivate_user" : "deactivate_user", "profile", profileId);
  REFRESH();
  // « Compte reactive » etait exact et trompeur : la RPC de 0044 ne remonte
  // pas le profil metier a « valide » mais a « en_attente_validation », et
  // c'est un statut que l'application mobile bloque aussi. Reactiver ne rend
  // donc pas l'acces — il rend le dossier a la file de validation.
  return ok(
    isActive
      ? i18n.t("Compte reactive. Le profil metier repasse en « en attente de validation » : l'utilisateur reste bloque a la connexion jusqu'a ce que vous validiez son dossier dans Validations.")
      : i18n.t("Compte desactive et profil metier passe en « suspendu » : l'application refuse la connexion et deconnecte le compte au prochain demarrage."),
  );
}

/**
 * §12.1 — **lever une suspension**, en un seul geste.
 *
 * Lever une suspension demandait deux clics dans un ordre precis, et rien ne
 * le disait :
 *
 *   1. « Reactiver » appelle `admin_set_account_active(true)`, qui remet
 *      `is_active` mais renvoie le profil metier a `en_attente_validation` —
 *      un statut que l'application mobile bloque **aussi** ;
 *   2. « Valider le compte » le repasse a `valide`.
 *
 * Un administrateur qui s'arretait apres le premier clic croyait avoir rendu
 * l'acces, alors que l'utilisateur restait dehors. Cette action enchaine les
 * deux, dans l'ordre : sans l'etape 1 le compte reste `is_active = false`, et
 * sans l'etape 2 il reste bloque.
 *
 * Le passage a `valide` declenche `notify_player_status_change` /
 * `notify_professional_status_change` : l'utilisateur est prevenu que son
 * profil est de nouveau valide. C'est voulu — on ne lui rend pas l'acces en
 * silence.
 */
export async function liftSuspension(profileId: string): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  const admin = await requirePermission("users.write");
  const supabase = await createClient();

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", profileId)
    .maybeSingle();
  if (!profile) return fail(i18n.t("Compte introuvable."));

  // Etape 1 : `is_active` n'est pas ecrivable par une session administrateur
  // (colonne revoquee par 0025), d'ou la RPC de 0044.
  const { data: reactivated, error: activeError } = await supabase.rpc(
    "admin_set_account_active",
    { p_profile_id: profileId, p_active: true, p_reason: null },
  );
  if (activeError) {
    return fail(
      makeErrors(i18n.locale).describeRpcError(activeError, "admin_set_account_active", i18n.t("Levee de suspension indisponible")),
    );
  }
  if (reactivated === false) return fail(i18n.t("Compte introuvable."));

  // Etape 2 : le statut metier. Il passe par la meme RPC que la validation —
  // 0050 a revoque ces colonnes a `authenticated`, session administrateur
  // comprise (cf. `writeProfileStatus`).
  const table = profile.role === "player" ? "player_profiles" : "professional_profiles";
  if (profile.role === "player" || profile.role === "professional") {
    const { ids, error } = await writeProfileStatus([profileId], "valide", {
      reason: null,
      fallbackTable: table,
      adminId: admin.userId,
    });
    if (error) {
      return fail(
        i18n.t("Compte reactive, mais le profil metier est reste en attente de validation : {0}", { "0": describeStatusError(i18n, error) }),
      );
    }
    if (!ids.length) {
      return fail(
        i18n.t("Compte reactive, mais le profil metier n'a pas pu etre repasse a « valide » : il n'existe plus, ou il a ete traite ailleurs."),
      );
    }
  }

  await logAdminAction("lift_suspension", "profile", profileId, { role: profile.role });
  REFRESH();
  return ok(i18n.t("Suspension levee : le compte est actif et son profil de nouveau valide."));
}

/** Visibilite du profil joueur dans la recherche professionnelle (§5.1). */
export async function setPlayerVisibility(
  playerId: string,
  isVisible: boolean,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("users.write");
  const supabase = await createClient();

  const { data: updated, error } = await supabase
    .from("player_profiles")
    .update({ is_visible: isVisible })
    .eq("id", playerId)
    .select("id");

  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!updated?.length) {
    return fail(i18n.t("Aucune ligne modifiee : la visibilite du profil n'a pas ete enregistree."));
  }

  await logAdminAction(
    isVisible ? "show_player_profile" : "hide_player_profile",
    "player_profile",
    playerId,
  );
  REFRESH();
  return ok(isVisible ? i18n.t("Profil rendu visible.") : i18n.t("Profil retire de la recherche."));
}

/**
 * §12.1 — suppression d'un compte.
 *
 * La suppression definitive passe par l'API Auth Admin, donc par la cle
 * `service_role` : supprimer seulement `public.profiles` laisserait le JWT
 * deja emis valide sur l'appareil (piege documente cote app mobile), et le
 * RLS n'expose de toute facon aucune policy DELETE sur `profiles`.
 *
 * Sans cette cle, on desactive le compte et on horodate
 * `deletion_requested_at` : la demande reste tracee et reversible.
 */
export async function deleteAccount(profileId: string): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("users.write");
  const service = createServiceClient();

  if (!service) {
    const supabase = await createClient();
    // Meme raison qu'au-dessus : `is_active` et `deactivated_at` sont revoques
    // a `authenticated` depuis 0025, seul `deletion_requested_at` restait
    // ecrivable — la desactivation echouait donc silencieusement a moitie.
    const { data, error } = await supabase.rpc("admin_request_account_deletion", {
      p_profile_id: profileId,
    });

    if (error) {
      return fail(
        makeErrors(i18n.locale).describeRpcError(error, "admin_request_account_deletion", i18n.t("Suppression indisponible")),
      );
    }
    if (data === false) return fail(i18n.t("Compte introuvable."));

    await logAdminAction("request_account_deletion", "profile", profileId, {
      reason: i18n.t("SUPABASE_SERVICE_ROLE_KEY absente"),
    });
    REFRESH();
    return ok(
      i18n.t("Compte desactive et suppression demandee. La suppression definitive necessite SUPABASE_SERVICE_ROLE_KEY dans .env."),
    );
  }

  // La cascade `on delete cascade` depuis auth.users nettoie profiles et tout
  // ce qui en depend (profil joueur/pro, videos, inscriptions…).
  const { error } = await service.auth.admin.deleteUser(profileId);
  if (error) return fail(error.message);

  await logAdminAction("delete_account", "profile", profileId);
  REFRESH();
  return ok(i18n.t("Compte supprime definitivement."));
}

/**
 * §12.1 — **envoyer a un compte un code de reinitialisation de mot de passe**,
 * reserve au super administrateur.
 *
 * Le geste ne choisit pas de mot de passe et n'en revele aucun : il declenche
 * exactement l'e-mail que declencherait « Mot de passe oublie ? », et c'est la
 * personne concernee qui choisit le nouveau mot de passe, dans l'application
 * mobile ou sur `/connexion/mot-de-passe-oublie`. Un administrateur qui
 * poserait lui-meme un mot de passe provisoire le connaitrait, et devrait
 * ensuite le transmettre par un canal qui n'existe pas.
 *
 * ⚠️ **L'envoi passe par la cle `service_role`, et c'est la raison d'etre de
 * cette action.** La protection anti-robot du projet couvre `/recover` : un
 * appel fait avec la cle publique est refuse — `captcha protection: request
 * disallowed` — et un serveur n'a pas de defi a resoudre. GoTrue dispense du
 * defi les appels porteurs d'identifiants d'administration ; c'est le seul
 * chemin par lequel le back-office peut declencher cet envoi. (Verifie sur le
 * projet partage : cle publique -> 400 `captcha_failed`, `service_role` ->
 * 200.)
 *
 * ⚠️ **Un succes ne dit pas qu'un compte a recu quelque chose** : GoTrue
 * repond de la meme facon pour une adresse sans compte (anti-enumeration).
 * Ici l'adresse vient de la fiche, donc le compte existe — mais le message
 * reste prudent sur la reception, qui depend du service d'envoi.
 */
export async function sendPasswordReset(profileId: string): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("users.write");
  // Voir `isSuperAdmin()` : ce controle-la est la seule barriere, puisque le
  // geste contourne Postgres par construction.
  if (!(await isSuperAdmin())) {
    return fail(
      i18n.t("Reserve au super administrateur : l'envoi d'un code de reinitialisation touche au moyen de connexion d'un compte."),
    );
  }

  const supabase = await createClient();
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("email")
    .eq("id", profileId)
    .maybeSingle();
  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!profile) return fail(i18n.t("Compte introuvable."));

  const email = (profile.email as string | null)?.trim();
  if (!email) {
    return fail(i18n.t("Ce compte n'a pas d'adresse email : aucun code ne peut lui etre envoye."));
  }

  const service = createServiceClient();
  if (!service) {
    return fail(
      i18n.t("Envoi impossible : SUPABASE_SERVICE_ROLE_KEY n'est pas configuree dans .env, et la protection anti-robot du projet refuse cet envoi sans elle."),
    );
  }

  const failed = await requestPasswordReset(service, email);
  if (failed) {
    // Le detail Supabase part dans les journaux du serveur : il nomme la cause
    // reelle (service d'envoi absent, quota atteint) sans etre une phrase a
    // montrer. L'ecran, lui, recoit la phrase du motif — la meme que celle que
    // lit l'utilisateur sur « Mot de passe oublie ? ».
    console.error("sendPasswordReset:", failed.reason, failed.detail);
    const dict = await getRequestAdminDict();
    return fail(dict.passwordReset.failures[failed.reason] ?? dict.passwordReset.failures.unknown);
  }

  await logAdminAction("send_password_reset", "profile", profileId);
  REFRESH();
  return ok(
    i18n.t("Un code de reinitialisation a ete envoye a {0}. Le compte le saisit sur « Mot de passe oublie ? », dans l'application mobile ou sur l'ecran de connexion du back-office. Vous ne connaissez pas le nouveau mot de passe.", { "0": email }),
  );
}

/** §12.1 — modification de la fiche compte selon les droits administrateur. */
export async function updateProfileCore(
  profileId: string,
  formData: FormData,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("users.write");
  const supabase = await createClient();

  const text = (key: string) => {
    const value = formData.get(key);
    return typeof value === "string" && value.trim() ? value.trim() : null;
  };

  const role = text("role");
  // `full_name`, `phone` et `locale` font partie des colonnes que 0025 a
  // laissees ecrivables ; `role` non — il passe par la RPC de 0044, qui
  // refuse au passage qu'un administrateur change le sien.
  const payload: Record<string, unknown> = {
    full_name: text("full_name"),
    phone: text("phone"),
    locale: text("locale") ?? "fr",
  };

  const { data: updated, error } = await supabase
    .from("profiles")
    .update(payload)
    .eq("id", profileId)
    .select("id");
  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  // ⚠️ `profiles` est precisement la table dont la migration mobile 0025 a
  // revoque des colonnes : une ecriture refusee par privilege leve, mais une
  // ligne ecartee par la RLS ne leve pas — elle repond « succes » sans rien
  // changer.
  if (!updated?.length) {
    return fail(i18n.t("Aucune ligne modifiee : la fiche du compte n'a pas ete enregistree."));
  }

  if (role && ["player", "professional", "admin"].includes(role)) {
    const { data: current } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", profileId)
      .maybeSingle();
    // On n'appelle la RPC que si le role change vraiment : inutile de
    // declencher le garde-fou anti-escalade pour une valeur identique.
    if (current && current.role !== role) {
      const { error: roleError } = await supabase.rpc("admin_set_account_role", {
        p_profile_id: profileId,
        p_role: role,
      });
      if (roleError) {
        return fail(
          makeErrors(i18n.locale).describeRpcError(roleError, "admin_set_account_role", i18n.t("Changement de role indisponible")),
        );
      }
      payload.role = role;
    }
  }

  await logAdminAction("update_profile", "profile", profileId, payload);
  REFRESH();
  return ok(i18n.t("Fiche compte enregistree."));
}

/** §12.1 — modification du profil sportif d'un joueur. */
export async function updatePlayerProfile(
  playerId: string,
  formData: FormData,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("users.write");
  const supabase = await createClient();

  const text = (key: string) => {
    const value = formData.get(key);
    return typeof value === "string" && value.trim() ? value.trim() : null;
  };
  const number = (key: string) => {
    const value = text(key);
    if (!value) return null;
    const parsed = Number(value.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  };

  const firstName = text("first_name");
  const lastName = text("last_name");
  const birthDate = text("birth_date");
  if (!firstName || !lastName || !birthDate) {
    return fail(i18n.t("Prenom, nom et date de naissance sont obligatoires."));
  }

  const payload = {
    first_name: firstName,
    last_name: lastName,
    birth_date: birthDate,
    nationality: text("nationality"),
    country: text("country"),
    city: text("city"),
    main_position: text("main_position"),
    secondary_position: text("secondary_position"),
    foot_preference: text("foot_preference"),
    current_club: text("current_club"),
    is_free_agent: formData.get("is_free_agent") === "on",
    height_cm: number("height_cm"),
    weight_kg: number("weight_kg"),
    level: text("level") ?? "amateur",
    about: text("about"),
  };

  const { data: updated, error } = await supabase
    .from("player_profiles")
    .update(payload)
    .eq("id", playerId)
    .select("id");
  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!updated?.length) {
    return fail(i18n.t("Aucune ligne modifiee : la fiche sportive n'a pas ete enregistree."));
  }

  await logAdminAction("update_player_profile", "player_profile", playerId);
  REFRESH();
  return ok(i18n.t("Profil sportif enregistre."));
}

/** §12.1 — modification de la fiche d'un compte professionnel. */
export async function updateProfessionalProfile(
  professionalId: string,
  formData: FormData,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("users.write");
  const supabase = await createClient();

  const text = (key: string) => {
    const value = formData.get(key);
    return typeof value === "string" && value.trim() ? value.trim() : null;
  };

  const contactFullName = text("contact_full_name");
  const professionalType = text("professional_type");
  if (!contactFullName || !professionalType) {
    return fail(i18n.t("Le type de compte et le nom du contact sont obligatoires."));
  }

  const payload = {
    professional_type: professionalType,
    organization_name: text("organization_name"),
    contact_full_name: contactFullName,
    position_title: text("position_title"),
    country: text("country"),
    city: text("city"),
  };

  const { data: updated, error } = await supabase
    .from("professional_profiles")
    .update(payload)
    .eq("id", professionalId)
    .select("id");
  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!updated?.length) {
    return fail(i18n.t("Aucune ligne modifiee : la fiche professionnelle n'a pas ete enregistree."));
  }

  await logAdminAction("update_professional_profile", "professional_profile", professionalId);
  REFRESH();
  return ok(i18n.t("Fiche professionnelle enregistree."));
}
