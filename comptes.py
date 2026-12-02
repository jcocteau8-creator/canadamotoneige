# -*- coding: utf-8 -*-
"""Comptes clients — backend local du serveur de developpement.

Fournit ce que Supabase fournira en ligne : inscription, connexion, session,
demandes de devis et commandes boutique. Tout vit dans un seul fichier,
data/comptes.json, ignore par git (il contient de vrais mots de passe haches).

Le site n'a pas besoin de savoir lequel des deux repond : assets/js/auth.js
choisit Supabase si supabase-config.js est rempli, sinon cette API locale.

Gerer les comptes depuis le terminal :

    python comptes.py creer <courriel> <mot de passe> [prenom] [nom]
    python comptes.py admin <courriel>          # donne les droits admin
    python comptes.py client <courriel>         # les retire
    python comptes.py motdepasse <courriel> <nouveau mot de passe>
    python comptes.py liste

Un compte admin se connecte sur la page Mon compte du site, comme un client :
c'est son role qui fait apparaitre l'administration a la place du tableau de
bord. Il n'y a pas d'adresse de connexion separee.

AVERTISSEMENT : outil de developpement local, comme serve.py. Les mots de
passe sont haches (PBKDF2-SHA256, 240 000 iterations), mais rien ici n'est
durci pour la mise en ligne : pas de HTTPS, pas de courriel de verification,
pas de limitation des tentatives. Ne l'exposez pas sur Internet.
"""
import datetime
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import sys
import threading
import time
import uuid

import tarifs

RACINE = os.path.dirname(os.path.abspath(__file__))
FICHIER = os.path.join(RACINE, 'data', 'donnees.json')
ANCIEN_FICHIER = os.path.join(RACINE, 'data', 'comptes.json')   # avant le panel de gestion

COOKIE = 'cm_session'
DUREE_SESSION = 30 * 24 * 3600   # 30 jours
ITERATIONS = 240000
MDP_MINI = 6
RE_EMAIL = re.compile(r'^[^@\s]+@[^@\s.]+\.[^@\s]+$')

# ThreadingTCPServer sert plusieurs requetes en parallele : sans ce verrou,
# deux inscriptions simultanees se reecriraient l'une l'autre.
_verrou = threading.RLock()


# --------------------------------------------------------------- stockage
# Un seul fichier pour tout le site : les comptes ET les donnees du panel de
# gestion. Un seul fichier, c'est un seul verrou et une seule ecriture
# atomique — donc jamais deux moities de verite qui divergent.
COLLECTIONS = ('clients', 'reservations', 'commandes', 'forfaits', 'compta',
               'employes', 'formations', 'heures', 'stock', 'machines',
               # tarification (voir tarifs.py)
               'saisons', 'promotions', 'options')

REGLAGES_DEFAUT = {'devise': 'CAD', 'tauxEUR': 1.47, 'tps': 5.0, 'tvq': 9.975,
                   'acompte': 50, 'soldeJours': 90, 'devisJours': 20,
                   # d'ou vient le taux de change et quand il a ete releve
                   'tauxEUR_maj': '', 'tauxEUR_source': '', 'tauxEUR_auto': True,
                   # la phrase sous les prix en euros (vide = texte automatique)
                   'prixMention': '', 'taxesIncluses': False}


def _vide():
    d = {'utilisateurs': [], 'sessions': {}, 'reglages': dict(REGLAGES_DEFAUT)}
    for c in COLLECTIONS:
        d[c] = []
    return d


def _lire():
    d = _vide()
    charge = None
    for chemin in (FICHIER, ANCIEN_FICHIER):      # migration silencieuse
        try:
            with io.open(chemin, encoding='utf-8') as f:
                charge = json.load(f)
            break
        except Exception:
            continue
    if isinstance(charge, dict):
        for cle, defaut in _vide().items():
            if isinstance(charge.get(cle), type(defaut)):
                d[cle] = charge[cle]
        d['reglages'] = dict(REGLAGES_DEFAUT, **d['reglages'])
    return d


