"""Libellés des étapes, case « Publique » et modération des dépôts (mode démonstration).
Lancer un serveur à la racine, puis : PORT=… python3 tests/test_moderation.py"""
import os, json
from playwright.sync_api import sync_playwright
ok = ko = 0
def verifier(nom, cond):
    global ok, ko
    print(('OK   ' if cond else 'ÉCHEC ') + nom); ok += bool(cond); ko += (not cond)
racine = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
d = json.load(open(os.path.join(racine, 'exemples', 'demo.json')))
for c in d['Consultations']: c['Publique'] = True
d['Propositions_publiques'] = [{'id': 1, 'Consultation': 1, 'Titre': 'Un composteur dans la cour', 'Description': 'Réduire les déchets de la cantine.', 'Type': d['Propositions'][0]['Type'], 'Auteur': 'Passant A', 'Traitee': False},
    {'id': 2, 'Consultation': 1, 'Titre': 'Annonce indésirable', 'Description': 'Hors sujet.', 'Auteur': 'Passant B', 'Traitee': False}]
src = open(os.path.join(racine, 'js', 'app.js')).read()
verifier('valeurs stockées des étapes inchangées', all(v in src for v in ["'Dépôt et vote'", "'Dépôt seulement'", "'Vote seulement'", "'Close'"]) and "'Contributions et avis'" in src)
URL = f'http://localhost:{os.environ.get("PORT", 8790)}/'
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1280, 'height': 1000}); erreurs = []
    pg.on('pageerror', lambda e: erreurs.append(str(e)))
    pg.route('**/exemples/demo.json', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(d)))
    pg.goto(URL + '#/c/1'); pg.wait_for_selector('.gd-mur')
    verifier('les dépôts en attente ne sont pas sur le mur (5 propositions)', pg.locator('.gd-prop').count() == 5 and pg.get_by_text('composteur').count() == 0)
    verifier('badge « 2 à modérer » dans l\'en-tête', pg.get_by_role('link', name='2 à modérer').count() == 1)
    pg.goto(URL + '#/c/1/resultats'); pg.wait_for_timeout(400)
    verifier('classement : sans les dépôts en attente', pg.locator('.gd-classement__ligne').count() == 5)
    pg.goto(URL + '#/c/1/gerer'); pg.wait_for_selector('[data-valider]')
    verifier('gérer : 2 propositions à modérer', pg.locator('[data-valider]').count() == 2 and 'Propositions : modérer et masquer' in pg.locator('main, body').first.inner_text())
    pg.locator('[data-valider="1"]').click(); pg.wait_for_timeout(300)
    verifier('rendre visible : reste 1 à modérer', pg.locator('[data-valider]').count() == 1)
    pg.locator('[data-rejeter="2"]').click(); pg.wait_for_timeout(300)
    verifier('écarter : plus rien à modérer', pg.locator('[data-valider]').count() == 0 and 'Aucune proposition à modérer' in pg.locator('body').inner_text())
    pg.goto(URL + '#/c/1'); pg.wait_for_selector('.gd-mur')
    verifier('mur : la proposition rendue visible apparaît (6), l\'écartée jamais', pg.locator('.gd-prop').count() == 6 and pg.get_by_text('composteur').count() >= 1 and pg.get_by_text('indésirable').count() == 0)
    verifier('proposition copiée : statut initial et auteur repris', pg.locator('.gd-prop', has_text='composteur').count() == 1 and 'Passant A' in pg.locator('.gd-prop', has_text='composteur').inner_text())
    verifier('plus de badge à modérer', pg.get_by_role('link', name='à modérer').count() == 0)
    pg.goto(URL + '#/c/1/gerer'); pg.wait_for_selector('[data-publique]')
    verifier('case Publique cochée par défaut', pg.locator('[data-publique="1"]').is_checked())
    t = pg.locator('body').inner_text()
    verifier('limite expliquée : filtre d\'affichage, règles d\'accès', "filtre d'affichage" in t and "règles d'accès" in t)
    pg.locator('label[for="pub-1"]').click(); pg.wait_for_timeout(300)
    verifier('décochée : enregistrée', pg.locator('[data-publique="1"]').is_checked() is False)
    # Libellés d'étape
    opts = pg.locator('#g-phase option').all_inner_texts(); vals = [pg.locator('#g-phase option').nth(i).get_attribute('value') for i in range(4)]
    verifier('liste des étapes : nouveaux libellés, valeurs stockées inchangées', opts == ['Contributions et avis', 'Appel à contributions', 'Appel à avis', 'Clos'] and vals == ['Dépôt et vote', 'Dépôt seulement', 'Vote seulement', 'Close'])
    verifier('badge d\'en-tête : libellé affiché', pg.locator('.gd-titre-ligne .fr-badge', has_text='Contributions et avis').count() == 1)
    pg.goto(URL + '#/'); pg.wait_for_selector('.gd-cartes')
    verifier('accueil : plus de « Dépôt et vote » affiché', 'Dépôt et vote' not in pg.locator('body').inner_text())
    verifier('aucune erreur JavaScript', not erreurs)
    if erreurs: print(erreurs)
    b.close()
print(f'\n{ok} réussis, {ko} échecs'); raise SystemExit(1 if ko else 0)
