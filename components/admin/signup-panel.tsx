"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRightIcon, UserRoundPlusIcon } from "lucide-react";

import { MiniMetric } from "@/components/admin/mini-metric";
import { Panel } from "@/components/admin/panel";
import { SignupChart } from "@/components/admin/signup-chart";
import { makeFormat } from "@/lib/format";
import { useAdminI18n } from "@/lib/i18n/admin-client";
import {
  signupTrend,
  type PeriodSignups,
  type SignupStep,
  type SignupViews,
} from "@/lib/queries/dashboard-signups";
import { cn } from "@/lib/utils";

const STEPS: SignupStep[] = ["jour", "semaine", "mois", "annee"];

/**
 * Le panneau « Nouvelles inscriptions », **selecteur de pas compris**.
 *
 * ⚠️⚠️ POURQUOI IL EST CLIENT ALORS QUE LA REGLE DU DEPOT MET L'ETAT DES
 * FILTRES DANS L'URL. Parce que la raison d'etre de cette regle — garder la
 * page serveur pour qu'elle re-interroge — est precisement ce qu'il fallait
 * eviter ici. Le selecteur etait fait de liens : chaque clic naviguait,
 * donc re-rendait la page ENTIERE cote serveur et refaisait
 * `get_admin_dashboard()`, `admin_dashboard_counts()` et le comptage des
 * files, soit deux secondes de reseau mesurees sur une connexion chaude,
 * pour regrouper autrement quelques dizaines de lignes deja lues. Les
 * quatre vues arrivent desormais ensemble (`signup_views`, migration
 * 202612160006) et le pas n'est plus qu'un index dans un objet deja la :
 * instantane, aucune requete, rien d'autre ne se redessine.
 *
 * ⚠️ L'URL RESTE PARTAGEABLE, SANS NAVIGUER. `history.replaceState` met
 * `?pas=` a jour sans declencher de rendu serveur — `router.replace` en
 * declencherait un, ce qui annulerait tout le gain. Un rechargement ou un
 * lien copie repart donc du bon pas, lu au serveur dans `initialStep`.
 *
 * ⚠️ LE REPLI RESTE SERVEUR. Sans la migration, `views` vaut `null` : le
 * panneau n'affiche alors qu'une vue, celle que le serveur a choisie, et
 * les onglets redeviennent des liens qui naviguent. Plus lent, jamais casse.
 */
