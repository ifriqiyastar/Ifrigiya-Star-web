/**
 * Le back-office apres la migration mobile `0136` — la piece d'identite d'un
 * joueur est devenue FACULTATIVE, et la verification est devenue un badge.
 *
 * ⚠️ POURQUOI CES CONTRATS EXISTENT. La regression que `0136` provoque ici ne
 * casse rien : elle rend des ecrans VIDES et des compteurs a zero, sans la
 * moindre erreur. `player_profiles.status = 'en_attente_validation'` est
 * devenu un etat que plus aucun joueur n'atteint ; toute requete qui le
 * cherche repond « aucune ligne », ce qui se lit « rien n'attend » au lieu de
 * « cette file n'existe plus ». Aucun type, aucun build, aucun test d'i18n ne
 * peut voir ca.
 *
 * CE QUE CE FICHIER MESURE — sur le vrai source, jamais sur une copie :
 *   1. que la file « joueurs » a disparu de la cloche et du rail ;
 *   2. que l'ecran des comptes joueurs ne s'ouvre plus sur un etat mort, et
 *      que l'export CSV s'ouvre sur le MEME (un export qui ne montre pas ce
 *      que montre l'ecran est le piege que cette route documente) ;
 *   3. que la lecture de `identity_verified` degrade en `42703` plutot que de
 *      faire perdre la liste entiere la ou `0136` n'est pas appliquee ;
 *   4. que `setIdentityStatus` n'ecrit TOUJOURS que `identity_verifications` —
 *      c'est le trigger qui pose la coche, et deux ecritures divergeraient.
 *
 * CE QU'IL NE MESURE PAS : la base. `0136` n'est pas appliquee au 2026-12-14,
 * et rien ici ne s'y connecte.
 *
 * MUTATIONS QUI LE FONT TOMBER — toutes verifiees :
 *   * remettre la file `players` dans `QUEUES` ;
 *   * rendre sa pastille a l'entree « joueurs » du rail ;
 *   * retirer le repli `PLAYER_DEFAULT_STATUS` de l'ecran ou de l'export ;
 *   * demander `identity_verified` sans le repli `42703` ;
 *   * ecrire `player_profiles` depuis `setIdentityStatus`.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

/**
 * ⚠️ Le retrait des commentaires exige que le `/*` soit precede d'une espace
 * ou d'une accolade. Un `/*` peut vivre dans une CHAINE — « image/* » dans un
 * selecteur de fichiers, une classe Tailwind — et un decoupage naif part alors
 * de la jusqu'au `*​/` suivant, avalant du vrai code en silence. Le controle
 * passe alors sur du vide et ne detecte plus rien.
 */
