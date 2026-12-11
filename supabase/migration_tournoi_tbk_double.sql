-- ============================================================
-- TBK — Tournoi TBK : choix simple / double (ronde italienne et ronde suisse)
--
-- À la création d'une ronde italienne ou d'une ronde suisse, on choisit
-- si les matchs se jouent en SIMPLE (un joueur par côté) ou en DOUBLE
-- (équipes de deux joueurs, constituées à l'avance et fixes pendant tout
-- le tournoi : chaque participant de la liste est alors une paire).
--
-- Un seul changement : salade_tournois.en_double (false par défaut, donc
-- tous les tournois existants restent en simple). Aucune autre table ne
-- change : en double, un participant = une équipe.
-- Prérequis : supabase/migration_tournoi_tbk_rondes.sql déjà exécuté.
-- Ré-exécution sûre.
-- ============================================================

alter table public.salade_tournois add column if not exists en_double boolean not null default false;

-- Prise en compte immédiate de la nouvelle colonne par l'API Supabase
notify pgrst, 'reload schema';

-- Contrôle : doit renvoyer 1 ligne (en_double)
select column_name, data_type, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'salade_tournois' and column_name = 'en_double';
