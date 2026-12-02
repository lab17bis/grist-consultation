"""Propositions masquées : cachées par défaut, affichables sur demande (badge « Masquée »), jamais votables ni classées.
Lancer un serveur à la racine, puis : PORT=… python3 tests/test_masquees.py"""
import os, json
from playwright.sync_api import sync_playwright
ok = ko = 0
def verifier(nom, cond):
    global ok, ko
    print(('OK   ' if cond else 'ÉCHEC ') + nom); ok += bool(cond); ko += (not cond)
racine = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
d = json.load(open(os.path.join(racine, 'exemples', 'demo.json')))
for p in d['Propositions']:
    if p['id'] == 2: p['Masquee'] = True
URL = f'http://localhost:{os.environ.get("PORT", 8790)}/'
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1280, 'height': 1000}); erreurs = []
    pg.on('pageerror', lambda e: erreurs.append(str(e)))
    pg.route('**/exemples/demo.json', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(d)))
    pg.goto(URL + '#/c/1'); pg.wait_for_selector('.gd-mur')
    avant = pg.locator('.gd-prop').count()
    verifier('par défaut : proposition masquée absente (4 sur 5)', avant == 4)
    verifier('interrupteur proposé avec le nombre', pg.get_by_label('Afficher les propositions masquées (1)').count() == 1)
    pg.locator('label[for="f-masq"]').click()
    pg.wait_for_timeout(300)
    verifier('interrupteur actif : 5 propositions, badge « Masquée »', pg.locator('.gd-prop').count() == 5 and pg.locator('.gd-prop', has_text='Masquée').count() == 1)
    m = pg.locator('.gd-prop', has_text='Masquée')
    verifier('masquée : aucun bouton de vote', m.get_by_role('button', name='Soutenir').count() == 0)
    verifier('les 4 autres restent votables', pg.get_by_role('button', name='Soutenir').count() == 4)
    pg.goto(URL + '#/c/1/p/2'); pg.wait_for_selector('.gd-fiche')
    t = pg.locator('.gd-fiche').inner_text()
    verifier('fiche : badge, mention, pas de bloc de vote', 'MASQUÉE' in t.upper() and 'ne la voient pas' in t and 'Votre vote' not in t)
    pg.goto(URL + '#/c/1/resultats'); pg.wait_for_timeout(500)
    verifier('classement : la masquée en est exclue', pg.locator('.gd-classement__ligne').count() == 4)
    verifier('aucune erreur JavaScript', not erreurs)
    b.close()
print(f'{ok} réussis, {ko} échecs'); raise SystemExit(1 if ko else 0)
