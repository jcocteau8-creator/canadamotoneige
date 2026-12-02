# -*- coding: utf-8 -*-
"""Panel de gestion — API reservee aux comptes administrateurs.

Tout passe par le magasin unique de comptes.py (data/donnees.json), donc le
panel et le site parlent des memes clients, des memes reservations et des
memes commandes. Pas de double saisie, pas de deux verites.

Routes, toutes sous /api/gestion/ et toutes refusees a qui n'est pas admin :

    GET    /api/gestion/tout                 tout le magasin, d'un coup
    POST   /api/gestion/<collection>         cree une fiche
    PUT    /api/gestion/<collection>/<id>    modifie une fiche
    DELETE /api/gestion/<collection>/<id>    supprime une fiche
    PUT    /api/gestion/reglages             taxes, devise, acompte...
    POST   /api/gestion/taux                 releve le taux EUR/CAD en ligne
    GET    /api/gestion/stats/<du>/<au>      statistiques du site (voir stats.py)
    GET    /api/gestion/stats/direct         visiteurs des 5 dernieres minutes

Le navigateur n'ecrit jamais ce qu'il veut : chaque collection declare ses
champs, et tout le reste est jete a l'entree.
"""
import datetime
import io
import json
import os
import time
import urllib.request
import uuid

import comptes
import tarifs

# --------------------------------------------------------------- le modele
# Un tuple par collection : les champs acceptes. NOMBRES et BOOLEENS disent
# comment convertir, parce qu'un formulaire HTML n'envoie que du texte.
CHAMPS = {
    'clients': ('nom', 'prenom', 'email', 'tel', 'ville', 'pays', 'origine',
                'notes', 'compte_id'),
    'reservations': ('ref', 'client_id', 'forfait_id', 'forfait_nom', 'forfait_page',
                     'debut', 'fin', 'pax', 'formule', 'options', 'total', 'devise', 'verse',
                     'statut', 'guide_id', 'message', 'notes'),
    'commandes': ('client_id', 'article', 'variante', 'qte', 'total', 'devise',
                  'statut', 'notes'),
    'forfaits': ('nom', 'type', 'duree', 'km', 'prix', 'prixSolo', 'devise',
                 'capacite', 'hebergement', 'page', 'actif'),
    'compta': ('date', 'type', 'categorie', 'libelle', 'montantHT', 'taxes',
               'devise', 'moyen', 'piece'),
    'employes': ('nom', 'poste', 'contrat', 'tel', 'email', 'taux', 'embauche',
                 'actif', 'notes'),
    'formations': ('employe_id', 'intitule', 'organisme', 'obtenue', 'expire', 'notes'),
    'heures': ('date', 'employe_id', 'heures', 'activite', 'note'),
    'stock': ('produit', 'couleur', 'taille', 'prix', 'quantite', 'seuil'),
    'machines': ('numero', 'modele', 'annee', 'heures', 'dernier', 'prochain',
                 'statut', 'notes'),
    # ---- tarification : les regles vivent dans tarifs.py ----
    'saisons': ('nom', 'debut', 'fin', 'ajustement', 'forfaits', 'actif'),
    'promotions': ('nom', 'libelle', 'type', 'valeur', 'formule', 'forfaits',
                   'reserverDu', 'reserverAu', 'departDu', 'departAu', 'actif'),
    'options': ('nom', 'description', 'prix', 'unite', 'forfaits', 'actif'),
}

# Les collections dont un changement modifie un prix du site : toute
# ecriture y republie data/forfaits.json et les pages.
TARIFICATION = ('forfaits', 'saisons', 'promotions', 'options')

NOMBRES = {
    'reservations': ('pax', 'total', 'verse'),
    'commandes': ('qte', 'total'),
    'forfaits': ('km', 'prix', 'prixSolo', 'capacite'),
    'compta': ('montantHT',),
    'employes': ('taux',),
    'heures': ('heures',),
    'stock': ('prix', 'quantite', 'seuil'),
    'machines': ('annee', 'heures'),
    'saisons': ('ajustement',),
    'promotions': ('valeur',),
    'options': ('prix',),
}

# Listes d'identifiants (cases a cocher dans le panel).
LISTES = {
    'saisons': ('forfaits',),
    'promotions': ('forfaits',),
    'options': ('forfaits',),
    'reservations': ('options',),
}

