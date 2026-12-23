"""Thèmes et propositions réunies, arguments modérés, résultats sur deux critères ; document de la version précédente.
PORT=… python3 tests/test_themes_arguments_axes.py"""
import os, json
from playwright.sync_api import sync_playwright
ok = ko = 0
def verifier(nom, cond, detail=''):
    global ok, ko
    print(('OK   ' if cond else 'ÉCHEC ') + nom + ('' if cond else ' — ' + str(detail))); ok += bool(cond); ko += (not cond)
ICI = os.path.dirname(os.path.abspath(__file__))
U = f'http://localhost:{os.environ.get("PORT", 8781)}/'
def ch(*l): return {'type': 'Choice', 'widgetOptions': json.dumps({'choices': list(l)})}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1300, 'height': 1000}); erreurs = []
    pg.on('pageerror', lambda e: erreurs.append(str(e)))
    def aller(h): pg.goto(U + 'index.html' + h); pg.wait_for_timeout(500)
    aller('#/c/2/themes'); pg.wait_for_selector('.gd-themes')
    verifier('colonnes par thème, « À ranger » d\'abord', pg.locator('.gd-theme h2').all_inner_texts() == ['À ranger', 'Mieux se connaître', 'Organisation du travail', 'Outils et modèles'], pg.locator('.gd-theme h2').all_inner_texts())
    verifier('proposition réunie visible avec son auteur', 'Malik Morel' in pg.locator('.gd-papier__reunies').inner_text() and 'réunit 1 proposition proche' in pg.locator('.gd-themes').inner_text())
    pg.locator('[data-action=creer-theme]').click(); pg.fill('#th-nom', 'Suivi <b>x</b>'); pg.keyboard.press('Enter'); pg.wait_for_timeout(300)
    verifier('thème créé, vide, texte non interprété', 'Suivi <b>x</b>' in pg.locator('.gd-themes').inner_text())
    pg.select_option('#ranger-11', 'Suivi <b>x</b>'); pg.wait_for_timeout(300)
    verifier('rangée au clavier ; plus rien à ranger', 'À ranger' not in pg.locator('.gd-theme h2').all_inner_texts() and 'toutes rangées' in pg.locator('#gd-app').inner_text())
    pg.locator('[data-papier="11"]').drag_to(pg.locator('[data-theme-cible="Outils et modèles"] h2'), source_position={'x': 6, 'y': 6}); pg.wait_for_timeout(400)
    verifier('rangée au glisser-déposer', 'Pourquoi les comptes rendus' in pg.locator('[data-theme-cible="Outils et modèles"]').inner_text())
    # Réunir : les soutiens s'additionnent, une personne compte une fois.
    votes = pg.evaluate("""async () => { const d = await fetch('exemples/demo.json').then(r => r.json()); const s = i => new Set(d.Votes.filter(v => v.Proposition === i).map(v => v.Votant)); const u = (a, b) => new Set([...a, ...b]).size;
      return { un: u(s(6), s(10)), six: s(6).size, dix: s(10).size, sept: s(7).size, deux: u(s(7), s(9)) }; }""")
    pg.locator('[data-reunir="9"]').click(); verifier('les propositions du même thème sont proposées d\'abord', pg.locator('#re-avec option').first.get_attribute('value') in ('7', '11', '12'))
    pg.select_option('#re-avec', '7'); pg.locator('dialog button[type=submit]').click(); pg.wait_for_timeout(400)
    verifier('réunie', 'Réunie avec' in pg.locator('.gd-alerte').inner_text())
    aller('#/c/2'); pg.locator('[data-soutenir="8"]').click(); pg.wait_for_timeout(300)
    verifier('proposition réunie : pas de second vote', pg.locator('[data-soutenir="10"], [data-soutenir="9"]').count() == 0 and pg.locator('[data-soutenir="6"]').count() == 1)
    aller('#/c/2/resultats'); t = pg.locator('.gd-classement').inner_text()
    verifier('classement : votes réunis, chaque personne comptée une fois', f'{votes["un"]} soutien' in t and f'{votes["deux"]} soutien' in t and "Des visites d'autres services" not in t, (votes, t))
    # Arguments
    aller('#/c/2/p/8'); t = pg.locator('.gd-arguments').inner_text()
    verifier('arguments affichés, argument à relire caché', 'Pour (1)' in t and "Points d'attention (1)" in t and 'Choisir le même jour' not in t, t)
    pg.locator('[data-partager="1"]').click(); pg.wait_for_timeout(300)
    verifier('partager un avis : compté une fois, retirable', '(3)' in pg.locator('.gd-arguments__pour').inner_text() and pg.locator('#partager-1').get_attribute('aria-pressed') == 'true')
    pg.locator('[data-partager="1"]').click(); pg.wait_for_timeout(300); verifier('partage retiré', '(2)' in pg.locator('.gd-arguments__pour').inner_text())
    pg.locator('.gd-argument-form [type=submit]').click(); verifier('argument vide refusé', pg.locator('.gd-argument-form .fr-error-text, .gd-argument-form .fr-message--error').count() >= 1)
    pg.locator('[for=ar-1]').click(); pg.fill('#ar-texte', '<img src=x onerror=window.PIEGE=1>'); pg.locator('.gd-argument-form [type=submit]').click(); pg.wait_for_timeout(400)
    t = pg.locator('.gd-arguments__attention').inner_text()
    verifier('argument déposé : visible par son auteur, en attente, non interprété', 'EN ATTENTE' in t.upper() and '<img' in t and pg.evaluate('window.PIEGE') is None, t)
    aller('#/c/2/gerer'); verifier('deux arguments à relire, dits à la personne qui gère', '2 ARGUMENTS À RELIRE' in pg.locator('.gd-titre-ligne').first.inner_text().upper() and '2 arguments à relire' in pg.locator('.gd-controle').inner_text())
    pg.locator('[data-argument-etat="Affiché"]').first.click(); pg.wait_for_timeout(300); pg.locator('[data-argument-etat="Écarté"]').first.click(); pg.wait_for_timeout(300)
    verifier('relecture : afficher, écarter', 'ARGUMENT' not in pg.locator('.gd-titre-ligne').first.inner_text().upper())
    pg.select_option('#arg-mode', 'Désactivés'); pg.wait_for_timeout(300); aller('#/c/2/p/8'); verifier('arguments désactivés pour cette consultation', pg.locator('.gd-arguments').count() == 0)
    # Deux critères
    aller('#/c/4/resultats')
    verifier('deux critères : autant de points que de propositions, notes écrites', pg.locator('.gd-ax-point').count() == 3 and pg.locator('.gd-axes__liste li').count() == 3)
    pg.select_option('#axe-y', index=2); pg.wait_for_timeout(200); verifier('changer d\'axe', 'Coût' in pg.locator('.gd-axes__vue').inner_text())
    pg.select_option('#axe-x', index=2); pg.wait_for_timeout(200); verifier('deux fois le même critère : dit clairement', 'deux critères différents' in pg.locator('.gd-axes').inner_text())
    aller('#/c/2/resultats'); verifier('hors notation : pas d\'axes', pg.locator('.gd-axes').count() == 0)
    pg.set_viewport_size({'width': 390, 'height': 800})
    for h in ['#/c/2/themes', '#/c/2/p/8', '#/c/4/resultats']:
        aller(h); verifier('téléphone sans débordement ' + h, pg.evaluate('document.documentElement.scrollWidth <= innerWidth'))
    verifier('aucune erreur JavaScript', not erreurs, erreurs); pg.close()

    # Document de la version précédente : rien n'est réclamé, tout est proposé à la demande.
    T = lambda **k: {'colonnes': {c: ({'type': v} if isinstance(v, str) else v) for c, v in k.items()}, 'lignes': []}
    tables = {
        'Consultations': T(Titre='Text', Question='Text', Description='Text', Mode=ch('Soutien', 'Notation'), Phase=ch('Dépôt et vote'), Echeance='Date', Resultats=ch('Toujours'), Points='Int', Max_par_proposition='Int', Publique='Bool'),
        'Propositions': T(Consultation='Ref:Consultations', Titre='Text', Description='Text', Type='Text', Auteur='Text', Structure='Text', Lien='Text', Image='Text', Illustration='Attachments', Statut='Text', Suite='Text', Masquee='Bool', Sans_vote='Bool', Deposee_par='Text', Deposee_le='DateTime:Europe/Paris'),
        'Criteres': T(Consultation='Ref:Consultations', Nom='Text', Description='Text', Poids='Numeric'), 'Votes': T(Consultation='Ref:Consultations', Proposition='Ref:Propositions', Critere='Ref:Criteres', Valeur='Numeric', Votant='Text', Vote_le='DateTime:Europe/Paris'), 'Votants': T(Email={'type': 'Text', 'isFormula': False, 'formula': 'user.Email'}, Nom={'type': 'Text', 'isFormula': False, 'formula': 'user.Name'})}
    tables['Consultations']['lignes'] = [{'id': 1, 'Titre': 'Ancienne', 'Mode': 'Soutien', 'Phase': 'Dépôt et vote', 'Resultats': 'Toujours', 'Publique': True}]
    tables['Propositions']['lignes'] = [{'id': i, 'Consultation': 1, 'Titre': f'P{i}', 'Description': 'd', 'Masquee': False, 'Sans_vote': False} for i in (1, 2, 3)]
    pg = b.new_page(viewport={'width': 1300, 'height': 1000}); erreurs = []
    pg.on('pageerror', lambda e: erreurs.append(str(e)))
    pg.route('**/grist-plugin-api.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=open(os.path.join(ICI, 'grist-mock.js')).read()))
    pg.goto(U + 'tests/hote.html'); pg.evaluate("([m, u]) => { window.MOCK = m; document.getElementById('w').src = u; }", [{'tables': tables, 'table': 'Consultations', 'utilisateur': {'email': 'a@exemple.fr', 'nom': 'A'}}, '../index.html#/c/1']); pg.wait_for_timeout(2500)
    f = pg.frames[1]; t = f.locator('#gd-app').inner_text()
    verifier('ancien document : aucune colonne réclamée, propositions intactes', 'manquent' not in t and all(x in t for x in ['P1', 'P2', 'P3']), t[:300])
    f.locator('a', has_text='Thèmes').first.click(); pg.wait_for_timeout(400)
    f.locator('[data-action=activer-themes]').click(); pg.wait_for_timeout(900)
    cols = pg.evaluate('Object.keys(MOCK.tables.Propositions.colonnes)')
    verifier('deux colonnes ajoutées à la demande, les autres gardées', cols[-2:] == ['Theme', 'Reunie_avec'] and len(cols) == 17, cols)
    f.locator('a', has_text='Gérer').first.click(); pg.wait_for_timeout(400)
    f.locator('[data-action=installer-arguments]').click(); pg.wait_for_timeout(1200)
    m = pg.evaluate("[Object.keys((MOCK.tables.Arguments || {colonnes: {}}).colonnes), MOCK.tables.Consultations.lignes[0].Arguments]")
    verifier('table Arguments créée, relecture par défaut', m[0] == ['Proposition', 'Sens', 'Texte', 'Auteur', 'Etat', 'Partage', 'Depose_par', 'Depose_le'] and m[1] == 'Relus avant affichage', m)
    verifier('aucune erreur JavaScript (dans Grist)', not erreurs, erreurs)
    b.close()
print(f'\n{ok} réussis, {ko} échecs')
raise SystemExit(1 if ko else 0)
