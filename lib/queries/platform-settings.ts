import { cache } from "react";

import { createClient } from "@/lib/supabase/server";
import type { CurrencyConversion, ExchangeRates } from "@/lib/currency-conversion";
import { ratesFromFeed, type RateFeed } from "@/lib/currency-rates";
import { RATE_FEED_TIMEOUT_MS, RATE_FEED_URL } from "@/lib/currency-feed";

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
export const fetchCurrencyConversion = cache(
  async function fetchCurrencyConversion(): Promise<CurrencyConversion> {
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

    const target = (data.display_currency as string | null) || null;
    const stored = readRates(data.exchange_rates);
    const fallback: CurrencyConversion = {
      target,
      rates: stored,
      updatedAt: (data.exchange_rates_updated_at as string | null) ?? null,
      source: (data.exchange_rates_source as string | null) ?? null,
    };
    if (!target) return fallback;

    // ⚠️⚠️ LES TAUX SONT RELEVES A LA LECTURE, PAS SUR UN CLIC. Un bouton
    // « relever les taux du jour » n'est pas un relevé automatique : il
    // laisse a quelqu'un la charge de se souvenir, et le jour ou personne
    // n'y pense l'ecran convertit au taux d'il y a trois semaines sans que
    // ce soit faux — juste vieux. Le barème est donc demande au rendu.
    //
    // ⚠️ UN APPEL PAR HEURE, PAS PAR AFFICHAGE. `revalidate` confie la
    // mise en cache a Next : tous les rendus d'une meme heure partagent la
    // meme reponse, et le fournisseur n'est appele qu'une fois. Un barème
    // quotidien ne gagne rien a etre demande plus souvent.
    const live = await fetchLiveRates(target);
    if (!live) return fallback;

    return {
      target,
      // Le barème stocke sert de SOCLE : une devise que le fournisseur ne
      // cote pas, mais dont un administrateur a saisi le taux a la main,
      // ne doit pas disparaitre parce que le relevé a reussi.
      rates: { ...stored, ...live.rates },
      updatedAt: live.asOf ?? fallback.updatedAt,
      source: live.provider ?? fallback.source,
    };
  },
);

/** Les taux d'une colonne `jsonb`, nettoyes de ce qui n'est pas utilisable. */
function readRates(value: unknown): ExchangeRates {
  const raw = (value ?? {}) as Record<string, unknown>;
  const rates: ExchangeRates = {};
  for (const [code, entry] of Object.entries(raw)) {
    const rate = typeof entry === "string" ? Number(entry) : entry;
    // Le garde de la base l'impose deja ; on refuse simplement de propager
    // une valeur inutilisable si elle etait passee avant lui.
    if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) {
      rates[code.toUpperCase()] = rate;
    }
  }
  return rates;
}

/**
 * Le barème du jour chez le fournisseur, ou `null`.
 *
 * ⚠️ NE LEVE JAMAIS ET NE BLOQUE JAMAIS L'ECRAN. Un fournisseur muet fait
 * retomber l'appelant sur les taux stockes, avec LEUR date : vieux et dates
 * vaut mieux que pas d'ecran du tout. C'est aussi pourquoi le resultat est
 * `null` plutot qu'un objet vide — un barème vide se confondrait avec un
 * barème ou rien n'est cote.
 */
async function fetchLiveRates(target: string) {
  try {
    const response = await fetch(`${RATE_FEED_URL}${encodeURIComponent(target)}`, {
      // Un barème quotidien : une heure de cache partage suffit, et evite
      // d'appeler le fournisseur a chaque rendu de chaque ecran.
      next: { revalidate: 3600 },
      // ⚠️ ET UN DELAI MAXIMUM. `fetch` n'en pose aucun : un fournisseur qui
      // accepte la connexion puis se tait tenait l'ecran des finances
      // indefiniment, cette lecture etant sur le chemin du rendu. L'abandon
      // leve, et le `catch` ci-dessous rend `null` — donc les taux stockes.
      signal: AbortSignal.timeout(RATE_FEED_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const feed = (await response.json()) as RateFeed;
    // ⚠️ TOUTES LES DEVISES QUE LE BARÈME COTE, pas une liste choisie. La
    // lecture ne sait pas lesquelles la plateforme encaisse — c'est une
    // requete de plus, sur le chemin d'un affichage — et une liste vide ne
    // retiendrait RIEN : le relevé serait silencieusement sans effet, et
    // l'ecran retomberait sur les taux stockes en croyant les avoir
    // rafraichis. Les retenir toutes ne coute rien : `convertTotals()` ne
    // consulte que les devises reellement presentes dans les montants.
    const parsed = ratesFromFeed(feed, target, Object.keys(feed.rates ?? {}));
    if ("error" in parsed) return null;
    return parsed;
  } catch {
    return null;
  }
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