def _ecrire(d):
    os.makedirs(os.path.dirname(FICHIER), exist_ok=True)
    temporaire = FICHIER + '.tmp'
    with io.open(temporaire, 'w', encoding='utf-8') as f:
        json.dump(d, f, ensure_ascii=False, indent=1)
    os.replace(temporaire, FICHIER)   # ecriture atomique


def _purger_sessions(d):
    maintenant = time.time()
    d['sessions'] = dict((j, s) for j, s in d['sessions'].items()
                         if isinstance(s, dict) and s.get('expire', 0) > maintenant)


# ------------------------------------------------------------ mots de passe
def _hacher(mdp, sel=None):
    sel = sel or secrets.token_hex(16)
    brut = hashlib.pbkdf2_hmac('sha256', mdp.encode('utf-8'), sel.encode('ascii'), ITERATIONS)
    return 'pbkdf2_sha256$%d$%s$%s' % (ITERATIONS, sel, brut.hex())


def _verifier(mdp, stocke):
    try:
        _algo, iterations, sel, attendu = str(stocke).split('$')
        brut = hashlib.pbkdf2_hmac('sha256', mdp.encode('utf-8'), sel.encode('ascii'), int(iterations))
    except Exception:
        return False
    return hmac.compare_digest(brut.hex(), attendu)


# --------------------------------------------------------------- utilisateurs
def _par_email(d, email):
    email = (email or '').strip().lower()
    for u in d['utilisateurs']:
        if u.get('email') == email:
            return u
    return None


def _par_id(d, uid):
    for u in d['utilisateurs']:
        if u.get('id') == uid:
            return u
    return None


def _public(u):
    """La fiche telle que la voit le navigateur : jamais le hachage."""
    if not u:
        return None
    return {'id': u['id'], 'email': u['email'], 'prenom': u.get('prenom', ''),
            'nom': u.get('nom', ''), 'role': u.get('role', 'client'),
            'created_at': u.get('created_at')}


def _horodatage():
    return time.strftime('%Y-%m-%dT%H:%M:%S')


def _fiche_client(d, u):
    """La fiche client du panel qui correspond a ce compte, creee au besoin.

    Depuis la fusion avec le panel de gestion, `client_id` designe TOUJOURS
    une fiche de la collection `clients`, jamais un compte. Sans cette
    regle, une reservation deposee depuis le site et une reservation saisie
    dans le panel ne parleraient pas de la meme chose — et le client ne
    retrouverait plus ses propres demandes.

    Import au pied : gestion.py importe ce module.
    """
    if not u:
        return None
    try:
        import gestion
        gestion._synchroniser_clients(d)
        return gestion._client_du_compte(d, u['id'])
    except Exception:
        return None


def _ids_client(d, u):
    """Les identifiants sous lesquels les lignes de ce client ont pu etre
    ecrites : sa fiche, et son compte pour celles d'avant la fusion."""
    fiche = _fiche_client(d, u)
    return [i for i in ((fiche or {}).get('id'), u['id']) if i]


def _ouvrir_session(d, uid):
    jeton = secrets.token_urlsafe(32)
    d['sessions'][jeton] = {'uid': uid, 'expire': time.time() + DUREE_SESSION}
    return jeton


def _utilisateur_du_jeton(d, jeton):
    s = d['sessions'].get(jeton or '')
    if not isinstance(s, dict) or s.get('expire', 0) <= time.time():
        return None
    return _par_id(d, s.get('uid'))


# ------------------------------------------------------------------- routes
# Chaque route retourne (code, objet_json, cookie).
# cookie vaut ('pose', jeton), ('efface',) ou None.

def _erreur(code, message):
    return code, {'error': message}, None


