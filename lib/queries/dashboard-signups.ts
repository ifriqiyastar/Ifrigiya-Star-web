/**
 * La mise en forme des **inscriptions** du tableau de bord — et rien
 * d'autre.
 *
 * Module neutre, pour la meme raison que `dashboard-revenue.ts` : il
 * n'importe rien, ni `server-only`, ni le client Supabase, ni un
 * dictionnaire. C'est ce qui permet a `tests/dashboard-signups.test.cjs` de
 * l'executer vraiment plutot que de raisonner sur lui.
 */

/**
 * Le **pas** choisi a l'ecran, et la fenetre qu'il emporte.
 *
 * ⚠️ IL NE SUIT PLUS CELUI DES REVENUS. Depuis 202612160003 il est choisi a
 * l'ecran parce qu'un pas sans fenetre assortie produit soit une colonne
 * unique (par annee sur trente jours), soit trois cent soixante-cinq (par
 * jour sur douze mois) :
 *
 *   jour     24 dernieres HEURES   semaine  4 dernieres semaines
 *   mois     12 derniers mois      annee    5 dernieres annees
 */
export type SignupStep = "jour" | "semaine" | "mois" | "annee";

/**
 * L'**unite** d'une colonne — ce qui dit comment l'etiqueter.
 *
 * ⚠️ ELLE N'EST PAS LE PAS. Depuis 202612160004, le pas « jour » se decoupe
 * en HEURES : ses colonnes s'etiquettent « 15:00 », pas « 16 dec. ». Et le
 * repli — une base sans selecteur de pas — groupe au pas des revenus, qui
 * peut valoir 'jour' au sens de la journee. Confondre les deux ferait
 * annoncer vingt-quatre heures sur un graphique qui montre trente jours.
 */
export type SignupBucket = "heure" | "jour" | "semaine" | "mois" | "annee";

/**
 * Le fuseau du marche. ⚠️ EPINGLE, PAS DEDUIT DE L'ENVIRONNEMENT : le rendu
 * serveur tourne en UTC, et une etiquette d'heure non epinglee y serait
 * decalee d'une heure par rapport a la tranche qu'elle designe. Le
 * decoupage reste fait en UTC cote base, ce qui tombe juste parce que
 * Africa/Tunis est a UTC+1 **sans heure d'ete** : une frontiere d'heure UTC
 * est aussi une frontiere d'heure locale. Les deux doivent rester d'accord —
 * voir 202612160004.
 */
export const PLATFORM_TIME_ZONE = "Africa/Tunis";

/** Un pas de temps : les comptes crees, par type. */
export type SignupSeriesRow = {
  /** Debut du pas, horodatage ISO. */
  bucket: string | null;
  joueurs: number;
  professionnels: number;
  administrateurs: number;
};

/**
 * Les inscriptions **reellement fenetrees sur la periode demandee**, telles
 * que `public.admin_dashboard_counts()` les calcule.
 */
export type PeriodSignups = {
  /** L'unite d'une colonne, pour l'etiqueter. */
  bucket: SignupBucket;
  /** Le pas reellement applique, pour surligner le bon onglet. */
  step: SignupStep;
  /** Borne basse reelle de la fenetre, calee sur un pas entier. */
  from: string;
  rows: SignupSeriesRow[];
  /** Somme de la fenetre, tous types de compte confondus. */
  total: number;
  /** Meme duree ecoulee, juste avant `from` — pour l'evolution. */
  previousTotal: number;
  /** Le parc complet, pour situer la fenetre dans l'ensemble. */
  allTimeTotal: number;
};

/** Les seules cles de `admin_dashboard_counts()` qui concernent les inscriptions. */
/** Une vue rendue par `public.admin_signup_series()`. */
type RawSignupView = {
  bucket?: string;
  step?: string;
  from?: string;
  series?:
    | {
        bucket: string;
        joueurs: number | string | null;
        professionnels: number | string | null;
        administrateurs: number | string | null;
      }[]
    | null;
  previous_total?: number | string | null;
};

export type RawSignupKeys = {
  /** Les quatre pas d'un coup (202612160006). */
  signup_views?: Record<string, RawSignupView | null> | null;
  signup_bucket?: string;
  signup_step?: string;
  signup_from?: string;
  signup_series?:
    | {
        bucket: string;
        joueurs: number | string | null;
        professionnels: number | string | null;
        administrateurs: number | string | null;
      }[]
    | null;
  signup_previous_total?: number | string | null;
  signup_all_time_total?: number | string | null;
};

/** Les trois pas de temps que la fonction sait rendre. */
const SIGNUP_BUCKETS = new Set(["heure", "jour", "semaine", "mois", "annee"]);
const SIGNUP_STEPS = new Set(["jour", "semaine", "mois", "annee"]);

/**
 * Le pas correspondant a une unite, quand la base ne le dit pas elle-meme —
 * une version anterieure a 202612160004 ne rend pas `signup_step`. Une heure
 * se range sous « Jour » : c'est l'onglet qui la produit.
 */
