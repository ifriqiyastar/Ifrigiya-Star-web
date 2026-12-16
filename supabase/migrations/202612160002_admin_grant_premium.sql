-- =====================================================================
-- IFRIQIYA STAR — Back-office : offrir un abonnement Premium a un
-- compte, pour une duree choisie ou sans fin.
--
-- CE QUE LE GESTE REMPLACE. Jusqu'ici la fiche d'un compte ne savait
-- que REAGIR a un abonnement existant : « Activer », « Annuler ». Un
-- compte sans ligne dans `subscriptions` — l'immense majorite — ne
-- pouvait pas se voir accorder Premium depuis le back-office ; il
-- fallait ecrire la ligne a la main dans l'editeur SQL de Supabase.
--
-- ⚠️⚠️ POURQUOI UNE FONCTION ET NON DEUX ECRITURES DEPUIS L'APPLICATION.
-- `uq_one_active_subscription_per_profile` (index unique partiel sur
-- `status = 'active'`) interdit deux abonnements actifs pour un meme
-- compte. Accorder Premium a donc DEUX temps : clore l'abonnement en
-- cours, puis inserer le nouveau. Faits depuis l'application, ces deux
-- temps sont deux requetes HTTP distinctes : si la seconde echoue — RLS,
-- reseau, offre invalide — le compte reste avec l'ancien abonnement
-- annule et AUCUN nouveau. L'administrateur aurait retire un acces en
-- croyant en offrir un. Ici les deux temps sont une seule transaction :
-- soit les deux, soit aucun.
--
-- ⚠️ `security invoker` — LE DEFAUT, ET C'EST VOULU. La regle du depot
-- interdit de router par `service_role` un geste que Postgres doit
-- arbitrer sur l'identite de l'appelant : `service_role` contourne la
-- RLS *et* rend `auth.uid()` nul. Cette fonction ne contourne rien :
-- elle s'appuie sur la policy `subscriptions_admin_full` (all-in-one),
-- qui exige `public.is_admin()`. Un non-administrateur qui l'appellerait
-- se heurterait a la RLS meme si le garde ci-dessous disparaissait.
-- Aucune colonne de `subscriptions` n'ayant de privilege revoque a
-- `authenticated` (contrairement a `profiles` en 0025 ou aux colonnes de
-- statut en 0050), `security definer` ne servirait a rien ici.
--
-- ⚠️ AUCUNE LIGNE DE PAIEMENT N'EST ECRITE. Un Premium offert n'a rien
-- encaisse : poser une ligne dans `payments` ferait entrer zero dinar
-- dans le releve, ou pire un montant jamais percu, et les revenus du
-- tableau de bord cesseraient d'etre ce que la plateforme a encaisse.
-- La trace du geste vit dans l'abonnement lui-meme — `starts_at`,
-- `ends_at`, `auto_renew` a faux — et dans `log_admin_action()` cote
-- application.
--
-- ⚠️ `auto_renew` EST POSE A FAUX. Un abonnement offert ne se renouvelle
-- pas tout seul : a `ends_at`, il s'arrete. « Sans fin » s'ecrit
-- `ends_at is null`, qui est deja la convention de tout le schema mobile
-- — `search_players()`, `can_message()`, `is_validated_professional()`
-- testent tous `(s.ends_at is null or s.ends_at > now())`. Aucune de ces
-- fonctions n'a donc besoin d'etre touchee : un Premium sans fin y est
-- valide par construction.
--
-- Colonnes verifiees contre la base reelle le 2026-12-16 par sonde
-- PostgREST anonyme (`42703` pour une colonne absente, `42501` sur
-- `is_admin()` pour une colonne presente) : `subscriptions.profile_id`,
-- `.plan_id`, `.status`, `.starts_at`, `.ends_at`, `.auto_renew`,
-- `.cancelled_at` ; `subscription_plans.code`, `.target_role`,
-- `.billing_period_months`, `.is_active`.
--
-- Idempotent.
-- =====================================================================

