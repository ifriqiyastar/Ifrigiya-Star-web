/**
 * Comment afficher une piece justificative : en image, en cadre, ou pas du
 * tout.
 *
 * ⚠️ **POURQUOI.** L'apercu posait un `<iframe>` sur l'URL signee, quel que
 * soit le fichier. Pour un PDF c'est le bon outil. Pour un scan — et **tous**
 * les documents deposes sur ce projet en sont : sonde du 2026-12-13 sur les
 * trois buckets prives, 18 objets dans `identity-documents` (13 JPEG, 4 PNG,
 * 1 HEIC) et 6 dans `professional-documents`, aucun PDF — c'est une
 * **navigation de cadre vers une image**, et le navigateur est libre de la
 * telecharger plutot que de l'afficher. C'est exactement ce qui arrivait :
 * le cadre restait vide et la piece d'identite partait dans le dossier de
 * telechargements du poste de l'administrateur.
 *
 * Ni le stockage ni la signature n'y sont pour rien — verifie le meme jour :
 * l'URL signee rend `content-type: image/jpeg`, sans `content-disposition`,
 * et les 17 lignes de `identity_verifications` pointent toutes sur un objet
 * qui existe.
 *
 * Une `<img>` ne peut pas produire un telechargement : c'est une
 * sous-ressource, pas une navigation. Elle affiche, ou elle casse.
 *
 * ⚠️ HEIC est a part. C'est le format par defaut de l'appareil photo d'un
 * iPhone, et aucun navigateur hors Safari ne sait le decoder. La route
 * `/admin/documents` le **transcode en JPEG** a la volee, donc un apercu qui
 * passe par elle — c'est le cas de tous — l'affiche normalement. La mention
 * « illisible dans ce navigateur » ne sert plus qu'a une URL signee directe,
 * qui sert le fichier brut : mieux vaut l'ecrire que laisser un carre casse
 * sans explication.
 */
export type DocumentKind = "image" | "heic" | "frame";

const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp", "gif", "avif", "bmp"]);
const HEIC_EXTENSIONS = new Set(["heic", "heif"]);

/**
 * L'extension du fichier vise par une URL d'apercu.
 *
 * L'URL est celle de `privateStorageUrl()` — `/admin/documents?bucket=…&path=…`
 * — donc le nom du fichier vit dans le parametre `path`, pas dans le chemin
 * de l'adresse. Le lire la plutot que sur l'URL entiere evite de conclure sur
 * « documents », qui n'a pas d'extension du tout.
 */
function extensionOf(url: string): string {
  const query = url.indexOf("?");
  const target =
    (query >= 0 ? new URLSearchParams(url.slice(query + 1)).get("path") : null) ??
    (query >= 0 ? url.slice(0, query) : url);
  const name = target.split("#")[0].split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function documentKind(url: string | null | undefined): DocumentKind {
  const raw = url?.trim();
  if (!raw) return "frame";
  const extension = extensionOf(raw);
  if (IMAGE_EXTENSIONS.has(extension)) return "image";
  if (HEIC_EXTENSIONS.has(extension)) {
    // `/admin/documents` transcode le HEIC en JPEG avant de rediriger : une
    // `<img>` l'affiche comme n'importe quel scan. Une URL signee **directe**
    // (`signStorageUrls()`) sert le fichier brut, elle — la mention reste
    // alors la bonne reponse.
    return raw.includes("/admin/documents?") ? "image" : "heic";
  }
  // PDF — le CV d'un joueur en est un — et tout ce qu'on ne reconnait pas :
  // le cadre reste le repli, il sait afficher un PDF et rien ne dit que le
  // fichier soit une image.
  return "frame";
}
