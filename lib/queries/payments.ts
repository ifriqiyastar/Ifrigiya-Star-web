import { NO_PROFILE, searchProfileIds } from "./profiles";
import { orLikeTerm } from "./search-term";

/**
 * Les filtres du releve des paiements, **partages par l'ecran et son export**.
 *
 * ⚠️ MEME CALCUL DES DEUX COTES, pour la meme raison que
 * `lib/queries/validations-shared.ts` : l'export de `/admin/finances/paiements`
 * ne lisait aucun parametre d'URL. Il sortait la table entiere, du plus recent
 * au plus ancien, quels que soient le statut, l'objet, le moyen ou la
 * recherche affiches — et sa derniere ligne invitait a « affiner les filtres
 * de l'ecran » pour obtenir le reste, un conseil sans effet puisque la route
 * ne les regardait pas. Un fichier qui ne correspond pas a ce qui est a
 * l'ecran est un piege : on le lit comme le resultat de la recherche qu'on
 * vient de taper.
 *
 * Le filtre vit donc ici, et non deux fois : la page et la route resolvent les
 * memes clauses, puis chacune les pose sur sa propre requete — ses colonnes,
 * son tri, son plafond.
 */
export type PaymentFilters = {
  /** Nom ou e-mail du compte, et reference du prestataire. */
  q?: string;
  /** `payments.status`. */
  statut?: string;
  /** `payments.payment_type`. */
  type?: string;
  /** `payments.method`. */
  moyen?: string;
};

/**
 * Les clauses a poser : des egalites, et au plus un `or=(...)`.
 *
 * ⚠️ RESOLUES A PART, ET POSEES ENSUITE PAR UNE FONCTION SYNCHRONE. Une
 * fonction `async` qui rendrait la requete elle-meme la **declencherait** :
 * un constructeur PostgREST est un « thenable », et le `return` d'une
 * fonction asynchrone adopte ce qu'on lui rend — l'appelant recevrait la
 * reponse de la base la ou son type promet un constructeur, et n'aurait plus
 * aucun moyen d'y ajouter sa pagination.
 */
export type PaymentFilterClauses = {
  eq: [column: string, value: string][];
  or: string | null;
};

/** Ce qu'une requete PostgREST doit savoir faire pour recevoir ces clauses. */
type Filterable<Q> = {
  eq(column: string, value: string): Q;
  or(filters: string): Q;
};

/** Les filtres de l'URL, sans les parametres qui ne regardent pas la liste. */
export function paymentFilters(
  read: (key: string) => string | null | undefined,
): PaymentFilters {
  const str = (key: string) => read(key)?.trim() || undefined;
  return { q: str("q"), statut: str("statut"), type: str("type"), moyen: str("moyen") };
}

/**
 * ⚠️ LA RECHERCHE EST DANS LA REQUETE, jamais sur le resultat : un nom present
 * a la 200e ligne doit etre trouve, et `count` doit le compter. Le nom et
 * l'e-mail vivent dans `profiles`, que `payments` ne sait pas joindre (aucun
 * embed imbrique vers `profiles` : deux cles etrangeres rendent l'embed
 * ambigu) — d'ou la resolution prealable des comptes, qui transforme la
 * recherche en `profile_id in (…)`. Elle ne coute un aller-retour QUE
 * lorsqu'un terme est tape.
 */
export async function paymentFilterClauses(
  filters: PaymentFilters,
): Promise<PaymentFilterClauses> {
  const eq: [string, string][] = [];
  if (filters.statut) eq.push(["status", filters.statut]);
  if (filters.type) eq.push(["payment_type", filters.type]);
  if (filters.moyen) eq.push(["method", filters.moyen]);

  if (!filters.q) return { eq, or: null };

  const matched = await searchProfileIds(filters.q);
  return {
    eq,
    // La reference du prestataire reste cherchee a cote du nom : le jour ou
    // une passerelle en ecrira, une reference collee dans le champ trouvera
    // son paiement. Les deux conditions partent dans le meme `or=(...)`.
    or: [
      `provider_reference.ilike.${orLikeTerm(filters.q)}`,
      `profile_id.in.(${(matched.length ? matched : [NO_PROFILE]).join(",")})`,
    ].join(","),
  };
}

/** Pose les clauses sur une requete `payments` deja construite. */
export function applyPaymentFilters<Q extends Filterable<Q>>(
  query: Q,
  clauses: PaymentFilterClauses,
): Q {
  let result = query;
  for (const [column, value] of clauses.eq) result = result.eq(column, value);
  if (clauses.or) result = result.or(clauses.or);
  return result;
}

/** Les parametres d'URL que l'export reprend — la liste, pas les panneaux. */
export function paymentExportQuery(filters: PaymentFilters) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) query.set(key, value);
  }
  return query;
}