def _inscription(d, corps):
    email = (corps.get('email') or '').strip().lower()
    mdp = corps.get('password') or ''
    if not RE_EMAIL.match(email):
        return _erreur(400, "Ce courriel ne semble pas valide.")
    if len(mdp) < MDP_MINI:
        return _erreur(400, "Le mot de passe doit faire au moins %d caractères." % MDP_MINI)
    if _par_email(d, email):
        return _erreur(409, "Un compte existe déjà avec ce courriel.")

    u = {
        'id': str(uuid.uuid4()),
        'email': email,
        'prenom': (corps.get('prenom') or '').strip(),
        'nom': (corps.get('nom') or '').strip(),
        'role': 'client',
        'mdp': _hacher(mdp),
        'created_at': _horodatage(),
    }
    d['utilisateurs'].append(u)
    jeton = _ouvrir_session(d, u['id'])
    return 201, {'user': _public(u), 'profile': _public(u)}, ('pose', jeton)


def _connexion(d, corps):
    u = _par_email(d, corps.get('email'))
    # Meme message dans les deux cas : ne pas reveler quels courriels ont
    # un compte.
    if not u or not _verifier(corps.get('password') or '', u.get('mdp')):
        return _erreur(401, "Courriel ou mot de passe incorrect.")
    jeton = _ouvrir_session(d, u['id'])
    return 200, {'user': _public(u), 'profile': _public(u)}, ('pose', jeton)


CHAMPS_RESA = ('forfait_page', 'forfait_nom', 'debut', 'message')
CHAMPS_CMD = ('article', 'variante')
STATUTS_RESA = ('devis', 'confirmee', 'soldee', 'terminee', 'annulee')
STATUTS_CMD = ('paiement_attente', 'payee', 'preparee', 'remise', 'expediee', 'annulee')


def _texte(v, maxi=500):
    return None if v is None else str(v)[:maxi]


def _entier(v, defaut, mini, maxi):
    try:
        n = int(v)
    except (TypeError, ValueError):
        return defaut
    return max(mini, min(maxi, n))


def _creer_reservation(d, u, corps):
    fiche = _fiche_client(d, u)
    if not (corps.get('forfait_nom') or corps.get('forfait_page')):
        return _erreur(400, "Choisissez un forfait.")
    # Une vraie date, et dans l'avenir : une demande pour 1999 ou pour
    # « nimporte » n'est pas une demande, c'est une ligne a nettoyer.
    debut = tarifs.date_valide(corps.get('debut'))
    if not debut:
        return _erreur(400, "Indiquez une date de départ valide.")
    aujourdhui = datetime.date.today()
    if debut < aujourdhui:
        return _erreur(400, "La date de départ est déjà passée.")
    if (debut - aujourdhui).days > 3 * 366:
        return _erreur(400, "Nous ne prenons pas encore de demandes aussi lointaines.")

    r = dict((c, _texte(corps.get(c))) for c in CHAMPS_RESA)
    r.update({'id': str(uuid.uuid4()), 'client_id': (fiche or {}).get('id') or u['id'],
              'debut': debut.isoformat(),
              'pax': _entier(corps.get('pax'), 1, 1, tarifs.PAX_MAX),
              'formule': 'solo' if corps.get('formule') == 'solo' else 'duo',
              'statut': 'devis', 'created_at': _horodatage()})

    # Le serveur chiffre lui-meme la demande, avec le meme moteur que la
    # page : le montant affiche au client ne vient jamais du navigateur.
    options = corps.get('options') if isinstance(corps.get('options'), list) else []
    r['options'] = [str(o)[:64] for o in options[:30]]
    try:
        import gestion
        catalogue = gestion.catalogue(d)
    except Exception:
        catalogue = None
    if catalogue and r.get('forfait_page'):
        estimation = tarifs.devis(catalogue, {
            'page': r['forfait_page'], 'formule': r['formule'], 'depart': r['debut'],
            'pax': r['pax'], 'options': r['options']}, aujourdhui.isoformat())
        if estimation.get('erreur') and 'formule' in estimation['erreur']:
            return _erreur(400, estimation['erreur'])
        if not estimation.get('erreur'):
            estimation = tarifs.avec_euros(estimation, (catalogue.get('affichage') or {}).get('taux'))
            r['options'] = [o['id'] for o in estimation['options']]   # seulement les options valides
            r['estimation'] = estimation
            r['total'] = estimation['total']
            r['devise'] = 'CAD'
    d['reservations'].append(r)
    return 201, r, None


