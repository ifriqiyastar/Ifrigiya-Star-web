-- =====================================================================
-- IFRIQIYA STAR — Back-office : les inscriptions dans le temps.
--
-- CE QUE LA MIGRATION AJOUTE. `admin_dashboard_counts()` savait dire
-- combien de comptes existent (`get_admin_dashboard()` rend un total par
-- type) et combien se sont connectes recemment, mais jamais COMBIEN DE
-- COMPTES ONT ETE CREES, ni quand. Le tableau de bord ne pouvait donc
-- pas montrer la croissance : il montrait un parc, c'est-a-dire une
-- photo, la ou l'ecran annonce « activite ».
--
-- Elle rend quatre cles de plus, et ne retire rien :
--
--   signup_bucket          'jour' | 'semaine' | 'mois' — le meme pas que
--                          les revenus, choisi par la meme regle.
--   signup_from            la borne basse REELLE de la fenetre, calee sur
--                          un pas entier. C'est elle que l'ecran affiche,
--                          pas la duree cliquee : une barre etiquetee
--                          « 15 dec. » qui ne contiendrait que
--                          l'apres-midi du 15 se lirait comme une journee
--                          entiere en chute.
--   signup_series          une ligne PAR PAS DE TEMPS — y compris les pas
--                          sans inscription, a zero. Un graphique qui
--                          saute les jours vides recolle ses barres et
--                          une interruption s'y lit comme une continuite.
--                          Chaque ligne porte les trois types de compte
--                          separement : joueurs, professionnels,
--                          administrateurs.
--   signup_previous_total  le meme comptage sur la fenetre qui precede
--                          immediatement, de duree ecoulee egale, pour
--                          afficher une evolution.
--   signup_all_time_total  le parc complet, pour dire quelle part s'est
--                          inscrite pendant la fenetre affichee.
--
-- ⚠️ POURQUOI DES CLES `signup_*` PLUTOT QUE REUTILISER `revenue_bucket`
-- ET `revenue_from`, QUI VALENT AUJOURD'HUI LA MEME CHOSE. Parce que
-- l'application doit pouvoir repondre « cette base ne sait pas compter
-- les inscriptions » independamment de « cette base n'a pas de revenus ».
-- Une cle absente n'est pas un zero : c'est la lecon deja payee sur les
-- revenus, ou une serie manquante lue comme zero aurait annonce
-- « aucun revenu » a un projet qui encaisse.
--
-- ⚠️ DEGRADE OUVERT. Un projet dont la base porte la version PRECEDENTE
-- de cette fonction ne rend pas `signup_series` : l'application lit
-- `undefined`, pas zero, et le panneau le dit au lieu de dessiner un
-- graphique plat. Une migration absente retire une fonction, jamais un
-- ecran.
--
-- ⚠️ `profiles.created_at` ET NON `auth.users.created_at`. La fonction
-- est `security definer` mais reste cantonnee au schema `public` : c'est
-- la ligne `profiles` qui fait exister un compte pour le back-office, et
-- c'est elle que tout le reste de l'ecran compte deja. Melanger les deux
-- sources ferait diverger ce graphique du total affiche a cote.
--
-- Colonnes verifiees contre la base reelle le 2026-12-16 par sonde
-- PostgREST anonyme (`42703` pour une colonne absente, `42501` sur
-- `is_admin()` pour une colonne presente) : `profiles.role`,
-- `profiles.created_at`.
--
-- Le corps ci-dessous est celui de 202610230001, cles d'inscription en
-- plus — la fonction est remplacee en entier parce que Postgres ne sait
-- pas en modifier une partie.
--
-- Idempotent.
-- =====================================================================

