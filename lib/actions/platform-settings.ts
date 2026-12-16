"use server";

import { revalidatePath } from "next/cache";

import { makeErrors, fail, ok, type ActionResult } from "@/lib/actions/result";
import { logAdminAction, requirePermission } from "@/lib/auth";
import { getRequestAdminI18n } from "@/lib/i18n/admin";
import { parseRates } from "@/lib/currency-conversion";
import { ratesFromFeed, roundRates, type RateFeed } from "@/lib/currency-rates";
import { SCOUT_DAY_NOTICE_MAX, SCOUT_DAY_NOTICE_MIN } from "@/lib/platform-settings";
import { createClient } from "@/lib/supabase/server";

/**
 * Le preavis minimum exige d'un organisateur de Scout Day (demande client du
 * 2026-10-07).
 *
 * `events.validate` et non `events.manage` : c'est une regle de plateforme
 * qui s'impose a tous les professionnels, posee par la meme main que la
 * validation des evenements, et la policy `platform_settings_write` demande
 * `is_super_admin()`. Les deux gardes repondent donc pareil — un bouton visible
 * est un bouton que l'action et la base acceptent toutes les deux.
 */
export async function setScoutDayMinNotice(formData: FormData): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();
  const admin = await requirePermission("events.validate");

  const raw = String(formData.get("days") ?? "").trim();
  const days = Number(raw);
  if (
    !raw ||
    !Number.isInteger(days) ||
    days < SCOUT_DAY_NOTICE_MIN ||
    days > SCOUT_DAY_NOTICE_MAX
  ) {
    return fail(
      i18n.t("Indiquez un nombre entier de jours, entre {min} et {max}.", {
        min: SCOUT_DAY_NOTICE_MIN,
        max: SCOUT_DAY_NOTICE_MAX,
      }),
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("platform_settings")
    .upsert(
      {
        id: true,
        scout_day_min_notice_days: days,
        updated_at: new Date().toISOString(),
        updated_by: admin.userId,
      },
      { onConflict: "id" },
    )
    // ⚠️ `.select("id")` : mesure sur un Postgres jetable, l'ecriture d'un
    // compte qui n'est pas super administrateur **reussit sans rien changer** —
    // la RLS filtre la ligne, l'update porte sur zero ligne, et PostgREST
    // repond « succes ». Sans ce controle l'ecran annoncerait un preavis pose
    // que la base n'a jamais enregistre.
    .select("id");

  if (error) {
    if (error.code === "42P01") {
      return fail(
        i18n.t("Reglage indisponible : appliquez la migration 202610070001_scout_day_min_notice.sql. Sans elle, aucun preavis n'est exige des organisateurs."),
      );
    }
    // ⚠️ Le cas qui arrive vraiment : `requirePermission()` laisse passer un
    // code que le referentiel RBAC ne connait pas encore (degrade ouvert,
    // documente dans CLAUDE.md), mais la policy `platform_settings_write`,
    // elle, demande `is_super_admin()`. L'ecart se lit « 42501 » et le message
    // generique parlerait d'une policy manquante, ce qui enverrait chercher
    // au mauvais endroit.
    if (error.code === "42501" && /platform_settings/.test(error.message)) {
      return fail(
        i18n.t("Reglage refuse par la base de donnees : il est reserve au super administrateur. Rien n'a ete enregistre."),
      );
    }
    return fail(makeErrors(i18n.locale).describeError(error));
  }
  if (!data?.length) {
    return fail(
      i18n.t("Aucune ligne modifiee : la base de donnees reserve ce reglage au super administrateur. Rien n'a ete enregistre."),
    );
  }

  // La cible du geste est le reglage lui-meme : `platform_settings` n'a qu'une
  // ligne, identifiee par un booleen, et il n'y a donc pas d'identifiant a
  // tracer. Le journal est retire depuis la migration mobile 0045 — l'appel
  // reste en place, comme partout ailleurs, pour qu'il se remplisse de
  // lui-meme s'il revient.
  await logAdminAction("set_scout_day_min_notice", "platform_setting", "scout_day_min_notice_days", {
    days,
  });
  revalidatePath("/[locale]/admin", "layout");

  return ok(
    days > 0
      ? i18n.t("Preavis enregistre : un organisateur ne peut plus deposer un Scout Day a moins de {days} jour(s).", { days })
      : i18n.t("Preavis desactive : un organisateur peut deposer un Scout Day pour n'importe quelle date a venir."),
  );
}


/**
 * La devise de presentation et ses taux de change.
 *
 * ⚠️ MEME GARDE QUE LE PREAVIS : `events.validate`, le droit du super
 * administrateur, parce que la policy `platform_settings_write` exige
 * `is_super_admin()`. Un bouton visible doit etre un bouton que l'action et
 * la base acceptent toutes les deux.
 *
 * ⚠️ UNE SAISIE FAUTIVE EST REFUSEE EN BLOC. Enregistrer les taux lisibles
 * et jeter les autres laisserait l'administrateur croire son barème complet,
 * et le total omettrait une devise sans que rien n'explique pourquoi.
 */
export async function setCurrencyConversion(formData: FormData): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();
  const admin = await requirePermission("events.validate");

  const target = String(formData.get("display_currency") ?? "").trim().toUpperCase();
  if (target && !/^[A-Z]{3}$/.test(target)) {
    return fail(i18n.t("La devise s'ecrit en trois lettres, par exemple EUR."));
  }

  const parsed = parseRates(String(formData.get("exchange_rates") ?? ""));
  if ("invalid" in parsed) {
    return fail(
      i18n.t("Taux illisible : « {entry} ». Attendu : USD=0.92, TND=0.29.", {
        entry: parsed.invalid,
      }),
    );
  }

  // ⚠️ POSER UNE DEVISE SANS AUCUN TAUX N'EST PAS UNE ERREUR : seule la
  // devise cible elle-meme serait convertie (a 1), et l'ecran nommerait
  // toutes les autres comme non comptees. C'est un etat transitoire lisible,
  // pas un etat faux — le refuser empecherait de poser la devise avant
  // d'avoir les taux sous la main.

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("platform_settings")
    .upsert(
      {
        id: true,
        display_currency: target || null,
        exchange_rates: parsed.rates,
        exchange_rates_updated_at: new Date().toISOString(),
        // Saisie a la main : pas de fournisseur a citer.
        exchange_rates_source: null,
        updated_at: new Date().toISOString(),
        updated_by: admin.userId,
      },
      { onConflict: "id" },
    )
    // ⚠️ `.select("id")` : la RLS ecarte la ligne d'un compte qui n'est pas
    // super administrateur, l'ecriture porte sur zero ligne, et PostgREST
    // repond « succes ». Sans ce controle l'ecran annoncerait un barème que
    // la base n'a jamais enregistre.
    .select("id");

  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!data?.length) {
    return fail(i18n.t("Aucune ligne modifiee : les taux n'ont pas ete enregistres."));
  }

  await logAdminAction("set_currency_conversion", "platform_settings", "true", {
    display_currency: target || null,
    rates: parsed.rates,
  });
  revalidatePath("/[locale]/admin", "layout");
  return ok(
    target
      ? i18n.t("Montants presentes en {currency}.", { currency: target })
      : i18n.t("Conversion desactivee : chaque devise garde sa ligne."),
  );
}


