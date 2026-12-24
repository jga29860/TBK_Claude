// ============================================================
// TBK — Planning du tournoi (terrains, temps d'attente, filtres)
// ============================================================

let tournoi = null;
let competitionsCache = []; // [{ id, nom, format, nb_poules, taille_poule, nbEquipes }]
let equipesCache = [];      // toutes équipes du tournoi
let matchsCache = [];       // tous matchs du tournoi (phase poule pour l'instant)
let filterMode = 'complet';
let filtreEquipe = '';
let filtreTerrain = null;   // numéro de terrain sélectionné, ou null
let filtreEquipeId = null;  // équipe sélectionnée via le top 5, ou null
let pollTimer = null;
let rotationsRepliees = null; // null = auto (repliées si toutes les poules sont terminées)

/** Équipe réellement engagée dans le tournoi : ni demande en attente,
 *  ni demande refusée, ni joueur inscrit sans partenaire. Seules ces
 *  équipes sont mises en poule, comptées et classées. */
function estEquipeEngagee(e) {
  return !!e && !e.cherche_partenaire && e.statut !== 'en_attente' && e.statut !== 'refusee';
}

async function initPage() {
  const access = await getCurrentAccess();
  const deniedPanel = document.getElementById('deniedPanel');
  const mainPanel = document.getElementById('mainPanel');

  const hasAccess = !!access && (access.pages.includes('tournois_admin') || access.pages.includes('tournois_gestion'));
  if (!hasAccess) {
    deniedPanel.hidden = false;
    mainPanel.hidden = true;
    return;
  }

  deniedPanel.hidden = true;
  mainPanel.hidden = false;

  document.getElementById('filtreEquipeInput').addEventListener('input', (e) => {
    filtreEquipe = e.target.value.trim().toLowerCase();
    filtreEquipeId = null;
    renderTout();
  });
  document.querySelectorAll('.filter-mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      filterMode = btn.getAttribute('data-mode');
      document.querySelectorAll('.filter-mode-btn').forEach(b => b.classList.remove('is-active'));
      btn.classList.add('is-active');

      if (filterMode === 'complet') {
        filtreTerrain = null;
        filtreEquipeId = null;
        filtreEquipe = '';
        document.getElementById('filtreEquipeInput').value = '';
      }

      renderTout();
    });
  });

  ['heureDebutInput', 'rotationInput', 'tempsMinInput'].forEach(id => {
    document.getElementById(id).addEventListener('change', saveTournoiSettings);
  });

  initSaisieClavierScores();
  document.getElementById('generateBtn').addEventListener('click', generateMatchs);
  document.getElementById('generateBtn').hidden = !access.pages.includes('administration');
  document.getElementById('toggleRotationsBtn').addEventListener('click', () => {
    rotationsRepliees = !effectiveRotationsRepliees();
    renderMatchsRotations();
  });

  // Pliage de la partie haute (réglages/terrains/top5) sur mobile
  // uniquement — repliée par défaut pour laisser un maximum d'espace
  // aux matchs. Sans effet sur PC (le bouton n'y est pas visible).
  document.getElementById('togglePlanningTopBtn').addEventListener('click', () => {
    document.getElementById('planningTopSection').classList.toggle('planning-top-expanded');
  });

  // QR codes d'accès public (sans connexion) aux pages Phase Poule et
  // Phase finale, à partager sur place (affiche imprimée, écran...).
  const baseUrl = window.location.origin + window.location.pathname.replace(/planning\.html$/, '');
  document.getElementById('qrPhasePoule').src =
    `https://api.qrserver.com/v1/create-qr-code/?size=140x140&data=${encodeURIComponent(baseUrl + 'poules.html')}`;
  document.getElementById('qrPhaseFinale').src =
    `https://api.qrserver.com/v1/create-qr-code/?size=140x140&data=${encodeURIComponent(baseUrl + 'phase-finale.html')}`;

  const tournoiActif = await getTournoiEnCours();
  if (!tournoiActif) {
    document.getElementById('pasDeTournoiMessage').hidden = false;
    return;
  }

  document.getElementById('planningContent').hidden = false;
  document.getElementById('pageTitle').textContent = `Planning — ${tournoiActif.nom}`;
  await loadAll(tournoiActif.id);
  pollTimer = setInterval(() => loadAll(tournoiActif.id, true), 20000); // rafraîchissement automatique
}

async function loadAll(tournoiId, silent) {
  const { data: t, error: tError } = await sbClient.from('tournois').select('*').eq('id', tournoiId).single();
  if (tError) { if (!silent) alert('Erreur : ' + tError.message); return; }
  tournoi = t;

  if (!silent) {
    document.getElementById('heureDebutInput').value = t.heure_debut ? toLocalInputValue(t.heure_debut) : '';
    document.getElementById('rotationInput').value = t.rotation_minutes;
    document.getElementById('tempsMinInput').value = t.temps_min_minutes;
  }
  document.getElementById('kpiTerrains').textContent = t.nb_terrains;

  const { data: comps, error: compError } = await sbClient
    .from('tournoi_competitions')
    .select('id, nb_poules, taille_poule, types_competition(nom, format)')
    .eq('tournoi_id', tournoiId);
  if (compError) { if (!silent) alert('Erreur : ' + compError.message); return; }

  const compIds = (comps || []).map(c => c.id);

  const [{ data: equipes, error: eqError }, { data: matchs, error: mError }] = await Promise.all([
    compIds.length ? sbClient.from('equipes').select('*').in('tournoi_competition_id', compIds) : Promise.resolve({ data: [] }),
    compIds.length ? sbClient.from('matchs').select('*').in('tournoi_competition_id', compIds).order('numero') : Promise.resolve({ data: [] }),
  ]);
  if (eqError || mError) { if (!silent) alert('Erreur : ' + ((eqError && eqError.message) || (mError && mError.message))); return; }

  // Joueurs inscrits sans partenaire : pas encore une équipe (voir tournoi-inscriptions)
  equipesCache = (equipes || []).filter(e => !e.cherche_partenaire);
  matchsCache = matchs || [];

  competitionsCache = (comps || []).map(c => ({
    id: c.id,
    nom: c.types_competition ? c.types_competition.nom : '?',
    format: c.types_competition ? c.types_competition.format : 'simple',
    nb_poules: c.nb_poules,
    taille_poule: c.taille_poule,
    nbEquipes: equipesCache.filter(e => estEquipeEngagee(e) && e.tournoi_competition_id === c.id).length,
  }));

  // Génère automatiquement la phase finale des compétitions dont les poules
  // viennent de se terminer (ou l'étaient déjà avant le chargement de la page),
  // puis recharge les matchs pour prendre en compte une éventuelle génération.
  for (const comp of competitionsCache) {
    await genererPhaseFinaleAuto(comp);
  }
  const { data: matchsMaj, error: mErrorMaj } = compIds.length
    ? await sbClient.from('matchs').select('*').in('tournoi_competition_id', compIds).order('numero')
    : { data: [] };
  if (!mErrorMaj) matchsCache = matchsMaj || [];

  // Rattrapage ponctuel : des matchs générés avant la mise en place du
  // numéro de rotation persisté (ou tout cas limite) reçoivent un numéro
  // une bonne fois — les tournois déjà configurés avant cette évolution
  // ne perdent pas leur planning existant.
  const poulesSansRotation = matchsCache.filter(m => m.phase === 'poule' && !m.heure_lancement && m.rotation == null);
  if (poulesSansRotation.length > 0) {
    await persisterRotations(matchsCache.filter(m => m.phase === 'poule'), m => `${m.tournoi_competition_id}|${m.poule}`, poidsParEquipesCompetition, m => m.tournoi_competition_id);
    const { data: refresh } = compIds.length
      ? await sbClient.from('matchs').select('*').in('tournoi_competition_id', compIds).order('numero')
      : { data: [] };
    if (refresh) matchsCache = refresh;
  }

  const matchsFinaleConnus = matchsCache.filter(m =>
    (m.phase === 'principale' || m.phase === 'consolante') && m.equipe1_id && m.equipe2_id
  );
  const finaleSansRotation = matchsFinaleConnus.filter(m => !m.heure_lancement && m.rotation == null);
  if (finaleSansRotation.length > 0) {
    await persisterRotations(matchsFinaleConnus, m => `${m.tournoi_competition_id}|${m.phase}`, poidsParTailleBracket, m => m.tournoi_competition_id);
    const { data: refresh2 } = compIds.length
      ? await sbClient.from('matchs').select('*').in('tournoi_competition_id', compIds).order('numero')
      : { data: [] };
    if (refresh2) matchsCache = refresh2;
  }

  renderTout();
}

async function saveTournoiSettings() {
  if (!tournoi) return;
  const heureDebut = document.getElementById('heureDebutInput').value;
  const rotation = Number(document.getElementById('rotationInput').value) || 20;
  const tempsMin = Number(document.getElementById('tempsMinInput').value) || 0;

  const { error } = await sbClient.from('tournois').update({
    heure_debut: heureDebut ? new Date(heureDebut).toISOString() : null,
    rotation_minutes: rotation,
    temps_min_minutes: tempsMin,
  }).eq('id', tournoi.id);

  const hint = document.getElementById('planningHint');
  if (error) { hint.textContent = 'Erreur : ' + error.message; return; }
  hint.textContent = 'Réglages enregistrés.';
  await loadAll(tournoi.id, true);
}

