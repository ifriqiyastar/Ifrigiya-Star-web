import { Suspense } from "react";

import { getAdminI18n } from "@/lib/i18n/admin";
import Link from "next/link";
import type { Metadata } from "next";
import {
  CalendarDaysIcon,
  CheckIcon,
  ClockIcon,
  DownloadIcon,
  ListChecksIcon,
  HourglassIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  UsersIcon,
  XIcon,
} from "lucide-react";

import { ActionButton } from "@/components/admin/action-button";
import { buttonVariants } from "@/components/ui/button";
import { STACKED_ON_MOBILE } from "@/components/admin/table-stack";
import { EmptyState } from "@/components/admin/empty-state";
import { FilterBar } from "@/components/admin/filter-bar";
import { NoteCards } from "@/components/admin/note-cards";
import { HeaderMeta, PageHeader } from "@/components/admin/page-header";
import { ReasonDialog } from "@/components/admin/reason-dialog";
import { Panel, PanelHeader } from "@/components/admin/panel";
import { Pagination } from "@/components/admin/pagination";
import { StatCard } from "@/components/admin/stat-card";
import { StatusPill } from "@/components/admin/status-pill";
import { TableSkeleton, TileRowSkeleton } from "@/components/admin/skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { ScoutDayCalendar, type CalendarEvent } from "@/components/admin/scout-day-calendar";
import { ScoutDayDialog } from "@/components/admin/scout-day-dialog";
import { ScoutDayNoticeForm } from "@/components/admin/scout-day-notice-form";
import { UserCell } from "@/components/admin/user-cell";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  deleteScoutDay,
  refuseScoutDay,
  setScoutDayStatus,
  validateScoutDay,
} from "@/lib/actions/scout-days";
import { setScoutDayMinNotice } from "@/lib/actions/platform-settings";

import { SCOUT_DAY_STATUS } from "@/lib/labels";
import {
  SCOUT_DAYS_PAGE_SIZE,
  fetchPendingScoutDays,
  fetchScoutDayList,
  fetchScoutDayMonth,
  countScoutDayOrganizers,
} from "@/lib/queries/scout-days";
import { displayName, fetchProfilesByIds } from "@/lib/queries/profiles";
import { fetchCountries } from "@/lib/countries-api";
import { fetchScoutDayNotice } from "@/lib/queries/platform-settings";
import { cn } from "@/lib/utils";
import { getAdminAccess, requirePermission } from "@/lib/auth";

export async function generateMetadata(): Promise<Metadata> {
  const i18n = await getAdminI18n();
  return { title: i18n.t("Scout Days") };
}

