// ============================================================
// TBK — Planning : mode test (simulation des scores)
//
// Section « 🧪 Mode test » de planning.html, affichée UNIQUEMENT pour un
// tournoi de test (nom commençant par « [TEST] » ou « Tournoi Test »,
// voir estTournoiTest dans auth.js). Termine des matchs avec des scores
// aléatoires vraisemblables (2 sets gagnants à 21 points) :
//   - « Simuler le prochain tour » : les matchs de la prochaine rotation ;
//   - « Simuler tous les matchs » : tout ce qui est jouable, y compris les
//     phases finales au fur et à mesure qu'elles sont générées.
// Même effet qu'une saisie réelle : terrain, heures de lancement et de
// fin, vainqueur placé au tour suivant (propagerVainqueur, planning.js),
// génération automatique de la phase finale au rechargement (loadAll).
//
// Charge APRÈS planning.js (en réutilise les variables et fonctions).
// ============================================================

/** Matchs dont les deux équipes sont connues et qui ne sont pas terminés. */
function ptJouables() {
  return matchsCache.filter(m => m.equipe1_id && m.equipe2_id && !m.heure_fin);
}

/** Score aléatoire : 2 sets gagnants à 21 points, 3e set une fois sur trois. */
function ptScoreAleatoire() {
  const e1Gagne = Math.random() < 0.5;
  const perdant = () => 8 + Math.floor(Math.random() * 12); // 8 à 19
  const set = (e1) => (e1 ? [21, perdant()] : [perdant(), 21]);
  return Math.random() < 0.35 ? [set(e1Gagne), set(!e1Gagne), set(e1Gagne)] : [set(e1Gagne), set(e1Gagne)];
}

/** Termine un match avec un score aléatoire (terrain et heures renseignés si besoin). */
async function ptSimulerMatch(m, rang) {
  const nbTerrains = (tournoi && tournoi.nb_terrains) || 1;
  const sets = ptScoreAleatoire();
  const patch = {
    terrain: m.terrain || ((rang % nbTerrains) + 1),
    heure_lancement: m.heure_lancement || new Date(Date.now() - (15 + Math.floor(Math.random() * 15)) * 60000).toISOString(),
    heure_fin: new Date().toISOString(),
    set1_e1: sets[0][0], set1_e2: sets[0][1],
    set2_e1: sets[1][0], set2_e2: sets[1][1],
    set3_e1: sets[2] ? sets[2][0] : null, set3_e2: sets[2] ? sets[2][1] : null,
  };
  // Garde : ne touche pas un match terminé entre-temps (autre poste)
  const { error } = await sbClient.from('matchs').update(patch).eq('id', m.id).is('heure_fin', null);
  if (error) throw error;
  Object.assign(m, patch);
  await propagerVainqueur(m, m);
}

function ptMessage(texte) {
  const el = document.getElementById('testHint');
  if (el) el.textContent = texte || '';
}

/** @param {boolean} unSeulTour true : prochaine rotation seulement ; false : tout, jusqu'à la finale. */
async function ptSimuler(unSeulTour) {
  if (!tournoi || !estTournoiTest(tournoi.nom)) { ptMessage('Outil réservé aux tournois de test.'); return; }
  const boutons = ['testSimulerTourBtn', 'testSimulerToutBtn'].map(id => document.getElementById(id));
  boutons.forEach(b => { b.disabled = true; });
  ptMessage('Simulation en cours…');
  let total = 0;
  try {
    for (let passe = 0; passe < 15; passe++) {
      let lot = ptJouables().sort((a, b) => ((a.rotation ?? 99999) - (b.rotation ?? 99999)) || (a.numero - b.numero));
      if (!lot.length) break;
      if (unSeulTour) {
        const r = lot[0].rotation;
        lot = r === null || r === undefined ? lot.slice(0, (tournoi.nb_terrains || 1)) : lot.filter(m => m.rotation === r);
      }
      for (let i = 0; i < lot.length; i++) await ptSimulerMatch(lot[i], i);
      total += lot.length;
      // Rechargement : génère la phase finale quand les poules sont terminées
      await loadAll(tournoi.id, true);
      if (unSeulTour) break;
    }
    ptMessage(total
      ? `${total} match(s) simulé(s).`
      : 'Aucun match jouable : générez d\'abord les équipes (page Tournois) puis les matchs (« Générer / régénérer tout le planning »).');
  } catch (err) {
    ptMessage('Erreur : ' + (err.message || err));
  } finally {
    boutons.forEach(b => { b.disabled = false; });
  }
}

/** Affiche la section uniquement pour un tournoi de test. */
function ptMajVisibilite() {
  const section = document.getElementById('modeTestSection');
  if (section) section.hidden = !(tournoi && estTournoiTest(tournoi.nom));
}

document.addEventListener('DOMContentLoaded', () => {
  const tour = document.getElementById('testSimulerTourBtn');
  const tout = document.getElementById('testSimulerToutBtn');
  if (tour) tour.addEventListener('click', () => ptSimuler(true));
  if (tout) tout.addEventListener('click', () => ptSimuler(false));
  // Mise à jour de la visibilité à chaque rendu du planning (le tournoi est connu après loadAll)
  const renduInitial = renderTout;
  renderTout = function () { renduInitial(); ptMajVisibilite(); };
  ptMajVisibilite(); // au cas où le premier rendu a déjà eu lieu
});