# Dates completes (AAAA-MM-JJ) ; une valeur illisible devient vide.
DATES = {
    'promotions': ('reserverDu', 'reserverAu', 'departDu', 'departAu'),
}

# Jours de l'annee sans annee (saisons) : saisis « 20/12 », stockes « 12-20 ».
JOURS_MOIS = {
    'saisons': ('debut', 'fin'),
}

BOOLEENS = {
    'forfaits': ('actif',),
    'compta': ('taxes',),
    'employes': ('actif',),
    'saisons': ('actif',),
    'promotions': ('actif',),
    'options': ('actif',),
}

# Champs qu'un client remplit depuis le site : le panel peut les corriger,
# mais ils ne sont jamais effaces par une modification partielle.
STATUTS = {
    'reservations': comptes.STATUTS_RESA,
    'commandes': comptes.STATUTS_CMD,
}


def _horodatage():
    return time.strftime('%Y-%m-%dT%H:%M:%S')


def _nombre(v):
    if v is None or v == '':
        return 0
    try:
        n = float(v)
    except (TypeError, ValueError):
        return 0
    return int(n) if n == int(n) else round(n, 4)


def _nettoyer(collection, brut, partiel=False):
    """Ne garde que les champs declares, dans le bon type.

    `partiel` sert aux modifications : on ne touche qu'aux champs envoyes,
    sinon une fiche modifiee depuis un ecran restreint perdrait le reste.
    """
    champs = CHAMPS[collection]
    nombres = NOMBRES.get(collection, ())
    booleens = BOOLEENS.get(collection, ())
    listes = LISTES.get(collection, ())
    dates = DATES.get(collection, ())
    jours_mois = JOURS_MOIS.get(collection, ())
    sortie = {}
    for k in champs:
        if partiel and k not in brut:
            continue
        v = brut.get(k)
        if k in nombres:
            sortie[k] = _nombre(v)
        elif k in booleens:
            sortie[k] = bool(v)
        elif k in listes:
            sortie[k] = [str(x)[:64] for x in v[:200]] if isinstance(v, list) else []
        elif k in dates:
            d = tarifs.date_valide(v) if v else None
            sortie[k] = d.isoformat() if d else ''
        elif k in jours_mois:
            sortie[k] = tarifs.normaliser_jour_mois(v) or ''
        elif v is None:
            sortie[k] = None
        else:
            sortie[k] = str(v)[:2000]
    statuts = STATUTS.get(collection)
    if statuts and 'statut' in sortie and sortie['statut'] not in statuts:
        sortie['statut'] = statuts[0]
    return sortie


def _valider(collection, f):
    """Le message d'erreur a montrer, ou None. Appele sur la fiche complete
    (apres fusion, pour une modification)."""
    if collection == 'saisons':
        if not (f.get('nom') or '').strip():
            return 'Donnez un nom à la saison.'
        if not f.get('debut') or not f.get('fin'):
            return 'Dates de saison invalides : utilisez le format jj/mm (ex. 20/12).'
        if not (-90 <= _nombre(f.get('ajustement')) <= 300):
            return 'L\u2019ajustement doit rester entre \u221290 % et +300 %.'
    elif collection == 'promotions':
        if not (f.get('nom') or '').strip():
            return 'Donnez un nom à la promotion.'
        if f.get('type') not in ('pct', 'montant'):
            return 'Choisissez un type de remise.'
        if _nombre(f.get('valeur')) <= 0:
            return 'La remise doit être supérieure à zéro.'
        if f.get('type') == 'pct' and _nombre(f.get('valeur')) > 100:
            return 'Une remise ne peut pas dépasser 100 %.'
        if (f.get('formule') or 'toutes') not in ('toutes', 'duo', 'solo'):
            return 'Formule inconnue.'
        for du, au, quoi in (('reserverDu', 'reserverAu', 'réservation'),
                             ('departDu', 'departAu', 'départ')):
            if f.get(du) and f.get(au) and f[du] > f[au]:
                return 'Période de %s : la date de fin précède la date de début.' % quoi
    elif collection == 'options':
        if not (f.get('nom') or '').strip():
            return 'Donnez un nom à l\u2019option.'
        if _nombre(f.get('prix')) < 0:
            return 'Le prix ne peut pas être négatif.'
        if f.get('unite') not in tarifs.UNITES:
            return 'Choisissez comment l\u2019option est comptée.'
    return None


