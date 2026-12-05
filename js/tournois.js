// ============================================================
// TBK — Tournois : étape 1 (types de compétition + création de tournoi)
// ============================================================

let typesCache = [];
let tournoisCache = [];
let isTournoiAdmin = false;
let isTournoiGestion = false;
let editingTournoiId = null;

async function initTournoisPage() {
  const access = await getCurrentAccess();
  const deniedPanel = document.getElementById('deniedPanel');
  const mainPanel = document.getElementById('mainPanel');

  isTournoiAdmin = !!access && access.pages.includes('tournois_admin');
  isTournoiGestion = !!access && access.pages.includes('tournois_gestion');

  if (!isTournoiAdmin && !isTournoiGestion) {
    deniedPanel.hidden = false;
    mainPanel.hidden = true;
    return;
  }

  deniedPanel.hidden = true;
  mainPanel.hidden = false;
  document.getElementById('typesSection').hidden = !isTournoiAdmin;

  await loadTypes();
  await loadTournois();
  bindForms();
}

// ============================================================
// Types de compétition
// ============================================================

async function loadTypes() {
  const { data, error } = await sbClient
    .from('types_competition')
    .select('id, nom, ordre')
    .order('ordre');

  if (error) {
    console.error(error.message);
    return;
  }
  typesCache = data || [];

  if (isTournoiAdmin) renderTypesTable();
  renderCompetitionsChecklist();
}

function renderTypesTable() {
  const tbody = document.getElementById('typesTableBody');
  if (typesCache.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4">Aucun type de compétition.</td></tr>';
    return;
  }
  tbody.innerHTML = typesCache.map(t => `
    <tr data-type-id="${t.id}">
      <td><input type="text" class="type-nom-input" value="${escapeHtml(t.nom)}"></td>
      <td><input type="number" class="type-ordre-input" value="${t.ordre}" style="width:80px;"></td>
      <td><button type="button" class="btn btn-ghost btn-small save-type-btn">Enregistrer</button></td>
      <td><button type="button" class="btn btn-danger btn-small delete-type-btn">Supprimer</button></td>
    </tr>
  `).join('');

  tbody.querySelectorAll('.save-type-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const row = e.target.closest('tr');
      const id = row.getAttribute('data-type-id');
      const nom = row.querySelector('.type-nom-input').value.trim();
      const ordre = Number(row.querySelector('.type-ordre-input').value) || 0;
      const hint = document.getElementById('typesHint');
      hint.textContent = 'Enregistrement…';
      const { error } = await sbClient.from('types_competition').update({ nom, ordre }).eq('id', id);
      if (error) { hint.textContent = 'Erreur : ' + error.message; return; }
      hint.textContent = 'Type mis à jour.';
      await loadTypes();
    });
  });

  tbody.querySelectorAll('.delete-type-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const id = e.target.closest('tr').getAttribute('data-type-id');
      if (!confirm("Supprimer ce type de compétition ? Impossible s'il est déjà utilisé dans un tournoi.")) return;
      const hint = document.getElementById('typesHint');
      const { error } = await sbClient.from('types_competition').delete().eq('id', id);
      if (error) { hint.textContent = 'Erreur : ' + error.message; return; }
      hint.textContent = 'Type supprimé.';
      await loadTypes();
    });
  });
}

// ============================================================
// Formulaire tournoi : checklist des compétitions
// ============================================================

function renderCompetitionsChecklist(selection = {}) {
  const container = document.getElementById('competitionsChecklist');
  if (typesCache.length === 0) {
    container.innerHTML = '<p class="section-lead">Aucun type de compétition défini pour le moment.</p>';
    return;
  }
  container.innerHTML = typesCache.map(t => {
    const conf = selection[t.id];
    const checked = !!conf;
    return `
      <div class="competition-row" data-type-id="${t.id}">
        <label class="checkbox-item competition-check">
          <input type="checkbox" class="competition-checkbox" ${checked ? 'checked' : ''}>
          ${escapeHtml(t.nom)}
        </label>
        <span class="competition-config" ${checked ? '' : 'hidden'}>
          Poules : <input type="number" class="competition-nb-poules" min="1" value="${conf ? conf.nb_poules : 1}" style="width:60px;">
          Équipes/participants par poule : <input type="number" class="competition-taille-poule" min="2" value="${conf ? conf.taille_poule : 4}" style="width:60px;">
        </span>
      </div>`;
  }).join('');

  container.querySelectorAll('.competition-checkbox').forEach(cb => {
    cb.addEventListener('change', (e) => {
      const configSpan = e.target.closest('.competition-row').querySelector('.competition-config');
      configSpan.hidden = !e.target.checked;
    });
  });
}

