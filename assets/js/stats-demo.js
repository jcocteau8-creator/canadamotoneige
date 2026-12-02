/* =====================================================================
   Statistiques de DEMONSTRATION — donnees fictives.

   Sert quand le panel est ouvert sans serveur (par exemple sur la copie
   GitHub Pages du site) : il montre a quoi ressemble le tableau de bord,
   avec des chiffres inventes mais coherents entre eux (la courbe
   s'additionne aux totaux, l'hiver est plus fort que l'ete, le soir plus
   que le matin). Rien ici ne vient de vraies visites.

   Meme forme de reponse que stats.resume() et stats.direct() cote serveur.
   ===================================================================== */
(function () {
  'use strict';

  // generateur pseudo-aleatoire « seede » : la meme date donne toujours le
  // meme chiffre, d'un rechargement a l'autre
  function graine(texte) {
    var h = 2166136261;
    for (var i = 0; i < texte.length; i++) { h ^= texte.charCodeAt(i); h = Math.imul(h, 16777619); }
    return function () {
      h += 0x6D2B79F5;
      var t = h;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function iso(d) { return d.toISOString().slice(0, 10); }
  function jourUTC(texte) { var p = texte.split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2])); }
  function decaler(texte, n) { return iso(new Date(jourUTC(texte).getTime() + n * 86400000)); }
  function aujourdhui() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  // visites d'une journee : saison de motoneige, week-end, un peu de hasard
  var SAISON = [1.7, 1.6, 1.3, 0.8, 0.5, 0.45, 0.5, 0.55, 0.8, 1.1, 1.5, 1.8];
  function visitesDuJour(texte) {
    var d = jourUTC(texte), r = graine('jour' + texte);
    var base = 42 * SAISON[d.getUTCMonth()] * (d.getUTCDay() === 0 || d.getUTCDay() === 6 ? 1.25 : 1);
    var v = Math.round(base * (0.8 + r() * 0.4));
    if (texte === aujourdhui()) v = Math.round(v * Math.max(0.15, new Date().getHours() / 24));
    return Math.max(1, v);
  }

  var POIDS_HEURE = [0.2, 0.1, 0.05, 0.05, 0.05, 0.1, 0.3, 0.6, 0.9, 1.1, 1.2, 1.3,
                     1.5, 1.4, 1.2, 1.1, 1.1, 1.3, 1.6, 2.0, 2.3, 2.1, 1.4, 0.7];

  function point(cle, visites) {
    return { cle: cle, visites: visites, visiteurs: Math.round(visites * 0.9),
             pagesVues: Math.round(visites * 2.6), conversions: Math.round(visites * 0.085) };
  }

  function serie(du, au) {
    var jours = Math.round((jourUTC(au) - jourUTC(du)) / 86400000) + 1, i, cle;
    if (jours === 1) {
      var total = visitesDuJour(du), somme = POIDS_HEURE.reduce(function (s, x) { return s + x; }, 0);
      var heureMax = du === aujourdhui() ? new Date().getHours() : 23;
      return { pas: 'heure', points: POIDS_HEURE.map(function (p, h) {
        return point(('0' + h).slice(-2), h > heureMax ? 0 : Math.round(total * p / somme));
      }) };
    }
    if (jours <= 120) {
      var pts = [];
      for (i = 0; i < jours; i++) { cle = decaler(du, i); pts.push(point(cle, visitesDuJour(cle))); }
      return { pas: 'jour', points: pts };
    }
    var mois = {}, ordre = [];
    for (i = 0; i < jours; i++) {
      cle = decaler(du, i);
      var m = cle.slice(0, 7);
      if (!(m in mois)) { mois[m] = 0; ordre.push(m); }
      mois[m] += visitesDuJour(cle);
    }
    return { pas: 'mois', points: ordre.map(function (m) { return point(m, mois[m]); }) };
  }

  function indicateurs(points, r) {
    var vis = points.reduce(function (s, p) { return s + p.visites; }, 0);
    var pv = points.reduce(function (s, p) { return s + p.pagesVues; }, 0);
    var conv = points.reduce(function (s, p) { return s + p.conversions; }, 0);
    return {
      visiteurs: points.reduce(function (s, p) { return s + p.visiteurs; }, 0),
      visites: vis, pagesVues: pv,
      pagesParVisite: vis ? Math.round(pv / vis * 100) / 100 : 0,
      dureeMoyenne: Math.round(165 + r() * 50),
      rebond: Math.round((35 + r() * 8) * 10) / 10,
      conversions: conv,
      tauxConversion: vis ? Math.round(conv / vis * 10000) / 100 : 0,
      demandes: Math.round(vis * 0.032)
    };
  }

  // repartit un total selon des poids : [nom, poids, taux de contact relatif]
  function repartir(total, lignes) {
    var somme = lignes.reduce(function (s, l) { return s + l[1]; }, 0);
    return lignes.map(function (l) {
      var v = Math.round(total * l[1] / somme);
      return { nom: l[0], visites: v, visiteurs: Math.round(v * 0.9),
               conversions: Math.round(v * 0.085 * (l[2] || 1)) };
    }).filter(function (l) { return l.visites > 0; });
  }

  var PAGES = [['/index.html', 24, 0.55, 0.30], ['/forfaits.html', 20, 0.12, 0.28],
               ['/raid-mise-en-bouche.html', 10, 0.06, 0.30], ['/raid-escapade.html', 9.5, 0.06, 0.32],
               ['/forfait-mix-decouverte.html', 8.8, 0.05, 0.31], ['/raid-aventure-nordique.html', 5.4, 0.02, 0.33],
               ['/notre-equipe.html', 3.2, 0.03, 0.40], ['/avis.html', 3, 0.04, 0.38],
               ['/forfait-mix-ultime.html', 2.6, 0.01, 0.35], ['/faq.html', 2.4, 0.02, 0.36],
               ['/compte.html', 2.2, 0.01, 0.55], ['/contact.html', 2, 0.01, 0.45],
               ['/raid-evasion-nature.html', 1.9, 0.01, 0.33], ['/equipement.html', 1.8, 0.01, 0.37],
               ['/boutique.html', 1.6, 0.01, 0.42], ['/forfait-mix-express.html', 1.5, 0.01, 0.34],
               ['/raid-defi-hors-piste.html', 1.3, 0.01, 0.34], ['/pourquoi-nous.html', 1.2, 0.01, 0.4]];

  var FORFAITS = [['raid-mise-en-bouche.html', 10, 0.047], ['raid-escapade.html', 9.5, 0.036],
                  ['forfait-mix-decouverte.html', 8.8, 0.042], ['raid-aventure-nordique.html', 5.4, 0.029],
                  ['forfait-mix-ultime.html', 2.6, 0.027], ['raid-evasion-nature.html', 1.9, 0.056],
                  ['forfait-mix-express.html', 1.5, 0.02], ['raid-defi-hors-piste.html', 1.3, 0.04]];

  function heures(total, r) {
    var poidsJour = [0.9, 0.85, 0.9, 0.95, 1.05, 1.3, 1.25];
    var somme = 0, grille = poidsJour.map(function (pj) {
      return POIDS_HEURE.map(function (ph) { var v = pj * ph * (0.7 + r() * 0.6); somme += v; return v; });
    });
    return grille.map(function (l) { return l.map(function (v) { return Math.round(total * v / somme); }); });
  }

  function resume(du, au) {
    var longueur = Math.round((jourUTC(au) - jourUTC(du)) / 86400000) + 1;
    var p1 = decaler(du, -1), p0 = decaler(p1, 1 - longueur);
    var s = serie(du, au), avant = serie(p0, p1);
    var r = graine('periode' + du + au), ra = graine('periode' + p0 + p1);
    var k = indicateurs(s.points, r);
    var vis = k.visites, pv = k.pagesVues;

    var sommePages = PAGES.reduce(function (t, p) { return t + p[1]; }, 0);
    var pages = PAGES.map(function (p) {
      var vues = Math.round(pv * p[1] / sommePages);
      return { page: p[0], vues: vues, visiteurs: Math.round(vues * 0.86),
               duree: Math.round(95 + r() * 60), scroll: Math.round(52 + r() * 18),
               entrees: Math.round(vis * p[2]), sorties: Math.round(vues * p[3]) };
    });

    var sommeForfaits = FORFAITS.reduce(function (t, f) { return t + f[1]; }, 0);
    var vusForfait = Math.round(vis * 0.58);
    var forfaits = FORFAITS.map(function (f) {
      var visiteurs = Math.round(vusForfait * f[1] / sommeForfaits);
      var demandes = Math.round(visiteurs * f[2]);
      return { page: f[0], vues: Math.round(visiteurs * 1.15), visiteurs: visiteurs,
               estimations: Math.round(visiteurs * 0.22), clicsReserver: Math.round(visiteurs * 0.09),
               demandes: demandes, taux: visiteurs ? Math.round(demandes / visiteurs * 1000) / 10 : 0 };
    });

    var estimes = Math.round(vis * 0.19), demandes = k.demandes;
    return {
      demo: true,
      du: du, au: au, precedente: { du: p0, au: p1 },
      indicateurs: k, indicateursAvant: indicateurs(avant.points, ra),
      pas: s.pas, serie: s.points, serieAvant: avant.points,
      pages: pages,
      entrees: repartir(vis, PAGES.slice(0, 8).map(function (p) { return [p[0], p[2]]; })),
      canaux: repartir(vis, [['Moteur de recherche', 47, 1.1], ['Direct', 26, 1.2], ['Réseaux sociaux', 20, 0.7],
                             ['Campagne', 4, 1.4], ['Sites référents', 3, 0.9]]),
      sources: repartir(vis, [['Google', 41, 1.1], ['Accès direct', 26, 1.2], ['Facebook', 12, 0.7],
                              ['Instagram', 8, 0.6], ['Bing', 4, 1], ['newsletter', 4, 1.4],
                              ['DuckDuckGo', 2, 1], ['tripadvisor.fr', 2, 1.3]]),
      referents: repartir(vis, [['google.com', 41], ['facebook.com', 12], ['l.instagram.com', 8],
                                ['bing.com', 4], ['duckduckgo.com', 2], ['tripadvisor.fr', 2]]),
      campagnes: repartir(Math.round(vis * 0.04), [['newsletter / hiver-2027', 1, 1.4]]),
      pays: repartir(vis, [['France', 53], ['Canada', 27], ['Belgique', 7], ['Suisse', 4],
                           ['États-Unis', 4], ['Royaume-Uni', 2], ['Luxembourg', 1.5], ['Autre / inconnu', 1.5]]),
      langues: repartir(vis, [['Français', 91], ['Anglais', 7], ['Autre', 2]]),
      appareils: repartir(vis, [['Mobile', 49], ['Ordinateur', 45], ['Tablette', 6]]),
      navigateurs: repartir(vis, [['Chrome', 47], ['Safari', 41], ['Firefox', 5], ['Edge', 5], ['Samsung Internet', 2]]),
      systemes: repartir(vis, [['iOS', 36], ['Windows', 33], ['Android', 18], ['macOS', 12], ['Linux', 1]]),
      evenements: [
        { nom: 'estimation', libelle: 'Estimation d’un séjour', total: Math.round(estimes * 1.13), visites: estimes },
        { nom: 'clic_reserver', libelle: 'Clic « Réserver »', total: Math.round(vis * 0.09), visites: Math.round(vis * 0.085) },
        { nom: 'clic_tel', libelle: 'Clic sur le téléphone', total: Math.round(vis * 0.07), visites: Math.round(vis * 0.065) },
        { nom: 'devis_envoye', libelle: 'Demande de devis envoyée', total: demandes, visites: demandes },
        { nom: 'sortie', libelle: 'Lien vers un autre site', total: Math.round(vis * 0.045), visites: Math.round(vis * 0.045) },
        { nom: 'clic_mail', libelle: 'Clic sur le courriel', total: Math.round(vis * 0.02), visites: Math.round(vis * 0.02) },
        { nom: 'inscription', libelle: 'Compte créé', total: Math.round(vis * 0.012), visites: Math.round(vis * 0.012) }
      ],
      sorties: [{ nom: 'google.com', clics: Math.round(vis * 0.025) }, { nom: 'facebook.com', clics: Math.round(vis * 0.02) }],
      entonnoir: [
        { etape: 'Visites', visites: vis, depuisPrecedente: null },
        { etape: 'Ont consulté un forfait', visites: vusForfait, depuisPrecedente: vis ? Math.round(vusForfait / vis * 1000) / 10 : 0 },
        { etape: 'Ont estimé ou cliqué « Réserver »', visites: estimes,
          depuisPrecedente: vusForfait ? Math.round(estimes / vusForfait * 1000) / 10 : 0 },
        { etape: 'Ont envoyé une demande', visites: demandes,
          depuisPrecedente: estimes ? Math.round(demandes / estimes * 1000) / 10 : 0 }
      ],
      forfaits: forfaits,
      heures: heures(vis, r),
      conservationMois: 25,
      affaires: { demandes: demandes, confirmees: Math.round(demandes * 0.4),
                  valeurDemandes: demandes * 3350, devise: 'CAD', commandes: Math.round(vis * 0.006), parForfait: {} }
    };
  }

  function direct() {
    var r = graine('direct' + Math.floor(Date.now() / 30000));
    var n = 2 + Math.floor(r() * 6);
    var pages = ['/index.html', '/forfaits.html', '/raid-escapade.html', '/forfait-mix-decouverte.html', '/avis.html'];
    return {
      demo: true, visiteurs: n, minutes: 5,
      pages: pages.slice(0, Math.min(n, 4)).map(function (p, i) { return { nom: p, visiteurs: i ? 1 : n - Math.min(n, 4) + 1 }; }),
      sources: [{ nom: 'Google', visiteurs: n }],
      heure: new Date().toTimeString().slice(0, 8)
    };
  }

  window.CM_STATS_DEMO = { resume: resume, direct: direct, aujourdhui: aujourdhui };
})();
