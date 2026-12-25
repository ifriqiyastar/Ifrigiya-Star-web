import { getRequestAdminI18n } from "@/lib/i18n/admin";
import { NextResponse, type NextRequest } from "next/server";

import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { downloadName } from "@/lib/supabase/config";

/**
 * Ouverture d'une piece justificative stockee dans un bucket **prive**.
 *
 * Les buckets `identity-documents` et `professional-documents` n'ont pas de
 * lecture publique : seules les policies `*_admin_read` de `storage.objects`
 * autorisent l'administration. On ne peut donc pas construire une URL
 * publique — il faut une URL signee, generee ici avec la session admin, puis
 * une redirection.
 *
 * La liste blanche de buckets est volontaire : ce handler ne doit pas pouvoir
 * servir a lire un chemin arbitraire d'un autre bucket.
 */
// Les buckets prives du projet. `player-photos` et `player-cv` en font partie
// — verifie contre `storage.buckets` — alors qu'ils etaient traites comme
// publics ailleurs dans le code.
const ALLOWED_BUCKETS = new Set([
  "identity-documents",
  "professional-documents",
  "guardian-documents",
  "player-photos",
  "player-cv",
  // ⚠️ Ajoutes le 2026-09-24 : ces trois-la etaient traites comme **publics**
  // partout dans le back-office alors que la migration mobile 0051 les a
  // rendus prives. Sonde du jour sur le projet live : `/object/public/...`
  // rend NoSuchBucket, `/object/sign/...` rend une erreur Postgres — donc ils
  // existent et sont prives. Consequence directe : ni la photo d'un joueur,
  // ni celle d'un professionnel, ni le media d'une publication ne
  // s'affichaient. `blog-media` reste absent de cette liste : il est
  // reellement public et n'a rien a signer.
  "avatars",
  "post-media",
  "player-videos",
]);

const EXPIRY_SECONDS = 60 * 5;

export async function GET(request: NextRequest) {
  const i18n = await getRequestAdminI18n();

  await requireAdmin();

  const bucket = request.nextUrl.searchParams.get("bucket");
  const path = request.nextUrl.searchParams.get("path");

  if (!bucket || !path) {
    return NextResponse.json({ error: i18n.t("Parametres bucket et path requis.") }, { status: 400 });
  }
  if (!ALLOWED_BUCKETS.has(bucket)) {
    return NextResponse.json({ error: i18n.t("Bucket non autorise.") }, { status: 403 });
  }

  const supabase = await createClient();

  // ⚠️ HEIC — le format par defaut de l'appareil photo d'un iPhone, qu'aucun
  // navigateur hors Safari ne sait decoder. Storage le transcode a la volee
  // (add-on de transformation d'images, **verifie actif sur ce projet le
  // 2026-12-13** : la piece `.heic` deposee revient en `image/jpeg`).
  //
  // `width` est un **plafond**, pas un redimensionnement : Storage n'agrandit
  // pas. La piece de ce projet fait 1758 px de large et ressort inchangee —
  // on ne veut pas degrader le numero d'un document qu'il faut lire. Seules
  // les photos reellement plus larges que 2500 px sont reduites.
  //
  // ⚠️ **Un telechargement ne transcode JAMAIS.** Storage ne sait pas faire
  // les deux a la fois, et surtout : ce qu'un administrateur enregistre doit
  // etre le fichier D'ORIGINE, pas une version re-encodee par un add-on.
  // Une piece qu'on garde comme preuve ne se recompresse pas en chemin.
  const wantsDownload = request.nextUrl.searchParams.has("download");
  const transcode = !wantsDownload && /\.(heic|heif)$/i.test(path);
  const options = wantsDownload
    ? { download: downloadName(path, request.nextUrl.searchParams.get("download")) }
    : transcode
      ? { transform: { width: 2500, quality: 90 } }
      : undefined;
  let { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, EXPIRY_SECONDS, options);

  // L'add-on peut etre absent d'un autre projet : on retombe alors sur le
  // fichier d'origine. Il ne s'affichera pas hors Safari, mais l'apercu le
  // dit a l'ecran (`documentKind`) et « Ouvrir dans un onglet » marche
  // toujours — mieux qu'une page d'erreur.
  if (transcode && (error || !data?.signedUrl)) {
    ({ data, error } = await supabase.storage.from(bucket).createSignedUrl(path, EXPIRY_SECONDS));
  }

  if (error || !data?.signedUrl) {
    // Deux causes tres differentes, et le message brut ne les distingue pas :
    // le **bucket** peut ne pas exister du tout — l'`insert into
    // storage.buckets` de la migration 0012 n'a jamais pris sur ce projet, la
    // table appartenant a `supabase_storage_admin` et le `on conflict do
    // nothing` ayant masque l'echec — ou le bucket existe et c'est le
    // **chemin** qui ne pointe sur rien. On nomme la premiere, qui se corrige
    // en une minute depuis le dashboard.
    const bucketMissing = /bucket.*not found|does not exist/i.test(error?.message ?? "");
    return NextResponse.json(
      {
        error: bucketMissing
          ? i18n.t("Le bucket « {0} » n'existe pas sur ce projet Supabase. Creez-le depuis Storage → New bucket, en le laissant **prive**, puis reessayez. (Verification : select id, public from storage.buckets;)", { "0": bucket })
          : (error?.message ??
            i18n.t("Document introuvable dans le stockage. Le chemin enregistre en base ne correspond peut-etre a aucun fichier.")),
      },
      { status: 404 },
    );
  }

  return NextResponse.redirect(data.signedUrl);
}
