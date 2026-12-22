import {
  BadgeCheckIcon,
  BriefcaseIcon,
  CalendarDaysIcon,
  BellIcon,
  ClipboardCheckIcon,
  CreditCardIcon,
  ReceiptTextIcon,
  RssIcon,
  FileTextIcon,
  FlagIcon,
  GavelIcon,
  IdCardIcon,
  MailQuestionMarkIcon,
  ImagesIcon,
  LayoutDashboardIcon,
  MailIcon,
  MessageSquareIcon,
  NewspaperIcon,
  SendIcon,
  ShieldCheckIcon,
  SquarePenIcon,
  UsersIcon,
  WalletIcon,
} from "lucide-react";
import type { AdminPermission } from "@/lib/auth";
import type { AdminDictionary } from "@/lib/i18n/admin-shared";

/**
 * Les sections du back-office, dans l'ordre du cahier des charges §12.
 *
 * L'intitule n'est plus ecrit ici mais designe par `key` : le rail est un
 * composant client, il lit le dictionnaire du back-office
 * (`useAdminI18n()`), et le type ci-dessous force chaque `key` a exister
 * dans `nav.items` — ajouter une section sans son libelle casse le build.
 * `badge` designe le compteur passe par le layout (files d'attente).
 *
 * Chaque entree porte la permission qui la revele : le rail ne montre que les
 * sections que la session peut ouvrir.
 */
