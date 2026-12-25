/* ==========================================================================
   Lokale Speicherung
   Bewusst schlicht: ein JSON-Dokument im localStorage. Damit funktioniert die
   App auch, wenn sie direkt als Datei geöffnet wird (file://), wo IndexedDB in
   manchen Browsern gesperrt ist. Fällt die Speicherung aus, arbeitet die App
   weiter – dann aber sichtbar im Nur-Sitzung-Modus.
   ========================================================================== */
(function (BAO) {
  'use strict';

  var KEY = 'bao.state.v1';
  var SAFETY_KEY = 'bao.safety.v1';   // Sicherungskopie vor riskanten Aktionen

  var memory = Object.create(null);
  var available = null;
  var lastError = null;

  function probe() {
    if (available !== null) return available;
    try {
      var probeKey = 'bao.probe';
      window.localStorage.setItem(probeKey, '1');
      window.localStorage.removeItem(probeKey);
      available = true;
    } catch (err) {
      lastError = err;
      available = false;
    }
    return available;
  }

  function read(key) {
    if (probe()) {
      try { return window.localStorage.getItem(key); }
      catch (err) { lastError = err; }
    }
    return key in memory ? memory[key] : null;
  }

  function write(key, value) {
    if (probe()) {
      try {
        window.localStorage.setItem(key, value);
        memory[key] = value;
        return { ok: true };
      } catch (err) {
        lastError = err;
        memory[key] = value;
        var quota = err && (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014);
        return { ok: false, quota: !!quota, error: err };
      }
    }
    memory[key] = value;
    return { ok: false, error: lastError };
  }

  function remove(key) {
    delete memory[key];
    if (probe()) { try { window.localStorage.removeItem(key); } catch (err) { lastError = err; } }
  }

  /* Der Bestand als Text, so wie er abgelegt ist. Der Speicher (store.js)
     merkt sich, was er zuletzt gelesen oder geschrieben hat – steht hier
     etwas anderes, hat ein anderes Fenster geschrieben. */
  function readRaw() { return read(KEY); }

  function writeRaw(raw) { return write(KEY, raw); }

  function removeRaw() { remove(KEY); }

  /* --- Beiseitegelegte Stände -----------------------------------------------
     Ein Bestand, den diese Programmversion nicht unverändert übernehmen kann
     (beschädigt, teilweise unlesbar, aus einer neueren Version), wird niemals
     stillschweigend überschrieben. Bevor etwas an seine Stelle tritt, wandert
     er unverändert unter einen eigenen Schlüssel – abrufbar unter „Daten“. */
  var ASIDE_PREFIX = KEY + '.broken.';

  function setAside(raw) {
    var key = ASIDE_PREFIX + Date.now();
    var result = write(key, raw);
    if (!result.ok) delete memory[key];
    return { ok: result.ok, key: key };
  }

  function asideKeys() {
    var keys = [];
    if (probe()) {
      try {
        for (var i = 0; i < window.localStorage.length; i++) {
          var key = window.localStorage.key(i);
          if (key && key.indexOf(ASIDE_PREFIX) === 0) keys.push(key);
        }
      } catch (err) { lastError = err; }
    } else {
      Object.keys(memory).forEach(function (key) { if (key.indexOf(ASIDE_PREFIX) === 0) keys.push(key); });
    }
    return keys;
  }

  /** @returns {{key: string, savedAt: string, size: number}[]} – jüngster zuerst */
  function listAside() {
    return asideKeys().map(function (key) {
      var stamp = Number(key.slice(ASIDE_PREFIX.length));
      var raw = read(key) || '';
      return {
        key: key,
        savedAt: isFinite(stamp) && stamp > 0 ? new Date(stamp).toISOString() : '',
        size: raw.length
      };
    }).sort(function (a, b) { return a.savedAt < b.savedAt ? 1 : (a.savedAt > b.savedAt ? -1 : 0); });
  }

  function readAside(key) {
    return key && key.indexOf(ASIDE_PREFIX) === 0 ? read(key) : null;
  }

  function removeAside(key) {
    if (key && key.indexOf(ASIDE_PREFIX) === 0) remove(key);
  }

  function saveSafetyCopy(state) {
    return write(SAFETY_KEY, JSON.stringify({ savedAt: new Date().toISOString(), state: state }));
  }

  function loadSafetyCopy() {
    var raw = read(SAFETY_KEY);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (err) { return null; }
  }

  /** Die Sicherheitskopie als Text, so wie sie abgelegt ist. */
  function readSafetyRaw() { return read(SAFETY_KEY); }

  function hasSafetyCopy() {
    // Bewusst am Speicher selbst gefragt: Was nur im Arbeitsspeicher liegt,
    // weil das Schreiben misslang, überlebt das Schließen nicht.
    if (!probe()) return SAFETY_KEY in memory;
    try { return window.localStorage.getItem(SAFETY_KEY) !== null; } catch (err) { lastError = err; return false; }
  }

  function approximateSize() {
    var raw = read(KEY);
    return raw ? raw.length : 0;
  }

  /** Entfernt die Sicherheitskopie, um Platz zu schaffen. true, wenn es eine gab. */
  function dropSafetyCopy() {
    var had = read(SAFETY_KEY) !== null;
    if (had) remove(SAFETY_KEY);
    return had;
  }

  /* Browser gewähren dem lokalen Speicher rund fünf Millionen Zeichen je
     Herkunft. Genau abfragen lässt sich die Grenze nicht – als Richtwert für
     die Anzeige „so viel ist belegt“ genügt sie. */
  var QUOTA_ESTIMATE = 5 * 1024 * 1024;

  /**
   * Belegung durch alles, was diese App abgelegt hat (Bestand,
   * Sicherheitskopie, beiseitegelegte beschädigte Stände).
   * @returns {{used: number, quota: number, share: number}}
   */
  function usage() {
    var used = 0;
    if (probe()) {
      try {
        for (var i = 0; i < window.localStorage.length; i++) {
          var key = window.localStorage.key(i);
          if (key && key.indexOf('bao.') === 0) used += key.length + (window.localStorage.getItem(key) || '').length;
        }
      } catch (err) { lastError = err; }
    } else {
      Object.keys(memory).forEach(function (key) { used += key.length + String(memory[key]).length; });
    }
    return { used: used, quota: QUOTA_ESTIMATE, share: Math.min(1, used / QUOTA_ESTIMATE) };
  }

  BAO.storage = {
    KEY: KEY,
    isAvailable: probe,
    lastError: function () { return lastError; },
    readRaw: readRaw,
    writeRaw: writeRaw,
    removeRaw: removeRaw,
    setAside: setAside,
    listAside: listAside,
    readAside: readAside,
    removeAside: removeAside,
    saveSafetyCopy: saveSafetyCopy,
    loadSafetyCopy: loadSafetyCopy,
    readSafetyRaw: readSafetyRaw,
    hasSafetyCopy: hasSafetyCopy,
    approximateSize: approximateSize,
    usage: usage,
    dropSafetyCopy: dropSafetyCopy,
    clearAll: function () { remove(KEY); remove(SAFETY_KEY); }
  };
})(window.BAO = window.BAO || {});
