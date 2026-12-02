# -*- coding: utf-8 -*-
"""Moteur de tarification — la seule regle de calcul des prix du site.

Un prix affiche, un devis envoye depuis le site, un montant propose dans le
panel : tout passe par ici. assets/js/tarifs.js est la meme chose en
JavaScript, pour que la page calcule sans attendre le serveur ; les deux
doivent rendre exactement les memes nombres (meme arrondi, memes regles).
Si vous changez une regle ici, changez-la la-bas.

Le « catalogue » est le contenu de data/forfaits.json :

    forfaits    : page, nom, prixDuo, prixSolo (en $ CA, par personne)
    saisons     : debut / fin en 'MM-JJ' (chaque annee), ajustement en %
    promotions  : type 'pct' ou 'montant' ($ CA par personne), fenetres de
                  reservation et de depart, formule visee
    options     : prix en $ CA, unite 'personne' | 'machine' | 'reservation'

Les regles, en clair :

  - Saison : si plusieurs saisons couvrent la date de depart, la plus courte
    gagne (les Fetes l'emportent sur la haute saison qui les contient). A
    duree egale, celle qui vise ce forfait precisement passe devant celle
    qui vise tout le catalogue.
  - Promotion : jamais de cumul. Parmi celles qui s'appliquent, le client
    a la plus avantageuse.
  - Options : jamais touchees par la saison ni par la promotion.
  - Euros : convertis a la fin, depuis le montant en dollars, arrondis au
    multiple de 5 sous 500 EUR, de 10 au-dessus.
"""
import datetime
import math

UNITES = ('personne', 'machine', 'reservation')
JOURS_MOIS = (31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)
PAX_MAX = 20


# ------------------------------------------------------------------ outils
def arrondi(x):
    """Arrondi au plus proche, la moitie vers le haut — comme Math.round.

    Pas round() : Python arrondit 2,5 a 2 (« arrondi du banquier ») quand
    JavaScript donne 3. Le petit epsilon absorbe les 1942,9999999 que les
    flottants fabriquent a partir de 1690 x 1,15."""
    return int(math.floor(float(x) + 0.5 + 1e-9))


def euros(cad, taux):
    cad = float(cad or 0)
    taux = float(taux or 0)
    if cad <= 0 or taux <= 0:
        return 0
    valeur = cad / taux
    pas = 5 if valeur < 500 else 10
    return arrondi(valeur / pas) * pas


def _nombre(v):
    try:
        return float(v or 0)
    except (TypeError, ValueError):
        return 0.0


def date_valide(texte):
    try:
        return datetime.date.fromisoformat(str(texte)[:10])
    except (TypeError, ValueError):
        return None


def normaliser_jour_mois(texte):
    """'20/12', '20-12', '12-20' (deja stocke) -> '12-20'. None si invalide.

    On saisit au format d'ici (jour d'abord) ; on stocke mois d'abord pour
    que les comparaisons de chaines suivent le calendrier."""
    t = str(texte or '').strip().replace('.', '/')
    if len(t) == 5 and t[2] == '-' and t[:2].isdigit() and t[3:].isdigit():
        mois, jour = int(t[:2]), int(t[3:])           # forme stockee MM-JJ
    else:
        morceaux = t.replace('-', '/').split('/')
        if len(morceaux) != 2 or not all(m.strip().isdigit() for m in morceaux):
            return None
        jour, mois = int(morceaux[0]), int(morceaux[1])
    if not (1 <= mois <= 12 and 1 <= jour <= JOURS_MOIS[mois - 1]):
        return None
    return '%02d-%02d' % (mois, jour)


def _rang(mj):
    """Rang du jour dans une annee de 366 jours (le 29 fevrier compris)."""
    mois, jour = int(mj[:2]), int(mj[3:])
    return sum(JOURS_MOIS[:mois - 1]) + jour


def dans_periode(mj, debut, fin):
    if debut <= fin:
        return debut <= mj <= fin
    return mj >= debut or mj <= fin               # periode a cheval sur le 1er janvier


def duree_periode(debut, fin):
    a, b = _rang(debut), _rang(fin)
    return b - a + 1 if b >= a else 366 - a + b + 1


def _concerne(regle, page):
    cibles = regle.get('forfaits') or []
    return not cibles or page in cibles


