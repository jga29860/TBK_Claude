// ============================================================
// TBK — Authentification & profils (partagé sur toutes les pages)
// Nécessite : supabase-config.js + le SDK Supabase chargés avant ce fichier.
// ============================================================

const sbClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Domaine fictif utilisé pour permettre une connexion par simple nom
// d'utilisateur (Supabase n'authentifie que par email en interne : on
// génère un email technique invisible pour l'utilisateur, ex. "jgael"
// devient "jgael@tbk-club.interne"). Une vraie adresse email saisie
// (contenant "@") est utilisée telle quelle, sans transformation.
const USERNAME_DOMAIN = 'tbk-club.interne';

function toAuthEmail(identifiant) {
  const val = (identifiant || '').trim();
  if (val.includes('@')) return val.toLowerCase();
  return `${val.toLowerCase().replace(/\s+/g, '')}@${USERNAME_DOMAIN}`;
}

/** Vrai si cet email est en réalité un identifiant technique (pas une vraie adresse). */
function estIdentifiantTechnique(email) {
  return !!email && email.toLowerCase().endsWith('@' + USERNAME_DOMAIN);
}

/** Renvoie l'identifiant "humain" à afficher : le nom d'utilisateur si
 *  c'est un compte technique, sinon l'adresse email telle quelle. */
/**
 * Interprète un champ "Cotisation payée" (ou tout champ similaire) comme
 * payé/vrai dès lors qu'il est renseigné et différent de "Non" (peu
 * importe la casse) — plutôt qu'un simple test de vérité JavaScript, qui
 * considérerait à tort la chaîne "Non" comme "vraie" (payée).
 * Centralisé ici pour que inscriptions.html et membres.html appliquent
 * toujours exactement la même règle.
 */
/** Valeur du champ "Cotisation payée" quand le paiement a été fait en
 *  ligne via HelloAsso (considérée comme payée partout sur le site). */
const VALEUR_PAYE_HELLOASSO = 'Hello Asso';

function estPayeHelloAsso(val) {
  return typeof val === 'string' && val.replace(/\s+/g, '').toLowerCase() === 'helloasso';
}

// ============================================================
// Email de demande de justificatif de paiement de l'adhésion
// (espace membre → Mes informations). Texte paramétrable par
// l'administrateur (Administration → Email de demande de
// justificatif), valeurs par défaut ci-dessous.
// ============================================================
const JUSTIFICATIF_VARIABLES = [
  ['{prenom}', 'prénom du membre'],
  ['{nom}', 'nom du membre'],
  ['{saison}', 'saison (ex. 2026-2027)'],
  ['{montant}', 'montant de la cotisation (ex. 40,00 €)'],
  ['{mode_paiement}', '"en ligne (Hello Asso)" ou "auprès du bureau"'],
  ['{categorie}', 'Adulte / Jeune'],
  ['{pratique}', 'Bad / Ping / Bad et Ping'],
  ['{email}', 'email du membre'],
];

const JUSTIFICATIF_EMAIL_DEFAUT = {
  objet: "Demande de justificatif de paiement — adhésion TBK {saison}",
  corps: "Bonjour,\n\nPourriez-vous m'adresser un justificatif de paiement de mon adhésion au club TBK pour la saison {saison} ?\n\n- Adhérent : {prenom} {nom}\n- Catégorie : {categorie} ({pratique})\n- Montant de la cotisation : {montant}\n- Paiement effectué {mode_paiement}\n\nMerci de me l'envoyer à l'adresse {email}.\n\nBien cordialement,\n{prenom} {nom}",
};

