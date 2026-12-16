-- =====================================================================
-- IFRIQIYA STAR — Back-office : les quatre vues d'inscriptions partent
-- ensemble, pour que changer de pas ne recharge plus la page.
--
-- ⚠️⚠️ LE DEFAUT CORRIGE. Le selecteur « Jour / Semaine / Mois / Annee »
-- etait fait de LIENS : chaque clic naviguait, donc faisait re-rendre la
-- page entiere cote serveur — `get_admin_dashboard()`,
-- `admin_dashboard_counts()`, le comptage des files — pour redessiner UN
-- panneau. Deux secondes de reseau mesurees sur une connexion chaude,
-- douze sur une froide, pour regrouper quarante-huit lignes. Le reste de
-- l'ecran se recalculait a l'identique et se redessinait pour rien.
--
-- Les quatre series tiennent dans une cinquantaine de petits objets — 24
-- heures + 4 semaines + 12 mois + au plus 10 annees, quatre entiers
-- chacun. C'est bien moins que le cout d'un seul aller-retour vers une
-- base distante. Elles voyagent donc TOUTES, une fois, avec le reste du
-- tableau de bord, et le changement de pas devient un changement d'etat
-- local : instantane, sans requete, sans re-rendu du reste.
--
-- CE QUE LA MIGRATION AJOUTE :
--
--   public.admin_signup_series(step)   le fenetrage des inscriptions,
--                                      extrait dans SA PROPRE fonction.
--                                      Il etait jusqu'ici recopie dans le
--                                      corps de `admin_dashboard_counts()` ;
--                                      l'appeler quatre fois imposait de
--                                      choisir entre quatre copies et une
--                                      extraction. Deux implementations
--                                      d'une meme regle finissent toujours
--                                      par diverger.
--
--   signup_views                       un objet { jour, semaine, mois,
--                                      annee }, chacun portant bucket,
--                                      step, from, series et
--                                      previous_total.
--
-- Les cles d'une seule vue (`signup_bucket`, `signup_step`, `signup_from`,
-- `signup_series`, `signup_previous_total`) restent rendues, inchangees :
-- un appelant qui n'aurait pas suivi continue de lire le pas qu'il demande.
-- `signup_all_time_total` reste au niveau de la ligne — c'est le parc, il
-- ne depend d'aucune fenetre.
--
-- ⚠️ `admin_signup_series()` EST `security definer` ET PORTE SON PROPRE
-- GARDE. Elle lit `public.profiles` sans RLS ; sans `is_admin()` en tete et
-- sans revocation a `public`/`anon`, n'importe quelle session authentifiee
-- pourrait compter les inscriptions de la plateforme. Le garde de la
-- fonction appelante ne protege pas une fonction appelable directement.
--
-- Signature de `admin_dashboard_counts` inchangee.
--
-- Idempotent.
-- =====================================================================

create or replace function public.admin_signup_series(p_step text default 'semaine')
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_step    text := lower(coalesce(p_step, 'semaine'));
  v_unit    text;
  v_count   integer;
  v_unit_fr text;
  v_step_fr text;
  v_from    timestamptz;
  v_prev    timestamptz;
  v_result  jsonb;
