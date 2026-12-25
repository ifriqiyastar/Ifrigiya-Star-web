"use server";

import { revalidatePath } from "next/cache";

import { fail, makeErrors, ok, type ActionResult } from "@/lib/actions/result";
import { getRequestAdminI18n } from "@/lib/i18n/admin";
import { logAdminAction, requirePermission } from "@/lib/auth";
import { publicStorageUrl } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import { canonicalYouTubeUrl, extractYouTubeId } from "@/lib/youtube";
import {
  MAX_POST_CONTENT,
} from "@/lib/feed-post-shared";

/**
 * §9 — **COMPOSER UNE PUBLICATION DU FIL** (migration mobile `0144`,
 * decision client du 2026-12-22).
 *
 * Le fil n'est plus alimente par ses utilisateurs : ni joueur ni
 * professionnel ne peut publier depuis l'application. Les publications
 * viennent desormais d'ici, et d'ici seulement — l'administration choisit un
 * joueur, pioche dans SES photos, ecrit le texte, publie.
 *
 * ⚠️⚠️ **CE N'EST PAS CET ECRAN QUI TIENT LA REGLE.** C'est la policy
 * `posts_insert_super_admin` (0144). Un back-office qui serait seul a
 * empecher la publication ne serait pas un peage : `public.posts` s'ecrit par
 * un `insert` direct de PostgREST. Si cette page disparaissait, personne ne
 * publierait pour autant.
 *
 * ⚠️⚠️ **LE PIEGE QUI FAIT PUBLIER DANS LE VIDE — lire avant de toucher a
 * `publishFeedPost`.** `posts.moderation_status` a pour defaut `en_attente`
 * (0089), et `enforce_content_moderation()` n'auto-approuve personne : elle
 * se contente de NE PAS ecraser ce qu'un super administrateur envoie. Un
 * insert qui ne dit rien produit donc une publication **visible de son seul
 * auteur**, en attente d'une validation que cet auteur est justement le seul
 * a pouvoir donner. On pose donc `moderation_status: "approuve"`
 * explicitement ; le trigger renseigne alors `moderated_by` et
 * `moderated_at`. ⚠️ `is_trusted_author()` (0100) ne rattrape pas ce cas :
 * elle exige trois contenus deja approuves.
 *
 * ⚠️⚠️ **LA PHOTO EST RECOPIEE DANS `post-media`, ELLE N'EST PAS REFERENCEE
 * EN PLACE.** Deux raisons, et la premiere suffit :
 *
 *   1. `player-photos` n'est lisible que de son proprietaire, d'un
 *      administrateur et d'un professionnel valide
 *      (`player_photos_read_owner_admin_pro`, 0048). Une publication
 *      pointant sur ce bucket serait donc **invisible de tous les joueurs**,
 *      c'est-a-dire de la moitie du public du fil — et sans la moindre
 *      erreur, juste une image qui ne vient pas. `post-media` porte
 *      `post_media_read_authenticated` (0051) : tout compte connecte la voit.
 *   2. La publication cesse de dependre de la galerie du joueur : s'il
 *      supprime sa photo demain, le fil ne se troue pas.
 *
 * ⚠️ L'URL stockee garde la forme **publique**
 * (`…/storage/v1/object/public/post-media/<chemin>`) bien que le bucket soit
 * prive depuis 0051 : c'est exactement ce que la regex de
 * `src/lib/signed-media.ts` (cote mobile) sait relire pour signer a
 * l'affichage. Y mettre un chemin nu ferait disparaitre l'image.
 */

const REFRESH = () => {
  revalidatePath("/[locale]/admin/fil", "page");
  revalidatePath("/[locale]/admin", "layout");
};

