// ============================================================
// TBK — Poules & classement (consultation uniquement)
// La saisie des scores/terrains se fait depuis planning.html.
// ============================================================

let competitionsCache = [];
let equipesCache = [];
let matchsCache = [];
let filtreCompetitionId = '';
let filtrePouleNum = '';

/** Équipe réellement engagée dans le tournoi : ni demande en attente,
 *  ni demande refusée, ni joueur inscrit sans partenaire. Seules ces
 *  équipes sont mises en poule, comptées et classées. */
function estEquipeEngagee(e) {
  return !!e && !e.cherche_partenaire && e.statut !== 'en_attente' && e.statut !== 'refusee';
}

async function initPage() {
  // Page de consultation ouverte à tous, avec ou sans connexion (utile
  // pour un accès par QR code sans authentification au site).
  const deniedPanel = document.getElementById('deniedPanel');
  const mainPanel = document.getElementById('mainPanel');

  deniedPanel.hidden = true;
  mainPanel.hidden = false;

  document.getElementById('competitionFilterSelect').addEventListener('change', onCompetitionFilterChange);
  document.getElementById('pouleFilterSelect').addEventListener('change', onPouleFilterChange);
  // Pastilles du téléphone : pilotent les mêmes listes déroulantes (donc la même logique)
  document.getElementById('pfmPuces').addEventListener('click', (e) => {
    const c = e.target.closest('[data-pfm-comp]');
    if (c) {
      const sel = document.getElementById('competitionFilterSelect');
      sel.value = c.getAttribute('data-pfm-comp');
      sel.dispatchEvent(new Event('change'));
      return;
    }
    const p = e.target.closest('[data-pfm-poule]');
    if (p) {
      const sel = document.getElementById('pouleFilterSelect');
      sel.value = p.getAttribute('data-pfm-poule');
      sel.dispatchEvent(new Event('change'));
    }
  });

  const tournoi = await getTournoiCible();
  if (!tournoi) {
    document.getElementById('pasDeTournoiMessage').hidden = false;
    return;
  }

  document.getElementById('filtersSection').hidden = false;
  document.getElementById('pageTitle').textContent = `Phase Poule & classement — ${tournoi.nom}${tournoi.statut === 'cloture' ? ' (tournoi clôturé)' : ''}`;
  await loadCompetitionsEtMatchs(tournoi.id);
}

async function loadCompetitionsEtMatchs(tournoiId) {
  const compFilterSelect = document.getElementById('competitionFilterSelect');
  const pouleFilterSelect = document.getElementById('pouleFilterSelect');

  const { data: comps, error: compError } = await sbClient
    .from('tournoi_competitions')
    .select('id, nb_poules, taille_poule, types_competition(nom, format)')
    .eq('tournoi_id', tournoiId);
  if (compError) { alert('Erreur : ' + compError.message); return; }

  competitionsCache = (comps || []).map(c => ({
    id: c.id,
    nom: c.types_competition ? c.types_competition.nom : '?',
    format: c.types_competition ? c.types_competition.format : 'simple',
    nb_poules: c.nb_poules,
    taille_poule: c.taille_poule,
  }));

  compFilterSelect.disabled = false;
  compFilterSelect.innerHTML = '<option value="">— Toutes —</option>' +
    competitionsCache.map(c => `<option value="${c.id}">${escapeHtml(c.nom)}</option>`).join('');
  pouleFilterSelect.innerHTML = '<option value="">— Toutes —</option>';
  pouleFilterSelect.disabled = true;

  const compIds = competitionsCache.map(c => c.id);
  const [{ data: equipes, error: eqError }, { data: matchs, error: mError }] = await Promise.all([
    compIds.length ? sbClient.from('equipes').select('*').in('tournoi_competition_id', compIds) : Promise.resolve({ data: [] }),
    compIds.length ? sbClient.from('matchs').select('*').in('tournoi_competition_id', compIds).eq('phase', 'poule').order('numero') : Promise.resolve({ data: [] }),
  ]);
  if (eqError || mError) { alert('Erreur : ' + ((eqError && eqError.message) || (mError && mError.message))); return; }

  // Joueurs inscrits sans partenaire : pas encore une équipe (voir tournoi-inscriptions)
  equipesCache = (equipes || []).filter(e => !e.cherche_partenaire);
  matchsCache = matchs || [];

  renderCompetitions();
}