def _creer_commande(d, u, corps):
    fiche = _fiche_client(d, u)
    if not corps.get('article'):
        return _erreur(400, "Article manquant.")
    c = dict((k, _texte(corps.get(k))) for k in CHAMPS_CMD)
    c.update({'id': str(uuid.uuid4()), 'client_id': (fiche or {}).get('id') or u['id'],
              'qte': _entier(corps.get('qte'), 1, 1, 99),
              'statut': 'paiement_attente', 'created_at': _horodatage()})
    d['commandes'].append(c)
    return 201, c, None


def _miennes(d, table, ids):
    lignes = [x for x in d[table] if x.get('client_id') in ids]
    lignes.sort(key=lambda x: x.get('created_at') or '', reverse=True)
    return lignes


def _toutes(d, table):
    """Vue administrateur : chaque ligne porte la fiche de son client, comme
    la jointure `profiles(...)` de Supabase attendue par admin/clients.js."""
    par_id = dict((c['id'], c) for c in d['clients'])
    lignes = []
    for x in sorted(d[table], key=lambda y: y.get('created_at') or '', reverse=True):
        ligne = dict(x)
        # la fiche du panel d'abord ; le compte ensuite, pour les lignes
        # ecrites avant la fusion
        p = par_id.get(x.get('client_id')) or _public(_par_id(d, x.get('client_id'))) or {}
        ligne['profiles'] = {'nom': p.get('nom', ''), 'prenom': p.get('prenom', ''),
                             'email': p.get('email', '')}
        lignes.append(ligne)
    return lignes


def _maj_statut(d, table, ident, statut):
    valides = STATUTS_RESA if table == 'reservations' else STATUTS_CMD
    if statut not in valides:
        return _erreur(400, "Statut inconnu.")
    for x in d[table]:
        if x.get('id') == ident:
            x['statut'] = statut
            return 200, x, None
    return _erreur(404, "Ligne introuvable.")


def traiter(methode, chemin, corps, jeton):
    """Point d'entree unique appele par serve.py.

    `corps` est le JSON deja decode (dict), `jeton` le cookie de session.
    Retourne (code, objet_json, cookie) ; serve.py se charge du reste.
    """
    with _verrou:
        d = _lire()
        _purger_sessions(d)
        u = _utilisateur_du_jeton(d, jeton)
        avant = json.dumps(d, sort_keys=True)

        reponse = _router(d, u, methode, chemin, corps, jeton)

        if json.dumps(d, sort_keys=True) != avant:
            _ecrire(d)
        return reponse


def role_du_jeton(jeton):
    """Le role du compte connecte ('admin', 'client') ou None. Lecture
    seule : sert aux statistiques, qui ne comptent pas les visites de
    l'equipe."""
    if not jeton:
        return None
    with _verrou:
        d = _lire()
    u = _utilisateur_du_jeton(d, jeton)
    return u.get('role', 'client') if u else None


def _router(d, u, methode, chemin, corps, jeton):
    if chemin == '/api/moi' and methode == 'GET':
        return 200, {'user': _public(u), 'profile': _public(u), 'backend': 'local'}, None

    if chemin == '/api/inscription' and methode == 'POST':
        return _inscription(d, corps)

    if chemin == '/api/connexion' and methode == 'POST':
        return _connexion(d, corps)

    if chemin == '/api/deconnexion' and methode == 'POST':
        d['sessions'].pop(jeton or '', None)
        return 200, {'user': None}, ('efface',)

    # --- tout ce qui suit demande d'etre connecte ---
    if not u:
        return _erreur(401, "Vous devez être connecté.")

    if chemin == '/api/reservations':
        if methode == 'GET':
            return 200, _miennes(d, 'reservations', _ids_client(d, u)), None
        if methode == 'POST':
            return _creer_reservation(d, u, corps)

    if chemin == '/api/commandes':
        if methode == 'GET':
            return 200, _miennes(d, 'commandes', _ids_client(d, u)), None
        if methode == 'POST':
            return _creer_commande(d, u, corps)

    # --- panel de gestion ---
    # Import au pied et pas en tete : gestion.py importe ce module, donc
    # l'inverse en tete ferait un import circulaire.
    if chemin.startswith('/api/gestion/'):
        if u.get('role') != 'admin':
            return _erreur(403, "Ce compte n'a pas les droits administrateur.")
        import gestion
        return gestion.router(d, u, methode, chemin, corps)

    # --- administration (admin/clients.html) ---
    if chemin.startswith('/api/admin/'):
        if u.get('role') != 'admin':
            return _erreur(403, "Ce compte n'a pas les droits administrateur.")
        if chemin == '/api/admin/reservations' and methode == 'GET':
            return 200, _toutes(d, 'reservations'), None
        if chemin == '/api/admin/commandes' and methode == 'GET':
            return 200, _toutes(d, 'commandes'), None
        if chemin == '/api/admin/statut' and methode == 'POST':
            table = corps.get('table')
            if table not in ('reservations', 'commandes'):
                return _erreur(400, "Table inconnue.")
            return _maj_statut(d, table, corps.get('id'), corps.get('statut'))

    return _erreur(404, "Route inconnue.")


