-- =====================================================================
-- IFRIQIYA STAR — Back-office : la file des DEMANDES DE CONTACT.
--
-- Decision client du 2026-12-21, posee cote base par la migration mobile
-- `0140_admin_mediated_contact.sql`. Un recruteur ne peut plus ecrire a un
-- joueur de sa propre initiative : il DEMANDE, l'administration voit les deux
-- profils, et seule une demande acceptee ouvre la messagerie.
--
-- Ce fichier ne cree rien : la table `public.contact_requests`, ses policies
-- et les deux RPC viennent du depot MOBILE. Il fait deux choses, et deux
-- seulement :
--
--   1. ajoute la cle `contacts` a `admin_queue_counts()`, pour que la cloche
--      et le rail comptent la file en un seul aller-retour ;
--   2. publie `contact_requests` en temps reel, pour que l'arrivee d'une
--      demande ne se decouvre pas au sondage suivant.
--
-- ⚠️⚠️ CE SCRIPT REMPLACE `public.admin_queue_counts()` EN ENTIER, liste des
-- files comprise — meme avertissement qu'en 202610190001 : rejouer une
-- version ANTERIEURE apres celui-ci perd la nouvelle file, et le perd
-- SILENCIEUSEMENT (cote application, une cle absente fait retomber sur le
-- comptage requete par requete, qui compte juste mais coute dix
-- allers-retours). Toute file ajoutee demain doit l'etre ici, dans la
-- derniere version de la fonction.
--
-- ⚠️ CETTE FONCTION N'EST PAS OBLIGATOIRE. `fetchAdminQueue()` retombe sur
-- ses comptages requete par requete quand elle est absente ou incomplete, la
-- nouvelle file comprise.
--
-- ⚠️ `undefined_table` est deja rattrape par la boucle : tant que la
-- migration mobile 0140 n'est pas posee, `contact_requests` n'existe pas, la
-- file vaut zero et disparait de la cloche. Elle ne casse rien.
--
-- Idempotent.
-- =====================================================================

create or replace function public.admin_queue_counts()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  spec record;
  n bigint;
  result jsonb := '{}'::jsonb;