const code = (p) =>
  read(p)
    .replace(/(^|[\s{])\/\*[\s\S]*?\*\//g, '$1')
    .replace(/^[ \t]*\/\/.*$/gm, '');

test("les files de COMPTES ont disparu de la cloche, les files de PIECES restent", () => {
  const src = code('lib/queries/admin-queue.ts');

  // Mobile `0136` cote joueur, `0137` cote professionnel : ni l'un ni l'autre
  // n'attend plus de validation pour entrer.
  assert.doesNotMatch(src, /key:\s*"players"/,
    'la file « players » est revenue dans QUEUES : elle comptera zero pour toujours');
  assert.doesNotMatch(src, /key:\s*"professionals"/,
    'la file « professionals » est revenue dans QUEUES : meme defaut');
  assert.doesNotMatch(src, /from\("player_profiles"\)[\s\S]{0,120}en_attente_validation/,
    'admin-queue compte encore les joueurs « en attente de validation »');
  assert.doesNotMatch(src, /from\("professional_profiles"\)[\s\S]{0,120}en_attente_validation/,
    'admin-queue compte encore les professionnels « en attente de validation »');

  // ⚠️ TEMOIN POSITIF, et il porte double. Sans lui, un fichier vide passerait
  // les quatre controles ci-dessus. Et surtout : ce sont les deux files qui
  // attendent VRAIMENT une decision depuis que les comptes n'attendent plus —
  // les justificatifs professionnels et les pieces d'identite. Les perdre
  // viderait le back-office de son travail reel.
  for (const key of ['documents', 'identity']) {
    assert.match(src, new RegExp(`key:\\s*"${key}"`),
      `la file « ${key} » a disparu : c'est pourtant elle qui attend une decision`);
  }
});

test("le rail ne pose plus de pastille sur les comptes", () => {
  const nav = code('components/admin/nav-items.ts');

  assert.match(nav, /"\/admin\/validations\/joueurs",\s*key:\s*"validationsPlayers",\s*badge:\s*undefined/,
    'l\'entree « joueurs » du rail porte de nouveau une pastille');
  assert.match(nav, /"\/admin\/validations\/professionnels",\s*key:\s*"validationsPros",\s*badge:\s*undefined/,
    'l\'entree « professionnels » du rail porte de nouveau une pastille');
  assert.doesNotMatch(nav, /\|\s*"joueurs"/,
    '« joueurs » est revenu dans NavBadgeKey');
  assert.doesNotMatch(nav, /\|\s*"professionnels"/,
    '« professionnels » est revenu dans NavBadgeKey');

  // Temoin positif : les deux sous-entrees de PIECES gardent la leur.
  assert.match(nav, /badge:\s*"identite"/,
    'la pastille des pieces d\'identite a disparu — c\'est pourtant une des deux files qui comptent');
  assert.match(nav, /badge:\s*"justificatifs"/,
    'la pastille des justificatifs a disparu — idem');
});

test("l'ecran des joueurs et son export s'ouvrent sur le MEME etat vivant", () => {
  const shared = code('lib/queries/validations-shared.ts');
  assert.match(shared, /export const PLAYER_DEFAULT_STATUS = "valide"/,
    'le repli de la file joueurs n\'est plus « valide »');

  // ⚠️ Le professionnel, lui, attend TOUJOURS : son repli ne doit pas bouger.
  assert.match(shared, /profile:\s*"en_attente_validation"/,
    'le repli des profils a change : le parcours professionnel attend toujours sa validation');

  // ⚠️ CHERCHER L'USAGE, PAS LE NOM. Une premiere version se contentait de
  // `/PLAYER_DEFAULT_STATUS/` sur le fichier entier : la ligne d'`import`
  // suffisait a la satisfaire, et retirer le repli de l'export passait
  // inapercu. Mesure par mutation, pas supposee.
  assert.match(
    code('app/[locale]/admin/validations/joueurs/page.tsx'),
    /validationStatus\([\s\S]{0,160}PLAYER_DEFAULT_STATUS,?\s*\)/,
    "l'ecran des joueurs ne passe plus le repli a validationStatus()",
  );
  assert.match(
    code('app/[locale]/admin/validations/export/route.ts'),
    /fallback:\s*PLAYER_DEFAULT_STATUS/,
    "l'export CSV n'a plus de repli : demande sans `etat`, il rendra un fichier vide "
      + "pendant que l'ecran affiche des comptes",
  );
  assert.match(
    code('app/[locale]/admin/validations/export/route.ts'),
    /"fallback" in queue \? queue\.fallback : undefined/,
    "le repli declare n'est plus transmis a validationStatus() : il ne sert a rien",
  );
});

test("`identity_verified` se lit avec un filet, pas en risquant la liste entiere", () => {
  const page = code('app/[locale]/admin/validations/joueurs/page.tsx');

  assert.match(page, /identity_verified/,
    'la colonne de la coche n\'est plus demandee');
  assert.match(page, /42703/,
    'la colonne est demandee SANS repli : la ou 0136 n\'est pas appliquee, tout l\'ecran repond 42703');

  // Temoin de portee : le repli doit encadrer la requete de la LISTE, pas une
  // requete annexe. Si ce repere disparait, le controle ci-dessus ne prouve
  // plus rien sur la bonne requete.
  assert.match(page, /buildQuery\(PLAYER_COLUMNS\)/,
    'temoin : la requete de repli sur les colonnes sans 0136 a disparu');
});

test("valider une piece d'identite n'ecrit QUE identity_verifications", () => {
  const src = code('lib/actions/users.ts');
  const start = src.indexOf('export async function setIdentityStatus');
  assert.ok(start > 0, 'setIdentityStatus introuvable');
  const body = src.slice(start, src.indexOf('export async function', start + 10));

  assert.match(body, /from\("identity_verifications"\)/,
    'setIdentityStatus n\'ecrit plus la table du document');
  // ⚠️ C'est le trigger `trg_sync_identity_verified` qui pose la coche. Une
  // ecriture d'ici divergerait des la premiere piece refusee apres une piece
  // acceptee — le trigger recalcule, un `update` a plat non.
  assert.doesNotMatch(body, /from\("player_profiles"\)/,
    'setIdentityStatus ecrit player_profiles : la coche doit venir du trigger, pas d\'ici');
});

/* ──────────────────────────────────────────────────────────────────────────
 * Le volet PROFESSIONNEL (migration mobile `0137`)
 *
 * ⚠️⚠️ MEME MECANIQUE, ENJEU DIFFERENT. Cote joueur, `status` gouverne une
 * visibilite : ouvrir la porte ne donne de pouvoir a personne. Cote
 * professionnel, il gouverne un ACCES — la base joueurs entiere, via
 * `is_validated_professional()` (mobile 0058). L'inscription l'ouvre
 * desormais seule, et il ne reste a l'administration que « refuser » et
 * « suspendre ». Ces deux gestes vivent sur l'ecran des comptes
 * professionnels : le vider de son sens, c'est desarmer le back-office.
 * ────────────────────────────────────────────────────────────────────────── */

test("l'ecran des comptes professionnels et son export s'ouvrent sur le MEME etat vivant", () => {
  const shared = code('lib/queries/validations-shared.ts');
  assert.match(shared, /export const PRO_DEFAULT_STATUS = "valide"/,
    'le repli de la file professionnels n\'est plus « valide »');

  assert.match(
    code('app/[locale]/admin/validations/professionnels/page.tsx'),
    /validationStatus\([\s\S]{0,160}PRO_DEFAULT_STATUS,?\s*\)/,
    "l'ecran des professionnels ne passe plus le repli a validationStatus()",
  );
  assert.match(
    code('app/[locale]/admin/validations/export/route.ts'),
    /fallback:\s*PRO_DEFAULT_STATUS/,
    "l'export des comptes professionnels n'a plus de repli : il rendrait un fichier vide",
  );
});

test("`documents_verified` se lit avec un filet, pas en risquant la liste entiere", () => {
  const page = code('app/[locale]/admin/validations/professionnels/page.tsx');

  assert.match(page, /documents_verified/,
    'la colonne de la coche professionnelle n\'est plus demandee');
  assert.match(page, /42703/,
    'la colonne est demandee SANS repli : la ou 0137 n\'est pas appliquee, tout l\'ecran repond 42703');
  assert.match(page, /buildQuery\(PRO_COLUMNS\)/,
    'temoin : la requete de repli sur les colonnes sans 0137 a disparu');
});

test("accepter un justificatif n'ecrit QUE professional_documents", () => {
  const src = code('lib/actions/users.ts');
  const start = src.indexOf('export async function setDocumentStatus');
  assert.ok(start > 0, 'setDocumentStatus introuvable');
  const body = src.slice(start, src.indexOf('export async function', start + 10));

  assert.match(body, /from\("professional_documents"\)/,
    'setDocumentStatus n\'ecrit plus la table des justificatifs');
  // ⚠️ C'est le trigger `trg_sync_documents_verified` qui pose la coche : il
  // RECALCULE depuis toutes les pieces du compte, un `update` a plat
  // divergerait des le premier refus suivant une acceptation.
  assert.doesNotMatch(body, /from\("professional_profiles"\)/,
    'setDocumentStatus ecrit professional_profiles : la coche doit venir du trigger');
});

test("le back-office dit à l'administrateur ce qu'un compte non vérifié peut DÉJÀ faire", () => {
  // ⚠️ L'ancienne phrase — « Valider ce compte lui ouvre la base joueurs sans
  // qu'aucune piece n'ait ete produite » — decrivait un geste a retenir. Il
  // n'y a plus de geste : l'acces est deja donne. Laisser cette phrase ferait
  // croire a un administrateur qu'il garde une main qu'il n'a plus.
  const fr = require('../messages/admin/fr.json').screens;
  assert.ok(
    !("Aucun justificatif depose. Valider ce compte lui ouvre la base joueurs sans qu'aucune piece n'ait ete produite." in fr),
    'le back-office affirme encore que VALIDER ouvre la base joueurs : depuis 0137 elle est deja ouverte',
  );
  const now = Object.keys(fr).find((k) => k.startsWith('Aucun justificatif depose.'));
  assert.ok(now && /deja a la base joueurs/.test(now),
    'la phrase de remplacement ne dit pas que le compte accede DEJA a la base joueurs');
});
