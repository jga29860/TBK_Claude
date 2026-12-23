-- ============================================================
-- TBK — Durcissement des écritures publiques (visiteurs non connectés)
--
-- Les visiteurs sans compte peuvent écrire à quelques endroits : demande
-- d'inscription au tournoi, messages et pièces jointes du chat Bénévoles,
-- inscriptions bénévoles, journaux de visites et de connexions. Ce script
-- resserre ces écritures, sans changer ce qu'un usage normal permet :
--
--   1. equipes : une demande publique ne peut plus s'attribuer une poule,
--      le rôle de tête de poule, ni se déclarer présente ou payée ;
--   2. tournoi_messages / benevoles_inscriptions / journaux : longueurs
--      maximales (évite un remplissage abusif de la base) ;
--   3. tournoi_messages.fichier_url : uniquement un fichier du tournoi ;
--   4. pièces jointes du chat : seuls les formats courants sont acceptés
--      (images, PDF, texte, Word, Excel, OpenDocument) ; pas de SVG,
--      HTML ni script.
--
-- Les contraintes sont ajoutées « NOT VALID » : elles s'appliquent aux
-- nouvelles lignes uniquement et ne bloquent jamais les données déjà
-- présentes. Ré-exécution sûre. Aucune donnée n'est modifiée.
--
-- À FAIRE EN PLUS dans le tableau de bord Supabase (non réalisable en SQL) :
--   Storage > annonces-fichiers > Edit bucket : « File size limit » = 5 MB
--   (la page Bénévoles refuse déjà au-delà de 5 Mo, mais seule la limite du
--   bucket protège contre un envoi direct à l'API).
-- ============================================================

-- 1. Demande d'inscription publique : état « neutre » imposé -------------
drop policy if exists "equipes_soumission_publique" on public.equipes;
create policy "equipes_soumission_publique"
  on public.equipes for insert
  with check (
    statut = 'en_attente'
    and poule is null
    and tete_de_poule = false
    and joueur1_present = false and joueur2_present = false
    and joueur1_cotisation_payee = false and joueur2_cotisation_payee = false
  );

-- 2. Longueurs maximales (nouvelles lignes uniquement) --------------------
do $$ begin
  alter table public.tournoi_messages
    add constraint tournoi_messages_longueurs check (
      char_length(contenu) <= 2000 and char_length(coalesce(auteur_nom, '')) <= 80
    ) not valid;
exception when duplicate_object then null; end $$;

-- 3. Pièce jointe d'un message : uniquement un fichier du tournoi ---------
do $$ begin
  alter table public.tournoi_messages
    add constraint tournoi_messages_fichier check (
      fichier_url is null or (fichier_url like 'tournoi-%' and char_length(fichier_url) <= 300 and fichier_url not like '%..%')
    ) not valid;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.benevoles_inscriptions
    add constraint benevoles_inscriptions_nom check (char_length(coalesce(nom_affiche, '')) <= 100) not valid;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.visites_pages_log
    add constraint visites_pages_log_longueurs check (
      char_length(page) <= 300 and char_length(coalesce(referrer, '')) <= 1000 and char_length(coalesce(user_agent, '')) <= 1000
    ) not valid;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.connexions_log
    add constraint connexions_log_longueurs check (
      char_length(coalesce(identifiant, '')) <= 300 and char_length(coalesce(motif_echec, '')) <= 500 and char_length(coalesce(user_agent, '')) <= 1000
    ) not valid;
exception when duplicate_object then null; end $$;

-- 4. Pièces jointes du chat : formats autorisés ---------------------------
drop policy if exists "annonces_fichiers_ecriture_anon_tournoi" on storage.objects;
create policy "annonces_fichiers_ecriture_anon_tournoi"
  on storage.objects for insert
  with check (
    bucket_id = 'annonces-fichiers'
    and name like 'tournoi-%'
    and name !~ '\.\.'
    and lower(name) ~ '\.(jpg|jpeg|png|gif|webp|heic|heif|pdf|txt|doc|docx|xls|xlsx|odt|ods)$'
  );

notify pgrst, 'reload schema';

-- Contrôle : doit renvoyer 5 lignes (les contraintes ajoutées)
select conname
from pg_constraint
where conname in ('tournoi_messages_longueurs', 'tournoi_messages_fichier', 'benevoles_inscriptions_nom',
                  'visites_pages_log_longueurs', 'connexions_log_longueurs');
