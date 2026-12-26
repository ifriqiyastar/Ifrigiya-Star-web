/**
 * Le reglage des deux paliers de mise a jour (migration mobile `0149`).
 *
 * ⚠️ POURQUOI CES CONTRATS EXISTENT. C'est le geste le plus lourd du
 * back-office : relever `minimum_version` rend l'application mobile
 * INUTILISABLE pour tout le parc qui est en dessous, et le geste ne se
 * rattrape pas depuis un telephone — le binaire installe lit la base et
 * obeit. Deux defauts suffiraient a mettre tout le monde dehors, et aucun des
 * deux ne se voit a la relecture :
 *
 *   1. comparer les versions comme des CHAINES — « 1.10.0 » < « 1.9.0 » est
 *      vrai en texte, donc un palier bloquant au-dessus de la derniere
 *      version publiee passerait le garde ;
 *   2. ecrire la table directement au lieu de passer par la RPC — `0149` ne
 *      pose AUCUNE policy d'ecriture, et surtout un upsert direct ne poserait
 *      ni `updated_by` ni `updated_at`, c'est-a-dire la trace qui distingue
 *      une decision d'un accident.
 *
 * CE QU'IL NE MESURE PAS : la base. Rien ici ne s'y connecte — la migration
 * est mesuree par `supabase/tests/local/11_app_release_gate.test.sql` du
 * depot mobile.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

/**
 * ⚠️ Le retrait des commentaires exige que le `/*` soit precede d'une espace
 * ou d'une accolade : un `/*` peut vivre dans une CHAINE, et un decoupage
 * naif avalerait alors du vrai code en silence (piege deja paye ici).
 */
const code = (p) =>
  read(p)
    .replace(/(^|[\s{])\/\*[\s\S]*?\*\//g, '$1')
    .replace(/^[ \t]*\/\/.*$/gm, '');

const ACTION = code('lib/actions/app-releases.ts');

test('⚠️⚠️ la comparaison de versions est NUMERIQUE, et elle est EXECUTEE ici', () => {
  // On extrait la vraie fonction du vrai fichier et on la fait tourner :
  // relire « ca a l'air juste » est exactement ce qui laisse passer une
  // comparaison de chaines.
  const body = ACTION.slice(
    ACTION.indexOf('function compareVersions'),
    ACTION.indexOf('export async function setAppRelease'),
  );
  assert.ok(body.includes('compareVersions'), 'compareVersions a disparu du Server Action');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(body.replace(/: (string|number)/g, '').replace(/\): number/g, ')'), sandbox);

  // Le cas qui porte le fichier : en texte, « 1.10.0 » < « 1.9.0 ».
  assert.equal(sandbox.compareVersions('1.9.0', '1.10.0'), -1);
  assert.equal(sandbox.compareVersions('1.10.0', '1.9.0'), 1);
  // Un segment absent vaut zero : « 1.1 » et « 1.1.0 » sont la meme version.
  assert.equal(sandbox.compareVersions('1.1', '1.1.0'), 0);
  assert.equal(sandbox.compareVersions('2.0.0', '1.9.9'), 1);
});

test('⚠️⚠️ un palier bloquant au-dessus de la derniere version est REFUSE, et nomme', () => {
  const guard = ACTION.slice(ACTION.indexOf('export async function setAppRelease'));
  assert.match(guard, /compareVersions\(minimum, latest\) > 0/,
    'le garde « minimum > latest » a disparu : un seul enregistrement fermerait l\'application a tout le monde');
  // ⚠️ Le refus est NOMME. « violation de contrainte » n'apprend rien a
  // quelqu'un qui vient de taper un numero, sur le seul geste de cet ecran
  // qui soit irrattrapable depuis l'application.
  assert.match(guard, /plus personne ne pourrait utiliser l'application/,
    'le refus ne dit plus ce qu\'il evite');
  // Et le repli : meme si le garde sautait, la base refuse (contrainte
  // `chk_app_release_minimum_le_latest`) et son `hint` est traduit.
  assert.match(guard, /hint === "minimum_above_latest"/,
    'le refus de la base n\'est plus traduit : l\'ecran afficherait un message de policy manquante');
});

test('⚠️ l\'ecriture passe par la RPC, jamais par la table', () => {
  const guard = ACTION.slice(ACTION.indexOf('export async function setAppRelease'));
  assert.match(guard, /\.rpc\("admin_set_app_release"/,
    'le Server Action n\'appelle plus admin_set_app_release()');
  // `0149` ne pose AUCUNE policy d'ecriture : un upsert echouerait en 42501,
  // et surtout il ne poserait ni `updated_by` ni `updated_at`.
  assert.doesNotMatch(guard, /from\("app_releases"\)/,
    'le Server Action ecrit la table directement : la trace de QUI a ferme l\'application serait perdue');
  // ⚠️ `events.validate` : la RPC exige `is_super_admin()`. Un bouton visible
  // doit etre un bouton que l'action ET la base acceptent toutes les deux.
  assert.match(guard, /requirePermission\("events\.validate"\)/,
    'la garde de permission ne correspond plus a ce que la RPC exige');
});

test('la forme de version acceptee est celle que la base impose', () => {
  assert.match(ACTION, /\^\[0-9\]\{1,4\}\(\\\.\[0-9\]\{1,4\}\)\{0,3\}\$/,
    'le back-office n\'impose plus la meme forme de version que chk_app_release_version_format');
});

test('l\'ecran degrade proprement quand 0149 n\'est pas appliquee', () => {
  const query = code('lib/queries/app-releases.ts');
  // ⚠️ `42P01` est l'etat NORMAL avant la migration : il ne doit ni lever, ni
  // remplir le journal a chaque rendu, ni emporter le reste de la page.
  assert.match(query, /error\.code !== "42P01"/,
    'la lecture journalise une table absente a chaque rendu');
  assert.match(query, /available: false/,
    'la lecture ne distingue plus « migration absente » de « rien a regler »');

  const page = code('app/[locale]/admin/parametres/page.tsx');
  // ⚠️ TEMOIN : sans formulaire quand le reglage n'existe pas. Un champ dont
  // l'enregistrement echouerait ferait croire a un reglage pose nulle part.
  assert.match(page, /!releases\.available \? \(/,
    'le formulaire s\'affiche meme quand la migration n\'est pas posee');
  // Un formulaire PAR SYSTEME : les deux boutiques ne publient pas en meme
  // temps, et un reglage unique mettrait dehors tout le parc iPhone le jour
  // ou Android passe devant.
  assert.match(page, /releases\.rows\.map/,
    'les deux systemes ne sont plus regles separement');
});
