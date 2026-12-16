import { redirect } from "next/navigation";
import { cache } from "react";

import { isMissingRpc } from "@/lib/actions/result";
import type { AdminDictionary } from "@/lib/i18n/admin-shared";
import { createClient } from "@/lib/supabase/server";

export type AdminSession = {
  userId: string;
  email: string | null;
  fullName: string | null;
};

export type AdminPermission =
  | "dashboard.read"
  | "users.read"
  | "users.write"
  | "verifications.review"
  | "moderation.manage"
  | "moderation.validate"
  | "content.validate"
  | "events.manage"
  | "events.validate"
  | "evaluations.manage"
  | "finance.manage"
  | "notifications.manage"
  | "audit.read"
  | "blog.manage";

export const ALL_ADMIN_PERMISSIONS: AdminPermission[] = [
  "dashboard.read", "users.read", "users.write", "verifications.review",
  "moderation.manage", "moderation.validate", "content.validate",
  "events.manage", "events.validate",
  "evaluations.manage", "finance.manage",
  "notifications.manage", "audit.read", "blog.manage",
];

/**
 * Permissions **que le referentiel ne connait pas encore**.
 *
 * `requirePermission()` laisse deja passer un code absent d\'`admin_permissions` :
 * il signifie « le code applicatif est en avance sur la migration RBAC qui le
 * seme », pas « droit refuse ». Cette fonction dit la meme chose a l\'interface,
 * sans quoi les deux se contredisent — et c\'est arrive : le bouton « Valider /
 * Publier » d\'un Scout Day disparaissait de l\'ecran (`events.validate` pas
 * encore semee) alors que le Server Action, lui, aurait accepte. Le seul geste
 * encore visible sur un evenement en attente etait « Cloturer », qui l\'a
 * envoye dans un etat invisible des joueurs.
 */
