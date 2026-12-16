/**
 * L'adresse du fournisseur de taux.
 *
 * Module a part, et minuscule, parce que deux cotes du depot en ont besoin
 * sans devoir se voir : la LECTURE (`lib/queries/platform-settings.ts`, qui
 * releve le barème du jour au rendu) et l'ECRITURE (`lib/actions/…`, qui le
 * fige quand on change de devise). Les faire dependre l'un de l'autre
 * ferait entrer une Server Action dans le chemin d'un affichage.
 *
 * ⚠️ GRATUIT, SANS CLE, ET IL COTE LE DINAR TUNISIEN — ce que les taux de
 * reference de la BCE ne font pas, leur liste s'arretant a vingt-neuf
 * devises. Verifie le 2026-12-16 : 166 devises cotees, dont les douze du
 * selecteur.
 */
export const RATE_FEED_URL = "https://open.er-api.com/v6/latest/";
