"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ImagePlusIcon, Loader2Icon, PencilIcon, XIcon } from "lucide-react";
import { toast } from "sonner";

import { ImageCropper, type CropHandle } from "@/components/admin/image-cropper";
import { UploadBar } from "@/components/admin/upload-bar";
import { uploadMedia } from "@/lib/upload-media";
import { extractYouTubeId, youTubeThumbnail } from "@/lib/youtube";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { updateFeedPost } from "@/lib/actions/feed-posts";
import { useAdminI18n, useAdminTranslations } from "@/lib/i18n/admin-client";
import { MAX_POST_CONTENT } from "@/lib/feed-post-shared";

/**
 * Corriger une publication deja en ligne (2026-12-24, demande client).
 *
 * ⚠️ **Le retrait existait deja, la correction non** : on ne pouvait que
 * supprimer et republier, ce qui faisait perdre la date et les reactions
 * deja recues.
 *
 * ⚠️ `asTrigger` est repris mot pour mot de `ReasonDialog`, et ce n'est pas
 * de la copie par negligence : Base UI fusionne `data-slot` differemment au
 * rendu serveur et au rendu client, d'ou une erreur d'hydratation sur chaque
 * dialogue rendu depuis une page serveur. Les deux dialogues doivent poser
 * le meme attribut sur leur declencheur.
 */
function asTrigger(trigger: React.ReactNode): React.ReactElement {
  return React.isValidElement(trigger)
    ? React.cloneElement(trigger as React.ReactElement<Record<string, unknown>>, {
        "data-slot": "dialog-trigger",
      })
    : (trigger as unknown as React.ReactElement);
}