/**
 * Le fournisseur public des taux. Gratuit, sans cle, barème quotidien, et
 * il cote le dinar tunisien — ce que les taux de reference de la BCE ne
 * font pas, leur liste s'arretant a vingt-neuf devises.
 */
const RATE_FEED_URL = "https://open.er-api.com/v6/latest/";

/**
 * Releve le barème du fournisseur pour `target`, pour les seules devises
 * encaissees par la plateforme.
 *
 * Partage par les deux gestes — choisir la devise, et rafraichir les taux —
 * parce que deux implementations de la meme regle finissent toujours par
 * diverger, et celle-ci decide d'un chiffre d'argent.
 */
async function fetchRatesFor(
  supabase: Awaited<ReturnType<typeof createClient>>,
  target: string,
  existing: Record<string, unknown>,
) {
  const { data: rows } = await supabase.from("payments").select("currency").limit(2000);
  const wanted = [
    ...new Set([
      ...(rows ?? []).map((row) => String(row.currency ?? "TND").toUpperCase()),
      ...Object.keys(existing),
    ]),
  ];

  let feed: RateFeed | null = null;
  try {
    // `no-store` : un taux mis en cache serait un taux perime affiche comme
    // frais.
    const response = await fetch(`${RATE_FEED_URL}${encodeURIComponent(target)}`, {
      cache: "no-store",
    });
    if (response.ok) feed = (await response.json()) as RateFeed;
  } catch {
    feed = null;
  }

  return ratesFromFeed(feed, target, wanted);
}


