// ============================================================
// TBK — Tournoi TBK, type « Ronde suisse »
// (page salade.html, tournois dont format = 'suisse')
//
// - Participants : prénom uniquement, matchs en SIMPLE.
// - Nombre de rondes fixé à la création (salade_tournois.nb_rondes).
// - Chaque ronde est tirée par le site : les joueurs sont classés (points,
//   puis Buchholz, puis différence de points) et affrontent un joueur de
//   même niveau, sans jamais rejouer le même adversaire si c'est possible.
//   Ronde 1 : tirage au sort.
// - Nombre impair de joueurs présents : un joueur est EXEMPT (« bye ») et
//   gagne la ronde (1 point, sans match). C'est le joueur le moins bien
//   classé qui n'a pas encore été exempt.
// - Points : 1 par victoire (exempt compris), 0 par défaite.
//   Classement : points, Buchholz (somme des points des adversaires
//   rencontrés), différence de points, points marqués.
// - Données : salade_tours (une ligne par ronde, repos = joueur exempt) et
//   salade_matchs (ronde = numéro de la ronde, terrain = numéro de table,
//   joueur_a1 / joueur_b1). Les terrains réellement utilisés sont calculés à
//   l'affichage : les matchs non joués, dans l'ordre des tables, occupent
//   les terrains libres (le reste attend).
// - Joueurs retirés / forfaits, scores, « Mes matchs » : mêmes mécanismes
//   que le Tournoi Simple / Poules (js/tournoi-poules.js).
//
// L'état commun (sd.tournoi, sd.joueurs, sd.tours, sd.matchs, droits) est
// géré par js/salade.js. Fonctions de calcul sans accès à la base : testables
// isolément.
// ============================================================

function swCle(a, b) { return a < b ? `${a}|${b}` : `${b}|${a}`; }

function swMelanger(liste, rng) {
  const t = liste.slice();
  for (let i = t.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [t[i], t[j]] = [t[j], t[i]];
  }
  return t;
}

/** Statistiques de chaque joueur : points, Buchholz, adversaires, exempts… */
function swScores(joueurs, matchs, tours) {
  const l = Object.fromEntries((joueurs || []).map(j => [j.id, {
    id: j.id, nom: j.nom, retire: !!j.retire, joues: 0, victoires: 0, defaites: 0, exempts: 0, pour: 0, contre: 0, adversaires: []
  }]));
  (matchs || []).forEach(m => {
    const a = l[m.joueur_a1], b = l[m.joueur_b1];
    if (a && b) { a.adversaires.push(b.id); b.adversaires.push(a.id); }
    if (m.score_a === null || m.score_a === undefined || m.score_b === null || m.score_b === undefined) return;
    const sa = Number(m.score_a), sb = Number(m.score_b);
    [[a, sa, sb], [b, sb, sa]].forEach(([x, pour, contre]) => {
      if (!x) return;
      x.joues++; x.pour += pour; x.contre += contre;
      if (pour > contre) x.victoires++; else if (pour < contre) x.defaites++;
    });
  });
  (tours || []).forEach(t => (t.repos || []).forEach(id => { if (l[id]) l[id].exempts++; }));
  Object.values(l).forEach(x => { x.points = x.victoires + x.exempts; x.diff = x.pour - x.contre; });
  Object.values(l).forEach(x => { x.buchholz = x.adversaires.reduce((n, id) => n + (l[id] ? l[id].points : 0), 0); });
  return l;
}

function swComparer(x, y) {
  return (y.points - x.points) || (y.buchholz - x.buchholz) || (y.diff - x.diff) || (y.pour - x.pour);
}

/** Classement général (retirés compris, avec leur historique). */
function swClassement(joueurs, matchs, tours) {
  return Object.values(swScores(joueurs, matchs, tours))
    .sort((x, y) => swComparer(x, y) || String(x.nom).localeCompare(String(y.nom), 'fr'));
}

/**
 * Appariements de la ronde suivante.
 * @param {object} p
 * @param {Array}  p.joueurs  joueurs présents et non retirés {id, nom}
 * @param {Array}  p.matchs   matchs des rondes précédentes
 * @param {Array}  p.tours    rondes précédentes {repos: [ids]}
 * @param {Function} [p.rng]  générateur aléatoire (tests)
 * @returns {{paires: Array<[string,string]>, exempt: string|null, rejouees: number}}
 *   paires : la meilleure table en premier ; rejouees : nombre de rencontres déjà jouées (inévitables).
 */