function collectCompetitionsSelection() {
  const rows = document.querySelectorAll('#competitionsChecklist .competition-row');
  const result = [];
  rows.forEach(row => {
    const checkbox = row.querySelector('.competition-checkbox');
    if (!checkbox.checked) return;
    result.push({
      type_competition_id: row.getAttribute('data-type-id'),
      nb_poules: Number(row.querySelector('.competition-nb-poules').value) || 1,
      taille_poule: Number(row.querySelector('.competition-taille-poule').value) || 4,
    });
  });
  return result;
}

// ============================================================
// Tournois : création / modification / liste / suppression
// ============================================================

async function loadTournois() {
  const tbody = document.getElementById('tournoisTableBody');
  tbody.innerHTML = '<tr><td colspan="8">Chargement…</td></tr>';

  const { data, error } = await sbClient
    .from('tournois')
    .select('id, nom, cotisation, nb_terrains, date_tournoi, statut, created_at, tournoi_competitions(id, nb_poules, taille_poule, types_competition(nom))')
    .order('created_at', { ascending: false });

  if (error) {
    tbody.innerHTML = `<tr><td colspan="8">Erreur : ${escapeHtml(error.message)}</td></tr>`;
    return;
  }

  tournoisCache = data || [];

  if (tournoisCache.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8">Aucun tournoi pour le moment.</td></tr>';
    return;
  }

  tbody.innerHTML = tournoisCache.map(t => {
    const competitionsLabel = (t.tournoi_competitions || [])
      .map(tc => `${tc.types_competition ? escapeHtml(tc.types_competition.nom) : '?'} (${tc.nb_poules}p × ${tc.taille_poule})`)
      .join(', ') || '—';
    const enCours = t.statut === 'en_cours';
    const aUnAutreEnCours = tournoisCache.some(x => x.statut === 'en_cours' && x.id !== t.id);
    const statutHtml = enCours ? '<span class="statut-badge statut-en-cours">En cours</span>' : '<span class="statut-badge statut-cloture">Clôturé</span>';
    return `
      <tr data-tournoi-id="${t.id}">
        <td class="cell-nom">
          <span class="cell-nom-chevron">▸</span>
          <span class="cell-nom-texte">${escapeHtml(t.nom)}</span>
          <span class="cell-nom-statut-mobile">${statutHtml}</span>
        </td>
        <td data-label="Statut">${statutHtml}</td>
        <td data-label="Cotisation">${Number(t.cotisation).toFixed(2)} €</td>
        <td data-label="Terrains">${t.nb_terrains}</td>
        <td data-label="Date">${t.date_tournoi ? new Date(t.date_tournoi).toLocaleDateString('fr-FR') : '—'}</td>
        <td data-label="Compétitions">${competitionsLabel}</td>
        <td data-label="Créé le">${new Date(t.created_at).toLocaleDateString('fr-FR')}</td>
        <td data-label="Actions">
          ${enCours ? '<button type="button" class="btn btn-ghost btn-small edit-tournoi-btn">Modifier</button>' : ''}
          ${enCours && estTournoiTest(t.nom) ? '<button type="button" class="btn btn-ghost btn-small equipes-fictives-btn" title="Remplit chaque compétition avec des équipes fictives, présentes et à jour de cotisation">🧪 Équipes fictives</button><button type="button" class="btn btn-ghost btn-small vider-test-btn" title="Supprime les équipes et les matchs de ce tournoi de test">🧹 Vider</button>' : ''}
          ${enCours ? '<button type="button" class="btn btn-ghost btn-small close-tournoi-btn">Clore</button>' : ''}
          ${!enCours && !aUnAutreEnCours ? '<button type="button" class="btn btn-ghost btn-small reactivate-tournoi-btn">Réactiver</button>' : ''}
          ${!enCours ? `<a href="poules.html?tournoi=${t.id}" class="btn btn-ghost btn-small">Consulter les poules</a>` : ''}
          ${!enCours ? `<a href="phase-finale.html?tournoi=${t.id}" class="btn btn-ghost btn-small">Consulter la finale</a>` : ''}
          ${isTournoiAdmin ? '<button type="button" class="btn btn-danger btn-small delete-tournoi-btn">Supprimer</button>' : ''}
        </td>
      </tr>`;
  }).join('');

  tbody.querySelectorAll('.cell-nom').forEach(cell => {
    cell.addEventListener('click', () => {
      cell.closest('tr').classList.toggle('row-expanded');
    });
  });

  tbody.querySelectorAll('.equipes-fictives-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const id = e.target.closest('tr').getAttribute('data-tournoi-id');
      await genererEquipesFictives(id, btn);
    });
  });

  tbody.querySelectorAll('.vider-test-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const id = e.target.closest('tr').getAttribute('data-tournoi-id');
      await viderTournoiTest(id, btn);
    });
  });

  tbody.querySelectorAll('.close-tournoi-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const id = e.target.closest('tr').getAttribute('data-tournoi-id');
      if (!confirm('Clore ce tournoi ? Il ne sera plus modifiable comme tournoi actif ; vous pourrez le réactiver plus tard si aucun autre tournoi n\'est en cours.')) return;
      const { error } = await sbClient.from('tournois').update({ statut: 'cloture' }).eq('id', id);
      if (error) { alert('Erreur : ' + error.message); return; }
      await loadTournois();
    });
  });

  tbody.querySelectorAll('.reactivate-tournoi-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const id = e.target.closest('tr').getAttribute('data-tournoi-id');
      const { error } = await sbClient.from('tournois').update({ statut: 'en_cours' }).eq('id', id);
      if (error) { alert('Erreur : ' + error.message); return; }
      await loadTournois();
    });
  });

  tbody.querySelectorAll('.edit-tournoi-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = e.target.closest('tr').getAttribute('data-tournoi-id');
      editTournoi(id);
    });
  });
  tbody.querySelectorAll('.delete-tournoi-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const id = e.target.closest('tr').getAttribute('data-tournoi-id');
      if (!confirm('Supprimer ce tournoi et toutes ses données (inscriptions, poules, matchs) ? Cette action est irréversible.')) return;
      const { error } = await sbClient.from('tournois').delete().eq('id', id);
      if (error) { alert('Erreur : ' + error.message); return; }
      await loadTournois();
    });
  });
}

