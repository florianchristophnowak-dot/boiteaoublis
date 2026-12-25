/* ==========================================================================
   Schnelle Prüfungen ohne Browser: lädt die Bausteine der App in Node.

   Die App besteht aus klassischen Skripten unter dem Namensraum BAO. Für die
   reine Logik – CSV, Sprachen und Genus, Datenmodell, Migrationen, Sicherung,
   Geometrie der Handschrift – braucht es keinen Browser: Ein „window“ mit
   einem Speicher und Ereignissen genügt. Jeder Aufruf von loadApp() ergibt
   eine frische, unabhängige Instanz. Mit { storage } teilen sich zwei
   Instanzen einen Speicher wie zwei Starts desselben Browsers; { quiet: true }
   schluckt die Konsolenausgaben, wenn ein Test absichtlich Fehler auslöst.
   ========================================================================== */
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'app');

/** Die Skripte in der Reihenfolge, in der index.html sie lädt. */
const scripts = [...readFileSync(join(appDir, 'index.html'), 'utf8').matchAll(/<script src="([^"]+)"><\/script>/g)]
  .map((match) => match[1]);

/** Ohne Oberfläche ladbar: Kern, Beispieldaten und die Geometrie der Handschrift. */
const LOGIC = (src) => src.startsWith('js/core/') || src.startsWith('js/data/') || src === 'js/whiteboard/ink.js';

/**
 * Ein Speicher wie localStorage. Mit limit (Zeichen für Schlüssel und Werte
 * zusammen) verhält er sich wie ein voller Browserspeicher: Was nicht mehr
 * passt, wird mit „QuotaExceededError“ abgewiesen.
 */
export function memoryStorage(limit = Infinity) {
  const map = new Map();
  const used = () => [...map].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      const text = String(value);
      const before = map.has(key) ? key.length + map.get(key).length : 0;
      if (used() - before + key.length + text.length > limit) {
        throw Object.assign(new Error('Der Speicher ist voll.'), { name: 'QuotaExceededError' });
      }
      map.set(key, text);
    },
    removeItem: (key) => { map.delete(key); },
    key: (index) => [...map.keys()][index] ?? null,
    clear: () => map.clear(),
    get length() { return map.size; }
  };
}

/**
 * Eine Datenbank wie die des Browsers, soweit core/inkstore.js sie benutzt:
 * Generationen mit Stand, Blöcke je Whiteboard. connect() ergibt den Zugang
 * eines Fensters; mehrere Fenster teilen sich dieselbe Datenbank.
 *
 *   pause()/resume()  hält Schreibaktionen an, bis resume() sie freigibt
 *   failWrites        'quota' oder 'error': Schreibaktionen scheitern so
 *   available         false: Die Datenbank lässt sich nicht öffnen
 *   log               jede gelungene Schreibaktion: { gen, from, to, strokes, blocks }
 */
