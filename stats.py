# -*- coding: utf-8 -*-
"""Statistiques du site — mesure d'audience sans cookie.

Le traceur (assets/js/stats.js) envoie trois sortes d'evenements :

    vue  une page affichee (chemin, provenance, langue, fuseau, ecran)
    fin  la meme page quittee (temps passe, profondeur de lecture)
    evt  une action qui compte : clic sur le telephone, estimation d'un
         sejour, demande de devis envoyee, commande...

Ce qu'on garde, et ce qu'on ne garde pas :

  - Pas de cookie, rien d'ecrit chez le visiteur. Il n'y a donc pas de
    bandeau de consentement a afficher.
  - L'adresse IP n'est jamais enregistree. Elle sert, avec le navigateur, a
    calculer un identifiant de visiteur haché avec un sel qui change chaque
    jour et que l'on jette ensuite : on peut compter les visiteurs d'une
    journee, on ne peut pas suivre une personne d'un jour a l'autre, ni
    remonter a son adresse.
  - Le pays est deduit du fuseau horaire du navigateur (Europe/Paris ->
    France), pas de l'adresse IP.
  - Les visites de l'equipe (compte admin connecte) et les robots ne sont
    pas comptes.

Les evenements bruts vivent dans data/stats/AAAA-MM.jsonl (une ligne par
evenement), ignores par git et jamais servis par serve.py. Ils sont effaces
apres CONSERVATION_MOIS mois.

Le jour ou le site passe sur un hebergeur en ligne, c'est ce module qu'il
faudra porter (une table et deux requetes) : le format des evenements et
celui du resume renvoye au panel ne changent pas.
"""
import collections
import datetime
import glob
import hashlib
import io
import json
import os
import re
import secrets
import threading
import time
import urllib.parse

RACINE = os.path.dirname(os.path.abspath(__file__))
DOSSIER = os.path.join(RACINE, 'data', 'stats')
FICHIER_SEL = os.path.join(DOSSIER, 'sel.json')

TAILLE_MAX = 4096                  # octets par evenement
CONSERVATION_MOIS = 25             # comme la plupart des outils d'audience
SESSION_MINUTES = 30               # au-dela, une nouvelle visite commence
LIMITE_MINUTE = 120                # evenements par visiteur et par minute
DIRECT_MINUTES = 5

EVENEMENTS = {
    'clic_tel': 'Clic sur le téléphone',
    'clic_mail': 'Clic sur le courriel',
    'clic_reserver': 'Clic « Réserver »',
    'estimation': 'Estimation d’un séjour',
    'devis_envoye': 'Demande de devis envoyée',
    'contact_envoye': 'Formulaire de contact envoyé',
    'inscription': 'Compte créé',
    'commande_envoyee': 'Commande boutique envoyée',
    'clic_commander': 'Clic « Commander » (boutique)',
    'sortie': 'Lien vers un autre site',
}
# Ce qui fait d'une visite une visite « utile » : un contact pris.
OBJECTIFS = ('devis_envoye', 'contact_envoye', 'commande_envoyee', 'clic_tel', 'clic_mail')

_verrou = threading.RLock()
_compteurs = {}                    # limite de debit : cle -> (minute, nombre)
_derniere_purge = [None]

RE_ROBOT = re.compile(
    r'bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|monitor|'
    r'python|curl|wget|httpclient|java/|go-http|okhttp|axios|node-fetch|'
    r'facebookexternalhit|embedly|whatsapp|telegram|discord|vkshare|pinterest|'
    r'scrapy|phantom|selenium|puppeteer|playwright', re.I)


# ------------------------------------------------------------------ outils
def _maintenant():
    return datetime.datetime.now()


def _texte(v, maxi=200):
    return str(v)[:maxi] if v is not None else ''


def _entier(v, mini, maxi):
    try:
        n = int(float(v))
    except (TypeError, ValueError):
        return None
    return max(mini, min(maxi, n))