// ============================================================
// Génération des matchs de poule (round-robin), par compétition
// ============================================================

/**
 * Calendrier "round-robin" (méthode du cercle) pour une poule : répartit
 * les rencontres en journées où chaque équipe ne joue qu'une seule fois.
 * Utilisé pour ordonner la génération des matchs (numéro croissant),
 * afin qu'au sein d'une poule personne ne rejoue avant que tout le
 * monde ait joué une fois — enchaînement progressif et équitable.
 * Gère aussi un nombre impair d'équipes (une équipe "repos" par journée).
 */
function genererCalendrierRoundRobin(equipes) {
  const n = equipes.length;
  if (n < 2) return [];

  let liste = equipes.slice();
  if (liste.length % 2 !== 0) liste.push(null); // équipe fictive "repos" si nombre impair

  const nb = liste.length;
  const nbJournees = nb - 1;
  const moitie = nb / 2;
  const journees = [];
  let arr = liste.slice();

  for (let j = 0; j < nbJournees; j++) {
    const rencontres = [];
    for (let i = 0; i < moitie; i++) {
      const a = arr[i];
      const b = arr[nb - 1 - i];
      if (a && b) rencontres.push([a, b]);
    }
    journees.push(rencontres);

    // Rotation façon "cercle" : la 1ère équipe reste fixe, les autres tournent.
    const fixe = arr[0];
    const reste = arr.slice(1);
    reste.unshift(reste.pop());
    arr = [fixe, ...reste];
  }

  return journees;
}

async function generateMatchs() {
  const hint = document.getElementById('planningHint');
  if (competitionsCache.length === 0) { hint.textContent = 'Aucune compétition dans ce tournoi.'; return; }

  const missing = equipesCache.filter(e => estEquipeEngagee(e) && !e.poule).length;
  const warn = missing > 0 ? `\n\nAttention : ${missing} équipe(s) non affectée(s) à une poule seront ignorées.` : '';

  if (!confirm(`Régénérer tout le planning pour l'intégralité du tournoi (toutes les compétitions) ? Cela efface DÉFINITIVEMENT tous les matchs de poule ET de phase finale existants (scores déjà saisis inclus).${warn}`)) return;

  hint.textContent = 'Génération en cours…';

  const compIds = competitionsCache.map(c => c.id);
  const { error: delError } = await sbClient
    .from('matchs')
    .delete()
    .in('tournoi_competition_id', compIds);
  if (delError) { hint.textContent = 'Erreur : ' + delError.message; return; }

  const rows = [];
  for (const comp of competitionsCache) {
    const equipesParPoule = {};
    for (let p = 1; p <= comp.nb_poules; p++) {
      equipesParPoule[p] = equipesCache.filter(e => estEquipeEngagee(e) && e.tournoi_competition_id === comp.id && e.poule === p);
    }
    let numero = 1;
    for (let p = 1; p <= comp.nb_poules; p++) {
      const equipes = equipesParPoule[p];
      const journees = genererCalendrierRoundRobin(equipes);
      journees.forEach(rencontres => {
        rencontres.forEach(([e1, e2]) => {
          rows.push({
            tournoi_competition_id: comp.id,
            phase: 'poule',
            poule: p,
            numero: numero++,
            equipe1_id: e1.id,
            equipe2_id: e2.id,
          });
        });
      });
    }
  }

  if (rows.length === 0) {
    hint.textContent = 'Aucune équipe affectée à une poule : rien à générer.';
    await loadAll(tournoi.id, true);
    return;
  }

  const { error: insError } = await sbClient.from('matchs').insert(rows);
  if (insError) { hint.textContent = 'Erreur : ' + insError.message; return; }

  // Numérote et enregistre les rotations une bonne fois pour toutes, pour
  // l'ensemble du tournoi — les compétitions avancent au prorata de leur
  // nombre d'équipes (voir le paramètre de pondération de persisterRotations).
  const { data: matchsPouleActuels } = await sbClient
    .from('matchs')
    .select('*')
    .eq('phase', 'poule')
    .in('tournoi_competition_id', compIds);
  await persisterRotations(
    matchsPouleActuels || [],
    m => `${m.tournoi_competition_id}|${m.poule}`,
    poidsParEquipesCompetition,
    m => m.tournoi_competition_id
  );

  hint.textContent = `${rows.length} match(s) généré(s) pour l'ensemble du tournoi.`;
  await loadAll(tournoi.id, true);
}

// ============================================================
// Génération de la phase finale (Principale / Consolante)
// 1er et 2e de chaque poule → Principale (1er vs 2e d'une autre poule)
// 3e et 4e de chaque poule → Consolante (même principe)
// Élimination directe ensuite jusqu'à la finale.
// Limite assumée : fonctionne proprement quand le nombre de poules
// est une puissance de 2 (8, 4, 2…). Sinon, certaines places du
// tableau peuvent rester vides (pas de gestion de "byes" automatiques).
// ============================================================

function nextPowerOfTwo(n) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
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

/**
 * Génère automatiquement la phase finale (Principale + Consolante)
 * d'une compétition dès que ses matchs de poule sont tous terminés,
 * si ce n'est pas déjà fait. Silencieux (pas de confirmation) —
 * appelé après chaque score de poule saisi et au chargement de la page.
 */
async function genererPhaseFinaleAuto(comp) {
  if (!poulesTerminees(comp)) return;

  // Vérification indépendante par tableau (et non plus globale) : permet
  // de générer la Consolante manquante toute seule, sans jamais retoucher
  // une Principale déjà existante — notamment pour auto-réparer les
  // tournois touchés par le bug corrigé ci-dessous (Consolante restée
  // vide alors que la Principale avait bien été générée).
  const principaleExiste = matchsCache.some(m => m.tournoi_competition_id === comp.id && m.phase === 'principale');
  const consolanteExiste = matchsCache.some(m => m.tournoi_competition_id === comp.id && m.phase === 'consolante');
  if (principaleExiste && consolanteExiste) return;

  // Principale = les 2 premiers de chaque poule. Consolante = tous les
  // autres (3e, 4e, 5e...), quelle que soit la taille de la poule —
  // volontairement pas limité à "3e vs 4e", qui ne fonctionnait pas dès
  // qu'une poule n'avait pas exactement 4 équipes (poules de 3 par
  // exemple : aucune 4e place n'existe alors nulle part, et la
  // Consolante ne générait purement et simplement rien).
  const premiers = [], seconds = [], consolantes = [];
  for (let p = 1; p <= comp.nb_poules; p++) {
    const classement = computeClassement(comp.id, p);
    if (classement[0]) premiers.push(classement[0].equipe);
    if (classement[1]) seconds.push(classement[1].equipe);
    for (let rang = 2; rang < classement.length; rang++) {
      if (classement[rang]) consolantes.push(classement[rang].equipe);
    }
  }

  // Découpe la liste des "non-podium" en 2 moitiés pour former le
  // tableau Consolante (même principe que Principale : moitié A contre
  // moitié B, décalée), quel que soit le nombre total d'équipes.
  const moitieConsolante = Math.ceil(consolantes.length / 2);
  const consolA = consolantes.slice(0, moitieConsolante);
  const consolB = consolantes.slice(moitieConsolante);

  const dernierNumero = Math.max(0, ...matchsCache.filter(m => m.tournoi_competition_id === comp.id).map(m => m.numero));
  let numero = dernierNumero + 1;

  try {
    if (!principaleExiste) numero = await genererBracket('principale', premiers, seconds, comp.id, numero);
    if (!consolanteExiste) numero = await genererBracket('consolante', consolA, consolB, comp.id, numero);

    // Numérote et enregistre les rotations pour les matchs de phase finale
    // désormais connus (au moins le 1er tour de chaque tableau).
    const { data: matchsFinaleConnus } = await sbClient
      .from('matchs')
      .select('*')
      .in('phase', ['principale', 'consolante'])
      .not('equipe1_id', 'is', null)
      .not('equipe2_id', 'is', null)
      .in('tournoi_competition_id', competitionsCache.map(c => c.id));
    await persisterRotations(matchsFinaleConnus || [], m => `${m.tournoi_competition_id}|${m.phase}`, poidsParTailleBracket, m => m.tournoi_competition_id);

    const hint = document.getElementById('planningHint');
    if (hint) hint.textContent = `Phase finale générée automatiquement pour ${comp.nom}.`;
  } catch (err) {
    console.error('Erreur de génération de la phase finale :', err.message);
  }
}

/**
 * Génère un tableau à élimination directe pour une phase donnée.
 * headsA[i] rencontre headsB[(i+décalage) % P] au premier tour.
 * Les tours suivants sont créés comme des coquilles vides, reliées
 * via match_suivant_id / slot_suivant : le vainqueur d'un match y est
 * automatiquement inséré dès que son score est complet (voir saveMatchField).
 * Renvoie le prochain numéro de match disponible.
 */
