-- ============================================================
-- TBK — Tournoi TBK : deux nouveaux types de tournoi
--
--   - 'italienne' : ronde italienne = chaque participant rencontre une fois
--     chacun des autres (un seul groupe, matchs en simple organisés en
--     rondes ; classement général). Réutilise le moteur « Simple / Poules »
--     avec une seule poule ;
--   - 'suisse' : ronde suisse = nombre de rondes fixé à l'avance ; à chaque
--     ronde, les participants de même niveau de points s'affrontent, sans
--     jamais se rencontrer deux fois si possible ; le joueur exempt (nombre
--     impair) gagne la ronde. Utilise salade_tours (une ligne par ronde,
--     colonne repos = joueur exempt) et salade_matchs (colonne ronde).
--
-- Aucune table n'est créée ; deux changements dans salade_tournois :
--   1. la contrainte « format » accepte 'italienne' et 'suisse' ;
--   2. nouvelle colonne nb_rondes (ronde suisse), 5 par défaut.
-- Les tournois existants (salade, poules) ne changent pas.
-- Ré-exécution sûre.
-- ============================================================

alter table public.salade_tournois add column if not exists nb_rondes integer not null default 5;

do $$ begin
  alter table public.salade_tournois add constraint salade_tournois_nb_rondes_check check (nb_rondes between 1 and 30);
exception when duplicate_object then null; end $$;

alter table public.salade_tournois drop constraint if exists salade_tournois_format_check;
alter table public.salade_tournois
  add constraint salade_tournois_format_check check (format in ('salade', 'poules', 'italienne', 'suisse'));

-- Prise en compte immédiate des nouvelles colonnes par l'API Supabase
notify pgrst, 'reload schema';

-- Contrôle : doit renvoyer 1 ligne (nb_rondes) puis la définition de la contrainte « format »
select column_name, data_type, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'salade_tournois' and column_name = 'nb_rondes';
