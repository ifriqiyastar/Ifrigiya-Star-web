import type { MetadataRoute } from "next";

import { SITE_URL } from "@/lib/site-url";

/**
 * `robots.txt`.
 *
 * ⚠️ LE BACK-OFFICE EST EXCLU, et ce n'est pas une mesure de securite — la
 * garde, c'est `requireAdmin()` et le RLS. C'est qu'un robot qui demande
 * `/admin` est redirige vers `/connexion` : laisser explorer ces adresses ne
 * ferait qu'engraisser l'index de pages de connexion.
 *
 * `/api/` non plus : un webhook signe et un lien de desabonnement n'ont rien
 * a faire dans un moteur de recherche. Le desabonnement, en particulier,
 * agit sur un compte — un robot ne doit pas le suivre.
 *
 * Le reste est ouvert : la vitrine, le blog, les pages legales.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/connexion", "/api/"],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