/** Remplace les variables {…} du modèle par les informations de l'inscription. */
function remplirModeleJustificatif(modele, insc) {
  const champs = (insc && insc.champs) || {};
  const valeurs = {
    '{prenom}': insc.prenom || '',
    '{nom}': insc.nom || '',
    '{saison}': insc.saison || '',
    '{montant}': Number(insc.cotisation || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' }),
    '{mode_paiement}': estPayeHelloAsso(champs.cotisation_payee) ? 'en ligne (Hello Asso)' : 'auprès du bureau',
    '{categorie}': insc.categorie || '',
    '{pratique}': insc.bad_ping || '',
    '{email}': champs.email || '',
  };
  return String(modele || '').replace(/\{[a-z_]+\}/g, (v) => (v in valeurs ? valeurs[v] : v));
}

/** Le champ personnalisé est-il le champ "Cotisation payée" ? Reconnu
 *  par sa clé, ou à défaut par son libellé (champ recréé ou renommé
 *  depuis l'administration). */
function estChampCotisationPayee(champ) {
  if (!champ) return false;
  if (champ.key === 'cotisation_payee') return true;
  const texte = `${champ.key || ''} ${champ.label || ''}`.toLowerCase();
  return texte.includes('cotis') && texte.includes('pay');
}

/** Libellé d'un champ Oui / Non : "Oui", "Non", ou "Hello Asso" pour une
 *  cotisation payée en ligne. */
function libelleOuiNon(val) {
  if (estPayeHelloAsso(val)) return VALEUR_PAYE_HELLOASSO;
  if (typeof val === 'string' && ['non', 'false', ''].includes(val.trim().toLowerCase())) return 'Non';
  return val ? 'Oui' : 'Non';
}

function estValeurAffirmative(val) {
  if (val === undefined || val === null || val === '' || val === false) return false;
  return String(val).trim().toLowerCase() !== 'non';
}

/**
 * Format de date "conversationnel" (Aujourd'hui à HH:MM, ou date complète
 * sinon) — centralisé ici pour éviter toute divergence entre les pages
 * qui en ont besoin (annonces du club, discussion des tournois).
 */
function formatDate(iso) {
  const d = new Date(iso);
  const maintenant = new Date();
  const heure = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === maintenant.toDateString()) {
    return `Aujourd'hui à ${heure}`;
  }
  return `${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })} à ${heure}`;
}

/** Détermine si un chemin de fichier correspond à une image, pour choisir
 *  entre aperçu direct ou simple lien de téléchargement. */
function estImage(chemin) {
  return /\.(jpe?g|png|gif|webp|heic|svg)$/i.test(chemin || '');
}

/**
 * Convertit un fichier HEIC/HEIF (format enregistré par défaut par
 * l'appareil photo d'un iPhone) en JPEG, avant tout envoi vers le
 * stockage. Sans cette conversion, une photo prise sur iPhone s'affiche
 * correctement uniquement dans Safari (seul navigateur à savoir décoder
 * le HEIC) — partout ailleurs (Chrome, Firefox, la plupart des
 * navigateurs Android...), l'image apparaît cassée pour quiconque essaie
 * de la consulter, même si l'envoi lui-même a parfaitement réussi.
 * Retourne le fichier tel quel s'il n'est pas au format HEIC/HEIF, ou si
 * la conversion échoue pour une raison quelconque (mieux vaut tenter
 * l'envoi du fichier original que de bloquer complètement la personne).
 */
async function convertirHeicSiBesoin(fichier) {
  const estHeic = /^image\/hei[cf]/i.test(fichier.type || '') || /\.hei[cf]$/i.test(fichier.name || '');
  if (!estHeic) return fichier;
  if (typeof heic2any === 'undefined') return fichier;

  try {
    const resultat = await heic2any({ blob: fichier, toType: 'image/jpeg', quality: 0.85 });
    const blobFinal = Array.isArray(resultat) ? resultat[0] : resultat;
    const nouveauNom = fichier.name.replace(/\.hei[cf]$/i, '.jpg');
    return new File([blobFinal], nouveauNom, { type: 'image/jpeg' });
  } catch (e) {
    console.error('Conversion HEIC échouée, envoi du fichier original :', e);
    return fichier;
  }
}

