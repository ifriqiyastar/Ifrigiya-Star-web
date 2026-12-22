import type { Metadata } from "next";
import { Suspense } from "react";
import { ImageIcon, NewspaperIcon, SquarePenIcon, Trash2Icon } from "lucide-react";

import { ActionButton } from "@/components/admin/action-button";
import { EmptyState } from "@/components/admin/empty-state";
import { FeedPostComposer } from "@/components/admin/feed-post-composer";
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

export default async function AdminFeedPage() {
  const i18n = await getAdminI18n();
  await requirePermission("content.validate");

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: i18n.t("Communication") }, { label: i18n.t("Fil d'actualite") }]}
        title={i18n.t("Publier au fil d'actualite")}
        description={i18n.t("Depuis le 22 decembre 2026, le fil n'est plus alimente par les joueurs ni par les professionnels : les publications viennent d'ici. Choisissez un joueur, piochez dans ses photos, ecrivez.")}
      />

      <Panel>
        <PanelHeader
          icon={SquarePenIcon}
          title={i18n.t("Nouvelle publication")}
          description={i18n.t("Elle est mise en ligne immediatement, sans passer par la file de validation.")}
        />
        <div className="p-4">
          <FeedPostComposer />
        </div>
      </Panel>

      {/* STREAMING : la tete de page et le composeur partent tout de suite,
          la liste suit. Elle interroge la base et signe ses vignettes — sans
          cette frontiere, on attendrait les deux avant d'afficher quoi que
          ce soit, y compris le formulaire qui est la raison de la visite. */}
      <Suspense fallback={<TableSkeleton rows={3} header />}>
        <MyPublications />
      </Suspense>
    </>
  );
}

async function MyPublications() {
  const i18n = await getAdminI18n();
  const admin = await requirePermission("content.validate");
  const supabase = await createClient();

  const { data } = await supabase
    .from("posts")
    .select("id, content, media_url, media_type, created_at, moderation_status")
    .eq("author_id", admin.userId)
    .eq("is_deleted", false)
    .order("created_at", { ascending: false })
    .limit(20);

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
              <li key={row.id as string} className="flex items-start gap-3 p-4">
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
    </Panel>
  );
}