export const NAV_ITEMS = [
  {
    href: "/admin",
    icon: LayoutDashboardIcon,
    key: "dashboard",
    badge: null,
    permission: "dashboard.read" as AdminPermission,
    section: "pilotage",
  },
  {
    href: "/admin/validations",
    key: "validations",
    icon: ShieldCheckIcon,
    badge: "validations" as const,
    permission: "verifications.review" as AdminPermission,
    section: "operations",
    /**
     * Quatre files, quatre routes, donc quatre entrees — meme traitement que
     * la moderation. Le compteur reste sur le parent : `fetchAdminQueue()`
     * compte les quatre files ensemble sous `validations`, et les repartir
     * demanderait un compteur par file dans `NavBadges`.
     */
    children: [
      // ⚠️ `badge: undefined` et non la cle retiree : depuis `0136`, les comptes
      // joueurs ne sont plus une file d'attente — aucun d'eux ne demande de
      // decision pour entrer dans l'application. La propriete reste DECLAREE
      // pour que l'union garde sa forme et que `app-sidebar` continue de lire
      // `child.badge` sans distinguer les cas.
      { href: "/admin/validations/joueurs", key: "validationsPlayers", badge: undefined, icon: BadgeCheckIcon },
      // ⚠️ Sans pastille depuis `0137`, meme raison que « joueurs » : un
      // professionnel n'attend plus de validation pour entrer.
      { href: "/admin/validations/professionnels", key: "validationsPros", badge: undefined, icon: BriefcaseIcon },
      { href: "/admin/validations/justificatifs", key: "validationsDocuments", badge: "justificatifs" as const, icon: FileTextIcon },
      { href: "/admin/validations/identite", key: "validationsIdentity", badge: "identite" as const, icon: IdCardIcon },
      /*
       * ⚠️ « Demandes de contact » N'EST PAS ICI, et c'est delibere. Elle a
       * vecu une heure comme cinquieme enfant de ce groupe : invisible.
       * Un groupe ne se deplie que si la route courante commence par son
       * `href` (`nav-main.tsx`), donc la file ne se montrait qu'a qui etait
       * DEJA dans « Validations » — c'est-a-dire a personne, puisque c'est
       * justement le rail qui doit y mener. Elle est passee au premier
       * niveau, juste en dessous. Ne pas la redescendre ici.
       */
    ],
  },
  {
    /*
     * §12 / migration mobile `0140` — LES DEMANDES DE CONTACT.
     *
     * ⚠️⚠️ AU PREMIER NIVEAU, ET C'EST LA SEULE FILE DE VALIDATION QUI Y
     * SOIT. La raison n'est pas l'importance ressentie : c'est la seule file
     * du back-office qui **bloque quelqu'un**. Un justificatif non examine ne
     * gene personne — le compte est actif depuis `0137`. Ici, tant que la
     * demande dort, deux personnes ne peuvent pas se parler, et le recruteur
     * a paye son abonnement pour cela. Une file qui attend derriere un
     * groupe replie se paie en support, pas en retard.
     */
    href: "/admin/validations/contacts",
    key: "contactRequests",
    icon: MailQuestionMarkIcon,
    badge: "contacts" as const,
    permission: "verifications.review" as AdminPermission,
    section: "operations",
  },
  {
    href: "/admin/utilisateurs",
    key: "users",
    icon: UsersIcon,
    badge: null,
    permission: "users.read" as AdminPermission,
    section: "operations",
  },
  {
    href: "/admin/moderation",
    key: "moderation",
    icon: FlagIcon,
    badge: "moderation" as const,
    permission: "moderation.manage" as AdminPermission,
    section: "operations",
    /**
     * LES QUATRE ECRANS DE MODERATION SONT QUATRE ROUTES, DONC QUATRE ENTREES.
     *
     * Ils vivaient derriere `?vue=` dans une page unique : le rail montrait une
     * seule ligne, « Moderation », et les trois autres ecrans n'existaient que
     * pour qui savait qu'il fallait cliquer un onglet. Le groupe se deplie et
     * se replie — replie, il reste une ligne, et son compteur continue de dire
     * ce qui attend.
     *
     * ⚠️ **Trois des quatre portent un compteur, et chacun est celui de son
     * propre ecran.** Il n'y en avait qu'un, sur « Signalements », et il
     * additionnait les quatre files : une publication en attente de
     * validation s'ajoutait au chiffre de « Signalements », ou elle ne
     * s'instruit pas. La regle est celle du rail entier — une pastille
     * compte ce qui attend **sur la ligne qu'elle designe**. « Medias
     * joueurs » n'en a pas parce que `fetchAdminQueue()` ne compte aucune
     * file pour lui ; en inventer une voudrait dire ajouter ses tables a
     * `QUEUE_TABLES` **et** a la publication temps reel, sans quoi le chiffre
     * serait en retard sans que rien ne le dise.
     */
    /**
     * ⚠️ L'enfant « Signalements » porte `GavelIcon`, pas `FlagIcon` : le
     * drapeau est deja celui du parent, et deux icones identiques l'une
     * au-dessus de l'autre se lisent comme un defaut d'affichage. C'est aussi
     * l'icone que l'ecran lui-meme emploie, donc le rail et la page
     * s'accordent.
     */
    children: [
      { href: "/admin/moderation/signalements", key: "moderationReports", badge: "signalements" as const, icon: GavelIcon },
      { href: "/admin/moderation/publications", key: "moderationPosts", badge: "publications" as const, icon: SquarePenIcon },
      { href: "/admin/moderation/commentaires", key: "moderationComments", badge: "commentaires" as const, icon: MessageSquareIcon },
      { href: "/admin/moderation/medias", key: "moderationMedia", badge: null, icon: ImagesIcon },
    ],
  },
  {
    href: "/admin/scout-days",
    key: "scoutDays",
    icon: CalendarDaysIcon,
    badge: "scoutDays" as const,
    permission: "events.manage" as AdminPermission,
    section: "operations",
  },
  {
    href: "/admin/evaluations",
    key: "evaluations",
    icon: ClipboardCheckIcon,
    badge: null,
    permission: "evaluations.manage" as AdminPermission,
    section: "operations",
  },
  {
    href: "/admin/notifications",
    key: "notifications",
    icon: BellIcon,
    badge: null,
    permission: "notifications.manage" as AdminPermission,
    section: "communication",
    /**
     * L'habillage des courriels est une page a part, et il lui faut une
     * entree : c'est exactement le defaut qu'on a corrige sur la moderation
     * et les validations — un ecran qui n'existe que pour qui sait qu'il
     * existe. Pas de compteur ici, aucune des deux pages n'est une file.
     */
    children: [
      { href: "/admin/notifications", key: "notificationsSend", badge: null, icon: SendIcon },
      { href: "/admin/notifications/modele", key: "notificationsTemplate", badge: null, icon: MailIcon },
    ],
  },
  {
    /*
     * §9 / migration mobile `0144` — ECRIRE LE FIL D'ACTUALITE.
     *
     * ⚠️ DANS « Communication », PAS SOUS « Moderation », et la distinction
     * vaut d'etre tenue : « Moderation › Publications » INSTRUIT ce que le
     * fil contient deja (signalements, retraits) ; cet ecran-ci l'ECRIT.
     * Depuis `0144`, c'est meme le seul endroit d'ou une publication peut
     * naitre — ni joueur ni professionnel ne publie plus depuis l'app. Le
     * ranger sous la moderation aurait fait chercher la redaction dans la
     * section de la police.
     *
     * Pas de pastille : ce n'est pas une file d'attente, rien n'y attend de
     * decision.
     */
    href: "/admin/fil",
    key: "feed",
    icon: RssIcon,
    badge: null,
    permission: "content.validate" as AdminPermission,
    section: "communication",
  },
  {
    href: "/admin/blog",
    key: "blog",
    icon: NewspaperIcon,
    badge: null,
    permission: "blog.manage" as AdminPermission,
    section: "communication",
  },
  {
    href: "/admin/finances",
    key: "finances",
    icon: WalletIcon,
    badge: "finances" as const,
    permission: "finance.manage" as AdminPermission,
    section: "pilotage",
    /**
     * Deux vues, deux routes, donc deux entrees — meme traitement que la
     * moderation et les validations.
     *
     * ⚠️ IL Y AVAIT « aucun compteur : un paiement en attente est un etat, pas
     * un dossier qui reclame une decision ». Demande client (oct. 2026) :
     * prevenir le super administrateur quand quelqu'un veut payer. C'est
     * l'inscription a un evenement payant **sans aucun paiement saisi** qui a
     * tranche — elle n'a pas de ligne dans la table des paiements, donc elle
     * n'etait visible nulle part, et le releve s'annoncait a jour alors qu'il
     * restait de l'argent a encaisser. Celle-la est bien un dossier : elle
     * attend que quelqu'un enregistre l'encaissement. Et le paiement en
     * attente l'est aussi, en fin de compte — l'ecran lui propose « activer
     * manuellement », « marquer reussi » et « echoue ».
     */
    children: [
      { href: "/admin/finances/paiements", key: "financesPayments", badge: "paiements" as const, icon: ReceiptTextIcon },
      { href: "/admin/finances/abonnements", key: "financesSubscriptions", badge: null, icon: CreditCardIcon },
    ],
  },
] as const;