def _forfait(catalogue, page):
    for f in catalogue.get('forfaits') or []:
        if f.get('page') == page:
            return f
    return None


def prix_base(forfait, formule):
    v = _nombre(forfait.get('prixSolo' if formule == 'solo' else 'prixDuo'))
    return arrondi(v) if v > 0 else None


def machines(formule, pax):
    return pax if formule == 'solo' else (pax + 1) // 2


# ----------------------------------------------------------------- regles
def saison_pour(catalogue, page, depart):
    """La saison qui s'applique a cette date de depart, ou None."""
    mj = depart[5:10]
    meilleure, cle_meilleure = None, None
    for i, s in enumerate(catalogue.get('saisons') or []):
        if not (s.get('debut') and s.get('fin')) or not _concerne(s, page):
            continue
        if not dans_periode(mj, s['debut'], s['fin']):
            continue
        cle = (duree_periode(s['debut'], s['fin']), 0 if s.get('forfaits') else 1, i)
        if cle_meilleure is None or cle < cle_meilleure:
            meilleure, cle_meilleure = s, cle
    return meilleure


def _dans_fenetre(jour, du, au):
    if du and jour < du:
        return False
    if au and jour > au:
        return False
    return True


def remise_de(promo, prix):
    valeur = _nombre(promo.get('valeur'))
    if valeur <= 0 or prix <= 0:
        return 0
    if promo.get('type') == 'pct':
        return min(prix, arrondi(prix * min(valeur, 100) / 100.0))
    return min(prix, arrondi(valeur))


def promo_pour(catalogue, page, formule, depart, aujourdhui, prix):
    """(promotion, remise par personne) : la plus avantageuse, ou (None, 0)."""
    meilleure, remise_max = None, 0
    for p in catalogue.get('promotions') or []:
        if not _concerne(p, page):
            continue
        if (p.get('formule') or 'toutes') not in ('toutes', formule):
            continue
        if not _dans_fenetre(aujourdhui, p.get('reserverDu'), p.get('reserverAu')):
            continue
        if not _dans_fenetre(depart, p.get('departDu'), p.get('departAu')):
            continue
        r = remise_de(p, prix)
        if r > remise_max:
            meilleure, remise_max = p, r
    return meilleure, remise_max


def prix_par_personne(catalogue, page, formule, depart, aujourdhui):
    """Le prix d'une personne, a cette date, reserve aujourd'hui. None si la
    formule n'existe pas pour ce forfait."""
    f = _forfait(catalogue, page)
    if not f:
        return None
    base = prix_base(f, formule)
    if base is None:
        return None
    saison = saison_pour(catalogue, page, depart)
    ajustement = _nombre(saison.get('ajustement')) if saison else 0
    prix_saison = max(0, arrondi(base * (100 + ajustement) / 100.0))
    promo, remise = promo_pour(catalogue, page, formule, depart, aujourdhui, prix_saison)
    return {'base': base, 'saison': saison, 'prixSaison': prix_saison,
            'promo': promo, 'remise': remise, 'prix': prix_saison - remise}


def _jours(aujourdhui, n):
    d = datetime.date.fromisoformat(aujourdhui)
    for i in range(n):
        yield (d + datetime.timedelta(days=i)).isoformat()


def a_partir_de(catalogue, page, aujourdhui, horizon=365):
    """Le plus bas prix par personne, formule par formule, sur les departs
    des `horizon` prochains jours. C'est le chiffre « a partir de » : il doit
    etre reellement atteignable, donc on le cherche date par date plutot que
    de le deduire des regles."""
    sortie = {}
    for formule in ('duo', 'solo'):
        meilleur = None
        for jour in _jours(aujourdhui, horizon):
            p = prix_par_personne(catalogue, page, formule, jour, aujourdhui)
            if p is None:
                break
            if meilleur is None or p['prix'] < meilleur['prix']:
                meilleur = dict(p, depart=jour)
        if meilleur:
            sortie[formule] = {
                'prix': meilleur['prix'],
                # le prix barre est celui du meme depart, sans la promotion :
                # un vrai prix, pas un prix de reference invente
                'avant': meilleur['prixSaison'] if meilleur['remise'] else None,
                'promo': (meilleur['promo'] or {}).get('id') if meilleur['remise'] else None,
                'depart': meilleur['depart'],
            }
    return sortie