export function FeedPostEditor({
  postId,
  initialContent,
  currentPreviewUrl,
  currentMediaType,
}: {
  postId: string;
  initialContent: string;
  /** Vignette signee du media EN LIGNE, ou null si la publication est un texte seul. */
  currentPreviewUrl: string | null;
  /** `posts.media_type` du media en ligne : une video ne se montre pas dans une `<img>`. */
  currentMediaType?: string | null;
}) {
  const i18n = useAdminTranslations();
  const { dict } = useAdminI18n();
  const router = useRouter();
  const inputRef = React.useRef<HTMLInputElement>(null);

  const [open, setOpen] = React.useState(false);
  const [content, setContent] = React.useState(initialContent);
  const [file, setFile] = React.useState<File | null>(null);
  const [localPreview, setLocalPreview] = React.useState<string | null>(null);
  const [removePhoto, setRemovePhoto] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [refreshing, startRefresh] = React.useTransition();
  const cropRef = React.useRef<CropHandle>(null);
  const [progress, setProgress] = React.useState<number | null>(null);
  /**
   * Le lien YouTube, **exclusif du fichier** (`posts.media_url` est UNE
   * colonne).
   *
   * ⚠️ Initialisé depuis la publication EN LIGNE quand c'en est déjà une :
   * ouvrir « Modifier » sur une publication YouTube et trouver le champ vide
   * laisserait croire que le lien a été perdu, et l'enregistrer en l'état
   * l'aurait effectivement effacé.
   */
  const [youtubeUrl, setYoutubeUrl] = React.useState(
    currentMediaType === "lien" ? (currentPreviewUrl ?? "") : "",
  );
  const youtubeId = youtubeUrl.trim() ? extractYouTubeId(youtubeUrl) : null;
  /** Un GIF ne se recadre pas au `canvas` — voir `ImageCropper`. */
  const animated = file?.type === "image/gif";
  /** Une video non plus, et le fil l'affiche en 16:9, pas en 4:3. */
  const isVideo = file?.type.startsWith("video/") ?? false;
  const skipCrop = animated || isVideo;
  const busy = pending || refreshing;

  /** Ce qui s'affiche : la nouvelle image si on en a choisi une, sinon celle en ligne. */
  const shownPreview = localPreview ?? (removePhoto ? null : currentPreviewUrl);

  function replaceLocal(next: File | null) {
    setLocalPreview((old) => {
      // ⚠️ `createObjectURL` reserve de la memoire jusqu'a revocation.
      if (old) URL.revokeObjectURL(old);
      return next ? URL.createObjectURL(next) : null;
    });
    setFile(next);
  }

  /** Remettre le formulaire sur l'etat EN LIGNE — pas sur du vide. */
  const reset = React.useCallback(() => {
    setContent(initialContent);
    setRemovePhoto(false);
    setYoutubeUrl(currentMediaType === "lien" ? (currentPreviewUrl ?? "") : "");
    replaceLocal(null);
  }, [initialContent, currentMediaType, currentPreviewUrl]);

  React.useEffect(() => {
    return () => {
      setLocalPreview((old) => {
        if (old) URL.revokeObjectURL(old);
        return null;
      });
    };
  }, []);

  function pickFile(event: React.ChangeEvent<HTMLInputElement>) {
    const next = event.target.files?.[0] ?? null;
    // Sans ce vidage, rechoisir le meme fichier ne declenche aucun `change`.
    event.target.value = "";
    if (!next) return;
    setRemovePhoto(false);
    setYoutubeUrl("");
    replaceLocal(next);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setPending(true);
    try {
      // ⚠️ Le fichier RECADRE, jamais l'original — sinon le recadreur ne
      // serait qu'une decoration et l'application recouperait au centre.
      const cropped = file && !skipCrop ? await cropRef.current?.getCroppedFile() : null;
      const outgoing = cropped ?? file;

      let mediaPath = "";
      if (outgoing) {
        const uploaded = await uploadMedia(outgoing, setProgress);
        if (!uploaded.ok) {
          toast.error(uploaded.message);
          return;
        }
        mediaPath = uploaded.path;
      }

      const form = new FormData();
      form.set("content", content);
      if (mediaPath) form.set("mediaPath", mediaPath);
      if (!mediaPath && youtubeUrl.trim()) form.set("youtubeUrl", youtubeUrl.trim());
      if (removePhoto && !mediaPath && !youtubeUrl.trim()) form.set("removePhoto", "1");
      const result = await updateFeedPost(postId, form);
      if (result.ok) {
        toast.success(result.message);
        setOpen(false);
        replaceLocal(null);
        setRemovePhoto(false);
        startRefresh(() => router.refresh());
      } else {
        // On ne ferme PAS et on ne vide PAS : apres un refus, le texte
        // redige doit rester a l'ecran (meme regle que le composeur).
        toast.error(result.message);
      }
    } catch {
      toast.error(dict.common.actionFailed);
    } finally {
      setPending(false);
      setProgress(null);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // Rouvrir doit repartir de ce qui est EN LIGNE, pas d'un brouillon
        // abandonne la fois precedente.
        if (!next) reset();
      }}
    >
      <DialogTrigger
        data-action-busy={busy ? "true" : undefined}
        render={asTrigger(
          <Button variant="ghost" size="icon" aria-label={i18n.t("Modifier")}>
            <PencilIcon className="size-4" />
          </Button>,
        )}
      />
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{i18n.t("Modifier la publication")}</DialogTitle>
            <DialogDescription>
              {i18n.t("Les corrections sont visibles immediatement dans le fil. La date de publication et les reactions deja recues sont conservees.")}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-baseline gap-2">
                <Label>{i18n.t("Media")}</Label>
                <span className="rounded-full bg-muted px-2 py-0.5 text-[0.625rem] font-medium text-muted-foreground">
                  {i18n.t("facultatif")}
                </span>
              </div>
              {/* ⚠️ On recadre seulement une image NOUVELLE. Celle deja en
                  ligne est deja coupee au 4:3 (elle est passee par ici), la
                  recadrer une seconde fois la degraderait pour rien — on la
                  montre telle quelle, dans le cadre du fil. */}
              {file && isVideo ? (
                <video
                  src={localPreview ?? undefined}
                  controls
                  playsInline
                  className="block aspect-video w-full max-w-xs rounded-lg border bg-black object-cover"
                />
              ) : file && !animated ? (
                <ImageCropper
                  key={`${file.name}-${file.size}-${file.lastModified}`}
                  ref={cropRef}
                  file={file}
                  disabled={busy}
                />
              ) : shownPreview && !file && currentMediaType === "video" ? (
                /* ⚠️ Le media EN LIGNE est une video : une `<img>` n'afficherait
                   rien du tout, et l'ecran laisserait croire a un media perdu. */
                <video
                  src={shownPreview}
                  controls
                  playsInline
                  className="block aspect-video w-full max-w-xs rounded-lg border bg-black object-cover"
                />
              ) : !file && currentMediaType === "lien" ? (
                /* ⚠️ Le média EN LIGNE est un lien YouTube : ce n'est pas un
                   fichier, donc ni `<img>` ni `<video>` ne l'afficheraient.
                   La vignette vient de YouTube, et le champ ci-dessous porte
                   déjà l'URL — on ne montre donc rien de plus ici. */
                null
              ) : shownPreview ? (
                <div className="relative w-full max-w-xs overflow-hidden rounded-lg border">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={shownPreview} alt="" className="block aspect-[4/3] w-full object-cover" />
                </div>
              ) : null}
              {(shownPreview || file) && currentMediaType !== "lien" ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="xs"
                  disabled={busy}
                  onClick={() => {
                    replaceLocal(null);
                    setRemovePhoto(true);
                  }}
                >
                  <XIcon />
                  {i18n.t("Retirer")}
                </Button>
              ) : null}
              {/* ⚠️⚠️ **LE LIEN YOUTUBE MANQUAIT ICI** (ajouté le 2026-12-25) :
                  on pouvait publier une vidéo YouTube mais pas la corriger,
                  ni en changer, ni même VOIR son adresse — la modification
                  d'une telle publication l'aurait silencieusement privée de
                  son média. Il ne s'affiche que si aucun FICHIER n'est
                  choisi : les deux remplissent la même colonne. */}
              {!file ? (
                <div className="space-y-2">
                  <Label htmlFor={`feed-edit-yt-${postId}`}>{i18n.t("Lien YouTube")}</Label>
                  <input
                    id={`feed-edit-yt-${postId}`}
                    type="url"
                    inputMode="url"
                    value={youtubeUrl}
                    onChange={(event) => setYoutubeUrl(event.target.value)}
                    disabled={busy}
                    placeholder={i18n.t("Coller un lien YouTube")}
                    className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  />
                  {youtubeUrl.trim() && youtubeId ? (
                    <div className="flex items-center gap-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={youTubeThumbnail(youtubeId)}
                        alt=""
                        className="aspect-video w-20 rounded border object-cover"
                      />
                      <span className="text-[0.6875rem] text-muted-foreground">
                        {i18n.t("Lien YouTube reconnu.")}
                      </span>
                    </div>
                  ) : youtubeUrl.trim() ? (
                    <p className="text-[0.6875rem] text-destructive">
                      {i18n.t("Lien non reconnu : collez l'adresse complete d'une video YouTube.")}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {/* ⚠️ L'UN OU L'AUTRE : pendant le depot, la barre prend la
                  place du bouton. Ajoutee ailleurs, elle decalait le contenu
                  de la modale a chaque envoi. */}
              {progress !== null ? (
                <UploadBar percent={progress} />
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => inputRef.current?.click()}
                >
                  <ImagePlusIcon />
                  {shownPreview ? i18n.t("Remplacer le media") : i18n.t("Deposer une image ou une video")}
                </Button>
              )}
              <input
                ref={inputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,video/mp4"
                onChange={pickFile}
                className="hidden"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor={`feed-edit-${postId}`}>{i18n.t("Texte")}</Label>
              <textarea
                id={`feed-edit-${postId}`}
                value={content}
                onChange={(event) => setContent(event.target.value)}
                disabled={busy}
                rows={6}
                maxLength={MAX_POST_CONTENT}
                className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              />
              <p className="text-[0.6875rem] leading-relaxed text-muted-foreground">
                {i18n.t("Pas de telephone, d'e-mail ni de reseau social : la base les refuse.")}
              </p>
            </div>
          </div>

          <DialogFooter>
            <DialogClose
              render={
                <Button type="button" variant="outline" disabled={busy}>
                  {i18n.t("Annuler")}
                </Button>
              }
            />
            <Button type="submit" disabled={busy}>
              {busy ? <Loader2Icon className="animate-spin" /> : null}
              {i18n.t("Enregistrer")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
