"use server";

import { revalidatePath } from "next/cache";

import { fail, makeErrors, ok, type ActionResult } from "@/lib/actions/result";
import { getRequestAdminI18n } from "@/lib/i18n/admin";
import { logAdminAction, requirePermission } from "@/lib/auth";
import { publicStorageUrl, storagePathOf } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import {
  MAX_POST_CONTENT,
  type FeedPlayer,
  type FeedPlayerPhoto,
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
const PLAYER_BUCKET = "player-photos";

/**
 * Cherche un JOUEUR a mettre en avant.
 *
 * ⚠️ Filtre sur `role = 'player'`, a la difference de `searchAccounts()` : on
 * compose une publication **sur un joueur**, et proposer des recruteurs dans
 * cette liste ne ferait que rendre la recherche moins lisible.
 */
export async function searchFeedPlayers(query: string): Promise<FeedPlayer[]> {
  await requirePermission("content.validate");

  const term = query.trim();
  if (term.length < 2) return [];

  const supabase = await createClient();
  // ⚠️ Le terme est echappe (`%`, `_`, `\`) — sans cela, chercher « 100% »
  // ramenerait tout ce qui commence par « 100 ». Meme raison que le journal
  // et que `searchAccounts()`.
  const pattern = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

  const { data } = await supabase
    .from("profiles")
    .select("id, full_name, email, role")
    .eq("role", "player")
    .eq("is_active", true)
    .or(`full_name.ilike.${pattern},email.ilike.${pattern}`)
    .order("full_name")
    .limit(12);

  return (data ?? []).map((row) => ({
    id: row.id as string,
    name: (row.full_name as string | null)?.trim() || (row.email as string | null) || "",
    email: (row.email as string | null) ?? null,
    role: (row.role as string | null) ?? "player",
  }));
}

/** Le joueur deja choisi, pour le reafficher sans le rechercher. */
export async function fetchFeedPlayer(id: string): Promise<FeedPlayer | null> {
  await requirePermission("content.validate");
  const supabase = await createClient();
  const { data } = await supabase
    .from("profiles")
    .select("id, full_name, email, role")
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;
  return {
    id: data.id as string,
    name: (data.full_name as string | null)?.trim() || (data.email as string | null) || "",
    email: (data.email as string | null) ?? null,
    role: (data.role as string | null) ?? "player",
  };
}

/**
 * La galerie d'un joueur — ce que l'administration a le droit de publier.
 *
 * ⚠️ On y ajoute la **photo de profil**, qui ne vit pas dans
 * `player_photos` mais dans `player_profiles.profile_photo_url` : c'est
 * souvent la seule image d'un compte neuf, et ne pas la proposer rendrait la
 * page vide pour la moitie des joueurs.
 */
export async function fetchFeedPlayerPhotos(playerId: string): Promise<FeedPlayerPhoto[]> {
  await requirePermission("content.validate");
  const supabase = await createClient();

  const photos: FeedPlayerPhoto[] = [];

  const { data: profile } = await supabase
    .from("player_profiles")
    .select("profile_photo_url")
    .eq("id", playerId)
    .maybeSingle();

  const portrait = storagePathOf(PLAYER_BUCKET, profile?.profile_photo_url as string | null);
  if (portrait) {
    photos.push({ id: `portrait:${portrait}`, path: portrait, previewUrl: null, caption: null });
  }

  const { data: gallery } = await supabase
    .from("player_photos")
    .select("id, storage_path, caption, position")
    .eq("player_id", playerId)
    .order("position")
    .limit(60);

  for (const row of gallery ?? []) {
    const path = storagePathOf(PLAYER_BUCKET, row.storage_path as string);
    // Le meme fichier peut etre a la fois le portrait et une photo de galerie.
    if (!path || photos.some((photo) => photo.path === path)) continue;
    photos.push({
      id: row.id as string,
      path,
      previewUrl: null,
      caption: (row.caption as string | null) ?? null,
    });
  }

  // ⚠️ Une signature PAR photo serait une requete par vignette. On signe le
  // lot en une fois, comme `signStorageUrls()` le fait pour les listes.
  if (photos.length) {
    const { data: signed } = await supabase.storage
      .from(PLAYER_BUCKET)
      .createSignedUrls(photos.map((photo) => photo.path), 60 * 60);
    const byPath = new Map<string, string>();
    for (const entry of signed ?? []) {
      if (entry.path && entry.signedUrl) byPath.set(entry.path, entry.signedUrl);
    }
    for (const photo of photos) photo.previewUrl = byPath.get(photo.path) ?? null;
  }

  return photos;
}

/**
 * Publier au fil.
 *
 * ⚠️ `author_id` est l'administrateur CONNECTE, et la policy l'exige
 * (`author_id = auth.uid()`). C'est volontaire jusque dans la base : un super
 * administrateur ne doit pas pouvoir signer une publication du nom d'un
 * joueur. La publication parle DU joueur, elle n'est pas SIGNEE par lui.
 */
export async function publishFeedPost(input: {
  content: string;
  photoPath?: string | null;
}): Promise<ActionResult> {
  const i18n = await getRequestAdminI18n();
  const session = await requirePermission("content.validate");
  const supabase = await createClient();

  const content = input.content.trim();
  const photoPath = input.photoPath?.trim() || null;

  // Un bouton mort sans explication est pire qu'un refus explique : on laisse
  // publier, puis on dit ce qui manque.
  if (!content && !photoPath) {
    return fail(i18n.t("Ecrivez un texte ou choisissez une photo."));
  }
  if (content.length > MAX_POST_CONTENT) {
    return fail(
      i18n.t("Texte trop long : {0} caracteres maximum.", { "0": MAX_POST_CONTENT }),
    );
  }

  let mediaUrl: string | null = null;

  if (photoPath) {
    // ⚠️ Recopie, pas reference — voir l'en-tete du fichier. Sans elle, la
    // publication serait invisible de tous les joueurs.
    const { data: blob, error: downloadError } = await supabase.storage
      .from(PLAYER_BUCKET)
      .download(photoPath);

    if (downloadError || !blob) {
      return fail(
        i18n.t("Cette photo n'a pas pu etre lue : elle a peut-etre ete supprimee par le joueur."),
      );
    }

    // ⚠️ Le chemin DOIT commencer par l'identifiant de l'auteur : c'est ce
    // qu'exige `post_media_owner_write`. Un chemin libre echoue en 42501 sans
    // que rien n'indique pourquoi.
    const extension = (photoPath.split(".").pop() ?? "jpg").toLowerCase().replace(/[^a-z0-9]/g, "")
      || "jpg";
    const target = `${session.userId}/${Date.now()}.${extension}`;

    const { error: uploadError } = await supabase.storage
      .from(POST_BUCKET)
      .upload(target, blob, { contentType: blob.type || "image/jpeg", upsert: false });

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
