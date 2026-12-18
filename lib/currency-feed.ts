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

/**
 * Le delai au-dela duquel on cesse d'attendre le fournisseur.
 *
 * ⚠️ IL N'Y EN AVAIT AUCUN, et `fetch` n'en pose pas de lui-meme : un tiers
 * gratuit qui accepte la connexion puis ne repond plus tenait l'ecran des
 * finances aussi longtemps qu'il le voulait — la lecture est sur le chemin
 * du rendu. Passe ce delai, l'appelant retombe sur les taux stockes, avec
 * LEUR date : vieux et dates vaut mieux que pas d'ecran du tout.
 *
 * Trois secondes a la lecture : c'est un affichage, et il a deja son repli.
 * Le releve explicite (`/admin/parametres`) s'autorise plus — personne n'y
 * attend autre chose que ce relevé-la.
 */
export const RATE_FEED_TIMEOUT_MS = 3_000;
export const RATE_FEED_REFRESH_TIMEOUT_MS = 8_000;