/**
 * RÈGLE DE VALIDATION SANTÉ (commune à toutes les catégories, jeunes et
 * adultes) : le dossier santé est à jour si
 *   - le certificat médical date de moins d'un an, OU
 *   - le QS Sport date de moins d'un an.
 * Une seule des deux pièces suffit. Centralisé ici pour que
 * inscriptions.html et membres.html appliquent toujours la même règle.
 */
const DUREE_VALIDITE_SANTE_MOIS = 12;

/** Date de fin de validité (date du document + 12 mois). Le paramètre
 *  "categorie" est conservé pour compatibilité mais n'est plus utilisé :
 *  la durée est la même pour tout le monde. */
function finValiditeCertificat(dateCertif, categorie) {
  const fin = new Date(dateCertif);
  fin.setMonth(fin.getMonth() + DUREE_VALIDITE_SANTE_MOIS);
  return fin;
}

/** Un certificat est "à jour" s'il date de moins d'un an. */
function certificatEstValide(dateCertif, categorie) {
  if (!dateCertif) return false;
  return finValiditeCertificat(dateCertif, categorie).getTime() >= Date.now();
}

/** Conservé pour compatibilité : même règle que certificatEstValide
 *  (plus de distinction "récent" / "valable" depuis la règle unique). */
function certificatEstRecent(dateCertif) {
  return certificatEstValide(dateCertif);
}

/** Un QS Sport est "à jour" s'il date de moins d'un an. */
function qsSportEstValide(dateQsSport) {
  if (!dateQsSport) return false;
  return finValiditeCertificat(dateQsSport).getTime() >= Date.now();
}

/**
 * Dossier santé complet : certificat médical OU QS Sport à jour
 * (moins d'un an), quelle que soit la catégorie.
 */
function dossierSanteComplet(champs, categorie) {
  champs = champs || {};
  return certificatEstValide(champs.date_certif, categorie)
    || qsSportEstValide(champs.date_qs_sport);
}
function afficherIdentifiant(email) {
  if (estIdentifiantTechnique(email)) return email.split('@')[0];
  return email;
}

/**
 * Renvoie { id, email, display_name, role, roleLabel, pages } pour
 * l'utilisateur connecté, ou null si personne n'est connecté.
 * "pages" est la liste des pages du site auxquelles son profil donne accès.
 */
async function getCurrentAccess() {
  const { data: { session } } = await sbClient.auth.getSession();
  if (!session) return null;

  // Profil principal + profils supplémentaires (colonne absente si la
  // migration "profils multiples" n'est pas encore exécutée : repli)
  let { data: profile, error: profileError } = await sbClient
    .from('profiles')
    .select('id, email, display_name, role, roles_supplementaires')
    .eq('id', session.user.id)
    .single();
  if (profileError && /roles_supplementaires/.test(profileError.message || '')) {
    ({ data: profile, error: profileError } = await sbClient
      .from('profiles')
      .select('id, email, display_name, role')
      .eq('id', session.user.id)
      .single());
  }

  if (profileError || !profile) {
    console.error('Erreur de récupération du profil :', profileError && profileError.message);
    return null;
  }

  const roles = [profile.role, ...((profile.roles_supplementaires || []).filter(r => r && r !== profile.role))];
  const { data: roleRows, error: roleError } = await sbClient
    .from('roles')
    .select('key, label, pages')
    .in('key', roles);

  if (roleError || !roleRows || !roleRows.length) {
    console.error('Erreur de récupération du rôle :', roleError && roleError.message);
    return { ...profile, roles, roleLabel: profile.role, pages: [] };
  }

  // Droits = union des pages de tous les profils ; libellé : principal d'abord
  const ordonnes = roles.map(k => roleRows.find(r => r.key === k)).filter(Boolean);
  const pages = [...new Set(ordonnes.flatMap(r => r.pages || []))];
  const roleLabel = ordonnes.map(r => r.label).join(' + ');
  return { ...profile, roles, roleLabel, pages };
}

