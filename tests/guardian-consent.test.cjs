/**
 * Les messages du consentement d'un representant legal (mobile `0134`).
 *
 * On transpile le vrai `lib/actions/result.ts` et on l'execute : recopier la
 * table des `hint` ici ne mesurerait que la copie.
 *
 * CE QUE CE FICHIER MESURE
 *   1. qu'un `hint` metier de 0134 passe AVANT le traitement du SQLSTATE —
 *      `forbidden` porte un `42501`, exactement comme un vrai refus RLS ;
 *   2. que la RPC absente nomme LA MIGRATION A APPLIQUER, et pas seulement
 *      « fonction introuvable dans le cache du schema ».
 *
 * CE QU'IL NE MESURE PAS : ni le formulaire, ni l'appel reel a la RPC. La
 * migration 0134 n'est pas appliquee sur le projet au 2026-11-24, et rien ici
 * ne touche la base.
 *
 * MUTATIONS QUI LE FONT TOMBER
 *   * retirer `forbidden` de `BUSINESS_RULE_EN` -> le premier test lit la
 *     longue explication « policy RLS manquante » a la place du message ;
 *   * retirer `record_guardian_consent` de `RPC_MIGRATIONS` -> le second ne
 *     trouve plus le nom du fichier a appliquer.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.join(__dirname, '..');

function load() {
  const source = fs.readFileSync(path.join(root, 'lib/actions/result.ts'), 'utf8');
  const js = ts
    .transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    .outputText
    // Seule dependance du module, et elle ne porte que des constantes.
    .replace(
      /require\("@\/lib\/i18n\/config"\)/g,
      '({ DEFAULT_ADMIN_LOCALE: "fr" })',
    );
  const sandbox = { module: { exports: {} }, exports: {} };
  sandbox.module.exports = sandbox.exports;
  vm.runInNewContext(js, sandbox);
  return sandbox.module.exports;
}

const { makeErrors } = load();

/** Ce que la RPC leve quand l'appelant n'est pas administrateur. */
const FORBIDDEN = {
  code: '42501',
  hint: 'forbidden',
  message: "Reserve a l'administration.",
  details: null,
};

test('un refus de la RPC se lit comme une regle metier, pas comme une policy manquante', () => {
  const { describeError } = makeErrors('fr');
  const message = describeError(FORBIDDEN);

  assert.equal(message, "Reserve a l'administration.");
  // ⚠️ LE TEMOIN QUI COMPTE : sans le `hint`, ce meme SQLSTATE produit la
  // tirade sur les policies RLS, qui envoie chercher au mauvais endroit.
  assert.ok(!/policy/i.test(message), 'le message parle de policy RLS');
  assert.ok(!/Detail Postgres/.test(message), 'le message expose le brut Postgres');
});

test('et il est traduit, parce que la base ecrit en francais', () => {
  const { describeError } = makeErrors('en');
  assert.equal(describeError(FORBIDDEN), 'This action is reserved for administrators.');
});

test('TEMOIN : un vrai refus RLS, lui, garde son explication complete', () => {
  const { describeError } = makeErrors('fr');
  // Meme SQLSTATE, aucun `hint` : c'est ce cas-la que la table des hints doit
  // laisser passer intact. Sans ce temoin, « tout est court » passerait pour
  // un succes.
  const message = describeError({
    code: '42501',
    message: 'new row violates row-level security policy for table "legal_guardians"',
    hint: null,
  });
  assert.match(message, /legal_guardians/);
  assert.match(message, /Detail Postgres/);
});

test('la RPC absente nomme la migration a appliquer', () => {
  const { describeRpcError } = makeErrors('fr');
  const message = describeRpcError(
    {
      code: 'PGRST202',
      message:
        'Could not find the function public.record_guardian_consent in the schema cache',
      hint: null,
    },
    'record_guardian_consent',
    'Enregistrement du consentement indisponible',
  );
  assert.match(message, /0134_admin_records_guardian_consent\.sql/);
});

test('les trois autres regles de 0134 sont connues elles aussi', () => {
  const { describeError } = makeErrors('fr');
  for (const [hint, message] of [
    ['guardian_name_required', 'Le nom du representant legal est obligatoire.'],
    ['player_missing', 'Joueur introuvable : 00000000-0000-0000-0000-000000000000'],
    ['unknown_channel', 'Canal de recueil inconnu : pigeon'],
  ]) {
    assert.equal(describeError({ code: 'P0001', hint, message }), message);
  }
});
