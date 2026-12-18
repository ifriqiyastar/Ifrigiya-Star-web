import { INSTAGRAM_URL, YOUTUBE_URL } from "@/components/site/social";
import { SITE_URL } from "@/lib/site-url";

/**
 * Les donnees structurees (schema.org, JSON-LD) des pages publiques.
 *
 * ⚠️ RIEN QUI NE SOIT DEJA VRAI ET VISIBLE SUR LA PAGE. Pas de note moyenne,
 * pas de nombre d'avis, pas d'effectif : ces proprietes font afficher des
 * etoiles et des chiffres dans les resultats de recherche, et les inventer
 * serait exactement ce que le reste du depot s'interdit — avec, en plus, une
 * penalite de Google a la cle. Seuls le nom, l'adresse, le logo et les deux
 * comptes sociaux reels sont declares.
 *
 * ⚠️ `<` ECHAPPE DANS LE JSON. Le contenu d'un `<script>` n'est pas analyse
 * comme du HTML : une chaine contenant `</script>` fermerait la balise au
 * milieu des donnees. Les titres d'articles viennent du back-office, donc
 * d'une saisie — ils passent par cet echappement.
 */
function JsonLd({ data }: { data: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: JSON.stringify(data).replace(/</g, "\\u003c"),
      }}
    />
  );
}

/** L'organisation et le site, poses sur la page d'accueil seulement. */
export function OrganizationJsonLd({ description }: { description: string }) {
  return (
    <JsonLd
      data={{
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "Organization",
            "@id": `${SITE_URL}/#organization`,
            name: "Ifriqiya Soccer Star",
            url: SITE_URL,
            logo: `${SITE_URL}/brand/ifriqiya-star-mark.png`,
            description,
            sameAs: [YOUTUBE_URL, INSTAGRAM_URL],
          },
          {
            "@type": "WebSite",
            "@id": `${SITE_URL}/#website`,
            url: SITE_URL,
            name: "Ifriqiya Soccer Star",
            publisher: { "@id": `${SITE_URL}/#organization` },
          },
        ],
      }}
    />
  );
}

/**
 * Un article du blog, et le fil d'Ariane qui y mene.
 *
 * L'adresse declaree est **celle sans prefixe de langue**, la meme que le
 * `canonical` de la page : deux adresses differentes pour le meme article en
 * feraient deux articles.
 */
export function BlogPostJsonLd({
  title,
  description,
  slug,
  publishedAt,
  author,
  image,
}: {
  title: string;
  description?: string;
  slug: string;
  publishedAt: string | null;
  author?: string | null;
  image?: string | null;
}) {
  const url = `${SITE_URL}/blog/${slug}`;
  return (
    <JsonLd
      data={{
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "BlogPosting",
            "@id": `${url}#article`,
            headline: title,
            ...(description ? { description } : {}),
            ...(image ? { image } : {}),
            ...(publishedAt ? { datePublished: publishedAt } : {}),
            // L'auteur est une personne nommee par la redaction ; a defaut,
            // c'est l'organisation qui signe — jamais un nom invente.
            author: author ? { "@type": "Person", name: author } : { "@id": `${SITE_URL}/#organization` },
            publisher: { "@id": `${SITE_URL}/#organization` },
            mainEntityOfPage: url,
            isPartOf: { "@id": `${SITE_URL}/#website` },
          },
          {
            "@type": "BreadcrumbList",
            itemListElement: [
              { "@type": "ListItem", position: 1, name: "Ifriqiya Soccer Star", item: SITE_URL },
              { "@type": "ListItem", position: 2, name: "Blog", item: `${SITE_URL}/blog` },
              { "@type": "ListItem", position: 3, name: title, item: url },
            ],
          },
        ],
      }}
    />
  );
}