/** L'utilisateur a-t-il ce profil (principal ou supplémentaire) ? */
function aLeProfil(access, cle) {
  return !!access && ((access.roles || [access.role]).includes(cle));
}

/** Conservé pour compatibilité : ancien nom, renvoie le même objet. */
async function getCurrentProfile() {
  return getCurrentAccess();
}

async function signUp(identifiant, password) {
  return sbClient.auth.signUp({ email: toAuthEmail(identifiant), password });
}

async function signIn(identifiant, password) {
  const result = await sbClient.auth.signInWithPassword({ email: toAuthEmail(identifiant), password });
  // Journalisation attendue (1,5 s maximum) : après une connexion réussie,
  // la page redirige aussitôt, ce qui pouvait interrompre l'envoi et faire
  // manquer des connexions réussies dans le journal. Ne bloque jamais la
  // connexion au-delà de ce délai, et n'échoue jamais.
  await Promise.race([
    logConnexion(identifiant, result),
    new Promise(resolve => setTimeout(resolve, 1500)),
  ]);
  return result;
}

/** Journalise une tentative de connexion (réussie ou échouée), pour le
 *  suivi des connexions consultable par l'administrateur. Échoue en
 *  silence si l'insertion elle-même échoue : ça ne doit jamais empêcher
 *  quelqu'un de se connecter. */
async function logConnexion(identifiant, result) {
  try {
    const succes = !result.error;
    const userId = succes && result.data && result.data.user ? result.data.user.id : null;
    await sbClient.from('connexions_log').insert({
      user_id: userId,
      identifiant: (identifiant || '').trim(),
      succes,
      motif_echec: result.error ? result.error.message : null,
      user_agent: navigator.userAgent,
    });
  } catch (e) {
    // silencieux : la journalisation ne doit jamais impacter l'utilisateur.
  }
}

async function signOut() {
  return sbClient.auth.signOut();
}

/**
 * Met à jour la zone #authState de l'en-tête et ajoute un bouton
 * "Administration" dans la navigation si le profil y donne accès.
 */
async function renderAuthState() {
  const el = document.getElementById('authState');
  const access = await getCurrentAccess();

  ensurePageNavLinks(access);
  chargerMenuUfolep(access);

  if (!el) return;

  if (!access) {
    el.innerHTML = '<a href="membres.html" class="nav-auth-link">Connexion</a>';
    return;
  }

  let html = `<a href="membres.html" class="nav-auth-name" title="Mon compte">${escapeHtml(access.display_name || afficherIdentifiant(access.email))} <small>(${escapeHtml(access.roleLabel)})</small></a>`;
  html += ' <span id="nouveautesBadgeContainer"></span>';
  html += ' <span id="pendingBadgeContainer"></span>';
  html += ' <button id="logoutBtn" class="nav-auth-link nav-auth-btn" type="button">Se déconnecter</button>';
  el.innerHTML = html;

  refreshNouveautesAnnonces(access);
  await refreshPendingInscriptionsBadge(access);
  subscribeToPendingInscriptionsBadge(access);

  const btn = document.getElementById('logoutBtn');
  if (btn) {
    btn.addEventListener('click', async () => {
      await signOut();
      window.location.href = 'index.html';
    });
  }
}

/**
 * Pour les profils "bureau" et "admin" : signale le nombre de demandes
 * d'inscription saison encore en attente de validation ("En attente" ou
 * "Éléments demandés"), sur toutes les pages du site (pas seulement sur
 * inscriptions.html). Met uniquement à jour le conteneur du badge, sans
 * toucher au reste du bandeau.
 */
async function refreshPendingInscriptionsBadge(access) {
  const container = document.getElementById('pendingBadgeContainer');
  if (!container) return;

  if (!access || (!aLeProfil(access, 'bureau') && !aLeProfil(access, 'admin'))) {
    container.innerHTML = '';
    return;
  }

  const { count, error } = await sbClient
    .from('inscriptions')
    .select('id', { count: 'exact', head: true })
    .in('statut', ['en_attente', 'elements_demandes']);

  if (error || !count) {
    container.innerHTML = '';
    return;
  }

  container.innerHTML = `<a href="inscriptions.html" class="pending-badge">${count} demande${count > 1 ? 's' : ''} en attente</a>`;
}