function swAppairer(p) {
  const rng = p.rng || Math.random;
  const joueurs = p.joueurs || [];
  if (joueurs.length < 2) throw new Error('Il faut au moins 2 joueurs présents pour former une ronde.');
  const sc = swScores(joueurs, p.matchs, p.tours);
  const deja = new Set();
  (p.matchs || []).forEach(m => { if (m.joueur_a1 && m.joueur_b1) deja.add(swCle(m.joueur_a1, m.joueur_b1)); });

  // Classement du moment ; le hasard départage les égalités parfaites (ronde 1 : tirage au sort)
  let liste = swMelanger(joueurs.map(j => sc[j.id]), rng).sort(swComparer);

  let exempt = null;
  if (liste.length % 2) {
    const ordre = liste.slice().reverse(); // du moins bien classé au mieux classé
    exempt = (ordre.find(x => !x.exempts) || ordre[0]).id;
    liste = liste.filter(x => x.id !== exempt);
  }

  let essais = 0;
  const chercher = (rest, interdireRevanche) => {
    if (!rest.length) return [];
    if (++essais > 60000) return null;
    const a = rest[0];
    let candidats = rest.slice(1).map((b, i) => ({ b, i, revanche: deja.has(swCle(a.id, b.id)) }));
    if (interdireRevanche) candidats = candidats.filter(c => !c.revanche);
    else candidats.sort((x, y) => (x.revanche ? 1 : 0) - (y.revanche ? 1 : 0)); // tri stable : proximité de classement conservée
    for (const c of candidats) {
      const suite = chercher(rest.slice(1).filter((_, i) => i !== c.i), interdireRevanche);
      if (suite) return [[a.id, c.b.id], ...suite];
    }
    return null;
  };

  let paires = chercher(liste, true);
  if (!paires) { essais = 0; paires = chercher(liste, false); }
  if (!paires) throw new Error('Appariement impossible avec ces joueurs.');
  return { paires, exempt, rejouees: paires.filter(([x, y]) => deja.has(swCle(x, y))).length };
}

if (typeof module !== 'undefined') module.exports = { swScores, swClassement, swAppairer };

// ------------------------------------------------------------
// Accesseurs
// ------------------------------------------------------------
function swNbRondes() { return Math.max(1, (sd.tournoi && sd.tournoi.nb_rondes) || 5); }
function swDerniereRonde() { return sd.tours.length ? sd.tours[sd.tours.length - 1] : null; }
function swMatchsRonde(tour) {
  return sd.matchs.filter(m => m.tour_id === tour.id).sort((a, b) => (a.terrain || 0) - (b.terrain || 0));
}
function swPresents() { return sd.joueurs.filter(j => j.present && !j.retire); }

/** Terrains occupés dans une ronde : les matchs non joués, dans l'ordre des tables. */
function swEtiquettes(matchsRonde) {
  const t = Math.max(1, (sd.tournoi && sd.tournoi.nb_terrains) || 1);
  const etiquettes = {};
  matchsRonde.filter(m => !sdScoreSaisi(m)).forEach((m, i) => { etiquettes[m.id] = i < t ? `Terrain ${i + 1}` : 'En attente d\'un terrain'; });
  return etiquettes;
}

