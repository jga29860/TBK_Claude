// ============================================================
// TBK — Émargement du tournoi (présence + paiement)
// ============================================================

let tournoiCotisation = 0;
let competitionsCache = []; // [{ id, nom, format }]
let equipesCache = [];      // toutes les équipes du tournoi, tous compétitions confondues
let searchTerm = '';
let filterAbsentsOnly = false;

async function initPage() {
  const access = await getCurrentAccess();
  const deniedPanel = document.getElementById('deniedPanel');
  const mainPanel = document.getElementById('mainPanel');

  const hasAccess = !!access && (
    access.pages.includes('tournois_admin') ||
    access.pages.includes('tournois_gestion') ||
    access.pages.includes('tournois_emargement')
  );

  if (!hasAccess) {
    deniedPanel.hidden = false;
    mainPanel.hidden = true;
    return;
  }

  deniedPanel.hidden = true;
  mainPanel.hidden = false;

  const tournoi = await getTournoiEnCours();
  if (!tournoi) {
    document.getElementById('pasDeTournoiMessage').hidden = false;
    return;
  }

  tournoiCotisation = Number(tournoi.cotisation) || 0;
  document.getElementById('kpiCotisation').textContent = tournoiCotisation.toFixed(2) + ' €';
  document.getElementById('pageTitle').textContent = `Émargement — ${tournoi.nom}`;

  const { data: comps, error: compsError } = await sbClient
    .from('tournoi_competitions')
    .select('id, nb_poules, taille_poule, types_competition(nom, format)')
    .eq('tournoi_id', tournoi.id);

  if (compsError) { alert('Erreur : ' + compsError.message); return; }

  competitionsCache = (comps || []).map(c => ({
    id: c.id,
    nom: c.types_competition ? c.types_competition.nom : '?',
    format: c.types_competition ? c.types_competition.format : 'simple',
    nb_poules: c.nb_poules,
    taille_poule: c.taille_poule,
  }));

  document.getElementById('emargementContent').hidden = false;
  await loadEquipes();

  document.getElementById('searchInput').addEventListener('input', onSearchInput);
  document.getElementById('absentFilterBtn').addEventListener('click', onToggleAbsentFilter);
  emInit();
}

async function loadEquipes() {
  const compIds = competitionsCache.map(c => c.id);
  if (compIds.length === 0) {
    equipesCache = [];
    renderAll();
    return;
  }

  const { data, error } = await sbClient
    .from('equipes')
    .select('*')
    .in('tournoi_competition_id', compIds)
    .order('joueur1_nom');

  if (error) { alert('Erreur : ' + error.message); return; }
  // Joueurs inscrits sans partenaire : pas encore une équipe (voir tournoi-inscriptions)
  // Équipes engagées uniquement (ni demande en attente ou refusée, ni joueur seul)
  equipesCache = (data || []).filter(e => !e.cherche_partenaire && e.statut !== 'en_attente' && e.statut !== 'refusee');
  renderAll();
}

function renderAll() {
  renderKpis();
  renderCompetitions();
  emRendre();
}

// ============================================================
// KPI (calculés au niveau participant : 1 en simple, 2 en double)
// ============================================================

function renderKpis() {
  let totalParticipants = 0;
  let presentsParticipants = 0;
  let totalRegle = 0;

  equipesCache.forEach(eq => {
    const comp = competitionsCache.find(c => c.id === eq.tournoi_competition_id);
    const isDouble = comp && comp.format === 'double' && eq.joueur2_nom;

    totalParticipants += 1;
    if (eq.joueur1_present) presentsParticipants += 1;
    if (eq.joueur1_cotisation_payee) totalRegle += tournoiCotisation;

    if (isDouble) {
      totalParticipants += 1;
      if (eq.joueur2_present) presentsParticipants += 1;
      if (eq.joueur2_cotisation_payee) totalRegle += tournoiCotisation;
    }
  });

  document.getElementById('kpiPresents').textContent = `${presentsParticipants} / ${totalParticipants}`;
  document.getElementById('kpiRegle').textContent = totalRegle.toFixed(2) + ' €';
}

