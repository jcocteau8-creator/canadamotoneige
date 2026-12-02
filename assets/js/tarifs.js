/* =====================================================================
   Tarifs — moteur de calcul + affichage sur les pages.

   Meme moteur que tarifs.py, ligne pour ligne : memes regles, meme arrondi.
   Les pages ont deja leurs prix ecrits dans le HTML (par le serveur, au
   moment de la publication) ; ce script les recalcule a l'ouverture de la
   page, parce qu'une promotion peut avoir pris fin ou une saison change
   depuis la derniere publication. Si le script ne tourne pas, les prix du
   HTML restent affiches.

   Expose window.CM_TARIFS : le panel de gestion et la page Mon compte
   s'en servent pour chiffrer une demande exactement comme le site.
   ===================================================================== */
(function () {
  'use strict';

  var JOURS_MOIS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  var UNITES = ['personne', 'machine', 'reservation'];
  var PAX_MAX = 20;

  /* ------------------------------------------------------------ outils */
  function arrondi(x) { return Math.floor(Number(x) + 0.5 + 1e-9); }

  function nombre(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }

  function euros(cad, taux) {
    cad = nombre(cad); taux = nombre(taux);
    if (cad <= 0 || taux <= 0) return 0;
    var valeur = cad / taux;
    var pas = valeur < 500 ? 5 : 10;
    return arrondi(valeur / pas) * pas;
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  // 1 380 € — espace insecable entre les milliers et avant le symbole,
  // comme le HTML ecrit par le serveur (tarifs.montant).
  function groupes(n) {
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }
  function montant(n) { return groupes(n) + ' €'; }
  function montantCAD(n) { return groupes(n) + ' $ CA'; }

  function dateFR(iso) {
    var p = String(iso || '').slice(0, 10).split('-');
    return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : '';
  }
  function jourMoisFR(mj) { return mj ? mj.slice(3) + '/' + mj.slice(0, 2) : ''; }

  function aujourdhui() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  function dateValide(t) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(t || '').slice(0, 10))) return false;
    var p = String(t).slice(0, 10).split('-').map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
  }

  function rang(mj) {
    var mois = parseInt(mj.slice(0, 2), 10), jour = parseInt(mj.slice(3), 10), r = 0;
    for (var i = 0; i < mois - 1; i++) r += JOURS_MOIS[i];
    return r + jour;
  }

  function dansPeriode(mj, debut, fin) {
    if (debut <= fin) return debut <= mj && mj <= fin;
    return mj >= debut || mj <= fin;
  }

  function dureePeriode(debut, fin) {
    var a = rang(debut), b = rang(fin);
    return b >= a ? b - a + 1 : 366 - a + b + 1;
  }

  function concerne(regle, page) {
    var cibles = regle.forfaits || [];
    return !cibles.length || cibles.indexOf(page) > -1;
  }

  function forfait(cat, page) {
    return (cat.forfaits || []).filter(function (f) { return f.page === page; })[0] || null;
  }

  function prixBase(f, formule) {
    var v = nombre(formule === 'solo' ? f.prixSolo : f.prixDuo);
    return v > 0 ? arrondi(v) : null;
  }

  function machines(formule, pax) { return formule === 'solo' ? pax : Math.floor((pax + 1) / 2); }

  /* ----------------------------------------------------------- regles */
  function saisonPour(cat, page, depart) {
    var mj = depart.slice(5, 10), meilleure = null, cle = null;
    (cat.saisons || []).forEach(function (s, i) {
      if (!s.debut || !s.fin || !concerne(s, page)) return;
      if (!dansPeriode(mj, s.debut, s.fin)) return;
      var c = [dureePeriode(s.debut, s.fin), (s.forfaits || []).length ? 0 : 1, i];
      if (!cle || c[0] < cle[0] || (c[0] === cle[0] && (c[1] < cle[1] || (c[1] === cle[1] && c[2] < cle[2])))) {
        meilleure = s; cle = c;
      }
    });
    return meilleure;
  }

  function dansFenetre(jour, du, au) {
    if (du && jour < du) return false;
    if (au && jour > au) return false;
    return true;
  }

  function remiseDe(p, prix) {
    var valeur = nombre(p.valeur);
    if (valeur <= 0 || prix <= 0) return 0;
    if (p.type === 'pct') return Math.min(prix, arrondi(prix * Math.min(valeur, 100) / 100));
    return Math.min(prix, arrondi(valeur));
  }

  function promoPour(cat, page, formule, depart, auj, prix) {
    var meilleure = null, max = 0;
    (cat.promotions || []).forEach(function (p) {
      if (!concerne(p, page)) return;
      if (['toutes', formule].indexOf(p.formule || 'toutes') < 0) return;
      if (!dansFenetre(auj, p.reserverDu, p.reserverAu)) return;
      if (!dansFenetre(depart, p.departDu, p.departAu)) return;
      var r = remiseDe(p, prix);
      if (r > max) { meilleure = p; max = r; }
    });
    return { promo: meilleure, remise: max };
  }

  function prixParPersonne(cat, page, formule, depart, auj) {
    var f = forfait(cat, page);
    if (!f) return null;
    var base = prixBase(f, formule);
    if (base === null) return null;
    var saison = saisonPour(cat, page, depart);
    var ajustement = saison ? nombre(saison.ajustement) : 0;
    var prixSaison = Math.max(0, arrondi(base * (100 + ajustement) / 100));
    var pr = promoPour(cat, page, formule, depart, auj, prixSaison);
    return { base: base, saison: saison, prixSaison: prixSaison,
             promo: pr.promo, remise: pr.remise, prix: prixSaison - pr.remise };
  }

  function joursDepuis(auj, n) {
    var p = auj.split('-').map(Number), t0 = Date.UTC(p[0], p[1] - 1, p[2]), sortie = [];
    for (var i = 0; i < n; i++) sortie.push(new Date(t0 + i * 86400000).toISOString().slice(0, 10));
    return sortie;
  }

  function aPartirDe(cat, page, auj, horizon) {
    var sortie = {}, jours = joursDepuis(auj, horizon || 365);
    ['duo', 'solo'].forEach(function (formule) {
      var meilleur = null;
      for (var i = 0; i < jours.length; i++) {
        var p = prixParPersonne(cat, page, formule, jours[i], auj);
        if (p === null) break;
        if (!meilleur || p.prix < meilleur.prix) { meilleur = p; meilleur.depart = jours[i]; }
      }
      if (meilleur) {
        sortie[formule] = {
          prix: meilleur.prix,
          avant: meilleur.remise ? meilleur.prixSaison : null,
          promo: meilleur.remise ? (meilleur.promo || {}).id || null : null,
          depart: meilleur.depart
        };
      }
    });
    return sortie;
  }

  function optionsPour(cat, page) {
    return (cat.options || []).filter(function (o) { return concerne(o, page); });
  }

  function devis(cat, d, auj) {
    var page = d.page, formule = d.formule === 'solo' ? 'solo' : 'duo';
    var depart = String(d.depart || '').slice(0, 10);
    if (!forfait(cat, page)) return { erreur: 'Forfait inconnu.' };
    if (!dateValide(depart)) return { erreur: 'Date de départ invalide.' };
    var pax = parseInt(d.pax, 10);
    if (isNaN(pax)) pax = 1;
    pax = Math.max(1, Math.min(PAX_MAX, pax));

    var p = prixParPersonne(cat, page, formule, depart, auj);
    if (p === null) return { erreur: 'Cette formule n’est pas proposée pour ce forfait.' };

    var nbMachines = machines(formule, pax);
    var voulues = d.options || [];
    var lignes = optionsPour(cat, page).filter(function (o) {
      return voulues.indexOf(o.id) > -1;
    }).map(function (o) {
      var unite = UNITES.indexOf(o.unite) > -1 ? o.unite : 'reservation';
      var quantite = unite === 'personne' ? pax : unite === 'machine' ? nbMachines : 1;
      var prix = arrondi(nombre(o.prix));
      return { id: o.id, nom: o.nom || '', unite: unite, quantite: quantite,
               prix: prix, total: prix * quantite };
    });

    var sejour = p.prix * pax;
    var totalOptions = lignes.reduce(function (s, l) { return s + l.total; }, 0);
    return {
      page: page, formule: formule, depart: depart, pax: pax, machines: nbMachines,
      base: p.base, prixSaison: p.prixSaison, parPersonne: p.prix,
      saison: p.saison ? p.saison.nom : null,
      ajustement: p.saison ? nombre(p.saison.ajustement) : 0,
      promo: p.promo ? p.promo.nom : null,
      promoId: p.promo ? p.promo.id : null,
      remise: p.remise * pax,
      sejourAvant: p.prixSaison * pax,
      sejour: sejour,
      options: lignes,
      totalOptions: totalOptions,
      total: sejour + totalOptions,
      devise: 'CAD'
    };
  }

  function couvertureComplete(cat, page) {
    var saisons = (cat.saisons || []).filter(function (s) { return s.debut && s.fin && concerne(s, page); });
    if (!saisons.length) return false;
    for (var m = 1; m <= 12; m++) {
      for (var j = 1; j <= JOURS_MOIS[m - 1]; j++) {
        var mj = ('0' + m).slice(-2) + '-' + ('0' + j).slice(-2);
        if (!saisons.some(function (s) { return dansPeriode(mj, s.debut, s.fin); })) return false;
      }
    }
    return true;
  }

  /* ------------------------------------------------------------ rendu */
  // Les deux gabarits ci-dessous existent aussi dans tarifs.py (fonctions
  // blocs_html et carte_html) : le serveur ecrit le meme HTML dans les
  // pages, pour les moteurs de recherche et pour qui n'execute pas le JS.
  function promoParId(cat, id) {
    return (cat.promotions || []).filter(function (p) { return p.id === id; })[0] || null;
  }

  function libellePromo(p) {
    return (p.libelle || p.nom || 'Promotion') +
      (p.reserverAu ? ' — jusqu’au ' + dateFR(p.reserverAu) : '');
  }

  function blocsHTML(cat, page, auj) {
    var ap = aPartirDe(cat, page, auj), taux = (cat.affichage || {}).taux, html = '';
    ['duo', 'solo'].forEach(function (formule) {
      var a = ap[formule];
      if (!a) return;
      var fois = formule === 'duo' ? 2 : 1;
      var pp = euros(a.prix, taux), avant = a.avant ? euros(a.avant, taux) : 0;
      var promo = a.promo ? promoParId(cat, a.promo) : null;
      html += '\n      <div class="price-block" data-tarif="' + formule + '">' +
        '\n        <span class="price-from">À partir de</span>' +
        (avant > pp ? '\n        <s class="price-was">' + montant(avant * fois) + '</s>' : '') +
        '\n        <strong>' + montant(pp * fois) + '</strong>' +
        (formule === 'duo'
          ? '\n        <span>En duo &middot; 2 personnes</span>' +
            '\n        <em class="price-sub">soit ' + montant(pp) + ' par personne</em>'
          : '\n        <span>En solo &middot; 1 personne</span>' +
            '\n        <em class="price-sub">une machine par pilote</em>') +
        (promo && avant > pp ? '\n        <em class="price-promo">' + esc(libellePromo(promo)) + '</em>' : '') +
        '\n      </div>';
    });
    return html;
  }

  function carteHTML(cat, page, auj) {
    var ap = aPartirDe(cat, page, auj), taux = (cat.affichage || {}).taux;
    var choix = null;
    ['duo', 'solo'].forEach(function (f) {
      if (ap[f] && (!choix || ap[f].prix < choix.prix)) { choix = ap[f]; choix.formule = f; }
    });
    if (!choix) return null;
    var pp = euros(choix.prix, taux), avant = choix.avant ? euros(choix.avant, taux) : 0;
    var promo = choix.promo && avant > pp ? promoParId(cat, choix.promo) : null;
    return '<div class="package-price">' +
      '\n            <span class="price-label">À partir de</span>' +
      (avant > pp ? '\n            <s class="price-was">' + montant(avant) + '</s>' : '') +
      '\n            <span class="price-value">' + groupes(pp) +
      ' <span class="price-currency">€</span><span class="price-unit">/pers.' +
      (choix.formule === 'solo' ? ' (Solo)' : '') + '</span></span>' +
      (promo ? '\n            <span class="price-promo-badge">' + esc(promo.libelle || promo.nom || 'Promotion') + '</span>' : '') +
      '\n          </div>';
  }

  var LIBELLE_UNITE = { personne: 'par personne', machine: 'par motoneige', reservation: 'par réservation' };

  function texteRemise(p, taux) {
    if (p.type === 'pct') return '−' + String(nombre(p.valeur)).replace('.', ',') + ' %';
    return '−' + montant(euros(p.valeur, taux)) + ' par personne';
  }

  function detailHTML(cat, page, auj) {
    var f = forfait(cat, page);
    if (!f) return '';
    var taux = (cat.affichage || {}).taux;
    var formules = ['duo', 'solo'].filter(function (x) { return prixBase(f, x) !== null; });
    var html = '<h2 class="itinerary-title">Tarifs et options</h2>';

    // promotions en cours sur ce forfait
    var promos = (cat.promotions || []).filter(function (p) {
      return concerne(p, page) && dansFenetre(auj, p.reserverDu, p.reserverAu) &&
        (!p.departAu || p.departAu >= auj) &&
        formules.some(function (x) { return ['toutes', x].indexOf(p.formule || 'toutes') > -1; });
    });
    promos.forEach(function (p) {
      var conditions = [];
      if (p.reserverAu) conditions.push('pour toute réservation jusqu’au ' + dateFR(p.reserverAu));
      if (p.departDu && p.departAu) conditions.push('départs du ' + dateFR(p.departDu) + ' au ' + dateFR(p.departAu));
      else if (p.departDu) conditions.push('départs à partir du ' + dateFR(p.departDu));
      else if (p.departAu) conditions.push('départs jusqu’au ' + dateFR(p.departAu));
      if (p.formule === 'duo' || p.formule === 'solo') conditions.push('formule ' + p.formule + ' uniquement');
      html += '<div class="tarif-promo"><span class="tarif-promo-valeur">' + esc(texteRemise(p, taux)) + '</span>' +
        '<div><strong>' + esc(p.libelle || p.nom) + '</strong>' +
        (conditions.length ? '<span>' + esc(conditions.join(' · ')) + '</span>' : '') + '</div></div>';
    });

    // grille des saisons
    var saisons = (cat.saisons || []).filter(function (s) { return s.debut && s.fin && concerne(s, page); })
      .sort(function (a, b) { return a.debut < b.debut ? -1 : 1; });
    if (saisons.length) {
      var ligne = function (nom, dates, ajustement) {
        return '<tr><td><strong>' + esc(nom) + '</strong>' + (dates ? '<span>' + esc(dates) + '</span>' : '') + '</td>' +
          formules.map(function (x) {
            var prix = Math.max(0, arrondi(prixBase(f, x) * (100 + ajustement) / 100));
            return '<td class="num">' + montant(euros(prix, taux)) + '</td>';
          }).join('') + '</tr>';
      };
      html += '<div class="tarif-saisons"><table><thead><tr><th>Période de départ</th>' +
        formules.map(function (x) { return '<th class="num">' + (x === 'duo' ? 'Duo' : 'Solo') + ' <small>/ pers.</small></th>'; }).join('') +
        '</tr></thead><tbody>' +
        saisons.map(function (s) {
          return ligne(s.nom, 'du ' + jourMoisFR(s.debut) + ' au ' + jourMoisFR(s.fin), nombre(s.ajustement));
        }).join('') +
        (couvertureComplete(cat, page) ? '' : ligne('Reste de l’année', '', 0)) +
        '</tbody></table><p class="tarif-note">Prix avant promotion, selon la date de départ.</p></div>';
    }

    // options payantes
    var options = optionsPour(cat, page);
    if (options.length) {
      html += '<h3 class="tarif-sous-titre">Options</h3><ul class="tarif-options">' +
        options.map(function (o) {
          return '<li><div><strong>' + esc(o.nom) + '</strong>' +
            (o.description ? '<span>' + esc(o.description) + '</span>' : '') + '</div>' +
            '<em>' + montant(euros(o.prix, taux)) + ' <small>' + (LIBELLE_UNITE[o.unite] || '') + '</small></em></li>';
        }).join('') + '</ul>';
    }

    // estimateur
    html += '<h3 class="tarif-sous-titre">Estimer mon séjour</h3>' +
      '<form class="estimateur contact-form" data-page="' + esc(page) + '">' + champsEstimateur(cat, page, auj) +
      '<div class="estimation" aria-live="polite"></div></form>';

    var mention = (cat.affichage || {}).mention;
    if (mention) html += '<p class="prix-mention">' + esc(mention) + '</p>';
    return html;
  }

  function champsEstimateur(cat, page, auj, valeurs) {
    var f = forfait(cat, page);
    valeurs = valeurs || {};
    var formules = ['duo', 'solo'].filter(function (x) { return f && prixBase(f, x) !== null; });
    var options = optionsPour(cat, page);
    return '<div class="form-row">' +
      '<label>Date de départ<input type="date" name="debut" min="' + auj + '" value="' + esc(valeurs.debut || '') + '" required></label>' +
      '<label>Formule<select name="formule">' + formules.map(function (x) {
        return '<option value="' + x + '"' + (valeurs.formule === x ? ' selected' : '') + '>' +
          (x === 'duo' ? 'En duo (2 par motoneige)' : 'En solo (1 par motoneige)') + '</option>';
      }).join('') + '</select></label></div>' +
      '<label>Nombre de participants<input type="number" name="pax" min="1" max="' + PAX_MAX + '" value="' + esc(valeurs.pax || 2) + '" required></label>' +
      (options.length ? '<fieldset class="estimateur-options"><legend>Options</legend>' +
        options.map(function (o) {
          var coche = (valeurs.options || []).indexOf(o.id) > -1;
          return '<label class="case"><input type="checkbox" name="options" value="' + esc(o.id) + '"' + (coche ? ' checked' : '') + '>' +
            '<span>' + esc(o.nom) + ' <small>(' + montant(euros(o.prix, (cat.affichage || {}).taux)) + ' ' + (LIBELLE_UNITE[o.unite] || '') + ')</small></span></label>';
        }).join('') + '</fieldset>' : '');
  }

  function lireEstimateur(form) {
    var opts = Array.prototype.slice.call(form.querySelectorAll('input[name="options"]:checked'))
      .map(function (c) { return c.value; });
    return {
      page: form.getAttribute('data-page') || (form.querySelector('[name="forfait"]') || {}).value,
      debut: (form.querySelector('[name="debut"]') || {}).value || '',
      formule: (form.querySelector('[name="formule"]') || {}).value || 'duo',
      pax: parseInt((form.querySelector('[name="pax"]') || {}).value, 10) || 1,
      options: opts
    };
  }

  // L'equivalent en euros d'un devis : chaque ligne est convertie a partir
  // de son prix unitaire affiche (le meme que sur la page), et le total est
  // la somme exacte des lignes — un client qui refait l'addition tombe juste.
  // Meme calcul que tarifs.avec_euros cote serveur.
  function totalEuros(d, taux) {
    return d.pax * euros(d.parPersonne, taux) + d.options.reduce(function (s, o) {
      return s + o.quantite * euros(o.prix, taux);
    }, 0);
  }

  // Le recapitulatif chiffre d'une demande, en euros, avec le montant reel
  // en dollars canadiens en dessous : c'est lui qui sera facture.
  function estimationHTML(cat, d) {
    var taux = (cat.affichage || {}).taux;
    if (d.erreur) return '<p class="estimation-vide">' + esc(d.erreur) + '</p>';
    var avant = euros(d.prixSaison, taux), apres = euros(d.parPersonne, taux);
    var lignes = '<tr><td>Séjour · ' + d.pax + ' pers. × ' + montant(avant) +
      (d.saison ? '<span>Tarif « ' + esc(d.saison) + ' »</span>' : '') + '</td>' +
      '<td class="num">' + montant(d.pax * avant) + '</td></tr>';
    if (avant > apres) {
      lignes += '<tr class="estimation-remise"><td>Promotion « ' + esc(d.promo) + ' »' +
        '<span>' + d.pax + ' pers. × −' + montant(avant - apres) + '</span></td>' +
        '<td class="num">−' + montant(d.pax * (avant - apres)) + '</td></tr>';
    }
    d.options.forEach(function (o) {
      var unitaire = euros(o.prix, taux);
      lignes += '<tr><td>' + esc(o.nom) + (o.quantite > 1 ? '<span>' + o.quantite + ' × ' + montant(unitaire) + '</span>' : '') + '</td>' +
        '<td class="num">' + montant(o.quantite * unitaire) + '</td></tr>';
    });
    return '<table class="estimation-table"><tbody>' + lignes + '</tbody><tfoot><tr><td>Total estimé</td>' +
      '<td class="num">' + montant(totalEuros(d, taux)) + '</td></tr></tfoot></table>' +
      '<p class="estimation-cad">soit ' + montantCAD(d.total) + ' facturés' +
      (d.machines ? ' · ' + d.machines + ' motoneige' + (d.machines > 1 ? 's' : '') : '') + '</p>';
  }

  /* ----------------------------------------------- branchement des pages */
  function pageCourante() {
    var chemin = location.pathname.replace(/\/$/, '/index.html');
    return chemin.slice(chemin.lastIndexOf('/') + 1) || 'index.html';
  }

  function brancherEstimateur(cat, form, auj) {
    var sortie = form.querySelector('.estimation');
    var bouton = null, signale = false;
    function maj(depuisUtilisateur) {
      var v = lireEstimateur(form);
      if (!v.debut) {
        sortie.innerHTML = '<p class="estimation-vide">Choisissez une date de départ pour voir le prix.</p>';
        return;
      }
      var d = devis(cat, { page: v.page, formule: v.formule, depart: v.debut, pax: v.pax, options: v.options }, auj);
      sortie.innerHTML = estimationHTML(cat, d);
      if (!d.erreur && form.hasAttribute('data-page')) {
        var lien = 'compte.html?forfait=' + encodeURIComponent(v.page) + '&debut=' + v.debut +
          '&formule=' + v.formule + '&pax=' + d.pax + (v.options.length ? '&options=' + v.options.join(',') : '');
        sortie.innerHTML += '<a class="btn btn-primary" href="' + esc(lien) + '" data-stat="clic_reserver">Demander ce devis</a>';
      }
      if (depuisUtilisateur && !signale && window.CM_STATS) {
        signale = true;
        window.CM_STATS.evenement('estimation', { forfait: v.page });
      }
    }
    form.addEventListener('input', function () { maj(true); });
    form.addEventListener('change', function () { maj(true); });
    form.addEventListener('submit', function (e) { e.preventDefault(); });
    maj(false);
    return maj;
  }

  function appliquer(cat) {
    var auj = aujourdhui(), page = pageCourante();

    var pricing = document.querySelector('.package-pricing');
    if (pricing && forfait(cat, page)) pricing.innerHTML = blocsHTML(cat, page, auj) + '\n    ';

    document.querySelectorAll('.package-card[href]').forEach(function (c) {
      var href = c.getAttribute('href');
      var html = carteHTML(cat, href.slice(href.lastIndexOf('/') + 1), auj);
      var bloc = c.querySelector('.package-price');
      if (html && bloc) bloc.outerHTML = html;
    });

    var mention = (cat.affichage || {}).mention;
    document.querySelectorAll('[data-prix-mention]').forEach(function (p) {
      if (mention) p.textContent = mention;
    });

    var detail = document.getElementById('tarifsDetail');
    if (detail) {
      var cible = detail.getAttribute('data-page') || page;
      detail.innerHTML = detailHTML(cat, cible, auj);
      var form = detail.querySelector('.estimateur');
      if (form) brancherEstimateur(cat, form, auj);
    }
  }

  var chargement = null;
  function catalogue() {
    if (!chargement) {
      chargement = fetch('data/forfaits.json', { cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
    }
    return chargement;
  }

  window.CM_TARIFS = {
    // moteur
    arrondi: arrondi, euros: euros, aujourdhui: aujourdhui, dateValide: dateValide,
    saisonPour: saisonPour, promoPour: promoPour, prixParPersonne: prixParPersonne,
    aPartirDe: aPartirDe, optionsPour: optionsPour, devis: devis,
    couvertureComplete: couvertureComplete,
    // rendu
    montant: montant, montantCAD: montantCAD, dateFR: dateFR, jourMoisFR: jourMoisFR,
    blocsHTML: blocsHTML, carteHTML: carteHTML, detailHTML: detailHTML,
    champsEstimateur: champsEstimateur, lireEstimateur: lireEstimateur,
    estimationHTML: estimationHTML, brancherEstimateur: brancherEstimateur, totalEuros: totalEuros,
    catalogue: catalogue
  };

  // Sur les pages du site (pas dans le panel ni sous Node), on applique.
  if (typeof document !== 'undefined' && document.querySelector &&
      (document.querySelector('.package-pricing, .package-card[href], #tarifsDetail, [data-prix-mention]'))) {
    catalogue().then(appliquer).catch(function () { /* repli : les prix du HTML restent */ });
  }
})();
