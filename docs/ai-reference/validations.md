# Validation queues — `/admin/validations/*`

> Reference for [`../../CLAUDE.md`](../../CLAUDE.md). **Read when:** touching
> the player / professional / supporting-document / identity queues, their
> badges, their state filter or the dossier rail.

## Validations is four routes too, and validated content is findable again (Sept 2026)

**`/admin/validations` was split the same way as moderation**, for the same
reason: one page of 1 300 lines serving four queues behind `?vue=`, a rail
showing a single line, and three of the four screens existing only for whoever
knew to click a tab.

| Route | Queue |
|---|---|
| `/admin/validations` | redirect only — translates `?vue=` to the new path |
| `…/joueurs` | player profiles |
| `…/professionnels` | professional accounts |
| `…/justificatifs` | professional supporting documents |
| `…/identite` | identity (KYC) documents |

What differs from moderation: the four header measures are **cross-queue**
("les quatre files reunies", average review delay, approval rate), so they are
a shared `ValidationMetrics` component rendered by each page rather than
per-page copies. `ValidationFilter` and `ValidationNotes` follow the same rule;
`PAGE_SIZE`, `EMPTY_ID`, `groupBy`, `countBy` moved to
`lib/queries/validations-shared.ts`. The rail entry gained the same
collapsible `children`.

⚠️ The index page cannot be deleted, same as moderation: `admin-queue.ts`, the
account menu and bookmarks still carry `?vue=`.

### La pastille dit *ou*, et la file montre enfin ce qui est tranche (Oct 2026)

Deux defauts signales par le client sur le meme ecran, et les deux etaient
documentes ici comme des choix.

⚠️ **« Le chiffre a cote de Validations ne dit pas ou il est. »** Exact : le
compte restait sur le parent, et cette page affirmait que le repartir
« demanderait une pastille par file dans `NavBadges` ». C'est precisement ce
qu'il fallait faire — la meme correction avait deja ete faite pour la
moderation en Oct 2026, pour la meme raison : un nombre qu'on ne peut pas
situer fait ouvrir les quatre ecrans pour trouver les deux dossiers. `badges`
porte desormais `joueurs`, `professionnels`, `justificatifs` et `identite` a
cote du total `validations`, `NAV_ITEMS` les pose sur les quatre sous-entrees,
et `NavMain` retire celle du parent quand le groupe est deplie pour que le
meme nombre ne soit pas imprime deux fois. Rien a ajouter a `QUEUE_TABLES` ni
a la migration temps reel : les quatre files y etaient deja, seules leurs
pastilles manquaient.

⚠️⚠️ **Les quatre ecrans ne montraient QUE ce qui attend**, `status` etant
pose en dur dans la requete. Une fois le dossier tranche il sortait de
l'ecran, et **plus rien dans le back-office ne le montrait** — ni pour
verifier une decision, ni pour la reprendre, ni pour repondre a quelqu'un qui
la conteste. C'est le meme manque que la moderation avait corrige en Sept 2026
avec le filtre « Validee ». `ValidationFilter` porte maintenant un `<select>`
d'etat, et `validationStatus(scope, etat)` ramene ce qui vient de l'URL a une
valeur que la table connait.

- ⚠️ **Deux familles de statuts, et les confondre ne leve aucune erreur.** Les
  deux tables de profil disent `en_attente_validation` (enum
  `player_profile_status`), les deux tables de pieces disent `en_attente` :
  interroger l'une avec la valeur de l'autre rend une file **vide, sans
  message** — PostgREST n'a rien a redire a un statut qui n'existe pas, il ne
  trouve simplement rien. D'ou `ValidationScope` et une table unique des
  valeurs permises.
- **L'etat par defaut reste « en attente »** : ce sont des files de travail,
  elles s'ouvrent sur ce qui attend. Une valeur inventee dans l'URL y retombe.
- ⚠️ **Le vide doit nommer le filtre qui le produit.** « Aucun profil joueur en
  attente » affiche sur une file reglee sur « Valides » ferait croire que rien
  n'a jamais ete valide. Les quatre `EmptyState` basculent sur « Aucun dossier
  dans cet etat ».