def _sel_du_jour(jour):
    """Le sel du jour, cree au premier evenement et oublie le lendemain.

    Garde sur disque pour qu'un redemarrage du serveur en pleine journee ne
    compte pas deux fois les memes visiteurs ; jamais plus d'un jour."""
    with _verrou:
        try:
            with io.open(FICHIER_SEL, encoding='utf-8') as f:
                d = json.load(f)
            if d.get('jour') == jour and d.get('sel'):
                return d['sel']
        except Exception:
            pass
        os.makedirs(DOSSIER, exist_ok=True)
        sel = secrets.token_hex(16)
        temporaire = FICHIER_SEL + '.tmp'
        with io.open(temporaire, 'w', encoding='utf-8') as f:
            json.dump({'jour': jour, 'sel': sel}, f)
        os.replace(temporaire, FICHIER_SEL)
        return sel


def _visiteur(jour, ip, ua, hote):
    brut = '|'.join((_sel_du_jour(jour), ip or '', ua or '', hote or ''))
    return hashlib.sha256(brut.encode('utf-8')).hexdigest()[:16]


def _trop_rapide(cle, minute):
    with _verrou:
        m, n = _compteurs.get(cle, (minute, 0))
        if m != minute:
            m, n = minute, 0
        n += 1
        _compteurs[cle] = (m, n)
        if len(_compteurs) > 5000:                     # menage
            for k in [k for k, v in _compteurs.items() if v[0] != minute]:
                _compteurs.pop(k, None)
        return n > LIMITE_MINUTE


# ------------------------------------------------- navigateur, appareil, pays
def appareil(ua, largeur):
    u = ua or ''
    if re.search(r'iPad|Tablet|Kindle|Silk|PlayBook', u) or \
       (re.search(r'Android', u) and not re.search(r'Mobile', u)):
        return 'Tablette'
    if re.search(r'Mobi|iPhone|iPod|Android.*Mobile|Windows Phone', u):
        return 'Mobile'
    if largeur and largeur < 768:
        return 'Mobile'
    return 'Ordinateur'


def navigateur(ua):
    u = ua or ''
    for motif, nom in ((r'Edg/|EdgA/|EdgiOS/', 'Edge'), (r'OPR/|Opera', 'Opera'),
                       (r'SamsungBrowser', 'Samsung Internet'), (r'Firefox/|FxiOS/', 'Firefox'),
                       (r'Chrome/|CriOS/', 'Chrome'), (r'Safari/', 'Safari')):
        if re.search(motif, u):
            return nom
    return 'Autre'


def systeme(ua):
    u = ua or ''
    for motif, nom in ((r'iPhone|iPad|iPod', 'iOS'), (r'Android', 'Android'),
                       (r'CrOS', 'ChromeOS'), (r'Windows', 'Windows'),
                       (r'Mac OS X|Macintosh', 'macOS'), (r'Linux', 'Linux')):
        if re.search(motif, u):
            return nom
    return 'Autre'


FUSEAUX = {
    'Europe/Paris': 'France', 'Indian/Reunion': 'France', 'America/Martinique': 'France',
    'America/Guadeloupe': 'France', 'America/Cayenne': 'France', 'Pacific/Noumea': 'France',
    'Pacific/Tahiti': 'France', 'Indian/Mayotte': 'France', 'America/Miquelon': 'France',
    'Europe/Brussels': 'Belgique', 'Europe/Zurich': 'Suisse', 'Europe/Luxembourg': 'Luxembourg',
    'Europe/Monaco': 'Monaco', 'Europe/London': 'Royaume-Uni', 'Europe/Dublin': 'Irlande',
    'Europe/Berlin': 'Allemagne', 'Europe/Madrid': 'Espagne', 'Europe/Rome': 'Italie',
    'Europe/Amsterdam': 'Pays-Bas', 'Europe/Lisbon': 'Portugal', 'Europe/Vienna': 'Autriche',
    'Europe/Stockholm': 'Suède', 'Europe/Oslo': 'Norvège', 'Europe/Copenhagen': 'Danemark',
    'Europe/Helsinki': 'Finlande', 'Europe/Warsaw': 'Pologne', 'Europe/Prague': 'Tchéquie',
    'Africa/Casablanca': 'Maroc', 'Africa/Algiers': 'Algérie', 'Africa/Tunis': 'Tunisie',
    'Africa/Dakar': 'Sénégal', 'Africa/Abidjan': 'Côte d’Ivoire',
    'America/New_York': 'États-Unis', 'America/Chicago': 'États-Unis',
    'America/Denver': 'États-Unis', 'America/Los_Angeles': 'États-Unis',
    'America/Phoenix': 'États-Unis', 'America/Anchorage': 'États-Unis',
    'America/Detroit': 'États-Unis', 'Pacific/Honolulu': 'États-Unis',
    'America/Mexico_City': 'Mexique', 'America/Sao_Paulo': 'Brésil',
    'Asia/Tokyo': 'Japon', 'Australia/Sydney': 'Australie',
}
for _z in ('Toronto', 'Montreal', 'Vancouver', 'Edmonton', 'Winnipeg', 'Halifax', 'Regina',
           'St_Johns', 'Moncton', 'Whitehorse', 'Iqaluit', 'Yellowknife', 'Glace_Bay',
           'Goose_Bay', 'Thunder_Bay', 'Nipigon', 'Rainy_River', 'Swift_Current',
           'Dawson_Creek', 'Fort_Nelson', 'Cambridge_Bay', 'Rankin_Inlet', 'Blanc-Sablon',
           'Atikokan', 'Creston', 'Inuvik', 'Dawson', 'Resolute'):
    FUSEAUX['America/' + _z] = 'Canada'

