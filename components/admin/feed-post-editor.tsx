"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ImagePlusIcon, Loader2Icon, PencilIcon, XIcon } from "lucide-react";
import { toast } from "sonner";

import { ImageCropper, type CropHandle } from "@/components/admin/image-cropper";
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
}: {
  postId: string;
  initialContent: string;
  /** Vignette signee de l'image EN LIGNE, ou null si la publication est un texte seul. */
  currentPreviewUrl: string | null;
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
  /** Un GIF ne se recadre pas au `canvas` — voir `ImageCropper`. */
  const animated = file?.type === "image/gif";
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
    replaceLocal(null);
  }, [initialContent]);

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
    replaceLocal(next);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setPending(true);
    try {
      const form = new FormData();
      form.set("content", content);
      // ⚠️ Le fichier RECADRE, jamais l'original — sinon le recadreur ne
      // serait qu'une decoration et l'application recouperait au centre.
      const cropped = file && !animated ? await cropRef.current?.getCroppedFile() : null;
      const outgoing = cropped ?? file;
      if (outgoing) form.set("photo", outgoing);
      if (removePhoto && !outgoing) form.set("removePhoto", "1");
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
              <Label>{i18n.t("1. L'image")}</Label>
              {/* ⚠️ On recadre seulement une image NOUVELLE. Celle deja en
                  ligne est deja coupee au 4:3 (elle est passee par ici), la
                  recadrer une seconde fois la degraderait pour rien — on la
                  montre telle quelle, dans le cadre du fil. */}
              {file && !animated ? (
                <ImageCropper
                  key={`${file.name}-${file.size}-${file.lastModified}`}
                  ref={cropRef}
                  file={file}
                  disabled={busy}
                />
              ) : shownPreview ? (
                <div className="relative w-full max-w-xs overflow-hidden rounded-lg border">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={shownPreview} alt="" className="block aspect-[4/3] w-full object-cover" />
                </div>
              ) : null}
              {shownPreview || file ? (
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
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
              >
                <ImagePlusIcon />
                {shownPreview ? i18n.t("Remplacer l'image") : i18n.t("Deposer une image")}
              </Button>
              <input
                ref={inputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={pickFile}
                className="hidden"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor={`feed-edit-${postId}`}>{i18n.t("2. Le texte")}</Label>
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
                {i18n.t("Pas de telephone, d'e-mail ni de reseau social dans le texte : la base les refuse, pour tout le monde.")}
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