- ⚠️ **Un geste qui ne peut rien changer n'est plus propose** : « Valider » sur
  un dossier deja valide, « Refuser » sur un dossier deja refuse. Le chemin
  inverse reste ouvert — reprendre un refus est exactement ce pour quoi on
  vient lire l'historique. La validation en masse, elle, filtre deja
  `status = 'en_attente_validation'` cote serveur et rend le nombre de lignes
  reellement changees. ⚠️ Depuis mobile `0136`, ce filtre ne peut plus rien
  trouver cote JOUEUR — voir la section « La file des joueurs n'en est plus
  une » plus bas, et le « Valider » unitaire disparait desormais tout seul,
  puisque tout joueur est deja `valide`.
- `etat` voyage dans `Pagination` : sans lui, la page 2 revenait a la file en
  attente.
- Mesure 375 → 1920 du bandeau contre la feuille compilee : le `<select>`
  garde 143 px partout (c'est le controle qui etait tombe a 21 px sur la
  moderation), le champ de recherche ne descend pas sous 206 px, et sous
  1024 px le `<select>` passe a la ligne au lieu d'ecraser la recherche.

## ⚠️⚠️ Les files de COMPTES n'en sont plus (mobile `0136` et `0137`, dec. 2026)

**Decision client, cote mobile.** La piece d'identite d'un joueur est devenue
**facultative** : il entre dans l'application des son profil sportif rempli, il
est trouvable par les professionnels comme les autres, et la verification
n'est plus qu'une **coche**.

`player_profiles.status` a change de sens pour un joueur — « ce compte est
actif », plus « son identite a ete controlee » — et son defaut de table est
devenu `valide`. **Aucun joueur n'atteint plus `en_attente_validation`.**
`refuse` et `suspendu` sont inchanges. Le parcours PROFESSIONNEL n'est pas
touche : il attend toujours ses justificatifs.

### Pourquoi c'est une regression INVISIBLE si on ne fait rien

Rien ne casse. Les requetes repondent, les types compilent, les tests passent.
Une file qui cherche un statut que plus personne n'atteint rend simplement
« aucune ligne » — et cela se lit **« rien n'attend »** au lieu de **« cette
file n'existe plus »**. C'est le defaut que
`lib/queries/validations-shared.ts` documente deja pour le couple
`en_attente_validation` / `en_attente`, a une echelle plus grande.

### Ce qui a ete corrige

| Endroit | Avant | Apres |
|---|---|---|
| `admin-queue.ts` | file `players` sur `status = 'en_attente_validation'` | **file retiree** ; la cloche compte trois files de validation |
| `nav-items.ts` | pastille `joueurs` sur le rail | `badge: undefined` — rien n'y attend de decision |
| `…/validations/joueurs` | « Profils joueurs a valider », ouvert sur l'etat en attente | **« Comptes joueurs »**, ouvert sur `valide` (`PLAYER_DEFAULT_STATUS`) |
| `…/validations/export` | meme repli que les autres files | repli `fallback` par file, sinon l'export rendrait un fichier vide devant un ecran plein |
| `ValidationMetrics` | « les quatre files reunies » | **trois** — le comptage des joueurs en attente a disparu |
| Entonnoir du tableau de bord | quatre etapes, dont deux devenues inatteignables | **trois etats de compte** : actifs / refuses / suspendus |
| `bulkValidatePlayers` | « la selection a peut-etre deja ete traitee ailleurs » | explication reelle : il n'y a plus rien a valider en masse |

⚠️ **`setIdentityStatus()` n'a PAS change de code, et a change de portee.**
Elle n'ecrit toujours que `identity_verifications` — mais c'est desormais **le**
geste qui decerne le badge : le trigger `trg_sync_identity_verified` (mobile
`0136`) recopie la decision dans `player_profiles.identity_verified`. Ne jamais
y ajouter d'ecriture sur `player_profiles` : le trigger **recalcule** depuis
toutes les pieces du joueur, un `update` a plat divergerait des la premiere
piece refusee apres une piece acceptee.

⚠️ **`identity_verified` se lit avec un filet.** La colonne arrive avec `0136`,
qui n'est pas appliquee : la demander sans repli ferait repondre `42703` a la
requete de la LISTE, donc perdre tout l'ecran pour une coche. Meme degradation
que `fetchGuardians()`. Le dossier affiche la coche **a cote** de l'etat du
document, exprès : une piece « validee » sans coche signifie que le trigger n'a
pas joue, et c'est le seul endroit ou cet ecart se voit.