export function SignupPanel({
  views,
  single,
  initialStep,
  period,
  directoryHref,
  stepHrefs,
}: {
  /** Les quatre pas, quand la base sait les rendre d'un coup. */
  views: SignupViews | null;
  /** La seule vue dont on dispose sinon — ou `null` si la base ne sait rien. */
  single: PeriodSignups | null;
  initialStep: SignupStep;
  period: number;
  directoryHref: string;
  /**
   * L'URL de chaque pas, pour le repli en liens.
   *
   * ⚠️ UN OBJET, PAS UNE FONCTION. Une fonction ne traverse pas la frontiere
   * serveur / client : React refuse de la serialiser (« Functions cannot be
   * passed directly to Client Components »), et l'ecran tombe a l'execution
   * sans que la compilation n'ait rien eu a redire. Les quatre URL sont des
   * chaines, calculees au serveur ou vit `i18n.path()`.
   */
  stepHrefs: Record<SignupStep, string>;
}) {
  const { locale, dict, fill } = useAdminI18n();
  const d = dict.dashboard;
  const { formatNumber, formatDate } = makeFormat(locale);

  const [step, setStep] = React.useState<SignupStep>(initialStep);

  const labels: Record<SignupStep, string> = {
    jour: d.signupsStepDay,
    semaine: d.signupsStepWeek,
    mois: d.signupsStepMonth,
    annee: d.signupsStepYear,
  };

  // La vue affichee : celle du pas choisi quand les quatre sont la, sinon
  // la seule que le serveur a rendue.
  const signups = views ? views[step] : single;
  // ⚠️ L'ONGLET SURLIGNE EST CELUI QUE LA BASE A REELLEMENT APPLIQUE, pas
  // celui qu'on a clique : dans le repli, le serveur peut avoir rendu un
  // autre pas, et surligner le pas clique ferait mentir le selecteur sur ce
  // qui est affiche. `signups.step` et non `signups.bucket` — « Jour » rend
  // des colonnes a l'unite « heure ».
  const activeStep = signups?.step ?? step;

  function choose(next: SignupStep) {
    if (!views) return; // repli : c'est le lien qui navigue
    setStep(next);
    // L'URL suit, sans rendu serveur. Next accepte `history.replaceState`
    // pour exactement cet usage.
    //
    // ⚠️ ON REPART DE L'ADRESSE VIVANTE, et on ne touche qu'a `pas`. La
    // requete etait reconstruite a partir des seuls parametres connus ici :
    // `?devise=` disparaissait a chaque changement de pas — un rechargement
    // repartait alors sur une autre devise que celle affichee — et le flux
    // ecrit etait celui du rendu serveur, donc perime des que le panneau
    // voisin en changeait sans naviguer.
    const query = new URLSearchParams(window.location.search);
    query.set("pas", next);
    window.history.replaceState(null, "", `${window.location.pathname}?${query}`);
  }

  const span = signups
    ? fill(d.since, { date: formatDate(signups.from) })
    : fill(d.lastDays, { days: period });
  const trend = signups ? signupTrend(signups.total, signups.previousTotal) : null;
  const share =
    signups && signups.allTimeTotal > 0
      ? Math.round((signups.total / signups.allTimeTotal) * 100)
      : null;

  return (
    <Panel className="flex flex-col p-4">
      <div className="flex flex-col justify-between gap-3 pb-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="flex items-center gap-2 font-heading text-base font-bold">
            <UserRoundPlusIcon className="size-4 text-brand" />
            {d.signupsTitle}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {d.signupsDesc} <span className="text-foreground">{span}</span>
          </p>
        </div>

        <nav
          aria-label={d.signupsStepLabel}
          className="-mx-1 flex shrink-0 items-center gap-0.5 self-start overflow-x-auto rounded-lg bg-accent p-0.5 px-1 sm:mx-0 sm:self-auto sm:px-0.5"
        >
          {STEPS.map((value) => {
            const current = activeStep === value;
            const className = cn(
              "micro-label inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1 rounded px-2.5 py-1 transition-colors sm:min-h-0",
              current ? "bg-muted font-bold text-brand" : "text-muted-foreground hover:text-foreground",
            );
            // Un bouton quand le changement est local, un lien quand il faut
            // encore naviguer : la difference est reelle, et un lien qui ne
            // mene nulle part ne doit pas s'afficher comme tel.
            return views ? (
              <button
                key={value}
                type="button"
                onClick={() => choose(value)}
                aria-current={current ? "true" : undefined}
                className={className}
              >
                {labels[value]}
              </button>
            ) : (
              <Link
                key={value}
                href={stepHrefs[value]}
                aria-current={current ? "page" : undefined}
                className={className}
              >
                {labels[value]}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="grid grid-cols-3 gap-2 rounded-lg bg-background/60 p-3 sm:gap-3">
        <MiniMetric
          label={d.signupsNew}
          value={signups ? formatNumber(signups.total) : "—"}
          hint={span}
          tone="brand"
        />
        {/* ⚠️ Zero precedent n'est pas « +100 % » : c'est l'absence de point
            de comparaison, et le dire autrement inventerait une
            progression. */}
        <MiniMetric
          label={d.signupsTrend}
          value={
            trend === null
              ? "—"
              : trend === "sans-precedent"
                ? d.noPrevious
                : `${trend > 0 ? "+" : ""}${formatNumber(trend)} %`
          }
          hint={
            signups
              ? fill(d.signupsPreviousHint, { count: formatNumber(signups.previousTotal) })
              : "—"
          }
        />
        <MiniMetric
          label={d.signupsShareLabel}
          value={share === null ? "—" : `${formatNumber(share)} %`}
          hint={
            signups ? fill(d.signupsTotalHint, { count: formatNumber(signups.allTimeTotal) }) : "—"
          }
        />
      </div>

      <div className="mt-3 flex-1 overflow-hidden rounded-lg bg-background">
        <SignupChart rows={signups?.rows ?? null} granularity={signups?.bucket} />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="text-xs text-muted-foreground">{d.signupsFootnote}</span>
        <Link
          href={directoryHref}
          className="inline-flex items-center gap-1 text-sm font-semibold text-brand hover:underline"
        >
          {d.manageDirectory}
          <ArrowRightIcon className="size-4" />
        </Link>
      </div>
    </Panel>
  );
}
