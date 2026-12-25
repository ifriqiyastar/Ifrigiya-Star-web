/**
 * Extraction de l'identifiant d'une URL YouTube.
 *
 * ⚠️ **Repris mot pour mot de `src/lib/youtube.ts` côté application**, et il
 * DOIT le rester : c'est le back-office qui décide ce qu'il stocke, et
 * l'application qui décide ce qu'elle sait lire. Deux expressions qui
 * divergent produisent des publications acceptées ici et muettes là-bas.
 *
 * Aucune clé d'API : l'identifiant se lit dans l'URL, et la vignette suit la
 * convention publique `img.youtube.com/vi/<id>/…`.
 */
const YOUTUBE_ID_REGEX =
  /(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/;

export function extractYouTubeId(url: string): string | null {
  const match = url.trim().match(YOUTUBE_ID_REGEX);
  return match ? match[1] : null;
}

export function youTubeThumbnail(videoId: string): string {
  return `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
}

/**
 * La forme CANONIQUE qu'on stocke dans `posts.media_url`.
 *
 * ⚠️ On ne garde pas l'URL telle qu'elle a été collée : elle peut porter un
 * identifiant de playlist, un horodatage, des paramètres de suivi… et c'est
 * `extractYouTubeId()` qui devra la relire côté application. Normaliser ici
 * évite d'avoir à deviner plus tard.
 */
export function canonicalYouTubeUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}
