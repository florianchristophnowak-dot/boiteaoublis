/* ==========================================================================
   Zustandsspeicher
   Ein einziger Zustand, veränderbar nur über commit(). Jeder commit legt eine
   Momentaufnahme für „Rückgängig“ an und speichert verzögert lokal.

   Die Handschrift ist davon ausgenommen, was das Kopieren angeht: Striche
   und Strichlisten sind eingefroren und werden zwischen dem Zustand, seinem
   Entwurf und den Momentaufnahmen geteilt. Ein Strich mehr kostet damit
   gleich viel, ob das Whiteboard zehn Striche trägt oder zehntausend. Wer
   Striche ändert, setzt eine neue Liste ein (board.strokes = …) und neue
   Strichobjekte an die Stelle der alten.

   Abgelegt wird an zwei Orten: Der Bestand liegt als ein Dokument im lokalen
   Speicher (core/storage.js), die Striche liegen in der Datenbank des
   Browsers (core/inkstore.js, core/inkvault.js). Das Dokument nennt, zu
   welcher Handschrift es gehört („inkStore“: Generation, Stand, Strichzahl
   je Whiteboard). Gibt es die Datenbank nicht, stehen die Striche wie
   früher im Dokument selbst.

   Vier Zusagen schützen den Bestand:
   1. Was diese Programmversion nicht unverändert übernehmen kann – ein
      beschädigter, teilweise unlesbarer oder neuerer Bestand –, wird nicht
      überschrieben, bevor die Lehrkraft entschieden hat. Bis dahin ist der
      Speicher „angehalten“ (hold): Es wird nichts geschrieben.
   2. Geschrieben wird nur, was sich in diesem Fenster geändert hat, und nie
      über etwas hinweg, das ein anderes Fenster inzwischen abgelegt hat.
   3. Was dabei geschieht, erfährt die Oberfläche sofort: der Speicherstand
      über das Ereignis „bao:storage“, besondere Vorfälle über „bao:incident“.
   4. Das Dokument verweist nur auf Handschrift, die in der Datenbank
      angekommen ist: erst die Striche, dann das Dokument. Ist die Datenbank
      beim Lesen weiter als das Dokument, zählt ihr Stand. Wer einen fremden
      oder ersetzten Stand übernimmt, beginnt eine neue Generation; die
      bisherige bleibt für die Sicherheitskopie und für beiseitegelegte
      Stände unberührt liegen.
   ========================================================================== */