# ------------------------------------------------- liens entre collections
def _synchroniser_clients(d):
    """Chaque compte du site doit avoir sa fiche client dans le panel.

    C'est ce qui rend la fusion reelle : le visiteur qui cree un compte
    apparait dans les clients sans que personne ne le ressaisisse. On ne
    cree la fiche qu'une fois — ensuite le panel fait foi, parce qu'un
    gestionnaire y corrige les coquilles et y ajoute telephone et ville.
    """
    connus = set(c.get('compte_id') for c in d['clients'] if c.get('compte_id'))
    for u in d['utilisateurs']:
        if u.get('role') == 'admin' or u['id'] in connus:
            continue
        d['clients'].append({
            'id': str(uuid.uuid4()), 'compte_id': u['id'],
            'nom': u.get('nom', ''), 'prenom': u.get('prenom', ''),
            'email': u.get('email', ''), 'tel': '', 'ville': '', 'pays': '',
            'origine': 'site', 'notes': '', 'created_at': u.get('created_at') or _horodatage(),
        })


def _client_du_compte(d, compte_id):
    for c in d['clients']:
        if c.get('compte_id') == compte_id:
            return c
    return None


def _rattacher(d):
    """Les reservations et commandes venues du site portent le compte de leur
    auteur (`client_id` = un utilisateur). Le panel, lui, raisonne en fiches
    clients. On pose donc `client_id` sur la fiche, une bonne fois."""
    for table in ('reservations', 'commandes'):
        for x in d[table]:
            fiche = _client_du_compte(d, x.get('client_id'))
            if fiche:
                x['client_id'] = fiche['id']


def _reference(d):
    annee = time.strftime('%Y')
    existantes = [r.get('ref', '') for r in d['reservations']]
    n = 1
    while ('R-%s-%03d' % (annee, n)) in existantes:
        n += 1
    return 'R-%s-%03d' % (annee, n)


# Les revenus ne se saisissent pas deux fois : une reservation encaissee et
# une commande payee produisent leur ecriture comptable, et la reprennent si
# elles sont annulees. L'ecriture porte `lien_id` et n'est pas modifiable a
# la main — elle est regeneree a chaque ecriture.
REVENU_RESA = ('confirmee', 'soldee', 'terminee')
REVENU_CMD = ('payee', 'remise', 'expediee')


def _recalculer_revenus(d):
    voulus = {}

    for r in d['reservations']:
        if r.get('statut') in REVENU_RESA and _nombre(r.get('total')) > 0:
            voulus[r['id']] = {
                'date': r.get('debut') or _horodatage()[:10],
                'type': 'revenu', 'categorie': 'sejour',
                'libelle': 'Réservation %s — %s' % (r.get('ref') or '?', r.get('forfait_nom') or ''),
                'montantHT': _nombre(r.get('total')),
                'taxes': True, 'devise': r.get('devise') or 'CAD',
                'moyen': 'virement', 'piece': r.get('ref') or '',
            }

    for c in d['commandes']:
        if c.get('statut') in REVENU_CMD and _nombre(c.get('total')) > 0:
            voulus[c['id']] = {
                'date': (c.get('created_at') or _horodatage())[:10],
                'type': 'revenu', 'categorie': 'boutique',
                'libelle': 'Commande — %s%s' % (c.get('article') or '',
                                                ' (%s)' % c['variante'] if c.get('variante') else ''),
                'montantHT': _nombre(c.get('total')),
                'taxes': True, 'devise': c.get('devise') or 'CAD',
                'moyen': 'virement', 'piece': '',
            }

    restantes = []
    vues = set()
    for e in d['compta']:
        lien = e.get('lien_id')
        if not lien:
            restantes.append(e)                  # saisie manuelle : on n'y touche pas
            continue
        if lien in voulus:
            e.update(voulus[lien])
            restantes.append(e)
            vues.add(lien)
        # sinon : la source n'est plus encaissee, l'ecriture disparait
    for lien, champs in voulus.items():
        if lien not in vues:
            nouvelle = {'id': str(uuid.uuid4()), 'lien_id': lien,
                        'created_at': _horodatage()}
            nouvelle.update(champs)
            restantes.append(nouvelle)
    d['compta'] = restantes