REGIONS = {'FR': 'France', 'CA': 'Canada', 'BE': 'Belgique', 'CH': 'Suisse', 'LU': 'Luxembourg',
           'US': 'États-Unis', 'GB': 'Royaume-Uni', 'DE': 'Allemagne', 'ES': 'Espagne',
           'IT': 'Italie', 'NL': 'Pays-Bas', 'MA': 'Maroc', 'MC': 'Monaco'}

LANGUES = {'fr': 'Français', 'en': 'Anglais', 'de': 'Allemand', 'es': 'Espagnol',
           'it': 'Italien', 'nl': 'Néerlandais', 'pt': 'Portugais'}


def pays(fuseau, langue):
    if fuseau in FUSEAUX:
        return FUSEAUX[fuseau]
    region = (langue or '').replace('_', '-').split('-')[1:2]
    if region and region[0].upper() in REGIONS:
        return REGIONS[region[0].upper()]
    return 'Autre / inconnu'


def langue(code):
    c = (code or '').split('-')[0].lower()
    return LANGUES.get(c, 'Autre') if c else 'Inconnue'


# --------------------------------------------------------- provenance
MOTEURS = (('google.', 'Google'), ('bing.', 'Bing'), ('duckduckgo.', 'DuckDuckGo'),
           ('qwant.', 'Qwant'), ('ecosia.', 'Ecosia'), ('yahoo.', 'Yahoo'),
           ('search.brave', 'Brave'), ('yandex.', 'Yandex'))
RESEAUX = (('facebook.', 'Facebook'), ('fb.', 'Facebook'), ('m.facebook', 'Facebook'),
           ('instagram.', 'Instagram'), ('l.instagram', 'Instagram'),
           ('youtube.', 'YouTube'), ('tiktok.', 'TikTok'), ('linkedin.', 'LinkedIn'),
           ('t.co', 'X (Twitter)'), ('twitter.', 'X (Twitter)'), ('x.com', 'X (Twitter)'),
           ('pinterest.', 'Pinterest'), ('reddit.', 'Reddit'))


def domaine(url):
    try:
        d = urllib.parse.urlparse(url or '').hostname or ''
    except ValueError:
        return ''
    return d[4:] if d.startswith('www.') else d


def source(ref_domaine, utm_source):
    """(source, canal) : d'ou vient la visite."""
    if utm_source:
        s = utm_source.strip().lower()
        for motif, nom in MOTEURS + RESEAUX:
            if s.startswith(motif.rstrip('.')):
                return nom, 'Campagne'
        return utm_source.strip()[:60], 'Campagne'
    if not ref_domaine:
        return 'Accès direct', 'Direct'
    for motif, nom in MOTEURS:
        if motif in ref_domaine:
            return nom, 'Moteur de recherche'
    for motif, nom in RESEAUX:
        if ref_domaine.startswith(motif) or ('.' + motif) in ref_domaine:
            return nom, 'Réseaux sociaux'
    if 'mail.' in ref_domaine or 'outlook' in ref_domaine:
        return 'Messagerie', 'Courriel'
    return ref_domaine, 'Sites référents'