// ============================================================
// Mode test : équipes fictives et remise à zéro (tournois de test uniquement)
// ============================================================

function afficherMessageTournois(texte) {
  const el = document.getElementById('tournoisHint');
  if (el) el.textContent = texte || '';
}

// Prénoms, noms et clubs inventés pour les équipes fictives. Les effectifs des
// listes (40 prénoms de chaque sexe, 47 noms) sont premiers entre eux : la
// combinaison prénom + nom ne se répète pas avant 1 880 personnes.
const PRENOMS_FICTIFS_H = ['Lucas', 'Hugo', 'Louis', 'Nathan', 'Théo', 'Maxime', 'Antoine', 'Thomas', 'Mathis', 'Enzo', 'Clément', 'Romain', 'Julien', 'Alexandre', 'Paul', 'Baptiste', 'Arthur', 'Gabriel', 'Pierre', 'Nicolas', 'Quentin', 'Valentin', 'Adrien', 'Kévin', 'Florian', 'Yann', 'Erwan', 'Loïc', 'Gwenaël', 'Tanguy', 'Mickaël', 'Sébastien', 'Damien', 'Vincent', 'Guillaume', 'Benoît', 'Olivier', 'Étienne', 'Rémi', 'Axel'];
const PRENOMS_FICTIFS_F = ['Emma', 'Léa', 'Chloé', 'Manon', 'Camille', 'Inès', 'Sarah', 'Julie', 'Laura', 'Marie', 'Pauline', 'Océane', 'Clara', 'Lola', 'Jade', 'Louise', 'Anaïs', 'Margaux', 'Justine', 'Élodie', 'Mathilde', 'Alice', 'Charlotte', 'Noémie', 'Morgane', 'Gwenola', 'Maëlle', 'Solenn', 'Aurélie', 'Amandine', 'Céline', 'Sophie', 'Claire', 'Marine', 'Lucie', 'Nolwenn', 'Typhaine', 'Maïwenn', 'Roxane', 'Ambre'];
const NOMS_FICTIFS = ['Martin', 'Bernard', 'Dubois', 'Thomas', 'Robert', 'Richard', 'Petit', 'Durand', 'Leroy', 'Moreau', 'Simon', 'Laurent', 'Lefebvre', 'Michel', 'Garcia', 'David', 'Bertrand', 'Roux', 'Vincent', 'Fournier', 'Morel', 'Girard', 'André', 'Mercier', 'Dupont', 'Lambert', 'Bonnet', 'François', 'Martinez', 'Le Gall', 'Le Goff', 'Le Bihan', 'Kerjean', 'Quéméner', 'Le Roux', 'Tanguy', 'Cabon', 'Le Du', 'Prigent', 'Jézéquel', 'Guéguen', 'Le Borgne', 'Kervella', 'Bothorel', 'Moal', 'Corre', 'Péron'];
const CLUBS_FICTIFS = ["Les Volants de l'Iroise", "Raquettes d'Armor", 'Badminton Club des Abers', 'Plume et Raquette', 'Smash Océane', 'Volant Léonard', 'Les Smasheurs du Ponant', 'Club Raquette Pen Ar Bed'];