# ------------------------------------------------------- taux de change
# Deux sources publiques, sans cle ni inscription, essayees dans l'ordre.
# Ce sont des taux de reference quotidiens (BCE pour la premiere), pas des
# cours de marche a la seconde : largement assez pour convertir un devis,
# mais on affiche toujours la date du releve pour ne pas laisser croire
# a du temps reel.
SOURCES_TAUX = (
    ('Banque centrale européenne', 'https://api.frankfurter.app/latest?from=EUR&to=CAD'),
    ('open.er-api.com', 'https://open.er-api.com/v6/latest/EUR'),
)


def _taux_en_ligne():
    """Retourne (taux, source, date) ou (None, raison, None).

    Le taux est le nombre de dollars canadiens pour un euro, comme le champ
    tauxEUR que l'on remplissait a la main jusqu'ici."""
    dernier = 'Aucune source joignable.'
    for nom, url in SOURCES_TAUX:
        try:
            requete = urllib.request.Request(url, headers={'User-Agent': 'CanadaMotoneige/1.0'})
            with urllib.request.urlopen(requete, timeout=8) as r:
                charge = json.loads(r.read().decode('utf-8'))
            taux = float((charge.get('rates') or {}).get('CAD'))
        except Exception as e:
            dernier = "%s n'a pas repondu (%s)." % (nom, type(e).__name__)
            continue
        # garde-fou : un euro vaut entre 1 et 2 dollars canadiens depuis
        # toujours. Une valeur hors de cette plage est une reponse cassee,
        # pas un mouvement de marche — on refuse d'ecraser le taux avec.
        if not (1.0 <= taux <= 2.5):
            dernier = '%s a renvoye un taux invraisemblable (%s).' % (nom, taux)
            continue
        return round(taux, 4), nom, charge.get('date') or charge.get('time_last_update_utc') or ''
    return None, dernier, None


FICHIER_FORFAITS = os.path.join(comptes.RACINE, 'data', 'forfaits.json')


def _lire_forfaits_site():
    try:
        with io.open(FICHIER_FORFAITS, encoding='utf-8') as f:
            return json.load(f).get('forfaits') or []
    except Exception:
        return []


def _synchroniser_forfaits(d):
    """Le site connait deja ses 13 forfaits : le panel les reprend plutot que
    de les faire ressaisir. Creation seulement — ensuite le panel fait foi,
    et c'est lui qui republie (voir _publier_forfaits)."""
    connus = set(f.get('page') for f in d['forfaits'] if f.get('page'))
    for f in _lire_forfaits_site():
        if not f.get('page') or f['page'] in connus:
            continue
        d['forfaits'].append({
            'id': str(uuid.uuid4()), 'nom': f.get('nom', ''), 'type': f.get('type', 'raid'),
            'duree': f.get('duree', ''), 'km': 0,
            'prix': _nombre(f.get('prixDuo')), 'prixSolo': _nombre(f.get('prixSolo')),
            'devise': f.get('devise', 'CAD'), 'capacite': 12, 'hebergement': '',
            'page': f['page'], 'actif': True, 'created_at': _horodatage(),
        })


FICHIER_SITE = os.path.join(comptes.RACINE, 'data', 'site.json')


def _ecrire_json(chemin, donnees):
    temporaire = chemin + '.tmp'
    with io.open(temporaire, 'w', encoding='utf-8') as f:
        json.dump(donnees, f, ensure_ascii=False, indent=1)
    os.replace(temporaire, chemin)


def _affichage(d):
    """Le bloc que les deux fichiers publics portent en tete : dans quelle
    devise le site parle, avec quel taux, releve quand. script.js le lit
    aussi, pour afficher la meme chose que les pages."""
    return {'devise': 'EUR',
            'taux': _nombre(d['reglages'].get('tauxEUR')),
            'source': d['reglages'].get('tauxEUR_source', ''),
            'releve': d['reglages'].get('tauxEUR_maj', '')}


