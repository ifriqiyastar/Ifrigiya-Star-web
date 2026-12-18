import { Suspense } from "react";

import { getAdminI18n } from "@/lib/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import {
  DownloadIcon,
  AwardIcon,
  ClipboardCheckIcon,
  ClipboardPenIcon,
  EyeIcon,
  EyeOffIcon,
  GaugeIcon,
  HistoryIcon,
  ShieldCheckIcon,
} from "lucide-react";

import { ActionButton } from "@/components/admin/action-button";
import { STACKED_ON_MOBILE } from "@/components/admin/table-stack";
import { EmptyState } from "@/components/admin/empty-state";
import { NoteCards } from "@/components/admin/note-cards";
import { HeaderMeta, PageHeader } from "@/components/admin/page-header";
import { Pagination } from "@/components/admin/pagination";
import { Panel, PanelHeader } from "@/components/admin/panel";
import { ServerForm } from "@/components/admin/server-form";
import { StatCard } from "@/components/admin/stat-card";
import { FilterBar } from "@/components/admin/filter-bar";
import {
  FilterSkeleton,
  FormPanelSkeleton,
  TableSkeleton,
  TileRowSkeleton,
} from "@/components/admin/skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusPill } from "@/components/admin/status-pill";
import { UserCell } from "@/components/admin/user-cell";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { AxisScores } from "@/components/admin/axis-scores";
import { EVALUATION_AXES } from "@/lib/evaluation-axes";
import { saveEvaluation, setEvaluationVisibility } from "@/lib/actions/evaluations";
import { requirePermission } from "@/lib/auth";

import {
  EVALUATIONS_PAGE_SIZE,
  evaluationExportQuery,
  evaluationFilters,
  fetchEvaluationFormOptions,
  fetchEvaluationList,
  fetchEvaluationScoutDays,
  fetchEvaluationStats,
  type EvaluationFilters,
} from "@/lib/queries/evaluations";
import { cn } from "@/lib/utils";

export async function generateMetadata(): Promise<Metadata> {
  const i18n = await getAdminI18n();
  return { title: i18n.t("Evaluations") };
}


