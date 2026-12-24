import type { Metadata } from "next";
import { Suspense } from "react";
import { ImageIcon, NewspaperIcon, Trash2Icon } from "lucide-react";

import { ActionButton } from "@/components/admin/action-button";
import { EmptyState } from "@/components/admin/empty-state";
import { FeedComposerDialog } from "@/components/admin/feed-composer-dialog";
import { FeedPostEditor } from "@/components/admin/feed-post-editor";
import { FeedPostPreviewDialog } from "@/components/admin/feed-post-preview-dialog";
import { Pagination } from "@/components/admin/pagination";
import { PageHeader } from "@/components/admin/page-header";
import { Panel, PanelHeader } from "@/components/admin/panel";
import { TableSkeleton } from "@/components/admin/skeletons";
import { retractFeedPost } from "@/lib/actions/feed-posts";
import { requirePermission } from "@/lib/auth";
import { getAdminI18n } from "@/lib/i18n/admin";
import { signStorageUrls } from "@/lib/queries/signed-media";
import { createClient } from "@/lib/supabase/server";

/**
 * §9 — **LE FIL D'ACTUALITE, COTE REDACTION** (migration mobile `0144`,
 * decision client du 2026-12-22).
 *
 * Depuis cette date, le fil n'est plus alimente par ses utilisateurs : ni
 * joueur ni professionnel ne peut publier depuis l'application. Cet ecran est
 * **le seul endroit ou une publication naît**.
 *
 * ⚠️⚠️ **A NE PAS CONFONDRE AVEC « Moderation › Publications »**, et les deux
 * resteront cote a cote dans le rail. Celui-ci ECRIT le fil ; l'autre
 * INSTRUIT ce qui s'y trouve deja — signalements, retraits, refus motives.
 * Leurs permissions different d'ailleurs : `content.validate` ici,
 * `moderation.manage` la-bas.
 *
 * ⚠️ **La liste ci-dessous ne montre que les publications de l'administration
 * connectee**, pas tout le fil. Ce n'est pas une file d'attente, c'est un
 * accuse de reception : « ce que j'ai publie, et je peux le retirer ». Pour
 * voir le fil entier, c'est l'ecran de moderation.
 *
 * ⚠️ La regle n'est pas tenue ici mais par la policy `posts_insert_super_admin`
 * (0144) : cette page pourrait disparaitre sans rouvrir la publication a
 * quiconque.
 */
export async function generateMetadata(): Promise<Metadata> {
  const i18n = await getAdminI18n();
  return { title: i18n.t("Fil d'actualite") };
}

/** Vingt par page, comme les autres files du back-office. */
const PAGE_SIZE = 20;

export default async function AdminFeedPage({
  searchParams,
}: PageProps<"/[locale]/admin/fil">) {
  const i18n = await getAdminI18n();
  await requirePermission("content.validate");

  const resolved = await searchParams;
  const page = Math.max(1, Number(resolved.page ?? 1) || 1);

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: i18n.t("Communication") }, { label: i18n.t("Fil d'actualite") }]}
        title={i18n.t("Publier au fil d'actualite")}
        description={i18n.t("Depuis le 22 decembre 2026, le fil n'est plus alimente par les joueurs ni par les professionnels : les publications viennent d'ici. Deposez une image, ecrivez, publiez.")}
        /* ⚠️ LE COMPOSEUR EST PASSE EN MODALE (2026-12-24, demande client).
           Depile dans la page, il ouvrait l'ecran sur un formulaire vide et
           repoussait « mes publications » sous la ligne de flottaison, alors
           que c'est elle qu'on vient consulter le plus souvent. */
        actions={<FeedComposerDialog />}
      />

      {/* STREAMING : la tete de page part tout de suite, la liste suit —
          elle interroge la base et signe ses vignettes. */}
      <Suspense fallback={<TableSkeleton rows={PAGE_SIZE} header />}>
        <MyPublications page={page} />
      </Suspense>
    </>
  );
}