def _chemin(p):
    p = _texte(p, 200).split('?')[0].split('#')[0] or '/'
    if not p.startswith('/'):
        p = '/' + p
    if p.endswith('/'):
        p += 'index.html'
    return p


# ----------------------------------------------------------------- collecte
def _fichier(mois):
    return os.path.join(DOSSIER, mois + '.jsonl')


def recevoir(corps, ip, ua, role, hote):
    """Enregistre un evenement envoye par le traceur. Retourne vrai s'il a
    ete garde. Ne leve jamais pour une entree douteuse : il l'ignore."""
    if not isinstance(corps, dict) or role == 'admin':
        return False
    if not ua or RE_ROBOT.search(ua):
        return False
    t = corps.get('t')
    if t not in ('vue', 'fin', 'evt'):
        return False

    maintenant = _maintenant()
    jour = maintenant.strftime('%Y-%m-%d')
    v = _visiteur(jour, ip, ua, (hote or '').split(':')[0])
    if _trop_rapide(v, maintenant.strftime('%Y%m%d%H%M')):
        return False

    e = {'ts': maintenant.strftime('%Y-%m-%dT%H:%M:%S'), 'v': v, 't': t,
         'p': _chemin(corps.get('p')), 'pv': _texte(corps.get('pv'), 24)}

    if t == 'vue':
        ref = domaine(corps.get('r'))
        ici = domaine('//' + (hote or ''))
        if ref and ici and (ref == ici or ref.endswith('.' + ici)):
            ref = ''                                   # navigation interne
        q = corps.get('q') if isinstance(corps.get('q'), dict) else {}
        src, canal = source(ref, _texte(q.get('s'), 80))
        largeur = _entier(corps.get('w'), 0, 10000)
        e.update({
            'ref': ref, 'src': src, 'canal': canal,
            'med': _texte(q.get('m'), 60), 'camp': _texte(q.get('c'), 80),
            'pays': pays(_texte(corps.get('z'), 60), _texte(corps.get('l'), 20)),
            'lang': langue(_texte(corps.get('l'), 20)),
            'app': appareil(ua, largeur), 'nav': navigateur(ua), 'os': systeme(ua),
        })
    elif t == 'fin':
        e['d'] = _entier(corps.get('d'), 0, 2 * 3600 * 1000) or 0
        e['sc'] = _entier(corps.get('sc'), 0, 100) or 0
    else:
        nom = corps.get('n')
        if nom not in EVENEMENTS:
            return False
        e['n'] = nom
        x = corps.get('x') if isinstance(corps.get('x'), dict) else {}
        if x.get('forfait'):
            e['forfait'] = os.path.basename(_texte(x['forfait'], 80))
        if x.get('cible'):
            e['cible'] = domaine(_texte(x['cible'], 200)) or _texte(x['cible'], 60)

    with _verrou:
        os.makedirs(DOSSIER, exist_ok=True)
        with io.open(_fichier(maintenant.strftime('%Y-%m')), 'a', encoding='utf-8') as f:
            f.write(json.dumps(e, ensure_ascii=False, separators=(',', ':')) + '\n')
        if _derniere_purge[0] != jour:
            _derniere_purge[0] = jour
            purger()
    return True


def purger(mois=CONSERVATION_MOIS, aujourdhui=None):
    """Efface les fichiers de plus de `mois` mois. Retourne les supprimes."""
    d = aujourdhui or datetime.date.today()
    limite = (d.year * 12 + d.month - 1) - mois
    supprimes = []
    for chemin in glob.glob(os.path.join(DOSSIER, '*.jsonl')):
        nom = os.path.basename(chemin)[:7]
        try:
            a, m = int(nom[:4]), int(nom[5:7])
        except ValueError:
            continue
        if a * 12 + m - 1 < limite:
            os.remove(chemin)
            supprimes.append(nom)
    return supprimes