// ------------------------------------------------------------
// Rendu
// ------------------------------------------------------------
function swRendre() {
  const zone = document.getElementById('tpContenu');
  const nbR = swNbRondes();
  const termine = sd.tournoi.statut === 'termine';
  const editable = sd.gestion && !termine;
  const moi = sdLireMoi();
  const tour = swDerniereRonde();
  const matchsTour = tour ? swMatchsRonde(tour) : [];
  const restants = matchsTour.filter(m => !sdScoreSaisi(m)).length;
  const presents = swPresents();
  const toutesJouees = sd.tours.length >= nbR && tour && !restants;

  let html = '';
  if (sd.gestion) html += swHtmlParticipants(editable, presents);

  if (!sd.gestion && sd.joueurs.length) {
    html += `<section class="admin-section tp-moi" data-onglet="mes">
      <label>Mes matchs
        <select id="tpMoiSelect"><option value="">Choisir mon prénom…</option>
          ${sd.joueurs.slice().sort((a, b) => a.nom.localeCompare(b.nom, 'fr')).map(j => `<option value="${j.id}" ${j.id === moi ? 'selected' : ''}>${escapeHtml(j.nom)}</option>`).join('')}
        </select>
      </label>
      <div id="tpMesMatchs">${swHtmlMesMatchs(moi)}</div>
    </section>`;
  }

  // Ronde en cours
  const etiquettes = swEtiquettes(matchsTour);
  const exempt = tour && (tour.repos || [])[0];
  html += `<section class="admin-section sw-ronde" id="swRonde" data-onglet="ronde">
    <h2>${tour ? `Ronde ${tour.numero} sur ${nbR}${toutesJouees ? ' — terminée' : ''}` : `Ronde 1 sur ${nbR}`}</h2>
    ${editable ? `<div class="inscriptions-actions">
      ${sd.tours.length < nbR ? `<button type="button" class="btn btn-primary btn-small" data-sw-generer="1">Générer la ronde ${(tour ? tour.numero : 0) + 1}</button>` : ''}
      ${tour && !matchsTour.some(sdScoreSaisi) ? '<button type="button" class="btn btn-ghost btn-small" data-sw-refaire="1">Refaire le tirage de cette ronde</button>' : ''}
      ${tour ? '<button type="button" class="btn btn-danger btn-small" data-sw-supprimer-ronde="1">Supprimer cette ronde</button>' : ''}
    </div>` : ''}
    <p class="form-hint" id="tpHint">${swTexteAide(tour, restants, presents.length, nbR, editable)}</p>
    ${matchsTour.length ? `<div class="sw-matchs">${matchsTour.map(m => tpHtmlMatch(m, editable, moi, { etiquette: etiquettes[m.id] || '' })).join('')}</div>` : ''}
    ${exempt ? `<p class="sd-repos"><strong>Exempt (victoire sans match) :</strong> <span class="${exempt === moi ? 'sd-moi' : ''}">${escapeHtml(sdNom(exempt))}</span></p>` : ''}
  </section>`;

  html += swHtmlClassement(moi, termine || toutesJouees);

  const anciennes = sd.tours.slice(0, -1).reverse();
  if (anciennes.length) {
    html += `<section class="admin-section sw-anciennes" data-onglet="rondes"><h2>Rondes précédentes</h2>
      ${anciennes.map(t => `<details class="tp-matchs"><summary>Ronde ${t.numero}${(t.repos || [])[0] ? ` — exempt : ${escapeHtml(sdNom(t.repos[0]))}` : ''}</summary>
        ${swMatchsRonde(t).map(m => tpHtmlMatch(m, editable, moi)).join('')}</details>`).join('')}
    </section>`;
  }
  zone.innerHTML = html;
}

function swTexteAide(tour, restants, nbPresents, nbR, editable) {
  if (!tour) {
    return editable
      ? (nbPresents >= 2 ? `${nbPresents} ${sdEnDouble(sd.tournoi) ? 'équipe' : 'joueur'}${nbPresents > 1 ? 's' : ''} présent${nbPresents > 1 ? 's' : ''} : ${Math.floor(nbPresents / 2)} match${Math.floor(nbPresents / 2) > 1 ? 's' : ''} par ronde${nbPresents % 2 ? ', 1 exempt' : ''}. La ronde 1 est tirée au sort.` : 'Ajoutez au moins 2 participants présents pour générer la ronde 1.')
      : 'La première ronde n\'a pas encore été tirée.';
  }
  if (restants) return `${restants} match${restants > 1 ? 's' : ''} à jouer dans cette ronde.`;
  if (sd.tours.length >= nbR) return `Les ${nbR} rondes sont jouées : le classement ci-dessous est définitif${editable ? ' (vous pouvez terminer le tournoi).' : '.'}`;
  return `Ronde ${tour.numero} terminée${editable ? ` : vous pouvez générer la ronde ${tour.numero + 1}.` : '.'}`;
}

