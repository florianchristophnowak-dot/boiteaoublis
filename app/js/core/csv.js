/* ==========================================================================
   CSV-Import und -Export für Wortschatzlisten
   Bewusst tolerant: erkennt Trennzeichen selbst, akzeptiert Anführungszeichen
   und ordnet gängige Spaltennamen automatisch zu. Die Zuordnung bleibt aber
   sichtbar und veränderbar.
   ========================================================================== */
(function (BAO) {
  'use strict';

  var util = BAO.util;

  /* In dieser Reihenfolge gewinnt bei Gleichstand das frühere Zeichen. */
  var DELIMITERS = [
    { char: '\t', label: 'Tabulator' },
    { char: ';', label: 'Semikolon' },
    { char: ',', label: 'Komma' },
    { char: '|', label: 'Senkrechter Strich' }
  ];

  function delimiterLabel(char) {
    var found = DELIMITERS.filter(function (d) { return d.char === char; })[0];
    return found ? found.label : char;
  }

  /**
   * Erkennt das Trennzeichen daran, dass es die Zeilen gleichmäßig teilt –
   * nicht daran, wie oft es vorkommt: In einer Liste mit Tabulatoren stehen
   * oft mehr Kommas als Tabulatoren („le stage, les stages<Tab>das Praktikum“).
   */
  function detectDelimiter(text) {
    var sample = String(text).slice(0, 20000);
    var best = ';';
    var bestScore = 0;
    DELIMITERS.forEach(function (candidate) {
      var rows = split(sample, candidate.char).filter(function (r) {
        return r.some(function (cell) { return String(cell).trim() !== ''; });
      }).slice(0, 40);
      if (!rows.length) return;
      var widths = {};
      rows.forEach(function (r) { if (r.length > 1) widths[r.length] = (widths[r.length] || 0) + 1; });
      var even = 0;
      Object.keys(widths).forEach(function (width) { if (widths[width] > even) even = widths[width]; });
      var score = even / rows.length;         // Anteil der Zeilen mit derselben Spaltenzahl
      if (score > bestScore + 1e-9) { bestScore = score; best = candidate.char; }
    });
    return best;
  }

  /** Vollständiger CSV-Parser (Anführungszeichen, eingebettete Zeilenumbrüche). */
  function parse(text, delimiter) {
    var d = delimiter || detectDelimiter(text);
    var rows = split(text, d).filter(function (r) {
      return r.some(function (cell) { return String(cell).trim() !== ''; });
    }).map(function (r) {
      return r.map(function (cell) { return String(cell).trim(); });
    });
    return { delimiter: d, rows: rows };
  }

  /** Zerlegt den Text in Zeilen und Zellen – unbearbeitet, auch leere Zeilen. */
  function split(text, d) {
    var rows = [];
    var row = [];
    var value = '';
    var inQuotes = false;
    var i = 0;

    text = String(text);
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);   // BOM entfernen

    while (i < text.length) {
      var ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') { value += '"'; i += 2; continue; }
          inQuotes = false; i += 1; continue;
        }
        value += ch; i += 1; continue;
      }
      if (ch === '"' && value === '') { inQuotes = true; i += 1; continue; }
      if (ch === d) { row.push(value); value = ''; i += 1; continue; }
      if (ch === '\r') { i += 1; continue; }
      if (ch === '\n') { row.push(value); rows.push(row); row = []; value = ''; i += 1; continue; }
      value += ch; i += 1;
    }
    row.push(value);
    rows.push(row);
    return rows;
  }

  /* --- Spaltenzuordnung ---------------------------------------------------- */

  var ALIASES = {
    term:          ['zielwort', 'wort', 'vokabel', 'begriff', 'ausdruck', 'term', 'word', 'expression', 'fremdsprache', 'lemma'],
    article:       ['artikel', 'article', 'genus'],
    gram:          ['form', 'formhinweis', 'grammatik', 'plural', 'grammar'],
    collocation:   ['wortverbindung', 'kollokation', 'collocation', 'verbindung'],
    chunk:         ['chunk', 'baustein', 'wendung'],
    explanation:   ['erklaerung', 'erklärung', 'definition', 'explanation', 'umschreibung'],
    translation:   ['deutsch', 'uebersetzung', 'übersetzung', 'translation', 'german', 'bedeutung', 'meaning'],
    example:       ['beispiel', 'beispielsatz', 'example', 'satz'],
    pronunciation: ['aussprache', 'lautschrift', 'pronunciation', 'ipa', 'betonung'],
    topics:        ['thema', 'themen', 'topic', 'topics', 'wortfeld'],
    tags:          ['tag', 'tags', 'schlagwort', 'schlagwoerter', 'schlagwörter'],
    cefr:          ['niveau', 'level', 'cefr', 'ger'],
    status:        ['status', 'zustand']
  };

  var FIELD_LABELS = {
    term: 'Zielwort', article: 'Artikel', gram: 'Formhinweis', collocation: 'Wortverbindung',
    chunk: 'Chunk', explanation: 'Erklärung', translation: 'Deutsch', example: 'Beispielsatz',
    pronunciation: 'Aussprache', topics: 'Themen', tags: 'Tags', cefr: 'Niveau', status: 'Status'
  };

  /* Überschriften, die mit einem Feldnamen beginnen, aber etwas anderes
     meinen – sie werden nicht geraten, nur von Hand zugeordnet. */
  var NOT_GUESSED = ['wortart', 'wortklasse', 'wortfamilie'];

  function cleanName(name) {
    return util.fold(name).replace(/[^a-z0-9ß]/g, '');
  }

  /**
   * Ordnet Kopfzeilen automatisch Feldern zu. Rückgabe: { feld: spaltenindex }
   * context (optional): { lang, subjectName } – Sprache und Name des Fachs,
   * in das importiert wird. Damit versteht die Zuordnung auch Listen mit
   * Sprachnamen als Überschrift („Französisch;Deutsch“).
   *
   * Jede Spalte gehört höchstens einem Feld. Genaue Treffer gehen vor: Bei
   * „Wortfeld;Wort;Deutsch“ ist „Wort“ das Zielwort, nicht „Wortfeld“.
   */
  function guessMapping(header, context) {
    context = context || {};
    var names = header.map(cleanName);
    var mapping = {};
    var used = {};

    function assign(field, index) {
      if (mapping[field] !== undefined || used[index]) return false;
      mapping[field] = index;
      used[index] = true;
      return true;
    }

    // Überschriften, die eine Sprache nennen („Französisch“, „Deutsch“, „Wort (frz.)“)
    var target = context.lang || '';
    var subjectName = cleanName(context.subjectName || '');
    var languageOf = header.map(function (raw, index) {
      if (subjectName && names[index] === subjectName) return target || 'subject';
      return BAO.lang ? BAO.lang.guess(raw) : '';
    });

    // 1. Überschriften, die genau so heißen wie ein Feld
    names.forEach(function (name, index) {
      if (languageOf[index]) return;
      Object.keys(ALIASES).forEach(function (field) {
        if (ALIASES[field].some(function (alias) { return cleanName(alias) === name; })) assign(field, index);
      });
    });

    // 2. Sprachnamen: Die Sprache des Fachs ist das Zielwort, Deutsch die
    //    Übersetzung. Lernt die Gruppe Deutsch, ist es umgekehrt.
    var german = target === 'de';
    languageOf.forEach(function (code, index) {
      if (!code) return;
      if (code === 'subject' || (target && code === target)) assign('term', index);
      else if (code === 'de') assign('translation', index);
    });
    languageOf.forEach(function (code, index) {
      if (!code || used[index]) return;
      assign(german ? 'translation' : 'term', index);     // eine weitere Sprache
    });

    // 3. Überschriften, die mit einem Feldnamen beginnen („Beispielsatz 1“, „Bedeutung (dt.)“)
    names.forEach(function (name, index) {
      if (used[index] || name.length <= 3 || NOT_GUESSED.indexOf(name) >= 0) return;
      Object.keys(ALIASES).forEach(function (field) {
        var hit = ALIASES[field].some(function (alias) {
          var a = cleanName(alias);
          return a.length >= 4 && name.indexOf(a) === 0;
        });
        if (hit) assign(field, index);
      });
    });
    return mapping;
  }

  /** Sieht die erste Zeile nach Spaltenüberschriften aus? */
  function looksLikeHeader(row, context) {
    var mapping = guessMapping(row, context);
    return Object.keys(mapping).length >= 2;
  }

  var VALID_STATUS = ['new', 'active', 'revisit', 'core', 'archived'];
  var STATUS_ALIASES = {
    neu: 'new', new: 'new', aktiv: 'active', active: 'active',
    auffrischen: 'revisit', wiederaufgreifen: 'revisit', revisit: 'revisit',
    grundbestand: 'core', gesichert: 'core', core: 'core',
    archiviert: 'archived', archived: 'archived'
  };

  function normaliseStatus(value, fallback) {
    if (!value) return fallback;
    var key = util.fold(value).replace(/[^a-z]/g, '');
    return STATUS_ALIASES[key] || (VALID_STATUS.indexOf(value) >= 0 ? value : fallback);
  }

  function splitList(value) {
    if (!value) return [];
    return value.split(/[;,/]/).map(function (t) { return t.trim(); }).filter(Boolean);
  }

  /* Vergleichsform eines Eintrags: so, wie er geschrieben dasteht („le stage“,
     „l’entreprise“), dazu das bloße Zielwort und der Artikel. Groß- und
     Kleinschreibung und Akzente bleiben bedeutsam – „ou“ ist nicht „où“, und
     „Essen“ nicht „essen“: Lieber eine Dublette zu viel als ein Wort zu wenig. */
  function plain(text) {
    return String(text == null ? '' : text).replace(/[‘’']/g, "'").replace(/\s+/g, ' ').trim();
  }

  function writtenForm(article, term) {
    var a = plain(plain(article).replace(/\([^)]*\)/g, ''));
    var t = plain(term);
    return { label: a ? (a.charAt(a.length - 1) === "'" ? a + t : a + ' ' + t) : t, term: t, article: a };
  }

  /* Merkt sich Einträge und findet den, den eine neue Zeile doppeln würde:
     gleiche Schreibweise samt Artikel – oder gleiches Zielwort, sofern die
     Artikel einander nicht widersprechen („le tour“ ist nicht „la tour“). */
  function duplicateIndex() {
    var byLabel = new Map();
    var byTerm = new Map();
    return {
      add: function (lex) {
        var form = writtenForm(lex.article, lex.term);
        if (!form.term) return;
        if (!byLabel.has(form.label)) byLabel.set(form.label, lex);
        if (!byTerm.has(form.term)) byTerm.set(form.term, []);
        byTerm.get(form.term).push({ article: form.article, lex: lex });
      },
      find: function (lex) {
        var form = writtenForm(lex.article, lex.term);
        if (byLabel.has(form.label)) return byLabel.get(form.label);
        var same = (byTerm.get(form.term) || []).filter(function (other) {
          return !form.article || !other.article || form.article === other.article;
        })[0];
        return same ? same.lex : null;
      }
    };
  }

  /**
   * Wandelt Datenzeilen in Wortschatzeinträge um.
   * options.skipDuplicates: Zeilen, die es im Bestand oder weiter oben in der
   * Datei schon gibt, kommen nicht in entries – sie stehen dann nur in duplicates.
   * @returns {{entries: object[], skipped: number, duplicates: object[]}}
   */
  function toLexemes(rows, mapping, defaults, existing, options) {
    options = options || {};
    var entries = [];
    var duplicates = [];
    var skipped = 0;
    var known = duplicateIndex();
    (existing || []).forEach(known.add);

    rows.forEach(function (row) {
      function cell(field) {
        var index = mapping[field];
        if (index === undefined || index === null) return '';
        return (row[index] || '').trim();
      }
      var term = cell('term');
      if (!term) { skipped += 1; return; }

      var entry = BAO.schema.makeLexeme({
        subjectId: defaults.subjectId,
        groupId: defaults.groupId,
        term: term,
        article: cell('article'),
        gram: cell('gram'),
        collocation: cell('collocation'),
        chunk: cell('chunk'),
        explanation: cell('explanation'),
        translation: cell('translation'),
        example: cell('example'),
        pronunciation: cell('pronunciation'),
        topics: splitList(cell('topics')),
        tags: splitList(cell('tags')),
        cefr: cell('cefr'),
        status: normaliseStatus(cell('status'), defaults.status || 'new'),
        introducedUnitId: defaults.unitId || '',
        introducedSchoolYear: defaults.schoolYear || ''
      });

      var clash = known.find(entry);
      if (clash) {
        duplicates.push({ entry: entry, existing: clash });
        if (options.skipDuplicates) return;
      } else {
        known.add(entry);
      }
      entries.push(entry);
    });

    return { entries: entries, skipped: skipped, duplicates: duplicates };
  }

  /* --- Export --------------------------------------------------------------- */

  var EXPORT_FIELDS = ['term', 'article', 'gram', 'collocation', 'chunk', 'explanation',
    'translation', 'example', 'pronunciation', 'topics', 'tags', 'cefr', 'status'];

  function escapeCell(value) {
    var text = value === null || value === undefined ? '' : String(value);
    if (/["\n;]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
    return text;
  }

  function lexemesToCsv(lexemes) {
    var lines = [EXPORT_FIELDS.map(function (f) { return FIELD_LABELS[f]; }).join(';')];
    lexemes.forEach(function (lex) {
      lines.push(EXPORT_FIELDS.map(function (field) {
        var value = lex[field];
        if (Array.isArray(value)) value = value.join(', ');
        return escapeCell(value);
      }).join(';'));
    });
    return lines.join('\r\n');
  }

  /* --- Schnelleingabe mehrerer Zeilen -------------------------------------- */

  /**
   * Zerlegt eingefügte Zeilen der Form
   *   "le stage = das Praktikum"  |  "le stage - das Praktikum"
   *   "le stage;das Praktikum;faire un stage"
   * in Zielwort, Übersetzung und (optional) Wortverbindung.
   */
  function parseQuickLines(text) {
    var out = [];
    String(text).split(/\r?\n/).forEach(function (line) {
      var trimmed = line.trim();
      if (!trimmed) return;
      var parts;
      if (trimmed.indexOf('\t') >= 0) parts = trimmed.split('\t');
      else if (trimmed.indexOf(';') >= 0) parts = trimmed.split(';');
      else if (trimmed.indexOf(' = ') >= 0) parts = trimmed.split(' = ');
      else if (trimmed.indexOf(' – ') >= 0) parts = trimmed.split(' – ');
      else if (trimmed.indexOf(' — ') >= 0) parts = trimmed.split(' — ');
      else if (trimmed.indexOf(' - ') >= 0) parts = trimmed.split(' - ');
      else parts = [trimmed];
      parts = parts.map(function (p) { return p.trim(); });
      if (!parts[0]) return;
      out.push({ term: parts[0], translation: parts[1] || '', collocation: parts[2] || '' });
    });
    return out;
  }

  BAO.csv = {
    DELIMITERS: DELIMITERS,
    delimiterLabel: delimiterLabel,
    detectDelimiter: detectDelimiter,
    parse: parse,
    guessMapping: guessMapping,
    looksLikeHeader: looksLikeHeader,
    toLexemes: toLexemes,
    lexemesToCsv: lexemesToCsv,
    parseQuickLines: parseQuickLines,
    FIELD_LABELS: FIELD_LABELS,
    EXPORT_FIELDS: EXPORT_FIELDS
  };
})(window.BAO = window.BAO || {});