export default async function EvaluationsPage({
  searchParams,
}: PageProps<"/[locale]/admin/evaluations">) {
  const i18n = await getAdminI18n();

  await requirePermission("evaluations.manage");
  const resolved = await searchParams;
  const page = Math.max(
    1,
    Number(typeof resolved.page === "string" ? resolved.page : 1) || 1,
  );
  const str = (value: string | string[] | undefined) =>
    typeof value === "string" && value ? value : undefined;
  const params = {
    q: str(resolved.q),
    evenement: str(resolved.evenement),
    visibilite: str(resolved.visibilite),
    page: str(resolved.page),
  };
  const filters = evaluationFilters((key) => str(resolved[key]));
  const exportQuery = evaluationExportQuery(filters);
  const path = i18n.path("/admin/evaluations");
  return (
    <>
      <PageHeader
        breadcrumb={[{ label: i18n.t("Scouting") }, { label: i18n.t("Evaluations") }]}
        title={i18n.t("Centre d'evaluation des talents")}
        meta={
          <Suspense fallback={<Skeleton className="h-6 w-40 rounded-full" />}>
            <PrivateReportsMeta />
          </Suspense>
        }
        description={i18n.t("Saisissez les observations terrain, notez les six axes du joueur et pilotez la publication des rapports depuis un espace unique.")}
        actions={
          /* ⚠️ L'EXPORT REPREND LES FILTRES DE L'ECRAN. Cet ecran n'en avait
             aucun — une file paginee sans recherche, et un fichier qui ne
             pouvait donc pas etre affine. */
          <Link
            href={i18n.path(
              `/admin/evaluations/export${exportQuery.size ? `?${exportQuery}` : ""}`,
            )}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
          >
            <DownloadIcon />
            {i18n.t("Exporter CSV")}</Link>
        }
      />

      {/* ⚠️ CHAQUE SECTION SOUS SA PROPRE FRONTIERE. La page attendait cinq
          lectures — dont mille inscriptions et mille professionnels, pour un
          tableau de huit lignes — avant d'afficher quoi que ce soit. */}
      <Suspense fallback={<TileRowSkeleton count={4} grid="grid-cols-2 gap-3 xl:grid-cols-4" />}>
        <EvaluationTiles page={page} filters={filters} />
      </Suspense>

      <section className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_19rem]">
        <Panel>
          <PanelHeader
            icon={ClipboardPenIcon}
            title={i18n.t("Nouvelle fiche d'evaluation")}
            description={i18n.t("Associez le rapport a une inscription et au professionnel qui le signe. L'evaluation reste privee jusqu'a sa publication.")}
            action={
              <span className="micro-label rounded-md border border-brand/30 bg-brand/10 px-2.5 py-1.5 text-brand">
                {i18n.t("Saisie terrain")}</span>
            }
          />

          <Suspense fallback={<FormPanelSkeleton fields={4} />}>
            <EvaluationForm />
          </Suspense>
        </Panel>

        <aside className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
          <Panel>
            <PanelHeader
              icon={AwardIcon}
              title={i18n.t("Cadre de notation")}
              description={i18n.t("Un langage commun pour comparer les rapports.")}
            />
            <div className="space-y-2 p-4">
              <RatingBand
                range="85–100"
                label={i18n.t("Impact immediat")}
                description={i18n.t("Niveau distinctif, pret a performer.")}
                tone="brand"
              />
              <RatingBand
                range="70–84"
                label={i18n.t("Fort potentiel")}
                description={i18n.t("Base solide, progression ciblee.")}
                tone="info"
              />
              <RatingBand
                range="50–69"
                label={i18n.t("A developper")}
                description={i18n.t("Qualites visibles, ecarts a combler.")}
                tone="warning"
              />
              <RatingBand
                range="0–49"
                label={i18n.t("En observation")}
                description={i18n.t("Niveau encore insuffisamment confirme.")}
                tone="danger"
              />
            </div>
          </Panel>

          <Panel highlighted>
            <div className="p-4">
              <span className="flex size-8 items-center justify-center rounded-md bg-brand/12 text-brand">
                <ShieldCheckIcon className="size-4" />
              </span>
              <p className="micro-label mt-4 text-brand">{i18n.t("Flux de validation")}</p>
              <h3 className="mt-1 font-heading text-sm font-bold">
                {i18n.t("Prive par defaut")}</h3>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                {i18n.t("Enregistrer ne notifie pas le joueur. Relisez d’abord le rapport, puis utilisez l’action Publier dans l’historique.")}</p>
              <div className="mt-4 grid grid-cols-3 gap-1 text-center">
                {[
                  ["01", i18n.t("Saisir")],
                  ["02", i18n.t("Relire")],
                  ["03", i18n.t("Publier")],
                ].map(([step, label]) => (
                  <div key={step} className="rounded-md bg-secondary px-2 py-2">
                    <span className="micro-label text-brand">{step}</span>
                    <p className="mt-1 text-[0.625rem] text-muted-foreground">{label}</p>
                  </div>
                ))}
              </div>
            </div>
          </Panel>
        </aside>
      </section>

      <Panel>
        <PanelHeader
          icon={HistoryIcon}
          title={i18n.t("Registre des evaluations")}
          description={i18n.t("Les rapports les plus recents, leur score consolide et leur statut de diffusion.")}
          action={
            <Suspense fallback={<Skeleton className="h-7 w-24 rounded-md" />}>
              <EvaluationCount page={page} filters={filters} />
            </Suspense>
          }
        />
        {/* ⚠️ LA BARRE RESTE HORS DE LA FRONTIERE : dedans, elle serait
            reconstruite avec la liste et le champ de recherche perdrait le
            focus en pleine frappe. */}
        <Suspense fallback={<FilterSkeleton selects={2} className="rounded-none border-0 border-b bg-transparent px-4 py-3 sm:px-5" />}>
          <EvaluationFilterBar path={path} params={params} />
        </Suspense>
        <Suspense fallback={<TableSkeleton rows={EVALUATIONS_PAGE_SIZE} />}>
          <EvaluationTable page={page} filters={filters} params={params} path={path} />
        </Suspense>
      </Panel>

      <NoteCards
        notes={[
          {
            icon: GaugeIcon,
            title: i18n.t("Calcul consolide automatique"),
            body: i18n.t("La note globale est calculee cote serveur a partir des quatre domaines. Elle ne peut pas etre modifiee independamment des notes qui la composent."),
          },
          {
            icon: EyeIcon,
            title: i18n.t("Publication reversible"),
            body: i18n.t("Une evaluation nait privee. La publication la rend visible au joueur ; la masquer la retire de sa vue sans supprimer le rapport ni son historique."),
          },
          {
            icon: ShieldCheckIcon,
            title: i18n.t("Traçabilite des decisions"),
            body: i18n.t("Le signataire professionnel et l'administrateur ayant saisi la fiche restent traces afin que chaque evaluation conserve un responsable identifiable."),
          },
        ]}
      />
    </>
  );
}