// ============================================================
// Nouveautés de l'espace membres : nombre d'annonces et de
// commentaires publiés par d'autres depuis la dernière visite du fil
// d'annonces (membres.html). Pastille dans le bandeau (toutes les
// pages) et sur le lien « Espace membres » du menu Organisation.
// ============================================================
let nouveautesAnnonces = { annonces: 0, commentaires: 0 };

async function refreshNouveautesAnnonces(access) {
  if (!access || !(access.pages || []).includes('espace_membres')) { afficherNouveautesAnnonces(0, 0); return; }
  const { data, error } = await sbClient.rpc('annonces_nouveautes');
  if (error || !data) { afficherNouveautesAnnonces(0, 0); return; } // migration non exécutée : rien à signaler
  afficherNouveautesAnnonces(Number(data.annonces) || 0, Number(data.commentaires) || 0);
}

/** Met à jour la pastille du bandeau et celle du menu (0, 0 = efface). */
function afficherNouveautesAnnonces(nbAnnonces, nbCommentaires) {
  nouveautesAnnonces = { annonces: nbAnnonces, commentaires: nbCommentaires };
  const total = nbAnnonces + nbCommentaires;
  const container = document.getElementById('nouveautesBadgeContainer');
  if (container) {
    const detail = [
      nbAnnonces ? `${nbAnnonces} annonce${nbAnnonces > 1 ? 's' : ''}` : '',
      nbCommentaires ? `${nbCommentaires} commentaire${nbCommentaires > 1 ? 's' : ''}` : '',
    ].filter(Boolean).join(' et ');
    const surLaPage = /(^|\/)membres\.html$/.test(window.location.pathname);
    container.innerHTML = total && !surLaPage
      ? `<a href="membres.html#annoncesFeed" class="nouveautes-badge" title="${escapeHtml(detail)} depuis votre dernière visite" aria-label="${total} nouveauté${total > 1 ? 's' : ''} dans l'espace membres">📣 ${total}<span class="nouveautes-libelle"> nouveauté${total > 1 ? 's' : ''}</span></a>`
      : '';
  }
  decorerLienEspaceMembres();
}

function decorerLienEspaceMembres() {
  const total = nouveautesAnnonces.annonces + nouveautesAnnonces.commentaires;
  document.querySelectorAll('.nav-dropdown-menu a[href="membres.html"]').forEach(a => {
    let pastille = a.querySelector('.nav-pastille');
    if (!total) { if (pastille) pastille.remove(); return; }
    if (!pastille) { pastille = document.createElement('span'); pastille.className = 'nav-pastille'; a.appendChild(pastille); }
    pastille.textContent = String(total);
    pastille.title = 'Nouveautés depuis votre dernière visite';
  });
}

let pendingBadgeChannel = null;

/**
 * Abonnement Supabase Realtime : dès qu'une inscription est ajoutée,
 * modifiée ou supprimée (par n'importe quel visiteur, sur n'importe
 * quelle page), le badge se recalcule et se met à jour en direct,
 * sans qu'aucun rechargement de page ne soit nécessaire. Un seul
 * abonnement actif à la fois par page (les rappels successifs de
 * renderAuthState ne dupliquent pas le canal).
 */
function subscribeToPendingInscriptionsBadge(access) {
  if (!access || (!aLeProfil(access, 'bureau') && !aLeProfil(access, 'admin'))) return;
  if (pendingBadgeChannel) return; // déjà abonné sur cette page

  pendingBadgeChannel = sbClient
    .channel('badge-inscriptions-en-attente')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'inscriptions' }, () => {
      refreshPendingInscriptionsBadge(access);
    })
    .subscribe();
}

