# -*- coding: utf-8 -*-
"""Serveur de developpement pour Canada Motoneige.

Sert le site comme un hebergeur classique, MAIS accepte en plus trois choses :

  - l'ecriture de data/site.json (coordonnees, avis, boutique). Les tarifs,
    eux, ne s'ecrivent plus de l'exterieur : c'est le panel de gestion qui
    publie data/forfaits.json (voir gestion.py et tarifs.py) ;
  - les comptes clients sous /api/ (voir comptes.py), pour que la page
    Mon compte fonctionne en local sans dependre de Supabase ;
  - la mesure d'audience sous /api/stats (voir stats.py).

Il refuse en revanche de servir ce qui n'est pas le site : les donnees
privees de data/ (comptes, sessions, statistiques brutes), le code Python
et le depot git.

    python serve.py

AVERTISSEMENT : outil de developpement local uniquement.
Il n'ecoute que sur 127.0.0.1 (votre machine) et n'accepte l'ecriture que
sur les fichiers listes dans AUTORISES. Ne le mettez pas en ligne tel quel :
il n'a ni authentification ni protection contre les abus.
"""
import datetime
import glob
import http.cookies
import http.server
import io
import json
import os
import re
import socketserver
import sys
import urllib.parse

import comptes
import tarifs

PORT = 8000
RACINE = os.path.dirname(os.path.abspath(__file__))


# newline='' des deux cotes : sans cela Python convertit les fins de ligne
# en CRLF a l'ecriture, et les 32 pages ressortent « modifiees » dans git
# alors que pas un caractere utile n'a bouge.
def _lire(chemin):
    with io.open(chemin, encoding='utf-8', newline='') as f:
        return f.read()


def _ecrire(chemin, texte):
    with io.open(chemin, 'w', encoding='utf-8', newline='') as f:
        f.write(texte)


def _pages():
    """Toutes les pages du site, a la racine."""
    return sorted(glob.glob(os.path.join(RACINE, '*.html')))


def _montant(n, devise='CAD'):
    symbole = '\u20ac' if devise == 'EUR' else '$'
    return format(int(n), ',d').replace(',', ' ') + ' ' + symbole


# Le site parle en euros, l'entreprise compte en dollars canadiens. La
# conversion vit dans tarifs.py (tarifs.euros), avec toutes les autres
# regles de prix. Ce nom reste pour les scripts qui l'appelaient deja.
def euros_affiches(montant_cad, taux):
    return tarifs.euros(montant_cad, taux)


RE_BLOCS = re.compile(r'(<!-- tarifs:blocs -->).*?(\n[ \t]*<!-- /tarifs:blocs -->)', re.S)
RE_MENTION = re.compile(r'(<p class="prix-mention" data-prix-mention>)[^<]*(</p>)')
RE_META_PRIX = re.compile(r'(À partir de\s*)[\d \u00a0\u202f]+\s*(?:\$|€)')
RE_CARTE = re.compile(r'<a href="([\w\-]+\.html)" class="package-card.*?</a>', re.S)
RE_CARTE_PRIX = re.compile(r'<div class="package-price">.*?</div>', re.S)