function onCompetitionFilterChange() {
  filtreCompetitionId = document.getElementById('competitionFilterSelect').value;
  filtrePouleNum = '';

  const pouleFilterSelect = document.getElementById('pouleFilterSelect');
  const comp = competitionsCache.find(c => c.id === filtreCompetitionId);
  if (!comp) {
    pouleFilterSelect.innerHTML = '<option value="">— Toutes —</option>';
    pouleFilterSelect.disabled = true;
  } else {
    pouleFilterSelect.disabled = false;
    pouleFilterSelect.innerHTML = '<option value="">— Toutes —</option>' +
      Array.from({ length: comp.nb_poules }, (_, i) => i + 1).map(p => `<option value="${p}">Poule ${p}</option>`).join('');
  }

  renderCompetitions();
}

function onPouleFilterChange() {
  filtrePouleNum = document.getElementById('pouleFilterSelect').value;
  renderCompetitions();
}

// ============================================================
// Calcul du classement d'une poule
// ============================================================

function equipeLabel(equipe) {
  if (!equipe) return '?';
  return equipe.joueur2_nom ? `${equipe.joueur1_nom} / ${equipe.joueur2_nom}` : equipe.joueur1_nom;
}

function setResult(match, n) {
  const e1 = match[`set${n}_e1`];
  const e2 = match[`set${n}_e2`];
  if (e1 === null || e1 === undefined || e2 === null || e2 === undefined) return null;
  return { e1: Number(e1), e2: Number(e2) };
}

function matchStats(match) {
  const sets = [1, 2, 3].map(n => setResult(match, n)).filter(Boolean);
  let setsE1 = 0, setsE2 = 0, ptsE1 = 0, ptsE2 = 0;
  sets.forEach(s => {
    ptsE1 += s.e1; ptsE2 += s.e2;
    if (s.e1 > s.e2) setsE1++; else if (s.e2 > s.e1) setsE2++;
  });
  const decided = setsE1 >= 2 || setsE2 >= 2;
  const winnerId = decided ? (setsE1 >= 2 ? match.equipe1_id : match.equipe2_id) : null;
  return { decided, winnerId, setsE1, setsE2, ptsE1, ptsE2 };
}

function computeClassement(competitionId, poule) {
  const equipes = equipesCache.filter(e => estEquipeEngagee(e) && e.tournoi_competition_id === competitionId && e.poule === poule);
  const matchs = matchsCache.filter(m => m.tournoi_competition_id === competitionId && m.poule === poule);

  const stats = {};
  equipes.forEach(e => { stats[e.id] = { equipe: e, joues: 0, points: 0, setsPour: 0, setsContre: 0, ptsPour: 0, ptsContre: 0 }; });

  matchs.forEach(m => {
    const s = matchStats(m);
    if (!s.decided) return;
    const st1 = stats[m.equipe1_id];
    const st2 = stats[m.equipe2_id];
    if (!st1 || !st2) return;

    st1.joues++; st2.joues++;
    st1.setsPour += s.setsE1; st1.setsContre += s.setsE2;
    st2.setsPour += s.setsE2; st2.setsContre += s.setsE1;
    st1.ptsPour += s.ptsE1; st1.ptsContre += s.ptsE2;
    st2.ptsPour += s.ptsE2; st2.ptsContre += s.ptsE1;

    if (s.winnerId === m.equipe1_id) { st1.points += 3; st2.points += 1; }
    else { st2.points += 3; st1.points += 1; }
  });

  const rows = Object.values(stats).map(st => {
    const diffSets = st.setsPour - st.setsContre;
    const diffPts = st.ptsPour - st.ptsContre;
    const valeur = st.points * 1000 + diffSets * 100 + diffPts;
    return { ...st, diffSets, diffPts, valeur };
  });

  rows.sort((a, b) => {
    if (b.valeur !== a.valeur) return b.valeur - a.valeur;
    // À égalité parfaite (typiquement avant le début des matchs, où tout
    // le monde est à 0) : la tête de poule s'affiche en premier.
    const teteA = a.equipe.tete_de_poule ? 1 : 0;
    const teteB = b.equipe.tete_de_poule ? 1 : 0;
    return teteB - teteA;
  });
  return rows;
}