/** La pastille « rapports prives » de la tete de page. */
async function PrivateReportsMeta() {
  const [i18n, stats] = await Promise.all([getAdminI18n(), fetchEvaluationStats()]);
  const privateTotal = Math.max(0, stats.total - stats.published);

  return (
    <HeaderMeta tone={privateTotal > 0 ? "brand" : "neutral"}>
      {i18n.t(privateTotal === 1 ? "{0} rapport prive" : "{0} rapports prives", { "0": i18n.format.formatNumber(privateTotal) })}
    </HeaderMeta>
  );
}

/** Le nombre d'entrees du registre, qui suit les filtres. */
async function EvaluationCount({
  page,
  filters,
}: {
  page: number;
  filters: EvaluationFilters;
}) {
  const [i18n, list] = await Promise.all([
    getAdminI18n(),
    fetchEvaluationList(filters.q, filters.evenement, filters.visibilite, page),
  ]);

  return (
    <span className="micro-label rounded-md border border-border bg-secondary px-2.5 py-1.5 text-muted-foreground">
      {i18n.t(list.count === 1 ? "{0} entree" : "{0} entrees", { "0": i18n.format.formatNumber(list.count) })}
    </span>
  );
}

/**
 * Les quatre tuiles. Deux portent sur tout l'historique, deux sur la page
 * affichee — ce que leurs intitules disent deja.
 */
async function EvaluationTiles({
  page,
  filters,
}: {
  page: number;
  filters: EvaluationFilters;
}) {
  const [i18n, stats, list] = await Promise.all([
    getAdminI18n(),
    fetchEvaluationStats(),
    fetchEvaluationList(filters.q, filters.evenement, filters.visibilite, page),
  ]);
  const total = stats.total;
  const published = stats.published;
  const privateTotal = Math.max(0, total - published);
  const rows = list.rows;
  // ⚠️ `Number(null)` vaut 0 : une moyenne calculee sur des lignes sans note
  // afficherait un joueur qui a tout rate. On ne compte que ce qui est note.
  const scored = rows.map((row) => Number(row.overall_score ?? 0)).filter((value) => value > 0);
  const recentAverage = scored.length
    ? Math.round(scored.reduce((sum, value) => sum + value, 0) / scored.length)
    : 0;

  return (
    <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <StatCard
        label={i18n.t("Rapports au total")}
        value={total}
        hint={i18n.t("Historique conserve")}
        icon={ClipboardCheckIcon}
      />
      <StatCard
        label={i18n.t("Rapports publies")}
        value={published}
        hint={total ? i18n.t("{0}% du total", { "0": Math.round((published / total) * 100) }) : i18n.t("Aucun rapport")}
        icon={EyeIcon}
        progress={total ? published / total : 0}
      />
      <StatCard
        label={i18n.t("Rapports prives")}
        value={privateTotal}
        hint={i18n.t("En attente de diffusion")}
        icon={EyeOffIcon}
        delta={privateTotal ? i18n.t("A reviser") : i18n.t("A jour")}
        deltaTone={privateTotal ? "warning" : "brand"}
      />
      <StatCard
        label={i18n.t("Score moyen recent")}
        value={rows.length ? `${recentAverage}/100` : "—"}
        hint={i18n.t("Sur les {0} rapports affiches", { "0": rows.length })}
        icon={GaugeIcon}
      />
    </section>
  );
}

