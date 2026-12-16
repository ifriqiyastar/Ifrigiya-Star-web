// Ce que ce fichier garde : la lecture d'un barème de taux publie, et
// surtout **le sens du taux**.
//
// Le fournisseur cote la devise de base VERS les autres :
// `{"base_code":"EUR","rates":{"USD":1.075576}}` veut dire 1 EUR = 1,0756 USD.
// Le depot stocke l'inverse : 1 USD = 0,9297 EUR. Recopier le barème tel
// quel gonflerait tous les montants convertis d'environ 16 %, et rien a
// l'ecran ne le trahirait — le total aurait l'air d'une mesure.
//
//   1. LE TAUX EST INVERSE EN ENTRANT.
//   2. UNE DEVISE NON COTEE EST NOMMEE, JAMAIS INVENTEE.
//   3. L'HORODATAGE VIENT DU FOURNISSEUR, PAS DE `now()`.
//   4. UN BARÈME D'UNE AUTRE BASE EST REFUSE, PAS RATTRAPE.
//
// ⚠️ VERIFIE PAR MUTATION :
//   • stocker `quoted` au lieu de `1 / quoted` — « le taux est inverse »
//     tombe, et c'est le defaut a 16 % ;
//   • pousser une devise non cotee dans `rates` avec 1 — « une devise non
//     cotee est nommee » tombe ;
//   • rendre `asOf: new Date().toISOString()` — « l'horodatage vient du
//     fournisseur » tombe ;
//   • laisser passer un `base_code` different — « un barème d'une autre
//     base est refuse » tombe.
//
// ⚠️ CE QU'IL NE COUVRE PAS. Que le taux publie soit JUSTE, ni que le
// fournisseur reponde : l'appel reseau vit dans la Server Action et n'est
// pas rejoue ici. Les valeurs ci-dessous sont celles relevees sur
// open.er-api.com le 2026-12-16.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { test } = require('node:test');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (name, parent, ...rest) {
  return resolveFilename.call(this, name.startsWith('@/') ? path.join(root, name.slice(2)) : name, parent, ...rest);
};
Module._extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  module._compile(outputText, filename);
};

const { ratesFromFeed, roundRates } = require('../lib/currency-rates.ts');

/** La vraie reponse du fournisseur, relevee le 2026-12-16. */
const FEED = {
  result: 'success',
  provider: 'https://www.exchangerate-api.com',
  base_code: 'EUR',
  time_last_update_utc: 'Wed, 16 Dec 2026 00:02:31 +0000',
  rates: { EUR: 1, USD: 1.075576, TND: 3.321998, GBP: 0.84 },
};

test('le taux est INVERSE en entrant : 1 EUR = 1,0756 USD devient 1 USD = 0,93 EUR', () => {
  const parsed = ratesFromFeed(FEED, 'EUR', ['USD', 'TND']);
  const rates = roundRates(parsed.rates);

  assert.equal(rates.USD, 0.929734, '1 / 1,075576');
  assert.equal(rates.TND, 0.301024, '1 / 3,321998');
  // ⚠️ LE TEMOIN : stocker le barème tel quel donnerait ces nombres-la, et
  // gonflerait « Revenus encaisses » d'environ 16 % pour l'USD.
  assert.notEqual(rates.USD, 1.075576, 'le barème a ete recopie sans inversion');
  assert.notEqual(rates.TND, 3.321998, 'le barème a ete recopie sans inversion');

  // Controle de bon sens : 53,76 USD font environ 50 EUR, pas 58.
  assert.equal(Math.round(53.76 * rates.USD * 100) / 100, 49.98);
});

test('seules les devises demandees sont retenues, et la cible ne se stocke pas', () => {
  // Le fournisseur en cote 166 ; en stocker 166 ferait un reglage illisible
  // dont 164 lignes ne servent a rien.
  const parsed = ratesFromFeed(FEED, 'EUR', ['USD', 'EUR']);
  assert.deepEqual(Object.keys(parsed.rates), ['USD'], 'l\'euro ne se convertit pas en euro');
});

test('une devise non cotee est NOMMEE, jamais inventee', () => {
  const parsed = ratesFromFeed(FEED, 'EUR', ['USD', 'XOF']);
  assert.deepEqual(parsed.missing, ['XOF']);
  assert.equal('XOF' in parsed.rates, false, 'une devise non cotee ne doit pas recevoir de taux');
});

test('un taux nul, negatif ou illisible compte comme non cote', () => {
  for (const bad of [0, -1, 'abc', null]) {
    const parsed = ratesFromFeed({ ...FEED, rates: { ...FEED.rates, USD: bad } }, 'EUR', ['USD']);
    assert.deepEqual(parsed.missing, ['USD'], `refuse : ${String(bad)}`);
  }
});

test('l\'horodatage vient du FOURNISSEUR, pas de maintenant', () => {
  // Poser `now()` ferait annoncer un taux plus frais qu'il ne l'est : ce
  // barème est quotidien, pas continu.
  const parsed = ratesFromFeed(FEED, 'EUR', ['USD']);
  assert.equal(parsed.asOf, 'Wed, 16 Dec 2026 00:02:31 +0000');
  assert.equal(parsed.provider, 'https://www.exchangerate-api.com');
  assert.notEqual(parsed.asOf, new Date().toISOString());
});

test('un barème inexploitable est refuse, jamais a moitie lu', () => {
  // Un demi-barème enregistre serait pire que pas de barème : l'ecran
  // annoncerait des taux a jour en en omettant.
  assert.deepEqual(ratesFromFeed(null, 'EUR', ['USD']), { error: 'unavailable' });
  assert.deepEqual(ratesFromFeed({ result: 'error' }, 'EUR', ['USD']), { error: 'unavailable' });
  assert.deepEqual(ratesFromFeed({ result: 'success' }, 'EUR', ['USD']), { error: 'unavailable' });

  // ⚠️ Une base differente donnerait des nombres plausibles et FAUX.
  assert.deepEqual(
    ratesFromFeed({ ...FEED, base_code: 'USD' }, 'EUR', ['TND']),
    { error: 'mismatch' },
  );
});
