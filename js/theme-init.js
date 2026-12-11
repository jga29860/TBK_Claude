// ============================================================
// TBK — Application immédiate du thème personnalisé (couleurs, logo)
// Chargé dans <head> de chaque page, sans dépendance : applique la
// dernière version connue (mémoire du navigateur) avant l'affichage,
// pour éviter un flash des couleurs de référence. js/theme.js vérifie
// ensuite la version enregistrée en base et met à jour si besoin.
//
// Référence : couleurs définies dans css/style.css (:root) et logo
// d'origine des pages. Un thème vide = version de référence.
// ============================================================
(function () {
  const CLE_CACHE = 'tbk_theme_v1';
  const SELECTEUR_LOGOS = '.logo-mark-img, .hero-logo';
  let variablesAppliquees = [];

  // Sécurité : seules des couleurs hexadécimales sur des variables
  // CSS sont acceptées ; seules des adresses https ou des images du site
  // pour le logo.
  const couleurValide = (v) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
  const variableValide = (k) => typeof k === 'string' && /^--[a-z0-9-]+$/.test(k);
  const logoValide = (u) => typeof u === 'string' && (/^https:\/\/[^\s"'<>]+$/.test(u) || /^images\/[\w.\-]+$/.test(u));

  function appliquerCouleurs(couleurs) {
    const style = document.documentElement.style;
    variablesAppliquees.forEach(v => style.removeProperty(v));
    variablesAppliquees = [];
    Object.entries(couleurs || {}).forEach(([k, v]) => {
      if (variableValide(k) && couleurValide(v)) { style.setProperty(k, v); variablesAppliquees.push(k); }
    });
  }

  function appliquerLogo(url) {
    const cible = logoValide(url) ? url : '';
    document.querySelectorAll(SELECTEUR_LOGOS).forEach(img => {
      if (!img.dataset.logoReference) img.dataset.logoReference = img.getAttribute('src');
      const src = cible || img.dataset.logoReference;
      if (img.getAttribute('src') !== src) img.setAttribute('src', src);
    });
  }

  function appliquer(theme) {
    theme = theme || {};
    appliquerCouleurs(theme.couleurs);
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => appliquerLogo(theme.logo || ''), { once: true });
    } else {
      appliquerLogo(theme.logo || '');
    }
  }

  function lireCache() {
    try { return JSON.parse(localStorage.getItem(CLE_CACHE) || 'null'); } catch (e) { return null; }
  }

  function ecrireCache(theme) {
    try { localStorage.setItem(CLE_CACHE, JSON.stringify(theme || {})); } catch (e) { /* sans mémoire */ }
  }

  window.tbkTheme = { appliquer, appliquerCouleurs, appliquerLogo, lireCache, ecrireCache, couleurValide, logoValide };

  // ----------------------------------------------------------
  // Préférences d'affichage sur téléphone (mode nuit, taille des
  // textes) : mémorisées sur l'appareil, appliquées avant l'affichage
  // de toutes les pages. Le mode nuit reprend celui de « Tournoi en
  // direct » (même mémoire tbk_td_sombre). Aucun effet sur PC.
  // ----------------------------------------------------------
  const CLE_SOMBRE = 'tbk_td_sombre';
  const CLE_TAILLE = 'tbk_taille';
  const TAILLE_MIN = -1, TAILLE_MAX = 3;
  const mobile = window.matchMedia ? window.matchMedia('(max-width: 760px)') : { matches: false };
  let sombreParNous = false;

  function lireMemoire(cle) { try { return localStorage.getItem(cle); } catch (e) { return null; } }
  function ecrireMemoire(cle, valeur) { try { localStorage.setItem(cle, valeur); } catch (e) { /* sans mémoire */ } }
  function tailleMemorisee() {
    const n = parseInt(lireMemoire(CLE_TAILLE), 10);
    return isNaN(n) ? 0 : Math.max(TAILLE_MIN, Math.min(TAILLE_MAX, n));
  }
  function appliquerAffichage() {
    const html = document.documentElement;
    if (mobile.matches) {
      if (lireMemoire(CLE_SOMBRE) === '1') { if (!html.classList.contains('td-sombre')) sombreParNous = true; html.classList.add('td-sombre'); }
      else if (sombreParNous) html.classList.remove('td-sombre');
      const t = tailleMemorisee();
      if (t) html.setAttribute('data-tm-taille', String(t)); else html.removeAttribute('data-tm-taille');
    } else {
      html.removeAttribute('data-tm-taille');
      if (sombreParNous) { html.classList.remove('td-sombre'); sombreParNous = false; }
    }
    document.dispatchEvent(new CustomEvent('tbk-affichage'));
  }
  window.tbkAffichage = {
    mobile: () => mobile.matches,
    sombre: () => document.documentElement.classList.contains('td-sombre'),
    taille: tailleMemorisee,
    tailleMin: TAILLE_MIN, tailleMax: TAILLE_MAX,
    basculerSombre() {
      const sombre = document.documentElement.classList.toggle('td-sombre');
      sombreParNous = false;
      ecrireMemoire(CLE_SOMBRE, sombre ? '1' : '0');
      document.dispatchEvent(new CustomEvent('tbk-affichage'));
    },
    changerTaille(pas) {
      ecrireMemoire(CLE_TAILLE, String(Math.max(TAILLE_MIN, Math.min(TAILLE_MAX, tailleMemorisee() + pas))));
      appliquerAffichage();
    },
    reinitialiser() { ecrireMemoire(CLE_TAILLE, '0'); ecrireMemoire(CLE_SOMBRE, '0'); document.documentElement.classList.remove('td-sombre'); appliquerAffichage(); }
  };
  appliquerAffichage();
  if (mobile.addEventListener) mobile.addEventListener('change', appliquerAffichage);
  const enCache = lireCache();
  if (enCache) appliquer(enCache);
})();
