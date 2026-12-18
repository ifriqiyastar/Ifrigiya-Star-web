/**
 * Un compteur de passages par cle, en memoire.
 *
 * ⚠️ CE N'EST PAS UNE PROTECTION ABSOLUE, et il ne faut pas lui demander de
 * l'etre : la memoire est celle d'une instance de serveur. Deux instances
 * comptent separement, et un redemarrage remet tout a zero. Ce qu'il arrete,
 * c'est le cas reel — une boucle lancee depuis une machine sur un formulaire
 * public, qui depenserait le quota d'envoi et la reputation du domaine
 * expediteur en quelques minutes. Un rempart partage (Upstash, Redis, le
 * pare-feu de l'hebergeur) se poserait au-dessus de celui-ci, pas a la place.
 *
 * Fenetre glissante : on garde les horodatages de la fenetre et on compte.
 * Pour quelques dizaines de passages par cle, c'est moins de code qu'un
 * seau a jetons et cela se raisonne a l'identique.
 */
const hits = new Map<string, number[]>();

/** Au-dela, la table est purgee des cles dont la fenetre est passee. */
const SWEEP_AT = 500;

export type RateLimitVerdict = { allowed: boolean; retryAfterMs: number };

export function rateLimit(
  key: string,
  { limit, windowMs }: { limit: number; windowMs: number },
  now = Date.now(),
): RateLimitVerdict {
  // Le balayage est fait ici plutot que par un minuteur : un `setInterval`
  // retiendrait le processus eveille, et ce module doit pouvoir vivre dans
  // une fonction qui s'endort entre deux requetes.
  if (hits.size > SWEEP_AT) {
    for (const [existing, stamps] of hits) {
      if (!stamps.some((stamp) => now - stamp < windowMs)) hits.delete(existing);
    }
  }

  const recent = (hits.get(key) ?? []).filter((stamp) => now - stamp < windowMs);
  if (recent.length >= limit) {
    const oldest = Math.min(...recent);
    hits.set(key, recent);
    return { allowed: false, retryAfterMs: windowMs - (now - oldest) };
  }

  recent.push(now);
  hits.set(key, recent);
  return { allowed: true, retryAfterMs: 0 };
}

/** Remet le compteur a zero — pour les tests, qui ne partagent pas d'horloge. */
export function resetRateLimits() {
  hits.clear();
}
