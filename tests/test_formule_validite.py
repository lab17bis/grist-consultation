"""Formules de validité des votes évaluées par le VRAI moteur de formules de Grist (sandbox Python de grist-core).
Les formules viennent de js/app.js (tests/formules.js). Nécessite un clone de grist-core :
  GRIST_SANDBOX=/chemin/grist-core/sandbox python3 tests/test_formule_validite.py"""
import os, sys, json, subprocess, time, unittest
RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SANDBOX = os.environ.get('GRIST_SANDBOX', '/home/claude/grist-core/sandbox')
if not os.path.isdir(os.path.join(SANDBOX, 'grist')):
    print('SKIP : définir GRIST_SANDBOX (dossier sandbox de grist-core)'); sys.exit(0)
sys.path.insert(0, SANDBOX); sys.path.insert(0, os.path.join(SANDBOX, 'grist'))
sys.argv = sys.argv[:1] + sys.argv[1:]
import test_engine, testutil
F = json.loads(subprocess.check_output(['node', os.path.join(RACINE, 'tests', 'formules.js')]))
ANCIENNE = F['valide_publics'].replace("# Une proposition marquée « Sans_vote » ne reçoit aucun vote.\nif $Proposition.Sans_vote:\n  return False\n", '')
assert ANCIENNE != F['valide_publics']

def schema(valide_publics, avec_sans_vote=True):
    cols_prop = [[10, 'Consultation', 'Ref:Consultations', False, '', '', ''], [11, 'Titre', 'Text', False, '', '', '']]
    if avec_sans_vote: cols_prop.append([12, 'Sans_vote', 'Bool', False, '', '', ''])
    return [
        [1, 'Consultations', [[1, 'Titre', 'Text', False, '', '', ''], [2, 'Mode', 'Text', False, '', '', ''], [3, 'Echeance', 'Date', False, '', '', ''],
                              [4, 'Points', 'Int', False, '', '', ''], [5, 'Max_par_proposition', 'Int', False, '', '', ''], [6, 'Identification', 'Text', False, '', '', ''],
                              [7, 'Cloture_vote', 'Int', False, '', '', '']]],
        [2, 'Propositions', cols_prop],
        [3, 'Criteres', [[20, 'Consultation', 'Ref:Consultations', False, '', '', ''], [21, 'Nom', 'Text', False, '', '', '']]],
        [4, 'Codes_vote', [[30, 'Consultation', 'Ref:Consultations', False, '', '', ''], [31, 'Destinataire', 'Text', False, '', '', ''], [32, 'Code', 'Text', False, '', '', '']]],
        [5, 'Votes', [[40, 'Consultation', 'Ref:Consultations', False, '', '', ''], [41, 'Proposition', 'Ref:Propositions', False, '', '', ''], [42, 'Critere', 'Ref:Criteres', False, '', '', ''],
                      [43, 'Valeur', 'Numeric', False, '', '', ''], [44, 'Votant', 'Text', False, '', '', ''], [45, 'Code', 'Text', False, '', '', ''], [46, 'Courriel', 'Text', False, '', '', ''],
                      [47, 'Bulletin', 'Text', True, F['bulletin_votes'], '', ''], [48, 'Valide', 'Bool', True, F['valide_votes'], '', '']]],
        [6, 'Votes_publics', [[50, 'Consultation', 'Ref:Consultations', False, '', '', ''], [51, 'Proposition', 'Ref:Propositions', False, '', '', ''], [52, 'Critere', 'Ref:Criteres', False, '', '', ''],
                              [53, 'Valeur', 'Numeric', False, '', '', ''], [54, 'Code', 'Text', False, '', '', ''], [55, 'Courriel', 'Text', False, '', '', ''],
                              [56, 'Envoye_le', 'DateTime:Europe/Paris', False, '', '', ''],
                              [57, 'Bulletin', 'Text', True, F['bulletin_publics'], '', ''], [58, 'Valide', 'Bool', True, valide_publics, '', '']]],
    ]

class TestValidite(test_engine.EngineTestCase):
    def charger(self, valide_publics, mode='Soutien', avec_sans_vote=True):
        data = {'Consultations': [['id', 'Titre', 'Mode', 'Points', 'Max_par_proposition', 'Identification'], [1, 'C', mode, 5, 3, 'Ouvert']],
                'Propositions': [['id', 'Consultation', 'Titre'] + (['Sans_vote'] if avec_sans_vote else []),
                                 [1, 1, 'Votable'] + ([False] if avec_sans_vote else []), [2, 1, 'Consultative'] + ([True] if avec_sans_vote else []), [3, 1, 'Autre votable'] + ([None] if avec_sans_vote else [])],
                'Criteres': [['id', 'Consultation', 'Nom']], 'Codes_vote': [['id', 'Consultation', 'Destinataire', 'Code']],
                'Votes': [['id', 'Consultation', 'Proposition', 'Valeur', 'Votant']], 'Votes_publics': [['id', 'Consultation', 'Proposition', 'Valeur', 'Envoye_le']]}
        self.load_sample(testutil.parse_test_sample({'SCHEMA': schema(valide_publics, avec_sans_vote), 'DATA': data}))
        t = time.time()
        for pid, val in [(1, 1), (2, 1), (3, 1)]:
            self.apply_user_action(['AddRecord', 'Votes_publics', None, {'Consultation': 1, 'Proposition': pid, 'Valeur': val, 'Envoye_le': t}])
        for pid, val in [(1, 1), (2, 1)]:
            self.apply_user_action(['AddRecord', 'Votes', None, {'Consultation': 1, 'Proposition': pid, 'Valeur': val, 'Votant': 'collegue@exemple.fr'}])

    def valides(self, table):
        return [bool(r.Valide) if not isinstance(r.Valide, Exception) else 'ERR' for r in self.engine.tables[table].lookup_records()] if False else \
            [self.engine.fetch_table(table).columns['Valide'][i] for i in range(len(self.engine.fetch_table(table).row_ids))]

    def test_ancienne_formule_accepte_la_proposition_sans_vote(self):
        self.charger(ANCIENNE)
        self.assertEqual(self.valides('Votes_publics'), [True, True, True])

    def test_nouvelle_formule_refuse_la_proposition_sans_vote(self):
        self.charger(F['valide_publics'])
        self.assertEqual(self.valides('Votes_publics'), [True, False, True])

    def test_votes_faits_dans_grist(self):
        self.charger(F['valide_publics'])
        self.assertEqual(self.valides('Votes'), [True, False])

    def test_vote_par_points_le_budget_ignore_les_votes_refuses(self):
        self.charger(F['valide_publics'], mode='Vote par points')
        # 3 votes de 1 point sur 3 propositions : seul celui de la proposition sans vote est refusé, les autres respectent le budget
        self.assertEqual(self.valides('Votes_publics'), [True, False, True])

    def test_colonne_absente(self):
        # Document dont la formule a été mise à jour sans la colonne Sans_vote : comportement du moteur
        self.charger(F['valide_publics'], avec_sans_vote=False)
        v = self.valides('Votes_publics')
        print('   colonne Sans_vote absente → valeurs de Valide :', v)
        self.assertFalse(any(x is True for x in v), 'un vote ne doit pas être validé quand la formule échoue')

if __name__ == '__main__':
    unittest.main(argv=[sys.argv[0]], verbosity=2)