begin
  if not public.is_admin() then
    raise exception 'acces refuse' using errcode = '42501';
  end if;

  for spec in
    select * from (values
      ('players',
       'select count(*) from public.player_profiles where status = ''en_attente_validation'''),
      ('professionals',
       'select count(*) from public.professional_profiles where status = ''en_attente_validation'''),
      ('documents',
       'select count(*) from public.professional_documents where status = ''en_attente'''),
      ('identity',
       'select count(*) from public.identity_verifications where status = ''en_attente'''),
      -- 0140 — ce qui attend une decision, c'est une demande « en_attente ».
      -- Les demandes acceptees et refusees restent en base (la trace de la
      -- decision), elles ne sont simplement plus du travail.
      ('contacts',
       'select count(*) from public.contact_requests where status = ''en_attente'''),
      ('reports',
       'select count(*) from public.reports where status = ''en_attente'''),
      ('removals',
       'select count(*) from public.reports where status = ''a_valider'''),
      ('posts',
       'select count(*) from public.posts where moderation_status = ''en_attente'' and is_deleted = false'),
      ('comments',
       'select count(*) from public.post_comments where moderation_status = ''en_attente'' and is_deleted = false'),
      ('scoutDays',
       'select count(*) from public.scout_days where status = ''en_attente_validation'''),
      ('deletions',
       'select count(*) from public.profiles where deletion_requested_at is not null'),
      -- ⚠️ `not exists` et non une jointure sur `payments` : voir
      -- 202610190001, dont cette requete est reprise MOT POUR MOT. Ses deux
      -- choix (l'absence plutot que la presence, et `rembourse`/`echoue` qui
      -- ne comptent pas comme vivants) sont tenus par une mesure sur un
      -- Postgres jetable, pas par un raisonnement.
      ('collect',
       'select count(*) from public.scout_day_registrations r
          join public.scout_days d on d.id = r.scout_day_id
         where d.is_paid
           and r.status <> ''annule''
           and not exists (
             select 1 from public.payments p
              where p.scout_day_registration_id = r.id
                and p.status in (''reussi'', ''active_manuellement'', ''en_attente'')
           )'),
      ('paymentsPending',
       'select count(*) from public.payments where status = ''en_attente''')
    ) as t(key, statement)
  loop
    begin
      execute spec.statement into n;
    exception
      -- Table, colonne ou valeur d'enumeration que ce projet n'a pas
      -- encore : la file vaut zero et disparait de la cloche, le reste
      -- des comptages continue.
      when undefined_table or undefined_column or invalid_text_representation then
        n := 0;
    end;
    result := result || jsonb_build_object(spec.key, n);
  end loop;

  return result;
end;
$$;

revoke all on function public.admin_queue_counts() from public;
grant execute on function public.admin_queue_counts() to authenticated;


-- ---------------------------------------------------------------------
-- Temps reel de la nouvelle file.
--
-- ⚠️ SANS CE BLOC, LA CLOCHE N'APPREND LA DEMANDE QU'AU SONDAGE SUIVANT, et
-- c'est le cas qui compte : l'evenement vient de l'application MOBILE (un
-- recruteur touche « Demander a contacter »), aucune action serveur du
-- back-office n'est jouee, donc rien ne revalide l'ecran. Regle posee par
-- `202609090001_realtime_admin_queue.sql` — et un abonnement
-- `postgres_changes` sur une table non publiee **reussit sans rien livrer**,
-- il n'y a aucune erreur a observer.
--
-- `replica identity full` pour la meme raison que la-bas : le signal est
-- aussi bien un INSERT (une demande arrive) qu'un UPDATE (l'administration
-- tranche), et sans l'ancienne version de la ligne un UPDATE peut etre ecarte
-- a la reevaluation du RLS. Le volume est celui d'une decision humaine,
-- pas d'un flux comme `public.messages`.
--
-- ⚠️ Tant que 0140 n'est pas posee, la table n'existe pas : on le DIT et on
-- continue, plutot que d'echouer. Rejouer ce fichier apres 0140 publiera la
-- table.
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('public.contact_requests') is null then
    raise notice 'public.contact_requests absente : appliquer d''abord la migration mobile 0140, puis rejouer ce fichier pour le temps reel.';
    return;
  end if;

  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
    raise notice 'Publication supabase_realtime creee.';
  end if;

  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'contact_requests'
  ) then
    alter publication supabase_realtime add table public.contact_requests;
    raise notice 'contact_requests ajoutee a supabase_realtime.';
  else
    raise notice 'contact_requests etait deja publiee.';
  end if;

  alter table public.contact_requests replica identity full;
end $$;


-- ---------------------------------------------------------------------
-- Controles
-- ---------------------------------------------------------------------
do $$
declare
  v_src text;
begin
  v_src := pg_get_functiondef('public.admin_queue_counts()'::regprocedure);

  -- 1 — la nouvelle file est dans la fonction.
  if position('''contacts''' in v_src) = 0 then
    raise exception 'admin_queue_counts() ne compte pas la file « contacts ».';
  end if;

  -- 2 — ⚠️ TEMOIN DE NON-REGRESSION. Remplacer la fonction en entier est la
  -- seule facon d'y ajouter une file, et c'est aussi la facon de perdre les
  -- autres sans s'en apercevoir. On verifie donc que les DOUZE files
  -- precedentes sont toujours la.
  if position('''collect''' in v_src) = 0
     or position('''paymentsPending''' in v_src) = 0
     or position('''deletions''' in v_src) = 0
     or position('''scoutDays''' in v_src) = 0
     or position('''comments''' in v_src) = 0
     or position('''posts''' in v_src) = 0
     or position('''removals''' in v_src) = 0
     or position('''reports''' in v_src) = 0
     or position('''identity''' in v_src) = 0
     or position('''documents''' in v_src) = 0 then
    raise exception 'admin_queue_counts() a PERDU une file en route — relire 202610190001 avant de continuer.';
  end if;

  -- 3 — le droit d'appel, sans lequel la cloche retombe en silence sur dix
  -- allers-retours.
  if not has_function_privilege('authenticated', 'public.admin_queue_counts()', 'execute') then
    raise exception 'admin_queue_counts() n''est plus executable par authenticated.';
  end if;

  raise notice 'File « contacts » : les 3 controles sont au vert.';
end $$;