/**
 * Releve les taux chez le fournisseur et les enregistre.
 *
 * ⚠️ SEULES LES DEVISES REELLEMENT ENCAISSEES SONT RELEVEES. Le barème en
 * cote cent soixante-six ; en stocker autant ferait un reglage illisible
 * dont cent soixante-quatre lignes ne servent a rien, et donnerait
 * l'illusion que la plateforme encaisse partout.
 *
 * ⚠️ RIEN N'EST ECRIT SI LA REPONSE N'EST PAS EXPLOITABLE. Un demi-barème
 * enregistre serait pire que pas de barème du tout : l'ecran annoncerait
 * des taux a jour en en omettant. Les anciens taux restent alors en place,
 * avec leur date — vieux et dates vaut mieux que neufs et faux.
 */
export async function refreshCurrencyRates(): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();
  const admin = await requirePermission("events.validate");
  const supabase = await createClient();

  const { data: settings } = await supabase
    .from("platform_settings")
    .select("display_currency, exchange_rates")
    .eq("id", true)
    .maybeSingle();

  const target = (settings?.display_currency as string | null) ?? "";
  if (!target) {
    return fail(i18n.t("Indiquez d'abord la devise affichee, puis relevez les taux."));
  }

  const parsed = await fetchRatesFor(
    supabase,
    target,
    (settings?.exchange_rates ?? {}) as Record<string, unknown>,
  );
  if ("error" in parsed) {
    return fail(
      parsed.error === "mismatch"
        ? i18n.t("Le fournisseur n'a pas repondu dans la devise demandee. Taux inchanges.")
        : i18n.t("Le fournisseur de taux n'a pas repondu. Les taux precedents sont conserves."),
    );
  }

  const rates = roundRates(parsed.rates);
  if (!Object.keys(rates).length) {
    return fail(i18n.t("Aucun taux exploitable n'a ete releve. Taux inchanges."));
  }

  const { data: saved, error } = await supabase
    .from("platform_settings")
    .upsert(
      {
        id: true,
        exchange_rates: rates,
        // ⚠️ L'HORODATAGE DU FOURNISSEUR, pas celui du clic : le barème est
        // quotidien, et dater du clic annoncerait un taux plus frais qu'il
        // ne l'est.
        exchange_rates_updated_at: parsed.asOf
          ? new Date(parsed.asOf).toISOString()
          : new Date().toISOString(),
        exchange_rates_source: parsed.provider ?? RATE_FEED_URL,
        updated_at: new Date().toISOString(),
        updated_by: admin.userId,
      },
      { onConflict: "id" },
    )
    .select("id");

  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!saved?.length) {
    return fail(i18n.t("Aucune ligne modifiee : les taux n'ont pas ete enregistres."));
  }

  await logAdminAction("refresh_currency_rates", "platform_settings", "true", {
    rates,
    source: parsed.provider,
    missing: parsed.missing,
  });
  revalidatePath("/[locale]/admin", "layout");

  // ⚠️ Les devises non cotees sont DITES. Les taire ferait croire le barème
  // complet, et le total les omettrait sans que rien ne l'explique.
  return ok(
    parsed.missing.length
      ? i18n.t("Taux releves. Non cotees par le fournisseur : {list} — a saisir a la main.", {
          list: parsed.missing.join(", "),
        })
      : i18n.t("Taux releves chez le fournisseur."),
  );
}