// ============================================================
// Rendu
// ============================================================

function renderCompetitions() {
  const container = document.getElementById('competitionsContainer');

  if (competitionsCache.length === 0) {
    container.innerHTML = '<section class="admin-section"><p>Aucune compétition pour ce tournoi.</p></section>';
    return;
  }

  const compsToShow = filtreCompetitionId
    ? competitionsCache.filter(c => c.id === filtreCompetitionId)
    : competitionsCache;

  container.innerHTML = compsToShow.map(comp => {
    const poulesToShow = (filtreCompetitionId === comp.id && filtrePouleNum)
      ? [Number(filtrePouleNum)]
      : Array.from({ length: comp.nb_poules }, (_, i) => i + 1);

    return `
      <section class="admin-section pf-section">
        <h2>${escapeHtml(comp.nom)}</h2>
        ${poulesToShow.map(p => renderPouleSection(comp, p)).join('')}
      </section>`;
  }).join('');

  renderPuces();
  bindToggleButtons();
  bindPouleFicheEvents();
}

// ============================================================
// Affichage téléphone (≤ 760 px) : classement toujours visible, matchs en
// cartes, choix de la compétition et de la poule par pastilles. Le tableau
// PC est conservé tel quel (masqué sur téléphone, comme ce bloc l'est sur PC).
// Mêmes classes que la page Tournoi en direct (td-*) pour un rendu identique.
// ============================================================

function statutMatchPoule(m) {
  if (m.heure_lancement && m.heure_fin) return 'termine';
  if (m.heure_lancement) return 'en_cours';
  if (!m.equipe1_id || !m.equipe2_id) return 'attente';
  return 'a_venir';
}
const LIBELLES_STATUT_POULE = { termine: 'Terminé', en_cours: 'En cours', attente: 'En attente', a_venir: 'À venir' };

/** Pastilles : compétition, puis poule quand une compétition est choisie. */
function renderPuces() {
  const zone = document.getElementById('pfmPuces');
  if (!zone) return;
  const pastille = (attr, valeur, texte, actif) =>
    `<button type="button" class="td-puce ${actif ? 'actif' : ''}" ${attr}="${escapeHtml(String(valeur))}" aria-pressed="${actif}">${escapeHtml(texte)}</button>`;
  let html = '<div class="td-puces" role="group" aria-label="Compétition">' +
    pastille('data-pfm-comp', '', 'Toutes', filtreCompetitionId === '') +
    competitionsCache.map(c => pastille('data-pfm-comp', c.id, c.nom, filtreCompetitionId === c.id)).join('') + '</div>';
  const comp = competitionsCache.find(c => c.id === filtreCompetitionId);
  if (comp && comp.nb_poules > 1) {
    html += '<div class="td-puces td-puces-phase" role="group" aria-label="Poule">' +
      pastille('data-pfm-poule', '', 'Toutes les poules', filtrePouleNum === '') +
      Array.from({ length: comp.nb_poules }, (_, i) => i + 1).map(p => pastille('data-pfm-poule', p, `Poule ${p}`, String(p) === String(filtrePouleNum))).join('') + '</div>';
  }
  zone.innerHTML = html;
}

