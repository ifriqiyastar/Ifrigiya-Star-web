/**
 * La conversion des montants vers une devise de presentation unique.
 *
 * Module neutre : il n'importe rien. C'est ce qui permet a
 * `tests/currency-conversion.test.cjs` de l'executer vraiment, et c'est
 * indispensable ici — ces quelques lignes decident du seul chiffre de
 * l'ecran qui engage de l'argent.
 *
 * ⚠️⚠️ LA REGLE QUI GOUVERNE TOUT CE FICHIER : **un montant sans taux n'est
 * jamais converti, jamais compte, et toujours nomme.** Le depot a mis deux
 * correctifs a sortir d'un total qui additionnait des USD et des TND sous
 * une etiquette TND ; convertir avec un taux manquant — ou pire, avec 1
 * par defaut — recreerait exactement ce chiffre venu de nulle part, cette
 * fois sous une etiquette « EUR » qui aurait l'air d'une mesure. Un total
 * incomplet qui DIT ce qu'il omet vaut mieux qu'un total complet qui
 * invente.
 */

/** Les taux vers la devise de presentation : 1 unite source = n unites cible. */
export type ExchangeRates = Record<string, number>;

export type CurrencyConversion = {
  /** La devise de presentation, ou `null` : aucune conversion demandee. */
  target: string | null;
  rates: ExchangeRates;
  /** Quand les taux ont ete poses. Affiche a cote des montants convertis. */
  updatedAt: string | null;
  /**
   * Le fournisseur, ou `null` quand les taux ont ete tapes a la main. Un
   * taux qui chiffre de l'argent doit pouvoir etre remonte a sa source.
   */
  source: string | null;
};

/** Un montant et son unite, avant conversion. */
export type Amount = { currency: string; total: number; transactions?: number };

export type ConvertedTotal = {
  /** La somme convertie, dans `currency`. */
  total: number;
  transactions: number;
  /** La devise du resultat. */
  currency: string;
  /** Les devises effectivement converties, et le taux applique. */
  applied: { currency: string; rate: number; total: number }[];
  /**
   * Les devises LAISSEES DE COTE, faute de taux. ⚠️ Non nulles veut dire que
   * `total` est incomplet, et l'ecran doit le dire.
   */
  missing: Amount[];
};

/** Un taux utilisable : un nombre fini et strictement positif. */
function usableRate(value: unknown): number | null {
  const rate = typeof value === "string" ? Number(value) : value;
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) return null;
  return rate;
}

/**
 * Le taux applicable a une devise, ou `null`.
 *
 * ⚠️ LA DEVISE CIBLE VAUT 1 D'OFFICE, et c'est le seul taux que ce fichier
 * s'autorise a connaitre — un euro vaut un euro n'est pas une cotation.
 * Tout le reste doit avoir ete saisi.
 */
export function rateFor(
  currency: string,
  target: string,
  rates: ExchangeRates,
): number | null {
  const code = currency.toUpperCase();
  if (code === target.toUpperCase()) return 1;
  return usableRate(rates[code] ?? rates[currency]);
}

/**
 * Convertit une liste de montants vers `target`.
 *
 * Rend `null` quand aucune conversion n'est demandee — l'appelant garde
 * alors ses montants par devise, qui est le comportement de 202612160007.
 */
export function convertTotals(
  amounts: Amount[],
  conversion: CurrencyConversion,
): ConvertedTotal | null {
  const target = conversion.target?.toUpperCase();
  if (!target) return null;

  const applied: ConvertedTotal["applied"] = [];
  const missing: Amount[] = [];
  let total = 0;
  let transactions = 0;

  for (const amount of amounts) {
    const rate = rateFor(amount.currency, target, conversion.rates);
    if (rate === null) {
      // ⚠️ PAS DE REPLI A 1. Une devise sans taux sort du total et part
      // dans `missing`, que l'ecran nomme. La compter telle quelle
      // melangerait les unites — le defaut que deux migrations ont servi a
      // retirer.
      missing.push(amount);
      continue;
    }
    const converted = amount.total * rate;
    total += converted;
    transactions += amount.transactions ?? 0;
    applied.push({ currency: amount.currency.toUpperCase(), rate, total: converted });
  }

  return { total, transactions, currency: target, applied, missing };
}

