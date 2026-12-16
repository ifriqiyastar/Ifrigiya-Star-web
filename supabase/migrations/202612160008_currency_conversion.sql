-- =====================================================================
-- IFRIQIYA STAR — Back-office : convertir les encaissements dans une
-- devise unique, a un taux QUI EST UNE DONNEE.
--
-- CE QUE LA MIGRATION AJOUTE. Le depot sait depuis 202612160007 ventiler
-- les revenus par devise et ne jamais les additionner au travers, faute de
-- taux de change. Le client veut un total unique, en euro. Un total en
-- euro est parfaitement legitime — a condition que le taux qui le produit
-- soit lui aussi affiche et modifiable, et non enfoui dans le code.
--
--   platform_settings.display_currency        la devise de presentation
--                                             (« EUR »), ou NULL : aucune
--                                             conversion, chaque devise
--                                             reste sur sa ligne.
--   platform_settings.exchange_rates          { "USD": 0.92, "TND": 0.29 } —
--                                             combien vaut UNE unite de la
--                                             devise source dans la devise
--                                             de presentation.
--   platform_settings.exchange_rates_updated_at  quand ils ont ete poses.
--
-- ⚠️⚠️ AUCUN TAUX N'EST SEME ICI, ET C'EST DELIBERE. Un taux invente est
-- un chiffre venu de nulle part, et il contaminerait tous les montants de
-- l'ecran sous une etiquette « EUR » qui aurait l'air d'une mesure. Tant
-- qu'un taux manque, la devise concernee n'est PAS convertie, n'est PAS
-- comptee dans le total, et l'ecran la nomme. Mieux vaut un total
-- incomplet qui dit ce qu'il omet qu'un total complet qui invente.
--
-- ⚠️ LE TAUX EST UNE DONNEE DATEE, pas une constante. Un montant encaisse
-- en 2026 converti au taux de 2027 n'est pas une mesure historique : c'est
-- ce que vaudrait cette somme aujourd'hui. L'ecran affiche donc le taux
-- ET sa date, pour que le lecteur sache ce qu'il regarde. Un taux par date
-- d'encaissement serait plus juste encore ; il demande une table de
-- cotations que personne n'a demandee, et l'approximation doit alors etre
-- ECRITE plutot que tue.
--
-- ⚠️ `jsonb` et non une colonne par devise : le projet encaisse
-- aujourd'hui en USD et en TND, demain peut-etre ailleurs, et ajouter une
-- devise ne doit pas demander une migration.
--
-- L'ecriture reste reservee au super administrateur par la policy
-- `platform_settings_write` deja en place (202610070001).
--
-- Idempotent.
-- =====================================================================

alter table public.platform_settings
  add column if not exists display_currency text;

alter table public.platform_settings
  add column if not exists exchange_rates jsonb not null default '{}'::jsonb;

alter table public.platform_settings
  add column if not exists exchange_rates_updated_at timestamptz;

-- ⚠️ Un taux doit etre un nombre STRICTEMENT POSITIF. Un zero annulerait
-- les montants convertis sans rien signaler, un negatif les inverserait ;
-- les deux passeraient pour des mesures. La base refuse les deux plutot
-- que de laisser l'ecran les afficher.
--
-- Par une fonction `immutable`, parce qu'une contrainte CHECK n'accepte pas
-- de sous-requete — et il en faut une pour parcourir les cles d'un `jsonb`.
create or replace function public.exchange_rates_are_valid(p_rates jsonb)
returns boolean
language sql
immutable
set search_path = public
as $$
  select p_rates is null
     or (jsonb_typeof(p_rates) = 'object'
         and not exists (
           select 1
           from jsonb_each(p_rates) as entry(code, value)
           where jsonb_typeof(value) <> 'number'
              or (value #>> '{}')::numeric <= 0
         ));
$$;

comment on function public.exchange_rates_are_valid(jsonb) is
  'Vrai si chaque valeur de l''objet est un nombre strictement positif. Un zero annulerait les montants convertis sans rien signaler, un negatif les inverserait.';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'chk_platform_settings_rates_valid'
  ) then
    alter table public.platform_settings
      add constraint chk_platform_settings_rates_valid
      check (public.exchange_rates_are_valid(exchange_rates));
  end if;
end $$;

comment on column public.platform_settings.display_currency is
  'Devise de presentation des montants agreges (« EUR »). NULL = aucune conversion : chaque devise garde sa ligne.';
comment on column public.platform_settings.exchange_rates is
  'Taux vers display_currency : { "USD": 0.92 } veut dire 1 USD = 0,92 EUR. Une devise absente n''est PAS convertie, PAS comptee, et l''ecran la nomme — un taux invente serait un chiffre venu de nulle part.';
comment on column public.platform_settings.exchange_rates_updated_at is
  'Date de pose des taux. Affichee a cote des montants convertis : un encaissement de 2026 converti au taux d''aujourd''hui n''est pas une mesure historique.';