/** Le bucket d'arrivee, lisible par tout compte connecte (0051). */
const POST_BUCKET = "post-media";
/** Le bucket des galeries joueurs, prive et reserve (0015, 0048). */
/* ---------------------------------------------------------------------
 * ⚠️⚠️ LES BORNES DE TAILLE ET DE TYPE NE SONT PLUS ICI — ET IL FAUT SAVOIR
 * OU ELLES SONT PASSEES.
 *
 * Depuis que le depot se fait cote NAVIGATEUR (pour la barre de
 * progression), le fichier est deja dans le bucket quand cette action le
 * voit : le refuser ici ne libererait pas l'octet deja ecrit. Les trois
 * couches, dans l'ordre ou elles agissent :
 *
 *   1. `lib/upload-media.ts` refuse avant d'envoyer — confort, pour ne pas
 *      faire monter 50 Mo et les rejeter a l'arrivee. **Ce n'est pas un
 *      peage** : un client modifie le contourne (CDC §10.1) ;
 *   2. ⚠️ **LE BUCKET `post-media` — c'est LUI le vrai verrou.** RELEVE sur
 *      le projet live le 2026-12-24 (`GET /storage/v1/bucket`) :
 *
 *          file_size_limit    = 50 Mo  (releve apres relevement par le client)
 *          allowed_mime_types = image/jpeg, image/png, image/webp,
 *                               image/heic, image/heif, image/gif,
 *                               video/mp4, video/quicktime,
 *                               video/webm, video/3gpp,
 *                               application/octet-stream
 *
 *      ⚠️ Ces valeurs sont MESUREES, pas supposees, et elles ONT bouge :
 *      le bucket etait a 25 Mo, le code annoncait 50, et le depot echouait
 *      sur « The object exceeded the maximum allowed size » APRES l'attente.
 *      Le client a porte le bucket a 50 ; les deux doivent rester d'accord ;
 *   3. `validateMediaPath()` ci-dessous refuse de RATTACHER un media qu'on
 *      ne possede pas, ou dont l'extension n'est pas prevue.
 *
 * ⚠️ **Le bucket est plus PERMISSIF que ce code sur deux points, et c'est
 * volontaire** : il accepte `image/heic`/`heif` (ce que produit un iPhone)
 * et `video/quicktime`/`webm`/`3gpp`. On ne les propose pas — le HEIC ne
 * s'affiche pas dans un navigateur, donc ni l'apercu ni le recadreur ne
 * fonctionneraient ; le WebM ne se lit pas sur iOS ; et le MOV n'a jamais
 * ete verifie sur un vrai Android. Elargir ici demande de verifier d'abord,
 * pas l'inverse.
 *
 * ⚠️ L'arithmetique a garder sous les yeux : ~1 Go de fichiers pour TOUT le
 * projet — photos de joueurs, pieces d'identite, justificatifs, medias du
 * fil. A 50 Mo la publication, **vingt videos remplissent le quota**.
 * --------------------------------------------------------------------- */

/**
 * Valide un chemin de media DEJA DEPOSE par le navigateur et en deduit son
 * type.
 *
 * ⚠️⚠️ **ON NE FAIT CONFIANCE NI AU CHEMIN NI AU TYPE ANNONCE.** Depuis que
 * le depot se fait cote navigateur (pour la barre de progression), le client
 * pourrait envoyer n'importe quelle chaine. Deux gardes :
 *
 *   1. le chemin DOIT commencer par l'identifiant de l'appelant. Sans cela,
 *      un administrateur pourrait publier le media d'un autre — et, pire,
 *      faire pointer une publication vers un fichier qu'il ne possede pas ;
 *   2. le type est deduit de l'EXTENSION, pas d'un champ de formulaire :
 *      `media_type` commande le rendu cote application (tuile 16:9 pour une
 *      video, cadre 4:3 pour une photo), et se tromper n'affiche rien.
 *
 * ⚠️ La policy `post_media_owner_write` refuse deja l'ecriture hors du
 * dossier de l'auteur : ce controle-ci empeche de REFERENCER ce qu'on n'a
 * pas depose, ce que la policy ne regarde pas.
 */
