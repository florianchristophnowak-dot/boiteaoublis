/* ==========================================================================
   Zustandsspeicher
   Ein einziger Zustand, veränderbar nur über commit(). Jeder commit legt eine
   Momentaufnahme für „Rückgängig“ an und speichert verzögert lokal.

   Drei Zusagen schützen den Bestand:
   1. Was diese Programmversion nicht unverändert übernehmen kann – ein
      beschädigter, teilweise unlesbarer oder neuerer Bestand –, wird nicht
      überschrieben, bevor die Lehrkraft entschieden hat. Bis dahin ist der
      Speicher „angehalten“ (hold): Es wird nichts geschrieben.
   2. Geschrieben wird nur, was sich in diesem Fenster geändert hat, und nie
      über etwas hinweg, das ein anderes Fenster inzwischen abgelegt hat.
   3. Was dabei geschieht, erfährt die Oberfläche sofort: der Speicherstand
      über das Ereignis „bao:storage“, besondere Vorfälle über „bao:incident“.
   ========================================================================== */
(function (BAO) {
  'use strict';

  var util = BAO.util;
  var schema = BAO.schema;
  var storage = BAO.storage;

  var state = null;
  var listeners = [];
  var undoStack = [];
  var redoStack = [];
  var MAX_HISTORY = 40;

  var storageState = 'ok';       // 'ok' | 'session' | 'error' | 'hold'
  var storageKind = '';          // 'quota' | 'failed' | 'session' | Grund des Anhaltens
  var storageMessage = '';
  var lastSavedAt = '';

  var lastRaw = null;            // der abgelegte Bestand als Text, wie dieses Fenster ihn zuletzt gelesen oder geschrieben hat
  var dirty = false;             // Hier gibt es Änderungen, die noch nicht abgelegt sind.
  var hold = null;               // { reason, raw, … } – solange gesetzt, wird nichts geschrieben
  var replacing = false;         // replaceState läuft: Es meldet selbst, was aus der Sicherheitskopie wurde.

  var SESSION_MESSAGE = 'Der Browser erlaubt keine lokale Speicherung. Die Daten bleiben nur für diese Sitzung erhalten – bitte exportieren.';

  var HOLD_MESSAGES = {
    corrupt: 'Der gespeicherte Bestand lässt sich nicht lesen. Bis zur Entscheidung wird nichts gespeichert.',
    repaired: 'Der gespeicherte Bestand war teilweise beschädigt. Bis zur Entscheidung wird nichts gespeichert.',
    newer: 'Der Bestand stammt aus einer neueren Programmversion. In diesem Fenster wird nichts gespeichert.',
    conflict: 'Ein anderes Fenster hat den Bestand geändert. Bis zur Entscheidung wird hier nichts gespeichert.',
    foreign: 'Der Bestand wurde in einem anderen Fenster geändert. Dieses Fenster speichert nichts mehr – bitte neu laden.'
  };

  var persist = util.debounce(function () { persistNow(); }, 300);

  /* --- Meldungen an die Oberfläche ---------------------------------------------- */

  function emitStorage() {
    document.dispatchEvent(new CustomEvent('bao:storage', {
      detail: { state: storageState, kind: storageKind, message: storageMessage, savedAt: lastSavedAt }
    }));
  }

  /**
   * Vorfälle, auf die die Oberfläche reagieren muss (ui/safeguard.js):
   *   hold             – der Speicher wurde im laufenden Betrieb angehalten
   *   safety-missing   – vor einem Ersetzen ließ sich keine Sicherheitskopie ablegen
   *   safety-dropped   – die Sicherheitskopie musste dem laufenden Bestand weichen
   *   original-unkept  – ein unveränderter Stand passte nicht als Kopie in den Speicher
   */
  function incident(kind, detail) {
    document.dispatchEvent(new CustomEvent('bao:incident', {
      detail: Object.assign({ kind: kind }, detail || {})
    }));
  }

  function setStorage(name, kind, message) {
    storageState = name;
    storageKind = kind || '';
    storageMessage = message || '';
  }

  function notify(meta) {
    listeners.forEach(function (fn) {
      try { fn(state, meta || {}); } catch (err) { console.error('Fehler in einem Zustandsbeobachter:', err); }
    });
  }

  /* --- Lesen ---------------------------------------------------------------------- */

  /**
   * Deutet einen abgelegten Bestand.
   * problem: null       – unverändert brauchbar
   *          'corrupt'  – nicht lesbar
   *          'newer'    – aus einer neueren Programmversion
   *          'repaired' – lesbar, aber erst nach Reparaturen (warnings)
   */
  function interpret(raw) {
    var data;
    try { data = JSON.parse(raw); }
    catch (err) { return { problem: 'corrupt', error: err }; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { problem: 'corrupt' };
    try {
      var version = data.schemaVersion;
      var migrated = BAO.migrations.migrate(data);
      var checked = schema.validateState(migrated.state);
      if (!checked.state) return { problem: 'corrupt' };
      if (migrated.error) return { problem: 'newer', state: checked.state, version: version, message: migrated.error };
      return {
        problem: checked.warnings.length ? 'repaired' : null,
        state: checked.state, warnings: checked.warnings, applied: migrated.applied
      };
    } catch (err) {
      return { problem: 'corrupt', error: err };
    }
  }

  /* --- Anhalten ------------------------------------------------------------------- */

  function beginHold(next, announce) {
    hold = next;
    setStorage('hold', next.reason, HOLD_MESSAGES[next.reason] || '');
    emitStorage();
    if (announce) incident('hold', { reason: next.reason });
  }

  /** Auskunft für die Oberfläche – ohne den Bestand selbst. */
  function holdInfo() {
    if (!hold) return null;
    return {
      reason: hold.reason,
      problem: hold.problem || '',
      version: hold.version,
      warnings: (hold.warnings || []).slice(),
      size: hold.raw ? hold.raw.length : 0,
      unsaved: dirty
    };
  }

  /** Der unveränderte Stand, um den es beim Anhalten geht (zum Herunterladen). */
  function heldRaw() { return hold && hold.raw ? hold.raw : null; }

  /**
   * Schreibt den jetzigen Stand an die Stelle des angehaltenen und hebt
   * diesen vorher unverändert auf (siehe storage.setAside).
   * @returns {{raw: string|null, kept: boolean, key: string}}
   */
  function supersede() {
    var held = hold;
    var raw = storage.isAvailable() ? storage.readRaw() : null;
    var copy = { raw: raw, kept: false, key: '' };
    hold = null;
    setStorage('ok', '', '');

    if (raw !== null) {
      var aside = storage.setAside(raw);
      if (!aside.ok && held.reason === 'corrupt') {
        // Unlesbar ist dieser Stand ohnehin: Er zieht um, statt verdoppelt zu werden.
        storage.removeRaw();
        aside = storage.setAside(raw);
      }
      copy.kept = aside.ok;
      copy.key = aside.key;
    }

    lastRaw = storage.readRaw();           // null, wenn der alte Stand umgezogen ist
    dirty = true;
    persist.cancel();
    persistNow();
    if (storageKind === 'quota' && copy.kept && held.reason !== 'corrupt') {
      // Kopie und neuer Stand passen nicht gemeinsam in den Speicher. Der
      // neue Stand geht vor – die Oberfläche bietet den alten als Datei an.
      storage.removeAside(copy.key);
      copy.kept = false;
      copy.key = '';
      persistNow();
    }
    if (raw !== null && !copy.kept) incident('original-unkept', { raw: raw, reason: held.reason });
    return copy;
  }

  /**
   * Beendet das Anhalten mit einer Entscheidung.
   *   'corrupt'  – „neu beginnen“: Der frische Bestand wird abgelegt.
   *   'repaired' – der reparierte Bestand wird abgelegt.
   *   'conflict' – choice: 'merge' (beide Stände), 'theirs' (der des anderen
   *                Fensters) oder 'mine' (der dieses Fensters).
   * 'newer' und 'foreign' enden nur durch Neuladen oder durch replaceState.
   * @returns {object|null} Auskunft über das Ergebnis; null, wenn nichts geschah.
   */
  function resolveHold(choice) {
    if (!hold) return null;
    var held = hold;

    if (held.reason === 'corrupt' || held.reason === 'repaired') {
      var copy = supersede();
      return { reason: held.reason, kept: copy.kept };
    }

    if (held.reason !== 'conflict') return null;

    // Hat sich seit der Rückfrage wieder etwas getan, gilt der neueste Stand.
    var stored = storage.readRaw();
    if (stored !== held.raw) {
      lastRaw = stored;
      if (!refreshConflict(stored)) return null;
    }

    if (choice === 'theirs' && held.incoming) {
      hold = null;
      adopt(held.incoming, held.raw);
      return { reason: 'conflict', choice: 'theirs' };
    }

    var merged = choice === 'merge' && held.incoming;
    if (merged) {
      // Grundlage ist dieses Fenster; aus dem anderen kommt hinzu, was hier
      // fehlt oder dort jünger ist (dieselben Regeln wie beim Einlesen).
      state = BAO.backup.merge(state, held.incoming).state;
      undoStack.length = 0;
      redoStack.length = 0;
    }
    hold = null;
    setStorage('ok', '', '');
    lastRaw = held.raw;
    dirty = true;
    persist.cancel();
    persistNow();
    if (merged) notify({ reason: 'external', merged: true });
    return { reason: 'conflict', choice: merged ? 'merge' : 'mine' };
  }

  /* --- Schreiben -------------------------------------------------------------------- */

  function persistNow() {
    if (!state) return;
    if (hold) { emitStorage(); return; }

    // Steht im Speicher etwas anderes als das, was dieses Fenster zuletzt
    // gelesen oder geschrieben hat, war ein anderes Fenster am Werk.
    if (storage.isAvailable()) {
      var stored = storage.readRaw();
      if (stored !== lastRaw) {
        externalChange(stored);
        if (hold || !dirty) return;
      }
    }

    state.meta.updatedAt = util.nowISO();
    var raw = JSON.stringify(state);
    var result = storage.writeRaw(raw);
    // Speicher voll? Dann weicht zuerst die Sicherheitskopie eines früheren
    // Imports – der laufende Bestand ist wichtiger als sie.
    if (!result.ok && result.quota && storage.dropSafetyCopy()) {
      result = storage.writeRaw(raw);
      if (result.ok && !replacing) incident('safety-dropped');
    }
    if (result.ok) {
      lastRaw = raw;
      dirty = false;
      setStorage('ok', '', '');
      lastSavedAt = util.nowISO();
    } else if (!storage.isAvailable()) {
      lastRaw = raw;
      dirty = false;
      setStorage('session', 'session', SESSION_MESSAGE);
    } else if (result.quota) {
      setStorage('error', 'quota', 'Der lokale Speicher ist voll. Bitte exportieren und nicht mehr benötigte Einträge archivieren.');
    } else {
      setStorage('error', 'failed', 'Die Daten konnten nicht gespeichert werden.');
    }
    emitStorage();
  }

  /** Legt ab, was in diesem Fenster noch offen ist – und nur das. */
  function flush() {
    if (!dirty) return;
    persist.cancel();
    persistNow();
  }

  /* --- Ein zweites Fenster ------------------------------------------------------------
     Alle Fenster derselben Herkunft teilen sich einen Speicher. Schriebe
     jedes einfach seinen Stand, überschriebe das zuletzt benutzte, was im
     anderen entstanden ist. Deshalb:
       – Hat dieses Fenster nichts Offenes, übernimmt es den neuen Stand.
       – Hat es selbst Ungespeichertes, wird nichts überschrieben: Der
         Speicher hält an und die Oberfläche fragt, welcher Stand gilt.
       – Kann es den neuen Stand nicht lesen (neuere Programmversion), hält
         es ebenfalls an. */

  function checkExternal() {
    if (!state || !storage.isAvailable()) return;
    var stored = storage.readRaw();
    if (stored !== lastRaw) externalChange(stored);
  }

  /**
   * Die Rückfrage „zwei Fenster“ ist offen und das andere Fenster hat weiter
   * gespeichert: Zur Wahl steht ab jetzt sein neuester Stand.
   * @returns {boolean} false, wenn sich dieser Stand nicht mehr übernehmen lässt
   */
  function refreshConflict(stored) {
    var again = stored === null ? null : interpret(stored);
    if (again && again.problem) {
      beginHold({ reason: 'foreign', raw: stored, problem: again.problem, version: again.version }, true);
      return false;
    }
    hold.raw = stored;
    hold.incoming = again ? again.state : null;
    return true;
  }

  function externalChange(stored) {
    // Von jetzt an ist dieser Stand bekannt: Derselbe Unterschied wird nicht
    // noch einmal gemeldet, wenn das Fenster das nächste Mal nachsieht.
    lastRaw = stored;
    if (hold) {
      // Nur lesend geöffnet: Was im neueren Programm weiter geschieht, ist
      // zu erwarten.
      if (hold.reason === 'newer' || hold.reason === 'foreign') { hold.raw = stored; return; }
      if (hold.reason === 'conflict') { refreshConflict(stored); return; }
      // Die Rückfragen vom Start (beschädigt, repariert) gelten dem Stand,
      // der beim Start im Speicher lag. Den gibt es so nicht mehr.
      beginHold({ reason: 'foreign', raw: stored, problem: 'changed' }, true);
      return;
    }
    if (stored === null) {
      // Der Bestand wurde entfernt (Browserdaten geleert). Zu übernehmen gibt
      // es nichts – dieses Fenster legt seinen Stand bei nächster Gelegenheit
      // wieder ab.
      dirty = true;
      return;
    }
    var incoming = interpret(stored);
    if (incoming.problem) {
      beginHold({ reason: 'foreign', raw: stored, problem: incoming.problem, version: incoming.version }, true);
      return;
    }
    if (dirty) {
      beginHold({ reason: 'conflict', raw: stored, incoming: incoming.state }, true);
      return;
    }
    adopt(incoming.state, stored);
  }

  function hasId(list, id) {
    return (list || []).some(function (item) { return item.id === id; });
  }

  /** Übernimmt den Stand, den ein anderes Fenster abgelegt hat. */
  function adopt(next, raw) {
    // Fach und Lerngruppe sind Sache des Fensters: Wer hier an der 9b
    // arbeitet, bleibt dort, auch wenn nebenan die 10a gewählt wird.
    var own = (state && state.ui) || {};
    if (own.subjectId && hasId(next.subjects, own.subjectId)) next.ui.subjectId = own.subjectId;
    if (own.groupId && hasId(next.groups, own.groupId)) next.ui.groupId = own.groupId;

    state = next;
    lastRaw = raw;
    dirty = false;
    // Die Momentaufnahmen stammen aus dem alten Stand. Ein „Rückgängig“
    // würde mit ihnen überschreiben, was im anderen Fenster entstanden ist.
    undoStack.length = 0;
    redoStack.length = 0;
    persist.cancel();
    setStorage('ok', '', '');
    lastSavedAt = (state.meta && state.meta.updatedAt) || util.nowISO();
    emitStorage();
    notify({ reason: 'external' });
  }

  /**
   * Der Bestand merkt sich, seit wann es Änderungen ohne Sicherungsdatei gibt
   * (meta.unsavedSince) und wann zuletzt exportiert wurde (meta.lastBackupAt).
   * Ein Bestand aus einer älteren Programmversion kennt beides noch nicht: Er
   * gilt ab jetzt als ungesichert – niemand weiß, ob es eine Datei gibt.
   * Ein frisch angelegter Bestand hat dagegen noch nichts zu sichern.
   */
  function trackBackupFields(target, fresh) {
    var meta = target.meta;
    if (meta.changedAt === undefined) {
      var legacy = !fresh && !meta.lastBackupAt;
      meta.changedAt = legacy ? (meta.updatedAt || util.nowISO()) : '';
      if (meta.unsavedSince === undefined) meta.unsavedSince = legacy ? util.nowISO() : '';
    }
    if (meta.unsavedSince === undefined) meta.unsavedSince = '';
    if (meta.lastBackupAt === undefined) meta.lastBackupAt = '';
  }

  /* --- Initialisierung ---------------------------------------------------- */

  function freshState(options) {
    var fresh = schema.emptyState();
    if (options.seed !== false && BAO.seed) BAO.seed.fill(fresh);
    return fresh;
  }

  function init(options) {
    options = options || {};
    var raw = storage.readRaw();
    var found = raw ? interpret(raw) : null;
    var startedFresh = false;
    lastRaw = raw;

    if (!found) {
      state = freshState(options);
      startedFresh = true;
    } else if (found.problem === 'corrupt') {
      // Nichts davon ist benutzbar. Die App zeigt einen frischen Bestand,
      // legt ihn aber nicht ab, bevor entschieden ist, was mit dem alten wird.
      console.warn('Der gespeicherte Bestand konnte nicht gelesen werden:', found.error || '');
      state = freshState(options);
      startedFresh = true;
      hold = { reason: 'corrupt', raw: raw };
    } else {
      state = found.state;
      if (found.problem === 'newer') {
        console.warn(found.message);
        hold = { reason: 'newer', raw: raw, version: found.version };
      } else if (found.problem === 'repaired') {
        console.warn('Daten repariert:', found.warnings);
        hold = { reason: 'repaired', raw: raw, warnings: found.warnings };
      }
    }

    // Ein neuerer Bestand bleibt, wie er ist – auch sein Versionsvermerk.
    if (!hold || hold.reason !== 'newer') state.meta.appVersion = schema.APP_VERSION;
    trackBackupFields(state, startedFresh);

    if (hold) {
      setStorage('hold', hold.reason, HOLD_MESSAGES[hold.reason]);
    } else if (!storage.isAvailable()) {
      setStorage('session', 'session', SESSION_MESSAGE);
    } else if (raw !== null && JSON.stringify(state) === raw) {
      // Nichts hat sich geändert: kein Grund zu schreiben. Ein zweites
      // Fenster, das nur geöffnet wird, lässt das erste damit in Ruhe.
      lastSavedAt = state.meta.updatedAt || '';
    } else {
      dirty = true;
      persistNow();
    }

    window.addEventListener('beforeunload', flush);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') flush(); else checkExternal();
    });
    window.addEventListener('storage', function (event) {
      // key === null: Der ganze Speicher wurde geleert.
      if (event.key !== null && event.key !== storage.KEY) return;
      checkExternal();
    });
    // Falls ein Ereignis ausbleibt (ein ruhender Tab), holt es der nächste
    // Blick in dieses Fenster nach.
    window.addEventListener('focus', checkExternal);
    window.addEventListener('pageshow', checkExternal);

    notify({ reason: 'init', startedFresh: startedFresh });
    return state;
  }

  function getState() { return state; }

  function subscribe(fn) {
    listeners.push(fn);
    return function () {
      var i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  /* --- Veränderungen ------------------------------------------------------ */

  /**
   * commit('Eintrag gelöscht', function (draft) { … })
   * options.undoable = false  -> reine Ansichts-/Einstellungsänderung
   */
  function commit(label, mutator, options) {
    options = options || {};
    var undoable = options.undoable !== false;
    var before = undoable ? JSON.stringify(state) : null;
    var draft = util.clone(state);
    var result = mutator(draft);
    if (result === false) return null;           // Mutator hat abgebrochen
    draft.meta.updatedAt = util.nowISO();
    // Inhaltliche Änderungen merken: Daran hängt der Hinweis, dass eine neue
    // Sicherungsdatei fällig ist (siehe BAO.backup.status).
    if (undoable) {
      draft.meta.changedAt = draft.meta.updatedAt;
      if (!draft.meta.unsavedSince) draft.meta.unsavedSince = draft.meta.updatedAt;
    }
    state = draft;

    if (undoable) {
      undoStack.push({ label: label, snapshot: before, at: util.nowISO() });
      if (undoStack.length > MAX_HISTORY) undoStack.shift();
      redoStack.length = 0;
    }

    dirty = true;
    persist();
    notify({ reason: 'commit', label: label, undoable: undoable, payload: options.payload });
    return result === undefined ? true : result;
  }

  /** Ersetzt den gesamten Bestand (Import, Wiederherstellung). */
  function replaceState(nextState, label) {
    var before = JSON.stringify(state);
    var held = hold;
    var safety = null;
    replacing = true;
    try {
      // Ein angehaltener Stand wandert unverändert beiseite (supersede);
      // sonst sichert eine Sicherheitskopie, was bisher galt.
      if (!held) safety = storage.saveSafetyCopy(JSON.parse(before));
      state = nextState;
      // Ein eingelesener oder neu angelegter Bestand bringt seinen eigenen
      // Sicherungsstand mit; fehlt er, gilt: nichts Ungesichertes.
      trackBackupFields(state, true);
      undoStack.push({ label: label || 'Bestand ersetzt', snapshot: before, at: util.nowISO() });
      if (undoStack.length > MAX_HISTORY) undoStack.shift();
      redoStack.length = 0;
      dirty = true;
      if (held) {
        supersede();
      } else {
        persist.cancel();
        persistNow();
      }
    } finally {
      replacing = false;
    }
    // Die zugesagte Sicherheitskopie gibt es nur, wenn sie wirklich im
    // Speicher liegt – sie kann am Platz gescheitert oder beim Ablegen des
    // neuen Bestands wieder gewichen sein. Dann springt eine Datei ein.
    if (!held && storage.isAvailable() && !(safety && safety.ok && storage.hasSafetyCopy())) {
      incident('safety-missing', { snapshot: before, label: label || '' });
    }
    notify({ reason: 'replace', label: label });
  }

  function canUndo() { return undoStack.length > 0; }
  function canRedo() { return redoStack.length > 0; }
  function lastUndoLabel() { return undoStack.length ? undoStack[undoStack.length - 1].label : ''; }

  /* Rückgängig und Wiederholen stellen einen früheren Bestand her – mitsamt
     seinen Vermerken zur Sicherung. Wurde inzwischen eine Sicherungsdatei
     erstellt, bleibt sie die jüngste, und der Bestand weicht nun von ihr ab. */
  function keepBackupTrack(previous) {
    var meta = state.meta;
    if (!previous || !previous.lastBackupAt) return;
    if (String(meta.lastBackupAt || '') >= previous.lastBackupAt) return;
    meta.lastBackupAt = previous.lastBackupAt;
    if (!meta.unsavedSince) meta.unsavedSince = util.nowISO();
  }

  function undo() {
    if (!undoStack.length) return null;
    var entry = undoStack.pop();
    var previousMeta = state.meta;
    redoStack.push({ label: entry.label, snapshot: JSON.stringify(state), at: util.nowISO() });
    state = JSON.parse(entry.snapshot);
    keepBackupTrack(previousMeta);
    dirty = true;
    persist.cancel();
    persistNow();
    notify({ reason: 'undo', label: entry.label });
    return entry.label;
  }

  function redo() {
    if (!redoStack.length) return null;
    var entry = redoStack.pop();
    var previousMeta = state.meta;
    undoStack.push({ label: entry.label, snapshot: JSON.stringify(state), at: util.nowISO() });
    state = JSON.parse(entry.snapshot);
    keepBackupTrack(previousMeta);
    dirty = true;
    persist.cancel();
    persistNow();
    notify({ reason: 'redo', label: entry.label });
    return entry.label;
  }

  function storageInfo() {
    return {
      state: storageState,
      kind: storageKind,
      message: storageMessage,
      savedAt: lastSavedAt,
      bytes: storage.approximateSize(),
      usage: storage.usage(),
      available: storage.isAvailable(),
      unsaved: dirty
    };
  }

  BAO.store = {
    init: init,
    getState: getState,
    subscribe: subscribe,
    commit: commit,
    replaceState: replaceState,
    undo: undo,
    redo: redo,
    canUndo: canUndo,
    canRedo: canRedo,
    lastUndoLabel: lastUndoLabel,
    flush: flush,
    storageInfo: storageInfo,
    hold: holdInfo,
    heldRaw: heldRaw,
    resolveHold: resolveHold,
    checkExternal: checkExternal
  };
})(window.BAO = window.BAO || {});