function swHtmlParticipants(editable, presents) {
  const actifs = sd.joueurs.filter(j => !j.retire);
  const retires = sd.joueurs.filter(j => j.retire);
  const liste = [...actifs, ...retires].sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  return `<section class="admin-section" data-onglet="participants">
    <h2>Participants <span class="count-badge">(${presents.length} présent${presents.length > 1 ? 's' : ''} / ${actifs.length})</span></h2>
    <p class="form-hint">${sdEnDouble(sd.tournoi) ? 'Équipes fixes de 2 joueurs : saisissez chaque équipe sous la forme « Julien / Marc » (plusieurs équipes séparées par des virgules ou des retours à la ligne). Chaque équipe joue ses matchs en double. ' : 'Prénom uniquement. '}Ajoutez les participants (un prénom, ou plusieurs séparés par des virgules, puis Entrée ou « Ajouter »). Un participant ajouté en cours de tournoi joue dès la ronde suivante ; décochez « Présent » pour une pause (il n'est plus apparié). Deux participants ne peuvent pas avoir le même prénom : ajoutez une initiale (« Julien B. »).</p>
    ${editable ? `<div class="tp-ajout">
      <input type="text" class="sw-ajout-texte" placeholder="${sdEnDouble(sd.tournoi) ? 'Équipe(s) : Julien / Marc, Léa / Anne' : 'Prénom(s), séparés par des virgules'}" aria-label="Prénoms à ajouter" autocomplete="off">
      <button type="button" class="btn btn-ghost btn-small" data-sw-ajouter="1">Ajouter</button>
    </div>` : ''}
    <ul class="tp-participants sw-participants">
      ${liste.map(j => j.retire ? `<li data-joueur="${j.id}" class="tp-li-forfait">
        <span class="tp-prenom">${escapeHtml(j.nom)}</span><span class="statut-badge tp-badge-forfait">Forfait</span>
        ${editable ? `<button type="button" class="btn btn-ghost btn-small" data-tp-reintegrer="${j.id}">Réintégrer</button>` : ''}
      </li>` : `<li data-joueur="${j.id}" class="${j.present ? '' : 'sd-absent'}">
        <span class="tp-prenom">${escapeHtml(j.nom)}</span>
        ${editable ? `<label class="sd-case"><input type="checkbox" data-sw-present="${j.id}" ${j.present ? 'checked' : ''}> Présent</label>
        <button type="button" class="tp-retirer" data-tp-retirer="${j.id}" aria-label="Retirer ${escapeHtml(j.nom)}" title="Retirer (forfait s'il a déjà joué)">✕</button>` : ''}
      </li>`).join('') || '<li class="tp-vide">Aucun participant</li>'}
    </ul>
    <p class="form-hint" id="swHintParticipants"></p>
  </section>`;
}

function swHtmlClassement(moi, definitif) {
  const lignes = swClassement(sd.joueurs, sd.matchs, sd.tours).filter(l => !l.retire || l.joues || l.exempts);
  let rangPrec = 0, cle = null;
  return `<section class="admin-section sw-classement" data-onglet="classement">
    <h2>Classement</h2>
    <div class="table-wrap">
      <table class="schedule tp-classement">
        <thead><tr><th>#</th><th>${sdEnDouble(sd.tournoi) ? 'Équipe' : 'Joueur'}</th><th title="Points : 1 par victoire (exempt compris)">Pts</th><th title="Matchs joués">J</th><th title="Victoires">V</th><th title="Défaites">D</th><th title="Buchholz : somme des points des adversaires rencontrés">Buch.</th><th title="Différence de points">Diff.</th></tr></thead>
        <tbody>${lignes.length ? lignes.map((l, i) => {
          const c = `${l.points}|${l.buchholz}|${l.diff}|${l.pour}`;
          const rang = c === cle ? rangPrec : i + 1;
          cle = c; rangPrec = rang;
          const medaille = definitif && l.joues ? ({ 1: '🥇 ', 2: '🥈 ', 3: '🥉 ' }[rang] || '') : '';
          return `<tr class="${l.id === moi ? 'sd-ligne-moi' : ''}">
            <td>${medaille}${rang}</td>
            <td><strong>${escapeHtml(l.nom)}</strong>${l.retire ? ' <span class="tp-forfait-mention">(forfait)</span>' : ''}</td>
            <td><strong>${l.points}</strong></td><td>${l.joues}</td><td>${l.victoires}</td><td>${l.defaites}</td><td>${l.buchholz}</td>
            <td>${l.diff > 0 ? '+' : ''}${l.diff}</td></tr>`;
        }).join('') : '<tr><td colspan="8">Aucun participant.</td></tr>'}</tbody>
      </table>
    </div>
    <p class="form-hint">Pts : 1 par victoire, l'exempt de la ronde gagne 1 point sans match. Buch. (Buchholz) : somme des points des adversaires rencontrés, il départage les égalités, puis la différence de points.</p>
  </section>`;
}

