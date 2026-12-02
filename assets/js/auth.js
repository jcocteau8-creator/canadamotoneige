/* =====================================================================
   Compte client — couche partagee, au-dessus de DEUX backends possibles.
   Chargee sur toutes les pages (juste apres supabase-config.js et le
   script Supabase CDN). Expose window.CM_AUTH, utilise par compte.html,
   la boutique (commande) et admin/clients.html.

   Quel backend ?
     1. Supabase, des que assets/js/supabase-config.js est rempli. C'est
        celui de la mise en ligne : il marche depuis n'importe quel
        hebergeur, y compris statique.
     2. Sinon, l'API locale de serve.py (/api/, voir comptes.py). Elle ne
        repond que sur votre machine, pendant le developpement.
     3. Sinon rien : les pages affichent leur etat « bientot disponible »
        au lieu de planter.

   La bascule est automatique et les pages n'ont pas a la connaitre :
   elles parlent toutes a window.CM_AUTH, dont l'interface est la meme
   dans les deux cas.
   ===================================================================== */
(function () {
  'use strict';

  var PLACEHOLDER_URL = 'https://VOTRE-PROJET.supabase.co';

  var listeners = [];
  var currentUser = null;
  var currentProfile = null;
  var pret = false;          // vrai une fois le backend choisi ET interroge
  var adaptateur = null;     // objet ci-dessous, ou null si aucun backend

  // onChange ne declenche rien tant que le backend n'a pas repondu : sans
  // cela, la page clignoterait sur « bientot disponible » avant de se
  // corriger une fraction de seconde plus tard.
  function notifier() {
    if (!pret) return;
    listeners.forEach(function (fn) { fn(currentUser, currentProfile); });
  }

  function appliquer(user, profile) {
    currentUser = user || null;
    currentProfile = profile || null;
    notifier();
  }

  /* ------------------------------------------------------ backend Supabase */
  function creerAdaptateurSupabase() {
    var client = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);

    function chargerProfil(userId) {
      if (!userId) return Promise.resolve(null);
      return client.from('profiles').select('*').eq('id', userId).single()
        .then(function (r) { return r.data || null; })
        .catch(function () { return null; });
    }

    function lignes(r) { if (r.error) throw r.error; return r.data || []; }
    function ligne(r) { if (r.error) throw r.error; return r.data; }

    var a = {
      nom: 'supabase',
      client: client,

      rafraichir: function () {
        return client.auth.getUser().then(function (r) {
          var u = (r.data && r.data.user) || null;
          return chargerProfil(u && u.id).then(function (p) { appliquer(u, p); });
        });
      },

      inscrire: function (email, mdp, nom, prenom) {
        return client.auth.signUp({
          email: email, password: mdp,
          options: { data: { nom: nom || '', prenom: prenom || '' } }
        }).then(function (r) {
          if (r.error) throw r.error;
          return a.rafraichir();
        });
      },

      connecter: function (email, mdp) {
        return client.auth.signInWithPassword({ email: email, password: mdp })
          .then(function (r) {
            if (r.error) throw r.error;
            return a.rafraichir();
          });
      },

      deconnecter: function () {
        return client.auth.signOut().then(function () { appliquer(null, null); });
      },

      creerReservation: function (d) {
        // la table Supabase (sql/schema.sql) n'a ni options ni estimation :
        // on n'envoie que ses colonnes, sinon l'insertion est refusee
        var ligneResa = { client_id: currentUser.id };
        ['forfait_page', 'forfait_nom', 'debut', 'pax', 'formule', 'message'].forEach(function (k) {
          if (d[k] !== undefined) ligneResa[k] = d[k];
        });
        return client.from('reservations').insert(ligneResa).select().single().then(ligne);
      },
      mesReservations: function () {
        return client.from('reservations').select('*').eq('client_id', currentUser.id)
          .order('created_at', { ascending: false }).then(lignes);
      },

      creerCommande: function (d) {
        d.client_id = currentUser.id;
        return client.from('commandes').insert(d).select().single().then(ligne);
      },
      mesCommandes: function () {
        return client.from('commandes').select('*').eq('client_id', currentUser.id)
          .order('created_at', { ascending: false }).then(lignes);
      },

      // --- administration ---
      toutes: function (table) {
        return client.from(table).select('*, profiles(nom, prenom, email)')
          .order('created_at', { ascending: false }).then(lignes);
      },
      majStatut: function (table, id, statut) {
        return client.from(table).update({ statut: statut }).eq('id', id)
          .then(function (r) { if (r.error) throw r.error; });
      },

      // Le panel de gestion s'appuie sur gestion.py, qui n'existe que dans
      // le serveur local. Le jour ou le site passe sur Supabase, c'est ici
      // qu'il faudra ecrire l'equivalent — le panel, lui, ne changera pas.
      gestion: function () {
        return Promise.reject(new Error(
          "Le panel de gestion n'est pas encore branché sur Supabase : " +
          'lancez le site avec `python serve.py` pour y accéder.'));
      }
    };

    client.auth.onAuthStateChange(function () { a.rafraichir(); });
    return a;
  }

  /* --------------------------------------------------- backend local (API) */
  function creerAdaptateurLocal() {
    function api(methode, route, corps) {
      return fetch('/api/' + route, {
        method: methode,
        credentials: 'same-origin',            // le cookie de session
        headers: corps ? { 'Content-Type': 'application/json' } : {},
        body: corps ? JSON.stringify(corps) : undefined
      }).then(function (r) {
        return r.json().then(null, function () { return {}; }).then(function (d) {
          if (!r.ok) throw new Error((d && d.error) || 'Erreur ' + r.status + '.');
          return d;
        });
      });
    }

    function session(d) { appliquer(d.user, d.profile); }

    return {
      nom: 'local',
      client: null,
      api: api,

      rafraichir: function () { return api('GET', 'moi').then(session); },

      inscrire: function (email, mdp, nom, prenom) {
        return api('POST', 'inscription',
          { email: email, password: mdp, nom: nom || '', prenom: prenom || '' }).then(session);
      },
      connecter: function (email, mdp) {
        return api('POST', 'connexion', { email: email, password: mdp }).then(session);
      },
      deconnecter: function () {
        return api('POST', 'deconnexion').then(function () { appliquer(null, null); });
      },

      creerReservation: function (d) { return api('POST', 'reservations', d); },
      mesReservations: function () { return api('GET', 'reservations'); },
      creerCommande: function (d) { return api('POST', 'commandes', d); },
      mesCommandes: function () { return api('GET', 'commandes'); },

      // --- administration ---
      toutes: function (table) { return api('GET', 'admin/' + table); },
      majStatut: function (table, id, statut) {
        return api('POST', 'admin/statut', { table: table, id: id, statut: statut });
      },

      // Porte unique du panel de gestion : route relative a /api/gestion/.
      gestion: function (methode, route, corps) {
        return api(methode, 'gestion/' + route, corps);
      }
    };
  }

  /* ------------------------------------------------------ interface commune */
  function exigerBackend() {
    return Promise.reject(new Error("Compte client non configuré pour l'instant."));
  }
  function exigerConnexion() {
    return Promise.reject(new Error('Vous devez être connecté.'));
  }

  // apply(arguments) et pas (a, b, c) : inscrire en prend quatre.
  function relais(methode, besoinConnexion) {
    return function () {
      if (!adaptateur) return exigerBackend();
      if (besoinConnexion && !currentUser) return exigerConnexion();
      return adaptateur[methode].apply(adaptateur, arguments);
    };
  }

  window.CM_AUTH = {
    isConfigured: false,      // vrai des qu'un backend repond (voir demarrer)
    backend: null,            // 'supabase' | 'local' | null
    client: null,             // client Supabase brut, null en local

    // S'abonner aux changements de connexion : cb(user, profile).
    // Le rappel n'arrive jamais avant que le backend ait repondu.
    onChange: function (cb) {
      listeners.push(cb);
      if (pret) cb(currentUser, currentProfile);
    },

    getUser: function () { return currentUser; },
    getProfile: function () { return currentProfile; },

    inscrire: relais('inscrire'),
    connecter: relais('connecter'),
    deconnecter: function () { return adaptateur ? adaptateur.deconnecter() : Promise.resolve(); },

    creerReservation: relais('creerReservation', true),
    mesReservations: function () { return adaptateur && currentUser ? adaptateur.mesReservations() : Promise.resolve([]); },
    creerCommande: relais('creerCommande', true),
    mesCommandes: function () { return adaptateur && currentUser ? adaptateur.mesCommandes() : Promise.resolve([]); },

    // --- administration (admin/clients.html) ---
    toutesReservations: function () { return adaptateur ? adaptateur.toutes('reservations') : Promise.resolve([]); },
    toutesCommandes: function () { return adaptateur ? adaptateur.toutes('commandes') : Promise.resolve([]); },
    majStatut: relais('majStatut', true),

    // --- panel de gestion (gestion.html) ---
    gestion: relais('gestion', true)
  };

  /* ------------------------------------------------------------ demarrage */
  function activer(a) {
    adaptateur = a;
    window.CM_AUTH.backend = a.nom;
    window.CM_AUTH.client = a.client;
    window.CM_AUTH.isConfigured = true;
  }

  function terminer() {
    pret = true;
    notifier();
  }

  function renoncer(raison) {
    adaptateur = null;
    window.CM_AUTH.isConfigured = false;
    window.CM_AUTH.backend = null;
    window.CM_AUTH.client = null;
    console.warn('[compte client] ' + raison + ' Ouvrez le site via `python serve.py` pour ' +
                 'les comptes en local, ou remplissez assets/js/supabase-config.js pour la ' +
                 'mise en ligne. La connexion est desactivee sans faire planter la page.');
    terminer();
  }

  function demarrer() {
    var supabasePret = window.SUPABASE_URL && window.SUPABASE_URL !== PLACEHOLDER_URL &&
                       window.SUPABASE_ANON_KEY && window.supabase && window.supabase.createClient;

    if (supabasePret) {
      activer(creerAdaptateurSupabase());
      return adaptateur.rafraichir().then(terminer, terminer);
    }

    // Pas de Supabase : l'API locale de serve.py repond-elle ?
    if (typeof window.fetch !== 'function') {
      return renoncer('Ce navigateur ne connait pas fetch().');
    }
    var local = creerAdaptateurLocal();
    return local.api('GET', 'moi').then(function (d) {
      activer(local);
      currentUser = d.user || null;
      currentProfile = d.profile || null;
      terminer();
    }, function () {
      renoncer('Aucun backend ne repond.');
    });
  }

  // Quoi qu'il arrive, les pages doivent recevoir leur notification : sans
  // elle, compte.html resterait vide, toutes ses sections masquees. Un echec
  // au demarrage doit donner « bientot disponible », jamais une page blanche.
  try {
    demarrer();
  } catch (e) {
    renoncer('Demarrage impossible (' + ((e && e.message) || e) + ').');
  }
})();
