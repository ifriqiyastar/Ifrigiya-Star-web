/**
 * `lib/queries/payments.ts` — les filtres du releve des paiements, **partages
 * par l'ecran `/admin/finances/paiements` et sa route d'export**.
 *
 * Le defaut repare : la route d'export ne lisait aucun parametre d'URL. On
 * filtrait « en attente », on exportait, et le fichier portait la table
 * entiere — tout en invitant, en derniere ligne, a « affiner les filtres de
 * l'ecran » pour obtenir le reste. On transpile le vrai module et on
 * l'execute ; `./profiles` est remplace par un bouchon (il ouvrirait un client
 * Supabase), `./search-term` est le vrai, pour que l'echappement mesure
 * quelque chose.
 *
 * CE QUE CE FICHIER GARDE, et la cassure deliberee qui le fait echouer :
 *
 *  1. faire lire `page` ou `mois` a `paymentFilters()` → « seuls les quatre
 *     filtres de la liste » casse : l'export repartirait a la page 1 d'un
 *     fichier qui n'a pas de page, et les mois des cartes de revenus
 *     filtreraient une liste qu'ils ne gouvernent pas ;
 *  2. echanger les colonnes de `statut`, `type` ou `moyen` → « chaque filtre
 *     sur sa colonne » casse ;
 *  3. retirer le repli `NO_PROFILE` quand aucun compte ne correspond → « une
 *     recherche sans resultat ne rend pas tout » casse : `in.()` est refuse
 *     par PostgREST, la clause saute, et le fichier redevient la table
 *     entiere — exactement le bug repare ;
 *  4. ne plus poser la clause `or` dans `applyPaymentFilters()` → « la
 *     recherche est posee » casse ;
 *  5. rendre `paymentFilterClauses()` directement la requete depuis une
 *     fonction `async` → le constructeur PostgREST etant un « thenable », le
 *     `return` l'adopterait et declencherait la lecture ; « les clauses ne
 *     touchent pas la base » casse ;
 *  6. revenir a un `GET()` sans `NextRequest` dans la route d'export, ou a un
 *     lien d'export nu dans la page → « l'ecran et son export passent par le
 *     meme module » casse.
 *
 * CE QU'IL NE COUVRE PAS : que PostgREST interprete bien la clause emise (cela
 * se verifie contre le projet, cf. `search-term.ts`), ni la valeur litterale
 * de `NO_PROFILE`, fournie ici par le bouchon — c'est le repli qui est garde,
 * pas la constante.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const SENTINEL = 'aucun-compte';

function transpile(file) {
  return ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

function run(file, requires) {
  // Le bac a sable n'herite pas des globales de Node : `URLSearchParams` est
  // une API web, le module s'en sert pour batir la question de l'export.
  const sandbox = {
    module: { exports: {} },
    exports: {},
    require: (name) => requires[name],
    URLSearchParams,
  };
  sandbox.module.exports = sandbox.exports;
  vm.runInNewContext(transpile(file), sandbox);
  return sandbox.module.exports;
}

/** Le module, avec les comptes que la recherche est censee ramener. */
function load(matchedIds = []) {
  const searched = [];
  const loaded = run('lib/queries/payments.ts', {
    './search-term': run('lib/queries/search-term.ts', {}),
    './profiles': {
      NO_PROFILE: SENTINEL,
      searchProfileIds: async (term) => {
        searched.push(term);
        return matchedIds;
      },
    },
  });
  return { ...loaded, searched };
}

/** Une requete PostgREST factice : elle note ce qu'on lui pose. */
function fakeQuery() {
  const calls = [];
  const query = {
    calls,
    eq(column, value) {
      calls.push(['eq', column, value]);
      return query;
    },
    or(filters) {
      calls.push(['or', filters]);
      return query;
    },
  };
  return query;
}

test('seuls les quatre filtres de la liste sont repris', () => {
  const { paymentFilters } = load();
  const url = new URLSearchParams({
    q: '  Yassine  ',
    statut: 'en_attente',
    type: 'abonnement',
    moyen: 'carte',
    page: '3',
    mois: '2026-12',
    'mois-abonnements': '2026-11',
  });
  assert.deepEqual(paymentFilters((key) => url.get(key)), {
    q: 'Yassine',
    statut: 'en_attente',
    type: 'abonnement',
    moyen: 'carte',
  });
});