function validateMediaPath(
  path: string,
  userId: string,
): { ok: true; kind: "photo" | "video" } | { ok: false } {
  if (!path.startsWith(`${userId}/`)) return { ok: false };
  // Pas de remontee de dossier, pas de chemin a rallonge.
  if (path.includes("..") || path.split("/").length !== 2) return { ok: false };
  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  if (["jpg", "jpeg", "png", "webp", "gif"].includes(extension)) return { ok: true, kind: "photo" };
  if (extension === "mp4") return { ok: true, kind: "video" };
  return { ok: false };
}

/**
 * Publie au fil : un TEXTE libre et, facultativement, une IMAGE deposee par
 * l'administration.
 *
 * ⚠️⚠️ **`FormData`, ET PAS UN OBJET** : un fichier doit traverser la
 * frontiere serveur, et c'est la forme que Next sait transporter sans qu'on
 * ait a le relire en base64 cote navigateur. Les octets ne passent donc
 * jamais par la memoire du client plus d'une fois.
 */
export async function publishFeedPost(form: FormData): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();
  const session = await requirePermission("content.validate");
  const supabase = await createClient();

  const content = String(form.get("content") ?? "").trim();
  const mediaPath = String(form.get("mediaPath") ?? "").trim();
  const youtubeUrl = String(form.get("youtubeUrl") ?? "").trim();

  // Un bouton mort sans explication est pire qu'un refus explique : on laisse
  // publier, puis on dit ce qui manque.
  if (!content && !mediaPath && !youtubeUrl) {
    return fail(i18n.t("Ecrivez un texte ou deposez un media."));
  }
  if (content.length > MAX_POST_CONTENT) {
    return fail(
      i18n.t("Texte trop long : {0} caracteres maximum.", { "0": MAX_POST_CONTENT }),
    );
  }

  let mediaUrl: string | null = null;
  let mediaKind: "photo" | "video" | "aucun" | "lien" = "aucun";

  // ⚠️⚠️ **LE LIEN YOUTUBE EST EXCLUSIF DU FICHIER** : `posts.media_url` est
  // UNE colonne. Accepter les deux stockerait silencieusement le dernier
  // ecrit, et l'administration croirait avoir publie l'autre.
  if (youtubeUrl && mediaPath) {
    return fail(i18n.t("Choisissez un fichier OU un lien YouTube, pas les deux."));
  }

  if (youtubeUrl) {
    // ⚠️ On valide ICI, pas seulement dans le formulaire : une URL non
    // reconnue serait stockee telle quelle, et l'application — qui relit
    // l'identifiant avec la MEME expression — n'afficherait aucune tuile.
    const videoId = extractYouTubeId(youtubeUrl);
    if (!videoId) {
      return fail(i18n.t("Ce lien YouTube n'est pas reconnu."));
    }
    // ⚠️ Forme canonique : l'URL collee peut porter une playlist, un
    // horodatage ou des parametres de suivi.
    mediaUrl = canonicalYouTubeUrl(videoId);
    mediaKind = "lien";
  } else if (mediaPath) {
    const checked = validateMediaPath(mediaPath, session.userId);
    if (!checked.ok) {
      return fail(i18n.t("Ce media n'a pas pu etre rattache a cette publication."));
    }
    mediaKind = checked.kind;
    mediaUrl = publicStorageUrl(POST_BUCKET, mediaPath);
  }

  const { error } = await supabase.from("posts").insert({
    author_id: session.userId,
    content: content || null,
    // ⚠️ `media_type` DOIT suivre le fichier : l'application aiguille
    // dessus (`post.media_type === "video"` monte la tuile de lecture,
    // `=== "photo"` le cadre 4:3). Poser « photo » sur une video afficherait
    // une image cassee, sans erreur.
    media_type: mediaKind,
    media_url: mediaUrl,
    // ⚠️ SANS CETTE LIGNE, LA PUBLICATION N'EST VISIBLE DE PERSONNE. Voir
    // l'en-tete du fichier : le defaut de la colonne est `en_attente`.
    moderation_status: "approuve",
  });

  if (error) {
    const dbError = error as { code?: string; hint?: string | null };

    // 0144 — la policy a refuse. Le cas normal est « cet administrateur n'a
    // pas le role RBAC super_admin » : le dire, plutot que de laisser lire un
    // « permission denied » que personne ne sait interpreter.
    if (dbError.code === "42501") {
      return fail(
        i18n.t("Publier au fil est reserve au super administrateur (migration 0144)."),
      );
    }

    // 0088 — la publication contient des coordonnees personnelles. La regle
    // vaut pour tout le monde, administration comprise : c'est volontaire, un
    // numero de telephone dans le fil est un numero public.
    if (dbError.hint === "contact_info_forbidden") {
      return fail(
        i18n.t("Le texte contient des coordonnees personnelles (telephone, e-mail, reseau social) : elles sont refusees dans le fil."),
      );
    }

    return fail(makeErrors(i18n.locale).describeError(error));
  }

  await logAdminAction("feed.post.publish", "post", session.userId, {
    withMedia: Boolean(mediaUrl),
    length: content.length,
  });

  REFRESH();
  return ok(i18n.t("Publication mise en ligne."));
}