async function genererBracket(phase, headsA, headsB, compId, numeroDepart) {
  const P = Math.min(headsA.length, headsB.length);
  if (P === 0) return numeroDepart;

  let numero = numeroDepart;
  const decalage = Math.max(1, Math.floor(P / 2));

  const tour1Rows = [];
  for (let i = 0; i < P; i++) {
    tour1Rows.push({
      tournoi_competition_id: compId,
      phase, tour: 1, numero: numero++,
      equipe1_id: headsA[i].id,
      equipe2_id: headsB[(i + decalage) % P].id,
    });
  }

  const { data: inserted1, error: err1 } = await sbClient.from('matchs').insert(tour1Rows).select('id');
  if (err1) throw err1;

  let matchsCourants = inserted1.map(row => row.id);
  let tourActuel = 1;

  while (matchsCourants.length > 1) {
    const tourSuivant = tourActuel + 1;
    const nbSuivant = Math.ceil(matchsCourants.length / 2);
    const rows = [];
    for (let i = 0; i < nbSuivant; i++) {
      rows.push({ tournoi_competition_id: compId, phase, tour: tourSuivant, numero: numero++, equipe1_id: null, equipe2_id: null });
    }
    const { data: insertedSuivant, error: errSuivant } = await sbClient.from('matchs').insert(rows).select('id');
    if (errSuivant) throw errSuivant;

    for (let i = 0; i < matchsCourants.length; i++) {
      const matchSuivantId = insertedSuivant[Math.floor(i / 2)].id;
      const slot = (i % 2 === 0) ? 'e1' : 'e2';
      const { error: errLien } = await sbClient
        .from('matchs')
        .update({ match_suivant_id: matchSuivantId, slot_suivant: slot })
        .eq('id', matchsCourants[i]);
      if (errLien) throw errLien;
    }

    matchsCourants = insertedSuivant.map(row => row.id);
    tourActuel = tourSuivant;
  }

  return numero;
}

// ============================================================
// Utilitaires équipes / matchs
// ============================================================

function equipeLabel(equipeId) {
  if (!equipeId) return 'À déterminer';
  const e = equipesCache.find(x => x.id === equipeId);
  if (!e) return '?';
  return e.joueur2_nom ? `${e.joueur1_nom} / ${e.joueur2_nom}` : e.joueur1_nom;
}

function equipeSearchHaystack(equipeId) {
  const e = equipesCache.find(x => x.id === equipeId);
  if (!e) return '';
  return [e.joueur1_nom, e.joueur1_club, e.joueur2_nom, e.joueur2_club].filter(Boolean).join(' ').toLowerCase();
}

function setResult(match, n) {
  const e1 = match[`set${n}_e1`], e2 = match[`set${n}_e2`];
  if (e1 === null || e1 === undefined || e2 === null || e2 === undefined) return null;
  return { e1: Number(e1), e2: Number(e2) };
}

function matchDecided(match) {
  let s1 = 0, s2 = 0;
  [1, 2, 3].forEach(n => {
    const r = setResult(match, n);
    if (!r) return;
    if (r.e1 > r.e2) s1++; else if (r.e2 > r.e1) s2++;
  });
  return s1 >= 2 || s2 >= 2;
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

function matchStatsDetail(match) {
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
  const matchs = matchsCache.filter(m => m.tournoi_competition_id === competitionId && m.poule === poule && m.phase === 'poule');

  const stats = {};
  equipes.forEach(e => { stats[e.id] = { equipe: e, joues: 0, points: 0, setsPour: 0, setsContre: 0, ptsPour: 0, ptsContre: 0 }; });

  matchs.forEach(m => {
    const s = matchStatsDetail(m);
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

  rows.sort((a, b) => b.valeur - a.valeur);
  return rows;
}

function poulesTerminees(comp) {
  const matchs = matchsCache.filter(m => m.tournoi_competition_id === comp.id && m.phase === 'poule');
  if (matchs.length === 0) return false;
  return matchs.every(m => matchDecided(m));
}

function equipeEnCours(equipeId) {
  return matchsCache.some(m => (m.equipe1_id === equipeId || m.equipe2_id === equipeId) && m.heure_lancement && !m.heure_fin);
}

function equipePresente(equipeId) {
  const eq = equipesCache.find(e => e.id === equipeId);
  if (!eq) return false;
  const comp = competitionsCache.find(c => c.id === eq.tournoi_competition_id);
  const isDouble = comp && comp.format === 'double' && eq.joueur2_nom;
  return !!eq.joueur1_present && (!isDouble || !!eq.joueur2_present);
}

function dernierMatchTermine(equipeId) {
  const joues = matchsCache
    .filter(m => (m.equipe1_id === equipeId || m.equipe2_id === equipeId) && m.heure_fin)
    .sort((a, b) => new Date(b.heure_fin) - new Date(a.heure_fin));
  return joues[0] || null;
}

// ============================================================
// Rendu complet
// ============================================================

// ------------------------------------------------------------
// Saisie des scores au clavier : le curseur ne doit jamais être perdu.
//  - un rendu complet (rafraîchissement automatique toutes les 20 s,
//    enregistrement d'un score, filtre…) reconstruit tout le tableau ;
//  - si une case de score contient une saisie pas encore validée, le rendu
//    est reporté jusqu'à ce qu'on quitte la case ;
//  - sinon, la case active est retrouvée après le rendu (même match, même
//    set, même côté), ou à défaut la case de score suivante ;
//  - Tab / Maj+Tab passent à la case de score suivante / précédente
//    (sans s'arrêter sur les listes et boutons de la ligne).
// ------------------------------------------------------------
let renduEnAttente = false;
let sauvegardesEnCours = 0;

function caseScoreActive() {
  const a = document.activeElement;
  return a && a.classList && a.classList.contains('score-input') ? a : null;
}

function casesScoreVisibles() {
  return Array.from(document.querySelectorAll('.score-input')).filter(i => !i.disabled && i.offsetParent !== null);
}

function capturerFocusScore() {
  const a = caseScoreActive();
  if (!a) return null;
  const ligne = a.closest('tr');
  return {
    matchId: ligne ? ligne.getAttribute('data-match-id') : null,
    set: a.getAttribute('data-set'),
    side: a.getAttribute('data-side'),
    index: casesScoreVisibles().indexOf(a),
  };
}

function restaurerFocusScore(info) {
  if (!info) return;
  let cible = null;
  if (info.matchId) {
    const ligne = document.querySelector(`tr[data-match-id="${info.matchId}"]`);
    cible = ligne && ligne.querySelector(`.score-input[data-set="${info.set}"][data-side="${info.side}"]`);
  }
  if (!cible || cible.offsetParent === null) {
    // Le match a changé de place (terminé, replié…) : case de score à la même position
    const cases = casesScoreVisibles();
    cible = cases[Math.min(Math.max(info.index, 0), cases.length - 1)] || null;
  }
  if (cible) { cible.focus(); cible.select(); }
}

function renderTout() {
  const a = caseScoreActive();
  if ((a && a.value !== a.defaultValue) || sauvegardesEnCours > 0) {
    // Saisie en cours dans une case, ou score en cours d'enregistrement : on ne
    // détruit pas le tableau, on reporte le rendu
    renduEnAttente = true;
    return;
  }
  renduEnAttente = false;
  const focus = capturerFocusScore();
  renderToutBrut();
  restaurerFocusScore(focus);
}

function renderToutBrut() {
  calculerLargeursAdapteesSecurise();
  renderKpiDureeMoyenne();
  renderTerrains();
  renderTop5();
  renderMatchsRotations();
  renderPhaseFinale();
  bindMatchRowEvents();
}

function calculerLargeursAdapteesSecurise() {
  try { largeursAdapteesCache = calculerLargeursAdaptees(); } catch (e) { largeursAdapteesCache = null; }
}

/** Tab / Maj+Tab : case de score suivante / précédente. */
function gererToucheTabScores(e) {
  if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
  const cible = e.target;
  if (!cible || !cible.classList || !cible.classList.contains('score-input')) return;
  const cases = casesScoreVisibles();
  const i = cases.indexOf(cible);
  const suivante = i >= 0 ? cases[i + (e.shiftKey ? -1 : 1)] : null;
  if (!suivante) return; // première / dernière case : comportement normal du navigateur
  e.preventDefault();
  suivante.focus();
  suivante.select();
}

function initSaisieClavierScores() {
  document.addEventListener('keydown', gererToucheTabScores);
  // Une fois la saisie quittée, on applique le rendu qui avait été reporté
  document.addEventListener('focusout', () => {
    // renderTout se reporte lui-même tant qu'une saisie ou un enregistrement est en cours
    setTimeout(() => { if (renduEnAttente) renderTout(); }, 250);
  });
  let timerRedim = null;
  window.addEventListener('resize', () => {
    clearTimeout(timerRedim);
    timerRedim = setTimeout(() => { if (tournoi) renderTout(); }, 250);
  });
}

function renderKpiDureeMoyenne() {
  const termines = matchsCache.filter(m => m.heure_lancement && m.heure_fin);
  if (termines.length === 0) {
    document.getElementById('kpiDureeMoyenne').textContent = '—';
    return;
  }
  const total = termines.reduce((sum, m) => sum + (new Date(m.heure_fin) - new Date(m.heure_lancement)), 0);
  const moyenneMin = Math.round(total / termines.length / 60000);
  document.getElementById('kpiDureeMoyenne').textContent = moyenneMin + ' min';
}

function renderTerrains() {
  const container = document.getElementById('terrainsGrid');
  const nb = tournoi ? tournoi.nb_terrains : 0;
  let html = '';
  for (let n = 1; n <= nb; n++) {
    const occupe = matchsCache.some(m => m.terrain === n && m.heure_lancement && !m.heure_fin);
    const active = filtreTerrain === n;
    html += `<button type="button" class="terrain-btn ${occupe ? 'terrain-occupe' : 'terrain-libre'} ${active ? 'is-active' : ''}" data-terrain="${n}">Terrain ${n}</button>`;
  }
  container.innerHTML = html || '<p>Aucun terrain défini.</p>';

  container.querySelectorAll('.terrain-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const n = Number(btn.getAttribute('data-terrain'));
      filtreTerrain = filtreTerrain === n ? null : n;
      filtreEquipeId = null;
      renderTout();
    });
  });
}

