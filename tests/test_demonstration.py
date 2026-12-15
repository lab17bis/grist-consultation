"""Réglage « Document de démonstration » de grist-consultation : personne n'est inscrit dans Votants,
votes et dépôts portent une identité fictive. API Grist simulée (tests/grist-mock.js, tests/hote.html).
Lancer un serveur à la racine du dépôt, puis : PORT=… python3 tests/test_demonstration.py"""
import os, sys, json
from playwright.sync_api import sync_playwright
ok = ko = 0
def verifier(nom, cond, detail=''):
    global ok, ko
    print(('OK   ' if cond else 'ÉCHEC ') + nom + ('' if cond or not detail else ' — ' + str(detail))); ok += bool(cond); ko += (not cond)
def ouvrir(b, mock, erreurs, ancre=''):
    pg = b.new_page(viewport={'width': 1280, 'height': 860})
    pg.on('pageerror', lambda e: erreurs.append(str(e)))
    mockjs = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'grist-mock.js')).read()
    pg.route('https://docs.getgrist.com/grist-plugin-api.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=mockjs))
    pg.goto(f'http://localhost:{os.environ.get("PORT", "8781")}/tests/hote.html')
    pg.evaluate('([m, a]) => { window.MOCK = m; document.getElementById("w").src = "../index.html" + a; }', [mock, ancre])
    return pg, pg.frame_locator('#w')
mock = lambda pg: pg.evaluate('window.MOCK')
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    erreurs = []
    m = {'tables': {'Table1': {'colonnes': {'A': {'type': 'Text'}}, 'lignes': []}}, 'table': 'Table1', 'utilisateur': {'email': 'agent@exemple.fr', 'nom': 'Agent Test'}}
    pg, f = ouvrir(b, m, erreurs)
    f.get_by_role('button', name='Créer les tables avec un exemple fictif').click()
    f.locator('.gd-cartes').first.wait_for()
    doc = mock(pg)['tables']; pg.close()
    # Réglage coché, Votants vidé : la personne connectée ne doit plus y apparaître.
    col = doc['Consultations']['colonnes'].get('Config_consultation')
    verifier('colonne de réglages présente', col is not None)
    conf = json.loads(col.get('description') or '{}'); conf['demonstration'] = True; col['description'] = json.dumps(conf)
    doc['Votants']['lignes'] = []
    pg, f = ouvrir(b, dict(m, tables=doc), erreurs)
    f.locator('.gd-cartes').first.wait_for(); pg.wait_for_timeout(400)
    verifier('aucune ligne ajoutée à Votants', mock(pg)['tables']['Votants']['lignes'] == [])
    verifier('bandeau « Document de démonstration »', 'Document de démonstration' in f.locator('body').inner_text())
    f.locator('a', has_text='Boîte à idées').click(); f.locator('.gd-mur').wait_for()
    f.locator('.gd-prop', has_text='annuaire').get_by_role('button', name='Soutenir').click()
    f.locator('.gd-prop', has_text='annuaire').locator('[aria-pressed=true]').wait_for()
    v = mock(pg)['tables']['Votes']['lignes']
    verifier('vote enregistré avec l\'identité fictive', len(v) == 1 and v[0]['Votant'] == 'demonstration@exemple.fr', v)
    verifier('toujours aucune ligne dans Votants', mock(pg)['tables']['Votants']['lignes'] == [])
    pg.close()
    pg, f = ouvrir(b, dict(m, tables=doc), erreurs, '#/reglages')
    pg.wait_for_timeout(1500)
    verifier('réglages : case cochée', f.locator('#rg-demo').is_checked())
    pg.close()
    verifier('aucune erreur JavaScript', not erreurs, erreurs)
    b.close()
print(f'{ok} réussis, {ko} échoués'); sys.exit(1 if ko else 0)