# ------------------------------------------------------------------ lecture
def _lire(du, au):
    """Les evenements dont la date est dans [du, au] (AAAA-MM-JJ)."""
    mois = []
    d = datetime.date.fromisoformat(du).replace(day=1)
    fin = datetime.date.fromisoformat(au)
    while d <= fin:
        mois.append(d.strftime('%Y-%m'))
        d = (d + datetime.timedelta(days=32)).replace(day=1)
    sortie = []
    for m in mois:
        try:
            with io.open(_fichier(m), encoding='utf-8') as f:
                for ligne in f:
                    try:
                        e = json.loads(ligne)
                    except ValueError:
                        continue
                    if du <= e.get('ts', '')[:10] <= au:
                        sortie.append(e)
        except FileNotFoundError:
            continue
    sortie.sort(key=lambda e: e.get('ts', ''))
    return sortie


def _est_forfait(p):
    nom = p.rsplit('/', 1)[-1]
    return nom.startswith('raid-') or nom.startswith('forfait-')


def _sessions(evenements):
    """Regroupe les evenements en visites : meme visiteur, sans pause de
    plus de SESSION_MINUTES minutes."""
    par_visiteur = collections.defaultdict(list)
    for e in evenements:
        par_visiteur[e['v']].append(e)
    sessions = []
    ecart = SESSION_MINUTES * 60
    for v, liste in par_visiteur.items():
        courante, dernier = None, None
        for e in liste:
            t = time.mktime(time.strptime(e['ts'], '%Y-%m-%dT%H:%M:%S'))
            if courante is None or t - dernier > ecart:
                courante = {'v': v, 'evts': []}
                sessions.append(courante)
            courante['evts'].append(e)
            dernier = t
    resultat = []
    for s in sessions:
        vues = [e for e in s['evts'] if e['t'] == 'vue']
        if not vues:
            continue                                # que des « fin » orphelines
        fins = dict((e.get('pv'), e) for e in s['evts'] if e['t'] == 'fin')
        evts = [e for e in s['evts'] if e['t'] == 'evt']
        premiere = vues[0]
        resultat.append({
            'v': s['v'], 'debut': premiere['ts'], 'vues': vues, 'evts': evts,
            'entree': premiere['p'], 'sortie': vues[-1]['p'],
            'src': premiere.get('src', 'Accès direct'), 'canal': premiere.get('canal', 'Direct'),
            'ref': premiere.get('ref', ''), 'camp': premiere.get('camp', ''),
            'med': premiere.get('med', ''),
            'pays': premiere.get('pays', 'Autre / inconnu'), 'lang': premiere.get('lang', 'Inconnue'),
            'app': premiere.get('app', 'Ordinateur'), 'nav': premiere.get('nav', 'Autre'),
            'os': premiere.get('os', 'Autre'),
            'duree': sum((fins.get(e.get('pv')) or {}).get('d', 0) for e in vues) / 1000.0,
            'noms': set(e['n'] for e in evts),
            'fins': fins,
        })
    return resultat


def _indicateurs(sessions):
    nb = len(sessions)
    vues = sum(len(s['vues']) for s in sessions)
    rebonds = sum(1 for s in sessions if len(s['vues']) == 1 and not s['evts'])
    converties = sum(1 for s in sessions if s['noms'] & set(OBJECTIFS))
    return {
        'visiteurs': len(set(s['v'] for s in sessions)),
        'visites': nb,
        'pagesVues': vues,
        'pagesParVisite': round(vues / nb, 2) if nb else 0,
        'dureeMoyenne': round(sum(s['duree'] for s in sessions) / nb) if nb else 0,
        'rebond': round(100.0 * rebonds / nb, 1) if nb else 0,
        'conversions': converties,
        'tauxConversion': round(100.0 * converties / nb, 2) if nb else 0,
        'demandes': sum(1 for s in sessions for e in s['evts'] if e['n'] == 'devis_envoye'),
    }


def _repartition(sessions, cle, limite=25):
    compte = collections.OrderedDict()
    for s in sessions:
        k = s.get(cle) or '—'
        c = compte.setdefault(k, {'nom': k, 'visites': 0, 'visiteurs': set(), 'conversions': 0})
        c['visites'] += 1
        c['visiteurs'].add(s['v'])
        if s['noms'] & set(OBJECTIFS):
            c['conversions'] += 1
    lignes = [dict(c, visiteurs=len(c['visiteurs'])) for c in compte.values()]
    lignes.sort(key=lambda c: (-c['visites'], c['nom']))
    return lignes[:limite]


