/* ==========================================================================
   Eine Versionsnummer, eine Quelle: package.json.

   Die App läuft ohne Build-Schritt direkt aus dem Quelltext; die Nummer muss
   deshalb auch im Programm selbst und in der Dokumentation stehen. Dieses
   Werkzeug trägt sie an allen Stellen ein:

     npm run set-version 1.4.0    setzt die Nummer überall auf 1.4.0
     npm run set-version          überträgt die Nummer aus package.json

   Danach `npm run build`, damit auch die portable Einzeldatei sie trägt.
   `npm run check` schlägt an, wenn die Stellen auseinanderlaufen.
   ========================================================================== */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Eine Stelle im Text; das Muster fasst die Nummer als Gruppe 2. */
function textPlace(file, find) {
  return {
    file,
    read: (text) => { const match = find.exec(text); return match ? match[2] : ''; },
    write: (text, version) => text.replace(find, (all, before, old, after) => before + version + after)
  };
}

/** Die Sperrdatei von npm nennt die eigene Version zweimal: im Kopf und im Eintrag "". */
function lockPlace(file) {
  const own = (lock) => [lock.version, lock.packages && lock.packages[''] && lock.packages[''].version];
  return {
    file,
    read: (text) => {
      const found = own(JSON.parse(text)).map((value) => value || 'fehlt');
      return found[0] === found[1] ? found[0] : found.join(' und ');
    },
    write: (text, version) => {
      const lock = JSON.parse(text);
      lock.version = version;
      if (lock.packages && lock.packages['']) lock.packages[''].version = version;
      return JSON.stringify(lock, null, 2) + '\n';
    }
  };
}

/** Wo die Nummer steht. Die erste Stelle ist die Quelle. */
const PLACES = [
  textPlace('package.json', /("version":\s*")(\d+\.\d+\.\d+)(")/),
  lockPlace('package-lock.json'),
  textPlace('app/js/core/schema.js', /(var APP_VERSION = ')(\d+\.\d+\.\d+)(')/),
  textPlace('README.md', /(^Version )(\d+\.\d+\.\d+)( · )/m),
  textPlace('docs/datenmodell.md', /("appVersion":\s*")(\d+\.\d+\.\d+)(")/)
];

/** Liest die Nummer an jeder Stelle. @returns {Promise<{file:string, found:string}[]>} */
export async function versionPlaces() {
  const places = [];
  for (const place of PLACES) {
    let found = '';
    try { found = place.read(await readFile(join(root, place.file), 'utf8')); }
    catch (error) { found = ''; }
    places.push({ file: place.file, found });
  }
  return places;
}

async function write(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Keine gültige Versionsnummer: ' + version);
  for (const place of PLACES) {
    const path = join(root, place.file);
    const text = await readFile(path, 'utf8');
    if (!place.read(text)) throw new Error('In ' + place.file + ' steht keine Versionsnummer an der erwarteten Stelle.');
    const next = place.write(text, version);
    if (next !== text) {
      await writeFile(path, next, 'utf8');
      console.log('  ' + place.file + ' → ' + version);
    } else {
      console.log('  ' + place.file + ' steht schon auf ' + version);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const wanted = process.argv[2] || (await versionPlaces())[0].found;
    console.log('Version ' + wanted + ':');
    await write(wanted);
    console.log('Jetzt „npm run build“, damit auch die portable Einzeldatei sie trägt.');
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
