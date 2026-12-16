-- =====================================================================
-- IFRIQIYA STAR — Back-office : les revenus ne sont plus additionnes au
-- travers des devises.
--
-- ⚠️⚠️ LE DEFAUT CORRIGE, ET IL METTAIT UN FAUX CHIFFRE A L'ECRAN.
-- `payments.currency` existe depuis l'origine (`default 'TND'`) et n'etait
-- regarde NULLE PART : les revenus sommaient `amount` toutes devises
-- confondues, puis l'ecran formatait le total en TND.
--
-- Mesure sur le projet le 2026-12-16 : les seize paiements aboutis sont
-- tous en **USD**, 3,36 chacun. « Revenus encaisses » affichait donc
-- « 54 TND » pour 53,76 USD — la bonne somme sous la MAUVAISE unite. Le
-- melange, lui, n'attendait qu'un paiement : un reglement de 25 TND est
-- deja enregistre et n'echappe au total que parce que son statut
-- (`active_manuellement`) sort de la definition du revenu, qui ne compte
-- que « reussi ». Le jour ou un paiement TND aboutit, les deux devises
-- s'additionnent sous une seule etiquette.
--
-- ⚠️ ADDITIONNER DEUX DEVISES DEMANDE UN TAUX DE CHANGE, et il n'y en a pas
-- dans ce schema. En inventer un mettrait a l'ecran un chiffre venu de
-- nulle part — exactement ce que la regle du depot interdit : tout nombre
-- affiche vient d'une requete. La fonction ne somme donc jamais au travers :
--
--   revenue_series     une ligne par pas de temps ET PAR DEVISE
--                      (`currency` ajoute a chaque ligne). La trame du
--                      temps est croisee avec les devises encaissees, pour
--                      que deux devises de rythmes differents donnent deux
--                      series de meme longueur.
--   revenue_previous   le total de la fenetre precedente, par devise : une
--                      evolution se calcule entre deux montants de MEME
--                      unite, ou pas du tout.
--
-- `revenue_previous_total` reste rendue, inchangee et toujours sommee au
-- travers, pour ne pas casser un appelant qui n'aurait pas suivi. Elle ne
-- doit plus etre lue.
--
-- ⚠️ LE REPLI NE SAIT PAS VENTILER. Sans `admin_dashboard_counts()`,
-- l'ecran retombe sur la vue mobile `admin_dashboard_revenue`, qui ne
-- porte pas de devise. L'application rend alors `currency: null` et le
-- dit, plutot que d'attribuer d'office une devise a un total qui en
-- melange peut-etre plusieurs.
--
-- Colonnes verifiees contre la base reelle le 2026-12-16 par sonde
-- PostgREST : `payments.currency` presente, valeurs observees TND et USD.
--
-- Signature inchangee.
--
-- Idempotent.
-- =====================================================================

create or replace function public.admin_dashboard_counts(
  p_period_days   integer default 30,
  p_signup_step   text    default null
)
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
  -- Les quatre vues d'inscriptions, calculees par `admin_signup_series()`.
  v_signup jsonb;