⚠️ **`admin_queue_counts()` rend toujours une cle `players`**, et on la laisse.
L'en-tete de `202610140001_admin_fast_reads.sql` pose la regle — une cle rendue
mais non lue ne casse rien — et retirer cette ligne demanderait de retaper une
fonction de dix files.

⚠️ **CE QUI N'EST PAS ABROGE** : le plancher de 16 ans (mobile `0133`) et
l'interdiction de messagerie professionnel ↔ mineur (mobile `0132`). La section
suivante, sur le dossier d'un mineur, reste entierement valable — sauf le
consentement d'un representant legal, que la migration mobile `0135` a cesse de
rendre bloquant.

**Fige par** `tests/optional-identity.test.cjs`, eprouve par mutation (huit
mutations, huit detections — dont une qui a revele une assertion defaillante :
elle se satisfaisait de la ligne d'`import` du repli, et ne voyait donc pas son
retrait).

⚠️ **`0136` n'est PAS appliquee au 2026-12-14.** Tant qu'elle ne l'est pas,
l'ecran des comptes joueurs s'ouvre sur `valide` — ce qui reste juste — et la
colonne `identity_verified` est simplement absente.

### Et la file des PROFESSIONNELS non plus (mobile `0137`, meme jour)

Meme mecanique : les justificatifs professionnels sont devenus facultatifs,
`professional_profiles.status` prend `valide` par defaut, et
`professional_profiles.documents_verified` porte la coche.

⚠️⚠️ **MAIS CE N'EST PAS LE MEME ENJEU, et c'est a retenir avant de toucher a
cet ecran.** Cote joueur, `status` gouverne une VISIBILITE : l'ouvrir ne donne
de pouvoir a personne. Cote professionnel, il gouverne un **ACCES** — la base
joueurs entiere, via `is_validated_professional()` (mobile `0058`), qui commande
`search_players`, `record_profile_view` et le dossier CV. L'inscription l'ouvre
desormais seule.

**Il reste exactement deux leviers a l'administration sur un recruteur :
`refuse` et `suspendu`**, et ils ferment reellement cet acces. Ils se posent
depuis l'ecran « Comptes professionnels » — le vider de son sens, c'est
desarmer le back-office.

| Endroit | Avant | Apres |
|---|---|---|
| `admin-queue.ts` | file `professionals` | **retiree** ; il ne reste que les deux files de PIECES |
| `nav-items.ts` | pastille `professionnels` | `badge: undefined` |
| `…/validations/professionnels` | « Comptes professionnels a valider », ouvert sur l'attente | ouvert sur `valide` (`PRO_DEFAULT_STATUS`) |
| `…/validations/export` | — | repli `fallback` pour la file pro aussi |
| `ValidationMetrics` | « les trois files reunies » | **« les deux files de pieces reunies »** |
| Tableau de bord | `pendingProfiles` = pros en attente | **0** — aucune file de comptes ne subsiste |
| Dossier pro, sans piece | « Valider ce compte lui **ouvre** la base joueurs… » | « Ce compte y accede **deja** et peut contacter des joueurs majeurs… » |

⚠️ **Cette derniere ligne est la plus importante du tableau.** L'ancienne phrase
decrivait un geste a retenir ; il n'y a plus de geste, l'acces est deja donne.
La laisser ferait croire a un administrateur qu'il garde une main qu'il n'a
plus. Un test le refuse.

⚠️ **`setDocumentStatus()` n'a pas change de code et a change de portee**,
exactement comme `setIdentityStatus()` : accepter un justificatif ne prepare
plus la validation d'un compte, cela decerne **la coche que voit un joueur dans
la conversation ou ce recruteur le demarche**. C'est desormais la seule
information qu'un joueur ait sur le serieux de son interlocuteur. Ne jamais
ecrire `professional_profiles` depuis cette action : le trigger RECALCULE
depuis toutes les pieces du compte.

⚠️ **`documents_verified` se lit avec un filet** (`42703`), comme
`identity_verified` : la demander sans repli ferait perdre la liste entiere la
ou `0137` n'est pas appliquee.

**Fige par** les quatre tests professionnels de
`tests/optional-identity.test.cjs`, eprouves par mutation (8 mutations,
8 detections — 16 sur les deux volets).

## A minor's dossier had no exit at all (Nov 2026)

