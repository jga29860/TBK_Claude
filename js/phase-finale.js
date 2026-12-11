// ============================================================
// TBK — Synthèse de la phase finale (consultation uniquement)
// Se met à jour automatiquement (rechargement périodique) au fur
// et à mesure des matchs joués et à venir.
// ============================================================

let competitionsCache = [];
let equipesCache = [];
let matchsCache = [];
let pollTimer = null;

async function initPage() {
  // Page de consultation ouverte à tous, avec ou sans connexion (utile
  // pour un accès par QR code sans authentification au site).
  const deniedPanel = document.getElementById('deniedPanel');
  deniedPanel.hidden = true;

  const tournoi = await getTournoiCible();
  if (!tournoi) {
    document.getElementById('pasDeTournoiMessage').hidden = false;
    return;
  }

  document.getElementById('pageTitle').textContent = `Phase finale — ${tournoi.nom}${tournoi.statut === 'cloture' ? ' (tournoi clôturé)' : ''}`;

  await chargerDonnees(tournoi.id);
  pollTimer = setInterval(() => chargerDonnees(tournoi.id), 20000);

  // Redimensionnement (rotation d'écran, fenêtre PC) : les traits de
  // connexion sont calculés en pixels réels, donc à recalculer sans
  // recharger les données.
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(dessinerTousLesConnecteurs, 200);
  });
}

async function chargerDonnees(tournoiId) {
  const { data: comps, error: compError } = await sbClient
    .from('tournoi_competitions')
    .select('id, nb_poules, taille_poule, types_competition(nom, format)')
    .eq('tournoi_id', tournoiId);
  if (compError) { console.error(compError.message); return; }

  competitionsCache = (comps || []).map(c => ({
    id: c.id,
    nom: c.types_competition ? c.types_competition.nom : '?',
    format: c.types_competition ? c.types_competition.format : 'simple',
  }));

  const compIds = competitionsCache.map(c => c.id);
  const [{ data: equipes, error: eqError }, { data: matchs, error: mError }] = await Promise.all([
    compIds.length ? sbClient.from('equipes').select('*').in('tournoi_competition_id', compIds) : Promise.resolve({ data: [] }),
    compIds.length ? sbClient.from('matchs').select('*').in('tournoi_competition_id', compIds).in('phase', ['principale', 'consolante']).order('numero') : Promise.resolve({ data: [] }),
  ]);
  if (eqError || mError) { console.error((eqError && eqError.message) || (mError && mError.message)); return; }

  // Joueurs inscrits sans partenaire : pas encore une équipe (voir tournoi-inscriptions)
  equipesCache = (equipes || []).filter(e => !e.cherche_partenaire);
  matchsCache = matchs || [];

  renderTout();
}

// ============================================================
// Utilitaires
// ============================================================

function equipeLabel(equipeId) {
  if (!equipeId) return 'À déterminer';
  const e = equipesCache.find(x => x.id === equipeId);
  if (!e) return '?';
  return e.joueur2_nom ? `${e.joueur1_nom} / ${e.joueur2_nom}` : e.joueur1_nom;
}

function setResult(match, n) {
  const e1 = match[`set${n}_e1`], e2 = match[`set${n}_e2`];
  if (e1 === null || e1 === undefined || e2 === null || e2 === undefined) return null;
  return { e1: Number(e1), e2: Number(e2) };
}

function matchWinnerId(match) {
  let s1 = 0, s2 = 0;
  [1, 2, 3].forEach(n => {
    const r = setResult(match, n);
    if (!r) return;
    if (r.e1 > r.e2) s1++; else if (r.e2 > r.e1) s2++;
  });
  if (s1 >= 2) return match.equipe1_id;
  if (s2 >= 2) return match.equipe2_id;
  return null;
}

function scoreResume(match) {
  const sets = [1, 2, 3].map(n => setResult(match, n)).filter(Boolean);
  if (sets.length === 0) return '—';
  return sets.map(s => `${s.e1}-${s.e2}`).join(', ');
}

/** Nom usuel d'un tour d'élimination directe, selon le nombre d'équipes encore en lice à ce tour. */
function nomDuTour(nbEquipes) {
  const noms = {
    2: 'Finale',
    4: '1/2 finale',
    8: '1/4 de finale',
    16: '1/8 de finale',
    32: '1/16 de finale',
    64: '1/32 de finale',
  };
  return noms[nbEquipes] || `Tour (${nbEquipes} équipes)`;
}

function statutMatch(m) {
  if (m.heure_lancement && m.heure_fin) return 'Terminé';
  if (m.heure_lancement && !m.heure_fin) return 'En cours';
  if (!m.equipe1_id || !m.equipe2_id) return 'En attente';
  return 'À venir';
}

