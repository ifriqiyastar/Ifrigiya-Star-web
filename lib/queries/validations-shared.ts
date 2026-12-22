/**
 * Petits utilitaires des files de validation, sortis de la page unique quand
 * elle a ete separee en quatre routes.
 */
/** Taille d'une page de file. */
// Huit lignes par page (demande client) : les files du back-office se
// lisent surtout sur telephone, ou chaque ligne est une rangee compacte de
// deux lignes de texte — vingt d'entre elles faisaient une page qu'on ne
// parcourt plus, on la fait defiler.
export const PAGE_SIZE = 8;

/**
 * Les etats qu'une file de validation peut lister.
 *
 * ⚠️ `pending` porte la valeur attendue **par la table** : les deux tables de
 * profil disent `en_attente_validation` (enum `player_profile_status`), les
 * deux tables de pieces disent `en_attente`. Les confondre rendait une file
 * vide sans erreur — PostgREST n'a rien a redire a un statut qui n'existe
 * pas, il ne trouve simplement aucune ligne.
 */
export type ValidationScope = "profile" | "document" | "contact";

export const VALIDATION_PENDING = {
  profile: "en_attente_validation",
  document: "en_attente",
  // 0140 — les demandes de contact. ⚠️ Leur statut accepte s'ecrit
  // **`accepte`**, pas `valide` : c'est une demande qu'on accepte, pas un
  // dossier qu'on valide. Les confondre rend une file vide sans erreur —
  // PostgREST n'a rien a redire a un statut qui n'existe pas, il ne trouve
  // simplement aucune ligne. C'est exactement le piege decrit ci-dessus,
  // reedite une troisieme fois.
  contact: "en_attente",
} as const;

/**
 * ⚠️⚠️ MIGRATION MOBILE `0136` (2026-12-14) — **LA FILE DES JOUEURS N'EN EST
 * PLUS UNE.**
 *
 * La piece d'identite d'un joueur est devenue facultative : son compte prend
 * `valide` des la fin du profil sportif, et `player_profiles.status` ne dit
 * plus « son identite a ete controlee » mais « ce compte est actif ». Plus
 * aucun joueur n'atteint `en_attente_validation` — l'ecran qui s'ouvrait
 * dessus serait **vide pour toujours, sans la moindre erreur**, soit exactement
 * le defaut que la note ci-dessus decrit.
 *
 * Ce qui attend desormais une decision pour un joueur, c'est sa **piece
 * d'identite** : la file est `/admin/validations/identite`, sur
 * `identity_verifications`. L'ecran « joueurs » reste, mais comme annuaire des
 * comptes — il s'ouvre donc sur les comptes actifs.
 *
 * ⚠️ Le PROFESSIONNEL n'est pas concerne : il attend toujours ses
 * justificatifs, et sa file s'ouvre toujours sur `en_attente_validation`.
 */
export const PLAYER_DEFAULT_STATUS = "valide";

/**
 * ⚠️⚠️ MIGRATION MOBILE `0137` (2026-12-14) — **ET LA FILE DES
 * PROFESSIONNELS N'EN EST PLUS UNE NON PLUS.**
 *
 * Les justificatifs professionnels sont devenus facultatifs à leur tour : un
 * recruteur prend `valide` dès ses cinq étapes finies, **il cherche et il
 * contacte**, et ses justificatifs ne décrochent qu'une coche. Comme pour les
 * joueurs, `en_attente_validation` est devenu un état que plus personne
 * n'atteint.
 *
 * ⚠️ MAIS LA SYMÉTRIE S'ARRÊTE LÀ, et il faut l'avoir en tête avant de
 * toucher à cet écran. Côté joueur, `status` gouverne une VISIBILITÉ. Côté
 * professionnel, il gouverne un **ACCÈS** : `is_validated_professional()`
 * (mobile 0058) commande la recherche de joueurs, l'enregistrement des vues
 * et le dossier CV. `refuse` et `suspendu` sont donc les deux seuls leviers
 * qui restent à l'administration sur un recruteur — et ce sont de vrais
 * leviers, pas des étiquettes.
 */
export const PRO_DEFAULT_STATUS = "valide";

/**
 * L'etat demande, ramene a une valeur que la table connait. Tout le reste —
 * y compris une valeur inventee dans l'URL — retombe sur « en attente », qui
 * reste l'etat par defaut de ces quatre ecrans : ce sont des files de travail,
 * elles s'ouvrent sur ce qui attend.
 */
export function validationStatus(scope: ValidationScope, etat?: string, fallback?: string) {
  const allowed: readonly string[] =
    scope === "profile"
      ? ["en_attente_validation", "valide", "refuse", "incomplet", "suspendu"]
      : scope === "contact"
        // ⚠️ `toutes` n'est PAS un statut de la table : c'est l'absence de
        // filtre. Il existe parce que la file des contacts est la seule ou
        // l'on a besoin de voir ce qui est DEJA accepte — c'est la que vit
        // l'historique de qui a le droit de parler a qui, et c'est de la
        // qu'on le revoque. L'appelant doit donc le traiter a part : un
        // `.eq("status", "toutes")` ne rendrait aucune ligne, sans erreur.
        ? ["en_attente", "accepte", "refuse", "toutes"]
        : ["en_attente", "valide", "refuse"];
  if (etat && allowed.includes(etat)) return etat;
  // ⚠️ `fallback` existe pour UNE file, celle des joueurs — voir la note sur
  // `0136` ci-dessus. Il reste contraint aux memes valeurs : un appelant qui
  // passerait n'importe quoi retombe sur « en attente », pas sur un statut
  // que la table ignore.
  if (fallback && allowed.includes(fallback)) return fallback;
  return VALIDATION_PENDING[scope];
}

/** Identifiant impossible : evite un `in ()` invalide quand la file est vide. */
export const EMPTY_ID = "00000000-0000-0000-0000-000000000000";

/**
 * Les colonnes ou la recherche de chaque file cherche le terme tape.
 *
 * Elles sont ici, et non dans la page, parce que l'export CSV de l'ecran doit
 * chercher dans exactement les memes : un export annonce « avec les filtres de
 * l'ecran » qui ne filtre pas comme lui est un piege. L'echappement est celui
 * de `orSearchClause()` — jamais une interpolation directe.
 */
export const PLAYER_SEARCH_COLUMNS = [
  "first_name",
  "last_name",
  "current_club",
  "nationality",
] as const;

/** Idem pour la file des comptes professionnels. */
export const PRO_SEARCH_COLUMNS = [
  "contact_full_name",
  "organization_name",
  "city",
] as const;

export function groupBy<T extends Record<string, unknown>>(rows: T[], key: keyof T) {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const value = String(row[key]);
    grouped.set(value, [...(grouped.get(value) ?? []), row]);
  }
  return grouped;
}

export function countBy<T extends Record<string, unknown>>(rows: T[], key: keyof T) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = String(row[key]);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

/* ------------------------------------------------------------------ joueurs */

