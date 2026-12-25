"use client";

import * as React from "react";
import { ImagePlusIcon, Loader2Icon, SendIcon, XIcon } from "lucide-react";

import { ImageCropper, type CropHandle } from "@/components/admin/image-cropper";
import { UploadBar } from "@/components/admin/upload-bar";
import { uploadMedia } from "@/lib/upload-media";
import { inspectFaststart } from "@/lib/mp4-faststart";
import { extractYouTubeId, youTubeThumbnail } from "@/lib/youtube";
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
  /** `null` = aucun depot en cours. 0-100 sinon. */
  const [progress, setProgress] = React.useState<number | null>(null);
  /**
   * ⚠️ « Cette video a son index a la FIN. » Elle se lit quand meme, mais se
   * parcourt mal : avancer de quelques minutes fait disparaitre le SON sur
   * Android — mesure le 2026-12-24. On AVERTIT sans refuser : la video n'est
   * pas cassee, elle est mal rangee, et l'administration n'a pas toujours un
   * encodeur sous la main.
   */
  const [slowSeek, setSlowSeek] = React.useState(false);
  /**
   * Le lien YouTube, **exclusif du fichier** : `posts.media_url` est UNE
   * colonne. Choisir un fichier vide donc le champ, et inversement — plutôt
   * que de laisser l'action serveur refuser après coup.
   */
  const [youtubeUrl, setYoutubeUrl] = React.useState("");
  const youtubeId = youtubeUrl.trim() ? extractYouTubeId(youtubeUrl) : null;
  /**
   * ⚠️ **UN GIF NE PASSE PAS PAR LE RECADREUR** : un `canvas` n'en garde que
   * la premiere image, l'animation serait perdue SANS UN MOT. On retombe donc
   * sur l'apercu simple, et on dit que le fil le rognera au centre.
   */
  const animated = file?.type === "image/gif";
  /**
   * ⚠️⚠️ **UNE VIDEO NE SE RECADRE PAS NON PLUS**, et pas pour la meme
   * raison : l'application ne lui applique PAS le cadre 4:3 des photos. Elle
   * monte une tuile `aspectRatio: 16/9` avec vignette extraite et disque de
   * lecture (`post-card.tsx`). Recadrer en 4:3 serait donc doublement faux —
   * techniquement impossible au `canvas`, et contraire a ce que le fil
   * affiche.
   */
  const isVideo = file?.type.startsWith("video/") ?? false;
  const skipCrop = animated || isVideo;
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
    setSlowSeek(false);
    if (!next) return;
    // ⚠️ Un fichier chasse le lien : les deux ne peuvent pas coexister.
    setYoutubeUrl("");
    replacePreview(next);
    // ⚠️ Dans le GESTIONNAIRE, pas dans un effet : choisir un fichier est un
    // evenement. Et on n'attend pas le resultat pour afficher l'apercu — la
    // lecture des en-tetes ne doit pas retarder l'image.
    if (next.type === "video/mp4") {
      void inspectFaststart(next).then((verdict) => setSlowSeek(verdict === "moov-at-end"));
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setResult(null);
    try {
      // ⚠️ `FormData` : c'est ce que l'action serveur attend, et c'est la
      // seule forme qui transporte des octets sans les relire en base64.
      // ⚠️⚠️ **C'EST LE FICHIER RECADRE QUI PART, PAS L'ORIGINAL.** Sans
      // cette ligne le recadreur ne serait qu'une decoration : on cadrerait
      // a l'ecran et l'application recouperait au centre, exactement le
      // defaut qu'il existe pour corriger. Le repli sur `file` couvre le
      // GIF et la video (non recadrables) et l'echec de lecture du canvas.
      const cropped = skipCrop ? null : await cropRef.current?.getCroppedFile();
      const outgoing = cropped ?? file;

      let mediaPath = "";
      if (outgoing) {
        const result = await uploadMedia(outgoing, setProgress);
        if (!result.ok) {
          setResult({ ok: false, message: result.message });
          return;
        }
        mediaPath = result.path;
      }

      const form = new FormData();
      form.set("content", content);
      if (mediaPath) form.set("mediaPath", mediaPath);
      if (!mediaPath && youtubeUrl.trim()) form.set("youtubeUrl", youtubeUrl.trim());
      const outcome = await publishFeedPost(form);
      setResult(outcome);
      // On ne vide le formulaire qu'en cas de succes : apres un refus, le
      // texte redige doit rester a l'ecran. Le perdre est exactement ce que
      // le garde-fou des coordonnees (0088) a deja coute une fois.
      if (outcome.ok) {
        setContent("");
        replacePreview(null);
        setSlowSeek(false);
        setYoutubeUrl("");
        // ⚠️ Prevenu APRES le vidage : l'appelant ferme la modale, et une
        // modale qui se rouvre doit repartir sur un formulaire vierge.
        onPublished?.();
      }
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  const empty = !content.trim() && !file && !youtubeUrl.trim();

  return (
    <form onSubmit={submit} className="space-y-5">
      {/* ⚠️⚠️ **PLUS DE « 1. » NI DE « 2. »** (refonte du 2026-12-25). Une
          numérotation annonce une SÉQUENCE OBLIGATOIRE : or le média est
          facultatif, et ses deux voies — fichier ou lien — sont des
          ALTERNATIVES, pas des étapes. Les numéros promettaient un parcours
          que le formulaire n'impose pas. L'état « facultatif » se dit
          maintenant explicitement, ce que « 1. » ne disait pas. */}
      <section className="space-y-3">
        <div className="flex items-baseline gap-2">
          <Label>{i18n.t("Media")}</Label>
          <span className="rounded-full bg-muted px-2 py-0.5 text-[0.625rem] font-medium text-muted-foreground">
            {i18n.t("facultatif")}
          </span>
        </div>
        {file && previewUrl ? (
          <div className="space-y-2">
            {isVideo ? (
              <>
                {/* ⚠️ `aspect-video` = 16:9, le cadre que `post-card.tsx`
                    donne aux videos — PAS le 4:3 des photos. Les deux
                    doivent rester distincts ici, sinon l'apercu ment a
                    nouveau, exactement comme avant le recadreur. */}
                <video
                  src={previewUrl}
                  controls
                  playsInline
                  className="block aspect-video w-full max-w-sm rounded-lg border bg-black object-cover"
                />
                <p className="max-w-sm text-[0.6875rem] leading-relaxed text-muted-foreground">
                  {i18n.t("Une video n'est pas recadrable : le fil l'affiche en 16:9.")}
                </p>
                {/* ⚠️ Un AVERTISSEMENT, pas un refus : le fichier se lit, il
                    se parcourt mal. Et il nomme la commande qui repare —
                    « votre video est mal rangee » sans dire comment la ranger
                    serait un reproche, pas une aide. */}
                {slowSeek ? (
                  <p className="max-w-sm rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[0.6875rem] leading-relaxed text-amber-600 dark:text-amber-400">
                    {i18n.t("Cette video n'est pas optimisee pour la diffusion : son index est a la fin du fichier. Elle se lira, mais avancer dedans peut couper le son. Reencodez-la avec : ffmpeg -i source.mp4 -c copy -movflags +faststart sortie.mp4")}
                  </p>
                ) : null}
              </>
            ) : animated ? (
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
          /* ⚠️ Les deux voies dans UN cadre, séparées par « ou » : posées
             l'une sous l'autre sans cadre, elles se lisaient comme deux
             étapes à faire toutes les deux. Le cadre dit « une seule de ces
             choses », ce que le serveur impose de toute façon. */
          <div className="space-y-3 rounded-xl border border-dashed p-4">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="w-full justify-center sm:w-auto"
            >
              <ImagePlusIcon />
              {i18n.t("Deposer une image ou une video")}
            </Button>

            <div className="flex items-center gap-3">
              <span className="h-px flex-1 bg-border" />
              <span className="text-[0.625rem] uppercase tracking-widest text-muted-foreground">
                {i18n.t("ou")}
              </span>
              <span className="h-px flex-1 bg-border" />
            </div>

            <div className="space-y-2">
              {/* ⚠️ UN VRAI `<label htmlFor>`, pas un paragraphe : un champ
                  sans étiquette associée n'est pas annonçable par un lecteur
                  d'écran, et le `placeholder` ne tient pas ce rôle. */}
              <Label htmlFor="feed-youtube">{i18n.t("Lien YouTube")}</Label>
              <input
                id="feed-youtube"
                type="url"
                inputMode="url"
                value={youtubeUrl}
                onChange={(event) => setYoutubeUrl(event.target.value)}
                disabled={busy}
                placeholder={i18n.t("Coller un lien YouTube")}
                className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              />
              {/* ⚠️ On dit TOUT DE SUITE si le lien est reconnu, avec la même
                  expression que l'application utilisera pour le relire. */}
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

            {progress !== null ? (
              <UploadBar percent={progress} />
            ) : (
              /* ⚠️ Les contraintes en bas du cadre et RACCOURCIES : la phrase
                 d'origine listait cinq formats et deux plafonds au-dessus des
                 commandes, où elle pesait plus lourd qu'elles. */
              <p className="text-[0.6875rem] text-muted-foreground">
                {i18n.t("Images jusqu'a 5 Mo · Video MP4 jusqu'a 50 Mo")}
              </p>
            )}
          </div>
        )}
        {/* ⚠️ `accept` est une COMMODITE de selecteur, pas un controle : le
            format et le poids sont verifies par l'action serveur, qui est la
            seule a pouvoir refuser pour de bon. */}
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,video/mp4"
          onChange={pickFile}
          className="hidden"
        />
      </section>

      <section className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <Label htmlFor="feed-content">{i18n.t("Texte")}</Label>
          {/* ⚠️ Le compteur n'apparaît QU'UNE FOIS la frappe commencée : posé
              en permanence, « 0 / 5000 » sur un champ vide est du bruit. Il
              dit la limite au moment où elle peut devenir un problème. */}
          {content.length > 0 ? (
            <span className="text-[0.625rem] tabular-nums text-muted-foreground">
              {i18n.t("{0} / {1} caracteres", {
                "0": content.length,
                "1": MAX_POST_CONTENT,
              })}
            </span>
          ) : null}
        </div>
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
          {i18n.t("Pas de telephone, d'e-mail ni de reseau social : la base les refuse.")}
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
      {/* ⚠️ Un PIED séparé par un filet : le bouton flottait au ras du
          dernier champ, et son indication se posait à sa droite sur la même
          ligne, où elle ressemblait à une légende du bouton. */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        {/* ⚠️ L'indication dit ce qui MANQUE, et le bouton reste actif : un
            bouton mort sans explication est pire qu'un refus expliqué.
            ⚠️ « un média » et non « une image » — on accepte désormais aussi
            une vidéo et un lien YouTube. */}
        <span className="text-[0.6875rem] text-muted-foreground">
          {empty ? i18n.t("Ecrivez un texte ou ajoutez un media.") : null}
        </span>
        <Button type="submit" disabled={busy} className="gap-2">
          {busy ? <Loader2Icon className="size-4 animate-spin" /> : <SendIcon className="size-4" />}
          {i18n.t("Publier au fil")}
        </Button>
      </div>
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