begin
  if not public.is_admin() then
    raise exception 'acces refuse' using errcode = '42501';
  end if;

  -- ⚠️ LE FENETRAGE DES INSCRIPTIONS VIT DANS `admin_signup_series()`,
  -- une seule fois, et cette fonction-ci l'appelle — quatre fois pour les
  -- quatre vues, une cinquieme pour le pas demande. Le recopier ici en
  -- aurait fait deux implementations d'une meme regle, qui finissent
  -- toujours par diverger.
  v_signup := public.admin_signup_series(p_signup_step);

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
  -- ⚠️⚠️ GROUPE PAR DEVISE. `payments.currency` existe depuis l'origine et
  -- n'etait regarde nulle part : les montants etaient additionnes toutes
  -- devises confondues puis affiches en TND. Seize paiements a 3,36 USD et
  -- un a 25 TND donnaient « 78,76 TND » — un nombre qui ne mesure aucune
  -- quantite reelle. Additionner deux devises demande un taux de change ;
  -- il n'y en a pas dans ce schema, et en inventer un mettrait a l'ecran un
  -- chiffre venu de nulle part. On ne somme donc jamais au travers : chaque
  -- devise porte sa propre ligne, et l'ecran les montre separement.
  revenue as (
    select
      date_trunc(v_unit, p.paid_at) as bucket,
      p.currency,
      p.payment_type,
      sum(p.amount)                 as amount,
      count(*)                      as transactions
    from public.payments p
    where p.status = 'reussi'
      and p.paid_at >= v_from
    group by 1, 2, 3
  ),
  -- Les devises reellement encaissees sur la fenetre. Elles croisent la
  -- trame du temps pour que chaque devise ait une colonne a chaque pas, y
  -- compris la ou elle n'a rien encaisse — sans quoi deux devises aux
  -- rythmes differents donneraient deux graphiques de longueurs
  -- differentes.
  currencies as (
    select distinct p.currency
    from public.payments p
    where p.status = 'reussi'
      and p.paid_at >= v_from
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
    -- ⚠️ CHAQUE LIGNE PORTE SA DEVISE. L'appelant groupe par devise et
    -- n'additionne jamais au travers ; une ligne sans devise serait de
    -- nouveau un montant sans unite.
    'revenue_series', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'bucket',         b.bucket,
            'currency',       c.currency,
            'abonnement',     coalesce(a.amount, 0),
            'scout_day',      coalesce(s.amount, 0),
            'abonnement_tx',  coalesce(a.transactions, 0),
            'scout_day_tx',   coalesce(s.transactions, 0)
          )
          order by c.currency, b.bucket
        ),
        '[]'::jsonb
      )
      from buckets b
      cross join currencies c
      left join revenue a
        on a.bucket = b.bucket and a.currency = c.currency and a.payment_type = 'abonnement'
      left join revenue s
        on s.bucket = b.bucket and s.currency = c.currency and s.payment_type = 'scout_day'
    ),
    -- La fenetre precedente, elle aussi par devise : une evolution se
    -- calcule entre deux montants de MEME unite, ou pas du tout.
    'revenue_previous', (
      select coalesce(
        jsonb_agg(jsonb_build_object('currency', t.currency, 'total', t.total)
                  order by t.currency),
        '[]'::jsonb
      )
      from (
        select p.currency, sum(p.amount) as total
        from public.payments p
        where p.status = 'reussi'
          and p.paid_at >= v_previous
          and p.paid_at <  v_from
        group by p.currency
      ) t
    ),
    -- Conservee, inchangee, pour un appelant qui n'aurait pas suivi. ⚠️ Elle
    -- additionne les devises : ne plus la lire.
    'revenue_previous_total', (
      select coalesce(sum(p.amount), 0)
      from public.payments p
      where p.status = 'reussi'
        and p.paid_at >= v_previous
        and p.paid_at <  v_from
    ),
    -- ⚠️⚠️ LES QUATRE VUES PARTENT ENSEMBLE, ET C'EST TOUT L'INTERET.
    -- Le selecteur de pas naviguait : chaque clic faisait re-rendre la page
    -- ENTIERE cote serveur — deux secondes de reseau mesurees sur une
    -- connexion chaude — pour redessiner un seul panneau. Les quatre series
    -- tiennent dans une cinquantaine de petits objets, soit bien moins que
    -- le cout d'un aller-retour : elles voyagent donc toutes, une fois, et
    -- changer de pas ne recharge plus rien.
    'signup_views', jsonb_build_object(
      'jour',    public.admin_signup_series('jour'),
      'semaine', public.admin_signup_series('semaine'),
      'mois',    public.admin_signup_series('mois'),
      'annee',   public.admin_signup_series('annee')
    ),
    -- Les cles d'une seule vue restent rendues : un appelant qui n'aurait
    -- pas suivi continue de lire le pas qu'il demande.
    'signup_bucket', v_signup->>'bucket',
    'signup_step', v_signup->>'step',
    'signup_from', v_signup->>'from',
    'signup_series', v_signup->'series',
    'signup_previous_total', v_signup->'previous_total',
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

comment on function public.admin_dashboard_counts(integer, text) is
  'Les lectures du tableau de bord du back-office en une. Revenus fenetres sur p_period_days et VENTILES PAR DEVISE (jamais sommes au travers : il n''existe pas de taux de change dans ce schema) ; inscriptions rendues pour les quatre pas a la fois.';

revoke all on function public.admin_dashboard_counts(integer, text) from public;
revoke all on function public.admin_dashboard_counts(integer, text) from anon;
grant execute on function public.admin_dashboard_counts(integer, text) to authenticated;
