"""Propositions « Sans vote » : visibles, jamais votables, hors classement, réglables dans l'onglet Gérer (mode démonstration).
Lancer un serveur à la racine, puis : PORT=… python3 tests/test_sans_vote.py"""
import os, json
from playwright.sync_api import sync_playwright
ok = ko = 0
def verifier(nom, cond):
    global ok, ko
    print(('OK   ' if cond else 'ÉCHEC ') + nom); ok += bool(cond); ko += (not cond)
racine = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
d = json.load(open(os.path.join(racine, 'exemples', 'demo.json')))
for p in d['Propositions']:
    if p['id'] == 3: p['Sans_vote'] = True      # consultation 1 (Soutien) : « Le podcast des élèves délégués »
    if p['id'] == 17: p['Sans_vote'] = True     # consultation 3 (points)
src = open(os.path.join(racine, 'js', 'app.js')).read()
verifier('formule de validité : une proposition sans vote est refusée', 'if $Proposition.Sans_vote:' in src)
URL = f'http://localhost:{os.environ.get("PORT", 8790)}/'
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1280, 'height': 1000}); erreurs = []
    pg.on('pageerror', lambda e: erreurs.append(str(e)))
    pg.route('**/exemples/demo.json', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(d)))
    pg.goto(URL + '#/c/1'); pg.wait_for_selector('.gd-mur')
    verifier('les 5 propositions restent visibles', pg.locator('.gd-prop').count() == 5)
    podcast = pg.locator('.gd-prop', has_text='podcast')
    verifier('sans vote : badge, aucun bouton Soutenir', podcast.get_by_text('Sans vote').count() == 1 and podcast.get_by_role('button', name='Soutenir').count() == 0)
    verifier('les autres propositions restent votables', pg.get_by_role('button', name='Soutenir').count() == 4)
    pg.select_option('#f-vote', 'non'); pg.wait_for_timeout(200)
    verifier('filtre « Sans vote »', pg.locator('.gd-prop').count() == 1)
    pg.select_option('#f-vote', 'oui'); pg.wait_for_timeout(200)
    verifier('filtre « Soumises au vote »', pg.locator('.gd-prop').count() == 4)
    pg.select_option('#f-vote', ''); pg.wait_for_timeout(200)
    pg.goto(URL + '#/c/1/p/3'); pg.wait_for_selector('.gd-fiche')
    t = pg.locator('.gd-fiche').inner_text()
    verifier('fiche : mention « pas soumise au vote », pas de bloc de vote', "n'est pas soumise au vote" in t and 'Votre vote' not in t)
    pg.goto(URL + '#/c/1/resultats'); pg.wait_for_timeout(500)
    verifier('classement : 4 propositions seulement', pg.locator('.gd-classement__ligne').count() == 4)
    verifier('suites : la proposition sans vote reste gérable', pg.locator('form[data-form="suite"]', has_text='podcast').count() == 1)
    # Gérer : décocher puis recocher
    pg.goto(URL + '#/c/1/gerer'); pg.wait_for_selector('[data-soumise]')
    verifier('gérer : une case par proposition, la sans-vote est décochée', pg.locator('[data-soumise]').count() == 5 and pg.locator('[data-soumise="3"]').is_checked() is False and pg.locator('[data-soumise="1"]').is_checked())
    pg.locator('label[for="sv-3"]').click(); pg.wait_for_timeout(300)
    pg.goto(URL + '#/c/1'); pg.wait_for_selector('.gd-mur')
    verifier('recochée : la proposition est de nouveau votable', pg.get_by_role('button', name='Soutenir').count() == 5)
    pg.goto(URL + '#/c/1/gerer'); pg.wait_for_selector('[data-soumise]')
    pg.locator('label[for="sv-1"]').click(); pg.wait_for_timeout(300)
    pg.goto(URL + '#/c/1'); pg.wait_for_selector('.gd-mur')
    verifier('décochée dans Gérer : plus de bouton de vote', pg.locator('.gd-prop', has_text='jardin').get_by_role('button', name='Soutenir').count() == 0 and pg.get_by_role('button', name='Soutenir').count() == 4)
    # Vote par points : le budget ne concerne que les propositions soumises
    pg.goto(URL + '#/c/3'); pg.wait_for_selector('.gd-mur')
    verifier('points : la proposition sans vote n\'a pas de contrôle de points', pg.locator('.gd-prop', has_text='outils numériques').locator('.gd-points').count() == 0 and pg.locator('.gd-points').count() == 4)
    verifier('aucune erreur JavaScript', not erreurs)
    if erreurs: print(erreurs)
    b.close()
print(f'\n{ok} réussis, {ko} échecs')
raise SystemExit(1 if ko else 0)