export default async function ScoutDaysPage({ searchParams }: PageProps<"/[locale]/admin/scout-days">) {
  const i18n = await getAdminI18n();

  await requirePermission("events.manage");
  const resolved = await searchParams;
  const params = {
    q: str(resolved.q),
    statut: str(resolved.statut),
    paye: str(resolved.paye),
    mois: str(resolved.mois),
    page: str(resolved.page),
  };
  const page = Math.max(1, Number(params.page ?? 1) || 1);

  // L'export reprend les filtres de l'ecran : exporter autre chose que ce qui
  // est affiche serait un piege. `page` et `mois` sont ecartes — le premier
  // parce qu'un export ne se pagine pas, le second parce qu'il ne pilote que
  // le calendrier, jamais la liste.
  const exportQuery = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value && key !== "page" && key !== "mois") exportQuery.set(key, value);
  }

  // Mois affiche par le calendrier. On reste en chaines `YYYY-MM` / `YYYY-MM-DD` :
  // `event_date` est un `date` Postgres sans fuseau, et le convertir en `Date`
  // local decalerait les evenements d'un jour selon le decalage du serveur.
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const month = /^\d{4}-\d{2}$/.test(params.mois ?? "") ? params.mois! : today.slice(0, 7);
  const [calYear, calMonth] = month.split("-").map(Number);
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${String(new Date(Date.UTC(calYear, calMonth, 0)).getUTCDate()).padStart(2, "0")}`;

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: i18n.t("Scout Days") }, { label: i18n.t("Evenements de detection") }]}
        title={i18n.t("Evenements de detection & tournois")}
        meta={
          /* Le nombre d'evenements en attente coute une lecture ; le titre et
             la description n'en coutent aucune. */
          <Suspense fallback={<Skeleton className="h-6 w-36 rounded-full" />}>
            <PendingMeta />
          </Suspense>
        }
        description={i18n.t("Tous les Scout Days, quel que soit leur organisateur. L'administration peut publier, remettre en brouillon, annuler ou cloturer un evenement, et suivre inscriptions et paiements.")}
        actions={
          <>
            {/* Le formulaire de creation demande la liste des organisateurs
                et le referentiel pays : sous sa propre frontiere, ces deux
                lectures ne retiennent plus l'ecran. */}
            <Suspense fallback={null}>
              <ScoutDayCreate />
            </Suspense>
            {/* L'export reprend les filtres de l'ecran — statut, gratuit ou
                payant, recherche —, `page` exclu : un export ne se pagine pas. */}
            <Link
              href={i18n.path(
                `/admin/scout-days/export${exportQuery.size ? `?${exportQuery}` : ""}`,
              )}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              <DownloadIcon />
              {i18n.t("Exporter CSV")}</Link>
          </>
        }
      />

      {/* ⚠️ CHAQUE SECTION SOUS SA PROPRE FRONTIERE. La page attendait ses
          dix lectures avant d'afficher quoi que ce soit, et au moindre
          changement de filtre c'est l'ecran entier — file d'attente, preavis,
          calendrier compris — qui etait reconstruit puis remplace d'un coup,
          ce qui se lit comme un rechargement. */}
      <Suspense fallback={<TileRowSkeleton count={5} grid="grid-cols-2 gap-3 xl:grid-cols-5" />}>
        <ScoutDaysOverview
          params={params}
          page={page}
          month={month}
          monthStart={monthStart}
          monthEnd={monthEnd}
          today={today}
        />
      </Suspense>

      <Panel>
        <PanelHeader
          icon={ListChecksIcon}
          title={i18n.t("Liste des evenements enregistres")}
          description={i18n.t("Annuler previent les inscrits via une notification ; supprimer est irreversible et efface les inscriptions en cascade.")}
        />
        <FilterBar
          basePath={i18n.path("/admin/scout-days")}
          params={params}
          searchPlaceholder={i18n.t("Rechercher un titre, un lieu…")}
          filters={[
            { name: "statut", label: i18n.t("Statut"), options: i18n.labels.options(SCOUT_DAY_STATUS) },
            {
              name: "paye",
              label: i18n.t("Payant"),
              options: [
                { value: "oui", label: i18n.t("Payant") },
                { value: "non", label: i18n.t("Gratuit") },
              ],
            },
          ]}
        />

        {/* ⚠️ LA LISTE, ET ELLE SEULE, DEPEND DES FILTRES. La barre ci-dessus
            reste hors de la frontiere : dedans, elle etait reconstruite avec
            le tableau et le champ de recherche perdait le focus en pleine
            frappe. */}
        <Suspense fallback={<TableSkeleton rows={SCOUT_DAYS_PAGE_SIZE} />}>
          <ScoutDaysList params={params} page={page} />
        </Suspense>
      </Panel>

      <NoteCards
        notes={[
          {
            icon: ShieldCheckIcon,
            title: i18n.t("Publier est un geste de super administrateur"),
            body: i18n.t("Un professionnel soumet son evenement, et seul un super administrateur le fait passer a « publie ». La regle est appliquee par la base de donnees : la permission affichee ici ne fait que cacher un bouton que la base refuserait de toute facon."),
          },
          {
            icon: XIcon,
            title: i18n.t("Un refus est toujours motive"),
            body: i18n.t("Refuser renvoie l'evenement en brouillon chez son organisateur et exige un motif, qu'il recoit tel quel en notification. Il revient dans la file des qu'il enregistre une correction."),
          },
          {
            icon: HourglassIcon,
            title: i18n.t("Le preavis s'impose a l'organisateur, pas a l'administration"),
            body: i18n.t("Le delai minimum est verifie par la base de donnees au moment ou un professionnel depose son evenement ou en deplace la date. Corriger le titre d'un evenement deja soumis reste possible, et l'administration peut creer ou publier un evenement imminent — sans quoi plus personne ne pourrait rattraper un cas urgent."),
          },
          {
            icon: SlidersHorizontalIcon,
            title: i18n.t("Les criteres filtrent vraiment"),
            body: i18n.t("Age, postes, niveaux, pays et villes sont compares par egalite de chaine au profil du joueur. Un critere ecrit en texte libre s'affiche mais ne filtre personne : le formulaire n'ecrit que les cles reconnues par l'application mobile."),
          },
        ]}
      />
    </>
  );
}

/** Le nombre d'evenements en attente, pour la pastille de la tete de page. */
async function PendingMeta() {
  const [i18n, pending] = await Promise.all([getAdminI18n(), fetchPendingScoutDays()]);

  return pending.length ? (
    <HeaderMeta tone="brand">{pending.length}  {i18n.t("a valider")}</HeaderMeta>
  ) : (
    <HeaderMeta>{i18n.t("Aucun en attente")}</HeaderMeta>
  );
}

/** Le formulaire de creation : organisateurs eligibles et referentiel pays. */
async function ScoutDayCreate() {
  // Referentiel pays charge cote serveur : meme service que l'app mobile, et
  // pas de dependance au CORS d'un tiers depuis le navigateur.
  // ⚠️ Un COMPTE, pas la liste : l'organisateur se choisit par recherche
  // (`searchScoutDayOrganizers()`). La page n'a besoin que de savoir s'il
  // existe au moins un professionnel valide, pour afficher le formulaire ou
  // l'explication qui tient lieu de refus.
  const [organizerCount, countries] = await Promise.all([
    countScoutDayOrganizers(),
    fetchCountries(),
  ]);

  return <ScoutDayDialog hasOrganizers={organizerCount > 0} countries={countries} />;
}

/**
 * Le bandeau de chiffres, la file de validation, le preavis et le calendrier.
 * Quatre sections contigues qui ne dependent pas des filtres de la liste — le
 * bandeau excepte, qui compte les lignes affichees et lit donc la meme liste
 * (memoisee : cf. `fetchScoutDayList`).
 */
async function ScoutDaysOverview({
  params,
  page,
  month,
  monthStart,
  monthEnd,
  today,
}: {
  params: Record<string, string | undefined>;
  page: number;
  month: string;
  monthStart: string;
  monthEnd: string;
  today: string;
}) {
  const i18n = await getAdminI18n();
  const admin = await requirePermission("events.manage");
  const [{ permissions }, pending, calendarRows, notice, list] = await Promise.all([
    // Valider est reserve au super administrateur (migration 0040). On cache
    // le geste plutot que de laisser un « Responsable evenements » decouvrir
    // la regle par un refus Postgres.
    getAdminAccess(admin.userId),
    fetchPendingScoutDays(),
    fetchScoutDayMonth(monthStart, monthEnd),
    // Le preavis minimum exige d'un organisateur. Lecture tolerante : tant que
    // la migration 202610070001 n'est pas appliquee, elle rend « indisponible »
    // plutot que d'emporter la page.
    fetchScoutDayNotice(),
    fetchScoutDayList(params.q, params.statut, params.paye, page),
  ]);
  const canValidate = permissions.includes("events.validate");
  const rows = list.rows;
  const published = rows.filter((row) => row.status === "publie").length;
  const drafts = rows.filter((row) => row.status === "brouillon").length;
  const totalRegistrations = list.totalRegistrations;
  // Les vignettes des organisateurs en attente, signees en une seule demande
  // plutot qu'une redirection chacune.
  const profiles = await fetchProfilesByIds(
    pending.map((row) => row.organizer_id),
    { signAvatars: true },
  );

  return (
    <>
    <section className="grid grid-cols-2 gap-3 xl:grid-cols-5">
      <StatCard
        label={i18n.t("Evenements")}
        value={i18n.format.formatNumber(rows.length)}
        icon={CalendarDaysIcon}
      />
      <StatCard
        label={i18n.t("A valider")}
        value={i18n.format.formatNumber(pending.length)}
        icon={ClockIcon}
        accent="secondary"
      />
      <StatCard
        label={i18n.t("Publies")}
        value={i18n.format.formatNumber(published)}
        icon={CheckIcon}
        href={i18n.path("/admin/scout-days?statut=publie")}
      />
      <StatCard
        label={i18n.t("Brouillons")}
        value={i18n.format.formatNumber(drafts)}
        icon={ClockIcon}
        href={i18n.path("/admin/scout-days?statut=brouillon")}
      />
      <StatCard
        label={i18n.t("Inscriptions")}
        value={i18n.format.formatNumber(totalRegistrations)}
        icon={UsersIcon}
        accent="secondary"
      />
    </section>

    {pending.length ? (
      <Panel highlighted>
        <PanelHeader
          icon={ShieldCheckIcon}
          title={i18n.t("Scout Days a valider ({0})", { "0": pending.length })}
          description={
            canValidate
              ? i18n.t("Un evenement cree par un professionnel arrive ici automatiquement. Valider le publie et previent l'organisateur ; refuser le renvoie en brouillon avec le motif, qu'il recevra tel quel — et il revient dans cette file des qu'il enregistre une correction.")
              : i18n.t("Un evenement cree par un professionnel arrive ici automatiquement. Seul un super administrateur peut le valider ou le refuser.")
          }
        />
        <Table className={STACKED_ON_MOBILE}>
          <TableHeader>
            <TableRow>
              <TableHead>{i18n.t("Evenement")}</TableHead>
              <TableHead className="max-lg:hidden">{i18n.t("Organisateur")}</TableHead>
              <TableHead>{i18n.t("Date")}</TableHead>
              <TableHead className="max-lg:hidden">{i18n.t("Soumis le")}</TableHead>
              <TableHead className="max-lg:hidden">{i18n.t("Tarif")}</TableHead>
              <TableHead className="text-right">{i18n.t("Decision")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pending.map((row) => {
              const organizer = profiles.get(row.organizer_id);
              return (
                <TableRow key={row.id}>
                  <TableCell>
                    <Link
                      href={i18n.path(`/admin/scout-days/${row.id}`)}
                      className="block max-w-64 truncate font-medium hover:text-brand"
                    >
                      {row.title}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {row.location ?? "—"}
                      {row.capacity ? i18n.t(" · {0} places", { "0": row.capacity }) : ""}
                    </span>
                  </TableCell>
                  <TableCell className="max-lg:hidden">
                    <UserCell
                      name={displayName(organizer, undefined, i18n.locale)}
                      secondary={organizer?.email}
                      avatarUrl={organizer?.avatar_url}
                      preview={organizer}
                      href={i18n.path(`/admin/utilisateurs/${row.organizer_id}`)}
                    />
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {i18n.format.formatDate(row.event_date)}
                    {row.start_time ? (
                      <span className="ml-1 text-xs">{String(row.start_time).slice(0, 5)}</span>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground max-lg:hidden">
                    {i18n.format.formatDateTime(row.submitted_at)}
                  </TableCell>
                  <TableCell className="tabular-nums text-muted-foreground max-lg:hidden">
                    {row.is_paid
                      ? i18n.format.formatAmount(row.price_amount, row.price_currency ?? "TND")
                      : i18n.t("Gratuit")}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {canValidate ? (
                        <>
                          <ActionButton action={validateScoutDay.bind(null, row.id)}>
                            <CheckIcon />
                            {i18n.t("Valider")}</ActionButton>
                          <ReasonDialog
                            action={refuseScoutDay.bind(null, row.id)}
                            trigger={
                              <button
                                type="button"
                                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-destructive/40 px-3 text-xs font-medium text-destructive hover:bg-destructive/10"
                              >
                                <XIcon className="size-3.5" />
                                {i18n.t("Refuser")}</button>
                            }
                            title={i18n.t("Refuser cet evenement")}
                            description={i18n.t("L'evenement retourne en brouillon chez son organisateur, qui recoit le motif en notification.")}
                            label={i18n.t("Motif du refus")}
                            placeholder={i18n.t("Lieu imprecis, tarif incoherent, date a confirmer…")}
                            submitLabel={i18n.t("Refuser l'evenement")}
                          />
                        </>
                      ) : (
                        <StatusPill tone="warning">{i18n.t("Super administrateur requis")}</StatusPill>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Panel>
    ) : null}

    {/* Le preavis minimum (demande client du 2026-10-07). Pose ici, sur
        l'ecran des Scout Days, et non dans /admin/parametres : celui-la
        porte les preferences de la session (la langue), pas les regles de
        la plateforme — et c'est en lisant la file d'attente qu'on se rend
        compte qu'un evenement arrive trop tard. */}
    <Panel>
      <PanelHeader
        icon={HourglassIcon}
        title={i18n.t("Delai minimum avant un evenement")}
        description={i18n.t("Un professionnel ne peut pas deposer un Scout Day dont la date tombe dans ce delai. La regle est appliquee par la base de donnees, donc depuis l'application mobile aussi. L'administration en est exempte : un evenement cree ou publie depuis cet ecran reste possible a tout moment, c'est la voie de derogation.")}
      />
      {!notice.available ? (
        <p className="px-4 py-5 text-xs text-muted-foreground sm:px-5">
          {i18n.t("Reglage indisponible sur ce projet : aucun preavis n'est exige des organisateurs tant que la migration 202610070001_scout_day_min_notice.sql n'a pas ete appliquee.")}
        </p>
      ) : canValidate ? (
        <ScoutDayNoticeForm days={notice.days} action={setScoutDayMinNotice} />
      ) : (
        <p className="px-4 py-5 text-xs text-muted-foreground sm:px-5">
          {notice.days > 0
            ? i18n.t("Preavis en vigueur : {days} jour(s). Seul un super administrateur peut le changer.", { days: notice.days })
            : i18n.t("Aucun preavis n'est exige aujourd'hui. Seul un super administrateur peut en poser un.")}
        </p>
      )}
    </Panel>

    <ScoutDayCalendar
      events={(calendarRows ?? []) as CalendarEvent[]}
      month={month}
      basePath={i18n.path("/admin/scout-days")}
      params={params}
      today={today}
    />
    </>
  );
}

/** La liste filtree et sa pagination : la seule partie que les filtres changent. */
async function ScoutDaysList({
  params,
  page,
}: {
  params: Record<string, string | undefined>;
  page: number;
}) {
  const i18n = await getAdminI18n();
  const admin = await requirePermission("events.manage");
  const [{ permissions }, list] = await Promise.all([
    getAdminAccess(admin.userId),
    fetchScoutDayList(params.q, params.statut, params.paye, page),
  ]);
  const canValidate = permissions.includes("events.validate");
  const { rows, error, count, countByEvent, submittedAtById } = list;
  const profiles = await fetchProfilesByIds(
    rows.map((row) => row.organizer_id),
    { signAvatars: true },
  );

  return (
    <>
      {error ? (
        <p className="border-b border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive sm:px-5">
          {i18n.t("Lecture impossible :")} {error.message}
        </p>
      ) : null}

      {!rows.length ? (
        <EmptyState
          icon={CalendarDaysIcon}
          title={i18n.t("Aucun evenement")}
          description={i18n.t("Aucun Scout Day ne correspond a ces criteres.")}
        />
      ) : (
        <Table className={STACKED_ON_MOBILE}>
          <TableHeader>
            <TableRow>
              <TableHead>{i18n.t("Evenement")}</TableHead>
              <TableHead className="max-lg:hidden">{i18n.t("Organisateur")}</TableHead>
              <TableHead>{i18n.t("Date")}</TableHead>
              <TableHead className="max-lg:hidden">{i18n.t("Soumis le")}</TableHead>
              <TableHead>{i18n.t("Statut")}</TableHead>
              <TableHead>{i18n.t("Inscriptions")}</TableHead>
              <TableHead className="max-lg:hidden">{i18n.t("Tarif")}</TableHead>
              <TableHead className="text-right">{i18n.t("Actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const organizer = profiles.get(row.organizer_id);
              const counts = countByEvent.get(row.id) ?? { total: 0, confirmed: 0 };
              const full = row.capacity ? counts.total >= row.capacity : false;

              return (
                <TableRow key={row.id}>
                  <TableCell>
                    <Link
                      href={i18n.path(`/admin/scout-days/${row.id}`)}
                      className="block max-w-64 truncate font-medium hover:text-brand"
                    >
                      {row.title}
                    </Link>
                    <span className="text-xs text-muted-foreground">{row.location ?? "—"}</span>
                  </TableCell>
                  <TableCell className="max-lg:hidden">
                    <UserCell
                      name={displayName(organizer, undefined, i18n.locale)}
                      secondary={organizer?.email}
                      avatarUrl={organizer?.avatar_url}
                      preview={organizer}
                      href={i18n.path(`/admin/utilisateurs/${row.organizer_id}`)}
                    />
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {i18n.format.formatDate(row.event_date)}
                    {row.start_time ? (
                      <span className="ml-1 text-xs">{String(row.start_time).slice(0, 5)}</span>
                    ) : null}
                  </TableCell>
                  {/* Date de creation de la ligne, a cotnisateur. « — » pour
                      un evenement jamais soumis : un brouillon, ou un Scout
                      Day cree directement par l'administration. */}
                  <TableCell className="whitespace-nowrap text-muted-foreground max-lg:hidden">
                    {submittedAtById.get(row.id)
                      ? i18n.format.formatDate(submittedAtById.get(row.id) as string)
                      : "—"}
                  </TableCell>
                  <TableCell>
                    <StatusPill tone={i18n.labels.entry(SCOUT_DAY_STATUS, row.status).tone}>
                      {i18n.labels.label(SCOUT_DAY_STATUS, row.status)}
                    </StatusPill>
                  </TableCell>
                  <TableCell>
                    <span className="tabular-nums">
                      {counts.total}
                      {row.capacity ? ` / ${row.capacity}` : ""}
                    </span>
                    {full ? (
                      <StatusPill tone="danger" className="ml-2">
                        {i18n.t("Complet")}</StatusPill>
                    ) : null}
                  </TableCell>
                  <TableCell className="tabular-nums text-muted-foreground max-lg:hidden">
                    {row.is_paid
                      ? i18n.format.formatAmount(row.price_amount, row.price_currency ?? "TND")
                      : i18n.t("Gratuit")}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {row.status === "publie" ? (
                        <ActionButton action={setScoutDayStatus.bind(null, row.id, "brouillon")}>
                          {i18n.t("Depublier")}</ActionButton>
                      ) : canValidate ? (
                        <ActionButton
                          action={
                            row.status === "en_attente_validation"
                              ? validateScoutDay.bind(null, row.id)
                              : setScoutDayStatus.bind(null, row.id, "publie")
                          }
                        >
                          <CheckIcon />
                          {row.status === "en_attente_validation" ? i18n.t("Valider") : i18n.t("Publier")}
                        </ActionButton>
                      ) : null}
                      {row.status === "en_attente_validation" && canValidate ? (
                        <ReasonDialog
                          action={refuseScoutDay.bind(null, row.id)}
                          trigger={
                            <button
                              type="button"
                              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-destructive/40 px-3 text-xs font-medium text-destructive hover:bg-destructive/10"
                            >
                              {i18n.t("Refuser")}</button>
                          }
                          title={i18n.t("Refuser cet evenement")}
                          description={i18n.t("L'evenement retourne en brouillon chez son organisateur, qui recoit le motif en notification.")}
                          label={i18n.t("Motif du refus")}
                          placeholder={i18n.t("Lieu imprecis, tarif incoherent, date a confirmer…")}
                          submitLabel={i18n.t("Refuser l'evenement")}
                        />
                      ) : null}
                      {row.status !== "annule" ? (
                        <ActionButton
                          variant="destructive"
                          action={setScoutDayStatus.bind(null, row.id, "annule")}
                        >
                          <XIcon />
                          {i18n.t("Annuler")}</ActionButton>
                      ) : null}
                      {/* Seul bouton sans texte de la rangee, donc le seul
                          a avoir besoin d'un nom accessible et d'une taille
                          posee a la main : `ActionButton` vaut `size="xs"`
                          par defaut, soit 28 px de haut autour d'une icone
                          de 12 px — trop petit pour le geste irreversible de
                          la ligne. Carre de 36 px, corbeille de 16 px, et le
                          rouge de son jumeau de la fiche de l'evenement. */}
                      <ActionButton
                        variant="ghost"
                        size="icon-sm"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        label={i18n.t("Supprimer")}
                        action={deleteScoutDay.bind(null, row.id)}
                        confirm={{
                          title: i18n.t("Supprimer cet evenement"),
                          description:
                            i18n.t("L'evenement et toutes ses inscriptions seront supprimes definitivement. Pour un evenement qui n'aura pas lieu, preferez le statut « annule », qui previent les inscrits."),
                          actionLabel: i18n.t("Supprimer definitivement"),
                        }}
                      >
                        <Trash2Icon className="size-4" />
                      </ActionButton>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <Pagination
        basePath={i18n.path("/admin/scout-days")}
        params={params}
        page={page}
        pageSize={SCOUT_DAYS_PAGE_SIZE}
        total={count}
      />
    </>
  );
}

const str = (value: string | string[] | undefined) =>
  typeof value === "string" && value ? value : undefined;
