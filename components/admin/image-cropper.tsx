"use client";

import * as React from "react";
import { MinusIcon, PlusIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useAdminTranslations } from "@/lib/i18n/admin-client";

/**
 * LE CADRE DU FIL — 4:3, et il n'est pas choisi ici.
 *
 * ⚠️ `PostCard` (application mobile, `src/components/post-card.tsx`) pose
 * `aspectRatio: 4/3` avec `contentFit="cover"`. Ces deux constantes suivent
 * ce cadre : si le fil change de proportion, c'est ICI qu'il faut le
 * reporter, sinon le recadrage decide d'une image que l'application
 * recoupera encore.
 */
const ASPECT = 4 / 3;

/**
 * La taille du fichier produit.
 *
 * ⚠️ Assez pour un ecran a forte densite (le fil s'affiche pleine largeur sur
 * telephone), pas plus : le mur de ce projet est le quota de stockage
 * Supabase, pas la resolution. 1440x1080 en JPEG 0.9 pese ~200-400 ko la ou
 * l'original d'un appareil photo en pese 4 Mo.
 */
const OUTPUT_WIDTH = 1440;
const OUTPUT_HEIGHT = OUTPUT_WIDTH / ASPECT;

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

export type CropHandle = {
  /** Le fichier recadre, ou `null` si l'image n'a pas pu etre lue. */
  getCroppedFile: () => Promise<File | null>;
};

/**
 * Recadrage d'une image avant publication (2026-12-24, demande client).
 *
 * ⚠️⚠️ **CE QU'IL RESOUT** : l'application rogne au CENTRE, automatiquement.
 * Une photo en portrait y perdait son haut et son bas — donc, pour un fil qui
 * parle de joueurs, souvent la tete. Encadrer l'apercu a 4:3 a rendu le
 * probleme VISIBLE ; ce composant le rend REPARABLE : on deplace et on zoome
 * jusqu'a ce que le cadre contienne ce qu'on veut montrer, et c'est cette
 * image-la qui part, deja coupee.
 *
 * ⚠️ **Aucune bibliotheque** : glisser-deposer en `pointer events`, decoupe au
 * `canvas`. Un paquet de recadrage aurait apporte ses propres gestes tactiles,
 * son theme et ses 40 ko pour un ecran d'administration.
 *
 * ⚠️ **Les GIF ne passent PAS par ici** — l'appelant ne doit pas le monter
 * pour eux : un `canvas` n'en garde que la premiere image, et l'animation
 * serait perdue **en silence**.
 */