/**
 * Menu déroulant unique regroupant l'accès à toutes les pages "outils"
 * auxquelles le profil connecté a droit, plutôt que d'empiler des liens
 * un par un dans le bandeau (illisible dès qu'on a plusieurs profils).
 */
const TOOL_LINKS = [
  { pageKeys: ['espace_membres'], href: 'membres.html', label: 'Espace membres', group: 'Club' },
  { pageKeys: ['inscriptions'], href: 'inscriptions.html', label: 'Inscriptions saison', group: 'Club' },
  { pageKeys: ['tournois_admin', 'tournois_gestion'], href: 'tournois.html', label: 'Tournois', group: 'Tournoi' },
  { pageKeys: ['tournois_admin', 'tournois_gestion', 'tournois_inscriptions'], href: 'tournoi-inscriptions.html', label: 'Inscriptions tournoi', group: 'Tournoi', parent: 'tournois.html' },
  { pageKeys: ['tournois_admin', 'tournois_gestion', 'tournois_emargement'], href: 'emargement.html', label: 'Émargement', group: 'Tournoi', parent: 'tournois.html' },
  { pageKeys: ['tournois_admin', 'tournois_gestion', 'tournois_courses'], href: 'courses.html', label: 'Courses du tournoi', group: 'Tournoi', parent: 'tournois.html' },
  { pageKeys: ['benevoles', 'tournois_admin', 'tournois_gestion'], href: 'tournoi-benevoles.html', label: 'Bénévoles', group: 'Tournoi', parent: 'tournois.html' },
  { pageKeys: ['tournois_admin', 'tournois_gestion'], href: 'poules.html', label: 'Phase Poule', group: 'Tournoi', parent: 'tournois.html' },
  { pageKeys: ['tournois_admin', 'tournois_gestion'], href: 'phase-finale.html', label: 'Phase finale', group: 'Tournoi', parent: 'tournois.html' },
  { pageKeys: ['tournois_admin', 'tournois_gestion'], href: 'planning.html', label: 'Planning', group: 'Tournoi', parent: 'tournois.html' },
  { pageKeys: ['tournois_admin', 'tournois_gestion'], href: 'saisie-scores.html', label: 'Saisie des scores', group: 'Tournoi', parent: 'tournois.html' },
  { pageKeys: ['tournois_admin', 'tournois_gestion', 'tournois_inscriptions', 'tournois_emargement', 'benevoles'], href: 'tournoi-direct.html', label: 'Tournoi en direct (joueurs)', group: 'Tournoi', parent: 'tournois.html' },
  { pageKeys: ['tournoi_salade', 'tournois_admin', 'tournois_gestion'], href: 'salade.html', label: 'Tournoi TBK (salade, simple / poules)', group: 'Tournoi' },
  { pageKeys: ['administration'], href: 'admin.html', label: 'Administration', group: 'Administration' },
  { pageKeys: ['documentation'], href: 'documentation.html', label: 'Documentation', group: 'Administration' },
  { pageKeys: ['administration'], href: 'sauvegarde.html', label: 'Sauvegarde', group: 'Administration' },
  { pageKeys: ['administration'], href: 'suivi-connexions.html', label: 'Suivi des connexions', group: 'Administration' },
  { pageKeys: ['jeu_cartes'], href: 'jeu-de-cartes.html', label: 'Jeu de cartes', group: 'Club' },
  { pageKeys: ['boutique', 'boutique_gestion'], href: 'boutique.html', label: 'Boutique', group: 'Club' },
  { pageKeys: ['agenda'], href: 'agenda.html', label: 'Agenda et boîte mail', group: 'Administration' },
  { pageKeys: ['helloasso'], href: 'helloasso.html', label: 'Paiements HelloAsso', group: 'Administration' },
  { pageKeys: ['apparence'], href: 'apparence.html', label: 'Apparence du site', group: 'Administration' },
  { pageKeys: ['ufolep', 'ufolep_gestion'], href: 'ufolep.html', label: 'Vue d\'ensemble', group: 'UFOLEP' },
];
const TOOL_GROUPS_ORDER = ['Club', 'Tournoi', 'UFOLEP', 'Administration'];
// Les liens ayant un "parent" sont présentés en retrait sous ce parent
// (ex. pages du tournoi sous « Tournois »), quand le parent est affiché.

