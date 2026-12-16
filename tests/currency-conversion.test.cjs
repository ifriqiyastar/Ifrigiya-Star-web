// Ce que ce fichier garde : la conversion vers une devise unique, et
// surtout ce qu'elle refuse de faire.
//
// Le depot a mis deux correctifs a sortir d'un total qui additionnait des
// USD et des TND sous une etiquette TND. La conversion rouvre exactement la
// meme porte : il suffit d'un taux manquant traite comme « 1 » pour
// remettre a l'ecran un chiffre venu de nulle part, cette fois sous une
// etiquette « EUR » qui a l'air d'une mesure.
//
//   1. UN MONTANT SANS TAUX N'EST NI CONVERTI, NI COMPTE, ET IL EST NOMME.
//   2. LA DEVISE CIBLE EST LE SEUL TAUX CONNU D'OFFICE (1 EUR = 1 EUR).
//   3. UNE SAISIE DE TAUX INVALIDE EST REFUSEE, JAMAIS AVALEE.
//
// ⚠️ VERIFIE PAR MUTATION. Chaque assertion echoue si l'on reintroduit le
// defaut qu'elle garde :
//   • remplacer `missing.push(amount); continue;` par un repli a 1 —
//     « une devise sans taux sort du total » tombe ;
//   • accepter un taux nul ou negatif dans `usableRate()` — « un taux nul
//     n'est pas un taux » tombe ;
//   • faire rendre a `parseRates()` un objet partiel au lieu de `invalid` —
//     « une saisie invalide est refusee » tombe ;
//   • couper la saisie sur TOUTES les virgules — « USD=0,92, TND=0,29 »
//     tombe, et avec lui la saisie au clavier francais.
//
// ⚠️ CE QU'IL NE COUVRE PAS. Que le taux soit JUSTE. Aucun test ne peut le
// dire : le taux est une donnee saisie par l'administration, et ce fichier
// garde seulement qu'elle est appliquee telle quelle, datee, et que son
// absence ne se traduit jamais par une invention.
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

const {
  convertTotals,
  rateFor,
  parseRates,
  formatRates,
} = require('../lib/currency-conversion.ts');

const EUR = (rates, updatedAt = '2026-12-16T00:00:00Z') => ({ target: 'EUR', rates, updatedAt, source: null });
const USD = { currency: 'USD', total: 53.76, transactions: 16 };
const TND = { currency: 'TND', total: 25, transactions: 1 };

test('une devise sans taux sort du total, et elle est NOMMEE', () => {
  // Le piege : la compter telle quelle melangerait les unites — le defaut
  // que 202612160007 a servi a retirer — et un repli a 1 le ferait en
  // silence, sous une etiquette « EUR » qui aurait l'air d'une mesure.
  const result = convertTotals([USD, TND], EUR({ USD: 0.92 }));

  assert.equal(result.currency, 'EUR');
  assert.equal(Math.round(result.total * 100) / 100, 49.46, '53,76 x 0,92');
  assert.equal(result.transactions, 16, 'les transactions non converties ne comptent pas non plus');
  assert.deepEqual(result.missing, [TND], 'le TND doit etre nomme, pas absorbe');
  // ⚠️ LE TEMOIN : 74,46 serait le total si le TND avait ete compte a 1.
  assert.notEqual(Math.round(result.total * 100) / 100, 74.46, 'un repli a 1 a ete applique');
  assert.deepEqual(result.applied, [{ currency: 'USD', rate: 0.92, total: 53.76 * 0.92 }]);
});

test('la devise cible vaut 1, et c\'est le seul taux connu d\'office', () => {
  // Un euro vaut un euro n'est pas une cotation. Tout le reste doit avoir
  // ete saisi.
  assert.equal(rateFor('EUR', 'EUR', {}), 1);
  assert.equal(rateFor('eur', 'EUR', {}), 1, 'la casse ne doit pas decider');
  assert.equal(rateFor('USD', 'EUR', {}), null, 'aucun taux invente pour une autre devise');
  assert.equal(rateFor('USD', 'EUR', { USD: 0.92 }), 0.92);

  const result = convertTotals([{ currency: 'EUR', total: 10, transactions: 2 }], EUR({}));
  assert.equal(result.total, 10);
  assert.deepEqual(result.missing, []);
});

test('un taux nul, negatif ou illisible n\'est pas un taux', () => {
  // Un zero annulerait les montants sans rien signaler, un negatif les
  // inverserait ; les deux passeraient pour des mesures.
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 'abc', null, undefined]) {
    assert.equal(rateFor('USD', 'EUR', { USD: bad }), null, `taux refuse : ${String(bad)}`);
  }
  // Une chaine numerique reste utilisable : PostgREST rend volontiers du
  // `numeric` en chaine.
  assert.equal(rateFor('USD', 'EUR', { USD: '0.92' }), 0.92);
});

test('sans devise de presentation, aucune conversion n\'a lieu', () => {
  // C'est le comportement de 202612160007 : chaque devise garde sa ligne.
  assert.equal(convertTotals([USD, TND], { target: null, rates: {}, updatedAt: null, source: null }), null);
});

test('une saisie de taux invalide est refusee, jamais avalee', () => {
  // L'avaler laisserait l'administrateur croire son taux enregistre, et le
  // total omettrait la devise sans que rien n'explique pourquoi.
  assert.deepEqual(parseRates('USD=0.92, TND=0.29'), { rates: { USD: 0.92, TND: 0.29 } });
  assert.deepEqual(parseRates('usd = 0,92'), { rates: { USD: 0.92 } }, 'virgule decimale acceptee');
  // ⚠️ LE CAS QUI A CASSE LA PREMIERE VERSION : la virgule est a la fois
  // separateur et decimale. Couper sur toutes les virgules brisait
  // « USD=0,92 » en deux, et refusait la saisie la plus naturelle sur un
  // clavier francais.
  assert.deepEqual(parseRates('USD=0,92, TND=0,29'), { rates: { USD: 0.92, TND: 0.29 } });
  assert.deepEqual(parseRates('USD:0.92\nTND:0.29'), { rates: { USD: 0.92, TND: 0.29 } });
  assert.deepEqual(parseRates(''), { rates: {} }, 'vider les taux est legitime');

  assert.deepEqual(parseRates('USD=abc'), { invalid: 'USD=abc' });
  assert.deepEqual(parseRates('USD=0'), { invalid: 'USD=0' });
  assert.deepEqual(parseRates('USD=-1'), { invalid: 'USD=-1' });
  assert.deepEqual(parseRates('0.92'), { invalid: '0.92' }, 'sans code de devise');
  assert.deepEqual(parseRates('DOLLAR=0.92'), { invalid: 'DOLLAR=0.92' }, 'code a trois lettres');
  // ⚠️ Une entree fautive au MILIEU doit refuser l'ensemble : accepter la
  // premiere et jeter la seconde enregistrerait un jeu de taux incomplet.
  assert.deepEqual(parseRates('USD=0.92, TND=oops'), { invalid: 'TND=oops' });
});

test('les taux se relisent dans la forme du formulaire', () => {
  assert.equal(formatRates({ USD: 0.92, TND: 0.29 }), 'TND=0.29, USD=0.92');
  assert.equal(formatRates({}), '');
});
