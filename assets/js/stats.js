/* =====================================================================
   Mesure d'audience — sans cookie, sans rien ecrire chez le visiteur.

   Envoie au serveur (stats.py) : la page vue, d'ou vient le visiteur,
   sa langue, son fuseau horaire et la largeur de son ecran ; puis, quand
   il quitte la page, le temps passe et jusqu'ou il a lu ; enfin les
   actions qui comptent (appel, courriel, estimation, demande de devis...).

   Aucune adresse IP n'est gardee, aucun identifiant n'est stocke dans le
   navigateur : le serveur reconnait un visiteur pour la journee seulement.

   Les autres scripts signalent leurs actions par
       window.CM_STATS.evenement('devis_envoye', { forfait: 'raid-escapade.html' })
   et n'ont pas a savoir si la mesure est active.
   ===================================================================== */
(function () {
  'use strict';

  var URL_STATS = window.CM_STATS_URL || '/api/stats';
  var inactif = false;
  try {
    inactif = navigator.webdriver ||
      location.protocol === 'file:' ||
      window.localStorage.getItem('cm_stats_off') === '1';      // reglage du panel, pour l'equipe
  } catch (e) { /* stockage bloque : on mesure quand meme */ }

  var pv = Math.random().toString(36).slice(2, 12);   // identifiant de CET affichage, jamais garde
  var page = location.pathname;

  function envoyer(objet) {
    if (inactif) return;
    objet.p = page;
    objet.pv = pv;
    var corps = JSON.stringify(objet);
    try {
      // text/plain : pas de requete preliminaire, et sendBeacon survit a
      // la fermeture de l'onglet
      if (navigator.sendBeacon &&
          navigator.sendBeacon(URL_STATS, new Blob([corps], { type: 'text/plain' }))) return;
      fetch(URL_STATS, { method: 'POST', body: corps, keepalive: true,
                         credentials: 'same-origin', headers: { 'Content-Type': 'text/plain' } })
        .catch(function () {});
    } catch (e) { /* la mesure ne doit jamais casser la page */ }
  }

  /* ------------------------------------------------------- page vue */
  var params = new URLSearchParams(location.search);
  var fuseau = '';
  try { fuseau = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}

  envoyer({
    t: 'vue',
    r: document.referrer || '',
    q: { s: params.get('utm_source') || '', m: params.get('utm_medium') || '',
         c: params.get('utm_campaign') || '' },
    l: navigator.language || '',
    z: fuseau,
    w: (window.screen && screen.width) || 0
  });

  /* ------------------------------- temps passe et profondeur de lecture */
  var visibleDepuis = document.visibilityState === 'visible' ? Date.now() : null;
  var cumul = 0, lecture = 0;

  function mesurerLecture() {
    var haut = document.documentElement.scrollHeight - window.innerHeight;
    var pct = haut > 0 ? Math.round(100 * window.scrollY / haut) : 100;
    if (pct > lecture) lecture = Math.min(100, pct);
  }
  window.addEventListener('scroll', mesurerLecture, { passive: true });
  mesurerLecture();

  function fin() {
    if (visibleDepuis) { cumul += Date.now() - visibleDepuis; visibleDepuis = null; }
    // cumulatif : si le visiteur revient sur l'onglet, la prochaine « fin »
    // remplace celle-ci cote serveur
    envoyer({ t: 'fin', d: cumul, sc: lecture });
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') fin();
    else visibleDepuis = Date.now();
  });
  window.addEventListener('pagehide', function () { if (visibleDepuis) fin(); });

  /* --------------------------------------------------------- actions */
  function evenement(nom, details) {
    envoyer({ t: 'evt', n: nom, x: details || {} });
  }

  function forfaitDe(href) {
    try { return new URL(href, location.href).searchParams.get('forfait') || ''; }
    catch (e) { return ''; }
  }

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a, button');
    if (!a) return;
    var href = a.getAttribute('href') || '';
    var marque = a.getAttribute('data-stat');
    if (marque) return evenement(marque, { forfait: forfaitDe(href) || a.getAttribute('data-forfait') || '' });
    if (/^tel:/i.test(href)) return evenement('clic_tel');
    if (/^mailto:/i.test(href)) return evenement('clic_mail');
    if (/compte\.html\?(.*&)?forfait=/.test(href)) return evenement('clic_reserver', { forfait: forfaitDe(href) });
    if (a.id === 'orderBtn') return evenement('clic_commander', { forfait: page.split('/').pop() });
    if (/^https?:\/\//i.test(href)) {
      try {
        var cible = new URL(href);
        if (cible.host !== location.host) evenement('sortie', { cible: cible.href });
      } catch (err) {}
    }
  }, true);

  var contact = document.getElementById('formContact');
  if (contact) contact.addEventListener('submit', function () { evenement('contact_envoye'); });

  window.CM_STATS = {
    evenement: evenement,
    // Panel de gestion : « ne pas compter les visites de ce navigateur ».
    exclure: function (oui) {
      try {
        if (oui) localStorage.setItem('cm_stats_off', '1');
        else localStorage.removeItem('cm_stats_off');
      } catch (e) {}
      inactif = !!oui;
    },
    estExclu: function () { return inactif; }
  };
})();
