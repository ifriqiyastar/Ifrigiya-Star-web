"use client";

import { postMediaPath, uploadWithProgress } from "@/lib/storage-upload";
import { createClient } from "@/lib/supabase/client";

const POST_BUCKET = "post-media";

const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
};

/**
 * ⚠️⚠️ **CES NOMBRES SONT CEUX DU BUCKET, RELEVES — PAS CHOISIS.**
 *
 * Releve du 2026-12-24 sur le projet live (`GET /storage/v1/bucket`), APRES
 * que le client a porte la limite a 50 Mo : `post-media` porte
 * `file_size_limit = 52 428 800` (50,0 Mo) et accepte
 * `image/jpeg|png|webp|heic|heif|gif`, `video/mp4|quicktime|webm|3gpp`.
 *
 * ⚠️⚠️ **CE NOMBRE DOIT SUIVRE LE BUCKET, DANS LES DEUX SENS**, et les deux
 * erreurs ont ete vues a l'ecran le meme jour :
 *   - code 50 / bucket 25 -> le navigateur laisse passer, puis le depot
 *     echoue sur « The object exceeded the maximum allowed size », en
 *     anglais brut et APRES l'attente ;
 *   - code 25 / bucket 50 -> l'inverse : on refuse une video que la
 *     plateforme aurait acceptee, et personne ne comprend pourquoi.
 * Baisser le bucket sans baisser ce chiffre reproduit le premier cas.
 *
 * ⚠️ Et s'en souvenir : ~1 Go de stockage pour TOUT le projet, donc 50 Mo la
 * publication = **vingt videos avant saturation**.
 *
 * ⚠️ Et ces bornes ne sont pas un peage : c'est le bucket qui refuse pour de
 * bon (regle phare du CDC §10.1). Ici on evite seulement de faire monter
 * 25 Mo pour les voir rejetes a l'arrivee.
 */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_VIDEO_MB = 50;
const MAX_VIDEO_BYTES = MAX_VIDEO_MB * 1024 * 1024;

export type UploadOutcome =
  | { ok: true; path: string }
  | { ok: false; message: string };

/**
 * Depose un media de publication et rend son CHEMIN, que l'action serveur
 * revalide avant de l'attacher.
 *
 * ⚠️ Partage par le composeur et l'editeur : ecrire deux fois la meme
 * sequence (extension, chemin, bornes, message d'erreur) les aurait fait
 * diverger a la premiere retouche.
 */
export async function uploadMedia(
  file: File,
  onProgress: (percent: number | null) => void,
): Promise<UploadOutcome> {
  const extension = EXTENSION_BY_TYPE[file.type];
  if (!extension) {
    return {
      ok: false,
      message: "Format non accepte : image JPEG, PNG, WebP ou GIF, ou video MP4.",
    };
  }
  const isVideo = file.type.startsWith("video/");
  const cap = isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (file.size > cap) {
    return {
      ok: false,
      message: isVideo
        ? `Video trop lourde : ${MAX_VIDEO_MB} Mo au maximum.`
        : "Image trop lourde : 5 Mo au maximum.",
    };
  }

  const supabase = createClient();
  const { data } = await supabase.auth.getUser();
  const userId = data.user?.id;
  if (!userId) return { ok: false, message: "Session expiree : reconnectez-vous." };

  const path = postMediaPath(userId, extension);
  onProgress(0);
  try {
    await uploadWithProgress({ bucket: POST_BUCKET, path, file, onProgress: (p) => onProgress(p.percent) });
    return { ok: true, path };
  } catch (error) {
    // Le detail brut est garde : c'est lui qui nomme la vraie cause (type MIME
    // refuse par le bucket, policy, reseau), la ou un message generique
    // obligerait a revenir dans le code pour comprendre.
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, message: `Le depot du media a echoue. ${detail}` };
  }
}
