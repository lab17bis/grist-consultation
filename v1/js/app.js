/*
 * grist-consultation – recueillir des propositions, les mettre au vote et décider des suites,
 * widget-outil Grist au DSFR.
 *
 * Une consultation regroupe des propositions (idées, réalisations à valoriser, questions…).
 * Selon son mode, chaque personne connectée les soutient, répartit des points, fait un choix
 * unique ou les note selon des critères pondérés. Les résultats et les suites données
 * (retenue, en cours, réalisée…) sont visibles par toute l'équipe.
 *
 * Le widget lit et écrit dans le document Grist avec les droits de la personne connectée.
 * Hors de Grist (page ouverte directement), il charge des données fictives et simule les
 * écritures en mémoire.
 */
(function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Référentiels
  // ---------------------------------------------------------------------------

  var DEFAUTS = {
    types: ['Idée', 'Réalisation à valoriser', 'Question', 'Signal de veille'],
    statuts: ['Déposée', 'À l\'étude', 'Retenue', 'En cours', 'Réalisée', 'Non retenue']
  };
  var MODES = ['Soutien', 'Vote par points', 'Choix unique', 'Notation'];
  var AIDE_MODE = {
    'Soutien': 'Soutenez autant de propositions que vous le souhaitez.',
    'Vote par points': 'Répartissez vos points entre les propositions qui comptent le plus pour vous.',
    'Choix unique': 'Choisissez une seule proposition. Vous pouvez changer d\'avis tant que le vote est ouvert.',
    'Notation': 'Notez chaque proposition de 1 à 5 sur chaque critère. Le classement tient compte du poids des critères.'
  };
  var PHASES = ['Dépôt et vote', 'Dépôt seulement', 'Vote seulement', 'Close'];
  // Les valeurs stockées ne changent pas (les documents existants et le code s'y appuient) : seul l'affichage est renommé.
  var LIBELLE_PHASE = { 'Dépôt et vote': 'Contributions et avis', 'Dépôt seulement': 'Appel à contributions', 'Vote seulement': 'Appel à avis', 'Close': 'Clos' };
  function libellePhase(v) { return LIBELLE_PHASE[v] || v; }
  var VISIBILITES = ['Toujours', 'Après avoir voté', 'À la clôture'];
  var COULEURS_TYPE = ['purple-glycine', 'green-menthe', 'blue-ecume', 'orange-terre-battue', 'yellow-tournesol', 'pink-macaron', 'green-bourgeon', 'brown-caramel'];
  var COULEUR_STATUT = { 'À l\'étude': 'info', 'Retenue': 'success', 'En cours': 'new', 'Réalisée': 'success', 'Non retenue': 'warning' };

  var NOM_COLONNE_CONFIG = 'Config_consultation';
  var ANCIEN_NOM_COLONNE_CONFIG = 'Config_decision';   // documents créés avant le renommage : lu et conservé
  var TABLES = ['Consultations', 'Propositions', 'Criteres', 'Votes', 'Votants'];
  var TABLE_CODES = 'Codes_vote';
  // Votes envoyés par le formulaire public (grist-questionnaire). Jamais la table Votes : un formulaire Grist publié
  // peut écrire toutes les colonnes de sa table, y compris Votant, sans que les règles d'accès s'appliquent.
  var TABLE_PUBLICS = 'Votes_publics';
  // Propositions envoyées par le formulaire public : table à part, car un formulaire Grist publié peut écrire toutes les colonnes de sa table.
  // Elles n'entrent dans Propositions que par « Rendre visible » (modération).
  // Dépôts du formulaire public. grist-reunion utilise le même nom pour les points proposés : quand la table présente dans le
  // document est la sienne (pas de colonne Consultation), les dépôts vont dans une table à part, voir nommerDepots().
  var DEPOTS_NOM = 'Propositions_publiques', DEPOTS_AUTRE = 'Propositions_deposees', TABLE_DEPOTS = DEPOTS_NOM;
  // Arguments pour et points d'attention : table facultative, créée quand on active les arguments d'une consultation.
  var TABLE_ARGUMENTS = 'Arguments';
  var ARGUMENTS_MODES = ['Désactivés', 'Relus avant affichage', 'Affichés tout de suite'];
  var SENS_ARGUMENT = ['Pour', 'Point d\'attention'], ETATS_ARGUMENT = ['À relire', 'Affiché', 'Écarté'];
  var CODE_COMMUN = 'Code commun';   // valeur de Codes_vote.Destinataire pour le code partagé par tout le monde
  // Niveaux d'identification du vote sur la page publique, du plus ouvert au plus strict (colonne Consultations.Identification).
  var NIVEAUX = [
    { id: 'Ouvert', titre: 'Ouvert', public: 'Le vote est ouvert à toutes les personnes qui ont le lien.',
      resume: 'Aucune identification : chaque envoi est un vote.',
      pourquoi: 'Pour un sondage d\'opinion sans enjeu, où un doublon ne change rien.',
      limite: 'Rien n\'empêche de voter plusieurs fois, ni un envoi automatique. Les quotas (points, choix unique) ne valent que pour un seul envoi.' },
    { id: 'Courriel déclaré', titre: 'Courriel déclaré', public: 'Indiquez votre adresse électronique : un seul vote est retenu par adresse.',
      resume: 'La personne saisit son adresse ; un vote est retenu par adresse.',
      pourquoi: 'Pour décourager les doublons maladroits sans fabriquer de codes.',
      limite: 'L\'adresse n\'est jamais vérifiée (Grist n\'envoie pas de courriel) : on peut voter avec l\'adresse d\'une autre personne ou en inventer. Décourage les doublons, sans plus. À réserver aux enjeux modérés.' },
    { id: 'Code commun', titre: 'Code commun', public: 'Pour voter, munissez-vous du code communiqué par l\'organisateur.',
      resume: 'Un seul code, communiqué à tout le groupe (réunion, message interne).',
      pourquoi: 'Pour réserver le vote à un groupe fermé sans gérer de listes nominatives.',
      limite: 'Le code est partagé : il filtre qui peut voter, pas combien de fois. Un code qui circule hors du groupe ouvre le vote. Quotas valables par envoi seulement.' },
    { id: 'Code individuel', titre: 'Code individuel', public: 'Pour voter, munissez-vous de votre code personnel.',
      resume: 'Un code par personne, à usage unique par proposition.',
      pourquoi: 'Pour un vote nominatif ou à enjeu : un code, une voix, quotas respectés.',
      limite: 'Demande de distribuer les codes. L\'outil les génère et donne pour chacun un lien de vote personnel où le code est déjà rempli : la personne clique, elle ne tape rien. Un lien transmis à une autre personne lui donne ce vote.' },
    { id: 'Compte Grist', titre: 'Compte Grist', public: 'Pour voter, connectez-vous à Grist.',
      resume: 'Seules les personnes connectées à Grist, avec accès au document, votent.',
      pourquoi: 'Pour le niveau de garantie le plus élevé : l\'identité est celle du compte.',
      limite: 'Chaque votante ou votant a besoin d\'un compte et d\'un accès au document. Ce n\'est pas une page publique : le vote se fait dans Grist.' }
  ];
  function niveauDe(c) {
    var id = c && c.Identification ? c.Identification : (voteControle() ? 'Code individuel' : 'Ouvert');
    return NIVEAUX.filter(function (n) { return n.id === id; })[0] || NIVEAUX[0];
  }   // facultative : vote public contrôlé par code personnel
  var L = {};
  var reglages = {};

  function appliquerReglages(r) {
    reglages = r || {};
    var l = reglages.listes || {};
    Object.keys(DEFAUTS).forEach(function (k) { L[k] = Array.isArray(l[k]) && l[k].length ? l[k] : DEFAUTS[k]; });
    var page = Object.assign({ marque: 'République\nfrançaise', titre: 'Consultations', pied: { accessibilite: '' } }, reglages.page || {});
    if (window.PageDSFR) {
      var cible = window.PageDSFR.appliquer(page, { entete: document.getElementById('entete'), pied: document.getElementById('pied'), accueil: '#/' });
      cible.entete.id = 'entete';
      cible.pied.id = 'pied';
    }
  }

  // ---------------------------------------------------------------------------
  // État
  // ---------------------------------------------------------------------------

  var PUBLIC = !!(window.GristPublic && window.GristPublic.actif);
  var DEMO = window.self === window.top && !PUBLIC;
  var meta = { colonnes: [], tables: [], colConfig: false };
  var data = {}, idx = {};
  var moi = null;            // { email, nom } : personne connectée, connue après identification
  var lectureSeule = PUBLIC;  // vrai si la personne ne peut pas écrire dans le document
  var etat = { alerte: null, brouillons: {}, filtres: {}, suppression: null, rendreApresSaisie: false, garderAlerte: false };
  var jeton = null;          // accès aux pièces jointes de Grist (images)
  var app = document.getElementById('gd-app');

  // ---------------------------------------------------------------------------
  // Utilitaires
  // ---------------------------------------------------------------------------

  function esc(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function num(v) { var n = parseInt(v, 10); return isNaN(n) ? 0 : n; }
  function nombre(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }
  function texteMultiligne(t) { return esc(t).replace(/\n/g, '<br>'); }
  function dateTexte(sec) { return sec ? new Date(sec * 1000).toLocaleDateString('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }) : ''; }
  function dateVersSaisie(sec) { return sec ? new Date(sec * 1000).toISOString().slice(0, 10) : ''; }
  function saisieVersDate(txt) { var p = String(txt || '').split('-'); return p.length === 3 ? Date.UTC(+p[0], +p[1] - 1, +p[2]) / 1000 : null; }
  function aujourdhui() { var d = new Date(); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 1000; }
  function pluriel(n, s, p) { return n + ' ' + (n > 1 ? (p || s + 's') : s); }
  function arrondi(v, d) { var f = Math.pow(10, d || 0); return Math.round(v * f) / f; }
  function badge(texte, couleur) {
    if (!texte) return '';
    return '<span class="fr-badge fr-badge--sm fr-badge--no-icon' + (couleur ? ' fr-badge--' + couleur : '') + '">' + esc(texte) + '</span>';
  }
  function badgeType(t) { var i = L.types.indexOf(t); return badge(t, COULEURS_TYPE[(i < 0 ? 0 : i) % COULEURS_TYPE.length]); }
  function badgeStatut(s) { return s && s !== L.statuts[0] ? badge(s, COULEUR_STATUT[s] || '') : ''; }
  function lignesDepuisColonnes(cols) {
    var ids = cols.id || [], cles = Object.keys(cols), res = [];
    for (var i = 0; i < ids.length; i++) { var l = {}; cles.forEach(function (k) { l[k] = cols[k][i]; }); res.push(l); }
    return res;
  }
  function brouillon(cle) { return (etat.brouillons[cle] = etat.brouillons[cle] || {}); }
  function adresse(u) { return window.PageDSFR ? window.PageDSFR.adresseSure(u) : ''; }
  // Ordre « au hasard » stable pour une personne : évite que les premières propositions soient favorisées.
  function hachage(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

  // ---------------------------------------------------------------------------
  // Données
  // ---------------------------------------------------------------------------

  function chargerDemo() {
    appliquerReglages({ page: { titre: 'Consultations', sousTitre: 'Démonstration' } });
    return fetch('exemples/demo.json').then(function (r) { return r.json(); }).then(function (json) {
      var auj = aujourdhui();
      TABLES.forEach(function (t) {
        data[t] = (json[t] || []).map(function (l) {
          var c = Object.assign({}, l);
          ['Echeance', 'Deposee_le', 'Vote_le'].forEach(function (k) {
            if (typeof c[k] === 'string') { var m = c[k].match(/^J([+-]\d+)$/); c[k] = m ? auj + 86400 * (+m[1]) : saisieVersDate(c[k]); }
          });
          return c;
        });
      });
      data.Propositions_publiques = (json.Propositions_publiques || []).map(function (l) { var c = Object.assign({}, l); if (typeof c.Envoye_le === 'string') { var m = c.Envoye_le.match(/^J([+-]\d+)$/); c.Envoye_le = m ? auj + 86400 * (+m[1]) : saisieVersDate(c.Envoye_le); } return c; });
      data.Arguments = (json.Arguments || []).map(function (l) { return Object.assign({}, l); });
      normaliserVotes();
      moi = { email: 'vous@exemple.fr', nom: 'Vous (démonstration)' };
    });
  }

  function chargerGrist() {
    var config = Promise.all([grist.docApi.fetchTable('_grist_Tables'), grist.docApi.fetchTable('_grist_Tables_column')])
      .then(function (m) {
        var tables = lignesDepuisColonnes(m[0]), cols = lignesDepuisColonnes(m[1]);
        meta.tables = tables; meta.colonnes = cols; nommerDepots();
        var pSec = PUBLIC ? null : grist.docApi.fetchTable('_grist_Views_section').then(function (v) { meta.sections = lignesDepuisColonnes(v); }).catch(function () { meta.sections = null; });
        var t = tables.filter(function (x) { return x.tableId === 'Consultations'; })[0];
        var c = t && cols.filter(function (x) { return x.parentId === t.id && (x.colId === NOM_COLONNE_CONFIG || x.colId === ANCIEN_NOM_COLONNE_CONFIG); })[0];
        meta.colConfig = !!c; meta.nomColConfig = c ? c.colId : NOM_COLONNE_CONFIG;
        var r = {};
        try { r = c && c.description ? JSON.parse(c.description) : {}; } catch (e) { r = {}; }
        appliquerReglages(r);
        return pSec;
      }).catch(function () { appliquerReglages({}); });
    var lectures = TABLES.map(function (t) {
      // Page publique : la table des votants (adresses de courriel) n'est jamais lue.
      if (PUBLIC && t === 'Votants') { data[t] = []; return Promise.resolve(); }
      return grist.docApi.fetchTable(t).then(function (c) { data[t] = lignesDepuisColonnes(c); }).catch(function () { data[t] = []; });
    });
    // Codes de vote : jamais lus par la page publique (ils sont secrets), facultatifs ailleurs.
    lectures.push(grist.docApi.fetchTable(TABLE_PUBLICS).then(function (c) { data.Votes_publics = lignesDepuisColonnes(c); }).catch(function () { data.Votes_publics = []; }));
    lectures.push(PUBLIC ? Promise.resolve().then(function () { data.Codes_vote = []; }) :
      grist.docApi.fetchTable(TABLE_CODES).then(function (c) { data.Codes_vote = lignesDepuisColonnes(c); }).catch(function () { data.Codes_vote = []; }));
    // Dépôts du formulaire public en attente de modération : jamais lus par la page publique.
    lectures.push(PUBLIC ? Promise.resolve().then(function () { data.Propositions_publiques = []; }) :
      config.then(function () { return grist.docApi.fetchTable(TABLE_DEPOTS); }).then(function (c) { data.Propositions_publiques = lignesDepuisColonnes(c); }).catch(function () { data.Propositions_publiques = []; }));
    // Arguments (facultative) : la page publique ne lit que ceux que la règle d'accès lui donne, et n'affiche que ceux qui sont « Affichés ».
    lectures.push(grist.docApi.fetchTable(TABLE_ARGUMENTS).then(function (c) { data.Arguments = lignesDepuisColonnes(c); }).catch(function () { data.Arguments = []; }));
    // Projets de grist-projet (table Projets, facultative) : une proposition retenue peut y devenir un projet. Jamais lue par la page publique.
    lectures.push(PUBLIC ? Promise.resolve().then(function () { data.Projets = []; }) :
      grist.docApi.fetchTable('Projets').then(function (c) { data.Projets = lignesDepuisColonnes(c); }).catch(function () { data.Projets = []; }));
    return Promise.all([config].concat(lectures)).then(function () { normaliserVotes(); });
  }

  // Vote par code. Quand le vote contrôlé est activé (colonnes Valide et Bulletin dans Votes), un vote déposé avec un code
  // ne compte que si Grist l'a validé (code connu, premier vote de ce code pour la proposition, plafond respecté).
  // Un vote anonyme sans code est ignoré. Le bulletin (numéro de la ligne du code) tient lieu de votant : le code lui-même
  // n'est jamais utilisé par le widget.
  function voteControle() { return !!(colonne('Votes', 'Valide') || (data.Votes || []).some(function (v) { return v.Valide !== undefined; })); }
  function normaliserVotes() {
    var controle = voteControle();
    data.Votes = (data.Votes || []).filter(function (v) {
      var compte = !!v.Votant && !/^anon@/i.test(v.Votant);
      // Bulletin rempli : Grist a reconnu le votant (compte, code ou courriel) et décide seul si le vote compte.
      if (v.Bulletin || v.Code) return v.Valide === true;
      if (controle && !compte) return false;
      return true;
    });
    // Votes du formulaire public : seuls ceux que Grist a validés comptent ; la colonne Votant n'y est jamais lue.
    data.VotesPublics = (data.Votes_publics || []).filter(function (v) { return v.Bulletin && v.Valide === true; }).map(function (v) {
      return { id: 'p' + v.id, Consultation: v.Consultation, Proposition: v.Proposition, Critere: v.Critere, Valeur: v.Valeur, Bulletin: v.Bulletin, Valide: true, publique: true };
    });
    // Clé du participant : le bulletin (pseudonyme calculé par Grist) quand il existe, sinon le compte.
    data.Votes.concat(data.VotesPublics).forEach(function (v) { v.Cle = v.Bulletin ? 'b:' + v.Bulletin : (v.Votant || ''); delete v.Code; delete v.Courriel; });
    if (PUBLIC) {
      // Page publique : les participants sont remplacés par un numéro.
      var noms = {}, n = 0;
      data.Votes.concat(data.VotesPublics).forEach(function (v) { if (v.Cle) { if (!noms[v.Cle]) noms[v.Cle] = 'v' + (++n); v.Cle = noms[v.Cle]; } v.Votant = null; });
    }
  }

  // Page publique : seules les consultations cochées « Publique » sont montrées, avec leurs propositions et critères
  // (colonne Publique absente : toutes). C'est un filtre d'affichage, pas une protection : voir l'onglet Gérer.
  function filtrerPublic() {
    if (!PUBLIC) return;
    data.Consultations = (data.Consultations || []).filter(function (c) { return c.Publique !== false; });
    var ok = {}; data.Consultations.forEach(function (c) { ok[c.id] = true; });
    ['Propositions', 'Criteres', 'Votes'].forEach(function (t) { data[t] = (data[t] || []).filter(function (l) { return ok[num(l.Consultation)]; }); });
  }
  function charger() { return (DEMO ? chargerDemo() : chargerGrist()).then(filtrerPublic).then(indexer).then(function () { if (!DEMO && !PUBLIC) { gelerVotesPublics(); resynchroniserQuestionnaireVote(); resynchroniserQuestionnaireDepot(); } }); }
  // Le formulaire de vote est unique : ses questions Code et Courriel dépendent du niveau de chaque consultation.
  // Une consultation ajoutée ou un niveau changé met donc le questionnaire à jour tout seul (sans toucher au lien publié).
  var syncVoteEnCours = false;
  function resynchroniserQuestionnaireVote() {
    if (syncVoteEnCours || !tableExiste(TABLE_PUBLICS) || !colonne(TABLE_PUBLICS, 'Config_questionnaire') || !colonne('Consultations', 'Identification') || !formulaireVotePublie()) return;
    var actuelle; try { actuelle = JSON.parse(colonne(TABLE_PUBLICS, 'Config_questionnaire').description || ''); } catch (e) { return; }
    if (!actuelle || !actuelle.etapes) return;
    var lien = (actuelle.publication && actuelle.publication.lienGrist) || '';
    var attendue = configQuestionnaireVote(lien);
    // Seules les questions Code et Courriel sont recalculées : le reste du questionnaire (réglages faits dans l'éditeur) n'est pas touché.
    var GERES = ['q_code', 'q_mail'];
    function gerees(c) { return c.etapes[0].elements.filter(function (e) { return GERES.indexOf(e.id) >= 0; }); }
    var voulues = gerees(attendue), presentes = gerees(actuelle);
    if (JSON.stringify(voulues.map(function (e) { return [e.id, e.condition]; })) === JSON.stringify(presentes.map(function (e) { return [e.id, e.condition]; }))) return;
    var copie = JSON.parse(JSON.stringify(actuelle)), els = copie.etapes[0].elements;
    GERES.forEach(function (id) {
      var v = voulues.filter(function (e) { return e.id === id; })[0], i = els.map(function (e) { return e.id; }).indexOf(id);
      if (v && i >= 0) els[i].condition = v.condition; else if (v) els.push(v); else if (i >= 0) els.splice(i, 1);
    });
    copie.majLe = attendue.majLe;
    syncVoteEnCours = true;
    grist.docApi.applyUserActions([['ModifyColumn', TABLE_PUBLICS, 'Config_questionnaire', { description: JSON.stringify(copie) }]])
      .catch(function () { /* lecture seule : une personne propriétaire le fera */ })
      .then(function () { syncVoteEnCours = false; });
  }
  // Gel des votes publics : quand le vote d'une consultation est fermé (échéance passée, phase changée), l'outil note
  // le numéro du dernier vote public reçu ; Grist ignore ensuite tout vote public plus récent, même si sa date a été
  // falsifiée. Rouvrir le vote retire le gel. Écrit par toute personne qui peut modifier les consultations ; sans droit, rien.
  function gelerVotesPublics() {
    if (!colonne('Consultations', 'Cloture_vote') || !tableExiste(TABLE_PUBLICS)) return;
    var dernier = (data.Votes_publics || []).reduce(function (m, v) { return Math.max(m, num(v.id)); }, 0) || -1;
    var acts = [];
    (data.Consultations || []).forEach(function (c) {
      var gel = num(c.Cloture_vote);
      if (!voteOuvert(c) && !gel) acts.push(['UpdateRecord', 'Consultations', c.id, { Cloture_vote: dernier }]);
      else if (voteOuvert(c) && gel) acts.push(['UpdateRecord', 'Consultations', c.id, { Cloture_vote: 0 }]);
    });
    if (acts.length) grist.docApi.applyUserActions(acts).catch(function () { /* lecture seule : le gel attendra une autre personne */ });
  }
  function indexer() {
    idx = {};
    TABLES.concat([TABLE_DEPOTS, TABLE_ARGUMENTS]).forEach(function (t) { idx[t] = {}; ((t === TABLE_DEPOTS ? data.Propositions_publiques : data[t]) || []).forEach(function (l) { idx[t][l.id] = l; }); });
  }

  // Identification : la personne ajoute une ligne à Votants, dont les colonnes Email et Nom sont
  // remplies par Grist (formules déclenchées à la création). Le widget relit la ligne pour savoir
  // qui est connecté, puis retire la ligne si la personne était déjà connue.
  // L'identité gardée dans le navigateur sert à l'affichage ; elle est revérifiée auprès de Grist
  // avant la première écriture, car un ordinateur partagé peut changer de personne connectée.
  var cleMoi = null, moiVerifie = false;
  // Document de démonstration (réglage) : personne n'est inscrit dans Votants ; votes et dépôts portent
  // une identité fictive, pour qu'un document montré à d'autres ne garde aucune adresse réelle.
  var AUTEUR_DEMO = 'demonstration@exemple.fr', NOM_DEMO = 'Démonstration';
  function modeDemonstration() { return !DEMO && !PUBLIC && reglages.demonstration === true; }
  function identifier() {
    if (modeDemonstration()) { moi = { email: AUTEUR_DEMO, nom: NOM_DEMO }; moiVerifie = true; return Promise.resolve(); }
    if (DEMO || PUBLIC || moi) return Promise.resolve();
    return grist.docApi.getDocName().catch(function () { return 'doc'; }).then(function (nomDoc) {
      cleMoi = 'gd-moi-' + nomDoc;
      var connu = null;
      try { connu = JSON.parse(localStorage.getItem(cleMoi) || 'null'); } catch (e) { connu = null; }
      if (connu && data.Votants.some(function (v) { return v.Email === connu.email; })) { moi = connu; return null; }
      return demanderIdentite().then(function () { return charger(); });
    }).catch(function () { lectureSeule = true; });
  }
  function demanderIdentite() {
      return grist.docApi.applyUserActions([['AddRecord', 'Votants', null, {}]]).then(function (res) {
        var id = res.retValues[0];
        return grist.docApi.fetchTable('Votants').then(function (c) {
          var lignes = lignesDepuisColonnes(c), l = lignes.filter(function (x) { return x.id === id; })[0];
          if (!l || !l.Email) throw new Error('identification impossible');
          moi = { email: l.Email, nom: l.Nom || l.Email };
          try { localStorage.setItem(cleMoi, JSON.stringify(moi)); } catch (e) { /* stockage indisponible */ }
          moiVerifie = true;
          var doublon = lignes.some(function (x) { return x.Email === l.Email && x.id !== id; });
          return doublon ? grist.docApi.applyUserActions([['RemoveRecord', 'Votants', id]]) : null;
        });
      });
  }
  // Avant la première écriture : confirme l'identité. Si elle a changé, l'action préparée pour
  // l'ancienne identité est abandonnée (elle pourrait retirer le vote d'une autre personne).
  function verifierMoi() {
    if (DEMO || PUBLIC || moiVerifie || !moi) return Promise.resolve(true);
    var avant = moi.email;
    return demanderIdentite().then(function () { return moi.email === avant; });
  }

  function consultation(id) { return (idx.Consultations || {})[id]; }
  // Une proposition masquée est cachée aux participants et ne reçoit aucun vote.
  function masquee(p) { return !!p.Masquee; }
  // Dépôts reçus par le formulaire public (table Propositions_publiques), pas encore traités : ils attendent la modération.
  function aModerer(cid) { return (data.Propositions_publiques || []).filter(function (d) { return num(d.Consultation) === cid && !d.Traitee; }); }
  function propositionsDe(cid, toutes) {
    return data.Propositions.filter(function (p) { return num(p.Consultation) === cid && (toutes || !masquee(p)); });
  }
  function criteresDe(cid) { return data.Criteres.filter(function (c) { return num(c.Consultation) === cid; }).sort(function (a, b) { return a.id - b.id; }); }
  // Une proposition est soumise au vote sauf si sa case « Sans_vote » est cochée (colonne absente ou vide : soumise).
  function soumise(p) { return !(p && p.Sans_vote); }
  function votables(cid) { return propositionsDe(cid).filter(function (p) { return soumise(p) && !reunieA(p); }); }
  // Propositions réunies : une proposition proche est rattachée à une autre (colonne Reunie_avec). Elle reste visible avec son auteur ;
  // ses votes comptent pour la proposition principale. Un seul niveau : pas de chaîne.
  function reunieA(p) {
    var q = p && num(p.Reunie_avec) ? (idx.Propositions || {})[num(p.Reunie_avec)] : null;
    return q && q.id !== p.id && num(q.Consultation) === num(p.Consultation) && !num(q.Reunie_avec) && !masquee(q) ? q : null;
  }
  function reuniesDe(p) { return propositionsDe(num(p.Consultation)).filter(function (x) { return reunieA(x) === p; }); }
  function themesActifs() { return DEMO || !!(colonne('Propositions', 'Theme') && colonne('Propositions', 'Reunie_avec')); }
  function themesDe(cid) { var l = []; propositionsDe(cid).forEach(function (p) { var t = String(p.Theme || '').trim(); if (t && l.indexOf(t) < 0) l.push(t); }); return l.sort(function (a, b) { return a.localeCompare(b, 'fr'); }); }
  function votesDe(cid) { return data.Votes.concat(data.VotesPublics || []).filter(function (v) { return num(v.Consultation) === cid && idx.Propositions[num(v.Proposition)]; }); }
  function mesVotes(cid) { return moi ? votesDe(cid).filter(function (v) { return v.Votant === moi.email; }) : []; }
  function monVote(cid, pid, crit) {
    return mesVotes(cid).filter(function (v) { return num(v.Proposition) === pid && (crit === undefined || num(v.Critere) === crit); })[0];
  }
  function budget(c) { return num(c.Points) > 0 ? num(c.Points) : 5; }
  function maxParProposition(c) { return num(c.Max_par_proposition) > 0 ? num(c.Max_par_proposition) : budget(c); }
  function pointsUtilises(c) { return mesVotes(c.id).reduce(function (s, v) { return s + nombre(v.Valeur); }, 0); }
  function participants(cid) { var s = {}; votesDe(cid).forEach(function (v) { if (v.Cle) s[v.Cle] = 1; }); return Object.keys(s).length; }

  function echue(c) { return c.Echeance && c.Echeance < aujourdhui(); }
  function voteOuvert(c) { return !echue(c) && (c.Phase === 'Dépôt et vote' || c.Phase === 'Vote seulement'); }
  function depotOuvert(c) { return !echue(c) && (c.Phase === 'Dépôt et vote' || c.Phase === 'Dépôt seulement'); }
  function close(c) { return c.Phase === 'Close' || echue(c); }
  function aVote(c) { return mesVotes(c.id).length > 0; }
  // Page publique : Grist retient les votes tant que la colonne Resultats_masques est vraie (règle d'accès). Elle suit l'horloge
  // de Grist, avec jusqu'à une heure de retard sur la date d'échéance : ne pas annoncer un résultat vide pendant ce temps.
  function resultatsVisibles(c) {
    if (lectureSeule && c.Resultats_masques === true) return false;
    if (close(c)) return true;
    var v = c.Resultats || VISIBILITES[0];
    return v === 'Toujours' || (v === 'Après avoir voté' && aVote(c));
  }
  // Le nombre de participants est un début de résultat : caché avec eux sur la page publique (Grist n'y donne d'ailleurs aucun vote).
  function texteParticipants(c) { return lectureSeule && !resultatsVisibles(c) ? '' : pluriel(participants(c.id), 'participant'); }
  function phaseTexte(c) {
    if (echue(c) && c.Phase !== 'Close') return 'Clos (échéance passée)';
    return libellePhase(c.Phase || PHASES[0]);
  }

  // Classement : somme des soutiens ou des points, ou moyenne pondérée des notes.
  function resultats(c) {
    var props = votables(c.id), votes = votesDe(c.id), crits = criteresDe(c.id);
    var lignes = props.map(function (p) {
      var groupe = {}; groupe[p.id] = 1; reuniesDe(p).forEach(function (x) { groupe[x.id] = 1; });
      var vp = votes.filter(function (v) { return groupe[num(v.Proposition)]; });
      // Soutien : une personne qui a soutenu deux propositions réunies compte une fois.
      if (c.Mode === 'Soutien') { var vus = {}; vp = vp.filter(function (v) { if (!v.Cle) return true; if (vus[v.Cle]) return false; vus[v.Cle] = 1; return true; }); }
      var votants = {}; vp.forEach(function (v) { votants[v.Cle] = 1; });
      var r = { p: p, votants: Object.keys(votants).length, score: 0, details: [] };
      if (c.Mode === 'Notation') {
        var poids = 0, somme = 0;
        var liste = crits.length ? crits : [{ id: 0, Nom: 'Note', Poids: 1 }];
        liste.forEach(function (cr) {
          var notes = vp.filter(function (v) { return num(v.Critere) === cr.id; }).map(function (v) { return nombre(v.Valeur); });
          var moy = notes.length ? notes.reduce(function (a, b) { return a + b; }, 0) / notes.length : null;
          var w = nombre(cr.Poids) || 1;
          r.details.push({ nom: cr.Nom, moyenne: moy, n: notes.length });
          if (moy !== null) { somme += moy * w; poids += w; }
        });
        r.score = poids ? somme / poids : 0;
      } else {
        r.score = vp.reduce(function (s, v) { return s + nombre(v.Valeur); }, 0);
      }
      return r;
    });
    lignes.sort(function (a, b) { return b.score - a.score || b.votants - a.votants || a.p.id - b.p.id; });
    return lignes;
  }
  function scoreTexte(c, r) {
    if (c.Mode === 'Notation') return r.votants ? arrondi(r.score, 1).toLocaleString('fr-FR') + ' / 5' : 'pas encore notée';
    if (c.Mode === 'Vote par points') return pluriel(r.score, 'point');
    if (c.Mode === 'Choix unique') return pluriel(r.score, 'voix', 'voix');
    return pluriel(r.score, 'soutien');
  }

  // ---------------------------------------------------------------------------
  // Écritures
  // ---------------------------------------------------------------------------

  function anonymiser(actions) {
    if (!modeDemonstration()) return actions;
    var fixe = { Arguments: { Auteur: NOM_DEMO, Depose_par: AUTEUR_DEMO }, Votes: { Votant: AUTEUR_DEMO }, Propositions: { Deposee_par: NOM_DEMO } };
    return actions.map(function (a) {
      var f = fixe[a[1]];
      if (!f) return a;
      if (a[0] === 'AddRecord') {
        var v = Object.assign({}, a[3]); Object.keys(f).forEach(function (k) { if (v[k] == null || v[k] === '') v[k] = f[k]; });
        return [a[0], a[1], a[2], v];
      }
      if (a[0] === 'BulkAddRecord') {
        var n = a[2].length, c = Object.assign({}, a[3]);
        Object.keys(f).forEach(function (k) { if (!c[k]) { c[k] = []; for (var i = 0; i < n; i++) c[k].push(f[k]); } });
        return [a[0], a[1], a[2], c];
      }
      return a;
    });
  }
  function ecrire(actions) {
    if (!DEMO) return grist.docApi.applyUserActions(anonymiser(actions));
    var ret = [];
    actions.forEach(function (a) {
      var t = a[1];
      if (a[0] === 'AddRecord') {
        var id = data[t].reduce(function (m, l) { return Math.max(m, l.id); }, 0) + 1;
        var l = Object.assign({ id: id }, a[3]);
        if (t === 'Votes') { l.Votant = moi.email; l.Cle = moi.email; l.Vote_le = Date.now() / 1000; }
        if (t === TABLE_ARGUMENTS) { l.Depose_par = moi.email; l.Depose_le = Date.now() / 1000; }
        if (t === 'Propositions') { l.Deposee_par = moi.nom; l.Deposee_le = Date.now() / 1000; }
        data[t].push(l); ret.push(id);
      } else if (a[0] === 'UpdateRecord') {
        Object.assign(idx[t][a[2]], a[3]); ret.push(null);
      } else if (a[0] === 'RemoveRecord') {
        data[t] = data[t].filter(function (l) { return l.id !== a[2]; }); ret.push(null);
      }
      indexer();
    });
    return Promise.resolve({ retValues: ret });
  }

  function executer(actions, message, apres) {
    if (!actions.length) return Promise.resolve(rendre());
    return verifierMoi().then(function (memePersonne) {
      if (memePersonne) return ecrire(actions);
      etat.alerte = { type: 'warning', texte: 'La personne connectée a changé : la page affiche maintenant vos propres votes. Vérifiez votre choix puis recommencez.' };
      etat.garderAlerte = true;
      return charger().then(function () { throw null; });
    }).then(function (res) {
      if (apres) apres(res);
      etat.alerte = message ? { type: 'success', texte: message } : null;
      return DEMO ? null : charger();
    }).then(rendre).catch(function (err) {
      if (err === null) return rendre();
      etat.alerte = { type: 'error', texte: 'Enregistrement refusé par Grist. Vérifiez vos droits sur le document. (' + ((err && err.message) || err) + ')' };
      rendre();
    });
  }

  // ---------------------------------------------------------------------------
  // Images : adresse saisie (colonne Image) ou pièce jointe Grist (colonne Illustration)
  // ---------------------------------------------------------------------------

  function pieceJointe(p) {
    var v = p.Illustration;
    if (Array.isArray(v) && v[0] === 'L' && v.length > 1) return v[1];
    if (Array.isArray(v) && typeof v[0] === 'number') return v[0];
    return null;
  }
  // Sans image (ou si elle ne se charge pas), la carte montre une pastille de couleur « Proposition A », « Proposition B »…
  var COULEURS_VIDE = ['blue-france', 'green-menthe', 'yellow-tournesol', 'purple-glycine', 'pink-tuile', 'green-emeraude'];
  function lettreProposition(p) {
    var ids = propositionsDe(num(p.Consultation), true).map(function (x) { return x.id; }).sort(function (a, b) { return a - b; });
    var n = Math.max(0, ids.indexOf(p.id)), l = '';
    do { l = String.fromCharCode(65 + n % 26) + l; n = Math.floor(n / 26) - 1; } while (n >= 0);
    return l;
  }
  function blocVide(p, classe) {
    return '<div class="' + classe + ' gd-prop__vide gd-vide--' + (p.id % COULEURS_VIDE.length) + '" role="img" aria-label="Proposition ' + lettreProposition(p) + '"><span>Proposition ' + lettreProposition(p) + '</span></div>';
  }
  function blocImage(p, classe) {
    var src = adresse(p.Image), pj = pieceJointe(p);
    if (!src && !pj) return classe === 'gd-prop__image' ? blocVide(p, classe) : '';
    return '<div class="' + classe + '" data-p="' + p.id + '"><img class="fr-responsive-img" alt="" ' + (src ? 'src="' + esc(src) + '"' : 'data-piece="' + pj + '"') + '></div>';
  }
  // Image qui ne se charge pas (adresse morte, pièce jointe absente) : on remplace par la pastille, ou on retire le bloc sur la fiche.
  app.addEventListener('error', function (e) {
    var img = e.target;
    if (!img || img.tagName !== 'IMG' || !img.parentNode || !img.parentNode.hasAttribute('data-p')) return;
    var bloc = img.parentNode, p = data.Propositions.filter(function (x) { return String(x.id) === bloc.getAttribute('data-p'); })[0];
    if (!p) return;
    if (/gd-prop__image/.test(bloc.className)) bloc.outerHTML = blocVide(p, 'gd-prop__image');
    else bloc.parentNode.removeChild(bloc);
  }, true);
  function chargerImages() {
    var imgs = app.querySelectorAll('img[data-piece]');
    if (!imgs.length || DEMO) return;
    var obtenir = jeton && jeton.expire > Date.now() ? Promise.resolve(jeton) :
      grist.docApi.getAccessToken({ readOnly: true }).then(function (t) { jeton = { token: t.token, baseUrl: t.baseUrl, expire: Date.now() + (t.ttlMsecs || 300000) - 30000 }; return jeton; });
    obtenir.then(function (j) {
      Array.prototype.forEach.call(imgs, function (img) {
        img.src = j.baseUrl + '/attachments/' + img.getAttribute('data-piece') + '/download?auth=' + encodeURIComponent(j.token);
      });
    }).catch(function () { /* images indisponibles : le texte reste lisible */ });
  }
  function envoyerPiece(fichier) {
    return grist.docApi.getAccessToken({ readOnly: false }).then(function (t) {
      var f = new FormData();
      f.append('upload', fichier, fichier.name);
      return fetch(t.baseUrl + '/attachments?auth=' + encodeURIComponent(t.token), { method: 'POST', body: f, headers: { 'X-Requested-With': 'XMLHttpRequest' } });
    }).then(function (r) {
      if (!r.ok) throw new Error('envoi de l\'image refusé (' + r.status + ')');
      return r.json();
    }).then(function (ids) { return ids[0]; });
  }

  // ---------------------------------------------------------------------------
  // Routage et rendu
  // ---------------------------------------------------------------------------

  function route() {
    var r = routeBrute();
    if (PUBLIC) {
      if (r.vue === 'nouvelle' || r.vue === 'reglages') return { vue: 'accueil' };
      if (r.vue === 'consultation' && (r.onglet === 'deposer' || r.onglet === 'gerer')) r.onglet = 'propositions';
    }
    return r;
  }
  function routeBrute() {
    var h = location.hash.replace(/^#\/?/, '').split('/');
    if (h[0] === 'c' && num(h[1])) {
      if (h[2] === 'p' && num(h[3])) return { vue: 'proposition', id: num(h[1]), pid: num(h[3]) };
      return { vue: 'consultation', id: num(h[1]), onglet: h[2] || 'propositions' };
    }
    if (h[0] === 'nouvelle') return { vue: 'nouvelle' };
    if (h[0] === 'reglages') return { vue: 'reglages' };
    return { vue: 'accueil' };
  }

  // Détail par élément du compteur de visites (commun/visites.js) : une consultation et chacune de ses propositions.
  // Sans effet tant que le document ne l'a pas activé ; l'onglet de gestion et la démonstration ne comptent rien.
  function compterVue(r) {
    if (DEMO || !window.VisitesLab) return;
    var c = r.id ? consultation(r.id) : null;
    if (!c) return;
    var nom = c.Titre || 'Consultation sans titre', element = '';
    if (r.vue === 'consultation' && r.onglet !== 'gerer') element = nom;
    else if (r.vue === 'proposition') {
      var p = (idx.Propositions || {})[r.pid];
      if (p && num(p.Consultation) === r.id && !(masquee(p) && PUBLIC)) element = nom + ' › ' + (p.Titre || 'Sans titre');
    }
    if (element) { try { window.VisitesLab.evenement({ action: 'Consultation', element: element, outil: 'grist-consultation' }); } catch (e) { /* le compteur ne doit jamais gêner */ } }
  }

  function rendre() {
    var r = route(), html;
    monterCoque();
    // L'onglet Votes a pu être dessiné avant l'arrivée des consultations (création de l'exemple, première ouverture) : on le redessine.
    if (configLab && !PUBLIC && !vc.consultation && (data.Consultations || []).length) configLab.rafraichir('votes');
    if (PUBLIC && tablesManquantes().length) {
      app.innerHTML = '<div class="fr-alert fr-alert--warning"><p>Cette consultation n\'est pas lisible publiquement. Le document est-il partagé en lecture publique, et les tables ' + tablesManquantes().map(esc).join(', ') + ' sont-elles accessibles ?</p></div>';
      return;
    }
    if (!DEMO && tablesManquantes().length) { app.innerHTML = vueInstallation(); return; }
    if (r.vue === 'accueil') {
      // Une seule consultation : on l'ouvre directement (le fil d'Ariane ramène à la liste).
      if (data.Consultations.length === 1 && !etat.accueilVu) { etat.accueilVu = true; location.replace('#/c/' + data.Consultations[0].id); return; }
      html = vueAccueil();
    } else if (r.vue === 'consultation') html = vueConsultation(r.id, r.onglet);
    else if (r.vue === 'proposition') html = vueProposition(r.id, r.pid);
    else if (r.vue === 'nouvelle') html = vueGerer(null);
    else html = vueAccueil();
    app.innerHTML = blocColonnesManquantes() + html;
    compterVue(r);
    chargerImages();
  }

  function blocAlerte() {
    if (!etat.alerte) return '';
    return '<div class="fr-alert fr-alert--sm fr-alert--' + etat.alerte.type + ' gd-alerte" role="' + (etat.alerte.type === 'error' ? 'alert' : 'status') + '"><p>' + esc(etat.alerte.texte) + '</p></div>';
  }
  function filAriane(liens) {
    return '<nav role="navigation" class="fr-breadcrumb gd-ariane" aria-label="vous êtes ici :"><ol class="fr-breadcrumb__list">' +
      liens.map(function (l, i) {
        return '<li>' + (i < liens.length - 1 ? '<a class="fr-breadcrumb__link" href="' + l[1] + '">' + esc(l[0]) + '</a>' : '<a class="fr-breadcrumb__link" aria-current="page">' + esc(l[0]) + '</a>') + '</li>';
      }).join('') + '</ol></nav>';
  }
  function champ(id, lib, val, o) {
    o = o || {};
    var attrs = (o.cle ? ' data-brouillon="' + o.cle + '" data-champ="' + o.champ + '"' : '') + (o.requis ? ' required' : '') + (o.attrs ? ' ' + o.attrs : '');
    var ctrl = o.multiligne ? '<textarea class="fr-input" id="' + id + '" rows="' + (o.lignes || 4) + '"' + attrs + '>' + esc(val) + '</textarea>'
      : '<input class="fr-input" type="' + (o.type || 'text') + '" id="' + id + '" value="' + esc(val) + '"' + attrs + '>';
    return '<div class="fr-input-group' + (o.large ? ' gd-large' : '') + '"><label class="fr-label" for="' + id + '">' + esc(lib) + (o.requis ? ' <span class="gd-requis">(obligatoire)</span>' : '') +
      (o.aide ? '<span class="fr-hint-text">' + esc(o.aide) + '</span>' : '') + '</label>' + ctrl + '</div>';
  }
  function select(id, lib, val, options, o) {
    o = o || {};
    var attrs = (o.cle ? ' data-brouillon="' + o.cle + '" data-champ="' + o.champ + '"' : '') + (o.attrs ? ' ' + o.attrs : '');
    return '<div class="fr-select-group"><label class="fr-label" for="' + id + '">' + esc(lib) + (o.aide ? '<span class="fr-hint-text">' + esc(o.aide) + '</span>' : '') + '</label>' +
      '<select class="fr-select" id="' + id + '"' + attrs + '>' + (o.vide !== undefined ? '<option value="">' + esc(o.vide) + '</option>' : '') +
      options.map(function (x) { return '<option value="' + esc(x) + '"' + (x === val ? ' selected' : '') + '>' + esc((o.libelles && o.libelles[x]) || x) + '</option>'; }).join('') + '</select></div>';
  }

  // --- Accueil --------------------------------------------------------------

  function carteConsultation(c) {
    var props = propositionsDe(c.id);
    var info = [pluriel(props.length, 'proposition'), texteParticipants(c)].filter(Boolean);
    if (c.Echeance) info.push((echue(c) ? 'close le ' : 'jusqu\'au ') + dateTexte(c.Echeance));
    return '<div class="fr-card fr-enlarge-link"><div class="fr-card__body"><div class="fr-card__content">' +
      '<h2 class="fr-card__title"><a href="#/c/' + c.id + '">' + esc(c.Titre || 'Consultation sans titre') + '</a></h2>' +
      (c.Question ? '<p class="fr-card__desc">' + esc(c.Question) + '</p>' : '') +
      '<div class="fr-card__start"><ul class="fr-badges-group"><li>' + badge(phaseTexte(c), close(c) ? '' : 'success') + '</li><li>' + badge(c.Mode || MODES[0], 'info') + '</li></ul></div>' +
      '<div class="fr-card__end"><p class="fr-card__detail">' + esc(info.join(' · ')) + '</p></div>' +
      '</div></div></div>';
  }
  function vueAccueil() {
    etat.accueilVu = true;
    var ouvertes = data.Consultations.filter(function (c) { return !close(c); });
    var closes = data.Consultations.filter(close).sort(function (a, b) { return (b.Echeance || 0) - (a.Echeance || 0); });
    var h = '<div class="gd-titre-ligne"><h1 class="fr-h3">Consultations</h1>' +
      (lectureSeule ? '' : '<a class="fr-btn fr-btn--secondary fr-icon-add-line fr-btn--icon-left" href="#/nouvelle">Nouvelle consultation</a>') + '</div>' + blocAlerte() + blocLectureSeule();
    if (!data.Consultations.length) return h + '<p>Aucune consultation pour l\'instant. Créez-en une pour recueillir des idées, valoriser des réalisations ou faire choisir l\'équipe.</p>';
    h += '<h2 class="fr-h5">En cours <span class="gd-compte">(' + ouvertes.length + ')</span></h2>';
    h += ouvertes.length ? '<div class="gd-cartes">' + ouvertes.map(carteConsultation).join('') + '</div>' : '<p>Aucune consultation en cours.</p>';
    if (closes.length) h += '<h2 class="fr-h5 fr-mt-4w">Closes <span class="gd-compte">(' + closes.length + ')</span></h2><div class="gd-cartes">' + closes.map(carteConsultation).join('') + '</div>';
    return h;
  }
  // Page publique : le vote se fait dans un questionnaire (adresse dans les réglages, {consultation} = numéro).
  function lienVote(c) {
    var u = reglages.publication && reglages.publication.lienVote;
    return u ? String(u).replace(/\{consultation\}/g, c ? c.id : '') : '';
  }
  // Lien de vote : le formulaire s'ouvre sur la consultation (pre_Consultation, masquée) avec la liste des propositions
  // limitée à celles de cette consultation (filtre_Proposition, lu par grist-questionnaire). Pour une proposition précise,
  // elle est déjà choisie (pre_Proposition). Soutien et choix unique : le vote vaut toujours 1, rempli et masqué ;
  // en vote par points, la personne saisit ses points. En notation, le lien reste celui de la consultation.
  function lienVoteProposition(c, p) {
    var u = adresse(lienVote(c));
    if (!u || !c || c.Mode === 'Notation') return u;
    try {
      var x = new URL(u);
      x.searchParams.set('filtre_Proposition', votables(c.id).map(function (q) { return q.id; }).join(','));
      if (p) x.searchParams.set('pre_Proposition', p.id);
      if (c.Mode === 'Soutien' || c.Mode === 'Choix unique') x.searchParams.set('pre_Valeur', 1);
      return x.href;
    } catch (e) { return u; }
  }
  function appelVote(c, p) {
    var u = lienVote(c);
    if (!PUBLIC || !u || !voteOuvert(c) || (p && !soumise(p))) return '';
    var lien = lienVoteProposition(c, p), pourProp = p && c.Mode !== 'Notation';
    return '<div class="fr-callout gd-bandeau"><p class="fr-callout__text">' + (pourProp ? 'Pour voter pour cette proposition, répondez au questionnaire : elle y est déjà choisie. ' : 'Pour voter ou déposer une proposition, répondez au questionnaire. ') + esc(niveauDe(c).public) + '</p>' +
      '<a class="fr-btn fr-mt-1w" href="' + esc(lien) + '" target="_blank" rel="noopener" title="' + (pourProp ? 'Voter pour cette proposition' : 'Voter') + ' - nouvelle fenêtre">' + (pourProp ? 'Voter pour cette proposition' : 'Voter') + '</a></div>';
  }
  function appelDepot(c) {
    var u = lienDepot(c);
    if (!PUBLIC || !u || !depotOuvert(c)) return '';
    return '<div class="fr-callout gd-bandeau"><p class="fr-callout__text">Vous avez une idée ? Déposez votre proposition : elle sera relue avant d\'être publiée.</p>' +
      '<a class="fr-btn fr-mt-1w" href="' + esc(u) + '" target="_blank" rel="noopener" title="Déposer une proposition - nouvelle fenêtre">Déposer une proposition</a></div>';
  }
  function lienVoteCarte(c, p) {
    if (!PUBLIC || !lienVote(c) || !voteOuvert(c) || c.Mode === 'Notation' || !soumise(p)) return '';
    return '<a class="fr-btn fr-btn--sm fr-btn--secondary" href="' + esc(lienVoteProposition(c, p)) + '" target="_blank" rel="noopener" title="Voter pour ' + esc(p.Titre || 'cette proposition') + ' - nouvelle fenêtre">Voter<span class="fr-sr-only"> : ' + esc(p.Titre) + '</span></a>';
  }
  function blocLectureSeule() {
    if (PUBLIC) return '';
    if (modeDemonstration()) return '<div class="fr-notice fr-notice--info gd-alerte"><div class="fr-container"><div class="fr-notice__body"><p class="fr-notice__title">Document de démonstration : votre adresse n\'est pas enregistrée, les votes et dépôts portent une identité fictive.</p></div></div></div>';
    return lectureSeule ? '<div class="fr-notice fr-notice--info gd-alerte"><div class="fr-container"><div class="fr-notice__body"><p class="fr-notice__title">Vous consultez ce document en lecture seule : vous ne pouvez ni déposer ni voter.</p></div></div></div>' : '';
  }

  // --- Consultation ---------------------------------------------------------

  function enteteConsultation(c, onglet, contenu) {
    var onglets = [['propositions', 'Propositions'], ['themes', 'Thèmes'], ['deposer', 'Déposer'], ['resultats', 'Résultats et suites'], ['gerer', 'Gérer']];
    if (!depotOuvert(c) || lectureSeule) onglets = onglets.filter(function (o) { return o[0] !== 'deposer'; });
    if (lectureSeule) onglets = onglets.filter(function (o) { return o[0] !== 'gerer'; });
    if (lectureSeule ? !themesDe(c.id).length : !propositionsDe(c.id).length) onglets = onglets.filter(function (o) { return o[0] !== 'themes'; });
    var liens = onglets.map(function (o) { return { libelle: o[1], href: '#/c/' + c.id + '/' + o[0], actif: o[0] === onglet }; });
    var infos = [];
    if (c.Echeance) infos.push((echue(c) ? 'Close le ' : 'Ouverte jusqu\'au ') + dateTexte(c.Echeance));
    infos.push(pluriel(propositionsDe(c.id).length, 'proposition'));
    if (texteParticipants(c)) infos.push(texteParticipants(c));
    return filAriane([['Consultations', '#/'], [c.Titre || 'Consultation', '#/c/' + c.id]]) +
      '<div class="gd-titre-ligne"><div><h1 class="fr-h3">' + esc(c.Titre || 'Consultation sans titre') + '</h1>' +
      (c.Question ? '<p class="fr-text--lead gd-question">' + esc(c.Question) + '</p>' : '') +
      '<p class="gd-meta">' + esc(infos.join(' · ')) + '</p></div>' +
      '<ul class="fr-badges-group"><li>' + badge(phaseTexte(c), close(c) ? '' : 'success') + '</li><li>' + badge(c.Mode || MODES[0], 'info') + '</li>' +
      (!PUBLIC && !lectureSeule && aModerer(c.id).length ? '<li><a class="fr-badge fr-badge--warning fr-badge--sm" href="#/c/' + c.id + '/gerer">' + aModerer(c.id).length + ' à modérer</a></li>' : '') + (!PUBLIC && !lectureSeule && argumentsARelire(c.id).length ? '<li><a class="fr-badge fr-badge--warning fr-badge--sm" href="#/c/' + c.id + '/gerer">' + pluriel(argumentsARelire(c.id).length, 'argument') + ' à relire</a></li>' : '') + '</ul></div>' +
      (c.Description ? '<div class="gd-description">' + texteMultiligne(c.Description) + '</div>' : '') +
      window.NavLab.onglets(liens, { libelle: 'Sections de la consultation', id: 'gd-o', classe: 'gd-onglets' }) + window.NavLab.panneau('gd-o', liens, blocAlerte() + blocLectureSeule() + contenu);
  }

  function vueConsultation(id, onglet) {
    var c = consultation(id);
    if (!c) return filAriane([['Consultations', '#/'], ['Introuvable', '']]) + '<p>Cette consultation n\'existe plus.</p>';
    return enteteConsultation(c, onglet, onglet === 'deposer' ? vueDeposer(c) : onglet === 'themes' ? vueThemes(c) : onglet === 'resultats' ? vueResultats(c) : onglet === 'gerer' ? vueGerer(c) : vuePropositions(c));
  }

  function bandeauVote(c) {
    if (!voteOuvert(c)) {
      if (close(c)) return '<div class="fr-callout gd-bandeau"><p class="fr-callout__text">Le vote est clos. Consultez les résultats et les suites données.</p></div>';
      return '<div class="fr-callout gd-bandeau"><p class="fr-callout__text">Le vote n\'est pas encore ouvert : c\'est le temps du dépôt des propositions.</p></div>';
    }
    if (PUBLIC) return appelVote(c);
    if (lectureSeule || !moi) return '';
    var t = AIDE_MODE[c.Mode] || AIDE_MODE.Soutien, compte = '';
    if (c.Mode === 'Vote par points') {
      var reste = budget(c) - pointsUtilises(c);
      compte = '<p class="gd-reste" aria-live="polite"><strong>' + pluriel(reste, 'point') + ' restant' + (reste > 1 ? 's' : '') + '</strong> sur ' + budget(c) +
        ' · au plus ' + pluriel(maxParProposition(c), 'point') + ' par proposition</p>';
    } else if (c.Mode === 'Soutien') {
      compte = '<p class="gd-reste" aria-live="polite">Vous soutenez ' + pluriel(mesVotes(c.id).length, 'proposition') + '.</p>';
    } else if (c.Mode === 'Choix unique') {
      var v = mesVotes(c.id)[0], p = v && idx.Propositions[num(v.Proposition)];
      compte = '<p class="gd-reste" aria-live="polite">' + (p ? 'Votre choix : <strong>' + esc(p.Titre) + '</strong>' : 'Vous n\'avez pas encore choisi.') + '</p>';
    } else {
      var notees = {}; mesVotes(c.id).forEach(function (x) { notees[num(x.Proposition)] = 1; });
      compte = '<p class="gd-reste" aria-live="polite">Vous avez évalué ' + Object.keys(notees).length + ' proposition' + (Object.keys(notees).length > 1 ? 's' : '') + ' sur ' + propositionsDe(c.id).length + '.</p>';
    }
    return '<div class="fr-callout fr-callout--green-menthe gd-bandeau"><p class="fr-callout__text">' + esc(t) + '</p>' + compte +
      (!resultatsVisibles(c) ? '<p class="fr-text--sm fr-mb-0">Les résultats seront visibles ' + (c.Resultats === 'Après avoir voté' && !PUBLIC ? 'après votre vote.' : 'à la clôture.') + '</p>' : '') + '</div>';
  }

  function controleVote(c, p, r, complet) {
    if (!voteOuvert(c) || lectureSeule || !moi || !soumise(p)) return '';
    var v = monVote(c.id, p.id);
    // Réunie avec une autre : on vote sur la principale ; un vote déjà donné ici reste visible et peut être retiré.
    if (reunieA(p) && !v) return '';
    if (c.Mode === 'Soutien') {
      return '<button type="button" class="fr-btn fr-btn--sm ' + (v ? 'fr-icon-heart-fill' : 'fr-btn--secondary fr-icon-heart-line') + ' fr-btn--icon-left" aria-pressed="' + (!!v) + '" data-soutenir="' + p.id + '">' +
        (v ? 'Soutenue' : 'Soutenir') + '<span class="fr-sr-only"> : ' + esc(p.Titre) + '</span></button>';
    }
    if (c.Mode === 'Choix unique') {
      return '<button type="button" class="fr-btn fr-btn--sm ' + (v ? 'fr-icon-check-line' : 'fr-btn--secondary') + (v ? ' fr-btn--icon-left' : '') + '" aria-pressed="' + (!!v) + '" data-choisir="' + p.id + '">' +
        (v ? 'Votre choix' : 'Choisir') + '<span class="fr-sr-only"> : ' + esc(p.Titre) + '</span></button>';
    }
    if (c.Mode === 'Vote par points') {
      var mes = v ? nombre(v.Valeur) : 0, reste = budget(c) - pointsUtilises(c);
      return '<div class="gd-points" role="group" aria-label="Vos points pour ' + esc(p.Titre) + '">' +
        '<button type="button" class="fr-btn fr-btn--sm fr-btn--secondary fr-icon-subtract-line" title="Retirer un point" data-points="' + p.id + '" data-sens="-1"' + (mes ? '' : ' disabled') + '>Retirer un point</button>' +
        '<span class="gd-points__n">' + pluriel(mes, 'point') + '</span>' +
        '<button type="button" class="fr-btn fr-btn--sm fr-btn--secondary fr-icon-add-line" title="Ajouter un point" data-points="' + p.id + '" data-sens="1"' + (reste > 0 && mes < maxParProposition(c) ? '' : ' disabled') + '>Ajouter un point</button></div>';
    }
    // Notation : sur la fiche de la proposition.
    if (!complet) {
      var nb = mesVotes(c.id).filter(function (x) { return num(x.Proposition) === p.id; }).length;
      return '<a class="fr-btn fr-btn--sm ' + (nb ? 'fr-btn--tertiary' : 'fr-btn--secondary') + '" href="#/c/' + c.id + '/p/' + p.id + '">' + (nb ? 'Modifier mes notes' : 'Évaluer') + '<span class="fr-sr-only"> : ' + esc(p.Titre) + '</span></a>';
    }
    var crits = criteresDe(c.id); if (!crits.length) crits = [{ id: 0, Nom: 'Votre note', Description: '' }];
    return '<div class="gd-notation">' + crits.map(function (cr) {
      var vv = monVote(c.id, p.id, cr.id), val = vv ? num(vv.Valeur) : 0, nomGroupe = 'n-' + p.id + '-' + cr.id;
      return '<fieldset class="fr-segmented fr-segmented--sm gd-segment"><legend class="fr-segmented__legend">' + esc(cr.Nom) +
        (cr.Description ? '<span class="fr-hint-text">' + esc(cr.Description) + '</span>' : '') + '</legend><div class="fr-segmented__elements">' +
        [1, 2, 3, 4, 5].map(function (n) {
          var iid = nomGroupe + '-' + n;
          return '<div class="fr-segmented__element"><input type="radio" id="' + iid + '" name="' + nomGroupe + '" value="' + n + '"' + (val === n ? ' checked' : '') +
            ' data-noter="' + p.id + '" data-critere="' + cr.id + '"><label class="fr-label" for="' + iid + '">' + n + '</label></div>';
        }).join('') + '</div></fieldset>';
    }).join('') + '<p class="fr-text--xs gd-meta">1 : faible · 5 : excellent. Votre note est enregistrée dès que vous la choisissez.</p></div>';
  }

  function carteProposition(c, p, rang) {
    var r = resultatsVisibles(c) ? rang[p.id] : null;
    var auteur = [p.Auteur || p.Deposee_par, p.Structure].filter(Boolean).join(' · ');
    var extrait = String(p.Description || '');
    if (extrait.length > 180) extrait = extrait.slice(0, 177).replace(/\s+\S*$/, '') + '…';
    return '<article class="gd-prop">' + blocImage(p, 'gd-prop__image') +
      '<div class="gd-prop__corps"><ul class="fr-badges-group gd-prop__badges"><li>' + badgeType(p.Type || L.types[0]) + '</li>' + (badgeStatut(p.Statut) ? '<li>' + badgeStatut(p.Statut) + '</li>' : '') + (masquee(p) ? '<li>' + badge('Masquée', 'warning') + '</li>' : '') + (!soumise(p) && voteOuvert(c) && !masquee(p) ? '<li>' + badge('Sans vote') + '</li>' : '') + (reunieA(p) ? '<li>' + badge('Réunie', 'beige-gris-galet') + '</li>' : '') + '</ul>' +
      '<h2 class="fr-h6 gd-prop__titre"><a href="#/c/' + c.id + '/p/' + p.id + '">' + esc(p.Titre || 'Sans titre') + '</a></h2>' +
      (auteur ? '<p class="gd-meta">' + esc(auteur) + '</p>' : '') +
      (extrait ? '<p class="fr-text--sm gd-prop__extrait">' + esc(extrait) + '</p>' : '') + phraseReunion(c, p) + '</div>' +
      '<div class="gd-prop__pied">' + (masquee(p) ? '' : controleVote(c, p, r) + lienVoteCarte(c, p)) + (r ? '<span class="gd-score">' + esc(scoreTexte(c, r)) + '</span>' : '') + '</div></article>';
  }

  function vuePropositions(c) {
    var f = etat.filtres[c.id] = etat.filtres[c.id] || {};
    // Propositions masquées : seules celles que Grist envoie au widget (règles d'accès) peuvent être affichées, sur demande. Jamais en page publique.
    var masquees = PUBLIC ? [] : propositionsDe(c.id, true).filter(function (p) { return masquee(p); });
    var props = propositionsDe(c.id).concat(f.masq ? masquees : []);
    var res = resultatsVisibles(c) ? resultats(c) : [], rang = {};
    res.forEach(function (r) { rang[r.p.id] = r; });
    var types = L.types.filter(function (t) { return props.some(function (p) { return (p.Type || L.types[0]) === t; }); });
    var liste = props.filter(function (p) {
      if (f.type && (p.Type || L.types[0]) !== f.type) return false;
      if (f.statut && (p.Statut || L.statuts[0]) !== f.statut) return false;
      if (f.theme && (f.theme === '-' ? String(p.Theme || '').trim() : String(p.Theme || '').trim() !== f.theme)) return false;
      if (f.vote === 'oui' && !soumise(p)) return false;
      if (f.vote === 'non' && soumise(p)) return false;
      if (f.mes && !monVote(c.id, p.id)) return false;
      if (f.q) {
        var t = (p.Titre + ' ' + (p.Description || '') + ' ' + (p.Auteur || '') + ' ' + (p.Structure || '')).toLowerCase();
        if (t.indexOf(f.q.toLowerCase()) < 0) return false;
      }
      return true;
    });
    var tri = f.tri || (voteOuvert(c) ? 'hasard' : (resultatsVisibles(c) ? 'resultats' : 'recentes'));
    var graine = moi ? moi.email : 'demo';
    liste.sort(function (a, b) {
      if (tri === 'resultats' && rang[a.id] && rang[b.id]) return (rang[b.id].score - rang[a.id].score) || a.id - b.id;
      if (tri === 'hasard') return hachage(graine + a.id) - hachage(graine + b.id);
      return (b.Deposee_le || b.id) - (a.Deposee_le || a.id);
    });
    var tris = [['hasard', 'Au hasard'], ['recentes', 'Plus récentes']];
    if (resultatsVisibles(c)) tris.push(['resultats', 'Classement']);
    var h = bandeauVote(c) + appelDepot(c) +
      '<div class="gd-filtres">' +
      '<div class="fr-input-group"><label class="fr-label" for="f-q">Rechercher</label><input class="fr-input" type="search" id="f-q" value="' + esc(f.q || '') + '" data-filtre="q" data-c="' + c.id + '"></div>' +
      (types.length > 1 ? select('f-type', 'Type', f.type || '', types, { vide: 'Tous les types', attrs: 'data-filtre="type" data-c="' + c.id + '"' }) : '') +
      (themesDe(c.id).length ? '<div class="fr-select-group"><label class="fr-label" for="f-theme">Thème</label><select class="fr-select" id="f-theme" data-filtre="theme" data-c="' + c.id + '"><option value="">Tous les thèmes</option>' + themesDe(c.id).map(function (t) { return '<option' + (t === f.theme ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join('') + '<option value="-"' + (f.theme === '-' ? ' selected' : '') + '>Sans thème</option></select></div>' : '') +
      select('f-statut', 'Suite donnée', f.statut || '', L.statuts, { vide: 'Toutes', attrs: 'data-filtre="statut" data-c="' + c.id + '"' }) +
      (props.some(function (p) { return !soumise(p) && !masquee(p); }) ? '<div class="fr-select-group"><label class="fr-label" for="f-vote">Vote</label><select class="fr-select" id="f-vote" data-filtre="vote" data-c="' + c.id + '">' +
        [['', 'Toutes'], ['oui', 'Soumises au vote'], ['non', 'Sans vote']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === (f.vote || '') ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div>' : '') +
      '<div class="fr-select-group"><label class="fr-label" for="f-tri">Ordre</label><select class="fr-select" id="f-tri" data-filtre="tri" data-c="' + c.id + '">' +
      tris.map(function (t) { return '<option value="' + t[0] + '"' + (t[0] === tri ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') + '</select></div>' +
      (voteOuvert(c) && moi ? '<div class="fr-checkbox-group gd-case"><input type="checkbox" id="f-mes" data-filtre="mes" data-c="' + c.id + '"' + (f.mes ? ' checked' : '') + '><label class="fr-label" for="f-mes">Seulement mes votes</label></div>' : '') +
      (masquees.length ? '<div class="fr-checkbox-group gd-case"><input type="checkbox" id="f-masq" data-filtre="masq" data-c="' + c.id + '"' + (f.masq ? ' checked' : '') + '><label class="fr-label" for="f-masq">Afficher les propositions masquées (' + masquees.length + ')</label></div>' : '') +
      '</div>' +
      '<p class="gd-meta" aria-live="polite">' + pluriel(liste.length, 'proposition') + (liste.length !== props.length ? ' sur ' + props.length : '') + '</p>';
    if (!props.length) return h + '<p>Aucune proposition pour l\'instant.' + (depotOuvert(c) && !lectureSeule ? ' <a href="#/c/' + c.id + '/deposer">Déposez la première</a>.' : '') + '</p>';
    return h + '<div class="gd-mur">' + liste.map(function (p) { return carteProposition(c, p, rang); }).join('') + '</div>';
  }

  // --- Fiche d'une proposition ----------------------------------------------

  function vueProposition(cid, pid) {
    var c = consultation(cid), p = (idx.Propositions || {})[pid];
    if (!c || !p || num(p.Consultation) !== cid || (masquee(p) && PUBLIC)) return filAriane([['Consultations', '#/'], ['Introuvable', '']]) + '<p>Cette proposition n\'existe plus.</p>';
    if (!DEMO) { try { grist.setCursorPos({ rowId: pid }); } catch (e) { /* liaison facultative */ } }
    var res = resultatsVisibles(c) ? resultats(c) : [], r = res.filter(function (x) { return x.p.id === pid; })[0];
    var rangN = r ? res.indexOf(r) + 1 : 0;
    var infos = [];
    if (p.Auteur || p.Deposee_par) infos.push(['Proposée par', p.Auteur || p.Deposee_par]);
    if (p.Structure) infos.push(['Structure', p.Structure]);
    if (String(p.Theme || '').trim()) infos.push(['Thème', p.Theme]);
    champsPerso().forEach(function (c) { var v = valeurPerso(c, p); if (v) infos.push([c.label, v]); });
    if (p.Deposee_le) infos.push(['Déposée le', new Date(p.Deposee_le * 1000).toLocaleDateString('fr-FR')]);
    var lien = adresse(p.Lien);
    var h = filAriane([['Consultations', '#/'], [c.Titre || 'Consultation', '#/c/' + c.id], [p.Titre || 'Proposition', '']]) + blocAlerte() +
      '<div class="gd-fiche"><div class="gd-fiche__principal">' +
      '<ul class="fr-badges-group"><li>' + badgeType(p.Type || L.types[0]) + '</li>' + (badgeStatut(p.Statut) ? '<li>' + badgeStatut(p.Statut) + '</li>' : '') + (masquee(p) ? '<li>' + badge('Masquée', 'warning') + '</li>' : '') + (!soumise(p) ? '<li>' + badge('Sans vote') + '</li>' : '') + '</ul>' +
      '<h1 class="fr-h3">' + esc(p.Titre || 'Sans titre') + '</h1>' + blocImage(p, 'gd-fiche__image') +
      (p.Description ? '<div class="gd-texte">' + texteMultiligne(p.Description) + '</div>' : '') +
      (lien ? '<p><a class="fr-link fr-icon-external-link-line fr-link--icon-right" href="' + esc(lien) + '" target="_blank" rel="noopener" title="' + esc(p.Lien) + ' - nouvelle fenêtre">En savoir plus</a></p>' : '') + phraseReunion(c, p, true) +
      (p.Suite ? '<div class="fr-callout gd-suite"><h2 class="fr-callout__title fr-h6">Suite donnée</h2><p class="fr-callout__text">' + texteMultiligne(p.Suite) + '</p></div>' : '') + blocArguments(c, p) +
      '</div><aside class="gd-fiche__cote">' +
      (infos.length ? '<dl class="gd-infos">' + infos.map(function (i) { return '<dt>' + esc(i[0]) + '</dt><dd>' + esc(i[1]) + '</dd>'; }).join('') + '</dl>' : '') +
      (PUBLIC ? appelVote(c, p) : '') +
      (masquee(p) ? '<p class="fr-text--sm gd-meta">Cette proposition est masquée : les participants ne la voient pas et elle ne reçoit aucun vote.</p>' : '') +
      (voteOuvert(c) && !soumise(p) && !masquee(p) ? '<p class="fr-text--sm gd-meta">Cette proposition n\'est pas soumise au vote.</p>' : '') +
      (voteOuvert(c) && !lectureSeule && soumise(p) && !masquee(p) && (!reunieA(p) || monVote(c.id, p.id)) ? '<h2 class="fr-h6">Votre vote</h2><p class="fr-text--sm">' + esc(AIDE_MODE[c.Mode] || AIDE_MODE.Soutien) + '</p>' + controleVote(c, p, r, true) : '') +
      (r ? '<h2 class="fr-h6 fr-mt-3w">Résultat</h2><p><strong>' + esc(scoreTexte(c, r)) + '</strong>' + (rangN ? ' · ' + rangN + '<sup>e</sup> sur ' + res.length : '') + '<br><span class="gd-meta">' + pluriel(r.votants, 'participant') + '</span></p>' +
        (r.details.length > 1 ? '<ul class="gd-criteres">' + r.details.map(function (d) { return '<li>' + esc(d.nom) + ' : ' + (d.moyenne === null ? '–' : arrondi(d.moyenne, 1).toLocaleString('fr-FR')) + '</li>'; }).join('') + '</ul>' : '') : '') +
      '</aside></div><p class="fr-mt-4w"><a class="fr-link fr-icon-arrow-left-line fr-link--icon-left" href="#/c/' + c.id + '">Retour aux propositions</a></p>';
    return h;
  }

  function phraseReunion(c, p, fiche) {
    var q = reunieA(p), l = reuniesDe(p), lien = function (x) { return '<a href="#/c/' + c.id + '/p/' + x.id + '">' + esc(x.Titre || 'Sans titre') + '</a>'; };
    var par = function (x) { var a = x.Auteur || x.Deposee_par; return a ? ' <span class="gd-meta">· ' + esc(a) + '</span>' : ''; };
    if (q) return '<p class="fr-text--sm gd-reunion">Réunie avec ' + lien(q) + (voteOuvert(c) && soumise(q) ? ' : le vote se fait sur cette proposition.' : '.') + '</p>';
    if (!l.length) return '';
    if (!fiche) return '<p class="fr-text--sm gd-reunion">Réunit ' + pluriel(l.length, 'proposition proche', 'propositions proches') + '.</p>';
    return '<div class="gd-reunion"><p class="fr-text--sm fr-mb-1v"><strong>' + (l.length > 1 ? 'Réunit aussi ces propositions, dont les votes comptent ici' : 'Réunit aussi cette proposition, dont les votes comptent ici') + '</strong></p><ul class="fr-text--sm">' + l.map(function (x) { return '<li>' + lien(x) + par(x) + '</li>'; }).join('') + '</ul></div>';
  }

  // --- Thèmes : ranger les propositions en colonnes et réunir celles qui se ressemblent ---

  function vueThemes(c) {
    if (!themesActifs()) {
      if (lectureSeule) return '';
      return '<div class="fr-callout"><h2 class="fr-callout__title fr-h5">Ranger les propositions par thème</h2><p class="fr-callout__text">Après la collecte, rangez les propositions en colonnes et réunissez celles qui se ressemblent. Pour cela, le widget ajoute deux colonnes à la table <code>Propositions</code> : <code>Theme</code> et <code>Reunie_avec</code>. Rien d\'autre ne change.</p>' +
        '<button type="button" class="fr-btn" data-action="activer-themes">Ajouter les deux colonnes</button></div><p class="fr-text--sm fr-mt-2w">À faire par un propriétaire du document.</p>';
    }
    var res = {}, voir = resultatsVisibles(c); if (voir) resultats(c).forEach(function (r) { res[r.p.id] = r; });
    var toutes = propositionsDe(c.id), tetes = toutes.filter(function (p) { return !reunieA(p); });
    var crees = (etat.themes && etat.themes[c.id]) || [], themes = themesDe(c.id); crees.forEach(function (t) { if (themes.indexOf(t) < 0) themes.push(t); });
    var sans = tetes.filter(function (p) { return !String(p.Theme || '').trim(); }), ecrit = !lectureSeule;
    function trie(l) { return l.slice().sort(function (a, b) { return ((res[b.id] || {}).score || 0) - ((res[a.id] || {}).score || 0) || a.id - b.id; }); }
    function carte(p) {
      var l = reuniesDe(p), m = [res[p.id] ? scoreTexte(c, res[p.id]) : '', l.length ? 'réunit ' + pluriel(l.length, 'proposition proche', 'propositions proches') : ''].filter(Boolean).join(' · ');
      var h = '<li class="gd-papier"' + (ecrit ? ' draggable="true" data-papier="' + p.id + '"' : '') + '><p class="gd-papier__titre"><a href="#/c/' + c.id + '/p/' + p.id + '">' + esc(p.Titre || 'Sans titre') + '</a></p>' + (m ? '<p class="gd-meta fr-mb-0">' + esc(m) + '</p>' : '');
      if (l.length) h += '<ul class="gd-papier__reunies">' + l.map(function (x) { return '<li><span>' + esc(x.Titre || 'Sans titre') + (x.Auteur || x.Deposee_par ? ' <span class="gd-meta">· ' + esc(x.Auteur || x.Deposee_par) + '</span>' : '') + '</span>' + (ecrit ? '<button type="button" class="fr-link fr-link--sm" data-separer="' + x.id + '">Séparer<span class="fr-sr-only"> ' + esc(x.Titre) + '</span></button>' : '') + '</li>'; }).join('') + '</ul>';
      if (!ecrit) return h + '</li>';
      var autres = tetes.filter(function (q) { return q !== p; });
      return h + '<div class="gd-papier__gestes"><select class="fr-select" data-ranger="' + p.id + '" id="ranger-' + p.id + '" aria-label="Ranger « ' + esc(p.Titre) + ' » dans un thème"><option value="">À ranger</option>' + themes.map(function (t) { return '<option' + (t === String(p.Theme || '').trim() ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join('') + '</select>' +
        (autres.length ? '<button type="button" class="fr-btn fr-btn--sm fr-btn--tertiary" data-reunir="' + p.id + '">Réunir<span class="fr-sr-only"> « ' + esc(p.Titre) + ' » avec une autre</span></button>' : '') + '</div></li>';
    }
    function colonneTheme(t, l, i) {
      var s = voir && c.Mode !== 'Notation' ? l.reduce(function (n, p) { return n + ((res[p.id] || {}).score || 0); }, 0) : null, n = l.reduce(function (k, p) { return k + 1 + reuniesDe(p).length; }, 0);
      return '<section class="gd-theme gd-theme--' + (t === null ? 'sans' : i % 6) + '" data-theme-cible="' + esc(t === null ? '' : t) + '"><div class="gd-theme__tete"><h2 class="fr-h6">' + esc(t === null ? 'À ranger' : t) + '</h2>' +
        (ecrit && t !== null ? '<button type="button" class="fr-btn fr-btn--sm fr-btn--tertiary-no-outline fr-icon-edit-line" title="Renommer le thème « ' + esc(t) + ' »" data-renommer-theme="' + esc(t) + '">Renommer le thème « ' + esc(t) + ' »</button>' : '') + '</div>' +
        '<p class="gd-meta">' + pluriel(n, 'proposition') + (s !== null ? ' · ' + esc(scoreTexte(c, { score: s, votants: 1 })) : '') + '</p>' + (l.length ? '<ul class="gd-papiers">' + trie(l).map(carte).join('') + '</ul>' : '<p class="fr-text--sm gd-theme__vide">' + (ecrit ? 'Glissez une proposition ici, ou choisissez ce thème dans sa liste.' : 'Aucune proposition.') + '</p>') + '</section>';
    }
    return '<div class="gd-titre-ligne fr-mb-2w"><p class="fr-mb-0" role="status"><strong>' + pluriel(toutes.length, 'proposition') + '</strong>' + (sans.length ? ', dont ' + sans.length + ' à ranger' : themes.length ? ', toutes rangées' : '') + '</p>' +
      (ecrit ? '<button type="button" class="fr-btn fr-btn--sm fr-btn--secondary fr-icon-add-line fr-btn--icon-left" data-action="creer-theme">Créer un thème</button>' : '') + '</div>' +
      (ecrit && !themes.length ? '<p>Créez un premier thème, puis rangez-y les propositions. Réunissez celles qui disent la même chose : chacune garde son auteur, et leurs votes s\'additionnent.</p>' : '') +
      '<div class="gd-themes">' + (sans.length ? colonneTheme(null, sans, 0) : '') + themes.map(function (t, i) { return colonneTheme(t, tetes.filter(function (p) { return String(p.Theme || '').trim() === t; }), i); }).join('') + '</div>';
  }
  function activerThemes() {
    var acts = [];
    ['Theme', 'Reunie_avec'].forEach(function (k) { if (!colonne('Propositions', k)) acts.push(['AddColumn', 'Propositions', k, Object.assign({}, schema().Propositions.filter(function (x) { return x[0] === k; })[0][1])]); });
    grist.docApi.applyUserActions(acts).then(charger).then(function () { var a = actionsAffichageRefs(); return a.length ? grist.docApi.applyUserActions(a) : null; }).then(function () { etat.alerte = { type: 'success', texte: 'Colonnes ajoutées. Créez un premier thème.' }; rendre(); }).catch(refusPlan);
  }
  function refusPlan(err) { etat.alerte = { type: 'error', texte: 'Ajout impossible : seuls les propriétaires du document peuvent ajouter des tables et des colonnes. (' + ((err && err.message) || err) + ')' }; rendre(); }
  function creerTheme(c, ancien) {
    window.ErgoLab.modale({ titre: ancien ? 'Renommer le thème' : 'Créer un thème', valider: ancien ? 'Renommer' : 'Créer le thème',
      corps: '<div class="fr-input-group"><label class="fr-label" for="th-nom">Nom du thème<span class="fr-hint-text">Quelques mots : « Accueil et convivialité », « Outils »…</span></label><input class="fr-input" id="th-nom" name="nom" maxlength="60" required value="' + esc(ancien || '') + '"></div>',
      surValider: function (f) {
        var nom = f.elements.nom.value.trim();
        if (!nom) { window.ErgoLab.erreurs([[f.elements.nom, 'Donnez un nom au thème.']]); return false; }
        etat.themes = etat.themes || {}; var l = etat.themes[c.id] = (etat.themes[c.id] || []).filter(function (t) { return t !== ancien; });
        if (l.indexOf(nom) < 0) l.push(nom);
        var acts = ancien ? propositionsDe(c.id, true).filter(function (p) { return String(p.Theme || '').trim() === ancien; }).map(function (p) { return ['UpdateRecord', 'Propositions', p.id, { Theme: nom }]; }) : [];
        if (acts.length) executer(acts, 'Thème renommé.'); else { etat.alerte = null; rendre(); }
      } });
  }
  function ranger(pid, theme) {
    var p = idx.Propositions[pid]; if (!p || String(p.Theme || '').trim() === theme) return Promise.resolve();
    return executer([p].concat(reuniesDe(p)).map(function (x) { return ['UpdateRecord', 'Propositions', x.id, { Theme: theme }]; }), theme ? 'Rangée dans « ' + theme + ' ».' : 'Proposition à ranger.');
  }
  function reunir(c, pid) {
    var p = idx.Propositions[pid], l = propositionsDe(c.id).filter(function (q) { return q !== p && !reunieA(q); }), th = String(p.Theme || '').trim();
    // Les propositions du même thème d'abord : ce sont les plus proches.
    l.sort(function (a, b) { return (String(b.Theme || '').trim() === th) - (String(a.Theme || '').trim() === th) || String(a.Titre).localeCompare(String(b.Titre), 'fr'); });
    window.ErgoLab.modale({ titre: 'Réunir deux propositions proches', valider: 'Réunir',
      corps: '<p>« ' + esc(p.Titre) + ' » sera rattachée à la proposition choisie. Elle reste visible, avec son auteur, et ses votes s\'ajoutent à la proposition choisie. Vous pourrez les séparer.</p>' +
        '<div class="fr-select-group"><label class="fr-label" for="re-avec">Réunir avec</label><select class="fr-select" id="re-avec" name="avec">' + l.map(function (q) { return '<option value="' + q.id + '">' + esc(q.Titre || 'Sans titre') + '</option>'; }).join('') + '</select></div>',
      surValider: function (f) {
        var q = idx.Propositions[num(f.elements.avec.value)]; if (!q) return false;
        executer([p].concat(reuniesDe(p)).map(function (x) { return ['UpdateRecord', 'Propositions', x.id, { Reunie_avec: q.id, Theme: q.Theme || '' }]; }), 'Réunie avec « ' + q.Titre + ' ».');
      } });
  }

  // --- Arguments : pour et points d'attention, sous une proposition ------------------

  function argumentsInstalles() { return DEMO || (tableExiste(TABLE_ARGUMENTS) && !argumentsAutres()); }
  // Une table « Arguments » faite pour autre chose : on n'y touche pas.
  function argumentsAutres() { return tableExiste(TABLE_ARGUMENTS) && !(colonne(TABLE_ARGUMENTS, 'Proposition') && colonne(TABLE_ARGUMENTS, 'Sens')); }
  function modeArguments(c) { var m = argumentsInstalles() && c ? c.Arguments : ''; return ARGUMENTS_MODES.indexOf(m) > 0 ? m : ARGUMENTS_MODES[0]; }
  function argumentsDe(pid) { return (data.Arguments || []).filter(function (a) { return num(a.Proposition) === pid && !num(a.Partage); }); }
  function partagesDe(a) { var s = {}; (data.Arguments || []).forEach(function (x) { if (num(x.Partage) === a.id) s[typeof x.Depose_par === 'string' && x.Depose_par ? x.Depose_par : 'p' + x.id] = x; }); return s; }
  function argumentsARelire(cid) { return (data.Arguments || []).filter(function (a) { return !num(a.Partage) && a.Etat === ETATS_ARGUMENT[0] && num((idx.Propositions[num(a.Proposition)] || {}).Consultation) === cid; }); }
  function argumentsOuverts(c) { return !close(c); }
  function blocArguments(c, p) {
    if (modeArguments(c) === ARGUMENTS_MODES[0] || masquee(p)) return '';
    var ecrit = !lectureSeule && !!moi && argumentsOuverts(c), tous = argumentsDe(p.id);
    var h = '<section class="gd-arguments" aria-labelledby="gd-arg-t"><h2 class="fr-h5" id="gd-arg-t">Arguments</h2><div class="gd-arguments__colonnes">' + SENS_ARGUMENT.map(function (s, i) {
      var l = tous.filter(function (a) { return (a.Sens || SENS_ARGUMENT[0]) === s && (a.Etat === ETATS_ARGUMENT[1] || (moi && a.Depose_par === moi.email && a.Etat === ETATS_ARGUMENT[0])); });
      l.sort(function (a, b) { return Object.keys(partagesDe(b)).length - Object.keys(partagesDe(a)).length || a.id - b.id; });
      var affiches = l.filter(function (a) { return a.Etat === ETATS_ARGUMENT[1]; }).length;
      return '<div class="gd-arguments__' + (i ? 'attention' : 'pour') + '"><h3 class="fr-h6">' + (i ? 'Points d\'attention' : 'Pour') + ' (' + affiches + ')</h3>' + (l.length ? '<ul>' + l.map(function (a) {
        var pa = partagesDe(a), n = Object.keys(pa).length, mien = moi && a.Depose_par === moi.email, partage = moi && pa[moi.email];
        return '<li><p class="fr-mb-1v">' + texteMultiligne(a.Texte || '') + '</p><p class="gd-meta fr-mb-0">' + (a.Auteur ? esc(a.Auteur) + ' · ' : '') +
          (a.Etat !== ETATS_ARGUMENT[1] ? badge('En attente de relecture', 'info') + ' ' : '') +
          (mien ? (n ? pluriel(n, 'personne partage', 'personnes partagent') + ' cet avis · ' : '') + (ecrit ? '<button type="button" class="fr-link fr-link--sm" data-retirer-argument="' + a.id + '">Retirer</button>' : '')
            : ecrit ? '<button type="button" class="fr-link fr-link--sm" data-partager="' + a.id + '" id="partager-' + a.id + '" aria-pressed="' + !!partage + '">' + (partage ? 'Vous partagez cet avis' : 'Je partage cet avis') + '</button> (' + n + ')' : pluriel(n, 'personne partage', 'personnes partagent') + ' cet avis') + '</p></li>';
      }).join('') + '</ul>' : '<p class="fr-text--sm gd-meta">Aucun pour l\'instant.</p>') + '</div>';
    }).join('') + '</div>';
    if (ecrit) {
      var cle = 'argument-' + p.id, b = brouillon(cle);
      h += '<form class="gd-argument-form" data-form="argument" data-p="' + p.id + '" data-c="' + c.id + '"><fieldset class="fr-fieldset" aria-labelledby="ar-l"><legend class="fr-fieldset__legend fr-text--bold" id="ar-l">Ajouter un argument<span class="fr-hint-text">' + (modeArguments(c) === ARGUMENTS_MODES[1] ? 'Il s\'affiche après lecture par la personne qui gère la consultation, avec votre nom.' : 'Il s\'affiche tout de suite, avec votre nom.') + '</span></legend>' +
        SENS_ARGUMENT.map(function (s, i) { return '<div class="fr-fieldset__element fr-fieldset__element--inline"><div class="fr-radio-group fr-radio-group--sm"><input type="radio" id="ar-' + i + '" name="ar-sens" value="' + esc(s) + '"' + ((b.Sens || SENS_ARGUMENT[0]) === s ? ' checked' : '') + ' data-brouillon="' + cle + '" data-champ="Sens"><label class="fr-label" for="ar-' + i + '">' + (i ? 'Un point d\'attention' : 'Un argument pour') + '</label></div></div>'; }).join('') + '</fieldset>' +
        champ('ar-texte', 'Votre argument', b.Texte || '', { cle: cle, champ: 'Texte', multiligne: true, lignes: 2, attrs: 'maxlength="400"', aide: 'Une idée par argument, 400 caractères au plus.' }) + '<button type="submit" class="fr-btn fr-btn--sm">Ajouter</button></form>';
    }
    return h + '</section>';
  }
  // Onglet Gérer : activer les arguments, puis les relire.
  function vueReglageArguments(c) {
    var h = '<section class="fr-mt-6w"><h2 class="fr-h5" id="gd-arguments">Arguments</h2><p class="fr-text--sm">Sous chaque proposition, deux colonnes courtes : les arguments pour et les points d\'attention. Une personne peut partager un argument déjà écrit plutôt que le répéter.</p>';
    if (!DEMO && argumentsAutres()) return h + '<p class="fr-text--sm">Ce document a déjà une table <code>Arguments</code> faite pour autre chose : le widget n\'y touche pas. Pour activer les arguments, renommez d\'abord cette table dans Grist.</p></section>';
    if (!DEMO && (!argumentsInstalles() || !colonne('Consultations', 'Arguments'))) {
      return h + '<p class="fr-text--sm">Pour les activer, le widget crée la table <code>Arguments</code>, avec ses règles d\'accès, et la colonne <code>Arguments</code> de la table Consultations. À faire par un propriétaire du document.</p><button type="button" class="fr-btn fr-btn--sm fr-btn--secondary" data-action="installer-arguments">Créer la table Arguments</button></section>';
    }
    var m = modeArguments(c), l = (data.Arguments || []).filter(function (a) { return !num(a.Partage) && a.Etat !== ETATS_ARGUMENT[2] && num((idx.Propositions[num(a.Proposition)] || {}).Consultation) === c.id; });
    l.sort(function (a, b) { return (b.Etat === ETATS_ARGUMENT[0]) - (a.Etat === ETATS_ARGUMENT[0]) || b.id - a.id; });
    h += '<div class="fr-select-group gd-arguments-mode"><label class="fr-label" for="arg-mode">Arguments de cette consultation</label><select class="fr-select" id="arg-mode" data-arguments-mode="' + c.id + '">' + ARGUMENTS_MODES.map(function (x) { return '<option' + (x === m ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select></div>';
    if (l.length) h += '<ul class="gd-moderer">' + l.map(function (a) {
      var att = a.Etat === ETATS_ARGUMENT[0], t = '<span class="fr-sr-only"> : ' + esc(String(a.Texte || '').slice(0, 60)) + '</span>';
      return '<li class="gd-moderer__ligne"><div><strong>' + esc((a.Sens || SENS_ARGUMENT[0]) + ' : ') + '</strong>' + texteMultiligne(a.Texte || '') + '<p class="gd-meta fr-mb-0">' + esc([a.Auteur, (idx.Propositions[num(a.Proposition)] || {}).Titre].filter(Boolean).join(' · ')) + '</p></div><p class="gd-moderer__etat">' + (att ? badge('À relire', 'warning') : badge('Affiché', 'success')) + '</p>' +
        '<ul class="gd-moderer__gestes">' + (att ? '<li><button type="button" class="fr-btn fr-btn--sm fr-btn--secondary" data-argument-etat="' + ETATS_ARGUMENT[1] + '" data-id="' + a.id + '">Afficher' + t + '</button></li>' : '') + '<li><button type="button" class="fr-btn fr-btn--sm fr-btn--tertiary" data-argument-etat="' + ETATS_ARGUMENT[2] + '" data-id="' + a.id + '">Écarter' + t + '</button></li></ul></li>';
    }).join('') + '</ul>';
    else if (m !== ARGUMENTS_MODES[0]) h += '<p class="fr-text--sm">Aucun argument pour l\'instant.</p>';
    return h + '</section>';
  }
  function installerArguments(c) {
    var a = [];
    if (!tableExiste(TABLE_ARGUMENTS)) a.push(['AddTable', TABLE_ARGUMENTS, schemaArguments().map(function (x) { return Object.assign({ id: x[0] }, x[1]); })]);
    if (!colonne('Consultations', 'Arguments')) a.push(['AddColumn', 'Consultations', 'Arguments', choix(ARGUMENTS_MODES)]);
    return grist.docApi.applyUserActions(a.concat([])).then(function () { return grist.docApi.applyUserActions([['UpdateRecord', 'Consultations', c.id, { Arguments: ARGUMENTS_MODES[1] }]]); })
      .then(charger).then(function () { var b = actionsAffichageRefs(); return b.length ? grist.docApi.applyUserActions(b) : null; })
      .then(function () { return window.DonneesLab ? DonneesLab.lire().then(function (acl) { return DonneesLab.installerRegles(acl, meta, REGLES_ACCES.filter(function (r) { return r.table === TABLE_ARGUMENTS; }), []); }) : null; })
      .then(function () { aclDonnees = null; etat.alerte = { type: 'success', texte: 'Arguments activés, relus avant affichage. Leurs règles d\'accès sont posées.' }; return charger(); }).then(rendre).catch(refusPlan);
  }
  function schemaArguments() {
    return [['Proposition', { type: 'Ref:Propositions' }], ['Sens', choix(SENS_ARGUMENT)], ['Texte', { type: 'Text' }], ['Auteur', { type: 'Text', isFormula: false, formula: 'user.Name' }], ['Etat', Object.assign(choix(ETATS_ARGUMENT), { label: 'État' })],
      ['Partage', { type: 'Int', label: 'Partage l\'argument n°' }], ['Depose_par', { type: 'Text', isFormula: false, formula: 'user.Email', label: 'Déposé par' }], ['Depose_le', { type: 'DateTime:Europe/Paris', isFormula: false, formula: 'NOW()', label: 'Déposé le' }]];
  }

  // --- Résultats sur deux axes (mode Notation) --------------------------------------

  function blocDeuxAxes(c, res) {
    var cr = criteresDe(c.id); if (cr.length < 2) return '';
    var ax = etat.axes = etat.axes || {}, a = ax[c.id] = ax[c.id] || [cr[0].id, cr[1].id];
    a = a.map(function (id, i) { return cr.some(function (x) { return x.id === id; }) ? id : cr[i].id; });
    var kx = cr.map(function (x) { return x.id; }).indexOf(a[0]), ky = cr.map(function (x) { return x.id; }).indexOf(a[1]), nx = cr[kx].Nom, ny = cr[ky].Nom;
    var pts = res.filter(function (r) { return r.details[kx].moyenne !== null && r.details[ky].moyenne !== null; }).map(function (r, i) { return { r: r, n: i + 1, x: r.details[kx].moyenne, y: r.details[ky].moyenne }; });
    var h = '<section class="gd-axes"><h2 class="fr-h5 fr-mt-4w">Les propositions sur deux critères</h2><div class="gd-axes__choix">' + [['x', 'Axe horizontal', 0], ['y', 'Axe vertical', 1]].map(function (s) {
      return '<div class="fr-select-group"><label class="fr-label" for="axe-' + s[0] + '">' + s[1] + '</label><select class="fr-select" id="axe-' + s[0] + '" data-axe="' + s[2] + '">' + cr.map(function (x) { return '<option value="' + x.id + '"' + (x.id === a[s[2]] ? ' selected' : '') + '>' + esc(x.Nom) + '</option>'; }).join('') + '</select></div>';
    }).join('') + '</div>';
    if (kx === ky) return h + '<p class="fr-text--sm">Choisissez deux critères différents.</p></section>';
    if (!pts.length) return h + '<p class="fr-text--sm">Aucune proposition n\'est encore notée sur ces deux critères.</p></section>';
    // Dessiné à la largeur de l'écran : le texte garde sa taille au téléphone. Une demi-graduation de marge laisse la place aux noms des zones.
    var etroit = window.innerWidth < 640, W = etroit ? Math.max(260, Math.min(560, window.innerWidth - 80)) : 560, H = etroit ? W : 400, n1 = etroit ? 9 : 24;
    var g = { l: 32, r: 8, t: 8, b: 36 }, X = function (v) { return g.l + (v - 0.4) / 5.2 * (W - g.l - g.r); }, Y = function (v) { return H - g.b - (v - 0.4) / 5.2 * (H - g.t - g.b); }, mx = X(3), my = Y(3);
    var court = function (t, n) { t = String(t || ''); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
    var s = '<rect class="gd-ax-fort" x="' + mx + '" y="' + g.t + '" width="' + (W - g.r - mx) + '" height="' + (my - g.t) + '"/><rect class="gd-ax-cadre" x="' + g.l + '" y="' + g.t + '" width="' + (W - g.l - g.r) + '" height="' + (H - g.t - g.b) + '"/>' +
      '<line class="gd-ax-milieu" x1="' + mx + '" x2="' + mx + '" y1="' + g.t + '" y2="' + (H - g.b) + '"/><line class="gd-ax-milieu" x1="' + g.l + '" x2="' + (W - g.r) + '" y1="' + my + '" y2="' + my + '"/>' +
      '<text class="gd-ax-zone gd-ax-zone--fort" text-anchor="end" x="' + (W - g.r - 10) + '" y="' + (g.t + 20) + '">Fort sur les deux</text><text class="gd-ax-zone" x="' + (g.l + 10) + '" y="' + (g.t + 20) + '">Fort : ' + esc(court(ny, n1)) + '</text>' +
      '<text class="gd-ax-zone" text-anchor="end" x="' + (W - g.r - 10) + '" y="' + (H - g.b - 10) + '">Fort : ' + esc(court(nx, n1)) + '</text><text class="gd-ax-zone" x="' + (g.l + 10) + '" y="' + (H - g.b - 10) + '">Faible sur les deux</text>' +
      '<text class="gd-ax-titre" text-anchor="middle" x="' + ((g.l + W - g.r) / 2) + '" y="' + (H - 12) + '">' + esc(court(nx, etroit ? 34 : 50)) + ' →</text><text class="gd-ax-titre" text-anchor="middle" transform="translate(16 ' + ((g.t + H - g.b) / 2) + ') rotate(-90)">' + esc(court(ny, etroit ? 30 : 40)) + ' →</text>';
    // Deux propositions au même endroit : la seconde est décalée d'un rien, pour que les deux numéros se lisent.
    var pris = [];
    pts.forEach(function (p) { var px = X(p.x), py = Y(p.y), k = 0; while (pris.some(function (q) { return Math.abs(q[0] - px) < 20 && Math.abs(q[1] - py) < 20; }) && k++ < 12) px += px > W - 60 ? -22 : 22; pris.push([px, py]); p.px = px; p.py = py; });
    s += pts.map(function (p) { return '<g><circle class="gd-ax-point' + (p.x >= 3 && p.y >= 3 ? ' gd-ax-point--fort' : '') + '" cx="' + p.px + '" cy="' + p.py + '" r="12"/><text class="gd-ax-n" text-anchor="middle" x="' + p.px + '" y="' + (p.py + 4) + '">' + p.n + '</text></g>'; }).join('');
    var nb = function (v) { return arrondi(v, 1).toLocaleString('fr-FR'); };
    return h + '<div class="gd-axes__vue"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(ny + ' et ' + nx + ' : ' + pluriel(pts.length, 'proposition') + '. Les notes sont dans la liste numérotée qui suit.') + '">' + s + '</svg>' +
      '<ol class="gd-axes__liste">' + pts.map(function (p) { return '<li><span class="gd-axes__n" aria-hidden="true">' + p.n + '</span><span><a href="#/c/' + c.id + '/p/' + p.r.p.id + '">' + esc(p.r.p.Titre) + '</a><br><span class="gd-meta">' + esc(nx) + ' ' + nb(p.x) + ' · ' + esc(ny) + ' ' + nb(p.y) + '</span></span></li>'; }).join('') + '</ol></div>' +
      '<p class="fr-text--xs gd-meta">Moyenne des notes, de 1 à 5. Les lignes coupent à 3.</p></section>';
  }

  // --- Dépôt ----------------------------------------------------------------

  function vueDeposer(c) {
    if (!depotOuvert(c)) return '<p>Le dépôt de propositions est fermé pour cette consultation.</p>';
    var cle = 'depot-' + c.id, b = brouillon(cle);
    if (!b.Type) b.Type = L.types[0];
    return '<form class="gd-form" data-form="depot" data-c="' + c.id + '">' +
      '<p class="fr-text--sm">Les champs marqués « obligatoire » doivent être remplis. Votre proposition est visible par toutes les personnes qui ont accès au document.</p>' +
      '<div class="gd-grille">' +
      champ('d-titre', 'Titre', b.Titre || '', { cle: cle, champ: 'Titre', requis: true, attrs: 'data-erreur="Indiquez un titre, par exemple « Un accueil commun le mercredi »."', large: true, aide: 'Une phrase courte qui donne envie de lire la suite.' }) +
      select('d-type', 'Type de proposition', b.Type, L.types, { cle: cle, champ: 'Type' }) +
      champ('d-auteur', 'Proposée par', b.Auteur || '', { cle: cle, champ: 'Auteur', aide: 'Votre nom ou celui de l\'équipe. Laissez vide pour utiliser votre nom de compte.' }) +
      champ('d-desc', 'Description', b.Description || '', { cle: cle, champ: 'Description', multiligne: true, lignes: 6, requis: true, attrs: 'data-erreur="Décrivez votre proposition en quelques phrases."', large: true, aide: 'Le constat, ce que vous proposez ou ce que vous avez réalisé, ce que cela change.' }) +
      champ('d-structure', 'Structure ou service', b.Structure || '', { cle: cle, champ: 'Structure' }) +
      champ('d-lien', 'Lien pour en savoir plus', b.Lien || '', { cle: cle, champ: 'Lien', type: 'url', aide: 'Adresse d\'un document, d\'une page ou d\'une vidéo. Facultatif.' }) +
      champsPersoDepot(b, cle) +
      '<div class="fr-upload-group gd-large"><label class="fr-label" for="d-image">Image ou photo<span class="fr-hint-text">Facultatif. PNG, JPEG, GIF ou WebP, 2 Mo au plus. N\'ajoutez pas de photo de personnes sans leur accord.</span></label>' +
      '<input class="fr-upload" type="file" id="d-image" accept="image/png,image/jpeg,image/gif,image/webp"></div>' +
      '</div><ul class="fr-btns-group fr-btns-group--inline-md"><li><button type="submit" class="fr-btn">Déposer la proposition</button></li></ul></form>';
  }

  // --- Résultats et suites --------------------------------------------------

  function vueResultats(c) {
    var props = propositionsDe(c.id);
    if (!props.length) return '<p>Aucune proposition pour l\'instant.</p>';
    if (!resultatsVisibles(c)) {
      return '<div class="fr-callout"><p class="fr-callout__text">Les résultats seront visibles ' + (c.Resultats === 'Après avoir voté' && !PUBLIC ? 'après votre vote.' : 'à la clôture de la consultation.') +
        '</p></div>' + vueSuites(c, props.map(function (p) { return { p: p }; }), false);
    }
    var res = resultats(c), max = res.reduce(function (m, r) { return Math.max(m, r.score); }, 0) || 1;
    var sansVote = props.filter(function (p) { return !soumise(p) || reunieA(p); }).map(function (p) { return { p: p }; });
    if (!res.length) return '<div class="fr-callout"><p class="fr-callout__text">Aucune proposition n\'est soumise au vote dans cette consultation.</p></div>' + vueSuites(c, sansVote, false);
    var n = participants(c.id), connus = data.Votants.length;
    window.ExportLab.definir('resultats', {
      csv: function () { return exporterResultats(c, res, sansVote); },
      imprimer: function () { window.print(); },
      copier: function () { return window.ExportLab.copier(texteResultats(c)); }
    });
    var h = '<div class="gd-resultats-tete">' + window.ExportLab.bouton('resultats', { csv: true, imprimer: true, copier: 'Copier le résumé' }) + '</div>' + window.NavLab.chiffres([
        { n: n, lib: 'participant' + (n > 1 ? 's' : ''), detail: connus >= n && connus ? 'sur ' + connus + ' personnes venues' : '' },
        { n: res.length, lib: 'proposition' + (res.length > 1 ? 's' : '') + (sansVote.length ? ' soumise' + (res.length > 1 ? 's' : '') + ' au vote' : '') },
        { n: votesDe(c.id).length, lib: c.Mode === 'Notation' ? 'notes' : 'votes' }]) +
      '<h2 class="fr-h5">Classement</h2><ol class="gd-classement">' + res.map(function (r, i) {
        var part = Math.round(r.score / max * 100);
        return '<li class="gd-classement__ligne"><span class="gd-classement__rang">' + (i + 1) + '</span><div class="gd-classement__corps">' +
          '<p class="gd-classement__titre"><a href="#/c/' + c.id + '/p/' + r.p.id + '">' + esc(r.p.Titre) + '</a> ' + badgeStatut(r.p.Statut) + '</p>' +
          '<div class="gd-barre" aria-hidden="true"><span style="width:' + part + '%"></span></div>' +
          '<p class="gd-meta">' + esc(scoreTexte(c, r)) + ' · ' + pluriel(r.votants, 'participant') +
          (c.Mode === 'Notation' && r.details.length > 1 ? ' · ' + r.details.map(function (d) { return esc(d.nom) + ' ' + (d.moyenne === null ? '–' : arrondi(d.moyenne, 1).toLocaleString('fr-FR')); }).join(', ') : '') + (reuniesDe(r.p).length ? ' · réunit ' + pluriel(reuniesDe(r.p).length, 'proposition proche', 'propositions proches') : '') + '</p></div></li>';
      }).join('') + '</ol>';
    if (c.Mode === 'Notation') h += blocDeuxAxes(c, res);
    return h + vueSuites(c, res.concat(sansVote), true);
  }
  // Export du classement : aucun nom de votant, seulement les totaux déjà affichés.
  function exporterResultats(c, res, sansVote) {
    var th = themesDe(c.id).length > 0, t = function (p) { return th ? [p.Theme || ''] : []; };
    return window.ExportLab.csv(c.Titre || 'resultats', [['Rang', 'Proposition', 'Résultat', 'Participants', 'État', 'Suite donnée'].concat(th ? ['Thème'] : [])].concat(res.map(function (r, i) {
      return [i + 1, r.p.Titre || '', scoreTexte(c, r), r.votants, r.p.Statut || '', r.p.Suite || ''].concat(t(r.p));
    }), sansVote.map(function (r) { return ['', r.p.Titre || '', reunieA(r.p) ? 'Réunie avec « ' + reunieA(r.p).Titre + ' »' : 'Non soumise au vote', '', r.p.Statut || '', r.p.Suite || ''].concat(t(r.p)); })));
  }
  function texteResultats(c) {
    var res = resultats(c);
    return [c.Titre, c.Question || '', 'Participants : ' + participants(c.id), ''].concat(res.map(function (r, i) {
      return (i + 1) + '. ' + r.p.Titre + ' – ' + scoreTexte(c, r) + (r.p.Statut && r.p.Statut !== L.statuts[0] ? ' – ' + r.p.Statut : '') + (r.p.Suite ? '\n   Suite : ' + r.p.Suite : '');
    })).join('\n');
  }
  // Passerelle vers grist-projet : une proposition retenue (ou en cours) devient un projet de la banque des projets.
  // Le projet garde un lien vers la proposition (colonne Projets.Proposition, ajoutée au premier lancement).
  // Sans grist-projet dans le document, rien n'apparaît.
  function passerelleProjet() { return !DEMO && !PUBLIC && !!colonne('Projets', 'Titre'); }
  function projetDe(p) {
    if (!colonne('Projets', 'Proposition')) return null;
    return (data.Projets || []).filter(function (x) { return num(x.Proposition) === p.id; })[0] || null;
  }
  function boutonProjet(p) {
    if (!passerelleProjet()) return '';
    var pr = projetDe(p);
    if (pr) return '<p class="fr-text--sm fr-mb-0"><span class="fr-badge fr-badge--sm fr-badge--info fr-badge--no-icon">Projet lancé : ' + esc(pr.Titre) + '</span></p>';
    if (L.statuts.indexOf(p.Statut) < 2 || L.statuts.indexOf(p.Statut) > 3) return '';
    return '<button type="button" class="fr-btn fr-btn--sm fr-btn--tertiary fr-icon-arrow-right-line fr-btn--icon-left" data-lancer-projet="' + p.id + '">Lancer un projet</button>';
  }
  function choixDe(t, c) {
    var x = colonne(t, c);
    try { return (JSON.parse((x && x.widgetOptions) || '{}').choices) || []; } catch (e) { return []; }
  }
  function lancerProjet(pid) {
    var p = idx.Propositions[pid];
    if (!p || projetDe(p)) return;
    var champs = { Titre: String(p.Titre || '').trim() };
    if (colonne('Projets', 'Resume')) champs.Resume = String(p.Description || '').trim();
    var origine = choixDe('Projets', 'Origine').filter(function (o) { return /consultation|id[ée]e|participati/i.test(o); })[0];
    if (origine) champs.Origine = origine;
    var avant = colonne('Projets', 'Proposition') ? Promise.resolve() :
      grist.docApi.applyUserActions([['AddColumn', 'Projets', 'Proposition', { type: 'Ref:Propositions', label: 'Proposition' }]]).then(afficherTitreProposition);
    avant.then(function () {
      champs.Proposition = pid;
      return executer([['AddRecord', 'Projets', null, champs]], 'Projet « ' + champs.Titre + ' » créé dans la banque des projets. Complétez-le dans le suivi de projets (porteurs, phase, plan d\'action).');
    }).catch(function (err) {
      etat.alerte = { type: 'error', texte: 'Création du projet refusée par Grist. Vérifiez vos droits sur la table Projets. (' + ((err && err.message) || err) + ')' };
      rendre();
    });
  }
  // La colonne Projets.Proposition affiche le titre de la proposition plutôt que son numéro.
  function afficherTitreProposition() {
    return Promise.all([grist.docApi.fetchTable('_grist_Tables'), grist.docApi.fetchTable('_grist_Tables_column')]).then(function (m) {
      meta.tables = lignesDepuisColonnes(m[0]); meta.colonnes = lignesDepuisColonnes(m[1]);
      var c = colonne('Projets', 'Proposition'), v = colonne('Propositions', 'Titre');
      return c && v ? grist.docApi.applyUserActions([['ModifyColumn', 'Projets', 'Proposition', { visibleCol: v.id }], ['SetDisplayFormula', 'Projets', null, c.id, '$Proposition.Titre']]) : null;
    }).catch(function () { return null; });
  }
  function vueSuites(c, liste, visibles) {
    if (lectureSeule) return '';
    return '<section class="gd-ecran"><h2 class="fr-h5 fr-mt-4w">Suites données</h2><p class="fr-text--sm">Indiquez ce qu\'il advient de chaque proposition : l\'équipe le voit sur la proposition. ' +
      (visibles ? '' : 'Les propositions sont présentées dans l\'ordre de dépôt.') + '</p>' +
      liste.map(function (r) {
        var p = r.p, cle = 'suite-' + p.id, b = brouillon(cle);
        return '<form class="gd-suite-ligne" data-form="suite" data-p="' + p.id + '"><p class="gd-suite-ligne__titre"><strong>' + esc(p.Titre) + '</strong></p><div class="gd-suite-ligne__champs">' +
          select('s-statut-' + p.id, 'Suite', b.Statut !== undefined ? b.Statut : (p.Statut || L.statuts[0]), L.statuts, { cle: cle, champ: 'Statut' }) +
          champ('s-texte-' + p.id, 'Explication pour l\'équipe', b.Suite !== undefined ? b.Suite : (p.Suite || ''), { cle: cle, champ: 'Suite', multiligne: true, lignes: 2 }) +
          '<button type="submit" class="fr-btn fr-btn--sm fr-btn--secondary">Enregistrer<span class="fr-sr-only"> la suite de ' + esc(p.Titre) + '</span></button></div>' + boutonProjet(p) + '</form>';
      }).join('') + '</section>';
  }

  // --- Création et gestion d'une consultation -------------------------------

  // Propositions soumises au vote : une case par proposition (colonne Sans_vote de la table Propositions).
  function vueSoumises(c) {
    var props = propositionsDe(c.id, true);
    if (!props.length) return '';
    var h = '<section class="fr-mt-6w"><h2 class="fr-h5" id="gd-soumises">Propositions soumises au vote</h2>';
    if (!DEMO && !colonne('Propositions', 'Sans_vote')) {
      return h + '<p class="fr-text--sm">Pour choisir, proposition par proposition, ce qui est soumis au vote (le reste reste visible, sans vote), le widget ajoute la colonne <code>Sans_vote</code> à la table Propositions.</p>' +
        '<button type="button" class="fr-btn fr-btn--sm fr-btn--secondary" data-action="completer-colonnes">Ajouter la colonne</button></section>';
    }
    h += '<p class="fr-text--sm">Décochée, une proposition reste visible avec sa fiche et sa suite, mais sans vote : elle n\'entre ni dans le classement ni dans les points.</p><div class="gd-soumises">' +
      props.map(function (p) {
        var i = 'sv-' + p.id;
        return '<div class="fr-checkbox-group fr-checkbox-group--sm"><input type="checkbox" id="' + i + '" data-soumise="' + p.id + '"' + (soumise(p) ? ' checked' : '') + '><label class="fr-label" for="' + i + '">' + esc(p.Titre || 'Sans titre') + (masquee(p) ? ' <span class="gd-meta">(masquée)</span>' : '') + '</label></div>';
      }).join('') + '</div></section>';
    return h;
  }

  // Modération : les propositions envoyées par le formulaire public attendent dans la table Propositions_publiques.
  // « Rendre visible » les copie dans Propositions ; « Écarter » les met de côté. Rien n'est publié sans une personne qui gère.
  function propositionDepuisDepot(d) {
    var ch = { Consultation: num(d.Consultation), Titre: d.Titre || '', Description: d.Description || '', Type: d.Type || L.types[0], Auteur: d.Auteur || '', Structure: d.Structure || '', Lien: d.Lien || '', Statut: L.statuts[0], Deposee_par: d.Auteur || 'Formulaire public' };
    champsPerso().forEach(function (c) { var v = d[c.id]; if (v !== undefined && v !== null && v !== '') ch[c.id] = v; });
    return ch;
  }
  // Une seule liste : les dépôts qui attendent une relecture, puis les propositions déjà visibles ou masquées.
  function vueModeration(c) {
    var h = '<section class="fr-mt-6w"><h2 class="fr-h5" id="gd-moderation">Propositions : modérer et masquer</h2>';
    var depots = DEMO ? (data.Propositions_publiques || []).length > 0 : tableExiste(TABLE_DEPOTS);
    var att = depots ? aModerer(c.id) : [], props = propositionsDe(c.id, true), masquable = DEMO || !!colonne('Propositions', 'Masquee');
    if (depots) h += '<p class="fr-text--sm">Une proposition envoyée par le formulaire public attend ici : les participants ne la voient pas tant que vous ne l\'avez pas rendue visible. Les dépôts faits dans ce widget sont visibles tout de suite.</p>';
    else if (!DEMO) h += '<p class="fr-text--sm">Les propositions envoyées par un formulaire public arriveront ici, relues avant d\'être publiées. Ce formulaire se crée en un clic dans Réglages › Votes et dépôts (« Dépôt de propositions sans compte Grist »).</p>';
    if (masquable && props.length) h += '<p class="fr-text--sm">Une proposition masquée disparaît des pages, avec ses votes. Rien n\'est supprimé : vous pouvez l\'afficher de nouveau.</p>';
    if (depots) h += '<p><strong>' + (att.length ? pluriel(att.length, 'proposition') + ' à modérer' : 'Aucune proposition à modérer.') + '</strong></p>';
    function ligne(etatBadge, titre, detail, boutons) {
      return '<li class="gd-moderer__ligne"><div>' + titre + detail + '</div><p class="gd-moderer__etat">' + etatBadge + '</p><ul class="gd-moderer__gestes">' + boutons + '</ul></li>';
    }
    var l = att.map(function (d) {
      var t = '<span class="fr-sr-only"> : ' + esc(d.Titre || '') + '</span>';
      return ligne(badge('À modérer', 'warning'), '<strong>' + esc(d.Titre || 'Sans titre') + '</strong>' + (d.Auteur ? ' <span class="gd-meta">· ' + esc(d.Auteur) + '</span>' : ''),
        d.Description ? '<p class="fr-text--sm fr-mb-0">' + esc(String(d.Description).slice(0, 240)) + (String(d.Description).length > 240 ? '…' : '') + '</p>' : '',
        '<li><button type="button" class="fr-btn fr-btn--sm fr-btn--secondary" data-valider="' + d.id + '">Rendre visible' + t + '</button></li><li><button type="button" class="fr-btn fr-btn--sm fr-btn--tertiary" data-rejeter="' + d.id + '">Écarter' + t + '</button></li>');
    }).concat(masquable ? props.map(function (p) {
      var t = '<span class="fr-sr-only"> : ' + esc(p.Titre || '') + '</span>';
      return ligne(masquee(p) ? badge('Masquée') : badge('Visible', 'success'), esc(p.Titre || 'Sans titre'), '',
        '<li><button type="button" class="fr-btn fr-btn--sm fr-btn--tertiary" id="masquer-' + p.id + '" data-masquer="' + p.id + '" data-valeur="' + (masquee(p) ? 'non' : 'oui') + '">' + (masquee(p) ? 'Afficher' : 'Masquer') + t + '</button></li>');
    }) : []);
    return h + (l.length ? '<ul class="gd-moderer">' + l.join('') + '</ul>' : '') + '</section>';
  }
  // Visibilité sur la page publique. Filtre d'affichage seulement.
  function vuePublication(c) {
    var h = '<section class="fr-mt-6w"><h2 class="fr-h5" id="gd-publication">Page publique</h2>';
    if (!DEMO && !colonne('Consultations', 'Publique')) {
      return h + '<p class="fr-text--sm">Pour choisir, consultation par consultation, ce que montre la page publique, le widget ajoute la colonne <code>Publique</code> à la table Consultations. Sans elle, toutes les consultations sont montrées.</p>' +
        '<button type="button" class="fr-btn fr-btn--sm fr-btn--secondary" data-action="ajouter-colonne" data-col="Consultations.Publique">Ajouter la colonne</button></section>';
    }
    if (DEMO && c.Publique === undefined) return '';
    return h + '<div class="fr-checkbox-group fr-checkbox-group--sm"><input type="checkbox" id="pub-' + c.id + '" data-publique="' + c.id + '"' + (c.Publique !== false ? ' checked' : '') + '><label class="fr-label" for="pub-' + c.id + '">Afficher cette consultation sur la page publique</label></div>' +
      '<p class="fr-text--sm fr-mt-1w">Décochée, la page publique ne la montre pas. Attention : ce n\'est qu\'un filtre d\'affichage. Le partage public d\'un document Grist expose toutes ses tables à qui connaît l\'adresse ; seules les règles d\'accès de Grist protègent vraiment les données.</p></section>';
  }
  // Avant d'inviter les participants : ce qui est prêt et ce qui reste à faire. Rien ne se règle ici ; chaque lien conduit
  // au réglage, à sa place habituelle.
  var aclDemandee = false;
  function controleConsultation(c) {
    var l = [], mod = aModerer(c.id).length, vote = c.Phase !== 'Dépôt seulement' && c.Phase !== 'Close';
    function point(ok, texteP, lien, geste) { l.push({ ok: ok, texte: texteP, lien: lien, geste: geste }); }
    var redigee = texte(c.Question) && texte(c.Description);
    point(!!redigee, redigee ? 'Question et présentation rédigées' : !texte(c.Question) ? 'Question à rédiger' : 'Présentation à rédiger', 'Rédiger', 'data-aller="' + (texte(c.Question) ? 'g-desc' : 'g-question') + '"');
    if (c.Echeance) point(!echue(c), echue(c) ? 'Date de clôture passée depuis le ' + dateTexte(c.Echeance) : 'Date de clôture : ' + new Date(c.Echeance * 1000).toLocaleDateString('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }), 'Changer la date', 'data-aller="g-echeance"');
    else point(null, 'Pas de date de clôture : dépôt et vote restent ouverts', 'Choisir une date', 'data-aller="g-echeance"');
    if (c.Mode === 'Notation' && !criteresDe(c.id).length) point(null, 'Aucun critère : chaque personne donnera une note globale', 'Ajouter des critères', 'data-aller="cr-nom"');
    if (vote && !depotOuvert(c) && !propositionsDe(c.id).filter(soumise).length) point(false, 'Aucune proposition soumise au vote', 'Voir les propositions', 'data-aller="gd-soumises"');
    if (DEMO) point(true, 'Règles d\'accès installées');
    else if (window.DonneesLab && DonneesLab.aInstaller) {
      if (!aclDonnees && !aclDemandee) { aclDemandee = true; DonneesLab.lire().then(function (a) { aclDonnees = a; rendreSiLibre(); }); }
      if (aclDonnees && !aclDonnees.illisible) { var n = DonneesLab.aInstaller(aclDonnees, meta, reglesAcces(), []).length; point(!n, n ? 'Règles d\'accès à installer' : 'Règles d\'accès installées', 'Ouvrir Réglages › Données', 'data-reglage-onglet="donnees"'); }
    }
    point(!mod, mod ? pluriel(mod, 'proposition') + ' à modérer' : 'Aucune proposition à modérer', 'Modérer', 'data-aller="gd-moderation"');
    if (argumentsARelire(c.id).length) point(false, pluriel(argumentsARelire(c.id).length, 'argument') + ' à relire', 'Relire', 'data-aller="gd-arguments"');
    var lien = reglages.publication && reglages.publication.lienDoc;
    if (c.Publique === false) point(null, 'Consultation absente de la page publique', 'Voir la publication', 'data-aller="gd-publication"');
    else point(lien ? true : null, lien ? 'Page publique diffusée' : 'Page publique non diffusée', 'Voir la publication', lien || !configLab ? 'data-aller="gd-publication"' : 'data-reglage-onglet="publication"');
    var prets = l.filter(function (x) { return x.ok; }).length;
    return '<section class="gd-controle" aria-labelledby="gd-controle-t"><h2 class="fr-h6" id="gd-controle-t">Avant d\'inviter les participants : ' + prets + ' point' + (prets > 1 ? 's' : '') + ' sur ' + l.length + ' prêt' + (prets > 1 ? 's' : '') + '</h2><ul>' + l.map(function (x) {
      return '<li>' + (x.ok ? badge('Prêt', 'success') : x.ok === false ? badge('À faire', 'warning') : badge('Facultatif')) + '<span>' + esc(x.texte) + '</span>' + (!x.ok && x.lien ? '<button type="button" class="fr-link fr-link--sm" ' + x.geste + '>' + esc(x.lien) + '</button>' : '') + '</li>';
    }).join('') + '</ul></section>';
  }
  function vueGerer(c) {
    var cle = 'gerer-' + (c ? c.id : 'n'), b = brouillon(cle);
    function v(k, d) { return b[k] !== undefined ? b[k] : (c && c[k] !== undefined && c[k] !== null ? c[k] : d); }
    var h = c ? '' : filAriane([['Consultations', '#/'], ['Nouvelle consultation', '']]) + '<h1 class="fr-h3">Nouvelle consultation</h1>' + blocAlerte();
    var mode = v('Mode', MODES[0]);
    if (c && !lectureSeule) h += controleConsultation(c);
    h += '<form class="gd-form" data-form="gerer" data-c="' + (c ? c.id : '') + '"><div class="gd-grille">' +
      champ('g-titre', 'Titre', v('Titre', ''), { cle: cle, champ: 'Titre', requis: true, large: true, aide: 'Par exemple : Boîte à idées de l\'équipe, Nos réussites de l\'année, Priorités du semestre.' }) +
      champ('g-question', 'Question posée', v('Question', ''), { cle: cle, champ: 'Question', large: true, aide: 'Elle apparaît sous le titre.' }) +
      champ('g-desc', 'Présentation', v('Description', ''), { cle: cle, champ: 'Description', multiligne: true, lignes: 3, large: true, aide: 'Contexte, règles du jeu, ce qui sera fait des résultats.' }) +
      select('g-mode', 'Mode de vote', mode, MODES, { cle: cle, champ: 'Mode', aide: 'Soutien : boîte à idées, coups de cœur. Points ou choix unique : prioriser. Notation : comparer selon des critères.' }) +
      select('g-phase', 'Étape', v('Phase', PHASES[0]), PHASES, { cle: cle, champ: 'Phase', libelles: LIBELLE_PHASE, aide: 'Appel à contributions : on recueille des propositions, sans vote. Appel à avis : on vote sur les propositions existantes, sans nouveau dépôt. Contributions et avis : les deux à la fois.' }) +
      champ('g-echeance', 'Clôture automatique le', dateVersSaisie(v('Echeance', null)), { cle: cle, champ: 'Echeance', type: 'date', aide: 'Facultatif. Après cette date, dépôt et vote sont fermés.' }) +
      select('g-resultats', 'Résultats visibles', v('Resultats', VISIBILITES[0]), VISIBILITES, { cle: cle, champ: 'Resultats', aide: 'Les cacher jusqu\'à la clôture évite que les premiers votes influencent les suivants.' }) +
      (mode === 'Vote par points' ? champ('g-points', 'Points par personne', v('Points', 5), { cle: cle, champ: 'Points', type: 'number', attrs: 'min="1"' }) +
        champ('g-max', 'Points au plus par proposition', v('Max_par_proposition', 3), { cle: cle, champ: 'Max_par_proposition', type: 'number', attrs: 'min="1"' }) : '') +
      '</div><ul class="fr-btns-group fr-btns-group--inline-md"><li><button type="submit" class="fr-btn">' + (c ? 'Enregistrer' : 'Créer la consultation') + '</button></li></ul></form>';
    if (c && (mode === 'Notation')) h += vueCriteres(c);
    if (c) h += vueModeration(c) + vueReglageArguments(c) + vueSoumises(c) + vuePublication(c);
    if (c) {
      h += '<section class="fr-mt-6w"><h2 class="fr-h5">Supprimer la consultation</h2>';
      h += etat.suppression === 'c' + c.id ?
        '<div class="fr-alert fr-alert--warning"><p>La consultation, ses ' + propositionsDe(c.id, true).length + ' propositions et tous les votes seront supprimés. Cette action ne peut pas être annulée depuis le widget (utilisez l\'historique de Grist au besoin).</p>' +
          '<ul class="fr-btns-group fr-btns-group--inline-sm fr-mt-2w"><li><button type="button" class="fr-btn fr-btn--sm" data-confirmer-suppression="' + c.id + '">Supprimer définitivement</button></li>' +
          '<li><button type="button" class="fr-btn fr-btn--sm fr-btn--secondary" data-action="annuler-suppression">Annuler</button></li></ul></div>' :
        '<button type="button" class="fr-btn fr-btn--sm fr-btn--tertiary fr-icon-delete-line fr-btn--icon-left" data-demander-suppression="' + c.id + '">Supprimer cette consultation</button>';
      h += '</section>';
    }
    return h;
  }
  function vueCriteres(c) {
    var crits = criteresDe(c.id), cle = 'critere-' + c.id, b = brouillon(cle);
    return '<section class="fr-mt-6w"><h2 class="fr-h5">Critères de notation</h2><p class="fr-text--sm">Chaque proposition est notée de 1 à 5 sur chaque critère. Le poids donne plus ou moins d\'importance à un critère dans le classement.</p>' +
      (crits.length ? '<div class="fr-table fr-table--sm"><div class="fr-table__wrapper"><div class="fr-table__container"><div class="fr-table__content"><table><caption class="fr-sr-only">Critères</caption><thead><tr><th>Critère</th><th>Précision</th><th>Poids</th><th><span class="fr-sr-only">Actions</span></th></tr></thead><tbody>' +
        crits.map(function (cr) {
          return '<tr><td>' + esc(cr.Nom) + '</td><td>' + esc(cr.Description || '') + '</td><td><input class="fr-input gd-poids" type="number" min="0" step="0.5" value="' + esc(cr.Poids === null || cr.Poids === undefined ? 1 : cr.Poids) + '" data-poids="' + cr.id + '" aria-label="Poids de ' + esc(cr.Nom) + '"></td>' +
            '<td><button type="button" class="fr-btn fr-btn--sm fr-btn--tertiary-no-outline fr-icon-delete-line" title="Supprimer le critère ' + esc(cr.Nom) + '" data-supprimer-critere="' + cr.id + '">Supprimer</button></td></tr>';
        }).join('') + '</tbody></table></div></div></div></div>' : '<p>Aucun critère : chaque personne donnera une note globale.</p>') +
      '<form class="gd-ajout" data-form="critere" data-c="' + c.id + '">' + champ('cr-nom', 'Nouveau critère', b.Nom || '', { cle: cle, champ: 'Nom', attrs: 'required' }) +
      champ('cr-desc', 'Précision', b.Description || '', { cle: cle, champ: 'Description' }) +
      champ('cr-poids', 'Poids', b.Poids || 1, { cle: cle, champ: 'Poids', type: 'number', attrs: 'min="0" step="0.5"' }) +
      '<button type="submit" class="fr-btn fr-btn--secondary">Ajouter</button></form></section>';
  }

  // --- Réglages -------------------------------------------------------------

  var brouillonReglages = null;
  var LISTES_REGLABLES = [
    ['types', 'Types de propositions', 'Propositions', 'Type', 'Le premier type est proposé par défaut au dépôt.'],
    ['statuts', 'Suites possibles', 'Propositions', 'Statut', 'La première valeur est celle des propositions nouvelles.']
  ];
  function reglagesPropres() {
    var b = brouillonReglages;
    return '<div class="cl-panneau"><p class="fr-text--sm">Réservé aux propriétaires du document. Les réglages sont enregistrés dans la description de la colonne <code>' + (meta.nomColConfig || NOM_COLONNE_CONFIG) + '</code> de la table Consultations.</p>' +
      '<p class="fr-text--sm">Le sous-onglet Propositions règle les listes de valeurs et les champs du dépôt ; Votes et dépôts règle la manière de voter.</p>' +
      '<h2 class="fr-h5 fr-mt-3w">Document de démonstration</h2>' +
      '<div class="fr-checkbox-group"><input type="checkbox" id="rg-demo"' + (b.demonstration ? ' checked' : '') + '>' +
      '<label class="fr-label" for="rg-demo">Ce document sert de démonstration<span class="fr-hint-text">Personne n\'est inscrit dans Votants et les votes et dépôts portent une identité fictive (' + AUTEUR_DEMO + '). À cocher pour un document montré à d\'autres, jamais pour une vraie consultation : tous les votes compteraient pour une seule personne.</span></label></div>' +
      '</div>';
  }

  function reglagesPropositions() {
    var b = brouillonReglages; b.listes = b.listes || {};
    var h = '<div class="cl-panneau">' +
      '<h2 class="fr-h5">Listes de valeurs</h2><p class="fr-text--sm">Une valeur par ligne. Les choix des colonnes Grist sont mis à jour à l\'enregistrement.</p>';
    LISTES_REGLABLES.forEach(function (l) {
      h += '<div class="fr-input-group"><label class="fr-label" for="rg-' + l[0] + '">' + esc(l[1]) + '<span class="fr-hint-text">Colonne ' + l[2] + '.' + l[3] + '. ' + esc(l[4]) + '</span></label>' +
        '<textarea class="fr-input" rows="5" id="rg-' + l[0] + '">' + esc((b.listes[l[0]] && b.listes[l[0]].length ? b.listes[l[0]] : DEFAUTS[l[0]]).join('\n')) + '</textarea></div>';
    });
    return h + blocChampsPerso() + '</div>';
  }
  // --- Vote public contrôlé : codes personnels -------------------------------

  // Identité du votant (colonne Bulletin), calculée par Grist. Le résultat est une clé de texte, jamais une adresse :
  // « u:12 » (compte Grist, numéro du premier vote de ce compte), « c:12 » (code individuel, numéro de la ligne du code),
  // « m:45 » (courriel déclaré, numéro du premier envoi avec cette adresse), « o:45 » ou « p:45 » (chaque envoi est un votant :
  // ouvert ou code commun). Vide : vote non reconnu, il est ignoré.
  function formuleBulletin(table) {
    var envoi = table === 'Votes' ? 'o' : 'p';
    var l = [];
    if (table === 'Votes') {
      // Table Votes : votes faits dans Grist, protégés par les règles d'accès. Le compte est l'identité.
      l.push("v = ($Votant or '').strip().lower()",
        "if v and not v.startswith('anon@'):",
        "  return 'u:%d' % min(r.id for r in Votes.lookupRecords(Votant=$Votant))",
        "# Sans compte : votes déposés par un formulaire branché sur Votes (avant la table Votes_publics).");
    }
    l.push("niv = $Consultation.Identification or 'Code individuel'",
      "code = ($Code or '').strip().upper().replace('-', '').replace(' ', '')",
      "mail = ($Courriel or '').strip().lower()",
      "if niv == 'Ouvert':",
      "  return '" + envoi + ":%d' % $id",
      "if niv == 'Courriel déclaré':",
      "  ok = '@' in mail and '.' in mail.split('@')[-1] and ' ' not in mail",
      "  if not ok:",
      "    return ''",
      "  memes = [r.id for r in " + table + ".lookupRecords(Consultation=$Consultation) if (r.Courriel or '').strip().lower() == mail]",
      "  return 'm:%d' % min(memes + [$id])",
      "if niv == 'Code commun':",
      "  c = Codes_vote.lookupOne(Code=code, Consultation=$Consultation, Destinataire='Code commun') if code else None",
      "  return ('" + envoi + ":%d' % $id) if c else ''",
      "if niv == 'Compte Grist':",
      "  return ''",
      "c = Codes_vote.lookupOne(Code=code, Consultation=$Consultation) if code else None",
      "return ('c:%d' % c.id) if c and c.Destinataire != 'Code commun' else ''");
    return l.join('\n');
  }
  var FORMULE_BULLETIN = formuleBulletin('Votes');
  var FORMULE_BULLETIN_PUBLIC = formuleBulletin(TABLE_PUBLICS);
  // Un code est utilisé dès qu'un vote reconnu le porte, dans Votes (anciens formulaires) ou dans Votes_publics.
  var FORMULE_UTILISE = "len(Votes.lookupRecords(Bulletin='c:%d' % $id)) + len(" + TABLE_PUBLICS + ".lookupRecords(Bulletin='c:%d' % $id)) > 0";
  function formuleValide(table) {
    var l = [
      "if not $Bulletin or not $Proposition:",
      "  return False",
      "# La proposition (et le critère) doivent appartenir à la consultation du vote.",
      "if $Proposition.Consultation != $Consultation or ($Critere and $Critere.Consultation != $Consultation):",
      "  return False",
      "# Une proposition marquée « Sans_vote » ne reçoit aucun vote.",
      "if $Proposition.Sans_vote:",
      "  return False"];
    if (table !== 'Votes') {
      l.push("# Vote public : reçu avant la fin du jour d'échéance, et avant le gel des votes (noté à la clôture).",
        "if not $Envoye_le:",
        "  return False",
        "if $Consultation.Echeance and $Envoye_le.date() > $Consultation.Echeance:",
        "  return False",
        "if $Consultation.Cloture_vote and $id > $Consultation.Cloture_vote:",
        "  return False");
    }
    l.push("tous = sorted(" + table + ".lookupRecords(Bulletin=$Bulletin, Consultation=$Consultation), key=lambda r: r.id)",
      "premiers = {}",
      "for r in tous:",
      "  cle = (r.Proposition.id, r.Critere.id)",
      "  if cle not in premiers:",
      "    premiers[cle] = r",
      "if premiers[($Proposition.id, $Critere.id)].id != $id:",
      "  return False",
      "mode = $Consultation.Mode",
      "if mode == 'Choix unique':",
      "  return tous[0].id == $id and $Valeur == 1",
      "if mode == 'Vote par points':",
      "  budget = $Consultation.Points if $Consultation.Points > 0 else 5",
      "  maxp = $Consultation.Max_par_proposition if $Consultation.Max_par_proposition > 0 else budget",
      "  if $Valeur < 0 or $Valeur > maxp:",
      "    return False",
      "  return sum(r.Valeur for r in premiers.values() if r.id <= $id) <= budget",
      "if mode == 'Notation':",
      "  return 0 <= $Valeur <= 5",
      "return $Valeur == 1");
    return l.join('\n');
  }
  var FORMULE_VALIDE = formuleValide('Votes');
  var FORMULE_VALIDE_PUBLIC = formuleValide(TABLE_PUBLICS);
  // Résultats retenus jusqu'à la clôture : vrai tant que la consultation n'est pas close et que ses résultats ne sont pas « Toujours »
  // visibles. Calculé dans Consultations, repris dans les tables de votes : une règle d'accès ne lit que les colonnes de sa table.
  var FORMULE_MASQUES = [
    "if $Phase == 'Close' or ($Echeance and $Echeance < TODAY()):",
    "  return False",
    "return $Resultats in ('Après avoir voté', 'À la clôture')"].join('\n');
  var FORMULE_MASQUES_VOTE = "bool($Consultation and $Consultation.Resultats_masques)";
  var COLONNES_MASQUES = [['Consultations', FORMULE_MASQUES], ['Votes', FORMULE_MASQUES_VOTE], [TABLE_PUBLICS, FORMULE_MASQUES_VOTE]];
  var ALPHABET_CODES = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  function nouveauCode(deja) {
    var limite = 256 - (256 % ALPHABET_CODES.length);
    for (;;) {
      var a = new Uint8Array(24), c = '';
      (window.crypto || window.msCrypto).getRandomValues(a);
      for (var i = 0; i < a.length && c.length < 8; i++) if (a[i] < limite) c += ALPHABET_CODES.charAt(a[i] % ALPHABET_CODES.length);
      if (c.length === 8 && !deja[c]) { deja[c] = 1; return c; }
    }
  }
  function codeAffiche(c) { return String(c || '').replace(/^(.{4})(.+)$/, '$1-$2'); }
  var vc = { consultation: 0, message: null, zone: null, etapeLien: false };
  // Lien de vote personnel : le lien du formulaire, avec le code déjà rempli (paramètre pre_Code, lu par grist-questionnaire).
  function lienPersonnel(c, code) {
    var base = lienVoteProposition(c);
    if (!base || !code) return '';
    try { var x = new URL(base); x.searchParams.set('pre_Code', code); return x.href; } catch (e) { return ''; }
  }
  function codesDe(cid) { return (data.Codes_vote || []).filter(function (x) { return num(x.Consultation) === cid && x.Destinataire !== CODE_COMMUN; }); }
  function codeCommunDe(cid) { return (data.Codes_vote || []).filter(function (x) { return num(x.Consultation) === cid && x.Destinataire === CODE_COMMUN; })[0] || null; }
  // Le contrôle est-il installé, et à jour (formule d'identité, colonnes Courriel et Identification) ?
  function nommerDepots() {
    var aPart = !!colonne(DEPOTS_AUTRE, 'Consultation') || (tableExiste(DEPOTS_NOM) && !colonne(DEPOTS_NOM, 'Consultation') && !!colonne(DEPOTS_NOM, 'Reunion'));
    TABLE_DEPOTS = aPart ? DEPOTS_AUTRE : DEPOTS_NOM;
  }
  function tableExiste(t) { return meta.tables.some(function (x) { return x.tableId === t; }); }
  function controleInstalle() { return !!(colonne('Votes', 'Valide') && tableExiste(TABLE_CODES)); }
  function controleAJour() {
    var bu = colonne('Votes', 'Bulletin'), bp = colonne(TABLE_PUBLICS, 'Bulletin'), ut = colonne(TABLE_CODES, 'Utilise');
    return !!(controleInstalle() && colonne('Votes', 'Courriel') && colonne('Consultations', 'Identification') && bu && bu.type === 'Text' && bu.formula === FORMULE_BULLETIN &&
      bp && bp.formula === FORMULE_BULLETIN_PUBLIC && (colonne(TABLE_PUBLICS, 'Proposition') || {}).visibleCol && ut && ut.formula === FORMULE_UTILISE && colonne('Consultations', 'Cloture_vote') &&
      (colonne('Votes', 'Valide') || {}).formula === FORMULE_VALIDE && (colonne(TABLE_PUBLICS, 'Valide') || {}).formula === FORMULE_VALIDE_PUBLIC &&
      COLONNES_MASQUES.every(function (m) { return (colonne(m[0], 'Resultats_masques') || {}).formula === m[1]; }));
  }
  // Un formulaire Grist publié sur la table Votes permet d'y écrire toutes les colonnes, y compris Votant : à signaler.
  function formulairePublieSurVotes() {
    var t = meta.tables.filter(function (x) { return x.tableId === 'Votes'; })[0];
    if (!t || !meta.sections) return false;
    return meta.sections.some(function (sec) {
      if (sec.tableRef !== t.id || sec.parentKey !== 'form') return false;
      try { var o = JSON.parse(sec.shareOptions || '{}'); return !!(o.publish && o.form); } catch (e) { return false; }
    });
  }
  // Un formulaire Grist publié sur Votes_publics existe-t-il ?
  function formulaireVotePublie() {
    var t = meta.tables.filter(function (x) { return x.tableId === TABLE_PUBLICS; })[0];
    if (!t || !meta.sections) return false;
    return meta.sections.some(function (sec) {
      if (sec.tableRef !== t.id || sec.parentKey !== 'form') return false;
      try { var o = JSON.parse(sec.shareOptions || '{}'); return !!(o.publish && o.form); } catch (e) { return false; }
    });
  }
  var URL_QUESTIONNAIRE = 'https://lab17bis.github.io/grist-questionnaire/v1/';
  function idAleatoire() { return 'v' + Math.random().toString(36).slice(2, 12); }
  // Questionnaire de vote : consultation et proposition préremplies par le lien, valeur du vote, code ou courriel selon le niveau
  // de chaque consultation (une question n'apparaît que pour les consultations qui la demandent).
  // Le vote n'est pas anonyme pour les propriétaires du document : la personne le sait avant de voter (modifiable dans l'éditeur du questionnaire).
  var MENTION_VOTE = 'Votre vote sert uniquement à cette consultation. Il n\'est pas affiché avec votre nom, mais les personnes qui gèrent la consultation peuvent le relier à votre code ou à votre adresse, si vous en saisissez.';
  function configQuestionnaireVote(lienGrist) {
    lienGrist = lienGrist || '';
    var cs = data.Consultations || [];
    function titres(test) { return cs.filter(function (c) { return test(niveauDe(c).id); }).map(function (c) { return c.Titre || ('Consultation ' + c.id); }); }
    function sous(t) { return t.length ? { mode: 'toutes', regles: [{ element: 'q_cons', operateur: 'parmi', valeur: t }] } : null; }
    var elements = [
      { id: 'q_cons', genre: 'question', colonne: 'Consultation', type: 'Ref:Consultations', libelle: 'Consultation', aide: '', obligatoire: true, prerempli: 'masquee' },
      { id: 'q_prop', genre: 'question', colonne: 'Proposition', type: 'Ref:Propositions', libelle: 'Proposition', aide: 'Choisissez la proposition pour laquelle vous votez.', obligatoire: true },
      { id: 'q_val', genre: 'question', colonne: 'Valeur', type: 'Numeric', libelle: 'Points donnés', aide: 'Vote par points : indiquez le nombre de points donnés à cette proposition.', obligatoire: true, prerempli: 'masquee' }];
    var tCode = titres(function (n) { return n === 'Code commun' || n === 'Code individuel'; });
    var tMail = titres(function (n) { return n === 'Courriel déclaré'; });
    if (tCode.length) elements.push({ id: 'q_code', genre: 'question', colonne: 'Code', type: 'Text', libelle: 'Votre code de vote', aide: 'Le code reçu avec votre invitation. Si vous êtes arrivé par votre lien personnel, il est déjà pris en compte.', obligatoire: true, prerempli: 'masquee', condition: sous(tCode) });
    if (tMail.length) elements.push({ id: 'q_mail', genre: 'question', colonne: 'Courriel', type: 'Text', libelle: 'Votre adresse électronique', aide: 'Elle sert à ne compter qu\'un vote par personne ; elle n\'est pas affichée publiquement.', obligatoire: true, affichage: 'courriel', condition: sous(tMail) });
    var page = Object.assign({ marque: 'République\nfrançaise', titre: '', sousTitre: '', boutons: [], pied: { accessibilite: 'non conforme' } }, JSON.parse(JSON.stringify(reglages.page || {})));
    page.boutons = []; page.sousTitre = '';
    return { version: 1, titre: 'Voter', introduction: 'Votre vote est enregistré à l\'envoi du formulaire.', page: page,
      envoi: { bouton: 'Voter', titreConfirmation: 'Votre vote a bien été enregistré', messageConfirmation: 'Merci pour votre participation. Le vote est pris en compte selon les règles de la consultation.', autreReponse: true },
      mentionObligatoire: 'asterisque', mentionsDonnees: MENTION_VOTE,
      etapes: [{ id: 'e1', titre: '', description: '', condition: null, elements: elements }],
      publication: lienGrist ? { lienGrist: lienGrist } : {}, majLe: new Date().toISOString() };
  }
  function creerFormulaireVote(b) {
    b.disabled = true; vc.message = 'Création du formulaire de vote…'; redessinerReglages();
    creerFormulaireVoteAsync().then(function (ancien) {
      vc.etapeLien = !ancien;
      return rafraichirVC(ancien ? 'Formulaire de vote mis à jour.' : 'Formulaire de vote créé et publié. Dernière étape : copiez son lien et collez-le ci-dessous.');
    }).catch(function (err) { vc.message = 'Création du formulaire de vote impossible : ' + ((err && err.message) || err) + ' (réservé aux propriétaires du document).'; redessinerReglages(); });
  }
  function brancherLienVote(b) {
    var champ = document.getElementById('vc-lien-vote');
    b.disabled = true; vc.message = 'Vérification du lien…'; redessinerReglages();
    brancherFormulaireVote(champ ? champ.value : '').then(function () { vc.etapeLien = false; return rafraichirVC('Lien enregistré : la page publique propose le bouton « Voter » (onglet Publication : rouvrez-le pour voir le lien).'); })
      .catch(function (err) { vc.message = 'Lien refusé : ' + ((err && err.message) || err) + '.'; redessinerReglages(); });
  }
  async function creerFormulaireVoteAsync() {
    var G = grist.docApi;
    function lg(t) { return G.fetchTable(t).then(lignesDepuisColonnes); }
    var tp = (await lg('_grist_Tables')).filter(function (x) { return x.tableId === TABLE_PUBLICS; })[0];
    if (!tp) throw new Error('la table ' + TABLE_PUBLICS + ' manque : activez d\'abord le contrôle du vote');
    var sections = await lg('_grist_Views_section');
    var form = sections.filter(function (x) { return x.tableRef === tp.id && x.parentKey === 'form'; })[0];
    var vueId, secId;
    if (form) { vueId = form.parentId; secId = form.id; }
    else {
      var v = (await G.applyUserActions([['CreateViewSection', tp.id, 0, 'form', null, null]])).retValues[0];
      vueId = v.viewRef; secId = v.sectionRef;
      await G.applyUserActions([['UpdateRecord', '_grist_Views', vueId, { name: 'Formulaire de vote' }], ['UpdateRecord', '_grist_Views_section', secId, { title: 'Voter' }]]);
    }
    // Champs du formulaire : seulement ce qui sert à voter (ni date d'envoi, ni critère).
    var cols = (await lg('_grist_Tables_column')).filter(function (c) { return c.parentId === tp.id; });
    function ref(id) { return (cols.filter(function (c) { return c.colId === id; })[0] || {}).id; }
    var utiles = ['Consultation', 'Proposition', 'Valeur', 'Code', 'Courriel'];
    var champs = (await lg('_grist_Views_section_field')).filter(function (f) { return f.parentId === secId; });
    var acts = [];
    if (!form) champs.forEach(function (f) { if (f.colRef === ref('Envoye_le') || f.colRef === ref('Critere')) acts.push(['RemoveRecord', '_grist_Views_section_field', f.id]); });
    utiles.forEach(function (c, k) { if (ref(c) && !champs.some(function (f) { return f.colRef === ref(c); })) acts.push(['AddRecord', '_grist_Views_section_field', null, { parentId: secId, colRef: ref(c), parentPos: 100 + k }]); });
    if (acts.length) await G.applyUserActions(acts);
    if (!form) {
      champs = (await lg('_grist_Views_section_field')).filter(function (f) { return f.parentId === secId; });
      var feuilles = champs.filter(function (f) { return utiles.some(function (c) { return ref(c) === f.colRef; }); }).map(function (f) { return { id: idAleatoire(), type: 'Field', leaf: f.id }; });
      await G.applyUserActions([['UpdateRecord', '_grist_Views_section', secId, { layoutSpec: JSON.stringify({ id: idAleatoire(), type: 'Layout', children: [
        { id: idAleatoire(), type: 'Paragraph', text: '# **Formulaire de vote**', alignment: 'center' },
        { id: idAleatoire(), type: 'Paragraph', text: 'Formulaire technique : la page de vote au design de l\'État y envoie les votes. Utilisez plutôt le lien de vote de la consultation.', alignment: 'center' },
        { id: idAleatoire(), type: 'Section', children: [{ id: idAleatoire(), type: 'Paragraph', text: '## **Voter**' }].concat(feuilles) },
        { id: idAleatoire(), type: 'Submit' }] }) }]]);
    }
    // Publication du formulaire (comme le bouton « Publier » de Grist).
    var page = (await lg('_grist_Pages')).filter(function (p) { return p.viewRef === vueId; })[0];
    var partage = page && page.shareRef ? (await lg('_grist_Shares')).filter(function (x) { return x.id === page.shareRef; })[0] : null;
    if (!partage) {
      var lienId = (window.crypto && window.crypto.randomUUID) ? window.crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);
      var sid = (await G.applyUserActions([['AddRecord', '_grist_Shares', null, { linkId: lienId, options: JSON.stringify({ publish: true }) }]])).retValues[0];
      await G.applyUserActions([['UpdateRecord', '_grist_Pages', page.id, { shareRef: sid }], ['UpdateRecord', '_grist_Views_section', secId, { shareOptions: JSON.stringify({ form: true, publish: true }) }]]);
      partage = (await lg('_grist_Shares')).filter(function (x) { return x.id === sid; })[0];
    }
    // Réglages du questionnaire : colonne technique de la table, comme le fait l'éditeur de grist-questionnaire.
    // Grist ne donne pas à un widget la clé du lien public : à la création, la personne colle le lien (étape suivante) ;
    // à la mise à jour, le lien déjà enregistré est repris.
    var ancien = lienGristEnregistre();
    var config = configQuestionnaireVote(ancien), desc = JSON.stringify(config);
    var colConfig = cols.filter(function (c) { return c.colId === 'Config_questionnaire'; })[0];
    await G.applyUserActions((colConfig ? [] : [['AddColumn', TABLE_PUBLICS, 'Config_questionnaire', { type: 'Text', label: 'Config_questionnaire' }]]).concat([['ModifyColumn', TABLE_PUBLICS, 'Config_questionnaire', { description: desc }]]));
    cols = (await lg('_grist_Tables_column')).filter(function (c) { return c.parentId === tp.id; });
    champs = (await lg('_grist_Views_section_field')).filter(function (f) { return f.parentId === secId; });
    if (!champs.some(function (f) { return f.colRef === ref('Config_questionnaire'); })) await G.applyUserActions([['AddRecord', '_grist_Views_section_field', null, { parentId: secId, colRef: ref('Config_questionnaire'), parentPos: 200 }]]);
    // Page d'édition du questionnaire (une seule).
    var customs = sections.filter(function (x) { return x.tableRef === tp.id && x.parentKey === 'custom' && /editeur\.html/.test(x.options || ''); });
    if (!customs.length) {
      var ev = (await G.applyUserActions([['CreateViewSection', tp.id, 0, 'custom', null, null]])).retValues[0];
      await G.applyUserActions([['UpdateRecord', '_grist_Views', ev.viewRef, { name: 'Éditeur du formulaire de vote' }],
        ['UpdateRecord', '_grist_Views_section', ev.sectionRef, { title: 'Éditeur du widget', options: JSON.stringify({ customView: JSON.stringify({ mode: 'url', url: URL_QUESTIONNAIRE + 'editeur.html', access: 'full', pluginId: '', sectionId: '', widgetDef: null, renderAfterReady: false, widgetId: null, widgetOptions: null, columnsMapping: null }) }) }]]);
    }
    var mm = await Promise.all([G.fetchTable('_grist_Tables'), G.fetchTable('_grist_Tables_column'), G.fetchTable('_grist_Views_section')]);
    meta.tables = lignesDepuisColonnes(mm[0]); meta.colonnes = lignesDepuisColonnes(mm[1]); meta.sections = lignesDepuisColonnes(mm[2]);
    return ancien;
  }
  // Lien public du formulaire déjà enregistré (paramètre « grist » du lien de vote), ou ''.
  function lienGristEnregistre() {
    try { return new URL((reglages.publication && reglages.publication.lienVote || '').replace(/\{consultation\}/g, '0')).searchParams.get('grist') || ''; } catch (e) { return ''; }
  }
  // Étape 2 : la personne colle le lien du formulaire publié (« Partager › Copier le lien » dans Grist) ; il est vérifié, puis
  // enregistré dans les réglages (bouton « Voter » de la page publique) et dans la configuration du questionnaire.
  async function brancherFormulaireVote(lien) {
    var m = /^(https?:\/\/[^/]+)(\/o\/[^/]+)?\/forms\/([^/?#]+)\/(\d+)/.exec(String(lien || '').trim());
    if (!m) throw new Error('ce n\'est pas un lien de formulaire Grist publié (il doit contenir « /forms/ »)');
    var G = grist.docApi;
    function lg(t) { return G.fetchTable(t).then(lignesDepuisColonnes); }
    var tp = (await lg('_grist_Tables')).filter(function (x) { return x.tableId === TABLE_PUBLICS; })[0];
    var form = tp && (await lg('_grist_Views_section')).filter(function (x) { return x.tableRef === tp.id && x.parentKey === 'form'; })[0];
    if (!form) throw new Error('créez d\'abord le formulaire de vote');
    if (form.id !== Number(m[4])) throw new Error('ce lien mène à un autre formulaire que celui de la table ' + TABLE_PUBLICS + ' (page « Formulaire de vote »)');
    var base = m[1] + (m[2] || '');
    var rep = await fetch(base + '/api/s/' + m[3] + '/forms/' + m[4]);
    if (!rep.ok) throw new Error('le formulaire n\'est pas lisible publiquement (erreur ' + rep.status + ') : vérifiez qu\'il est publié et que le lien vient du bouton « Partager »');
    var lienGrist = base + '/forms/' + m[3] + '/' + m[4];
    await G.applyUserActions([['ModifyColumn', TABLE_PUBLICS, 'Config_questionnaire', { description: JSON.stringify(configQuestionnaireVote(lienGrist)) }]]);
    var lienVoteNouveau = URL_QUESTIONNAIRE + 'formulaire.html?grist=' + encodeURIComponent(lienGrist) + '&pre_Consultation={consultation}';
    var r = JSON.parse(JSON.stringify(reglages || {}));
    r.publication = Object.assign({}, r.publication, { lienVote: lienVoteNouveau });
    var nomCol = meta.nomColConfig || NOM_COLONNE_CONFIG;
    await G.applyUserActions((meta.colConfig ? [] : [['AddColumn', 'Consultations', nomCol, { type: 'Text', label: nomCol }]]).concat([['ModifyColumn', 'Consultations', nomCol, { description: JSON.stringify(r) }]]));
    meta.colConfig = true; meta.nomColConfig = nomCol;
    appliquerReglages(r);
    if (brouillonReglages) brouillonReglages.publication = Object.assign({}, brouillonReglages.publication, { lienVote: lienVoteNouveau });
    return lienVoteNouveau;
  }
  // --- Dépôt de propositions sans compte Grist : formulaire Grist publié sur Propositions_publiques + questionnaire ---
  // Même parcours que le vote : un clic crée la table, le formulaire publié, l'éditeur du questionnaire et ses questions ;
  // il reste à coller une fois le lien du formulaire. Les questions suivent ensuite les champs réglables (mise à jour automatique).
  var dp = { message: null, etapeLien: false };
  var CHAMPS_DEPOT = ['Consultation', 'Titre', 'Description', 'Type', 'Auteur', 'Structure', 'Lien'];
  function colonnesDepots() {
    var cols = [{ id: 'Consultation', type: 'Ref:Consultations' }, { id: 'Titre', type: 'Text' }, { id: 'Description', type: 'Text' }, Object.assign({ id: 'Type' }, choix(L.types)),
      { id: 'Auteur', type: 'Text' }, { id: 'Structure', type: 'Text' }, { id: 'Lien', type: 'Text' }];
    champsPerso().forEach(function (c) { cols.push(Object.assign({ id: c.id }, defColonnePerso(c))); });
    return cols.concat([{ id: 'Envoye_le', type: 'DateTime:Europe/Paris', isFormula: false, formula: 'NOW()' }, { id: 'Traitee', type: 'Bool' }, { id: 'Ecartee', type: 'Bool' }]);
  }
  function lienDepot(c) {
    var u = reglages.publication && reglages.publication.lienDepot;
    return u ? String(u).replace(/\{consultation\}/g, c ? c.id : '') : '';
  }
  function lienGristDepotEnregistre() {
    try { return new URL((reglages.publication && reglages.publication.lienDepot || '').replace(/\{consultation\}/g, '0')).searchParams.get('grist') || ''; } catch (e) { return ''; }
  }
  function formulaireDepotPublie() {
    var t = meta.tables.filter(function (x) { return x.tableId === TABLE_DEPOTS; })[0];
    if (!t || !meta.sections) return false;
    return meta.sections.some(function (sec) {
      if (sec.tableRef !== t.id || sec.parentKey !== 'form') return false;
      try { var o = JSON.parse(sec.shareOptions || '{}'); return !!(o.publish && o.form); } catch (e) { return false; }
    });
  }
  // Questions du questionnaire de dépôt. Les questions « gérées » (type, champs supplémentaires) suivent les réglages.
  function elementsDepot() {
    var q = function (id, colonne, type, libelle, aide, obligatoire, extra) { return Object.assign({ id: id, genre: 'question', colonne: colonne, type: type, libelle: libelle, aide: aide || '', obligatoire: !!obligatoire }, extra || {}); };
    var els = [q('q_cons', 'Consultation', 'Ref:Consultations', 'Consultation', '', true, { prerempli: 'masquee' }),
      q('q_titre', 'Titre', 'Text', 'Titre de votre proposition', 'Une phrase courte qui donne envie de lire la suite.', true),
      q('q_desc', 'Description', 'Text', 'Description', 'Expliquez votre idée : le problème, la solution, ce que cela apporterait.', true, { affichage: 'long' }),
      q('q_type', 'Type', 'Choice', 'Type de proposition', '', false, { choix: L.types.slice(), affichage: 'liste' }),
      q('q_auteur', 'Auteur', 'Text', 'Votre nom ou pseudonyme', '', false),
      q('q_struct', 'Structure', 'Text', 'Votre structure', '', false),
      q('q_lien', 'Lien', 'Text', 'Lien utile', 'L\'adresse d\'une page qui complète la proposition.', false)];
    champsPerso().forEach(function (c) {
      var t = c.type === 'date' ? 'Date' : c.type === 'nombre' ? 'Numeric' : c.type === 'choix' ? 'Choice' : 'Text';
      var extra = c.type === 'choix' ? { choix: (c.choix || []).slice(), affichage: 'liste' } : c.type === 'long' ? { affichage: 'long' } : {};
      els.push(q('q_p_' + c.id, c.id, t, c.label, '', !!c.requis, extra));
    });
    return els;
  }
  function configQuestionnaireDepot(lienGrist) {
    var page = Object.assign({ marque: 'République\nfrançaise', titre: '', sousTitre: '', boutons: [], pied: { accessibilite: 'non conforme' } }, JSON.parse(JSON.stringify(reglages.page || {})));
    page.boutons = []; page.sousTitre = '';
    return { version: 1, titre: 'Déposer une proposition', introduction: 'Votre proposition sera relue avant d\'être publiée.', page: page,
      envoi: { bouton: 'Envoyer ma proposition', titreConfirmation: 'Votre proposition a bien été envoyée', messageConfirmation: 'Merci. Elle sera relue avant d\'être publiée.', autreReponse: true },
      mentionObligatoire: 'asterisque', mentionsDonnees: '',
      etapes: [{ id: 'e1', titre: '', description: '', condition: null, elements: elementsDepot() }],
      publication: lienGrist ? { lienGrist: lienGrist } : {}, majLe: new Date().toISOString() };
  }
  async function creerFormulaireDepotAsync() {
    var G = grist.docApi;
    function lg(t) { return G.fetchTable(t).then(lignesDepuisColonnes); }
    function rafraichirMeta() {
      return Promise.all([G.fetchTable('_grist_Tables'), G.fetchTable('_grist_Tables_column'), G.fetchTable('_grist_Views_section')]).then(function (mm) {
        meta.tables = lignesDepuisColonnes(mm[0]); meta.colonnes = lignesDepuisColonnes(mm[1]); meta.sections = lignesDepuisColonnes(mm[2]);
      });
    }
    // Relu maintenant : un autre widget a pu créer sa table depuis l'ouverture de cette page.
    await rafraichirMeta(); nommerDepots();
    if (!tableExiste(TABLE_DEPOTS)) {
      await G.applyUserActions([['AddTable', TABLE_DEPOTS, colonnesDepots()]]);
      await rafraichirMeta();
      var aff = actionsAffichageRefs();
      if (aff.length) await G.applyUserActions(aff);
    }
    var tp = (await lg('_grist_Tables')).filter(function (x) { return x.tableId === TABLE_DEPOTS; })[0];
    var sections = await lg('_grist_Views_section');
    var form = sections.filter(function (x) { return x.tableRef === tp.id && x.parentKey === 'form'; })[0];
    var vueId, secId;
    if (form) { vueId = form.parentId; secId = form.id; }
    else {
      var v = (await G.applyUserActions([['CreateViewSection', tp.id, 0, 'form', null, null]])).retValues[0];
      vueId = v.viewRef; secId = v.sectionRef;
      await G.applyUserActions([['UpdateRecord', '_grist_Views', vueId, { name: 'Formulaire de dépôt' }], ['UpdateRecord', '_grist_Views_section', secId, { title: 'Déposer une proposition' }]]);
    }
    var cols = (await lg('_grist_Tables_column')).filter(function (c) { return c.parentId === tp.id; });
    function ref(id) { return (cols.filter(function (c) { return c.colId === id; })[0] || {}).id; }
    var utiles = CHAMPS_DEPOT.concat(champsPerso().map(function (c) { return c.id; }));
    var champs = (await lg('_grist_Views_section_field')).filter(function (f) { return f.parentId === secId; });
    var acts = [];
    // Seuls les champs de saisie : ni date d'envoi, ni état de modération.
    if (!form) champs.forEach(function (f) { if (utiles.every(function (c) { return ref(c) !== f.colRef; })) acts.push(['RemoveRecord', '_grist_Views_section_field', f.id]); });
    utiles.forEach(function (c, k) { if (ref(c) && !champs.some(function (f) { return f.colRef === ref(c); })) acts.push(['AddRecord', '_grist_Views_section_field', null, { parentId: secId, colRef: ref(c), parentPos: 100 + k }]); });
    if (acts.length) await G.applyUserActions(acts);
    if (!form) {
      champs = (await lg('_grist_Views_section_field')).filter(function (f) { return f.parentId === secId; });
      var feuilles = champs.filter(function (f) { return utiles.some(function (c) { return ref(c) === f.colRef; }); }).map(function (f) { return { id: idAleatoire(), type: 'Field', leaf: f.id }; });
      await G.applyUserActions([['UpdateRecord', '_grist_Views_section', secId, { layoutSpec: JSON.stringify({ id: idAleatoire(), type: 'Layout', children: [
        { id: idAleatoire(), type: 'Paragraph', text: '# **Formulaire de dépôt**', alignment: 'center' },
        { id: idAleatoire(), type: 'Paragraph', text: 'Formulaire technique : la page au design de l\'État y envoie les propositions. Utilisez plutôt le lien de dépôt de la consultation.', alignment: 'center' },
        { id: idAleatoire(), type: 'Section', children: [{ id: idAleatoire(), type: 'Paragraph', text: '## **Déposer une proposition**' }].concat(feuilles) },
        { id: idAleatoire(), type: 'Submit' }] }) }]]);
    }
    var page = (await lg('_grist_Pages')).filter(function (p) { return p.viewRef === vueId; })[0];
    var partage = page && page.shareRef ? (await lg('_grist_Shares')).filter(function (x) { return x.id === page.shareRef; })[0] : null;
    if (!partage) {
      var lienId = (window.crypto && window.crypto.randomUUID) ? window.crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);
      var sid = (await G.applyUserActions([['AddRecord', '_grist_Shares', null, { linkId: lienId, options: JSON.stringify({ publish: true }) }]])).retValues[0];
      await G.applyUserActions([['UpdateRecord', '_grist_Pages', page.id, { shareRef: sid }], ['UpdateRecord', '_grist_Views_section', secId, { shareOptions: JSON.stringify({ form: true, publish: true }) }]]);
    }
    // Réglages du questionnaire : colonne technique de la table ; le lien déjà enregistré, s'il existe, est repris.
    var ancien = lienGristDepotEnregistre();
    var desc = JSON.stringify(configQuestionnaireDepot(ancien));
    var colConfig = cols.filter(function (c) { return c.colId === 'Config_questionnaire'; })[0];
    await G.applyUserActions((colConfig ? [] : [['AddColumn', TABLE_DEPOTS, 'Config_questionnaire', { type: 'Text', label: 'Config_questionnaire' }]]).concat([['ModifyColumn', TABLE_DEPOTS, 'Config_questionnaire', { description: desc }]]));
    cols = (await lg('_grist_Tables_column')).filter(function (c) { return c.parentId === tp.id; });
    champs = (await lg('_grist_Views_section_field')).filter(function (f) { return f.parentId === secId; });
    if (!champs.some(function (f) { return f.colRef === ref('Config_questionnaire'); })) await G.applyUserActions([['AddRecord', '_grist_Views_section_field', null, { parentId: secId, colRef: ref('Config_questionnaire'), parentPos: 999 }]]);
    var customs = sections.filter(function (x) { return x.tableRef === tp.id && x.parentKey === 'custom' && /editeur\.html/.test(x.options || ''); });
    if (!customs.length) {
      var ev = (await G.applyUserActions([['CreateViewSection', tp.id, 0, 'custom', null, null]])).retValues[0];
      await G.applyUserActions([['UpdateRecord', '_grist_Views', ev.viewRef, { name: 'Éditeur du formulaire de dépôt' }],
        ['UpdateRecord', '_grist_Views_section', ev.sectionRef, { title: 'Éditeur du widget', options: JSON.stringify({ customView: JSON.stringify({ mode: 'url', url: URL_QUESTIONNAIRE + 'editeur.html', access: 'full', pluginId: '', sectionId: '', widgetDef: null, renderAfterReady: false, widgetId: null, widgetOptions: null, columnsMapping: null }) }) }]]);
    }
    await rafraichirMeta();
    return ancien;
  }
  // Étape 2 : la personne colle le lien du formulaire publié ; il est vérifié, puis enregistré (bouton de la page publique).
  async function brancherFormulaireDepot(lien) {
    var m = /^(https?:\/\/[^/]+)(\/o\/[^/]+)?\/forms\/([^/?#]+)\/(\d+)/.exec(String(lien || '').trim());
    if (!m) throw new Error('ce n\'est pas un lien de formulaire Grist publié (il doit contenir « /forms/ »)');
    var G = grist.docApi;
    function lg(t) { return G.fetchTable(t).then(lignesDepuisColonnes); }
    var tp = (await lg('_grist_Tables')).filter(function (x) { return x.tableId === TABLE_DEPOTS; })[0];
    var form = tp && (await lg('_grist_Views_section')).filter(function (x) { return x.tableRef === tp.id && x.parentKey === 'form'; })[0];
    if (!form) throw new Error('créez d\'abord le formulaire de dépôt');
    if (form.id !== Number(m[4])) throw new Error('ce lien mène à un autre formulaire que celui de la table ' + TABLE_DEPOTS + ' (page « Formulaire de dépôt »)');
    var base = m[1] + (m[2] || '');
    var rep = await fetch(base + '/api/s/' + m[3] + '/forms/' + m[4]);
    if (!rep.ok) throw new Error('le formulaire n\'est pas lisible publiquement (erreur ' + rep.status + ') : vérifiez qu\'il est publié et que le lien vient du bouton « Partager »');
    var lienGrist = base + '/forms/' + m[3] + '/' + m[4];
    await G.applyUserActions([['ModifyColumn', TABLE_DEPOTS, 'Config_questionnaire', { description: JSON.stringify(configQuestionnaireDepot(lienGrist)) }]]);
    var nouveau = URL_QUESTIONNAIRE + 'formulaire.html?grist=' + encodeURIComponent(lienGrist) + '&pre_Consultation={consultation}';
    var r = JSON.parse(JSON.stringify(reglages || {}));
    r.publication = Object.assign({}, r.publication, { lienDepot: nouveau });
    var nomCol = meta.nomColConfig || NOM_COLONNE_CONFIG;
    await G.applyUserActions((meta.colConfig ? [] : [['AddColumn', 'Consultations', nomCol, { type: 'Text', label: nomCol }]]).concat([['ModifyColumn', 'Consultations', nomCol, { description: JSON.stringify(r) }]]));
    meta.colConfig = true; meta.nomColConfig = nomCol;
    appliquerReglages(r);
    if (brouillonReglages) brouillonReglages.publication = Object.assign({}, brouillonReglages.publication, { lienDepot: nouveau });
    return nouveau;
  }
  // Les champs réglables (type de proposition, champs supplémentaires) changent : les colonnes et les questions du
  // questionnaire de dépôt suivent, sans toucher au reste du questionnaire (réglages faits dans l'éditeur).
  var syncDepotEnCours = false;
  function resynchroniserQuestionnaireDepot() {
    if (syncDepotEnCours || DEMO || PUBLIC || !tableExiste(TABLE_DEPOTS) || !colonne(TABLE_DEPOTS, 'Config_questionnaire') || !formulaireDepotPublie()) return Promise.resolve();
    var actuelle; try { actuelle = JSON.parse(colonne(TABLE_DEPOTS, 'Config_questionnaire').description || ''); } catch (e) { return Promise.resolve(); }
    if (!actuelle || !actuelle.etapes || !actuelle.etapes[0]) return Promise.resolve();
    var voulus = elementsDepot(), gere = function (e) { return e.id === 'q_type' || /^q_p_/.test(e.id); };
    var sig = function (l) { return JSON.stringify(l.filter(gere).map(function (e) { return [e.id, e.libelle, e.type, e.choix || null, !!e.obligatoire, e.affichage || null]; })); };
    var manquantes = champsPerso().filter(function (c) { return !colonne(TABLE_DEPOTS, c.id); });
    var typeCol = colonne(TABLE_DEPOTS, 'Type'), typeAJour = true;
    try { typeAJour = !typeCol || JSON.stringify((JSON.parse(typeCol.widgetOptions || '{}').choices) || []) === JSON.stringify(L.types); } catch (e) { typeAJour = true; }
    if (sig(voulus) === sig(actuelle.etapes[0].elements) && !manquantes.length && typeAJour) return Promise.resolve();
    syncDepotEnCours = true;
    var G = grist.docApi, acts = manquantes.map(function (c) { return ['AddColumn', TABLE_DEPOTS, c.id, defColonnePerso(c)]; });
    if (!typeAJour) { var o = {}; try { o = JSON.parse(typeCol.widgetOptions || '{}'); } catch (e) { o = {}; } o.choices = L.types.slice(); acts.push(['ModifyColumn', TABLE_DEPOTS, 'Type', { widgetOptions: JSON.stringify(o) }]); }
    var copie = JSON.parse(JSON.stringify(actuelle)), els = copie.etapes[0].elements;
    var iType = els.map(function (e) { return e.id; }).indexOf('q_type'), vType = voulus.filter(function (e) { return e.id === 'q_type'; })[0];
    if (iType >= 0) els[iType] = Object.assign({}, els[iType], { choix: vType.choix, libelle: els[iType].libelle });
    copie.etapes[0].elements = els.filter(function (e) { return !/^q_p_/.test(e.id); }).concat(voulus.filter(function (e) { return /^q_p_/.test(e.id); }));
    copie.majLe = new Date().toISOString();
    acts.push(['ModifyColumn', TABLE_DEPOTS, 'Config_questionnaire', { description: JSON.stringify(copie) }]);
    return G.applyUserActions(acts).then(function () {
      return Promise.all([G.fetchTable('_grist_Tables'), G.fetchTable('_grist_Tables_column')]).then(function (m) { meta.tables = lignesDepuisColonnes(m[0]); meta.colonnes = lignesDepuisColonnes(m[1]); });
    }).catch(function () { /* lecture seule : une personne propriétaire le fera */ }).then(function () { syncDepotEnCours = false; });
  }
  function creerFormulaireDepot(b) {
    b.disabled = true; dp.message = 'Création du formulaire de dépôt…'; redessinerReglages();
    creerFormulaireDepotAsync().then(function (ancien) {
      dp.etapeLien = !ancien || !lienDepot();
      return rafraichirDP(ancien ? 'Formulaire de dépôt mis à jour.' : 'Formulaire de dépôt créé et publié. Dernière étape : copiez son lien et collez-le ci-dessous.');
    }).catch(function (err) { dp.message = 'Création du formulaire de dépôt impossible : ' + ((err && err.message) || err) + ' (réservé aux propriétaires du document).'; redessinerReglages(); });
  }
  function brancherLienDepot(b) {
    var champ = document.getElementById('vc-lien-depot');
    b.disabled = true; dp.message = 'Vérification du lien…'; redessinerReglages();
    brancherFormulaireDepot(champ ? champ.value : '').then(function () { dp.etapeLien = false; return rafraichirDP('Lien enregistré : la page publique propose le bouton « Déposer une proposition » quand le dépôt est ouvert.'); })
      .catch(function (err) { dp.message = 'Lien refusé : ' + ((err && err.message) || err) + '.'; redessinerReglages(); });
  }
  function rafraichirDP(msg) { dp.message = msg || null; return charger().then(redessinerReglages); }
  function blocDepotPublic() {
    var h = '<h2 class="fr-h5 fr-mt-4w">Dépôt de propositions sans compte Grist</h2>';
    if (DEMO) return h + '<p class="fr-text--sm">Disponible dans Grist, par un propriétaire du document : un clic crée la table <code>' + TABLE_DEPOTS + '</code>, le formulaire de dépôt publié et son questionnaire.</p>';
    var existe = tableExiste(TABLE_DEPOTS) && formulaireDepotPublie(), enPlace = existe && !!(reglages.publication && reglages.publication.lienDepot);
    h += '<p class="fr-text--sm">Les personnes sans compte déposent leur proposition dans un questionnaire au design de l\'État. Elle arrive dans la table <code>' + TABLE_DEPOTS + '</code>, jamais directement dans <code>Propositions</code> : vous la relisez dans l\'onglet <em>Gérer</em> d\'une consultation (« Rendre visible » ou « Écarter »). Un seul lien sert pour toutes les consultations.</p>';
    if (!existe) {
      h += '<div class="fr-callout fr-mb-2w"><p class="fr-callout__text fr-text--sm">Un clic crée la table de réception, le formulaire Grist publié, la page d\'édition du questionnaire et ses questions (consultation déjà choisie). Il restera à copier le lien du formulaire (Grist ne le donne pas aux widgets) et à le coller ici, une seule fois.</p></div>' +
        '<button type="button" class="fr-btn" data-vc="depot-creer">Créer le formulaire de dépôt</button>';
    } else if (!enPlace || dp.etapeLien) {
      h += '<div class="fr-callout fr-mb-2w"><p class="fr-callout__text fr-text--sm"><strong>Dernière étape.</strong> Dans Grist, ouvrez la page « Formulaire de dépôt », cliquez sur <em>Partager</em> puis <em>Copier le lien</em>, et collez-le ci-dessous.</p></div>' +
        '<div class="fr-input-group"><label class="fr-label" for="vc-lien-depot">Lien du formulaire de dépôt publié<span class="fr-hint-text">Exemple : https://grist.numerique.gouv.fr/o/organisation/forms/…/12</span></label><input class="fr-input" type="text" id="vc-lien-depot"></div>' +
        '<button type="button" class="fr-btn" data-vc="depot-lien">Vérifier et enregistrer</button>';
    } else {
      h += '<div class="fr-callout fr-mb-2w"><p class="fr-callout__text fr-text--sm">Le formulaire de dépôt est en place : la page publique propose un bouton « Déposer une proposition » quand une consultation accepte les dépôts. Les questions suivent vos listes et vos champs supplémentaires automatiquement.</p></div>' +
        '<button type="button" class="fr-btn fr-btn--secondary" data-vc="depot-creer">Mettre à jour le formulaire de dépôt</button>' +
        '<details class="fr-mt-2w"><summary>Remplacer le lien du formulaire publié</summary><div class="fr-input-group fr-mt-1w"><label class="fr-label" for="vc-lien-depot">Lien du formulaire de dépôt publié</label><input class="fr-input" type="text" id="vc-lien-depot"></div>' +
        '<button type="button" class="fr-btn fr-btn--secondary" data-vc="depot-lien">Vérifier et enregistrer</button></details>';
    }
    h += '<p class="fr-text--sm fr-mt-2w">Limite : l\'image d\'une proposition ne peut pas être envoyée par le formulaire public ; vous pouvez en ajouter une après modération (colonne <code>Image</code> de <code>Propositions</code>). Après avoir posé les règles d\'accès (Réglages › Données), testez un dépôt en navigation privée.</p>';
    if (dp.message) h += '<p class="fr-text--sm" role="status">' + esc(dp.message) + '</p>';
    return h;
  }
  // Onglet « Votes » : les deux formulaires possibles, chacun avec sa table, puis la façon de voter.
  function ongletVotes() {
    return '<div class="cl-panneau"><h2 class="fr-h5">Deux formulaires possibles, chacun avec sa table</h2>' +
      '<ul class="fr-text--sm"><li><strong>Dépôt de propositions</strong> : un grist-questionnaire branché sur la table <code>' + TABLE_DEPOTS + '</code>, créé par le bloc « Dépôt de propositions sans compte Grist » plus bas. Il s\'ouvre depuis le bouton « Déposer une proposition » de la page publique ; les dépôts attendent votre relecture dans l\'onglet <em>Gérer</em>.</li>' +
      '<li><strong>Vote</strong> : un grist-questionnaire branché sur la table <code>' + TABLE_PUBLICS + '</code>, créé par le choix ci-dessous. Il s\'ouvre depuis le bouton « Voter » de la page publique, dans la page de consultation.</li></ul>' +
      '<p class="fr-text--sm">Un formulaire de dépôt ne compte aucun vote ; un formulaire de vote ne dépose aucune proposition.</p>' + blocVoteControle() + blocDepotPublic() + '</div>';
  }
  // Vue d'ensemble : une ligne par consultation, avec la façon dont on y vote (le questionnaire de vote est commun à toutes).
  function vueEnsembleVotes() {
    var cs = data.Consultations || [];
    if (!cs.length || !(controleInstalle() && controleAJour())) return '';
    return '<div class="fr-table fr-table--sm fr-table--no-caption"><table><caption>Façon de voter, consultation par consultation</caption><thead><tr><th scope="col">Consultation</th><th scope="col">Les personnes votent</th></tr></thead><tbody>' +
      cs.map(function (c) { return '<tr><td>' + esc(c.Titre || ('Consultation ' + c.id)) + '</td><td>' + esc(MENU_NIVEAUX[niveauDe(c).id]) + '</td></tr>'; }).join('') + '</tbody></table></div>';
  }
  var MENU_NIVEAUX = { 'Ouvert': 'Toute personne qui a le lien, sans identification', 'Courriel déclaré': 'Avec son adresse électronique',
    'Code commun': 'Avec un code commun à tout le groupe', 'Code individuel': 'Avec un code personnel', 'Compte Grist': 'Avec un compte Grist, dans Grist (pas de page publique)' };
  function blocVoteControle() {
    var h = '<h2 class="fr-h5 fr-mt-4w">Comment les personnes votent-elles ?</h2>' +
      '<p class="fr-text--sm">Choisissez, consultation par consultation : le reste se met en place tout seul (tables, formulaire de vote, bouton « Voter » de la page publique). <strong>Conseil</strong> : consultation interne, <em>compte Grist</em> ; consultation ouverte avec un enjeu, <em>code personnel</em> ; simple sondage, <em>sans identification</em>.</p>';
    if (DEMO) return h + '<p class="fr-text--sm">Disponible dans Grist, par un propriétaire du document.</p>';
    var installe = controleInstalle() && controleAJour();
    var cs = data.Consultations || [];
    if (!vc.consultation && cs.length) vc.consultation = cs[0].id;
    var cons = consultation(vc.consultation), niv = niveauDe(cons);
    if (controleInstalle() && !controleAJour()) h += '<p class="fr-text--sm">Une mise à jour du contrôle du vote est disponible (échéance, gel à la clôture, résultats retenus jusqu\'à la clôture, formules). Les données existantes ne sont pas modifiées.</p><button type="button" class="fr-btn fr-btn--secondary fr-mb-2w" data-vc="activer">Mettre à jour le contrôle du vote</button>';
    var choisi = installe || (cons && cons.Identification) ? niv.id : '';
    h += '<div class="fr-select-group"><label class="fr-label" for="vc-consultation">Consultation à régler<span class="fr-hint-text">Chaque consultation a sa façon de voter ; le formulaire de vote est commun à toutes. Répétez le choix pour chacune.</span></label><select class="fr-select" id="vc-consultation">' +
      cs.map(function (c) { return '<option value="' + c.id + '"' + (c.id === vc.consultation ? ' selected' : '') + '>' + esc(c.Titre || ('Consultation ' + c.id)) + '</option>'; }).join('') + '</select></div>' +
      '<div class="fr-select-group"><label class="fr-label" for="vc-niveau">Les personnes votent<span class="fr-hint-text">' + esc(choisi ? niv.resume : 'Le choix met en place le nécessaire (réservé aux propriétaires du document).') + '</span></label><select class="fr-select" id="vc-niveau">' +
      (choisi ? '' : '<option value="" selected disabled>Choisir…</option>') +
      NIVEAUX.map(function (n) { return '<option value="' + esc(n.id) + '"' + (n.id === choisi ? ' selected' : '') + '>' + esc(MENU_NIVEAUX[n.id]) + '</option>'; }).join('') + '</select></div>';
    h += vueEnsembleVotes();
    if (!choisi) { if (vc.message) h += '<p class="fr-text--sm" role="status">' + esc(vc.message) + '</p>'; return h; }
    h += '<p class="fr-text--sm"><strong>Limite de ce choix :</strong> ' + esc(niv.limite) + '</p>';
    var champs = { 'Ouvert': 'Consultation, Proposition et Valeur', 'Courriel déclaré': 'Consultation, Proposition, Valeur et Courriel (obligatoire)', 'Code commun': 'Consultation, Proposition, Valeur et Code (obligatoire)', 'Code individuel': 'Consultation, Proposition, Valeur et Code (obligatoire)', 'Compte Grist': 'aucun : le vote se fait dans Grist, avec le compte de la personne' };
    h += '<details class="fr-mb-2w"><summary class="fr-text--sm">Détails techniques</summary><p class="fr-text--sm">Le formulaire de vote écrit dans la table <code>' + TABLE_PUBLICS + '</code>, jamais dans <code>Votes</code>, avec les champs : ' + esc(champs[niv.id]) + '. Un formulaire de dépôt de propositions n\'est pas un formulaire de vote : il écrit dans la table <code>Propositions</code> et ne compte aucun vote. En soutien ou choix unique, le vote vaut 1 : il n\'est pas demandé. Le formulaire ne montre que les propositions de la consultation.</p></details>';
    if (niv.id !== 'Compte Grist') {
      var existe = formulaireVotePublie(), enPlace = existe && !!lienVote(cons);
      if (!existe) {
        h += '<div class="fr-callout fr-mb-2w"><p class="fr-callout__text fr-text--sm">Un clic crée le formulaire de vote : formulaire Grist publié sur <code>' + TABLE_PUBLICS + '</code> et questionnaire au design de l\'État (consultation et proposition déjà choisies, code ou courriel selon le niveau de chaque consultation). Il restera à copier son lien, une seule fois.</p></div>' +
          '<button type="button" class="fr-btn" data-vc="formulaire">Créer le formulaire de vote</button>';
      } else if (!enPlace || vc.etapeLien) {
        h += '<div class="fr-callout fr-mb-2w"><p class="fr-callout__text fr-text--sm"><strong>Dernière étape.</strong> Dans Grist, ouvrez la page « Formulaire de vote », cliquez sur <em>Partager</em> puis <em>Copier le lien</em> (Grist ne le donne pas aux widgets), et collez-le ci-dessous. Le lien du bouton « Voter » de la page publique en est déduit.</p></div>' +
          '<div class="fr-input-group"><label class="fr-label" for="vc-lien-vote">Lien du formulaire de vote publié<span class="fr-hint-text">Exemple : https://grist.numerique.gouv.fr/o/organisation/forms/…/12</span></label><input class="fr-input" type="text" id="vc-lien-vote"></div>' +
          '<button type="button" class="fr-btn" data-vc="lien-vote">Vérifier et enregistrer</button>';
      } else {
        h += '<div class="fr-callout fr-mb-2w"><p class="fr-callout__text fr-text--sm">Le formulaire de vote est en place : la page publique propose un bouton « Voter » vers le questionnaire au design de l\'État. Après un changement de niveau, de consultation ou de titre, mettez-le à jour.</p></div>' +
          '<button type="button" class="fr-btn fr-btn--secondary" data-vc="formulaire">Mettre à jour le formulaire de vote</button>' +
          '<details class="fr-mt-2w"><summary>Remplacer le lien du formulaire publié</summary><div class="fr-input-group fr-mt-1w"><label class="fr-label" for="vc-lien-vote">Lien du formulaire de vote publié<span class="fr-hint-text">Dans Grist, page « Formulaire de vote » : Partager, puis Copier le lien.</span></label><input class="fr-input" type="text" id="vc-lien-vote"></div>' +
          '<button type="button" class="fr-btn fr-btn--secondary" data-vc="lien-vote">Vérifier et enregistrer</button></details>';
      }
    }
    if (formulairePublieSurVotes()) {
      h += '<div class="fr-alert fr-alert--warning fr-alert--sm fr-mb-2w"><p>Un formulaire Grist est publié sur la table <code>Votes</code>. Grist laisse un formulaire publié écrire toutes les colonnes de sa table, y compris <code>Votant</code> : n\'importe qui peut alors voter au nom d\'une autre personne, même au niveau <em>Compte Grist</em>. Dépubliez-le et publiez le formulaire sur <code>' + TABLE_PUBLICS + '</code>.</p></div>';
    }
    if (niv.id === 'Code commun') {
      var cc = codeCommunDe(vc.consultation);
      h += '<p class="fr-text--sm">' + (cc ? 'Code commun actuel : <strong class="gd-code">' + esc(codeAffiche(cc.Code)) + '</strong>' : 'Aucun code commun pour cette consultation.') + '</p>' +
        '<button type="button" class="fr-btn" data-vc="commun">' + (cc ? 'Changer le code commun' : 'Créer le code commun') + '</button>' +
        (cc ? '<p class="fr-text--sm">Changer le code invalide les votes déposés avec l\'ancien : à faire avant l\'ouverture du vote.</p>' : '');
    }
    if (niv.id === 'Code individuel') {
      var codes = codesDe(vc.consultation), utilises = codes.filter(function (x) { return x.Utilise; }).length;
      var lienForm = lienVote(cons);
      h += '<p class="fr-text--sm">Chaque code a un <strong>lien de vote personnel</strong> : le formulaire s\'ouvre avec le code déjà rempli (colonne <code>Code</code> du formulaire). Envoyez à chaque personne son propre lien.' +
        (lienForm ? '' : ' <strong>Pour obtenir ces liens, renseignez d\'abord le lien du formulaire de vote dans l\'onglet Publication.</strong>') + '</p>';
      h += '<div class="fr-input-group"><label class="fr-label" for="vc-destinataires">Destinataires<span class="fr-hint-text">Un nom ou une adresse par ligne : un code est créé pour chacun. Laissez vide pour créer un nombre de codes anonymes.</span></label>' +
        '<textarea class="fr-input" rows="4" id="vc-destinataires"></textarea></div>' +
        '<div class="fr-input-group"><label class="fr-label" for="vc-nombre">Nombre de codes anonymes</label><input class="fr-input" type="number" min="1" max="500" id="vc-nombre" value="10"></div>' +
        '<ul class="fr-btns-group fr-btns-group--inline-sm"><li><button type="button" class="fr-btn" data-vc="generer">Générer les codes</button></li>' +
        '<li><button type="button" class="fr-btn fr-btn--secondary" data-vc="csv"' + (codes.length ? '' : ' disabled') + '>Télécharger la liste (CSV)</button></li></ul>' +
        '<p class="fr-text--sm">' + codes.length + ' code' + (codes.length > 1 ? 's' : '') + ' pour cette consultation, ' + utilises + ' utilisé' + (utilises > 1 ? 's' : '') + '.</p>';
      if (codes.length) {
        var montres = codes.slice(0, 50);
        h += '<div class="fr-table fr-table--sm fr-table--no-caption"><table><caption>Codes et liens de vote</caption><thead><tr><th scope="col">Destinataire</th><th scope="col">Code</th><th scope="col">Utilisé</th><th scope="col">Lien personnel</th></tr></thead><tbody>' +
          montres.map(function (x) {
            var l = lienPersonnel(cons, x.Code);
            return '<tr><td>' + esc(x.Destinataire || '—') + '</td><td class="gd-code">' + esc(codeAffiche(x.Code)) + '</td><td>' + (x.Utilise ? 'oui' : 'non') + '</td><td>' +
              (l ? '<button type="button" class="fr-btn fr-btn--sm fr-btn--tertiary-no-outline" data-vc="copier" data-lien="' + esc(l) + '">Copier le lien</button>' : '—') + '</td></tr>';
          }).join('') + '</tbody></table></div>' +
          (codes.length > montres.length ? '<p class="fr-text--sm">Les ' + montres.length + ' premiers codes sont affichés ; la liste complète, avec les liens, est dans le fichier CSV.</p>' : '');
      }
    }
    if (vc.message) h += '<p class="fr-text--sm" role="status">' + esc(vc.message) + '</p>';
    h += '<p class="fr-text--sm"><strong>Protégez les données avec les règles d\'accès de Grist</strong> : la rubrique <em>Données</em> réserve la table <code>' + TABLE_CODES + '</code> aux propriétaires et pose les règles qui empêchent de voter au nom d\'une autre personne. ' + NOTE_REGLES + ' ' +
      (niv.id === 'Compte Grist' ? '' : 'Les points restent plafonnés comme dans l\'outil.') + '</p>';
    return h;
  }
  function redessinerReglages() { if (vc.zone) { vc.zone.innerHTML = (vc.rendu || reglagesPropres)(); brancherVoteControle(vc.zone); } }
  function brancherVoteControle(zone) {
    vc.zone = zone;
    if (zone.__brancheGD) return;   // les écouteurs sont posés une seule fois : le contenu de la zone, lui, est redessiné
    zone.__brancheGD = true;
    zone.addEventListener('change', function (e) {
      var t = e.target; vc.zone = zone; vc.rendu = zone.__rendu;
      if (t.id === 'vc-consultation') { vc.consultation = num(t.value); vc.message = null; redessinerReglages(); return; }
      if (t.id === 'vc-niveau') { changerNiveau(t.value); return; }
      if (t.hasAttribute('data-nc')) {
        nouveauChamp[t.getAttribute('data-nc')] = t.type === 'checkbox' ? t.checked : t.value;
        if (t.getAttribute('data-nc') === 'type') redessinerReglages();
        return;
      }
      if (t.hasAttribute('data-cp-requis')) {
        var cp = (brouillonReglages.champsPerso || []).filter(function (x) { return x.id === t.getAttribute('data-cp-requis'); })[0];
        if (cp) { cp.requis = t.checked; if (configLab) configLab.modifie(true); }
      }
    });
    zone.addEventListener('input', function (e) { var t = e.target; if (t.hasAttribute('data-nc') && t.type !== 'checkbox' && t.tagName !== 'SELECT') nouveauChamp[t.getAttribute('data-nc')] = t.value; });
    zone.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-vc], button[data-cp]'); if (!b || b.disabled) return;
      vc.zone = zone; vc.rendu = zone.__rendu;
      if (b.hasAttribute('data-cp')) {
        if (b.getAttribute('data-cp') === 'ajouter') ajouterChampPerso();
        else { brouillonReglages.champsPerso = (brouillonReglages.champsPerso || []).filter(function (x) { return x.id !== b.getAttribute('data-id'); }); if (configLab) configLab.modifie(true); redessinerReglages(); }
        return;
      }
      var a = b.getAttribute('data-vc');
      if (a === 'activer') activerVoteControle(b);
      else if (a === 'formulaire') creerFormulaireVote(b);
      else if (a === 'lien-vote') brancherLienVote(b);
      else if (a === 'depot-creer') creerFormulaireDepot(b);
      else if (a === 'depot-lien') brancherLienDepot(b);
      else if (a === 'generer') genererCodes();
      else if (a === 'commun') genererCodeCommun();
      else if (a === 'csv') telechargerCodes();
      else if (a === 'copier') {
        var l = b.getAttribute('data-lien');
        (navigator.clipboard ? navigator.clipboard.writeText(l) : Promise.reject()).then(function () { b.textContent = 'Lien copié'; }, function () { window.prompt('Lien de vote personnel', l); });
      }
    });
  }
  function rafraichirVC(msg) {
    vc.message = msg || null;
    return charger().then(redessinerReglages);
  }
  function activerVoteControle(b) {
    b.disabled = true;
    activerPromesse().then(function () { return rafraichirVC('Contrôle du vote activé. La table ' + TABLE_CODES + ' est réservée aux propriétaires (Réglages › Données).'); })
      .catch(function (err) { vc.message = 'Activation refusée par Grist : seuls les propriétaires du document le peuvent. (' + ((err && err.message) || err) + ')'; b.disabled = false; redessinerReglages(); });
  }
  function activerPromesse() {
    // Ordre imposé : les colonnes de saisie, la table des codes, puis les colonnes calculées qui les lisent.
    var acts = [];
    if (!colonne('Propositions', 'Sans_vote')) acts.push(['AddColumn', 'Propositions', 'Sans_vote', { type: 'Bool' }]);
    if (!colonne('Votes', 'Code')) acts.push(['AddColumn', 'Votes', 'Code', { type: 'Text' }]);
    if (!colonne('Votes', 'Courriel')) acts.push(['AddColumn', 'Votes', 'Courriel', { type: 'Text' }]);
    if (!colonne('Consultations', 'Identification')) acts.push(['AddColumn', 'Consultations', 'Identification', choix(NIVEAUX.map(function (n) { return n.id; }))]);
    if (!meta.tables.some(function (t) { return t.tableId === TABLE_CODES; })) {
      acts.push(['AddTable', TABLE_CODES, [{ id: 'Consultation', type: 'Ref:Consultations' }, { id: 'Destinataire', type: 'Text' }, { id: 'Code', type: 'Text' }]]);
    }
    var bu = colonne('Votes', 'Bulletin');
    if (!bu) acts.push(['AddColumn', 'Votes', 'Bulletin', { type: 'Text', isFormula: true, formula: FORMULE_BULLETIN }]);
    else if (bu.type !== 'Text' || bu.formula !== FORMULE_BULLETIN) acts.push(['ModifyColumn', 'Votes', 'Bulletin', { type: 'Text', isFormula: true, formula: FORMULE_BULLETIN }]);
    // Gel des votes publics à la clôture : numéro du dernier vote public reçu (noté par l'outil, voir gelerVotesPublics).
    if (!colonne('Consultations', 'Cloture_vote')) acts.push(['AddColumn', 'Consultations', 'Cloture_vote', { type: 'Int', label: 'Cloture_vote' }]);
    var va = colonne('Votes', 'Valide');
    if (!va) acts.push(['AddColumn', 'Votes', 'Valide', { type: 'Bool', isFormula: true, formula: FORMULE_VALIDE }]);
    else if (va.formula !== FORMULE_VALIDE) acts.push(['ModifyColumn', 'Votes', 'Valide', { type: 'Bool', isFormula: true, formula: FORMULE_VALIDE }]);
    // Table du formulaire public : les mêmes colonnes de saisie que Votes, sans Votant.
    if (!tableExiste(TABLE_PUBLICS)) {
      acts.push(['AddTable', TABLE_PUBLICS, [{ id: 'Consultation', type: 'Ref:Consultations' }, { id: 'Proposition', type: 'Ref:Propositions' },
        { id: 'Critere', type: 'Ref:Criteres' }, { id: 'Valeur', type: 'Numeric' }, { id: 'Code', type: 'Text' }, { id: 'Courriel', type: 'Text' },
        { id: 'Envoye_le', type: 'DateTime:Europe/Paris', isFormula: false, formula: 'NOW()' }]]);
    }
    var bp = colonne(TABLE_PUBLICS, 'Bulletin');
    if (!bp) acts.push(['AddColumn', TABLE_PUBLICS, 'Bulletin', { type: 'Text', isFormula: true, formula: FORMULE_BULLETIN_PUBLIC }]);
    else if (bp.formula !== FORMULE_BULLETIN_PUBLIC) acts.push(['ModifyColumn', TABLE_PUBLICS, 'Bulletin', { type: 'Text', isFormula: true, formula: FORMULE_BULLETIN_PUBLIC }]);
    var vp = colonne(TABLE_PUBLICS, 'Valide');
    if (!vp) acts.push(['AddColumn', TABLE_PUBLICS, 'Valide', { type: 'Bool', isFormula: true, formula: FORMULE_VALIDE_PUBLIC }]);
    else if (vp.formula !== FORMULE_VALIDE_PUBLIC) acts.push(['ModifyColumn', TABLE_PUBLICS, 'Valide', { type: 'Bool', isFormula: true, formula: FORMULE_VALIDE_PUBLIC }]);
    COLONNES_MASQUES.forEach(function (m) {
      var x = colonne(m[0], 'Resultats_masques');
      if (!x) acts.push(['AddColumn', m[0], 'Resultats_masques', { type: 'Bool', isFormula: true, formula: m[1] }]);
      else if (x.formula !== m[1]) acts.push(['ModifyColumn', m[0], 'Resultats_masques', { type: 'Bool', isFormula: true, formula: m[1] }]);
    });
    var ut = colonne(TABLE_CODES, 'Utilise');
    if (!ut) acts.push(['AddColumn', TABLE_CODES, 'Utilise', { type: 'Bool', isFormula: true, formula: FORMULE_UTILISE }]);
    else if (ut.formula !== FORMULE_UTILISE) acts.push(['ModifyColumn', TABLE_CODES, 'Utilise', { formula: FORMULE_UTILISE }]);
    return grist.docApi.applyUserActions(acts).then(function () {
      return Promise.all([grist.docApi.fetchTable('_grist_Tables'), grist.docApi.fetchTable('_grist_Tables_column')]).then(function (m) {
        meta.tables = lignesDepuisColonnes(m[0]); meta.colonnes = lignesDepuisColonnes(m[1]);
        var aff = actionsAffichageRefs();
        // Relire les colonnes : le contrôle n'est reconnu à jour (et la règle qui cache les votants n'est posée) qu'avec ces libellés.
        return aff.length ? grist.docApi.applyUserActions(aff).then(function () { return grist.docApi.fetchTable('_grist_Tables_column'); }).then(function (c) { meta.colonnes = lignesDepuisColonnes(c); }) : null;
      });
    }).then(function () { aclDonnees = null; return poserRegles(); });
  }
  // Les références affichent le titre (ou le nom) plutôt qu'un numéro : dans Grist, et dans le formulaire de vote public,
  // qui propose les choix avec ce libellé.
  function actionsAffichageRefs() {
    var aff = [];
    [['Propositions', 'Consultation', 'Consultations', 'Titre'], ['Criteres', 'Consultation', 'Consultations', 'Titre'], ['Votes', 'Consultation', 'Consultations', 'Titre'],
      ['Votes', 'Proposition', 'Propositions', 'Titre'], ['Votes', 'Critere', 'Criteres', 'Nom'], [TABLE_PUBLICS, 'Consultation', 'Consultations', 'Titre'], [TABLE_DEPOTS, 'Consultation', 'Consultations', 'Titre'],
      [TABLE_PUBLICS, 'Proposition', 'Propositions', 'Titre'], [TABLE_PUBLICS, 'Critere', 'Criteres', 'Nom'], ['Propositions', 'Reunie_avec', 'Propositions', 'Titre'], [TABLE_ARGUMENTS, 'Proposition', 'Propositions', 'Titre']].forEach(function (r) {
      var c = colonne(r[0], r[1]), v = colonne(r[2], r[3]);
      if (c && v && !c.visibleCol) { aff.push(['ModifyColumn', r[0], r[1], { visibleCol: v.id }]); aff.push(['SetDisplayFormula', r[0], null, c.id, '$' + r[1] + '.' + r[3]]); }
    });
    return aff;
  }
  // Un seul choix suffit : le contrôle du vote est installé au besoin, le niveau est enregistré, et pour une page publique
  // le formulaire de vote est créé. Il ne reste alors que la copie de son lien (Grist ne le donne pas aux widgets).
  function changerNiveau(valeur) {
    var cid = vc.consultation; if (!cid || !valeur) return;
    vc.message = 'Mise en place du vote…'; redessinerReglages();
    var pret = (controleInstalle() && controleAJour()) ? Promise.resolve() : activerPromesse();
    pret.then(function () { return grist.docApi.applyUserActions([['UpdateRecord', 'Consultations', cid, { Identification: valeur }]]); })
      .then(function () {
        // Le questionnaire de vote est commun à toutes les consultations : ses questions (code, courriel) dépendent du niveau de chacune.
        // Il est donc recréé ou mis à jour à chaque choix, y compris quand il existe déjà.
        if (valeur === 'Compte Grist' && !formulaireVotePublie()) return null;
        return creerFormulaireVoteAsync().then(function (ancien) { vc.etapeLien = !ancien || !lienVote(consultation(cid)); });
      })
      .then(function () { return rafraichirVC(valeur === 'Compte Grist' ? 'Enregistré : le vote se fait dans Grist, avec le compte de chaque personne.' : (vc.etapeLien ? 'Enregistré. Le formulaire de vote est prêt : il reste à copier son lien (étape ci-dessous).' : 'Enregistré. Pensez à mettre à jour le formulaire de vote.')); })
      .catch(function (err) { return rafraichirVC('Mise en place interrompue : ' + ((err && err.message) || err) + ' (réservé aux propriétaires du document). Ce qui a été fait est conservé ; recommencez le choix pour terminer.'); });
  }
  function genererCodeCommun() {
    var cid = vc.consultation; if (!cid) return;
    var deja = {}; (data.Codes_vote || []).forEach(function (x) { deja[x.Code] = 1; });
    var cc = codeCommunDe(cid), code = nouveauCode(deja);
    var act = cc ? ['UpdateRecord', TABLE_CODES, cc.id, { Code: code }] : ['AddRecord', TABLE_CODES, null, { Consultation: cid, Destinataire: CODE_COMMUN, Code: code }];
    grist.docApi.applyUserActions([act]).then(function () { return rafraichirVC('Code commun créé : ' + codeAffiche(code) + '.'); })
      .catch(function (err) { vc.message = 'Création refusée par Grist. (' + ((err && err.message) || err) + ')'; redessinerReglages(); });
  }
  function genererCodes() {
    var cid = vc.consultation; if (!cid) return;
    var zone = vc.zone, dest = (zone.querySelector('#vc-destinataires').value || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
    var n = dest.length || Math.max(1, Math.min(500, num(zone.querySelector('#vc-nombre').value) || 10));
    var deja = {}; (data.Codes_vote || []).forEach(function (x) { deja[x.Code] = 1; });
    var acts = [];
    for (var i = 0; i < n; i++) acts.push(['AddRecord', TABLE_CODES, null, { Consultation: cid, Destinataire: dest[i] || '', Code: nouveauCode(deja) }]);
    grist.docApi.applyUserActions(acts).then(function () { return rafraichirVC(n + ' code' + (n > 1 ? 's' : '') + ' créé' + (n > 1 ? 's' : '') + '.'); })
      .catch(function (err) { vc.message = 'Création refusée par Grist. (' + ((err && err.message) || err) + ')'; redessinerReglages(); });
  }
  // Un destinataire saisi « =… » ne doit pas devenir une formule dans le tableur.
  function celluleSure(v) { v = String(v == null ? '' : v); return /^[=+\-@\t\r]/.test(v) ? "'" + v : v; }
  function telechargerCodes() {
    var cons = consultation(vc.consultation);
    var lignes = [['Destinataire', 'Code', 'Utilisé', 'Lien de vote personnel']].concat(codesDe(vc.consultation).map(function (x) { return [x.Destinataire || '', codeAffiche(x.Code), x.Utilise ? 'oui' : 'non', lienPersonnel(cons, x.Code)]; }));
    var csv = '﻿' + lignes.map(function (l) { return l.map(function (v) { return '"' + celluleSure(v).replace(/"/g, '""') + '"'; }).join(';'); }).join('\r\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = 'codes-de-vote.csv';
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  // --- Champs personnalisés des propositions ---------------------------------

  var TYPES_CHAMP = [['court', 'Texte court'], ['long', 'Texte long'], ['choix', 'Choix dans une liste'], ['date', 'Date'], ['nombre', 'Nombre']];
  var nouveauChamp = { label: '', type: 'court', choix: '', requis: false };
  // Champs dont la colonne existe dans la table Propositions.
  function champsPerso() {
    return (Array.isArray(reglages.champsPerso) ? reglages.champsPerso : []).filter(function (c) {
      return c && /^[A-Za-z][A-Za-z0-9_]*$/.test(c.id || '') && c.label && (DEMO || colonne('Propositions', c.id));
    });
  }
  function identifiantChamp(lib) {
    var id = String(lib || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!id) return '';
    id = id.charAt(0).toUpperCase() + id.slice(1);
    return /^[0-9]/.test(id) ? 'C_' + id : id;
  }
  function valeurPerso(c, p) {
    var v = p[c.id];
    if (v === null || v === undefined || v === '') return '';
    return c.type === 'date' ? dateTexte(v) : String(v);
  }
  function champsPersoDepot(b, cle) {
    return champsPerso().map(function (c) {
      var id = 'd-' + c.id, o = { cle: cle, champ: c.id, requis: !!c.requis, large: c.type === 'long' };
      if (c.type === 'choix') return select(id, c.label + (c.requis ? ' (obligatoire)' : ''), b[c.id] || '', c.choix || [], { cle: cle, champ: c.id, vide: 'Choisir…', attrs: c.requis ? 'required' : '' });
      if (c.type === 'long') { o.multiligne = true; o.lignes = 4; }
      if (c.type === 'date') o.type = 'date';
      if (c.type === 'nombre') o.type = 'number';
      return champ(id, c.label, b[c.id] || '', o);
    }).join('');
  }
  function blocChampsPerso() {
    var b = brouillonReglages; b.champsPerso = b.champsPerso || [];
    var h = '<h2 class="fr-h5 fr-mt-4w">Champs supplémentaires des propositions</h2>' +
      '<p class="fr-text--sm">Ajoutez vos propres champs au dépôt d\'une proposition (par exemple « Budget estimé » ou « Public concerné »). Chaque champ devient une colonne de la table <code>Propositions</code>, créée à l\'enregistrement des réglages ; il apparaît dans le formulaire de dépôt et sur la fiche de la proposition. Retirer un champ des réglages ne supprime pas la colonne ni ses données.</p>';
    if (!b.champsPerso.length) h += '<p class="fr-text--sm"><em>Aucun champ supplémentaire.</em></p>';
    b.champsPerso.forEach(function (c) {
      var t = TYPES_CHAMP.filter(function (x) { return x[0] === c.type; })[0];
      h += '<div class="gd-champ-perso"><p class="fr-mb-1v"><strong>' + esc(c.label) + '</strong> · ' + esc(t ? t[1] : c.type) + ' · colonne <code>' + esc(c.id) + '</code>' +
        (DEMO || colonne('Propositions', c.id) ? '' : ' <span class="fr-badge fr-badge--sm fr-badge--info">Créée à l\'enregistrement</span>') + '</p>' +
        '<div class="fr-checkbox-group fr-checkbox-group--sm"><input type="checkbox" id="cp-req-' + esc(c.id) + '" data-cp-requis="' + esc(c.id) + '"' + (c.requis ? ' checked' : '') + '><label class="fr-label" for="cp-req-' + esc(c.id) + '">Obligatoire au dépôt</label></div>' +
        '<button type="button" class="fr-btn fr-btn--sm fr-btn--tertiary" data-cp="retirer" data-id="' + esc(c.id) + '">Retirer des réglages</button></div>';
    });
    var n = nouveauChamp;
    h += '<h3 class="fr-h6 fr-mt-2w">Ajouter un champ</h3><div class="gd-champ-perso">' +
      '<div class="fr-input-group"><label class="fr-label" for="nc-label">Libellé</label><input class="fr-input" id="nc-label" data-nc="label" value="' + esc(n.label) + '"></div>' +
      '<div class="fr-select-group"><label class="fr-label" for="nc-type">Type</label><select class="fr-select" id="nc-type" data-nc="type">' +
      TYPES_CHAMP.map(function (t) { return '<option value="' + t[0] + '"' + (t[0] === n.type ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') + '</select></div>' +
      (n.type === 'choix' ? '<div class="fr-input-group"><label class="fr-label" for="nc-choix">Valeurs possibles<span class="fr-hint-text">Une par ligne.</span></label><textarea class="fr-input" rows="3" id="nc-choix" data-nc="choix">' + esc(n.choix) + '</textarea></div>' : '') +
      '<div class="fr-checkbox-group fr-checkbox-group--sm"><input type="checkbox" id="nc-requis" data-nc="requis"' + (n.requis ? ' checked' : '') + '><label class="fr-label" for="nc-requis">Obligatoire au dépôt</label></div>' +
      '<button type="button" class="fr-btn fr-btn--sm fr-mt-1w" data-cp="ajouter">Ajouter ce champ</button></div>';
    return h;
  }
  function ajouterChampPerso() {
    var b = brouillonReglages; b.champsPerso = b.champsPerso || [];
    var n = nouveauChamp, label = String(n.label || '').trim();
    function refus(t) { if (configLab) configLab.message('error', t); }
    if (!label) { refus('Indiquez le libellé du champ.'); return; }
    var id = identifiantChamp(label);
    if (!id) { refus('Le libellé doit contenir au moins une lettre ou un chiffre.'); return; }
    if (colonne('Propositions', id) || b.champsPerso.some(function (c) { return c.id === id; })) { refus('Le nom de colonne « ' + id + ' » est déjà pris : choisissez un autre libellé.'); return; }
    var choix = String(n.choix || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
    if (n.type === 'choix' && !choix.length) { refus('Indiquez au moins une valeur possible pour un champ « Choix ».'); return; }
    b.champsPerso.push({ id: id, label: label, type: n.type, requis: !!n.requis, choix: n.type === 'choix' ? choix : [] });
    nouveauChamp = { label: '', type: 'court', choix: '', requis: false };
    if (configLab) { configLab.modifie(true); configLab.message('info', 'Champ « ' + label + ' » ajouté. Enregistrez les réglages pour créer la colonne dans Grist.'); }
    redessinerReglages();
  }
  function defColonnePerso(c) {
    var d = { type: c.type === 'date' ? 'Date' : c.type === 'nombre' ? 'Numeric' : c.type === 'choix' ? 'Choice' : 'Text', label: c.label };
    if (c.type === 'choix') d.widgetOptions = JSON.stringify({ choices: c.choix || [] });
    return d;
  }
  function colonnesChampsPerso(b) {
    var acts = [];
    (b.champsPerso || []).forEach(function (c) {
      if (!c || !/^[A-Za-z][A-Za-z0-9_]*$/.test(c.id || '')) return;
      if (!colonne('Propositions', c.id)) acts.push(['AddColumn', 'Propositions', c.id, defColonnePerso(c)]);
      // Le formulaire de dépôt public reçoit les mêmes champs dans sa propre table.
      if (tableExiste(TABLE_DEPOTS) && !colonne(TABLE_DEPOTS, c.id)) acts.push(['AddColumn', TABLE_DEPOTS, c.id, defColonnePerso(c)]);
    });
    return acts;
  }

  // Réglages › Données (commun/donnees.js) : tables partagées, règles d'accès proposées.
  // Rien n'est modifié sans un clic d'un propriétaire.
  var PARTAGE = [['Votants', 'aucun : séparée de Personnes à dessein', 'liste des personnes qui ont voté ; la page publique ne la lit jamais (secret du vote)'],
    ['Votes', 'aucun', 'votes et soutiens faits dans Grist, au nom du compte (protégés par les règles d\'accès)'],
    [TABLE_PUBLICS, 'grist-questionnaire (formulaire de vote public branché sur cette table)', 'votes envoyés par le formulaire public, reconnus par code ou courriel'],
    [TABLE_DEPOTS, 'grist-questionnaire (formulaire de dépôt public branché sur cette table)', 'propositions envoyées par le formulaire public, en attente de modération : « Rendre visible » les copie dans Propositions'],
    [TABLE_ARGUMENTS, 'aucun', 'facultative : arguments pour et points d\'attention, écrits au nom du compte et relus avant affichage'],
    ['Projets', 'grist-projet (banque des projets)', 'facultative : une proposition retenue peut y devenir un projet (bouton « Lancer un projet » dans Résultats et suites)']];
  var REGLES_ACCES = [
    { table: 'Votes', cols: '*', formule: 'user.Access != OWNER and newRec.Votant != user.Email', droits: '-CU',
      memo: 'Un vote est enregistré au nom de la personne connectée', effet: 'un vote est toujours enregistré au nom de la personne connectée' },
    { table: 'Votes', cols: '*', formule: 'user.Access != OWNER and rec.Votant != user.Email', droits: '-UD',
      memo: 'On ne modifie ni ne retire le vote d\'une autre personne', effet: 'on ne modifie ni ne retire le vote d\'une autre personne (supprimer un critère qui a reçu des votes devient réservé aux propriétaires)' },
    { table: 'Votants', cols: '*', formule: 'user.Access != OWNER and newRec.Email != user.Email', droits: '-CU',
      memo: 'Chaque personne ne s\'inscrit qu\'à son nom', effet: 'chaque personne ne s\'inscrit qu\'à son nom' },
    { table: 'Votants', cols: '*', formule: 'user.Access != OWNER and rec.Email != user.Email', droits: '-UD',
      memo: 'On ne modifie pas l\'inscription d\'une autre personne', effet: 'on ne modifie pas l\'inscription d\'une autre personne' },
    { table: TABLE_CODES, cols: '*', formule: 'user.Access != OWNER', droits: '-CRUD',
      memo: 'Les codes de vote sont réservés aux propriétaires du document.', effet: 'les codes de vote ne sont lus et créés que par les propriétaires (le contrôle des votes par Grist continue de fonctionner)' },
    { table: TABLE_PUBLICS, cols: 'Code,Courriel', formule: 'user.Access != OWNER', droits: '-R',
      memo: 'Les codes et adresses saisis dans le formulaire de vote sont réservés aux propriétaires', effet: 'les codes et adresses saisis dans le formulaire de vote ne sont lus que par les propriétaires' },
    { table: TABLE_PUBLICS, cols: '*', formule: 'user.Access != OWNER', droits: '-UD',
      memo: 'Les votes du formulaire public ne sont modifiés ou retirés que par les propriétaires', effet: 'les votes du formulaire public ne sont modifiés ou retirés que par les propriétaires' },
    { table: TABLE_DEPOTS, cols: '*', formule: 'user.Access != OWNER and user.Access != EDITOR', droits: '-UD',
      memo: 'Les dépôts du formulaire public ne sont modifiés ou retirés que par les personnes qui gèrent', effet: 'les propositions du formulaire public ne sont modifiées ou retirées que par les propriétaires et les éditeurs' },
    { table: TABLE_DEPOTS, cols: '*', formule: 'not user.IsLoggedIn', droits: '-R',
      memo: 'Les dépôts en attente de modération ne sont pas lisibles sans compte', effet: 'les propositions en attente de modération ne sont pas lisibles sans compte (document public)' },
    { table: 'Votants', cols: 'Email,Nom', formule: 'not user.IsLoggedIn', droits: '-R',
      memo: 'La liste des votants n\'est pas lisible sans compte', effet: 'les noms et adresses des votants ne sont pas lisibles sans compte (document public)' }];
  REGLES_ACCES.push(
    { table: TABLE_ARGUMENTS, cols: '*', formule: 'user.Access != OWNER and newRec.Depose_par != user.Email', droits: '-C',
      memo: 'Un argument est enregistré au nom de la personne connectée', effet: 'un argument est toujours enregistré au nom de la personne connectée' },
    { table: TABLE_ARGUMENTS, cols: '*', formule: 'user.Access != OWNER and rec.Depose_par != user.Email', droits: '-D',
      memo: 'On ne supprime pas l\'argument d\'une autre personne', effet: 'on ne supprime pas l\'argument d\'une autre personne : la personne qui gère peut l\'écarter' },
    { table: TABLE_ARGUMENTS, cols: 'Texte,Sens,Proposition,Partage,Depose_par,Auteur', formule: 'user.Access != OWNER and rec.Depose_par != user.Email', droits: '-U',
      memo: 'On ne modifie pas l\'argument d\'une autre personne', effet: 'on ne réécrit pas l\'argument d\'une autre personne' },
    { table: TABLE_ARGUMENTS, cols: 'Depose_par', formule: 'not user.IsLoggedIn', droits: '-R',
      memo: 'L\'adresse des auteurs d\'arguments n\'est pas lisible sans compte', effet: 'l\'adresse des auteurs d\'arguments n\'est pas lisible sans compte (document public)' },
    { table: TABLE_ARGUMENTS, cols: '*', formule: 'not user.IsLoggedIn and rec.Etat != "Affiché"', droits: '-R',
      memo: 'Les arguments à relire ou écartés ne sont pas lisibles sans compte', effet: 'les arguments à relire ou écartés ne sont pas lisibles sans compte (document public)' });
  // Masquer Votes.Votant aux visiteurs sans compte n'est possible qu'une fois les votes faits dans Grist reconnus par un numéro
  // (formule Bulletin à jour) : sinon la page publique ne pourrait plus les compter.
  var REGLE_VOTANT = { table: 'Votes', cols: 'Votant,Code,Courriel', formule: 'not user.IsLoggedIn', droits: '-R',
    memo: 'Les votants et les codes ne sont pas lisibles sans compte', effet: 'l\'adresse des votants, les codes et les courriels saisis ne sont pas lisibles sans compte (document public) ; la page publique compte les votes par leur numéro' };
  // Les votes d'une consultation dont les résultats sont retenus ne sont pas envoyés aux personnes qui ne gèrent pas le document.
  // Les éditeurs gardent la lecture : ils voteraient à l'aveugle sur leurs propres votes et ne pourraient plus gérer la consultation.
  function reglesMasques() {
    var qui = 'user.Access != OWNER and user.Access != EDITOR and rec.Resultats_masques';
    return [
      { table: 'Votes', cols: '*', formule: qui + ' and rec.Votant != user.Email', droits: '-R',
        memo: 'Les votes sont retenus jusqu\'à la clôture', effet: 'quand les résultats ne sont pas visibles « Toujours », les votes ne sont lus que par les propriétaires et les éditeurs jusqu\'à la clôture' },
      { table: TABLE_PUBLICS, cols: '*', formule: qui, droits: '-R',
        memo: 'Les votes du formulaire public sont retenus jusqu\'à la clôture', effet: 'même protection pour les votes du formulaire public : la page publique ne reçoit aucun vote avant la clôture' }
    ].filter(function (x) { return colonne(x.table, 'Resultats_masques'); });
  }
  function reglesAcces() { return REGLES_ACCES.concat(reglesMasques(), controleAJour() ? [REGLE_VOTANT] : []); }
  var NOTE_REGLES = 'Un formulaire Grist publié peut écrire toutes les colonnes de sa table, sans tenir compte des règles d\'accès : publiez le formulaire de vote sur <code>' + TABLE_PUBLICS + '</code>, jamais sur <code>Votes</code>, et le formulaire de dépôt sur <code>' + TABLE_DEPOTS + '</code>, jamais sur <code>Propositions</code>. Ne masquez jamais les colonnes <code>Bulletin</code> ni <code>Valide</code> : l\'outil en a besoin pour compter les votes. Après la pose des règles, testez un vote en navigation privée.';
  // Colonnes de lien facultatives vers l'annuaire (grist-annuaire, grist-projet) : le texte saisi est gardé.
  var LIENS = window.DonneesLab && DonneesLab.lienStructure ? [
    DonneesLab.lienPersonne('Propositions', 'Auteur', 'relie l\'auteur déclaré de la proposition à sa fiche'),
    DonneesLab.lienStructure('Propositions', 'Structure', 'relie la structure déclarée de la proposition à sa fiche (par son nom ou son sigle)'),
    DonneesLab.lienEmail('Votants', 'Email', 'Personne_fiche', 'relie chaque votant à sa fiche de l\'annuaire par son adresse : participation par structure, sans rien changer au vote')] : [];
  var aclDonnees = null;
  function optionsDonnees() { return { demo: DEMO, tables: TABLES.concat([TABLE_CODES, TABLE_PUBLICS, TABLE_DEPOTS, TABLE_ARGUMENTS].filter(tableExiste)), partage: PARTAGE, regles: reglesAcces(), anciens: [], noteRegles: NOTE_REGLES, liens: LIENS }; }
  function rendreDonnees(zone) {
    if (!window.DonneesLab) { zone.innerHTML = ''; return; }
    if (!DEMO && !aclDonnees) DonneesLab.lire().then(function (a) { aclDonnees = a; if (configLab) configLab.rafraichir('donnees'); });
    zone.innerHTML = DonneesLab.html(aclDonnees, meta, optionsDonnees());
    if (zone.getAttribute('data-branche')) return;
    zone.setAttribute('data-branche', '1');
    zone.addEventListener('click', function (e) {
      var b = e.target.closest('[data-donnees]');
      if (!b || b.disabled) return;
      b.disabled = true;
      var regles = b.getAttribute('data-donnees') === 'regles';
      (regles ? DonneesLab.installerRegles(aclDonnees, meta, reglesAcces(), []) : DonneesLab.ajouterLiens(meta, LIENS).then(function (n) { return charger().then(function () { return n; }); })).then(function (n) {
        aclDonnees = null;
        if (configLab) configLab.message('success', regles ? n + ' règle(s) d\'accès installée(s). Grist recharge le document.' : n + ' colonne(s) de lien ajoutée(s).');
        if (configLab) configLab.rafraichir('donnees');
      }).catch(function (err) {
        b.disabled = false;
        if (configLab) configLab.message('error', 'Modification refusée par Grist : seuls les propriétaires du document le peuvent. (' + ((err && err.message) || err) + ')');
      });
    });
  }
  function poserRegles() {
    if (DEMO || PUBLIC || !window.DonneesLab) return Promise.resolve(null);
    return DonneesLab.lire().then(function (acl) { return DonneesLab.installerRegles(acl, meta, reglesAcces(), []); }).catch(function () { return null; });
  }

  var configLab = null, avantApercu = null;
  function monterCoque() {
    var z = document.getElementById('gd-coque');
    if (configLab || !z || !window.ConfigLab) return;
    brouillonReglages = JSON.parse(JSON.stringify(reglages || {}));
    brouillonReglages.page = brouillonReglages.page || { marque: 'République\nfrançaise', titre: 'Consultations', pied: { accessibilite: '' } };
    configLab = window.ConfigLab.monter(z, {
      nom: 'Widget consultation',
      outil: 'grist-consultation', detail: true,
      vue: { libelle: 'Consultations', element: app },
      ongletInitial: route().vue === 'reglages' ? 'reglages' : 'vue',
      page: brouillonReglages.page,
      onglets: [{ id: 'reglages', libelle: 'Général', rendre: function (zone) { zone.__rendu = reglagesPropres; zone.innerHTML = reglagesPropres(); brancherVoteControle(zone); } },
        { id: 'propositions', libelle: 'Propositions', rendre: function (zone) { zone.__rendu = reglagesPropositions; zone.innerHTML = reglagesPropositions(); brancherVoteControle(zone); } },
        { id: 'votes', libelle: 'Votes et dépôts', rendre: function (zone) { zone.__rendu = ongletVotes; zone.innerHTML = ongletVotes(); brancherVoteControle(zone); } },
        { id: 'donnees', libelle: 'Données', rendre: rendreDonnees }],
      // Aperçu réel : l'outil lui-même s'affiche sous l'en-tête, avec les listes en cours de saisie (même non enregistrées).
      surApercu: function (ouvert) {
        if (ouvert && configLab && configLab.estModifie() && brouillonReglages) {
          avantApercu = reglages;
          var d = JSON.parse(JSON.stringify(brouillonReglages)); d.listes = d.listes || {};
          LISTES_REGLABLES.forEach(function (l) {
            var n = document.getElementById('rg-' + l[0]); if (!n) return;
            var v = n.value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
            if (!v.length || v.join('|') === DEFAUTS[l[0]].join('|')) delete d.listes[l[0]]; else d.listes[l[0]] = v;
          });
          appliquerReglages(d); rendre();
        } else if (!ouvert && avantApercu) { appliquerReglages(avantApercu); avantApercu = null; rendre(); }
      },
      publication: { mode: 'connecte', adresseWidget: location.href.split('#')[0].split('?')[0],
        publier: {
          lienDoc: (brouillonReglages.publication && brouillonReglages.publication.lienDoc) || '',
          texte: 'Les consultations, propositions, résultats et suites données s\'affichent en page complète, sans compte Grist, en lecture seule. Les adresses de courriel des votants ne sont jamais lues par la page publique, mais protégez-les aussi dans les permissions avancées du document.',
          champs: [{ libelle: 'Lien du questionnaire de vote (facultatif)', aide: 'La page publique propose un bouton « Voter » vers ce lien. Avec grist-questionnaire, collez le lien DSFR du questionnaire de vote suivi de &pre_Consultation={consultation} : la consultation est déjà choisie. {consultation} est remplacé par le numéro de la consultation.',
            exemple: 'https://lab17bis.github.io/grist-questionnaire/v1/formulaire.html?grist=…&pre_Consultation={consultation}', valeur: (brouillonReglages.publication && brouillonReglages.publication.lienVote) || '' },
            { libelle: 'Lien du questionnaire de dépôt (facultatif)', aide: 'La page publique propose un bouton « Déposer une proposition » vers ce lien quand une consultation accepte les dépôts. Il est enregistré tout seul quand vous créez le formulaire de dépôt (Réglages › Votes et dépôts). {consultation} est remplacé par le numéro de la consultation.',
              exemple: 'https://lab17bis.github.io/grist-questionnaire/v1/formulaire.html?grist=…&pre_Consultation={consultation}', valeur: (brouillonReglages.publication && brouillonReglages.publication.lienDepot) || '' }],
          construire: function (l) { return window.GristPublic ? window.GristPublic.lien(location.href.split('#')[0].split('?')[0], { doc: l, table: 'Consultations' }) : null; },
          surChangement: function (l, champs) { brouillonReglages.publication = { lienDoc: l, lienVote: (champs && champs[0] && champs[0].valeur) || '', lienDepot: (champs && champs[1] && champs[1].valeur) || '' }; }
        } },
      surEnregistrer: enregistrerReglages
    });
  }
  function enregistrerReglages() {
    var b = brouillonReglages;
    if (DEMO) { if (configLab) configLab.message('info', 'Mode démonstration : rien n\'est enregistré. Dans Grist, les réglages sont enregistrés dans le document.'); return; }
    LISTES_REGLABLES.forEach(function (l) {
      var v = document.getElementById('rg-' + l[0]).value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
      if (!v.length || v.join('|') === DEFAUTS[l[0]].join('|')) delete b.listes[l[0]]; else b.listes[l[0]] = v;
    });
    var cd = document.getElementById('rg-demo');
    if (cd) { if (cd.checked) b.demonstration = true; else delete b.demonstration; }
    var actions = colonnesChampsPerso(b);
    var nomCol = meta.nomColConfig || NOM_COLONNE_CONFIG;
    if (!meta.colConfig) actions.push(['AddColumn', 'Consultations', nomCol, { type: 'Text', label: nomCol }]);
    actions.push(['ModifyColumn', 'Consultations', nomCol, { description: JSON.stringify(b) }]);
    LISTES_REGLABLES.forEach(function (l) {
      var c = colonne(l[2], l[3]);
      if (!c || !/^Choice/.test(c.type)) return;
      var o = {}; try { o = JSON.parse(c.widgetOptions || '{}'); } catch (e) { o = {}; }
      o.choices = b.listes[l[0]] || DEFAUTS[l[0]];
      actions.push(['ModifyColumn', l[2], l[3], { widgetOptions: JSON.stringify(o) }]);
    });
    grist.docApi.applyUserActions(actions).then(function () {
      return Promise.all([grist.docApi.fetchTable('_grist_Tables'), grist.docApi.fetchTable('_grist_Tables_column')]).then(function (m) { meta.tables = lignesDepuisColonnes(m[0]); meta.colonnes = lignesDepuisColonnes(m[1]); });
    }).then(function () {
      meta.colConfig = true; meta.nomColConfig = nomCol; appliquerReglages(b);
      resynchroniserQuestionnaireDepot();
      if (configLab) { configLab.enregistre(); configLab.message('success', 'Réglages enregistrés.'); }
      rendre();
      // Les liens de vote personnels (Réglages) dépendent du lien de vote réglé dans Publication.
      redessinerReglages();
    }).catch(function (err) {
      if (configLab) configLab.message('error', 'Enregistrement impossible : seuls les propriétaires du document peuvent modifier les réglages. (' + ((err && err.message) || err) + ')');
    });
  }
  function colonne(t, c) {
    var tb = meta.tables.filter(function (x) { return x.tableId === t; })[0];
    return tb && meta.colonnes.filter(function (x) { return x.parentId === tb.id && x.colId === c; })[0];
  }

  // ---------------------------------------------------------------------------
  // Installation : création des tables manquantes, exemple facultatif
  // ---------------------------------------------------------------------------

  function choix(l) { return { type: 'Choice', widgetOptions: JSON.stringify({ choices: l }) }; }
  function schema() {
    return {
      Consultations: [['Titre', { type: 'Text' }], ['Question', { type: 'Text' }], ['Description', { type: 'Text' }], ['Mode', choix(MODES)], ['Phase', choix(PHASES)],
        ['Echeance', { type: 'Date' }], ['Resultats', choix(VISIBILITES)], ['Points', { type: 'Int' }], ['Max_par_proposition', { type: 'Int' }], ['Publique', { type: 'Bool' }], ['Arguments', choix(ARGUMENTS_MODES)], [NOM_COLONNE_CONFIG, { type: 'Text' }]],
      Propositions: [['Consultation', { type: 'Ref:Consultations' }], ['Titre', { type: 'Text' }], ['Description', { type: 'Text' }], ['Type', choix(L.types)],
        ['Auteur', { type: 'Text' }], ['Structure', { type: 'Text' }], ['Lien', { type: 'Text' }], ['Image', { type: 'Text' }], ['Illustration', { type: 'Attachments' }],
        ['Statut', choix(L.statuts)], ['Suite', { type: 'Text' }], ['Masquee', { type: 'Bool' }], ['Sans_vote', { type: 'Bool' }], ['Theme', { type: 'Text', label: 'Thème' }], ['Reunie_avec', { type: 'Ref:Propositions', label: 'Réunie avec' }],
        ['Deposee_par', { type: 'Text', isFormula: false, formula: 'user.Name' }], ['Deposee_le', { type: 'DateTime:Europe/Paris', isFormula: false, formula: 'NOW()' }]],
      Criteres: [['Consultation', { type: 'Ref:Consultations' }], ['Nom', { type: 'Text' }], ['Description', { type: 'Text' }], ['Poids', { type: 'Numeric' }]],
      Votes: [['Consultation', { type: 'Ref:Consultations' }], ['Proposition', { type: 'Ref:Propositions' }], ['Critere', { type: 'Ref:Criteres' }], ['Valeur', { type: 'Numeric' }],
        ['Votant', { type: 'Text', isFormula: false, formula: 'user.Email' }], ['Vote_le', { type: 'DateTime:Europe/Paris', isFormula: false, formula: 'NOW()' }]],
      Votants: [['Email', { type: 'Text', isFormula: false, formula: 'user.Email' }], ['Nom', { type: 'Text', isFormula: false, formula: 'user.Name' }]]
    };
  }
  function tablesManquantes() {
    var ids = meta.tables.map(function (t) { return t.tableId; });
    // Page publique : la table des votants n'est jamais lue, elle peut être masquée par les règles d'accès.
    return TABLES.filter(function (t) { return ids.indexOf(t) < 0 && !(PUBLIC && t === 'Votants'); });
  }
  // Tables du même nom déjà présentes (créées à la main ou par un autre outil) :
  // le widget les garde et leur ajoute seulement les colonnes qui leur manquent.
  // La colonne des réglages n'en fait pas partie : elle est créée au premier enregistrement.
  // Colonnes facultatives : leur absence ne gêne rien (le widget s'en passe) ; elles sont ajoutées à la demande, depuis l'onglet Gérer.
  // Publique : sans elle, toutes les consultations sont publiques.
  var FACULTATIVES = ['Consultations.Publique', 'Consultations.Arguments', 'Propositions.Theme', 'Propositions.Reunie_avec'];
  function colonnesManquantes() {
    if (DEMO || PUBLIC || !meta.tables.length) return [];
    // Colonnes que la personne n'a pas le droit de lire : Grist en masque le nom, on ne peut pas dire ce qui manque.
    if ((meta.colonnes || []).some(function (c) { return !c.colId; })) return [];
    var sch = schema(), absentes = tablesManquantes(), r = [];
    TABLES.forEach(function (t) {
      if (absentes.indexOf(t) >= 0) return;
      sch[t].forEach(function (c) { if (c[0] !== NOM_COLONNE_CONFIG && FACULTATIVES.indexOf(t + '.' + c[0]) < 0 && !colonne(t, c[0])) r.push({ table: t, id: c[0], def: c[1] }); });
    });
    return r;
  }
  var CONSEIL_RENOMMER = 'Si l\'une de vos colonnes contient déjà cette information sous un autre nom (par exemple <code>Nom</code> au lieu de <code>Titre</code>), renommez-la d\'abord dans Grist avec le nom attendu : ses données seront reprises.';
  function blocColonnesManquantes() {
    var m = colonnesManquantes();
    if (!m.length) return '';
    return '<div class="fr-alert fr-alert--warning fr-mb-3w"><h2 class="fr-alert__title">Des colonnes attendues manquent dans vos tables</h2>' +
      '<p>' + m.map(function (c) { return '<code>' + esc(c.table + '.' + c.id) + '</code>'; }).join(', ') + '. Sans elles, le widget ne peut ni afficher ni enregistrer ces informations.</p>' +
      '<p class="fr-text--sm">' + CONSEIL_RENOMMER + ' Sinon, ajoutez-les : rien n\'est renommé ni supprimé. À faire par un propriétaire du document.</p>' +
      '<button type="button" class="fr-btn fr-btn--sm" data-action="completer-colonnes">Ajouter les colonnes manquantes</button></div>';
  }
  function actionsColonnesManquantes() {
    return colonnesManquantes().map(function (c) { return ['AddColumn', c.table, c.id, Object.assign({}, c.def)]; });
  }
  // Ajoute une colonne facultative. Les consultations déjà présentes passent à « vrai » : rien ne change pour l'existant.
  function ajouterColonne(tc) {
    var t = tc.split('.')[0], id = tc.split('.')[1];
    var def = schema()[t].filter(function (c) { return c[0] === id; })[0][1];
    var acts = [['AddColumn', t, id, Object.assign({}, def)]], ids = (data[t] || []).map(function (l) { return l.id; });
    if (ids.length) { var vals = {}; vals[id] = ids.map(function () { return true; }); acts.push(['BulkUpdateRecord', t, ids, vals]); }
    grist.docApi.applyUserActions(acts).then(function () {
      etat.alerte = { type: 'success', texte: 'Colonne ' + id + ' ajoutée.' };
      return charger();
    }).then(rendre).catch(function (err) {
      etat.alerte = { type: 'error', texte: 'Ajout impossible : seuls les propriétaires du document peuvent ajouter des colonnes. (' + ((err && err.message) || err) + ')' };
      rendre();
    });
  }
  function completerColonnes() {
    var a = actionsColonnesManquantes();
    if (!a.length) return;
    grist.docApi.applyUserActions(a).then(function () {
      etat.alerte = { type: 'success', texte: a.length + ' colonne(s) ajoutée(s).' };
      return charger();
    }).then(rendre).catch(function (err) {
      etat.alerte = { type: 'error', texte: 'Ajout impossible : seuls les propriétaires du document peuvent ajouter des colonnes. (' + ((err && err.message) || err) + ')' };
      rendre();
    });
  }
  function vueInstallation() {
    var manquantes = tablesManquantes(), presentes = TABLES.filter(function (t) { return manquantes.indexOf(t) < 0; });
    return '<h1 class="fr-h3">Installer l\'outil de consultation dans ce document</h1>' + blocAlerte() +
      '<p>Le widget a besoin des tables ' + manquantes.map(function (t) { return '<code>' + t + '</code>'; }).join(', ') + '. Il peut les créer pour vous.' +
      (presentes.length ? ' Les tables déjà présentes (' + presentes.map(function (t) { return '<code>' + t + '</code>'; }).join(', ') + ') sont gardées : le widget leur ajoute seulement les colonnes qui leur manquent, rien n\'est renommé ni supprimé.</p><p class="fr-text--sm">' + CONSEIL_RENOMMER + '</p>' : ' Les tables existantes ne sont pas modifiées.</p>') +
      '<p class="fr-text--sm">À faire par un propriétaire du document. Le widget doit avoir l\'accès complet au document.</p>' +
      '<ul class="fr-btns-group fr-btns-group--inline-md"><li><button type="button" class="fr-btn" data-installer="vide">Créer les tables</button></li>' +
      '<li><button type="button" class="fr-btn fr-btn--secondary" data-installer="exemple">Créer les tables avec un exemple fictif</button></li></ul>';
  }
  function installer(avecExemple) {
    var sch = schema(), actions = [];
    tablesManquantes().forEach(function (t) { actions.push(['AddTable', t, sch[t].map(function (c) { return Object.assign({ id: c[0] }, c[1]); })]); });
    actions = actions.concat(actionsColonnesManquantes());
    return grist.docApi.applyUserActions(actions).then(function () {
      return Promise.all([grist.docApi.fetchTable('_grist_Tables'), grist.docApi.fetchTable('_grist_Tables_column')]).then(function (m) {
        meta.tables = lignesDepuisColonnes(m[0]); meta.colonnes = lignesDepuisColonnes(m[1]);
        var aff = actionsAffichageRefs();
        return aff.length ? grist.docApi.applyUserActions(aff) : null;
      });
    }).then(function () {
      if (!avecExemple) return null;
      return fetch('exemples/demo.json').then(function (r) { return r.json(); }).then(function (json) {
        var auj = aujourdhui(), ex = [];
        // Les votes fictifs ne sont pas copiés : ils seraient attribués à la personne qui installe.
        ['Consultations', 'Propositions', 'Criteres'].forEach(function (t) {
          var lignes = json[t] || [];
          if (!lignes.length) return;
          var cols = {};
          sch[t].forEach(function (c) { if (c[0] !== NOM_COLONNE_CONFIG && c[0] !== 'Illustration' && c[1].isFormula !== false) cols[c[0]] = []; });
          lignes.forEach(function (l) {
            Object.keys(cols).forEach(function (k) {
              var v = l[k];
              if (typeof v === 'string' && /^J[+-]\d+$/.test(v)) v = auj + 86400 * (+v.slice(1));
              if (k === 'Image' && v && !/^https?:/.test(v)) v = new URL(v, location.href).href;
              if (v === undefined && k === 'Publique') v = true;
              if (v === undefined) v = sch[t].filter(function (c) { return c[0] === k; })[0][1].type === 'Bool' ? false : null;
              cols[k].push(v);
            });
          });
          ex.push(['BulkAddRecord', t, lignes.map(function (l) { return l.id; }), cols]);
        });
        return grist.docApi.applyUserActions(ex);
      });
    }).then(function () {
      etat.alerte = { type: 'success', texte: 'Outil installé.' + (avecExemple ? ' L\'exemple fictif est chargé (sans votes) : supprimez ses lignes quand vous voulez.' : '') + ' Les règles d\'accès proposées sont posées en même temps : vérifiez-les dans Réglages › Données.' };
      return charger();
    }).then(identifier).then(poserRegles).then(rendre).catch(function (err) {
      etat.alerte = { type: 'error', texte: 'Installation impossible : seuls les propriétaires du document peuvent créer des tables. (' + ((err && err.message) || err) + ')' };
      rendre();
    });
  }

  // ---------------------------------------------------------------------------
  // Événements
  // ---------------------------------------------------------------------------

  function cidCourant() { var r = route(); return r.id; }

  function voter(c, pid, mode, sens) {
    if (!soumise((idx.Propositions || {})[pid])) return;
    var v = monVote(c.id, pid), acts = [], msg = '';
    if (reunieA(idx.Propositions[pid]) && !v) return;
    if (mode === 'soutien') {
      if (v) { acts.push(['RemoveRecord', 'Votes', v.id]); msg = 'Soutien retiré.'; }
      else { acts.push(['AddRecord', 'Votes', null, { Consultation: c.id, Proposition: pid, Valeur: 1 }]); msg = 'Soutien enregistré.'; }
    } else if (mode === 'choix') {
      mesVotes(c.id).forEach(function (x) { acts.push(['RemoveRecord', 'Votes', x.id]); });
      if (!v) acts.push(['AddRecord', 'Votes', null, { Consultation: c.id, Proposition: pid, Valeur: 1 }]);
      msg = v ? 'Choix retiré.' : 'Choix enregistré.';
    } else if (mode === 'points') {
      var mes = v ? nombre(v.Valeur) : 0, reste = budget(c) - pointsUtilises(c);
      if (sens > 0 && (reste <= 0 || mes >= maxParProposition(c))) return;
      if (sens < 0 && !mes) return;
      var n = mes + sens;
      if (!v) acts.push(['AddRecord', 'Votes', null, { Consultation: c.id, Proposition: pid, Valeur: n }]);
      else if (n <= 0) acts.push(['RemoveRecord', 'Votes', v.id]);
      else acts.push(['UpdateRecord', 'Votes', v.id, { Valeur: n }]);
    }
    executer(acts, msg);
  }

  app.addEventListener('click', function (e) {
    var el = e.target.closest('button');
    if (!el || el.disabled) return;
    var a = el.getAttribute('data-action'), c = consultation(cidCourant());
    if (a === 'imprimer') { window.print(); return; }
    if (a === 'enregistrer-reglages') { enregistrerReglages(); return; }
    if (a === 'annuler-reglages') { brouillonReglages = null; location.hash = '#/'; return; }
    if (el.hasAttribute('data-aller')) { var ici = document.getElementById(el.getAttribute('data-aller')); if (ici) { if (!/^(INPUT|TEXTAREA|SELECT)$/.test(ici.tagName)) ici.setAttribute('tabindex', '-1'); ici.focus({ preventScroll: true }); ici.scrollIntoView({ block: 'center' }); } return; }
    if (el.hasAttribute('data-reglage-onglet')) { if (configLab) configLab.onglet(el.getAttribute('data-reglage-onglet')); return; }
    if (a === 'annuler-suppression') { etat.suppression = null; rendre(); return; }
    if (a === 'activer-themes') { el.disabled = true; activerThemes(); return; }
    if (a === 'creer-theme' && c) { creerTheme(c, ''); return; }
    if (el.hasAttribute('data-renommer-theme') && c) { creerTheme(c, el.getAttribute('data-renommer-theme')); return; }
    if (el.hasAttribute('data-reunir') && c) { reunir(c, num(el.getAttribute('data-reunir'))); return; }
    if (el.hasAttribute('data-separer')) { executer([['UpdateRecord', 'Propositions', num(el.getAttribute('data-separer')), { Reunie_avec: 0 }]], 'Propositions séparées.'); return; }
    if (a === 'installer-arguments' && c) { el.disabled = true; installerArguments(c); return; }
    if (el.hasAttribute('data-argument-etat')) { var ea = el.getAttribute('data-argument-etat'); executer([['UpdateRecord', TABLE_ARGUMENTS, num(el.getAttribute('data-id')), { Etat: ea }]], ea === ETATS_ARGUMENT[1] ? 'Argument affiché.' : 'Argument écarté.'); return; }
    if (el.hasAttribute('data-retirer-argument')) { executer([['RemoveRecord', TABLE_ARGUMENTS, num(el.getAttribute('data-retirer-argument'))]], 'Argument retiré.'); return; }
    if (el.hasAttribute('data-partager') && moi) {
      var ar = idx[TABLE_ARGUMENTS][num(el.getAttribute('data-partager'))], deja = ar && partagesDe(ar)[moi.email], idp = el.id;
      if (ar) executer([deja ? ['RemoveRecord', TABLE_ARGUMENTS, deja.id] : ['AddRecord', TABLE_ARGUMENTS, null, { Proposition: num(ar.Proposition), Sens: ar.Sens, Partage: ar.id, Etat: ETATS_ARGUMENT[1] }]], '').then(function () { var r = document.getElementById(idp); if (r) r.focus(); });
      return;
    }
    if (a === 'ajouter-colonne') { el.disabled = true; ajouterColonne(el.getAttribute('data-col')); return; }
    if (a === 'completer-colonnes') { el.disabled = true; completerColonnes(); return; }
    if (el.hasAttribute('data-lancer-projet')) { el.disabled = true; lancerProjet(num(el.getAttribute('data-lancer-projet'))); return; }
    if (el.hasAttribute('data-installer')) { el.disabled = true; installer(el.getAttribute('data-installer') === 'exemple'); return; }
    if (el.hasAttribute('data-soutenir') && c) { voter(c, num(el.getAttribute('data-soutenir')), 'soutien'); return; }
    if (el.hasAttribute('data-choisir') && c) { voter(c, num(el.getAttribute('data-choisir')), 'choix'); return; }
    if (el.hasAttribute('data-points') && c) { voter(c, num(el.getAttribute('data-points')), 'points', num(el.getAttribute('data-sens'))); return; }
    if (el.hasAttribute('data-masquer')) {
      var cache = el.getAttribute('data-valeur') === 'oui', idm = el.id;
      executer([['UpdateRecord', 'Propositions', num(el.getAttribute('data-masquer')), { Masquee: cache }]], cache ? 'Proposition masquée : elle n\'apparaît plus sur les pages.' : 'Proposition de nouveau visible.')
        .then(function () { var r = document.getElementById(idm); if (r) r.focus({ preventScroll: true }); });
      return;
    }
    if (el.hasAttribute('data-valider')) {
      var did = num(el.getAttribute('data-valider')), dep = (idx[TABLE_DEPOTS] || {})[did];
      if (dep) executer([['AddRecord', 'Propositions', null, propositionDepuisDepot(dep)], ['UpdateRecord', TABLE_DEPOTS, did, { Traitee: true }]], 'Proposition rendue visible.');
      return;
    }
    if (el.hasAttribute('data-rejeter')) { executer([['UpdateRecord', TABLE_DEPOTS, num(el.getAttribute('data-rejeter')), { Traitee: true, Ecartee: true }]], 'Proposition écartée.'); return; }
    if (el.hasAttribute('data-supprimer-critere')) {
      var crid = num(el.getAttribute('data-supprimer-critere'));
      var acts = data.Votes.filter(function (v) { return num(v.Critere) === crid; }).map(function (v) { return ['RemoveRecord', 'Votes', v.id]; })
        .concat((data.Votes_publics || []).filter(function (v) { return num(v.Critere) === crid; }).map(function (v) { return ['RemoveRecord', TABLE_PUBLICS, v.id]; }));
      acts.push(['RemoveRecord', 'Criteres', crid]);
      executer(acts, 'Critère supprimé, ainsi que ses notes.');
      return;
    }
    if (el.hasAttribute('data-demander-suppression')) { etat.suppression = 'c' + el.getAttribute('data-demander-suppression'); rendre(); return; }
    if (el.hasAttribute('data-confirmer-suppression')) {
      var cid = num(el.getAttribute('data-confirmer-suppression')), toutes = [];
      ['Votes', 'Criteres', 'Propositions'].forEach(function (t) { data[t].forEach(function (l) { if (num(l.Consultation) === cid) toutes.push(['RemoveRecord', t, l.id]); }); });
      (data.Arguments || []).forEach(function (l) { if (num((idx.Propositions[num(l.Proposition)] || {}).Consultation) === cid) toutes.push(['RemoveRecord', TABLE_ARGUMENTS, l.id]); });
      (data.Votes_publics || []).forEach(function (l) { if (num(l.Consultation) === cid) toutes.push(['RemoveRecord', TABLE_PUBLICS, l.id]); });
      toutes.push(['RemoveRecord', 'Consultations', cid]);
      etat.suppression = null;
      executer(toutes, 'Consultation supprimée.', function () { etat.garderAlerte = true; location.hash = '#/'; });
    }
  });

  app.addEventListener('input', function (e) {
    var el = e.target;
    if (el.hasAttribute('data-brouillon')) brouillon(el.getAttribute('data-brouillon'))[el.getAttribute('data-champ')] = el.value;
    if (el.getAttribute('data-filtre') === 'q') {
      etat.filtres[num(el.getAttribute('data-c'))].q = el.value;
      clearTimeout(etat.attenteRecherche);
      etat.attenteRecherche = setTimeout(function () {
        rendre();
        var champRecherche = document.getElementById('f-q');
        if (champRecherche) { champRecherche.focus(); champRecherche.setSelectionRange(champRecherche.value.length, champRecherche.value.length); }
      }, 250);
    }
  });

  app.addEventListener('change', function (e) {
    var el = e.target, c = consultation(cidCourant());
    var f = el.getAttribute('data-filtre');
    if (f && f !== 'q') {
      var fl = etat.filtres[num(el.getAttribute('data-c'))];
      fl[f] = el.type === 'checkbox' ? el.checked : el.value;
      rendre(); var x = document.getElementById(el.id); if (x) x.focus();
      return;
    }
    if (el.hasAttribute('data-brouillon') && el.getAttribute('data-champ') === 'Mode') { rendre(); return; }
    if (el.hasAttribute('data-noter') && c) {
      var pid = num(el.getAttribute('data-noter')), crit = num(el.getAttribute('data-critere')), val = num(el.value);
      var v = monVote(c.id, pid, crit);
      var champs = { Consultation: c.id, Proposition: pid, Valeur: val };
      if (crit) champs.Critere = crit;
      executer([v ? ['UpdateRecord', 'Votes', v.id, { Valeur: val }] : ['AddRecord', 'Votes', null, champs]], 'Note enregistrée.').then(function () {
        var r = document.getElementById(el.id); if (r) r.focus();
      });
      return;
    }
    if (el.hasAttribute('data-ranger')) { ranger(num(el.getAttribute('data-ranger')), el.value).then(function () { var r = document.getElementById(el.id); if (r) r.focus(); }); return; }
    if (el.hasAttribute('data-axe') && c) { var lx = etat.axes[c.id].slice(); lx[num(el.getAttribute('data-axe'))] = num(el.value); etat.axes[c.id] = lx; rendre(); var sx = document.getElementById(el.id); if (sx) sx.focus(); return; }
    if (el.hasAttribute('data-arguments-mode')) { executer([['UpdateRecord', 'Consultations', num(el.getAttribute('data-arguments-mode')), { Arguments: el.value }]], el.value === ARGUMENTS_MODES[0] ? 'Arguments désactivés. Ceux déjà écrits sont gardés.' : 'Arguments activés.').then(function () { var r = document.getElementById('arg-mode'); if (r) r.focus(); }); return; }
    if (el.hasAttribute('data-publique')) {
      executer([['UpdateRecord', 'Consultations', num(el.getAttribute('data-publique')), { Publique: el.checked }]], el.checked ? 'Consultation visible sur la page publique.' : 'Consultation retirée de la page publique.').then(function () { var r = document.getElementById(el.id); if (r) r.focus(); });
      return;
    }
    if (el.hasAttribute('data-soumise')) {
      var sp = num(el.getAttribute('data-soumise'));
      executer([['UpdateRecord', 'Propositions', sp, { Sans_vote: !el.checked }]], el.checked ? 'Proposition soumise au vote.' : 'Proposition sans vote.').then(function () { var r = document.getElementById(el.id); if (r) r.focus(); });
      return;
    }
    if (el.hasAttribute('data-poids')) { executer([['UpdateRecord', 'Criteres', num(el.getAttribute('data-poids')), { Poids: nombre(el.value) }]], 'Poids enregistré.'); }
  });

  function texte(v) { return String(v === undefined || v === null ? '' : v).trim(); }

  app.addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target, type = f.getAttribute('data-form'), cid = num(f.getAttribute('data-c')), cle, b;
    if (type === 'depot') {
      cle = 'depot-' + cid; b = brouillon(cle);
      var champI = document.getElementById('d-image'), fichier = (champI.files || [])[0];
      if (window.ErgoLab.erreurs([texte(b.Titre) ? null : [document.getElementById('d-titre'), 'Indiquez un titre.'], texte(b.Description) ? null : [document.getElementById('d-desc'), 'Décrivez votre proposition en quelques phrases.']]
        .concat(champsPerso().filter(function (c) { return c.requis && !texte(b[c.id]); }).map(function (c) { return [document.getElementById('d-' + c.id), 'Renseignez « ' + c.label + ' ».']; }),
          [fichier && fichier.size > 2000000 ? [champI, 'Image trop lourde : 2 Mo au plus.'] : null]).filter(Boolean))) return;
      var champs = { Consultation: cid, Titre: texte(b.Titre), Description: texte(b.Description), Type: b.Type || L.types[0], Auteur: texte(b.Auteur), Structure: texte(b.Structure),
        Lien: texte(b.Lien), Statut: L.statuts[0] };
      champsPerso().forEach(function (c) {
        var v = texte(b[c.id]); if (!v) return;
        champs[c.id] = c.type === 'date' ? saisieVersDate(v) : c.type === 'nombre' ? (isNaN(Number(v)) ? null : Number(v)) : v;
      });
      var image = !fichier ? Promise.resolve(null) : DEMO ? window.PageDSFR.lireImage(fichier, 2000000).then(function (u) { champs.Image = u; }) :
        envoyerPiece(fichier).then(function (id) { champs.Illustration = ['L', id]; });
      image.then(function () {
        return executer([['AddRecord', 'Propositions', null, champs]], 'Merci ! Votre proposition est déposée.', function () { delete etat.brouillons[cle]; etat.garderAlerte = true; location.hash = '#/c/' + cid; });
      }).catch(function (err) { etat.alerte = { type: 'error', texte: 'Dépôt impossible : ' + ((err && err.message) || err) }; rendre(); });
      return;
    }
    if (type === 'argument') {
      var pa = num(f.getAttribute('data-p')); cle = 'argument-' + pa; b = brouillon(cle);
      if (!texte(b.Texte)) { window.ErgoLab.erreurs([[document.getElementById('ar-texte'), 'Écrivez votre argument.']]); return; }
      var mo = modeArguments(consultation(cid)), rel = mo === ARGUMENTS_MODES[1];
      executer([['AddRecord', TABLE_ARGUMENTS, null, { Proposition: pa, Sens: b.Sens || SENS_ARGUMENT[0], Texte: texte(b.Texte).slice(0, 400), Auteur: moi.nom, Etat: ETATS_ARGUMENT[rel ? 0 : 1] }]], rel ? 'Merci ! Votre argument s\'affichera après relecture.' : 'Argument ajouté.', function () { delete etat.brouillons[cle]; });
      return;
    }
    if (type === 'suite') {
      var pid = num(f.getAttribute('data-p')); cle = 'suite-' + pid; b = brouillon(cle);
      var p = idx.Propositions[pid], maj = {};
      if (b.Statut !== undefined) maj.Statut = b.Statut;
      if (b.Suite !== undefined) maj.Suite = b.Suite;
      if (!Object.keys(maj).length) { maj.Statut = p.Statut || L.statuts[0]; }
      executer([['UpdateRecord', 'Propositions', pid, maj]], 'Suite enregistrée pour « ' + p.Titre + ' ».', function () { delete etat.brouillons[cle]; });
      return;
    }
    if (type === 'gerer') {
      cle = 'gerer-' + (cid || 'n'); b = brouillon(cle);
      var c = cid ? consultation(cid) : null;
      var titre = b.Titre !== undefined ? texte(b.Titre) : (c ? c.Titre : '');
      if (!titre) { window.ErgoLab.erreurs([[document.getElementById('g-titre'), 'Indiquez un titre.']]); return; }
      var ch = {};
      ['Titre', 'Question', 'Description', 'Mode', 'Phase', 'Resultats'].forEach(function (k) { if (b[k] !== undefined) ch[k] = texte(b[k]); });
      if (b.Echeance !== undefined) ch.Echeance = saisieVersDate(b.Echeance);
      if (b.Points !== undefined) ch.Points = num(b.Points) || 5;
      if (b.Max_par_proposition !== undefined) ch.Max_par_proposition = num(b.Max_par_proposition) || null;
      if (!c) {
        ch = Object.assign({ Mode: MODES[0], Phase: PHASES[0], Resultats: VISIBILITES[0] }, ch);
        if (!DEMO && colonne('Consultations', 'Publique')) ch.Publique = true;
        if (ch.Mode === 'Vote par points') { ch.Points = ch.Points || 5; ch.Max_par_proposition = ch.Max_par_proposition || 3; }
        ecrire([['AddRecord', 'Consultations', null, ch]]).then(function (res) {
          delete etat.brouillons[cle];
          etat.alerte = { type: 'success', texte: 'Consultation créée. Partagez le document à l\'équipe pour recueillir les propositions.' };
          return (DEMO ? Promise.resolve() : charger()).then(function () { etat.garderAlerte = true; location.hash = '#/c/' + res.retValues[0] + (ch.Mode === 'Notation' ? '/gerer' : ''); });
        }).catch(function (err) { etat.alerte = { type: 'error', texte: 'Création refusée par Grist. (' + ((err && err.message) || err) + ')' }; rendre(); });
        return;
      }
      executer([['UpdateRecord', 'Consultations', cid, ch]], 'Consultation enregistrée.', function () { delete etat.brouillons[cle]; });
      return;
    }
    if (type === 'critere') {
      cle = 'critere-' + cid; b = brouillon(cle);
      if (!texte(b.Nom)) { window.ErgoLab.erreurs([[document.getElementById('cr-nom'), 'Indiquez le nom du critère.']]); return; }
      executer([['AddRecord', 'Criteres', null, { Consultation: cid, Nom: texte(b.Nom), Description: texte(b.Description), Poids: nombre(b.Poids) || 1 }]], 'Critère ajouté.', function () { delete etat.brouillons[cle]; });
    }
  });

  window.addEventListener('hashchange', function () {
    if (etat.garderAlerte) etat.garderAlerte = false; else etat.alerte = null;
    etat.suppression = null;
    if (configLab && configLab.ongletActif() !== 'apercu') configLab.onglet(route().vue === 'reglages' ? 'reglages' : 'vue');
    rendre(); window.scrollTo(0, 0);
  });

  // Ranger au glisser-déposer ; la liste de chaque carte fait la même chose au clavier et au doigt.
  app.addEventListener('dragstart', function (e) { var p = e.target.closest && e.target.closest('[data-papier]'); if (!p) return; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'papier:' + p.getAttribute('data-papier')); p.classList.add('gd-papier--glisse'); });
  app.addEventListener('dragend', function () { app.querySelectorAll('.gd-papier--glisse, .gd-theme--survol').forEach(function (x) { x.classList.remove('gd-papier--glisse', 'gd-theme--survol'); }); });
  app.addEventListener('dragover', function (e) { var t = e.target.closest && e.target.closest('[data-theme-cible]'); if (!t || lectureSeule) return; e.preventDefault(); app.querySelectorAll('.gd-theme--survol').forEach(function (x) { if (x !== t) x.classList.remove('gd-theme--survol'); }); t.classList.add('gd-theme--survol'); });
  app.addEventListener('drop', function (e) { var t = e.target.closest && e.target.closest('[data-theme-cible]'), m = /^papier:(\d+)$/.exec(e.dataTransfer.getData('text/plain') || ''); if (!t || !m || lectureSeule) return; e.preventDefault(); ranger(num(m[1]), t.getAttribute('data-theme-cible')); });

  app.addEventListener('focusout', function () {
    if (etat.rendreApresSaisie) { etat.rendreApresSaisie = false; setTimeout(rendre, 0); }
  });
  function rendreSiLibre() {
    var a = document.activeElement;
    if (a && app.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { etat.rendreApresSaisie = true; return; }
    rendre();
  }

  // ---------------------------------------------------------------------------
  // Thème
  // ---------------------------------------------------------------------------

  // Commun à tous les widgets (commun/theme.js) ; le choix est dans le pied de page.
  function appliquerTheme() { window.ThemeLab.appliquer(); }

  // ---------------------------------------------------------------------------
  // Démarrage
  // ---------------------------------------------------------------------------

  appliquerTheme();
  function erreurChargement(err) {
    app.innerHTML = '<div class="fr-alert fr-alert--error"><h2 class="fr-alert__title">Chargement impossible</h2>' +
      '<p>Vérifiez que le widget a l\'accès « Accès complet au document ». Détail : ' + esc((err && err.message) || err) + '</p></div>';
  }
  document.getElementById('gd-actualiser').addEventListener('click', function () { charger().then(rendre).catch(erreurChargement); });

  if (DEMO) {
    document.getElementById('gd-demo').hidden = false;
    charger().then(rendre).catch(erreurChargement);
  } else {
    grist.ready({ requiredAccess: 'full', allowSelectBy: true });
    var attente = null, premier = true;
    grist.onRecords(function () {
      clearTimeout(attente);
      attente = setTimeout(function () {
        charger().then(function () {
          if (premier && !tablesManquantes().length) { premier = false; return identifier(); }
          return null;
        }).then(function () { appliquerTheme(); rendreSiLibre(); }).catch(erreurChargement);
      }, 150);
    });
    // Les votes des collègues arrivent dans d'autres tables : relecture régulière.
    setInterval(function () { if (!document.hidden) charger().then(rendreSiLibre).catch(function () {}); }, 30000);
  }
})();
