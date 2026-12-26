import { createClient } from "@/lib/supabase/server";

/**
 * Les deux paliers de mise a jour de l'application mobile (migration mobile
 * `0149`), par systeme.
 *
 * ⚠️⚠️ CE QUE CES DEUX NOMBRES FONT, ET POURQUOI ILS NE SONT PAS DU MEME
 * ORDRE :
 *
 *   * `minimum` — en dessous, l'application mobile affiche une carte SANS
 *     SORTIE : elle est inutilisable tant que la mise a jour n'est pas
 *     installee. C'est le geste a reserver a une version cassee ou
 *     dangereuse ;
 *   * `latest` — en dessous, l'application previent, et « Plus tard »
 *     referme. C'est le cas ordinaire.
 *
 * ⚠️ `available` dit si la migration a tourne. Les deux cas n'ont rien a
 * voir : `true`, le reglage existe et l'ecran peut proposer de le changer ;
 * `false`, la migration `0149` n'est pas posee, aucune carte ne s'affiche
 * nulle part, et l'ecran le dit plutot que d'offrir un formulaire dont
 * l'enregistrement echouerait.
 *
 * Tolerante par construction : la lecture echoue en `42P01` tant que la
 * migration n'est pas appliquee, et ce reglage est une section de l'ecran des
 * parametres — il ne doit pas en emporter le reste.
 */
export type AppRelease = {
  platform: "android" | "ios";
  minimum: string;
  latest: string;
  storeUrl: string | null;
  notes: string | null;
  updatedAt: string | null;
};

export type AppReleases = { rows: AppRelease[]; available: boolean };

export async function fetchAppReleases(): Promise<AppReleases> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("app_releases")
    .select("platform, minimum_version, latest_version, store_url, release_notes, updated_at")
    .order("platform");

  if (error || !data) {
    // `42P01` (table absente) et `PGRST205` (schema pas encore recharge) sont
    // les etats normaux avant la migration et ne meritent pas une ligne de
    // journal a chaque rendu de la page.
    if (error && error.code !== "42P01" && error.code !== "PGRST205") {
      console.error("app releases read:", error);
    }
    return { rows: [], available: false };
  }

  return {
    available: true,
    rows: data.map((row) => ({
      platform: row.platform as "android" | "ios",
      minimum: String(row.minimum_version ?? ""),
      latest: String(row.latest_version ?? ""),
      storeUrl: (row.store_url as string | null) ?? null,
      notes: (row.release_notes as string | null) ?? null,
      updatedAt: (row.updated_at as string | null) ?? null,
    })),
  };
}
