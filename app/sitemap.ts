import type { MetadataRoute } from "next";

import { LOCALES, localePath } from "@/lib/i18n/config";
import { listPublishedBlogUrls } from "@/lib/queries/site-blog";
import { SITE_URL } from "@/lib/site-url";

/**
 * Le plan de site des pages publiques.
 *
 * ⚠️ UNE ENTREE PAR PAGE, PAS PAR LANGUE. Le francais n'a pas de prefixe et
 * c'est lui qui porte l'adresse canonique (cf. `alternates.canonical` des
 * pages) ; les deux autres langues sont declarees a cote, en `alternates`,
 * comme le veut le protocole. Lister trois URL independantes ferait de la
 * meme page trois pages concurrentes.
 *
 * ⚠️ `/connexion` ET `/admin` N'Y SONT PAS : ce ne sont pas des pages
 * publiques, et `robots.ts` les exclut aussi.
 *
 * Relu toutes les heures : le blog est administre, un article publie ne doit
 * pas attendre un deploiement pour etre annonce.
 */
export const revalidate = 3600;

/** Les pages fixes, avec l'importance relative que leur donne le site. */
const PAGES: { path: string; priority: number; changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"] }[] = [
  { path: "/", priority: 1, changeFrequency: "weekly" },
  { path: "/blog", priority: 0.8, changeFrequency: "daily" },
  { path: "/contact", priority: 0.6, changeFrequency: "yearly" },
  { path: "/conditions", priority: 0.3, changeFrequency: "yearly" },
  { path: "/confidentialite", priority: 0.3, changeFrequency: "yearly" },
  { path: "/suppression-compte", priority: 0.3, changeFrequency: "yearly" },
];

/** Les trois adresses d'une meme page, pour la declaration `hreflang`. */
const languagesFor = (path: string) =>
  Object.fromEntries(LOCALES.map((locale) => [locale, `${SITE_URL}${localePath(locale, path)}`]));

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const posts = await listPublishedBlogUrls();
  const now = new Date();

  return [
    ...PAGES.map((page) => ({
      url: `${SITE_URL}${page.path === "/" ? "" : page.path}`,
      lastModified: now,
      changeFrequency: page.changeFrequency,
      priority: page.priority,
      alternates: { languages: languagesFor(page.path) },
    })),
    ...posts.map((post) => ({
      url: `${SITE_URL}/blog/${post.slug}`,
      // La date de publication, et non celle du jour : annoncer tout l'index
      // comme modifie a chaque relecture apprendrait au moteur a ne plus
      // croire cette colonne.
      lastModified: post.publishedAt ? new Date(post.publishedAt) : now,
      changeFrequency: "monthly" as const,
      priority: 0.6,
      alternates: { languages: languagesFor(`/blog/${post.slug}`) },
    })),
  ];
}
