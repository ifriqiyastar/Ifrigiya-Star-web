import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import {
  ActivityIcon,
  AwardIcon,
  BadgeCheckIcon,
  BellRingIcon,
  CalendarDaysIcon,
  CircleAlertIcon,
  ClockIcon,
  CrownIcon,
  DownloadIcon,
  CreditCardIcon,
  FilterIcon,
  FlagIcon,
  GavelIcon,
  HandCoinsIcon,
  MessageSquareIcon,
  ShieldCheckIcon,
  SquarePenIcon,
  UsersIcon,
  WalletIcon,
  PieChartIcon,
} from "lucide-react";

import { BreakdownMeter, type BreakdownRow } from "@/components/admin/breakdown-meter";
import { CurrencySelect } from "@/components/admin/currency-select";
import { DashboardPeriod } from "@/components/admin/dashboard-period";
import { LinkPendingIcon } from "@/components/admin/link-pending-icon";
import { firstAccessiblePath } from "@/components/admin/nav-items";
import { PageHeader } from "@/components/admin/page-header";
import { PlanPrice } from "@/components/admin/plan-price";
import { Panel } from "@/components/admin/panel";
import { FluxPanel, type Flux, type FluxRow } from "@/components/admin/flux-panel";
import { TileRowSkeleton } from "@/components/admin/skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { RevenueChart, type RevenueRow } from "@/components/admin/revenue-chart";
import { SignupPanel } from "@/components/admin/signup-panel";
import { StatCard } from "@/components/admin/stat-card";
import { getDashboard } from "@/lib/queries/dashboard";
import { currencyTotals, monthlySeries } from "@/lib/queries/dashboard-revenue";
import { COMMON_CURRENCIES, convertTotals } from "@/lib/currency-conversion";
import { setDisplayCurrency } from "@/lib/actions/platform-settings";
import { fetchCurrencyConversion } from "@/lib/queries/platform-settings";
import { type SignupStep } from "@/lib/queries/dashboard-signups";
import { fetchQueueCounts } from "@/lib/queries/admin-queue";
import { getAdminAccess, requireAdmin, type AdminPermission } from "@/lib/auth";
import { makeFormat } from "@/lib/format";
import { fill, getAdminDict, getAdminLocale } from "@/lib/i18n/admin";
import type { AdminDictionary } from "@/lib/i18n/admin-shared";
import { localePath } from "@/lib/i18n/config";
import { PLAN_CODE, ROLE, makeLabels } from "@/lib/labels";
import { cn } from "@/lib/utils";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getAdminDict();
  return { title: dict.dashboard.metaTitle };
}

export default async function DashboardPage({ searchParams }: PageProps<"/[locale]/admin">) {
  const admin = await requireAdmin();
  const [locale, dict] = await Promise.all([getAdminLocale(), getAdminDict()]);
  const access = await getAdminAccess(admin.userId, dict);
  // Pas de redirection generique vers `/admin/acces-refuse` ici : un compte
  // sans `dashboard.read` (un editeur, par ex.) n'a rien fait de refuse, sa
  // page d'accueil est juste ailleurs — `/admin` reste le lien code en dur
  // apres connexion (`sign-in-form.tsx`).
  if (!access.permissions.includes("dashboard.read")) {
    redirect(localePath(locale, firstAccessiblePath(access.permissions)));
  }
  // La coquille ne garde que ce dont la tete de page a besoin : les mesures,
  // les formats et les libelles vivent avec le corps, sous la frontiere.
  const d = dict.dashboard;
  const href = (path: string) => localePath(locale, path);
  const resolved = await searchParams;
  const requestedPeriod = Number(typeof resolved.periode === "string" ? resolved.periode : 30);
  const period = [7, 30, 90, 365].includes(requestedPeriod) ? requestedPeriod : 30;
  // Segment « Tous flux / Scout Days / Abonnements » du panneau financier : un
  // filtre reel sur le type de paiement, pas un onglet decoratif.
  const requestedFlux = typeof resolved.flux === "string" ? resolved.flux : "tous";
  const flux = (["tous", "abonnements", "scout_days"] as const).includes(
    requestedFlux as "tous" | "abonnements" | "scout_days",
  )
    ? (requestedFlux as "tous" | "abonnements" | "scout_days")
    : "tous";
  // ⚠️ `fetchQueueCounts()` N'EST PAS UN ALLER-RETOUR DE PLUS. La mise en page
  // l'a deja appelee pour la cloche et les pastilles, et elle est memoisee par
  // `cache()` sur la duree du rendu : la tuile « En attente de validation » et
  // la pastille du rail lisent donc le MEME comptage. Elles s'annoncaient
  // differentes — la tuile additionnait les joueurs et les justificatifs, la
  // pastille les quatre files — et deux nombres pour la meme chose, cote a
  // cote, sur le meme ecran.
  /**
   * ⚠️ LE PAS DU GRAPHIQUE D'INSCRIPTIONS EST A PART DU SELECTEUR DE
   * PERIODE, et c'est delibere. La periode gouverne les revenus et les
   * comptes actifs ; le pas gouverne les inscriptions et emporte sa propre
   * fenetre — quatorze jours, douze semaines, douze mois ou cinq annees.
   * Les lier ferait disparaitre deux lectures que le client demande : par
   * annee (aucune periode ne va au-dela de douze mois) et par jour sans
   * reduire toute la page a sept jours. Chaque panneau ecrit la fenetre
   * qu'il mesure, ce qui est la seule facon honnete d'en afficher deux.
   */
  const requestedStep = typeof resolved.pas === "string" ? resolved.pas : "semaine";
  const signupStep: SignupStep = (["jour", "semaine", "mois", "annee"] as const).includes(
    requestedStep as SignupStep,
  )
    ? (requestedStep as SignupStep)
    : "semaine";


  return (
    <>
      <PageHeader
        // ⚠️ EN HAUT A GAUCHE, ET PAS DANS `actions` : ce selecteur gouverne
        // ce que l'ecran MONTRE — l'unite de tous ses montants — la ou les
        // actions a droite font quelque chose. Et c'est un reglage de
        // PLATEFORME : il vaut pour tous les administrateurs, pas pour
        // l'onglet courant.
        leading={
          /* Il lit les devises reellement encaissees, donc les agregats :
             sous sa propre frontiere, cette lecture ne retient plus le titre
             ni le selecteur de periode. */
          <Suspense fallback={<Skeleton className="h-9 w-36 rounded-md" />}>
            <CurrencyPicker period={period} signupStep={signupStep} />
          </Suspense>
        }
        breadcrumb={[
          { label: d.home, href: href("/admin") },
          { label: d.current },
        ]}
        title={d.title}
        description={d.description}
        actions={
          <>
            {/* La periode s'applique des la selection : le bouton « Filtrer »
                qui suivait — un lien vers l'annuaire des utilisateurs — a ete
                retire a la demande du client. */}
            <DashboardPeriod value={period} />
            {/* « Exporter » pointe sur l'export qui existe : le journal des
                paiements en CSV. Pas d'export du tableau de bord lui-meme —
                il n'y a pas de fichier derriere. */}
            <Link
              href={href("/admin/finances/export")}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3 text-sm font-bold text-brand-foreground transition-[filter] hover:brightness-110"
            >
              <DownloadIcon className="size-4" />
              {d.export}
            </Link>
          </>
        }
      />

      {/* ⚠️ TOUT LE TABLEAU DE BORD SOUS UNE FRONTIERE. C'est l'ecran le
          plus lourd de l'application — deux RPC d'agregats, le comptage des
          files, le barème de change — et la page n'affichait rien avant la
          derniere : ni titre, ni selecteur de periode, donc aucun moyen de
          changer d'avis pendant l'attente. La tete de page part maintenant au
          premier octet, le corps suit. */}
      <Suspense fallback={<DashboardBodySkeleton />}>
        <DashboardBody period={period} flux={flux} signupStep={signupStep} devise={typeof resolved.devise === "string" ? resolved.devise : undefined} />
      </Suspense>
    </>
  );
}