def propager(catalogue, ancien=None):
    """Reecrit les prix dans les pages, a partir du catalogue publie
    (data/forfaits.json) et du moteur de tarifs.py.

    Chaque page porte des reperes : entre <!-- tarifs:blocs --> et
    <!-- /tarifs:blocs --> les blocs Duo / Solo, dans les cartes de liste le
    <div class="package-price">, et un paragraphe data-prix-mention pour la
    phrase sur la devise. Le HTML genere est le meme que celui de
    assets/js/tarifs.js, qui le recalcule a l'ouverture de la page.

    `ancien` n'est pas utilise : il existe pour que toutes les propagations
    aient la meme signature, appelees uniformement depuis do_PUT."""
    modifies = []
    aujourdhui = datetime.date.today().isoformat()
    affichage = catalogue.get('affichage') or {}
    taux = affichage.get('taux') or 0
    mention = tarifs.esc(affichage.get('mention') or '')

    def poser_mention(texte):
        if not mention:
            return texte
        return RE_MENTION.sub(lambda m: m.group(1) + mention + m.group(2), texte)

    for f in catalogue.get('forfaits', []):
        page = f.get('page')
        chemin = os.path.join(RACINE, page or '')
        if not page or not os.path.isfile(chemin):
            continue
        texte = avant = _lire(chemin)

        blocs = tarifs.blocs_html(catalogue, page, aujourdhui)
        if blocs:
            texte = RE_BLOCS.sub(lambda m: m.group(1) + blocs + m.group(2), texte)

        # Les meta-descriptions (description, og:, twitter:) citent le prix
        # « a partir de » : c'est lui que Google et les apercus de partage
        # affichent. On ne remplace que le montant, la suite de la phrase
        # (« par personne », « en Duo »...) reste celle de la page.
        mini = tarifs.minimum(catalogue, page, aujourdhui)
        if mini:
            prix = tarifs.montant(tarifs.euros(mini['prix'], taux))
            texte = RE_META_PRIX.sub(lambda m: m.group(1) + prix, texte)

        texte = poser_mention(texte)
        if texte != avant:
            _ecrire(chemin, texte)
            modifies.append(page)

    # cartes « a partir de » des pages de liste
    connues = set(f.get('page') for f in catalogue.get('forfaits', []))
    for liste in ('forfaits.html', 'index.html'):
        chemin = os.path.join(RACINE, liste)
        if not os.path.isfile(chemin):
            continue
        texte = avant = _lire(chemin)

        def carte(m):
            if m.group(1) not in connues:
                return m.group(0)
            html = tarifs.carte_html(catalogue, m.group(1), aujourdhui)
            if not html:
                return m.group(0)
            return RE_CARTE_PRIX.sub(lambda x: html, m.group(0), count=1)

        texte = RE_CARTE.sub(carte, texte)
        texte = poser_mention(texte)
        if texte != avant:
            _ecrire(chemin, texte)
            modifies.append(liste)

    return modifies


def _sur_le_texte(html, fn):
    """Applique fn uniquement au texte visible, jamais a l'interieur d'une
    balise. Indispensable : les <svg> contiennent des suites de chiffres, de
    points et de tirets qu'un motif de numero de telephone attraperait."""
    return re.sub(r'<[^>]*>|[^<]+',
                  lambda m: m.group(0) if m.group(0).startswith('<') else fn(m.group(0)),
                  html)


RE_TEL = re.compile(r'\+?\d[\d  ().-]{6,}\d')
RE_MAIL = re.compile(r'[\w.+-]+@[\w-]+\.[\w.]+')


