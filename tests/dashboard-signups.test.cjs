// Ce que ce fichier garde : la mise en forme des INSCRIPTIONS du tableau de
// bord, c'est-a-dire les deux pieges que les revenus avaient deja payes et
// que ce second graphique pouvait repayer a l'identique.
//
//   1. UNE CLE MANQUANTE LUE COMME UN ZERO. Une base portant une version de
//      `admin_dashboard_counts()` anterieure a 202612160001 ne rend pas
//      `signup_series`. La lire comme une serie vide ferait dessiner un
//      graphique plat et annoncer « aucune inscription » a un projet qui en
//      enregistre tous les jours. `periodSignupsFromRow()` doit repondre
//      `null`, ce qui fait dire au panneau qu'il ne sait pas.
//   2. ZERO PRECEDENT PRIS POUR « +100 % ». Une fenetre precedente vide n'est
//      pas une progression de cent pour cent, c'est l'absence de point de
//      comparaison. L'ecrire en pourcentage inventerait une performance.
//
// ⚠️ VERIFIE PAR MUTATION. Chaque assertion ci-dessous echoue si l'on
// reintroduit le defaut qu'elle garde :
//   • remplacer `if (!series ...) return null` par `series ?? []` dans
//     `periodSignupsFromRow()` -> « une cle absente n'est pas un zero » tombe ;
//   • retirer le test `SIGNUP_BUCKETS.has(bucket)` -> « un pas de temps
//     inconnu n'est pas une serie » tombe ;
//   • retirer 'annee' de `SIGNUP_BUCKETS` -> « le pas annee est un pas
//     valide » tombe ;
//   • rendre `step` depuis `bucket` sans passer par `STEP_OF_BUCKET` (donc
//     'heure' au lieu de 'jour') -> « l'unite et le pas sont deux choses »
//     tombe ;
//   • rendre `signupTrend()` par `((total - previous) / (previous || 1)) * 100`
//     -> « zero precedent n'est pas +100 % » tombe ;
//   • faire deborder `addMonthsClamped()` (revenir a
//     `new Date(y, m + n, d)`) -> « le 31 janvier plus un mois tombe en
//     fevrier » tombe.
//
// ⚠️ CE QU'IL NE COUVRE PAS. Le groupement par pas de temps et le choix de
// la fenetre qui va avec sont faits en SQL (`202612160001`, puis
// `202612160003` pour le selecteur de pas) : aucune assertion ici ne dit
// que Postgres borne correctement `profiles.created_at`, ni que la trame des
// pas vides est complete. Ce fichier garde la couche JavaScript, et elle
// seule. Il ne dit rien non plus du rendu du graphique : `SignupChart` est un
// Server Component et n'est pas rejoue ici.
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
  periodSignupsFromRow,
  signupTrend,
  PLATFORM_TIME_ZONE,
} = require('../lib/queries/dashboard-signups.ts');
const {
  addMonthsClamped,
  parsePremiumDuration,
  PREMIUM_UNLIMITED,
  PREMIUM_MAX_MONTHS,
} = require('../lib/premium-grant.ts');

const SERIES = [
  { bucket: '2026-12-01T00:00:00+00:00', joueurs: 12, professionnels: 3, administrateurs: 0 },
  { bucket: '2026-12-08T00:00:00+00:00', joueurs: 0, professionnels: 0, administrateurs: 0 },
  { bucket: '2026-12-15T00:00:00+00:00', joueurs: 7, professionnels: 2, administrateurs: 1 },
];

test('une cle absente n\'est pas un zero : sans serie, la reponse est null', () => {
  // La base porte la version precedente de la fonction : elle rend les
  // revenus, pas les inscriptions.
  assert.equal(
    periodSignupsFromRow({ revenue_bucket: 'semaine', revenue_from: '2026-12-01T00:00:00+00:00' }),
    null,
  );
  // Une fenetre sans serie ne vaut pas mieux : c'est la serie qui porte le
  // graphique.
  assert.equal(
    periodSignupsFromRow({ signup_bucket: 'semaine', signup_from: '2026-12-01T00:00:00+00:00' }),
    null,
  );
  // Une serie sans fenetre non plus : « depuis le … » serait invente.
  assert.equal(periodSignupsFromRow({ signup_bucket: 'semaine', signup_series: SERIES }), null);
});

