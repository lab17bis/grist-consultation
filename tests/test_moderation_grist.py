"""Dépôt public et modération dans Grist (API simulée) : création du formulaire de dépôt en un clic, lien collé une fois,
questions qui suivent les champs réglables, modération (Rendre visible / Écarter), case Publique.
Lancer un serveur à la racine, puis : PORT=… python3 tests/test_moderation_grist.py"""
import os, json
from playwright.sync_api import sync_playwright
ok = ko = 0
def verifier(nom, cond):
    global ok, ko
    print(('OK   ' if cond else 'ÉCHEC ') + nom); ok += bool(cond); ko += (not cond)
mockjs = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'grist-mock.js')).read()
def ouvrir(b, mock, erreurs):
    pg = b.new_page(viewport={'width': 1280, 'height': 900})
    pg.on('pageerror', lambda e: erreurs.append(str(e)))
    pg.route('https://docs.getgrist.com/grist-plugin-api.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=mockjs))
    pg.route('https://grist.test/**', lambda r: r.fulfill(status=200, content_type='application/json', body='{}'))
    pg.goto(f'http://localhost:{os.environ.get("PORT", 8781)}/tests/hote.html')
    pg.evaluate('m => { window.MOCK = m; charger(); }', mock)
    return pg, pg.frame_locator('#w')
mock = lambda pg: pg.evaluate('window.MOCK')
def etat(pg): m = mock(pg); return dict(m['tables']), m.get('sys', {})
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    erreurs = []
    m = {'tables': {'Table1': {'colonnes': {'A': {'type': 'Text'}}, 'lignes': []}}, 'table': 'Table1', 'utilisateur': {'email': 'agent@exemple.fr', 'nom': 'Agent Test'}}
    pg, f = ouvrir(b, m, erreurs)
    f.get_by_role('button', name='Créer les tables avec un exemple fictif').click()
    f.locator('.gd-cartes').first.wait_for()
    d, sys = etat(pg)
    verifier('installation : colonne Publique, consultations publiques', 'Publique' in d['Consultations']['colonnes'] and all(c['Publique'] is True for c in d['Consultations']['lignes']))
    verifier('pas de table de dépôt avant le clic', 'Propositions_publiques' not in d)
    # --- Un clic : table, formulaire publié, éditeur, questions
    f.locator('.cl-barre .cl-onglets label', has_text='Réglages').click(); f.locator('label', has_text='Votes').first.click()
    f.get_by_role('button', name='Créer le formulaire de dépôt').click()
    f.get_by_role('button', name='Vérifier et enregistrer').wait_for(); pg.wait_for_timeout(300)
    d, sys = etat(pg)
    t = d.get('Propositions_publiques', {'colonnes': {}, 'lignes': []})
    verifier('table Propositions_publiques créée avec les champs de saisie et l\'état de modération', all(c in t['colonnes'] for c in ['Consultation', 'Titre', 'Description', 'Type', 'Auteur', 'Structure', 'Lien', 'Envoye_le', 'Traitee', 'Ecartee']))
    sec = [s for s in sys['_grist_Views_section'] if s.get('parentKey') == 'form']
    verifier('formulaire Grist créé et publié sur cette table', len(sec) == 1 and json.loads(sec[0]['shareOptions']) == {'form': True, 'publish': True} and len(sys['_grist_Shares']) == 1)
    cus = [s for s in sys['_grist_Views_section'] if s.get('parentKey') == 'custom' and 'editeur.html' in s.get('options', '')]
    verifier('page d\'édition du questionnaire créée', len(cus) == 1)
    cfg = json.loads(t['colonnes']['Config_questionnaire']['description'])
    els = {e['id']: e for e in cfg['etapes'][0]['elements']}
    verifier('questions : consultation masquée et préremplie, titre et description obligatoires, type en liste', els['q_cons']['prerempli'] == 'masquee' and els['q_titre']['obligatoire'] and els['q_desc']['obligatoire'] and els['q_type']['choix'] and 'q_auteur' in els)
    # numéros de colonnes comme les attribue la simulation : tables dans l'ordre du document, colonnes dans l'ordre déclaré
    n = 0; ids = {}
    for tn, tv in d.items():
        for cn in tv['colonnes']:
            n += 1; ids[(tn, cn)] = n
    en_form = {cn for (tn, cn), i in ids.items() if tn == 'Propositions_publiques' and i in [x['colRef'] for x in sys['_grist_Views_section_field'] if x['parentId'] == sec[0]['id']]}
    verifier('le formulaire propose les champs de saisie, ni la date d\'envoi ni l\'état de modération', {'Consultation', 'Titre', 'Description', 'Type', 'Auteur', 'Structure', 'Lien'} <= en_form and not ({'Envoye_le', 'Traitee', 'Ecartee'} & en_form))
    # --- Lien collé une fois
    f.locator('#vc-lien-depot').fill('https://grist.test/o/org/forms/CLEPUBLIQUE/%d' % sec[0]['id'])
    f.get_by_role('button', name='Vérifier et enregistrer').click(); f.get_by_text('Lien enregistré').wait_for(); pg.wait_for_timeout(200)
    d, sys = etat(pg)
    cons_cfg = json.loads(d['Consultations']['colonnes']['Config_consultation']['description'])
    lien = cons_cfg['publication']['lienDepot']
    verifier('lien enregistré : questionnaire + formulaire + consultation préremplie', 'formulaire.html?grist=' in lien and 'CLEPUBLIQUE' in lien and lien.endswith('&pre_Consultation={consultation}'))
    cfg = json.loads(d['Propositions_publiques']['colonnes']['Config_questionnaire']['description'])
    verifier('le lien du formulaire est repris dans la configuration du questionnaire', cfg['publication'].get('lienGrist', '').endswith('/forms/CLEPUBLIQUE/%d' % sec[0]['id']))
    f.get_by_text('Le formulaire de dépôt est en place').wait_for()
    verifier('étape terminée : état « en place » et bouton de mise à jour', f.get_by_role('button', name='Mettre à jour le formulaire de dépôt').count() == 1)
    doc = d; sy = sys; pg.close()
    # --- Un champ supplémentaire est réglé : la table et les questions suivent toute seules
    cons_cfg['champsPerso'] = [{'id': 'Budget', 'label': 'Budget estimé', 'type': 'nombre', 'requis': True}]
    doc['Consultations']['colonnes']['Config_consultation']['description'] = json.dumps(cons_cfg)
    doc['Propositions']['colonnes']['Budget'] = {'type': 'Numeric', 'label': 'Budget estimé'}
    pg, f = ouvrir(b, dict(m, tables=doc, sys=sy), erreurs)
    f.locator('.gd-cartes').first.wait_for(); pg.wait_for_timeout(800)
    d, sys = etat(pg)
    cfg = json.loads(d['Propositions_publiques']['colonnes']['Config_questionnaire']['description'])
    els = {e['id']: e for e in cfg['etapes'][0]['elements']}
    verifier('champ supplémentaire : colonne ajoutée à la table de dépôt', 'Budget' in d['Propositions_publiques']['colonnes'])
    verifier('champ supplémentaire : question ajoutée, obligatoire, du bon type', 'q_p_Budget' in els and els['q_p_Budget']['type'] == 'Numeric' and els['q_p_Budget']['obligatoire'] and els['q_p_Budget']['colonne'] == 'Budget')
    verifier('le reste du questionnaire est intact (lien du formulaire gardé)', cfg['publication'].get('lienGrist', '').endswith('CLEPUBLIQUE/%d' % sec[0]['id']) and 'q_titre' in els)
    # --- Modération
    cons = d['Consultations']['lignes'][0]['id']
    d['Propositions_publiques']['lignes'] += [
        {'id': 1, 'Consultation': cons, 'Titre': 'Idée du formulaire public', 'Description': 'Texte', 'Auteur': 'Passant', 'Budget': 120, 'Traitee': False},
        {'id': 2, 'Consultation': cons, 'Titre': 'Annonce indésirable', 'Description': 'Hors sujet', 'Traitee': False}]
    doc = d; sy = sys; pg.close()
    pg, f = ouvrir(b, dict(m, tables=doc, sys=sy), erreurs)
    f.locator('.gd-cartes').first.wait_for(); f.locator('.gd-cartes a').first.click(); f.locator('.gd-titre-ligne').wait_for(); pg.wait_for_timeout(300)
    verifier('en-tête : badge « 2 à modérer »', f.get_by_role('link', name='2 à modérer').count() == 1)
    verifier('un dépôt en attente n\'est pas sur le mur', f.get_by_text('Idée du formulaire public').count() == 0)
    f.get_by_role('link', name='2 à modérer').click(); f.locator('[data-valider]').first.wait_for()
    n0 = len(mock(pg)['tables']['Propositions']['lignes'])
    f.locator('[data-valider="1"]').click(); pg.wait_for_timeout(500)
    d, sys = etat(pg)
    new = [x for x in d['Propositions']['lignes'] if x.get('Titre') == 'Idée du formulaire public']
    verifier('rendre visible : proposition copiée avec auteur, statut initial et champ supplémentaire', len(new) == 1 and new[0]['Auteur'] == 'Passant' and new[0]['Statut'] and new[0].get('Budget') == 120 and len(d['Propositions']['lignes']) == n0 + 1)
    verifier('rendre visible : le dépôt est marqué traité', [x['Traitee'] for x in d['Propositions_publiques']['lignes'] if x['id'] == 1] == [True])
    f.locator('[data-rejeter="2"]').click(); pg.wait_for_timeout(500)
    d, sys = etat(pg)
    verifier('écarter : rien n\'est copié, le dépôt est marqué écarté', len(d['Propositions']['lignes']) == n0 + 1 and [(x['Traitee'], x['Ecartee']) for x in d['Propositions_publiques']['lignes'] if x['id'] == 2] == [(True, True)])
    verifier('plus rien à modérer', 'Aucune proposition à modérer' in f.locator('body').inner_text())
    # --- Colonne Publique absente : documents existants
    doc = d; pg.close()
    del doc['Consultations']['colonnes']['Publique']
    for l in doc['Consultations']['lignes']: l.pop('Publique', None)
    pg, f = ouvrir(b, dict(m, tables=doc, sys=sys), erreurs)
    f.locator('.gd-cartes').first.wait_for()
    verifier('colonne facultative absente : aucun bandeau d\'alerte', f.get_by_text('Des colonnes attendues manquent').count() == 0)
    f.locator('.gd-cartes a').first.click(); f.locator('.gd-titre-ligne').wait_for()
    f.get_by_role('link', name='Gérer', exact=True).click(); f.get_by_role('button', name='Ajouter la colonne').wait_for()
    f.get_by_role('button', name='Ajouter la colonne').click(); pg.wait_for_timeout(500)
    d3 = mock(pg)['tables']['Consultations']
    verifier('migration : colonne Publique ajoutée, consultations existantes publiques', 'Publique' in d3['colonnes'] and all(x.get('Publique') is True for x in d3['lignes']))
    verifier('aucune erreur JavaScript', not erreurs)
    if erreurs: print(erreurs)
    b.close()
print(f'\n{ok} réussis, {ko} échecs'); raise SystemExit(1 if ko else 0)
