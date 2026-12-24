"use server";

import { revalidatePath } from "next/cache";

import { fail, makeErrors, ok, type ActionResult } from "@/lib/actions/result";
import { getRequestAdminI18n } from "@/lib/i18n/admin";
import { logAdminAction, requirePermission } from "@/lib/auth";
import { publicStorageUrl } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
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
/**
 * Ce qu'on accepte de deposer au fil.
 *
 * ⚠️ `image/*` serait trop large : le bucket est servi a toute
 * l'application, et un SVG y serait un vecteur de script. On nomme donc les
 * formats, un par un.
 */
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

/**
 * ⚠️ Le vrai mur de ce projet n'est pas la base, c'est le quota de STOCKAGE
 * de l'offre Supabase (~1 Go en gratuit). Une publication d'administration
 * n'a aucune raison de peser plus qu'une photo de telephone recadree.
 */
const MAX_IMAGE_MB = 5;
const MAX_IMAGE_BYTES = MAX_IMAGE_MB * 1024 * 1024;

/* ⚠️ `searchFeedPlayers`, `fetchFeedPlayer` et `fetchFeedPlayerPhotos` ont
   ete RETIREES le 2026-12-24 (decision client) : le composeur ne passe plus
   par un joueur pour trouver une image, l'administration depose la sienne.
   Elles n'avaient aucun autre appelant — verifie avant retrait. Avec elles
   disparait la recopie `player-photos` -> `post-media`, qui n'avait de
   raison d'etre que parce que `player-photos` est illisible des joueurs. */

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
  const photo = form.get("photo");
  const file = photo instanceof File && photo.size > 0 ? photo : null;

  // Un bouton mort sans explication est pire qu'un refus explique : on laisse
  // publier, puis on dit ce qui manque.
  if (!content && !file) {
    return fail(i18n.t("Ecrivez un texte ou deposez une image."));
  }
  if (content.length > MAX_POST_CONTENT) {
    return fail(
      i18n.t("Texte trop long : {0} caracteres maximum.", { "0": MAX_POST_CONTENT }),
    );
  }

  let mediaUrl: string | null = null;

  if (file) {
    // ⚠️ Le type est verifie ICI et pas seulement par l'`accept` de l'input :
    // `accept` est une commodite de selecteur, pas un controle. On depose
    // dans un bucket que toute l'application lit.
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      return fail(i18n.t("Format d'image non accepte : JPEG, PNG, WebP ou GIF."));
    }
    if (file.size > MAX_IMAGE_BYTES) {
      return fail(i18n.t("Image trop lourde : {0} Mo au maximum.", { "0": MAX_IMAGE_MB }));
    }

    // ⚠️ Le chemin DOIT commencer par l'identifiant de l'auteur : c'est ce
    // qu'exige `post_media_owner_write`. Un chemin libre echoue en 42501 sans
    // que rien n'indique pourquoi.
    //
    // ⚠️ Et le nom d'origine n'est PAS repris : il peut porter des accents,
    // des espaces et des parentheses, et c'est exactement ce qui a rendu la
    // purge des medias du fil si penible cote mobile (le nom stocke est
    // encode dans l'URL, decode dans `storage.objects`). Un horodatage et une
    // extension suffisent.
    const extension = EXTENSION_BY_TYPE[file.type] ?? "jpg";
    const target = `${session.userId}/${Date.now()}.${extension}`;

    const { error: uploadError } = await supabase.storage
      .from(POST_BUCKET)
      .upload(target, file, { contentType: file.type, upsert: false });

    if (uploadError) {
      return fail(makeErrors(i18n.locale).describeError(uploadError));
    }

    mediaUrl = publicStorageUrl(POST_BUCKET, target);
  }

  const { error } = await supabase.from("posts").insert({
    author_id: session.userId,
    content: content || null,
    media_type: mediaUrl ? "photo" : "aucun",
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
  const photo = form.get("photo");
  const file = photo instanceof File && photo.size > 0 ? photo : null;
  const removePhoto = form.get("removePhoto") === "1";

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
  if (!content && !file && !keepsMedia) {
    return fail(i18n.t("Ecrivez un texte ou deposez une image."));
  }

  const patch: Record<string, unknown> = { content: content || null };

  if (file) {
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      return fail(i18n.t("Format d'image non accepte : JPEG, PNG, WebP ou GIF."));
    }
    if (file.size > MAX_IMAGE_BYTES) {
      return fail(i18n.t("Image trop lourde : {0} Mo au maximum.", { "0": MAX_IMAGE_MB }));
    }
    const extension = EXTENSION_BY_TYPE[file.type] ?? "jpg";
    const target = `${session.userId}/${Date.now()}.${extension}`;
    const { error: uploadError } = await supabase.storage
      .from(POST_BUCKET)
      .upload(target, file, { contentType: file.type, upsert: false });
    if (uploadError) return fail(makeErrors(i18n.locale).describeError(uploadError));
    patch.media_url = publicStorageUrl(POST_BUCKET, target);
    patch.media_type = "photo";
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
