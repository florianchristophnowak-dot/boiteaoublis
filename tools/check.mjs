/* ==========================================================================
   Einfache Selbstprüfung ohne Fremdbibliotheken:
   - Alle in index.html eingebundenen Dateien existieren
   - Alle Skripte sind syntaktisch gültig
   - Es gibt keine Verweise auf externe Ressourcen
   - Die Versionsnummer steht überall gleich (maßgeblich: package.json)
   - Die portable Einzeldatei entspricht dem Quelltext
   Aufruf:  node tools/check.mjs
   ========================================================================== */
import { readFile, access } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { compose } from './build.mjs';
import { versionPlaces } from './version.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = join(root, 'app');
let failures = 0;

function report(ok, message) {
  console.log((ok ? '  ok   ' : '  FEHL ') + message);
  if (!ok) failures += 1;
}

const html = await readFile(join(appDir, 'index.html'), 'utf8');
const assets = [
  ...[...html.matchAll(/<link[^>]*href="([^"]+)"/g)].map((m) => m[1]),
  ...[...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1])
];

console.log('Dateien aus index.html:');
for (const asset of assets) {
  if (/^(https?:)?\/\//.test(asset)) {
    report(false, 'externe Ressource verlinkt: ' + asset);
    continue;
  }
  try {
    await access(join(appDir, asset));
    report(true, asset);
  } catch {
    report(false, asset + ' fehlt');
  }
}

console.log('\nSyntaxprüfung der Skripte:');
for (const asset of assets.filter((a) => a.endsWith('.js'))) {
  const code = await readFile(join(appDir, asset), 'utf8');
  try {
    new vm.Script(code, { filename: asset });
    report(true, asset);
  } catch (error) {
    report(false, asset + ': ' + error.message);
  }
}

console.log('\nSuche nach Verweisen ins Internet:');
const suspicious = [];
for (const asset of assets.filter((a) => a.endsWith('.js') || a.endsWith('.css'))) {
  const code = await readFile(join(appDir, asset), 'utf8');
  const hits = code.match(/https?:\/\/(?!www\.w3\.org)[^\s'"`)]+/g);
  if (hits) suspicious.push(asset + ': ' + hits.join(', '));
}
report(suspicious.length === 0, suspicious.length ? suspicious.join(' | ') : 'keine gefunden');

console.log('\nVersionsnummer:');
{
  const places = await versionPlaces();
  const wanted = places[0].found;
  for (const place of places) {
    report(place.found === wanted, place.file + ': ' + (place.found || 'nicht gefunden')
      + (place.found === wanted ? '' : ' – erwartet ' + wanted + ' (npm run set-version)'));
  }
}

console.log('\nPortable Einzeldatei (dist/boite-a-oublis.html):');
try {
  const dist = await readFile(join(root, 'dist', 'boite-a-oublis.html'), 'utf8');
  const mangled = [];
  for (const asset of assets.filter((a) => a.endsWith('.js') || a.endsWith('.css'))) {
    let content = await readFile(join(appDir, asset), 'utf8');
    if (asset.endsWith('.js')) content = content.replace(/<\/script>/gi, '<\\/script>');
    if (!dist.includes(content)) mangled.push(asset);
  }
  // Genau hier lauerte ein Fehler: String.replace deutet "$$" im Ersatztext
  // als ein einzelnes "$". Aus util.$$ wurde util.$ – die ausgelieferte Datei
  // verhielt sich anders als der Quelltext.
  report(mangled.length === 0, mangled.length
    ? 'nicht unverändert enthalten: ' + mangled.join(', ') + ' (npm run build)'
    : 'alle Dateien unverändert eingebettet');
  // Der Build ist reproduzierbar: Ein frischer Zusammenbau muss die Datei
  // Zeichen für Zeichen ergeben. Das fängt auch ab, was oben durchrutscht –
  // eine geänderte index.html, ein anderes Symbol, eine andere Version.
  // Verglichen wird ohne Rücksicht auf die Art der Zeilenenden: Unter Windows
  // kann die Versionsverwaltung sie beim Auschecken umstellen.
  const plain = (text) => text.replace(/\r\n/g, '\n');
  const same = plain((await compose()).html) === plain(dist);
  report(same, same
    ? 'entspricht Zeichen für Zeichen dem Quelltext'
    : 'weicht vom Quelltext ab – npm run build erzeugt sie neu');
} catch (error) {
  if (error.code === 'ENOENT') report(true, 'noch nicht gebaut – npm run build erzeugt sie');
  else report(false, error.message);
}

console.log('');
if (failures) {
  console.error(failures + ' Prüfung(en) fehlgeschlagen.');
  process.exit(1);
}
console.log('Alle Prüfungen bestanden.');
