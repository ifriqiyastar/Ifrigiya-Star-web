"use client";

import * as React from "react";
import { ImagePlusIcon, Loader2Icon, SendIcon, XIcon } from "lucide-react";

import { ImageCropper, type CropHandle } from "@/components/admin/image-cropper";
import { Button } from "@/components/ui/button";
import { useAdminTranslations } from "@/lib/i18n/admin-client";
import { publishFeedPost } from "@/lib/actions/feed-posts";
import { MAX_POST_CONTENT } from "@/lib/feed-post-shared";
import { cn } from "@/lib/utils";

/**
 * §9 — le composeur du fil (migration mobile `0144`).
 *
 * Deux gestes : **deposer une image**, **ecrire**. L'un des deux suffit.
 *
 * ⚠️⚠️ **LE SELECTEUR DE JOUEUR A ETE RETIRE LE 2026-12-24** (decision
 * client). Il servait a retrouver les photos d'un joueur pour en piocher
 * une ; l'administration depose desormais l'image de son choix. Ce qui
 * disparait avec lui :
 *
 *   * la recopie `player-photos` -> `post-media`. Elle n'existait que
 *     parce que `player-photos` est illisible des joueurs
 *     (`player_photos_read_owner_admin_pro`, 0048) : une publication qui
 *     pointait dessus aurait ete invisible de tous, sans erreur. En
 *     deposant directement dans `post-media`, le probleme n'existe plus ;
 *   * la contrainte de n'illustrer qu'avec une photo DEJA en base.
 *
 * ⚠️ Ce qui NE change pas : le joueur n'est toujours pas enregistre sur la
 * publication — `posts` ne porte ni joueur mis en avant ni seconde image.
 * Son nom n'arrive dans le fil que si l'administration l'ecrit. Lier
 * formellement les deux demanderait une colonne de plus sur `posts` (donc un
 * grant explicite, regle du depot) et une reecriture de `feed_posts()`, deja
 * elargie six fois. C'est une decision a prendre pour elle-meme.
 *
 * ⚠️ **Une image par publication.** `posts.media_url` est une colonne, pas
 * un tableau. Pour en montrer trois, on publie trois fois — ce qui reste
 * honnete vis-a-vis du fil, ou un carrousel silencieux n'existerait pas.
 */