test('un filtre vide ou absent ne devient pas une clause', async () => {
  const { paymentFilters, paymentFilterClauses, paymentExportQuery } = load();
  const filters = paymentFilters((key) => ({ q: '   ', statut: '' })[key]);
  assert.deepEqual(filters, { q: undefined, statut: undefined, type: undefined, moyen: undefined });
  assert.deepEqual(await paymentFilterClauses(filters), { eq: [], or: null });
  assert.equal(paymentExportQuery(filters).size, 0);
});

test('chaque filtre part sur sa colonne', async () => {
  const { paymentFilterClauses } = load();
  const clauses = await paymentFilterClauses({
    statut: 'reussi',
    type: 'scout_day',
    moyen: 'especes',
  });
  assert.deepEqual(clauses.eq, [
    ['status', 'reussi'],
    ['payment_type', 'scout_day'],
    ['method', 'especes'],
  ]);
  assert.equal(clauses.or, null);
});

test('la recherche vise la reference du prestataire ET les comptes trouves', async () => {
  const payments = load(['11111111-1111-1111-1111-111111111111']);
  const clauses = await payments.paymentFilterClauses({ q: 'test_blog' });
  assert.deepEqual(payments.searched, ['test_blog']);
  // `_` est un joker d'`ilike` : il doit ressortir echappe, et l'echappement
  // du `\` doit survivre a la sortie des guillemets (cf. search-term.test.cjs).
  assert.ok(clauses.or.includes('provider_reference.ilike.'));
  assert.ok(clauses.or.includes('test\\\\_blog'), clauses.or);
  assert.ok(clauses.or.includes('profile_id.in.(11111111-1111-1111-1111-111111111111)'));
});

test('une recherche sans resultat ne rend pas tout', async () => {
  const payments = load([]);
  const clauses = await payments.paymentFilterClauses({ q: 'inconnu' });
  assert.ok(clauses.or.includes(`profile_id.in.(${SENTINEL})`), clauses.or);
});

test('les clauses ne touchent pas la base : elles sont posees ensuite', async () => {
  const { paymentFilterClauses, applyPaymentFilters } = load(['22222222-2222-2222-2222-222222222222']);
  const clauses = await paymentFilterClauses({ q: 'Yassine', statut: 'en_attente' });
  const query = fakeQuery();
  // Rien n'a ete pose tant qu'`applyPaymentFilters` n'est pas appele, et la
  // fonction rend la requete — jamais sa reponse.
  assert.deepEqual(query.calls, []);
  assert.equal(applyPaymentFilters(query, clauses), query);
  assert.deepEqual(query.calls[0], ['eq', 'status', 'en_attente']);
  assert.equal(query.calls[1][0], 'or');
  assert.equal(query.calls.length, 2);
});

test("l'export reprend les filtres, sans la pagination", () => {
  const { paymentExportQuery } = load();
  const query = paymentExportQuery({ q: 'Yassine', statut: 'en_attente', moyen: undefined });
  assert.equal(query.toString(), 'q=Yassine&statut=en_attente');
});

test("l'ecran et son export passent par le meme module", () => {
  const page = fs.readFileSync(
    path.join(root, 'app/[locale]/admin/finances/paiements/page.tsx'),
    'utf8',
  );
  const route = fs.readFileSync(
    path.join(root, 'app/[locale]/admin/finances/export/route.ts'),
    'utf8',
  );
  for (const [name, source] of [['page', page], ['route', route]]) {
    assert.ok(
      source.includes('paymentFilterClauses'),
      `${name} : les filtres doivent venir de lib/queries/payments.ts`,
    );
  }
  // La route doit lire l'URL — c'est precisement ce qu'elle ne faisait pas.
  assert.ok(route.includes('request.nextUrl.searchParams'));
  // Et le lien de la page doit emporter la question posee a l'ecran.
  assert.ok(page.includes('/admin/finances/export${exportQuery.size'));
});