function renderTop5() {
  const container = document.getElementById('top5Container');
  const now = Date.now();

  const html = competitionsCache.map(comp => {
    const equipesComp = equipesCache.filter(e => estEquipeEngagee(e) && e.tournoi_competition_id === comp.id);
    const attentes = equipesComp
      .filter(e => !equipeEnCours(e.id))
      .map(e => {
        const dernier = dernierMatchTermine(e.id);
        if (!dernier) return null;
        const minutes = Math.round((now - new Date(dernier.heure_fin)) / 60000);
        return { equipeId: e.id, minutes };
      })
      .filter(Boolean)
      .sort((a, b) => b.minutes - a.minutes)
      .slice(0, 5);

    if (attentes.length === 0) return '';

    return `
      <div class="top5-comp">
        <h4>${escapeHtml(comp.nom)}</h4>
        <ul class="top5-list">
          ${attentes.map(a => `
            <li>
              <button type="button" class="top5-item ${filtreEquipeId === a.equipeId ? 'is-active' : ''}" data-equipe="${a.equipeId}">
                ${escapeHtml(equipeLabel(a.equipeId))} — <strong>${a.minutes} min</strong>
              </button>
            </li>`).join('')}
        </ul>
      </div>`;
  }).join('');

  container.innerHTML = html || '<p class="section-lead">Pas encore de données d\'attente.</p>';

  container.querySelectorAll('.top5-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-equipe');
      filtreEquipeId = filtreEquipeId === id ? null : id;
      filtreTerrain = null;
      renderTout();
    });
  });
}

// ============================================================
// Regroupement des matchs par rotation
// (une rotation = jusqu'à N matchs, N = nombre de terrains)
// Contraintes : aucune équipe ne joue deux fois dans une même
// rotation, et chaque poule progresse de façon équitable (à
// nombre de terrains suffisant, chaque poule a un match dès la
// 1ère rotation).
// ============================================================

/**
 * Répartit une liste de matchs en rotations équitables (au plus
 * nbTerrains matchs par rotation, aucune équipe ne joue deux fois
 * dans la même rotation, groupes les moins servis prioritaires).
 * groupKeyFn détermine le "groupe" à équilibrer (une poule pour la
 * phase de poules, une compétition+phase pour la phase finale).
 * poidsGroupeFn (facultatif) donne le "poids" d'un groupe (ex. le
 * nombre d'équipes de sa compétition) : un groupe plus lourd est
 * considéré "moins servi" plus longtemps, donc prioritaire plus
 * souvent — les compétitions avancent ainsi au prorata de leur
 * taille plutôt que toutes au même rythme absolu.
 * competitionKeyFn (facultatif) identifie la compétition d'un match :
 * si fourni, chaque ROTATION répartit ses créneaux entre compétitions
 * au prorata exact de leur poids (ex. 6 créneaux sur 9 pour une
 * compétition deux fois plus grande qu'une autre), plutôt que de
 * laisser une compétition ayant plus de poules "grappiller" plus que
 * sa part sur une même rotation (ce qui l'épuiserait trop vite en
 * valeur absolue et laisserait l'autre traîner en fin de tournoi).
 */
function computeGroupesEquitables(matches, groupKeyFn, nbTerrains, poidsGroupeFn, competitionKeyFn) {
  // Matchs déjà lancés : ordre chronologique réel, inchangé
  const avecHeure = matches
    .filter(m => m.heure_lancement)
    .sort((a, b) => new Date(a.heure_lancement) - new Date(b.heure_lancement));
  const groupesLances = [];
  for (let i = 0; i < avecHeure.length; i += nbTerrains) {
    groupesLances.push(avecHeure.slice(i, i + nbTerrains));
  }

  // Matchs pas encore lancés : ordonnancement équitable par groupe
  const sansHeure = matches.filter(m => !m.heure_lancement);
  const parGroupe = {};
  sansHeure.forEach(m => {
    const key = groupKeyFn(m);
    if (!parGroupe[key]) parGroupe[key] = [];
    parGroupe[key].push(m);
  });
  Object.values(parGroupe).forEach(list => list.sort((a, b) => a.numero - b.numero));

  const groupeKeys = Object.keys(parGroupe);
  const compteScheduled = {};
  groupeKeys.forEach(k => { compteScheduled[k] = 0; });

  // Poids et compétition de chaque groupe, calculés une bonne fois avant
  // toute modification des listes (celles-ci seront vidées au fil de
  // l'algorithme, elles ne peuvent donc plus servir de référence ensuite).
  const poidsGroupe = {};
  const competitionDeGroupe = {};
  groupeKeys.forEach(k => {
    const premierMatch = parGroupe[k][0];
    poidsGroupe[k] = poidsGroupeFn ? Math.max(1, poidsGroupeFn(premierMatch)) : 1;
    if (competitionKeyFn) competitionDeGroupe[k] = competitionKeyFn(premierMatch);
  });

  const groupesAPlanifier = [];
  let restant = sansHeure.length;

  function tenterAjout(key, teamsUsed, rotation) {
    const liste = parGroupe[key];
    const idx = liste.findIndex(m => !teamsUsed.has(m.equipe1_id) && !teamsUsed.has(m.equipe2_id));
    if (idx === -1) return false;
    const match = liste.splice(idx, 1)[0];
    teamsUsed.add(match.equipe1_id);
    teamsUsed.add(match.equipe2_id);
    rotation.push(match);
    compteScheduled[key]++;
    restant--;
    return true;
  }

  while (restant > 0) {
    const teamsUsed = new Set();
    const rotation = [];

    if (competitionKeyFn) {
      // 1ère passe : répartition proportionnelle stricte par compétition
      // pour cette rotation précise (ex. 6/9 et 3/9 pour un ratio 2:1).
      const parCompetition = {};
      groupeKeys.forEach(k => {
        if (parGroupe[k].length === 0) return; // poule déjà épuisée
        const compId = competitionDeGroupe[k];
        if (!parCompetition[compId]) parCompetition[compId] = [];
        parCompetition[compId].push(k);
      });
      const compIds = Object.keys(parCompetition);
      const poidsCompetition = {};
      compIds.forEach(cid => { poidsCompetition[cid] = poidsGroupe[parCompetition[cid][0]]; });
      const sommePoids = compIds.reduce((s, cid) => s + poidsCompetition[cid], 0);
      const cible = {};
      compIds.forEach(cid => { cible[cid] = Math.round(nbTerrains * poidsCompetition[cid] / sommePoids); });

      let progresseCible = true;
      while (rotation.length < nbTerrains && progresseCible) {
        progresseCible = false;
        for (const cid of compIds) {
          if (rotation.length >= nbTerrains) break;
          const dejaPris = rotation.filter(m => competitionKeyFn(m) === cid).length;
          if (dejaPris >= cible[cid]) continue; // quota de cette compétition atteint pour cette rotation
          const groupesDeCetteComp = parCompetition[cid].slice().sort((a, b) => compteScheduled[a] - compteScheduled[b]);
          for (const key of groupesDeCetteComp) {
            if (tenterAjout(key, teamsUsed, rotation)) { progresseCible = true; break; }
          }
        }
      }

      // 2e passe : si des créneaux restent vides (une compétition n'a pas
      // pu atteindre son quota, faute de matchs disponibles sans conflit
      // d'équipe), on les redistribue librement, sans quota cette fois.
      let progresseLibre = true;
      while (rotation.length < nbTerrains && progresseLibre) {
        progresseLibre = false;
        const ordre = groupeKeys.slice().sort((a, b) => (compteScheduled[a] / poidsGroupe[a]) - (compteScheduled[b] / poidsGroupe[b]));
        for (const key of ordre) {
          if (rotation.length >= nbTerrains) break;
          if (tenterAjout(key, teamsUsed, rotation)) progresseLibre = true;
        }
      }
    } else {
      // Comportement historique : équité par groupe uniquement, sans
      // distinction ni plafond de compétition.
      let progresse = true;
      while (rotation.length < nbTerrains && progresse) {
        progresse = false;
        const ordre = groupeKeys.slice().sort((a, b) => (compteScheduled[a] / poidsGroupe[a]) - (compteScheduled[b] / poidsGroupe[b]));
        for (const key of ordre) {
          if (rotation.length >= nbTerrains) break;
          if (tenterAjout(key, teamsUsed, rotation)) progresse = true;
        }
      }
    }

    if (rotation.length === 0) break; // sécurité anti-boucle infinie (ne devrait pas arriver)
    groupesAPlanifier.push(rotation);
  }

  return [...groupesLances, ...groupesAPlanifier];
}

