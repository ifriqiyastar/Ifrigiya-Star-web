"use client";

import * as React from "react";
import { CrownIcon } from "lucide-react";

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
import { NativeSelect } from "@/components/ui/native-select";
import { ServerForm } from "@/components/admin/server-form";
import type { ActionResult } from "@/lib/actions/result";
import { useAdminI18n } from "@/lib/i18n/admin-client";

export type PremiumOption = { value: string; label: string };

/**
 * Textes de la fenetre, **rediges par le serveur**.
 *
 * ⚠️ Ils arrivent en props plutot que d'etre lus ici parce que les libelles
 * d'offre et de duree melangent du dictionnaire (« 6 mois ») et des donnees
 * (le nom et le tarif de l'offre, tels qu'ils sont enregistres). Les composer
 * cote serveur evite de faire voyager un catalogue brut jusqu'au navigateur
 * pour le remettre en forme la-bas.
 */
export type PremiumCopy = {
  trigger: string;
  title: string;
  description: string;
  planLabel: string;
  durationLabel: string;
  submit: string;
  note: string;
};

/**
 * Accorde une offre a un compte : quelle offre, et pour combien de temps —
 * une duree, ou sans date de fin.
 *
 * ⚠️ COMPOSANT CLIENT : il ne peut importer NI `lib/actions/*` NI `UserCell`,
 * qui atteignent `lib/i18n/admin.ts` et donc `server-only`. L'action arrive
 * **deja liee**, en prop (`grantPremium.bind(null, profileId)`), comme partout
 * ailleurs dans ce back-office.
 *
 * Le refus eventuel (droit `finance.manage` manquant, RLS, offre qui ne
 * correspond pas au type de compte) remonte en toast par `ServerForm` : le
 * bouton reste visible pour qui n'a pas le droit, et c'est le serveur qui
 * tranche — coherent avec le reste de l'ecran.
 */
export function PremiumDialog({
  action,
  plans,
  durations,
  copy,
}: {
  action: (formData: FormData) => Promise<ActionResult>;
  plans: PremiumOption[];
  durations: PremiumOption[];
  copy: PremiumCopy;
}) {
  const { dict } = useAdminI18n();
  const [open, setOpen] = React.useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button variant="outline" size="sm" data-slot="dialog-trigger">
            <CrownIcon />
            {copy.trigger}
          </Button>
        }
      />
      {/* Meme ossature que la fenetre « creer un editeur » : en-tete a
          pastille, corps, pied separe. `--popover` a `#000000` parce que le
          portail rend la fenetre hors de `.admin-dashboard-shell`, ou elle
          prendrait le gris general. */}
      <DialogContent className="gap-0 overflow-hidden p-0 [--popover:#000000] sm:max-w-lg">
        <ServerForm
          action={action}
          className="flex flex-col"
          onSuccess={() => setOpen(false)}
          renderSubmit={(submit) => (
            <DialogFooter className="mx-0 mb-0 flex-row justify-end gap-2 rounded-none border-t border-border bg-popover px-5 py-4 sm:px-6">
              <DialogClose render={<Button type="button" variant="ghost" />}>
                {dict.common.cancel}
              </DialogClose>
              {submit}
            </DialogFooter>
          )}
          submitLabel={copy.submit}
        >
          <DialogHeader className="flex-row items-start gap-3 border-b border-border px-5 pt-5 pr-16 pb-4 sm:px-6">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand/12 text-brand ring-1 ring-brand/25">
              <CrownIcon className="size-4.5" />
            </span>
            <div className="min-w-0 space-y-1">
              <DialogTitle className="font-heading text-lg font-bold">{copy.title}</DialogTitle>
              <DialogDescription className="text-xs leading-relaxed">
                {copy.description}
              </DialogDescription>
            </div>
          </DialogHeader>

          <div className="space-y-4 px-5 py-5 sm:px-6">
            <div className="space-y-1.5">
              <Label htmlFor="premium-plan">{copy.planLabel}</Label>
              <NativeSelect id="premium-plan" name="plan_id" required defaultValue={plans[0]?.value}>
                {plans.map((plan) => (
                  <option key={plan.value} value={plan.value}>
                    {plan.label}
                  </option>
                ))}
              </NativeSelect>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="premium-duration">{copy.durationLabel}</Label>
              <NativeSelect
                id="premium-duration"
                name="duration"
                required
                defaultValue={durations[0]?.value}
              >
                {durations.map((duration) => (
                  <option key={duration.value} value={duration.value}>
                    {duration.label}
                  </option>
                ))}
              </NativeSelect>
            </div>

            {/* Ce que le geste fait vraiment : il remplace l'offre en cours et
                n'encaisse rien. Un bandeau plutot qu'une ligne grise, parce
                que c'est une consequence, pas une precision. */}
            <div className="flex items-start gap-3 rounded-lg border border-brand/25 bg-brand/8 px-3.5 py-3">
              <CrownIcon className="mt-0.5 size-4 shrink-0 text-brand" />
              <p className="text-xs leading-relaxed text-foreground/80">{copy.note}</p>
            </div>
          </div>
        </ServerForm>
      </DialogContent>
    </Dialog>
  );
}