/** Le squelette du corps : huit tuiles, puis les deux grands panneaux. */
function DashboardBodySkeleton() {
  return (
    <>
      <TileRowSkeleton count={8} grid="grid-cols-2 gap-3 lg:grid-cols-4" />
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        <Skeleton className="h-96 rounded-xl lg:col-span-8" />
        <Skeleton className="h-96 rounded-xl lg:col-span-4" />
      </div>
      <Skeleton className="h-80 rounded-xl" />
    </>
  );
}

/**
 * Le selecteur de devise d'affichage.
 *
 * Il propose d'abord les devises REELLEMENT ENCAISSEES — les seules ou
 * choisir revient, pour une partie des montants, a ne rien convertir du tout
 * — d'ou la lecture des agregats, memoisee et partagee avec le corps.
 */
async function CurrencyPicker({
  period,
  signupStep,
}: {
  period: number;
  signupStep: SignupStep;
}) {
  const dict = await getAdminDict();
  const d = dict.dashboard;
  const [data, conversion] = await Promise.all([
    getDashboard(period, signupStep),
    fetchCurrencyConversion(),
  ]);
  const payload = data.payload;
  const series = data.revenue ? data.revenue.rows : monthlySeries(payload?.revenue);
  const currencies = currencyTotals(series);
  const collectedCurrencies = [
    ...new Set(currencies.map((entry) => entry.currency).filter(Boolean)),
  ].sort();
  const otherCurrencies = [
    ...new Set([...(conversion.target ? [conversion.target] : []), ...COMMON_CURRENCIES]),
  ]
    .filter((code) => !collectedCurrencies.includes(code))
    .sort();

  return (
    <CurrencySelect
      action={setDisplayCurrency}
      value={conversion.target ?? ""}
      collected={collectedCurrencies}
      others={otherCurrencies}
      label={d.revenueCurrency}
      noneLabel={d.revenueCurrencyNone}
      collectedLabel={d.revenueCurrencyCollected}
      othersLabel={d.revenueCurrencyOthers}
    />
  );
}

