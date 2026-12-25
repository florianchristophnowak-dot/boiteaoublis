/* ==========================================================================
   Sicherungsdatei von selbst: Die App schreibt den Bestand in einen Ordner,
   den die Lehrkraft einmal auswählt.

   Möglich ist das, wo der Browser Ordner freigeben kann (File System Access
   API: Chrome und Edge; Firefox und Safari bieten sie nicht an). Der gewählte
   Ordner wird als Verweis in der IndexedDB des Browsers gemerkt – nicht im
   Bestand selbst, denn der Verweis gilt nur für diesen Browser.

   Grundsätze:
   - Je Tag eine Datei. Ein Fehler von heute überschreibt nicht die Datei von
     gestern; aufbewahrt werden die jüngsten 14 Tage.
   - Geschrieben wird erst, wenn eine Weile nichts mehr geändert wurde, und
     nie, solange der Bestand angehalten ist (beschädigt, neuer, geteilt).
   - Ob die Freigabe den Neustart des Browsers übersteht, entscheidet der
     Browser. Fehlt sie, schreibt die App nicht still weiter „ins Leere“:
     Sie sagt es und lässt sich die Freigabe mit einem Klick zurückholen.
   ========================================================================== */
(function (BAO) {
  'use strict';

  var util = BAO.util;

  var DB_NAME = 'bao.files';
  var DB_STORE = 'handles';
  var DB_KEY = 'backup-folder';

  var FILE_PREFIX = 'boite-a-oublis_auto_';
  var FILE_PATTERN = /^boite-a-oublis_auto_\d{4}-\d{2}-\d{2}\.json$/;
  var KEEP_FILES = 14;

  /** Wartezeiten in Millisekunden – die Tests verkürzen sie. */
  var timing = {
    delay: 20000,        // so lange nach der letzten Änderung
    maxWait: 180000,     // spätestens so lange nach der ersten ungesicherten
    atStart: 4000        // nach dem Start, wenn noch etwas offen ist
  };

  var handle = null;
  var state = {
    supported: false,
    ready: false,          // Der gemerkte Ordner ist geprüft.
    folder: '',            // Name des Ordners (den Pfad nennt der Browser nicht)
    permission: 'none',    // none | granted | prompt | denied
    remembered: true,      // false: Der Verweis ließ sich nicht merken – gilt bis zum Schließen.
    writing: false,
    lastWriteAt: '',
    lastFile: '',
    error: ''
  };
  var listeners = [];
  var timer = null;
  var firstDirtyAt = 0;
  var running = null;      // der laufende Schreibvorgang
  var again = false;

  function supported() {
    return typeof window.showDirectoryPicker === 'function' && !!window.indexedDB;
  }

  function info() { return util.clone(state); }

  function subscribe(fn) {
    listeners.push(fn);
    return function () {
      var i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  function emit() {
    var snapshot = info();
    listeners.forEach(function (fn) {
      try { fn(snapshot); } catch (err) { console.error('Fehler im Beobachter der Sicherung:', err); }
    });
  }

  function set(changes) {
    var changed = false;
    Object.keys(changes).forEach(function (key) {
      if (state[key] !== changes[key]) { state[key] = changes[key]; changed = true; }
    });
    if (changed) emit();
  }

  /* --- Der gemerkte Ordner (IndexedDB) ---------------------------------------- */

  function openDb() {
    return new Promise(function (resolve, reject) {
      var request;
      try { request = window.indexedDB.open(DB_NAME, 1); } catch (err) { reject(err); return; }
      request.onupgradeneeded = function () { request.result.createObjectStore(DB_STORE); };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
      request.onblocked = function () { reject(new Error('Die Datenbank des Browsers ist belegt.')); };
    });
  }

  function withStore(mode, work) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var result;
        var tx = db.transaction(DB_STORE, mode);
        tx.oncomplete = function () { db.close(); resolve(result); };
        tx.onerror = tx.onabort = function () { db.close(); reject(tx.error); };
        var request = work(tx.objectStore(DB_STORE));
        if (request) request.onsuccess = function () { result = request.result; };
      });
    });
  }

  function remember(dir) { return withStore('readwrite', function (store) { return store.put(dir, DB_KEY); }); }
  function recall() { return withStore('readonly', function (store) { return store.get(DB_KEY); }); }
  function unremember() { return withStore('readwrite', function (store) { return store.delete(DB_KEY); }); }

  /* --- Freigabe ------------------------------------------------------------------ */

  function queryPermission(dir) {
    if (!dir || typeof dir.queryPermission !== 'function') return Promise.resolve('granted');
    return dir.queryPermission({ mode: 'readwrite' }).catch(function () { return 'prompt'; });
  }

  function adopt(dir, remembered) {
    handle = dir;
    return queryPermission(dir).then(function (permission) {
      set({
        folder: dir.name || 'Ordner', permission: permission, remembered: remembered !== false,
        error: '', ready: true
      });
      return permission;
    });
  }

  /**
   * Fragt nach dem Ordner. Braucht einen Klick oder Tastendruck als Anlass.
   * @returns {Promise<{ok:boolean, cancelled?:boolean, error?:string}>}
   */
  function chooseFolder() {
    if (!supported()) return Promise.resolve({ ok: false, error: 'Dieser Browser kann keine Ordner freigeben.' });
    var options = { id: 'bao-sicherung', mode: 'readwrite' };
    return window.showDirectoryPicker(options).then(function (dir) {
      return remember(dir).then(function () { return true; }, function (err) {
        console.warn('Der Ordner ließ sich nicht merken:', err);
        return false;
      }).then(function (remembered) {
        return adopt(dir, remembered);
      }).then(function (permission) {
        if (permission !== 'granted') return grant();
        return writeNow().then(function (result) { return result.ok ? { ok: true } : result; });
      });
    }, function (err) {
      if (err && err.name === 'AbortError') return { ok: false, cancelled: true };
      return { ok: false, error: describe(err) };
    });
  }

  /**
   * Holt die Freigabe zurück (nach einem Neustart des Browsers oder wenn der
   * Browser sie eingezogen hat). Braucht einen Klick oder Tastendruck.
   */
  function grant() {
    if (!handle) return Promise.resolve({ ok: false, error: 'Es ist kein Ordner gewählt.' });
    var asking = typeof handle.requestPermission === 'function'
      ? handle.requestPermission({ mode: 'readwrite' })
      : Promise.resolve('granted');
    return asking.then(function (permission) {
      set({ permission: permission, error: '' });
      if (permission !== 'granted') return { ok: false, denied: true };
      return writeNow().then(function (result) { return result.ok ? { ok: true } : result; });
    }, function (err) {
      return { ok: false, error: describe(err) };
    });
  }

  /** Schreibt künftig nicht mehr von selbst. Die Dateien im Ordner bleiben liegen. */
  function forget() {
    window.clearTimeout(timer);
    timer = null;
    handle = null;
    set({ folder: '', permission: 'none', remembered: true, error: '', lastFile: '' });
    return unremember().catch(function (err) { console.warn('Der gemerkte Ordner ließ sich nicht entfernen:', err); });
  }

  /* --- Schreiben ------------------------------------------------------------------ */

  function dayStamp(date) {
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }

  function describe(err) {
    var name = err && err.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') return 'Der Browser hat die Freigabe des Ordners zurückgenommen.';
    if (name === 'NotFoundError') return 'Der Ordner ist nicht mehr da – verschoben, umbenannt oder das Laufwerk fehlt.';
    if (name === 'QuotaExceededError') return 'Auf dem Laufwerk ist kein Platz mehr.';
    if (name === 'NoModificationAllowedError' || name === 'InvalidModificationError') return 'Die Datei ist gesperrt oder schreibgeschützt.';
    return (err && err.message) || 'Unbekannter Fehler beim Schreiben.';
  }

  function listOwnFiles() {
    var names = [];
    if (!handle || typeof handle.keys !== 'function') return Promise.resolve(names);
    var iterator = handle.keys();
    function step() {
      return iterator.next().then(function (entry) {
        if (entry.done) return names;
        if (FILE_PATTERN.test(entry.value)) names.push(entry.value);
        return step();
      });
    }
    return step();
  }

  /** Behält die jüngsten Tage, entfernt ältere – nur Dateien, die die App selbst so benannt hat. */
  function prune() {
    return listOwnFiles().then(function (names) {
      names.sort();
      var old = names.slice(0, Math.max(0, names.length - KEEP_FILES));
      return old.reduce(function (chain, name) {
        return chain.then(function () { return handle.removeEntry(name); });
      }, Promise.resolve());
    }).catch(function (err) { console.warn('Ältere Sicherungsdateien ließen sich nicht aufräumen:', err); });
  }

  function writeFile(name, payload) {
    // createWritable schreibt in eine Zwischendatei und tauscht sie erst beim
    // Schließen aus: Bricht der Vorgang ab, bleibt die bisherige Datei heil.
    return handle.getFileHandle(name, { create: true }).then(function (file) {
      return file.createWritable();
    }).then(function (writable) {
      // In Stücken: Bei viel Handschrift hielte das Schreiben am Stück die App spürbar an.
      return BAO.backup.serializeInto(payload, function (chunk) { return writable.write(chunk); })
        .then(function () { return writable.close(); }, function (err) {
          return Promise.resolve(writable.abort && writable.abort()).then(function () { throw err; }, function () { throw err; });
        });
    });
  }

  function ready() { return !!handle && state.permission === 'granted'; }

  /**
   * Schreibt den Bestand jetzt in den Ordner.
   * @returns {Promise<{ok:boolean, file?:string, reason?:string, error?:string}>}
   */
  function writeNow() {
    if (!handle) return Promise.resolve({ ok: false, reason: 'no-folder' });
    if (state.permission !== 'granted') return Promise.resolve({ ok: false, reason: 'permission' });
    if (BAO.store.hold()) return Promise.resolve({ ok: false, reason: 'hold' });
    if (running) { again = true; return running; }

    window.clearTimeout(timer);
    timer = null;
    var snapshot = BAO.store.getState();
    var payload = BAO.backup.exportFrame(snapshot);
    var name = FILE_PREFIX + dayStamp(new Date()) + '.json';

    set({ writing: true });
    running = writeFile(name, payload).then(function () {
      firstDirtyAt = 0;
      set({ writing: false, lastWriteAt: payload.exportedAt, lastFile: name, error: '' });
      // Wurde während des Schreibens weitergearbeitet, steht das noch nicht in
      // der Datei: Der Zeitpunkt gilt, „ungesichert“ bleibt – und es folgt ein
      // weiterer Durchgang.
      BAO.backup.markBackedUp(payload.exportedAt, { stillOpen: BAO.store.getState() !== snapshot });
      return prune().then(function () { return { ok: true, file: name }; });
    }, function (err) {
      var lost = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      set({ writing: false, error: describe(err), permission: lost ? 'prompt' : state.permission });
      return { ok: false, reason: lost ? 'permission' : 'error', error: describe(err) };
    }).then(function (result) {
      running = null;
      // Nach einem Fehler kein Dauerlauf: Der nächste Versuch folgt mit der
      // nächsten Änderung oder auf Wunsch.
      if (result.ok && (again || isOpen())) schedule();
      again = false;
      return result;
    });
    return running;
  }

  /* --- Von selbst ------------------------------------------------------------------ */

  function isOpen() {
    return BAO.backup.status(BAO.store.getState()).dirty;
  }

  function schedule() {
    if (!ready() || !isOpen() || BAO.store.hold()) return;
    var now = Date.now();
    if (!firstDirtyAt) firstDirtyAt = now;
    var wait = Math.max(0, Math.min(timing.delay, firstDirtyAt + timing.maxWait - now));
    window.clearTimeout(timer);
    timer = window.setTimeout(function () { timer = null; writeNow(); }, wait);
  }

  /** Liest den gemerkten Ordner und beginnt, Änderungen zu beobachten. */
  function init() {
    state.supported = supported();
    BAO.store.subscribe(function (next, meta) {
      // Der eigene Vermerk „gesichert“ ist keine Änderung, die zu sichern wäre.
      if (meta && meta.label === 'Sicherung erstellt') return;
      schedule();
    });
    document.addEventListener('visibilitychange', function () {
      // Beim Wechsel in ein anderes Fenster: jetzt schreiben, nicht erst später.
      if (document.visibilityState === 'hidden' && ready() && isOpen() && !BAO.store.hold()) writeNow();
    });
    if (!state.supported) { set({ ready: true }); return Promise.resolve(info()); }
    return recall().then(function (dir) {
      if (!dir) { set({ ready: true }); return info(); }
      return adopt(dir, true).then(function () {
        if (ready() && isOpen()) {
          window.clearTimeout(timer);
          timer = window.setTimeout(function () { timer = null; writeNow(); }, timing.atStart);
        }
        return info();
      });
    }, function (err) {
      console.warn('Der gemerkte Ordner ließ sich nicht lesen:', err);
      set({ ready: true });
      return info();
    });
  }

  BAO.autoBackup = {
    supported: supported,
    init: init,
    info: info,
    subscribe: subscribe,
    chooseFolder: chooseFolder,
    grant: grant,
    forget: forget,
    writeNow: writeNow,
    isReady: ready,
    timing: timing,
    KEEP_FILES: KEEP_FILES,
    FILE_PREFIX: FILE_PREFIX
  };
})(window.BAO = window.BAO || {});