def propager_site(d, ancien=None):
    """Reecrit les coordonnees, les reseaux, les avis Google et les prix de
    la boutique dans toutes les pages. Retourne les fichiers modifies.

    `ancien` est la version precedente de site.json. Elle sert au balayage
    litteral de fin : les mentions legales citent le telephone en pleine
    phrase, sans balise autour, donc aucun repere structurel ne les attrape."""
    c = d.get('contact') or {}
    a = d.get('avis') or {}
    vieux = (ancien or {}).get('contact') or {}
    modifies = []

    tel = (c.get('telephone') or '').strip()
    tel_chiffres = '+' + re.sub(r'\D', '', tel) if tel else ''
    tel_tirets = re.sub(r'[  ]', '-', tel) if tel else ''
    mail = (c.get('email') or '').strip()
    fb = (c.get('facebook') or '').strip()
    insta = (c.get('instagram') or '').strip()

    note = str(a.get('note') or '').strip()
    nombre = a.get('nombre')
    lien_avis = (a.get('lien') or '').strip()

    prix_par_page = dict((p['page'], p) for p in (d.get('boutique') or []) if p.get('page'))
    taux_eur = (d.get('affichage') or {}).get('taux') or 0

    for chemin in _pages():
        nom = os.path.basename(chemin)
        t = avant = _lire(chemin)

        # ---- telephone ----
        if tel:
            t = re.sub(r'(href="tel:)[^"]*(")', lambda m: m.group(1) + tel_chiffres + m.group(2), t)
            t = re.sub(r'(<a[^>]*href="tel:[^"]*"[^>]*>)(.*?)(</a>)',
                       lambda m: m.group(1) + _sur_le_texte(
                           m.group(2), lambda s: RE_TEL.sub(tel, s)) + m.group(3),
                       t, flags=re.S)
            t = re.sub(r'("telephone":\s*")[^"]*(")',
                       lambda m: m.group(1) + tel_tirets + m.group(2), t)

        # ---- courriel ----
        if mail:
            t = re.sub(r'(href="mailto:)[^"?]*', lambda m: m.group(1) + mail, t)
            t = re.sub(r'(<a[^>]*href="mailto:[^"]*"[^>]*>)(.*?)(</a>)',
                       lambda m: m.group(1) + _sur_le_texte(
                           m.group(2), lambda s: RE_MAIL.sub(mail, s)) + m.group(3),
                       t, flags=re.S)
            t = re.sub(r'("email":\s*")[^"]*(")', lambda m: m.group(1) + mail + m.group(2), t)

        # ---- coordonnees listees sans lien (page contact) ----
        if tel or mail:
            def ligne(m):
                def texte(s):
                    if tel:
                        s = RE_TEL.sub(tel, s)
                    if mail:
                        s = RE_MAIL.sub(mail, s)
                    return s
                return m.group(1) + _sur_le_texte(m.group(2), texte) + m.group(3)
            t = re.sub(r'(<p class="contact-line">)(.*?)(</p>)', ligne, t, flags=re.S)

        # ---- reseaux sociaux (liens visibles ET sameAs du JSON-LD) ----
        if fb:
            t = re.sub(r'https://(?:www\.)?facebook\.com/[^"]*', fb.replace('\\', '\\\\'), t)
        if insta:
            t = re.sub(r'https://(?:www\.)?instagram\.com/[^"]*', insta.replace('\\', '\\\\'), t)
        if lien_avis:
            t = re.sub(r'https://(?:www\.)?google\.com/maps\?cid=[^"]*',
                       lien_avis.replace('\\', '\\\\'), t)

        # ---- avis Google ----
        if note:
            t = re.sub(r'("ratingValue":\s*")[^"]*(")',
                       lambda m: m.group(1) + note.replace(',', '.').rstrip('0').rstrip('.') + m.group(2), t)
            t = re.sub(r'(<span class="g-rating-num">)[^<]*(</span>)',
                       lambda m: m.group(1) + note + m.group(2), t)
        if nombre:
            n = str(int(nombre))
            t = re.sub(r'("reviewCount":\s*")[^"]*(")', lambda m: m.group(1) + n + m.group(2), t)
            t = re.sub(r'(<b>)\s*\d+\s*avis(</b>)', lambda m: m.group(1) + n + ' avis' + m.group(2), t)
            t = re.sub(r'>Voir les\s+[\d  ]+avis sur Google<',
                       '>Voir les ' + n + ' avis sur Google<', t)
        if note and nombre:
            # « 5,0 sur 116 avis Google » : titre de la page avis + carte du 404
            t = re.sub(r'\d+[.,]\d+ sur\s+[\d  ]+avis Google',
                       note + ' sur ' + str(int(nombre)) + ' avis Google', t)

        # ---- prix de la boutique, en euros comme le reste du site ----
        if nom == 'boutique.html':
            def carte(m):
                p = prix_par_page.get(m.group(1))
                eur = int((p or {}).get('prixEUR') or euros_affiches((p or {}).get('prix'), taux_eur))
                if not eur:
                    return m.group(0)
                return re.sub(r'(<span class="gm-card-price">)[^<]*(</span>)',
                              lambda x: x.group(1) + str(eur) + ' €' + x.group(2),
                              m.group(0), count=1)
            t = re.sub(r'<a class="gm-card[^"]*" href="(boutique-[\w-]+\.html)".*?</a>',
                       carte, t, flags=re.S)
        elif nom in prix_par_page:
            fiche = prix_par_page[nom]
            eur = int(fiche.get('prixEUR') or euros_affiches(fiche.get('prix'), taux_eur))
            if eur:
                p = str(eur)
                t = re.sub(r'(<span id="pdPrice">)[^<]*(</span>)',
                           lambda m: m.group(1) + p + m.group(2), t)
                t = re.sub(r'(<p class="pd-price"><span id="pdPrice">[^<]*</span>)[^<]*(</p>)',
                           lambda m: m.group(1) + ' €' + m.group(2), t)
                t = re.sub(r'(data-prix=")[^"]*(")', lambda m: m.group(1) + p + m.group(2), t)
                # donnees structurees : le prix ET sa devise
                t = re.sub(r'("price":\s*")[^"]*(")', lambda m: m.group(1) + p + m.group(2), t)
                t = re.sub(r'("priceCurrency":\s*")[^"]*(")',
                           lambda m: m.group(1) + 'EUR' + m.group(2), t)

        # ---- balayage litteral : le telephone et le courriel cites en pleine
        #      phrase (conditions generales, politique de confidentialite) ----
        remplacements = []
        for vieux_v, neuf_v in ((vieux.get('telephone'), tel), (vieux.get('email'), mail)):
            vieux_v = (vieux_v or '').strip()
            if vieux_v and neuf_v and vieux_v != neuf_v:
                remplacements.append((vieux_v, neuf_v))
        if remplacements:
            def balayer(s):
                for vieux_v, neuf_v in remplacements:
                    s = s.replace(vieux_v, neuf_v)
                return s
            t = _sur_le_texte(t, balayer)

        if t != avant:
            _ecrire(chemin, t)
            modifies.append(nom)

    return modifies