/** Le tableau de bord lui-meme : tuiles, revenus, inscriptions, files. */
async function DashboardBody({
  period,
  flux,
  signupStep,
  devise,
}: {
  period: number;
  flux: Flux;
  signupStep: SignupStep;
  /** La devise d'affichage demandee par l'URL, si elle en porte une. */
  devise?: string;
}) {
  const [locale, dict] = await Promise.all([getAdminLocale(), getAdminDict()]);
  const admin = await requireAdmin();
  const access = await getAdminAccess(admin.userId, dict);
  const d = dict.dashboard;
  const { formatAmount, formatDate, formatDuration, formatNumber } = makeFormat(locale);
  const { entry, label } = makeLabels(locale);
  const href = (path: string) => localePath(locale, path);
  // Les URL du repli en liens, calculees ici : `href()` est serveur, et
  // une fonction ne traverse pas la frontiere vers un composant client.
  const signupStepHrefs = Object.fromEntries(
    (["jour", "semaine", "mois", "annee"] as const).map((step) => [
      step,
      href(`/admin?periode=${period}${flux === "tous" ? "" : `&flux=${flux}`}&pas=${step}`),
    ]),
  ) as Record<SignupStep, string>;
  // ⚠️ `fetchCurrencyConversion()` NE COUTE PAS UNE VAGUE DE PLUS : elle part
  // avec les deux autres lectures. La regle du depot porte sur les
  // allers-retours, pas sur le nombre de requetes.
  const [data, queue, conversion] = await Promise.all([
    getDashboard(period, signupStep),
    fetchQueueCounts(),
    fetchCurrencyConversion(),
  ]);
  const payload = data.payload;

  const users = payload?.users ?? [];
  const totalUsers = users.reduce((acc, row) => acc + Number(row.total), 0);

  const players = payload?.players ?? [];
  const validatedPlayers = Number(
    players.find((row) => row.status === "valide")?.total ?? 0,
  );
  // `pendingPlayers` a disparu d'ici : la tuile « En attente de validation »
  // ne compte plus les joueurs depuis cet agregat mais les quatre files depuis
  // `fetchQueueCounts()`, pour dire le meme nombre que la pastille du rail.
  // L'entonnoir, lui, lit toujours `players` etape par etape.
  const totalPlayers = players.reduce((acc, row) => acc + Number(row.total), 0);

  const subscriptions = payload?.subscriptions ?? [];
  const activeSubscriptions = subscriptions
    .filter((row) => row.status === "active")
    .reduce((acc, row) => acc + Number(row.total), 0);

  const scoutDays = payload?.scout_days;

  /**
   * ⚠️⚠️ LE FENETRAGE DES REVENUS SE FAIT EN BASE, PLUS ICI.
   *
   * Cet endroit portait le defaut : `public.admin_dashboard_revenue` rend une
   * ligne par MOIS (`date_trunc('month', paid_at)`), et la page ecartait
   * ensuite celle dont le PREMIER JOUR du mois tombait avant
   * `aujourd'hui - periode`. Consulte le 22 d'un mois, « 7 derniers jours »
   * ecartait donc le mois en cours tout entier et affichait zero quel que soit
   * l'encaisse ; « 30 derniers jours » ne montrait que le mois courant ;
   * « 12 derniers mois » en perdait un. Le filtre ignorait la granularite de
   * ce qu'il filtrait.
   *
   * `admin_dashboard_counts()` rend desormais la serie deja fenetree a la
   * journee, au pas qui convient a la duree demandee, et surtout la borne
   * basse REELLE de cette fenetre — c'est elle qu'on affiche, pas la duree
   * cliquee.
   */
  const periodRevenue = data.revenue;
  const series = periodRevenue ? periodRevenue.rows : monthlySeries(payload?.revenue);
  const granularity = periodRevenue?.bucket ?? "mois";

  /**
   * La periode telle qu'elle a ete MESUREE, en clair.
   *
   * Deux libelles et non un : sans la fonction, les comptes actifs sont bien
   * lus sur la duree choisie (`activePeriod`) tandis que les revenus
   * retombent sur les douze mois de la vue mobile. Un seul libelle en
   * couvrirait un des deux de travers.
   */
  const periodSpan = periodRevenue
    ? fill(d.since, { date: formatDate(periodRevenue.from) })
    : fill(d.lastDays, { days: period });
  const revenueSpan = periodRevenue ? periodSpan : d.last12Months;

  /**
   * ⚠️⚠️ LES DEVISES NE S'ADDITIONNENT PAS. `payments.currency` existe depuis
   * l'origine et n'etait regarde nulle part : les revenus sommaient `amount`
   * toutes devises confondues et l'ecran formatait le resultat en TND. Mesure
   * sur ce projet : les seize paiements aboutis sont tous en USD, et la tuile
   * affichait « 54 TND » pour 53,76 USD — la bonne somme sous la MAUVAISE
   * unite. Le melange n'attendait qu'un paiement TND abouti. Les additionner
   * demanderait un taux de change, absent de ce schema ; en inventer un
   * mettrait a l'ecran un chiffre venu de nulle part.
   *
   * La tuile liste donc chaque devise, et le graphique — ou une barre empilee
   * ne peut representer qu'une seule unite — est CADRE sur une devise, nommee
   * a cote de ses chiffres.
   */
  const currencies = currencyTotals(series);
  /**
   * ⚠️ LA CONVERSION N'EST APPLIQUEE QUE SI UN TAUX EXISTE, et elle ne cache
   * jamais ce qu'elle omet. `converted.missing` porte les devises sans taux :
   * elles sortent du total et l'ecran les nomme. Les compter a 1 remettrait
   * le chiffre venu de nulle part que 202612160007 a retire, cette fois sous
   * une etiquette « EUR » qui aurait l'air d'une mesure.
   */
  const converted = convertTotals(currencies, conversion);
  const requestedCurrency = devise ?? null;
  const activeCurrency =
    currencies.find((entry) => entry.currency === requestedCurrency) ?? currencies[0] ?? null;
  // Le repli mensuel ne sait pas ventiler : il rend une entree a devise vide.
  // On ne nomme alors aucune devise plutot que d'en attribuer une d'office.
  const currencyLabel = activeCurrency?.currency || null;
  const currencySeries = activeCurrency
    ? series.filter((row) => (row.currency ?? "") === activeCurrency.currency)
    : series;

  /**
   * ⚠️ LE FILTRE DE FLUX EST CALCULE POUR LES TROIS ONGLETS, PAS POUR UN
   * SEUL. Il ne masque pas des barres : il retire la serie ecartee du total
   * comme du graphique, pour que le chiffre affiche corresponde a ce qu'on
   * voit. Les trois jeux sont rendus d'avance et `FluxPanel` choisit lequel
   * montrer — changer d'onglet ne demande alors plus rien a la base (cf.
   * l'en-tete de `components/admin/flux-panel.tsx`).
   */
  const fluxChartRows = (selected: Flux): RevenueRow[] =>
    currencySeries.map((row) => ({
      bucket: row.bucket,
      abonnement: selected === "scout_days" ? 0 : row.abonnement,
      scout_day: selected === "abonnements" ? 0 : row.scoutDay,
    }));
  // Les memes lignes, telles quelles : le panneau refait ses additions dans
  // le navigateur a chaque changement d'onglet.
  const fluxSeries: FluxRow[] = currencySeries.map((row) => ({
    bucket: row.bucket,
    abonnement: row.abonnement,
    scoutDay: row.scoutDay,
    abonnementTx: row.abonnementTx,
    scoutDayTx: row.scoutDayTx,
  }));

  // Le total de la tuile « Revenus encaisses » ignore le filtre de flux — la
  // tuile n'est pas dans le panneau qui le porte — mais vient bien de la meme
  // serie, donc de la meme fenetre.
  // ⚠️ LE TOTAL DE LA TUILE EST CELUI D'UNE DEVISE, pas de toutes. Les autres
  // sont listees a cote, sans jamais etre ajoutees.
  const totalRevenue = activeCurrency?.total ?? 0;
  const totalTransactions = activeCurrency?.transactions ?? 0;

  /**
   * L'evolution par rapport a la fenetre precedente, de duree ecoulee egale.
   *
   * ⚠️ Une variation en pourcentage demande un denominateur non nul. Zero
   * precedent n'est pas « +100 % », c'est l'absence de point de comparaison —
   * et l'ecrire autrement inventerait une performance.
   */
  // ⚠️ L'EVOLUTION SE CALCULE ENTRE DEUX MONTANTS DE MEME UNITE, ou pas du
  // tout : on compare la devise affichee a elle-meme sur la fenetre
  // precedente. `previousTotal`, qui somme au travers, n'est plus lue.
  const previousTotal =
    periodRevenue && activeCurrency
      ? (periodRevenue.previousByCurrency.find(
          (entry) => entry.currency === activeCurrency.currency,
        )?.total ?? 0)
      : null;
  /**
   * ⚠️ AUCUN POURCENTAGE QUAND LA PERIODE N'A RIEN ENCAISSE. La chute a zero
   * se CALCULE — c'est « -100 % » — mais elle ne s'explique pas : le montant
   * affiche juste au-dessus vaut deja zero, et le pourcentage n'ajoute qu'un
   * air d'effondrement a une periode simplement vide. Sur une plateforme ou
   * les encaissements sont rares, c'est le cas le plus frequent, et il
   * alarmait sans rien apprendre. La tuile dit le fait.
   */
  const revenueDelta =
    totalRevenue === 0 || previousTotal === null
      ? null
      : previousTotal > 0
        ? Math.round(((totalRevenue - previousTotal) / previousTotal) * 100)
        : "sans-precedent";

  /**
   * ⚠️ LES INSCRIPTIONS SONT UNE SERIE OU RIEN — jamais un zero. `signups`
   * vaut `null` quand la base porte une version de `admin_dashboard_counts()`
   * anterieure a 202612160001 : le panneau le dit alors, au lieu de dessiner
   * un graphique plat qui annoncerait « aucune inscription » a un projet qui
   * en enregistre tous les jours. Meme lecon que les revenus, meme forme.
   */
  const signups = data.signups;
  // Tout ce qui se deduit du pas — fenetre mesuree, evolution, part du
  // parc, onglet actif — a suivi le selecteur dans `SignupPanel` : ces
  // valeurs changent sans que la page soit rendue de nouveau, donc elles
  // ne peuvent plus etre calculees ici.

  /**
   * Le taux de reussite des encaissements, sur la fenetre quand la base sait
   * la calculer. Sinon il reste celui de tout l'historique — et le libelle le
   * dit, au lieu de laisser un chiffre depuis l'origine sous un intitule de
   * periode.
   */
  const paymentsTotal = periodRevenue?.paymentsTotal ?? data.paymentsTotal;
  const paymentsSucceeded = periodRevenue?.paymentsSucceeded ?? data.paymentsSucceeded;

  /**
   * Les quatre files de validation, comptees une seule fois pour tout l'ecran
   * (voir `fetchQueueCounts()` plus haut). La tuile additionnait les joueurs
   * et les justificatifs, oubliant les professionnels et les verifications
   * d'identite : elle annoncait moins de travail qu'il n'y en avait, et moins
   * que la pastille posee juste a cote.
   */
  // ⚠️ `queue.players` (mobile `0136`) puis `queue.professionals` (`0137`) ont
  // disparu : ni un joueur ni un professionnel n'attend de validation pour
  // entrer. Il reste DEUX files, et toutes deux portent des PIECES, plus des
  // comptes — d'ou `pendingProfiles` ramene a zero plutot que supprime : la
  // tuile qui le lit garde sa place et dit honnetement qu'aucun compte
  // n'attend.
  const pendingValidations = queue.documents + queue.identity;
  const pendingProfiles = 0;
  const pendingDocuments = queue.documents + queue.identity;

  /** L'argent qui attend un geste : a encaisser, ou a confirmer. */
  const awaitingMoney = queue.collect + queue.paymentsPending;
  const canSeeFinance = access.permissions.includes("finance.manage");

  /**
   * Les files qu'un super administrateur est SEUL a pouvoir vider. Elles
   * n'existaient que dans la cloche : l'ecran d'accueil du seul role qui
   * debloque ces quatre gestes n'en disait rien.
   *
   * Chaque ligne porte la permission qui la revele — la meme que celle du
   * `QUEUES` de la cloche, et la meme que celle du Server Action qui tranche.
   * Les lignes a zero restent affichees : « rien n'attend » est une reponse,
   * et seule une ligne presente permet de la lire.
   */
  const superTasks = [
    {
      key: "removals",
      permission: "moderation.validate" as AdminPermission,
      label: d.superRemovals,
      count: queue.removals,
      icon: GavelIcon,
      href: href("/admin/moderation/signalements?statut=a_valider"),
    },
    {
      key: "posts",
      permission: "content.validate" as AdminPermission,
      label: d.superPosts,
      count: queue.posts,
      icon: SquarePenIcon,
      href: href("/admin/moderation/publications?etat=attente"),
    },
    {
      key: "comments",
      permission: "content.validate" as AdminPermission,
      label: d.superComments,
      count: queue.comments,
      icon: MessageSquareIcon,
      href: href("/admin/moderation/commentaires?etat=attente"),
    },
    {
      key: "scoutDays",
      permission: "events.validate" as AdminPermission,
      label: d.superScoutDays,
      count: queue.scoutDays,
      icon: CalendarDaysIcon,
      href: href("/admin/scout-days?statut=en_attente_validation"),
    },
  ].filter((task) => access.permissions.includes(task.permission));

  /**
   * L'etat des comptes joueurs. Ce sont les membres reels de
   * `player_profile_status`, comptes tels quels.
   *
   * ⚠️⚠️ C'ETAIT UN « ENTONNOIR D'INSCRIPTION » A QUATRE ETAPES, ET LA
   * MIGRATION MOBILE `0136` L'A VIDE DE SON SENS. Les deux premieres etapes
   * etaient `incomplet` et `en_attente_validation` ; depuis que la piece
   * d'identite est facultative, un joueur prend `valide` des l'inscription et
   * **aucun compte n'atteint plus ces deux etats**. Les garder affichait deux
   * etapes de parcours figees a zero pour toujours — pas un chiffre faux, mais
   * une forme qui affirme un parcours qui n'existe plus.
   *
   * `status` ne decrit plus une progression : il dit si un compte est actif.
   * D'ou trois etats et non quatre, `suspendu` y entrant desormais — il en
   * etait exclu quand ce panneau racontait un parcours.
   */
  const accountStates = [
    { status: "valide", label: d.funnelApproved, dot: "bg-brand" },
    { status: "refuse", label: d.funnelRejected, dot: "bg-destructive" },
    { status: "suspendu", label: d.funnelSuspended, dot: "bg-warning" },
  ] as const;

  /** Precision affichee derriere chaque role dans la repartition des comptes. */
  const roleNotes: Record<string, string> = {
    player: d.roleNotePlayer,
    professional: d.roleNoteProfessional,
    admin: d.roleNoteAdmin,
  };

  const roleRows: BreakdownRow[] = users
    .map((row) => ({
      label: entry(ROLE, row.role).label,
      value: Number(row.total),
      tone: entry(ROLE, row.role).tone,
      note: roleNotes[row.role],
    }))
    .sort((a, b) => b.value - a.value);

  return (
    <>
      {data.error ? (
        <p className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-xs leading-relaxed text-destructive">
          <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
          <span>{fill(d.aggregateError, { error: data.error })}</span>
        </p>
      ) : null}

      {/* Les indicateurs, dans l'ordre de la maquette. Deux par rangee des le
          plus petit ecran : empilees une par une, elles occupaient environ 700
          px — un ecran et demi de telephone a faire defiler avant d'atteindre
          le moindre graphique. `StatCard` a ete rendu lisible a cette largeur
          (intitule sur deux lignes, fleche retiree) plutot que l'inverse.

          Huit desormais, et non six : « Comptes actifs » et « Encaissements en
          attente » s'ajoutent. La premiere etait DEJA CALCULEE — la base la
          rendait, le type la portait, et personne ne l'affichait : tout
          l'ecran disait un stock ou un arriere, rien ne disait si quelqu'un se
          connecte. La seconde est la file que le client a demandee en octobre
          2026 ; elle vivait dans la cloche et dans le rail, jamais sur l'ecran
          d'accueil. */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label={d.validatedPlayers}
          value={formatNumber(validatedPlayers)}
          icon={BadgeCheckIcon}
          delta={validatedPlayers ? d.certified : undefined}
          deltaTone="info"
          hint={fill(d.indexed, { count: formatNumber(data.visiblePlayers) })}
          href={href("/admin/utilisateurs?role=player&statut=valide")}
        />
        <StatCard
          label={d.activeSubscriptions}
          value={formatNumber(activeSubscriptions)}
          icon={CreditCardIcon}
          accent="secondary"
          delta={activeSubscriptions ? undefined : d.noneActive}
          deltaTone="neutral"
          hint={fill(d.transactions, { count: formatNumber(totalTransactions) })}
          footHref={href("/admin/finances/abonnements")}
          footLabel={d.plansSubscriptions}
        />
        <StatCard
          label={d.revenue}
          value={formatNumber(Math.round(converted ? converted.total : totalRevenue))}
          // ⚠️ PLUS DE « TND » EN DUR. C'etait l'endroit exact du mensonge :
          // la valeur sommait des USD et des TND, et l'unite affirmait TND.
          // `undefined` quand la source ne sait pas ventiler — mieux vaut pas
          // d'unite qu'une unite fausse.
          unit={(converted ? converted.currency : currencyLabel) ?? undefined}
          icon={WalletIcon}
          accent="tertiary"
          // Une evolution plutot qu'un rappel de statut : « Statut reussi »
          // decrivait la requete, pas le resultat. La comparaison porte sur la
          // fenetre precedente de meme duree ecoulee, et disparait quand il n'y
          // a rien a comparer.
          delta={
            totalRevenue === 0
              ? d.revenueNone
              : revenueDelta === null
                ? d.statusSucceeded
                : revenueDelta === "sans-precedent"
                  ? d.noPrevious
                  : `${revenueDelta > 0 ? "+" : ""}${formatNumber(revenueDelta)} %`
          }
          deltaTone={
            typeof revenueDelta === "number"
              ? revenueDelta < 0
                ? "danger"
                : "brand"
              : "neutral"
          }
          // Les autres devises encaissees, posees a cote — jamais ajoutees.
          // Trois lignes de pied possibles, et chacune dit une chose
          // differente : le total est converti et on donne les taux ; il est
          // converti mais INCOMPLET et on nomme ce qui manque ; il n'y a pas
          // de conversion et on liste les autres devises.
          hint={
            converted?.missing.length
              ? fill(d.revenueConvertedMissing, {
                  list: converted.missing.map((entry) => entry.currency).join(" · "),
                })
              : converted
                ? fill(d.revenueConverted, {
                    rates: converted.applied
                      .filter((entry) => entry.currency !== converted.currency)
                      .map((entry) => `1 ${entry.currency} = ${entry.rate} ${converted.currency}`)
                      .join(" · "),
                  })
                : currencies.length > 1
                  ? fill(d.revenueOtherCurrencies, {
                      list: currencies
                        .filter((entry) => entry.currency !== activeCurrency?.currency)
                        .map((entry) => formatAmount(entry.total, entry.currency || null))
                        .join(" · "),
                    })
                  : d.revenueHint
          }
          footNote={revenueSpan}
          href={href("/admin/finances/paiements")}
        />

        <StatCard
          label={d.scoutDays}
          value={formatNumber(scoutDays?.total_evenements ?? 0)}
          icon={CalendarDaysIcon}
          delta={
            scoutDays?.total_inscriptions
              ? fill(d.registeredCount, {
                  count: formatNumber(scoutDays.total_inscriptions),
                })
              : undefined
          }
          hint={fill(d.publishedCount, { count: formatNumber(scoutDays?.publies ?? 0) })}
          href={href("/admin/scout-days")}
        />
        <StatCard
          label={d.pendingValidation}
          value={formatNumber(pendingValidations)}
          icon={ClockIcon}
          accent="tertiary"
          delta={pendingValidations > 0 ? d.priority : undefined}
          deltaTone="warning"
          // ⚠️ LES QUATRE FILES, pas deux. Le detail est regroupe en deux
          // nombres — les dossiers d'un cote, les pieces de l'autre — parce
          // qu'une ligne de pied tronquee cacherait en silence ce qu'elle
          // n'affiche pas, ce que le reste du back-office s'interdit.
          hint={fill(d.pendingHint, {
            profiles: formatNumber(pendingProfiles),
            docs: formatNumber(pendingDocuments),
          })}
          footHref={href("/admin/validations")}
          footLabel={d.handle}
        />
        <StatCard
          label={d.reports}
          value={formatNumber(data.pendingReports)}
          icon={FlagIcon}
          accent="error"
          delta={data.pendingReports ? d.arbitration : undefined}
          deltaTone="danger"
          hint={d.reportsHint}
          footHref={href("/admin/moderation/signalements")}
          footLabel={d.openReports}
        />
        {/* Le seul indicateur d'usage de l'ecran : tout le reste compte un
            stock (comptes, offres) ou un arriere (files). Il se lit sur
            `profiles.last_login_at`, donc sur une connexion reelle. */}
        <StatCard
          label={d.activeAccounts}
          value={formatNumber(data.activePeriod)}
          icon={ActivityIcon}
          accent="secondary"
          delta={data.activePeriod ? undefined : d.noneActive}
          deltaTone="neutral"
          hint={fill(d.activeHint, {
            week: formatNumber(data.active7d),
            month: formatNumber(data.active30d),
          })}
          footNote={periodSpan}
          href={href("/admin/utilisateurs")}
        />
        {/* ⚠️ Reservee a `finance.manage`. Une tuile qui mene a un ecran que
            `requirePermission()` refusera n'est pas une information, c'est une
            impasse — meme regle que les files de la cloche. */}
        {canSeeFinance ? (
          <StatCard
            label={d.toCollect}
            value={formatNumber(awaitingMoney)}
            icon={HandCoinsIcon}
            accent="tertiary"
            delta={awaitingMoney ? d.priority : undefined}
            deltaTone="warning"
            hint={fill(d.toCollectHint, {
              collect: formatNumber(queue.collect),
              pending: formatNumber(queue.paymentsPending),
            })}
            footHref={href("/admin/finances/paiements")}
            footLabel={d.handle}
          />
        ) : null}
      </section>

      {/* Les gestes que personne d'autre ne peut faire. Ils n'apparaissaient
          que dans la cloche : l'ecran d'accueil du seul role qui les debloque
          n'en disait rien, et une publication pouvait attendre sans que rien
          ne la rappelle a qui doit la trancher. */}
      {superTasks.length ? (
        <Panel className="p-4">
          <div className="pb-3">
            <h2 className="flex items-center gap-2 font-heading text-base font-bold">
              <CrownIcon className="size-4 text-brand" />
              {d.superTitle}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{d.superDesc}</p>
          </div>
          <ul className="grid grid-cols-2 gap-2 xl:grid-cols-4">
            {superTasks.map((task) => (
              <li key={task.key}>
                <Link
                  href={task.href}
                  className={cn(
                    "flex h-full items-center gap-3 rounded-lg p-3 transition-colors",
                    task.count > 0 ? "bg-warning/10 hover:bg-warning/15" : "bg-muted hover:bg-accent",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-lg",
                      task.count > 0
                        ? "bg-warning/20 text-warning"
                        : "bg-accent text-muted-foreground",
                    )}
                  >
                    <task.icon className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span
                      className={cn(
                        "block font-heading text-lg leading-none font-bold tabular-nums",
                        task.count > 0 ? "text-warning" : "text-muted-foreground",
                      )}
                    >
                      {formatNumber(task.count)}
                    </span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {task.label}
                    </span>
                  </span>
                  <LinkPendingIcon className="ml-auto size-3 shrink-0" />
                </Link>
              </li>
            ))}
          </ul>
          {/* La note ne parle que des publications et des commentaires : elle
              ne s'affiche donc que si ces lignes-la sont montrees. Un compte
              qui ne tient que les retraits lirait sinon une precision sur une
              file qu'il ne voit pas. */}
          {access.permissions.includes("content.validate") ? (
            <p className="mt-3 text-xs text-muted-foreground">{d.superFootnote}</p>
          ) : null}
        </Panel>
      ) : null}

      {/* Bloc analytique principal : flux financiers a gauche, repartition des
          comptes a droite. */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        {/* ⚠️ LE SELECTEUR DE FLUX NE NAVIGUE PLUS. Ses trois onglets
            etaient des liens : un clic re-rendait le tableau de bord entier
            cote serveur — environ deux secondes de reseau — pour retirer une
            serie d'un total deja calcule. Meme exception, et meme raison, que
            `SignupPanel` : tout ce que le filtre demande est deja a l'ecran,
            l'URL suit par `history.replaceState`. Les trois graphiques sont
            rendus ici, au serveur ; le client choisit celui qu'il montre. */}
        <FluxPanel
          series={fluxSeries}
          initialFlux={flux}
          currencyLabel={currencyLabel}
          currencies={currencies.map((entry) => ({
            code: entry.currency,
            label: entry.currency || d.revenueCurrencyUnknown,
            href: href(
              `/admin?periode=${period}${flux === "tous" ? "" : `&flux=${flux}`}&pas=${signupStep}&devise=${entry.currency}`,
            ),
            active: entry.currency === activeCurrency?.currency,
          }))}
          charts={{
            tous: <RevenueChart rows={fluxChartRows("tous")} granularity={granularity} currency={currencyLabel} />,
            scout_days: <RevenueChart rows={fluxChartRows("scout_days")} granularity={granularity} currency={currencyLabel} />,
            abonnements: <RevenueChart rows={fluxChartRows("abonnements")} granularity={granularity} currency={currencyLabel} />,
          }}
          revenueSpan={revenueSpan}
          success={{
            succeeded: paymentsSucceeded,
            total: paymentsTotal,
            periodScoped: Boolean(periodRevenue),
          }}
          journalHref={href("/admin/finances/paiements")}
        />

        <Panel className="flex flex-col justify-between p-4 lg:col-span-4">
          <div>
            <div className="flex items-center justify-between gap-2 pb-3">
              <h2 className="flex items-center gap-2 font-heading text-base font-bold">
                <PieChartIcon className="size-4 text-info" />
                {d.accountsTitle}
              </h2>
              <span className="micro-label rounded bg-accent px-1.5 py-0.5 text-muted-foreground">
                {fill(d.accountsTotal, { count: formatNumber(totalUsers) })}
              </span>
            </div>
            <p className="mb-4 text-xs text-muted-foreground">{d.accountsDesc}</p>

            {roleRows.length ? (
              <BreakdownMeter rows={roleRows} total={totalUsers} />
            ) : (
              <p className="text-xs text-muted-foreground">{d.accountsEmpty}</p>
            )}

            <div className="mt-4 flex items-center justify-between gap-3 rounded-lg bg-background/80 p-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
                  <BadgeCheckIcon className="size-5" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{d.validatedProfiles}</p>
                  <p className="truncate text-[0.6875rem] text-muted-foreground">
                    {fill(d.validatedProfilesHint, {
                      done: formatNumber(validatedPlayers),
                      total: formatNumber(totalPlayers),
                    })}
                  </p>
                </div>
              </div>
              <span className="font-heading text-lg font-bold text-brand tabular-nums">
                {totalPlayers ? `${Math.round((validatedPlayers / totalPlayers) * 100)} %` : "—"}
              </span>
            </div>
          </div>

          <Link
            href={href("/admin/utilisateurs")}
            className="mt-3 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-muted text-sm font-semibold hover:bg-accent"
          >
            <UsersIcon className="size-4" />
            {d.manageDirectory}
          </Link>
        </Panel>
      </div>

      {/* Croissance du parc : combien de comptes ont ete crees, et quand. Le
          panneau voisin montre la REPARTITION du parc, qui est une photo ;
          celui-ci montre son rythme.

          ⚠️ COMPOSANT CLIENT, A DESSEIN — l'exception a la regle « l'etat
          d'un filtre vit dans l'URL ». Cette regle existe pour que la page
          reste serveur et re-interroge ; ici c'est exactement ce qu'il
          fallait eviter, puisque re-interroger veut dire refaire tout le
          tableau de bord pour regrouper autrement des lignes deja lues. Les
          quatre pas arrivent ensemble et le selecteur n'est plus qu'un
          index. L'URL reste a jour (`history.replaceState`), donc un lien
          copie repart du bon pas. */}
      <SignupPanel
        views={data.signupViews}
        single={signups}
        initialStep={signupStep}
        period={period}
        directoryHref={href("/admin/utilisateurs")}
        stepHrefs={signupStepHrefs}
      />


      {/* Entonnoir d'inscription et catalogue d'offres. */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Panel className="flex flex-col justify-between p-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 font-heading text-base font-bold">
                <FilterIcon className="size-4 text-brand" />
                {d.funnelTitle}
              </h3>
              <Link
                href={href("/admin/utilisateurs?role=player")}
                className="rounded bg-muted px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                {d.funnelDetails}
              </Link>
            </div>
            <p className="mt-1 mb-3 text-xs text-muted-foreground">{d.funnelDesc}</p>

            {/* ⚠️ Plus de « Etape {index} » : il n'y a plus d'etapes, voir la
                note sur `accountStates`. La pastille porte directement le nom
                de l'etat. */}
            <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
              {accountStates.map((step) => {
                const value = Number(
                  players.find((row) => row.status === step.status)?.total ?? 0,
                );
                return (
                  <div key={step.status} className="rounded-lg bg-muted p-3">
                    <div className="flex items-center justify-between">
                      <span
                        className={cn(
                          "micro-label",
                          step.status === "valide" ? "text-brand" : "text-muted-foreground",
                        )}
                      >
                        {step.label}
                      </span>
                      <span className={cn("size-2 rounded-full", step.dot)} />
                    </div>
                    <p
                      className={cn(
                        "mt-1.5 font-heading text-lg leading-none font-bold tabular-nums",
                        step.status === "valide" ? "text-brand" : "text-foreground",
                      )}
                    >
                      {formatNumber(value)}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background/80 p-3">
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              <ShieldCheckIcon className="size-4 text-brand" />
              {d.approvalDelay}{" "}
              <strong className="text-foreground">
                {data.approvalDelay === null ? "—" : formatDuration(data.approvalDelay)}
              </strong>
            </span>
            <span className="micro-label text-muted-foreground">
              {data.approvalDelay === null ? d.approvalNone : d.approvalNote}
            </span>
          </div>
        </Panel>

        <Panel className="flex flex-col justify-between p-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 font-heading text-base font-bold">
                <AwardIcon className="size-4 text-warning" />
                {d.plansTitle}
              </h3>
            </div>
            <p className="mt-1 mb-3 text-xs text-muted-foreground">{d.plansDesc}</p>

            {data.plans.length ? (
              <ul className="flex flex-col gap-2">
                {data.plans.map((plan) => (
                  <li
                    key={plan.id}
                    className="flex items-center justify-between gap-3 rounded-lg bg-muted p-3"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-brand">
                        <AwardIcon className="size-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold">{locale === "en" && plan.code in PLAN_CODE ? label(PLAN_CODE, plan.code) : plan.label}</p>
                        <p className="truncate text-[0.6875rem] text-muted-foreground">
                          {label(ROLE, plan.targetRole)}
                          {plan.isActive ? "" : d.planDisabled}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <div className="flex flex-col items-end">
                        <span className="font-heading text-lg leading-none font-bold tabular-nums">
                          {formatNumber(plan.activeCount)}
                        </span>
                        <span className="text-[0.6875rem] text-muted-foreground tabular-nums">
                          {/* Le prix converti, et le sien a cote : c'est
                              celui-la qui sera preleve. */}
                          <PlanPrice
                            amount={plan.priceAmount}
                            currency={plan.priceCurrency}
                            conversion={conversion}
                          />
                          {plan.billingPeriodMonths === 1
                            ? d.perMonth
                            : fill(d.perMonths, { count: plan.billingPeriodMonths })}
                        </span>
                      </div>
                      <span
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          plan.activeCount > 0 ? "bg-brand" : "bg-accent",
                        )}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">{d.plansEmpty}</p>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
            <span>{d.plansReadOnly}</span>
            <Link
              href={href("/admin/finances/abonnements")}
              className="font-semibold text-brand hover:underline"
            >
              {d.plansSubscriptions}
            </Link>
          </div>
        </Panel>
      </div>

      {/* Bandeau du prochain evenement publie. */}
      {data.nextEvent ? (
        <Panel className="flex flex-col items-stretch justify-between gap-3 p-3 md:flex-row md:items-center">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
              <BellRingIcon className="size-5" />
            </span>
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-bold">
                  {fill(d.nextEvent, { title: data.nextEvent.title })}
                </span>
                <span className="micro-label rounded bg-brand px-1.5 py-0.5 text-brand-foreground">
                  {daysUntil(data.nextEvent.event_date, d)}
                </span>
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {fill(d.eventRegistrations, {
                  count: formatNumber(data.nextEventRegistrations),
                })}
                {data.nextEvent.capacity
                  ? fill(d.eventCapacity, { count: formatNumber(data.nextEvent.capacity) })
                  : ""}
                {data.nextEvent.location ? ` · ${data.nextEvent.location}` : ""}
                {data.nextEvent.start_time
                  ? ` · ${String(data.nextEvent.start_time).slice(0, 5)}`
                  : ""}
              </p>
            </div>
          </div>
          <div className="flex w-full shrink-0 items-center gap-2 md:w-auto md:justify-end">
            <Link
              href={href(`/admin/scout-days/${data.nextEvent.id}`)}
              className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-brand px-3 text-sm font-bold text-brand-foreground transition-[filter] hover:brightness-110 md:h-8 md:w-auto"
            >
              {d.manageSession}
            </Link>
          </div>
        </Panel>
      ) : null}
    </>
  );
}

/**
 * Nombre de jours jusqu'a une date `YYYY-MM-DD`, en clair. Compare des chaines
 * de date, pas des `Date` locales : `event_date` est un `date` Postgres sans
 * fuseau, et le convertir decalerait l'evenement d'un jour selon le serveur.
 */
function daysUntil(date: string, d: AdminDictionary["dashboard"]) {
  const today = new Date();
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const [year, month, day] = date.split("-").map(Number);
  const target = Date.UTC(year, month - 1, day);
  const days = Math.round((target - start) / 86_400_000);
  if (days <= 0) return d.today;
  if (days === 1) return d.tomorrow;
  return fill(d.inDays, { days });
}



