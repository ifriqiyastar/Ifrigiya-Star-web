"use client";

import { createClient } from "@/lib/supabase/client";
import { requireSupabaseEnv } from "@/lib/supabase/config";

export type UploadProgress = {
  /** Octets deja partis. */
  loaded: number;
  /** Taille totale, ou 0 tant que le navigateur ne la connait pas. */
  total: number;
  /** 0-100, arrondi. */
  percent: number;
};

/**
 * Depot d'un fichier dans un bucket Supabase, **avec progression**.
 *
 * ⚠️⚠️ **POURQUOI PAS `supabase.storage.upload()`** : le SDK n'expose AUCUN
 * evenement de progression. Il rend une promesse qui se resout a la fin —
 * donc, sur une video de 40 Mo, une interface figee pendant une minute sans
 * moyen de distinguer « ca monte » de « c'est plante ». Seul `XMLHttpRequest`
 * emet `upload.onprogress` ; `fetch()` ne le fait toujours pas pour le corps
 * d'une requete.
 *
 * ⚠️⚠️ **POURQUOI DEPUIS LE NAVIGATEUR ET PLUS DEPUIS L'ACTION SERVEUR** :
 * une Server Action recoit le fichier ENTIER avant de s'executer. La barre
 * n'aurait donc rien a montrer — au mieux la montee vers *notre* serveur,
 * suivie d'une seconde montee invisible vers Supabase. Le fichier ne fait
 * plus qu'un seul saut. C'est deja le patron de `email-image-upload.tsx`.
 *
 * ⚠️ **CE QUI PROTEGE LE BUCKET N'EST PAS CE FICHIER** : la policy
 * `post_media_owner_write` exige que le chemin commence par l'identifiant de
 * l'auteur, et c'est elle qui refuse tout le reste. Un navigateur ne peut
 * donc ecrire que dans son propre dossier, quoi qu'il envoie ici.
 */
export async function uploadWithProgress({
  bucket,
  path,
  file,
  onProgress,
  signal,
}: {
  bucket: string;
  path: string;
  file: File;
  onProgress?: (progress: UploadProgress) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const { url, key } = requireSupabaseEnv();

  // ⚠️ Le JETON DE SESSION, pas la cle publiable : c'est `auth.uid()` qui
  // decide du dossier autorise. Avec la seule cle anon, l'ecriture est
  // refusee par la policy — un 403 que rien n'expliquerait cote interface.
  const supabase = createClient();
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Session expiree : reconnectez-vous pour deposer un fichier.");

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${url}/storage/v1/object/${bucket}/${path}`, true);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("apikey", key);
    xhr.setRequestHeader("x-upsert", "false");
    if (file.type) xhr.setRequestHeader("Content-Type", file.type);

    xhr.upload.onprogress = (event) => {
      // ⚠️ `lengthComputable` est faux quand la taille est inconnue : afficher
      // un pourcentage calcule sur un total nul donnerait `NaN%`.
      if (!event.lengthComputable) return;
      onProgress?.({
        loaded: event.loaded,
        total: event.total,
        percent: Math.round((event.loaded / event.total) * 100),
      });
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        // ⚠️ 100 % est pose EXPLICITEMENT : le dernier `onprogress` arrive
        // souvent a 99 %, et une barre qui s'arrete juste avant la fin se lit
        // comme un blocage.
        onProgress?.({ loaded: file.size, total: file.size, percent: 100 });
        resolve();
        return;
      }
      // Le detail brut est conserve : c'est lui qui nomme la vraie cause
      // (bucket absent, policy, type MIME refuse par le bucket), la ou un
      // message generique obligerait a revenir ici pour comprendre.
      let detail = `HTTP ${xhr.status}`;
      try {
        const body = JSON.parse(xhr.responseText) as { message?: string; error?: string };
        detail = body.message || body.error || detail;
      } catch {
        /* corps non JSON : on garde le statut */
      }
      reject(new Error(detail));
    };

    xhr.onerror = () => reject(new Error("Le reseau a coupe pendant le depot."));
    xhr.onabort = () => reject(new DOMException("Depot annule", "AbortError"));

    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

/**
 * Le chemin d'un media de publication.
 *
 * ⚠️ Il DOIT commencer par l'identifiant de l'auteur (`post_media_owner_write`),
 * et le nom d'origine n'est jamais repris : accents, espaces et parentheses
 * sont exactement ce qui a rendu la purge des medias du fil si penible cote
 * mobile — le nom est encode dans l'URL et decode dans `storage.objects`.
 */
export function postMediaPath(userId: string, extension: string): string {
  return `${userId}/${Date.now()}.${extension}`;
}
