-- =====================================================================
-- IFRIQIYA STAR — Back-office : d'ou viennent les taux de change.
--
-- 202612160008 a pose la devise de presentation et ses taux, saisis a la
-- main. Ils peuvent desormais etre releves automatiquement chez un
-- fournisseur public (gratuit, sans cle). Reste a dire LEQUEL : un taux
-- affiche a cote d'un montant d'argent doit pouvoir etre remonte a sa
-- source, et « saisi a la main » et « releve le 16 decembre chez X » ne se
-- defendent pas de la meme facon.
--
--   platform_settings.exchange_rates_source  l'URL du fournisseur, ou NULL
--                                            quand les taux ont ete tapes
--                                            par un administrateur.
--
-- ⚠️ `exchange_rates_updated_at` PORTE DESORMAIS L'HORODATAGE DU
-- FOURNISSEUR, pas celui du clic. Le barème est quotidien, pas continu :
-- ecrire l'heure du rafraichissement ferait annoncer un taux plus frais
-- qu'il ne l'est, ce qui est precisement le genre de petite fausse
-- precision dont le reste de cet ecran s'est debarrasse.
--
-- Idempotent.
-- =====================================================================

alter table public.platform_settings
  add column if not exists exchange_rates_source text;

comment on column public.platform_settings.exchange_rates_source is
  'Fournisseur des taux (URL), ou NULL si saisis a la main. Affiche a cote des montants convertis : un taux qui chiffre de l''argent doit pouvoir etre remonte a sa source.';