/**
 * Calcule le regroupement équitable en rotations pour un ensemble de
 * matchs pas encore lancés, puis ENREGISTRE le numéro de rotation
 * obtenu sur chacun (colonne "rotation") — pour que ce regroupement
 * reste stable ensuite, au lieu d'être recalculé à chaque affichage.
 * Les matchs déjà lancés ou déjà numérotés ne sont jamais touchés.
 * poidsGroupeFn (facultatif) donne le "poids" d'un groupe à partir
 * d'un de ses matchs : les groupes plus lourds avancent plus souvent,
 * au prorata de leur charge réelle de travail plutôt qu'au même
 * rythme absolu pour tous.
 * competitionKeyFn (facultatif) identifie la compétition d'un match :
 * si fourni, chaque rotation répartit ses créneaux entre compétitions
 * au prorata exact de leur poids, plutôt que de laisser une compétition
 * ayant plus de poules dépasser sa part sur une même rotation.
 */
async function persisterRotations(matches, groupKeyFn, poidsGroupeFn, competitionKeyFn) {
  const nbTerrains = Math.max(1, tournoi ? tournoi.nb_terrains : 1);
  const aNumeroter = matches.filter(m => !m.heure_lancement && (m.rotation === null || m.rotation === undefined));
  if (aNumeroter.length === 0) return;

  // Le numéro de rotation continue après le plus grand déjà attribué
  // dans ce même groupe de compétitions, pour ne jamais entrer en
  // collision avec des rotations déjà persistées.
  const dejaNumerotes = matches.filter(m => m.rotation !== null && m.rotation !== undefined);
  const departNumero = dejaNumerotes.length > 0 ? Math.max(...dejaNumerotes.map(m => m.rotation)) : 0;

  const groupes = computeGroupesEquitables(aNumeroter, groupKeyFn, nbTerrains, poidsGroupeFn, competitionKeyFn);
  for (let i = 0; i < groupes.length; i++) {
    const ids = groupes[i].map(m => m.id);
    const { error } = await sbClient.from('matchs').update({ rotation: departNumero + i + 1 }).in('id', ids);
    if (error) console.error('Erreur enregistrement rotation :', error.message);
  }
}

/** Poids d'un match de poule = nombre total d'équipes de sa compétition
 *  (compétitions plus grandes avancent proportionnellement plus vite). */
function poidsParEquipesCompetition(m) {
  return equipesCache.filter(e => estEquipeEngagee(e) && e.tournoi_competition_id === m.tournoi_competition_id).length;
}

/** Poids d'un match de phase finale = nombre total de matchs de SON
 *  tableau précis (Principale ou Consolante) — mesure exacte de la
 *  charge de travail propre à ce tableau, pour que Principale et
 *  Consolante avancent réellement à parts égales dans le temps,
 *  même si leurs tableaux ne sont pas rigoureusement de même taille. */
function poidsParTailleBracket(m) {
  return matchsCache.filter(x => x.tournoi_competition_id === m.tournoi_competition_id && x.phase === m.phase).length;
}

/** Regroupe des matchs déjà numérotés par leur rotation persistée
 *  (lecture simple, sans aucun recalcul — garantit la stabilité). */
function grouperParRotationPersistee(matches) {
  const parRotation = {};
  matches.forEach(m => {
    const key = m.rotation ?? 0;
    if (!parRotation[key]) parRotation[key] = [];
    parRotation[key].push(m);
  });
  return Object.keys(parRotation)
    .map(Number)
    .sort((a, b) => a - b)
    .map(k => parRotation[k]);
}

// ============================================================
// Rendu de la liste des matchs, regroupés par rotation
// ============================================================

function effectiveRotationsRepliees() {
  if (rotationsRepliees !== null) return rotationsRepliees;
  const matchsPoule = matchsCache.filter(m => m.phase === 'poule');
  return matchsPoule.length > 0 && matchsPoule.every(m => matchDecided(m));
}

function renderMatchsRotations() {
  const container = document.getElementById('matchsRotationsContainer');

  if (effectiveRotationsRepliees()) {
    container.innerHTML = '<p class="section-lead">Matchs de poule repliés (terminés). Cliquez sur "Plier / déplier" pour les revoir.</p>';
    return;
  }

  const matchsPoule = matchsCache.filter(m => m.phase === 'poule');
  const rotations = grouperParRotationPersistee(matchsPoule);
  const rotationMinutes = tournoi ? tournoi.rotation_minutes : 20;
  const heureDebut = tournoi && tournoi.heure_debut ? new Date(tournoi.heure_debut) : null;

  let anyShown = false;

  const html = rotations.map((matchsRotation, idx) => {
    let visibles = matchsRotation;

    if (filterMode === 'en_cours') {
      visibles = visibles.filter(m => m.heure_lancement && !m.heure_fin);
    } else if (filterMode === 'possibles') {
      visibles = visibles.filter(m =>
        !m.heure_lancement &&
        !equipeEnCours(m.equipe1_id) && !equipeEnCours(m.equipe2_id) &&
        equipePresente(m.equipe1_id) && equipePresente(m.equipe2_id)
      );
    }

    if (filtreTerrain !== null) visibles = visibles.filter(m => m.terrain === filtreTerrain);
    if (filtreEquipeId !== null) visibles = visibles.filter(m => m.equipe1_id === filtreEquipeId || m.equipe2_id === filtreEquipeId);
    if (filtreEquipe) {
      visibles = visibles.filter(m =>
        equipeSearchHaystack(m.equipe1_id).includes(filtreEquipe) ||
        equipeSearchHaystack(m.equipe2_id).includes(filtreEquipe)
      );
    }

    if (visibles.length === 0) return '';
    anyShown = true;

    let heureEstimeeRotation = '—';
    if (heureDebut) {
      const dt = new Date(heureDebut.getTime() + idx * rotationMinutes * 60000);
      heureEstimeeRotation = dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    }

    return renderRotationBlock(idx + 1, visibles, heureEstimeeRotation);
  }).join('');

  container.innerHTML = anyShown ? html : '<p class="section-lead">Aucun match pour ce filtre.</p>';
}

/** Calcule l'état dérivé d'un match (lançable, statut, durée…), partagé
 *  entre les vues Poule et Phase finale du planning — pour ne plus
 *  dupliquer cette logique dans les deux fonctions de rendu. */
function calculerEtatMatch(m) {
  const now = Date.now();
  const terrainsLibres = getTerrainsLibres();
  const lancable = !m.heure_lancement &&
    !equipeEnCours(m.equipe1_id) && !equipeEnCours(m.equipe2_id) &&
    equipePresente(m.equipe1_id) && equipePresente(m.equipe2_id) &&
    terrainsLibres.length > 0;

  const winnerId = matchWinnerId(m);

  let duree = '—';
  if (m.heure_lancement && m.heure_fin) {
    duree = Math.round((new Date(m.heure_fin) - new Date(m.heure_lancement)) / 60000) + ' min';
  } else if (m.heure_lancement && !m.heure_fin) {
    duree = 'en cours (' + Math.round((now - new Date(m.heure_lancement)) / 60000) + ' min)';
  }

  const heureLancement = m.heure_lancement
    ? new Date(m.heure_lancement).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : '—';

  let motifIndisponible = '';
  if (!m.heure_lancement && !lancable) {
    if (equipeEnCours(m.equipe1_id) || equipeEnCours(m.equipe2_id)) motifIndisponible = 'Une équipe joue déjà';
    else if (!equipePresente(m.equipe1_id) || !equipePresente(m.equipe2_id)) motifIndisponible = 'Équipe non présente';
    else if (terrainsLibres.length === 0) motifIndisponible = 'Aucun terrain libre';
  }

  let statut, rowClass = '';
  if (m.heure_lancement && m.heure_fin) { statut = 'Terminé'; rowClass = 'row-termine'; }
  else if (m.heure_lancement && !m.heure_fin) { statut = 'En cours'; rowClass = 'row-en-cours'; }
  else if (!lancable) { statut = 'Non lancé'; rowClass = 'row-indisponible'; }
  else { statut = 'Non lancé'; }

  return { lancable, winnerId, duree, heureLancement, motifIndisponible, statut, rowClass };
}