/** Le formulaire de saisie et les trois listes qu'il propose. */
async function EvaluationForm() {
  const [i18n, options] = await Promise.all([getAdminI18n(), fetchEvaluationFormOptions()]);
  const { registrations, evaluators, playerNameById } = options;
  const scoutDayById = new Map(options.scoutDays.map((row) => [row.id as string, row.title as string]));

  return (
        <ServerForm
          action={saveEvaluation}
          submitLabel={i18n.t("Enregistrer l'evaluation")}
          className="grid gap-5 p-4 sm:p-5 md:grid-cols-2 [&>button:last-child]:col-span-full [&>button:last-child]:justify-self-end"
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="registration_id" className="text-foreground">
                {i18n.t("Joueur et Scout Day")}</Label>
              <StepBadge step="01" />
            </div>
            <NativeSelect
              id="registration_id"
              name="registration_id"
              required
              className="h-11 rounded-md border-border bg-input text-xs"
            >
              <option value="">{i18n.t("Selectionner une inscription")}</option>
              {(registrations ?? []).map((registration) => {
                return (
                  <option key={registration.id} value={registration.id}>
                    {playerNameById.get(registration.player_id) ?? i18n.t("Joueur")} —{" "}
                    {scoutDayById.get(registration.scout_day_id) ?? i18n.t("Scout Day")}
                  </option>
                );
              })}
            </NativeSelect>
            <p className="text-[0.6875rem] leading-relaxed text-muted-foreground">
              {i18n.t("L’inscription relie automatiquement le joueur a la session observee.")}</p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="evaluator_id" className="text-foreground">
                {i18n.t("Professionnel signataire")}</Label>
              <StepBadge step="02" />
            </div>
            <NativeSelect
              id="evaluator_id"
              name="evaluator_id"
              required
              className="h-11 rounded-md border-border bg-input text-xs"
            >
              <option value="">{i18n.t("Selectionner un evaluateur")}</option>
              {(evaluators ?? []).map((evaluator) => (
                <option key={evaluator.id} value={evaluator.id}>
                  {evaluator.contact_full_name}
                  {evaluator.organization_name
                    ? ` — ${evaluator.organization_name}`
                    : ""}
                </option>
              ))}
            </NativeSelect>
            <p className="text-[0.6875rem] leading-relaxed text-muted-foreground">
              {i18n.t("Seul un professionnel valide peut porter la signature du rapport.")}</p>
          </div>

          <div className="space-y-3 md:col-span-2">
            <div className="flex flex-wrap items-end justify-between gap-2 border-t border-border pt-5">
              <div>
                <p className="micro-label text-brand">{i18n.t("Grille de performance")}</p>
                <h2 className="mt-1 font-heading text-base font-bold">
                  {i18n.t("Notes par domaine")}</h2>
              </div>
              <p className="text-[0.6875rem] text-muted-foreground">
                {i18n.t("Six notes obligatoires, de 0 a 100")}</p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {/* Les six axes de 0091, dans l'ordre du module — jamais
                  reecrits ici : cote mobile, quatre ecrans redefinissaient
                  leur propre liste, soit quatre endroits a corriger le jour
                  d'un changement d'axes et quatre a oublier. */}
              {EVALUATION_AXES.map((axis) => (
                <ScoreField
                  key={axis.key}
                  label={i18n.t(axis.label)}
                  name={`${axis.key}_score`}
                  icon={axis.icon}
                  hint={i18n.t(axis.hint)}
                  tone={axis.tone}
                />
              ))}
            </div>
          </div>

          <div className="space-y-2 md:col-span-2">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="report" className="text-foreground">
                {i18n.t("Rapport de scouting")}</Label>
              <StepBadge step="03" />
            </div>
            <Textarea
              id="report"
              name="report"
              rows={5}
              className="min-h-32 rounded-md border-border bg-input text-xs leading-relaxed"
              placeholder={i18n.t("Decrivez les points forts, les axes de progression, le potentiel observe et votre recommandation...")}
            />
            <p className="text-[0.6875rem] text-muted-foreground">
              {i18n.t("Privilegiez une observation factuelle, contextualisee et directement exploitable.")}</p>
          </div>
        </ServerForm>
  );
}

