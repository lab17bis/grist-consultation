"""Test des passerelles avec les autres outils (API Grist simulée, tests/grist-mock.js) :
une proposition retenue devient un projet de grist-projet (bouton « Lancer un projet »), colonnes de lien
vers l'annuaire (auteur, structure, votants), et fonctionnement seul : sans table Projets, rien n'apparaît.
Lancer un serveur à la racine du dépôt (python3 -m http.server PORT), puis : PORT=… python3 tests/test_passerelles.py"""
import os, json
from playwright.sync_api import sync_playwright
ok = ko = 0
def verifier(nom, cond):
    global ok, ko
    print(('OK   ' if cond else 'ÉCHEC ') + nom); ok += bool(cond); ko += (not cond)
def ouvrir(b, mock, erreurs):
    pg = b.new_page(viewport={'width': 1280, 'height': 900})
    pg.on('pageerror', lambda e: erreurs.append(str(e)))
    mockjs = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'grist-mock.js')).read()
    pg.route('https://docs.getgrist.com/grist-plugin-api.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=mockjs))
    pg.goto(f'http://localhost:{os.environ.get("PORT", 8781)}/tests/hote.html')
    pg.evaluate('m => { window.MOCK = m; charger(); }', mock)
    return pg, pg.frame_locator('#w')
ACL = {'_grist_ACLResources': {'colonnes': {'tableId': {'type': 'Text'}, 'colIds': {'type': 'Text'}}, 'lignes': []},
       '_grist_ACLRules': {'colonnes': {c: {'type': 'Any'} for c in ['resource', 'aclFormula', 'permissionsText', 'rulePos', 'memo', 'userAttributes']}, 'lignes': []}}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    erreurs = []
    m = {'tables': dict(ACL, Table1={'colonnes': {'A': {'type': 'Text'}}, 'lignes': []}), 'table': 'Table1', 'utilisateur': {'email': 'agent@exemple.fr', 'nom': 'Agent Test'}}
    pg, f = ouvrir(b, m, erreurs)
    f.get_by_role('button', name='Créer les tables avec un exemple fictif').click()
    f.locator('.gd-cartes').first.wait_for()
    doc = pg.evaluate('window.MOCK')['tables']; pg.close()
    cid = doc['Consultations']['lignes'][0]['id']
    doc['Consultations']['lignes'][0]['Resultats'] = 'Toujours'
    props = [x for x in doc['Propositions']['lignes'] if x['Consultation'] == cid]
    props[0]['Statut'] = 'Retenue'
    titre = props[0]['Titre']
    # 1. Seul : pas de table Projets.
    pg, f = ouvrir(b, dict(m, tables=doc), erreurs)
    pg.wait_for_timeout(1500)
    f.locator('body').evaluate('(b, c) => { location.hash = "#/c/" + c + "/resultats"; }', cid)
    pg.wait_for_timeout(1000)
    verifier('seul : suites affichées, sans bouton de projet', 'Suites données' in f.locator('body').inner_text() and f.get_by_role('button', name='Lancer un projet').count() == 0)
    pg.close()
    # 2. Relié : banque des projets et annuaire présents.
    doc['Projets'] = {'colonnes': {'Titre': {'type': 'Text'}, 'Resume': {'type': 'Text'},
                                   'Origine': {'type': 'Choice', 'widgetOptions': json.dumps({'choices': ['Initiative de la structure', 'Idée issue d\'une consultation']})}}, 'lignes': []}
    doc['Personnes'] = {'colonnes': {'Nom': {'type': 'Text'}, 'Email': {'type': 'Text'}}, 'lignes': [{'id': 1, 'Nom': 'Agent Test', 'Email': 'agent@exemple.fr'}]}
    doc['Structures'] = {'colonnes': {'Nom': {'type': 'Text'}, 'Sigle': {'type': 'Text'}}, 'lignes': [{'id': 1, 'Nom': 'Service de la formation', 'Sigle': 'SF'}]}
    pg, f = ouvrir(b, dict(m, tables=doc), erreurs)
    pg.wait_for_timeout(1500)
    f.locator('body').evaluate('(b, c) => { location.hash = "#/c/" + c + "/resultats"; }', cid)
    pg.wait_for_timeout(1000)
    bt = f.get_by_role('button', name='Lancer un projet')
    verifier('relié : bouton proposé pour la seule proposition retenue', bt.count() == 1)
    bt.click()
    pg.wait_for_timeout(1500)
    d = pg.evaluate('window.MOCK')['tables']
    pr = d['Projets']['lignes']
    verifier('projet créé avec titre, résumé et origine', len(pr) == 1 and pr[0]['Titre'] == titre and pr[0].get('Origine') == 'Idée issue d\'une consultation' and pr[0].get('Resume') == (props[0].get('Description') or '').strip())
    verifier('projet relié à la proposition', d['Projets']['colonnes'].get('Proposition', {}).get('type') == 'Ref:Propositions' and pr and pr[0].get('Proposition') == props[0]['id'])
    verifier('badge « Projet lancé » à la place du bouton', f.get_by_text('Projet lancé').count() == 1 and f.get_by_role('button', name='Lancer un projet').count() == 0)
    # Colonnes de lien (Réglages › Données).
    f.locator('.cl-barre .cl-onglets label', has_text='Réglages').click()
    f.locator('.cl-barre .cl-sous', has_text='Données').get_by_text('Données').click()
    pg.wait_for_timeout(800)
    bl = f.get_by_role('button', name='Ajouter les colonnes de lien (3)')
    verifier('données : 3 liens proposés', bl.count() == 1)
    bl.click()
    pg.wait_for_timeout(1500)
    d = pg.evaluate('window.MOCK')['tables']
    verifier('liens : auteur et structure des propositions', d['Propositions']['colonnes'].get('Auteur_fiche', {}).get('type') == 'Ref:Personnes' and d['Propositions']['colonnes'].get('Structure_fiche', {}).get('type') == 'Ref:Structures')
    verifier('liens : votants reliés par l\'adresse', d['Votants']['colonnes'].get('Personne_fiche', {}).get('type') == 'Ref:Personnes' and 'Email' in d['Votants']['colonnes'].get('Personne_fiche', {}).get('formula', ''))
    verifier('aucune erreur JavaScript', not erreurs)
    if erreurs: print(erreurs)
    b.close()
print(f'\n{ok} réussis, {ko} échoués')