/**
 * **Le geste principal** : l'administration choisit la devise d'affichage,
 * et les taux suivent.
 *
 * ⚠️ UN SEUL GESTE, PARCE QUE LES DEUX MOITIES N'ONT PAS DE SENS SEPAREES.
 * Poser une devise sans ses taux donne un ecran qui annonce « EUR » et ne
 * convertit rien ; relever des taux sans devise n'affiche rien du tout. Les
 * enchainer ici evite a l'administrateur de tenir lui-meme une sequence
 * dont l'etat intermediaire est faux.
 *
 * ⚠️ SI LE FOURNISSEUR EST MUET, LA DEVISE N'EST PAS POSEE NON PLUS. Un
 * ecran qui afficherait « montants en EUR » sans taux presenterait des
 * sommes non converties sous une etiquette EUR — exactement le defaut que
 * 202612160007 a retire. Mieux vaut refuser le changement et le dire.
 */
export async function setDisplayCurrency(formData: FormData): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();
  const admin = await requirePermission("events.validate");
  const supabase = await createClient();

  const target = String(formData.get("display_currency") ?? "").trim().toUpperCase();

  // Vider la devise est un choix legitime : chaque devise reprend sa ligne.
  if (!target) {
    const { data, error } = await supabase
      .from("platform_settings")
      .upsert(
        {
          id: true,
          display_currency: null,
          updated_at: new Date().toISOString(),
          updated_by: admin.userId,
        },
        { onConflict: "id" },
      )
      .select("id");
    if (error) return fail(makeErrors(i18n.locale).describeError(error));
    if (!data?.length) return fail(i18n.t("Aucune ligne modifiee : les taux n'ont pas ete enregistres."));
    await logAdminAction("set_display_currency", "platform_settings", "true", { currency: null });
    revalidatePath("/[locale]/admin", "layout");
    return ok(i18n.t("Conversion desactivee : chaque devise garde sa ligne."));
  }

  if (!/^[A-Z]{3}$/.test(target)) {
    return fail(i18n.t("La devise s'ecrit en trois lettres, par exemple EUR."));
  }

  const { data: settings } = await supabase
    .from("platform_settings")
    .select("exchange_rates")
    .eq("id", true)
    .maybeSingle();

  const parsed = await fetchRatesFor(
    supabase,
    target,
    (settings?.exchange_rates ?? {}) as Record<string, unknown>,
  );
  if ("error" in parsed) {
    return fail(
      parsed.error === "mismatch"
        ? i18n.t("Le fournisseur n'a pas repondu dans la devise demandee. Taux inchanges.")
        : i18n.t("Le fournisseur de taux n'a pas repondu. Les taux precedents sont conserves."),
    );
  }

  const rates = roundRates(parsed.rates);
  const { data, error } = await supabase
    .from("platform_settings")
    .upsert(
      {
        id: true,
        display_currency: target,
        exchange_rates: rates,
        exchange_rates_updated_at: parsed.asOf
          ? new Date(parsed.asOf).toISOString()
          : new Date().toISOString(),
        exchange_rates_source: parsed.provider ?? RATE_FEED_URL,
        updated_at: new Date().toISOString(),
        updated_by: admin.userId,
      },
      { onConflict: "id" },
    )
    .select("id");

  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!data?.length) {
    return fail(i18n.t("Aucune ligne modifiee : les taux n'ont pas ete enregistres."));
  }

  await logAdminAction("set_display_currency", "platform_settings", "true", {
    currency: target,
    rates,
    missing: parsed.missing,
  });
  revalidatePath("/[locale]/admin", "layout");

  return ok(
    parsed.missing.length
      ? i18n.t("Montants presentes en {currency}. Non cotees : {list} — a saisir a la main.", {
          currency: target,
          list: parsed.missing.join(", "),
        })
      : i18n.t("Montants presentes en {currency}, aux taux du jour.", { currency: target }),
  );
}