/**
 * Retirer une publication du fil.
 *
 * ⚠️ Un `is_deleted = true`, pas un DELETE : la ligne reste pour la
 * moderation et l'historique, exactement comme cote mobile. C'est aussi ce
 * que `posts_update_own` autorise.
 */
/**
 * Corrige une publication deja en ligne : son texte, son image, ou les deux.
 *
 * ⚠️⚠️ **CE QUI REND CETTE ACTION SURE, ET QUI N'EST PAS DANS CE FICHIER** :
 * `enforce_content_moderation()` (0089) renvoie en file d'attente tout
 * contenu approuve dont on modifie le texte ou le media — c'est ce qui
 * empeche d'obtenir une validation sur un texte anodin puis de le remplacer.
 * MAIS la regle porte `and not v_is_super` : un **super administrateur** en
 * est exempt, et c'est precisement lui qui publie ici (`posts_insert_super_admin`,
 * 0144). Une correction reste donc visible du fil au lieu d'en disparaitre
 * sans un mot.
 *
 * ⚠️ Si cette exemption sautait un jour, le symptome serait exactement celui
 * que la liste signale deja : « non visible du fil (etat : en_attente) ».
 *
 * ⚠️ Aucune migration n'a ete necessaire : `0033` accorde deja
 * `update (content, media_type, media_url, …)` a `authenticated`, et la
 * policy `posts_update_own` est restee intacte apres `0144` — on retire a
 * l'auteur le droit d'ECRIRE, pas celui de corriger ce qu'il a ecrit.
 */