> ⚠️⚠️ **SUPERSEDED IN PART, 2026-11-30 — mobile migration `0135`.** The client
> decided the administration must be able to approve minor accounts outright.
> `trg_check_minor_requires_guardian` is **disarmed**, so nothing below about a
> *blocked* dossier is still true. What stayed: `record_guardian_consent()`
> (0134) is still the only traced path and is still recommended, so the rest of
> this section remains the reference for how it works. The screen's red banner
> became amber, and the ComplianceList verdict went from `danger` to `warning`.
> ⚠️ What `0135` did **not** touch, and must not be read as gone: the 16-year
> floor (`0133`) and the no-direct-messaging rule between a professional and a
> minor (`0132`). Those are what answer App Store 1.3 / 5.1.4.

The schema refuses to move a minor's `player_profiles.status` to `valide`
without a consenting row in `legal_guardians` — a trigger from the original
schema, and the App Store's 1.3 / 5.1.4 rules depend on it. The rule was right.
**Nothing could feed it.**

| consumer | what it did |
|---|---|
| the Expo app | nothing — `grep guardian src/` returns one translation string and one length limit |
| this screen | **read** `legal_guardians` and showed a red warning when it was empty |
| RLS | `legal_guardians_insert_own` opens INSERT **to the player only**; there is a `legal_guardians_admin_update`, and **no `admin_insert`** |

So an administrator clicked "Approuver", Postgres raised its French sentence,
and the account stayed blocked forever. ⚠️ It is also a **Guideline 2.1 (App
Completeness)** risk: an Apple reviewer who registers with a minor's birth date
lands exactly there.

**Client decision, 2026-11-24: the administration records the consent.** That is
the real workflow — it sees the minor in the queue, contacts them, asks for a
parent's ID and agreement, and enters it. The consent therefore arrives by
phone, WhatsApp or email, outside the app.

- The gesture is mobile migration **`0134`**'s `record_guardian_consent()`, a
  `security definer` RPC — ⚠️ **not** an `admin_insert` policy. A policy would
  let the consent be written without saying **who** recorded it or **how**, and
  that trace is the whole difference between an agreement obtained and a box
  ticked. The RPC stamps `reviewed_by`, `reviewed_at` and `consent_channel`
  itself.
- ⚠️ `consent_channel` is **selected with a fallback** (`fetchGuardians()` in the
  page): the column ships with `0134`, which a given project may not have
  applied. Asking for it unguarded makes the whole query answer `42703` and the
  screen loses the legal representative entirely — name, consent, documents —
  over one traceability column. Same degrade-open rule as the moderation
  columns and the avatar lookups.
- ⚠️ The dialog lives in the **rail**, not in a modal. `DossierRail` is an
  `<aside>` precisely because the dossier left `DetailDialog`; a dialog inside a
  dialog fights over focus and Escape.
- ⚠️ The four `hint`s the RPC raises are registered in `BUSINESS_RULE_EN`, and
  `forbidden` carries SQLSTATE **42501** — the same as a real RLS refusal.
  Without the hint, a plain permission error would print the long "missing
  policy" explanation and send the reader hunting in the wrong place.
  `record_guardian_consent` is also in `RPC_MIGRATIONS`, which matters more here
  than elsewhere: **at the time of writing the migration is not applied**, so
  the screen's job is to name the file to apply.

Measured: `npm run build` (the type check) and `npm test` green, plus
`tests/guardian-consent.test.cjs` — five assertions on the real transpiled
`result.ts`, **verified by mutation**: removing the `forbidden` hint makes two
fall (the screen reverts to the RLS tirade), removing the registry entry makes
the migration name disappear, and the positive witness — a *real* RLS refusal
keeping its full explanation — stays green throughout.

⚠️ **Not exercised at runtime.** No admin session has submitted this form, and
it cannot succeed until `0134` is applied to the project.

## Seeing what has been validated (Sept 2026)

Asked as "why don't we see things we have validated in moderation". Because
nothing on the screen ever read the columns that record it.

0089 writes **`moderated_by` and `moderated_at`** alongside `moderation_status`,
stamped by its trigger. The back-office selected neither. Since the admin
journal was removed at the client's request, those two columns are the *only*
trace of who decided and when — so the screen could say "en attente" and
"refusee" but had no way to show, or find, anything that had been approved.

- `selectWithModeration()` now requests them, and `ContentWhy` renders a
  **Validée — date · par X** line, so a decision is visible on the row it was
  taken on.