const STEP_OF_BUCKET: Record<SignupBucket, SignupStep> = {
  heure: "jour",
  jour: "jour",
  semaine: "semaine",
  mois: "mois",
  annee: "annee",
};

/**
 * Les inscriptions fenetrees, **ou `null`**.
 *
 * ⚠️ LE TEST PORTE SUR LA PRESENCE DE LA SERIE, PAS SUR SON CONTENU. Une
 * serie vide est une reponse legitime — une periode sans inscription ; une
 * serie ABSENTE est une base qui ne sait pas repondre, parce qu'elle porte
 * la version precedente de la fonction. Confondre les deux ferait dessiner
 * un graphique plat et annoncer « aucune inscription » a un projet qui en
 * enregistre : exactement le defaut deja paye sur les revenus, et la raison
 * pour laquelle les inscriptions ont leurs propres cles de fenetre plutot
 * que de reutiliser `revenue_bucket` / `revenue_from`, qui valent pourtant
 * la meme chose aujourd'hui.
 */
export function periodSignupsFromRow(row: RawSignupKeys): PeriodSignups | null {
  const series = row.signup_series;
  const bucket = row.signup_bucket;
  if (!series || !row.signup_from || !bucket || !SIGNUP_BUCKETS.has(bucket)) return null;

  const rows: SignupSeriesRow[] = series.map((entry) => ({
    bucket: entry.bucket,
    joueurs: Number(entry.joueurs ?? 0),
    professionnels: Number(entry.professionnels ?? 0),
    administrateurs: Number(entry.administrateurs ?? 0),
  }));

  const unit = bucket as SignupBucket;
  const step = row.signup_step;

  return {
    bucket: unit,
    // Le pas annonce par la base fait foi ; a defaut on le deduit de
    // l'unite, ce qui reste exact pour toutes les unites que les versions
    // precedentes savaient rendre.
    step: step && SIGNUP_STEPS.has(step) ? (step as SignupStep) : STEP_OF_BUCKET[unit],
    from: row.signup_from,
    rows,
    total: rows.reduce(
      (acc, entry) => acc + entry.joueurs + entry.professionnels + entry.administrateurs,
      0,
    ),
    previousTotal: Number(row.signup_previous_total ?? 0),
    allTimeTotal: Number(row.signup_all_time_total ?? 0),
  };
}

/**
 * L'evolution par rapport a la fenetre precedente, en pourcentage entier.
 *
 * ⚠️ Une variation demande un denominateur non nul. Zero precedent n'est pas
 * « +100 % », c'est l'absence de point de comparaison — l'ecrire autrement
 * inventerait une performance. `"sans-precedent"` dit qu'il s'est passe
 * quelque chose apres rien, ce qui est vrai et chiffrable autrement.
 */
export function signupTrend(
  total: number,
  previousTotal: number,
): number | "sans-precedent" | null {
  if (previousTotal > 0) return Math.round(((total - previousTotal) / previousTotal) * 100);
  return total > 0 ? "sans-precedent" : null;
}

/** Les quatre pas, indexes par pas. */
export type SignupViews = Record<SignupStep, PeriodSignups>;

const ALL_STEPS: SignupStep[] = ["jour", "semaine", "mois", "annee"];

/**
 * Les quatre vues d'inscriptions, **ou `null`**.
 *
 * ⚠️⚠️ POURQUOI LES QUATRE VOYAGENT ENSEMBLE. Le selecteur de pas etait fait
 * de liens : chaque clic naviguait, donc faisait re-rendre la page entiere
 * cote serveur — deux secondes de reseau mesurees — pour redessiner un seul
 * panneau. Les quatre series tiennent dans une cinquantaine de petits
 * objets, soit bien moins que le cout d'un aller-retour vers une base
 * distante : les charger toutes rend le changement de pas instantane et ne
 * coute aucune requete de plus.
 *
 * ⚠️ TOUT OU RIEN. Une seule vue manquante ou illisible fait repondre
 * `null` : l'appelant retombe alors sur la vue unique (`signup_*`), qui est
 * ce que rend une base sans 202612160006. Rendre un objet a trois pas sur
 * quatre ferait un onglet qui n'affiche rien sans dire pourquoi.
 */
export function signupViewsFromRow(row: RawSignupKeys): SignupViews | null {
  const raw = row.signup_views;
  if (!raw) return null;

  const views = {} as SignupViews;
  for (const step of ALL_STEPS) {
    const view = raw[step];
    if (!view) return null;
    const parsed = periodSignupsFromRow({
      signup_bucket: view.bucket,
      signup_step: view.step ?? step,
      signup_from: view.from,
      signup_series: view.series,
      signup_previous_total: view.previous_total,
      // Le parc ne depend d'aucune fenetre : il vit au niveau de la ligne,
      // pas de la vue, et la meme valeur sert les quatre.
      signup_all_time_total: row.signup_all_time_total,
    });
    if (!parsed) return null;
    views[step] = parsed;
  }
  return views;
}