create or replace function public.admin_grant_premium(
  p_profile_id uuid,
  p_plan_id    uuid,
  p_months     integer default null
)
returns uuid
language plpgsql
volatile
set search_path = public
as $$
declare
  v_role    public.user_role;
  v_plan    public.subscription_plans%rowtype;
  v_ends_at timestamptz;
  v_id      uuid;
begin
  -- Le garde explicite double la RLS : il refuse AVANT d'avoir rien
  -- ecrit, avec un message lisible, la ou la policy refuserait au
  -- milieu de la transaction avec « new row violates row-level
  -- security policy ».
  if not public.is_admin() then
    raise exception 'Cette action est reservee aux administrateurs.'
      using errcode = '42501', hint = 'forbidden';
  end if;

  -- Dix ans de borne haute. Ce n'est pas une limite produit mais un
  -- garde-fou de saisie : « sans fin » a sa propre valeur (null), donc
  -- un nombre de mois demesure ne peut etre qu'une erreur.
  if p_months is not null and (p_months < 1 or p_months > 120) then
    raise exception 'La duree doit etre comprise entre 1 et 120 mois.'
      using errcode = '42501', hint = 'premium_duration_invalid';
  end if;

  select p.role into v_role from public.profiles p where p.id = p_profile_id;
  if v_role is null then
    raise exception 'Ce compte est introuvable.'
      using errcode = '42501', hint = 'premium_profile_missing';
  end if;

  select * into v_plan from public.subscription_plans where id = p_plan_id;
  if v_plan.id is null then
    raise exception 'Cette offre est introuvable.'
      using errcode = '42501', hint = 'premium_plan_missing';
  end if;

  -- ⚠️ L'OFFRE DOIT S'ADRESSER AU TYPE DE COMPTE. Rien dans le schema
  -- ne l'impose : `subscriptions.plan_id` est une simple cle etrangere,
  -- et une offre professionnelle posee sur un joueur serait acceptee
  -- par la base. Elle donnerait a ce joueur les droits lus par
  -- `current_plan_features()` — dont l'acces a la base joueurs. Un
  -- choix malheureux dans une liste deroulante ne doit pas pouvoir
  -- ouvrir une porte.
  if v_plan.target_role <> v_role then
    raise exception 'Cette offre ne s''adresse pas a ce type de compte.'
      using errcode = '42501', hint = 'premium_plan_role_mismatch';
  end if;

  if not v_plan.is_active then
    raise exception 'Cette offre n''est plus proposee.'
      using errcode = '42501', hint = 'premium_plan_inactive';
  end if;

  v_ends_at := case
    when p_months is null then null
    else now() + (p_months || ' months')::interval
  end;

  -- Clore l'abonnement en cours : l'index unique partiel n'en tolere
  -- qu'un seul actif. `annulee` et non `expiree` — il ne s'est pas
  -- eteint tout seul, il a ete remplace par une decision.
  update public.subscriptions
     set status = 'annulee',
         cancelled_at = now()
   where profile_id = p_profile_id
     and status = 'active';

  insert into public.subscriptions
    (profile_id, plan_id, status, starts_at, ends_at, auto_renew)
  values
    (p_profile_id, p_plan_id, 'active', now(), v_ends_at, false)
  returning id into v_id;

  return v_id;
end;
$$;

comment on function public.admin_grant_premium(uuid, uuid, integer) is
  'Accorde une offre a un compte depuis le back-office, pour p_months mois ou sans fin (p_months null). Atomique : clot l''abonnement actif et pose le nouveau dans la meme transaction, ce que deux requetes applicatives ne peuvent pas garantir. N''ecrit aucun paiement.';

-- Le grant par defaut d'une fonction est a PUBLIC (=X dans l'ACL), pas a
-- `anon` : revoquer `anon` seul ne ferait rien, puisqu'il herite de
-- PUBLIC. On revoque PUBLIC puis on nomme le seul role voulu — le motif
-- des migrations mobiles 0022 / 0055 / 0057.
revoke all on function public.admin_grant_premium(uuid, uuid, integer) from public;
revoke all on function public.admin_grant_premium(uuid, uuid, integer) from anon;
grant execute on function public.admin_grant_premium(uuid, uuid, integer) to authenticated;