- The `etat` filter gained **Validée**, which no filter covered before: "En
  ligne" means `is_hidden = false`, which is not the same as "somebody approved
  this".
- ⚠️ **That filter requires `moderated_at is not null`, and the line only
  renders when a trace exists.** 0089 approves all pre-existing content by
  default (`default 'approuve'`, then the default flips to `en_attente`), with
  no decider and no date. Showing "Validée" on those rows would present a
  migration default as a human decision, and filtering on
  `moderation_status = 'approuve'` alone would return the entire pre-0089
  archive as "things you validated".
- Verified against the live project that both columns exist, with the negative
  control described under the six-axis section: an invented column answers
  `42703` before RLS, `moderated_by` answers `42501`.


## The selectable queues run full width (Sept 2026)

Client request. `/admin/validations/joueurs` and `…/professionnels` were a
12-column grid — queue on `col-span-8`, `DossierRail` on `col-span-4` — so the
queue that carries the **multiple selection** (checkboxes, identity, position,
document, timestamp and the quick decisions) had two thirds of the usable
width. The queue now takes the whole width and the dossier reads **underneath**
it: you pick in the list, then you read the file.

Three things came with it, and none is cosmetic:

- **`DossierRail` lost `xl:sticky xl:top-4` and `self-start`.** Sticky existed
  because it was a column beside a longer list and had to stay in view while
  you scrolled it; under the list it sticks to nothing. `self-start` would
  shrink it to its content width inside a flex column.
- **`<main>` gained `xl:px-8`.** 20 px of padding was fine for a
  two-thirds-width panel; a full-width table pressed against the edge on a
  large screen. Vertical rhythm is untouched.
- Measured 768 → 1920 against the compiled stylesheet: at 1280 the queue goes
  from ~640 px to 960 px, `document.scrollWidth` never exceeds `clientWidth`,
  and below `xl` the table keeps scrolling inside its own
  `overflow-x-auto` as before.

⚠️ **What this does not solve**: `DossierRail`'s children were written for a
narrow column and now stack down a very wide card. That reads sparse at 1600 px
and probably wants a multi-column pass — but the right number of columns
depends on what the dossier actually holds for a real player, which cannot be
seen without an admin session. Left alone rather than guessed at.


---

## La file des demandes de contact (migration mobile `0140`, 2026-12-21)

**Décision client.** Un professionnel ne peut plus écrire à un joueur de sa propre initiative. Il
dépose une demande depuis l'application ; l'administration la voit ici **avec les deux profils**,
et seule une acceptation ouvre la messagerie entre ces deux comptes.

| Pièce | Où |
|---|---|
| Écran | `app/[locale]/admin/validations/contacts/page.tsx` |
| Action | `lib/actions/contact-requests.ts` → RPC `admin_review_contact_request` |
| File / pastille | `lib/queries/admin-queue.ts` (`contacts`), `components/admin/nav-items.ts` |
| Entrée de rail | **premier niveau**, sous « Validations » — pas dans ses enfants (voir ci-dessous) |
| Comptage + temps réel | `supabase/migrations/202612210001_queue_contact_requests.sql` |
| Contrats | `tests/contact-requests.test.cjs` (6 tests, éprouvés par mutation) |

### ⚠️⚠️ Pourquoi l'entrée est au PREMIER NIVEAU du rail

Elle a vécu une heure comme cinquième enfant du groupe « Validations », et elle était
**invisible**. `components/nav-main.tsx` n'ouvre un groupe que si la route courante commence par
son `href` : la file ne se montrait donc qu'à quelqu'un **déjà** dans « Validations » —
c'est-à-dire à personne, puisque c'est justement le rail qui doit y mener. Le client l'a signalé
en une phrase : « where is it in the ui, i can't find it ».

Deux conséquences à ne pas défaire :

* l'entrée porte une `permission` (`verifications.review`), ce qui est le marqueur d'un item de
  premier niveau — les enfants n'en portent pas. `tests/contact-requests.test.cjs` le vérifie, et
  la mutation « redescendre dans les enfants » le fait tomber ;
* la pastille du groupe « Validations » **ne compte plus** `contacts` : un groupe qui ne contient
  plus la file imprimerait son chiffre une seconde fois, à un endroit qui ne mène nulle part.

### ⚠️ Ce qui distingue cette file des deux autres