def catalogue(d):
    """Le catalogue public : ce que le site a le droit de savoir des tarifs,
    dans la forme qu'attend tarifs.py. C'est exactement le contenu de
    data/forfaits.json — le serveur chiffre les demandes avec, la page aussi.

    Les regles visent des forfaits par leur identifiant dans le panel ; le
    site, lui, ne connait que les pages. On traduit ici, une fois."""
    reg = d['reglages']
    taux = _nombre(reg.get('tauxEUR'))
    aujourdhui = datetime.date.today().isoformat()
    affichage = _affichage(d)
    affichage['taxesIncluses'] = bool(reg.get('taxesIncluses'))
    affichage['mention'] = tarifs.mention(affichage, affichage['taxesIncluses'],
                                          reg.get('prixMention') or '')

    forfaits, page_de = [], {}
    for f in d['forfaits']:
        page = f.get('page')
        if not page:
            continue
        page_de[f['id']] = page
        duo, solo = _nombre(f.get('prix')), _nombre(f.get('prixSolo'))
        if f.get('devise') == 'EUR' and taux:          # saisi en euros : on ramene en dollars
            duo, solo = tarifs.arrondi(duo * taux), tarifs.arrondi(solo * taux)
        forfaits.append({'page': page, 'nom': f.get('nom', ''), 'type': f.get('type', 'raid'),
                         'duree': f.get('duree', ''), 'devise': 'CAD',
                         'prixDuo': duo, 'prixSolo': solo,
                         # compatibilite : l'ancien back-office et les vieux
                         # scripts lisent encore ces deux champs
                         'prixDuoEUR': tarifs.euros(duo, taux),
                         'prixSoloEUR': tarifs.euros(solo, taux)})
    forfaits.sort(key=lambda x: x['page'])

    def cibles(regle):
        """Pages visees, [] pour « tout le catalogue », None si la regle
        ne vise que des forfaits sans page (elle ne doit pas devenir
        globale pour autant)."""
        ids = regle.get('forfaits') or []
        pages = sorted(set(page_de[i] for i in ids if i in page_de))
        return None if ids and not pages else pages

    saisons = []
    for s in d['saisons']:
        c = cibles(s)
        if s.get('actif') and s.get('debut') and s.get('fin') and c is not None:
            saisons.append({'id': s['id'], 'nom': s.get('nom', ''), 'debut': s['debut'],
                            'fin': s['fin'], 'ajustement': _nombre(s.get('ajustement')),
                            'forfaits': c})

    promotions = []
    for p in d['promotions']:
        c = cibles(p)
        if not p.get('actif') or c is None:
            continue
        # terminee : inutile de la publier (le site la masquerait de toute facon)
        if (p.get('reserverAu') and p['reserverAu'] < aujourdhui) or \
           (p.get('departAu') and p['departAu'] < aujourdhui):
            continue
        promo = dict((k, p.get(k) or '') for k in (
            'id', 'nom', 'libelle', 'type', 'formule', 'reserverDu', 'reserverAu',
            'departDu', 'departAu'))
        promo.update({'valeur': _nombre(p.get('valeur')), 'forfaits': c})
        promotions.append(promo)

    options = []
    for o in d['options']:
        c = cibles(o)
        if o.get('actif') and c is not None:
            options.append({'id': o['id'], 'nom': o.get('nom', ''),
                            'description': o.get('description') or '',
                            'prix': _nombre(o.get('prix')), 'unite': o.get('unite') or 'personne',
                            'forfaits': c})

    return {'maj': time.strftime('%Y-%m-%d'), 'affichage': affichage,
            'forfaits': forfaits, 'saisons': saisons,
            'promotions': promotions, 'options': options}


def _publier_tarifs(d):
    """Republie les deux fichiers que lit le site, puis laisse serve.py
    reecrire les pages. C'est ce qui fait du panel un vrai outil : on change
    un prix, une saison, une promotion (ou le taux) ici, le site suit, sans
    toucher au HTML.

    Les montants restent en dollars canadiens dans les fichiers — c'est la
    monnaie de l'entreprise — et l'euro affiche est calcule a cote.

    Import au pied : serve.py importe comptes.py, qui nous importe."""
    try:
        import serve
    except Exception:
        return []

    taux = _nombre(d['reglages'].get('tauxEUR'))
    pages = []

    # ---- forfaits, saisons, promotions, options ----
    cat = catalogue(d)
    _ecrire_json(FICHIER_FORFAITS, cat)
    pages += serve.propager(cat)

    # ---- boutique (les prix vivent dans data/site.json) ----
    try:
        with io.open(FICHIER_SITE, encoding='utf-8') as f:
            site = json.load(f)
    except Exception:
        return pages
    if isinstance(site.get('boutique'), list):
        for p in site['boutique']:
            p['prixEUR'] = tarifs.euros(p.get('prix'), taux)
        site['affichage'] = _affichage(d)
        site['maj'] = time.strftime('%Y-%m-%d')
        _ecrire_json(FICHIER_SITE, site)
        pages += serve.propager_site(site, site)
    return pages