/** Joueur fictif « Prénom Nom », sans doublon : `rang` = numéro de la personne (0, 1, 2…) dans sa liste. */
function nomFictif(feminin, rang, decalageNom) {
  const prenoms = feminin ? PRENOMS_FICTIFS_F : PRENOMS_FICTIFS_H;
  return `${prenoms[rang % prenoms.length]} ${NOMS_FICTIFS[(rang + (decalageNom || 0)) % NOMS_FICTIFS.length]}`;
}

/** Noms fictifs d'une équipe selon le type de compétition (Dame, Mixte, Homme, simple / double).
 *  Les deux partenaires d'un double ont le même club ; en mixte, la dame porte un autre nom que son partenaire. */
function nomsEquipeFictive(typeNom, format, n) {
  const t = String(typeNom || '').toLowerCase();
  const club = CLUBS_FICTIFS[(n - 1) % CLUBS_FICTIFS.length];
  const dame = t.includes('dame');
  const mixte = t.includes('mixte');
  if (format === 'double') {
    if (mixte) return { j1: nomFictif(false, n - 1), j2: nomFictif(true, n - 1, 17), club };
    return { j1: nomFictif(dame, 2 * (n - 1)), j2: nomFictif(dame, 2 * (n - 1) + 1), club };
  }
  return { j1: nomFictif(dame, n - 1), j2: null, club };
}

/**
 * Complète chaque compétition d'un tournoi de test avec des équipes
 * fictives jusqu'à sa capacité (poules × taille de poule) : réparties
 * équitablement en poules, une tête de poule par poule, toutes validées,
 * présentes (émargement) et à jour de cotisation. Les équipes déjà
 * inscrites sont conservées ; la capacité n'est jamais dépassée.
 */
