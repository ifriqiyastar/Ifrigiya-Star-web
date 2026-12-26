"use server";

import { revalidatePath } from "next/cache";

import { makeErrors, fail, ok, type ActionResult } from "@/lib/actions/result";
import { logAdminAction, requirePermission } from "@/lib/auth";
import { getRequestAdminI18n } from "@/lib/i18n/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Les deux paliers de mise a jour de l'application mobile (migration mobile
 * `0149`).
 *
 * ⚠️⚠️ LE GESTE LE PLUS LOURD DU BACK-OFFICE, ET IL FAUT LE SAVOIR AVANT DE
 * TOUCHER CE FICHIER. Relever `minimum_version` rend l'application
 * INUTILISABLE pour tous ceux qui sont en dessous : carte sans sortie, un
 * seul bouton, qui mene a la boutique. Et si le numero exige depasse ce que
 * la boutique sert reellement, plus PERSONNE ne peut utiliser l'application
 * — y compris ceux qui viennent de se mettre a jour, et y compris
 * l'administrateur qui vient de faire la faute. Aucun correctif mobile ne
 * rattrape ca : le binaire installe lit la base et obeit.
 *
 * D'ou les deux gardes, et ils sont volontairement redondants : ce fichier
 * refuse `minimum > latest` avec une phrase lisible, et la contrainte
 * `chk_app_release_minimum_le_latest` de `0149` le refuse de toute facon —
 * y compris a un script, a `service_role`, ou a une ecriture directe.
 *
 * ⚠️ `events.validate` et non `events.manage` : la RPC `admin_set_app_release()`
 * exige `is_super_admin()`. C'est le meme choix que le preavis minimum et la
 * devise de presentation — un bouton visible doit etre un bouton que l'action
 * ET la base acceptent toutes les deux.
 */

/** La forme imposee par `chk_app_release_version_format` (migration `0149`). */
const VERSION_SHAPE = /^[0-9]{1,4}(\.[0-9]{1,4}){0,3}$/;

/**
 * ⚠️ MEME COMPARAISON QUE LA BASE : segment par segment, en NOMBRES.
 * `"1.10.0" < "1.9.0"` est vrai en texte — une comparaison de chaines
 * laisserait passer un palier qui met tout le parc dehors, et le defaut
 * n'apparaitrait qu'a la dixieme version.
 */
function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const x = left[i] ?? 0;
    const y = right[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

export async function setAppRelease(formData: FormData): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();
  await requirePermission("events.validate");

  const platform = String(formData.get("platform") ?? "").trim();
  if (platform !== "android" && platform !== "ios") {
    return fail(i18n.t("Systeme inconnu : attendu « android » ou « ios »."));
  }

  const minimum = String(formData.get("minimum_version") ?? "").trim();
  const latest = String(formData.get("latest_version") ?? "").trim();
  if (!VERSION_SHAPE.test(minimum) || !VERSION_SHAPE.test(latest)) {
    return fail(
      i18n.t("Numero de version invalide : des chiffres separes par des points, par exemple 1.0.3."),
    );
  }

  // ⚠️⚠️ LE REFUS QUI COMPTE, ET IL EST NOMME ICI PLUTOT QUE LAISSE A LA
  // CONTRAINTE : « violation de contrainte » n'apprend rien a quelqu'un qui
  // vient de taper un numero, et c'est le seul geste de cet ecran qui est
  // irrattrapable depuis l'application.
  if (compareVersions(minimum, latest) > 0) {
    return fail(
      i18n.t("Le palier bloquant ({minimum}) depasse la derniere version publiee ({latest}) : plus personne ne pourrait utiliser l'application. Rien n'a ete enregistre.", {
        minimum,
        latest,
      }),
    );
  }

  const storeUrl = String(formData.get("store_url") ?? "").trim();
  if (storeUrl && !/^https?:\/\//.test(storeUrl)) {
    return fail(i18n.t("L'adresse de la boutique doit commencer par http:// ou https://."));
  }

  const notes = String(formData.get("release_notes") ?? "").trim();
  if (notes.length > 500) {
    return fail(i18n.t("Les nouveautes sont limitees a 500 caracteres."));
  }

  const supabase = await createClient();
  // ⚠️ La RPC, et non un `upsert` direct : `0149` ne pose AUCUNE policy
  // d'ecriture sur `app_releases`. Un upsert echouerait en 42501, et surtout
  // il ne poserait ni `updated_by` ni `updated_at` — la trace de qui a ferme
  // l'application, qui est tout ce qui distingue une decision d'un accident.
  const { error } = await supabase.rpc("admin_set_app_release", {
    p_platform: platform,
    p_minimum_version: minimum,
    p_latest_version: latest,
    p_store_url: storeUrl || null,
    p_release_notes: notes || null,
  });

  if (error) {
    if (error.code === "42883" || error.code === "PGRST202") {
      return fail(
        i18n.t("Reglage indisponible : appliquez la migration mobile 0149_app_release_gate.sql. Sans elle, aucune carte de mise a jour ne s'affiche dans l'application."),
      );
    }
    // ⚠️ Le cas qui arrive vraiment : `requirePermission()` degrade ouvert sur
    // un code que le referentiel RBAC ne connait pas encore (documente dans
    // CLAUDE.md), mais la RPC, elle, exige `is_super_admin()`. Le message
    // generique parlerait d'une policy manquante et enverrait chercher au
    // mauvais endroit.
    if (error.hint === "forbidden") {
      return fail(
        i18n.t("Reglage refuse par la base de donnees : il est reserve au super administrateur. Rien n'a ete enregistre."),
      );
    }
    if (error.hint === "minimum_above_latest") {
      return fail(
        i18n.t("Le palier bloquant depasse la derniere version publiee : la base a refuse l'enregistrement."),
      );
    }
    return fail(makeErrors(i18n.locale).describeError(error));
  }

  await logAdminAction("set_app_release", "platform_setting", platform, { minimum, latest });
  revalidatePath("/[locale]/admin", "layout");

  return ok(
    compareVersions(minimum, latest) === 0
      ? i18n.t("Enregistre : les versions anterieures a {minimum} ne peuvent plus utiliser l'application.", { minimum })
      : i18n.t("Enregistre : on previent en dessous de {latest}, et on bloque en dessous de {minimum}.", {
          latest,
          minimum,
        }),
  );
}
