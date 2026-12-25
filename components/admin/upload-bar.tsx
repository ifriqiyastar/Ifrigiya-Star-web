"use client";

import { useAdminTranslations } from "@/lib/i18n/admin-client";

/**
 * La progression d'un depot de media.
 *
 * ⚠️ **PAS DE LIBELLE « Depot en cours… »** (retire le 2026-12-24, demande
 * client) : il disait exactement ce que le pourcentage dit deja, a cote de
 * lui. Deux fois la meme information sur une ligne de 30 px.
 *
 * ⚠️⚠️ **ELLE PREND LA PLACE DU TEXTE D'AIDE, ELLE NE S'AJOUTE PAS DESSOUS.**
 * Montee entre deux sections, elle apparaissait puis disparaissait a chaque
 * envoi et poussait tout le formulaire de ~30 px vers le bas, puis le
 * ramenait — ce que l'appelant voyait comme un « glitch ». L'appelant la
 * rend donc EN REMPLACEMENT de la ligne d'aide, qui occupe deja cette
 * hauteur : rien ne bouge.
 *
 * ⚠️ `role="progressbar"` avec ses trois `aria-value*` : sans eux, un lecteur
 * d'ecran n'annonce rien du tout pendant la minute que prend une video, et
 * c'est precisement le moment ou l'on a besoin de savoir que ca avance.
 */
export function UploadBar({ percent }: { percent: number | null }) {
  const i18n = useAdminTranslations();
  if (percent === null) return null;

  return (
    <div className="max-w-sm space-y-1">
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-150"
          style={{ width: `${percent}%` }}
        />
      </div>
      <p className="text-[0.6875rem] tabular-nums text-muted-foreground">
        {i18n.t("Depot : {0} %", { "0": percent })}
      </p>
    </div>
  );
}