type NavItem = (typeof NAV_ITEMS)[number];
export type NavKey = NavItem["key"];

/** Les entrees d'un groupe depliable. */
type NavParent = Extract<NavItem, { children: readonly unknown[] }>;
export type NavChildKey = NavParent["children"][number]["key"];

/**
 * Le libelle d'une section, resolu dans la langue du back-office.
 *
 * Le type force chaque `key` — parent comme enfant — a exister dans
 * `nav.items` : ajouter une entree sans son libelle casse le build.
 */
export const navLabel = (dict: AdminDictionary, key: NavKey | NavChildKey) =>
  dict.nav.items[key];

/**
 * Toutes les entrees du rail a plat, parents et enfants confondus. Sert la
 * resolution de titre ci-dessous ; l'ordre est celui de `NAV_ITEMS`, donc un
 * parent precede toujours ses enfants a longueur de chemin egale.
 */
type FlatNavEntry = { href: string; key: NavKey | NavChildKey };

// Le type de retour est annote sur la lambda, pas seulement sur la constante :
// `NAV_ITEMS` est `as const`, donc chaque branche du ternaire s'infere avec ses
// propres `href` litteraux et les deux refusent de s'unifier.
const FLAT_NAV: FlatNavEntry[] = NAV_ITEMS.flatMap((item): FlatNavEntry[] =>
  "children" in item
    ? [
        { href: item.href, key: item.key },
        ...item.children.map((child): FlatNavEntry => ({ href: child.href, key: child.key })),
      ]
    : [{ href: item.href, key: item.key }],
);

/**
 * L'intitule de la section qui couvre ce chemin, dans la langue du
 * back-office. `route` doit deja etre prive de son prefixe de langue
 * (`stripLocale()`).
 *
 * ⚠️ Le bandeau mobile tirait son titre du **dernier segment de l'URL**, et
 * les routes du back-office sont ecrites en francais : sur
 * `/en/admin/utilisateurs` il affichait « utilisateurs », et « scout days »
 * la ou le rail, lui, disait « Scout Days ». Le titre de l'ecran etait donc
 * le seul endroit du back-office qui ne se traduisait pas — et il n'est
 * visible que sous `lg`, c'est-a-dire uniquement sur telephone et tablette.
 *
 * Correspondance par prefixe **le plus long** : `/admin/moderation/medias`
 * doit repondre « Medias » et non « Moderation », et `/admin` ne doit pas
 * capter tous les autres ecrans.
 */
export function navTitle(dict: AdminDictionary, route: string): string | null {
  const match = FLAT_NAV
    .filter((entry) => route === entry.href || route.startsWith(`${entry.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0];
  return match ? navLabel(dict, match.key) : null;
}

/**
 * La premiere section que ces permissions ouvrent, dans l'ordre ci-dessus —
 * utilisee pour rediriger un compte sans `dashboard.read` (un editeur, par
 * exemple) vers sa vraie page d'accueil plutot que vers `/admin`, qui lui
 * refuserait l'acces.
 */
export function firstAccessiblePath(permissions: AdminPermission[]): string {
  return NAV_ITEMS.find((item) => permissions.includes(item.permission))?.href ?? "/admin/acces-refuse";
}

/** Les compteurs que le layout passe au rail. */
export type NavBadgeKey =
  | "validations"
  | "justificatifs"
  | "identite"
  | "contacts"
  | "moderation"
  | "signalements"
  | "publications"
  | "commentaires"
  | "scoutDays"
  | "finances"
  | "paiements";

export type NavBadges = Record<NavBadgeKey, number>;

/**
 * Les files dont le rouge est reserve : un element non traite y reste visible
 * du public. Toute la moderation en releve, groupe et sous-entrees — le ton se
 * deduisait de la seule cle `signalements`, ce qui aurait rendu en lime les
 * deux compteurs ajoutes a cote d'elle.
 */
export const DANGER_BADGES: readonly NavBadgeKey[] = [
  "moderation",
  "signalements",
  "publications",
  "commentaires",
];