/** Couleur du badge de statut (carte repliée sur téléphone) : mêmes teintes que
 *  Tournoi en direct — en cours orange, terminé vert, non lancé neutre. */
function classeBadgeStatut(statut) {
  if (statut === 'En cours') return 'st-en-cours';
  if (statut === 'Terminé') return 'st-termine';
  return 'st-non-lance';
}

/** Ligne de pied de la carte repliée (téléphone) : terrain et scores. */
function resumePiedMatch(m, statut) {
  const morceaux = [];
  if (m.terrain) morceaux.push(`Terrain ${m.terrain}`);
  const sets = [1, 2, 3]
    .filter(n => m[`set${n}_e1`] !== null && m[`set${n}_e1`] !== undefined && m[`set${n}_e2`] !== null && m[`set${n}_e2`] !== undefined)
    .map(n => `${m[`set${n}_e1`]}-${m[`set${n}_e2`]}`);
  if (sets.length) morceaux.push(sets.join('  '));
  return morceaux.join(' · ');
}

/** Rendu commun d'une ligne de match : tableau à colonnes classiques
 *  (dense sur PC, une ligne par match), avec une identité cliquable en
 *  1ère colonne qui se déplie sur mobile (motif déjà utilisé ailleurs
 *  sur le site) plutôt que des blocs regroupés fragiles. */
function renderLigneMatch(m, infoLabel, poule) {
  const { lancable, winnerId, duree, heureLancement, motifIndisponible, statut, rowClass } = calculerEtatMatch(m);
  const nomEquipe1 = equipeLabel(m.equipe1_id);
  const nomEquipe2 = equipeLabel(m.equipe2_id);
  const enCours = statut === 'En cours';

  const setCells = [1, 2, 3].map(n => `
    <td data-col="set${n}" data-label="Set ${n}" class="planning-nowrap">
      <span class="score-set-inline"><input type="number" min="0" class="score-input" data-set="${n}" data-side="e1" value="${m[`set${n}_e1`] ?? ''}"><span class="score-set-tiret">-</span><input type="number" min="0" class="score-input" data-set="${n}" data-side="e2" value="${m[`set${n}_e2`] ?? ''}"></span>
    </td>`).join('');

  const terrainCell = enCours
    ? `<td data-col="terrain" data-label="Terrain" class="planning-nowrap">${renderSelectTerrain(m)}</td>`
    : `<td data-col="terrain" data-label="Terrain" class="planning-nowrap">${m.terrain ?? '—'}</td>`;

  return `
    <tr data-match-id="${m.id}" class="${rowClass}" ${motifIndisponible ? `title="${escapeHtml(motifIndisponible)}"` : ''}>
      <td class="cell-nom" data-col="match">
        <span class="cell-nom-chevron">▸</span>
        <span class="cell-nom-texte">#${m.numero} ${escapeHtml(infoLabel)}</span>
        <span class="cell-nom-statut-mobile"><span class="statut-badge ${classeBadgeStatut(statut)}">${escapeHtml(statut)}</span></span>
        <span class="cell-nom-resume">
          <span class="cr-eq ${winnerId === m.equipe1_id ? 'cr-gagnante' : ''}">${escapeHtml(nomEquipe1)}</span>
          <span class="cr-eq ${winnerId === m.equipe2_id ? 'cr-gagnante' : ''}">${escapeHtml(nomEquipe2)}</span>
          <span class="cr-pied">${escapeHtml(resumePiedMatch(m, statut))}</span>
        </span>
      </td>
      ${poule !== undefined ? `<td data-col="poule" data-label="Poule" class="planning-nowrap">Poule ${poule ?? '—'}</td>` : ''}
      <td data-col="equipe1" data-label="Équipe 1" title="${escapeHtml(nomEquipe1)}" class="planning-nowrap ${winnerId === m.equipe1_id ? 'equipe-gagnante' : ''}">${escapeHtml(nomEquipe1)}</td>
      <td data-col="equipe2" data-label="Équipe 2" title="${escapeHtml(nomEquipe2)}" class="planning-nowrap ${winnerId === m.equipe2_id ? 'equipe-gagnante' : ''}">${escapeHtml(nomEquipe2)}</td>
      ${terrainCell}
      <td data-col="statut" data-label="Statut" class="planning-nowrap">${escapeHtml(statut)}</td>
      ${setCells}
      <td data-col="heure" data-label="Heure lancement">${heureLancement}</td>
      <td data-col="duree" data-label="Durée">${duree}</td>
      <td data-col="actions" data-label="Actions">
        ${!m.heure_lancement
          ? `<button type="button" class="btn btn-primary btn-small lancer-btn" ${lancable ? '' : 'disabled'} title="${escapeHtml(motifIndisponible)}">Lancer</button>`
          : ''}
        ${enCours ? `<button type="button" class="btn btn-ghost btn-small annuler-lancement-btn" title="Remet ce match en \u00abNon lanc\u00e9\u00bb, sans effacer les scores d\u00e9j\u00e0 saisis">Annuler le lancement</button>` : ''}
      </td>
    </tr>`;
}

/** Liste déroulante de terrain, réservée à un match "En cours" — permet
 *  de le réaffecter à un autre terrain resté libre, sans devoir annuler
 *  puis relancer le match. */
function renderSelectTerrain(m) {
  const terrainsDisponibles = Array.from(new Set([m.terrain, ...getTerrainsLibres()].filter(t => t !== null && t !== undefined))).sort((a, b) => a - b);
  return `<select class="terrain-select-inline" data-match-id="${m.id}">
    ${terrainsDisponibles.map(t => `<option value="${t}" ${t === m.terrain ? 'selected' : ''}>Terrain ${t}</option>`).join('')}
  </select>`;
}

/** Largeurs de colonnes par défaut (px) — utilisées tant que la personne
 *  n'a pas fait glisser une poignée pour les ajuster elle-même. */
const LARGEURS_COLONNES_DEFAUT = {
  // Total ≈ 1 150 px : tient sans défilement sur un écran PC de 1366 px
  // (les largeurs réglées à la main par chacun restent prioritaires).
  poule: {
    match: 120, poule: 70, equipe1: 125, equipe2: 125, terrain: 80, statut: 90,
    set1: 100, set2: 100, set3: 100, heure: 80, duree: 66, actions: 96,
  },
  finale: {
    match: 190, equipe1: 125, equipe2: 125, terrain: 80, statut: 90,
    set1: 100, set2: 100, set3: 100, heure: 80, duree: 66, actions: 96,
  },
};

// Largeurs adaptées aux données affichées (recalculées à chaque rendu, voir calculerLargeursAdaptees)
let largeursAdapteesCache = null;
let canvasMesure = null;

/** Largeur (px) d'un texte dans la police du tableau. */
function mesurerTexte(texte, police) {
  if (!canvasMesure) canvasMesure = document.createElement('canvas').getContext('2d');
  canvasMesure.font = police;
  return canvasMesure.measureText(String(texte)).width;
}

/** Calcule les largeurs de colonnes d'après les données réellement affichées :
 *  noms d'équipes les plus longs, durées, boutons d'action présents, et place
 *  disponible à l'écran. Les colonnes « texte » (match, équipes) absorbent
 *  l'écart ; si la place manque, les noms passent sur deux lignes plutôt que
 *  d'être coupés. Les largeurs réglées à la main restent prioritaires. */