test('une serie VIDE est une reponse legitime, pas une absence', () => {
  const result = periodSignupsFromRow({
    signup_bucket: 'jour',
    signup_from: '2026-12-10T00:00:00+00:00',
    signup_series: [],
    signup_previous_total: 0,
    signup_all_time_total: 412,
  });
  assert.notEqual(result, null, 'une periode sans inscription reste une reponse');
  assert.deepEqual(result.rows, []);
  assert.equal(result.total, 0);
  // Le parc, lui, existe toujours : c'est la fenetre qui est vide.
  assert.equal(result.allTimeTotal, 412);
});

test('le pas « annee » est un pas valide, « trimestre » non', () => {
  // Le selecteur de pas (202612160003) ajoute l'annee aux trois pas
  // d'origine. L'oublier dans l'ensemble des pas connus ferait repondre
  // `null` a une serie parfaitement valide, et le panneau annoncerait que
  // la base ne sait pas compter alors qu'elle vient de repondre.
  const yearly = periodSignupsFromRow({
    signup_bucket: 'annee',
    signup_from: '2022-01-01T00:00:00+00:00',
    signup_series: [
      { bucket: '2026-01-01T00:00:00+00:00', joueurs: 36, professionnels: 10, administrateurs: 2 },
    ],
    signup_previous_total: 0,
    signup_all_time_total: 48,
  });
  assert.notEqual(yearly, null);
  assert.equal(yearly.bucket, 'annee');
  assert.equal(yearly.total, 48);
});

test('l\'UNITE d\'une colonne et le PAS choisi sont deux choses', () => {
  // Depuis 202612160004 le pas « jour » se decoupe en HEURES : l'unite dit
  // comment etiqueter (« 15:00 »), le pas dit quel onglet surligner.
  const hourly = periodSignupsFromRow({
    signup_bucket: 'heure',
    signup_step: 'jour',
    signup_from: '2026-12-15T11:00:00+00:00',
    signup_series: [
      { bucket: '2026-12-15T11:00:00+00:00', joueurs: 1, professionnels: 0, administrateurs: 0 },
    ],
    signup_previous_total: 2,
    signup_all_time_total: 48,
  });
  assert.equal(hourly.bucket, 'heure', 'l\'unite etiquette la colonne');
  assert.equal(hourly.step, 'jour', 'le pas surligne l\'onglet');

  // ⚠️ LE REPLI. Une base sans 202612160004 ne rend pas `signup_step` et
  // groupe au pas des revenus — ou 'jour' veut dire LA JOURNEE. Deduire le
  // pas de l'unite doit alors rendre 'jour' sans jamais faire croire a des
  // heures : lire 'heure' sur des colonnes journalieres ferait annoncer
  // vingt-quatre heures sur un graphique qui en montre trente.
  const daily = periodSignupsFromRow({
    signup_bucket: 'jour',
    signup_from: '2026-12-03T00:00:00+00:00',
    signup_series: [
      { bucket: '2026-12-03T00:00:00+00:00', joueurs: 3, professionnels: 1, administrateurs: 0 },
    ],
    signup_previous_total: 0,
    signup_all_time_total: 48,
  });
  assert.equal(daily.bucket, 'jour');
  assert.equal(daily.step, 'jour');

  // Le fuseau est epingle, pas deduit : un rendu serveur tourne en UTC et
  // decalerait toutes les etiquettes d'heure d'un cran.
  assert.equal(PLATFORM_TIME_ZONE, 'Africa/Tunis');
});

test('un pas de temps inconnu n\'est pas une serie', () => {
  assert.equal(
    periodSignupsFromRow({
      signup_bucket: 'trimestre',
      signup_from: '2026-10-01T00:00:00+00:00',
      signup_series: SERIES,
    }),
    null,
  );
});

