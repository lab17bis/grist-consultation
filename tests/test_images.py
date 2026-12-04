"""Images des propositions : pastille « Proposition A… » sans image, remplacement d'une image qui ne se charge pas.
Lancer un serveur à la racine du dépôt (python3 -m http.server PORT), puis : PORT=… python3 tests/test_images.py"""
import os
from playwright.sync_api import sync_playwright
ok = ko = 0
def verifier(nom, cond):
    global ok, ko
    print(('OK   ' if cond else 'ÉCHEC ') + nom); ok += bool(cond); ko += (not cond)
port = os.environ.get('PORT', '8781')
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1280, 'height': 900}); erreurs = []
    pg.on('pageerror', lambda e: erreurs.append(str(e)))
    pg.goto(f'http://localhost:{port}/index.html'); pg.wait_for_selector('.gd-cartes')
    pg.locator('.gd-cartes a, .gd-cartes .fr-card__link').first.click(); pg.wait_for_selector('.gd-mur')
    n_img = pg.locator('.gd-prop__image img').count(); n_vide = pg.locator('.gd-prop__vide').count()
    verifier('des cartes avec image et des cartes sans image', n_img > 0 and n_vide > 0)
    txt = pg.locator('.gd-prop__vide').all_inner_texts()
    verifier('les pastilles sont nommées Proposition A, B…', txt[0].strip().startswith('Proposition ') and len(set(t.strip() for t in txt)) == len(txt))
    # image cassée : on en casse une, la pastille la remplace
    pg.evaluate("document.querySelector('.gd-prop__image img').src = 'exemples/images/inexistante.svg'")
    pg.wait_for_timeout(800)
    verifier('image qui ne se charge pas : remplacée par une pastille', pg.locator('.gd-prop__vide').count() == n_vide + 1)
    verifier('aucune erreur JavaScript', not erreurs)
    b.close()
print(f'{ok} OK, {ko} échec(s)'); raise SystemExit(1 if ko else 0)