function calculerLargeursAdaptees() {
  const largeurConteneur = (id) => { const el = document.getElementById(id); return (el && el.clientWidth) || (window.innerWidth - 120); };
  const police = '14.4px Arial, Helvetica, sans-serif';
  const policeGras = 'bold 14.4px Arial, Helvetica, sans-serif';
  const PAD = 22;       // marges intérieures de cellule + marge de sécurité
  const resultat = {};

  ['poule', 'finale'].forEach(type => {
    // Place réellement disponible : conteneur moins marges et bordures du bloc de rotation
    const dispo = largeurConteneur(type === 'poule' ? 'matchsRotationsContainer' : 'phaseFinaleContainer') - (type === 'poule' ? 34 : 90);
    const matchs = matchsCache.filter(m => type === 'poule'
      ? m.phase === 'poule'
      : ((m.phase === 'principale' || m.phase === 'consolante') && m.equipe1_id && m.equipe2_id));
    const base = LARGEURS_COLONNES_DEFAUT[type];
    const w = {};
    const plusLong = (f) => matchs.reduce((mx, m) => Math.max(mx, f(m)), 0);

    const enCours = matchs.some(m => m.heure_lancement && !m.heure_fin);
    const nonLance = matchs.some(m => !m.heure_lancement);
    w.poule = 76;
    w.terrain = enCours ? 100 : 84;
    w.statut = 86;
    w.set1 = w.set2 = w.set3 = 106;
    w.heure = 78;
    // Durée et boutons peuvent passer sur deux lignes : largeurs modérées
    w.duree = enCours ? 92 : 72;
    w.actions = enCours ? 116 : (nonLance ? 88 : 40);

    // Colonnes « texte » : largeur naturelle, bornée
    const nomEq = (m, k) => mesurerTexte(equipeLabel(m[k]), policeGras);
    const natEq1 = Math.min(260, Math.ceil(plusLong(m => nomEq(m, 'equipe1_id'))) + PAD);
    const natEq2 = Math.min(260, Math.ceil(plusLong(m => nomEq(m, 'equipe2_id'))) + PAD);
    const natMatch = Math.min(type === 'finale' ? 260 : 190, Math.ceil(plusLong(m => {
      const comp = competitionsCache.find(c => c.id === m.tournoi_competition_id);
      const info = type === 'finale' ? `${comp ? comp.nom : '?'} — Consolante — Quarts de finale` : (comp ? comp.nom : '?');
      return mesurerTexte(`#${m.numero} ${info}`, police) + 20;
    })) + PAD);
    w.equipe1 = Math.max(96, natEq1);
    w.equipe2 = Math.max(96, natEq2);
    w.match = Math.max(96, natMatch);

    const colonnes = type === 'poule'
      ? ['match', 'poule', 'equipe1', 'equipe2', 'terrain', 'statut', 'set1', 'set2', 'set3', 'heure', 'duree', 'actions']
      : ['match', 'equipe1', 'equipe2', 'terrain', 'statut', 'set1', 'set2', 'set3', 'heure', 'duree', 'actions'];
    let total = colonnes.reduce((s, c) => s + w[c], 0);
    const souples = ['equipe1', 'equipe2', 'match'];
    if (total > dispo) {
      // Place insuffisante : on rogne les colonnes « texte » (noms sur 2 lignes), jusqu'à 110 px
      let manque = total - dispo;
      for (let tour = 0; tour < 3 && manque > 0; tour++) {
        souples.forEach(c => { const rognable = w[c] - 96; if (rognable > 0 && manque > 0) { const r = Math.min(rognable, Math.ceil(manque / souples.length)); w[c] -= r; manque -= r; } });
      }
    } else {
      // Place en trop : répartie sur les colonnes « texte » (plafond 300 px)
      let reste = dispo - total;
      for (let tour = 0; tour < 4 && reste > 1; tour++) {
        souples.forEach(c => { const ajout = Math.min(300 - w[c], Math.floor(reste / souples.length)); if (ajout > 0) { w[c] += ajout; reste -= ajout; } });
      }
    }
    resultat[type] = { ...base, ...w };
  });
  return resultat;
}

/** Largeurs enregistrées par la personne (localStorage), le cas échéant. */
function chargerLargeursColonnes(type) {
  try {
    const brut = localStorage.getItem('planning_largeurs_' + type);
    return brut ? JSON.parse(brut) : {};
  } catch (e) {
    return {};
  }
}

function sauvegarderLargeurColonne(type, col, largeurPx) {
  const largeurs = chargerLargeursColonnes(type);
  largeurs[col] = largeurPx;
  try {
    localStorage.setItem('planning_largeurs_' + type, JSON.stringify(largeurs));
  } catch (e) { /* stockage indisponible, tant pis */ }
}

/** Génère le <colgroup> + l'en-tête <th> avec poignées de redimensionnement,
 *  pour un type de tableau donné ("poule" ou "finale"). */
function renderEnTeteMatchTable(type) {
  const defauts = (largeursAdapteesCache && largeursAdapteesCache[type]) || LARGEURS_COLONNES_DEFAUT[type];
  const sauvegardees = chargerLargeursColonnes(type);
  const largeur = (col) => sauvegardees[col] || defauts[col];

  const colonnes = type === 'poule'
    ? [
        ['match', 'Match'], ['poule', 'Poule'], ['equipe1', 'Équipe 1'], ['equipe2', 'Équipe 2'],
        ['terrain', 'Terrain'], ['statut', 'Statut'], ['set1', 'Set 1'], ['set2', 'Set 2'], ['set3', 'Set 3'],
        ['heure', 'Lancé à'], ['duree', 'Durée'], ['actions', ''],
      ]
    : [
        ['match', 'Match'], ['equipe1', 'Équipe 1'], ['equipe2', 'Équipe 2'],
        ['terrain', 'Terrain'], ['statut', 'Statut'], ['set1', 'Set 1'], ['set2', 'Set 2'], ['set3', 'Set 3'],
        ['heure', 'Lancé à'], ['duree', 'Durée'], ['actions', ''],
      ];

  const colgroup = `<colgroup>${colonnes.map(([col]) => `<col data-col="${col}" style="width:${largeur(col)}px">`).join('')}</colgroup>`;
  const thead = `<thead><tr>${colonnes.map(([col, label], i) => `
    <th data-col="${col}">${escapeHtml(label)}${i < colonnes.length - 1 ? `<span class="col-resize-handle" data-col="${col}" data-type="${type}" title="Glisser pour redimensionner • Double-clic pour réinitialiser"></span>` : ''}</th>
  `).join('')}</tr></thead>`;

  return colgroup + thead;
}

/** Active le glisser-déposer des poignées de redimensionnement (rebinding
 *  sûr à chaque rendu, puisque les tableaux sont régénérés à chaque
 *  rechargement des matchs). */
function bindColResizeHandles() {
  document.querySelectorAll('.col-resize-handle').forEach(handle => {
    if (handle.dataset.bound) return;
    handle.dataset.bound = 'true';

    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const th = handle.closest('th');
      const table = handle.closest('table');
      const col = handle.getAttribute('data-col');
      const type = handle.getAttribute('data-type');
      const colonneEl = table.querySelector(`colgroup col[data-col="${col}"]`);
      if (!th || !colonneEl) return;

      const startX = e.clientX;
      const startWidth = th.offsetWidth;
      handle.classList.add('is-resizing');

      function onMouseMove(ev) {
        const nouvelleLargeur = Math.max(40, startWidth + (ev.clientX - startX));
        colonneEl.style.width = nouvelleLargeur + 'px';
      }
      function onMouseUp() {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        handle.classList.remove('is-resizing');
        sauvegarderLargeurColonne(type, col, parseInt(colonneEl.style.width, 10));
      }
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    });

    // Double-clic : revient à la largeur par défaut de cette colonne.
    handle.addEventListener('dblclick', () => {
      const table = handle.closest('table');
      const col = handle.getAttribute('data-col');
      const type = handle.getAttribute('data-type');
      const colonneEl = table.querySelector(`colgroup col[data-col="${col}"]`);
      if (!colonneEl) return;
      const defaut = LARGEURS_COLONNES_DEFAUT[type][col];
      colonneEl.style.width = defaut + 'px';
      sauvegarderLargeurColonne(type, col, defaut);
    });
  });
}

function renderRotationBlock(numeroRotation, matchs, heureEstimeeRotation) {
  const rows = matchs.map(m => {
    const comp = competitionsCache.find(c => c.id === m.tournoi_competition_id);
    return renderLigneMatch(m, comp ? comp.nom : '?', m.poule);
  }).join('');

  return `
    <div class="poule-block">
      <h3 class="poule-block-title">Rotation ${numeroRotation} <span class="poule-count">(estimée ${heureEstimeeRotation})</span></h3>
      <div class="table-wrap">
        <table class="schedule table-center match-table">
          ${renderEnTeteMatchTable('poule')}
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>`;
}

// ============================================================
// Rendu de la phase finale (Principale / Consolante), par tour
// ============================================================

function renderPhaseFinale() {
  const container = document.getElementById('phaseFinaleContainer');
  const matchsFinale = matchsCache.filter(m =>
    (m.phase === 'principale' || m.phase === 'consolante') && m.equipe1_id && m.equipe2_id
  );
  const rotations = grouperParRotationPersistee(matchsFinale);

  if (rotations.length === 0) {
    container.innerHTML = '';
    return;
  }

  const noms = { principale: 'Principale', consolante: 'Consolante' };
  let anyShown = false;

  const blocs = rotations.map((matchsRotation, idx) => {
    let visibles = matchsRotation;

    if (filterMode === 'en_cours') {
      visibles = visibles.filter(m => m.heure_lancement && !m.heure_fin);
    } else if (filterMode === 'possibles') {
      visibles = visibles.filter(m =>
        !m.heure_lancement &&
        !equipeEnCours(m.equipe1_id) && !equipeEnCours(m.equipe2_id) &&
        equipePresente(m.equipe1_id) && equipePresente(m.equipe2_id)
      );
    }
    if (filtreTerrain !== null) visibles = visibles.filter(m => m.terrain === filtreTerrain);
    if (filtreEquipeId !== null) visibles = visibles.filter(m => m.equipe1_id === filtreEquipeId || m.equipe2_id === filtreEquipeId);
    if (filtreEquipe) {
      visibles = visibles.filter(m =>
        equipeSearchHaystack(m.equipe1_id).includes(filtreEquipe) ||
        equipeSearchHaystack(m.equipe2_id).includes(filtreEquipe)
      );
    }

    if (visibles.length === 0) return '';
    anyShown = true;
    return renderBracketRotationBlock(idx + 1, visibles, noms);
  }).join('');

  container.innerHTML = anyShown
    ? `<section class="admin-section"><h2>Phase finale par rotation</h2><p class="section-lead">Enchaînement équitable des matchs de phase finale, toutes compétitions et phases (Principale / Consolante) confondues.</p>${blocs}</section>`
    : '';
}

