/**
 * `documentKind` — ce qui decide qu'un justificatif s'affiche en `<img>`
 * plutot que dans un `<iframe>`.
 *
 * Ce que ce harnais couvre : la lecture de l'extension **dans le parametre
 * `path`** de l'URL d'apercu, et le classement image / HEIC / cadre.
 *
 * Ce qu'il ne couvre PAS, et c'est l'essentiel du bogue : le fait qu'un
 * navigateur telecharge une image au lieu de l'afficher quand elle est la
 * cible d'une navigation de cadre. Rien ici ne peut le mesurer — seul le
 * navigateur le decide. Ce harnais garde la classification, pas le remede.
 *
 * ⚠️ **Verifie par mutation**, et la premiere tentative ne prouvait rien :
 * lire l'extension sur l'adresse entiere plutot que dans `path` laissait tous
 * les tests verts, parce que `path` est encode (`%2F`) et que le `.jpeg` se
 * retrouve de toute facon en fin d'adresse. Trois mutations mesurees, qui
 * echouent vraiment :
 *
 * - rendre « frame » sans condition — le bogue d'origine, tout dans un
 *   cadre : 6 des 8 tests tombent ;
 * - lire l'extension sur l'adresse entiere, deux tests portant sur une URL
 *   signee directe : le jeton JWT finit par `.uWL0ank`, pris pour une
 *   extension — 2 tests tombent ;
 * - oublier que `/admin/documents` transcode le HEIC et le refuser partout :
 *   1 test tombe.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.join(__dirname, '..');

function load() {
  const source = fs.readFileSync(path.join(root, 'lib/document-kind.ts'), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  // `URLSearchParams` est un global du navigateur comme de Node ; le bac a
  // sable d'un `vm` n'en herite pas, il faut le lui passer.
  const sandbox = { module: { exports: {} }, exports: {}, URLSearchParams };
  sandbox.module.exports = sandbox.exports;
  vm.runInNewContext(js, sandbox);
  return sandbox.module.exports;
}

const { documentKind } = load();

/** La forme exacte que produit `privateStorageUrl()`. */
const preview = (bucket, storagePath) =>
  `/admin/documents?bucket=${encodeURIComponent(bucket)}&path=${encodeURIComponent(storagePath)}`;

test('un scan de piece d identite est une image', () => {
  // Le chemin reellement stocke dans identity_verifications.storage_path.
  const url = preview('identity-documents', '7338c06b-efd3-4af2-bf30-c9ca30113372/cni-1797166843236.jpeg');
  assert.equal(documentKind(url), 'image');
});

test('le PNG et le JPG le sont aussi', () => {
  assert.equal(documentKind(preview('identity-documents', 'uid/cni-1789562322354.png')), 'image');
  assert.equal(documentKind(preview('identity-documents', 'uid/cni-1794652369841.jpg')), 'image');
});

test('un HEIC passe par /admin/documents, qui le transcode : image', () => {
  // La route signe le HEIC avec `transform`, Storage rend du JPEG. Sonde du
  // 2026-12-13 sur le projet : content-type image/jpeg, 1758 px de large,
  // soit la taille native du fichier.
  const url = preview('identity-documents', 'uid/passeport-1796980969657.heic');
  assert.equal(documentKind(url), 'image');
});

test('un HEIC servi en direct garde la mention : rien ne l a transcode', () => {
  const signed =
    'https://tqeilnfndqipoklnqyca.supabase.co/storage/v1/object/sign/identity-documents/uid/passeport.heic' +
    '?token=eyJraWQiOiJmMDQyNjJiZSJ9.eyJ1cmwiOiJpZCJ9.uWL0ank';
  assert.equal(documentKind(signed), 'heic');
});

test('un PDF garde le cadre', () => {
  assert.equal(documentKind(preview('player-cv', 'uid/cv-2026-10-01.pdf')), 'frame');
});

test('le prefixe de langue ne change rien', () => {
  const url = `/en${preview('professional-documents', 'uid/kbis.png')}`;
  assert.equal(documentKind(url), 'image');
});

test('sans extension connue, le cadre reste le repli', () => {
  assert.equal(documentKind(preview('identity-documents', 'uid/piece-sans-extension')), 'frame');
  assert.equal(documentKind(null), 'frame');
});

test('une URL signee directe : le jeton n est pas une extension', () => {
  // `signStorageUrls()` rend cette forme-la, sans passer par /admin/documents.
  // Les JWT de Storage portent deux points : lire l'extension sur l'adresse
  // entiere prendrait le dernier segment du jeton pour le type du fichier.
  const signed =
    'https://tqeilnfndqipoklnqyca.supabase.co/storage/v1/object/sign/identity-documents/uid/cni.jpeg' +
    '?token=eyJraWQiOiJmMDQyNjJiZS1mMWU2LTRjNWEifQ.eyJ1cmwiOiJpZGVudGl0eS1kb2N1bWVudHMifQ.uWL0ank';
  assert.equal(documentKind(signed), 'image');
});