def options_pour(catalogue, page):
    return [o for o in catalogue.get('options') or [] if _concerne(o, page)]


def devis(catalogue, demande, aujourdhui):
    """Le detail chiffre d'une demande. `demande` : page, formule, depart,
    pax, options (liste d'identifiants). Retourne un dict avec 'erreur' si
    la demande ne peut pas etre chiffree."""
    page = demande.get('page')
    formule = 'solo' if demande.get('formule') == 'solo' else 'duo'
    depart = str(demande.get('depart') or '')[:10]
    if not _forfait(catalogue, page):
        return {'erreur': 'Forfait inconnu.'}
    if not date_valide(depart):
        return {'erreur': 'Date de départ invalide.'}
    try:
        pax = int(demande.get('pax') or 1)
    except (TypeError, ValueError):
        pax = 1
    pax = max(1, min(PAX_MAX, pax))

    p = prix_par_personne(catalogue, page, formule, depart, aujourdhui)
    if p is None:
        return {'erreur': 'Cette formule n’est pas proposée pour ce forfait.'}

    nb_machines = machines(formule, pax)
    voulues = set(demande.get('options') or [])
    lignes = []
    for o in options_pour(catalogue, page):
        if o.get('id') not in voulues:
            continue
        unite = o.get('unite') if o.get('unite') in UNITES else 'reservation'
        quantite = {'personne': pax, 'machine': nb_machines}.get(unite, 1)
        prix = arrondi(_nombre(o.get('prix')))
        lignes.append({'id': o['id'], 'nom': o.get('nom', ''), 'unite': unite,
                       'quantite': quantite, 'prix': prix, 'total': prix * quantite})

    sejour = p['prix'] * pax
    total_options = sum(l['total'] for l in lignes)
    return {
        'page': page, 'formule': formule, 'depart': depart, 'pax': pax,
        'machines': nb_machines,
        'base': p['base'], 'prixSaison': p['prixSaison'], 'parPersonne': p['prix'],
        'saison': (p['saison'] or {}).get('nom'),
        'ajustement': _nombre((p['saison'] or {}).get('ajustement')),
        'promo': (p['promo'] or {}).get('nom'),
        'promoId': (p['promo'] or {}).get('id'),
        'remise': p['remise'] * pax,
        'sejourAvant': p['prixSaison'] * pax,
        'sejour': sejour,
        'options': lignes,
        'totalOptions': total_options,
        'total': sejour + total_options,
        'devise': 'CAD',
    }


def avec_euros(resultat, taux):
    """Ajoute l'equivalent en euros des montants d'un devis."""
    if not resultat or resultat.get('erreur'):
        return resultat
    r = dict(resultat)
    # somme des lignes affichees au client (voir totalEuros dans tarifs.js)
    r['totalEUR'] = (r['pax'] * euros(r['parPersonne'], taux) +
                     sum(o['quantite'] * euros(o['prix'], taux) for o in r['options']))
    r['parPersonneEUR'] = euros(r['parPersonne'], taux)
    r['taux'] = taux
    return r


def couverture_complete(catalogue, page):
    """Vrai si les saisons de ce forfait couvrent toute l'annee (le tarif de
    base ne s'applique alors jamais : inutile de l'afficher)."""
    saisons = [s for s in catalogue.get('saisons') or []
               if s.get('debut') and s.get('fin') and _concerne(s, page)]
    if not saisons:
        return False
    for mois in range(1, 13):
        for jour in range(1, JOURS_MOIS[mois - 1] + 1):
            mj = '%02d-%02d' % (mois, jour)
            if not any(dans_periode(mj, s['debut'], s['fin']) for s in saisons):
                return False
    return True


# -------------------------------------------------------------------- rendu
# Memes gabarits que blocsHTML / carteHTML dans assets/js/tarifs.js. Le
# serveur les ecrit dans les pages a chaque publication ; le script les
# recalcule a l'ouverture. Garder les deux identiques.
NBSP = ' '


def esc(v):
    return (str('' if v is None else v).replace('&', '&amp;').replace('<', '&lt;')
            .replace('>', '&gt;').replace('"', '&quot;'))


def groupes(n):
    s = str(int(round(n)))
    morceaux = []
    while len(s) > 3:
        morceaux.insert(0, s[-3:])
        s = s[:-3]
    morceaux.insert(0, s)
    return NBSP.join(morceaux)


