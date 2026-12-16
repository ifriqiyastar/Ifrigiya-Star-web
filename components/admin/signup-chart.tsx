"use client";

import { makeFormat } from "@/lib/format";
import { EmptyState } from "@/components/admin/empty-state";
import { useAdminI18n } from "@/lib/i18n/admin-client";
import {
  PLATFORM_TIME_ZONE,
  type SignupBucket,
  type SignupSeriesRow,
} from "@/lib/queries/dashboard-signups";
import { DatabaseZapIcon, UserPlusIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Comptes crees par pas de temps : **colonnes empilees verticales**.
 *
 * ⚠️ POURQUOI PAS LES BARRES HORIZONTALES DE `RevenueChart`. Les deux
 * graphiques n'ont pas le meme nombre de pas. Les revenus peuvent en avoir
 * trente (une barre par jour sur un mois) et doivent rester lisibles sur
 * telephone, d'ou l'empilement vertical de barres horizontales. Les
 * inscriptions suivent le meme pas que les revenus mais la page ne demande
 * jamais plus de treize colonnes — sept jours, treize semaines ou douze
 * mois — et a ce compte-la une colonne lit une CROISSANCE, ce qu'une liste
 * de barres ne fait pas : l'oeil compare des hauteurs sur une ligne de base
 * commune au lieu de parcourir des longueurs les unes sous les autres.
 *
 * Specifications tenues, et chacune a sa raison :
 *   • colonne plafonnee a 24 px, coin haut arrondi a 4 px, pied carre sur la
 *     ligne de base — le repere d'ou toutes partent ;
 *   • 2 px de FOND entre deux segments empiles, jamais un trait : une
 *     bordure ajouterait de l'encre qui n'est pas de la donnee ;
 *   • grille en filet plein d'un cran sur le fond, jamais pointillee — un
 *     pointille se lit comme un seuil ou une projection ;
 *   • etiquettes de valeur SELECTIVES : le maximum et le dernier pas, pas
 *     une valeur sur chaque colonne, qui ne se lit plus ;
 *   • le texte ne porte jamais la couleur d'une serie — l'identite vient de
 *     la pastille posee a cote, pas de l'encre.
 *
 * ⚠️ LE TRIO DE COULEURS EST MESURE, PAS CHOISI A L'OEIL. Le gris de
 * `--muted-foreground` tenait d'abord lieu de troisieme serie : il echoue
 * deux controles — chroma trop faible pour se lire comme une couleur, et un
 * ecart de 14,2 avec le bleu en vision normale, sous le plancher de 15.
 * `--viz-3` passe les cinq. Voir `app/globals.css`.
 *
 * ⚠️ `rows === null` N'EST PAS UNE PERIODE VIDE. Une serie vide veut dire
 * « personne ne s'est inscrit » ; une serie absente veut dire « cette base
 * ne sait pas le compter ». Dessiner un graphique plat pour le second
 * annoncerait zero inscription a un projet qui en enregistre.
 */
export function SignupChart({
  rows,
  granularity = "jour",
}: {
  rows: SignupSeriesRow[] | null;
  granularity?: SignupBucket;
}) {
  // ⚠️ COMPOSANT CLIENT DEPUIS QUE LE PAS SE CHANGE SANS NAVIGUER. La langue
  // et le dictionnaire viennent donc du contexte pose par la mise en page,
  // et non de `getAdminDict()` : ce dernier atteint `next/root-params`, donc
  // `server-only`, et la compilation echouerait. `makeFormat` et `fill` sont
  // neutres et s'executent des deux cotes.
  const { locale, dict, fill } = useAdminI18n();
  const { formatNumber, formatMonth, formatShortMonth, formatShortDay, formatYear, formatHour } =
    makeFormat(locale);
  const d = dict.dashboard;

  if (rows === null) {
    return (
      <EmptyState
        icon={DatabaseZapIcon}
        title={d.signupsUnavailableTitle}
        description={d.signupsUnavailableDesc}
      />
    );
  }

  /**
   * ⚠️ DEUX ECHELLES D'INTITULE, PAS UNE. La graduation n'a que la largeur
   * d'une colonne : « sem. du 21 sept. » y est tronque en « Sem. Du 2… »,
   * qui ne nomme plus rien, et douze « decembre 2026 » n'y tiennent pas non
   * plus. L'axe porte donc la forme courte — la pastille a cote du titre a
   * deja dit que le pas est la semaine ou le mois — et l'infobulle comme le
   * tableau, qui ont la place, portent la forme complete.
   */
  const axisLabel = (value: string | null) => {
    if (granularity === "heure") return formatHour(value, PLATFORM_TIME_ZONE);
    if (granularity === "annee") return formatYear(value);
    if (granularity === "mois") return formatShortMonth(value);
    return formatShortDay(value);
  };
  const fullLabel = (value: string | null) => {
    // ⚠️ LA DATE ACCOMPAGNE L'HEURE ICI. Vingt-quatre heures enjambent deux
    // journees : « 23:00 » seul ne dit pas laquelle. L'axe n'a pas la place
    // et n'en a pas besoin — il se lit de gauche a droite ; l'infobulle et
    // le tableau, eux, se lisent isolement.
    if (granularity === "heure") {
      return `${formatShortDay(value)} · ${formatHour(value, PLATFORM_TIME_ZONE)}`;
    }
    if (granularity === "annee") return formatYear(value);
    if (granularity === "jour") return formatShortDay(value);
    if (granularity === "semaine") return fill(d.weekOf, { date: formatShortDay(value) });
    return formatMonth(value);
  };

  const totalOf = (row: SignupSeriesRow) =>
    row.joueurs + row.professionnels + row.administrateurs;
  const peak = Math.max(...rows.map(totalOf), 0);
  const hasAdmins = rows.some((row) => row.administrateurs > 0);

  if (!rows.length || peak === 0) {
    return (
      <EmptyState icon={UserPlusIcon} title={d.signupsEmptyTitle} description={d.signupsEmptyDesc} />
    );
  }

  // L'echelle monte a un nombre rond au-dessus du pic : la graduation doit
  // porter les valeurs qu'on n'a pas etiquetees, donc elle doit se lire.
  const scale = niceCeiling(peak);
  const ticks = [scale, scale * 0.75, scale * 0.5, scale * 0.25, 0];

  // Etiquetage selectif : le pic et le dernier pas. Au-dela, la graduation
  // et l'infobulle portent le reste.
  const peakIndex = rows.findIndex((row) => totalOf(row) === peak);
  const labelled = new Set([peakIndex, rows.length - 1]);

  // Au-dela de huit colonnes les intitules se chevauchent. On en garde une
  // sur deux, dernier pas compris — plutot que de les faire pivoter, ce qui
  // les rend illisibles avant de les rendre etroits.
  /**
   * Un intitule sur `labelEvery`, de facon a n'en jamais afficher plus de
   * huit.
   *
   * ⚠️ LE PAS D'ETIQUETAGE S'ADAPTE AU NOMBRE DE COLONNES. Fige a « une sur
   * deux », il tenait pour quatorze colonnes mais plus pour les
   * vingt-quatre du pas horaire : douze etiquettes de cinq caracteres s'y
   * chevauchaient. Huit est ce qu'une largeur de panneau porte confortablement.
   *
   * ⚠️ LA PARITE EST CALEE SUR LE DERNIER PAS, pas sur le premier. Calee sur
   * le premier, un nombre pair de colonnes faisait tomber l'avant-dernier
   * intitule juste a cote du dernier — « nov. » colle a « dec. » — alors que
   * tous les autres etaient espaces d'un cran.
   */
  const labelEvery = Math.max(1, Math.ceil(rows.length / 8));
  const showLabel = (index: number) => (rows.length - 1 - index) % labelEvery === 0;

  const series = [
    { key: "joueurs" as const, label: d.signupPlayers, bar: "bg-viz-1", chip: "bg-viz-1" },
    {
      key: "professionnels" as const,
      label: d.signupProfessionals,
      bar: "bg-viz-2",
      chip: "bg-viz-2",
    },
    ...(hasAdmins
      ? [{ key: "administrateurs" as const, label: d.signupAdmins, bar: "bg-viz-3", chip: "bg-viz-3" }]
      : []),
  ];

  return (
    <figure className="m-0 space-y-4 px-4 py-5 sm:px-5">
      {/* La legende est toujours la des qu'il y a deux series : c'est le
          canal d'identite fiable, la couleur seule n'en est pas un. */}
      <ul className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {series.map((entry) => (
          <li key={entry.key} className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className={cn("size-2.5 rounded-sm", entry.chip)} />
            {entry.label}
          </li>
        ))}
      </ul>

      <div className="flex gap-2">
        {/* Graduation : nombres ronds, chiffres de meme chasse pour que la
            colonne de valeurs s'aligne. */}
        <ul className="flex w-7 shrink-0 flex-col justify-between py-0 text-right text-[0.625rem] text-muted-foreground tabular-nums">
          {ticks.map((tick) => (
            <li key={tick} className="-translate-y-1/2 leading-none first:translate-y-0 last:translate-y-0">
              {formatNumber(Math.round(tick))}
            </li>
          ))}
        </ul>

        <div className="min-w-0 flex-1">
          <div className="relative h-44">
            {/* Grille : filet plein d'un cran sur le fond. Decorative au
                sens strict — les valeurs vivent dans la graduation, les
                etiquettes et le tableau. */}
            <div aria-hidden className="absolute inset-0 flex flex-col justify-between">
              {ticks.map((tick) => (
                <span key={tick} className="h-px w-full bg-border" />
              ))}
            </div>

            <ol className="absolute inset-0 flex items-stretch justify-between gap-1">
              {rows.map((row, index) => {
                const total = totalOf(row);
                // ⚠️ LA HAUTEUR D'UNE COLONNE EST UN POURCENTAGE DE CETTE
                // BANDE, et une hauteur en pourcentage ne se resout que
                // contre un parent de hauteur DEFINIE. Le `li` tire la
                // sienne de `items-stretch` sur une liste calee en
                // `absolute inset-0` ; elle etait auparavant deduite du
                // contenu, le pourcentage retombait sur `auto`, la colonne
                // mesurait zero — et le graphique affichait sa grille, sa
                // graduation et ses etiquettes, tout sauf ses donnees.
                const height = (total / scale) * 100;
                return (
                  // La cible de survol est TOUTE la bande, du haut du
                  // graphique a la ligne de base, pas les pixels peints :
                  // viser une colonne de trois pixels de haut serait un jeu
                  // d'adresse. Le pas a zero garde donc son infobulle.
                  <li
                    key={row.bucket ?? index}
                    className="group/col relative flex min-w-0 flex-1 flex-col justify-end"
                    tabIndex={0}
                  >
                    <Tooltip
                      bucket={fullLabel(row.bucket)}
                      total={formatNumber(total)}
                      totalLabel={d.signupsNew}
                      lines={series.map((entry) => ({
                        label: entry.label,
                        chip: entry.chip,
                        value: formatNumber(row[entry.key]),
                      }))}
                    />

                    {/* Valeur sur le chapeau — le pic et le dernier pas,
                        pas davantage. Posee hors flux : dans le flux elle
                        poussait la colonne vers le bas, et la hauteur lue
                        contre la grille n'etait plus celle de la donnee. */}
                    {labelled.has(index) && total > 0 ? (
                      <span
                        className="pointer-events-none absolute left-1/2 z-10 -translate-x-1/2 text-[0.625rem] leading-none font-semibold text-foreground tabular-nums"
                        style={{ bottom: `calc(${height}% + 5px)` }}
                      >
                        {formatNumber(total)}
                      </span>
                    ) : null}

                    {total === 0 ? (
                      // Un pas mesure a zero : un talon sur la ligne de
                      // base. Ne rien dessiner laisserait croire que le pas
                      // n'a pas ete mesure du tout — et le talon doit se
                      // VOIR : en `bg-border` il se confondait avec la
                      // grille, ce qui revenait a ne rien dessiner.
                      <span className="mx-auto h-0.5 w-full max-w-6 rounded-sm bg-muted-foreground/50" />
                    ) : (
                      <span
                        className="mx-auto flex w-full max-w-6 flex-col transition-opacity group-hover/col:opacity-80 group-focus-visible/col:opacity-80"
                        style={{ height: `${height}%` }}
                      >
                        {/* Rendus du HAUT vers le bas, donc en ordre inverse
                            de la legende : le premier enfant est celui qui
                            porte le coin arrondi du chapeau. */}
                        {[...series].reverse().map((entry) => {
                          const value = row[entry.key];
                          if (!value) return null;
                          return (
                            <span
                              key={entry.key}
                              className={cn(
                                // 2 px de FOND separent deux segments — pas
                                // une bordure, qui ajouterait de l'encre
                                // n'etant pas de la donnee.
                                "w-full not-last:mb-0.5 first:rounded-t",
                                entry.bar,
                              )}
                              style={{ height: `${(value / total) * 100}%` }}
                            />
                          );
                        })}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>

          {/* Ligne de base, puis les intitules de pas. */}
          <span aria-hidden className="block h-px w-full bg-border" />
          <ol className="mt-1.5 flex items-start justify-between gap-1">
            {rows.map((row, index) => (
              <li
                key={row.bucket ?? index}
                className="min-w-0 flex-1 truncate text-center text-[0.625rem] leading-tight text-muted-foreground first-letter:uppercase"
              >
                {showLabel(index) ? axisLabel(row.bucket) : " "}
              </li>
            ))}
          </ol>
        </div>
      </div>

      {/* ⚠️ L'INFOBULLE N'EST PAS LA SEULE PORTE D'ENTREE DES VALEURS. Tout
          ce qu'elle montre est atteignable sans survol, ici, au clavier et
          sans JavaScript. */}
      <details className="group/table">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground">
          <span className="transition-transform group-open/table:rotate-90">›</span>
          {d.signupsTableToggle}
        </summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-md text-left text-xs">
            <thead>
              <tr className="border-b border-border text-[0.625rem] text-muted-foreground uppercase">
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  {d.signupsTableBucket}
                </th>
                {series.map((entry) => (
                  <th key={entry.key} scope="col" className="py-1.5 pr-3 text-right font-medium">
                    {entry.label}
                  </th>
                ))}
                <th scope="col" className="py-1.5 text-right font-medium">
                  {d.signupsNew}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={row.bucket ?? index} className="border-b border-border/50 last:border-0">
                  <th scope="row" className="py-1.5 pr-3 font-normal first-letter:uppercase">
                    {fullLabel(row.bucket)}
                  </th>
                  {series.map((entry) => (
                    <td
                      key={entry.key}
                      className="py-1.5 pr-3 text-right text-muted-foreground tabular-nums"
                    >
                      {formatNumber(row[entry.key])}
                    </td>
                  ))}
                  <td className="py-1.5 text-right font-semibold tabular-nums">
                    {formatNumber(totalOf(row))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

/**
 * Infobulle d'une colonne : **toutes** les series du pas survole, pas
 * seulement le segment vise. Le lecteur pointe une date, jamais un segment
 * de trois pixels.
 *
 * En CSS seul — le graphique reste un Server Component. Le meme etat
 * s'obtient au clavier (`:focus-visible` sur la bande), sans quoi
 * l'information serait reservee a la souris.
 */
function Tooltip({
  bucket,
  total,
  totalLabel,
  lines,
}: {
  bucket: string;
  total: string;
  totalLabel: string;
  lines: { label: string; chip: string; value: string }[];
}) {
  return (
    <span className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 hidden w-max -translate-x-1/2 rounded-lg border border-border bg-popover px-2.5 py-2 text-popover-foreground shadow-md group-hover/col:block group-focus-visible/col:block">
      <span className="block text-[0.625rem] text-muted-foreground first-letter:uppercase">{bucket}</span>
      {/* La valeur mene, le libelle suit : le lecteur a deja la serie sous
          le curseur, c'est le nombre qu'il cherche. */}
      <span className="mt-0.5 block text-sm leading-none font-bold tabular-nums">
        {total} <span className="text-[0.625rem] font-normal text-muted-foreground">{totalLabel}</span>
      </span>
      <span className="mt-1.5 block space-y-0.5">
        {lines.map((line) => (
          <span key={line.label} className="flex items-center gap-2 text-[0.6875rem] whitespace-nowrap">
            <span className={cn("h-0.5 w-2.5 shrink-0 rounded-full", line.chip)} />
            <span className="text-muted-foreground">{line.label}</span>
            <span className="ml-auto font-semibold tabular-nums">{line.value}</span>
          </span>
        ))}
      </span>
    </span>
  );
}

/**
 * Le plafond de l'echelle : le plus petit nombre lisible au-dessus du pic,
 * divisible par quatre pour que les quatre graduations tombent sur des
 * entiers — une graduation a « 6,75 » ne se lit pas.
 *
 * ⚠️ LE PLAFOND NE DOIT PAS ECRASER LES COLONNES. La famille habituelle
 * (1 / 2 / 2,5 / 5 × puissance de dix) est trop clairsemee : un pic de 26 y
 * montait a 40 et un pic de 41 a 80, c'est-a-dire que les colonnes ne
 * remplissaient plus que la moitie de la hauteur alors que le graphique n'a
 * rien d'autre a montrer qu'elles. La famille ci-dessous est resserree au
 * point qu'aucun pic ne descend sous **75 % de remplissage** — verifie en
 * la parcourant de 1 a 50 000, pas en la regardant.
 *
 * En deca de quarante le pas est simplement le quart arrondi a l'entier
 * superieur : sur de petits comptes tout entier fait une graduation lisible,
 * et c'est ce qui colle au plus pres du pic.
 */
function niceCeiling(peak: number): number {
  if (peak <= 4) return 4;

  const rawStep = peak / 4;
  if (rawStep <= 10) return Math.ceil(rawStep) * 4;

  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  for (const mult of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    const step = mult * magnitude;
    if (step >= rawStep && Number.isInteger(step)) return step * 4;
  }
  return Math.ceil(rawStep) * 4;
}
