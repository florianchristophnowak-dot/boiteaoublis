/* ==========================================================================
   Handschrift in der Datenbank des Browsers (IndexedDB)
   Der lokale Speicher (core/storage.js) fasst rund fünf Millionen Zeichen –
   das sind etwa 4.000 kurze Striche. Die Datenbank des Browsers nimmt ein
   Vielfaches auf. Deshalb liegen dort die Striche; alles andere bleibt, wo
   es ist. Dieses Modul kennt nur die Datenbank: lesen, schreiben, aufräumen.
   Was wann geschrieben wird, entscheidet core/inkvault.js.

   Aufbau (Datenbank „bao.ink“):
     blocks  [Generation, Whiteboard, Ordnungszahl] -> { s: [Strich, …] }
     gens    Generation -> { rev, building, createdAt, writtenAt }

   Eine Generation ist ein in sich geschlossener Satz Handschrift. Der
   Bestand im lokalen Speicher nennt die Generation, zu der er gehört, und
   ihren Stand (rev). Jede Schreibaktion ist eine Transaktion, die zuerst den
   Stand prüft: Hat inzwischen ein anderes Fenster geschrieben, scheitert sie
   als Ganzes, statt dessen Striche zu überschreiben.

   Fehlt IndexedDB oder antwortet es nicht, meldet open() false – die App
   bleibt dann beim bisherigen Speicher.
   ========================================================================== */
