import { Suspense } from "react";

import { getAdminI18n } from "@/lib/i18n/admin";
import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { CalendarClockIcon, CheckCheckIcon, NewspaperIcon, PenLineIcon, PlusIcon, Trash2Icon } from "lucide-react";

import { ActionButton } from "@/components/admin/action-button";
import { STACKED_ON_MOBILE } from "@/components/admin/table-stack";
import { EmptyState } from "@/components/admin/empty-state";
import { FilterBar } from "@/components/admin/filter-bar";
import { KpiTile } from "@/components/admin/kpi-tile";
import { PageHeader } from "@/components/admin/page-header";
import { Panel } from "@/components/admin/panel";
import { Pagination } from "@/components/admin/pagination";
import { FilterSkeleton, TableSkeleton, TileRowSkeleton } from "@/components/admin/skeletons";
import { StatusPill } from "@/components/admin/status-pill";
import { buttonVariants } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import { deleteBlogPost, unpublishBlogPost } from "@/lib/actions/blog";
import { requirePermission } from "@/lib/auth";
import { makeFormat } from "@/lib/format";
import { getAdminLocale } from "@/lib/i18n/admin";
import { BLOG_STATUS } from "@/lib/labels";
import { BLOG_PAGE_SIZE, effectiveBlogStatus, fetchBlogMonths, fetchBlogStats, listBlogPosts } from "@/lib/queries/blog";
import { publicStorageUrl } from "@/lib/supabase/config";
import { cn } from "@/lib/utils";

export async function generateMetadata(): Promise<Metadata> {
  const i18n = await getAdminI18n();
  return { title: i18n.t("Blog") };
}

export default async function BlogPage({ searchParams }: PageProps<"/[locale]/admin/blog">) {
  const i18n = await getAdminI18n();
  await requirePermission("blog.manage");

  const resolved = await searchParams;
  const params = {
    q: str(resolved.q),
    statut: str(resolved.statut),
    mois: str(resolved.mois),
    page: str(resolved.page),
  };
  const page = Math.max(1, Number(params.page ?? 1) || 1);

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: i18n.t("Blog") }, { label: i18n.t("Articles") }]}
        title={i18n.t("Articles du blog")}
        description={i18n.t("Redigez, modifiez et publiez les articles visibles sur la page /blog du site public. Un brouillon n'est jamais visible en dehors de l'administration.")}
        actions={
          <Link href={i18n.path("/admin/blog/nouveau")} className={buttonVariants({ size: "sm" })}>
            <PlusIcon />
            {i18n.t("Nouvel article")}
          </Link>
        }
      />

      {/* Bandeau de KPI : seule vue d'ensemble d'un compte `editeur`, qui n'a
          pas acces au tableau de bord general (`dashboard.read`). Sous sa
          propre frontiere : ces chiffres ne dependent d'aucun filtre, ils ne
          doivent donc pas retenir la liste — ni disparaitre quand elle
          change. */}
      <Suspense fallback={<TileRowSkeleton count={4} grid="grid-cols-2 gap-3 md:grid-cols-4" />}>
        <BlogTiles />
      </Suspense>

      <Panel>
        {/* La barre des mois demande la liste des mois publies : elle a sa
            propre frontiere pour que cette lecture ne retienne pas le reste
            du panneau. */}
        <Suspense fallback={<FilterSkeleton selects={2} className="rounded-none border-0 border-b bg-transparent px-4 py-3 sm:px-5" />}>
          <BlogFilters params={params} />
        </Suspense>

        {/* ⚠️ LA LISTE, ET ELLE SEULE, DEPEND DES FILTRES. Sous sa propre
            frontiere, un changement de filtre ne rejoue que cette requete :
            la tete de page, les tuiles et la barre restent a l'ecran au lieu
            d'etre reconstruites avec elle. */}
        <Suspense fallback={<TableSkeleton rows={BLOG_PAGE_SIZE} />}>
          <BlogTable params={params} page={page} />
        </Suspense>
      </Panel>
    </>
  );
}

/** Les quatre chiffres du bandeau — aucun filtre ne les change. */
async function BlogTiles() {
  const [i18n, stats, locale] = await Promise.all([
    getAdminI18n(),
    fetchBlogStats(),
    getAdminLocale(),
  ]);
  const { formatNumber } = makeFormat(locale);
  const share = (value: number) => (stats.total ? value / stats.total : undefined);
  const percent = (value: number) => (stats.total ? i18n.t("{0} % du total", { "0": Math.round((value / stats.total) * 100) }) : undefined);

  return (
    <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <KpiTile
        label={i18n.t("Total articles")}
        value={formatNumber(stats.total)}
        icon={NewspaperIcon}
      />
      <KpiTile
        label={i18n.t("Publies")}
        value={formatNumber(stats.published)}
        qualifier={percent(stats.published)}
        share={share(stats.published)}
        icon={CheckCheckIcon}
        accent="secondary"
      />
      <KpiTile
        label={i18n.t("Programmes")}
        value={formatNumber(stats.scheduled)}
        qualifier={percent(stats.scheduled)}
        share={share(stats.scheduled)}
        icon={CalendarClockIcon}
        accent="tertiary"
      />
      <KpiTile
        label={i18n.t("Brouillons")}
        value={formatNumber(stats.drafts)}
        qualifier={percent(stats.drafts)}
        share={share(stats.drafts)}
        icon={PenLineIcon}
        accent="neutral"
      />
    </section>
  );
}