(function (BAO) {
  'use strict';

  var util = BAO.util;
  var schema = BAO.schema;
  var storage = BAO.storage;
  var vault = BAO.inkVault;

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

  var inkMode = 'inline';        // Wo die Striche liegen: 'inline' im Dokument, 'idb' in der Datenbank des Browsers
  var needTakeover = false;      // Beim nächsten Ablegen beginnt eine neue Generation der Handschrift.
  var incoming = null;           // { raw } – ein fremder Stand wird gerade aus der Datenbank vervollständigt
  var inkWait = false;           // Das Dokument wartet darauf, dass die Datenbank die Striche bestätigt.
  var inkRetried = false;        // Nach einem Fehlschlag der Datenbank lief schon ein zweiter Anlauf.
  var migrating = false;         // Die Striche ziehen gerade aus dem Dokument in die Datenbank um.
  var migrationOff = false;      // In dieser Sitzung nicht (mehr) umziehen.
  var stallTimer = null;
  var readyWaiters = [];
  var earlySettings = null;      // die Einstellungen aus dem Dokument, solange der Bestand noch geladen wird

  /* Wartezeiten in Millisekunden – als Objekt, damit Prüfungen sie verkürzen können. */
  var timing = {
    stall: [350, 1200],          // nach einem Schreibkonflikt in der Datenbank: so lange auf den Bestand des anderen Fensters warten
    cleanup: 8000,               // nach dem Start: verwaiste Generationen aufräumen
    cleanupAge: 10 * 60 * 1000   // nur, was so lange nicht mehr beschrieben wurde
  };

  var SESSION_MESSAGE = 'Der Browser erlaubt keine lokale Speicherung. Die Daten bleiben nur für diese Sitzung erhalten – bitte exportieren.';

  var HOLD_MESSAGES = {
    corrupt: 'Der gespeicherte Bestand lässt sich nicht lesen. Bis zur Entscheidung wird nichts gespeichert.',
    repaired: 'Der gespeicherte Bestand war teilweise beschädigt. Bis zur Entscheidung wird nichts gespeichert.',
    newer: 'Der Bestand stammt aus einer neueren Programmversion. In diesem Fenster wird nichts gespeichert.',
    conflict: 'Ein anderes Fenster hat den Bestand geändert. Bis zur Entscheidung wird hier nichts gespeichert.',
    foreign: 'Der Bestand wurde in einem anderen Fenster geändert. Dieses Fenster speichert nichts mehr – bitte neu laden.'
  };

  var persist = util.debounce(function () { persistNow(); }, 300);

  /* --- Handschrift: geteilt statt kopiert -------------------------------------------
     Alles außer den Strichen wird wie bisher über JSON kopiert – das ist bei
     einigen hundert Kilobyte eine Sache von Millisekunden. Die Striche machen
     den Bestand groß; sie wandern deshalb als Verweis mit. */

  var NO_STROKES = Object.freeze([]);

  /**
   * Der Bestand ohne Striche – eine flache Hülle, nur zum Schreiben als JSON.
   * keepPlace: Das Feld bleibt als Platzhalter stehen. Wer die Striche später
   * wieder einsetzt (fromSnapshot), erhält so dieselbe Reihenfolge der Felder
   * wie zuvor – und damit denselben Text, wenn der Bestand abgelegt wird.
   */
  function withoutInk(source, keepPlace) {
    var copy = Object.assign({}, source);
    copy.whiteboards = (source.whiteboards || []).map(function (wb) {
      var bare = Object.assign({}, wb);
      bare.strokes = keepPlace ? 0 : undefined;  // undefined: JSON lässt das Feld weg
      return bare;
    });
    return copy;
  }

  /** Strichlisten je Whiteboard, als Verweis. */
  function inkOf(source) {
    var ink = Object.create(null);
    (source.whiteboards || []).forEach(function (wb) { ink[wb.id] = wb.strokes; });
    return ink;
  }

  function attachInk(target, ink) {
    (target.whiteboards || []).forEach(function (wb) { wb.strokes = ink[wb.id] || NO_STROKES; });
    return target;
  }

  /**
   * Friert ein, was an Strichen neu ist. Danach lässt sich keine Liste und
   * kein Strich mehr an Ort und Stelle ändern – nur die Punktreihen bleiben
   * gewöhnliche Zahlenreihen, weil eingefrorene das Zeichnen verlangsamen.
   */
  function sealInk(target) {
    (target.whiteboards || []).forEach(function (wb) {
      var strokes = wb.strokes;
      if (!Array.isArray(strokes)) { wb.strokes = NO_STROKES; return; }
      if (Object.isFrozen(strokes)) return;
      for (var i = 0; i < strokes.length; i++) {
        if (strokes[i] && !Object.isFrozen(strokes[i])) Object.freeze(strokes[i]);
      }
      Object.freeze(strokes);
    });
    return target;
  }

  /** Momentaufnahme für „Rückgängig“: der Text ohne Striche, die Striche als Verweis. */
  function snapshotOf(source) { return { light: JSON.stringify(withoutInk(source, true)), ink: inkOf(source) }; }

  function fromSnapshot(snapshot) { return attachInk(JSON.parse(snapshot.light), snapshot.ink); }

  /** Der vollständige Bestand einer Momentaufnahme als Text (für eine Datei). */
  function snapshotText(snapshot) { return JSON.stringify(fromSnapshot(snapshot)); }

  function countStrokes(source) {
    return ((source && source.whiteboards) || []).reduce(function (sum, wb) {
      return sum + (wb.strokes ? wb.strokes.length : 0);
    }, 0);
  }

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

  /* --- Das abgelegte Dokument --------------------------------------------------------
     Mit Datenbank steht im Dokument statt der Striche ein Verweis:
       "inkStore": { "gen": Generation, "rev": Stand, "counts": { Whiteboard: Strichzahl } }
     Die Strichzahlen dienen der Kontrolle beim Lesen: Fehlt etwas, wird es
     gemeldet, statt dass ein Whiteboard stillschweigend leerer erscheint. */

  var INK_KEY = 'inkStore';
  var INK_PATTERN = /"inkStore":\{"gen":"([^"]+)"/g;

  /** Der Bestand als Text, wie er im lokalen Speicher liegt. */
  function serialize(source) {
    if (inkMode !== 'idb') return JSON.stringify(source);
    var light = withoutInk(source);
    light[INK_KEY] = vault.ref(source.whiteboards);
    return JSON.stringify(light);
  }

  /** Zerlegt den abgelegten Text in das Dokument und – falls vorhanden – den Verweis auf die Handschrift. */
  function parseStored(raw) {
    var data;
    try { data = JSON.parse(raw); }
    catch (err) { return { problem: 'corrupt', error: err }; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { problem: 'corrupt' };
    var ref = null;
    var lost = false;
    if (INK_KEY in data) {
      if (vault.isRef(data[INK_KEY])) ref = data[INK_KEY];
      else lost = true;
      delete data[INK_KEY];
    }
    return { data: data, ref: ref, lost: lost };
  }

  function strokeWord(n) { return n.toLocaleString('de-DE') + ' ' + (n === 1 ? 'Strich' : 'Striche'); }

  function boardWord(n) { return n === 1 ? 'einem Whiteboard' : n + ' Whiteboards'; }

  /**
   * Setzt die gelesene Handschrift in das Dokument ein und hält fest, was fehlt.
   * @returns {{gen: string, rev: number|null, layouts: object, usable: boolean, reachable: boolean,
   *   status: string, lost: Object<string, number>}} status: wie vault.load, dazu 'short' (die
   *   Generation ist da, aber es fehlen Striche); lost: fehlende Striche je Whiteboard
   */
  function placeInk(data, ref, loaded, warnings) {
    var layouts = loaded.layouts;
    var counts = (ref.counts && typeof ref.counts === 'object') ? ref.counts : {};
    var exact = loaded.status !== 'ok' || loaded.rev === ref.rev;   // Ist die Datenbank weiter, zählt ihr Stand.
    var expectedAll = 0;
    var expectedBoards = 0;
    var missing = 0;
    var affected = 0;
    var lost = {};
    (Array.isArray(data.whiteboards) ? data.whiteboards : []).forEach(function (wb) {
      if (!wb || typeof wb !== 'object') return;
      var layout = layouts[wb.id] || (layouts[wb.id] = BAO.inkLayout.fromBlocks([]));
      wb.strokes = layout.strokes;
      var expected = Number(counts[wb.id]) || 0;
      if (expected > 0) { expectedAll += expected; expectedBoards += 1; }
      if (exact && layout.strokes.length < expected) {
        missing += expected - layout.strokes.length;
        affected += 1;
        lost[wb.id] = expected - layout.strokes.length;
      }
    });
    if (loaded.status === 'unavailable') {
      if (expectedAll) {
        warnings.push('Die Handschrift (' + strokeWord(expectedAll) + ' auf ' + boardWord(expectedBoards)
          + ') liegt in der Datenbank des Browsers, und die lässt sich gerade nicht lesen. Die Whiteboards erscheinen '
          + 'deshalb leer. Oft hilft es, alle Fenster der App zu schließen und sie neu zu öffnen.');
      }
    } else if (loaded.status === 'missing') {
      if (expectedAll) {
        warnings.push('Die Handschrift (' + strokeWord(expectedAll) + ' auf ' + boardWord(expectedBoards)
          + ') ist in der Datenbank des Browsers nicht mehr zu finden. Die Whiteboards erscheinen deshalb leer.');
      }
    } else if (missing) {
      warnings.push('Auf ' + boardWord(affected) + ' ' + (missing === 1 ? 'fehlt ein Strich' : 'fehlen ' + strokeWord(missing))
        + ': Die Datenbank des Browsers hat nicht alles erhalten, was zuletzt gezeichnet wurde.');
    } else if (loaded.status === 'behind') {
      warnings.push('Die letzte Änderung an der Handschrift (verschobene, umgefärbte oder radierte Striche) '
        + 'ist in der Datenbank des Browsers nicht angekommen.');
    }
    return {
      gen: ref.gen, rev: loaded.rev, layouts: layouts,
      usable: loaded.status === 'ok',
      reachable: loaded.status !== 'unavailable',
      status: loaded.status === 'ok' && missing ? 'short' : loaded.status,
      lost: lost
    };
  }

  /**
   * Deutet einen abgelegten Bestand.
   * problem: null       – unverändert brauchbar
   *          'corrupt'  – nicht lesbar
   *          'newer'    – aus einer neueren Programmversion
   *          'repaired' – lesbar, aber erst nach Reparaturen (warnings)
   * @param {object} parsed – Ergebnis von parseStored
   * @param {object|null} loaded – die Handschrift dazu (vault.load); null, wenn sie im Dokument steht
   */
  function finishInterpret(parsed, loaded) {
    if (parsed.problem) return parsed;
    var data = parsed.data;
    var inkWarnings = [];
    var link = null;
    try {
      if (parsed.ref) {
        link = placeInk(data, parsed.ref, loaded, inkWarnings);
      } else if (parsed.lost) {
        inkWarnings.push('Der Verweis auf die Handschrift in der Datenbank des Browsers war beschädigt. '
          + 'Die Whiteboards erscheinen deshalb leer.');
      }
      var version = data.schemaVersion;
      var migrated = BAO.migrations.migrate(data);
      var checked = schema.validateState(migrated.state);
      if (!checked.state) return { problem: 'corrupt' };
      if (migrated.error) {
        return { problem: 'newer', state: checked.state, version: version, message: migrated.error, link: link };
      }
      var warnings = inkWarnings.concat(checked.warnings);
      return {
        problem: warnings.length ? 'repaired' : null,
        state: checked.state, warnings: warnings, applied: migrated.applied, link: link,
        // Fehlt Handschrift? only: Sonst ist der Bestand in Ordnung.
        ink: inkWarnings.length
          ? { status: link ? link.status : 'missing', lost: link ? link.lost : {}, only: !checked.warnings.length }
          : null
      };
    } catch (err) {
      return { problem: 'corrupt', error: err };
    }
  }

  /**
   * Verweist ein fremder Stand auf genau die Handschrift, die dieses Fenster
   * im Arbeitsspeicher hält? Dann braucht es die Datenbank nicht.
   */
  function ownInk(ref) {
    if (inkMode !== 'idb' || !state || ref.gen !== vault.generation()) return null;
    var mark = vault.mark();
    if (ref.rev !== mark.rev || mark.rev !== mark.confirmed || !vault.inSync(state.whiteboards)) return null;
    var layouts = Object.create(null);
    state.whiteboards.forEach(function (wb) { layouts[wb.id] = vault.layoutOf(wb.id); });
    return { status: 'ok', rev: ref.rev, layouts: layouts };
  }

  /**
   * Deutet einen Stand, den ein anderes Fenster abgelegt hat, und ruft then
   * mit dem Ergebnis – sofort, wenn die Striche im Dokument stehen oder
   * unverändert die eigenen sind, sonst sobald sie aus der Datenbank gelesen
   * sind. Bis dahin wird nichts geschrieben (incoming).
   */
  function receive(raw, then) {
    var parsed = parseStored(raw);
    if (parsed.problem || !parsed.ref) { then(finishInterpret(parsed, null)); return; }
    var own = ownInk(parsed.ref);
    if (own) { then(finishInterpret(parsed, own)); return; }
    var ticket = { raw: raw };
    incoming = ticket;
    vault.load(parsed.ref).then(function (loaded) {
      if (incoming !== ticket) return;            // überholt: Ein neuerer Stand wird schon gelesen.
      incoming = null;
      var current = storage.isAvailable() ? storage.readRaw() : raw;
      if (current !== raw) { externalChange(current); return; }
      then(finishInterpret(parsed, loaded));
    });
  }

  /* --- Anhalten ------------------------------------------------------------------- */

  function holdMessage(held) {
    if (held.reason === 'repaired' && held.ink && held.ink.only) {
      if (held.ink.status === 'unavailable') return 'Die Handschrift lässt sich gerade nicht lesen. Bis zur Entscheidung wird nichts gespeichert.';
      if (held.ink.status === 'missing') return 'Die Handschrift ist nicht mehr zu finden. Bis zur Entscheidung wird nichts gespeichert.';
    }
    return HOLD_MESSAGES[held.reason] || '';
  }

  function beginHold(next, announce) {
    hold = next;
    setStorage('hold', next.reason, holdMessage(next));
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
      unsaved: dirty,
      // Nur beim Start: Fehlt Handschrift? '' | 'unavailable' | 'missing' | 'behind' | 'short'
      ink: hold.ink ? hold.ink.status : '',
      inkOnly: !!(hold.ink && hold.ink.only),
      inkLost: hold.ink ? Object.assign({}, hold.ink.lost) : {}
    };
  }

  /** Der unveränderte Stand, um den es beim Anhalten geht (zum Herunterladen, siehe completeRaw). */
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
    // Die Handschrift des alten Stands bleibt, wie sie ist – er verweist weiter auf sie.
    if (inkMode === 'idb') needTakeover = true;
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

  /** Setzt die Entscheidung „zwei Fenster“ um, sobald der Stand des anderen Fensters vollständig vorliegt. */
  function settleConflict(held, choice) {
    if (choice === 'theirs' && held.incoming) {
      hold = null;
      adopt(held.incoming, held.raw, held.link);
      return { reason: 'conflict', choice: 'theirs' };
    }

    var merged = choice === 'merge' && held.incoming;
    if (merged) {
      // Grundlage ist dieses Fenster; aus dem anderen kommt hinzu, was hier
      // fehlt oder dort jünger ist (dieselben Regeln wie beim Einlesen).
      state = sealInk(BAO.backup.merge(state, held.incoming).state);
      undoStack.length = 0;
      redoStack.length = 0;
    }
    hold = null;
    setStorage('ok', '', '');
    lastRaw = held.raw;
    dirty = true;
    if (inkMode === 'idb') needTakeover = true;
    persist.cancel();
    persistNow();
    emitStorage();                         // Das Anhalten ist vorbei – auch wenn das Dokument erst gleich folgt.
    if (merged) notify({ reason: 'external', merged: true });
    return { reason: 'conflict', choice: merged ? 'merge' : 'mine' };
  }

  /**
   * Beendet das Anhalten mit einer Entscheidung.
   *   'corrupt'  – „neu beginnen“: Der frische Bestand wird abgelegt.
   *   'repaired' – der reparierte Bestand wird abgelegt.
   *   'conflict' – choice: 'merge' (beide Stände), 'theirs' (der des anderen
   *                Fensters) oder 'mine' (der dieses Fensters).
   * 'newer' und 'foreign' enden nur durch Neuladen oder durch replaceState.
   * @returns {object|null} Auskunft über das Ergebnis; null, wenn nichts geschah.
   *   waiting: true – die Entscheidung steht, umgesetzt wird sie, sobald der
   *   Stand des anderen Fensters aus der Datenbank gelesen ist.
   */
  function resolveHold(choice) {
    if (!hold) return null;
    var held = hold;

    if (held.reason === 'corrupt' || held.reason === 'repaired') {
      var copy = supersede();
      return { reason: held.reason, kept: copy.kept };
    }

    if (held.reason !== 'conflict') return null;

    var stored = storage.readRaw();
    if (choice !== 'theirs' && choice !== 'merge') {
      // „Mein Stand gilt“: Was vom anderen Fenster noch gelesen wird, braucht es nicht mehr.
      incoming = null;
      held.raw = stored;
      held.incoming = null;
      return settleConflict(held, 'mine');
    }

    // Hat sich seit der Rückfrage wieder etwas getan, gilt der neueste Stand.
    if (stored !== held.raw && !held.pending) {
      lastRaw = stored;
      refreshConflict(stored);
      if (hold !== held) return null;
    }
    if (held.pending) {
      held.choice = choice;
      return { reason: 'conflict', choice: choice, waiting: true };
    }
    return settleConflict(held, choice);
  }

  /* --- Schreiben -------------------------------------------------------------------- */

  /**
   * Bringt die Handschrift in die Datenbank, bevor das Dokument auf sie verweist.
   * @returns {string} 'yes'   – das Dokument darf jetzt geschrieben werden;
   *                   'no'    – erst, wenn die Datenbank bestätigt hat (es folgt dann von selbst);
   *                   'stale' – das Fenster schließt, und auf die Bestätigung der letzten
   *                             Striche lässt sich nicht warten: Das Dokument wird mit dem
   *                             zuletzt bestätigten Stand der Handschrift geschrieben.
   */
  function secureInk(flushing) {
    // Unterbrochen: Entweder klärt es die Rückfrage „zwei Fenster“ oder ein neuer Anlauf (onInkFailure).
    if (vault.failure() && !needTakeover) return 'no';
    if (needTakeover || !vault.generation()) {
      needTakeover = false;
      vault.takeover(state.whiteboards);
    } else {
      vault.sync(state.whiteboards);
    }
    if (vault.settled()) return 'yes';
    if (!inkWait) {
      inkWait = true;
      vault.whenSettled(function () {
        inkWait = false;
        if (dirty && !hold && !vault.failure()) persistNow();
      });
    }
    // Eine Generation, die erst entsteht, hat noch keinen Stand, auf den sich verweisen ließe.
    return flushing && !vault.isBuilding() ? 'stale' : 'no';
  }

  function persistNow(flushing) {
    if (!state) return;
    if (hold) { emitStorage(); return; }
    if (incoming) return;                  // Ein fremder Stand wird gerade gelesen – erst danach.

    // Steht im Speicher etwas anderes als das, was dieses Fenster zuletzt
    // gelesen oder geschrieben hat, war ein anderes Fenster am Werk.
    if (storage.isAvailable()) {
      var stored = storage.readRaw();
      if (stored !== lastRaw) {
        externalChange(stored);
        if (hold || incoming || !dirty) return;
      }
    }

    var inkState = inkMode === 'idb' ? secureInk(flushing) : 'yes';
    if (inkState === 'no') return;

    state.meta.updatedAt = util.nowISO();
    var raw = serialize(state);
    var result = storage.writeRaw(raw);
    // Speicher voll? Dann weicht zuerst die Sicherheitskopie eines früheren
    // Imports – der laufende Bestand ist wichtiger als sie.
    if (!result.ok && result.quota && storage.dropSafetyCopy()) {
      result = storage.writeRaw(raw);
      if (result.ok && !replacing) incident('safety-dropped');
    }
    if (result.ok) {
      lastRaw = raw;
      // 'stale': Das Dokument nennt noch den vorletzten Stand der Handschrift.
      // Lebt das Fenster weiter, folgt es, sobald die Datenbank bestätigt hat.
      dirty = inkState === 'stale';
      inkRetried = false;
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
    considerMigration();
  }

  /** Legt ab, was in diesem Fenster noch offen ist – und nur das. */
  function flush() {
    if (!dirty) return;
    persist.cancel();
    persistNow(true);
  }

  /* --- Wenn die Datenbank nicht mitspielt ------------------------------------------------
     'rev':  Ein anderes Fenster hat an derselben Handschrift weitergeschrieben.
             Sein Dokument folgt gleich – dann greift die Rückfrage „zwei
             Fenster“. Bleibt es aus (das Fenster wurde geschlossen, bevor es
             ablegen konnte), übernimmt dieses Fenster mit einer neuen Generation.
     sonst:  Die Datenbank nimmt nichts an (voll, gesperrt, defekt). Ein
             zweiter Anlauf von vorn; scheitert auch er, stehen die Striche
             wieder im Dokument – so, als gäbe es die Datenbank nicht. */

  function onInkFailure(failure) {
    if (inkMode !== 'idb') return;         // Umzug in die Datenbank: siehe considerMigration
    window.clearTimeout(stallTimer);
    if (failure.reason === 'rev') {
      var waits = timing.stall.slice();
      var look = function () {
        if (!vault.failure() || hold || incoming) return;   // geklärt, oder die Rückfrage läuft
        checkExternal();
        if (!vault.failure() || hold || incoming) return;
        if (waits.length) { stallTimer = window.setTimeout(look, waits.shift()); return; }
        needTakeover = true;
        dirty = true;
        persist.cancel();
        persistNow();
      };
      stallTimer = window.setTimeout(look, waits.shift());
      return;
    }
    if (!inkRetried) {
      inkRetried = true;
      needTakeover = true;
      dirty = true;
      persist();
      return;
    }
    console.warn('Die Datenbank des Browsers nimmt die Handschrift nicht an (' + failure.reason
      + '). Die Striche liegen ab jetzt wieder im lokalen Speicher.');
    inkMode = 'inline';
    migrationOff = true;
    needTakeover = false;
    vault.detach();
    dirty = true;
    persist.cancel();
    persistNow();
  }

  vault.onFailure(onInkFailure);

  /* --- Umzug in die Datenbank ---------------------------------------------------------------
     Ein Bestand, dessen Striche noch im Dokument stehen (aus einer älteren
     Programmversion oder aus einem Browser ohne Datenbank), zieht im
     Hintergrund um: erst alle Striche in eine neue Generation, und nur wenn
     das gelungen ist, wird das Dokument ohne Striche abgelegt. Bricht der
     Umzug ab, bleibt alles, wie es war. */

  function considerMigration() {
    if (inkMode !== 'inline' || migrating || migrationOff || hold || incoming || !state) return;
    if (!storage.isAvailable()) return;
    migrating = true;
    BAO.inkStore.open().then(function (ok) {
      if (!ok) { migrating = false; migrationOff = true; return; }
      if (inkMode !== 'inline' || hold || incoming) { migrating = false; return; }
      var built = vault.takeover(state.whiteboards);
      vault.whenSettled(function () {
        migrating = false;
        if (vault.generation() !== built || inkMode !== 'inline') return;
        if (vault.failure()) { vault.detach(); migrationOff = true; return; }
        // Hat inzwischen ein anderes Fenster abgelegt? Dann gilt dessen Stand (oder die Rückfrage).
        if (!hold && !incoming) checkExternal();
        if (vault.generation() !== built || inkMode !== 'inline') return;
        if (hold || incoming) { vault.detach(); return; }
        inkMode = 'idb';
        dirty = true;
        persist.cancel();
        persistNow();
        BAO.inkStore.keep();
      });
    }, function () {
      migrating = false;
      migrationOff = true;
    });
  }

  /* --- Aufräumen -----------------------------------------------------------------------------
     Generationen, auf die nichts mehr verweist – weder der Bestand noch die
     Sicherheitskopie noch ein beiseitegelegter Stand –, werden entfernt.
     Was gerade erst beschrieben wurde, bleibt: Es könnte die Generation
     sein, die ein anderes Fenster in diesem Augenblick aufbaut. */

  function generationsIn(text, into) {
    if (typeof text !== 'string' || !text) return;
    INK_PATTERN.lastIndex = 0;
    var match;
    while ((match = INK_PATTERN.exec(text))) into[match[1]] = true;
  }

  function referencedGenerations() {
    var used = Object.create(null);
    if (vault.generation()) used[vault.generation()] = true;
    generationsIn(storage.readRaw(), used);
    generationsIn(storage.readSafetyRaw(), used);
    storage.listAside().forEach(function (copy) { generationsIn(storage.readAside(copy.key), used); });
    if (hold && hold.raw) generationsIn(hold.raw, used);
    return used;
  }

  function cleanUp() {
    if (!BAO.inkStore.isOpen()) return Promise.resolve(0);
    return BAO.inkStore.list().then(function (found) {
      var used = referencedGenerations();
      var now = Date.now();
      var gone = found.filter(function (entry) {
        if (used[entry.gen]) return false;
        var written = Date.parse(entry.writtenAt || entry.createdAt || '');
        return !isFinite(written) || now - written >= timing.cleanupAge;
      });
      return Promise.all(gone.map(function (entry) { return BAO.inkStore.remove(entry.gen); }))
        .then(function () { return gone.length; });
    });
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
   * gespeichert: Zur Wahl steht ab jetzt sein neuester Stand. Muss dessen
   * Handschrift erst gelesen werden, ist die Rückfrage solange „pending“.
   */
  function refreshConflict(stored) {
    var held = hold;
    if (stored === null) {
      held.raw = null;
      held.incoming = null;
      held.link = null;
      held.pending = false;
      return;
    }
    held.pending = true;
    receive(stored, function (again) {
      if (hold !== held) return;               // inzwischen entschieden
      held.pending = false;
      if (again.problem) {
        beginHold({ reason: 'foreign', raw: stored, problem: again.problem, version: again.version }, true);
        return;
      }
      held.raw = stored;
      held.incoming = again.state;
      held.link = again.link;
      if (held.choice) {
        // Die Entscheidung fiel, während noch gelesen wurde.
        var choice = held.choice;
        held.choice = '';
        settleConflict(held, choice);
      }
    });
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
      // wieder ab, die Handschrift von Grund auf.
      dirty = true;
      incoming = null;
      if (inkMode === 'idb') needTakeover = true;
      return;
    }
    receive(stored, function (found) {
      if (found.problem) {
        beginHold({ reason: 'foreign', raw: stored, problem: found.problem, version: found.version }, true);
        return;
      }
      if (dirty) {
        beginHold({ reason: 'conflict', raw: stored, incoming: found.state, link: found.link }, true);
        return;
      }
      adopt(found.state, stored, found.link);
    });
  }

  function hasId(list, id) {
    return (list || []).some(function (item) { return item.id === id; });
  }

  /** Dieses Fenster schreibt ab jetzt dort weiter, wo der übernommene Stand seine Handschrift hat. */
  function followInk(link) {
    needTakeover = false;
    window.clearTimeout(stallTimer);
    if (link && link.usable) {
      inkMode = 'idb';
      vault.attach(link.gen, link.rev, link.layouts);
      return;
    }
    // Der andere Stand trägt seine Striche im Dokument (ein Browser ohne
    // Datenbank). Dann gilt das auch hier – zwei Fenster ziehen nicht
    // gegeneinander um.
    if (inkMode === 'idb' || vault.generation()) vault.detach();
    inkMode = 'inline';
    migrationOff = true;
  }

  /** Übernimmt den Stand, den ein anderes Fenster abgelegt hat. */
  function adopt(next, raw, link) {
    // Fach und Lerngruppe sind Sache des Fensters: Wer hier an der 9b
    // arbeitet, bleibt dort, auch wenn nebenan die 10a gewählt wird.
    var own = (state && state.ui) || {};
    if (own.subjectId && hasId(next.subjects, own.subjectId)) next.ui.subjectId = own.subjectId;
    if (own.groupId && hasId(next.groups, own.groupId)) next.ui.groupId = own.groupId;

    state = sealInk(next);
    lastRaw = raw;
    dirty = false;
    followInk(link);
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

  /**
   * Liest den abgelegten Bestand. Stehen seine Striche in der Datenbank des
   * Browsers, ist der Bestand erst einen Augenblick später vollständig:
   * Bis dahin liefert getState() null, und whenReady() meldet, wenn es so weit ist.
   * @returns {object|null} der Bestand – oder null, solange die Handschrift gelesen wird
   */
  function init(options) {
    options = options || {};
    var raw = storage.readRaw();
    var parsed = raw ? parseStored(raw) : null;
    lastRaw = raw;

    if (parsed && !parsed.problem && parsed.ref) {
      var settings = parsed.data.settings;
      earlySettings = settings && typeof settings === 'object' ? { theme: settings.theme, railCollapsed: settings.railCollapsed } : null;
      vault.load(parsed.ref).then(function (loaded) {
        finishInit(options, raw, finishInterpret(parsed, loaded));
        // Was in der Zwischenzeit ein anderes Fenster abgelegt hat, kommt jetzt dran.
        checkExternal();
      });
      return null;
    }
    finishInit(options, raw, parsed ? finishInterpret(parsed, null) : null);
    return state;
  }

  function finishInit(options, raw, found) {
    var startedFresh = false;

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
        hold = { reason: 'repaired', raw: raw, warnings: found.warnings, ink: found.ink || null };
      }
    }

    // Ein neuerer Bestand bleibt, wie er ist – auch sein Versionsvermerk.
    if (!hold || hold.reason !== 'newer') state.meta.appVersion = schema.APP_VERSION;
    trackBackupFields(state, startedFresh);
    sealInk(state);

    // Wo liegt die Handschrift dieses Bestands?
    var link = found && found.link;
    if (link && link.usable) {
      inkMode = 'idb';
      vault.attach(link.gen, link.rev, link.layouts);
    } else if (link && link.reachable) {
      // Die Datenbank ist da, diese Generation aber nicht (vollständig):
      // Nach der Entscheidung beginnt eine neue.
      inkMode = 'idb';
      needTakeover = true;
    } else if (link) {
      // Die Datenbank ist nicht erreichbar: In dieser Sitzung geht es ohne sie.
      migrationOff = true;
    }

    if (hold) {
      setStorage('hold', hold.reason, holdMessage(hold));
    } else if (!storage.isAvailable()) {
      setStorage('session', 'session', SESSION_MESSAGE);
    } else if (raw !== null && serialize(state) === raw) {
      // Nichts hat sich geändert: kein Grund zu schreiben. Ein zweites
      // Fenster, das nur geöffnet wird, lässt das erste damit in Ruhe.
      lastSavedAt = state.meta.updatedAt || '';
      considerMigration();
    } else {
      dirty = true;
      persistNow();
    }

    window.addEventListener('beforeunload', function (event) {
      flush();
      // Nach dem Einlesen oder Wiederherstellen entsteht die Handschrift in
      // der Datenbank neu. Schließt das Fenster vorher, gälte beim nächsten
      // Start der Stand davor – der Browser fragt deshalb nach.
      if (dirty && !hold && inkMode === 'idb' && vault.isBuilding()) {
        event.preventDefault();
        event.returnValue = '';
      }
    });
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

    if (BAO.inkStore.isOpen()) {
      window.setTimeout(function () { cleanUp(); }, timing.cleanup);
    }

    notify({ reason: 'init', startedFresh: startedFresh });
    var waiting = readyWaiters;
    readyWaiters = [];
    waiting.forEach(function (fn) { fn(state); });
  }

  /** Ruft fn, sobald der Bestand vollständig gelesen ist – sofort, wenn er es schon ist. */
  function whenReady(fn) {
    if (state) { fn(state); return; }
    readyWaiters.push(fn);
  }

  /**
   * Solange der Bestand noch geladen wird: was davon sofort zu sehen sein
   * muss (Helligkeit, Breite der Leiste) – ungeprüft, so wie es im Dokument
   * steht. Sonst null.
   * @returns {null|{theme: *, railCollapsed: *}}
   */
  function loadingSettings() { return state ? null : earlySettings; }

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
    var before = snapshotOf(state);
    var draft = fromSnapshot(before);
    var result = mutator(draft);
    if (result === false) return null;           // Mutator hat abgebrochen
    sealInk(draft);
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
    // Neue Striche gehen sofort an die Datenbank, nicht erst mit dem
    // Dokument: So ist beim Schließen des Fensters fast nie etwas unterwegs.
    if (inkMode === 'idb' && !hold && !incoming && !needTakeover && !vault.failure()) vault.sync(state.whiteboards);
    persist();
    notify({ reason: 'commit', label: label, undoable: undoable, payload: options.payload });
    return result === undefined ? true : result;
  }

  /**
   * Die Sicherheitskopie des bisherigen Bestands: mit Verweis auf seine
   * Handschrift, wenn diese vollständig und bestätigt in der Datenbank
   * liegt – sonst mit den Strichen im Dokument.
   */
  function safetyForm(source) {
    if (inkMode !== 'idb' || needTakeover || !vault.generation() || vault.failure()) return source;
    // Nur, wenn wirklich alles bestätigt ist – sonst lieber die ganze Kopie.
    if (!vault.settled() || !vault.inSync(source.whiteboards)) return source;
    var light = withoutInk(source);
    light[INK_KEY] = vault.ref(source.whiteboards);
    return light;
  }

  /** Ersetzt den gesamten Bestand (Import, Wiederherstellung). */
  function replaceState(nextState, label) {
    var before = snapshotOf(state);
    var held = hold;
    var safety = null;
    replacing = true;
    try {
      // Ein angehaltener Stand wandert unverändert beiseite (supersede);
      // sonst sichert eine Sicherheitskopie, was bisher galt.
      if (!held) safety = storage.saveSafetyCopy(safetyForm(state));
      // Ein Verweis auf Handschrift in der Datenbank gehört zum abgelegten
      // Dokument, nie zum Bestand selbst.
      if (INK_KEY in nextState) delete nextState[INK_KEY];
      state = sealInk(nextState);
      // Ein eingelesener oder neu angelegter Bestand bringt seinen eigenen
      // Sicherungsstand mit; fehlt er, gilt: nichts Ungesichertes.
      trackBackupFields(state, true);
      undoStack.push({ label: label || 'Bestand ersetzt', snapshot: before, at: util.nowISO() });
      if (undoStack.length > MAX_HISTORY) undoStack.shift();
      redoStack.length = 0;
      dirty = true;
      // Die bisherige Handschrift gehört jetzt der Sicherheitskopie: Der neue
      // Bestand bekommt seine eigene Generation.
      if (inkMode === 'idb') needTakeover = true;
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
      incident('safety-missing', { snapshot: snapshotText(before), label: label || '' });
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
    redoStack.push({ label: entry.label, snapshot: snapshotOf(state), at: util.nowISO() });
    state = fromSnapshot(entry.snapshot);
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
    undoStack.push({ label: entry.label, snapshot: snapshotOf(state), at: util.nowISO() });
    state = fromSnapshot(entry.snapshot);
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
      unsaved: dirty,
      // Wo die Handschrift liegt: 'idb' in der Datenbank des Browsers, 'inline' im lokalen Speicher
      ink: { place: inkMode, strokes: countStrokes(state), moving: migrating }
    };
  }

  /* --- Vollständige Fassungen abgelegter Stände -----------------------------------------
     Ein beiseitegelegter oder angehaltener Stand und die Sicherheitskopie
     liegen so im lokalen Speicher, wie sie abgelegt wurden – mit Datenbank
     also ohne Striche. Als Datei oder zum Wiederherstellen braucht es sie
     vollständig. */

  function fillInk(data, loaded) {
    (Array.isArray(data.whiteboards) ? data.whiteboards : []).forEach(function (wb) {
      if (!wb || typeof wb !== 'object') return;
      var layout = loaded.layouts[wb.id];
      wb.strokes = layout ? layout.strokes : [];
    });
  }

  /**
   * Der abgelegte Text mitsamt den Strichen, auf die er verweist.
   * Unlesbares und Texte ohne Verweis kommen unverändert zurück.
   * @returns {Promise<{text: string, ink: string}>} ink: '' (kein Verweis), 'ok',
   *   'behind' (die letzten Striche fehlen), 'missing' oder 'unavailable' (ohne Handschrift)
   */
  function completeRaw(raw) {
    // Ohne Verweis bleibt der Text, wie er ist – und wird gar nicht erst zerlegt (er kann sehr lang sein).
    if (typeof raw !== 'string' || raw.indexOf('"' + INK_KEY + '":{') < 0) return Promise.resolve({ text: raw, ink: '' });
    var parsed = parseStored(raw);
    if (parsed.problem || !parsed.ref) return Promise.resolve({ text: raw, ink: '' });
    return vault.load(parsed.ref, 0).then(function (loaded) {
      fillInk(parsed.data, loaded);
      return { text: JSON.stringify(parsed.data), ink: loaded.status };
    });
  }

  /**
   * Die Sicherheitskopie mit ihrer Handschrift.
   * @returns {Promise<null|{savedAt: string, state: object, ink: string}>}
   *   ink: '' (Striche standen im Dokument), 'ok', 'behind', 'missing' oder 'unavailable'
   */
  function safetyCopy() {
    var copy = storage.loadSafetyCopy();
    if (!copy || !copy.state || typeof copy.state !== 'object') return Promise.resolve(copy);
    copy.ink = '';
    if (!(INK_KEY in copy.state)) return Promise.resolve(copy);
    var ref = copy.state[INK_KEY];
    delete copy.state[INK_KEY];
    if (!vault.isRef(ref)) { copy.ink = 'missing'; return Promise.resolve(copy); }
    return vault.load(ref, 0).then(function (loaded) {
      fillInk(copy.state, loaded);
      copy.ink = loaded.status;
      return copy;
    });
  }

  BAO.store = {
    init: init,
    whenReady: whenReady,
    loadingSettings: loadingSettings,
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
    checkExternal: checkExternal,
    completeRaw: completeRaw,
    safetyCopy: safetyCopy,
    cleanUp: cleanUp,
    timing: timing
  };
})(window.BAO = window.BAO || {});
