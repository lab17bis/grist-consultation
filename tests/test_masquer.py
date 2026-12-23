"""Masquer et afficher une proposition depuis « Gérer », exporter les résultats, déclaration d'accessibilité. Mode démonstration.
Serveur à lancer à la racine du dépôt : python3 -m http.server 8794"""
import os, sys
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8794/index.html?demo'
CHROME = os.environ.get('CHROME') or ('/usr/bin/google-chrome' if os.path.exists('/usr/bin/google-chrome') else None)
res = []
def ok(nom, cond, detail=''): res.append(bool(cond)); print(('OK    ' if cond else 'ÉCHEC ') + nom + ('' if cond else ' : ' + str(detail)))
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    c = b.new_context(viewport={'width': 1200, 'height': 900}, accept_downloads=True)
    pg = c.new_page(); pg.route('**/grist-plugin-api.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=''))
    pg.goto(BASE + '#/c/1/gerer'); pg.locator('[data-masquer]').first.wait_for()
    n = pg.locator('[data-masquer]').count(); titre = pg.locator('.gd-moderer__ligne', has=pg.locator('[data-masquer]')).first.locator('div').inner_text()
    pg.locator('[data-masquer]').first.click(); pg.wait_for_timeout(400)
    ok('masquée : badge et bouton « Afficher »', pg.locator('.gd-moderer .fr-badge', has_text='Masquée').count() == 1 and pg.locator('[data-masquer][data-valeur=non]').count() == 1)
    ok('le focus reste sur le bouton', pg.evaluate("document.activeElement.hasAttribute('data-masquer')"))
    pg.goto(BASE + '#/c/1/propositions'); pg.wait_for_timeout(400)
    pg.goto(BASE + '#/c/1/gerer'); pg.wait_for_timeout(400)
    ok('toutes les propositions restent dans « Gérer »', pg.locator('[data-masquer]').count() == n)
    pg.goto(BASE + '#/c/1/resultats'); pg.locator('.gd-classement').wait_for()
    ok('masquée : absente des résultats', titre not in pg.locator('.gd-classement').inner_text(), titre)
    pg.locator('[data-lab-export-ouvrir]').click()
    ok('export : ordre commun des choix', pg.locator('.lab-export__liste button').all_inner_texts() == ['Tableau (CSV)', 'Imprimer ou PDF', 'Copier le résumé'])
    with pg.expect_download() as d: pg.locator('[data-lab-export-action=csv]').click()
    d.value.save_as('/tmp/resultats-test.csv'); t = open('/tmp/resultats-test.csv', encoding='utf-8-sig').read()
    ok('export : classement sans proposition masquée ni adresse de votant', t.startswith('Rang;Proposition') and titre not in t and '@' not in t, t[:200])
    pg.keyboard.press('Escape')
    ok('déclaration incomplète : la mention du pied de page n\'est pas un lien', pg.locator('[data-pd-declaration]').count() == 0)
    r = pg.evaluate("""()=>{const P=window.PageDSFR;const q={titre:'Essai',pied:{accessibilite:'non conforme',obligatoires:{mentions:'https://a.fr/m',cookies:'javascript:alert(1)'},declaration:{mode:'ici',administration:'Administration <b>x</b>',contact:'contact@exemple.fr'}}};
      const z=document.createElement('div');z.innerHTML='<div id=\"h\"></div><p>contenu</p><div id=\"q\"></div>';document.body.append(z);P.appliquer(q,{entete:z.querySelector('#h'),pied:z.querySelector('#q')});
      const l=[...z.querySelectorAll('.fr-footer__bottom-link')].map(e=>e.textContent);z.querySelector('[data-pd-declaration]').click();const d=z.querySelector('.pd-declaration');
      const o={l,m:P.manques(q),h1:d.querySelector('h1').textContent,b:d.querySelectorAll('b').length,mail:!!d.querySelector('a[href=\"mailto:contact@exemple.fr\"]'),cache:getComputedStyle(z.querySelector(':scope > p')).display};d.querySelector('button').click();o.ferme=!z.querySelector('.pd-declaration');z.remove();return o}""")
    ok('pied de page : lien rempli affiché, adresse dangereuse refusée', r['l'] == ['Accessibilité : non conforme', 'Mentions légales'], r['l'])
    ok('liste des éléments manquants', r['m'] == ['Données personnelles', 'Gestion des cookies'], r['m'])
    ok('déclaration : titre, contact, texte jamais lu comme du HTML', r['h1'] == "Déclaration d'accessibilité" and r['mail'] and r['b'] == 0, r)
    ok('déclaration : à la place du contenu, puis refermée', r['cache'] == 'none' and r['ferme'], r)
    b.close()
print(res.count(True), 'réussis,', res.count(False), 'échoués'); sys.exit(0 if all(res) else 1)