/** La barre de recherche et de filtres du registre. */
async function EvaluationFilterBar({
  path,
  params,
}: {
  path: string;
  params: Record<string, string | undefined>;
}) {
  const [i18n, scoutDays] = await Promise.all([getAdminI18n(), fetchEvaluationScoutDays()]);

  return (
    <FilterBar
      basePath={path}
      params={params}
      searchPlaceholder={i18n.t("Nom ou email du joueur…")}
      filters={[
        {
          name: "evenement",
          label: i18n.t("Scout Day"),
          options: scoutDays.map((event) => ({
            value: event.id as string,
            label: `${event.title} — ${i18n.format.formatDate(event.event_date as string)}`,
          })),
        },
        {
          name: "visibilite",
          label: i18n.t("Visibilite"),
          options: [
            { value: "publie", label: i18n.t("Publie") },
            { value: "prive", label: i18n.t("Prive") },
          ],
        },
      ]}
    />
  );
}

/** Le registre filtre et sa pagination. */
async function EvaluationTable({
  page,
  filters,
  params,
  path,
}: {
  page: number;
  filters: EvaluationFilters;
  params: Record<string, string | undefined>;
  path: string;
}) {
  const [i18n, list] = await Promise.all([
    getAdminI18n(),
    fetchEvaluationList(filters.q, filters.evenement, filters.visibilite, page),
  ]);
  const { rows, error, count, registrationById, evaluatorById, players: profiles } = list;
  const scoutDayById = list.titleById;

  return (
    <>
      {error ? (
        <p className="p-5 text-sm text-destructive">{error.message}</p>
      ) : !rows.length ? (
        <EmptyState
          icon={ClipboardCheckIcon}
          title={i18n.t("Aucune evaluation")}
          description={i18n.t("Les nouvelles fiches apparaitront ici apres leur enregistrement.")}
        />
      ) : (
        <Table className={STACKED_ON_MOBILE}>
          <TableHeader>
            <TableRow>
              <TableHead>{i18n.t("Joueur")}</TableHead>
              <TableHead className="max-lg:hidden">{i18n.t("Scout Day")}</TableHead>
              <TableHead className="max-lg:hidden">{i18n.t("Observation")}</TableHead>
              <TableHead className="max-lg:hidden">{i18n.t("Detail des notes")}</TableHead>
              <TableHead>{i18n.t("Global")}</TableHead>
              <TableHead className="max-lg:hidden">{i18n.t("Signataire")}</TableHead>
              <TableHead>{i18n.t("Visibilite")}</TableHead>
              <TableHead className="max-lg:hidden">{i18n.t("Date")}</TableHead>
              <TableHead className="text-right">{i18n.t("Action")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const registration = registrationById.get(row.registration_id);
              const profile = registration
                ? profiles.get(registration.player_id)
                : undefined;
              const evaluator = evaluatorById.get(row.evaluator_id);
              const overall = Number(row.overall_score ?? 0);

              return (
                <TableRow key={row.id}>
                  <TableCell>
                    <UserCell
                      name={profile?.full_name ?? registration?.player_id ?? i18n.t("Joueur inconnu")}
                      secondary={profile?.email}
                      avatarUrl={profile?.avatar_url}
                      preview={profile}
                      href={registration ? i18n.path(`/admin/utilisateurs/${registration.player_id}`) : undefined}
                    />
                  </TableCell>
                  <TableCell className="max-lg:hidden">
                    <p className="max-w-40 truncate text-xs font-medium">
                      {registration
                        ? scoutDayById.get(registration.scout_day_id) ?? i18n.t("Scout Day")
                        : "—"}
                    </p>
                  </TableCell>
                  <TableCell className="max-w-60 whitespace-normal max-lg:hidden">
                    <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                      {row.comment || i18n.t("Aucune observation redigee.")}
                    </p>
                  </TableCell>
                  <TableCell className="max-lg:hidden">
                    <AxisScores row={row} />
                  </TableCell>
                  <TableCell>
                    <OverallScore value={overall} />
                  </TableCell>
                  <TableCell className="max-lg:hidden">
                    <div className="max-w-40">
                      <p className="truncate text-xs font-medium">
                        {evaluator?.contact_full_name ?? i18n.t("Professionnel")}
                      </p>
                      <p className="truncate text-[0.625rem] text-muted-foreground">
                        {evaluator?.organization_name ?? evaluator?.professional_type ?? i18n.t("Signataire valide")}
                      </p>
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusPill
                      tone={row.visible_to_player ? "success" : "neutral"}
                      dot
                    >
                      {row.visible_to_player ? i18n.t("Publie") : i18n.t("Prive")}
                    </StatusPill>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground max-lg:hidden">
                    {i18n.format.formatDate(row.created_at)}
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end">
                      <ActionButton
                        action={setEvaluationVisibility.bind(
                          null,
                          row.id,
                          !row.visible_to_player,
                        )}
                        variant={row.visible_to_player ? "outline" : "default"}
                      >
                        {row.visible_to_player ? <EyeOffIcon /> : <EyeIcon />}
                        {row.visible_to_player ? i18n.t("Masquer") : i18n.t("Publier")}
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
        basePath={path}
        params={params}
        page={page}
        pageSize={EVALUATIONS_PAGE_SIZE}
        total={count}
      />
    </>
  );
}

async function StepBadge({ step }: { step: string }) {
  const i18n = await getAdminI18n();

  return (
    <span className="micro-label rounded border border-border bg-secondary px-1.5 py-1 text-muted-foreground">
      {i18n.t("Etape")} {step}
    </span>
  );
}

function ScoreField({
  label,
  name,
  hint,
  icon: Icon,
  tone = "brand",
}: {
  label: string;
  name: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
  tone?: "brand" | "info" | "warning" | "success";
}) {
  const tones = {
    brand: "bg-brand/12 text-brand",
    info: "bg-info/12 text-info",
    warning: "bg-warning/12 text-warning",
    success: "bg-success/12 text-success",
  };

  return (
    <div className="rounded-md border border-border bg-secondary/40 p-3">
      <div className="flex items-center gap-2">
        <span className={cn("flex size-7 items-center justify-center rounded-md", tones[tone])}>
          <Icon className="size-3.5" />
        </span>
        <div>
          <Label htmlFor={name} className="text-xs font-semibold text-foreground">
            {label}
          </Label>
          <p className="text-[0.6rem] text-muted-foreground">{hint}</p>
        </div>
      </div>
      <div className="relative mt-3">
        <Input
          id={name}
          name={name}
          type="number"
          min="0"
          max="100"
          required
          inputMode="numeric"
          placeholder="00"
          className="h-12 rounded-md border-border bg-input pr-12 font-heading text-xl font-extrabold tabular-nums"
        />
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[0.625rem] text-muted-foreground">
          / 100
        </span>
      </div>
    </div>
  );
}

function RatingBand({
  range,
  label,
  description,
  tone,
}: {
  range: string;
  label: string;
  description: string;
  tone: "brand" | "info" | "warning" | "danger";
}) {
  const tones = {
    brand: "bg-brand text-brand-foreground",
    info: "bg-info/15 text-info",
    warning: "bg-warning/15 text-warning",
    danger: "bg-destructive/15 text-destructive",
  };

  return (
    <div className="flex items-start gap-3 rounded-md border border-border bg-input p-3">
      <span
        className={cn(
          "flex min-w-14 shrink-0 items-center justify-center rounded px-2 py-1 text-[0.625rem] font-bold tabular-nums",
          tones[tone],
        )}
      >
        {range}
      </span>
      <div className="min-w-0">
        <p className="text-xs font-semibold">{label}</p>
        <p className="mt-0.5 text-[0.625rem] leading-relaxed text-muted-foreground">
          {description}
        </p>
      </div>
    </div>
  );
}

async function OverallScore({ value }: { value: number }) {
  const i18n = await getAdminI18n();

  return (
    <span
      className={cn(
        "flex size-10 items-center justify-center rounded-md border font-heading text-sm font-extrabold tabular-nums",
        value >= 85
          ? "border-brand/40 bg-brand/12 text-brand"
          : value >= 70
            ? "border-info/30 bg-info/10 text-info"
            : value >= 50
              ? "border-warning/30 bg-warning/10 text-warning"
              : "border-destructive/30 bg-destructive/10 text-destructive",
      )}
      aria-label={i18n.t("Score global {0} sur 100", { "0": value })}
    >
      {value}
    </span>
  );
}
