/* =====================================================================
   Logique de la page compte.html : bascule entre les 3 etats
   (non configure / deconnecte / connecte), formulaires de connexion,
   inscription, reservation, et affichage de l'historique.
   ===================================================================== */
(function () {
  'use strict';

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function params() { return new URLSearchParams(location.search); }

  var STATUTS_RESA = {
    devis: 'Devis en préparation', confirmee: 'Confirmée', soldee: 'Soldée',
    terminee: 'Terminée', annulee: 'Annulée'
  };
  var STATUTS_CMD = {
    paiement_attente: 'Paiement à organiser', payee: 'Payée', preparee: 'Préparée',
    remise: 'Remise sur place', expediee: 'Expédiée', annulee: 'Annulée'
  };

  function afficherErreur(formId, texte) {
    var p = $('.compte-erreur[data-for="' + formId + '"]');
    if (p) { p.textContent = texte || ''; p.style.display = texte ? 'block' : 'none'; }
  }
  function afficherOk(formId, texte) {
    var p = $('.compte-ok[data-for="' + formId + '"]');
    if (p) { p.textContent = texte || ''; p.style.display = texte ? 'block' : 'none'; }
  }

  // ---------- bascule d'etat ----------
  // profile est fourni directement par onChange : pas besoin (et pas
  // fiable) de le redemander via un getter separe apres coup.
  //
  // Il n'y a qu'une seule connexion sur le site : c'est le role du profil
  // qui decide si on voit le tableau de bord client ou l'administration.
  // L'affichage n'est qu'un confort — le serveur refuse de toute facon les
  // donnees des autres clients a un compte qui n'est pas admin.
  var vueClient = false;   // un admin peut basculer sur son propre espace

  function estAdmin(profile) { return !!(profile && profile.role === 'admin'); }

  function majEtat(user, profile) {
    var auth = window.CM_AUTH;
    var admin = estAdmin(profile);
    var vueAdmin = admin && !vueClient;

    $('#etatNonConfigure').hidden = auth.isConfigured;
    $('#etatDeconnecte').hidden = !auth.isConfigured || !!user;
    $('#etatConnecte').hidden = !auth.isConfigured || !user || vueAdmin;
    $('#etatAdmin').hidden = !auth.isConfigured || !user || !vueAdmin;
    $('#btnRetourAdmin').hidden = !admin;

    majHero(user, profile, vueAdmin);
    if (!user) { vueClient = false; return; }

    if (vueAdmin) {
      $('#adminBonjour').textContent = ((profile && profile.prenom) || user.email) + ', espace administration';
      chargerAdmin();
      return;
    }

    $('#compteBonjour').textContent = 'Bonjour ' + ((profile && profile.prenom) || user.email);
    chargerReservations();
    chargerCommandes();
    traiterCommandeEnAttente();
  }

  function majHero(user, profile, vueAdmin) {
    if (!user) return;   // visiteur non connecte : on garde le texte d'accueil
    $('#compteHeroEyebrow').textContent = vueAdmin ? 'Administration' : 'Mon compte';
    $('#compteHeroTitre').textContent = vueAdmin ? 'Demandes et commandes' : 'Réservez sans payer';
    $('#compteHeroSous').textContent = vueAdmin
      ? 'Toutes les demandes de devis et les commandes boutique des clients, au même endroit.'
      : 'Décrivez votre projet : nous préparons un devis et vous confirmez ensuite. Aucun paiement n\'est demandé à cette étape.';
  }

  function basculerVue(versClient) {
    vueClient = versClient;
    majEtat(window.CM_AUTH.getUser(), window.CM_AUTH.getProfile());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  var bvc = $('#btnVueClient');
  if (bvc) bvc.addEventListener('click', function () { basculerVue(true); });
  var bra = $('#btnRetourAdmin');
  if (bra) bra.addEventListener('click', function () { basculerVue(false); });

  // Si le client arrivait de la boutique sans etre connecte, sa commande a
  // ete mise de cote (sessionStorage) avant la redirection vers cette page.
  // Une fois connecte (ou tout juste inscrit), on l'enregistre pour de vrai.
  var commandeEnAttenteTraitee = false;
  function traiterCommandeEnAttente() {
    if (commandeEnAttenteTraitee) return;
    var brut;
    try { brut = sessionStorage.getItem('cm_commande_attente'); } catch (e) { brut = null; }
    if (!brut) return;
    commandeEnAttenteTraitee = true;
    var detail;
    try { detail = JSON.parse(brut); } catch (e) { detail = null; }
    try { sessionStorage.removeItem('cm_commande_attente'); } catch (e) {}
    if (!detail) return;
    window.CM_AUTH.creerCommande(detail).then(function () {
      afficherOk('formConnexion', '');
      var banniere = document.createElement('p');
      banniere.className = 'compte-ok';
      banniere.style.display = 'block';
      banniere.textContent = 'Votre commande (' + detail.article + ') a été enregistrée : nous vous contactons pour le paiement et la remise.';
      $('#etatConnecte .container').insertBefore(banniere, $('#etatConnecte .container').firstChild.nextSibling);
      chargerCommandes();
    }).catch(function () { /* silencieux : la commande reste tentable depuis la boutique */ });
  }

  // ---------- onglets connexion / inscription ----------
  $$('.compte-tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      $$('.compte-tab').forEach(function (t) { t.classList.toggle('active', t === tab); });
      $$('.compte-form').forEach(function (f) {
        var on = f.getAttribute('data-tab-panel') === tab.dataset.tab;
        f.hidden = !on; f.classList.toggle('active', on);
      });
    });
  });

  // ---------- connexion ----------
  var fc = $('#formConnexion');
  if (fc) fc.addEventListener('submit', function (e) {
    e.preventDefault();
    afficherErreur('formConnexion', '');
    var f = new FormData(fc);
    window.CM_AUTH.connecter(f.get('email'), f.get('password')).catch(function (err) {
      afficherErreur('formConnexion', traduireErreur(err));
    });
  });

  // ---------- inscription ----------
  var fi = $('#formInscription');
  if (fi) fi.addEventListener('submit', function (e) {
    e.preventDefault();
    afficherErreur('formInscription', '');
    var f = new FormData(fi);
    window.CM_AUTH.inscrire(f.get('email'), f.get('password'), f.get('nom'), f.get('prenom'))
      .then(function () { if (window.CM_STATS) window.CM_STATS.evenement('inscription'); })
      .catch(function (err) { afficherErreur('formInscription', traduireErreur(err)); });
  });

  function traduireErreur(err) {
    var m = (err && err.message) || '';
    if (/already registered|already exists/i.test(m)) return 'Un compte existe déjà avec ce courriel.';
    if (/invalid login credentials/i.test(m)) return 'Courriel ou mot de passe incorrect.';
    if (/password.*6/i.test(m)) return 'Le mot de passe doit faire au moins 6 caractères.';
    return m || "Une erreur est survenue, réessayez.";
  }

  // ---------- deconnexion (un bouton par ecran) ----------
  $$('#btnDeconnexion, #btnDeconnexionAdmin').forEach(function (b) {
    b.addEventListener('click', function () {
      vueClient = false;                 // la prochaine connexion repart de l'admin
      window.CM_AUTH.deconnecter();
    });
  });

  // ---------- liste des forfaits pour le formulaire de reservation ----------
  // Le catalogue (data/forfaits.json) donne la liste des forfaits ET de
  // quoi chiffrer la demande en direct, avec le moteur de tarifs.js : le
  // client voit le prix de sa date, de sa formule et de ses options avant
  // d'envoyer. Le serveur refait le meme calcul a la reception.
  var forfaitsCache = [];
  var catalogueTarifs = null;
  var T = window.CM_TARIFS;

  function valeursReservation() {
    var form = $('#formReservation');
    return form && T ? T.lireEstimateur(form) : {};
  }

  function rendreChampsReservation(valeurs) {
    var zone = $('#champsReservation'), sel = $('#selectForfait');
    if (!zone || !sel || !catalogueTarifs || !T) return;
    zone.innerHTML = T.champsEstimateur(catalogueTarifs, sel.value, T.aujourdhui(), valeurs);
    majEstimation();
  }

  function majEstimation() {
    var sortie = $('#estimationReservation');
    if (!sortie || !catalogueTarifs || !T) return;
    var v = valeursReservation();
    if (!v.debut) {
      sortie.innerHTML = '<p class="estimation-vide">Choisissez une date de départ pour voir le prix.</p>';
      return;
    }
    sortie.innerHTML = T.estimationHTML(catalogueTarifs, T.devis(catalogueTarifs, {
      page: v.page, formule: v.formule, depart: v.debut, pax: v.pax, options: v.options
    }, T.aujourdhui()));
  }

  function chargerListeForfaits() {
    var chargement = T ? T.catalogue() : fetch('data/forfaits.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : { forfaits: [] }; });
    return chargement.then(function (d) {
        catalogueTarifs = d;
        forfaitsCache = d.forfaits || [];
        var sel = $('#selectForfait');
        if (!sel) return;
        sel.innerHTML = forfaitsCache.map(function (f) {
          return '<option value="' + esc(f.page) + '">' + esc(f.nom) + '</option>';
        }).join('');
        // arrivee depuis l'estimateur d'une page de forfait : on reprend
        // tout ce que le visiteur avait deja choisi
        var p = params();
        var demande = p.get('forfait');
        if (demande && forfaitsCache.some(function (f) { return f.page === demande; })) {
          sel.value = demande;
        }
        rendreChampsReservation({
          debut: p.get('debut') || '',
          formule: p.get('formule') || '',
          pax: parseInt(p.get('pax'), 10) || 2,
          options: (p.get('options') || '').split(',').filter(Boolean)
        });
        sel.addEventListener('change', function () { rendreChampsReservation(valeursReservation()); });
      })
      .catch(function () {});
  }

  var formResa = $('#formReservation');
  if (formResa) {
    formResa.addEventListener('input', majEstimation);
    formResa.addEventListener('change', majEstimation);
  }

  // ---------- soumission d'une demande de reservation ----------
  var fr = $('#formReservation');
  if (fr) fr.addEventListener('submit', function (e) {
    e.preventDefault();
    afficherErreur('formReservation', ''); afficherOk('formReservation', '');
    var f = new FormData(fr);
    var v = valeursReservation();
    var page = f.get('forfait');
    var forfait = forfaitsCache.filter(function (x) { return x.page === page; })[0];
    window.CM_AUTH.creerReservation({
      forfait_page: page,
      forfait_nom: forfait ? forfait.nom : page,
      formule: v.formule || 'duo',
      debut: v.debut,
      pax: v.pax || 1,
      options: v.options || [],
      message: f.get('message') || null
    }).then(function (r) {
      if (window.CM_STATS) window.CM_STATS.evenement('devis_envoye', { forfait: page });
      var estime = r && r.estimation && T ? ' Estimation : ' + T.montant(r.estimation.totalEUR) +
        ' (' + T.montantCAD(r.estimation.total) + ').' : '';
      afficherOk('formReservation', 'Demande envoyée : nous revenons vers vous avec un devis sous peu.' + estime);
      fr.reset();
      rendreChampsReservation({});
      chargerReservations();
    }).catch(function (err) {
      afficherErreur('formReservation', traduireErreur(err));
    });
  });

  // ---------- historiques ----------
  function chargerReservations() {
    window.CM_AUTH.mesReservations().then(function (rows) {
      var tb = $('#tableReservations tbody');
      $('#videReservations').hidden = rows.length > 0;
      $('#tableReservations').hidden = rows.length === 0;
      tb.innerHTML = rows.map(function (r) {
        return '<tr><td>' + esc(r.forfait_nom) + '</td><td>' + (r.formule === 'solo' ? 'Solo' : 'Duo') +
          '</td><td>' + dateFR(r.debut) + '</td><td class="num">' + esc(r.pax) + '</td>' +
          '<td class="num">' + (r.estimation && T ? T.montant(r.estimation.totalEUR) : '—') + '</td>' +
          '<td><span class="compte-tag compte-tag-' + esc(r.statut) + '">' + esc(STATUTS_RESA[r.statut] || r.statut) + '</span></td></tr>';
      }).join('');
    });
  }
  function chargerCommandes() {
    window.CM_AUTH.mesCommandes().then(function (rows) {
      var tb = $('#tableCommandes tbody');
      $('#videCommandes').hidden = rows.length > 0;
      $('#tableCommandes').hidden = rows.length === 0;
      tb.innerHTML = rows.map(function (r) {
        return '<tr><td>' + esc(r.article) + '</td><td>' + esc(r.variante || '—') + '</td>' +
          '<td class="num">' + r.qte + '</td>' +
          '<td><span class="compte-tag compte-tag-' + r.statut + '">' + (STATUTS_CMD[r.statut] || r.statut) + '</span></td></tr>';
      }).join('');
    });
  }

  // ---------- espace administration ----------
  // L'ordre des statuts est celui du cycle de vie, pas l'alphabetique :
  // c'est ce que l'oeil suit quand il deroule la liste.
  var ORDRE_RESA = ['devis', 'confirmee', 'soldee', 'terminee', 'annulee'];
  var ORDRE_CMD = ['paiement_attente', 'payee', 'preparee', 'remise', 'expediee', 'annulee'];

  function clientHTML(ligne) {
    var p = ligne.profiles || {};
    var nom = ((p.prenom || '') + ' ' + (p.nom || '')).trim();
    return esc(nom || '—') + '<span class="compte-client-mail">' + esc(p.email || '') + '</span>';
  }

  function selectStatut(table, id, valeur, ordre, libelles) {
    return '<select data-table="' + table + '" data-id="' + esc(id) + '">' +
      ordre.map(function (s) {
        return '<option value="' + s + '"' + (s === valeur ? ' selected' : '') + '>' +
          esc(libelles[s] || s) + '</option>';
      }).join('') + '</select>';
  }

  function kpi(libelle, valeur, attente) {
    return '<div class="compte-kpi' + (attente ? ' compte-kpi-attente' : '') + '">' +
      '<div class="compte-kpi-l">' + libelle + '</div>' +
      '<div class="compte-kpi-v">' + valeur + '</div></div>';
  }

  function compter(rows, statut) {
    return rows.filter(function (r) { return r.statut === statut; }).length;
  }

  function chargerAdmin() {
    afficherErreur('admin', '');
    Promise.all([window.CM_AUTH.toutesReservations(), window.CM_AUTH.toutesCommandes()])
      .then(function (r) { rendreAdmin(r[0] || [], r[1] || []); },
            function (err) { afficherErreur('admin', traduireErreur(err)); });
  }

  function rendreAdmin(resas, cmds) {
    $('#adminKpis').innerHTML =
      kpi('Devis en attente', compter(resas, 'devis'), true) +
      kpi('Demandes au total', resas.length) +
      kpi('Paiement à organiser', compter(cmds, 'paiement_attente'), true) +
      kpi('Commandes au total', cmds.length);

    $('#adminCntResa').textContent = resas.length;
    $('#adminVideResa').hidden = resas.length > 0;
    $('#adminTableResa').hidden = resas.length === 0;
    $('#adminTableResa tbody').innerHTML = resas.map(function (r) {
      return '<tr><td>' + clientHTML(r) + '</td><td>' + esc(r.forfait_nom) + '</td>' +
        '<td>' + (r.formule === 'solo' ? 'Solo' : 'Duo') + '</td>' +
        '<td>' + dateFR(r.debut) + '</td><td class="num">' + esc(r.pax) + '</td>' +
        '<td class="wrap">' + esc(r.message || '—') + '</td>' +
        '<td>' + dateFR(r.created_at) + '</td>' +
        '<td>' + selectStatut('reservations', r.id, r.statut, ORDRE_RESA, STATUTS_RESA) + '</td></tr>';
    }).join('');

    $('#adminCntCmd').textContent = cmds.length;
    $('#adminVideCmd').hidden = cmds.length > 0;
    $('#adminTableCmd').hidden = cmds.length === 0;
    $('#adminTableCmd tbody').innerHTML = cmds.map(function (c) {
      return '<tr><td>' + clientHTML(c) + '</td><td>' + esc(c.article) + '</td>' +
        '<td>' + esc(c.variante || '—') + '</td><td class="num">' + esc(c.qte) + '</td>' +
        '<td>' + dateFR(c.created_at) + '</td>' +
        '<td>' + selectStatut('commandes', c.id, c.statut, ORDRE_CMD, STATUTS_CMD) + '</td></tr>';
    }).join('');

    $$('#etatAdmin select[data-table]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        var avant = sel.getAttribute('data-statut') || '';
        afficherErreur('admin', ''); afficherOk('admin', '');
        window.CM_AUTH.majStatut(sel.dataset.table, sel.dataset.id, sel.value).then(function () {
          afficherOk('admin', 'Statut enregistré.');
          chargerAdmin();          // les compteurs du haut suivent
        }, function (err) {
          if (avant) sel.value = avant;   // l'ecran ne ment pas sur ce qui est enregistre
          afficherErreur('admin', traduireErreur(err));
        });
      });
      sel.setAttribute('data-statut', sel.value);
    });
  }

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  // split('T') : `debut` est une date nue, `created_at` un horodatage complet.
  function dateFR(d) {
    if (!d) return '—';
    var p = String(d).split('T')[0].split('-');
    return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : d;
  }

  // ---------- demarrage ----------
  chargerListeForfaits();
  if (window.CM_AUTH) {
    window.CM_AUTH.onChange(majEtat);
  } else {
    $('#etatNonConfigure').hidden = false;
  }
})();