export function ImageCropper({
  file,
  disabled,
  ref,
}: {
  file: File;
  disabled?: boolean;
  ref?: React.Ref<CropHandle>;
}) {
  const i18n = useAdminTranslations();
  const frameRef = React.useRef<HTMLDivElement>(null);
  const imageRef = React.useRef<HTMLImageElement | null>(null);

  /**
   * ⚠️⚠️ **L'URL EST CREEE A L'INITIALISATION, PAS DANS UN EFFET**, et
   * l'appelant REMONTE ce composant quand le fichier change (`key`).
   *
   * La premiere version posait `setUrl`, `setNatural`, `setZoom` et
   * `setOffset` dans un `useEffect([file])` — ce que `react-hooks/set-state-
   * in-effect` refuse, a juste titre : changer d'image est un EVENEMENT, pas
   * une synchronisation avec un systeme exterieur, et cette forme produisait
   * un rendu a vide puis un second avec l'URL. C'est la meme lecon que la
   * galerie de `feed-post-composer.tsx`, deja payee la-bas.
   *
   * Le remontage remet zoom et cadrage a zero gratuitement, ce que quatre
   * `setState` devaient faire a la main — et oublier l'un des quatre
   * laissait le zoom de l'image precedente sur la nouvelle.
   */
  const [url] = React.useState(() => URL.createObjectURL(file));
  const [natural, setNatural] = React.useState<{ w: number; h: number } | null>(null);
  const [frameWidth, setFrameWidth] = React.useState(0);
  const [zoom, setZoom] = React.useState(MIN_ZOOM);
  const [offset, setOffset] = React.useState({ x: 0, y: 0 });

  const frameHeight = frameWidth / ASPECT;

  /**
   * L'echelle a laquelle l'image COUVRE tout juste le cadre. C'est le
   * `cover` de l'application, reproduit : en dessous, un bord de cadre
   * resterait vide, ce que le fil ne montrera jamais.
   */
  const baseScale = React.useMemo(() => {
    if (!natural || !frameWidth) return 1;
    return Math.max(frameWidth / natural.w, frameHeight / natural.h);
  }, [natural, frameWidth, frameHeight]);

  const drawnWidth = natural ? natural.w * baseScale * zoom : 0;
  const drawnHeight = natural ? natural.h * baseScale * zoom : 0;

  /** Le cadre ne doit JAMAIS laisser voir du vide : on borne le deplacement. */
  const clamp = React.useCallback(
    (next: { x: number; y: number }, w: number, h: number) => ({
      x: Math.min(0, Math.max(frameWidth - w, next.x)),
      y: Math.min(0, Math.max(frameHeight - h, next.y)),
    }),
    [frameWidth, frameHeight],
  );

  // ⚠️ Revoquee au demontage, et c'est suffisant PARCE QUE l'appelant
  // remonte : sans `key`, choisir dix images d'affilee en retiendrait dix en
  // memoire.
  React.useEffect(() => () => URL.revokeObjectURL(url), [url]);

  // La largeur du cadre est mesuree, pas supposee : le panneau se redimensionne
  // avec la fenetre, et un recadrage calcule sur une largeur perimee coupe a
  // cote.
  React.useEffect(() => {
    const node = frameRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      setFrameWidth(entry.contentRect.width);
    });
    observer.observe(node);
    setFrameWidth(node.getBoundingClientRect().width);
    return () => observer.disconnect();
  }, []);

  /** Au chargement : l'image est centree, comme le ferait l'application. */
  function handleLoaded(event: React.SyntheticEvent<HTMLImageElement>) {
    const img = event.currentTarget;
    imageRef.current = img;
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    setNatural({ w, h });
    const scale = Math.max(frameWidth / w, frameHeight / h);
    setOffset({ x: (frameWidth - w * scale) / 2, y: (frameHeight - h * scale) / 2 });
  }

  /** Zoomer garde le CENTRE du cadre en place, pas le coin haut-gauche. */
  const applyZoom = React.useCallback(
    (next: number) => {
      if (!natural) return;
      const target = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
      setZoom((current) => {
        if (target === current) return current;
        const before = natural.w * baseScale * current;
        const beforeH = natural.h * baseScale * current;
        const after = natural.w * baseScale * target;
        const afterH = natural.h * baseScale * target;
        setOffset((old) => {
          const cx = frameWidth / 2 - old.x;
          const cy = frameHeight / 2 - old.y;
          return clamp(
            {
              x: frameWidth / 2 - (cx / before) * after,
              y: frameHeight / 2 - (cy / beforeH) * afterH,
            },
            after,
            afterH,
          );
        });
        return target;
      });
    },
    [natural, baseScale, frameWidth, frameHeight, clamp],
  );

  const dragRef = React.useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (disabled || !natural) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, y: event.clientY, ox: offset.x, oy: offset.y };
  }

  function onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || !natural) return;
    setOffset(
      clamp(
        { x: drag.ox + (event.clientX - drag.x), y: drag.oy + (event.clientY - drag.y) },
        drawnWidth,
        drawnHeight,
      ),
    );
  }

  function endDrag(event: React.PointerEvent<HTMLDivElement>) {
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  React.useImperativeHandle(
    ref,
    () => ({
      async getCroppedFile() {
        const img = imageRef.current;
        if (!img || !natural || !frameWidth) return null;

        const canvas = document.createElement("canvas");
        canvas.width = OUTPUT_WIDTH;
        canvas.height = OUTPUT_HEIGHT;
        const context = canvas.getContext("2d");
        if (!context) return null;

        // Du repere AFFICHE vers le repere SOURCE : on divise par l'echelle
        // reellement appliquee a l'image.
        const scale = baseScale * zoom;
        const sx = -offset.x / scale;
        const sy = -offset.y / scale;
        const sw = frameWidth / scale;
        const sh = frameHeight / scale;

        context.drawImage(img, sx, sy, sw, sh, 0, 0, OUTPUT_WIDTH, OUTPUT_HEIGHT);

        // ⚠️ PNG conserve, le reste en JPEG : un PNG peut porter de la
        // transparence, qu'un JPEG remplacerait par du noir. Et on ne
        // reencode jamais un GIF ici — l'appelant ne monte pas ce composant
        // pour eux.
        const type = file.type === "image/png" ? "image/png" : "image/jpeg";
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, type, 0.9),
        );
        if (!blob) return null;
        const extension = type === "image/png" ? "png" : "jpg";
        return new File([blob], `post.${extension}`, { type });
      },
    }),
    [natural, frameWidth, frameHeight, baseScale, zoom, offset, file.type],
  );

  return (
    <div className="space-y-2">
      <div
        ref={frameRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="relative w-full max-w-sm cursor-move touch-none overflow-hidden rounded-lg border bg-muted select-none"
        style={{ aspectRatio: String(ASPECT) }}
      >
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={url}
            alt=""
            onLoad={handleLoaded}
            draggable={false}
            className="absolute max-w-none origin-top-left"
            style={{
              width: drawnWidth || undefined,
              height: drawnHeight || undefined,
              transform: `translate(${offset.x}px, ${offset.y}px)`,
            }}
          />
        ) : null}
      </div>

      <div className="flex max-w-sm items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          disabled={disabled || zoom <= MIN_ZOOM}
          onClick={() => applyZoom(zoom - 0.25)}
          aria-label={i18n.t("Dezoomer")}
        >
          <MinusIcon className="size-4" />
        </Button>
        {/* ⚠️ Un `range` natif, pas un curseur maison : il est deja
            accessible au clavier, et c'est la seule facon de zoomer sans
            molette ni pave tactile. */}
        <input
          type="range"
          min={MIN_ZOOM}
          max={MAX_ZOOM}
          step={0.01}
          value={zoom}
          disabled={disabled}
          onChange={(event) => applyZoom(Number(event.target.value))}
          aria-label={i18n.t("Zoom")}
          className="h-1 flex-1 cursor-pointer appearance-none rounded-full bg-border accent-primary"
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          disabled={disabled || zoom >= MAX_ZOOM}
          onClick={() => applyZoom(zoom + 0.25)}
          aria-label={i18n.t("Zoomer")}
        >
          <PlusIcon className="size-4" />
        </Button>
      </div>

      <p className="max-w-sm text-[0.6875rem] leading-relaxed text-muted-foreground">
        {i18n.t("Deplacez l'image et zoomez : ce que montre ce cadre est exactement ce que le fil affichera.")}
      </p>
    </div>
  );
}