function renderPouleMobile(comp, poule, classement, matchs) {
  const faits = matchs.filter(m => statutMatchPoule(m) === 'termine').length;
  const pct = matchs.length ? Math.round(100 * faits / matchs.length) : 0;
  // Repère Principale (2 premiers) / Consolante, dès qu'un match de la poule est terminé
  // (avant, l'ordre est provisoire) — même règle que Tournoi en direct.
  const colore = faits > 0 && classement.length > 2;
  const lignes = classement.map((r, i) => `
    <tr class="${colore ? (i < 2 ? 'td-qualifie' : 'td-consolante') : ''}">
      <td>${i + 1}</td>
      <td class="td-cl-nom">${escapeHtml(equipeLabel(r.equipe))}${r.equipe.tete_de_poule ? ' <span title="Tête de poule">★</span>' : ''}</td>
      <td>${r.joues}</td><td><strong>${r.points}</strong></td>
      <td>${r.diffSets > 0 ? '+' : ''}${r.diffSets}</td><td>${r.diffPts > 0 ? '+' : ''}${r.diffPts}</td>
    </tr>`).join('');

  const cartes = matchs.map(m => {
    const e1 = equipesCache.find(e => e.id === m.equipe1_id);
    const e2 = equipesCache.find(e => e.id === m.equipe2_id);
    const s = matchStats(m);
    const st = statutMatchPoule(m);
    const score = [1, 2, 3].map(n => setResult(m, n)).filter(Boolean).map(x => `${x.e1}-${x.e2}`).join('  ');
    const cote = (e, gagne) => `<div class="td-equipe ${gagne ? 'td-gagnant' : ''}">${escapeHtml(equipeLabel(e))}</div>`;
    return `<article class="td-match td-match-${st}">
      <header class="td-match-tete"><span class="td-match-libelle">#${m.numero} · poule ${poule}</span><span class="td-badge td-badge-${st}">${LIBELLES_STATUT_POULE[st]}</span></header>
      ${cote(e1, s.decided && s.winnerId === m.equipe1_id)}${cote(e2, s.decided && s.winnerId === m.equipe2_id)}
      <footer class="td-match-pied"><span>${m.terrain ? `Terrain ${escapeHtml(String(m.terrain))}` : ''}</span><span class="td-score">${escapeHtml(score)}</span></footer>
    </article>`;
  }).join('');

  return `<div class="pfm td-carte td-poule">
    <div class="td-poule-titre"><strong>Poule ${poule}</strong><span class="td-aide-inline">${faits}/${matchs.length} matchs joués</span></div>
    <div class="td-barre td-barre-poule" role="progressbar" aria-label="Avancement de la poule ${poule}" aria-valuemin="0" aria-valuemax="${matchs.length}" aria-valuenow="${faits}"><span style="width:${pct}%"></span></div>
    <table class="td-classement">
      <thead><tr><th>#</th><th>Équipe</th><th title="Matchs joués">J</th><th title="Points">Pts</th><th title="Différence de sets">Sets</th><th title="Différence de points">+/−</th></tr></thead>
      <tbody>${lignes || '<tr><td colspan="6">Aucune équipe dans cette poule.</td></tr>'}</tbody>
    </table>
    <p class="td-legende-classement pfm-legende">J : joués · Pts : points (victoire 3, défaite 1) · Sets : différence de sets · +/− : différence de points</p>
    <details><summary>Matchs de la poule (${matchs.length})</summary>
      ${cartes || '<p class="td-vide">Aucun match généré pour le moment.</p>'}
    </details>
  </div>`;
}