function renderBracketRotationBlock(numeroRotation, matchs, noms) {
  const rows = matchs.map(m => {
    const comp = competitionsCache.find(c => c.id === m.tournoi_competition_id);
    const nbMatchsMemeTour = matchsCache.filter(x =>
      x.tournoi_competition_id === m.tournoi_competition_id && x.phase === m.phase && x.tour === m.tour
    ).length;
    const competitionLabel = `${comp ? comp.nom : '?'} — ${noms[m.phase] || m.phase} — ${nomDuTour(nbMatchsMemeTour * 2)}`;
    return renderLigneMatch(m, competitionLabel, undefined);
  }).join('');

  return `
    <div class="poule-block">
      <h3 class="poule-block-title">Rotation ${numeroRotation}</h3>
      <div class="table-wrap">
        <table class="schedule table-center match-table">
          ${renderEnTeteMatchTable('finale')}
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>`;
}

function getTerrainsLibres() {
  const nb = tournoi ? tournoi.nb_terrains : 0;
  const libres = [];
  for (let n = 1; n <= nb; n++) {
    const occupe = matchsCache.some(m => m.terrain === n && m.heure_lancement && !m.heure_fin);
    if (!occupe) libres.push(n);
  }
  return libres;
}

function bindMatchRowEvents() {
  bindColResizeHandles();

  document.querySelectorAll('.match-table .cell-nom').forEach(cell => {
    cell.addEventListener('click', () => {
      cell.closest('tr').classList.toggle('row-expanded');    });
  });

  document.querySelectorAll('.lancer-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const matchId = e.target.closest('tr').getAttribute('data-match-id');
      const match = matchsCache.find(m => m.id === matchId);
      const tempsMin = tournoi ? tournoi.temps_min_minutes : 0;

      if (match && tempsMin > 0) {
        const alertes = [];
        [match.equipe1_id, match.equipe2_id].forEach(eqId => {
          const dernier = dernierMatchTermine(eqId);
          if (dernier) {
            const minutes = Math.round((Date.now() - new Date(dernier.heure_fin)) / 60000);
            if (minutes < tempsMin) {
              alertes.push(`${equipeLabel(eqId)} : match précédent terminé il y a seulement ${minutes} min`);
            }
          }
        });
        if (alertes.length > 0) {
          const proceed = confirm(
            `Temps de repos insuffisant (minimum recommandé : ${tempsMin} min) :\n\n${alertes.join('\n')}\n\nLancer quand même ce match ?`
          );
          if (!proceed) return;
        }
      }

      const terrainsLibres = getTerrainsLibres();
      if (terrainsLibres.length === 0) { alert('Aucun terrain libre.'); return; }
      const terrain = terrainsLibres[0];
      const { error } = await sbClient.from('matchs').update({
        terrain,
        heure_lancement: new Date().toISOString(),
      }).eq('id', matchId);
      if (error) { alert('Erreur : ' + error.message); return; }
      await loadAll(tournoi.id, true);
    });
  });

  document.querySelectorAll('.terrain-select-inline').forEach(select => {
    select.addEventListener('change', async (e) => {
      const matchId = select.getAttribute('data-match-id');
      const nouveauTerrain = parseInt(select.value, 10);
      const { error } = await sbClient.from('matchs').update({ terrain: nouveauTerrain }).eq('id', matchId);
      if (error) { alert('Erreur : ' + error.message); return; }
      await loadAll(tournoi.id, true);
    });
  });

  document.querySelectorAll('.annuler-lancement-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const matchId = e.target.closest('tr').getAttribute('data-match-id');
      if (!confirm('Annuler le lancement de ce match ? Il repassera "Non lancé" (les scores déjà saisis restent conservés).')) return;
      const { error } = await sbClient.from('matchs').update({
        terrain: null,
        heure_lancement: null,
      }).eq('id', matchId);
      if (error) { alert('Erreur : ' + error.message); return; }
      await loadAll(tournoi.id, true);
    });
  });

  document.querySelectorAll('.score-input').forEach(input => {
    input.addEventListener('focus', (e) => e.target.select());
    input.addEventListener('change', async (e) => {
      const row = e.target.closest('tr');
      const matchId = row.getAttribute('data-match-id');
      const setN = e.target.getAttribute('data-set');
      const side = e.target.getAttribute('data-side');
      const field = `set${setN}_${side}`;
      const value = e.target.value === '' ? null : Number(e.target.value);
      await saveMatchField(matchId, field, value);
    });
  });
}

/** Enregistre une case ; tant qu'un enregistrement est en cours, le tableau
 *  n'est pas reconstruit (voir renderTout), puis il l'est une fois terminé. */
async function saveMatchField(matchId, field, value) {
  sauvegardesEnCours++;
  try {
    await saveMatchFieldBrut(matchId, field, value);
  } finally {
    sauvegardesEnCours--;
    if (sauvegardesEnCours === 0 && renduEnAttente) renderTout();
  }
}

async function saveMatchFieldBrut(matchId, field, value) {
  const patch = { [field]: value };
  const match = matchsCache.find(m => m.id === matchId);
  let updated = match;

  if (match && field.startsWith('set')) {
    updated = { ...match, [field]: value };
    if (!match.heure_fin && matchDecided(updated)) {
      patch.heure_fin = new Date().toISOString();
    }
    // Match en mémoire mis à jour AVANT l'envoi : une saisie rapide (Tab)
    // enchaîne plusieurs cases plus vite que les allers-retours réseau ;
    // chaque case doit partir du score complet déjà saisi pour détecter la
    // fin du match et le vainqueur (sinon le match restait « en cours »).
    Object.assign(match, patch);
  }

  const { error } = await sbClient.from('matchs').update(patch).eq('id', matchId);
  if (error) { alert('Erreur : ' + error.message); await loadAll(tournoi.id, true); return; }

  // Propagation automatique du vainqueur vers le tour suivant (phase finale)
  if (match && field.startsWith('set') && matchDecided(updated)) await propagerVainqueur(match, updated);

  demanderRechargementDifferePlanning();
}

/** Place le vainqueur d'un match terminé dans le match suivant du tableau
 *  (phase finale) et, si ce dernier a désormais ses deux équipes, lui
 *  attribue une rotation. Sans effet pour un match sans suite (poule,
 *  finale). Utilisée par la saisie du planning et par la simulation du mode test. */
async function propagerVainqueur(match, updated) {
  if (!match || !match.match_suivant_id || !match.slot_suivant) return;
  const winnerId = matchWinnerId(updated);
  const slotField = match.slot_suivant === 'e1' ? 'equipe1_id' : 'equipe2_id';
  await sbClient.from('matchs').update({ [slotField]: winnerId }).eq('id', match.match_suivant_id);

  // Si le match suivant a désormais ses deux équipes connues, il devient
  // éligible à une rotation : on lui en attribue une (sans toucher aux autres).
  const { data: matchSuivant } = await sbClient.from('matchs').select('*').eq('id', match.match_suivant_id).single();
  if (matchSuivant && matchSuivant.equipe1_id && matchSuivant.equipe2_id && matchSuivant.rotation == null) {
    const { data: matchsFinaleConnus } = await sbClient
      .from('matchs')
      .select('*')
      .in('phase', ['principale', 'consolante'])
      .not('equipe1_id', 'is', null)
      .not('equipe2_id', 'is', null)
      .eq('tournoi_competition_id', matchSuivant.tournoi_competition_id);
    await persisterRotations(matchsFinaleConnus || [], m => `${m.tournoi_competition_id}|${m.phase}`, poidsParTailleBracket, m => m.tournoi_competition_id);
  }
}

let planningReloadTimer = null;

/** Regroupe les rechargements déclenchés par la saisie des scores : sans
 *  ce différé, chaque case enregistrée (à chaque Tabulation) reconstruit
 *  aussitôt tout le tableau, ce qui peut "voler" le focus si la personne
 *  tabule plus vite que le temps d'un aller-retour réseau. En attendant
 *  une courte pause dans la saisie, plusieurs cases saisies à la suite
 *  ne provoquent qu'un seul rechargement, une fois la saisie posée. */
function demanderRechargementDifferePlanning() {
  clearTimeout(planningReloadTimer);
  planningReloadTimer = setTimeout(async () => {
    // Le rechargement reconstruit toutes les lignes ; renderTout (appelé à la
    // fin de loadAll) conserve le curseur dans la case de score active, ou
    // reporte le rendu tant qu'une saisie est en cours.
    await loadAll(tournoi.id, true);
  }, 700);
}

// ============================================================
// Utilitaires
// ============================================================

function toLocalInputValue(isoString) {
  const d = new Date(isoString);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// escapeHtml : fonction commune, définie dans auth.js

document.addEventListener('DOMContentLoaded', initPage);