/**
 * Les taux saisis dans un formulaire : « USD=0.92, TND=0.29 ».
 *
 * ⚠️ UNE SAISIE INVALIDE EST REFUSEE, JAMAIS IGNOREE. Avaler silencieusement
 * « USD=abc » laisserait l'administrateur croire son taux enregistre, et le
 * total omettrait l'USD sans que rien n'explique pourquoi. La fonction rend
 * donc la premiere entree fautive plutot qu'un objet partiel.
 */
export function parseRates(
  input: string,
): { rates: ExchangeRates } | { invalid: string } {
  const rates: ExchangeRates = {};
  // ⚠️ LA VIRGULE EST A LA FOIS UN SEPARATEUR ET UNE DECIMALE. Couper sur
  // toutes les virgules brisait « USD=0,92 » en deux entrees, dont une
  // illisible : la saisie la plus naturelle sur un clavier francais etait
  // refusee. On ne coupe donc que sur une virgule suivie d'un code de
  // devise, ce qui est la seule forme ou elle separe vraiment.
  const entries = input
    .split(/[\n;]+|,(?=\s*[A-Za-z]{3}\s*[=:])/)
    .map((part) => part.trim())
    .filter(Boolean);

  for (const entry of entries) {
    const match = /^([A-Za-z]{3})\s*[=:]\s*(.+)$/.exec(entry);
    if (!match) return { invalid: entry };
    // La virgule decimale est ce que tape un clavier francais : l'accepter
    // evite un refus que l'administrateur lirait comme un bug.
    const rate = usableRate(match[2].trim().replace(",", "."));
    if (rate === null) return { invalid: entry };
    rates[match[1].toUpperCase()] = rate;
  }

  return { rates };
}

/** Les taux, remis sous la forme que le formulaire affiche. */
export function formatRates(rates: ExchangeRates): string {
  return Object.entries(rates)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, rate]) => `${code}=${rate}`)
    .join(", ");
}


/**
 * Les devises proposees dans le selecteur, en plus de celles que la
 * plateforme encaisse deja.
 *
 * ⚠️ UNE LISTE ECRITE, PAS CELLE DU FOURNISSEUR. Le barème en cote cent
 * soixante-six ; les derouler ferait un selecteur qu'on ne parcourt plus,
 * et surtout il faudrait un appel reseau pour AFFICHER l'ecran des
 * parametres — une page qui ne s'ouvrirait plus quand le fournisseur est
 * muet. Les devises reellement encaissees par le projet sont ajoutees a
 * cette liste au moment du rendu : ce sont les seules dont l'absence
 * empecherait de travailler.
 */
export const COMMON_CURRENCIES = [
  "EUR",
  "USD",
  "TND",
  "GBP",
  "CHF",
  "CAD",
  "MAD",
  "DZD",
  "AED",
  "SAR",
  "QAR",
  "XOF",
] as const;


/**
 * Un **prix** converti, qui garde son prix d'origine a cote.
 *
 * ⚠️⚠️ UN PRIX N'EST PAS UN AGREGAT, et c'est pourquoi cette fonction ne
 * ressemble pas a `convertTotals()`. Un total encaisse est une mesure : le
 * convertir repond a « combien cela fait-il, dans mon unite ». Un prix
 * d'offre est un ENGAGEMENT : l'abonne est debite de 990 TND, pas de son
 * equivalent en euro, et un ecran qui n'afficherait que la conversion
 * laisserait croire que la plateforme facture en euro. Les deux voyagent
 * donc ensemble — le converti pour comparer, l'original parce que c'est lui
 * qu'on prelevera.
 *
 * Rend `null` quand il n'y a rien a convertir : pas de devise de
 * presentation, ou aucun taux pour cette devise. L'appelant affiche alors le
 * prix tel quel, ce qui reste exact.
 */
export function convertedPrice(
  amount: number,
  currency: string,
  conversion: CurrencyConversion,
): { value: number; currency: string; original: { value: number; currency: string } | null } | null {
  const target = conversion.target?.toUpperCase();
  if (!target) return null;

  const code = (currency || target).toUpperCase();
  const rate = rateFor(code, target, conversion.rates);
  if (rate === null) return null;

  return {
    value: amount * rate,
    currency: target,
    // Deja dans la bonne unite, ou gratuit : repeter le prix a cote de
    // lui-meme ne dirait rien, et « 0,00 € (0,00 TND) » encore moins — une
    // offre gratuite l'est dans toutes les devises.
    original: code === target || amount === 0 ? null : { value: amount, currency: code },
  };
}
