import { getAdminI18n } from "@/lib/i18n/admin";
import { ExternalLinkIcon, FileImageIcon, FileSearchIcon } from "lucide-react";

import { documentKind } from "@/lib/document-kind";
import { cn } from "@/lib/utils";

/**
 * Apercu d'une piece justificative **dans le flux de la page**, sans dialogue.
 *
 * `DocumentPreviewDialog` fait la meme chose dans une modale, ce qui convient
 * a une ligne de tableau. Il ne convient pas a l'interieur d'une modale :
 * deux dialogues superposes se disputent le focus et la touche Echap ferme le
 * mauvais. Le dossier de validation affiche donc la piece en place.
 *
 * L'apercu ne charge rien tant que la modale qui le contient n'est pas
 * ouverte — Base UI ne monte le contenu d'un dialogue qu'a l'ouverture — donc
 * une file de cent lignes ne signe pas cent URLs pour rien.
 *
 * ⚠️ Un scan s'affiche en `<img>`, pas en `<iframe>` : le cadre reste pour le
 * PDF. Pourquoi, et ce que cela coutait, dans `lib/document-kind.ts`.
 */
export async function DocumentFrame({
  url,
  label,
  hint,
  className,
}: {
  url: string;
  label: string;
  hint?: string;
  className?: string;
}) {
  const i18n = await getAdminI18n();
  // Un scan pose dans un `<iframe>` se telecharge au lieu de s'afficher :
  // voir `lib/document-kind.ts`.
  const kind = documentKind(url);

  return (
    <figure className={cn("overflow-hidden rounded-xl border border-border", className)}>
      <figcaption className="flex flex-wrap items-center gap-2 border-b border-border bg-secondary/40 px-3 py-2">
        <FileSearchIcon className="size-3.5 text-muted-foreground" />
        <span className="text-xs font-medium">{label}</span>
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
        <span className="flex-1" />
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"
        >
          {i18n.t("Ouvrir dans un onglet")}<ExternalLinkIcon className="size-3" />
        </a>
      </figcaption>
      {kind === "image" ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={label} className="h-96 w-full bg-white object-contain" />
      ) : kind === "heic" ? (
        <div className="flex h-40 flex-col items-center justify-center gap-2 bg-secondary/30 p-6 text-center">
          <FileImageIcon className="size-6 text-muted-foreground" />
          <p className="max-w-md text-xs text-muted-foreground">
            {i18n.t("Photo prise au format HEIC : hors Safari, aucun navigateur ne sait l'afficher. Ouvrez-la dans un onglet pour l'enregistrer, puis consultez-la depuis votre poste.")}</p>
        </div>
      ) : (
        <iframe src={url} title={label} className="h-96 w-full bg-white" />
      )}
    </figure>
  );
}

/**
 * Le meme bandeau, sans l'apercu : pour une piece absente ou pour une liste
 * ou dix `<iframe>` seraient illisibles.
 */
export async function DocumentLink({
  url,
  label,
  hint,
}: {
  url: string | null;
  label: string;
  hint?: React.ReactNode;
}) {
  const i18n = await getAdminI18n();

  return (
    <span className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2">
      <FileSearchIcon className="size-3.5 text-muted-foreground" />
      <span className="text-xs font-medium">{label}</span>
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
      <span className="flex-1" />
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"
        >
          {i18n.t("Ouvrir")}<ExternalLinkIcon className="size-3" />
        </a>
      ) : (
        <span className="text-xs text-muted-foreground">{i18n.t("Aucun fichier")}</span>
      )}
    </span>
  );
}