// ============================================================
// Rendu
// ============================================================

function renderTout() {
  const container = document.getElementById('competitionsContainer');
  const pasDePhase = document.getElementById('pasDePhaseFinaleMessage');

  if (matchsCache.length === 0) {
    container.innerHTML = '';
    pasDePhase.hidden = false;
    return;
  }
  pasDePhase.hidden = true;

  const noms = { principale: 'Phase Principale', consolante: 'Phase Consolante' };

  container.innerHTML = competitionsCache.map(comp => {
    const matchsComp = matchsCache.filter(m => m.tournoi_competition_id === comp.id);
    if (matchsComp.length === 0) return '';

    const blocsPhases = ['principale', 'consolante'].map(phase => {
      const matchsPhase = matchsComp.filter(m => m.phase === phase);
      if (matchsPhase.length === 0) return '';
      return renderBracket(noms[phase], matchsPhase);
    }).join('');

    return `<section class="admin-section pf-section"><h2>${escapeHtml(comp.nom)}</h2>${blocsPhases}</section>`;
  }).join('');

  // Les cartes sont dans le DOM : on peut maintenant mesurer leur position
  // réelle pour tracer les traits de connexion entre chaque match et le
  // suivant (celui qui accueillera son vainqueur).
  requestAnimationFrame(dessinerTousLesConnecteurs);
}

function dessinerTousLesConnecteurs() {
  document.querySelectorAll('.bracket-rounds').forEach(wrapper => {
    dessinerConnecteurs(wrapper);
  });
}

/** Trace, en SVG superposé au tableau, un trait "en coude" (horizontal /
 *  vertical / horizontal) entre chaque match et le match suivant qui
 *  accueillera son vainqueur — en s'appuyant sur le vrai lien
 *  match_suivant_id de la base, donc fiable même si le tableau n'est pas
 *  une puissance de 2 parfaite. Le SVG est à l'intérieur du conteneur
 *  qui défile horizontalement (et non au-dessus), pour que les traits
 *  suivent les cartes pendant le défilement sur mobile. */
function dessinerConnecteurs(wrapper) {
  const svg = wrapper.querySelector('.bracket-connecteurs');
  const largeurTotale = wrapper.scrollWidth;
  const hauteurTotale = wrapper.scrollHeight;
  svg.setAttribute('width', largeurTotale);
  svg.setAttribute('height', hauteurTotale);
  svg.setAttribute('viewBox', `0 0 ${largeurTotale} ${hauteurTotale}`);

  // Référentiel de mesure : le coin du contenu défilable de .bracket-rounds
  // (et non le viewport), pour que les positions restent justes quel que
  // soit le défilement horizontal en cours.
  const rectWrapper = wrapper.getBoundingClientRect();
  const decalageX = rectWrapper.left - wrapper.scrollLeft;
  const decalageY = rectWrapper.top;

  const cartes = wrapper.querySelectorAll('.bracket-match');
  const traits = [];

  cartes.forEach(carte => {
    const matchId = carte.getAttribute('data-match-id');
    const match = matchsCache.find(m => m.id === matchId);
    if (!match || !match.match_suivant_id) return;

    const carteSuivante = wrapper.querySelector(`.bracket-match[data-match-id="${match.match_suivant_id}"]`);
    if (!carteSuivante) return; // match suivant hors de ce tableau (autre phase/compétition)

    const rectSource = carte.getBoundingClientRect();
    const rectCible = carteSuivante.getBoundingClientRect();

    const xDepart = rectSource.right - decalageX;
    const yDepart = rectSource.top + rectSource.height / 2 - decalageY;
    const xArrivee = rectCible.left - decalageX;
    const yArrivee = rectCible.top + rectCible.height / 2 - decalageY;
    const xMilieu = (xDepart + xArrivee) / 2;

    traits.push(`M ${xDepart} ${yDepart} H ${xMilieu} V ${yArrivee} H ${xArrivee}`);
  });

  svg.innerHTML = traits.map(d => `<path d="${d}" class="bracket-trait"></path>`).join('');
}

