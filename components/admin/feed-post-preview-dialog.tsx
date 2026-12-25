"use client";

import * as React from "react";
import { EyeIcon, ImageIcon } from "lucide-react";

import { BrandMark } from "@/components/admin/brand-mark";
import { extractYouTubeId, youTubeThumbnail } from "@/lib/youtube";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useAdminTranslations } from "@/lib/i18n/admin-client";

function asTrigger(trigger: React.ReactNode): React.ReactElement {
  return React.isValidElement(trigger)
    ? React.cloneElement(trigger as React.ReactElement<Record<string, unknown>>, {
        "data-slot": "dialog-trigger",
      })
    : (trigger as unknown as React.ReactElement);
}

/**
 * « Voir la publication » — telle que l'application l'affiche.
 *
 * ⚠️⚠️ **ON NE REUTILISE PAS `PostPreviewDialog`**, et ce n'est pas un oubli :
 * celui-la est la popup de MODERATION. Ses quatre gestes (approuver, refuser,
 * masquer, supprimer) sont des accessoires OBLIGATOIRES, il affiche les
 * signalements et le fil des commentaires, et il garde sur
 * `moderation.manage`. Cet ecran-ci publie, sous `content.validate` : lui
 * passer quatre actions de moderation pour en obtenir un apercu serait
 * detourner un composant de son role, et importer dans cette page des gestes
 * que son permissionnaire n'a pas.
 *
 * Ce qu'on montre ici est donc volontairement MINCE : l'entete de marque, le
 * media, le texte, la date. C'est ce que le lecteur verra, et c'est la seule
 * question que se pose quelqu'un qui vient de publier.
 *
 * ⚠️ L'entete porte **Ifriqiya Soccer Star**, pas le nom du compte : c'est
 * exactement ce que fait `PostCard` cote application depuis le 2026-12-24
 * (`author_role === "admin"`). Un apercu qui montrerait le nom de
 * l'administrateur mentirait sur ce que lit la base.
 */
export function FeedPostPreviewDialog({
  content,
  previewUrl,
  mediaType,
  createdAtLabel,
  notVisibleLabel,
}: {
  content: string | null;
  /** `posts.media_type` — il decide du cadre, 4:3 pour une photo, 16:9 pour une video. */
  mediaType?: string | null;
  /** Vignette DEJA signee par la page : ce composant est client, il ne signe rien. */
  previewUrl: string | null;
  createdAtLabel: string;
  /** Renseigne seulement si la publication n'est pas « approuve ». */
  notVisibleLabel?: string | null;
}) {
  const i18n = useAdminTranslations();

  return (
    <Dialog>
      <DialogTrigger
        render={asTrigger(
          <Button variant="ghost" size="icon" aria-label={i18n.t("Voir la publication")}>
            <EyeIcon className="size-4" />
          </Button>,
        )}
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{i18n.t("Voir la publication")}</DialogTitle>
          <DialogDescription>
            {i18n.t("Telle qu'elle apparait dans le fil de l'application.")}
          </DialogDescription>
        </DialogHeader>

        {/* La carte, dans l'ordre ou l'application la compose. */}
        <div className="space-y-3 rounded-xl border bg-card p-4">
          <div className="flex items-center gap-3">
            {/* ⚠️ `BrandMark`, jamais une `<img>` ecrite ici : le logo vit a
                UN seul endroit dans ce depot (`components/admin/brand-mark.tsx`),
                et le fichier porte deja son fond noir arrondi — l'encadrer
                une deuxieme fois rognerait ses angles. */}
            <BrandMark size={40} className="size-10 rounded-xl" />
            <div className="min-w-0">
              <p className="text-sm font-semibold">Ifriqiya Soccer Star</p>
              <p className="text-xs text-muted-foreground">{createdAtLabel}</p>
            </div>
          </div>

          {content?.trim() ? (
            // `whitespace-pre-wrap` : les retours a la ligne tapes dans le
            // composeur sont stockes tels quels et rendus par l'application.
            <p className="whitespace-pre-wrap text-sm">{content}</p>
          ) : null}

          {mediaType === "lien" && previewUrl ? (
            /* ⚠️ Un lien YouTube n'est pas un fichier : on montre la vignette
               publique de YouTube, dans le cadre 16:9 que `post-card.tsx`
               donne aux vidéos. Un `<video src="https://youtube.com/…">`
               n'afficherait rien du tout. */
            (() => {
              const id = extractYouTubeId(previewUrl);
              return id ? (
                <a
                  href={previewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="block overflow-hidden rounded-lg border"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={youTubeThumbnail(id)}
                    alt=""
                    className="block aspect-video w-full object-cover"
                  />
                </a>
              ) : null;
            })()
          ) : previewUrl && mediaType === "video" ? (
            /* ⚠️ `aspect-video` (16:9) : `post-card.tsx` donne aux VIDEOS une
               tuile 16:9 avec vignette et disque de lecture, pas le 4:3 des
               photos. Reutiliser le cadre des photos ici rendrait l'apercu
               faux pour toute publication video. */
            <video
              src={previewUrl}
              controls
              playsInline
              className="block aspect-video w-full rounded-lg border bg-black object-cover"
            />
          ) : previewUrl ? (
            /* ⚠️⚠️ **`aspect-[4/3]` + `object-cover` — C'EST LE CADRE DE
               L'APPLICATION, PAS UN CHOIX DE MISE EN PAGE.** `PostCard`
               (mobile) pose `aspectRatio: 4/3` avec `contentFit="cover"` :
               toute image qui n'est pas en 4:3 y est ROGNEE, centree. Une
               photo en portrait y perd son haut et son bas.

               Montrer ici l'image a sa forme naturelle rendait cet apercu
               MENSONGER — on validait un cadrage que le lecteur ne verrait
               jamais. Les deux valeurs doivent rester accordees a
               `post-card.tsx` : si le cadre bouge la-bas, il bouge ici. */
            <div className="overflow-hidden rounded-lg border">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={previewUrl} alt="" className="block aspect-[4/3] w-full object-cover" />
            </div>
          ) : content?.trim() ? null : (
            <div className="flex items-center gap-2 rounded-lg border border-dashed p-4 text-xs text-muted-foreground">
              <ImageIcon className="size-4" />
              {mediaType === "video" || mediaType === "lien"
                ? i18n.t("(video seule)")
                : i18n.t("(photo seule)")}
            </div>
          )}
        </div>

        {/* ⚠️ Le meme avertissement que la liste : une publication qui n'est
            pas « approuve » n'est visible de PERSONNE sauf de son auteur, et
            rien d'autre ne le dirait. L'apercu serait trompeur sans lui. */}
        {notVisibleLabel ? (
          <p className="text-xs text-destructive">{notVisibleLabel}</p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