(function (BAO) {
  'use strict';

  var NAME = 'bao.ink';
  var VERSION = 1;
  var BLOCKS = 'blocks';
  var GENS = 'gens';
  var OPEN_TIMEOUT = 4000;        // Manche Browser beantworten open() nie – dann geht es ohne weiter.

  var db = null;
  var opening = null;

  function factory() {
    try { return window.indexedDB || null; } catch (err) { return null; }
  }

  function isQuota(err) {
    return !!err && (err.name === 'QuotaExceededError' || err.code === 22);
  }

  /** @returns {Promise<boolean>} true, wenn die Datenbank benutzbar ist */
  function open() {
    if (db) return Promise.resolve(true);
    if (opening) return opening;
    var idb = factory();
    if (!idb) return Promise.resolve(false);
    opening = new Promise(function (resolve) {
      var settled = false;
      var request = null;
      function finish(ok) {
        if (settled) return;
        settled = true;
        opening = null;
        window.clearTimeout(timer);
        resolve(ok);
      }
      var timer = window.setTimeout(function () { finish(false); }, OPEN_TIMEOUT);
      try {
        request = idb.open(NAME, VERSION);
      } catch (err) {
        finish(false);
        return;
      }
      request.onupgradeneeded = function () {
        var fresh = request.result;
        if (!fresh.objectStoreNames.contains(BLOCKS)) fresh.createObjectStore(BLOCKS);
        if (!fresh.objectStoreNames.contains(GENS)) fresh.createObjectStore(GENS);
      };
      request.onsuccess = function () {
        if (settled) {
          // Zu spät: Die App arbeitet schon ohne Datenbank weiter.
          try { request.result.close(); } catch (err) { /* gleichgültig */ }
          return;
        }
        db = request.result;
        db.onversionchange = function () {
          // Eine neuere Programmversion will die Datenbank umbauen: nicht im Weg stehen.
          try { db.close(); } catch (err) { /* gleichgültig */ }
          db = null;
        };
        db.onclose = function () { db = null; };
        finish(true);
      };
      request.onerror = function (event) {
        if (event && event.preventDefault) event.preventDefault();
        finish(false);
      };
    });
    return opening;
  }

  function isOpen() { return !!db; }

  function wholeGeneration(gen) { return window.IDBKeyRange.bound([gen], [gen, []]); }

  function wholeBoard(gen, boardId) { return window.IDBKeyRange.bound([gen, boardId], [gen, boardId, []]); }

  /**
   * Liest eine Generation vollständig – Stand und Blöcke aus einem Guss.
   * @returns {Promise<null|{rev: number, building: boolean, createdAt: string,
   *   boards: Object<string, {order: number, strokes: object[]}[]>}>} null: unbekannt
   */
  function read(gen) {
    return open().then(function (ok) {
      if (!ok) throw new Error('Die Datenbank des Browsers ist nicht erreichbar.');
      return new Promise(function (resolve, reject) {
        var meta = null;
        var keys = [];
        var values = [];
        var tx;
        try {
          tx = db.transaction([GENS, BLOCKS], 'readonly');
          tx.objectStore(GENS).get(gen).onsuccess = function (event) { meta = event.target.result || null; };
          tx.objectStore(BLOCKS).getAllKeys(wholeGeneration(gen)).onsuccess = function (event) { keys = event.target.result || []; };
          tx.objectStore(BLOCKS).getAll(wholeGeneration(gen)).onsuccess = function (event) { values = event.target.result || []; };
        } catch (err) {
          reject(err);
          return;
        }
        tx.oncomplete = function () {
          if (!meta) { resolve(null); return; }
          var boards = Object.create(null);
          for (var i = 0; i < keys.length; i++) {
            var boardId = keys[i][1];
            (boards[boardId] || (boards[boardId] = [])).push({ order: keys[i][2], strokes: (values[i] && values[i].s) || [] });
          }
          resolve({ rev: meta.rev, building: !!meta.building, createdAt: meta.createdAt || '', boards: boards });
        };
        tx.onerror = tx.onabort = function () { reject(tx.error || new Error('Lesen fehlgeschlagen.')); };
      });
    });
  }

  /**
   * Eine Schreibaktion: nur, wenn die Generation auf dem erwarteten Stand ist.
   * @param {string} gen
   * @param {number|null} expect – erwarteter Stand; null: Die Generation gibt es noch nicht.
   * @param {number} next – Stand danach
   * @param {{w: string, drop?: boolean, del?: number[], put?: Array}[]} ops – je Whiteboard:
   *   drop: alle Blöcke löschen; del: Ordnungszahlen löschen; put: [[Ordnungszahl, Striche], …]
   * @param {{building?: boolean}} [flags] – building: Die Generation ist noch im Aufbau.
   * @returns {Promise<{ok: boolean, reason?: 'rev'|'quota'|'error'|'unavailable', rev?: number|null}>}
   */
  function write(gen, expect, next, ops, flags) {
    return open().then(function (ok) {
      if (!ok) return { ok: false, reason: 'unavailable' };
      return new Promise(function (resolve) {
        var outcome = { ok: true };
        var tx;
        try {
          tx = db.transaction([GENS, BLOCKS], 'readwrite');
        } catch (err) {
          resolve({ ok: false, reason: 'error', error: err });
          return;
        }
        var gens = tx.objectStore(GENS);
        var blocks = tx.objectStore(BLOCKS);
        var check = gens.get(gen);
        check.onsuccess = function () {
          var meta = check.result || null;
          var found = meta ? meta.rev : null;
          if (found !== expect) {
            outcome = { ok: false, reason: 'rev', rev: found };
            tx.abort();
            return;
          }
          try {
            (ops || []).forEach(function (op) {
              if (op.drop) blocks.delete(wholeBoard(gen, op.w));
              (op.del || []).forEach(function (order) { blocks.delete([gen, op.w, order]); });
              (op.put || []).forEach(function (pair) { blocks.put({ s: pair[1] }, [gen, op.w, pair[0]]); });
            });
            var now = new Date().toISOString();
            gens.put({
              rev: next,
              building: !!(flags && flags.building),
              createdAt: meta && meta.createdAt ? meta.createdAt : now,
              writtenAt: now
            }, gen);
          } catch (err) {
            outcome = { ok: false, reason: isQuota(err) ? 'quota' : 'error', error: err };
            try { tx.abort(); } catch (ignored) { /* schon beendet */ }
          }
        };
        tx.oncomplete = function () { resolve(outcome); };
        // Scheitert eine einzelne Anweisung, bricht die Transaktion von selbst ab – als Ganzes.
        tx.onabort = function () {
          if (outcome.ok) outcome = { ok: false, reason: isQuota(tx.error) ? 'quota' : 'error', error: tx.error };
          resolve(outcome);
        };
      });
    });
  }

  /** @returns {Promise<{gen: string, rev: number, building: boolean, createdAt: string, writtenAt: string}[]>} */
  function list() {
    return open().then(function (ok) {
      if (!ok) return [];
      return new Promise(function (resolve) {
        var keys = [];
        var values = [];
        var tx;
        try {
          tx = db.transaction([GENS], 'readonly');
          tx.objectStore(GENS).getAllKeys().onsuccess = function (event) { keys = event.target.result || []; };
          tx.objectStore(GENS).getAll().onsuccess = function (event) { values = event.target.result || []; };
        } catch (err) {
          resolve([]);
          return;
        }
        tx.oncomplete = function () {
          resolve(keys.map(function (gen, i) {
            var meta = values[i] || {};
            return { gen: gen, rev: meta.rev, building: !!meta.building, createdAt: meta.createdAt || '', writtenAt: meta.writtenAt || '' };
          }));
        };
        tx.onerror = tx.onabort = function () { resolve([]); };
      });
    });
  }

  /** Entfernt eine Generation mit allen Blöcken. */
  function remove(gen) {
    return open().then(function (ok) {
      if (!ok) return false;
      return new Promise(function (resolve) {
        var tx;
        try {
          tx = db.transaction([GENS, BLOCKS], 'readwrite');
          tx.objectStore(GENS).delete(gen);
          tx.objectStore(BLOCKS).delete(wholeGeneration(gen));
        } catch (err) {
          resolve(false);
          return;
        }
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = tx.onabort = function () { resolve(false); };
      });
    });
  }

  /** Wie viel Platz belegt die App, wie viel gibt der Browser? null: nicht zu erfahren. */
  function estimate() {
    try {
      if (!window.navigator || !window.navigator.storage || !window.navigator.storage.estimate) return Promise.resolve(null);
      return window.navigator.storage.estimate().then(function (result) {
        return result && isFinite(result.usage) && isFinite(result.quota) ? { usage: result.usage, quota: result.quota } : null;
      }, function () { return null; });
    } catch (err) {
      return Promise.resolve(null);
    }
  }

  /**
   * Bittet den Browser, die Daten nicht von sich aus zu räumen, wenn der
   * Datenträger voll wird. Chrome, Edge und Safari entscheiden das ohne
   * Rückfrage. Firefox fragt die Lehrkraft – mitten im Unterricht käme das
   * aus heiterem Himmel, deshalb unterbleibt die Bitte dort.
   * @returns {Promise<boolean|null>} null: Die Bitte wurde nicht gestellt.
   */
  function keep() {
    try {
      var manager = window.navigator && window.navigator.storage;
      if (!manager || !manager.persist) return Promise.resolve(null);
      if (/\bFirefox\//.test(window.navigator.userAgent || '')) return Promise.resolve(null);
      return manager.persist().then(function (granted) { return !!granted; }, function () { return null; });
    } catch (err) {
      return Promise.resolve(null);
    }
  }

  BAO.inkStore = {
    NAME: NAME,
    open: open,
    isOpen: isOpen,
    read: read,
    write: write,
    list: list,
    remove: remove,
    estimate: estimate,
    keep: keep
  };
})(window.BAO = window.BAO || {});