function renderPouleSection(comp, poule) {
  const classement = computeClassement(comp.id, poule);
  const matchs = matchsCache.filter(m => m.tournoi_competition_id === comp.id && m.poule === poule).sort((a, b) => a.numero - b.numero);

  const classementRows = classement.map((row, idx) => `
    <tr>
      <td class="cell-nom" title="Valeur de classement : ${row.valeur}">
        <span class="cell-nom-chevron">▸</span>
        <span class="cell-nom-texte">${idx + 1}. ${escapeHtml(equipeLabel(row.equipe))}</span>
        <span class="cell-nom-statut-mobile"><span class="statut-badge statut-en-cours">${row.points} pts</span></span>
      </td>
      <td data-label="MJ">${row.joues}</td>
      <td data-label="Points">${row.points}</td>
      <td data-label="Diff. sets">${row.diffSets >= 0 ? '+' : ''}${row.diffSets}</td>
      <td data-label="Diff. pts">${row.diffPts >= 0 ? '+' : ''}${row.diffPts}</td>
    </tr>`).join('');

  const setText = (m, n) => {
    const a = m[`set${n}_e1`], b = m[`set${n}_e2`];
    return (a === null || a === undefined || b === null || b === undefined) ? '—' : `${a} - ${b}`;
  };

  const matchsRows = matchs.map(m => {
    const e1 = equipesCache.find(e => e.id === m.equipe1_id);
    const e2 = equipesCache.find(e => e.id === m.equipe2_id);
    const s = matchStats(m);
    const e1Win = s.decided && s.winnerId === m.equipe1_id;
    const e2Win = s.decided && s.winnerId === m.equipe2_id;
    return `
      <tr>
        <td class="cell-nom">
          <span class="cell-nom-chevron">▸</span>
          <span class="cell-nom-texte">#${m.numero} — ${escapeHtml(equipeLabel(e1))} vs ${escapeHtml(equipeLabel(e2))}</span>
          <span class="cell-nom-statut-mobile"><span class="statut-badge statut-cloture">T.${m.terrain ?? '—'}</span></span>
        </td>
        <td data-label="Équipe 1" class="${e1Win ? 'equipe-gagnante' : ''}">${escapeHtml(equipeLabel(e1))}</td>
        <td data-label="Équipe 2" class="${e2Win ? 'equipe-gagnante' : ''}">${escapeHtml(equipeLabel(e2))}</td>
        <td data-label="Set 1">${setText(m, 1)}</td>
        <td data-label="Set 2">${setText(m, 2)}</td>
        <td data-label="Set 3">${setText(m, 3)}</td>
        <td data-label="Terrain">${m.terrain ?? '—'}</td>
      </tr>`;
  }).join('');

  const blockId = `poule-matchs-${comp.id}-${poule}`;

  return `
    <div class="poule-block pf-bloc">
      <h3 class="poule-block-title">Poule ${poule}</h3>
      ${renderPouleMobile(comp, poule, classement, matchs)}
      <div class="table-wrap">
        <table class="schedule table-center poule-fiche-table">
          <thead><tr><th>Équipe</th><th>MJ</th><th>Pts</th><th>Diff. sets</th><th>Diff. pts</th></tr></thead>
          <tbody>${classementRows || '<tr><td colspan="5">Aucune équipe dans cette poule.</td></tr>'}</tbody>
        </table>
      </div>
      <div class="form-actions" style="margin-top:14px;">
        <button type="button" class="btn btn-ghost btn-small toggle-matchs-btn" data-target="${blockId}">Afficher les matchs</button>
      </div>
      <div class="table-wrap matchs-panel" id="${blockId}" hidden style="margin-top:14px;">
        <table class="schedule table-center poule-fiche-table">
          <thead><tr><th>Match</th><th>Équipe 1</th><th>Équipe 2</th><th>Set 1</th><th>Set 2</th><th>Set 3</th><th>Terrain</th></tr></thead>
          <tbody>${matchsRows || '<tr><td colspan="7">Aucun match généré (rendez-vous sur la page Planning).</td></tr>'}</tbody>
        </table>
      </div>
    </div>`;
}

function bindPouleFicheEvents() {
  document.querySelectorAll('.poule-fiche-table .cell-nom').forEach(cell => {
    cell.addEventListener('click', () => {
      cell.closest('tr').classList.toggle('row-expanded');
    });
  });
}

function bindToggleButtons() {
  document.querySelectorAll('.toggle-matchs-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-target');
      const panel = document.getElementById(targetId);
      const hidden = !panel.hidden;
      panel.hidden = hidden;
      btn.textContent = hidden ? 'Afficher les matchs' : 'Masquer les matchs';
    });
  });
}

// escapeHtml : fonction commune, définie dans auth.js

document.addEventListener('DOMContentLoaded', initPage);