function swHtmlMesMatchs(moi) {
  const j = moi && sdJoueur(moi);
  if (!j) return '';
  const tour = swDerniereRonde();
  const cl = swClassement(sd.joueurs, sd.matchs, sd.tours);
  const rang = cl.findIndex(l => l.id === moi);
  const l = cl[rang];
  const mes = sd.matchs.filter(m => m.joueur_a1 === moi || m.joueur_b1 === moi);
  let actuel = 'Aucune ronde tirée pour le moment.';
  if (tour) {
    const m = mes.find(x => x.tour_id === tour.id);
    if (m) {
      const adv = m.joueur_a1 === moi ? m.joueur_b1 : m.joueur_a1;
      const etiquette = swEtiquettes(swMatchsRonde(tour))[m.id];
      actuel = sdScoreSaisi(m)
        ? `<strong>Ronde ${tour.numero} : match terminé</strong> contre ${escapeHtml(sdNom(adv))} (${m.joueur_a1 === moi ? m.score_a : m.score_b} – ${m.joueur_a1 === moi ? m.score_b : m.score_a})`
        : `<strong>Ronde ${tour.numero} : ${escapeHtml(etiquette || 'à jouer')}</strong> contre ${escapeHtml(sdNom(adv))}`;
    } else if ((tour.repos || []).includes(moi)) actuel = `<strong>Ronde ${tour.numero} : exempt</strong> — victoire sans jouer (1 point).`;
    else actuel = `Pas de match pour vous à la ronde ${tour.numero}.`;
  }
  return `<p class="tp-prochain">${actuel}</p>
    ${l ? `<p class="form-hint">${rang + 1}<sup>${rang === 0 ? 'er' : 'e'}</sup> sur ${cl.length} · ${l.points} point${l.points > 1 ? 's' : ''} · ${l.victoires} victoire${l.victoires > 1 ? 's' : ''}, ${l.defaites} défaite${l.defaites > 1 ? 's' : ''}</p>` : ''}
    ${mes.length ? mes.sort((a, b) => (a.ronde || 0) - (b.ronde || 0)).map(m => tpHtmlMatch(m, false, moi, { etiquette: `Ronde ${m.ronde}` })).join('') : ''}`;
}

// ------------------------------------------------------------
// Actions (organisation)
// ------------------------------------------------------------
function swHint(texte, id) { const h = document.getElementById(id || 'tpHint'); if (h) h.textContent = texte; }

async function swAjouter() {
  const champ = document.querySelector('.sw-ajout-texte');
  const prenoms = tpLirePrenoms(champ.value);
  if (!prenoms.length) return;
  const existants = new Set(sd.joueurs.map(j => j.nom.toLowerCase()));
  const nouveaux = [], doublons = [];
  prenoms.forEach(n => {
    if (existants.has(n.toLowerCase())) { doublons.push(n); return; }
    existants.add(n.toLowerCase());
    nouveaux.push({ tournoi_id: sd.tournoi.id, nom: n });
  });
  if (!nouveaux.length) { swHint(`Déjà inscrit${doublons.length > 1 ? 's' : ''} : ${doublons.join(', ')} (ajoutez une initiale pour distinguer deux prénoms identiques).`, 'swHintParticipants'); return; }
  const { error } = await sbClient.from('salade_joueurs').insert(nouveaux);
  if (error) { swHint('Erreur : ' + error.message, 'swHintParticipants'); return; }
  await chargerDonnees(); renderTout();
  swHint(`${nouveaux.length} ${sdMotParticipant(sd.tournoi, nouveaux.length > 1)} ajouté${nouveaux.length > 1 ? 's' : ''}${doublons.length ? ` (déjà inscrits, ignorés : ${doublons.join(', ')})` : ''}.`, 'swHintParticipants');
}

async function swPresence(id, present) {
  const { error } = await sbClient.from('salade_joueurs').update({ present }).eq('id', id);
  if (error) { swHint('Erreur : ' + error.message, 'swHintParticipants'); }
  await chargerDonnees(); renderTout();
}