async function MyPublications({ page }: { page: number }) {
  const i18n = await getAdminI18n();
  const admin = await requirePermission("content.validate");
  const supabase = await createClient();

  // ⚠️ `count: "exact"` : sans lui, `Pagination` ne peut pas savoir s'il
  // existe une page suivante et afficherait « 1-20 sur 20 » sur une liste
  // qui en compte cent.
  const { data, count } = await supabase
    .from("posts")
    .select("id, content, media_url, media_type, created_at, moderation_status", {
      count: "exact",
    })
    .eq("author_id", admin.userId)
    .eq("is_deleted", false)
    .order("created_at", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

  const rows = data ?? [];

  // Une signature par vignette serait une requete par ligne : on signe le lot.
  const signed = await signStorageUrls(
    supabase,
    "post-media",
    rows.map((row) => row.media_url as string | null),
  );

  return (
    <Panel>
      <PanelHeader
        icon={NewspaperIcon}
        title={i18n.t("Mes publications")}
        description={i18n.t("Les vingt dernieres publications mises en ligne depuis ce compte.")}
      />
      {!rows.length ? (
        <EmptyState
          icon={NewspaperIcon}
          title={i18n.t("Aucune publication")}
          description={i18n.t("Ce compte n'a encore rien publie au fil.")}
        />
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((row) => {
            const mediaUrl = row.media_url as string | null;
            const preview = mediaUrl ? signed.get(mediaUrl) ?? null : null;
            return (
              <li key={row.id as string} className="flex items-start gap-2 p-4">
                <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
                  {preview ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={preview} alt="" className="size-full object-cover" />
                  ) : (
                    <ImageIcon className="size-4 text-muted-foreground" />
                  )}
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="line-clamp-3 text-sm text-foreground">
                    {(row.content as string | null)?.trim() || i18n.t("(photo seule)")}
                  </p>
                  <p className="text-[0.6875rem] text-muted-foreground">
                    {new Date(row.created_at as string).toLocaleString(i18n.locale)}
                    {/* ⚠️ Une publication d'administration devrait toujours
                        etre « approuve ». Si elle ne l'est pas, c'est que
                        l'insertion a oublie `moderation_status` : elle est
                        alors invisible de TOUT LE MONDE sauf d'ici, et rien
                        d'autre ne le dirait. */}
                    {row.moderation_status !== "approuve"
                      ? ` · ${i18n.t("⚠️ non visible du fil (etat : {0})", { "0": String(row.moderation_status) })}`
                      : null}
                  </p>
                </div>
                {/* ⚠️ L'ordre est VOIR, MODIFIER, RETIRER — du geste sans
                    consequence au geste irreversible. Trois icones de meme
                    taille cote a cote : les ranger autrement place la
                    corbeille sous le pouce qui visait l'oeil. */}
                <FeedPostPreviewDialog
                  content={(row.content as string | null) ?? null}
                  previewUrl={preview}
                  createdAtLabel={new Date(row.created_at as string).toLocaleString(i18n.locale)}
                  notVisibleLabel={
                    row.moderation_status !== "approuve"
                      ? i18n.t("⚠️ non visible du fil (etat : {0})", {
                          "0": String(row.moderation_status),
                        })
                      : null
                  }
                />
                <FeedPostEditor
                  postId={row.id as string}
                  initialContent={(row.content as string | null) ?? ""}
                  currentPreviewUrl={preview}
                />
                <ActionButton
                  action={retractFeedPost.bind(null, row.id as string)}
                  label={i18n.t("Retirer du fil")}
                  variant="ghost"
                  confirm={{
                    title: i18n.t("Retirer cette publication ?"),
                    description: i18n.t("Elle disparait du fil. Son contenu reste consultable par la moderation."),
                    actionLabel: i18n.t("Retirer"),
                  }}
                >
                  <Trash2Icon className="size-4" />
                </ActionButton>
              </li>
            );
          })}
        </ul>
      )}
      <Pagination
        basePath={i18n.path("/admin/fil")}
        params={{ page: String(page) }}
        page={page}
        pageSize={PAGE_SIZE}
        total={count ?? 0}
      />
    </Panel>
  );
}