def _serie(sessions, du, au):
    d0 = datetime.date.fromisoformat(du)
    d1 = datetime.date.fromisoformat(au)
    jours = (d1 - d0).days + 1
    if jours == 1:
        pas, cles = 'heure', ['%02d' % h for h in range(24)]
        cle_de = lambda ts: ts[11:13]
    elif jours <= 120:
        pas = 'jour'
        cles = [(d0 + datetime.timedelta(days=i)).isoformat() for i in range(jours)]
        cle_de = lambda ts: ts[:10]
    else:
        pas, cles, m = 'mois', [], d0.replace(day=1)
        while m <= d1:
            cles.append(m.strftime('%Y-%m'))
            m = (m + datetime.timedelta(days=32)).replace(day=1)
        cle_de = lambda ts: ts[:7]
    points = collections.OrderedDict(
        (k, {'cle': k, 'visiteurs': set(), 'visites': 0, 'pagesVues': 0, 'conversions': 0})
        for k in cles)
    for s in sessions:
        p = points.get(cle_de(s['debut']))
        if p is None:
            continue
        p['visites'] += 1
        p['visiteurs'].add(s['v'])
        p['pagesVues'] += len(s['vues'])
        if s['noms'] & set(OBJECTIFS):
            p['conversions'] += 1
    return pas, [dict(p, visiteurs=len(p['visiteurs'])) for p in points.values()]


def _pages(sessions):
    pages = {}
    for s in sessions:
        for i, e in enumerate(s['vues']):
            p = pages.setdefault(e['p'], {'page': e['p'], 'vues': 0, 'visiteurs': set(),
                                          'duree': 0, 'nbDuree': 0, 'scroll': 0,
                                          'entrees': 0, 'sorties': 0})
            p['vues'] += 1
            p['visiteurs'].add(s['v'])
            fin = s['fins'].get(e.get('pv'))
            if fin and fin.get('d'):
                p['duree'] += fin['d'] / 1000.0
                p['nbDuree'] += 1
                p['scroll'] += fin.get('sc', 0)
            if i == 0:
                p['entrees'] += 1
            if i == len(s['vues']) - 1:
                p['sorties'] += 1
    lignes = []
    for p in pages.values():
        n = p.pop('nbDuree')
        lignes.append(dict(p, visiteurs=len(p['visiteurs']),
                           duree=round(p['duree'] / n) if n else 0,
                           scroll=round(p['scroll'] / n) if n else 0))
    lignes.sort(key=lambda p: (-p['vues'], p['page']))
    return lignes[:60]


def _forfaits(sessions):
    par = {}

    def ligne(page):
        return par.setdefault(page, {'page': page, 'vues': 0, 'visiteurs': set(),
                                     'estimations': 0, 'clicsReserver': 0, 'demandes': 0})
    for s in sessions:
        for e in s['vues']:
            if _est_forfait(e['p']):
                l = ligne(e['p'].rsplit('/', 1)[-1])
                l['vues'] += 1
                l['visiteurs'].add(s['v'])
        for e in s['evts']:
            f = e.get('forfait')
            if not f:
                continue
            l = ligne(f)
            if e['n'] == 'estimation':
                l['estimations'] += 1
            elif e['n'] == 'clic_reserver':
                l['clicsReserver'] += 1
            elif e['n'] == 'devis_envoye':
                l['demandes'] += 1
    lignes = []
    for l in par.values():
        nb = len(l['visiteurs'])
        lignes.append(dict(l, visiteurs=nb,
                           taux=round(100.0 * l['demandes'] / nb, 1) if nb else 0))
    lignes.sort(key=lambda l: (-l['vues'], l['page']))
    return lignes


def _entonnoir(sessions):
    etapes = [
        ('Visites', lambda s: True),
        ('Ont consulté un forfait', lambda s: any(_est_forfait(e['p']) for e in s['vues'])),
        ('Ont estimé ou cliqué « Réserver »',
         lambda s: bool(s['noms'] & {'estimation', 'clic_reserver'})),
        ('Ont envoyé une demande', lambda s: 'devis_envoye' in s['noms']),
    ]
    sortie, precedent = [], None
    for nom, test in etapes:
        n = sum(1 for s in sessions if test(s))
        sortie.append({'etape': nom, 'visites': n,
                       'depuisPrecedente': round(100.0 * n / precedent, 1) if precedent else None})
        precedent = n
    return sortie