/** Tire et enregistre la ronde `numero` (les rondes précédentes sont celles de numéro inférieur). */
async function swTirer(numero) {
  const boutons = [...document.querySelectorAll('[data-sw-generer], [data-sw-refaire], [data-sw-supprimer-ronde]')];
  boutons.forEach(b => { b.disabled = true; });
  swHint('Tirage en cours…');
  try {
    const anciens = sd.tours.filter(t => t.numero < numero);
    const ids = new Set(anciens.map(t => t.id));
    const tirage = swAppairer({ joueurs: swPresents(), matchs: sd.matchs.filter(m => ids.has(m.tour_id)), tours: anciens });
    const { data: tour, error } = await sbClient.from('salade_tours')
      .insert({ tournoi_id: sd.tournoi.id, numero, repos: tirage.exempt ? [tirage.exempt] : [] }).select().single();
    if (error) throw error;
    const lignes = tirage.paires.map(([a, b], i) => ({
      tournoi_id: sd.tournoi.id, tour_id: tour.id, ronde: numero, terrain: i + 1, simple: !sdEnDouble(sd.tournoi),
      joueur_a1: a, joueur_a2: null, joueur_b1: b, joueur_b2: null
    }));
    const r = await sbClient.from('salade_matchs').insert(lignes);
    if (r.error) { await sbClient.from('salade_tours').delete().eq('id', tour.id); throw r.error; }
    await chargerDonnees(); renderTout();
    swHint(`Ronde ${numero} tirée : ${lignes.length} match${lignes.length > 1 ? 's' : ''}${tirage.exempt ? `, ${sdNom(tirage.exempt)} exempt` : ''}.${tirage.rejouees ? ` ${tirage.rejouees} rencontre${tirage.rejouees > 1 ? 's' : ''} déjà jouée${tirage.rejouees > 1 ? 's' : ''} (inévitable avec ce nombre de joueurs et de rondes).` : ''}`);
  } catch (err) {
    swHint('Erreur : ' + (err.message || err));
    boutons.forEach(b => { b.disabled = false; });
  }
}

async function swGenerer() {
  const dernier = swDerniereRonde();
  if (swPresents().length < 2) { swHint('Il faut au moins 2 participants présents.'); return; }
  if (dernier) {
    const restants = swMatchsRonde(dernier).filter(m => !sdScoreSaisi(m)).length;
    if (restants && !confirm(`${restants} match${restants > 1 ? 's' : ''} de la ronde ${dernier.numero} n'${restants > 1 ? 'ont' : 'a'} pas de score. Générer quand même la ronde suivante ?`)) return;
  }
  await swTirer(dernier ? dernier.numero + 1 : 1);
}

async function swRefaire() {
  const tour = swDerniereRonde();
  if (!tour) return;
  if (swMatchsRonde(tour).some(sdScoreSaisi)) { alert('Des scores sont déjà saisis dans cette ronde : le tirage ne peut plus être refait.'); return; }
  if (!confirm(`Refaire le tirage de la ronde ${tour.numero} ? Les appariements annoncés vont changer.`)) return;
  const { error } = await sbClient.from('salade_tours').delete().eq('id', tour.id);
  if (error) { alert('Erreur : ' + error.message); return; }
  await chargerDonnees();
  await swTirer(tour.numero);
}

async function swSupprimerRonde() {
  const tour = swDerniereRonde();
  if (!tour) return;
  const avecScores = swMatchsRonde(tour).filter(sdScoreSaisi).length;
  if (!confirm(avecScores
    ? `Supprimer la ronde ${tour.numero} ? ${avecScores} score${avecScores > 1 ? 's' : ''} déjà saisi${avecScores > 1 ? 's' : ''} ser${avecScores > 1 ? 'ont' : 'a'} perdu${avecScores > 1 ? 's' : ''} et le classement recalculé.`
    : `Supprimer la ronde ${tour.numero} ?`)) return;
  const { error } = await sbClient.from('salade_tours').delete().eq('id', tour.id);
  if (error) { alert('Erreur : ' + error.message); return; }
  await chargerDonnees(); renderTout();
}

// Délégation d'événements (zone partagée avec les autres types en simple)
if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => {
  const zone = document.getElementById('tpContenu');
  if (!zone) return;
  zone.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-sw-ajouter]')) { await swAjouter(); return; }
    if (t.closest('[data-sw-generer]')) { await swGenerer(); return; }
    if (t.closest('[data-sw-refaire]')) { await swRefaire(); return; }
    if (t.closest('[data-sw-supprimer-ronde]')) { await swSupprimerRonde(); }
  });
  zone.addEventListener('change', async (e) => {
    if (e.target.matches('[data-sw-present]')) await swPresence(e.target.getAttribute('data-sw-present'), e.target.checked);
  });
  zone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('.sw-ajout-texte')) { e.preventDefault(); swAjouter(); }
  });
});
