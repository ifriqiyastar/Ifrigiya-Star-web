"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRightIcon, TrendingUpIcon } from "lucide-react";

import { MiniMetric } from "@/components/admin/mini-metric";
import { Panel } from "@/components/admin/panel";
import { makeFormat } from "@/lib/format";
import { useAdminI18n } from "@/lib/i18n/admin-client";
import { cn } from "@/lib/utils";

export const FLUX_VALUES = ["tous", "scout_days", "abonnements"] as const;
export type Flux = (typeof FLUX_VALUES)[number];

/** Une ligne de la serie, deja cadree sur une seule devise. */
export type FluxRow = {
  bucket: string | null;
  abonnement: number;
  scoutDay: number;
  abonnementTx: number;
  scoutDayTx: number;
};

/**
 * Le panneau « Revenus & flux financiers », **selecteur de flux compris**.
 *
 * ⚠️⚠️ POURQUOI IL EST CLIENT ALORS QUE LA REGLE DU DEPOT MET L'ETAT DES
 * FILTRES DANS L'URL — exactement la raison de `SignupPanel`, et le meme
 * ecran. Les trois onglets etaient des liens : chaque clic naviguait, donc
 * re-rendait le tableau de bord ENTIER cote serveur — `get_admin_dashboard()`,
 * `admin_dashboard_counts()`, le comptage des files, les revenus — soit
 * environ deux secondes de reseau mesurees sur une connexion chaude, pour
 * retirer une serie d'un total deja calcule. Le filtre de flux ne demande
 * RIEN a la base : il met a zero l'une des deux series (cf. `chartRows` dans
 * la page) et refait quelques additions. Il est donc rendu ici, instantane.
 *
 * ⚠️ L'URL RESTE PARTAGEABLE, SANS NAVIGUER. `history.replaceState` met
 * `?flux=` a jour sans declencher de rendu serveur — `router.replace` en
 * declencherait un, ce qui annulerait tout le gain. Next tient
 * `useSearchParams()` a jour apres un `replaceState`, donc le selecteur de
 * periode et le panneau des inscriptions, qui lisent l'adresse vivante,
 * emportent le flux choisi. Un rechargement ou un lien copie repart du bon
 * onglet, lu au serveur dans `initialFlux`.
 *
 * ⚠️ LES TROIS GRAPHIQUES SONT RENDUS AU SERVEUR, et le client n'en choisit
 * qu'un. `RevenueChart` est un composant serveur (il lit le dictionnaire) :
 * le porter ici pour trois series deja calculees aurait coute plus que les
 * quelques lignes de balisage qu'il rend.
 */