// ============================================================
// Recherche
// ============================================================

function onSearchInput(e) {
  searchTerm = e.target.value.trim().toLowerCase();
  renderCompetitions();
}

function onToggleAbsentFilter() {
  filterAbsentsOnly = !filterAbsentsOnly;
  document.getElementById('absentFilterBtn').classList.toggle('is-active', filterAbsentsOnly);
  renderCompetitions();
}

function buildSearchHaystack(eq) {
  return [eq.joueur1_nom, eq.joueur1_club, eq.joueur2_nom, eq.joueur2_club]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

// ============================================================
// Rendu par compétition, encadré par poule
// ============================================================

function renderCompetitions() {
  const container = document.getElementById('competitionsContainer');

  if (competitionsCache.length === 0) {
    container.innerHTML = '<section class="admin-section"><p>Aucune compétition pour ce tournoi.</p></section>';
    return;
  }

  const filtreActif = searchTerm !== '' || filterAbsentsOnly;

  container.innerHTML = competitionsCache.map(comp => {
    const toutesEquipesComp = equipesCache.filter(eq => eq.tournoi_competition_id === comp.id);
    let equipesFiltrees = toutesEquipesComp;
    if (searchTerm) equipesFiltrees = equipesFiltrees.filter(eq => buildSearchHaystack(eq).includes(searchTerm));
    if (filterAbsentsOnly) {
      equipesFiltrees = equipesFiltrees.filter(eq => eq.joueur1_absent || (comp.format === 'double' && eq.joueur2_absent));
    }

    const isDouble = comp.format === 'double';
    const poules = Array.from({ length: comp.nb_poules || 0 }, (_, i) => i + 1);

    let blocs = '';
    poules.forEach(p => {
      const equipesPoule = equipesFiltrees.filter(eq => eq.poule === p);
      if (equipesPoule.length === 0 && filtreActif) return;
      blocs += renderPouleBlock(p, equipesPoule, isDouble);
    });
    const nonAssignees = equipesFiltrees.filter(eq => !eq.poule);
    if (nonAssignees.length > 0) {
      blocs += renderPouleBlock(null, nonAssignees, isDouble);
    }

    if (!blocs) blocs = '<p class="section-lead">Aucune équipe ne correspond à ce filtre.</p>';

    return `
      <section class="admin-section">
        <h2>${escapeHtml(comp.nom)} <span class="count-badge">(${toutesEquipesComp.length} équipe${toutesEquipesComp.length > 1 ? 's' : ''})</span></h2>
        ${blocs}
      </section>`;
  }).join('');

  bindRowEvents();
}

function renderPouleBlock(poule, equipes, isDouble) {
  const titre = poule ? `Poule ${poule}` : 'Non assignées';
  const colCount = isDouble ? 2 : 1;

  return `
    <div class="poule-block">
      <h3 class="poule-block-title">${escapeHtml(titre)} <span class="poule-count">(${equipes.length})</span></h3>
      <div class="table-wrap">
        <table class="schedule table-center table-emargement">
          <thead>
            <tr>
              <th>Joueur 1</th>
              ${isDouble ? '<th>Joueur 2</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${equipes.map(eq => renderEquipeRow(eq, isDouble)).join('') || `<tr><td colspan="${colCount}">Aucune équipe.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>`;
}

function renderJoueurGroupe(eq, n) {
  return `
    <div class="joueur-emarg">
      <div class="joueur-emarg-champs">
        <input type="text" class="emarg-input" data-field="joueur${n}_nom" value="${escapeHtml(eq[`joueur${n}_nom`] || '')}" placeholder="Nom">
        <input type="text" class="emarg-input" data-field="joueur${n}_club" value="${escapeHtml(eq[`joueur${n}_club`] || '')}" placeholder="Club">
      </div>
      <div class="joueur-emarg-toggles">
        <label class="emarg-toggle emarg-toggle--present">
          <input type="checkbox" class="emarg-check" data-player="${n}" data-field="present" ${eq[`joueur${n}_present`] ? 'checked' : ''}>
          <span class="emarg-toggle-icon">✓</span><span class="emarg-toggle-texte">Présent</span>
        </label>
        <label class="emarg-toggle emarg-toggle--absent">
          <input type="checkbox" class="emarg-check" data-player="${n}" data-field="absent" ${eq[`joueur${n}_absent`] ? 'checked' : ''}>
          <span class="emarg-toggle-icon">✗</span><span class="emarg-toggle-texte">Absent</span>
        </label>
        <label class="emarg-toggle emarg-toggle--paye">
          <input type="checkbox" class="emarg-check" data-player="${n}" data-field="cotisation_payee" ${eq[`joueur${n}_cotisation_payee`] ? 'checked' : ''}>
          <span class="emarg-toggle-icon">💰</span><span class="emarg-toggle-texte">Payée</span>
        </label>
      </div>
    </div>`;
}

function renderEquipeRow(eq, isDouble) {
  return `
    <tr class="equipe-row" data-equipe-id="${eq.id}">
      <td class="joueur-groupe">${renderJoueurGroupe(eq, 1)}</td>
      ${isDouble ? `<td class="joueur-groupe">${renderJoueurGroupe(eq, 2)}</td>` : ''}
    </tr>`;
}

function bindRowEvents() {
  document.querySelectorAll('.emarg-input').forEach(input => {
    input.addEventListener('change', async (e) => {
      const row = e.target.closest('tr');
      const id = row.getAttribute('data-equipe-id');
      const field = e.target.getAttribute('data-field');
      await saveEquipeField(id, field, e.target.value.trim() || null);
    });
  });

  document.querySelectorAll('.emarg-check').forEach(cb => {
    cb.addEventListener('change', async (e) => {
      const row = e.target.closest('tr');
      const id = row.getAttribute('data-equipe-id');
      const player = e.target.getAttribute('data-player');
      const field = e.target.getAttribute('data-field');
      const checked = e.target.checked;
      const column = `joueur${player}_${field}`;

      // "Présent" et "Absent" sont mutuellement exclusifs, par joueur
      if (checked && (field === 'present' || field === 'absent')) {
        const otherField = field === 'present' ? 'absent' : 'present';
        const otherColumn = `joueur${player}_${otherField}`;
        const otherInput = row.querySelector(`.emarg-check[data-player="${player}"][data-field="${otherField}"]`);
        if (otherInput) otherInput.checked = false;
        await saveEquipeField(id, otherColumn, false);
      }

      await saveEquipeField(id, column, checked);
    });
  });
}

async function saveEquipeField(id, field, value) {
  const { error } = await sbClient.from('equipes').update({ [field]: value }).eq('id', id);
  if (error) {
    alert('Erreur d\'enregistrement : ' + error.message);
    return;
  }
  const eq = equipesCache.find(e => e.id === id);
  if (eq) eq[field] = value;
  renderKpis();
  renderCompetitions();
  emRendre();
}

// ============================================================
// Affichage téléphone (≤ 760 px) : cartes d'équipes, filtres à compteurs,
// « Tout valider », fenêtre de modification, annulation.
// Mêmes colonnes de la table `equipes` que l'affichage PC ; le tableau PC
// reste inchangé (masqué sur téléphone, comme ce bloc l'est sur PC).
// ============================================================

const emEtat = { q: '', chip: 'tous', comp: 'tous', vue: 'poules', fermees: {}, edition: null, annuler: null, minuteur: null };

function emEquipes() {
  const res = [];
  equipesCache.forEach(eq => {
    const comp = competitionsCache.find(c => c.id === eq.tournoi_competition_id);
    if (!comp) return;
    const nbJoueurs = comp.format === 'double' && eq.joueur2_nom ? 2 : 1;
    const joueurs = [];
    for (let n = 1; n <= nbJoueurs; n++) {
      joueurs.push({
        n,
        nom: eq[`joueur${n}_nom`] || '',
        club: eq[`joueur${n}_club`] || '',
        etat: eq[`joueur${n}_absent`] ? 'a' : (eq[`joueur${n}_present`] ? 'p' : 'w'),
        paye: !!eq[`joueur${n}_cotisation_payee`],
      });
    }
    res.push({ id: String(eq.id), eq, comp, joueurs, poule: eq.poule || null });
  });
  return res;
}

const emComplete = t => t.joueurs.every(j => j.etat === 'p' && j.paye);
const emFiltres = [
  { id: 'tous', lab: 'Tous', f: () => true },
  { id: 'attente', lab: 'Pas arrivés', f: t => t.joueurs.some(j => j.etat === 'w') },
  { id: 'paye', lab: 'À encaisser', f: t => t.joueurs.some(j => j.etat !== 'a' && !j.paye) },
  { id: 'complet', lab: 'Complets', f: emComplete },
  { id: 'absent', lab: 'Absents', f: t => t.joueurs.some(j => j.etat === 'a') },
];

function emCorrespond(t) {
  if (!emEtat.q) return true;
  return buildSearchHaystack(t.eq).includes(emEtat.q);
}

function emClasseEtat(t) {
  if (t.joueurs.some(j => j.etat === 'a')) return 's-bad';
  if (emComplete(t)) return 's-ok';
  if (t.joueurs.some(j => j.etat === 'p' && !j.paye)) return 's-pay';
  return '';
}

function emRendre() {
  const racine = document.getElementById('emargMobile');
  if (!racine) return;
  const toutes = emEquipes();

  // Tuiles de progression (par participant, comme les KPI du PC)
  let total = 0, presents = 0, payes = 0;
  toutes.forEach(t => t.joueurs.forEach(j => { total++; if (j.etat === 'p') presents++; if (j.paye) payes++; }));
  const pctPresents = total ? Math.round(100 * presents / total) : 0;
  const pctPayes = total ? Math.round(100 * payes / total) : 0;
  const valPayes = tournoiCotisation > 0
    ? `${(payes * tournoiCotisation).toFixed(0)} <small>/ ${(total * tournoiCotisation).toFixed(0)} €</small>`
    : `${payes} <small>/ ${total}</small>`;
  document.getElementById('emTuiles').innerHTML =
    `<div class="em-tuile"><div class="em-lab">Présents</div><div class="em-val">${presents} <small>/ ${total}</small></div><div class="em-barre"><i style="width:${pctPresents}%"></i></div></div>` +
    `<div class="em-tuile"><div class="em-lab">${tournoiCotisation > 0 ? 'Réglé' : 'Payés'}</div><div class="em-val">${valPayes}</div><div class="em-barre em-barre--paye"><i style="width:${pctPayes}%"></i></div></div>`;
  document.getElementById('emProgres').style.width = pctPresents + '%';

  // Périmètre : recherche + compétition choisie
  const base = toutes.filter(t => emCorrespond(t) && (emEtat.comp === 'tous' || String(t.comp.id) === emEtat.comp));

  document.getElementById('emFiltres').innerHTML = emFiltres.map(f =>
    `<button type="button" class="em-chip" data-em="chip" data-v="${f.id}" aria-pressed="${emEtat.chip === f.id}">${f.lab} <b>${base.filter(f.f).length}</b></button>`
  ).join('');

  const rechercheOk = toutes.filter(emCorrespond);
  const resumeComp = lst => `${lst.filter(emComplete).length}/${lst.length} complètes`;
  document.getElementById('emCompetitions').innerHTML =
    `<button type="button" class="em-pilule" data-em="comp" data-v="tous" aria-pressed="${emEtat.comp === 'tous'}">Toutes<small>${resumeComp(rechercheOk)}</small></button>` +
    competitionsCache.map(c => {
      const lst = rechercheOk.filter(t => t.comp.id === c.id);
      return `<button type="button" class="em-pilule" data-em="comp" data-v="${escapeHtml(String(c.id))}" aria-pressed="${emEtat.comp === String(c.id)}">${escapeHtml(c.nom)}<small>${resumeComp(lst)}</small></button>`;
    }).join('');

  document.getElementById('emVuePoules').setAttribute('aria-pressed', emEtat.vue === 'poules');
  document.getElementById('emVueAZ').setAttribute('aria-pressed', emEtat.vue === 'az');
  document.getElementById('emEffacer').hidden = !emEtat.q;

  const filtre = emFiltres.find(f => f.id === emEtat.chip).f;
  const visibles = base.filter(filtre);
  const liste = document.getElementById('emListe');

  if (competitionsCache.length === 0) {
    liste.innerHTML = '<p class="em-vide">Aucune compétition pour ce tournoi.</p>';
    return;
  }
  if (visibles.length === 0) {
    liste.innerHTML = '<div class="em-vide"><p>Aucune équipe ne correspond.</p><button type="button" class="btn" data-em="raz">Réinitialiser les filtres</button></div>';
    return;
  }

  let html = '';
  if (emEtat.vue === 'az') {
    visibles.slice().sort((a, b) => (a.joueurs[0].nom || '').localeCompare(b.joueurs[0].nom || '', 'fr'))
      .forEach(t => { html += emCarte(t, true); });
  } else {
    competitionsCache.forEach(c => {
      const deComp = visibles.filter(t => t.comp.id === c.id);
      if (!deComp.length) return;
      const toutesDeComp = toutes.filter(t => t.comp.id === c.id);
      html += `<h2 class="em-comp">${escapeHtml(c.nom)}<small>${resumeComp(toutesDeComp)}</small></h2>`;
      const numeros = Array.from({ length: c.nb_poules || 0 }, (_, i) => i + 1);
      numeros.push(null);
      numeros.forEach(p => {
        const dePoule = deComp.filter(t => (t.poule || null) === p);
        if (!dePoule.length) return;
        const cle = c.id + '-' + (p || 'na');
        const ouvert = !emEtat.fermees[cle];
        const ok = dePoule.filter(emComplete).length;
        const pct = Math.round(100 * ok / dePoule.length);
        html += `<div class="em-poule"><button type="button" class="em-poule-t" data-em="poule" data-v="${escapeHtml(cle)}" aria-expanded="${ouvert}">` +
          `<span class="em-poule-nom">${p ? 'Poule ' + p : 'Non assignées'}</span><span class="em-mini"><i style="width:${pct}%"></i></span>` +
          `<span class="em-poule-cnt">${ok}/${dePoule.length}</span><span class="em-chevron" aria-hidden="true">▾</span></button>` +
          `<div class="em-poule-corps"${ouvert ? '' : ' hidden'}>${dePoule.map(t => emCarte(t, false)).join('')}</div></div>`;
      });
    });
  }
  liste.innerHTML = html;
}

function emCarte(t, avecEtiquette) {
  const etiquette = avecEtiquette
    ? `<div class="em-etiquette">${escapeHtml(t.comp.nom)} · ${t.poule ? 'Poule ' + t.poule : 'Non assignée'}</div>` : '';
  const complete = emComplete(t);
  const rail = complete
    ? '<div class="em-rail em-rail--ok" aria-label="Équipe complète"><span aria-hidden="true">✓</span><span>Complet</span></div>'
    : t.joueurs.some(j => j.etat === 'a')
    // Un joueur absent : pas de validation en un geste (elle effacerait l'absence), on ouvre la fenêtre de modification
    ? `<button type="button" class="em-rail em-rail--edit" data-em="edit" data-id="${escapeHtml(t.id)}" aria-label="Modifier l'équipe"><span aria-hidden="true">✎</span><span>Modifier</span></button>`
    : `<button type="button" class="em-rail" data-em="tout" data-id="${escapeHtml(t.id)}" aria-label="Tout valider : présents et payés"><span aria-hidden="true">✓✓</span><span>Tout<br>valider</span></button>`;
  const joueurs = t.joueurs.map(j => {
    const nom = j.nom ? escapeHtml(j.nom) : '<em>Sans nom</em>';
    const actions = j.etat === 'a'
      ? `<div class="em-actions"><button type="button" class="em-absent" data-em="reset" data-id="${escapeHtml(t.id)}" data-n="${j.n}" aria-label="Absent, remettre en attente">✗ Absent</button></div>`
      : `<div class="em-actions">` +
        `<button type="button" class="em-act em-act--present" data-em="present" data-id="${escapeHtml(t.id)}" data-n="${j.n}" aria-pressed="${j.etat === 'p'}">Présent</button>` +
        `<button type="button" class="em-act em-act--paye" data-em="paye" data-id="${escapeHtml(t.id)}" data-n="${j.n}" aria-pressed="${j.paye}">Payé</button></div>`;
    return `<div class="em-joueur${j.etat === 'a' ? ' est-absent' : ''}">` +
      `<button type="button" class="em-qui" data-em="edit" data-id="${escapeHtml(t.id)}" aria-label="Modifier ${escapeHtml(j.nom || 'le joueur')}">` +
      `<span class="em-nom">${nom}</span><span class="em-club">${escapeHtml(j.club)}</span></button>${actions}</div>`;
  }).join('');
  return `<article class="em-equipe ${emClasseEtat(t)}">${etiquette}<div class="em-joueurs">${joueurs}</div>${rail}</article>`;
}

// ---------- Enregistrement avec annulation ----------

async function emEnregistrer(id, patch) {
  const { error } = await sbClient.from('equipes').update(patch).eq('id', id);
  if (error) {
    alert('Erreur d\'enregistrement : ' + error.message);
    return false;
  }
  const eq = equipesCache.find(e => String(e.id) === String(id));
  if (eq) Object.assign(eq, patch);
  renderKpis();
  renderCompetitions();
  emRendre();
  return true;
}

async function emAppliquer(id, patch, message) {
  const eq = equipesCache.find(e => String(e.id) === String(id));
  if (!eq) return;
  const avant = {};
  Object.keys(patch).forEach(k => { avant[k] = eq[k] === undefined ? null : eq[k]; });
  if (!(await emEnregistrer(id, patch))) return;
  emToast(message, async () => {
    if (await emEnregistrer(id, avant)) emToast('Action annulée');
  });
}

function emToast(message, annuler) {
  document.getElementById('emToastMsg').textContent = message;
  document.getElementById('emToastAnnuler').hidden = !annuler;
  emEtat.annuler = annuler || null;
  const el = document.getElementById('emToast');
  el.classList.add('visible');
  clearTimeout(emEtat.minuteur);
  emEtat.minuteur = setTimeout(() => { el.classList.remove('visible'); emEtat.annuler = null; }, 6000);
}

function emMontant(nb) {
  return tournoiCotisation > 0 ? ` : ${(nb * tournoiCotisation).toFixed(0)} € encaissés` : '';
}

async function emAction(bouton) {
  const act = bouton.getAttribute('data-em');
  const id = bouton.getAttribute('data-id');
  const n = bouton.getAttribute('data-n');
  const t = emEquipes().find(x => x.id === id);

  if (act === 'chip') { emEtat.chip = bouton.getAttribute('data-v'); emRendre(); return; }
  if (act === 'comp') { emEtat.comp = bouton.getAttribute('data-v'); emRendre(); return; }
  if (act === 'poule') {
    const cle = bouton.getAttribute('data-v');
    emEtat.fermees[cle] = !emEtat.fermees[cle];
    emRendre();
    return;
  }
  if (act === 'raz') {
    emEtat.q = ''; emEtat.chip = 'tous'; emEtat.comp = 'tous';
    document.getElementById('emRecherche').value = '';
    emRendre();
    return;
  }
  if (!t) return;
  if (act === 'edit') { emOuvrirFeuille(t); return; }

  const j = n ? t.joueurs.find(x => String(x.n) === n) : null;
  if (act === 'present' && j) {
    const present = j.etat !== 'p';
    await emAppliquer(id, { [`joueur${j.n}_present`]: present, [`joueur${j.n}_absent`]: false },
      `${j.nom || 'Joueur'} : ${present ? 'présent' : 'remis en attente'}`);
  } else if (act === 'paye' && j) {
    await emAppliquer(id, { [`joueur${j.n}_cotisation_payee`]: !j.paye },
      `${j.nom || 'Joueur'} : ${j.paye ? 'paiement retiré' : 'cotisation payée'}${j.paye ? '' : emMontant(1)}`);
  } else if (act === 'reset' && j) {
    await emAppliquer(id, { [`joueur${j.n}_present`]: false, [`joueur${j.n}_absent`]: false },
      `${j.nom || 'Joueur'} : remis en attente`);
  } else if (act === 'tout') {
    const patch = {};
    t.joueurs.forEach(x => {
      patch[`joueur${x.n}_present`] = true;
      patch[`joueur${x.n}_absent`] = false;
      patch[`joueur${x.n}_cotisation_payee`] = true;
    });
    const aEncaisser = t.joueurs.filter(x => !x.paye).length;
    await emAppliquer(id, patch, 'Équipe validée' + (aEncaisser ? emMontant(aEncaisser) : ''));
  }
}

// ---------- Fenêtre de modification d'une équipe ----------

function emOuvrirFeuille(t) {
  emEtat.edition = { id: t.id, joueurs: t.joueurs.map(j => ({ ...j })), avant: t.joueurs.map(j => ({ ...j })) };
  const joueurs = emEtat.edition.joueurs.map((j, i) => `
    <div class="em-feuille-joueur" data-i="${i}">
      <label>Nom<input type="text" data-champ="nom" value="${escapeHtml(j.nom)}" autocomplete="off"></label>
      <label>Club<input type="text" data-champ="club" value="${escapeHtml(j.club)}" autocomplete="off"></label>
      <div class="em-etats" role="group" aria-label="Statut de ${escapeHtml(j.nom || 'joueur ' + j.n)}">
        <button type="button" data-etat="w" aria-pressed="${j.etat === 'w'}">En attente</button>
        <button type="button" data-etat="p" aria-pressed="${j.etat === 'p'}">Présent</button>
        <button type="button" data-etat="a" aria-pressed="${j.etat === 'a'}">Absent</button>
      </div>
      <button type="button" class="em-paye-ligne" data-paye="1" aria-pressed="${j.paye}"><span>Cotisation payée</span><span>${tournoiCotisation > 0 ? tournoiCotisation.toFixed(0) + ' €' : ''}</span></button>
    </div>`).join('');
  document.getElementById('emFeuille').innerHTML = `
    <div class="em-poignee"></div>
    <h3 id="emFeuilleTitre">Modifier l'équipe</h3>
    <p class="em-sous-titre">${escapeHtml(t.comp.nom)} · ${t.poule ? 'Poule ' + t.poule : 'Non assignée'}</p>
    ${joueurs}
    <div class="em-feuille-actions"><button type="button" class="btn btn-ghost" data-feuille="fermer">Fermer</button><button type="button" class="btn" data-feuille="enregistrer">Enregistrer</button></div>`;
  const fond = document.getElementById('emFond');
  fond.hidden = false;
  document.body.classList.add('em-feuille-ouverte');
  const premier = document.querySelector('#emFeuille input');
  if (premier) premier.focus();
}

function emFermerFeuille() {
  document.getElementById('emFond').hidden = true;
  document.body.classList.remove('em-feuille-ouverte');
  emEtat.edition = null;
}

async function emEnregistrerFeuille() {
  const ed = emEtat.edition;
  if (!ed) return;
  const patch = {};
  ed.joueurs.forEach((j, i) => {
    const av = ed.avant[i];
    const nom = (j.nom || '').trim(), club = (j.club || '').trim();
    if (nom !== av.nom) patch[`joueur${j.n}_nom`] = nom || null;
    if (club !== av.club) patch[`joueur${j.n}_club`] = club || null;
    if (j.etat !== av.etat) {
      patch[`joueur${j.n}_present`] = j.etat === 'p';
      patch[`joueur${j.n}_absent`] = j.etat === 'a';
    }
    if (j.paye !== av.paye) patch[`joueur${j.n}_cotisation_payee`] = j.paye;
  });
  const id = ed.id;
  emFermerFeuille();
  if (Object.keys(patch).length === 0) return;
  await emAppliquer(id, patch, 'Équipe enregistrée');
}

// ---------- Initialisation (une seule fois) ----------

function emInit() {
  const racine = document.getElementById('emargMobile');
  if (!racine || racine.dataset.pret) return;
  racine.dataset.pret = '1';

  racine.addEventListener('click', e => {
    const b = e.target.closest('[data-em]');
    if (b) emAction(b);
  });
  document.getElementById('emVuePoules').addEventListener('click', () => { emEtat.vue = 'poules'; emRendre(); });
  document.getElementById('emVueAZ').addEventListener('click', () => { emEtat.vue = 'az'; emRendre(); });
  document.getElementById('emRecherche').addEventListener('input', e => { emEtat.q = e.target.value.trim().toLowerCase(); emRendre(); });
  document.getElementById('emEffacer').addEventListener('click', () => {
    const champ = document.getElementById('emRecherche');
    champ.value = ''; emEtat.q = ''; emRendre(); champ.focus();
  });
  document.getElementById('emToastAnnuler').addEventListener('click', () => {
    const f = emEtat.annuler;
    emEtat.annuler = null;
    if (f) f();
  });

  // Mode sombre (même mémoire que la page Tournoi en direct, sur ce téléphone)
  const theme = document.getElementById('emTheme');
  const majTheme = () => {
    const sombre = document.documentElement.classList.contains('td-sombre');
    theme.textContent = sombre ? '☀️' : '🌙';
    theme.setAttribute('aria-label', sombre ? 'Passer en mode clair' : 'Passer en mode sombre');
  };
  theme.addEventListener('click', () => {
    const sombre = document.documentElement.classList.toggle('td-sombre');
    try { localStorage.setItem('tbk_td_sombre', sombre ? '1' : '0'); } catch (err) { /* indisponible */ }
    majTheme();
  });
  majTheme();

  // Fenêtre de modification
  const fond = document.getElementById('emFond');
  fond.addEventListener('click', e => { if (e.target === fond) emFermerFeuille(); });
  const feuille = document.getElementById('emFeuille');
  feuille.addEventListener('input', e => {
    const bloc = e.target.closest('.em-feuille-joueur');
    const champ = e.target.getAttribute('data-champ');
    if (bloc && champ && emEtat.edition) emEtat.edition.joueurs[+bloc.getAttribute('data-i')][champ] = e.target.value;
  });
  feuille.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !emEtat.edition) return;
    const bloc = b.closest('.em-feuille-joueur');
    const j = bloc ? emEtat.edition.joueurs[+bloc.getAttribute('data-i')] : null;
    if (b.getAttribute('data-etat') && j) {
      j.etat = b.getAttribute('data-etat');
      bloc.querySelectorAll('[data-etat]').forEach(x => x.setAttribute('aria-pressed', x === b));
    } else if (b.getAttribute('data-paye') && j) {
      j.paye = !j.paye;
      b.setAttribute('aria-pressed', j.paye);
    } else if (b.getAttribute('data-feuille') === 'fermer') {
      emFermerFeuille();
    } else if (b.getAttribute('data-feuille') === 'enregistrer') {
      emEnregistrerFeuille();
    }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && emEtat.edition) emFermerFeuille(); });
}

// escapeHtml : fonction commune, définie dans auth.js

document.addEventListener('DOMContentLoaded', initPage);
