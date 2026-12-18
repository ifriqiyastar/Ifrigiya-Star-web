import "server-only";

/**
 * La verification serveur d'un defi Cloudflare Turnstile.
 *
 * ⚠️ LE JETON NE PROUVE RIEN PAR LUI-MEME. C'est l'echange contre la cle
 * **secrete** qui le prouve, et cette cle ne vit que la ou on peut la garder :
 * jusqu'ici, dans le tableau de bord Supabase, parce que c'est GoTrue qui
 * verifiait les defis de `/connexion`. Un formulaire qui afficherait le widget
 * sans faire cet echange ne ferait que ralentir les humains.
 *
 * D'ou le drapeau ci-dessous : tant que `TURNSTILE_SECRET_KEY` n'est pas
 * renseignee dans l'environnement de CETTE application, le defi n'est ni
 * exige ni affiche — les autres gardes du formulaire (piege a robots, plafond
 * par adresse) restent seules. Le jour ou la cle est posee, le widget
 * apparait et l'envoi est refuse sans jeton valide, sans autre changement.
 */
const SECRET = process.env.TURNSTILE_SECRET_KEY;

/** Vrai quand la verification est reellement possible, donc exigee. */
export const TURNSTILE_ENFORCED = Boolean(SECRET && process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * `true` si le defi est valide — ou si la verification n'est pas configuree,
 * auquel cas il n'y a rien a verifier.
 *
 * Un appel qui echoue (panne reseau, Cloudflare injoignable) refuse l'envoi :
 * la garde est la pour un formulaire public branche sur un service payant,
 * et la laisser s'ouvrir sur une panne reviendrait a ne pas l'avoir.
 */
export async function verifyTurnstile(token: string | null, ip?: string | null): Promise<boolean> {
  if (!TURNSTILE_ENFORCED) return true;
  if (!token) return false;

  const body = new URLSearchParams({ secret: SECRET!, response: token });
  if (ip) body.set("remoteip", ip);

  try {
    const response = await fetch(VERIFY_URL, {
      method: "POST",
      body,
      cache: "no-store",
      // Comme le barème de change : `fetch` ne pose aucun delai de lui-meme,
      // et un tiers muet tiendrait l'envoi du formulaire indefiniment.
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return false;
    const result = (await response.json()) as { success?: boolean };
    return result.success === true;
  } catch {
    return false;
  }
}
