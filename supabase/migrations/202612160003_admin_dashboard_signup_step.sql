-- =====================================================================
-- IFRIQIYA STAR — Back-office : le pas du graphique des inscriptions se
-- choisit a l'ecran (jour / semaine / mois / annee).
--
-- CE QUI CHANGE. Depuis 202612160001, les inscriptions etaient groupees au
-- pas des REVENUS — deduit de la duree demandee par le selecteur de periode
-- (7 j -> jour, 90 j -> semaine, 12 mois -> mois). Aucune combinaison ne
-- permettait donc de voir les inscriptions PAR ANNEE, et un pas journalier
-- n'etait atteignable qu'en reduisant toute la page a sept jours.
--
-- `admin_dashboard_counts()` prend un second parametre, `p_signup_step`, et
-- les inscriptions gagnent leur propre fenetre :
--
--   'jour'     14 derniers jours
--   'semaine'  12 dernieres semaines
--   'mois'     12 derniers mois
--   'annee'    5 dernieres annees
--   absent     le pas et la fenetre des revenus, comme avant
--
-- ⚠️ LA FENETRE SUIT LE PAS, ET C'EST LE POINT. Grouper par annee sur une
-- fenetre de trente jours rendrait UNE colonne ; grouper par jour sur douze
-- mois en rendrait 365, soit un peigne illisible dont aucune etiquette ne
-- tiendrait. Un selecteur de pas qui laisse produire ces deux cas n'est pas
-- un filtre, c'est un piege. Chaque pas porte donc le nombre de colonnes
-- qui se lit — quatorze au plus.
--
-- ⚠️ LE PANNEAU ANNONCE SA PROPRE FENETRE. Les revenus et les comptes
-- actifs restent gouvernes par le selecteur de periode ; les inscriptions
-- ne le sont plus. Deux fenetres sur un meme ecran ne sont honnetes que si
-- chacune est ecrite a cote de ses chiffres — le panneau affiche donc
-- « depuis le … » calcule sur `signup_from`, qui est la borne REELLE, pas
-- une duree supposee.
--
-- ⚠️⚠️ LA FONCTION A UN ARGUMENT DE PLUS, DONC ELLE EST REMPLACEE, PAS
-- SURCHARGEE. Creer `admin_dashboard_counts(integer, text)` a cote de
-- `admin_dashboard_counts(integer)` donnerait DEUX candidates a un appel
-- PostgREST ne nommant que `p_period_days` : la reponse serait alors
-- `PGRST203` (« could not choose the best candidate function »), c'est-a-dire
-- un tableau de bord casse pour avoir ajoute une option. L'ancienne
-- signature est donc retiree d'abord.
--
-- L'appelant tente l'appel a deux arguments et retombe sur un argument si
-- la base ne connait pas encore la nouvelle signature : une migration
-- absente retire le selecteur de pas, jamais l'ecran.
--
-- Un pas inconnu n'est pas refuse : il retombe sur le pas des revenus. Une
-- URL mal tapee ne doit pas faire disparaitre le tableau de bord.
--
-- Idempotent.
-- =====================================================================

drop function if exists public.admin_dashboard_counts(integer);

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
  -- ⚠️ LES INSCRIPTIONS ONT DESORMAIS LEUR PROPRE FENETRE. Le pas est
  -- choisi a l'ecran (jour / semaine / mois / annee) et non plus deduit de
  -- la duree demandee ; la fenetre suit ce pas, pour que le graphique
  -- montre toujours un nombre de colonnes lisible — quatorze jours, douze
  -- semaines, douze mois ou cinq annees. Sans `p_signup_step`, tout se
  -- comporte comme avant : le pas et la fenetre des revenus.
  v_sstep  text := lower(coalesce(p_signup_step, ''));
  v_sunit  text;
  v_scount integer;
  v_sstep_fr text;
  v_sfrom  timestamptz;
  v_sprev  timestamptz;
begin
  if not public.is_admin() then
    raise exception 'acces refuse' using errcode = '42501';
  end if;

  -- Un pas inconnu n'est pas une erreur : il retombe sur le pas des
  -- revenus. L'ecran ne peut en envoyer que quatre, mais la fonction est
  -- appelable autrement, et refuser ici ferait disparaitre tout le tableau
  -- de bord pour un parametre d'URL mal tape.
  case v_sstep
    when 'jour'    then v_sunit := 'day';   v_scount := 14;
    when 'semaine' then v_sunit := 'week';  v_scount := 12;
    when 'mois'    then v_sunit := 'month'; v_scount := 12;
    when 'annee'   then v_sunit := 'year';  v_scount := 5;
    else                v_sunit := v_unit;  v_scount := v_buckets;
  end case;

  v_sstep_fr := case v_sunit
    when 'day'   then 'jour'
    when 'week'  then 'semaine'
    when 'month' then 'mois'
    else              'annee'
  end;

  -- Meme calage que les revenus : on part du DEBUT du plus ancien pas, pour
  -- qu'aucune colonne ne couvre une fraction de pas en se lisant comme un
  -- pas entier.
  v_sfrom := date_trunc(v_sunit, now()) - (v_scount - 1) * ('1 ' || v_sunit)::interval;
  v_sprev := v_sfrom - (now() - v_sfrom);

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
      date_trunc(v_sunit, p.created_at) as bucket,
      p.role,
      count(*)                          as total
    from public.profiles p
    where p.created_at >= v_sfrom
    group by 1, 2
  ),
  -- La trame du temps des inscriptions, distincte de `buckets` : les deux
  -- series n'ont plus ni le meme pas ni la meme fenetre.
  signup_buckets as (
    select generate_series(
      v_sfrom,
      date_trunc(v_sunit, now()),
      ('1 ' || v_sunit)::interval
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
    -- ⚠️ LES INSCRIPTIONS ONT LEURS PROPRES CLES DE FENETRE, bien
    -- qu'elles vaillent aujourd'hui exactement `revenue_bucket` et
    -- `revenue_from`. Les deux series se lisent separement cote
    -- application : faire dependre le graphique des inscriptions d'une
    -- cle nommee « revenue » le casserait le jour ou l'une des deux
    -- fenetres bougerait, et surtout empecherait de distinguer « cette
    -- base ne sait pas compter les inscriptions » de « elle n'a pas de
    -- revenus ».
    'signup_bucket', v_sstep_fr,
    'signup_from', v_sfrom,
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
      from signup_buckets b
      left join signups j  on j.bucket  = b.bucket and j.role  = 'player'
      left join signups pr on pr.bucket = b.bucket and pr.role = 'professional'
      left join signups ad on ad.bucket = b.bucket and ad.role = 'admin'
    ),
    -- Meme duree ecoulee, juste avant la fenetre : l'evolution compare
    -- deux durees egales, comme pour les revenus.
    'signup_previous_total', (
      select count(*) from public.profiles p
      where p.created_at >= v_sprev
        and p.created_at <  v_sfrom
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

comment on function public.admin_dashboard_counts(integer, text) is
  'Les lectures du tableau de bord du back-office en une. Les revenus sont fenetres sur p_period_days ; les inscriptions ont leur propre pas (p_signup_step : jour / semaine / mois / annee) et la fenetre qui va avec. Facultative : l''appelant retombe sur la signature a un argument, puis sur ses requetes d''origine.';

revoke all on function public.admin_dashboard_counts(integer, text) from public;
revoke all on function public.admin_dashboard_counts(integer, text) from anon;
grant execute on function public.admin_dashboard_counts(integer, text) to authenticated;
