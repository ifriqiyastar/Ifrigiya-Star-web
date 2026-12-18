"use client";

import Link from "next/link";
import { CircleAlertIcon } from "lucide-react";

import { useI18nSafe } from "@/lib/i18n/client";
import frenchDictionary from "@/messages/fr.json";

/**
 * Filet de securite du **site public**. Le back-office a le sien
 * (`app/[locale]/admin/error.tsx`), qui prend le dessus sur son sous-arbre.
 *
 * ⚠️ IL N'Y EN AVAIT AUCUN ICI. Une coupure du cote de Supabase pendant le
 * rendu de `/blog` — exactement ce qui a ete corrige une fois cote
 * administration — deposait le visiteur sur le document d'erreur nu de Next :
 * ni `.site-shell`, ni polices de marque, ni `dir="rtl"` en arabe, et aucun
 * chemin de retour. Une page d'erreur est souvent la premiere qu'un visiteur
 * voit ; l'y laisser sans navigation revient a perdre la visite.
 *
 * ⚠️ PAS DE `SiteNav` NI DE `SiteFooter`. Si c'est la mise en page qui a
 * echoue, ce composant se rend **au-dessus** d'elle, donc hors du fournisseur
 * de langue — l'entete, qui appelle `useI18n()`, jetterait a son tour et
 * masquerait l'erreur reelle. D'ou aussi la lecture tolerante du dictionnaire
 * ci-dessous : le francais livre sert de repli plutot que de faire tomber la
 * page d'erreur elle-meme.
 */
export default function SiteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // Le francais livre quand la mise en page a echoue avant le fournisseur :
  // importe ICI, donc pese sur la seule route d'erreur (cf. `useI18nSafe`).
  const t = (useI18nSafe()?.dict ?? frenchDictionary).error;

  return (
    <div className="site-shell flex min-h-screen flex-col items-center justify-center px-5 font-sans">
      <div className="w-full max-w-lg space-y-5 text-center">
        <span className="inline-flex size-12 items-center justify-center rounded-full border border-(--site-line-strong) text-(--site-accent)">
          <CircleAlertIcon className="size-6" aria-hidden />
        </span>
        <p className="micro-label text-(--site-muted)">{t.pill}</p>
        <h1 className="font-heading text-3xl leading-tight font-extrabold text-balance sm:text-4xl">
          {t.title}
        </h1>
        <p className="text-sm leading-7 text-(--site-muted)">{t.lead}</p>
        {/* La reference est ce que le visiteur peut nous citer : le message
            technique, lui, ne lui apprendrait rien et peut nommer une table. */}
        {error.digest ? (
          <p className="text-xs text-(--site-muted)">
            {t.reference.replace("{digest}", error.digest)}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <button
            type="button"
            onClick={reset}
            className="inline-flex h-11 items-center rounded-full bg-(--site-accent) px-6 text-sm font-bold text-black transition-opacity hover:opacity-90"
          >
            {t.retry}
          </button>
          <Link
            href="/"
            className="inline-flex h-11 items-center rounded-full border border-(--site-line-strong) px-6 text-sm font-semibold text-white transition-colors hover:border-(--site-accent) hover:text-(--site-accent)"
          >
            {t.home}
          </Link>
        </div>
      </div>
    </div>
  );
}