async function genererEquipesFictives(tournoiId, bouton) {
  const t = tournoisCache.find(x => x.id === tournoiId);
  if (!t || !estTournoiTest(t.nom)) { afficherMessageTournois("Outil réservé aux tournois de test (nom commençant par « [TEST] »)."); return; }
  if (bouton) bouton.disabled = true;
  afficherMessageTournois('Génération des équipes fictives…');
  try {
    const { data: comps, error: errComps } = await sbClient
      .from('tournoi_competitions')
      .select('id, nb_poules, taille_poule, types_competition(nom, format)')
      .eq('tournoi_id', tournoiId);
    if (errComps) throw errComps;
    const ids = (comps || []).map(c => c.id);
    if (!ids.length) { afficherMessageTournois('Ce tournoi n\'a aucune compétition.'); return; }

    const { data: existantes, error: errEq } = await sbClient
      .from('equipes')
      .select('id, tournoi_competition_id, poule, tete_de_poule')
      .in('tournoi_competition_id', ids);
    if (errEq) throw errEq;

    const resume = [];
    for (const c of comps) {
      const type = c.types_competition || {};
      const deja = (existantes || []).filter(e => e.tournoi_competition_id === c.id);
      const capacite = c.nb_poules * c.taille_poule;
      const aAjouter = capacite - deja.length;
      if (aAjouter <= 0) { resume.push(`${type.nom || '?'} : déjà complète`); continue; }

      const parPoule = {}, avecTete = {};
      for (let p = 1; p <= c.nb_poules; p++) { parPoule[p] = 0; avecTete[p] = false; }
      deja.forEach(e => { if (e.poule && parPoule[e.poule] !== undefined) { parPoule[e.poule]++; if (e.tete_de_poule) avecTete[e.poule] = true; } });

      const double = type.format === 'double';
      const lignes = [];
      for (let k = 1; k <= aAjouter; k++) {
        // Poule la moins remplie (la plus petite en cas d'égalité) ; aucune si toutes sont pleines
        let choisie = null;
        for (let p = 1; p <= c.nb_poules; p++) {
          if (parPoule[p] < c.taille_poule && (choisie === null || parPoule[p] < parPoule[choisie])) choisie = p;
        }
        if (choisie !== null) parPoule[choisie]++;
        const tete = choisie !== null && !avecTete[choisie];
        if (tete) avecTete[choisie] = true;
        const n = deja.length + k;
        const noms = nomsEquipeFictive(type.nom, type.format, n);
        const ligne = {
          tournoi_competition_id: c.id,
          joueur1_nom: noms.j1, joueur1_club: noms.club,
          joueur2_nom: noms.j2, joueur2_club: noms.j2 ? noms.club : null,
          poule: choisie, tete_de_poule: tete, statut: 'validee',
          joueur1_present: true, joueur1_absent: false, joueur1_cotisation_payee: true,
        };
        if (double) Object.assign(ligne, { joueur2_present: true, joueur2_absent: false, joueur2_cotisation_payee: true });
        lignes.push(ligne);
      }
      const { error: errIns } = await sbClient.from('equipes').insert(lignes);
      if (errIns) throw errIns;
      resume.push(`${type.nom || '?'} : ${lignes.length} équipe(s) ajoutée(s)`);
    }
    afficherMessageTournois(`Équipes fictives générées — ${resume.join(' · ')}. Générez ensuite les matchs depuis le Planning.`);
  } catch (err) {
    afficherMessageTournois('Erreur : ' + (err.message || err));
  } finally {
    if (bouton) bouton.disabled = false;
  }
}

/** Supprime les matchs puis les équipes d'un tournoi de test (le tournoi et ses compétitions restent). */
async function viderTournoiTest(tournoiId, bouton) {
  const t = tournoisCache.find(x => x.id === tournoiId);
  if (!t || !estTournoiTest(t.nom)) { afficherMessageTournois("Outil réservé aux tournois de test (nom commençant par « [TEST] »)."); return; }
  if (!confirm(`Supprimer toutes les équipes et tous les matchs du tournoi de test « ${t.nom} » ? Le tournoi et ses compétitions sont conservés.`)) return;
  if (bouton) bouton.disabled = true;
  try {
    const { data: comps, error: errComps } = await sbClient.from('tournoi_competitions').select('id').eq('tournoi_id', tournoiId);
    if (errComps) throw errComps;
    const ids = (comps || []).map(c => c.id);
    if (ids.length) {
      const { error: errM } = await sbClient.from('matchs').delete().in('tournoi_competition_id', ids);
      if (errM) throw errM;
      const { error: errE } = await sbClient.from('equipes').delete().in('tournoi_competition_id', ids);
      if (errE) throw errE;
    }
    afficherMessageTournois('Tournoi de test vidé : plus aucune équipe ni aucun match.');
  } catch (err) {
    afficherMessageTournois('Erreur : ' + (err.message || err));
  } finally {
    if (bouton) bouton.disabled = false;
  }
}

