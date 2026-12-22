/**
 * Ce que le composeur du fil (`0144`) partage entre le serveur et le client.
 *
 * ⚠️ **CE FICHIER EXISTE A CAUSE D'UNE REGLE DE NEXT, PAS D'UN GOUT POUR LES
 * PETITS MODULES.** Un module « use server » ne peut exporter QUE des
 * fonctions asynchrones : y laisser `export const MAX_POST_CONTENT` ne
 * provoque pas une erreur sur cette ligne, il rend le module **entierement
 * sans exports**, et le build echoue plus loin sur « searchFeedPlayers
 * doesn't exist ». Le message ne nomme jamais la vraie cause — d'ou ce
 * commentaire.
 *
 * Les `type` seuls auraient survecu (ils sont effaces a la compilation) ;
 * ils suivent ici pour que tout ce qui n'est pas une action vive au meme
 * endroit.
 */

/**
 * Le plafond de `posts.content` cote base (`FieldLimits.postContent`, 0068).
 *
 * ⚠️ Ce n'est PAS le 280 caracteres de l'ancien composeur mobile : celui-la
 * etait une borne de produit, pensee pour un fil de joueurs. Une publication
 * d'administration annonce une detection ou presente un talent, elle a de
 * bonnes raisons d'etre plus longue. On s'aligne donc sur la base, qui est la
 * seule vraie limite.
 */
export const MAX_POST_CONTENT = 5000;

export type FeedPlayer = {
  id: string;
  name: string;
  email: string | null;
  role: string;
};

export type FeedPlayerPhoto = {
  id: string;
  /** Le chemin dans `player-photos`, c'est lui qu'on renvoie a la publication. */
  path: string;
  /** Adresse d'apercu signee, pour la vignette du back-office. */
  previewUrl: string | null;
  caption: string | null;
};