def _affaires(d, du, au):
    """Ce que le site a rapporte sur la periode : demandes de devis et
    commandes deposees en ligne. Le pont entre les visites et l'argent."""
    def dans(x):
        jour = (x.get('created_at') or '')[:10]
        return du <= jour <= au
    resas = [r for r in d['reservations'] if dans(r)]
    cmds = [c for c in d['commandes'] if dans(c)]
    valeur = sum(_nombre(r.get('total')) for r in resas if r.get('statut') != 'annulee')
    confirmees = [r for r in resas if r.get('statut') in REVENU_RESA]
    par_forfait = {}
    for r in resas:
        cle = r.get('forfait_page') or r.get('forfait_nom') or '?'
        par_forfait[cle] = par_forfait.get(cle, 0) + 1
    return {'demandes': len(resas), 'confirmees': len(confirmees),
            'valeurDemandes': valeur, 'devise': 'CAD',
            'commandes': len(cmds), 'parForfait': par_forfait}


def _numeroter(d):
    """Une demande deposee depuis le site n'a pas de reference : elle en
    recoit une ici, pour qu'on puisse la citer au telephone comme les autres."""
    for r in d['reservations']:
        if not r.get('ref'):
            r['ref'] = _reference(d)


def _preparer(d):
    """Remet le magasin en coherence. Appele avant toute lecture et apres
    toute ecriture : une seule porte, donc pas de cas oublie."""
    _synchroniser_clients(d)
    _synchroniser_forfaits(d)
    _rattacher(d)
    _numeroter(d)
    _recalculer_revenus(d)


# -------------------------------------------------------------- les routes
def _erreur(code, message):
    return code, {'error': message}, None


def _trouver(d, collection, ident):
    for x in d[collection]:
        if x.get('id') == ident:
            return x
    return None


def _tout(d):
    sortie = {'reglages': d['reglages']}
    for c in comptes.COLLECTIONS:
        sortie[c] = d[c]
    # de quoi afficher « compte du site » sur une fiche client
    sortie['comptes'] = [{'id': u['id'], 'email': u['email'], 'role': u.get('role', 'client'),
                          'created_at': u.get('created_at')} for u in d['utilisateurs']]
    return 200, sortie, None


def _creer(d, collection, corps):
    fiche = _nettoyer(collection, corps)
    probleme = _valider(collection, fiche)
    if probleme:
        return _erreur(400, probleme)
    fiche['id'] = str(uuid.uuid4())
    fiche['created_at'] = _horodatage()
    if collection == 'reservations' and not fiche.get('ref'):
        fiche['ref'] = _reference(d)
    if collection in STATUTS and not fiche.get('statut'):
        fiche['statut'] = STATUTS[collection][0]
    d[collection].append(fiche)
    return 201, fiche, None


def _modifier(d, collection, ident, corps):
    fiche = _trouver(d, collection, ident)
    if not fiche:
        return _erreur(404, 'Fiche introuvable.')
    if collection == 'compta' and fiche.get('lien_id'):
        return _erreur(409, "Cette écriture vient d'une réservation ou d'une commande : "
                            'modifiez-la à la source.')
    neuf = dict(fiche)
    neuf.update(_nettoyer(collection, corps, partiel=True))
    probleme = _valider(collection, neuf)
    if probleme:
        return _erreur(400, probleme)
    fiche.update(neuf)
    return 200, fiche, None


def _supprimer(d, collection, ident):
    fiche = _trouver(d, collection, ident)
    if not fiche:
        return _erreur(404, 'Fiche introuvable.')
    if collection == 'compta' and fiche.get('lien_id'):
        return _erreur(409, "Cette écriture vient d'une réservation ou d'une commande : "
                            'changez son statut à la source.')
    if collection == 'clients' and fiche.get('compte_id'):
        return _erreur(409, "Ce client a un compte sur le site : supprimez le compte pour "
                            'retirer sa fiche.')
    d[collection] = [x for x in d[collection] if x.get('id') != ident]
    return 200, {'supprime': ident}, None


