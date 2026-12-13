"use client";

import { useAdminTranslations } from "@/lib/i18n/admin-client";


import { ExternalLinkIcon, FileImageIcon, FileSearchIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { documentKind } from "@/lib/document-kind";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export function DocumentPreviewDialog({
  url,
  label,
  compact = false,
}: {
  url: string;
  label: string;
  compact?: boolean;
}) {
  const i18n = useAdminTranslations();
  // Image, HEIC ou cadre : un scan ne s'affiche pas dans un `<iframe>`, il se
  // telecharge. Voir `lib/document-kind.ts`.
  const kind = documentKind(url);

  return (
    <Dialog>
      <DialogTrigger
        render={
          // Meme raison que les autres declencheurs : `Button` et
          // `DialogTrigger` posent chacun leur `data-slot`, et la fusion ne
          // tranche pas pareil serveur/client (erreur d'hydratation).
          <Button
            data-slot="dialog-trigger"
            type="button"
            variant={compact ? "ghost" : "outline"}
            size={compact ? "icon-xs" : "sm"}
            aria-label={i18n.t("Apercu : {0}", { "0": label })}
            title={i18n.t("Apercu : {0}", { "0": label })}
          />
        }
      >
        <FileSearchIcon />
        {compact ? null : <span className="max-w-40 truncate">{label}</span>}
      </DialogTrigger>
      <DialogContent className="grid h-[min(88dvh,56rem)] grid-rows-[auto_minmax(0,1fr)] gap-4 p-4 sm:max-w-5xl sm:p-5">
        <DialogHeader className="pr-12">
          <DialogTitle className="normal-case tracking-normal">{label}</DialogTitle>
          <DialogDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{i18n.t("Verifiez le document avant de prendre une decision.")}</span>
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium text-foreground hover:text-brand"
            >
              {i18n.t("Ouvrir dans un onglet")}<ExternalLinkIcon className="size-3.5" />
            </a>
          </DialogDescription>
        </DialogHeader>
        {kind === "image" ? (
          // `object-contain` : un justificatif se lit en entier, un recadrage
          // couperait le numero ou la date d'expiration.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={url}
            alt={label}
            className="min-h-0 size-full rounded-xl bg-white object-contain ring-1 ring-foreground/10"
          />
        ) : kind === "heic" ? (
          <div className="flex min-h-0 size-full flex-col items-center justify-center gap-3 rounded-xl border border-border bg-secondary/30 p-6 text-center">
            <FileImageIcon className="size-7 text-muted-foreground" />
            <p className="max-w-md text-sm text-muted-foreground">
              {i18n.t("Photo prise au format HEIC : hors Safari, aucun navigateur ne sait l'afficher. Ouvrez-la dans un onglet pour l'enregistrer, puis consultez-la depuis votre poste.")}</p>
          </div>
        ) : (
          <iframe
            src={url}
            title={label}
            className={cn(
              "min-h-0 size-full rounded-xl bg-white ring-1 ring-foreground/10",
              "supports-[height:1dvh]:h-full",
            )}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
