/* ==========================================================================
   Sicherung: Export, Prüfung, Wiederherstellen und Zusammenführen
   Grundsatz: Ein Import darf niemals unbemerkt etwas zerstören. Vor jedem
   Schreibvorgang wird der bisherige Bestand als Sicherungskopie abgelegt und
   in den Rückgängig-Verlauf gestellt.
   ========================================================================== */
(function (BAO) {
  'use strict';

  var util = BAO.util;
  var schema = BAO.schema;

  function counts(state) {
    return {
      subjects: (state.subjects || []).length,
      groups: (state.groups || []).length,
      units: (state.units || []).length,
      lexemes: (state.lexemes || []).length,
      starters: (state.starters || []).length,
      banks: (state.banks || []).length,
      boards: (state.boards || []).length,
      whiteboards: (state.whiteboards || []).length
    };
  }

  var COUNT_LABELS = {
    subjects: 'Fächer', groups: 'Lerngruppen', units: 'Unterrichtsreihen',
    lexemes: 'Wortschatzeinträge', starters: 'Satzanfänge', banks: 'Wortbanken',
    boards: 'Tafeln', whiteboards: 'Whiteboards'
  };

  function buildExport(state) {
    return {
      kind: schema.EXPORT_KIND,
      appVersion: schema.APP_VERSION,
      schemaVersion: state.schemaVersion,
      exportedAt: util.nowISO(),
      counts: counts(state),
      data: util.clone(state)
    };
  }

  /**
   * Der Umschlag einer Sicherungsdatei, ohne den Bestand zu kopieren: data
   * teilt sich alles mit dem Zustand – nur zum Schreiben, nie zum Ändern.
   * Die Datei trägt ihren Zeitpunkt in sich: Wer sie später wiederherstellt,
   * sieht einen Bestand, der genau so gesichert ist.
   */
  function exportFrame(state) {
    var at = util.nowISO();
    return {
      kind: schema.EXPORT_KIND,
      appVersion: schema.APP_VERSION,
      schemaVersion: state.schemaVersion,
      exportedAt: at,
      counts: counts(state),
      data: Object.assign({}, state, {
        meta: Object.assign({}, state.meta, { lastBackupAt: at, unsavedSince: '' })
      })
    };
  }

  function numbersOnly(list) {
    for (var i = 0; i < list.length; i++) if (typeof list[i] !== 'number') return false;
    return true;
  }

  /** Ein Wert als Text, eingerückt ab indent – siehe serialize(). */
  function writeValue(node, indent) {
    if (node === null || typeof node !== 'object') return JSON.stringify(node);
    var inner = indent + '  ';
    if (Array.isArray(node)) {
      if (!node.length) return '[]';
      if (numbersOnly(node)) return JSON.stringify(node);
      return '[\n' + node.map(function (item) {
        var text = writeValue(item, inner);
        return inner + (text === undefined ? 'null' : text);
      }).join(',\n') + '\n' + indent + ']';
    }
    var parts = [];
    Object.keys(node).forEach(function (key) {
      var text = writeValue(node[key], inner);
      if (text !== undefined) parts.push(inner + JSON.stringify(key) + ': ' + text);
    });
    return parts.length ? '{\n' + parts.join(',\n') + '\n' + indent + '}' : '{}';
  }

  /**
   * Schreibt eine Sicherung als Text: gegliedert und lesbar wie
   * JSON.stringify(wert, null, 2), nur stehen reine Zahlenreihen in einer
   * Zeile. Die Punkte der Handschrift sind solche Reihen – jede Zahl in
   * eigener, eingerückter Zeile machte die Datei dreieinhalbmal so groß.
   */
  function serialize(value) { return writeValue(value, ''); }

  /**
   * Derselbe Text wie serialize(payload), aber in Stücken und mit Pausen:
   * Bei viel Handschrift dauert das Schreiben am Stück so lange, dass ein
   * Strich ins Stocken käme. Hier entsteht erst alles außer den Strichen
   * (das ist wenig), dann folgen die Striche Whiteboard für Whiteboard –
   * je Durchgang nur so viele, wie in wenige Millisekunden passen.
   *
   * Der Bestand darf sich währenddessen ändern: Strichlisten und Striche
   * sind unveränderlich (siehe core/store.js), und alles andere ist beim
   * ersten Schritt schon geschrieben.
   *
   * @param {object} payload – wie von exportFrame() oder buildExport()
   * @param {function(string): (Promise|undefined)} sink – bekommt die Stücke der Reihe nach
   * @param {{budget?: number, chunk?: number}} [options] – budget: Millisekunden Arbeit je
   *   Durchgang; chunk: Zeichen, ab denen ein Stück weitergereicht wird
   * @returns {Promise<number>} Zahl der geschriebenen Zeichen
   */
  function serializeInto(payload, sink, options) {
    options = options || {};
    var chunkSize = options.chunk || 262144;
    var now = (window.performance && window.performance.now) ? function () { return window.performance.now(); } : Date.now;
    function budget() {
      if (options.budget) return options.budget;
      // Ein verdecktes Fenster stört niemanden – und seine Zeitgeber laufen ohnehin langsam.
      return (window.document && window.document.visibilityState === 'hidden') ? 250 : 6;
    }

    var data = payload.data || {};
    var boards = Array.isArray(data.whiteboards) ? data.whiteboards : [];
    var token = '@@' + util.uid('ink') + ':';
    var frame = serialize(Object.assign({}, payload, {
      data: Object.assign({}, data, {
        whiteboards: boards.map(function (wb, i) {
          return wb && Array.isArray(wb.strokes) && wb.strokes.length ? Object.assign({}, wb, { strokes: token + i + '@@' }) : wb;
        })
      })
    }));
    var pieces = frame.split(new RegExp('"' + token + '(\\d+)@@"'));   // Text, Nummer, Text, Nummer, … Text

    var pending = '';
    var written = 0;
    function emit(text) {
      pending += text;
      if (pending.length < chunkSize) return null;
      return flushPending();
    }
    function flushPending() {
      if (!pending) return null;
      var out = pending;
      pending = '';
      written += out.length;
      return sink(out);
    }
    function pause() { return new Promise(function (resolve) { window.setTimeout(resolve, 0); }); }

    /** Die Striche eines Whiteboards – derselbe Text, den writeValue(strokes, indent) ergäbe. */
    function strokesOf(strokes, indent) {
      var inner = indent + '  ';
      var i = 0;
      function slice() {
        var started = now();
        var limit = budget();
        var text = i ? '' : '[\n';
        while (i < strokes.length) {
          var one = writeValue(strokes[i], inner);
          text += (i ? ',\n' : '') + inner + (one === undefined ? 'null' : one);
          i += 1;
          if (now() - started >= limit) break;
        }
        if (i >= strokes.length) text += '\n' + indent + ']';
        return Promise.resolve(emit(text)).then(function () {
          if (i >= strokes.length) return null;
          return pause().then(slice);
        });
      }
      return slice();
    }

    var step = 0;
    function next() {
      if (step >= pieces.length) return Promise.resolve(flushPending()).then(function () { return written; });
      var piece = pieces[step];
      var index = step;
      step += 1;
      if (index % 2 === 0) return Promise.resolve(emit(piece)).then(next);
      // Einrückung der Zeile, in der die Striche beginnen
      var before = pieces[index - 1];
      var indent = /^ */.exec(before.slice(before.lastIndexOf('\n') + 1))[0];
      return strokesOf(boards[Number(piece)].strokes, indent).then(pause).then(next);
    }
    return next();
  }

  function suggestFilename(state) {
    var d = new Date();
    var stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    var time = String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0');
    return 'boite-a-oublis_' + stamp + '_' + time + '.json';
  }

  function exportToFile(state) {
    var payload = exportFrame(state);
    util.downloadText(suggestFilename(state), serialize(payload), 'application/json');
    if (BAO.store && BAO.store.getState() === state) markBackedUp(payload.exportedAt);
    return payload;
  }

  /* --- Stand der Sicherung ---------------------------------------------------
     Alles liegt nur im Browser dieses Rechners. Eine Sicherungsdatei ist der
     einzige Schutz vor einem geleerten Browserspeicher – und der Weg auf einen
     anderen Rechner. Deshalb merkt sich der Bestand, wann zuletzt exportiert
     wurde und seit wann es ungesicherte Änderungen gibt. */

  var DAY = 24 * 60 * 60 * 1000;
  var REMIND_AFTER_DAYS = 7;

  /**
   * Vermerkt im Bestand, dass es eine Sicherungsdatei von diesem Zeitpunkt gibt.
   * options.stillOpen: Seit dem Schreiben der Datei wurde weitergearbeitet –
   * der Zeitpunkt gilt, „ungesichert“ bleibt stehen.
   */
  function markBackedUp(at, options) {
    BAO.store.commit('Sicherung erstellt', function (draft) {
      draft.meta.lastBackupAt = at || util.nowISO();
      if (!(options && options.stillOpen)) draft.meta.unsavedSince = '';
    }, { undoable: false });
  }

  /**
   * @returns {{last: string, never: boolean, dirty: boolean, ageDays: number|null,
   *            unsavedDays: number, due: boolean}}
   * due = es gibt seit mindestens einer Woche Änderungen ohne Sicherungsdatei.
   */
  function status(state, now) {
    var meta = (state && state.meta) || {};
    var nowMs = now ? new Date(now).getTime() : Date.now();
    var last = meta.lastBackupAt || '';
    var since = meta.unsavedSince || '';
    function daysSince(iso) {
      var t = new Date(iso).getTime();
      return isNaN(t) ? 0 : Math.max(0, Math.floor((nowMs - t) / DAY));
    }
    var unsavedDays = since ? daysSince(since) : 0;
    return {
      last: last,
      never: !last,
      dirty: !!since,
      ageDays: last ? daysSince(last) : null,
      unsavedDays: unsavedDays,
      due: !!since && unsavedDays >= REMIND_AFTER_DAYS
    };
  }

  /** Kurze Auskunft für Fußzeile und Datenansicht. */
  function statusLabel(info) {
    if (info.never) return info.dirty ? 'Noch keine Sicherungsdatei' : 'Noch nichts zu sichern';
    var when = util.relativeDate(info.last);
    return info.dirty ? 'Letzte Sicherungsdatei: ' + when : 'Sicherungsdatei: ' + when;
  }

  /**
   * Liest und prüft eine Sicherungsdatei.
   * @returns {{ok:boolean, errors:string[], warnings:string[], incoming:object|null, meta:object}}
   */
  function analyse(text, currentState) {
    var parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      return { ok: false, errors: ['Die Datei ist keine gültige JSON-Datei. (' + err.message + ')'], warnings: [], incoming: null, meta: {} };
    }

    var payload = parsed;
    var meta = {};

    if (parsed && parsed.kind === schema.EXPORT_KIND && parsed.data) {
      payload = parsed.data;
      meta = {
        exportedAt: parsed.exportedAt || '',
        appVersion: parsed.appVersion || '',
        schemaVersion: parsed.schemaVersion
      };
    } else if (parsed && parsed.schemaVersion !== undefined && parsed.lexemes !== undefined) {
      meta = { exportedAt: (parsed.meta && parsed.meta.updatedAt) || '', appVersion: (parsed.meta && parsed.meta.appVersion) || '' };
    } else {
      return {
        ok: false,
        errors: ['Die Datei stammt nicht aus Boîte à Oublis (Kennzeichen „' + schema.EXPORT_KIND + '“ fehlt).'],
        warnings: [], incoming: null, meta: {}
      };
    }

    // Ein „unverändert“ gesicherter Stand kann statt der Striche nur den
    // Verweis auf die Datenbank eines Browsers tragen (die Datenbank war
    // nicht lesbar, oder eine ältere Programmdatei hat die Datei geschrieben).
    // Der Verweis gilt in einer Datei nichts – und darf nicht in den Bestand geraten.
    var inkLeftBehind = false;
    var migrated;
    try {
      var incomingData = util.clone(payload);
      if (incomingData && typeof incomingData === 'object' && 'inkStore' in incomingData) {
        inkLeftBehind = true;
        delete incomingData.inkStore;
      }
      migrated = BAO.migrations.migrate(incomingData);
    } catch (err) {
      return { ok: false, errors: [err.message], warnings: [], incoming: null, meta: meta };
    }
    if (migrated.error) {
      return { ok: false, errors: [migrated.error], warnings: [], incoming: null, meta: meta };
    }

    var checked = schema.validateState(migrated.state);
    if (!checked.ok) {
      return { ok: false, errors: checked.errors, warnings: checked.warnings, incoming: null, meta: meta };
    }

    meta.migrations = migrated.applied;
    meta.counts = counts(checked.state);
    meta.currentCounts = counts(currentState);
    var warnings = checked.warnings;
    if (inkLeftBehind) {
      warnings = ['Die Datei enthält keine Handschrift: Die Striche lagen in der Datenbank des Browsers und '
        + 'sind nicht mit in die Datei gelangt.'].concat(warnings);
    }
    return { ok: true, errors: [], warnings: warnings, incoming: checked.state, meta: meta };
  }

  /* --- Handschrift zurückholen ------------------------------------------------
     Die Striche liegen in der Datenbank des Browsers. Geht sie verloren (der
     Browser räumt bei knappem Platz auf, Browserdaten werden geleert), steht
     der Bestand noch da – nur die Whiteboards sind leer. Eine Sicherungsdatei
     enthält die Striche. Hier wird nur die Handschrift übernommen: Alles
     andere im Bestand ist mindestens so aktuell wie die Datei. */

  /**
   * Welche Striche bringt die Datei für Whiteboards, denen sie fehlen?
   * @param {object} current – der Bestand
   * @param {object} incoming – der geprüfte Inhalt der Datei (analyse().incoming)
   * @param {Object<string, number>} [lost] – fehlende Striche je Whiteboard; ohne Angabe
   *   gelten alle Whiteboards ohne Striche als betroffen
   * @returns {{boards: number, strokes: number, missing: number, ink: Object<string, object[]>}}
   *   boards/strokes: was die Datei beisteuert; missing: betroffene Whiteboards, für die sie nichts hat
   */
  function inkFrom(current, incoming, lost) {
    var known = lost && Object.keys(lost).length ? lost : null;
    var source = Object.create(null);
    ((incoming && incoming.whiteboards) || []).forEach(function (wb) { source[wb.id] = wb; });
    var out = { boards: 0, strokes: 0, missing: 0, ink: Object.create(null) };
    ((current && current.whiteboards) || []).forEach(function (wb) {
      var affected = known ? known[wb.id] > 0 : !(wb.strokes && wb.strokes.length);
      if (!affected) return;
      var from = source[wb.id];
      // Mehr Striche, als hier noch stehen – sonst brächte die Datei nichts zurück.
      if (!from || !from.strokes || from.strokes.length <= (wb.strokes ? wb.strokes.length : 0)) { out.missing += 1; return; }
      out.ink[wb.id] = from.strokes;
      out.boards += 1;
      out.strokes += from.strokes.length;
    });
    return out;
  }

  /* --- Zusammenführen ------------------------------------------------------ */

  var MERGE_COLLECTIONS = ['subjects', 'groups', 'units', 'lexemes', 'starters', 'banks', 'boards', 'whiteboards', 'functions'];

  function newerThan(a, b) {
    var ta = (a && (a.updatedAt || a.createdAt)) || '';
    var tb = (b && (b.updatedAt || b.createdAt)) || '';
    return ta > tb;
  }

  /**
   * Fügt den eingelesenen Bestand in den vorhandenen ein.
   * Regeln:
   *  - unbekannte Kennung  -> wird hinzugefügt
   *  - bekannte Kennung    -> der jüngere Datensatz gewinnt
   *  - Einstellungen bleiben lokal erhalten
   */
  function merge(currentState, incoming) {
    var result = util.clone(currentState);
    var report = { added: {}, updated: {}, kept: {} };

    MERGE_COLLECTIONS.forEach(function (name) {
      var index = new Map();
      (result[name] || []).forEach(function (item, i) { index.set(item.id, i); });
      report.added[name] = 0;
      report.updated[name] = 0;
      report.kept[name] = 0;

      (incoming[name] || []).forEach(function (item) {
        if (!index.has(item.id)) {
          result[name].push(util.clone(item));
          index.set(item.id, result[name].length - 1);
          report.added[name] += 1;
          return;
        }
        var position = index.get(item.id);
        var existing = result[name][position];
        if (newerThan(item, existing)) {
          result[name][position] = util.clone(item);
          report.updated[name] += 1;
        } else {
          report.kept[name] += 1;
        }
      });
    });

    // Verwaiste Wortbank-Positionen nach dem Zusammenführen bereinigen.
    var checked = schema.validateState(result);
    report.warnings = checked.warnings;
    return { state: checked.state, report: report };
  }

  function summariseReport(report) {
    var lines = [];
    MERGE_COLLECTIONS.forEach(function (name) {
      if (name === 'functions') return;
      var added = report.added[name] || 0;
      var updated = report.updated[name] || 0;
      if (!added && !updated) return;
      lines.push((COUNT_LABELS[name] || name) + ': ' + added + ' neu, ' + updated + ' aktualisiert');
    });
    return lines;
  }

  BAO.backup = {
    buildExport: buildExport,
    exportFrame: exportFrame,
    inkFrom: inkFrom,
    serializeInto: serializeInto,
    serialize: serialize,
    exportToFile: exportToFile,
    markBackedUp: markBackedUp,
    status: status,
    statusLabel: statusLabel,
    REMIND_AFTER_DAYS: REMIND_AFTER_DAYS,
    suggestFilename: suggestFilename,
    analyse: analyse,
    merge: merge,
    counts: counts,
    COUNT_LABELS: COUNT_LABELS,
    summariseReport: summariseReport
  };
})(window.BAO = window.BAO || {});
