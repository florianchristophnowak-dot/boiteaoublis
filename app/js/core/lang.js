/* ==========================================================================
   Sprachen
   Was die App über die Sprache eines Fachs weiß: ihr Kürzel (damit
   Vorleseprogramme und die Rechtschreibprüfung des Browsers die Einträge
   richtig behandeln) und ihre Artikel.

   Artikel verraten das Genus – aber in jeder Sprache anders: „le“ ist im
   Französischen maskulin, im Italienischen feminin Plural; „die“ ist im
   Deutschen feminin oder Plural; „el agua“ ist trotz „el“ feminin. Deshalb
   hat jede Sprache ihre eigene Tabelle, und der Formhinweis („f.“) hat das
   letzte Wort.

   Reine Logik ohne Oberfläche – lässt sich ohne Browser prüfen.
   ========================================================================== */
(function (BAO) {
  'use strict';

  var util = BAO.util;

  /* Woran ein Name die Sprache verrät (klein, ohne Akzente und Umlaute – so,
     wie util.fold sie liefert): stems sind Wortanfänge („franzos“ trifft
     „Französisch“), words ganze Wörter – für Abkürzungen wie „Frz.“. */
  var LANGUAGES = [
    { code: 'fr', label: 'Französisch', stems: ['franzos', 'french', 'francais'], words: ['frz', 'franz'] },
    { code: 'en', label: 'Englisch', stems: ['englisch', 'english', 'anglais'], words: ['engl'] },
    { code: 'es', label: 'Spanisch', stems: ['spanisch', 'spanish', 'espanol', 'espagnol', 'kastil'], words: ['span'] },
    { code: 'it', label: 'Italienisch', stems: ['italien', 'italian'], words: ['ital'] },
    { code: 'pt', label: 'Portugiesisch', stems: ['portug'], words: [] },
    { code: 'de', label: 'Deutsch', stems: ['deutsch', 'german', 'allemand'], words: ['daz', 'daf', 'dt'] },
    { code: 'nl', label: 'Niederländisch', stems: ['niederl', 'nederl', 'holland'], words: [] },
    { code: 'la', label: 'Latein', stems: ['latein', 'latin'], words: ['lat'] },
    { code: 'ru', label: 'Russisch', stems: ['russisch', 'russian'], words: ['russ'] },
    { code: 'pl', label: 'Polnisch', stems: ['polnisch', 'polish'], words: ['poln'] },
    { code: 'tr', label: 'Türkisch', stems: ['turkisch', 'turkish', 'turkce'], words: ['turk'] }
  ];

  /* „Andere Sprache oder kein Sprachfach“ – das Kürzel der Norm für „unbestimmt“. */
  var OTHER = 'und';

  function labelOf(code) {
    var found = LANGUAGES.filter(function (l) { return l.code === code; })[0];
    return found ? found.label : '';
  }

  /** Sprache, die ein Name nahelegt (Fach oder Spaltenüberschrift) – oder '' ohne Anhaltspunkt. */
  function guess(name) {
    var words = util.fold(name).split(/[^a-z]+/).filter(Boolean);
    for (var i = 0; i < LANGUAGES.length; i++) {
      var language = LANGUAGES[i];
      for (var w = 0; w < words.length; w++) {
        if (language.words.indexOf(words[w]) >= 0) return language.code;
        for (var s = 0; s < language.stems.length; s++) {
          if (words[w].indexOf(language.stems[s]) === 0) return language.code;
        }
      }
    }
    return '';
  }

  /**
   * Sprache eines Fachs: die ausdrücklich gewählte, sonst die aus dem Namen
   * erkannte. '' heißt „unbekannt“, OTHER heißt „bewusst keine der Liste“.
   */
  function ofSubject(subject) {
    if (!subject) return '';
    if (typeof subject.lang === 'string' && subject.lang) return subject.lang;
    return guess(subject.name);
  }

  /** Kürzel für das lang-Attribut – oder '' , wenn es nichts Verlässliches gibt. */
  function attr(code) {
    return code && code !== OTHER ? code : '';
  }

  /* --- Artikel und Genus ---------------------------------------------------- */

  /* Je Sprache: Artikel -> Genus. Mehrdeutige Formen fehlen bewusst (l’, les,
     des, ein, de …) – sie richten sich nach dem Formhinweis. Pluralformen, die
     das Genus zeigen (los/las, i/gli/le), stehen dagegen drin. */
  var ARTICLES = {
    fr: { le: 'm', un: 'm', du: 'm', au: 'm', la: 'f', une: 'f' },
    es: { el: 'm', un: 'm', los: 'm', unos: 'm', del: 'm', al: 'm', la: 'f', una: 'f', las: 'f', unas: 'f' },
    it: { il: 'm', lo: 'm', un: 'm', uno: 'm', i: 'm', gli: 'm', la: 'f', una: 'f', "un'": 'f', le: 'f' },
    pt: { o: 'm', um: 'm', os: 'm', uns: 'm', a: 'f', uma: 'f', as: 'f', umas: 'f' },
    de: { der: 'm', die: 'f', das: 'n', eine: 'f' },
    nl: { het: 'n' }
  };

  /* Ist die Sprache unbekannt, gilt die bisherige gemeinsame Tabelle. */
  var ARTICLES_ANY = {
    le: 'm', la: 'f', un: 'm', une: 'f',
    el: 'm', lo: 'm', il: 'm', uno: 'm', una: 'f',
    der: 'm', die: 'f', das: 'n', eine: 'f'
  };

  /* Artikel, die im Plural genauso lauten wie eine Einzahlform mit Genus:
     „die Eltern“ ist nicht feminin. Mit einem Pluralhinweis zählen sie nicht. */
  var PLURAL_TWINS = { de: { die: true }, '': { die: true } };

  /* Spanische Feminina, die wegen ihres betonten a- im Singular „el“ und „un“
     tragen: el agua, el aula – und doch feminin. */
  var ES_FEMININE_EL = ['agua', 'aguila', 'ala', 'alba', 'alga', 'alma', 'ancla', 'area', 'arma', 'arpa',
    'asa', 'aula', 'ave', 'habla', 'hacha', 'hada', 'hambre'];

  /* Sprachen ohne Artikelgenus: Dort färbt auch ein Formhinweis nichts –
     „n.“ heißt in einer englischen Liste „noun“, nicht „neutrum“. */
  var GENDERLESS = ['en', 'tr'];

  function normalizeGram(gram) {
    return ' ' + util.fold(gram).replace(/[.,;:()\[\]/+&]/g, ' ') + ' ';
  }

  /** Alle Genera, die ein Formhinweis nennt: "m." -> ['m'], "m./f." -> ['m', 'f']. */
  function gendersFromGram(gram) {
    if (!gram) return [];
    var text = normalizeGram(gram);
    var found = [];
    if (/ (m|masc|mask|maskulin|maskulinum|masculin|masculine|masculino|maschile|mannlich) /.test(text)) found.push('m');
    if (/ (f|fem|feminin|femininum|feminine|femenino|femminile|weiblich) /.test(text)) found.push('f');
    if (/ (n|neutr|neutrum|neutral|neutre|sachlich) /.test(text)) found.push('n');
    return found;
  }

  /** Genus aus einem Formhinweis wie "m.", "f. pl." oder "neutrum" – '' , wenn keines oder mehrere genannt sind. */
  function genderFromGram(gram) {
    var found = gendersFromGram(gram);
    return found.length === 1 ? found[0] : '';
  }

  /** Nennt der Formhinweis den Plural? ("pl.", "Pl.", "Plural", "Mehrzahl", "pluriel") */
  function pluralFromGram(gram) {
    if (!gram) return false;
    return / (pl|plur|plural|pluriel|plurale|mehrzahl|mz) /.test(normalizeGram(gram));
  }

  function articleKey(token) {
    return util.fold(token).replace(/[^a-z']/g, '');
  }

  function tableFor(lang) {
    if (!lang) return ARTICLES_ANY;
    return ARTICLES[lang] || {};
  }

  /**
   * Genus je Teilstück eines Artikels.
   *   tokens  die Teilstücke, z. B. ['le', 'la'] oder ['l’']
   *   gram    der Formhinweis des Eintrags
   *   lang    Sprachkürzel des Fachs ('' = unbekannt)
   *   term    das Zielwort (nur für Ausnahmen wie „el agua“ nötig)
   * Rückgabe: Liste gleicher Länge mit 'm', 'f', 'n' oder '' (keine Farbe).
   */
  function articleGenders(tokens, gram, lang, term) {
    lang = lang || '';
    var none = tokens.map(function () { return ''; });
    if (GENDERLESS.indexOf(lang) >= 0) return none;

    var table = tableFor(lang);
    var hinted = gendersFromGram(gram);
    var plural = pluralFromGram(gram);
    var twins = PLURAL_TWINS[lang] || {};
    var noun = util.fold(term).split(/[^a-z]+/).filter(Boolean)[0] || '';
    var feminineEl = lang === 'es' && ES_FEMININE_EL.indexOf(noun) >= 0;

    var own = tokens.map(function (token) {
      var key = articleKey(token);
      var bare = key.replace(/'/g, '');
      if (plural && twins[bare]) return '';
      if (feminineEl && (bare === 'el' || bare === 'un')) return 'f';
      return table[key] || table[bare] || '';
    });
    var distinct = own.filter(function (g, i) { return g && own.indexOf(g) === i; });

    // „le / la“: Zwei Artikel mit verschiedenem Genus sprechen für sich.
    if (distinct.length > 1) return own;
    // Der Formhinweis nennt genau ein Genus: Er gilt – auch gegen den Artikel („el agua“, f.).
    if (hinted.length === 1) return tokens.map(function () { return hinted[0]; });
    return own;
  }

  /** Genus eines Eintrags als Ganzes: 'm', 'f', 'n', 'mf' (mehrere) oder ''. */
  function genderOf(tokens, gram, lang, term) {
    lang = lang || '';
    if (GENDERLESS.indexOf(lang) >= 0) return '';
    var genders = articleGenders(tokens, gram, lang, term);
    var distinct = genders.filter(function (g, i) { return g && genders.indexOf(g) === i; });
    if (distinct.length === 1) return distinct[0];
    if (distinct.length > 1) return 'mf';
    var hinted = gendersFromGram(gram);
    if (hinted.length === 1) return hinted[0];
    return hinted.length > 1 ? 'mf' : '';
  }

  BAO.lang = {
    LANGUAGES: LANGUAGES,
    OTHER: OTHER,
    labelOf: labelOf,
    guess: guess,
    ofSubject: ofSubject,
    attr: attr,
    gendersFromGram: gendersFromGram,
    genderFromGram: genderFromGram,
    pluralFromGram: pluralFromGram,
    articleGenders: articleGenders,
    genderOf: genderOf
  };
})(window.BAO = window.BAO || {});