export function FeedPostComposer({ onPublished }: { onPublished?: () => void } = {}) {
  const i18n = useAdminTranslations();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [file, setFile] = React.useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [content, setContent] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const cropRef = React.useRef<CropHandle>(null);
  /**
   * ⚠️ **UN GIF NE PASSE PAS PAR LE RECADREUR** : un `canvas` n'en garde que
   * la premiere image, l'animation serait perdue SANS UN MOT. On retombe donc
   * sur l'apercu simple, et on dit que le fil le rognera au centre.
   */
  const animated = file?.type === "image/gif";
  const [result, setResult] = React.useState<{ ok: boolean; message: string } | null>(null);

  /**
   * ⚠️ `URL.createObjectURL` RESERVE de la memoire jusqu'a revocation : sans
   * le `revokeObjectURL` ci-dessous, choisir dix images d'affilee en
   * retiendrait dix. On revoque donc l'ancien apercu a chaque remplacement,
   * et au demontage.
   */
  function replacePreview(next: File | null) {
    setPreviewUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return next ? URL.createObjectURL(next) : null;
    });
    setFile(next);
  }

  React.useEffect(() => {
    return () => {
      // Lu depuis l'etat au demontage : la fonction de nettoyage ne doit pas
      // capturer une URL perimee.
      setPreviewUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return null;
      });
    };
  }, []);

  function pickFile(event: React.ChangeEvent<HTMLInputElement>) {
    const next = event.target.files?.[0] ?? null;
    // ⚠️ On vide l'input TOUT DE SUITE : sans cela, rechoisir le meme
    // fichier apres l'avoir retire ne declenche aucun `change`.
    event.target.value = "";
    if (next) replacePreview(next);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setResult(null);
    try {
      // ⚠️ `FormData` : c'est ce que l'action serveur attend, et c'est la
      // seule forme qui transporte des octets sans les relire en base64.
      const form = new FormData();
      form.set("content", content);
      // ⚠️⚠️ **C'EST LE FICHIER RECADRE QUI PART, PAS L'ORIGINAL.** Sans
      // cette ligne le recadreur ne serait qu'une decoration : on cadrerait
      // a l'ecran et l'application recouperait au centre, exactement le
      // defaut qu'il existe pour corriger. Le repli sur `file` couvre le
      // GIF (non recadrable) et l'echec de lecture du canvas.
      const cropped = animated ? null : await cropRef.current?.getCroppedFile();
      if (cropped ?? file) form.set("photo", (cropped ?? file) as File);
      const outcome = await publishFeedPost(form);
      setResult(outcome);
      // On ne vide le formulaire qu'en cas de succes : apres un refus, le
      // texte redige doit rester a l'ecran. Le perdre est exactement ce que
      // le garde-fou des coordonnees (0088) a deja coute une fois.
      if (outcome.ok) {
        setContent("");
        replacePreview(null);
        // ⚠️ Prevenu APRES le vidage : l'appelant ferme la modale, et une
        // modale qui se rouvre doit repartir sur un formulaire vierge.
        onPublished?.();
      }
    } finally {
      setBusy(false);
    }
  }

  const empty = !content.trim() && !file;

  return (
    <form onSubmit={submit} className="space-y-5">
      <section className="space-y-2">
        <Label>{i18n.t("1. L'image")}</Label>
        {file && previewUrl ? (
          <div className="space-y-2">
            {animated ? (
              <>
                <div className="relative w-full max-w-sm overflow-hidden rounded-lg border">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={previewUrl} alt="" className="block aspect-[4/3] w-full object-cover" />
                </div>
                <p className="max-w-sm text-[0.6875rem] leading-relaxed text-muted-foreground">
                  {i18n.t("Un GIF anime n'est pas recadrable : le fil le rognera au centre.")}
                </p>
              </>
            ) : (
              /* ⚠️ `key` : le recadreur cree son URL d'objet a
                 l'initialisation et remet zoom et cadrage a zero au
                 remontage. Sans cette cle, choisir une seconde image
                 garderait le zoom de la premiere et afficherait l'ancienne
                 URL. */
              <ImageCropper
                key={`${file.name}-${file.size}-${file.lastModified}`}
                ref={cropRef}
                file={file}
                disabled={busy}
              />
            )}
            <Button
              type="button"
              variant="destructive"
              size="xs"
              disabled={busy}
              onClick={() => replacePreview(null)}
            >
              <XIcon />
              {i18n.t("Retirer")}
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            <ImagePlusIcon />
            {i18n.t("Deposer une image")}
          </Button>
        )}
        {/* ⚠️ `accept` est une COMMODITE de selecteur, pas un controle : le
            format et le poids sont verifies par l'action serveur, qui est la
            seule a pouvoir refuser pour de bon. */}
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={pickFile}
          className="hidden"
        />
        <p className="text-[0.6875rem] leading-relaxed text-muted-foreground">
          {i18n.t("JPEG, PNG, WebP ou GIF, 5 Mo au maximum. L'apercu montre le cadrage 4:3 du fil : ce qui en deborde sera rogne.")}
        </p>
      </section>

      <section className="space-y-2">
        <Label htmlFor="feed-content">{i18n.t("2. Le texte")}</Label>
        <textarea
          id="feed-content"
          value={content}
          onChange={(event) => setContent(event.target.value)}
          disabled={busy}
          rows={5}
          maxLength={MAX_POST_CONTENT}
          placeholder={i18n.t("Ex : ce que la communaute lira dans son fil.")}
          className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
        />
        <p className="text-[0.6875rem] leading-relaxed text-muted-foreground">
          {/* La regle de 0088 vaut pour l'administration aussi : la dire
              AVANT la frappe, pas en refus apres l'envoi. */}
          {i18n.t("Pas de telephone, d'e-mail ni de reseau social dans le texte : la base les refuse, pour tout le monde.")}
        </p>
      </section>

      {result ? (
        <p
          aria-live="polite"
          className={cn(
            "rounded-lg px-3 py-2 text-xs",
            result.ok ? "bg-primary/10 text-primary" : "bg-destructive/10 text-destructive",
          )}
        >
          {result.message}
        </p>
      ) : null}

      {/* ⚠️ Le bouton n'est PAS desactive quand le formulaire est vide : un
          bouton mort sans explication est pire qu'un refus explique. Il
          l'est pendant l'envoi, ce qui est un etat, pas un jugement. */}
      <Button type="submit" disabled={busy} className="gap-2">
        {busy ? <Loader2Icon className="size-4 animate-spin" /> : <SendIcon className="size-4" />}
        {i18n.t("Publier au fil")}
      </Button>
      {empty ? (
        <span className="ml-3 text-[0.6875rem] text-muted-foreground">
          {i18n.t("Ecrivez un texte ou deposez une image.")}
        </span>
      ) : null}
    </form>
  );
}

function Label({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="block text-xs font-semibold text-foreground">
      {children}
    </label>
  );
}