function editTournoi(id) {
  const t = tournoisCache.find(x => x.id === id);
  if (!t) return;

  editingTournoiId = id;
  const form = document.getElementById('tournoiForm');
  form.nom.value = t.nom;
  form.cotisation.value = t.cotisation;
  form.nb_terrains.value = t.nb_terrains;
  form.date_tournoi.value = t.date_tournoi || '';

  // La config des compétitions cochées / poules est chargée séparément (jointure imbriquée non fiable ici).
  loadCompetitionsForEdit(id);

  document.getElementById('tournoiFormTitle').textContent = `Modifier : ${t.nom}`;
  document.getElementById('tournoiSubmitBtn').textContent = 'Mettre à jour le tournoi';
  document.getElementById('cancelEditTournoiBtn').hidden = false;
  form.scrollIntoView({ behavior: 'smooth' });
}

async function loadCompetitionsForEdit(tournoiId) {
  const { data, error } = await sbClient
    .from('tournoi_competitions')
    .select('type_competition_id, nb_poules, taille_poule')
    .eq('tournoi_id', tournoiId);

  if (error) { console.error(error.message); return; }

  const selection = {};
  (data || []).forEach(tc => {
    selection[tc.type_competition_id] = { nb_poules: tc.nb_poules, taille_poule: tc.taille_poule };
  });
  renderCompetitionsChecklist(selection);
}

function resetTournoiForm() {
  const form = document.getElementById('tournoiForm');
  form.reset();
  editingTournoiId = null;
  renderCompetitionsChecklist();
  document.getElementById('tournoiFormTitle').textContent = 'Créer un tournoi';
  document.getElementById('tournoiSubmitBtn').textContent = 'Créer le tournoi';
  document.getElementById('cancelEditTournoiBtn').hidden = true;
}