begin
  if not public.is_admin() then
    raise exception 'acces refuse' using errcode = '42501';
  end if;

  -- ⚠️ CHAQUE PAS EMPORTE SA FENETRE. Un pas sans fenetre assortie rend
  -- soit une colonne unique (par annee sur trente jours), soit trois cent
  -- soixante-cinq (par jour sur douze mois) : un selecteur qui laisse
  -- produire l'un ou l'autre n'est pas un filtre, c'est un piege.
  -- Un pas inconnu retombe sur la semaine plutot que de lever : une URL
  -- mal tapee ne doit pas faire disparaitre le tableau de bord.
  case v_step
    when 'jour'  then v_unit := 'hour';  v_count := 24;
    when 'mois'  then v_unit := 'month'; v_count := 12;
    when 'annee' then
      v_unit := 'year';
      -- Le pas annuel part de la PREMIERE inscription : une fenetre figee
      -- afficherait des annees ou la plateforme n'existait pas, et un zero
      -- y signifierait « personne ne s'est inscrit », ce qui est faux.
      select date_part('year', now())::integer
             - date_part('year', min(p.created_at))::integer
             + 1
        into v_count
        from public.profiles p;
      v_count := least(greatest(coalesce(v_count, 1), 1), 10);
    else v_unit := 'week'; v_count := 4;
  end case;

  -- ⚠️ DEUX LIBELLES, PAS UN : l'UNITE d'une colonne dit comment
  -- l'etiqueter (« 15:00 » et non « 16 dec. »), le PAS dit quel onglet
  -- surligner. Depuis que « jour » se decoupe en heures, les deux ne
  -- coincident plus.
  v_unit_fr := case v_unit
    when 'hour'  then 'heure'
    when 'week'  then 'semaine'
    when 'month' then 'mois'
    else              'annee'
  end;
  v_step_fr := case v_unit
    when 'hour'  then 'jour'
    when 'week'  then 'semaine'
    when 'month' then 'mois'
    else              'annee'
  end;

  -- La fenetre part du DEBUT du plus ancien pas : une colonne qui ne
  -- couvrirait qu'une fraction de pas se lirait comme un pas entier, donc
  -- comme une chute.
  v_from := date_trunc(v_unit, now()) - (v_count - 1) * ('1 ' || v_unit)::interval;
  v_prev := v_from - (now() - v_from);

  with signups as (
    -- `profiles.created_at` et non `auth.users.created_at` : c'est la ligne
    -- metier qui fait exister un compte pour le back-office, et la seule
    -- des deux que cette fonction peut lire.
    select
      date_trunc(v_unit, p.created_at) as bucket,
      p.role,
      count(*)                         as total
    from public.profiles p
    where p.created_at >= v_from
    group by 1, 2
  ),
  frame as (
    -- La trame du temps, pas seulement les pas qui portent quelque chose :
    -- un graphique qui saute les pas vides recolle ses barres, et une
    -- interruption s'y lit comme une continuite.
    select generate_series(
      v_from,
      date_trunc(v_unit, now()),
      ('1 ' || v_unit)::interval
    ) as bucket
  )
  select jsonb_build_object(
    'bucket', v_unit_fr,
    'step',   v_step_fr,
    'from',   v_from,
    'series', (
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
      from frame b
      left join signups j  on j.bucket  = b.bucket and j.role  = 'player'
      left join signups pr on pr.bucket = b.bucket and pr.role = 'professional'
      left join signups ad on ad.bucket = b.bucket and ad.role = 'admin'
    ),
    -- Meme duree ecoulee, juste avant la fenetre : l'evolution compare
    -- deux durees egales.
    'previous_total', (
      select count(*) from public.profiles p
      where p.created_at >= v_prev
        and p.created_at <  v_from
    )
  )
  into v_result;

  return v_result;
end;
$$;

comment on function public.admin_signup_series(text) is
  'Les inscriptions groupees au pas demande (jour = 24 heures, semaine = 4 semaines, mois = 12 mois, annee = depuis la premiere inscription, 10 colonnes au plus), avec la trame des pas vides et le total de la fenetre precedente. Reservee aux administrateurs.';

revoke all on function public.admin_signup_series(text) from public;
revoke all on function public.admin_signup_series(text) from anon;
grant execute on function public.admin_signup_series(text) to authenticated;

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
  'Les lectures du tableau de bord du back-office en une. Revenus fenetres sur p_period_days ; inscriptions rendues pour LES QUATRE pas a la fois (signup_views), afin que le selecteur de pas ne declenche plus de navigation. Les cles d''une seule vue restent rendues pour p_signup_step.';

revoke all on function public.admin_dashboard_counts(integer, text) from public;
revoke all on function public.admin_dashboard_counts(integer, text) from anon;
grant execute on function public.admin_dashboard_counts(integer, text) to authenticated;