def montant(n):
    return groupes(n) + NBSP + '€'


def date_fr(iso):
    p = str(iso or '')[:10].split('-')
    return '%s/%s/%s' % (p[2], p[1], p[0]) if len(p) == 3 else ''


def _promo_par_id(catalogue, ident):
    for p in catalogue.get('promotions') or []:
        if p.get('id') == ident:
            return p
    return None


def libelle_promo(p):
    return ((p.get('libelle') or p.get('nom') or 'Promotion') +
            (' — jusqu’au ' + date_fr(p['reserverAu']) if p.get('reserverAu') else ''))


def blocs_html(catalogue, page, aujourdhui):
    ap = a_partir_de(catalogue, page, aujourdhui)
    taux = (catalogue.get('affichage') or {}).get('taux')
    html = ''
    for formule in ('duo', 'solo'):
        a = ap.get(formule)
        if not a:
            continue
        fois = 2 if formule == 'duo' else 1
        pp = euros(a['prix'], taux)
        avant = euros(a['avant'], taux) if a['avant'] else 0
        promo = _promo_par_id(catalogue, a['promo']) if a['promo'] else None
        html += '\n      <div class="price-block" data-tarif="%s">' % formule
        html += '\n        <span class="price-from">À partir de</span>'
        if avant > pp:
            html += '\n        <s class="price-was">%s</s>' % montant(avant * fois)
        html += '\n        <strong>%s</strong>' % montant(pp * fois)
        if formule == 'duo':
            html += '\n        <span>En duo &middot; 2 personnes</span>'
            html += '\n        <em class="price-sub">soit %s par personne</em>' % montant(pp)
        else:
            html += '\n        <span>En solo &middot; 1 personne</span>'
            html += '\n        <em class="price-sub">une machine par pilote</em>'
        if promo and avant > pp:
            html += '\n        <em class="price-promo">%s</em>' % esc(libelle_promo(promo))
        html += '\n      </div>'
    return html


def minimum(catalogue, page, aujourdhui):
    """(prix par personne en $ CA, prix barre ou None, id de promo ou None)
    de la formule la moins chere — le chiffre des cartes et des metas."""
    ap = a_partir_de(catalogue, page, aujourdhui)
    choix = None
    for formule in ('duo', 'solo'):
        a = ap.get(formule)
        if a and (choix is None or a['prix'] < choix['prix']):
            choix = dict(a, formule=formule)
    return choix


def carte_html(catalogue, page, aujourdhui):
    choix = minimum(catalogue, page, aujourdhui)
    if not choix:
        return None
    taux = (catalogue.get('affichage') or {}).get('taux')
    pp = euros(choix['prix'], taux)
    avant = euros(choix['avant'], taux) if choix['avant'] else 0
    promo = _promo_par_id(catalogue, choix['promo']) if choix['promo'] and avant > pp else None
    html = '<div class="package-price">'
    html += '\n            <span class="price-label">À partir de</span>'
    if avant > pp:
        html += '\n            <s class="price-was">%s</s>' % montant(avant)
    html += ('\n            <span class="price-value">%s <span class="price-currency">€</span>'
             '<span class="price-unit">/pers.%s</span></span>'
             % (groupes(pp), ' (Solo)' if choix['formule'] == 'solo' else ''))
    if promo:
        html += '\n            <span class="price-promo-badge">%s</span>' % esc(
            promo.get('libelle') or promo.get('nom') or 'Promotion')
    html += '\n          </div>'
    return html


def mention(affichage, taxes_incluses=False, texte_libre=''):
    """La phrase qui accompagne tout prix en euros. Un texte saisi dans les
    Reglages du panel la remplace entierement."""
    if (texte_libre or '').strip():
        return texte_libre.strip()
    taux = float(affichage.get('taux') or 0)
    releve = date_fr(affichage.get('releve'))
    base = 'Prix indicatifs en euros, convertis depuis le dollar canadien'
    if taux:
        base += ' (1 € = %s $ CA%s)' % (
            ('%.2f' % taux).replace('.', ','), ', taux du ' + releve if releve else '')
    return (base + '. Facturation en dollars canadiens ; ' +
            ('taxes incluses.' if taxes_incluses else 'TPS et TVQ en sus.'))
