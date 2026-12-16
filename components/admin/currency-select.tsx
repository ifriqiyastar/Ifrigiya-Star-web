"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CoinsIcon, Loader2Icon } from "lucide-react";
import { toast } from "sonner";

import { NativeSelect } from "@/components/ui/native-select";
import type { ActionResult } from "@/lib/actions/result";
import { useAdminI18n } from "@/lib/i18n/admin-client";
import { cn } from "@/lib/utils";

/**
 * La devise dans laquelle les montants agreges sont presentes, changeable
 * depuis l'en-tete.
 *
 * ⚠️⚠️ C'EST UN REGLAGE DE PLATEFORME, PAS UNE PREFERENCE D'AFFICHAGE. Le
 * choix est ecrit dans `platform_settings` : il vaut pour TOUS les
 * administrateurs, pas pour l'onglet courant. Le mettre a portee de main
 * ne doit pas le faire passer pour un filtre personnel, d'ou l'intitule
 * accessible qui le dit et le refus explicite quand le compte n'a pas le
 * droit — `setDisplayCurrency()` exige `events.validate`, comme la policy
 * `platform_settings_write` exige `is_super_admin()`. Le bouton reste
 * visible, et c'est le serveur qui tranche : le motif s'affiche alors en
 * toast, comme partout ailleurs dans ce back-office.
 *
 * ⚠️ LE CHANGEMENT PART UN RELEVE DE TAUX. Choisir une devise va chercher
 * le barème du jour chez le fournisseur ; c'est pour cela que l'attente est
 * montree, et qu'elle peut durer plus qu'un changement de filtre.
 */
export function CurrencySelect({
  action,
  value,
  options,
  label,
  noneLabel,
}: {
  /** `setDisplayCurrency`, liee cote serveur. */
  action: (formData: FormData) => Promise<ActionResult>;
  value: string;
  options: string[];
  label: string;
  noneLabel: string;
}) {
  const { dict } = useAdminI18n();
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  function choose(next: string) {
    const formData = new FormData();
    formData.set("display_currency", next);
    startTransition(async () => {
      try {
        const result = await action(formData);
        if (result.ok) {
          toast.success(result.message);
          // Tout l'ecran tient a ce choix — tuiles, graphique, finances :
          // on relit depuis le serveur plutot que de recoller un etat local.
          router.refresh();
        } else {
          toast.error(result.message);
        }
      } catch {
        toast.error(dict.common.actionFailed);
      }
    });
  }

  return (
    <div className="flex items-center gap-1.5" aria-busy={pending}>
      <CoinsIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <NativeSelect
        aria-label={label}
        value={value}
        disabled={pending}
        onChange={(event) => choose(event.target.value)}
        className="h-8 min-w-36 rounded-md border-border bg-card px-2.5 text-xs"
      >
        <option value="">{noneLabel}</option>
        {options.map((code) => (
          <option key={code} value={code}>
            {code}
          </option>
        ))}
      </NativeSelect>
      {/* La place du temoin est reservee en permanence : le faire apparaitre
          decalerait le selecteur au moment precis ou on vient de cliquer
          dedans. */}
      <Loader2Icon
        aria-hidden
        className={cn(
          "size-3.5 shrink-0 animate-spin text-brand transition-opacity",
          pending ? "opacity-100" : "opacity-0",
        )}
      />
    </div>
  );
}
