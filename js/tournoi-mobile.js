// ============================================================
// TBK — Inscriptions au tournoi : formulaire repliable sur téléphone.
// Sur petit écran, le formulaire « Nouvelle inscription » est replié sous
// son titre : on voit d'abord les équipes inscrites (le contenu utile), et
// on touche le titre pour ouvrir le formulaire. Il s'ouvre aussi tout seul
// quand la page y envoie l'utilisateur (bouton « Modifier » d'une équipe)
// ou quand un champ reçoit le focus. Aucun effet sur PC.
// ============================================================
(function () {
  const mobile = window.matchMedia('(max-width: 760px)');
  const titre = document.getElementById('formTitle');
  const form = document.getElementById('equipeForm');
  const banniere = document.getElementById('completBanner');
  if (!titre || !form) return;

  const section = titre.closest('.admin-section');
  section.classList.add('tm-form-repliable', 'tm-form-repliee');
  titre.setAttribute('data-tm-titre', '1');

  function ouvrir(ouverte) {
    section.classList.toggle('tm-form-repliee', !ouverte);
    if (mobile.matches) titre.setAttribute('aria-expanded', ouverte ? 'true' : 'false');
  }
  function majAccessibilite() {
    if (mobile.matches) {
      titre.setAttribute('role', 'button');
      titre.setAttribute('tabindex', '0');
      titre.setAttribute('aria-expanded', section.classList.contains('tm-form-repliee') ? 'false' : 'true');
    } else {
      titre.removeAttribute('role'); titre.removeAttribute('tabindex'); titre.removeAttribute('aria-expanded');
    }
  }
  const basculer = () => { if (mobile.matches) ouvrir(section.classList.contains('tm-form-repliee')); };
  titre.addEventListener('click', basculer);
  titre.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && mobile.matches) { e.preventDefault(); basculer(); } });
  form.addEventListener('focusin', () => { if (section.classList.contains('tm-form-repliee')) ouvrir(true); });

  // Défilement demandé par la page vers le formulaire (modification d'une équipe) : on l'ouvre d'abord
  const origine = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function () {
    if (this === form || this === titre || this === section || (this.closest && this.closest('#equipeForm'))) ouvrir(true);
    return origine.apply(this, arguments);
  };

  // « Annuler la modification » : on referme le formulaire (après un enregistrement il reste ouvert, pour lire le message)
  const annuler = document.getElementById('cancelEditBtn');
  if (annuler) annuler.addEventListener('click', () => ouvrir(false));

  majAccessibilite();
  if (mobile.addEventListener) mobile.addEventListener('change', majAccessibilite);
})();
