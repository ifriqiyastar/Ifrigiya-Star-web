/**
 * La racine publique du site, **absolue**.
 *
 * Module neutre : il n'importe rien, parce que trois mondes en ont besoin
 * sans devoir se voir — le canal email (`lib/email/campaign.ts`, qui ne peut
 * pas poser de chemin relatif dans un courriel), le plan de site et le
 * `robots.txt` (`app/sitemap.ts`, `app/robots.ts`), et les donnees
 * structurees des pages publiques.
 *
 * `NEXT_PUBLIC_SITE_URL` si elle est renseignee, le domaine de production
 * sinon — jamais rien.
 *
 * ⚠️ **Avec le `www.`**, qui est l'hote canonique : l'apex repond 308 vers
 * lui. Une redirection est sans consequence dans un navigateur, mais le
 * proxy d'images de Gmail et celui d'Outlook ne la suivent pas toujours — le
 * logo disparaitrait sans que rien ne le signale. Verifie : `curl` sur
 * l'apex rend `308 https://www.ifriqiya-soccer.com/`.
 */
export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "") || "https://www.ifriqiya-soccer.com";
