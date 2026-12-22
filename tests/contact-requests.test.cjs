/**
 * Le back-office apres la migration mobile `0140` — **la prise de contact
 * professionnel <-> joueur passe par l'administration** (decision client du
 * 2026-12-21).
 *
 * ⚠️ POURQUOI CES CONTRATS EXISTENT. Cette file est la seule du back-office
 * qui BLOQUE quelqu'un : tant qu'une demande n'est pas tranchee, deux
 * personnes ne peuvent pas se parler — et le recruteur a paye son abonnement
 * pour cela. Les deux facons de la casser sont silencieuses :
 *
 *   * la file disparait de la cloche et du rail → personne ne sait qu'il y a
 *     du travail, et les demandes s'empilent sans la moindre erreur ;
 *   * `admin_queue_counts()` est remplacee sans la cle `contacts` → le
 *     comptage retombe requete par requete, la file compte toujours juste,
 *     et on paye dix allers-retours de plus sur l'ecran le plus souvent
 *     ouvert sans que rien ne le dise.
 *
 * CE QUE CE FICHIER MESURE — sur le vrai source, jamais sur une copie :
 *   1. que la file est declaree, comptee, et portee par le rail ;
 *   2. que le statut accepte s'ecrit `accepte` et non `valide` (le piege
 *     documente dans `validations-shared.ts`, reedite une troisieme fois) ;
 *   3. que la decision passe par la RPC `admin_review_contact_request`, et
 *     JAMAIS par une ecriture directe dans `contact_requests` — la RLS de
 *     0140 ne l'autoriserait pas, et la trace serait perdue ;
 *   4. que la migration de ce depot n'a pas perdu une file en route en
 *      remplacant `admin_queue_counts()` en entier ;
 *   5. que la table est abonnee au temps reel de la cloche.
 *
 * CE QU'IL NE MESURE PAS : la base. Rien ici ne s'y connecte.
 *
 * MUTATIONS QUI LE FONT TOMBER — toutes verifiees :
 *   * retirer la file `contacts` de `QUEUES` ;
 *   * retirer sa pastille du rail ;
 *   * ecrire `accepte` en `valide` dans `validationStatus` ;
 *   * remplacer la RPC par un `.from("contact_requests").update(...)` ;
 *   * retirer une file de `admin_queue_counts()` dans la migration ;
 *   * retirer `contact_requests` de `QUEUE_TABLES`.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('la file des demandes de contact est declaree, comptee et reliee a son ecran', () => {
  const queue = read('lib/queries/admin-queue.ts');

  assert.match(queue, /key:\s*"contacts"/,
    'la file « contacts » a disparu de QUEUES : la cloche ne comptera plus rien');
  assert.match(queue, /href:\s*"\/admin\/validations\/contacts"/,
    'la file ne pointe plus vers son ecran');
  assert.match(queue, /from\("contact_requests"\)[\s\S]{0,120}eq\("status",\s*"en_attente"\)/,
    'le comptage de repli ne lit plus contact_requests en attente');
  assert.match(queue, /contacts:\s*contacts\.count \?\? 0/,
    'le comptage de repli ne rend plus la cle contacts');
  assert.match(queue, /contacts:\s*counts\.contacts/,
    'le rail ne recoit plus la pastille de la file');

  // TEMOIN : sans lui, un fichier vide ferait passer les assertions ci-dessus
  // en les rendant toutes introuvables... et non, `assert.match` echoue sur
  // une chaine vide. Le temoin porte donc sur le VOISINAGE : les deux files
  // qui existaient avant doivent etre encore la, sinon ce n'est pas la
  // nouvelle file qu'on mesure mais un fichier amoche.
  assert.match(queue, /key:\s*"identity"/, 'temoin : la file « identity » a disparu du meme fichier');
  assert.match(queue, /key:\s*"documents"/, 'temoin : la file « documents » a disparu du meme fichier');

  // Ecran et entree de rail.
  assert.ok(fs.existsSync(path.join(root, 'app/[locale]/admin/validations/contacts/page.tsx')),
    'l\'ecran de la file n\'existe pas : le rail pointerait vers un 404');
  const nav = read('components/admin/nav-items.ts');
  assert.match(nav, /href:\s*"\/admin\/validations\/contacts"[\s\S]{0,200}badge:\s*"contacts"/,
    'l\'entree du rail a perdu sa pastille : la file sera invisible tant qu\'on n\'ouvre pas l\'ecran');
  assert.match(nav, /\|\s*"contacts"/, 'NavBadgeKey ne connait plus la cle « contacts »');

  // ⚠️⚠️ AU PREMIER NIVEAU, PAS DANS LES ENFANTS DE « VALIDATIONS ». Elle y a
  // vecu une heure, et elle etait INVISIBLE : `nav-main.tsx` ne deplie un
  // groupe que si la route courante commence par son `href`, donc la file ne
  // se montrait qu'a qui etait deja dans « Validations » — c'est-a-dire a
  // personne, puisque c'est le rail qui doit y mener. Le marqueur d'un item
  // de premier niveau est sa `permission` : les enfants n'en portent pas.
  const entry = nav.slice(nav.indexOf('href: "/admin/validations/contacts"'));
  assert.match(entry.slice(0, 400), /permission:\s*"verifications\.review"/,
    'la file est redescendue dans les enfants de « Validations » : elle redevient invisible');

  // Et son chiffre ne doit plus etre compte dans le groupe qui ne la contient
  // plus — sinon le meme nombre s'imprime a deux endroits, dont un qui ne
  // mene nulle part.
  assert.doesNotMatch(queue, /validations:\s*counts\.documents \+ counts\.identity \+ counts\.contacts/,
    'le groupe « Validations » compte encore une file qu\'il ne contient plus');
});

test('⚠️ le statut accepte s ecrit « accepte », jamais « valide »', () => {
  // Le piege que `validations-shared.ts` documente deja deux fois : PostgREST
  // n'a rien a redire a un statut qui n'existe pas, il ne trouve simplement
  // aucune ligne. La file serait VIDE, sans erreur.
  const shared = read('lib/queries/validations-shared.ts');
  // ⚠️ `accepte`, pas `valide`. ⚠️ Et « toutes » s'y ajoute depuis qu'on doit
  // pouvoir voir l'ensemble (voir le test dédié plus bas) — ce n'est pas un
  // statut de la table, c'est l'absence de filtre.
  assert.match(shared, /scope === "contact"[\s\S]{0,600}"en_attente", "accepte", "refuse"/,
    'les statuts de la file « contact » ne sont plus ceux de contact_requests');
  // ⚠️ On lit LE TABLEAU de la branche « contact », pas une fenêtre autour du
  // `scope === "contact"` : une fenêtre large débordait sur la branche
  // suivante — qui contient légitimement « valide » — et l'assertion tombait
  // sur un fichier pourtant juste. Mesuré le 2026-12-21.
  const contactArray = shared.match(/\?\s*\[("(?:en_attente|accepte|refuse|toutes)",?\s*)+\]/);
  assert.ok(contactArray, 'le tableau de statuts de la file « contact » est introuvable');
  assert.ok(!contactArray[0].includes('valide'),
    'la file « contact » accepte « valide » : PostgREST ne trouvera aucune ligne, sans erreur');
  assert.match(shared, /contact:\s*"en_attente"/,
    'la file « contact » ne s\'ouvre plus sur ce qui attend');

  const pieces = read('components/admin/validations/pieces.tsx');
  assert.match(pieces, /value:\s*"accepte"/,
    'le filtre d\'etat ne propose plus « acceptees »');

  const page = read('app/[locale]/admin/validations/contacts/page.tsx');
  assert.match(page, /validationStatus\(\s*\n?\s*"contact"/,
    'l\'ecran ne borne plus l\'etat demande aux valeurs que la table connait');
});

test('⚠️⚠️ la decision passe par la RPC, jamais par une ecriture directe', () => {
  // `0140` n'ouvre que le SELECT a `authenticated` : un UPDATE direct
  // echouerait — mais surtout, il perdrait `reviewed_by`, `reviewed_at` et la
  // notification au demandeur, c'est-a-dire la difference entre
  // « l'administration a accepte » et « quelqu'un a ecrit accepte ».
  const action = read('lib/actions/contact-requests.ts');
  assert.match(action, /rpc\("admin_review_contact_request"/,
    'la decision n\'appelle plus la RPC d\'arbitrage');
  assert.doesNotMatch(action, /from\("contact_requests"\)/,
    'ecriture directe dans contact_requests : la RLS la refusera, et la trace serait perdue');
  assert.match(action, /requirePermission\("verifications\.review"\)/,
    'la Server Action ne revalide plus la permission (elle est joignable par un POST direct)');
  assert.match(action, /isMissingRpc/,
    'une migration absente se lira « votre decision a echoue » au lieu de nommer le deploiement incomplet');
});

test('⚠️ la migration n a pas perdu une file en remplacant admin_queue_counts()', () => {
  // Remplacer la fonction en entier est la seule facon d'y ajouter une file.
  // C'est aussi la facon d'en perdre une sans s'en apercevoir : cote
  // application, une cle absente fait simplement retomber sur le comptage
  // requete par requete.
  const sql = read('supabase/migrations/202612210001_queue_contact_requests.sql');
  const expected = [
    'players', 'professionals', 'documents', 'identity', 'contacts', 'reports',
    'removals', 'posts', 'comments', 'scoutDays', 'deletions', 'collect', 'paymentsPending',
  ];
  for (const key of expected) {
    assert.ok(sql.includes(`('${key}',`), `la file « ${key} » a disparu de admin_queue_counts()`);
  }
  assert.match(sql, /grant execute on function public\.admin_queue_counts\(\) to authenticated/,
    'la fonction n\'est plus executable par authenticated : la cloche retombe en silence sur dix allers-retours');
  assert.match(sql, /alter publication supabase_realtime add table public\.contact_requests/,
    'la table n\'est plus publiee : l\'abonnement reussira sans rien livrer');
});

test('la cloche s abonne bien a contact_requests', () => {
  const live = read('components/admin/queue-live.tsx');
  assert.match(live, /"contact_requests"/,
    'la cloche n\'ecoute plus la table : la file n\'apparaitra qu\'au sondage suivant');
  // TEMOIN : la liste est bien celle des tables de file, pas un fichier vide.
  assert.match(live, /"identity_verifications"/, 'temoin : QUEUE_TABLES a perdu ses tables d\'origine');
});

test('les deux dictionnaires portent les libelles de la file', () => {
  for (const lang of ['fr', 'en']) {
    const dict = JSON.parse(read(`messages/admin/${lang}.json`));
    assert.ok(dict.queue.contacts?.one && dict.queue.contacts?.other,
      `${lang} : le libelle de file « contacts » manque (singulier et pluriel)`);
    assert.ok(dict.nav.items.contactRequests,
      `${lang} : l'entree de rail « Demandes de contact » manque`);
    assert.ok(!dict.nav.items.validationsContacts,
      `${lang} : l'ancienne cle d'enfant de groupe traine encore`);
    assert.ok(dict.screens['Demandes de contact a trancher'],
      `${lang} : le titre de l'ecran manque`);
  }
});

test('⚠️ les demandes DEJA ACCEPTEES sont visibles et revocables depuis l ecran', () => {
  // Demande client du 2026-12-21 : « old ones accepted should be in here ».
  // L'ecran s'ouvrait sur « en attente » et il n'existait aucun moyen de voir
  // l'ensemble — donc aucun moyen de savoir qui avait deja le droit de parler
  // a qui, ni de le revoquer.
  const page = read('app/[locale]/admin/validations/contacts/page.tsx');

  // ⚠️⚠️ « toutes » N'EST PAS UN STATUT DE LA TABLE. Un `.eq("status",
  // "toutes")` ne rendrait AUCUNE ligne — sans erreur — et l'ecran
  // annoncerait « aucune demande » sur une file pleine.
  assert.match(page, /if \(etat !== "toutes"\) query = query\.eq\("status", etat\)/,
    'l\'etat « toutes » est passe a `.eq("status", ...)` : la file paraitra vide, sans erreur');

  const shared = read('lib/queries/validations-shared.ts');
  assert.match(shared, /"en_attente", "accepte", "refuse", "toutes"/,
    'l\'etat « toutes » n\'est plus accepte : le filtre retombera sur « en attente »');
  assert.match(read('components/admin/validations/pieces.tsx'), /value:\s*"toutes"/,
    'le filtre ne propose plus « Toutes »');

  // ⚠️⚠️ CE QUI DISTINGUE UNE VRAIE DECISION D'UNE AUTORISATION EN BLOC.
  // La reprise du §6 de la migration mobile 0140 a accepte d'office toutes
  // les paires deja en conversation : personne ne l'a decide, et
  // `reviewed_by` y est NUL. Sans cette colonne, l'administration ne sait pas
  // ce qu'elle a reellement autorise, donc ne sait pas quoi revoquer.
  assert.match(page, /reviewed_by/,
    'la requete ne lit plus reviewed_by : impossible de distinguer une decision d\'une autorisation en bloc');
  assert.match(page, /row\.status === "accepte" && !row\.reviewed_by/,
    'l\'ecran n\'affiche plus l\'origine d\'une acceptation : une autorisation en bloc passe pour une decision');

  // Revoquer = refuser une demande deja acceptee. Le bouton doit donc rester
  // propose sur elles.
  assert.match(page, /row\.status === "refuse" \? null : \(/,
    'le bouton « Refuser » n\'est plus propose sur une demande acceptee : on ne peut plus revoquer');
});