async function unseededPermissions(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<AdminPermission[]> {
  const { data, error } = await supabase.from("admin_permissions").select("code");
  // Referentiel illisible ou vide : on est dans le cas « RBAC pas deploye »,
  // ou tout administrateur garde l\'acces complet.
  if (error || !data?.length) return ALL_ADMIN_PERMISSIONS;
  const known = new Set(data.map((row) => row.code as string));
  return ALL_ADMIN_PERMISSIONS.filter((code) => !known.has(code));
}

/**
 * La ligne rendue par `public.admin_guard()` : le profil du compte connecte
 * **et** son acces RBAC, en une seule reponse.
 */
type AdminGuardRow = AccessRow & {
  profile?: {
    id: string;
    role: string | null;
    email: string | null;
    full_name: string | null;
    is_active: boolean | null;
  } | null;
};

/**
 * Toute l'autorisation d'une requete, en **un** aller-retour
 * (`202610210001_admin_guard.sql`).
 *
 * POURQUOI. Le preambule de chaque page admin posait trois fois la meme
 * question, en trois allers-retours successifs : `requireAdmin()` lisait
 * `profiles`, puis `requirePermission()` appelait `admin_has_permission`,
 * puis la page appelait `getAdminAccess()`. Mesure du 21 oct. 2026 vers le
 * projet : 0,09 a 0,51 s par aller-retour a chaud, 1,01 s a froid — environ
 * une seconde de reseau avant la premiere requete metier de l'ecran.
 *
 * `cache()` (React) : les trois appelants ci-dessous la partagent pour la
 * duree d'une requete serveur, et plus rien ne sort sur le reseau apres le
 * premier. Memoisation **par requete**, donc un changement de role pris entre
 * deux navigations reste vu au chargement suivant.
 *
 * ⚠️ `null` signifie « la fonction n'a pas repondu », jamais « droit refuse ».
 * Chaque appelant retombe alors sur ses lectures d'origine — la regle du
 * depot : degrader a l'ouverture quand une migration n'est pas appliquee,
 * jamais echouer.
 */
/**
 * ⚠️⚠️ **« La base n'a pas repondu » n'est pas « la migration n'est pas
 * appliquee ».** Une erreur PostgREST porte toujours un code — un SQLSTATE
 * (`42501`, `42P01`) ou un `PGRST…`. Un echec de transport, lui, n'en a
 * aucun : `supabase-js` remonte l'erreur d'`undici` telle quelle
 * (`TypeError: fetch failed`) quand la machine est hors ligne, que le lien
 * tombe, ou que le projet ne repond pas.
 *
 * La difference commande deux conduites opposees. Une fonction absente se
 * degrade a l'ouverture — c'est la regle du depot. Un lien coupe ne se
 * degrade pas : il n'autorise **aucune** conclusion, ni sur le role du
 * compte, ni sur son existence.
 */
function isTransportFailure(error: { code?: string } | null): boolean {
  return Boolean(error) && !error?.code;
}

/**
 * Le jeton de session a ete REFUSE par PostgREST — ce qui n'est ni une
 * panne de lien, ni un compte supprime.
 *
 * ⚠️⚠️ SANS CETTE DISTINCTION, UN JETON REFUSE SE LISAIT « COMPTE
 * INTROUVABLE ». Observe en developpement : `admin_guard: JWT issued at
 * future`. La garde rapide rendait `null`, donc l'appelant reprenait le
 * chemin long — qui relit `profiles` AVEC LE MEME JETON, echoue pareil, et
 * dont la branche d'echec conclut « session orpheline ». L'administrateur
 * etait renvoye vers `/connexion` avec, pour toute explication, que son
 * compte avait probablement ete supprime. C'est exactement le defaut deja
 * paye sur les coupures reseau, par un autre chemin.
 */
function isRejectedToken(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === "PGRST301" || /\bJWT\b/i.test(error.message ?? "");
}

/**
 * Le sous-cas qui se repare tout seul : un jeton date dans l'AVENIR.
 *
 * PostgREST compare `iat` a sa propre horloge, sans tolerance. Quand le
 * serveur d'authentification qui signe le jeton et celui qui le verifie ont
 * une seconde d'ecart, un jeton tout juste rafraichi est refuse — puis
 * accepte l'instant d'apres. Rejouer une fois suffit ; un jeton EXPIRE, lui,
 * ne guerira pas d'une seconde chance et doit mener a une reconnexion.
 */
function isClockSkewedToken(error: { code?: string; message?: string } | null): boolean {
  return isRejectedToken(error) && /issued at future|not yet valid/i.test(error?.message ?? "");
}

/**
 * Une seconde chance, et une seule, quand le lien tombe.
 *
 * ⚠️ **Une coupure d'une seconde ne doit pas valoir un ecran d'erreur.**
 * Observe en developpement : `TypeError: fetch failed` sur `admin_guard`
 * alors que le projet repondait — mesure juste apres — en 100 ms. Le lien
 * avait saute le temps d'une requete. Sans reprise, le back-office rendait
 * la page d'erreur et demandait a l'administrateur de cliquer « Reessayer »
 * pour exactement ce que la machine pouvait refaire seule.
 *
 * ⚠️ **Deux conditions, et les deux comptent.** La reprise ne vaut que pour
 * une panne de **transport** — une erreur SQL rejouee donnerait la meme
 * erreur, en payant un aller-retour de plus — et les deux appels concernes
 * sont des **lectures**. Rejouer une ecriture doublerait un acte ; ici il
 * n'y a rien a doubler.
 *
 * Le chemin heureux ne paie rien : la reprise n'existe que dans la branche
 * d'echec, et la regle du depot sur les allers-retours tient toujours.
 */
const TRANSPORT_RETRY_MS = 250;

async function onceMore<T extends { error: { code?: string } | null }>(
  read: () => PromiseLike<T>,
): Promise<T> {
  const first = await read();
  // Deux causes se rejouent : le lien qui tombe, et le jeton date d'une
  // seconde dans l'avenir. Les deux ont disparu au deuxieme essai ; une
  // erreur SQL, elle, rendrait la meme reponse en payant un aller-retour.
  if (!isTransportFailure(first.error) && !isClockSkewedToken(first.error)) return first;
  await new Promise((resolve) => setTimeout(resolve, TRANSPORT_RETRY_MS));
  return read();
}

/**
 * Expose pour la verification : la reprise est invisible a l'appelant, donc
 * seule une sonde directe peut montrer qu'elle compte les essais et qu'elle
 * ne rejoue **pas** une erreur SQL.
 */
export const onceMoreForTest = onceMore;

/** Exposees pour la verification, comme `onceMore`. */
export const isRejectedTokenForTest = isRejectedToken;
export const isClockSkewedTokenForTest = isClockSkewedToken;

/** Ce que l'ecran dit quand la base n'a pas repondu **deux fois**. */
function databaseUnreachable(detail: string): Error {
  console.error("base injoignable:", detail);
  // Pas de nom de table ni de fonction : le lecteur est un administrateur du
  // client, et l'identifiant ne lui servirait a rien ici — contrairement au
  // `42501`, ou il nomme la policy manquante.
  return new Error(
    "La base de donnees n'a pas repondu. Verifiez la connexion, puis reessayez.",
  );
}

const loadAdminGuard = cache(async function loadAdminGuard(): Promise<AdminGuardRow | null> {
  const supabase = await createClient();
  const { data, error } = await onceMore(() => supabase.rpc("admin_guard"));
  if (error) {
    // Fonction absente (migration pas passee) ou execution revoquee : on se
    // tait et les appelants reprennent le chemin long.
    if (isMissingRpc(error) || error.code === "42501") return null;
    // ⚠️ Ne pas rendre `null` ici : le `null` veut dire « reprends le chemin
    // long », et ce chemin repose sur le meme lien, qui vient de tomber. Il
    // lirait `profiles`, echouerait pareil, et sa branche d'echec conclut
    // « compte introuvable » — un administrateur se retrouvait deconnecte,
    // avec pour explication que son compte n'existe pas, parce que le wifi
    // avait saute.
    if (isTransportFailure(error)) throw databaseUnreachable(error.message);
    // ⚠️ NE PAS RENDRE `null` NON PLUS POUR UN JETON REFUSE : `null` veut
    // dire « reprends le chemin long », et ce chemin relit `profiles` avec
    // LE MEME JETON. Il echouerait pareil, et sa branche d'echec annonce un
    // compte supprime. Un jeton refuse se dit, et se repare en se
    // reconnectant.
    if (isRejectedToken(error)) {
      console.error("admin_guard, jeton refuse:", error.message);
      redirect("/connexion?erreur=session-refusee");
    }
    console.error("admin_guard:", error.message);
    return null;
  }
  return (data ?? null) as AdminGuardRow | null;
});

/** La ligne rendue par `public.admin_access()`. */
type AccessRow = {
  assigned?: boolean;
  role_code?: string | null;
  role_label?: string | null;
  granted?: string[] | null;
  /** Tous les codes semes au referentiel, pour la regle de repli ci-dessous. */
  known?: string[] | null;
};

/**
 * La meme reponse que le chemin d'origine, lue sur une ligne au lieu de
 * quatre tables. Les trois cas sont ceux de `getAdminAccess()` et doivent le
 * rester mot pour mot : deux facons de repondre a la question des droits
 * finissent toujours par diverger, et c'est exactement le defaut qui avait
 * fait disparaitre « Valider / Publier » d'un Scout Day.
 */
function accessFromRow(
  row: AccessRow,
  fallbackLabel: string,
  unassignedLabel: string,
  dict?: AdminDictionary,
): { roleLabel: string; permissions: AdminPermission[] } {
  const known = new Set(row.known ?? []);
  // Referentiel vide : « RBAC pas deploye », ou tout administrateur garde
  // l'acces complet.
  if (!known.size) return { roleLabel: fallbackLabel, permissions: ALL_ADMIN_PERMISSIONS };

  const unseeded = ALL_ADMIN_PERMISSIONS.filter((code) => !known.has(code));
  if (!row.assigned) return { roleLabel: unassignedLabel, permissions: unseeded };

  const granted = (row.granted ?? []) as AdminPermission[];
  const named = dict && row.role_code
    ? dict.roles.names[row.role_code as keyof typeof dict.roles.names]
    : undefined;
  return {
    roleLabel: named ?? row.role_label ?? fallbackLabel,
    permissions: [...new Set([...granted, ...unseeded])],
  };
}

/**
 * `dict` n'est requis que pour les deux libelles de repli : le nom du role
 * vient sinon de `admin_roles.label`, ecrit en base et donc dans une seule
 * langue. Les appelants qui ne lisent que `permissions` — une page qui verifie
 * un droit avant d'afficher un bouton — s'en passent.
 *
 * `cache()` (React) plutot qu'un simple `async function` : le layout admin
 * l'appelle une fois, puis plusieurs pages (moderation, scout days, la route
 * du sondage de `AdminQueueProvider`...) le rappellent avec le meme
 * `adminId` pour verifier leurs propres droits. Sans memoisation, chaque
 * navigation relancait deux a quatre requetes Supabase en double pour un
 * role qui ne change quasiment jamais. La memoisation est **par requete**
 * (React reinitialise le cache a chaque rendu serveur), donc un changement
 * de role pris entre deux navigations reste vu au prochain chargement.
 */
export const getAdminAccess = cache(async function getAdminAccess(adminId: string, dict?: AdminDictionary) {
  const fallbackLabel = dict?.roles.fallback ?? "Administrateur";
  const unassignedLabel = dict?.roles.unassigned ?? "Role non attribue";

  // Chemin le plus rapide : la garde a deja tout rendu, sur l'aller-retour
  // que `requireAdmin()` a paye de toute facon. Elle ne connait que le compte
  // connecte ; tous les appelants lui passent le sien, mais la signature
  // accepte un identifiant, donc on verifie que c'est bien le meme avant de
  // repondre a sa place.
  const guard = await loadAdminGuard();
  if (guard?.profile?.id === adminId) {
    return accessFromRow(guard, fallbackLabel, unassignedLabel, dict);
  }

  const supabase = await createClient();

  // Chemin rapide : tout ce qui suit, en un seul aller-retour
  // (`202610140001_admin_fast_reads.sql`). Le chemin d'origine, juste en
  // dessous, reste la reference et prend le relais des que la fonction est
  // absente — la regle du depot : degrader a l'ouverture, jamais echouer
  // parce qu'une migration n'a pas ete passee.
  const fast = await supabase.rpc("admin_access", { p_admin_id: adminId });
  if (!fast.error && fast.data) {
    return accessFromRow(fast.data as AccessRow, fallbackLabel, unassignedLabel, dict);
  }

  // Les deux premieres lectures ne dependent pas l'une de l'autre : seule la
  // seconde a besoin d'un `role_id`, que ni l'une ni l'autre ne fournit.
  const [assignment, unseeded] = await Promise.all([
    supabase
      .from("admin_user_roles")
      .select("role_id")
      .eq("admin_id", adminId)
      .maybeSingle(),
    unseededPermissions(supabase),
  ]);
  if (assignment.error) {
    return { roleLabel: fallbackLabel, permissions: ALL_ADMIN_PERMISSIONS };
  }

  if (!assignment.data) {
    return { roleLabel: unassignedLabel, permissions: unseeded };
  }
  const [role, links] = await Promise.all([
    supabase.from("admin_roles").select("code, label").eq("id", assignment.data.role_id).maybeSingle(),
    supabase.from("admin_role_permissions").select("permission_id").eq("role_id", assignment.data.role_id),
  ]);
  const permissionIds = (links.data ?? []).map((row) => row.permission_id);
  const permissions = permissionIds.length
    ? await supabase.from("admin_permissions").select("code").in("id", permissionIds)
    : { data: [] };
  const granted = (permissions.data ?? []).map((row) => row.code as AdminPermission);
  return {
    roleLabel: (dict && role.data?.code
      ? dict.roles.names[role.data.code as keyof typeof dict.roles.names]
      : undefined) ?? role.data?.label ?? fallbackLabel,
    permissions: [...new Set([...granted, ...unseeded])],
  };
});

/**
 * Garde d'acces du back-office. A appeler dans **chaque** page admin et
 * **chaque** Server Action : une Server Action est joignable par un POST
 * direct, sans passer par l'UI (cf. avertissement de la doc Next sur
 * `use server`).
 *
 * La verification porte sur `profiles.role = 'admin'`, la meme colonne que
 * lit `public.is_admin()` cote Postgres : meme si ce controle applicatif etait
 * contourne, le RLS refuserait les ecritures.
 *
 * `cache()` (React) : le layout appelle cette fonction, puis chaque page
 * l'appelle de nouveau via `requirePermission()` — sans arguments, donc la
 * deuxieme lecture de session et de profil est un pur doublon a l'interieur
 * de la meme requete. Memoisation par requete, comme pour `getAdminAccess()`
 * ci-dessus.
 */
export const requireAdmin = cache(async function requireAdmin(): Promise<AdminSession> {
  const supabase = await createClient();
  // `getClaims()` et non `getUser()` : le jeton est **verifie en local**
  // contre la cle publique du projet (ES256, JWKS mise en cache dix minutes
  // pour tout le processus), la ou `getUser()` appelle `/auth/v1/user` a
  // chaque rendu. C'est le meme controle cryptographique que fait Postgres
  // ensuite ; ce qu'il ne fait pas, c'est un aller-retour reseau — mesure
  // entre 290 ms et 1 s depuis un poste de developpement, paye deux fois par
  // requete puisque `proxy.ts` interroge deja la session avant le rendu.
  //
  // Rien n'est relache au passage : `profiles` est relu juste en dessous a
  // chaque requete, donc un compte desactive ou supprime est refuse comme
  // avant. Et si le projet signe encore ses jetons avec un secret partage
  // (HS256), `getClaims()` retombe tout seul sur `getUser()`.
  const { data: verified } = await supabase.auth.getClaims();
  const user = verified?.claims
    ? { id: verified.claims.sub, email: verified.claims.email ?? null }
    : null;

  // Redirections volontairement **sans prefixe de langue**. `proxy.ts` resout
  // la langue sur ce saut (cookie, puis `Accept-Language`) et renvoie vers
  // `/ar/connexion` ou `/en/connexion` le cas echeant. C'est aussi la seule
  // forme utilisable ici : `requireAdmin()` est appele depuis des Server
  // Actions, ou `next/root-params` est interdit et ne pourrait donc pas
  // fournir la langue courante.
  if (!user) redirect("/connexion");

  // Chemin rapide : le profil **et** l'acces RBAC en un aller-retour. Les
  // trois refus ci-dessous sont distingues exactement comme par la lecture
  // d'origine — c'est pour cela que `admin_guard()` ne s'ouvre pas sur
  // `is_admin()`, qui les aurait confondus en un seul refus.
  const guard = await loadAdminGuard();
  if (guard) {
    const row = guard.profile;
    if (!row) redirect("/connexion?erreur=compte-introuvable");
    if (row.role !== "admin") redirect("/connexion?erreur=acces-refuse");
    if (!row.is_active) redirect("/connexion?erreur=compte-desactive");
    return {
      userId: row.id,
      email: row.email ?? user.email ?? null,
      fullName: row.full_name,
    };
  }

  const { data: profile, error } = await onceMore(() =>
    supabase
      .from("profiles")
      .select("id, role, email, full_name, is_active")
      .eq("id", user.id)
      .maybeSingle(),
  );

  // ⚠️ Le lien peut tomber **ici** aussi : la garde rapide a pu rendre `null`
  // pour une raison legitime (migration absente) avant que la base cesse de
  // repondre. Une absence de reponse ne devient pas un compte supprime.
  if (error && isTransportFailure(error)) throw databaseUnreachable(error.message);
  // ⚠️ Et le jeton peut etre refuse **ici** aussi, pour la meme raison : la
  // garde rapide a pu rendre `null` legitimement (migration absente) avant
  // que PostgREST n'ecarte le jeton. Un jeton refuse n'est pas un compte
  // supprime, et le dire ainsi envoie l'administrateur chercher une fiche
  // qui existe toujours.
  if (error && isRejectedToken(error)) {
    console.error("profils, jeton refuse:", error.message);
    redirect("/connexion?erreur=session-refusee");
  }

  // Session orpheline (ligne profiles supprimee a la main) : le JWT reste
  // valide cote appareil, il faut donc traiter ce cas explicitement.
  if (error || !profile) redirect("/connexion?erreur=compte-introuvable");
  if (profile.role !== "admin") redirect("/connexion?erreur=acces-refuse");
  if (!profile.is_active) redirect("/connexion?erreur=compte-desactive");

  return {
    userId: profile.id,
    email: profile.email ?? user.email ?? null,
    fullName: profile.full_name,
  };
});

/** Controle fin des droits. Le RLS/RPC reste la source d'autorite. */
export async function requirePermission(permission: AdminPermission): Promise<AdminSession> {
  const admin = await requireAdmin();

  // Chemin rapide, et **pas seulement** pour la vitesse : la garde a deja
  // rendu la liste des droits sur l'aller-retour de `requireAdmin()`, et
  // c'est la meme liste, resolue par la meme fonction (`accessFromRow`), que
  // celle dont `getAdminAccess()` deduit les boutons affiches. Les deux
  // controles ne peuvent donc plus se contredire — le defaut qui avait fait
  // disparaitre « Valider / Publier » d'un Scout Day pendant que le Server
  // Action, lui, aurait accepte l'appel.
  //
  // La regle de repli des permissions non semees est portee par
  // `accessFromRow` : elle les ajoute a la liste. Inutile de la rejouer ici.
  const guard = await loadAdminGuard();
  if (guard?.profile?.id === admin.userId) {
    const { permissions } = await getAdminAccess(admin.userId);
    if (permissions.includes(permission)) return admin;
    redirect(`/admin/acces-refuse?droit=${encodeURIComponent(permission)}`);
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_has_permission", {
    p_permission: permission,
  });

  // Compatibilite avec le schema historique : tant que la migration RBAC
  // n'est pas appliquee, les comptes `profiles.role = admin` gardent l'acces.
  if (error?.code === "PGRST202" || /admin_has_permission/i.test(error?.message ?? "")) {
    return admin;
  }
  if (error || data !== true) {
    // Deuxieme repli, pour la meme raison que le premier : le code applicatif
    // peut connaitre une permission que la base n'a pas encore semee (une
    // migration RBAC posterieure au deploiement). `admin_has_permission`
    // repond alors « faux » pour un code *inconnu*, exactement comme pour un
    // droit refuse — et l'ecran devient inaccessible a tout le monde, super
    // administrateur compris. On distingue les deux cas en regardant si le
    // code existe au referentiel.
    //
    // Ce n'est pas un trou : les gestes que ces permissions gardent
    // (publier un Scout Day, supprimer un contenu signale) sont de toute
    // facon reserves a `is_super_admin()` par Postgres. La permission ne fait
    // que masquer le bouton.
    if (!(await permissionExists(supabase, permission))) return admin;
    // Surtout pas vers `/admin` : cette page exige `dashboard.read`, donc un
    // administrateur sans role RBAC y echouait au meme controle et repartait
    // en boucle. `/admin/acces-refuse` n'exige que `requireAdmin()`.
    redirect(`/admin/acces-refuse?droit=${encodeURIComponent(permission)}`);
  }
  return admin;
}

