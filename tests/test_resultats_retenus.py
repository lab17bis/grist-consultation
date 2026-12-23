"""Résultats retenus jusqu'à la clôture : formule, colonnes, règles d'accès, page publique (API Grist simulée).
L'API simulée n'applique pas les règles d'accès : leur effet réel se vérifie dans un document Grist.
Lancer un serveur à la racine du dépôt (python3 -m http.server PORT), puis : PORT=… python3 tests/test_resultats_retenus.py"""
import os, sys, json, subprocess, datetime, re
from playwright.sync_api import sync_playwright
ICI = os.path.dirname(os.path.abspath(__file__)); PORT = os.environ.get('PORT', 8781)
ok = ko = 0
def verifier(nom, cond, detail=''):
    global ok, ko
    print(('OK   ' if cond else 'ÉCHEC ') + nom + ('' if cond else f' — {detail}')); ok += bool(cond); ko += (not cond)
# 1. Formule, exécutée en Python avec un jour fixé.
f = json.loads(subprocess.check_output(['node', os.path.join(ICI, 'formules.js')]))['masques']
jour = datetime.date(2026, 12, 22); veille = jour - datetime.timedelta(days=1)
espace = {'TODAY': lambda: jour}
exec('def masques(Phase, Echeance, Resultats):\n' + '\n'.join('  ' + l for l in re.sub(r'\$(\w+)', r'\1', f).split('\n')), espace)
for cas, attendu in [(('Dépôt et vote', None, 'À la clôture'), True), (('Vote seulement', jour, 'Après avoir voté'), True), (('Vote seulement', veille, 'À la clôture'), False),
                     (('Close', None, 'À la clôture'), False), (('Dépôt et vote', None, 'Toujours'), False), (('Dépôt et vote', None, ''), False)]:
    verifier(f'formule {cas[0]}, échéance {cas[1]}, {cas[2] or "non réglé"} : {attendu}', espace['masques'](*cas) is attendu)
# 2. Mise à jour d'un document déjà équipé : colonnes et règles ajoutées, règles existantes gardées une seule fois.
# Comme dans tout document Grist, une règle par défaut existe (table vide = personne non propriétaire).
ACL = {'_grist_ACLResources': {'colonnes': {'tableId': {'type': 'Text'}, 'colIds': {'type': 'Text'}}, 'lignes': [{'id': 1, 'tableId': '', 'colIds': ''}]},
       '_grist_ACLRules': {'colonnes': {c: {'type': 'Any'} for c in ['resource', 'aclFormula', 'permissionsText', 'rulePos', 'memo', 'userAttributes']}, 'lignes': [{'id': 1, 'resource': 1, 'aclFormula': '', 'permissionsText': '', 'memo': ''}]}}