export async function updateFeedPost(
  postId: string,
  form: FormData,
): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();
  const session = await requirePermission("content.validate");
  const supabase = await createClient();

  const content = String(form.get("content") ?? "").trim();
  const mediaPath = String(form.get("mediaPath") ?? "").trim();
  const youtubeUrl = String(form.get("youtubeUrl") ?? "").trim();
  const removePhoto = form.get("removePhoto") === "1";

  // ⚠️ Même exclusivité qu'à la publication : `posts.media_url` est UNE
  // colonne, accepter les deux garderait silencieusement le dernier écrit.
  if (youtubeUrl && mediaPath) {
    return fail(i18n.t("Choisissez un fichier OU un lien YouTube, pas les deux."));
  }

  if (content.length > MAX_POST_CONTENT) {
    return fail(
      i18n.t("Texte trop long : {0} caracteres maximum.", { "0": MAX_POST_CONTENT }),
    );
  }

  // ⚠️ On lit l'etat ACTUEL du media : sans lui, « vider le texte » sur une
  // publication illustree ne peut pas etre distingue de « publication vide ».
  const { data: current, error: readError } = await supabase
    .from("posts")
    .select("media_url")
    .eq("id", postId)
    .maybeSingle();

  if (readError) return fail(makeErrors(i18n.locale).describeError(readError));
  if (!current) {
    return fail(i18n.t("Cette publication ne peut pas etre modifiee depuis ce compte."));
  }

  const keepsMedia = !removePhoto && !!(current.media_url as string | null);
  if (!content && !mediaPath && !youtubeUrl && !keepsMedia) {
    return fail(i18n.t("Ecrivez un texte ou deposez un media."));
  }

  const patch: Record<string, unknown> = { content: content || null };

  if (youtubeUrl) {
    // ⚠️ Validé ICI aussi, pas seulement dans le formulaire : une URL non
    // reconnue serait stockée telle quelle, et l'application — qui relit
    // l'identifiant avec la MÊME expression — n'afficherait aucune tuile.
    const videoId = extractYouTubeId(youtubeUrl);
    if (!videoId) {
      return fail(i18n.t("Ce lien YouTube n'est pas reconnu."));
    }
    patch.media_url = canonicalYouTubeUrl(videoId);
    // ⚠️ `"lien"` et jamais `"video"` : un client publié avant `0147` ne
    // connaît pas cette valeur et n'affiche alors AUCUN média — dégradé,
    // pas cassé. Rangé en `"video"`, il monterait une tuile sur une page web.
    patch.media_type = "lien";
  } else if (mediaPath) {
    const checked = validateMediaPath(mediaPath, session.userId);
    if (!checked.ok) {
      return fail(i18n.t("Ce media n'a pas pu etre rattache a cette publication."));
    }
    patch.media_url = publicStorageUrl(POST_BUCKET, mediaPath);
    // ⚠️ Remplacer une photo par une video DOIT changer `media_type` : laisse
    // a « photo », l'application monterait le cadre 4:3 sur un fichier video
    // et n'afficherait rien.
    patch.media_type = checked.kind;
  } else if (removePhoto) {
    patch.media_url = null;
    patch.media_type = "aucun";
  }

  // ⚠️ `.select()`, meme raison que dans `retractFeedPost` : un refus RLS en
  // UPDATE ne leve rien, touche zero ligne et REUSSIT. Sans lui l'ecran
  // annoncerait « enregistre » sur une publication inchangee.
  const { data, error } = await supabase
    .from("posts")
    .update(patch)
    .eq("id", postId)
    .select("id");

  if (error) {
    const dbError = error as { code?: string; hint?: string | null };
    if (dbError.hint === "contact_info_forbidden") {
      return fail(
        i18n.t("Le texte contient des coordonnees personnelles : la base les refuse, pour tout le monde."),
      );
    }
    return fail(makeErrors(i18n.locale).describeError(error));
  }
  if (!data?.length) {
    return fail(i18n.t("Cette publication ne peut pas etre modifiee depuis ce compte."));
  }

  // ⚠️ L'ANCIENNE IMAGE N'EST PAS SUPPRIMEE DU BUCKET, et c'est delibere :
  // Supabase refuse le DELETE en SQL (`storage.protect_delete`) et un retrait
  // par l'API ici rendrait la correction non reversible si l'URL avait deja
  // ete reprise ailleurs. Le menage des orphelins est un geste separe, comme
  // pour la purge du fil.
  await logAdminAction("feed.post.update", "post", postId);

  REFRESH();
  return ok(i18n.t("Publication mise a jour."));
}

export async function retractFeedPost(postId: string): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();
  await requirePermission("content.validate");
  const supabase = await createClient();

  // ⚠️ `.select()` est indispensable : un refus RLS en UPDATE ne leve RIEN,
  // il rend la ligne invisible, touche zero ligne et REUSSIT. Sans ce
  // controle, l'ecran annoncerait « retiree » sur une publication toujours en
  // ligne — le piege documente du depot (0016).
  const { data, error } = await supabase
    .from("posts")
    .update({ is_deleted: true })
    .eq("id", postId)
    .select("id");

  if (error) return fail(makeErrors(i18n.locale).describeError(error));
  if (!data?.length) {
    return fail(i18n.t("Cette publication ne peut pas etre retiree depuis ce compte."));
  }

  await logAdminAction("feed.post.retract", "post", postId);

  REFRESH();
  return ok(i18n.t("Publication retiree du fil."));
}