def valider_forfaits(d):
    if not isinstance(d, dict) or not isinstance(d.get('forfaits'), list):
        return "Structure inattendue : cle 'forfaits' absente."
    # garde-fou : une liste vide effacerait tous les tarifs du site
    if not d['forfaits']:
        return "Refus : liste de forfaits vide."
    return None


def valider_site(d):
    if not isinstance(d, dict) or not isinstance(d.get('contact'), dict):
        return "Structure inattendue : cle 'contact' absente."
    c = d['contact']
    if not (c.get('telephone') or '').strip():
        return "Refus : telephone vide."
    if not (c.get('email') or '').strip():
        return "Refus : courriel vide."
    return None


# chemin ecrivable -> (validation, propagation)
AUTORISES = {
    # data/forfaits.json n'est plus ici : il porte les saisons, promotions et
    # options, que seul le panel connait. L'ecrire de l'exterieur (l'ancien
    # back-office le faisait) les effacerait.
    '/data/site.json': (valider_site, propager_site),
}


# Ce que le serveur ne sert jamais, meme si le fichier existe dans le dossier.
def interdit(chemin):
    """Vrai si ce chemin d'URL designe un fichier prive.

    Windows ignore la casse et les points ou espaces en fin de nom
    (« donnees.json. » ouvre donnees.json) : on normalise avant de comparer."""
    p = urllib.parse.unquote(chemin.split('?')[0].split('#')[0]).replace('\\', '/').lower()
    if '::' in p or '$data' in p or '\x00' in p:
        return True
    p = '/'.join(s.rstrip(' .') for s in p.split('/'))
    if p.startswith(('/data/stats', '/data/donnees.json', '/data/comptes.json',
                     '/.git', '/__pycache__')):
        return True
    return p.endswith(('.py', '.pyc', '.tmp')) or '/.git/' in p


