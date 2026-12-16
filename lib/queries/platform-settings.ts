import { createClient } from "@/lib/supabase/server";
import type { CurrencyConversion, ExchangeRates } from "@/lib/currency-conversion";

/**
 * Le preavis minimum, en jours, entre le depot d'un Scout Day par son
 * organisateur et la date de l'evenement (demande client du 2026-10-07).
 *
 * `available` dit si le reglage existe en base. Les deux cas qu'il distingue
 * n'ont rien a voir :
 *
 *   * `available: true`  — la table est la, la regle est appliquee par le
 *     trigger `trg_scout_day_min_notice`, et l'ecran peut proposer de la
 *     changer ;
 *   * `available: false` — la migration 202610070001 n'a pas tourne. Rien
 *     n'est applique nulle part, donc l'ecran annonce zero jour et dit
 *     pourquoi, plutot que d'afficher un champ dont l'enregistrement
 *     echouerait.
 *
 * Tolerante par construction : la lecture echoue en `42P01` tant que la
 * migration n'est pas appliquee, et ce reglage est un detail de l'ecran des
 * Scout Days — il ne doit pas en emporter la liste.
 */
export type ScoutDayNotice = { days: number; available: boolean };

export async function fetchScoutDayNotice(): Promise<ScoutDayNotice> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("platform_settings")
    .select("scout_day_min_notice_days")
    .eq("id", true)
    .maybeSingle();

  if (error || !data) {
    // 42P01 (table absente) est le cas attendu avant la migration et ne
    // merite pas une ligne de journal a chaque rendu de la page.
    if (error && error.code !== "42P01") console.error("platform settings read:", error);
    return { days: 0, available: false };
  }

  const days = Number(data.scout_day_min_notice_days);
  return { days: Number.isFinite(days) ? days : 0, available: true };
}


/**
 * La devise de presentation et ses taux (migration 202612160008).
 *
 * ⚠️ DEGRADE EN « AUCUNE CONVERSION », jamais en taux par defaut. Colonne
 * absente (`42703`), table absente (`42P01`), lecture refusee : la fonction
 * rend `target: null`, et les ecrans gardent alors un montant par devise —
 * le comportement de 202612160007. Un taux suppose serait un chiffre venu
 * de nulle part, et il contaminerait le seul chiffre de l'ecran qui engage
 * de l'argent.
 */
export async function fetchCurrencyConversion(): Promise<CurrencyConversion> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("platform_settings")
    .select("display_currency, exchange_rates, exchange_rates_updated_at, exchange_rates_source")
    .eq("id", true)
    .maybeSingle();

  if (error || !data) {
    // `42P01` / `42703` sont les etats normaux avant la migration et ne
    // meritent pas une ligne de journal a chaque rendu.
    if (error && error.code !== "42P01" && error.code !== "42703") {
      console.error("currency conversion read:", error);
    }
    return { target: null, rates: {}, updatedAt: null, source: null };
  }

  const raw = (data.exchange_rates ?? {}) as Record<string, unknown>;
  const rates: ExchangeRates = {};
  for (const [code, value] of Object.entries(raw)) {
    const rate = typeof value === "string" ? Number(value) : value;
    // Le garde de la base l'impose deja ; on ne fait pas confiance deux fois
    // moins ici, on refuse simplement de propager une valeur inutilisable.
    if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) {
      rates[code.toUpperCase()] = rate;
    }
  }

  return {
    target: (data.display_currency as string | null) || null,
    rates,
    updatedAt: (data.exchange_rates_updated_at as string | null) ?? null,
    source: (data.exchange_rates_source as string | null) ?? null,
  };
}


/**
 * Les devises que la plateforme a reellement encaissees.
 *
 * Sert a savoir lesquelles ont besoin d'un taux — et donc s'il reste
 * quelque chose a saisir a la main. ⚠️ En cas d'echec de lecture, rend une
 * liste VIDE : l'ecran n'affichera alors aucun rattrapage manuel, ce qui
 * est preferable a en afficher un pour des devises imaginaires.
 */
export async function fetchCollectedCurrencies(): Promise<string[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("payments").select("currency").limit(2000);
  if (error || !data) return [];
  return [...new Set(data.map((row) => String(row.currency ?? "TND").toUpperCase()))].sort();
}
