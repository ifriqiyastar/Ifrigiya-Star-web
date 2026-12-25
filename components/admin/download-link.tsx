import { DownloadIcon } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Le bouton « Telecharger » d'un media du back-office.
 *
 * ⚠️⚠️ **Pas d'attribut `download` ici, et ce n'est pas un oubli.** Il est
 * ignore des que la cible est d'une autre origine, et une URL signee de
 * Supabase Storage en est une : le lien se contenterait d'ouvrir l'image
 * dans l'onglet, c'est-a-dire un bouton « Telecharger » qui ne telecharge
 * pas. C'est Storage qui pose l'en-tete `Content-Disposition`, a la demande
 * de la route `/admin/documents` (voir `privateStorageDownloadUrl`).
 *
 * ⚠️ Pas de `target="_blank"` non plus : la reponse est une piece jointe, le
 * navigateur reste donc sur la page. Un onglet s'ouvrirait et se refermerait
 * pour rien.
 *
 * ⚠️ L'appelant ne doit PAS le rendre quand il n'y a rien a telecharger —
 * une video YouTube, un media heberge ailleurs. Un bouton qui echoue est
 * pire qu'un bouton absent (`storageDownloadUrl()` rend `null` dans ce cas).
 */
export function DownloadLink({
  href,
  label,
  className,
}: {
  href: string;
  label: string;
  className?: string;
}) {
  return (
    <a
      href={href}
      className={cn(buttonVariants({ variant: "outline", size: "sm" }), className)}
    >
      <DownloadIcon className="size-3.5" />
      {label}
    </a>
  );
}