// Saisons UFOLEP pliées / dépliées dans le menu : choix mémorisé dans
// le navigateur ; par défaut seule la saison la plus récente est dépliée.
const CLE_MENU_SAISONS_UFOLEP = 'tbk_menu_ufolep_saisons';
function lireSaisonsMenuUfolep() {
  try { return JSON.parse(localStorage.getItem(CLE_MENU_SAISONS_UFOLEP) || '{}') || {}; } catch (e) { return {}; }
}
function memoriserSaisonMenuUfolep(id, ouverte) {
  const etat = lireSaisonsMenuUfolep();
  etat[id] = ouverte;
  try { localStorage.setItem(CLE_MENU_SAISONS_UFOLEP, JSON.stringify(etat)); } catch (e) { /* sans mémorisation */ }
}

// Arborescence UFOLEP du menu (saison → équipes), chargée depuis la base
let menuUfolepHtml = '';
let menuUfolepCharge = false;

async function chargerMenuUfolep(access) {
  if (menuUfolepCharge || !access || !access.pages) return;
  if (!['ufolep', 'ufolep_gestion'].some(k => access.pages.includes(k))) return;
  menuUfolepCharge = true;
  try {
    const [{ data: saisons }, { data: equipes }] = await Promise.all([
      sbClient.from('ufolep_saisons').select('id, libelle, actif').eq('actif', true).order('libelle', { ascending: false }),
      sbClient.from('ufolep_equipes').select('id, saison_id, code, nom, ordre').order('ordre').order('code'),
    ]);
    const memo = lireSaisonsMenuUfolep();
    menuUfolepHtml = (saisons || []).map((s, i) => {
      const eqs = (equipes || []).filter(e => e.saison_id === s.id);
      const ouverte = s.id in memo ? !!memo[s.id] : i === 0;
      return `<button type="button" class="nav-dropdown-sous-label nav-saison-bascule" data-saison="${escapeHtml(s.id)}" aria-expanded="${ouverte}">`
        + `<span class="nav-saison-fleche" aria-hidden="true">${ouverte ? '▾' : '▸'}</span> Saison ${escapeHtml(s.libelle)}</button>`
        + `<div class="nav-saison-equipes"${ouverte ? '' : ' hidden'}>`
        + eqs.map(e => `<a href="ufolep.html?equipe=${encodeURIComponent(e.id)}" class="nav-lien-sous">${escapeHtml(e.code)} — ${escapeHtml(e.nom)}</a>`).join('')
        + '</div>';
    }).join('');
    if (menuUfolepHtml) ensurePageNavLinks(access);
  } catch (e) {
    console.warn('[Menu UFOLEP]', e && e.message);
  }
}

function ensurePageNavLinks(access) {
  const menuHtml = buildToolsMenuHtml(access);

  document.querySelectorAll('.main-nav').forEach(nav => {
    let dropdown = nav.querySelector('.nav-dropdown');

    if (!menuHtml) {
      if (dropdown) dropdown.remove();
      return;
    }

    if (!dropdown) {
      dropdown = document.createElement('div');
      dropdown.className = 'nav-dropdown';
      dropdown.innerHTML = `
        <button type="button" class="nav-dropdown-trigger nav-admin-btn">Organisation ▾</button>
        <div class="nav-dropdown-menu"></div>`;
      nav.appendChild(dropdown);
      dropdown.querySelector('.nav-dropdown-trigger').addEventListener('click', (e) => {
        e.stopPropagation();
        document.querySelectorAll('.nav-dropdown.open').forEach(d => { if (d !== dropdown) d.classList.remove('open'); });
        dropdown.classList.toggle('open');
      });
      // Plier / déplier une saison UFOLEP sans refermer le menu
      dropdown.querySelector('.nav-dropdown-menu').addEventListener('click', (e) => {
        const bascule = e.target.closest('.nav-saison-bascule');
        if (!bascule) return;
        e.stopPropagation();
        const ouverte = bascule.getAttribute('aria-expanded') !== 'true';
        bascule.setAttribute('aria-expanded', String(ouverte));
        bascule.querySelector('.nav-saison-fleche').textContent = ouverte ? '▾' : '▸';
        const liste = bascule.nextElementSibling;
        if (liste && liste.classList.contains('nav-saison-equipes')) liste.hidden = !ouverte;
        memoriserSaisonMenuUfolep(bascule.dataset.saison, ouverte);
      });
    }
    dropdown.querySelector('.nav-dropdown-menu').innerHTML = menuHtml;
  });
  decorerLienEspaceMembres();
}

