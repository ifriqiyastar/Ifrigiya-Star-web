"use server";

import { revalidatePath } from "next/cache";

import { logAdminAction, requirePermission } from "@/lib/auth";
import { fail, isMissingRpc, makeErrors, ok, type ActionResult } from "@/lib/actions/result";
import { getRequestAdminI18n } from "@/lib/i18n/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * §12 — l'arbitrage des DEMANDES DE CONTACT (migration mobile `0140`,
 * decision client du 2026-12-21).
 *
 * Un recruteur ne peut plus ecrire a un joueur de sa propre initiative : il
 * depose une demande depuis l'application, l'administration voit les deux
 * profils cote a cote, et **seule une demande acceptee ouvre la messagerie**
 * entre ces deux personnes-la.
 *
 * ⚠️⚠️ CE GESTE OUVRE UN CANAL DE DEMARCHAGE VERS DES MINEURS DE 16 ET 17
 * ANS — c'est la population que la plateforme admet depuis `0133`. Ce qui le
 * rend defendable n'est PAS cet ecran : c'est `0132`, qui interdit toute
 * messagerie directe professionnel <-> mineur, dans les deux sens. La base
 * refuse donc la demande avant meme qu'elle arrive ici (`minor_recipient`).
 * Ne jamais « debloquer » un tel cas depuis le back-office : il n'y a rien a
 * debloquer, la porte est fermee en amont.
 *
 * ⚠️ **ON N'ECRIT PAS DANS `contact_requests` DIRECTEMENT**, et la RLS ne le
 * permettrait pas : `0140` n'ouvre que le SELECT a `authenticated`. Le seul
 * chemin est `admin_review_contact_request()`, `security definer`, qui pose
 * du meme geste `reviewed_by`, `reviewed_at` et la notification au demandeur
 * — c'est-a-dire la trace qui fait la difference entre « l'administration a
 * accepte » et « quelqu'un a ecrit accepte ». Meme arbitrage que
 * `record_guardian_consent()` (0134).
 *
 * ⚠️ La permission est `verifications.review`, comme les deux autres files de
 * la section : c'est un dossier qui arrive et attend une acceptation. Une
 * Server Action est joignable par un POST direct sans passer par
 * l'interface — le controle est refait ici, et le RLS Postgres
 * (`public.is_admin()` dans la RPC) reste la derniere barriere.
 */

const REFRESH = () => revalidatePath("/[locale]/admin", "layout");

export type ContactReviewStatus = "accepte" | "refuse";

export async function setContactRequestStatus(
  requestId: string,
  status: ContactReviewStatus,
  reviewNote?: string,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();

  await requirePermission("verifications.review");
  const supabase = await createClient();

  const { error } = await supabase.rpc("admin_review_contact_request", {
    p_request_id: requestId,
    p_status: status,
    p_note: reviewNote?.trim() || null,
  });

  if (error) {
    // ⚠️ Une migration mobile absente ne doit pas se lire « votre decision a
    // echoue » : c'est un deploiement incomplet, pas un refus. PostgREST rend
    // `PGRST202` sur une RPC inconnue.
    if (isMissingRpc(error)) {
      return fail(i18n.t("Demandes de contact indisponibles : appliquez la migration 0140_admin_mediated_contact.sql (depot mobile)."));
    }
    return fail(makeErrors(i18n.locale).describeError(error));
  }

  await logAdminAction(`contact_request_${status}`, "contact_request", requestId, { status });
  REFRESH();
  return ok(
    status === "accepte"
      ? i18n.t("Demande acceptee : les deux comptes peuvent desormais echanger.")
      : i18n.t("Demande refusee. Le demandeur en est informe."),
  );
}
