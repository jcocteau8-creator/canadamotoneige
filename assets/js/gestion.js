/* =====================================================================
   Panel de gestion — gestion.html

   Une seule connexion pour tout le site : on arrive ici avec le compte
   admin de la page Mon compte, pas avec un code a part. Le serveur
   (gestion.py) refuse de toute facon tout ce qui ne vient pas d'un admin,
   donc ce qui suit n'est que de l'affichage.

   Les ecrans ne sont pas ecrits un par un : chaque collection declare ses
   champs dans SCHEMA, et la liste, les filtres et le formulaire s'en
   deduisent. Ajouter un champ, c'est ajouter une ligne.
   ===================================================================== */
(function () {
  'use strict';

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function dateFR(d) {
    if (!d) return '—';
    var p = String(d).split('T')[0].split('-');
    return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : d;
  }
  function aujourdhui() { return new Date().toISOString().slice(0, 10); }
  function dansNJours(n) {
    var d = new Date(); d.setDate(d.getDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function nombre(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }

  function argent(v, devise) {
    var n = Math.round(nombre(v));
    var signe = (devise || DB.reglages.devise) === 'EUR' ? ' €' : ' $';
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + signe;
  }

  // Additionner des dollars et des euros donne un nombre qui ne veut rien
  // dire. Tout total passe donc par ici, ramene a la devise de reference
  // (Réglages) avec le taux releve en ligne.
  function enReference(v, devise) {
    var montant = nombre(v);
    var taux = nombre(DB.reglages.tauxEUR);
    var reference = DB.reglages.devise || 'CAD';
    devise = devise || reference;
    if (devise === reference || !taux) return montant;
    if (devise === 'EUR' && reference === 'CAD') return montant * taux;
    if (devise === 'CAD' && reference === 'EUR') return montant / taux;
    return montant;
  }

  function somme(lignes, champ, devise) {
    return lignes.reduce(function (s, x) {
      return s + enReference(typeof champ === 'function' ? champ(x) : x[champ],
                             devise || x.devise);
    }, 0);
  }

  /* ------------------------------------------------------------- etat */
  var DB = { reglages: {} };
  var vue = { cle: 'tableau', id: null };
  var filtres = {};           // par collection : { recherche, <champ>: valeur }
  var tris = {};              // par collection : { k, sens }

  /* ----------------------------------------------------------- schema */
  // t : text | textarea | lecture | email | tel | date | nombre | argent
  //     | select | case | ref
  // liste : visible dans le tableau. filtre : propose en filtre.
  var SCHEMA = {
    reservations: {
      label: 'Réservations', groupe: 'Exploitation', singulier: 'réservation', genre: 'f',
      icone: 'M8 2v4M16 2v4M3 10h18M5 6h14v15H5z', tri: 'debut', sens: -1,
      champs: [
        { k: 'ref', l: 'Référence', t: 'text', liste: 1, principal: 1 },
        { k: 'client_id', l: 'Client', t: 'ref', vers: 'clients', liste: 1, requis: 1 },
        { k: 'forfait_id', l: 'Forfait', t: 'ref', vers: 'forfaits', liste: 1,
          aide: 'Choisir le forfait remplit aussi son nom sur la demande.' },
        { k: 'debut', l: 'Départ', t: 'date', liste: 1, requis: 1 },
        { k: 'fin', l: 'Retour', t: 'date' },
        { k: 'pax', l: 'Participants', t: 'nombre', liste: 1, defaut: 2 },
        { k: 'formule', l: 'Formule', t: 'select', liste: 1, filtre: 1, defaut: 'duo',
          options: [['duo', 'Motoneige en duo'], ['solo', 'Motoneige en solo']] },
        { k: 'options', l: 'Options payantes', t: 'refs', vers: 'options', pleine: 1,
          aide: 'Celles choisies par le client, ou à ajouter.' },
        { k: 'total', l: 'Montant total', t: 'argent', liste: 1,
          aide: 'Proposé automatiquement d’après la grille tarifaire.' },
        { k: 'verse', l: 'Déjà versé', t: 'argent', liste: 1 },
        { k: 'devise', l: 'Devise', t: 'select', defaut: 'CAD',
          options: [['CAD', 'Dollar canadien ($)'], ['EUR', 'Euro (€)']] },
        { k: 'statut', l: 'Statut', t: 'select', liste: 1, filtre: 1, defaut: 'devis',
          options: [['devis', 'Devis en préparation'], ['confirmee', 'Confirmée'],
                    ['soldee', 'Soldée'], ['terminee', 'Terminée'], ['annulee', 'Annulée']] },
        { k: 'guide_id', l: 'Guide assigné', t: 'ref', vers: 'employes' },
        { k: 'message', l: 'Message du client', t: 'lecture', pleine: 1 },
        { k: 'notes', l: 'Notes internes', t: 'textarea', pleine: 1 }
      ]
    },
    clients: {
      label: 'Clients', groupe: 'Exploitation', singulier: 'client', genre: 'm',
      icone: 'M16 20v-2a4 4 0 00-8 0v2M12 12a4 4 0 100-8 4 4 0 000 8',
      tri: 'nom', fiche: 1,
      champs: [
        { k: 'nom', l: 'Nom', t: 'text', liste: 1, requis: 1, principal: 1 },
        { k: 'prenom', l: 'Prénom', t: 'text', liste: 1 },
        { k: 'email', l: 'Courriel', t: 'email', liste: 1 },
        { k: 'tel', l: 'Téléphone', t: 'tel', liste: 1 },
        { k: 'ville', l: 'Ville', t: 'text', liste: 1 },
        { k: 'pays', l: 'Pays', t: 'select', filtre: 1, defaut: 'Canada',
          options: [['Canada', 'Canada'], ['France', 'France'], ['Belgique', 'Belgique'],
                    ['Suisse', 'Suisse'], ['Autre', 'Autre']] },
        { k: 'origine', l: 'Provenance', t: 'select', filtre: 1, defaut: 'site',
          options: [['site', 'Site web'], ['google', 'Google'], ['bouche', 'Bouche-à-oreille'],
                    ['facebook', 'Facebook'], ['instagram', 'Instagram'], ['agence', 'Agence'],
                    ['autre', 'Autre']] },
        { k: 'notes', l: 'Notes', t: 'textarea', pleine: 1 }
      ]
    },
    forfaits: {
      label: 'Forfaits', groupe: 'Tarification', singulier: 'forfait', genre: 'm',
      icone: 'M9 3v14l-6 3V6zM9 3l6 3M15 6v14l6-3V3z', tri: 'prix', sens: -1,
      note: 'Prix de référence, en dollars canadiens et par personne. Les saisons et les promotions s’appliquent par-dessus ; le site affiche l’équivalent en euros. Un prix modifié ici est publié aussitôt.',
      champs: [
        { k: 'nom', l: 'Nom', t: 'text', liste: 1, requis: 1, principal: 1 },
        { k: 'type', l: 'Type', t: 'select', liste: 1, filtre: 1, defaut: 'raid',
          options: [['raid', 'Raid motoneige'], ['mix', 'Multi-activités']] },
        { k: 'duree', l: 'Durée', t: 'text', liste: 1 },
        { k: 'km', l: 'Kilomètres', t: 'nombre', liste: 1 },
        { k: 'prix', l: 'Prix en duo (par pers.)', t: 'argent', liste: 1,
          aide: '0 si la formule duo n’est pas proposée.' },
        { k: 'prixSolo', l: 'Prix en solo (par pers.)', t: 'argent', liste: 1 },
        { k: 'devise', l: 'Devise', t: 'select', defaut: 'CAD',
          options: [['CAD', 'Dollar canadien ($)'], ['EUR', 'Euro (€)']] },
        { k: 'capacite', l: 'Capacité maximale', t: 'nombre', defaut: 12 },
        { k: 'hebergement', l: 'Hébergement', t: 'text', pleine: 1 },
        { k: 'page', l: 'Page du site', t: 'text', pleine: 1,
          aide: 'Fichier correspondant, ex. raid-escapade.html. C’est ce lien qui permet la publication des tarifs.' },
        { k: 'actif', l: 'Proposé à la vente', t: 'case', liste: 1, defaut: true }
      ]
    },
    saisons: {
      label: 'Saisons', groupe: 'Tarification', singulier: 'saison', genre: 'f',
      icone: 'M12 2v20M4.9 4.9l14.2 14.2M2 12h20M4.9 19.1L19.1 4.9', tri: 'debut',
      note: 'Une saison ajuste le prix de référence selon la date de DÉPART, chaque année. Si deux saisons se chevauchent, la plus courte l’emporte (les Fêtes passent devant la haute saison qui les contient).',
      champs: [
        { k: 'nom', l: 'Nom', t: 'text', liste: 1, requis: 1, principal: 1 },
        { k: 'debut', l: 'Du (jj/mm)', t: 'jourmois', liste: 1, requis: 1 },
        { k: 'fin', l: 'Au (jj/mm)', t: 'jourmois', liste: 1, requis: 1,
          aide: 'Une période peut passer le 1er janvier : du 20/12 au 03/01.' },
        { k: 'ajustement', l: 'Ajustement (%)', t: 'nombre', liste: 1, requis: 1, pas: '0.5',
          aide: '15 pour +15 %, −10 pour une remise de 10 %.' },
        { k: 'forfaits', l: 'Forfaits concernés', t: 'refs', vers: 'forfaits', liste: 1, pleine: 1,
          aide: 'Aucun coché = tous les forfaits.' },
        { k: 'actif', l: 'Active', t: 'case', liste: 1, defaut: true }
      ]
    },
    promotions: {
      label: 'Promotions', groupe: 'Tarification', singulier: 'promotion', genre: 'f',
      icone: 'M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L2 12V2h10l8.6 8.6a2 2 0 010 2.8zM7 7h.01',
      tri: 'reserverAu', sens: -1,
      note: 'Les promotions ne se cumulent pas : le client obtient la plus avantageuse. Une promotion terminée disparaît du site toute seule.',
      champs: [
        { k: 'nom', l: 'Nom interne', t: 'text', liste: 1, requis: 1, principal: 1 },
        { k: 'libelle', l: 'Texte affiché sur le site', t: 'text',
          aide: 'Ex. « Réservez tôt ». Vide = le nom interne.' },
        { k: 'type', l: 'Type de remise', t: 'select', liste: 1, requis: 1, defaut: 'pct',
          options: [['pct', 'Pourcentage'], ['montant', 'Montant par personne ($ CA)']] },
        { k: 'valeur', l: 'Remise', t: 'nombre', liste: 1, requis: 1, pas: '0.5',
          aide: '10 = 10 % ou 10 $ selon le type.' },
        { k: 'formule', l: 'Formule', t: 'select', liste: 1, defaut: 'toutes',
          options: [['toutes', 'Duo et solo'], ['duo', 'Duo seulement'], ['solo', 'Solo seulement']] },
        { k: 'reserverDu', l: 'Réservation à partir du', t: 'date' },
        { k: 'reserverAu', l: 'Réservation jusqu’au', t: 'date', liste: 1,
          aide: 'Vide = sans fin.' },
        { k: 'departDu', l: 'Départs à partir du', t: 'date' },
        { k: 'departAu', l: 'Départs jusqu’au', t: 'date' },
        { k: 'forfaits', l: 'Forfaits concernés', t: 'refs', vers: 'forfaits', liste: 1, pleine: 1,
          aide: 'Aucun coché = tous les forfaits.' },
        { k: 'actif', l: 'Active', t: 'case', liste: 1, defaut: true }
      ]
    },
    options: {
      label: 'Options payantes', groupe: 'Tarification', singulier: 'option', genre: 'f',
      icone: 'M12 5v14M5 12h14', tri: 'nom',
      note: 'Les options s’ajoutent au prix du séjour, sans saison ni promotion. Prix en dollars canadiens.',
      champs: [
        { k: 'nom', l: 'Nom', t: 'text', liste: 1, requis: 1, principal: 1 },
        { k: 'prix', l: 'Prix ($ CA)', t: 'argent', liste: 1, requis: 1 },
        { k: 'unite', l: 'Compté', t: 'select', liste: 1, requis: 1, defaut: 'personne',
          options: [['personne', 'par personne'], ['machine', 'par motoneige'], ['reservation', 'par réservation']] },
        { k: 'description', l: 'Description (affichée sur le site)', t: 'textarea', pleine: 1 },
        { k: 'forfaits', l: 'Forfaits concernés', t: 'refs', vers: 'forfaits', liste: 1, pleine: 1,
          aide: 'Aucun coché = tous les forfaits.' },
        { k: 'actif', l: 'Proposée', t: 'case', liste: 1, defaut: true }
      ]
    },
    commandes: {
      label: 'Commandes', groupe: 'Boutique', singulier: 'commande', genre: 'f',
      icone: 'M6 2L3 6v14h18V6l-3-4zM3 6h18M16 10a4 4 0 01-8 0', tri: 'created_at', sens: -1,
      champs: [
        { k: 'client_id', l: 'Client', t: 'ref', vers: 'clients', liste: 1 },
        { k: 'article', l: 'Article', t: 'text', liste: 1, requis: 1, principal: 1 },
        { k: 'variante', l: 'Couleur / taille', t: 'text', liste: 1 },
        { k: 'qte', l: 'Quantité', t: 'nombre', liste: 1, defaut: 1 },
        { k: 'total', l: 'Total', t: 'argent', liste: 1 },
        { k: 'devise', l: 'Devise', t: 'select', defaut: 'CAD',
          options: [['CAD', 'Dollar canadien ($)'], ['EUR', 'Euro (€)']] },
        { k: 'statut', l: 'Statut', t: 'select', liste: 1, filtre: 1, defaut: 'paiement_attente',
          options: [['paiement_attente', 'Paiement à organiser'], ['payee', 'Payée'],
                    ['preparee', 'Préparée'], ['remise', 'Remise sur place'],
                    ['expediee', 'Expédiée'], ['annulee', 'Annulée']] },
        { k: 'notes', l: 'Notes', t: 'textarea', pleine: 1 }
      ]
    },
    stock: {
      label: 'Stock boutique', groupe: 'Boutique', singulier: 'article', genre: 'm',
      icone: 'M20 7l-8-4-8 4m16 0v10l-8 4m8-14l-8 4m0 10L4 17V7m8 10V11M4 7l8 4', tri: 'produit',
      champs: [
        { k: 'produit', l: 'Produit', t: 'text', liste: 1, requis: 1, filtre: 1, principal: 1 },
        { k: 'couleur', l: 'Couleur', t: 'select', liste: 1, filtre: 1, defaut: 'Noir',
          options: [['Noir', 'Noir'], ['Blanc', 'Blanc']] },
        { k: 'taille', l: 'Taille', t: 'text', liste: 1 },
        { k: 'prix', l: 'Prix de vente', t: 'argent', liste: 1 },
        { k: 'quantite', l: 'Quantité en stock', t: 'nombre', liste: 1, defaut: 0 },
        { k: 'seuil', l: 'Seuil d’alerte', t: 'nombre', liste: 1, defaut: 3 }
      ]
    },
    compta: {
      label: 'Comptabilité', groupe: 'Gestion', singulier: 'écriture', genre: 'f',
      icone: 'M12 1v22M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6', tri: 'date', sens: -1,
      note: 'Les réservations encaissées et les commandes payées écrivent leur revenu toutes seules : ces lignes-là se modifient à la source.',
      champs: [
        { k: 'date', l: 'Date', t: 'date', liste: 1, requis: 1, defaut: aujourdhui },
        { k: 'type', l: 'Type', t: 'select', liste: 1, filtre: 1, requis: 1, defaut: 'depense',
          options: [['revenu', 'Revenu'], ['depense', 'Dépense']] },
        { k: 'categorie', l: 'Catégorie', t: 'select', liste: 1, filtre: 1, defaut: 'sejour',
          options: [['sejour', 'Séjour / forfait'], ['boutique', 'Boutique'], ['carburant', 'Carburant'],
                    ['entretien', 'Entretien machines'], ['hebergement', 'Hébergement'],
                    ['repas', 'Repas'], ['salaires', 'Salaires'], ['assurance', 'Assurances'],
                    ['materiel', 'Matériel'], ['marketing', 'Marketing'], ['autre', 'Autre']] },
        { k: 'libelle', l: 'Libellé', t: 'text', liste: 1, requis: 1, pleine: 1, principal: 1 },
        { k: 'montantHT', l: 'Montant hors taxes', t: 'argent', liste: 1, requis: 1 },
        { k: 'taxes', l: 'Ajouter TPS et TVQ', t: 'case', defaut: true },
        { k: 'devise', l: 'Devise', t: 'select', defaut: 'CAD',
          options: [['CAD', 'Dollar canadien ($)'], ['EUR', 'Euro (€)']] },
        { k: 'moyen', l: 'Moyen de paiement', t: 'select', defaut: 'virement',
          options: [['virement', 'Virement'], ['carte', 'Carte'], ['especes', 'Espèces'],
                    ['cheque', 'Chèque'], ['autre', 'Autre']] },
        { k: 'piece', l: 'N° de pièce', t: 'text' }
      ]
    },
    employes: {
      label: 'Personnel', groupe: 'Ressources humaines', singulier: 'employé', genre: 'm',
      icone: 'M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8M23 21v-2a4 4 0 00-3-3.87',
      tri: 'nom',
      champs: [
        { k: 'nom', l: 'Nom', t: 'text', liste: 1, requis: 1, principal: 1 },
        { k: 'poste', l: 'Poste', t: 'text', liste: 1 },
        { k: 'contrat', l: 'Contrat', t: 'select', liste: 1, filtre: 1, defaut: 'saisonnier',
          options: [['permanent', 'Permanent'], ['saisonnier', 'Saisonnier'], ['occasionnel', 'Occasionnel']] },
        { k: 'tel', l: 'Téléphone', t: 'tel' },
        { k: 'email', l: 'Courriel', t: 'email', liste: 1 },
        { k: 'taux', l: 'Taux horaire', t: 'argent', liste: 1 },
        { k: 'embauche', l: 'Date d’embauche', t: 'date' },
        { k: 'actif', l: 'En poste', t: 'case', liste: 1, defaut: true },
        { k: 'notes', l: 'Notes', t: 'textarea', pleine: 1 }
      ]
    },
    formations: {
      label: 'Formations', groupe: 'Ressources humaines', singulier: 'formation', genre: 'f',
      icone: 'M22 10L12 5 2 10l10 5 10-5zM6 12v5c3 3 9 3 12 0v-5', tri: 'expire',
      champs: [
        { k: 'employe_id', l: 'Employé', t: 'ref', vers: 'employes', liste: 1, requis: 1 },
        { k: 'intitule', l: 'Formation', t: 'select', liste: 1, filtre: 1, requis: 1, defaut: 'secourisme',
          options: [['secourisme', 'Premiers secours & RCR'], ['glace', 'Lecture de la glace'],
                    ['mecanique', 'Mécanique de dépannage'], ['urgence', 'Communication & urgence'],
                    ['vhr', 'Réglementation VHR'], ['sentiers', 'Reconnaissance des sentiers'],
                    ['scie', 'Scie à chaîne / abattage'], ['autre', 'Autre']] },
        { k: 'organisme', l: 'Organisme', t: 'text', liste: 1 },
        { k: 'obtenue', l: 'Date d’obtention', t: 'date', liste: 1, requis: 1 },
        { k: 'expire', l: 'Date d’expiration', t: 'date', liste: 1, aide: 'Laisser vide si sans limite.' },
        { k: 'notes', l: 'Notes', t: 'textarea', pleine: 1 }
      ]
    },
    heures: {
      label: 'Heures travaillées', groupe: 'Ressources humaines', singulier: 'saisie', genre: 'f',
      icone: 'M12 6v6l4 2M21 12a9 9 0 11-18 0 9 9 0 0118 0', tri: 'date', sens: -1,
      champs: [
        { k: 'date', l: 'Date', t: 'date', liste: 1, requis: 1, defaut: aujourdhui },
        { k: 'employe_id', l: 'Employé', t: 'ref', vers: 'employes', liste: 1, requis: 1 },
        { k: 'heures', l: 'Heures', t: 'nombre', liste: 1, requis: 1, pas: '0.25' },
        { k: 'activite', l: 'Activité', t: 'select', liste: 1, filtre: 1, defaut: 'guidage',
          options: [['guidage', 'Guidage'], ['base', 'Base / préparation'],
                    ['entretien', 'Entretien machines'], ['sentier', 'Ouverture de sentier'],
                    ['admin', 'Administratif'], ['formation', 'Formation'], ['autre', 'Autre']] },
        { k: 'note', l: 'Note', t: 'text', pleine: 1 }
      ]
    },
    machines: {
      label: 'Parc de machines', groupe: 'Matériel', singulier: 'machine', genre: 'f',
      icone: 'M3 17h4l2-4h8l2 4h2M5 17a2 2 0 104 0M15 17a2 2 0 104 0M7 13V7h6l3 6', tri: 'numero',
      champs: [
        { k: 'numero', l: 'N° / immatriculation', t: 'text', liste: 1, requis: 1, principal: 1 },
        { k: 'modele', l: 'Modèle', t: 'text', liste: 1, requis: 1 },
        { k: 'annee', l: 'Année', t: 'nombre', liste: 1 },
        { k: 'heures', l: 'Heures moteur', t: 'nombre', liste: 1 },
        { k: 'dernier', l: 'Dernier entretien', t: 'date', liste: 1 },
        { k: 'prochain', l: 'Prochain entretien', t: 'date', liste: 1 },
        { k: 'statut', l: 'État', t: 'select', liste: 1, filtre: 1, defaut: 'service',
          options: [['service', 'En service'], ['atelier', 'À l’atelier'],
                    ['immobilisee', 'Immobilisée'], ['vendue', 'Vendue']] },
        { k: 'notes', l: 'Notes', t: 'textarea', pleine: 1 }
      ]
    }
  };

  var ORDRE_MENU = ['Exploitation', 'Tarification', 'Site web', 'Boutique', 'Gestion',
                    'Ressources humaines', 'Matériel'];

  // Ecrans qui ne sont pas une collection : ils prennent place dans le menu
  // en tete de leur groupe.
  var VUES = {
    grille: { label: 'Grille tarifaire', groupe: 'Tarification',
              icone: 'M3 3h18v18H3zM3 9h18M3 15h18M9 3v18' },
    stats: { label: 'Statistiques', groupe: 'Site web',
             icone: 'M3 3v18h18M7 14l4-4 3 3 5-6' }
  };

  // Couleur d'etiquette par valeur de statut. Le vert dit « encaissé »,
  // l'orange « en attente », le rouge « perdu » : c'est ce que l'oeil lit
  // avant les mots.
  var TEINTES = {
    devis: 'attention', confirmee: 'info', soldee: 'ok', terminee: 'neutre', annulee: 'mauvais',
    paiement_attente: 'attention', payee: 'ok', preparee: 'info', remise: 'ok', expediee: 'ok',
    revenu: 'ok', depense: 'mauvais',
    service: 'ok', atelier: 'attention', immobilisee: 'mauvais', vendue: 'neutre',
    permanent: 'info', saisonnier: 'neutre', occasionnel: 'neutre'
  };

  /* ------------------------------------------------------------ outils */
  function champs(cle) { return SCHEMA[cle].champs; }
  function champ(cle, k) {
    return champs(cle).filter(function (c) { return c.k === k; })[0];
  }
  function defaut(c) { return typeof c.defaut === 'function' ? c.defaut() : c.defaut; }

  function libelleOption(c, v) {
    var o = (c.options || []).filter(function (x) { return x[0] === v; })[0];
    return o ? o[1] : (v || '—');
  }

  function nomClient(id) {
    var c = (DB.clients || []).filter(function (x) { return x.id === id; })[0];
    if (!c) return null;
    return ((c.prenom || '') + ' ' + (c.nom || '')).trim() || c.email || 'Client';
  }

  function libelleRef(vers, id) {
    if (vers === 'clients') return nomClient(id);
    var r = (DB[vers] || []).filter(function (x) { return x.id === id; })[0];
    if (!r) return null;
    return r.nom || r.numero || r.produit || r.libelle || '—';
  }

  function notifier(message) {
    var n = $('#notification');
    n.textContent = message;
    n.classList.add('on');
    clearTimeout(n._t);
    n._t = setTimeout(function () { n.classList.remove('on'); }, 2600);
  }

  /* -------------------------------------------------------------- API */
  // Mode demonstration : panel ouvert sans serveur (copie GitHub Pages du
  // site, par exemple). Seuls les Statistiques — avec des donnees fictives
  // (assets/js/stats-demo.js) — et la Grille tarifaire sont montrees.
  var DEMO = false;
  // ?integre=1 : affiche dans un cadre de l'ancien back-office (admin/), sans menu
  var INTEGRE = /[?&]integre=1(&|$)/.test(location.search);
  if (INTEGRE) document.documentElement.classList.add('integre');

  function api(methode, route, corps) {
    if (DEMO) {
      var demo = window.CM_STATS_DEMO, morceaux = route.split('/');
      if (demo && methode === 'GET' && morceaux[0] === 'stats') {
        return Promise.resolve(morceaux[1] === 'direct' ? demo.direct() : demo.resume(morceaux[1], morceaux[2]));
      }
      return Promise.reject(new Error('Indisponible en démonstration : lancez le site avec python serve.py.'));
    }
    return window.CM_AUTH.gestion(methode, route, corps);
  }

  function charger() {
    return api('GET', 'tout').then(function (d) {
      DB = d;
      rendre();
    });
  }

  /* ------------------------------------------------------------- menu */
  function icone(d) {
    return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none">' +
      '<path d="' + d + '" stroke="currentColor" stroke-width="1.6" ' +
      'stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }

  function rendreMenu() {
    if (DEMO) {
      $('#menu').innerHTML = '<div class="barre-groupe">Démonstration</div>' +
        ['stats', 'grille'].map(function (k) {
          return '<a href="#/' + k + '" class="' + (vue.cle === k ? 'actif' : '') + '">' +
            icone(VUES[k].icone) + esc(VUES[k].label) + '</a>';
        }).join('');
      return;
    }
    var html = '<a href="#/" class="' + (vue.cle === 'tableau' ? 'actif' : '') + '">' +
      icone('M3 13h8V3H3zM13 21h8V11h-8zM13 3v6h8V3zM3 21h8v-6H3z') + 'Tableau de bord</a>';

    ORDRE_MENU.forEach(function (groupe) {
      var cles = Object.keys(SCHEMA).filter(function (k) { return SCHEMA[k].groupe === groupe; });
      var vues = Object.keys(VUES).filter(function (k) { return VUES[k].groupe === groupe; });
      if (!cles.length && !vues.length) return;
      html += '<div class="barre-groupe">' + esc(groupe) + '</div>';
      vues.forEach(function (k) {
        html += '<a href="#/' + k + '" class="' + (vue.cle === k ? 'actif' : '') + '">' +
          icone(VUES[k].icone) + esc(VUES[k].label) + '</a>';
      });
      cles.forEach(function (k) {
        html += '<a href="#/' + k + '" class="' + (vue.cle === k ? 'actif' : '') + '">' +
          icone(SCHEMA[k].icone) + esc(SCHEMA[k].label) + '</a>';
      });
    });

    html += '<div class="barre-groupe">Configuration</div>' +
      '<a href="#/reglages" class="' + (vue.cle === 'reglages' ? 'actif' : '') + '">' +
      icone('M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 008 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H2a2 2 0 110-4h.09A1.65 1.65 0 004.6 8a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 008 3.68 1.65 1.65 0 009 2.17V2a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0019.4 8v0a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z') +
      'Réglages</a>';

    $('#menu').innerHTML = html;
  }

  /* ------------------------------------------------- rendu : les listes */
  function valeurAffichee(cle, c, ligne) {
    var v = ligne[c.k];
    if (c.t === 'case') {
      return '<span class="etiquette ' + (v ? 'e-ok' : 'e-neutre') + '">' + (v ? 'oui' : 'non') + '</span>';
    }
    if (c.t === 'date') return dateFR(v);
    if (c.t === 'jourmois') return v ? esc(v.slice(3) + '/' + v.slice(0, 2)) : '—';
    if (c.t === 'refs') {
      var ids = v || [];
      if (!ids.length) return '<span class="sous">' + (c.vers === 'forfaits' ? 'Tous' : '—') + '</span>';
      var noms = ids.map(function (i) { return libelleRef(c.vers, i); }).filter(Boolean);
      return noms.length > 2 ? esc(noms.slice(0, 2).join(', ')) + ' <span class="sous en-ligne">+' + (noms.length - 2) + '</span>'
                             : esc(noms.join(', ') || '—');
    }
    if (c.t === 'argent') return argent(v, ligne.devise);
    if (c.t === 'ref') {
      var nom = libelleRef(c.vers, v);
      return nom ? esc(nom) : '<span class="sous">—</span>';
    }
    if (c.t === 'select') {
      return '<span class="etiquette e-' + (TEINTES[v] || 'neutre') + '">' +
        esc(libelleOption(c, v)) + '</span>';
    }
    if (c.t === 'nombre') return v === 0 || v ? esc(v) : '—';
    return v ? esc(v) : '<span class="sous">—</span>';
  }

  function lignesFiltrees(cle) {
    var f = filtres[cle] || {};
    var visibles = champs(cle).filter(function (c) { return c.liste; });
    var lignes = (DB[cle] || []).slice();

    if (f.recherche) {
      var q = f.recherche.toLowerCase();
      lignes = lignes.filter(function (r) {
        return visibles.some(function (c) {
          var v = c.t === 'ref' ? libelleRef(c.vers, r[c.k]) : r[c.k];
          return String(v == null ? '' : v).toLowerCase().indexOf(q) > -1;
        });
      });
    }
    champs(cle).filter(function (c) { return c.filtre; }).forEach(function (c) {
      if (f[c.k]) lignes = lignes.filter(function (r) { return String(r[c.k]) === f[c.k]; });
    });

    var tri = tris[cle] || { k: SCHEMA[cle].tri, sens: SCHEMA[cle].sens || 1 };
    var ch = champ(cle, tri.k);
    lignes.sort(function (a, b) {
      var x = a[tri.k], y = b[tri.k];
      if (ch && ch.t === 'ref') { x = libelleRef(ch.vers, x); y = libelleRef(ch.vers, y); }
      if (ch && (ch.t === 'nombre' || ch.t === 'argent')) { x = nombre(x); y = nombre(y); }
      if (x == null) x = ''; if (y == null) y = '';
      return (x > y ? 1 : x < y ? -1 : 0) * tri.sens;
    });
    return lignes;
  }

  function rendreListe(cle) {
    var mod = SCHEMA[cle];
    var visibles = champs(cle).filter(function (c) { return c.liste; });
    var lignes = lignesFiltrees(cle);
    var f = filtres[cle] || {};
    var tri = tris[cle] || { k: mod.tri, sens: mod.sens || 1 };

    $('#titre').textContent = mod.label;
    $('#actionsEntete').innerHTML =
      '<button class="btn btn-primaire" id="btnNouveau">+ ' +
      (mod.genre === 'f' ? 'Nouvelle ' : 'Nouveau ') + esc(mod.singulier) + '</button>';

    var filtresHTML = '<div class="champ-recherche">' +
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="1.8"/><path d="M20 20l-3.5-3.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' +
      '<input type="search" id="recherche" placeholder="Rechercher…" value="' + esc(f.recherche || '') + '"></div>';
    champs(cle).filter(function (c) { return c.filtre; }).forEach(function (c) {
      var valeurs = c.options ? c.options.slice()
        : uniques(DB[cle], c.k).map(function (v) { return [v, v]; });
      filtresHTML += '<select data-filtre="' + c.k + '"><option value="">' + esc(c.l) + ' : tous</option>' +
        valeurs.map(function (o) {
          return '<option value="' + esc(o[0]) + '"' + (f[c.k] === String(o[0]) ? ' selected' : '') +
            '>' + esc(o[1]) + '</option>';
        }).join('') + '</select>';
    });
    if (Object.keys(f).some(function (k) { return f[k]; })) {
      filtresHTML += '<button class="btn btn-neutre btn-petit" id="btnRaz">Tout afficher</button>';
    }

    var html = '';
    if (mod.note) html += '<p class="message m-info">' + esc(mod.note) + '</p>';
    html += '<div class="carte"><div class="carte-tete">' +
      '<h2>' + lignes.length + ' ' + esc(mod.singulier) + (lignes.length > 1 ? 's' : '') + '</h2>' +
      '<div class="filtres">' + filtresHTML + '</div></div>';

    if (!lignes.length) {
      html += '<p class="vide">' + (DB[cle] && DB[cle].length
        ? 'Aucun résultat pour ce filtre.'
        : 'Rien ici pour l’instant.') + '</p></div>';
      $('#contenu').innerHTML = html;
      brancherListe(cle);
      return;
    }

    html += '<div class="tableau"><table><thead><tr>' +
      visibles.map(function (c) {
        var actif = tri.k === c.k;
        var aligne = (c.t === 'nombre' || c.t === 'argent') ? ' num' : '';
        return '<th class="triable' + aligne + '" data-tri="' + c.k + '">' + esc(c.l) +
          (actif ? ' <span class="fleche">' + (tri.sens > 0 ? '▲' : '▼') + '</span>' : '') + '</th>';
      }).join('') + '<th></th></tr></thead><tbody>' +
      lignes.map(function (r) {
        return '<tr data-id="' + esc(r.id) + '" class="cliquable">' +
          visibles.map(function (c) {
            var aligne = (c.t === 'nombre' || c.t === 'argent') ? ' num' : '';
            return '<td class="' + (c.principal ? 'principal' : '') + aligne + '">' +
              valeurAffichee(cle, c, r) + '</td>';
          }).join('') +
          '<td class="actions"><button class="btn btn-neutre btn-petit" data-modifier="' + esc(r.id) + '">Ouvrir</button></td>' +
          '</tr>';
      }).join('') + '</tbody></table></div></div>';

    $('#contenu').innerHTML = html;
    brancherListe(cle);
  }

  function uniques(lignes, k) {
    var vus = [];
    (lignes || []).forEach(function (r) {
      if (r[k] && vus.indexOf(r[k]) < 0) vus.push(r[k]);
    });
    return vus.sort();
  }

  function brancherListe(cle) {
    var mod = SCHEMA[cle];
    filtres[cle] = filtres[cle] || {};

    var bn = $('#btnNouveau');
    if (bn) bn.onclick = function () { ouvrirTiroir(cle, null); };

    var rec = $('#recherche');
    if (rec) {
      rec.oninput = function () {
        filtres[cle].recherche = rec.value;
        var pos = rec.selectionStart;
        rendreListe(cle);
        var neuf = $('#recherche');
        if (neuf) { neuf.focus(); neuf.setSelectionRange(pos, pos); }
      };
    }
    $$('[data-filtre]').forEach(function (s) {
      s.onchange = function () { filtres[cle][s.dataset.filtre] = s.value; rendreListe(cle); };
    });
    var raz = $('#btnRaz');
    if (raz) raz.onclick = function () { filtres[cle] = {}; rendreListe(cle); };

    $$('th[data-tri]').forEach(function (th) {
      th.onclick = function () {
        var courant = tris[cle] || { k: mod.tri, sens: mod.sens || 1 };
        tris[cle] = courant.k === th.dataset.tri
          ? { k: courant.k, sens: -courant.sens }
          : { k: th.dataset.tri, sens: 1 };
        rendreListe(cle);
      };
    });

    $$('[data-modifier]').forEach(function (b) {
      b.onclick = function (e) { e.stopPropagation(); ouvrirTiroir(cle, b.dataset.modifier); };
    });
    $$('tbody tr[data-id]').forEach(function (tr) {
      tr.onclick = function () {
        if (mod.fiche) location.hash = '#/' + cle + '/' + tr.dataset.id;
        else ouvrirTiroir(cle, tr.dataset.id);
      };
    });
  }

  /* --------------------------------------------- rendu : fiche client */
  function rendreFiche(cle, id) {
    var r = (DB[cle] || []).filter(function (x) { return x.id === id; })[0];
    if (!r) { location.hash = '#/' + cle; return; }

    $('#titre').textContent = nomClient(id) || 'Fiche client';
    $('#actionsEntete').innerHTML =
      '<button class="btn btn-neutre" id="btnRetour">← Tous les clients</button> ' +
      '<button class="btn btn-primaire" id="btnModifier">Modifier</button>';

    var resas = (DB.reservations || []).filter(function (x) { return x.client_id === id; });
    var cmds = (DB.commandes || []).filter(function (x) { return x.client_id === id; });
    var encaisse = somme(resas.filter(function (x) { return x.statut !== 'annulee'; }), 'total');
    var compte = (DB.comptes || []).filter(function (c) { return c.id === r.compte_id; })[0];

    var infos = champs(cle).filter(function (c) { return c.t !== 'textarea'; }).map(function (c) {
      return '<div><div class="fiche-l">' + esc(c.l) + '</div>' +
        '<div class="fiche-v' + (r[c.k] ? '' : ' faible') + '">' + valeurAffichee(cle, c, r) + '</div></div>';
    }).join('');

    var html = '<div class="grille-kpi">' +
      carteKpi('Réservations', resas.length) +
      carteKpi('Commandes', cmds.length) +
      carteKpi('Chiffre engagé', argent(encaisse, DB.reglages.devise)) +
      carteKpi('Compte sur le site', compte ? 'Oui' : 'Non',
               compte ? 'depuis le ' + dateFR(compte.created_at) : 'fiche créée à la main') +
      '</div>';

    html += '<div class="carte"><div class="carte-tete"><h2>Coordonnées</h2></div>' +
      '<div class="carte-corps"><div class="fiche-grille">' + infos + '</div>' +
      (r.notes ? '<div style="margin-top:18px"><div class="fiche-l">Notes</div>' +
        '<div class="fiche-v">' + esc(r.notes) + '</div></div>' : '') +
      '</div></div>';

    html += sousTableau('Réservations', 'reservations', resas,
                        ['ref', 'forfait_id', 'debut', 'pax', 'total', 'statut']);
    html += sousTableau('Commandes boutique', 'commandes', cmds,
                        ['article', 'variante', 'qte', 'total', 'statut']);

    $('#contenu').innerHTML = html;
    $('#btnRetour').onclick = function () { location.hash = '#/' + cle; };
    $('#btnModifier').onclick = function () { ouvrirTiroir(cle, id); };
    $$('[data-ouvrir]').forEach(function (tr) {
      tr.onclick = function () { ouvrirTiroir(tr.dataset.coll, tr.dataset.ouvrir); };
    });
  }

  function sousTableau(titre, cle, lignes, colonnes) {
    var html = '<div class="carte"><div class="carte-tete"><h2>' + esc(titre) + '</h2></div>';
    if (!lignes.length) return html + '<p class="vide">Rien pour le moment.</p></div>';
    var cols = colonnes.map(function (k) { return champ(cle, k); }).filter(Boolean);
    return html + '<div class="tableau"><table><thead><tr>' +
      cols.map(function (c) {
        return '<th' + ((c.t === 'nombre' || c.t === 'argent') ? ' class="num"' : '') + '>' + esc(c.l) + '</th>';
      }).join('') + '</tr></thead><tbody>' +
      lignes.map(function (r) {
        return '<tr class="cliquable" data-ouvrir="' + esc(r.id) + '" data-coll="' + cle + '">' +
          cols.map(function (c) {
            return '<td' + ((c.t === 'nombre' || c.t === 'argent') ? ' class="num"' : '') + '>' +
              valeurAffichee(cle, c, r) + '</td>';
          }).join('') + '</tr>';
      }).join('') + '</tbody></table></div></div>';
  }

  /* -------------------------------------------- rendu : tableau de bord */
  function carteKpi(libelle, valeur, sous, teinte) {
    return '<div class="kpi' + (teinte ? ' kpi-' + teinte : '') + '">' +
      '<div class="kpi-l">' + esc(libelle) + '</div>' +
      '<div class="kpi-v">' + esc(valeur) + '</div>' +
      (sous ? '<div class="kpi-s">' + esc(sous) + '</div>' : '') + '</div>';
  }

  function rendreTableauDeBord() {
    $('#titre').textContent = 'Tableau de bord';
    $('#actionsEntete').innerHTML = '';

    var t = aujourdhui();
    var resas = DB.reservations || [];
    var devis = resas.filter(function (r) { return r.statut === 'devis'; });
    var aVenir = resas.filter(function (r) {
      return r.debut >= t && ['confirmee', 'soldee'].indexOf(r.statut) > -1;
    }).sort(function (a, b) { return a.debut < b.debut ? -1 : 1; });
    var aEncaisser = somme(resas.filter(function (r) {
      return ['devis', 'annulee'].indexOf(r.statut) < 0;
    }), function (r) { return nombre(r.total) - nombre(r.verse); });
    var cmdsAttente = (DB.commandes || []).filter(function (c) { return c.statut === 'paiement_attente'; });

    var revenus = somme((DB.compta || []).filter(function (e) { return e.type === 'revenu'; }), 'montantHT');
    var depenses = somme((DB.compta || []).filter(function (e) { return e.type === 'depense'; }), 'montantHT');

    var html = '<div class="grille-kpi">' +
      carteKpi('Devis à traiter', devis.length, devis.length ? 'en attente de réponse' : 'rien en attente',
               devis.length ? 'attention' : null) +
      carteKpi('Départs à venir', aVenir.length, aVenir.length ? 'prochain le ' + dateFR(aVenir[0].debut) : '—') +
      carteKpi('Reste à encaisser', argent(aEncaisser), 'sur les réservations non annulées',
               aEncaisser > 0 ? 'attention' : null) +
      carteKpi('Paiements boutique', cmdsAttente.length, 'commandes à organiser',
               cmdsAttente.length ? 'attention' : null) +
      carteKpi('Revenus (HT)', argent(revenus), 'toutes écritures confondues') +
      carteKpi('Dépenses (HT)', argent(depenses), 'toutes écritures confondues') +
      carteKpi('Résultat (HT)', argent(revenus - depenses), 'revenus moins dépenses',
               revenus - depenses < 0 ? 'mauvais' : null) +
      carteKpi('Clients', (DB.clients || []).length,
               (DB.comptes || []).filter(function (c) { return c.role !== 'admin'; }).length + ' avec un compte') +
      '</div>';

    // --- alertes : ce qui reclame une action ---
    var alertes = [];
    (DB.stock || []).forEach(function (s) {
      if (nombre(s.quantite) <= nombre(s.seuil)) {
        alertes.push(['stock', 'Stock bas', s.produit + ' ' + (s.couleur || '') + ' ' + (s.taille || '') +
                      ' : ' + s.quantite + ' en stock (seuil ' + s.seuil + ')',
                      nombre(s.quantite) === 0 ? 'mauvais' : 'attention']);
      }
    });
    (DB.formations || []).forEach(function (f) {
      if (!f.expire) return;
      var qui = libelleRef('employes', f.employe_id) || 'Employé';
      var qc = champ('formations', 'intitule');
      if (f.expire < t) {
        alertes.push(['formations', 'Formation expirée',
                      qui + ' — ' + libelleOption(qc, f.intitule) + ' (' + dateFR(f.expire) + ')', 'mauvais']);
      } else if (f.expire <= dansNJours(60)) {
        alertes.push(['formations', 'Formation à renouveler',
                      qui + ' — ' + libelleOption(qc, f.intitule) + ' expire le ' + dateFR(f.expire), 'attention']);
      }
    });
    (DB.machines || []).forEach(function (m) {
      if (m.statut === 'vendue' || !m.prochain) return;
      if (m.prochain < t) {
        alertes.push(['machines', 'Entretien dépassé',
                      m.numero + ' (' + m.modele + ') — prévu le ' + dateFR(m.prochain), 'mauvais']);
      } else if (m.prochain <= dansNJours(14)) {
        alertes.push(['machines', 'Entretien proche',
                      m.numero + ' (' + m.modele + ') — le ' + dateFR(m.prochain), 'attention']);
      }
    });

    html += '<div class="deux-colonnes">';

    html += '<div class="carte"><div class="carte-tete"><h2>Prochains départs</h2></div>';
    if (!aVenir.length) {
      html += '<p class="vide">Aucun départ confirmé à venir.</p>';
    } else {
      html += '<div class="tableau"><table><thead><tr><th>Départ</th><th>Client</th><th>Forfait</th><th class="num">Pers.</th></tr></thead><tbody>' +
        aVenir.slice(0, 8).map(function (r) {
          return '<tr class="cliquable" data-ouvrir="' + esc(r.id) + '" data-coll="reservations">' +
            '<td class="principal">' + dateFR(r.debut) + '</td>' +
            '<td>' + esc(nomClient(r.client_id) || '—') + '</td>' +
            '<td>' + esc(libelleRef('forfaits', r.forfait_id) || r.forfait_nom || '—') + '</td>' +
            '<td class="num">' + esc(r.pax) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    html += '</div>';

    html += '<div class="carte"><div class="carte-tete"><h2>À surveiller</h2>' +
      (alertes.length ? '<span class="etiquette e-attention">' + alertes.length + '</span>' : '') + '</div>';
    if (!alertes.length) {
      html += '<p class="vide">Rien à signaler.</p>';
    } else {
      html += '<div class="tableau"><table><tbody>' +
        alertes.slice(0, 12).map(function (a) {
          return '<tr class="cliquable" data-aller="' + a[0] + '">' +
            '<td style="width:1%"><span class="etiquette e-' + a[3] + '">' + esc(a[1]) + '</span></td>' +
            '<td>' + esc(a[2]) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    html += '</div></div>';

    // --- devis en attente, la liste qui fait gagner de l'argent ---
    html += '<div class="carte"><div class="carte-tete"><h2>Devis à préparer</h2></div>';
    if (!devis.length) {
      html += '<p class="vide">Aucun devis en attente.</p>';
    } else {
      html += '<div class="tableau"><table><thead><tr><th>Référence</th><th>Client</th><th>Forfait</th><th>Départ</th><th class="num">Pers.</th><th>Message</th></tr></thead><tbody>' +
        devis.map(function (r) {
          return '<tr class="cliquable" data-ouvrir="' + esc(r.id) + '" data-coll="reservations">' +
            '<td class="principal">' + esc(r.ref || '—') + '</td>' +
            '<td>' + esc(nomClient(r.client_id) || '—') + '</td>' +
            '<td>' + esc(libelleRef('forfaits', r.forfait_id) || r.forfait_nom || '—') + '</td>' +
            '<td>' + dateFR(r.debut) + '</td><td class="num">' + esc(r.pax) + '</td>' +
            '<td>' + esc(r.message || '—') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    html += '</div>';

    $('#contenu').innerHTML = html;
    $$('[data-ouvrir]').forEach(function (tr) {
      tr.onclick = function () { ouvrirTiroir(tr.dataset.coll, tr.dataset.ouvrir); };
    });
    $$('[data-aller]').forEach(function (tr) {
      tr.onclick = function () { location.hash = '#/' + tr.dataset.aller; };
    });
  }

  /* ---------------------------------------------- taux de change EUR */
  // Le site affiche des euros, l'entreprise compte en dollars : ce taux
  // n'est pas un detail de presentation, c'est lui qui fixe les prix vus
  // par les clients. On releve donc sa date et sa source, et on le dit.
  var TAUX_PERIME_H = 12;

  function ageEnHeures(horodatage) {
    if (!horodatage) return Infinity;
    var t = Date.parse(horodatage);
    return isNaN(t) ? Infinity : (Date.now() - t) / 3600000;
  }

  function carteTaux(r) {
    var age = ageEnHeures(r.tauxEUR_maj);
    var vieux = age > 24;
    var euro = nombre(r.tauxEUR) ? (1 / nombre(r.tauxEUR)) : 0;

    return '<div class="carte"><div class="carte-tete"><h2>Taux de change</h2>' +
      '<button class="btn btn-neutre btn-petit" id="btnTaux">Actualiser maintenant</button></div>' +
      '<div class="carte-corps">' +
      '<p class="message m-erreur" id="tauxErreur" hidden></p>' +
      '<div class="fiche-grille">' +
      '<div><div class="fiche-l">1 euro vaut</div><div class="fiche-v">' +
        esc(nombre(r.tauxEUR).toFixed(4)) + ' $ CAD</div></div>' +
      '<div><div class="fiche-l">1 dollar canadien vaut</div><div class="fiche-v">' +
        esc(euro.toFixed(4)) + ' €</div></div>' +
      '<div><div class="fiche-l">Relevé</div><div class="fiche-v' + (vieux ? '' : '') + '">' +
        (r.tauxEUR_maj ? esc(dateFR(r.tauxEUR_maj) + ' à ' + String(r.tauxEUR_maj).slice(11, 16))
                       : '<span class="etiquette e-attention">jamais</span>') + '</div></div>' +
      '<div><div class="fiche-l">Source</div><div class="fiche-v faible">' +
        esc(r.tauxEUR_source || '—') + '</div></div>' +
      '</div>' +
      (vieux ? '<p class="message m-info" style="margin:16px 0 0">Ce taux date de plus de 24 heures. ' +
               'Actualisez-le : les prix affichés sur le site en dépendent.</p>' : '') +
      '<p style="font-size:.82rem;color:var(--gray-500);margin-top:16px">' +
      'Taux de référence quotidiens, pas des cours de marché à la seconde. ' +
      'Le panel les relève tout seul quand ils datent de plus de ' + TAUX_PERIME_H + ' heures. ' +
      'Actualiser réécrit aussitôt les prix en euros de toutes les pages du site.</p>' +
      '</div></div>';
  }

  function actualiserTaux(silencieux) {
    return api('POST', 'taux', {}).then(function (reglages) {
      DB.reglages = reglages;
      if (!silencieux) {
        notifier('Taux mis à jour : 1 € = ' + nombre(reglages.tauxEUR).toFixed(4) + ' $. ' +
                 ((reglages.pages_mises_a_jour || []).length) + ' page(s) réécrite(s).');
        rendreReglages();
      }
    }, function (err) {
      if (silencieux) return;                       // hors ligne : on garde le taux connu
      var p = $('#tauxErreur');
      if (p) { p.textContent = err.message || 'Relevé impossible.'; p.hidden = false; }
    });
  }

  /* ------------------------------------------------- rendu : reglages */
  function rendreReglages() {
    $('#titre').textContent = 'Réglages';
    $('#actionsEntete').innerHTML = '';
    var r = DB.reglages || {};

    var exclu = false;
    try { exclu = localStorage.getItem('cm_stats_off') === '1'; } catch (e) {}

    $('#contenu').innerHTML =
      carteTaux(r) +
      '<div class="carte"><div class="carte-tete"><h2>Affichage des prix</h2></div>' +
      '<div class="carte-corps"><form id="formMention">' +
      '<p style="font-size:.86rem;color:var(--gray-500);margin-bottom:14px">Cette phrase accompagne tous les prix ' +
      'en euros du site (pages de forfait, listes, estimateur). Vérifiez qu’elle décrit bien votre facturation : ' +
      'au Québec, le prix annoncé doit comprendre tous les frais, sauf la TPS et la TVQ.</p>' +
      '<div class="champ champ-case pleine"><input type="checkbox" id="r_taxesIncluses"' +
        (r.taxesIncluses ? ' checked' : '') + '><label for="r_taxesIncluses">Les prix saisis incluent déjà la TPS et la TVQ</label></div>' +
      '<div class="champ pleine" style="margin-top:12px"><label for="r_prixMention">Texte personnalisé ' +
        '<span class="aide"> — laisser vide pour le texte automatique</span></label>' +
      '<textarea id="r_prixMention" maxlength="400" placeholder="Texte automatique">' + esc(r.prixMention || '') + '</textarea></div>' +
      '<div style="margin-top:16px"><button type="submit" class="btn btn-primaire">Enregistrer et republier</button></div>' +
      '</form></div></div>' +

      '<div class="carte"><div class="carte-tete"><h2>Statistiques</h2></div><div class="carte-corps">' +
      '<p style="font-size:.86rem;color:var(--gray-500);margin-bottom:14px">Les visites faites avec un compte ' +
      'administrateur connecté ne sont jamais comptées. Pour exclure aussi un appareil de l’équipe (téléphone, ' +
      'poste de l’accueil), ouvrez ce panel dessus et cochez la case : elle ne vaut que pour ce navigateur.</p>' +
      '<div class="champ champ-case pleine"><input type="checkbox" id="r_statsExclu"' + (exclu ? ' checked' : '') + '>' +
      '<label for="r_statsExclu">Ne pas compter les visites de ce navigateur</label></div></div></div>' +

      '<div class="carte"><div class="carte-tete"><h2>Taxes et paiements</h2></div>' +
      '<div class="carte-corps"><form id="formReglages"><div class="champs">' +
      '<div class="champ"><label for="r_devise">Devise par défaut</label>' +
      '<select id="r_devise"><option value="CAD"' + (r.devise === 'CAD' ? ' selected' : '') + '>Dollar canadien ($)</option>' +
      '<option value="EUR"' + (r.devise === 'EUR' ? ' selected' : '') + '>Euro (€)</option></select></div>' +
      '<div class="champ"><label for="r_tps">TPS (%)</label>' +
      '<input type="number" step="0.001" id="r_tps" value="' + esc(r.tps) + '"></div>' +
      '<div class="champ"><label for="r_tvq">TVQ (%)</label>' +
      '<input type="number" step="0.001" id="r_tvq" value="' + esc(r.tvq) + '"></div>' +
      '<div class="champ"><label for="r_acompte">Acompte demandé (%)</label>' +
      '<input type="number" id="r_acompte" value="' + esc(r.acompte) + '"></div>' +
      '<div class="champ"><label for="r_soldeJours">Solde dû (jours avant départ)</label>' +
      '<input type="number" id="r_soldeJours" value="' + esc(r.soldeJours) + '"></div>' +
      '<div class="champ"><label for="r_devisJours">Validité d’un devis (jours)</label>' +
      '<input type="number" id="r_devisJours" value="' + esc(r.devisJours) + '"></div>' +
      '</div><div style="margin-top:20px"><button type="submit" class="btn btn-primaire">Enregistrer</button></div>' +
      '</form></div></div>' +

      '<div class="carte"><div class="carte-tete"><h2>Sauvegarde</h2></div>' +
      '<div class="carte-corps"><p style="font-size:.86rem;color:var(--gray-500);margin-bottom:16px">' +
      'Les données vivent sur le serveur, dans <b>data/donnees.json</b>, et sont partagées ' +
      'par tous les navigateurs qui s’y connectent. Cet export est une copie de sécurité ' +
      'à conserver hors de la machine.</p>' +
      '<button class="btn btn-neutre" id="btnExport">Exporter tout (JSON)</button></div></div>' +

      '<div class="carte"><div class="carte-tete"><h2>Accès</h2></div>' +
      '<div class="carte-corps"><p style="font-size:.86rem;color:var(--gray-500)">' +
      'Ce panel n’a pas de mot de passe à lui : il suit le compte avec lequel vous êtes ' +
      'connecté sur le site. Pour donner l’accès à quelqu’un, créez-lui un compte depuis ' +
      'la page Mon compte, puis lancez sur la machine du serveur :<br>' +
      '<code style="display:inline-block;margin-top:8px;background:var(--cream-200);padding:5px 9px;border-radius:4px">' +
      'python comptes.py admin son.courriel@exemple.com</code></p></div></div>';

    $('#formReglages').onsubmit = function (e) {
      e.preventDefault();
      api('PUT', 'reglages', {
        devise: $('#r_devise').value,
        tps: nombre($('#r_tps').value),
        tvq: nombre($('#r_tvq').value),
        acompte: nombre($('#r_acompte').value),
        soldeJours: nombre($('#r_soldeJours').value),
        devisJours: nombre($('#r_devisJours').value)
      }).then(function (reg) {
        DB.reglages = reg;
        notifier('Réglages enregistrés.');
      }, function (err) { notifier(err.message); });
    };

    $('#formMention').onsubmit = function (e) {
      e.preventDefault();
      api('PUT', 'reglages', {
        taxesIncluses: $('#r_taxesIncluses').checked,
        prixMention: $('#r_prixMention').value.trim()
      }).then(function (reg) {
        DB.reglages = reg;
        notifier('Mention enregistrée. ' + ((reg.pages_mises_a_jour || []).length) + ' page(s) réécrite(s).');
      }, function (err) { notifier(err.message); });
    };

    $('#r_statsExclu').onchange = function () {
      try {
        if (this.checked) localStorage.setItem('cm_stats_off', '1');
        else localStorage.removeItem('cm_stats_off');
      } catch (err) {}
      notifier(this.checked ? 'Ce navigateur n’est plus compté.' : 'Ce navigateur est de nouveau compté.');
    };

    $('#btnTaux').onclick = function () {
      $('#btnTaux').disabled = true;
      actualiserTaux(false).then(function () {
        var b = $('#btnTaux');
        if (b) b.disabled = false;
      });
    };

    $('#btnExport').onclick = function () {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(DB, null, 1)], { type: 'application/json' }));
      a.download = 'canada-motoneige-' + aujourdhui() + '.json';
      a.click();
      URL.revokeObjectURL(a.href);
    };
  }

  /* ----------------------------------------------------- statistiques */
  // Les chiffres viennent de stats.py (GET /api/gestion/stats/<du>/<au>).
  // Couleurs : bleu = la periode etudiee, gris = la periode precedente ;
  // trois teintes fixes pour les appareils ; une rampe bleue pour les
  // intensites. Palette verifiee (daltonisme, contraste) : voir gestion.css.
  var COUL = { serie: '#257de0', avant: '#a3acb5', grille: '#e7e7e7',
               cat: ['#257de0', '#f47230', '#00b894'],
               rampe: ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'],
               entonnoir: ['#1757ac', '#2370cd', '#519ced', '#84b9f3'] };
  var JOURS_SEMAINE = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
  var MOIS_COURTS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  var METRIQUES = {
    visiteurs: 'Visiteurs', visites: 'Visites', pagesVues: 'Pages vues', conversions: 'Visites avec contact'
  };
  var statsEtat = { periode: '30j', du: null, au: null, metrique: 'visiteurs', tableau: false,
                    donnees: null, minuterie: null };

  function nbr(n) {
    return String(Math.round(nombre(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }
  function compact(n) {
    return n >= 10000 ? String(Math.round(n / 1000)) + ' k' : nbr(n);
  }
  function pct(n) { return String(Math.round(nombre(n) * 10) / 10).replace('.', ',') + ' %'; }
  function duree(s) {
    s = Math.round(nombre(s));
    if (s < 60) return s + ' s';
    return Math.floor(s / 60) + ' min ' + ('0' + (s % 60)).slice(-2) + ' s';
  }
  function decaler(iso, jours) {
    var p = iso.split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2]) + jours * 86400000).toISOString().slice(0, 10);
  }
  function libellePoint(cle, pas) {
    if (pas === 'heure') return cle + ' h';
    if (pas === 'mois') return MOIS_COURTS[parseInt(cle.slice(5, 7), 10) - 1] + ' ' + cle.slice(2, 4);
    return cle.slice(8, 10) + '/' + cle.slice(5, 7);
  }
  // Le nom d'une page tel qu'un humain le dit, jamais son fichier.
  var NOMS_PAGES = {
    'index': 'Accueil', 'forfaits': 'Forfaits', 'compte': 'Mon compte', 'contact': 'Contact',
    'faq': 'Questions fréquentes', 'avis': 'Avis clients', 'notre-equipe': 'Notre équipe',
    'equipement': 'Équipement', 'services': 'Services', 'pourquoi-nous': 'Pourquoi nous',
    'boutique': 'Boutique', 'boutique-tshirt': 'Boutique · T-shirt', 'boutique-pull': 'Boutique · Pull',
    'boutique-bonnet': 'Boutique · Bonnet', 'boutique-chaussettes': 'Boutique · Chaussettes',
    'boutique-cache-cou': 'Boutique · Cache-cou', 'conditions-generales': 'Conditions générales',
    'politique-confidentialite': 'Politique de confidentialité', '404': 'Page introuvable'
  };
  function nomPage(p) {
    var fichier = String(p || '').split('/').pop() || 'index.html';
    var f = (DB.forfaits || []).filter(function (x) { return x.page === fichier; })[0];
    if (f && f.nom) return f.nom;
    var cle = fichier.replace(/\.html?$/i, '');
    if (NOMS_PAGES[cle]) return NOMS_PAGES[cle];
    // page inconnue : « ma-nouvelle-page.html » devient « Ma nouvelle page »
    var lisible = cle.replace(/[-_]+/g, ' ').trim();
    return lisible ? lisible.charAt(0).toUpperCase() + lisible.slice(1) : 'Accueil';
  }

  function bornesPeriode() {
    var auj = aujourdhui();
    var jours = { jour: 1, '7j': 7, '30j': 30, '90j': 90, '12m': 365 }[statsEtat.periode];
    if (jours) { statsEtat.du = decaler(auj, 1 - jours); statsEtat.au = auj; }
    if (!statsEtat.du) { statsEtat.du = decaler(auj, -29); statsEtat.au = auj; }
  }

  function variation(cur, avant, hausseBonne) {
    cur = nombre(cur); avant = nombre(avant);
    if (!avant && !cur) return '';
    if (!avant) return '<span class="delta">nouveau</span>';
    var v = (cur - avant) / avant * 100;
    if (Math.abs(v) < 0.5) return '<span class="delta">stable</span>';
    var bon = (v > 0) === hausseBonne;
    return '<span class="delta ' + (bon ? 'delta-bon' : 'delta-mauvais') + '">' +
      (v > 0 ? '▲ +' : '▼ ') + pct(v) + '</span>';
  }

  function tuile(cle, libelle, valeur, delta, sous, cliquable) {
    return '<' + (cliquable ? 'button type="button" data-metrique="' + cle + '" aria-pressed="' +
      (statsEtat.metrique === cle) + '"' : 'div') + ' class="kpi kpi-stat' + (cliquable ? ' kpi-cliquable' : '') +
      (statsEtat.metrique === cle ? ' kpi-actif' : '') + '">' +
      '<div class="kpi-l">' + esc(libelle) + '</div><div class="kpi-v">' + valeur + '</div>' +
      '<div class="kpi-s">' + (delta || '') + (sous ? ' ' + esc(sous) : '') + '</div>' +
      '</' + (cliquable ? 'button' : 'div') + '>';
  }

  // Graduations « rondes » : 0, 5, 10, 15... jamais 0, 7, 14.
  function graduations(max) {
    if (max <= 0) return [0, 1];
    var brut = max / 4, puissance = Math.pow(10, Math.floor(Math.log10(brut)));
    var pas = [1, 2, 2.5, 5, 10].map(function (m) { return m * puissance; })
      .filter(function (p) { return p >= brut; })[0];
    if (pas < 1) pas = 1;
    var t = [];
    for (var v = 0; v <= max + pas * 0.001; v += pas) t.push(v);
    if (t[t.length - 1] < max) t.push(t[t.length - 1] + pas);
    return t;
  }

  function courbe(d) {
    var zone = $('#courbe');
    if (!zone) return;
    var cle = statsEtat.metrique;
    var pts = d.serie.map(function (p) { return p[cle]; });
    var avant = d.serieAvant.map(function (p) { return p[cle]; });
    var W = Math.max(320, zone.clientWidth), H = 250, g = 48, dr = 16, h = 14, b = 30;
    var max = Math.max.apply(null, pts.concat(avant).concat([0]));
    var ticks = graduations(max), top = ticks[ticks.length - 1] || 1;
    var n = pts.length;
    var x = function (i) { return g + (n > 1 ? i * (W - g - dr) / (n - 1) : (W - g - dr) / 2); };
    var y = function (v) { return h + (H - h - b) * (1 - v / top); };
    var trace = function (serie) {
      return serie.map(function (v, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1); }).join(' ');
    };
    var svg = '<svg width="' + W + '" height="' + H + '" role="img" aria-label="' +
      esc(METRIQUES[cle] + ' par ' + d.pas + ', du ' + dateFR(d.du) + ' au ' + dateFR(d.au)) + '">';
    ticks.forEach(function (t) {
      svg += '<line x1="' + g + '" x2="' + (W - dr) + '" y1="' + y(t) + '" y2="' + y(t) + '" stroke="' + COUL.grille + '" stroke-width="1"/>' +
        '<text x="' + (g - 8) + '" y="' + (y(t) + 4) + '" text-anchor="end" class="axe">' + compact(t) + '</text>';
    });
    var etiquettes = Math.min(n, W < 600 ? 4 : 7);
    for (var k = 0; k < etiquettes; k++) {
      var i = n > 1 ? Math.round(k * (n - 1) / Math.max(1, etiquettes - 1)) : 0;
      svg += '<text x="' + x(i) + '" y="' + (H - 8) + '" text-anchor="middle" class="axe">' +
        esc(libellePoint(d.serie[i].cle, d.pas)) + '</text>';
    }
    if (n > 1) {
      svg += '<path d="' + trace(avant) + '" fill="none" stroke="' + COUL.avant + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
      svg += '<path d="' + trace(pts) + ' L' + x(n - 1) + ' ' + y(0) + ' L' + x(0) + ' ' + y(0) + ' Z" fill="' + COUL.serie + '" fill-opacity="0.10"/>';
      svg += '<path d="' + trace(pts) + '" fill="none" stroke="' + COUL.serie + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
    } else {
      svg += '<circle cx="' + x(0) + '" cy="' + y(pts[0]) + '" r="5" fill="' + COUL.serie + '" stroke="#fff" stroke-width="2"/>';
    }
    // repere de survol
    svg += '<g id="survol" style="display:none"><line id="survolLigne" y1="' + h + '" y2="' + (H - b) + '" stroke="#9aa3ab" stroke-width="1"/>' +
      '<circle id="survolAvant" r="4" fill="' + COUL.avant + '" stroke="#fff" stroke-width="2"/>' +
      '<circle id="survolPoint" r="5" fill="' + COUL.serie + '" stroke="#fff" stroke-width="2"/></g>' +
      '<rect id="survolZone" x="' + g + '" y="' + h + '" width="' + (W - g - dr) + '" height="' + (H - h - b) + '" fill="transparent"/></svg>';
    zone.innerHTML = svg + '<div class="bulle" id="bulle" hidden></div>';

    var zoneSurvol = $('#survolZone'), bulle = $('#bulle');
    function montrer(ev) {
      var r = zoneSurvol.getBoundingClientRect();
      var px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
      var i = n > 1 ? Math.max(0, Math.min(n - 1, Math.round(px / r.width * (n - 1)))) : 0;
      $('#survol').style.display = '';
      $('#survolLigne').setAttribute('x1', x(i)); $('#survolLigne').setAttribute('x2', x(i));
      $('#survolPoint').setAttribute('cx', x(i)); $('#survolPoint').setAttribute('cy', y(pts[i]));
      $('#survolAvant').setAttribute('cx', x(i)); $('#survolAvant').setAttribute('cy', y(avant[i] || 0));
      var a = d.serieAvant[i];
      bulle.innerHTML = '<b>' + esc(libellePoint(d.serie[i].cle, d.pas)) + '</b>' +
        '<div><span class="pastille" style="background:' + COUL.serie + '"></span>' + esc(METRIQUES[cle]) + ' : <b>' + nbr(pts[i]) + '</b></div>' +
        (a ? '<div class="sous"><span class="pastille" style="background:' + COUL.avant + '"></span>' +
          esc(libellePoint(a.cle, d.pas)) + ' : ' + nbr(avant[i]) + '</div>' : '');
      bulle.hidden = false;
      var bx = x(i) + 14;
      if (bx + 190 > W) bx = x(i) - 204;
      bulle.style.left = bx + 'px';
      bulle.style.top = Math.max(0, y(pts[i]) - 30) + 'px';
    }
    function cacher() { $('#survol').style.display = 'none'; bulle.hidden = true; }
    zoneSurvol.addEventListener('mousemove', montrer);
    zoneSurvol.addEventListener('touchstart', montrer, { passive: true });
    zoneSurvol.addEventListener('mouseleave', cacher);
  }

  // Liste a barres : une ligne par element, la barre dit la part, le nombre
  // est toujours ecrit (jamais la couleur seule).
  function barres(titre, lignes, opts) {
    opts = opts || {};
    var cle = opts.valeur || 'visites';
    var max = Math.max.apply(null, lignes.map(function (l) { return nombre(l[cle]); }).concat([1]));
    var total = lignes.reduce(function (s, l) { return s + nombre(l[cle]); }, 0);
    var html = '<div class="carte"><div class="carte-tete"><h2>' + esc(titre) + '</h2>' +
      (opts.colonne ? '<span class="sous en-ligne">' + esc(opts.colonne) + '</span>' : '') + '</div>';
    if (!lignes.length || !total) return html + '<p class="vide">Pas encore de données.</p></div>';
    return html + '<div class="barres">' + lignes.slice(0, opts.limite || 10).map(function (l) {
      var v = nombre(l[cle]);
      var nom = opts.nom ? opts.nom(l) : l.nom;
      return '<div class="barre-l" title="' + esc(nom + ' : ' + nbr(v) + ' (' + pct(100 * v / total) + ')') + '">' +
        '<div class="barre-texte"><span>' + esc(nom) + '</span><b>' + nbr(v) +
        '<small>' + pct(100 * v / total) + '</small></b></div>' +
        '<div class="barre-piste"><div class="barre-val" style="width:' + (100 * v / max).toFixed(1) + '%"></div></div></div>';
    }).join('') + '</div></div>';
  }

  function segmente(titre, lignes) {
    var total = lignes.reduce(function (s, l) { return s + l.visites; }, 0);
    var html = '<div class="carte"><div class="carte-tete"><h2>' + esc(titre) + '</h2></div><div class="carte-corps">';
    if (!total) return html + '<p class="vide">Pas encore de données.</p></div></div>';
    var parts = lignes.slice(0, 3);
    html += '<div class="segmente" role="img" aria-label="' + esc(parts.map(function (l) {
      return l.nom + ' ' + pct(100 * l.visites / total); }).join(', ')) + '">' +
      parts.map(function (l, i) {
        var p = 100 * l.visites / total;
        return '<div style="flex:' + l.visites + ';background:' + COUL.cat[i] + '" title="' +
          esc(l.nom + ' : ' + nbr(l.visites) + ' visites (' + pct(p) + ')') + '">' +
          (p >= 12 ? '<span>' + pct(p) + '</span>' : '') + '</div>';
      }).join('') + '</div><ul class="legende">' +
      parts.map(function (l, i) {
        return '<li><span class="pastille" style="background:' + COUL.cat[i] + '"></span>' + esc(l.nom) +
          ' <b>' + nbr(l.visites) + '</b> <span class="sous en-ligne">' + pct(100 * l.visites / total) + '</span></li>';
      }).join('') + '</ul></div></div>';
    return html;
  }

  function entonnoir(etapes) {
    var premier = etapes[0] ? etapes[0].visites : 0;
    var html = '<div class="carte"><div class="carte-tete"><h2>Parcours vers la demande de devis</h2></div><div class="carte-corps">';
    if (!premier) return html + '<p class="vide">Pas encore de données.</p></div></div>';
    html += etapes.map(function (e, i) {
      var p = 100 * e.visites / premier;
      return '<div class="etape"><div class="barre-texte"><span>' + esc(e.etape) + '</span><b>' + nbr(e.visites) +
        '<small>' + (i ? pct(e.depuisPrecedente || 0) + ' de l’étape précédente' : '') + '</small></b></div>' +
        '<div class="barre-piste etape-piste"><div class="barre-val" style="width:' + Math.max(p, e.visites ? 0.8 : 0).toFixed(1) +
        '%;background:' + COUL.entonnoir[i] + '"></div></div></div>';
    }).join('');
    var final = etapes[etapes.length - 1];
    html += '<p class="note-bas">' + pct(100 * final.visites / premier) + ' des visites aboutissent à une demande de devis.</p>';
    return html + '</div></div>';
  }

  function carteHeures(grille) {
    var max = 0;
    grille.forEach(function (l) { l.forEach(function (v) { if (v > max) max = v; }); });
    var html = '<div class="carte"><div class="carte-tete"><h2>Jours et heures des visites</h2>' +
      '<span class="sous en-ligne">heure du serveur</span></div><div class="carte-corps">';
    if (!max) return html + '<p class="vide">Pas encore de données.</p></div></div>';
    html += '<div class="chaleur"><div></div>' + Array.apply(null, Array(24)).map(function (_, hr) {
      return '<div class="chaleur-h">' + (hr % 3 === 0 ? hr + 'h' : '') + '</div>';
    }).join('');
    grille.forEach(function (ligne, j) {
      html += '<div class="chaleur-j">' + JOURS_SEMAINE[j].slice(0, 3) + '.</div>' + ligne.map(function (v, hr) {
        var c = v ? COUL.rampe[Math.min(6, Math.floor(v / max * 6.999))] : '#f1f3f5';
        return '<div class="chaleur-c" style="background:' + c + '" title="' +
          esc(JOURS_SEMAINE[j] + ' ' + hr + ' h : ' + v + ' visite' + (v > 1 ? 's' : '')) + '"></div>';
      }).join('');
    });
    html += '</div><div class="chaleur-legende"><span>Moins</span>' + COUL.rampe.map(function (c) {
      return '<i style="background:' + c + '"></i>'; }).join('') + '<span>Plus</span></div>';
    return html + '</div></div>';
  }

  function tableauStats(titre, entetes, lignes, vide) {
    var html = '<div class="carte"><div class="carte-tete"><h2>' + esc(titre) + '</h2></div>';
    if (!lignes.length) return html + '<p class="vide">' + esc(vide || 'Pas encore de données.') + '</p></div>';
    return html + '<div class="tableau"><table><thead><tr>' + entetes.map(function (e) {
      return '<th' + (e[1] ? ' class="num"' : '') + '>' + esc(e[0]) + '</th>';
    }).join('') + '</tr></thead><tbody>' + lignes.map(function (l) {
      return '<tr>' + l.map(function (c, i) {
        return '<td class="' + (entetes[i][1] ? 'num' : (i ? '' : 'principal')) + '">' + c + '</td>';
      }).join('') + '</tr>';
    }).join('') + '</tbody></table></div></div>';
  }

  function rendreDirect() {
    var zone = $('#direct');
    if (!zone) return;
    api('GET', 'stats/direct').then(function (r) {
      if (!$('#direct')) return;
      zone.innerHTML = '<div class="direct-chiffre"><span class="direct-point"></span><b>' + nbr(r.visiteurs) + '</b> ' +
        'visiteur' + (r.visiteurs > 1 ? 's' : '') + ' en ce moment <span class="sous en-ligne">(' + r.minutes +
        ' dernières minutes, mis à jour à ' + esc(r.heure) + ')</span></div>' +
        (r.pages.length ? '<div class="direct-pages">' + r.pages.map(function (p) {
          return '<span>' + esc(nomPage(p.nom)) + ' <b>' + p.visiteurs + '</b></span>';
        }).join('') + '</div>' : '');
    }, function () {});
  }

  function rendreStats() {
    bornesPeriode();
    $('#titre').textContent = 'Statistiques';
    var choix = [['jour', 'Aujourd’hui'], ['7j', '7 jours'], ['30j', '30 jours'], ['90j', '90 jours'], ['12m', '12 mois']];
    $('#actionsEntete').innerHTML = '<div class="periodes" role="group" aria-label="Période">' +
      choix.map(function (c) {
        return '<button type="button" class="btn btn-petit ' + (statsEtat.periode === c[0] ? 'btn-primaire' : 'btn-neutre') +
          '" data-periode="' + c[0] + '">' + c[1] + '</button>';
      }).join('') +
      '<input type="date" id="statsDu" value="' + statsEtat.du + '" aria-label="Du">' +
      '<input type="date" id="statsAu" value="' + statsEtat.au + '" max="' + aujourdhui() + '" aria-label="Au">' +
      '<button type="button" class="btn btn-neutre btn-petit" id="statsExport">Exporter (CSV)</button></div>';

    $$('[data-periode]').forEach(function (b) {
      b.onclick = function () { statsEtat.periode = b.dataset.periode; statsEtat.du = null; rendreStats(); };
    });
    var surDates = function () {
      var du = $('#statsDu').value, au = $('#statsAu').value;
      if (!du || !au || du > au) return;
      statsEtat.periode = 'perso'; statsEtat.du = du; statsEtat.au = au; rendreStats();
    };
    $('#statsDu').onchange = surDates;
    $('#statsAu').onchange = surDates;
    $('#statsExport').onclick = exporterStats;

    $('#contenu').innerHTML = '<div class="carte direct" id="direct"></div><p class="vide">Chargement…</p>';
    rendreDirect();
    clearInterval(statsEtat.minuterie);
    statsEtat.minuterie = setInterval(function () {
      if (vue.cle !== 'stats') { clearInterval(statsEtat.minuterie); return; }
      rendreDirect();
    }, 30000);

    api('GET', 'stats/' + statsEtat.du + '/' + statsEtat.au).then(function (d) {
      if (vue.cle !== 'stats') return;
      statsEtat.donnees = d;
      dessinerStats(d);
    }, function (err) {
      $('#contenu').innerHTML = '<p class="message m-erreur">' + esc(err.message) + '</p>';
    });
  }

  function dessinerStats(d) {
    var k = d.indicateurs, a = d.indicateursAvant, af = d.affaires || {};
    var html = '';
    if (d.demo) {
      html += '<p class="message m-attention bandeau-demo"><b>Démonstration — données fictives.</b> Ce tableau montre ' +
        'à quoi ressemblent les statistiques du site. Les vraies visites s’affichent ici quand le site tourne avec ' +
        'son serveur (python serve.py, ou un hébergement qui le fait tourner).</p>';
    }
    html += '<div class="carte direct" id="direct"></div>';

    if (!k.visites) {
      html += '<p class="message m-info">Aucune visite enregistrée du ' + dateFR(d.du) + ' au ' + dateFR(d.au) + '. ' +
        'La mesure tourne dès que le site est servi par <b>python serve.py</b> : ouvrez une page du site dans un ' +
        'autre navigateur, sans être connecté en administrateur, et elle apparaîtra ici.</p>';
    }

    html += '<div class="grille-kpi">' +
      tuile('visiteurs', 'Visiteurs', nbr(k.visiteurs), variation(k.visiteurs, a.visiteurs, true), '', true) +
      tuile('visites', 'Visites', nbr(k.visites), variation(k.visites, a.visites, true), '', true) +
      tuile('pagesVues', 'Pages vues', nbr(k.pagesVues), variation(k.pagesVues, a.pagesVues, true), '', true) +
      tuile('conversions', 'Visites avec contact', nbr(k.conversions), variation(k.conversions, a.conversions, true),
            pct(k.tauxConversion) + ' des visites', true) +
      tuile('ppv', 'Pages par visite', String(k.pagesParVisite).replace('.', ','),
            variation(k.pagesParVisite, a.pagesParVisite, true), '', false) +
      tuile('duree', 'Durée moyenne', duree(k.dureeMoyenne), variation(k.dureeMoyenne, a.dureeMoyenne, true), '', false) +
      tuile('rebond', 'Taux de rebond', pct(k.rebond), variation(k.rebond, a.rebond, false), 'une seule page vue', false) +
      tuile('demandes', 'Demandes de devis', nbr(af.demandes || 0), '',
            af.demandes ? argent(af.valeurDemandes, 'CAD') + ' estimés' : 'sur la période', false) +
      '</div>';

    html += '<div class="carte"><div class="carte-tete"><h2>' + esc(METRIQUES[statsEtat.metrique]) +
      '</h2><div class="legende-ligne"><span><i style="background:' + COUL.serie + '"></i>du ' + dateFR(d.du) + ' au ' + dateFR(d.au) +
      '</span><span><i style="background:' + COUL.avant + '"></i>période précédente</span>' +
      '<button type="button" class="btn btn-neutre btn-petit" id="basculeTableau">' +
      (statsEtat.tableau ? 'Voir la courbe' : 'Voir le tableau') + '</button></div></div>' +
      '<div class="carte-corps">' + (statsEtat.tableau ? tableauSerie(d) : '<div class="courbe" id="courbe"></div>') + '</div></div>';

    html += '<div class="deux-colonnes">' +
      barres('Canaux d’acquisition', d.canaux) +
      barres('Sources', d.sources) + '</div>';

    html += tableauStats('Pages les plus vues',
      [['Page'], ['Vues', 1], ['Visiteurs', 1], ['Temps moyen', 1], ['Lecture', 1], ['Entrées', 1], ['Sorties', 1]],
      d.pages.slice(0, 20).map(function (p) {
        return [esc(nomPage(p.page)), nbr(p.vues), nbr(p.visiteurs),
                p.duree ? duree(p.duree) : '—', p.duree ? pct(p.scroll) : '—', nbr(p.entrees), nbr(p.sorties)];
      }));

    html += '<div class="deux-colonnes">' + entonnoir(d.entonnoir) +
      tableauStats('Forfaits : de la visite à la demande',
        [['Forfait'], ['Visiteurs', 1], ['Estimations', 1], ['Clics « Réserver »', 1], ['Demandes', 1], ['Taux', 1]],
        d.forfaits.map(function (f) {
          return [esc(nomPage(f.page)), nbr(f.visiteurs), nbr(f.estimations), nbr(f.clicsReserver), nbr(f.demandes),
                  f.visiteurs ? pct(f.taux) : '—'];
        }), 'Aucun forfait consulté sur la période.') + '</div>';

    html += '<div class="deux-colonnes">' + barres('Pays', d.pays) + segmente('Appareils', d.appareils) + '</div>';
    html += '<div class="deux-colonnes">' + barres('Navigateurs', d.navigateurs, { limite: 6 }) +
      barres('Systèmes', d.systemes, { limite: 6 }) + '</div>';
    html += '<div class="deux-colonnes">' + barres('Langues', d.langues, { limite: 6 }) +
      barres('Sites référents', d.referents) + '</div>';

    html += '<div class="deux-colonnes">' +
      tableauStats('Actions sur le site', [['Action'], ['Total', 1], ['Visites', 1]],
        d.evenements.map(function (e) { return [esc(e.libelle), nbr(e.total), nbr(e.visites)]; }),
        'Aucune action enregistrée.') +
      tableauStats('Liens vers d’autres sites', [['Destination'], ['Clics', 1]],
        d.sorties.map(function (s) { return [esc(s.nom), nbr(s.clics)]; }), 'Aucun lien sortant cliqué.') + '</div>';

    html += '<div class="deux-colonnes">' +
      tableauStats('Campagnes (liens utm_…)', [['Source / campagne'], ['Visites', 1], ['Contacts', 1]],
        d.campagnes.map(function (c) { return [esc(c.nom), nbr(c.visites), nbr(c.conversions)]; }),
        'Aucune visite venue d’un lien de campagne.') +
      tableauStats('Pages d’entrée', [['Page'], ['Visites', 1]],
        d.entrees.map(function (e) { return [esc(nomPage(e.nom)), nbr(e.visites)]; })) + '</div>';

    html += carteHeures(d.heures);

    html += '<p class="note-bas">Mesure sans cookie : aucune adresse IP n’est conservée, un visiteur n’est reconnu ' +
      'que pour la journée (les « visiteurs » sont donc des visiteurs uniques par jour, additionnés). Le pays est ' +
      'déduit du fuseau horaire du navigateur. Les visites de l’équipe connectée et les robots ne sont pas comptés. ' +
      'Les données brutes sont effacées après ' + d.conservationMois + ' mois. Comparaison : du ' +
      dateFR(d.precedente.du) + ' au ' + dateFR(d.precedente.au) + '.</p>';

    $('#contenu').innerHTML = html;
    rendreDirect();
    if (!statsEtat.tableau) courbe(d);

    $$('[data-metrique]').forEach(function (b) {
      b.onclick = function () { statsEtat.metrique = b.dataset.metrique; dessinerStats(d); };
    });
    $('#basculeTableau').onclick = function () { statsEtat.tableau = !statsEtat.tableau; dessinerStats(d); };
  }

  function tableauSerie(d) {
    return '<div class="tableau"><table><thead><tr><th>Période</th><th class="num">Visiteurs</th>' +
      '<th class="num">Visites</th><th class="num">Pages vues</th><th class="num">Visites avec contact</th>' +
      '<th class="num">Visiteurs (période précédente)</th></tr></thead><tbody>' +
      d.serie.map(function (p, i) {
        var a = d.serieAvant[i] || {};
        return '<tr><td>' + esc(libellePoint(p.cle, d.pas)) + '</td><td class="num">' + nbr(p.visiteurs) + '</td>' +
          '<td class="num">' + nbr(p.visites) + '</td><td class="num">' + nbr(p.pagesVues) + '</td>' +
          '<td class="num">' + nbr(p.conversions) + '</td><td class="num">' + nbr(a.visiteurs || 0) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function exporterStats() {
    var d = statsEtat.donnees;
    if (!d) return;
    var cel = function (v) { v = String(v == null ? '' : v); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var lignes = [];
    var bloc = function (titre, entetes, rangs) {
      lignes.push(titre); lignes.push(entetes.map(cel).join(';'));
      rangs.forEach(function (r) { lignes.push(r.map(cel).join(';')); });
      lignes.push('');
    };
    var k = d.indicateurs;
    bloc('Indicateurs du ' + d.du + ' au ' + d.au, ['Indicateur', 'Valeur', 'Période précédente'],
      [['Visiteurs', k.visiteurs, d.indicateursAvant.visiteurs], ['Visites', k.visites, d.indicateursAvant.visites],
       ['Pages vues', k.pagesVues, d.indicateursAvant.pagesVues], ['Pages par visite', k.pagesParVisite, d.indicateursAvant.pagesParVisite],
       ['Durée moyenne (s)', k.dureeMoyenne, d.indicateursAvant.dureeMoyenne], ['Taux de rebond (%)', k.rebond, d.indicateursAvant.rebond],
       ['Visites avec contact', k.conversions, d.indicateursAvant.conversions], ['Taux de conversion (%)', k.tauxConversion, d.indicateursAvant.tauxConversion]]);
    bloc('Évolution', ['Période', 'Visiteurs', 'Visites', 'Pages vues', 'Visites avec contact'],
      d.serie.map(function (p) { return [p.cle, p.visiteurs, p.visites, p.pagesVues, p.conversions]; }));
    bloc('Pages', ['Page', 'Vues', 'Visiteurs', 'Temps moyen (s)', 'Lecture (%)', 'Entrées', 'Sorties'],
      d.pages.map(function (p) { return [nomPage(p.page), p.vues, p.visiteurs, p.duree, p.scroll, p.entrees, p.sorties]; }));
    [['Canaux', d.canaux], ['Sources', d.sources], ['Pays', d.pays], ['Appareils', d.appareils],
     ['Navigateurs', d.navigateurs], ['Systèmes', d.systemes], ['Langues', d.langues], ['Campagnes', d.campagnes]]
      .forEach(function (x) {
        bloc(x[0], ['Nom', 'Visites', 'Visiteurs', 'Visites avec contact'],
          x[1].map(function (l) { return [l.nom, l.visites, l.visiteurs, l.conversions]; }));
      });
    bloc('Forfaits', ['Page', 'Vues', 'Visiteurs', 'Estimations', 'Clics Réserver', 'Demandes', 'Taux (%)'],
      d.forfaits.map(function (f) { return [nomPage(f.page), f.vues, f.visiteurs, f.estimations, f.clicsReserver, f.demandes, f.taux]; }));
    bloc('Actions', ['Action', 'Total', 'Visites'], d.evenements.map(function (e) { return [e.libelle, e.total, e.visites]; }));

    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + lignes.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = 'statistiques-' + d.du + '-au-' + d.au + '.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  var redimension = null;
  window.addEventListener('resize', function () {
    clearTimeout(redimension);
    redimension = setTimeout(function () {
      if (vue.cle === 'stats' && statsEtat.donnees && !statsEtat.tableau) courbe(statsEtat.donnees);
    }, 150);
  });

  /* ------------------------------------------------- grille tarifaire */
  // Ce que le site affiche, calcule par le meme moteur que le site
  // (assets/js/tarifs.js) a partir du fichier publie : si un prix est faux
  // ici, il est faux en ligne, et inversement.
  var T = window.CM_TARIFS;

  function cataloguePublie() {
    return fetch('data/forfaits.json', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('data/forfaits.json introuvable.');
      return r.json();
    });
  }

  function cad(n) { return argent(n, 'CAD'); }

  function rendreGrille() {
    $('#titre').textContent = 'Grille tarifaire';
    $('#actionsEntete').innerHTML = DEMO ? '' :
      '<button class="btn btn-neutre" id="btnRepublier">Republier les pages</button>';
    $('#contenu').innerHTML = '<p class="vide">Chargement…</p>';

    cataloguePublie().then(function (cat) {
      if (vue.cle !== 'grille') return;
      var auj = T.aujourdhui(), taux = (cat.affichage || {}).taux;
      var saisons = cat.saisons || [];

      var html = '<p class="message m-info">Prix par personne. Cette grille est calculée comme sur le site, ' +
        'à partir du fichier publié : ce que vous lisez ici est ce que voient les clients aujourd’hui.</p>';

      html += '<div class="carte"><div class="carte-tete"><h2>Prix affichés aujourd’hui</h2></div>' +
        '<div class="tableau"><table><thead><tr><th>Forfait</th>' +
        '<th class="num">Référence duo</th><th class="num">Référence solo</th>' +
        '<th class="num">« À partir de » ($ CA)</th><th class="num">Sur le site</th><th>Promotion</th>' +
        '</tr></thead><tbody>' +
        (cat.forfaits || []).map(function (f) {
          var ap = T.aPartirDe(cat, f.page, auj);
          var mini = null, formule = null;
          ['duo', 'solo'].forEach(function (x) {
            if (ap[x] && (!mini || ap[x].prix < mini.prix)) { mini = ap[x]; formule = x; }
          });
          var promo = mini && mini.promo ? (cat.promotions || []).filter(function (p) { return p.id === mini.promo; })[0] : null;
          return '<tr><td class="principal">' + esc(f.nom) + '<div class="sous">' + esc(f.page) + '</div></td>' +
            '<td class="num">' + (f.prixDuo ? cad(f.prixDuo) : '—') + '</td>' +
            '<td class="num">' + (f.prixSolo ? cad(f.prixSolo) : '—') + '</td>' +
            '<td class="num">' + (mini ? cad(mini.prix) + (formule === 'solo' ? ' <span class="sous en-ligne">solo</span>' : '') : '—') +
            (mini && mini.avant ? '<div class="sous"><s>' + cad(mini.avant) + '</s></div>' : '') + '</td>' +
            '<td class="num">' + (mini ? esc(T.montant(T.euros(mini.prix, taux))) : '—') +
            (mini ? '<div class="sous">départ le ' + dateFR(mini.depart) + '</div>' : '') + '</td>' +
            '<td>' + (promo ? '<span class="etiquette e-ok">' + esc(promo.libelle || promo.nom) + '</span>' : '<span class="sous">—</span>') + '</td></tr>';
        }).join('') + '</tbody></table></div></div>';

      if (saisons.length) {
        html += '<div class="carte"><div class="carte-tete"><h2>Prix par saison (avant promotion)</h2></div>' +
          '<div class="tableau"><table><thead><tr><th>Forfait</th><th>Formule</th>' +
          saisons.map(function (s) {
            return '<th class="num">' + esc(s.nom) + '<div class="sous">' + T.jourMoisFR(s.debut) + '–' +
              T.jourMoisFR(s.fin) + ' · ' + (s.ajustement > 0 ? '+' : '') + esc(s.ajustement) + ' %</div></th>';
          }).join('') + '</tr></thead><tbody>' +
          (cat.forfaits || []).map(function (f) {
            return ['duo', 'solo'].filter(function (x) { return (x === 'duo' ? f.prixDuo : f.prixSolo) > 0; })
              .map(function (x, i) {
                return '<tr><td class="principal">' + (i ? '' : esc(f.nom)) + '</td><td>' + (x === 'duo' ? 'Duo' : 'Solo') + '</td>' +
                  saisons.map(function (s) {
                    var vise = !(s.forfaits || []).length || s.forfaits.indexOf(f.page) > -1;
                    if (!vise) return '<td class="num sous">—</td>';
                    var base = x === 'duo' ? f.prixDuo : f.prixSolo;
                    return '<td class="num">' + cad(Math.max(0, T.arrondi(base * (100 + Number(s.ajustement)) / 100))) + '</td>';
                  }).join('') + '</tr>';
              }).join('');
          }).join('') + '</tbody></table></div></div>';
      }

      // simulateur : un devis complet, comme le client le verra
      var premiere = (cat.forfaits || [])[0];
      html += '<div class="carte"><div class="carte-tete"><h2>Simuler un devis</h2></div><div class="carte-corps">' +
        '<form class="simulateur" id="simulateur"><div class="champ"><label for="simForfait">Forfait</label>' +
        '<select name="forfait" id="simForfait">' + (cat.forfaits || []).map(function (f) {
          return '<option value="' + esc(f.page) + '">' + esc(f.nom) + '</option>';
        }).join('') + '</select></div><div id="simChamps"></div></form>' +
        '<div class="estimation" id="simResultat"></div></div></div>';

      html += '<p class="note-bas">Mention affichée sous les prix : « ' + esc((cat.affichage || {}).mention || '—') + ' » ' +
        '(modifiable dans Réglages). Publié le ' + dateFR(cat.maj) + '.</p>';

      $('#contenu').innerHTML = html;

      function majSim() {
        var v = T.lireEstimateur($('#simulateur'));
        var sortie = $('#simResultat');
        if (!v.debut) { sortie.innerHTML = '<p class="sous">Choisissez une date de départ.</p>'; return; }
        sortie.innerHTML = T.estimationHTML(cat, T.devis(cat, {
          page: v.page, formule: v.formule, depart: v.debut, pax: v.pax, options: v.options }, auj));
      }
      function champsSim(valeurs) {
        $('#simChamps').innerHTML = T.champsEstimateur(cat, $('#simForfait').value, auj, valeurs);
        majSim();
      }
      if (premiere) champsSim({ debut: auj });
      $('#simForfait').onchange = function () { champsSim(T.lireEstimateur($('#simulateur'))); };
      $('#simulateur').oninput = majSim;
      $('#simulateur').onchange = majSim;
      $('#simulateur').onsubmit = function (e) { e.preventDefault(); };
    }, function (err) {
      $('#contenu').innerHTML = '<p class="message m-erreur">' + esc(err.message) + '</p>';
    });

    if ($('#btnRepublier')) $('#btnRepublier').onclick = function () {
      $('#btnRepublier').disabled = true;
      api('POST', 'publier', {}).then(function (r) {
        notifier((r.pages_mises_a_jour || []).length + ' page(s) réécrite(s).');
        rendreGrille();
      }, function (err) { notifier(err.message); }).then(function () {
        var b = $('#btnRepublier'); if (b) b.disabled = false;
      });
    };
  }

  /* ---------------------------------- reservation : tarif calcule */
  function brancherCalculResa(fiche) {
    var total = $('#f_total');
    if (!total || !T) return;
    var zone = document.createElement('div');
    zone.className = 'champ pleine calcul-resa';
    zone.id = 'calculResa';
    total.closest('.champ').insertAdjacentElement('afterend', zone);

    // pour une demande deja recue, le prix se calcule a la date ou elle a
    // ete faite (une promotion en cours ce jour-la compte encore)
    var jourDemande = fiche && fiche.created_at ? String(fiche.created_at).slice(0, 10) : T.aujourdhui();
    var envoyee = fiche && fiche.estimation;

    cataloguePublie().then(function (cat) {
      function maj() {
        if (!document.body.contains(zone)) return;
        var f = (DB.forfaits || []).filter(function (x) { return x.id === $('#f_forfait_id').value; })[0];
        var debut = $('#f_debut').value;
        var html = envoyee ? '<div class="sous">Estimation montrée au client : <b>' +
          esc(cad(envoyee.total)) + '</b> (≈ ' + esc(T.montant(envoyee.totalEUR)) + ')</div>' : '';
        if (!f || !f.page || !debut) {
          zone.innerHTML = html + '<div class="sous">Choisissez un forfait (avec sa page) et une date pour calculer le tarif.</div>';
          return;
        }
        var d = T.devis(cat, {
          page: f.page, formule: $('#f_formule').value, depart: debut,
          pax: $('#f_pax').value,
          options: $$('#f_options input:checked').map(function (x) { return x.value; })
        }, jourDemande);
        if (d.erreur) { zone.innerHTML = html + '<div class="message m-erreur">' + esc(d.erreur) + '</div>'; return; }
        var detail = [d.pax + ' × ' + cad(d.parPersonne)];
        if (d.saison) detail.push(d.saison + ' (' + (d.ajustement > 0 ? '+' : '') + d.ajustement + ' %)');
        if (d.remise) detail.push('promotion « ' + d.promo + ' » −' + cad(d.remise));
        if (d.totalOptions) detail.push('options ' + cad(d.totalOptions));
        zone.innerHTML = html + '<div class="calcul-ligne"><div><b>Tarif calculé : ' + esc(cad(d.total)) + '</b>' +
          ' <span class="sous en-ligne">≈ ' + esc(T.montant(T.totalEuros(d, (cat.affichage || {}).taux))) + '</span>' +
          '<div class="sous">' + esc(detail.join(' · ')) + '</div></div>' +
          '<button type="button" class="btn btn-neutre btn-petit" id="btnAppliquerTarif">Utiliser ce montant</button></div>';
        $('#btnAppliquerTarif').onclick = function () {
          total.value = d.total;
          var dev = $('#f_devise'); if (dev) dev.value = 'CAD';
          notifier('Montant repris : ' + cad(d.total) + '.');
        };
      }
      ['#f_forfait_id', '#f_debut', '#f_pax', '#f_formule'].forEach(function (s) {
        var e = $(s); if (e) { e.addEventListener('change', maj); e.addEventListener('input', maj); }
      });
      var opts = $('#f_options'); if (opts) opts.addEventListener('change', maj);
      maj();
    }, function () {
      zone.innerHTML = '<div class="sous">Grille tarifaire indisponible (data/forfaits.json).</div>';
    });
  }

  /* ------------------------------------------------------- le tiroir */
  var tiroirCle = null, tiroirId = null;

  function champHTML(cle, c, valeur) {
    var id = 'f_' + c.k;
    var etiquette = '<label for="' + id + '">' + esc(c.l) +
      (c.aide ? '<span class="aide"> — ' + esc(c.aide) + '</span>' : '') + '</label>';
    var classe = 'champ' + (c.pleine ? ' pleine' : '');
    var v = valeur == null ? '' : valeur;

    if (c.t === 'case') {
      return '<div class="champ champ-case' + (c.pleine ? ' pleine' : '') + '">' +
        '<input type="checkbox" id="' + id + '"' + (valeur ? ' checked' : '') + '>' +
        '<label for="' + id + '">' + esc(c.l) + '</label></div>';
    }
    if (c.t === 'lecture') {
      return '<div class="' + classe + '">' + etiquette +
        '<div class="fiche-v' + (v ? '' : ' faible') + '" style="padding:8px 0">' +
        (v ? esc(v) : 'Rien') + '</div></div>';
    }
    if (c.t === 'textarea') {
      return '<div class="' + classe + '">' + etiquette +
        '<textarea id="' + id + '">' + esc(v) + '</textarea></div>';
    }
    if (c.t === 'refs') {
      var coches = valeur || [];
      var choix = (DB[c.vers] || []).map(function (x) {
        return [x.id, libelleRef(c.vers, x.id) || '—'];
      }).sort(function (a, b) { return a[1] > b[1] ? 1 : -1; });
      return '<div class="' + classe + '">' + etiquette +
        '<div class="cases" id="' + id + '">' + (choix.length ? choix.map(function (o) {
          return '<label class="case"><input type="checkbox" value="' + esc(o[0]) + '"' +
            (coches.indexOf(o[0]) > -1 ? ' checked' : '') + '> ' + esc(o[1]) + '</label>';
        }).join('') : '<span class="sous">Aucun pour l’instant.</span>') + '</div></div>';
    }
    if (c.t === 'jourmois') {
      var affiche = /^\d\d-\d\d$/.test(v) ? v.slice(3) + '/' + v.slice(0, 2) : v;
      return '<div class="' + classe + '">' + etiquette + '<input type="text" id="' + id + '"' +
        ' placeholder="jj/mm" pattern="\\d{1,2}[/.-]\\d{1,2}" inputmode="numeric"' +
        (c.requis ? ' required' : '') + ' value="' + esc(affiche) + '"></div>';
    }
    if (c.t === 'select' || c.t === 'ref') {
      var options = c.t === 'ref'
        ? [['', '— aucun —']].concat((DB[c.vers] || []).map(function (x) {
            return [x.id, libelleRef(c.vers, x.id) || '—'];
          }).sort(function (a, b) { return a[1] > b[1] ? 1 : -1; }))
        : c.options;
      return '<div class="' + classe + '">' + etiquette + '<select id="' + id + '"' +
        (c.requis ? ' required' : '') + '>' +
        options.map(function (o) {
          return '<option value="' + esc(o[0]) + '"' + (String(v) === String(o[0]) ? ' selected' : '') +
            '>' + esc(o[1]) + '</option>';
        }).join('') + '</select></div>';
    }

    var type = { date: 'date', email: 'email', tel: 'tel', nombre: 'number', argent: 'number' }[c.t] || 'text';
    var pas = c.pas ? ' step="' + c.pas + '"' : (c.t === 'argent' ? ' step="0.01"' : '');
    return '<div class="' + classe + '">' + etiquette + '<input type="' + type + '" id="' + id + '"' +
      pas + (c.requis ? ' required' : '') + ' value="' + esc(v) + '"></div>';
  }

  function ouvrirTiroir(cle, id) {
    tiroirCle = cle;
    tiroirId = id;
    var mod = SCHEMA[cle];
    var fiche = id ? (DB[cle] || []).filter(function (x) { return x.id === id; })[0] : null;
    if (id && !fiche) return;

    $('#tiroirTitre').textContent = id
      ? 'Modifier : ' + esc(mod.singulier)
      : (mod.genre === 'f' ? 'Nouvelle ' : 'Nouveau ') + mod.singulier;

    $('#tiroirChamps').innerHTML = champs(cle).map(function (c) {
      var v = fiche ? fiche[c.k] : defaut(c);
      return champHTML(cle, c, v);
    }).join('');

    // Une ecriture nee d'une reservation ou d'une commande ne se retouche
    // pas ici : on le dit, et on desactive, plutot que de laisser essayer.
    var liee = fiche && fiche.lien_id;
    $('#tiroirNote').hidden = !liee;
    if (liee) {
      $('#tiroirNote').textContent = 'Cette écriture est générée par une réservation ou une ' +
        'commande. Pour la changer, modifiez la fiche d’origine.';
    }
    $$('#tiroirChamps input, #tiroirChamps select, #tiroirChamps textarea').forEach(function (e) {
      e.disabled = !!liee;
    });

    $('#tiroirErreur').hidden = true;
    $('#tiroirEnregistrer').disabled = !!liee;
    $('#tiroirSupprimer').hidden = !id || !!liee;
    if (cle === 'reservations') brancherCalculResa(fiche);
    $('#voile').hidden = false;
    var premier = $('#tiroirChamps input:not([disabled]), #tiroirChamps select:not([disabled])');
    if (premier) premier.focus();
  }

  function fermerTiroir() {
    $('#voile').hidden = true;
    tiroirCle = tiroirId = null;
  }

  function lireTiroir(cle) {
    var corps = {};
    champs(cle).forEach(function (c) {
      if (c.t === 'lecture') return;
      var e = $('#f_' + c.k);
      if (!e) return;
      if (c.t === 'refs') {
        corps[c.k] = $$('input:checked', e).map(function (x) { return x.value; });
        return;
      }
      corps[c.k] = c.t === 'case' ? e.checked : e.value;
    });
    // Choisir un forfait doit aussi renseigner son nom : c'est lui qui
    // s'affiche cote client, et sur les demandes venues du site.
    if (cle === 'reservations' && corps.forfait_id) {
      var f = (DB.forfaits || []).filter(function (x) { return x.id === corps.forfait_id; })[0];
      if (f) { corps.forfait_nom = f.nom; corps.forfait_page = f.page || ''; }
    }
    return corps;
  }

  function enregistrer(e) {
    e.preventDefault();
    var cle = tiroirCle, id = tiroirId;
    if (!cle) return;
    $('#tiroirErreur').hidden = true;
    $('#tiroirEnregistrer').disabled = true;

    var corps = lireTiroir(cle);
    var envoi = id ? api('PUT', cle + '/' + id, corps) : api('POST', cle, corps);

    envoi.then(function () {
      return charger();
    }).then(function () {
      fermerTiroir();
      notifier(id ? 'Modifications enregistrées.' : 'Fiche créée.');
    }, function (err) {
      $('#tiroirErreur').textContent = err.message || 'Enregistrement impossible.';
      $('#tiroirErreur').hidden = false;
    }).then(function () {
      $('#tiroirEnregistrer').disabled = false;
    });
  }

  function supprimer() {
    var cle = tiroirCle, id = tiroirId;
    if (!cle || !id) return;
    var mod = SCHEMA[cle];
    if (!confirm('Supprimer ' + (mod.genre === 'f' ? 'cette ' : 'ce ') + mod.singulier +
                 ' ? Cette action est définitive.')) return;
    api('DELETE', cle + '/' + id).then(function () {
      return charger();
    }).then(function () {
      fermerTiroir();
      if (vue.id === id) location.hash = '#/' + cle;
      notifier('Fiche supprimée.');
    }, function (err) {
      $('#tiroirErreur').textContent = err.message || 'Suppression impossible.';
      $('#tiroirErreur').hidden = false;
    });
  }

  /* ------------------------------------------------------ navigation */
  function rendre() {
    if (DEMO && vue.cle !== 'stats' && vue.cle !== 'grille') { location.hash = '#/stats'; return; }
    rendreMenu();
    if (vue.cle === 'tableau') return rendreTableauDeBord();
    if (vue.cle === 'reglages') return rendreReglages();
    if (vue.cle === 'grille') return rendreGrille();
    if (vue.cle === 'stats') return rendreStats();
    if (!SCHEMA[vue.cle]) { location.hash = '#/'; return; }
    if (vue.id && SCHEMA[vue.cle].fiche) return rendreFiche(vue.cle, vue.id);
    rendreListe(vue.cle);
  }

  function router() {
    var bouts = (location.hash || '#/').replace(/^#\/?/, '').split('/');
    vue = { cle: bouts[0] || 'tableau', id: bouts[1] || null };
    if (vue.cle === '') vue.cle = 'tableau';
    $('#barre').classList.remove('ouverte');
    if (DB.reglages) rendre();
    window.scrollTo(0, 0);
  }

  /* ------------------------------------------------------- demarrage */
  function portail(titre, texte, bouton) {
    $('#portail').hidden = false;
    $('#appli').hidden = true;
    $('#portailTitre').textContent = titre;
    $('#portailTexte').textContent = texte;
    $('#portailBouton').hidden = !bouton;
    if (INTEGRE) $('#portailBouton').target = '_top';
  }

  function demarrerDemo() {
    DEMO = true;
    $('#compteEntete').innerHTML = '<b>Démonstration</b><br><span style="opacity:.75">données fictives</span>';
    $('#lienDeconnexion').hidden = true;                 // pas de compte : rien a deconnecter
    // les noms des forfaits viennent du fichier publie, comme sur le site
    fetch('data/forfaits.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : { forfaits: [] }; }, function () { return { forfaits: [] }; })
      .then(function (cat) {
        DB = { reglages: { devise: 'CAD' },
               forfaits: (cat.forfaits || []).map(function (f) { return { id: f.page, page: f.page, nom: f.nom }; }) };
        $('#portail').hidden = true;
        $('#appli').hidden = false;
        if (vue.cle !== 'stats' && vue.cle !== 'grille') location.hash = '#/stats';
        else rendre();
      });
  }

  function demarrer(user, profile) {
    if (!window.CM_AUTH.isConfigured) {
      // Pas de serveur : plutot qu'un ecran d'erreur, une demonstration
      // clairement signalee (stats fictives + grille tarifaire publiee).
      if (window.CM_STATS_DEMO) return demarrerDemo();
      return portail('Serveur non démarré',
        'Le panel a besoin du serveur local. Lancez `python serve.py`, puis rechargez cette page.', false);
    }
    if (!user) {
      return portail('Connexion requise',
        'Connectez-vous avec votre compte administrateur sur la page Mon compte.', true);
    }
    if (!profile || profile.role !== 'admin') {
      return portail('Accès réservé',
        'Ce compte n’a pas les droits administrateur.', true);
    }

    $('#compteEntete').innerHTML = esc((profile.prenom || '') + ' ' + (profile.nom || '')) +
      '<br><span style="opacity:.75">' + esc(profile.email) + '</span>';

    charger().then(function () {
      $('#portail').hidden = true;
      $('#appli').hidden = false;
      // Un taux perime fausserait tous les prix du site : on le rafraichit
      // en arriere-plan, sans bloquer l'affichage ni crier si on est hors
      // ligne (la valeur connue reste alors en place).
      if (DB.reglages.tauxEUR_auto !== false && ageEnHeures(DB.reglages.tauxEUR_maj) > TAUX_PERIME_H) {
        actualiserTaux(true).then(function () { if (vue.cle === 'reglages') rendre(); });
      }
    }, function (err) {
      portail('Chargement impossible', err.message || 'Le serveur n’a pas répondu.', false);
    });
  }

  $('#tiroir').addEventListener('submit', enregistrer);
  $('#tiroirAnnuler').addEventListener('click', fermerTiroir);
  $('#tiroirFermer').addEventListener('click', fermerTiroir);
  $('#tiroirSupprimer').addEventListener('click', supprimer);
  $('#voile').addEventListener('mousedown', function (e) {
    if (e.target === $('#voile')) fermerTiroir();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !$('#voile').hidden) fermerTiroir();
  });
  $('#burgerGestion').addEventListener('click', function () {
    $('#barre').classList.toggle('ouverte');
  });
  $('#lienDeconnexion').addEventListener('click', function (e) {
    e.preventDefault();
    window.CM_AUTH.deconnecter().then(function () { location.href = 'compte.html'; });
  });

  window.addEventListener('hashchange', router);
  router();
  window.CM_AUTH.onChange(demarrer);
})();