def router(d, utilisateur, methode, chemin, corps):
    """Appele par comptes.traiter, verrou deja pris et admin deja verifie."""
    morceaux = [m for m in chemin[len('/api/gestion/'):].split('/') if m]

    if morceaux == ['tout'] and methode == 'GET':
        _preparer(d)
        return _tout(d)

    if morceaux == ['taux'] and methode == 'POST':
        taux, source, date = _taux_en_ligne()
        if taux is None:
            # On garde le dernier taux connu : mieux vaut une valeur d'hier
            # qu'un zero qui fausserait tous les totaux.
            return 503, {'error': source, 'reglages': d['reglages']}, None
        d['reglages']['tauxEUR'] = taux
        d['reglages']['tauxEUR_source'] = source + (' — ' + date if date else '')
        d['reglages']['tauxEUR_maj'] = _horodatage()
        # un taux neuf, ce sont tous les prix du site a reecrire
        pages = _publier_tarifs(d)
        return 200, dict(d['reglages'], pages_mises_a_jour=pages), None

    if morceaux == ['reglages'] and methode == 'PUT':
        # On repart de l'existant, pas des valeurs d'usine : sinon la date
        # du dernier releve du taux disparaitrait a chaque enregistrement.
        nouveaux = dict(comptes.REGLAGES_DEFAUT)
        nouveaux.update(d['reglages'])
        envoyes = dict((k, v) for k, v in corps.items() if k in comptes.REGLAGES_DEFAUT)
        if 'tauxEUR' in envoyes and _nombre(envoyes['tauxEUR']) != _nombre(nouveaux.get('tauxEUR')):
            envoyes['tauxEUR_source'] = 'Saisi à la main'
            envoyes['tauxEUR_maj'] = _horodatage()
        nouveaux.update(envoyes)
        if 'taxesIncluses' in envoyes:
            nouveaux['taxesIncluses'] = bool(envoyes['taxesIncluses'])
        if 'prixMention' in envoyes:
            nouveaux['prixMention'] = str(envoyes['prixMention'] or '')[:400]
        # le taux, la mention et les taxes s'affichent avec chaque prix
        visible_change = any(
            str(nouveaux.get(k)) != str(d['reglages'].get(k))
            for k in ('tauxEUR', 'prixMention', 'taxesIncluses'))
        d['reglages'] = nouveaux
        pages = _publier_tarifs(d) if visible_change else []
        return 200, dict(d['reglages'], pages_mises_a_jour=pages), None

    if morceaux and morceaux[0] == 'stats' and methode == 'GET':
        import stats
        if morceaux == ['stats', 'direct']:
            return 200, stats.direct(), None
        if len(morceaux) == 3:
            du, au = tarifs.date_valide(morceaux[1]), tarifs.date_valide(morceaux[2])
            if not du or not au or du > au or (au - du).days > 800:
                return _erreur(400, 'Période invalide.')
            resume = stats.resume(du.isoformat(), au.isoformat())
            resume['affaires'] = _affaires(d, du.isoformat(), au.isoformat())
            return 200, resume, None
        return _erreur(404, 'Route inconnue.')

    if morceaux == ['publier'] and methode == 'POST':
        # republication a la demande (bouton du panel) : utile apres la fin
        # d'une promotion, pour que le HTML des pages suive aussi
        _preparer(d)
        return 200, {'pages_mises_a_jour': _publier_tarifs(d)}, None

    if not morceaux or morceaux[0] not in CHAMPS:
        return _erreur(404, 'Collection inconnue.')
    collection = morceaux[0]

    if len(morceaux) == 1 and methode == 'POST':
        reponse = _creer(d, collection, corps)
    elif len(morceaux) == 2 and methode == 'PUT':
        reponse = _modifier(d, collection, morceaux[1], corps)
    elif len(morceaux) == 2 and methode == 'DELETE':
        reponse = _supprimer(d, collection, morceaux[1])
    else:
        return _erreur(405, 'Methode non autorisee sur ce chemin.')

    if reponse[0] < 400:
        _preparer(d)
        # Un tarif touche ici doit apparaitre sur le site : on republie
        # data/forfaits.json et on laisse serve.py reecrire les pages.
        if collection in TARIFICATION:
            pages = _publier_tarifs(d)
            if isinstance(reponse[1], dict):
                reponse[1]['pages_mises_a_jour'] = pages
    return reponse