# ------------------------------------------------------------------- outils
# Petite ligne de commande : creer le premier administrateur depuis le site
# serait un trou de securite evident, donc ca se fait ici, sur la machine.

def _trouver(d, email):
    u = _par_email(d, email)
    if not u:
        print('Aucun compte avec ce courriel : %s' % email)
        print("Creez-le avec `python comptes.py creer %s <mot de passe>`" % email)
    return u


def _cmd_creer(email, mdp, prenom='', nom=''):
    with _verrou:
        d = _lire()
        code, sortie, _cookie = _inscription(
            d, {'email': email, 'password': mdp, 'prenom': prenom, 'nom': nom})
        if code >= 400:
            print('Impossible : %s' % sortie['error'])
            return 1
        _ecrire(d)
        print('Compte cree : %s' % sortie['user']['email'])
        return 0


def _cmd_role(email, role):
    with _verrou:
        d = _lire()
        u = _trouver(d, email)
        if not u:
            return 1
        u['role'] = role
        d['sessions'] = dict((j, s) for j, s in d['sessions'].items()
                             if s.get('uid') != u['id'])   # le role change : on repart d'une session neuve
        _ecrire(d)
        print('%s a desormais le role %s.' % (u['email'], role))
        if role == 'admin':
            print("Connectez-vous sur la page Mon compte du site : l'administration s'ouvre a la place du tableau de bord.")
        return 0


def _cmd_motdepasse(email, mdp):
    if len(mdp) < MDP_MINI:
        print('Le mot de passe doit faire au moins %d caracteres.' % MDP_MINI)
        return 1
    with _verrou:
        d = _lire()
        u = _trouver(d, email)
        if not u:
            return 1
        u['mdp'] = _hacher(mdp)
        d['sessions'] = dict((j, s) for j, s in d['sessions'].items()
                             if s.get('uid') != u['id'])   # ferme les sessions ouvertes ailleurs
        _ecrire(d)
        print('Mot de passe de %s modifie. Les sessions en cours sont fermees.' % u['email'])
        return 0


def _cmd_liste():
    d = _lire()
    if not d['utilisateurs']:
        print('Aucun compte pour le moment.')
        return 0
    for u in d['utilisateurs']:
        print('%-8s %-34s %s %s' % (u.get('role', 'client'), u['email'],
                                    u.get('prenom', ''), u.get('nom', '')))
    return 0


COMMANDES = {
    'creer': (_cmd_creer, 2, 4),
    'admin': (lambda e: _cmd_role(e, 'admin'), 1, 1),
    'client': (lambda e: _cmd_role(e, 'client'), 1, 1),
    'motdepasse': (_cmd_motdepasse, 2, 2),
    'liste': (_cmd_liste, 0, 0),
}


if __name__ == '__main__':
    args = sys.argv[1:]
    action = COMMANDES.get(args[0]) if args else None
    if action and action[1] <= len(args) - 1 <= action[2]:
        sys.exit(action[0](*args[1:]))
    print(__doc__)
