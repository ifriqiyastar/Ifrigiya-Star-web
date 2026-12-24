"use client";

import * as React from "react";
import { SquarePenIcon } from "lucide-react";

import { FeedPostComposer } from "@/components/admin/feed-post-composer";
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

/**
 * Meme precaution que `ReasonDialog` et `CreateEditorDialog` : Base UI
 * compose le declencheur via `render`, et fusionner `data-slot="button"` avec
 * `data-slot="dialog-trigger"` ne tranche pas pareil au rendu serveur et au
 * rendu client — une erreur d'hydratation sur chaque dialogue rendu dans une
 * page serveur. On impose donc la valeur du primitif.
 */
function asTrigger(trigger: React.ReactNode): React.ReactElement {
  return React.isValidElement(trigger)
    ? React.cloneElement(trigger as React.ReactElement<Record<string, unknown>>, {
        "data-slot": "dialog-trigger",
      })
    : (trigger as unknown as React.ReactElement);
}

/**
 * Le composeur du fil, en modale (2026-12-24, demande client).
 *
 * ⚠️ Il etait **depile dans la page**, au-dessus de la liste : l'ecran
 * s'ouvrait donc sur un formulaire vide, et « ce que j'ai publie » — la
 * raison de la plupart des visites — commencait sous la ligne de flottaison.
 * En modale, la page s'ouvre sur la liste et le formulaire vient quand on le
 * demande.
 *
 * ⚠️ Le composeur n'est PAS reecrit : c'est le meme composant, monte ici.
 * Dupliquer le formulaire pour le mettre en modale aurait fait diverger les
 * deux a la premiere retouche — la regle du depot sur les composants
 * partages.
 */
export function FeedComposerDialog() {
  const i18n = useAdminTranslations();
  const [open, setOpen] = React.useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={asTrigger(
          <Button size="sm">
            <SquarePenIcon />
            {i18n.t("Nouvelle publication")}
          </Button>,
        )}
      />
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{i18n.t("Nouvelle publication")}</DialogTitle>
          <DialogDescription>
            {i18n.t("Elle est mise en ligne immediatement, sans passer par la file de validation.")}
          </DialogDescription>
        </DialogHeader>
        {/* ⚠️ La modale se ferme sur un SUCCES seulement. Apres un refus
            (texte trop long, coordonnees personnelles, image refusee), le
            formulaire doit rester a l'ecran avec ce qui a ete redige — meme
            regle que le composeur lui-meme. */}
        <FeedPostComposer onPublished={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