def ouvrir(b, mock, erreurs):
    pg = b.new_page(viewport={'width': 1280, 'height': 900}); pg.on('pageerror', lambda e: erreurs.append(str(e)))
    js = open(os.path.join(ICI, 'grist-mock.js')).read()
    pg.route('https://docs.getgrist.com/grist-plugin-api.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=js))
    pg.goto(f'http://localhost:{PORT}/tests/hote.html'); pg.evaluate('m => { window.MOCK = m; charger(); }', mock)
    return pg, pg.frame_locator('#w')
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox']); err = []
    m = {'tables': dict(ACL, Table1={'colonnes': {'A': {'type': 'Text'}}, 'lignes': []}), 'table': 'Table1', 'utilisateur': {'email': 'agent@exemple.fr', 'nom': 'Agent Test'}}
    pg, fr = ouvrir(b, m, err)
    fr.get_by_role('button', name='Créer les tables avec un exemple fictif').click(); fr.locator('.gd-cartes').first.wait_for(); pg.wait_for_timeout(500)
    doc = pg.evaluate('window.MOCK')['tables']; pg.close()
    def votes(fr): fr.locator('.cl-onglets button', has_text='Réglages').click(); fr.locator('.cl-sous button', has_text='Votes').click(); fr.locator('#vc-niveau').wait_for()
    def regles(d):
        res = {r['id']: (r['tableId'], r['colIds']) for r in d['_grist_ACLResources']['lignes']}
        return [(res[r['resource']], r.get('permissionsText', ''), r.get('aclFormula', ''), r.get('memo', '')) for r in d['_grist_ACLRules']['lignes'] if r.get('aclFormula')]
    pg, fr = ouvrir(b, dict(m, tables=doc), err); fr.locator('.gd-cartes').first.wait_for()
    votes(fr); fr.locator('#vc-niveau').select_option('Code individuel'); pg.wait_for_timeout(2000)
    d = pg.evaluate('window.MOCK')['tables']; pg.close()
    verifier('installation : trois colonnes calculées', all('Resultats_masques' in d[t]['colonnes'] for t in ('Consultations', 'Votes', 'Votes_publics')))
    neuves = [r for r in regles(d) if 'Resultats_masques' in r[2]]
    verifier('installation : deux règles de lecture', sorted(r[0][0] for r in neuves) == ['Votes', 'Votes_publics'] and all(r[1] == '-R' for r in neuves), regles(d))
    toutes = sorted(regles(d))
    # Document équipé par la version précédente : ni les colonnes, ni les deux règles. Une règle posée à la main sur une autre table.
    anc = json.loads(json.dumps(d))
    for t in ('Consultations', 'Votes', 'Votes_publics'): del anc[t]['colonnes']['Resultats_masques']
    anc['_grist_ACLRules']['lignes'] = [r for r in anc['_grist_ACLRules']['lignes'] if 'Resultats_masques' not in (r.get('aclFormula') or '')]
    anc['_grist_ACLResources']['lignes'].append({'id': 900, 'tableId': 'Table1', 'colIds': '*'})
    anc['_grist_ACLRules']['lignes'].append({'id': 901, 'resource': 900, 'aclFormula': 'user.Access != OWNER', 'permissionsText': '-U', 'memo': 'Règle maison', 'rulePos': 99})
    pg, fr = ouvrir(b, dict(m, tables=anc), err); fr.locator('.gd-cartes').first.wait_for(); votes(fr)
    maj = fr.get_by_role('button', name='Mettre à jour le contrôle du vote')
    verifier('version précédente : mise à jour proposée', maj.count() == 1)
    maj.click(); pg.wait_for_timeout(2000); d = pg.evaluate('window.MOCK')['tables']
    maison = [r for r in regles(d) if r[3] == 'Règle maison']
    verifier('mise à jour : mêmes règles qu\'une installation neuve, sans doublon', sorted(r for r in regles(d) if r[3] != 'Règle maison') == toutes and len([r for r in toutes if 'votants et les codes' in r[3]]) == 1, [x for x in toutes if x not in regles(d)] + ['en trop'] + [x for x in regles(d) if x not in toutes] + [len(regles(d)), len(toutes)])
    verifier('mise à jour : règle maison gardée', len(maison) == 1); pg.close()
    # Règle maison sur Votes : l'outil ne touche à rien.
    anc['_grist_ACLResources']['lignes'] = [r for r in anc['_grist_ACLResources']['lignes'] if r['id'] != 900]
    idv = [r['id'] for r in anc['_grist_ACLResources']['lignes'] if (r['tableId'], r['colIds']) == ('Votes', '*')][0]
    [r for r in anc['_grist_ACLRules']['lignes'] if r['id'] == 901][0]['resource'] = idv
    pg, fr = ouvrir(b, dict(m, tables=anc), err); fr.locator('.gd-cartes').first.wait_for(); votes(fr)
    fr.get_by_role('button', name='Mettre à jour le contrôle du vote').click(); pg.wait_for_timeout(2000); d = pg.evaluate('window.MOCK')['tables']
    verifier('règle maison sur Votes : règles de Votes laissées telles quelles', len([r for r in regles(d) if r[0] == ('Votes', '*')]) == 3 and any(r[3] == 'Règle maison' for r in regles(d)), regles(d)); pg.close()
    # 3. Page publique : Grist ne donne aucun vote ; ni compte, ni classement vide.
    pub = json.loads(json.dumps(d)); c = pub['Consultations']['lignes'][0]
    cid = c['id']; c.update({'Phase': 'Dépôt et vote', 'Resultats': 'À la clôture', 'Resultats_masques': True, 'Publique': True}); c.pop('Echeance', None)
    def api(r):
        u = r.request.url; t = re.search(r'/tables/(\w+)/(records|columns)', u); corps = {}
        if not t: corps = {'tables': [{'id': n, 'fields': {}} for n in pub if not n.startswith('_')]}
        elif t.group(1) not in pub: return r.fulfill(status=404, body='{}')
        elif t.group(2) == 'columns': corps = {'columns': [{'id': n, 'fields': {k: v for k, v in x.items() if v is not None}} for n, x in pub[t.group(1)]['colonnes'].items()]}
        else:
            # Ce que renvoie Grist quand la règle s'applique : la table, sans aucune ligne.
            lignes = [] if t.group(1) in ('Votes', 'Votes_publics') else pub[t.group(1)]['lignes']
            corps = {'records': [{'id': l['id'], 'fields': {k: v for k, v in l.items() if k != 'id'}} for l in lignes]}
        r.fulfill(status=200, content_type='application/json', body=json.dumps(corps))
    def publique():
        pg = b.new_page(); pg.on('pageerror', lambda e: err.append(str(e))); pg.route('https://docs.getgrist.com/**', lambda r: r.fulfill(status=200, content_type='application/javascript', body=''))
        pg.route(re.compile(r'^http://localhost:\d+/api/docs/'), api); pg.goto(f'http://localhost:{PORT}/index.html?public=1&doc=http://localhost:{PORT}/api/docs/essai&table=Consultations#/c/{cid}/resultats'); pg.wait_for_timeout(1500)
        x = pg.inner_text('body'); pg.close(); return x
    x = publique()
    verifier('page publique : résultats annoncés pour la clôture', 'seront visibles à la clôture' in x, x[:300])
    verifier('page publique : aucun nombre de participants', 'participant' not in x.lower(), x[:300])
    c['Echeance'] = 1.0; x = publique()
    verifier('échéance passée, Grist pas encore à jour : pas de résultat vide', 'seront visibles à la clôture' in x, x[:300])
    c['Resultats_masques'] = False; x = publique()
    verifier('consultation close : résultats affichés', 'Classement' in x, x[:300])
    verifier('aucune erreur JavaScript', not err, err); b.close()
print(f'{ok} OK, {ko} échec(s)'); sys.exit(1 if ko else 0)