test('le total additionne les trois types de compte, pas seulement les joueurs', () => {
  const result = periodSignupsFromRow({
    signup_bucket: 'semaine',
    signup_from: '2026-12-01T00:00:00+00:00',
    signup_series: SERIES,
    signup_previous_total: 20,
    signup_all_time_total: 500,
  });
  // 12 + 3 + 0 + 0 + 0 + 0 + 7 + 2 + 1
  assert.equal(result.total, 25);
  assert.equal(result.rows.length, 3, 'le pas vide garde sa ligne');
  assert.equal(result.previousTotal, 20);
});

test('les comptes arrivent en nombres, meme rendus en chaines par PostgREST', () => {
  const result = periodSignupsFromRow({
    signup_bucket: 'mois',
    signup_from: '2026-01-01T00:00:00+00:00',
    signup_series: [
      { bucket: '2026-01-01T00:00:00+00:00', joueurs: '9', professionnels: null, administrateurs: '1' },
    ],
    signup_previous_total: '4',
    signup_all_time_total: '77',
  });
  assert.equal(result.rows[0].joueurs, 9);
  assert.equal(result.rows[0].professionnels, 0, 'null vaut zero inscription, pas NaN');
  assert.equal(result.total, 10);
  assert.equal(result.previousTotal, 4);
});

test('zero precedent n\'est pas « +100 % »', () => {
  assert.equal(signupTrend(18, 0), 'sans-precedent', 'il s\'est passe quelque chose apres rien');
  assert.equal(signupTrend(0, 0), null, 'rien apres rien ne se compare pas');
  assert.equal(signupTrend(12, 10), 20);
  assert.equal(signupTrend(8, 10), -20);
});

/* --------------------------------------------------- Premium accorde a la main */

test('« sans fin » et « saisie invalide » sont deux reponses differentes', () => {
  // Les confondre accorderait un acces perpetuel sur un champ casse.
  assert.deepEqual(parsePremiumDuration(PREMIUM_UNLIMITED), { months: null });
  assert.deepEqual(parsePremiumDuration('6'), { months: 6 });
  assert.equal(parsePremiumDuration(''), null);
  assert.equal(parsePremiumDuration('six'), null);
  assert.equal(parsePremiumDuration('0'), null);
  assert.equal(parsePremiumDuration('1.5'), null);
  assert.equal(parsePremiumDuration(String(PREMIUM_MAX_MONTHS + 1)), null);
  assert.deepEqual(parsePremiumDuration(String(PREMIUM_MAX_MONTHS)), { months: PREMIUM_MAX_MONTHS });
});

test('le 31 janvier plus un mois tombe en fevrier, comme dans Postgres', () => {
  // `new Date(y, m + 1, 31)` donnerait le 3 mars ; Postgres rabat sur le
  // dernier jour du mois vise. Les deux chemins du depot — la fonction SQL et
  // ce calcul — doivent poser la MEME date de fin.
  const janvier31 = new Date('2026-01-31T12:00:00.000Z');
  assert.equal(addMonthsClamped(janvier31, 1).toISOString().slice(0, 10), '2026-02-28');
  // Annee bissextile : le rabattement suit la longueur reelle du mois.
  assert.equal(
    addMonthsClamped(new Date('2028-01-31T12:00:00.000Z'), 1).toISOString().slice(0, 10),
    '2028-02-29',
  );
  // Un mois assez long garde le jour.
  assert.equal(addMonthsClamped(janvier31, 2).toISOString().slice(0, 10), '2026-03-31');
  // Douze mois tombent sur le meme jour, un an plus tard.
  assert.equal(addMonthsClamped(janvier31, 12).toISOString().slice(0, 10), '2027-01-31');
  // L'heure est conservee : la fin d'abonnement n'est pas rabattue a minuit.
  assert.equal(addMonthsClamped(janvier31, 1).toISOString().slice(11, 19), '12:00:00');
});