/** Le code de permission est-il connu du referentiel RBAC ? */
async function permissionExists(
  supabase: Awaited<ReturnType<typeof createClient>>,
  permission: AdminPermission,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("admin_permissions")
    .select("code")
    .eq("code", permission)
    .maybeSingle();
  // Table absente ou illisible : on ne bloque pas sur une incertitude.
  if (error) return false;
  return Boolean(data);
}

/**
 * Le compte courant est-il **super administrateur** ?
 *
 * C'est `public.is_super_admin()` qui repond — la meme fonction que lisent les
 * triggers Postgres (publication d'un Scout Day, confirmation d'un retrait de
 * contenu), et non une lecture des tables RBAC : celles-ci sont fermees au
 * role `authenticated` depuis la migration mobile 0059, et deux facons de
 * repondre a la meme question finissent toujours par diverger.
 *
 * ⚠️ **Ce controle-la n'a pas de filet Postgres derriere lui.** Partout
 * ailleurs, masquer un bouton n'est qu'une courtesy : le trigger ou la policy
 * refuserait de toute facon. Le geste qu'il garde — l'envoi d'un code de
 * reinitialisation, qui passe par la cle `service_role` pour etre dispense du
 * defi anti-robot — court-circuite justement toute arbitrage Postgres. Il est
 * donc **refuse par defaut** des que la reponse n'est pas franchement oui.
 *
 * La seule exception est un projet ou la fonction n'existe pas (migration
 * mobile 0040 non appliquee) : le code applicatif est alors en avance sur la
 * base, exactement comme pour une permission non semee, et tout administrateur
 * passe — ce qui etait de toute facon le comportement de `is_super_admin()`
 * elle-meme avant 0059, ou elle repondait vrai a tout admin.
 */