class Handler(http.server.SimpleHTTPRequestHandler):

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=RACINE, **kw)

    def _refus(self, code, message):
        corps = message.encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'text/plain; charset=utf-8')
        self.send_header('Content-Length', str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)

    # ------------------------------------------------------------- comptes
    # /api/... est servi par comptes.py. Le reste du serveur ne change pas :
    # ces routes n'existent que pour le developpement local, et le site
    # bascule tout seul sur Supabase des que supabase-config.js est rempli.

    def _jeton(self):
        brut = self.headers.get('Cookie')
        if not brut:
            return None
        try:
            biscuits = http.cookies.SimpleCookie(brut)
        except http.cookies.CookieError:
            return None
        morceau = biscuits.get(comptes.COOKIE)
        return morceau.value if morceau else None

    def _corps_json(self):
        """(donnees, erreur). Un corps absent vaut {} : les GET n'en ont pas."""
        try:
            taille = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            return None, "Taille invalide."
        if taille <= 0:
            return {}, None
        if taille > 100_000:
            return None, "Corps trop volumineux."
        try:
            donnees = json.loads(self.rfile.read(taille).decode('utf-8'))
        except Exception:
            return None, "Le corps n'est pas du JSON valide."
        return (donnees, None) if isinstance(donnees, dict) else (None, "Objet JSON attendu.")

    def _api(self, methode, chemin):
        donnees, probleme = self._corps_json()
        if probleme:
            code, sortie, cookie = 400, {'error': probleme}, None
        else:
            try:
                code, sortie, cookie = comptes.traiter(methode, chemin, donnees, self._jeton())
            except Exception as e:           # jamais de trace nue dans le navigateur
                sys.stderr.write('  !! /api %s %s : %r\n' % (methode, chemin, e))
                code, sortie, cookie = 500, {'error': "Erreur interne du serveur local."}, None

        corps = json.dumps(sortie, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(corps)))
        if cookie and cookie[0] == 'pose':
            # HttpOnly : le jeton reste hors de portee du JavaScript de la page.
            self.send_header('Set-Cookie', '%s=%s; Path=/; Max-Age=%d; HttpOnly; SameSite=Lax'
                             % (comptes.COOKIE, cookie[1], comptes.DUREE_SESSION))
        elif cookie and cookie[0] == 'efface':
            self.send_header('Set-Cookie', '%s=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax'
                             % comptes.COOKIE)
        self.end_headers()
        self.wfile.write(corps)

    def send_head(self):
        # GET et HEAD passent tous deux par ici
        if interdit(self.path):
            self.send_error(404, 'File not found')
            return None
        return super().send_head()

    def do_GET(self):
        chemin = self.path.split('?')[0]
        if chemin.startswith('/api/'):
            return self._api('GET', chemin)
        return super().do_GET()

    def _stats(self):
        """Mesure d'audience. Ne repond jamais d'erreur detaillee : le
        traceur n'en fait rien, et un refus ne doit rien apprendre a qui
        sonde le serveur."""
        import stats
        try:
            taille = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            taille = 0
        if 0 < taille <= stats.TAILLE_MAX:
            try:
                corps = json.loads(self.rfile.read(taille).decode('utf-8'))
                stats.recevoir(corps, self.client_address[0],
                               self.headers.get('User-Agent') or '',
                               comptes.role_du_jeton(self._jeton()),
                               self.headers.get('Host') or '')
            except Exception as e:
                sys.stderr.write('  !! /api/stats : %r\n' % (e,))
        self.send_response(204)
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_POST(self):
        chemin = self.path.split('?')[0]
        if chemin == '/api/stats':
            return self._stats()
        if chemin.startswith('/api/'):
            return self._api('POST', chemin)
        return self._refus(405, 'Methode non autorisee sur ce chemin.')

    def do_DELETE(self):
        chemin = self.path.split('?')[0]
        if chemin.startswith('/api/'):
            return self._api('DELETE', chemin)
        return self._refus(405, 'Methode non autorisee sur ce chemin.')

    def do_PUT(self):
        chemin = self.path.split('?')[0]
        if chemin.startswith('/api/'):
            return self._api('PUT', chemin)
        if chemin not in AUTORISES:
            return self._refus(403, "Ecriture non autorisee sur ce chemin.")

        try:
            taille = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            return self._refus(400, "Taille invalide.")
        if taille <= 0 or taille > 2_000_000:
            return self._refus(400, "Corps vide ou trop volumineux.")

        brut = self.rfile.read(taille)
        try:
            donnees = json.loads(brut.decode('utf-8'))
        except Exception:
            return self._refus(400, "Le corps n'est pas du JSON valide.")

        valider, propagation = AUTORISES[chemin]
        probleme = valider(donnees)
        if probleme:
            return self._refus(400, probleme)

        cible = os.path.join(RACINE, *chemin.strip('/').split('/'))
        # la version precedente sert de reference au balayage litteral
        ancien = None
        try:
            ancien = json.loads(_lire(cible))
        except Exception:
            pass
        # ceinture et bretelles : la cible doit rester dans le dossier du site
        if not os.path.abspath(cible).startswith(RACINE + os.sep):
            return self._refus(403, "Chemin hors du dossier du site.")

        os.makedirs(os.path.dirname(cible), exist_ok=True)
        temporaire = cible + '.tmp'
        with open(temporaire, 'w', encoding='utf-8') as f:
            json.dump(donnees, f, ensure_ascii=False, indent=1)
        os.replace(temporaire, cible)  # ecriture atomique

        pages = propagation(donnees, ancien)
        print('  -> %s mis a jour' % chemin)
        if pages:
            print('     pages reecrites : %s' % ', '.join(pages))
        self.send_response(204)
        self.send_header('Content-Length', '0')
        self.end_headers()

    def end_headers(self):
        # le back-office et les pages doivent toujours lire la derniere version
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, fmt, *args):
        if '/api/stats' in (fmt % args):
            return
        if '"PUT' in (fmt % args) or ' 4' in (fmt % args) or ' 5' in (fmt % args):
            sys.stderr.write("%s\n" % (fmt % args))


class Serveur(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == '__main__':
    print('Site      : http://localhost:%d' % PORT)
    print('Back-office : http://localhost:%d/admin/' % PORT)
    print('Ecriture autorisee sur : %s' % ', '.join(sorted(AUTORISES)))
    print('Comptes clients : %s' % os.path.relpath(comptes.FICHIER, RACINE))
    print('Ctrl+C pour arreter.\n')
    with Serveur(('127.0.0.1', PORT), Handler) as httpd:
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print('\nArrete.')