export function memoryInk() {
  const gens = new Map();
  const blocks = new Map();                      // gen -> Map(Whiteboard -> Map(Ordnungszahl -> Striche))
  const copy = (value) => JSON.parse(JSON.stringify(value));
  let gate = Promise.resolve();
  let release = null;
  const db = {
    gens, blocks, log: [], available: true, failWrites: '',
    pause() { if (!release) gate = new Promise((resolve) => { release = resolve; }); },
    resume() { if (release) { const open = release; release = null; open(); } },
    /** Alle Striche einer Generation je Whiteboard, in Lesereihenfolge. */
    strokes(gen) {
      const out = {};
      for (const [boardId, parts] of blocks.get(gen) || []) {
        out[boardId] = [...parts.keys()].sort((a, b) => a - b).flatMap((order) => parts.get(order));
      }
      return out;
    },
    connect() {
      let opened = false;
      const open = () => Promise.resolve().then(() => { opened = db.available; return opened; });
      return {
        NAME: 'bao.ink',
        open,
        isOpen: () => opened && db.available,
        read: (gen) => open().then((ok) => {
          if (!ok) throw new Error('nicht erreichbar');
          const meta = gens.get(gen);
          if (!meta) return null;
          const boards = Object.create(null);
          for (const [boardId, parts] of blocks.get(gen) || []) {
            boards[boardId] = [...parts.keys()].sort((a, b) => a - b).map((order) => ({ order, strokes: copy(parts.get(order)) }));
          }
          return { rev: meta.rev, building: !!meta.building, createdAt: meta.createdAt, boards };
        }),
        write: (gen, expect, next, ops, flags) => open().then((ok) => gate.then(() => {
          if (!ok || !db.available) return { ok: false, reason: 'unavailable' };
          const meta = gens.get(gen) || null;
          const found = meta ? meta.rev : null;
          if (found !== expect) return { ok: false, reason: 'rev', rev: found };
          if (db.failWrites) return { ok: false, reason: db.failWrites };
          const mine = blocks.get(gen) || new Map();
          blocks.set(gen, mine);
          let strokes = 0;
          let count = 0;
          (ops || []).forEach((op) => {
            if (op.drop) mine.delete(op.w);
            const parts = mine.get(op.w) || new Map();
            (op.del || []).forEach((order) => parts.delete(order));
            (op.put || []).forEach(([order, list]) => { parts.set(order, copy(list)); strokes += list.length; count += 1; });
            if (parts.size) mine.set(op.w, parts); else mine.delete(op.w);
          });
          const now = new Date().toISOString();
          gens.set(gen, { rev: next, building: !!(flags && flags.building), createdAt: meta ? meta.createdAt : now, writtenAt: now });
          db.log.push({ gen, from: expect, to: next, strokes, blocks: count });
          return { ok: true };
        })),
        list: () => open().then((ok) => (ok ? [...gens].map(([gen, meta]) => ({ gen, ...meta })) : [])),
        remove: (gen) => open().then((ok) => { if (!ok) return false; gens.delete(gen); blocks.delete(gen); return true; }),
        estimate: () => Promise.resolve(null),
        keep: () => Promise.resolve(null)
      };
    }
  };
  return db;
}

/**
 * @returns {object} BAO – der Namensraum der App mit util, schema, migrations,
 *   store, lang, csv, backup, stock, ink …; unter BAO.testStorage der Speicher.
 *   Mit { ink } (siehe memoryInk) gibt es dazu eine Datenbank für die
 *   Handschrift – ohne arbeitet die App wie in einem Browser ohne IndexedDB.
 */
export function loadApp(options = {}) {
  const storage = options.storage || memoryStorage();
  const silent = { log() {}, info() {}, warn() {}, error() {} };
  const windowEvents = new EventTarget();
  const document = new EventTarget();
  document.visibilityState = 'visible';
  const sandbox = {
    console: options.quiet ? silent : console,
    setTimeout, clearTimeout, setInterval, clearInterval, performance,
    localStorage: storage, document, Event, CustomEvent,
    addEventListener: windowEvents.addEventListener.bind(windowEvents),
    removeEventListener: windowEvents.removeEventListener.bind(windowEvents),
    dispatchEvent: windowEvents.dispatchEvent.bind(windowEvents)
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  for (const src of scripts.filter(LOGIC)) {
    vm.runInContext(readFileSync(join(appDir, src), 'utf8'), context, { filename: src });
  }
  sandbox.BAO.testStorage = storage;
  if (options.ink) {
    sandbox.BAO.inkStore = options.ink.connect();
    // Wartezeiten der App, die hier nur aufhielten: das Aufräumen acht Sekunden nach dem Start (so lange
    // bliebe jeder Testlauf am Leben) und das Nachsehen, ob die Datenbank noch aufholt.
    sandbox.BAO.store.timing.cleanup = 1;
    sandbox.BAO.inkVault.timing.retry = [2, 4, 8];
  }
  return sandbox.BAO;
}

/** Vergleich über Kontextgrenzen hinweg: Werte aus der App sind Objekte einer anderen Welt. */
export const plain = (value) => JSON.parse(JSON.stringify(value));
