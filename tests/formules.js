// Extrait de js/app.js les formules Grist générées par le widget (validité des votes, bulletin, code utilisé) et les imprime en JSON.
// Utilisé par tests/test_formule_validite.py. Usage : node tests/formules.js
const fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
const debut = src.indexOf('  function formuleBulletin(table)'), fin = src.indexOf('  var ALPHABET_CODES');
if (debut < 0 || fin < 0) { console.error('formules introuvables dans app.js'); process.exit(1); }
const code = "var TABLE_PUBLICS = 'Votes_publics', TABLE_CODES = 'Codes_vote', CODE_COMMUN = 'Code commun';\n" + src.slice(debut, fin) +
  "\nreturn { bulletin_votes: FORMULE_BULLETIN, bulletin_publics: FORMULE_BULLETIN_PUBLIC, valide_votes: FORMULE_VALIDE, valide_publics: FORMULE_VALIDE_PUBLIC, utilise: FORMULE_UTILISE, masques: FORMULE_MASQUES };";
console.log(JSON.stringify(new Function(code)()));