create or replace function public.admin_dashboard_counts(p_period_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_result jsonb;
  v_days   integer := greatest(coalesce(p_period_days, 30), 1);
  -- Le pas de temps suit la fenetre : une barre par jour pour une
  -- semaine, par semaine pour un mois ou un trimestre, par mois au-dela.
  -- Trente barres journalieres dans une liste de barres horizontales
  -- feraient 1 200 px de haut — le graphique cesserait d'etre lisible
  -- d'un coup d'oeil, ce qui est sa seule raison d'etre.
  v_bucket text := case
    when v_days <= 10  then 'jour'
    when v_days <= 100 then 'semaine'
    else 'mois'
  end;
  v_unit text := case v_bucket
    when 'jour'    then 'day'
    when 'semaine' then 'week'
    else 'month'
  end;
  v_step interval := ('1 ' || v_unit)::interval;
  -- Combien de pas entiers couvrent la duree demandee.
  v_buckets integer := case v_bucket
    when 'jour'    then v_days
    when 'semaine' then ceil(v_days / 7.0)::integer
    else                ceil(v_days / 31.0)::integer
  end;
  -- ⚠️ LA FENETRE EST CALEE SUR DES PAS ENTIERS, et c'est la deuxieme
  -- moitie de la correction. Une fenetre glissante brute
  -- (`now() - 7 jours`) coupe le pas le plus ancien en son milieu : la
  -- barre etiquetee « 15 oct. » n'aurait contenu que l'apres-midi du 15,
  -- et se serait lue comme une journee entiere en chute. On part donc du
  -- debut du plus ancien pas, et c'est cette borne — et non la duree
  -- demandee — que la fonction renvoie, pour que l'ecran annonce la
  -- periode qu'il mesure reellement plutot que celle qu'on a cliquee.
  v_from timestamptz := date_trunc(v_unit, now()) - (v_buckets - 1) * v_step;
  -- La fenetre precedente a EXACTEMENT la meme duree ecoulee, de sorte
  -- que l'evolution compare deux durees egales : le pas en cours est
  -- incomplet des deux cotes, donc il ne biaise rien.
  v_previous timestamptz := v_from - (now() - v_from);
begin
  if not public.is_admin() then
    raise exception 'acces refuse' using errcode = '42501';
  end if;

  with next_event as (
    -- Le prochain evenement publie : le bandeau de bas d'ecran. Lu une
    -- fois, et ses inscriptions comptees dans la foulee.
    select id, title, event_date, start_time, location, capacity
    from public.scout_days
    where status = 'publie'
      and event_date >= current_date
    order by event_date
    limit 1
  ),
  approvals as (
    -- Delai d'approbation : l'ecart entre la creation du profil et la
    -- decision, sur les 200 derniers profils valides.
    select created_at, status_updated_at
    from public.player_profiles
    where status = 'valide'
      and status_updated_at is not null
    order by status_updated_at desc
    limit 200
  ),
  plans as (
    select
      pl.id,
      pl.code,
      pl.label,
      pl.target_role,
      pl.price_amount,
      pl.price_currency,
      pl.billing_period_months,
      pl.is_active,
      (
        select count(*)
        from public.subscriptions s
        where s.plan_id = pl.id
          and s.status = 'active'
      ) as active_count
    from public.subscription_plans pl
  ),
  -- Les encaissements de la fenetre, groupes au pas choisi. Meme
  -- definition du revenu que `admin_dashboard_revenue` : statut
  -- « reussi », colonne `amount`, horodatage `paid_at`.
  revenue as (
    select
      date_trunc(v_unit, p.paid_at) as bucket,
      p.payment_type,
      sum(p.amount)                 as amount,
      count(*)                      as transactions
    from public.payments p
    where p.status = 'reussi'
      and p.paid_at >= v_from
    group by 1, 2
  ),
  -- ⚠️ LA TRAME DU TEMPS, pas seulement les pas qui ont du revenu. Une
  -- semaine sans encaissement doit apparaitre a zero : sinon le
  -- graphique recolle les barres et une interruption se lit comme une
  -- continuite.
  buckets as (
    select generate_series(
      v_from,
      date_trunc(v_unit, now()),
      v_step
    ) as bucket
  ),
  -- Les comptes CREES dans la fenetre, groupes au meme pas que les
  -- revenus. `profiles.created_at` et non `auth.users.created_at` : c'est
  -- la ligne metier qui fait exister un compte pour le back-office, et
  -- c'est la seule des deux que cette fonction peut lire.
  signups as (
    select
      date_trunc(v_unit, p.created_at) as bucket,
      p.role,
      count(*)                         as total
    from public.profiles p
    where p.created_at >= v_from
    group by 1, 2
  )
  select jsonb_build_object(
    'visible_players', (
      select count(*) from public.player_profiles
      where is_visible and status = 'valide'
    ),
    'active_7d', (
      select count(*) from public.profiles
      where last_login_at >= now() - interval '7 days'
    ),
    'active_30d', (
      select count(*) from public.profiles
      where last_login_at >= now() - interval '30 days'
    ),
    'active_period', (
      select count(*) from public.profiles
      where last_login_at >= v_from
    ),
    'pending_reports', (
      select count(*) from public.reports where status = 'en_attente'
    ),
    'docs_pending', (
      select count(*) from public.professional_documents where status = 'en_attente'
    ),
    'payments_total', (select count(*) from public.payments),
    'payments_succeeded', (
      select count(*) from public.payments
      where status in ('reussi', 'active_manuellement')
    ),
    -- Le meme taux, mais sur la fenetre affichee. `created_at` et non
    -- `paid_at` : un paiement qui n'a jamais abouti n'a pas de
    -- `paid_at`, et c'est precisement celui que le taux doit compter au
    -- denominateur.
    'payments_period_total', (
      select count(*) from public.payments where created_at >= v_from
    ),
    'payments_period_succeeded', (
      select count(*) from public.payments
      where created_at >= v_from
        and status in ('reussi', 'active_manuellement')
    ),
    'revenue_bucket', v_bucket,
    'revenue_from', v_from,
    'revenue_series', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'bucket',         b.bucket,
            'abonnement',     coalesce(a.amount, 0),
            'scout_day',      coalesce(s.amount, 0),
            'abonnement_tx',  coalesce(a.transactions, 0),
            'scout_day_tx',   coalesce(s.transactions, 0)
          )
          order by b.bucket
        ),
        '[]'::jsonb
      )
      from buckets b
      left join revenue a on a.bucket = b.bucket and a.payment_type = 'abonnement'
      left join revenue s on s.bucket = b.bucket and s.payment_type = 'scout_day'
    ),
    'revenue_previous_total', (
      select coalesce(sum(p.amount), 0)
      from public.payments p
      where p.status = 'reussi'
        and p.paid_at >= v_previous
        and p.paid_at <  v_from
    ),
    -- ⚠️ LES INSCRIPTIONS ONT LEURS PROPRES CLES DE FENETRE, bien
    -- qu'elles vaillent aujourd'hui exactement `revenue_bucket` et
    -- `revenue_from`. Les deux series se lisent separement cote
    -- application : faire dependre le graphique des inscriptions d'une
    -- cle nommee « revenue » le casserait le jour ou l'une des deux
    -- fenetres bougerait, et surtout empecherait de distinguer « cette
    -- base ne sait pas compter les inscriptions » de « elle n'a pas de
    -- revenus ».
    'signup_bucket', v_bucket,
    'signup_from', v_from,
    'signup_series', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'bucket',          b.bucket,
            'joueurs',         coalesce(j.total, 0),
            'professionnels',  coalesce(pr.total, 0),
            'administrateurs', coalesce(ad.total, 0)
          )
          order by b.bucket
        ),
        '[]'::jsonb
      )
      from buckets b
      left join signups j  on j.bucket  = b.bucket and j.role  = 'player'
      left join signups pr on pr.bucket = b.bucket and pr.role = 'professional'
      left join signups ad on ad.bucket = b.bucket and ad.role = 'admin'
    ),
    -- Meme duree ecoulee, juste avant la fenetre : l'evolution compare
    -- deux durees egales, comme pour les revenus.
    'signup_previous_total', (
      select count(*) from public.profiles p
      where p.created_at >= v_previous
        and p.created_at <  v_from
    ),
    -- Le parc total, pour dire quelle part de la base s'est inscrite
    -- pendant la fenetre affichee.
    'signup_all_time_total', (select count(*) from public.profiles),
    'approval_delay_ms', (
      select avg(extract(epoch from (a.status_updated_at - a.created_at)) * 1000)
      from approvals a
      where a.status_updated_at >= a.created_at
    ),
    'next_event', (select to_jsonb(n) from next_event n),
    'next_event_registrations', (
      select count(*)
      from public.scout_day_registrations r
      join next_event n on n.id = r.scout_day_id
      where r.status not in ('annule', 'refuse')
    ),
    'plans', (
      select coalesce(jsonb_agg(to_jsonb(p) order by p.price_amount desc), '[]'::jsonb)
      from plans p
    )
  )
  into v_result;

  return v_result;
end;
$$;

comment on function public.admin_dashboard_counts(integer) is
  'Les lectures du tableau de bord du back-office en une : revenus ET inscriptions fenetres sur la periode demandee. Facultative : l''appelant retombe sur ses requetes d''origine si elle est absente, sur les revenus mensuels et sans courbe d''inscriptions si elle est d''une version anterieure.';

revoke all on function public.admin_dashboard_counts(integer) from public;
grant execute on function public.admin_dashboard_counts(integer) to authenticated;
