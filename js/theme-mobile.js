// ============================================================
// TBK — Réglages d'affichage sur téléphone (toutes les pages)
// Un petit bouton « Aa » flottant ouvre un panneau avec :
//   - le mode Jour / Nuit (fond sombre, texte clair, vert) ;
//   - la taille des textes (A− / A+, 5 niveaux).
// Les choix sont mémorisés sur l'appareil et s'appliquent à toutes les
// pages (voir js/theme-init.js et le bloc « Affichage mobile » de
// css/style.css). Le mode nuit est le même que celui de « Tournoi en
// direct ». Rien n'est affiché sur PC.
// ============================================================
(function () {
  const A = window.tbkAffichage;
  if (!A || !document.body) return;

  const NOMS_TAILLE = { '-1': 'Petite', '0': 'Normale', '1': 'Grande', '2': 'Très grande', '3': 'Maximale' };

  const fab = document.createElement('button');
  fab.type = 'button';
  fab.className = 'tm-fab';
  fab.setAttribute('aria-label', 'Réglages d\'affichage : mode jour ou nuit, taille du texte');
  fab.setAttribute('aria-expanded', 'false');
  fab.innerHTML = '<span aria-hidden="true">Aa</span>';

  const panneau = document.createElement('div');
  panneau.className = 'tm-panneau';
  panneau.setAttribute('role', 'dialog');
  panneau.setAttribute('aria-label', 'Réglages d\'affichage');
  panneau.hidden = true;
  panneau.innerHTML = `
    <div class="tm-panneau-titre">Affichage</div>
    <div class="tm-ligne">
      <span class="tm-etiquette">Thème</span>
      <div class="tm-duo" role="group" aria-label="Mode jour ou nuit">
        <button type="button" class="tm-choix" data-tm-mode="jour">☀️ Jour</button>
        <button type="button" class="tm-choix" data-tm-mode="nuit">🌙 Nuit</button>
      </div>
    </div>
    <div class="tm-ligne">
      <span class="tm-etiquette">Texte</span>
      <div class="tm-duo" role="group" aria-label="Taille du texte">
        <button type="button" class="tm-choix" data-tm-taille="-1" aria-label="Réduire le texte">A−</button>
        <span class="tm-taille-nom" aria-live="polite"></span>
        <button type="button" class="tm-choix" data-tm-taille="1" aria-label="Agrandir le texte">A+</button>
      </div>
    </div>
    <button type="button" class="tm-reinit">Rétablir l'affichage par défaut</button>`;

  document.body.appendChild(fab);
  document.body.appendChild(panneau);

  function majPanneau() {
    const sombre = A.sombre();
    panneau.querySelector('[data-tm-mode="jour"]').classList.toggle('actif', !sombre);
    panneau.querySelector('[data-tm-mode="nuit"]').classList.toggle('actif', sombre);
    const t = A.taille();
    panneau.querySelector('.tm-taille-nom').textContent = NOMS_TAILLE[String(t)] || 'Normale';
    panneau.querySelector('[data-tm-taille="-1"]').disabled = t <= A.tailleMin;
    panneau.querySelector('[data-tm-taille="1"]').disabled = t >= A.tailleMax;
    // Boutons 🌙 / ☀️ propres à certaines pages (Tournoi en direct, Tournoi TBK, Émargement)
    ['tdTheme', 'sdTheme', 'emTheme'].forEach(id => {
      const b = document.getElementById(id);
      if (b) b.textContent = sombre ? '☀️' : '🌙';
    });
  }

  function ouvrir(ouvert) {
    panneau.hidden = !ouvert;
    fab.setAttribute('aria-expanded', ouvert ? 'true' : 'false');
    if (ouvert) majPanneau();
  }

  fab.addEventListener('click', () => ouvrir(panneau.hidden));
  document.addEventListener('click', e => {
    if (!panneau.hidden && !panneau.contains(e.target) && !fab.contains(e.target)) ouvrir(false);
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panneau.hidden) { ouvrir(false); fab.focus(); } });

  panneau.addEventListener('click', e => {
    const mode = e.target.closest('[data-tm-mode]');
    if (mode) { if ((mode.dataset.tmMode === 'nuit') !== A.sombre()) A.basculerSombre(); majPanneau(); return; }
    const taille = e.target.closest('[data-tm-taille]');
    if (taille) { A.changerTaille(parseInt(taille.dataset.tmTaille, 10)); majPanneau(); return; }
    if (e.target.closest('.tm-reinit')) { A.reinitialiser(); majPanneau(); }
  });

  // Le bouton se cache quand le clavier est ouvert (il gênerait la saisie)
  document.addEventListener('focusin', e => {
    if (!A.mobile()) return; // sur PC il n'y a pas de clavier à l'écran
    if (e.target.matches && e.target.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select')) { fab.classList.add('tm-cache'); ouvrir(false); }
  });
  document.addEventListener('focusout', () => { fab.classList.remove('tm-cache'); });

  // Les boutons 🌙 / ☀️ des pages changent la classe directement : on se resynchronise
  new MutationObserver(majPanneau).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-tm-taille'] });
  document.addEventListener('tbk-affichage', majPanneau);
  majPanneau();
})();
