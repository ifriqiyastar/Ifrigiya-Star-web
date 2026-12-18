/**
 * `lib/rate-limit.ts` — le plafond par adresse du formulaire public.
 *
 * On transpile le vrai module et on l'execute, avec l'horloge injectee : un
 * test qui attendrait quinze minutes ne serait pas un test.
 *
 * CE QUE CE FICHIER GARDE, et la cassure deliberee qui le fait echouer :
 *
 *  1. compter sans filtrer les horodatages hors fenetre → « la fenetre
 *     glisse » casse : un visiteur refuse le resterait pour toujours ;
 *  2. comparer avec `>` au lieu de `>=` → « le plafond est atteint, pas
 *     depasse » casse, et c'est un envoi de plus que le plafond annonce ;
 *  3. ne pas enregistrer le passage autorise → « chaque passage compte »
 *     casse : le plafond ne serait jamais atteint ;
 *  4. partager le compteur entre les cles → « deux adresses ne se gênent
 *     pas » casse, et un seul robot fermerait le formulaire a tout le monde.
 *
 * CE QU'IL NE COUVRE PAS : que l'adresse lue dans `x-forwarded-for` soit la
 * bonne (elle est declarative, cf. `lib/actions/contact.ts`), ni le partage
 * entre plusieurs instances de serveur — il n'y en a pas, et le module le
 * dit.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'lib/rate-limit.ts'), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const sandbox = { module: { exports: {} }, exports: {}, Map, Math, Date };
  sandbox.module.exports = sandbox.exports;
  vm.runInNewContext(js, sandbox);
  return sandbox.module.exports;
}

const RULE = { limit: 3, windowMs: 1000 };

test('chaque passage compte, et le plafond est atteint — pas depasse', () => {
  const { rateLimit } = load();
  assert.equal(rateLimit('a', RULE, 0).allowed, true);
  assert.equal(rateLimit('a', RULE, 1).allowed, true);
  assert.equal(rateLimit('a', RULE, 2).allowed, true);
  assert.equal(rateLimit('a', RULE, 3).allowed, false, 'le quatrieme passe le plafond');
});

test('la fenetre glisse : un passage ancien ne compte plus', () => {
  const { rateLimit } = load();
  for (const now of [0, 1, 2]) rateLimit('b', RULE, now);
  assert.equal(rateLimit('b', RULE, 500).allowed, false);
  // 1001 ms plus tard, les trois premiers sont sortis de la fenetre.
  assert.equal(rateLimit('b', RULE, 1001).allowed, true);
});

test('le refus dit dans combien de temps reessayer', () => {
  const { rateLimit } = load();
  for (const now of [0, 10, 20]) rateLimit('c', RULE, now);
  const verdict = rateLimit('c', RULE, 100);
  assert.equal(verdict.allowed, false);
  // Le plus ancien date de 0, la fenetre dure 1000 : il reste 900 ms.
  assert.equal(verdict.retryAfterMs, 900);
});

test('deux adresses ne se genent pas', () => {
  const { rateLimit } = load();
  for (const now of [0, 1, 2]) rateLimit('x', RULE, now);
  assert.equal(rateLimit('x', RULE, 3).allowed, false);
  assert.equal(rateLimit('y', RULE, 3).allowed, true, 'une autre adresse garde son propre compte');
});

test('un refus ne consomme pas un passage de plus', () => {
  const { rateLimit } = load();
  for (const now of [0, 1, 2]) rateLimit('z', RULE, now);
  rateLimit('z', RULE, 3); // refuse
  // Le refus n'a rien ajoute : a 1001 ms, seuls les trois premiers ont expire.
  assert.equal(rateLimit('z', RULE, 1001).allowed, true);
});