export function FluxPanel({
  series,
  initialFlux,
  currencyLabel,
  currencies,
  charts,
  revenueSpan,
  success,
  journalHref,
}: {
  series: FluxRow[];
  initialFlux: Flux;
  /** La devise du cadrage, ou `null` quand le repli mensuel n'en nomme aucune. */
  currencyLabel: string | null;
  /** Les pastilles de devise, hrefs calcules au serveur (`i18n.path()`). */
  currencies: { code: string; label: string; href: string; active: boolean }[];
  charts: Record<Flux, React.ReactNode>;
  revenueSpan: string;
  /** Le taux de reussite ne suit PAS le flux : il porte sur les paiements. */
  success: { succeeded: number; total: number; periodScoped: boolean };
  journalHref: string;
}) {
  const { locale, dict, fill } = useAdminI18n();
  const d = dict.dashboard;
  const { formatAmount, formatNumber } = makeFormat(locale);

  const [flux, setFlux] = React.useState<Flux>(initialFlux);

  const labels: Record<Flux, string> = {
    tous: d.fluxAll,
    scout_days: d.fluxScoutDays,
    abonnements: d.fluxSubscriptions,
  };

  function choose(next: Flux) {
    setFlux(next);
    // ⚠️ ON REPART DE L'ADRESSE VIVANTE, et on ne touche qu'a `flux` : la
    // reconstruire a partir des seuls parametres connus ici effacerait ceux
    // des voisins — la devise choisie, le pas des inscriptions — et un
    // rechargement serait reparti sur autre chose que ce qui etait affiche.
    const query = new URLSearchParams(window.location.search);
    if (next === "tous") query.delete("flux");
    else query.set("flux", next);
    const search = query.toString();
    window.history.replaceState(
      null,
      "",
      search ? `${window.location.pathname}?${search}` : window.location.pathname,
    );
  }

  // Le filtre ne masque pas des barres : il retire la serie ecartee du total
  // comme du graphique, pour que le chiffre affiche corresponde a ce qu'on
  // voit.
  const total = series.reduce(
    (acc, row) =>
      acc +
      (flux === "scout_days" ? 0 : row.abonnement) +
      (flux === "abonnements" ? 0 : row.scoutDay),
    0,
  );
  /**
   * ⚠️ LE NUMERATEUR ET LE DENOMINATEUR DU PANIER MOYEN SORTENT DE LA MEME
   * FENETRE ET DU MEME FILTRE. Ils n'en sortaient pas : le montant etait
   * filtre sur la periode, le nombre de transactions etait compte sur TOUT
   * l'historique. Le panier moyen etait donc mecaniquement sous-estime, et
   * d'autant plus que la periode etait courte.
   */
  const transactions = series.reduce(
    (acc, row) =>
      acc +
      (flux === "scout_days" ? 0 : row.abonnementTx) +
      (flux === "abonnements" ? 0 : row.scoutDayTx),
    0,
  );

  return (
    <Panel className="flex flex-col p-4 lg:col-span-8">
      <div className="flex flex-col justify-between gap-3 pb-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="flex items-center gap-2 font-heading text-base font-bold">
            <TrendingUpIcon className="size-4 text-brand" />
            {d.fluxTitle}
          </h2>
          {/* La periode mesuree est ecrite ici, une fois, au-dessus des trois
              mesures et du graphique qu'elle gouverne. */}
          <p className="mt-0.5 text-xs text-muted-foreground">
            {d.fluxDesc} <span className="text-foreground">{revenueSpan}</span>
          </p>
        </div>
        {/* Des boutons, et non plus des liens : il n'y a nulle part ou aller.
            Plus d'indicateur d'attente non plus — il n'y a plus d'attente. */}
        <div
          role="group"
          aria-label={d.fluxTitle}
          className="-mx-1 flex shrink-0 items-center gap-0.5 self-start overflow-x-auto rounded-lg bg-accent p-0.5 px-1 sm:mx-0 sm:self-auto sm:px-0.5"
        >
          {FLUX_VALUES.map((value) => (
            <button
              key={value}
              type="button"
              // `aria-pressed` et non `role="tab"` : il n'y a pas de panneau
              // d'onglets a annoncer, c'est un groupe de bascules qui cadrent
              // les memes chiffres.
              aria-pressed={flux === value}
              onClick={() => choose(value)}
              className={cn(
                "micro-label inline-flex min-h-9 shrink-0 items-center gap-1 rounded px-2.5 py-1 transition-colors sm:min-h-0",
                flux === value
                  ? "bg-muted font-bold text-brand"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {labels[value]}
            </button>
          ))}
        </div>
      </div>

      {/* ⚠️ UNE BARRE EMPILEE NE PEUT REPRESENTER QU'UNE SEULE UNITE : le
          graphique est cadre sur une devise, et ces pastilles disent laquelle.
          Elles n'apparaissent que si le projet encaisse dans plusieurs devises
          — ce qui, pour un projet a devise unique, ne change rien a l'ecran.
          Des liens, eux : changer de devise demande les taux, donc le serveur. */}
      {currencies.length > 1 ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="micro-label text-muted-foreground">{d.revenueCurrency}</span>
          {currencies.map((entry) => (
            <Link
              key={entry.code || "inconnue"}
              href={entry.href}
              aria-current={entry.active ? "page" : undefined}
              className={cn(
                "micro-label inline-flex items-center gap-1 rounded px-2 py-1 transition-colors",
                entry.active
                  ? "bg-muted font-bold text-brand"
                  : "bg-accent text-muted-foreground hover:text-foreground",
              )}
            >
              {entry.label}
            </Link>
          ))}
        </div>
      ) : null}

      {/* Trois mesures avant la courbe. Les deux premieres suivent le filtre
          de flux : le « revenu brut » affiche est celui des barres visibles. */}
      <div className="grid grid-cols-3 gap-2 rounded-lg bg-background/60 p-3 sm:gap-3">
        <MiniMetric
          label={d.grossRevenue}
          value={formatAmount(total, currencyLabel)}
          hint={revenueSpan}
        />
        <MiniMetric
          label={d.averageBasket}
          value={transactions ? formatAmount(total / transactions, currencyLabel) : "—"}
          hint={fill(d.basketHint, { count: formatNumber(transactions) })}
        />
        <MiniMetric
          label={d.successRate}
          value={
            success.total ? `${Math.round((success.succeeded / success.total) * 100)} %` : "—"
          }
          // Sans la fonction, ce taux reste celui de tout l'historique : le
          // libelle le dit plutot que de le laisser passer pour un chiffre de
          // periode.
          hint={fill(success.periodScoped ? d.successHint : d.successHintAll, {
            ok: formatNumber(success.succeeded),
            total: formatNumber(success.total),
          })}
          tone="brand"
        />
      </div>

      <div className="mt-3 flex-1 overflow-hidden rounded-lg bg-background">{charts[flux]}</div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="text-xs text-muted-foreground">{d.fluxFootnote}</span>
        <Link
          href={journalHref}
          className="inline-flex items-center gap-1 text-sm font-semibold text-brand hover:underline"
        >
          {d.paymentJournal}
          <ArrowRightIcon className="size-4" />
        </Link>
      </div>
    </Panel>
  );
}
