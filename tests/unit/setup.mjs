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
 * @returns {object} BAO – der Namensraum der App mit util, schema, migrations,
 *   store, lang, csv, backup, stock, ink …; unter BAO.testStorage der Speicher.
 */
export function loadApp(options = {}) {
  const storage = options.storage || memoryStorage();
  const silent = { log() {}, info() {}, warn() {}, error() {} };
  const windowEvents = new EventTarget();
  const document = new EventTarget();
  document.visibilityState = 'visible';
  const sandbox = {
    console: options.quiet ? silent : console,
    setTimeout, clearTimeout, setInterval, clearInterval,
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
  return sandbox.BAO;
}

/** Vergleich über Kontextgrenzen hinweg: Werte aus der App sind Objekte einer anderen Welt. */
export const plain = (value) => JSON.parse(JSON.stringify(value));
