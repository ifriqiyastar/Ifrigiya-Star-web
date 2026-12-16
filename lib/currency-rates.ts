/**
 * La lecture d'un barème de taux publie par un fournisseur.
 *
 * Module neutre : il ne fait AUCUN appel reseau et n'importe rien. La
 * requete vit dans la Server Action ; ici il n'y a que la transformation,
 * pour que `tests/currency-rates.test.cjs` l'execute vraiment. C'est la
 * seule facon de garder la regle ci-dessous sous surveillance.
 *
 * ⚠️⚠️ LE SENS DU TAUX S'INVERSE, ET C'EST LE PIEGE DE CE FICHIER. Le
 * fournisseur cote la devise de base VERS les autres — `{"base":"EUR",
 * "rates":{"USD":1.0756}}` veut dire **1 EUR = 1,0756 USD**. Le depot, lui,
 * stocke l'inverse : combien vaut UNE unite de la devise source dans la
 * devise de presentation (1 USD = 0,9297 EUR). Recopier le barème tel quel
 * gonflerait tous les montants convertis d'environ 16 % — un chiffre faux
 * qui a l'air d'une mesure, et que rien a l'ecran ne trahirait.
 */

/** Ce que le fournisseur rend, reduit a ce qu'on en lit. */
export type RateFeed = {
  result?: string;
  provider?: string;
  base_code?: string;
  time_last_update_utc?: string;
  rates?: Record<string, unknown>;
};

export type ParsedRates = {
  /** Taux vers la devise de presentation : 1 unite source = n unites cible. */
  rates: Record<string, number>;
  /** L'horodatage du FOURNISSEUR, jamais `now()`. */
  asOf: string | null;
  provider: string | null;
  /** Les devises demandees que le barème ne cote pas. */
  missing: string[];
};

/** Un taux utilisable : fini et strictement positif. */
function usable(value: unknown): number | null {
  const rate = typeof value === "string" ? Number(value) : value;
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) return null;
  return rate;
}

/**
 * Lit un barème et rend les taux **vers** `target`, pour les seules devises
 * demandees.
 *
 * Rend `{ error }` plutot qu'un barème partiel quand la reponse n'est pas
 * exploitable : un demi-barème enregistre serait pire que pas de barème du
 * tout, puisque l'ecran annoncerait des taux a jour en en omettant.
 */
export function ratesFromFeed(
  feed: RateFeed | null | undefined,
  target: string,
  wanted: string[],
): ParsedRates | { error: "unavailable" | "mismatch" } {
  if (!feed || feed.result === "error" || !feed.rates) return { error: "unavailable" };

  // ⚠️ LA BASE DU BARÈME DOIT ETRE LA DEVISE DE PRESENTATION. Inverser un
  // barème base USD pour en tirer des taux vers l'euro donnerait des
  // nombres plausibles et faux ; mieux vaut refuser.
  const code = target.toUpperCase();
  if ((feed.base_code ?? code).toUpperCase() !== code) return { error: "mismatch" };

  const rates: Record<string, number> = {};
  const missing: string[] = [];

  for (const currency of wanted) {
    const key = currency.toUpperCase();
    // La devise cible vaut 1 contre elle-meme : inutile de la stocker, et
    // `rateFor()` le sait deja.
    if (key === code) continue;
    const quoted = usable(feed.rates[key]);
    if (quoted === null) {
      missing.push(key);
      continue;
    }
    // ⚠️ L'INVERSION. `quoted` vaut « 1 cible = n source » ; on stocke
    // « 1 source = 1/n cible ».
    rates[key] = 1 / quoted;
  }

  return {
    rates,
    // L'horodatage vient du FOURNISSEUR. Poser `now()` ferait annoncer un
    // taux plus frais qu'il ne l'est : ce barème est quotidien, pas continu.
    asOf: feed.time_last_update_utc ?? null,
    provider: feed.provider ?? null,
    missing,
  };
}

/** Arrondi d'affichage des taux : six decimales suffisent et evitent le bruit. */
export function roundRates(rates: Record<string, number>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(rates).map(([code, rate]) => [code, Math.round(rate * 1e6) / 1e6]),
  );
}