/** La barre de recherche et de filtres, dont les mois viennent d'une lecture. */
async function BlogFilters({ params }: { params: Record<string, string | undefined> }) {
  const [i18n, months, locale] = await Promise.all([
    getAdminI18n(),
    fetchBlogMonths(),
    getAdminLocale(),
  ]);
  const { formatMonth } = makeFormat(locale);

  return (
    <FilterBar
      basePath={i18n.path("/admin/blog")}
      params={params}
      searchPlaceholder={i18n.t("Rechercher un titre…")}
      filters={[
        { name: "statut", label: i18n.t("Statut"), options: i18n.labels.options(BLOG_STATUS) },
        {
          name: "mois",
          label: i18n.t("Mois"),
          options: months.map((mois) => ({ value: mois, label: formatMonth(`${mois}-01`) })),
        },
      ]}
    />
  );
}

/** La liste filtree et sa pagination : la seule partie que les filtres changent. */
async function BlogTable({
  params,
  page,
}: {
  params: Record<string, string | undefined>;
  page: number;
}) {
  const i18n = await getAdminI18n();
  const { rows, count, error } = await listBlogPosts({
    q: params.q,
    statut: params.statut,
    mois: params.mois,
    page,
  });

  return (
    <>
      {error ? (
        <p className="border-b border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive sm:px-5">
          {i18n.t("Lecture impossible :")} {error.message}
        </p>
      ) : null}

      {!rows.length ? (
        <EmptyState
          icon={NewspaperIcon}
          title={i18n.t("Aucun article")}
          description={i18n.t("Aucun article ne correspond a ces criteres.")}
        />
      ) : (
        <Table className={STACKED_ON_MOBILE}>
          <TableHeader>
            <TableRow>
              <TableHead>{i18n.t("Article")}</TableHead>
              <TableHead>{i18n.t("Statut")}</TableHead>
              <TableHead className="max-lg:hidden">{i18n.t("Auteur")}</TableHead>
              <TableHead className="max-lg:hidden">{i18n.t("Derniere modification")}</TableHead>
              <TableHead className="text-right">{i18n.t("Actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const cover = publicStorageUrl("blog-media", row.cover_image_path);
              // `row.status` reste "programme" en base jusqu'au prochain
              // enregistrement (cf. le commentaire de `effectiveBlogStatus()`) :
              // c'est ce statut calcule, pas la colonne brute, qui decide de
              // l'etiquette affichee et du bouton "Depublier".
              const displayStatus = effectiveBlogStatus(row);
              const stillScheduled = row.status === "programme" && displayStatus === "programme";
              return (
                <TableRow key={row.id}>
                  <TableCell>
                    <Link
                      href={i18n.path(`/admin/blog/${row.id}`)}
                      className="flex items-center gap-3 hover:text-brand"
                    >
                      <span className="relative size-10 shrink-0 overflow-hidden rounded-lg bg-secondary">
                        {cover ? (
                          <Image src={cover} alt="" fill sizes="40px" className="object-cover" />
                        ) : null}
                      </span>
                      <span className="min-w-0">
                        <span className="block max-w-72 truncate font-medium">{row.title}</span>
                        <span className="block max-w-72 truncate text-xs text-muted-foreground">/blog/{row.slug}</span>
                      </span>
                    </Link>
                  </TableCell>
                  <TableCell>
                    <StatusPill tone={i18n.labels.entry(BLOG_STATUS, displayStatus).tone}>
                      {i18n.labels.label(BLOG_STATUS, displayStatus)}
                    </StatusPill>
                    {stillScheduled && row.scheduled_at ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {i18n.t("Le {0}", { "0": i18n.format.formatDateTime(row.scheduled_at) })}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground max-lg:hidden">
                    {row.author_name ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground max-lg:hidden">
                    {i18n.format.formatDateTime(row.updated_at)}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Link
                        href={i18n.path(`/admin/blog/${row.id}`)}
                        className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                      >
                        <PenLineIcon />
                        {i18n.t("Modifier")}
                      </Link>
                      {row.status !== "brouillon" ? (
                        <ActionButton action={unpublishBlogPost.bind(null, row.id)}>
                          {i18n.t("Depublier")}
                        </ActionButton>
                      ) : null}
                      <ActionButton
                        variant="ghost"
                        action={deleteBlogPost.bind(null, row.id)}
                        confirm={{
                          title: i18n.t("Supprimer cet article"),
                          description: i18n.t("L'article sera supprime definitivement, y compris s'il est publie."),
                          actionLabel: i18n.t("Supprimer definitivement"),
                        }}
                      >
                        <Trash2Icon />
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
        basePath={i18n.path("/admin/blog")}
        params={params}
        page={page}
        pageSize={BLOG_PAGE_SIZE}
        total={count}
      />
    </>
  );
}

const str = (value: string | string[] | undefined) =>
  typeof value === "string" && value ? value : undefined;