function renderBracket(titre, matchs) {
  const parTour = {};
  matchs.forEach(m => {
    if (!parTour[m.tour]) parTour[m.tour] = [];
    parTour[m.tour].push(m);
  });
  const tours = Object.keys(parTour).map(Number).sort((a, b) => a - b);

  const colonnes = tours.map(t => {
    const matchsTour = parTour[t].sort((a, b) => a.numero - b.numero);
    const nomTour = nomDuTour(matchsTour.length * 2);

    const cartes = matchsTour.map(m => {
      const winnerId = matchWinnerId(m);
      return `
        <div class="bracket-match" data-match-id="${m.id}">
          <div class="bracket-equipe ${winnerId === m.equipe1_id ? 'equipe-gagnante' : ''}">${escapeHtml(equipeLabel(m.equipe1_id))}</div>
          <div class="bracket-equipe ${winnerId === m.equipe2_id ? 'equipe-gagnante' : ''}">${escapeHtml(equipeLabel(m.equipe2_id))}</div>
          <div class="bracket-meta">
            <span>${escapeHtml(scoreResume(m))}</span>
            <span>${escapeHtml(statutMatch(m))}</span>
          </div>
        </div>`;
    }).join('');

    return `
      <div class="bracket-round">
        <h4>${escapeHtml(nomTour)}</h4>
        <div class="bracket-round-matchs">${cartes}</div>
      </div>`;
  }).join('');

  return `
    <div class="poule-block pf-bloc pf-garde-titre">
      <h3 class="poule-block-title">${escapeHtml(titre)}</h3>
      ${renderBracketMobile(titre, matchs, parTour, tours)}
      <div class="bracket-rounds">
        <svg class="bracket-connecteurs"></svg>
        ${colonnes}
      </div>
    </div>`;
}

// ============================================================
// Affichage téléphone (≤ 760 px) : un tour à la fois, en cartes, choisi par
// pastilles (le tableau avec ses traits de connexion reste réservé au PC).
// Mêmes classes que la page Tournoi en direct (td-*).
// ============================================================

const tourMobileChoisi = {}; // « compétition|phase » -> tour affiché (gardé lors des mises à jour)

function renderBracketMobile(titre, matchs, parTour, tours) {
  const cle = `${matchs[0].tournoi_competition_id}|${matchs[0].phase}`;
  const tourActif = tours.findIndex(t => parTour[t].some(m => statutMatch(m) !== 'Terminé'));
  const defaut = tourActif >= 0 ? tourActif : tours.length - 1;
  const choisi = tourMobileChoisi[cle] !== undefined && tourMobileChoisi[cle] < tours.length ? tourMobileChoisi[cle] : defaut;
  const classeStatut = { 'Terminé': 'termine', 'En cours': 'en_cours', 'En attente': 'attente', 'À venir': 'a_venir' };

  const puces = tours.map((t, i) => {
    const nom = nomDuTour(parTour[t].length * 2);
    return `<button type="button" class="td-puce ${i === choisi ? 'actif' : ''}" data-pfm-tour="${i}" data-pfm-cle="${escapeHtml(cle)}" aria-pressed="${i === choisi}">${escapeHtml(nom)}</button>`;
  }).join('');

  const listes = tours.map((t, i) => {
    const nomTour = nomDuTour(parTour[t].length * 2);
    const cartes = parTour[t].slice().sort((a, b) => a.numero - b.numero).map(m => {
      const gagnant = matchWinnerId(m);
      const st = classeStatut[statutMatch(m)];
      const score = scoreResume(m);
      const cote = (id) => `<div class="td-equipe ${gagnant && gagnant === id ? 'td-gagnant' : ''}">${escapeHtml(equipeLabel(id))}</div>`;
      return `<article class="td-match td-match-${st}">
        <header class="td-match-tete"><span class="td-match-libelle">#${m.numero} · ${escapeHtml(nomTour)}</span><span class="td-badge td-badge-${st}">${escapeHtml(statutMatch(m))}</span></header>
        ${cote(m.equipe1_id)}${cote(m.equipe2_id)}
        <footer class="td-match-pied"><span>${m.terrain && st !== 'a_venir' && st !== 'attente' ? `Terrain ${escapeHtml(String(m.terrain))}` : ''}</span><span class="td-score">${score === '—' ? '' : escapeHtml(score.replace(/, /g, '  '))}</span></footer>
      </article>`;
    }).join('');
    return `<div class="pfm-tour" data-pfm-index="${i}" ${i === choisi ? '' : 'hidden'}>${cartes}</div>`;
  }).join('');

  return `<div class="pfm"><div class="td-puces" role="group" aria-label="Tour">${puces}</div>${listes}</div>`;
}

// Choix du tour (téléphone) : pas de rechargement, la sélection est mémorisée
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-pfm-tour]');
  if (!b) return;
  const bloc = b.closest('.pfm');
  const i = b.getAttribute('data-pfm-tour');
  tourMobileChoisi[b.getAttribute('data-pfm-cle')] = Number(i);
  bloc.querySelectorAll('[data-pfm-tour]').forEach(x => {
    const actif = x === b;
    x.classList.toggle('actif', actif);
    x.setAttribute('aria-pressed', actif);
  });
  bloc.querySelectorAll('.pfm-tour').forEach(t => { t.hidden = t.getAttribute('data-pfm-index') !== i; });
});

// escapeHtml : fonction commune, définie dans auth.js

document.addEventListener('DOMContentLoaded', initPage);