**Elle bloque quelqu'un.** Un justificatif non examiné ne gêne personne : le compte est actif
depuis `0137`. Ici, tant que la demande dort, deux personnes ne peuvent pas se parler — et le
recruteur **a payé son abonnement pour cela**. Le délai de traitement est une promesse
commerciale, pas seulement du confort.

### ⚠️ Trois pièges, dont deux déjà payés

1. **Le statut accepté s'écrit `accepte`, pas `valide`.** C'est le piège que
   `lib/queries/validations-shared.ts` documente déjà deux fois : PostgREST n'a rien à redire à
   un statut qui n'existe pas, il ne trouve simplement aucune ligne. La file serait **vide sans
   erreur**. D'où le troisième `ValidationScope`, `"contact"`.
2. **On n'écrit jamais dans `contact_requests` directement.** La RLS de `0140` n'ouvre que le
   SELECT à `authenticated` — mais surtout, un UPDATE direct perdrait `reviewed_by`,
   `reviewed_at` et la notification au demandeur, c'est-à-dire la différence entre
   « l'administration a accepté » et « quelqu'un a écrit accepté ». Même arbitrage que
   `record_guardian_consent()` (0134).
3. **`202612210001` remplace `admin_queue_counts()` EN ENTIER.** C'est la seule façon d'y ajouter
   une file, et c'est aussi la façon d'en perdre une sans s'en apercevoir : côté application, une
   clé absente fait simplement retomber sur le comptage requête par requête — qui compte juste,
   et coûte dix allers-retours sur l'écran le plus souvent ouvert. La migration le contrôle
   elle-même, et `tests/contact-requests.test.cjs` relit les treize clés.

### Ce qui rend ce canal défendable, et ce n'est pas cet écran

C'est **`0132`** : aucune messagerie directe professionnel ↔ joueur mineur, dans les deux sens.
La base refuse la demande avant qu'elle n'arrive ici (`minor_recipient`). Ne jamais chercher à
« débloquer » un tel cas depuis le back-office : il n'y a rien à débloquer, la porte est fermée
en amont. L'âge est néanmoins affiché dans le dossier, **en pastille rouge** — une règle qu'on ne
voit jamais s'appliquer finit par ne plus être crue, et une ligne de mineur ici voudrait dire que
la garde a sauté.

### Ce qui n'a PAS été fait

La table n'est pas purgée de ses refus : ils sont la trace de la décision. L'unicité de `0140`
est **partielle**, pour qu'un refus n'enferme personne — la paire peut redemander.

### Voir — et révoquer — ce qui est DÉJÀ accepté (2026-12-21)

Demande client : « old ones accepted should be in here ». L'écran s'ouvrait sur « en attente »,
et rien ne permettait de voir l'ensemble — donc rien ne permettait de savoir **qui avait déjà le
droit de parler à qui**, ni de le retirer.

Trois ajouts :

* **un filtre « Toutes »**. ⚠️ Ce n'est **pas** un statut de la table : c'est l'absence de filtre.
  Un `.eq("status", "toutes")` ne rendrait aucune ligne — *sans erreur* — et l'écran annoncerait
  « aucune demande » sur une file pleine. C'est le même piège que celui déjà documenté deux fois
  plus haut, et l'appelant doit le traiter à part ;
* **une colonne « État »**, et surtout la distinction qui compte : une acceptation dont
  `reviewed_by` est **nul** n'a été décidée par personne — c'est la reprise du §6 de la migration
  mobile `0140`, qui a autorisé d'office toutes les paires déjà en conversation. Elle s'affiche
  **« Autorisée en bloc »**, en avertissement. Sans cette colonne, l'administration ne sait pas ce
  qu'elle a réellement autorisé, donc ne sait pas quoi révoquer ;
* **la révocation n'a demandé aucun code** : refuser une demande déjà acceptée coupe la
  messagerie, et `admin_review_contact_request()` l'accepte déjà. Le bouton « Refuser » reste
  donc proposé sur les lignes acceptées — un contrat le vérifie, parce qu'un `row.status !==
  "en_attente" ? null` bien intentionné le ferait disparaître.

⚠️ **Conséquence sur la migration `0142`** : elle supprime en bloc les autorisations de reprise.
Maintenant que l'écran les montre et permet de les révoquer une par une, les deux approches se
recouvrent. Choisir — les deux ensemble revient à faire à l'aveugle ce qu'on peut faire en voyant.