function buildToolsMenuHtml(access) {
  if (!access || !access.pages) return null;

  const applicable = TOOL_LINKS.filter(link => link.pageKeys.some(k => access.pages.includes(k)));
  if (applicable.length === 0) return null;

  return TOOL_GROUPS_ORDER.map(group => {
    const items = applicable.filter(l => l.group === group);
    if (items.length === 0) return '';
    const hrefs = new Set(items.map(l => l.href));
    const links = items.map(l => `<a href="${l.href}"${l.parent && hrefs.has(l.parent) ? ' class="nav-lien-sous"' : ''}>${l.label}</a>`).join('');
    const extra = group === 'UFOLEP' ? menuUfolepHtml : '';
    return `<div class="nav-dropdown-group-label">${group}</div>${links}${extra}`;
  }).join('');
}

document.addEventListener('click', () => {
  document.querySelectorAll('.nav-dropdown.open').forEach(d => d.classList.remove('open'));
});

/** Renvoie le tournoi actuellement "en_cours", ou null s'il n'y en a aucun. */
async function getTournoiEnCours() {
  const { data, error } = await sbClient.from('tournois').select('*').eq('statut', 'en_cours').maybeSingle();
  if (error) {
    console.error('Erreur de récupération du tournoi en cours :', error.message);
    return null;
  }
  return data;
}

/**
 * Comme getTournoiEnCours(), mais permet de cibler un tournoi précis
 * (y compris clôturé) via le paramètre d'URL ?tournoi=<id> — utilisé
 * par les pages de consultation (Phase Poule, Phase finale) pour rester
 * consultables même après la clôture d'un tournoi. Sans ce paramètre,
 * se comporte exactement comme getTournoiEnCours() (le tournoi actif).
 */
async function getTournoiCible() {
  const idParam = new URLSearchParams(window.location.search).get('tournoi');
  if (!idParam) return getTournoiEnCours();

  const { data, error } = await sbClient.from('tournois').select('*').eq('id', idParam).maybeSingle();
  if (error) {
    console.error('Erreur de récupération du tournoi ciblé :', error.message);
    return null;
  }
  return data;
}

/** Échappe un texte pour l'insérer dans du HTML (fonction commune à
 *  toutes les pages qui chargent auth.js). null / undefined → chaîne vide. */
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str === null || str === undefined ? '' : str;
  // Guillemets échappés aussi : le résultat sert dans des attributs (value="…").
  return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Un tournoi est « de test » si son nom commence par « [TEST] » ou par
 *  « Tournoi Test » (nom du script supabase/test_tournoi_dh_dmixte.sql).
 *  Les outils du mode test (équipes fictives, scores simulés) ne sont
 *  proposés que pour ces tournois : renommer un tournoi sans ce préfixe
 *  les retire, ce qui protège les vrais tournois. */
function estTournoiTest(nom) {
  return /^\s*(\[test\]|tournoi test)/i.test(nom === null || nom === undefined ? '' : String(nom));
}

document.addEventListener('DOMContentLoaded', renderAuthState);