def _evenements(sessions):
    compte = {}
    for s in sessions:
        for nom in s['noms']:
            compte.setdefault(nom, {'nom': nom, 'libelle': EVENEMENTS.get(nom, nom),
                                    'total': 0, 'visites': 0})['visites'] += 1
        for e in s['evts']:
            compte[e['n']]['total'] += 1
    lignes = sorted(compte.values(), key=lambda c: -c['total'])
    sorties = collections.Counter(e.get('cible') or '?' for s in sessions for e in s['evts']
                                  if e['n'] == 'sortie')
    return lignes, [{'nom': k, 'clics': n} for k, n in sorties.most_common(15)]


def _heures(sessions):
    grille = [[0] * 24 for _ in range(7)]          # lundi = 0
    for s in sessions:
        d = datetime.datetime.strptime(s['debut'], '%Y-%m-%dT%H:%M:%S')
        grille[d.weekday()][d.hour] += 1
    return grille


def resume(du, au):
    """Tout ce que le tableau de bord affiche pour la periode [du, au], avec
    les indicateurs de la periode precedente de meme longueur pour comparer."""
    d0, d1 = datetime.date.fromisoformat(du), datetime.date.fromisoformat(au)
    longueur = (d1 - d0).days + 1
    p1 = d0 - datetime.timedelta(days=1)
    p0 = p1 - datetime.timedelta(days=longueur - 1)

    sessions = _sessions(_lire(du, au))
    avant = _sessions(_lire(p0.isoformat(), p1.isoformat()))
    pas, serie = _serie(sessions, du, au)
    _pas, serie_avant = _serie(avant, p0.isoformat(), p1.isoformat())
    evenements, sorties = _evenements(sessions)

    campagnes = [c for c in _repartition(
        [dict(s, cle='%s / %s' % (s['src'], s['camp'] or '—')) for s in sessions
         if s['canal'] == 'Campagne'], 'cle')]

    return {
        'du': du, 'au': au, 'precedente': {'du': p0.isoformat(), 'au': p1.isoformat()},
        'indicateurs': _indicateurs(sessions),
        'indicateursAvant': _indicateurs(avant),
        'pas': pas, 'serie': serie, 'serieAvant': serie_avant,
        'pages': _pages(sessions),
        'entrees': _repartition(sessions, 'entree', 15),
        'canaux': _repartition(sessions, 'canal'),
        'sources': _repartition(sessions, 'src'),
        'referents': [r for r in _repartition(sessions, 'ref') if r['nom'] != '—'],
        'campagnes': campagnes,
        'pays': _repartition(sessions, 'pays'),
        'langues': _repartition(sessions, 'lang'),
        'appareils': _repartition(sessions, 'app'),
        'navigateurs': _repartition(sessions, 'nav'),
        'systemes': _repartition(sessions, 'os'),
        'evenements': evenements,
        'sorties': sorties,
        'entonnoir': _entonnoir(sessions),
        'forfaits': _forfaits(sessions),
        'heures': _heures(sessions),
        'conservationMois': CONSERVATION_MOIS,
    }


def direct():
    """Qui est sur le site en ce moment (evenements des 5 dernieres minutes)."""
    maintenant = _maintenant()
    limite = (maintenant - datetime.timedelta(minutes=DIRECT_MINUTES)).strftime('%Y-%m-%dT%H:%M:%S')
    jour = maintenant.strftime('%Y-%m-%d')
    recents = [e for e in _lire(jour, jour) if e['ts'] >= limite]
    derniere_page, source_de = {}, {}
    for e in recents:
        if e['t'] == 'vue':
            derniere_page[e['v']] = e['p']
            source_de.setdefault(e['v'], e.get('src', 'Accès direct'))
    visiteurs = set(e['v'] for e in recents)
    pages = collections.Counter(derniere_page.values())
    sources = collections.Counter(source_de.values())
    return {'visiteurs': len(visiteurs), 'minutes': DIRECT_MINUTES,
            'pages': [{'nom': k, 'visiteurs': n} for k, n in pages.most_common(10)],
            'sources': [{'nom': k, 'visiteurs': n} for k, n in sources.most_common(5)],
            'heure': maintenant.strftime('%H:%M:%S')}