function bindForms() {
  const newTypeForm = document.getElementById('newTypeForm');
  if (newTypeForm && !newTypeForm.dataset.bound) {
    newTypeForm.dataset.bound = 'true';
    newTypeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const hint = document.getElementById('newTypeHint');
      const fd = new FormData(newTypeForm);
      hint.textContent = 'Création…';
      const { error } = await sbClient.from('types_competition').insert({
        nom: fd.get('nom').trim(),
        ordre: Number(fd.get('ordre')) || 100,
      });
      if (error) { hint.textContent = 'Erreur : ' + error.message; return; }
      hint.textContent = 'Type créé.';
      newTypeForm.reset();
      await loadTypes();
    });
  }

  const tournoiForm = document.getElementById('tournoiForm');
  if (tournoiForm && !tournoiForm.dataset.bound) {
    tournoiForm.dataset.bound = 'true';
    tournoiForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const hint = document.getElementById('tournoiFormHint');
      const fd = new FormData(tournoiForm);
      const selection = collectCompetitionsSelection();

      if (selection.length === 0) {
        hint.textContent = 'Sélectionnez au moins une compétition.';
        return;
      }

      if (!editingTournoiId && tournoisCache.some(t => t.statut === 'en_cours')) {
        hint.textContent = "Un tournoi est déjà en cours. Clôturez-le d'abord (dans la liste ci-dessous) avant d'en créer un nouveau.";
        return;
      }

      hint.textContent = 'Enregistrement…';
      let nomTournoi = fd.get('nom').trim();
      // Case « Tournoi de test » (création uniquement) : préfixe « [TEST] »
      if (!editingTournoiId && fd.get('tournoi_test') && !estTournoiTest(nomTournoi)) nomTournoi = `[TEST] ${nomTournoi}`;
      const payload = {
        nom: nomTournoi,
        cotisation: Number(fd.get('cotisation')) || 0,
        nb_terrains: Number(fd.get('nb_terrains')) || 1,
        date_tournoi: fd.get('date_tournoi') || null,
      };

      let tournoiId = editingTournoiId;

      if (editingTournoiId) {
        // Les compétitions existantes sont mises à jour en place : les
        // supprimer effacerait en cascade leurs équipes et leurs matchs.
        const { data: existantes, error: errExist } = await sbClient
          .from('tournoi_competitions')
          .select('id, type_competition_id')
          .eq('tournoi_id', editingTournoiId);
        if (errExist) { hint.textContent = 'Erreur : ' + errExist.message; return; }

        const typesCoches = new Set(selection.map(s => s.type_competition_id));
        const aRetirer = (existantes || []).filter(c => !typesCoches.has(c.type_competition_id));
        if (aRetirer.length > 0) {
          const ids = aRetirer.map(c => c.id);
          const [{ count: nbEquipes, error: errEq }, { count: nbMatchs, error: errM }] = await Promise.all([
            sbClient.from('equipes').select('id', { count: 'exact', head: true }).in('tournoi_competition_id', ids),
            sbClient.from('matchs').select('id', { count: 'exact', head: true }).in('tournoi_competition_id', ids),
          ]);
          if (errEq || errM) { hint.textContent = 'Erreur : ' + (errEq || errM).message; return; }
          const noms = aRetirer.map(c => (typesCache.find(t => t.id === c.type_competition_id) || {}).nom || '?').join(', ');
          if ((nbEquipes || 0) + (nbMatchs || 0) > 0 && !confirm(
            `Vous avez décoché : ${noms}.\n\nCela supprimera DÉFINITIVEMENT ${nbEquipes || 0} équipe(s) et ${nbMatchs || 0} match(s) de ce tournoi (scores compris).\n\nContinuer ?`
          )) {
            hint.textContent = 'Modification annulée : rien n\'a été changé.';
            return;
          }
        }

        const { error } = await sbClient.from('tournois').update(payload).eq('id', editingTournoiId);
        if (error) { hint.textContent = 'Erreur : ' + error.message; return; }

        for (const s of selection) {
          const existante = (existantes || []).find(c => c.type_competition_id === s.type_competition_id);
          const { error: errComp } = existante
            ? await sbClient.from('tournoi_competitions')
              .update({ nb_poules: s.nb_poules, taille_poule: s.taille_poule })
              .eq('id', existante.id)
            : await sbClient.from('tournoi_competitions').insert({ ...s, tournoi_id: editingTournoiId });
          if (errComp) { hint.textContent = 'Erreur (compétitions) : ' + errComp.message; return; }
        }
        if (aRetirer.length > 0) {
          const { error: errSuppr } = await sbClient.from('tournoi_competitions').delete().in('id', aRetirer.map(c => c.id));
          if (errSuppr) { hint.textContent = 'Erreur (compétitions) : ' + errSuppr.message; return; }
        }

        hint.textContent = 'Tournoi mis à jour.';
        resetTournoiForm();
        await loadTournois();
        return;
      } else {
        const { data: { session } } = await sbClient.auth.getSession();
        const { data, error } = await sbClient
          .from('tournois')
          .insert({ ...payload, created_by: session.user.id })
          .select('id')
          .single();
        if (error) { hint.textContent = 'Erreur : ' + error.message; return; }
        tournoiId = data.id;
      }

      const rows = selection.map(s => ({ ...s, tournoi_id: tournoiId }));
      const { error: compError } = await sbClient.from('tournoi_competitions').insert(rows);
      if (compError) { hint.textContent = 'Erreur (compétitions) : ' + compError.message; return; }

      hint.textContent = 'Tournoi créé.';
      resetTournoiForm();
      await loadTournois();
    });
  }

  const cancelBtn = document.getElementById('cancelEditTournoiBtn');
  if (cancelBtn && !cancelBtn.dataset.bound) {
    cancelBtn.dataset.bound = 'true';
    cancelBtn.addEventListener('click', resetTournoiForm);
  }
}

// escapeHtml : fonction commune, définie dans auth.js

document.addEventListener('DOMContentLoaded', initTournoisPage);