export const isSuperAdmin = cache(async function isSuperAdmin(): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("is_super_admin");
  if (error) {
    if (isMissingRpc(error)) return true;
    // Un `42501` ici signifie que l'execution a ete revoquee au role
    // `authenticated` : la question devient insoluble depuis une session
    // administrateur, et on refuse plutot que de deviner.
    console.error("is_super_admin:", error.message);
    return false;
  }
  return data === true;
});

/** Trace une action admin dans `admin_audit_log` via le helper SQL dedie. */
export async function logAdminAction(
  action: string,
  targetType: string,
  targetId: string,
  metadata: Record<string, unknown> = {},
) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("log_admin_action", {
    p_action: action,
    p_target_type: targetType,
    p_target_id: targetId,
    p_metadata: metadata,
  });
  if (!error) return;

  // Journal retire (table et RPC supprimees) : on se tait. Les appels sont
  // conserves dans tout le code plutot que retires un a un — le jour ou le
  // journal revient, il se remplit a nouveau sans rien rebrancher.
  const journalAbsent =
    error.code === "PGRST202" ||
    error.code === "42P01" ||
    /log_admin_action|admin_audit_log/i.test(error.message ?? "");
  if (journalAbsent) return;

  // Le journal ne doit jamais faire echouer l'action metier elle-meme.
  console.error("log_admin_action:", error.message);
}
