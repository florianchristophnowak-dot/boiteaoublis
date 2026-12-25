/* ==========================================================================
   Durchlauf der wichtigsten Bedienabläufe in einem echten Browser.
   Voraussetzung: Playwright mit Chromium – einmalig „npm install“ und
   „npx playwright install chromium“ (oder eine globale Installation).
   Aufruf:  node tests/e2e.mjs            alles
            node tests/e2e.mjs 14l 14m    nur die genannten Abschnitte
   Die App wird als Datei geöffnet (file://) – genau so, wie sie im Unterricht
   gestartet wird.
   ========================================================================== */
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createAppServer } from '../tools/serve.mjs';

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const appUrl = pathToFileURL(join(root, 'app', 'index.html')).href;
const distUrl = pathToFileURL(join(root, 'dist', 'boite-a-oublis.html')).href;
const shotDir = join(root, 'tests', 'output');

/** Playwright aus dem Projekt (npm install) – sonst eine globale Installation. */
function loadPlaywright() {
  const besideNode = dirname(process.execPath);
  const candidates = [
    'playwright',
    join(besideNode, '..', 'lib', 'node_modules', 'playwright'),
    join(besideNode, 'node_modules', 'playwright'),
    '/usr/lib/node_modules/playwright',
    '/usr/local/lib/node_modules/playwright'
  ];
  for (const name of candidates) {
    try { return require(name); } catch { /* nächster Versuch */ }
  }
  return null;
}

/* Geprüft wird im vollständigen Chromium ohne Fenster (Kanal „chromium“) – dem Browser, der in
   Chrome und Edge steckt – statt in der abgespeckten „Headless Shell“, die Playwright sonst nimmt.
   Ein anderes Chromium prüfen: BAO_CHROMIUM=/pfad/zu/chrome, bei Bedarf BAO_CHROMIUM_ARGS="--no-sandbox". */
const LAUNCH = { channel: 'chromium' };
if (process.env.BAO_CHROMIUM) {
  delete LAUNCH.channel;
  LAUNCH.executablePath = process.env.BAO_CHROMIUM;
}
if (process.env.BAO_CHROMIUM_ARGS) LAUNCH.args = process.env.BAO_CHROMIUM_ARGS.split(/\s+/).filter(Boolean);

const playwright = loadPlaywright();
if (!playwright) {
  console.error('Playwright wurde nicht gefunden. Einrichten: „npm install“, danach „npx playwright install chromium“.');
  process.exit(2);
}

let passed = 0;
let failed = 0;
const failures = [];

function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log('  ok   ' + name);
  } else {
    failed += 1;
    failures.push(name + (detail ? ' – ' + detail : ''));
    console.log('  FEHL ' + name + (detail ? ' – ' + detail : ''));
  }
}

function section(title) { console.log('\n' + title); }

const consoleErrors = [];

/* ==========================================================================
   Schutz vor Datenverlust
   Ein beschädigter Bestand, ein voller Speicher oder zwei Fenster brauchen
   einen eigenen, frischen Browserspeicher. Diese Abschnitte öffnen die App
   deshalb jeweils in einem eigenen Profil – unabhängig vom großen Durchlauf.
   ========================================================================== */
const STATE_KEY = 'bao.state.v1';

const appReady = (page) => page.waitForFunction(() => window.BAO && window.BAO.store && window.BAO.store.getState());

/**
 * Die App in einem eigenen Browserprofil.
 * inkDb: false – ein Browser ohne Datenbank für die Handschrift: Die Striche bleiben im lokalen Speicher.
 * stored: Text – der Bestand, der beim allerersten Öffnen schon im Speicher liegt (etwa aus einer älteren Programmdatei).
 * slowInkDb: true – die Datenbank antwortet so viele Millisekunden verzögert, wie im lokalen Speicher
 *   unter „pruefung.datenbank-ms“ steht (ohne den Eintrag: sofort).
 */
async function openOwnApp(browser, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  if (options.inkDb === false) await context.addInitScript(blockInkDatabase);
  if (options.slowInkDb) await context.addInitScript(slowInkDatabase);
  if (options.stored !== undefined) {
    await context.addInitScript(([key, text]) => {
      if (localStorage.getItem('pruefung.vorbelegt') !== null) return;
      localStorage.setItem('pruefung.vorbelegt', '1');
      localStorage.setItem(key, text);
    }, [STATE_KEY, options.stored]);
  }
  const errors = [];
  const downloads = [];
  const watch = (page) => {
    page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push('console: ' + message.text());
    });
    page.on('download', (download) => downloads.push(download.suggestedFilename()));
    return page;
  };
  const page = watch(await context.newPage());
  await page.goto(appUrl);
  await appReady(page);
  return { context, page, errors, downloads, watch };
}

/** Läuft vor den Skripten der Seite: Die Datenbank für die Handschrift lässt sich nicht öffnen. */
function blockInkDatabase() {
  const open = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (name, ...rest) {
    if (name === 'bao.ink') throw new DOMException('Für die Prüfung gesperrt.', 'SecurityError');
    return open.call(this, name, ...rest);
  };
}

/** Läuft vor den Skripten der Seite: Die Datenbank für die Handschrift öffnet sich erst nach einer Wartezeit. */
function slowInkDatabase() {
  const open = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (name, ...rest) {
    const real = open.call(this, name, ...rest);
    let delay = 0;
    try { delay = Number(localStorage.getItem('pruefung.datenbank-ms')) || 0; } catch (error) { /* dann ohne Wartezeit */ }
    if (name !== 'bao.ink' || !delay) return real;
    // Die App bekommt eine Anfrage, deren Erfolg erst später gemeldet wird.
    const request = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
    real.onupgradeneeded = (event) => { request.result = real.result; if (request.onupgradeneeded) request.onupgradeneeded(event); };
    real.onsuccess = (event) => setTimeout(() => { request.result = real.result; if (request.onsuccess) request.onsuccess(event); }, delay);
    real.onerror = (event) => { request.error = real.error; if (request.onerror) request.onerror(event); };
    return request;
  };
}

async function restartApp(page) {
  await page.reload();
  await appReady(page);
  await page.waitForTimeout(300);
}

const storedRaw = (page) => page.evaluate((key) => localStorage.getItem(key), STATE_KEY);
const holdReason = (page) => page.evaluate(() => { const hold = BAO.store.hold(); return hold ? hold.reason : ''; });
const storageState = (page) => page.evaluate(() => BAO.store.storageInfo().state);
const hasTerm = (page, term) => page.evaluate((word) => BAO.store.getState().lexemes.some((l) => l.term === word), term);
const storedTerm = (page, term) => page.evaluate(([key, word]) =>
  JSON.parse(localStorage.getItem(key)).lexemes.some((l) => l.term === word), [STATE_KEY, term]);

/** Titel des obersten Dialogs – leer, wenn keiner offen ist. */
const dialogTitle = (page) => page.evaluate(() => {
  const titles = document.querySelectorAll('.modal h2');
  return titles.length ? titles[titles.length - 1].textContent : '';
});

/** Legt einen Eintrag an; mit save wird er sofort abgelegt, sonst erst nach der üblichen Verzögerung. */
const addTerm = (page, term, save) => page.evaluate(([word, now]) => {
  BAO.store.commit('Test: ' + word, (draft) => {
    draft.lexemes.push(BAO.schema.makeLexeme({ subjectId: 'sub_fr', groupId: 'grp_fr9b', term: word }));
  });
  if (now) BAO.store.flush();
}, [term, save]);

/** Ein Whiteboard mit so viel Handschrift, dass der Speicher sich spürbar füllt. */
const addHeavyWhiteboard = (page, strokes) => page.evaluate((count) => {
  const ctx = BAO.select.context(BAO.store.getState());
  BAO.store.commit('Test: großes Whiteboard', (draft) => {
    const board = BAO.schema.makeWhiteboard({ subjectId: ctx.subject.id, groupId: ctx.group.id, title: 'Groß' });
    for (let i = 0; i < count; i++) {
      const points = [];
      for (let k = 0; k < 60; k++) {
        points.push(
          Math.round(((i % 40) * 30 + k * 0.8 + Math.sin(k / 5) * 8) * 10) / 10,
          Math.round((Math.floor(i / 40) * 40 + Math.cos(k / 5) * 14) * 10) / 10,
          Math.round((0.4 + 0.2 * Math.sin(k)) * 100) / 100);
      }
      board.strokes.push(BAO.schema.makeStroke({ tool: 'pen', points: points }));
    }
    draft.whiteboards.push(board);
  }, { undoable: false });
  BAO.store.flush();
  return BAO.storage.usage().share;
}, strokes);

/* --- 14c. Tafel: Tastatur ------------------------------------------------- */
async function checkBoardKeyboard(browser) {
  section('14c. Tafel: lostippen, Alt + B und Alt + F');
  const { context, page, errors } = await openOwnApp(browser);
  await page.evaluate(() => {
    BAO.app.setContext('sub_fr', 'grp_fr9b');
    let id = '';
    BAO.store.commit('Test: Tafel', (draft) => {
      const board = BAO.schema.makeBoard({ title: 'Tasten', subjectId: 'sub_fr', groupId: 'grp_fr9b' });
      draft.boards.push(board);
      id = board.id;
    });
    BAO.app.go('tafel/' + id);
  });
  await page.waitForTimeout(500);
  const texts = () => page.evaluate(() => BAO.board.entries().map((entry) => entry.text));
  const session = () => page.evaluate(() => ({
    blank: BAO.board.getState().blank,
    composing: BAO.board.isComposing(),
    overlay: BAO.output.isOverlayOpen()
  }));
  const typeWord = async (target, word) => {
    await target.keyboard.type(word, { delay: 15 });
    await target.keyboard.press('Enter');
    await page.waitForTimeout(250);
  };

  // Der Fokus liegt auf der Seite, in keinem Feld – wie nach dem Öffnen der Tafel.
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  for (const word of ['bonjour', 'faire', 'Bien sûr']) await typeWord(page, word);
  let seen = await texts();
  let now = await session();
  check('Wörter mit „b“ und „f“ am Anfang lassen sich lostippen',
    ['bonjour', 'faire', 'Bien sûr'].every((word) => seen.includes(word)), seen.join(' | '));
  check('Dabei wird weder der Bildschirm geleert noch das Vollbild geöffnet',
    now.blank === false && now.overlay === false, JSON.stringify(now));

  await page.keyboard.press('Alt+b');
  await page.waitForTimeout(150);
  now = await session();
  check('Alt + B leert den Bildschirm; die Schaltfläche bietet „Tafel zeigen“ an',
    now.blank === true && await page.locator('.stage-preview__bar button:has-text("Tafel zeigen")').count() === 1,
    JSON.stringify(now));

  const countBefore = (await texts()).length;
  await page.keyboard.press('x');
  await page.waitForTimeout(150);
  now = await session();
  check('Die nächste Taste zeigt die Tafel wieder, ohne ein Element anzulegen',
    now.blank === false && now.composing === false && (await texts()).length === countBefore, JSON.stringify(now));
  await typeWord(page, 'bleu');
  check('Danach lässt sich sofort weiterschreiben', (await texts()).includes('bleu'), (await texts()).join(' | '));

  // Ein geleerter Bildschirm sperrt die Tastatur nicht mehr: Die Schaltfläche holt die Tafel zurück.
  await page.keyboard.press('Alt+b');
  await page.waitForTimeout(150);
  await page.click('.stage-preview__bar button:has-text("Tafel zeigen")');
  await page.waitForTimeout(150);
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  await typeWord(page, 'fleur');
  check('Auch nach „Tafel zeigen“ nimmt die Tafel Text an', (await texts()).includes('fleur'), (await texts()).join(' | '));

  await page.keyboard.press('Alt+f');
  await page.waitForTimeout(300);
  check('Alt + F öffnet das Vollbild auf diesem Bildschirm', (await session()).overlay === true);
  await typeWord(page, 'fou');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  check('Im Vollbild lässt sich weiterschreiben; Esc schließt es',
    (await texts()).includes('fou') && (await session()).overlay === false, (await texts()).join(' | '));

  check('Die Schaltflächen nennen die neuen Tastenkombinationen',
    await page.locator('button[title*="Alt + F"]').count() === 1 && await page.locator('button[title*="Alt + B"]').count() === 1);

  const [beamer] = await Promise.all([
    context.waitForEvent('page').catch(() => null),
    page.evaluate(() => BAO.output.openWindow())
  ]);
  if (beamer) {
    await beamer.waitForTimeout(400);
    await beamer.bringToFront();
    await beamer.mouse.click(20, 20);
    await typeWord(beamer, 'bateau');
    check('Auch im Beamerfenster beginnt ein Element mit „b“', (await texts()).includes('bateau'), (await texts()).join(' | '));
    await beamer.keyboard.press('Alt+b');
    await page.waitForTimeout(150);
    const blanked = (await session()).blank;
    await beamer.keyboard.press('b');
    await page.waitForTimeout(150);
    now = await session();
    check('Im Beamerfenster leert Alt + B den Bildschirm; eine Taste zeigt die Tafel wieder',
      blanked === true && now.blank === false && now.composing === false, JSON.stringify(now));
    const hint = await beamer.evaluate(() => (document.querySelector('.stage__hint') || {}).textContent || '');
    check('Die Hinweiszeile der Projektion nennt Alt + F und Alt + B',
      hint.includes('Alt + F') && hint.includes('Alt + B'), hint);
    await page.evaluate(() => BAO.output.closeWindow());
  } else {
    check('Beamerfenster für die Tafel konnte geöffnet werden', false, 'kein zweites Fenster erhalten');
  }

  check('keine Fehler bei der Tafel-Tastatur', errors.length === 0, errors.slice(0, 3).join(' | '));
  await context.close();
}

/* --- 14d. Dialoge ----------------------------------------------------------- */
async function checkDialogs(browser) {
  section('14d. Dialoge: Tastatur und Rückfrage vor dem Verwerfen');
  const { context, page, errors } = await openOwnApp(browser);
  await page.evaluate(() => { BAO.app.setContext('sub_fr', 'grp_fr9b'); BAO.app.go('wortschatz'); });
  await addTerm(page, 'zzz-probe', false);
  await page.waitForTimeout(300);
  const routePath = () => page.evaluate(() => BAO.app.currentRoute().path);
  const dialogs = () => page.locator('.modal').count();
  const guards = () => page.locator('.modal__guard').count();

  await page.click('button:has-text("Neuer Eintrag")');
  await page.waitForSelector('.modal');
  const field = page.locator('.modal input[type="text"]').first();
  await field.click();
  await page.keyboard.type('bonjuor');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(150);
  check('Strg + Z im Feld eines Dialogs lässt den Bestand in Ruhe',
    await hasTerm(page, 'zzz-probe') && await page.evaluate(() => BAO.store.canUndo()));
  await page.locator('.modal__foot button').first().focus();
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(150);
  check('Strg + Z wirkt auch von einer Schaltfläche des Dialogs aus nicht dahinter', await hasTerm(page, 'zzz-probe'));

  await field.click();
  await page.keyboard.type('salut');
  await page.keyboard.press('Alt+9');
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(200);
  check('Alt + Ziffer und Strg + K wirken nicht hinter dem Dialog',
    await routePath() === 'wortschatz' && await page.locator('.palette__input').count() === 0 && await dialogs() === 1,
    await routePath());

  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  check('Esc schließt einen ausgefüllten Dialog nicht sofort, sondern fragt nach',
    await dialogs() === 1 && await guards() === 1);
  await page.keyboard.type('!');
  await page.waitForTimeout(100);
  check('Wer weiterschreibt, behält seine Eingabe; die Rückfrage verschwindet',
    await guards() === 0 && (await field.inputValue()).endsWith('!'), await field.inputValue());

  await page.mouse.click(8, 400);
  await page.waitForTimeout(100);
  await page.mouse.click(8, 400);
  await page.waitForTimeout(100);
  check('Ein Klick neben den Dialog fragt ebenfalls nach; ein zweiter Klick schließt ihn nicht',
    await dialogs() === 1 && await guards() === 1);
  await page.click('.modal__guard button[data-guard="keep"]');
  await page.waitForTimeout(100);
  check('„Weiter bearbeiten“ führt zurück in den Dialog',
    await guards() === 0 && await page.evaluate(() => !!document.activeElement.closest('.modal')));

  await page.keyboard.press('Escape');
  await page.waitForTimeout(80);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check('Esc, Esc verwirft die Eingaben', await dialogs() === 0
    && await page.evaluate(() => !BAO.store.getState().lexemes.some((l) => l.term.includes('salut'))));

  await page.click('button:has-text("Neuer Eintrag")');
  await page.waitForSelector('.modal');
  await page.locator('.modal input[type="text"]').first().fill('à jeter');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  await page.click('.modal__guard button[data-guard="discard"]');
  await page.waitForTimeout(200);
  check('„Verwerfen“ schließt den Dialog', await dialogs() === 0);

  await page.click('button:has-text("Neuer Eintrag")');
  await page.waitForSelector('.modal');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check('Ein unberührter Dialog schließt mit Esc sofort – wie bisher', await dialogs() === 0);

  // Ohne Dialog gilt Strg + Z wieder dem Bestand – außer in einem Feld mit frischer Tipparbeit.
  const search = page.locator('input[aria-label="Wortschatz durchsuchen"]');
  await search.click();
  await page.keyboard.type('abc');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(200);
  check('Strg + Z in einem Feld mit frischer Tipparbeit gehört dem Feld', await hasTerm(page, 'zzz-probe'));
  await search.fill('');
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(200);
  check('Strg + Z außerhalb von Feldern macht wie bisher rückgängig', !(await hasTerm(page, 'zzz-probe')));
  await page.keyboard.press('Control+y');
  await page.waitForTimeout(200);
  check('Strg + Y stellt wieder her', await hasTerm(page, 'zzz-probe'));
  await page.keyboard.press('Alt+9');
  await page.waitForTimeout(200);
  check('Alt + Ziffer wechselt ohne Dialog wieder die Ansicht', await routePath() === 'daten', await routePath());


  // --- Der späte Fokus ---
  // Ein Dialog setzt den Fokus mit dem nächsten Bild und markiert dabei den Inhalt des ersten
  // Felds. Hier wird dieses Bild zurückgehalten, bis schon getippt ist – so wie es ein langsames
  // Gerät von selbst tut. Markiert der Dialog dann noch, ersetzt die Leerstelle die Eingabe.
  const holdFrames = () => page.evaluate(() => {
    const real = window.requestAnimationFrame;
    const held = [];
    window.requestAnimationFrame = (fn) => { held.push(fn); return 0; };
    window.__releaseFrames = () => {
      window.requestAnimationFrame = real;
      held.splice(0).forEach((fn) => fn(performance.now()));
    };
  });
  await page.evaluate(() => BAO.app.go('satzanfaenge'));
  await page.waitForTimeout(250);
  await holdFrames();
  await page.click('button:has-text("Neuer Satzanfang")');
  await page.waitForSelector('.modal');
  await page.fill('.modal input >> nth=0', 'Es könnte sein, dass ');
  await page.evaluate(() => window.__releaseFrames());
  await page.click('.modal button:has-text("Leerstelle einfügen")');
  await page.waitForTimeout(120);
  const lateValue = await page.inputValue('.modal input >> nth=0');
  check('Kommt der Fokus eines Dialogs spät, bleibt schon Getipptes unmarkiert und erhalten',
    lateValue === 'Es könnte sein, dass ___', lateValue);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  await page.click('.modal__guard button[data-guard="discard"]');
  await page.waitForTimeout(200);

  // Der gewohnte Fall bleibt: Niemand hat getippt, das erste Feld bekommt den Fokus, sein Inhalt ist markiert.
  await page.evaluate(() => { BAO.modal.prompt({ title: 'Probe', label: 'Titel', value: 'Vorbelegung' }); });
  await page.waitForFunction(() => document.activeElement && document.activeElement.matches('.modal input'));
  const marked = await page.evaluate(() => {
    const input = document.activeElement;
    return { value: input.value, from: input.selectionStart, to: input.selectionEnd };
  });
  check('Ein frisch geöffneter Dialog setzt den Fokus ins erste Feld und markiert dessen Inhalt',
    marked.value === 'Vorbelegung' && marked.from === 0 && marked.to === marked.value.length, JSON.stringify(marked));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);

  check('keine Fehler bei den Dialogen', errors.length === 0, errors.slice(0, 3).join(' | '));
  await context.close();
}

/* --- 14e. Bestand beim Start --------------------------------------------- */
async function checkStockAtStart(browser) {
  section('14e. Beschädigter, teilweise unlesbarer und neuerer Bestand beim Start');

  // Unlesbar: mitten im Schreiben abgebrochen
  {
    const { context, page, errors, downloads } = await openOwnApp(browser);
    await addTerm(page, 'MERKER', true);
    const planted = await page.evaluate((key) => {
      const raw = localStorage.getItem(key);
      const cut = raw.slice(0, Math.floor(raw.length * 0.6));
      localStorage.setItem(key, cut);
      return cut;
    }, STATE_KEY);
    await restartApp(page);
    check('Unlesbarer Bestand: Die App hält an und fragt nach, statt zu überschreiben',
      await holdReason(page) === 'corrupt' && (await dialogTitle(page)).includes('lässt sich nicht lesen')
      && await storedRaw(page) === planted, await dialogTitle(page));
    await page.keyboard.press('Escape');
    await addTerm(page, 'NUR-HIER', true);
    await page.waitForTimeout(450);
    check('Die Rückfrage lässt sich nicht wegdrücken; bis zur Entscheidung wird nichts gespeichert',
      (await dialogTitle(page)).includes('lässt sich nicht lesen') && await storedRaw(page) === planted);
    check('Die Fußzeile sagt, dass das Speichern angehalten ist',
      (await page.textContent('[data-bind="storage-state"]')).includes('angehalten'),
      await page.textContent('[data-bind="storage-state"]'));
    await page.click('.modal__foot button:has-text("Beschädigte Daten als Datei sichern")');
    await page.waitForTimeout(400);
    check('Die beschädigten Daten lassen sich als Datei sichern',
      downloads.some((name) => /^boite-a-oublis_beschaedigt_.+\.txt$/.test(name)), downloads.join(', '));
    await page.click('.modal__foot button:has-text("Neu beginnen")');
    await page.waitForTimeout(500);
    const aside = await page.evaluate(() => BAO.storage.listAside().map((copy) => BAO.storage.readAside(copy.key)));
    check('„Neu beginnen“ legt die beschädigten Daten unverändert beiseite und speichert wieder',
      await holdReason(page) === '' && aside.length === 1 && aside[0] === planted && await storageState(page) === 'ok',
      String(aside.length));
    await page.evaluate(() => BAO.app.go('daten'));
    await page.waitForTimeout(400);
    check('Unter „Daten“ steht der beiseitegelegte Stand zum Sichern und Löschen bereit',
      await page.locator('[data-aside] button:has-text("Als Datei sichern")').count() === 1
      && await page.locator('[data-aside] button:has-text("Löschen")').count() === 1);
    await page.click('[data-aside] button:has-text("Löschen")');
    await page.waitForSelector('.modal');
    await page.click('.modal__foot button:has-text("Löschen")');
    await page.waitForTimeout(400);
    check('Der beiseitegelegte Stand lässt sich nach Rückfrage löschen',
      await page.evaluate(() => BAO.storage.listAside().length) === 0 && await page.locator('[data-aside]').count() === 0);
    await restartApp(page);
    check('Der nächste Start verläuft wieder ohne Rückfrage',
      await holdReason(page) === '' && await dialogTitle(page) === '' && await hasTerm(page, 'NUR-HIER'));
    check('keine Fehler beim unlesbaren Bestand', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // Unlesbar – und eine Sicherungsdatei tritt an die Stelle
  {
    const { context, page, errors } = await openOwnApp(browser);
    await addTerm(page, 'AUS-DATEI', true);
    const backup = await page.evaluate((key) => {
      const file = JSON.stringify(BAO.backup.buildExport(BAO.store.getState()));
      localStorage.setItem(key, '{"schemaVersion":3,"lexemes":[{"id":');
      return file;
    }, STATE_KEY);
    await restartApp(page);
    const startedFresh = !(await hasTerm(page, 'AUS-DATEI'));
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.click('.modal__foot button:has-text("Sicherungsdatei einlesen")')
    ]);
    await chooser.setFiles({ name: 'sicherung.json', mimeType: 'application/json', buffer: Buffer.from(backup, 'utf8') });
    await page.waitForSelector('.modal h2:has-text("Diese Sicherungsdatei einlesen?")');
    await page.click('.modal__foot button:text-is("Einlesen")');
    await page.waitForTimeout(600);
    const restoredNow = await hasTerm(page, 'AUS-DATEI') && await holdReason(page) === '';
    await restartApp(page);
    check('Unlesbarer Bestand: Eine Sicherungsdatei tritt an seine Stelle und bleibt nach dem Neustart',
      startedFresh && restoredNow && await hasTerm(page, 'AUS-DATEI')
      && await holdReason(page) === '' && await dialogTitle(page) === '');
    check('Die unlesbaren Daten liegen auch danach beiseite',
      await page.evaluate(() => BAO.storage.listAside().length) === 1);
    check('keine Fehler beim Einlesen der Sicherungsdatei', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // Lesbar, aber nur nach Reparaturen
  {
    const { context, page, errors, downloads } = await openOwnApp(browser);
    const planted = await page.evaluate((key) => {
      BAO.store.flush();
      const data = JSON.parse(localStorage.getItem(key));
      data.lexemes = 'kaputt';
      const raw = JSON.stringify(data);
      localStorage.setItem(key, raw);
      return raw;
    }, STATE_KEY);
    await restartApp(page);
    check('Teilweise unlesbarer Bestand: Die App nennt die Reparaturen, bevor sie etwas überschreibt',
      await holdReason(page) === 'repaired' && (await dialogTitle(page)).includes('teilweise beschädigt')
      && await page.locator('.modal__body li').count() >= 1 && await storedRaw(page) === planted,
      await dialogTitle(page));
    await page.click('.modal__foot button:has-text("Erst ansehen")');
    await page.waitForTimeout(300);
    await addTerm(page, 'NUR-HIER', true);
    await page.waitForTimeout(450);
    check('„Erst ansehen“ lässt den Speicher unberührt; eine bleibende Meldung erinnert daran',
      await storedRaw(page) === planted && await page.locator('.alarm button:has-text("Einzelheiten")').count() === 1);
    await page.click('.alarm button:has-text("Einzelheiten")');
    await page.waitForSelector('.modal');
    await page.click('.modal__foot button:has-text("Unveränderten Stand als Datei sichern")');
    await page.waitForTimeout(300);
    check('Der unveränderte Stand lässt sich als Datei sichern',
      downloads.some((name) => /^boite-a-oublis_unveraendert_.+\.json$/.test(name)), downloads.join(', '));
    await page.click('.modal__foot button:has-text("Mit dem reparierten Bestand weiterarbeiten")');
    await page.waitForTimeout(500);
    const kept = await page.evaluate(() => BAO.storage.listAside().map((copy) => BAO.storage.readAside(copy.key)));
    check('Weiterarbeiten speichert den reparierten Bestand und hebt den unveränderten auf',
      await holdReason(page) === '' && kept.length === 1 && kept[0] === planted
      && await storedRaw(page) !== planted && await page.locator('.alarm').count() === 0, String(kept.length));
    await restartApp(page);
    check('Danach startet die App ohne Rückfrage', await holdReason(page) === '' && await dialogTitle(page) === '');
    check('keine Fehler beim reparierten Bestand', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // Aus einer neueren Programmversion
  {
    const { context, page, errors, downloads } = await openOwnApp(browser);
    const planted = await page.evaluate((key) => {
      BAO.store.flush();
      const data = JSON.parse(localStorage.getItem(key));
      data.schemaVersion = 99;
      data.zukunft = [{ id: 'z1', wert: 'bleibt' }];
      const raw = JSON.stringify(data);
      localStorage.setItem(key, raw);
      return raw;
    }, STATE_KEY);
    await restartApp(page);
    check('Neuerer Bestand: Die App öffnet ihn nur zum Ansehen und sagt das deutlich',
      await holdReason(page) === 'newer' && (await dialogTitle(page)).includes('neueren Programmversion')
      && await storedRaw(page) === planted, await dialogTitle(page));
    await page.click('.modal__foot button:has-text("Bestand unverändert als Datei sichern")');
    await page.waitForTimeout(300);
    check('Neuerer Bestand: Er lässt sich unverändert als Datei sichern',
      downloads.some((name) => /^boite-a-oublis_unveraendert_.+\.json$/.test(name)), downloads.join(', '));
    await page.click('.modal__foot button:has-text("Verstanden, nur ansehen")');
    await page.waitForTimeout(300);
    await addTerm(page, 'NUR-HIER', true);
    await page.evaluate(() => BAO.app.go('wortschatz'));
    await page.waitForTimeout(450);
    check('Neuerer Bestand: Arbeiten ändert nichts am Speicher; die Meldung bleibt stehen',
      await storedRaw(page) === planted && (await page.textContent('.alarm')).includes('nichts gespeichert'));
    await restartApp(page);
    check('Neuerer Bestand: Auch nach dem Neustart ist er Zeichen für Zeichen derselbe',
      await storedRaw(page) === planted && await holdReason(page) === 'newer');
    check('keine Fehler beim neueren Bestand', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }
}

/* --- 14f. Voller Speicher ------------------------------------------------- */
async function checkFullStorage(browser) {
  section('14f. Voller Speicher');

  // Die Sicherheitskopie vor dem Ersetzen passt nicht mehr in den Browserspeicher.
  // So weit kommt es nur noch, wo die Handschrift im lokalen Speicher liegen
  // muss – in einem Browser ohne Datenbank (mit Datenbank: Abschnitt 14p).
  {
    const { context, page, errors, downloads } = await openOwnApp(browser, { inkDb: false });
    const share = await addHeavyWhiteboard(page, 2700);
    const result = await page.evaluate(async () => {
      const fresh = BAO.schema.emptyState();
      BAO.seed.fill(fresh);
      BAO.store.replaceState(fresh, 'Alles zurückgesetzt');
      await new Promise((resolve) => setTimeout(resolve, 300));
      return { safety: localStorage.getItem('bao.safety.v1') !== null, state: BAO.store.storageInfo().state };
    });
    await page.waitForTimeout(500);
    check('Passt die Sicherheitskopie nicht mehr in den Speicher, wird der vorherige Stand eine Datei',
      share > 0.5 && !result.safety && result.state === 'ok'
      && downloads.some((name) => /^boite-a-oublis_vorheriger-stand_.+\.json$/.test(name)),
      Math.round(share * 100) + ' % · ' + JSON.stringify(result) + ' · ' + downloads.join(', '));
    check('Die App sagt, wo der vorherige Stand geblieben ist',
      await page.locator('.toast:has-text("als Datei gesichert")').count() === 1);
    check('keine Fehler beim Ersetzen mit vollem Speicher', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // Ein kleiner Bestand bekommt seine Sicherheitskopie wie bisher im Browser
  {
    const { context, page, downloads } = await openOwnApp(browser);
    const safety = await page.evaluate(async () => {
      const fresh = BAO.schema.emptyState();
      BAO.seed.fill(fresh);
      BAO.store.replaceState(fresh, 'Alles zurückgesetzt');
      await new Promise((resolve) => setTimeout(resolve, 300));
      return localStorage.getItem('bao.safety.v1') !== null;
    });
    await page.waitForTimeout(300);
    check('Ist Platz, bleibt die Sicherheitskopie wie bisher im Browser – ohne Datei',
      safety && downloads.length === 0, downloads.join(', '));
    await context.close();
  }

  // Der Speicher läuft im laufenden Betrieb voll
  {
    const { context, page, errors, downloads } = await openOwnApp(browser);
    await page.evaluate(() => { BAO.app.setContext('sub_fr', 'grp_fr9b'); BAO.app.go('whiteboard/wbd_fr_notes'); });
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      BAO.store.flush();
      // Fremde Schlüssel füllen den Speicher bis zum Rand – wie ein Bestand, der zu groß geworden ist.
      let n = 0;
      [1024 * 1024, 1024].forEach((size) => {
        const chunk = 'x'.repeat(size);
        try { for (;;) localStorage.setItem('fremd.fill.' + (n++), chunk); } catch (error) { /* voll */ }
      });
    });
    for (let i = 0; i < 40; i++) await addTerm(page, 'VOLL-' + i, i === 39);
    await page.waitForTimeout(200);
    const info = await page.evaluate(() => { const s = BAO.store.storageInfo(); return { state: s.state, kind: s.kind }; });
    check('Voller Speicher: Eine bleibende Meldung sagt, dass nicht gespeichert wird',
      info.state === 'error' && info.kind === 'quota'
      && ((await page.textContent('#alarm-slot')) || '').includes('Speicher des Browsers ist voll')
      && await page.locator('.alarm button:has-text("Sicherungsdatei erstellen")').count() === 1, JSON.stringify(info));
    check('Die Fußzeile nennt den Stand in wenigen Worten',
      (await page.textContent('[data-bind="storage-state"]')).includes('Nicht gespeichert'),
      await page.textContent('[data-bind="storage-state"]'));

    await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
    await page.keyboard.press('f');
    await page.waitForTimeout(500);
    check('Im Vollbild des Whiteboards bleibt die Meldung sichtbar',
      await page.evaluate(() => {
        const alarm = document.querySelector('.alarm');
        if (!document.fullscreenElement || !alarm || !alarm.closest('.wb')) return false;
        const box = alarm.getBoundingClientRect();
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return !!(top && top.closest('.alarm'));
      }));
    await page.screenshot({ path: join(shotDir, 'speicher-voll-vollbild.png') });
    await page.keyboard.press('f');
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(shotDir, 'speicher-voll.png') });

    await page.click('.alarm button:has-text("Sicherungsdatei erstellen")');
    await page.waitForTimeout(600);
    check('Die Sicherungsdatei entsteht direkt aus der Meldung – auch bei vollem Speicher',
      downloads.some((name) => /^boite-a-oublis_\d{4}-\d{2}-\d{2}_\d{4}\.json$/.test(name))
      && (await page.textContent('.alarm')).includes('Sicherungsdatei erstellt'), downloads.join(', '));

    await page.evaluate(() => {
      Object.keys(localStorage).filter((key) => key.indexOf('fremd.fill.') === 0)
        .forEach((key) => localStorage.removeItem(key));
    });
    await addTerm(page, 'WIEDER-PLATZ', true);
    await page.waitForTimeout(200);
    check('Ist wieder Platz, speichert die App von selbst und die Meldung verschwindet',
      await storageState(page) === 'ok' && await page.locator('.alarm').count() === 0);
    await restartApp(page);
    check('Was bei vollem Speicher entstanden ist, ist danach gespeichert',
      await hasTerm(page, 'VOLL-0') && await hasTerm(page, 'VOLL-39') && await hasTerm(page, 'WIEDER-PLATZ'));
    check('keine Fehler bei vollem Speicher', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // Früher Hinweis, bevor es so weit ist – ebenfalls ohne Datenbank
  {
    const { context, page } = await openOwnApp(browser, { inkDb: false });
    const share = await addHeavyWhiteboard(page, 3900);
    await restartApp(page);
    const first = await page.locator('.toast:has-text("gefüllt")').count();
    await restartApp(page);
    check('Ab etwa 80 % Belegung weist die App beim Start darauf hin – höchstens einmal am Tag',
      share >= 0.8 && first === 1 && await page.locator('.toast:has-text("gefüllt")').count() === 0,
      Math.round(share * 100) + ' %');
    await context.close();
  }
}

/* --- 14g. Zwei Fenster ---------------------------------------------------- */
async function checkTwoWindows(browser) {
  section('14g. Zwei Fenster mit demselben Bestand');
  const { context, page: first, errors, watch } = await openOwnApp(browser);
  const groupOf = (page) => page.evaluate(() => BAO.select.context(BAO.store.getState()).group.id);
  const lookAt = (page) => page.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });

  await first.evaluate(() => BAO.app.setContext('sub_en', 'grp_en10a'));
  await addTerm(first, 'ERSTES-FENSTER', true);
  const before = await storedRaw(first);
  const second = watch(await context.newPage());
  await second.goto(appUrl);
  await appReady(second);
  await second.waitForTimeout(300);
  check('Ein zweites Fenster zu öffnen, ändert nichts am Speicher',
    await storedRaw(first) === before && await hasTerm(second, 'ERSTES-FENSTER'));

  await second.evaluate(() => BAO.app.setContext('sub_fr', 'grp_fr9b'));
  await addTerm(second, 'ZWEITES-FENSTER', true);
  await first.waitForFunction(() => BAO.store.getState().lexemes.some((l) => l.term === 'ZWEITES-FENSTER'), null, { timeout: 5000 })
    .catch(() => null);
  check('Was im zweiten Fenster gespeichert wird, erscheint im ersten – ohne Neuladen',
    await hasTerm(first, 'ZWEITES-FENSTER'));
  check('Jedes Fenster behält dabei sein Fach und seine Lerngruppe',
    await groupOf(first) === 'grp_en10a' && await groupOf(second) === 'grp_fr9b',
    await groupOf(first) + ' / ' + await groupOf(second));
  await first.bringToFront();
  await first.waitForTimeout(300);
  check('Das erste Fenster sagt, dass es einen neuen Stand zeigt',
    await first.locator('.toast:has-text("anderen Fenster")').count() === 1);

  // Früher schrieb jedes Fenster beim Verdecken und Schließen seinen ganzen Stand zurück.
  await first.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('beforeunload'));
  });
  check('Ein Fenster ohne eigene Änderungen überschreibt beim Schließen nichts',
    await storedTerm(second, 'ZWEITES-FENSTER'));

  await addTerm(first, 'WIEDER-ERSTES', true);
  await second.waitForFunction(() => BAO.store.getState().lexemes.some((l) => l.term === 'WIEDER-ERSTES'), null, { timeout: 5000 })
    .catch(() => null);
  check('Auch umgekehrt kommt jede Änderung im anderen Fenster an',
    await hasTerm(second, 'WIEDER-ERSTES') && await hasTerm(second, 'ZWEITES-FENSTER'));
  const settled = await storedRaw(first);
  await first.waitForTimeout(1200);
  check('Die Fenster schreiben nicht im Kreis: Danach herrscht Ruhe', await storedRaw(first) === settled);

  // Beide Fenster haben Ungespeichertes. Das erste ist „mitten im Schreiben“:
  // Solange weitere Änderungen folgen, ist dort noch nichts abgelegt.
  await first.evaluate(() => {
    BAO.store.commit('Test: offen', (draft) => {
      draft.lexemes.push(BAO.schema.makeLexeme({ subjectId: 'sub_fr', groupId: 'grp_fr9b', term: 'OFFEN-IM-ERSTEN' }));
    });
    window.__busy = setInterval(() => {
      BAO.store.commit('Test: weitergeschrieben', (draft) => { draft.ui.probe = Date.now(); }, { undoable: false });
    }, 60);
  });
  await addTerm(second, 'FERTIG-IM-ZWEITEN', true);
  await first.waitForFunction(() => !!BAO.store.hold(), null, { timeout: 5000 }).catch(() => null);
  await first.evaluate(() => clearInterval(window.__busy));
  await first.waitForTimeout(450);
  check('Haben beide Fenster geändert, fragt die App nach, statt zu überschreiben',
    await holdReason(first) === 'conflict' && (await dialogTitle(first)).includes('Zwei Fenster')
    && !(await storedTerm(second, 'OFFEN-IM-ERSTEN')) && await storedTerm(second, 'FERTIG-IM-ZWEITEN'),
    await dialogTitle(first));
  check('Der Fokus der Rückfrage liegt auf „Zusammenführen“ – ein versehentliches Enter verwirft nichts',
    await first.evaluate(() => !!document.activeElement && document.activeElement.textContent === 'Zusammenführen'),
    await first.evaluate(() => (document.activeElement && document.activeElement.textContent) || ''));
  await lookAt(first);
  await addTerm(second, 'NOCH-EINS-IM-ZWEITEN', true);
  await first.waitForTimeout(400);
  await lookAt(first);
  await first.waitForTimeout(200);
  check('Die Rückfrage bleibt stehen, auch wenn das andere Fenster weiterarbeitet',
    await holdReason(first) === 'conflict' && (await dialogTitle(first)).includes('Zwei Fenster'),
    await holdReason(first));
  await first.click('.modal__foot button:text-is("Zusammenführen")');
  await second.waitForFunction(() => BAO.store.getState().lexemes.some((l) => l.term === 'OFFEN-IM-ERSTEN'), null, { timeout: 5000 })
    .catch(() => null);
  const everything = ['OFFEN-IM-ERSTEN', 'FERTIG-IM-ZWEITEN', 'NOCH-EINS-IM-ZWEITEN'];
  const merged = [];
  for (const term of everything) merged.push(await hasTerm(first, term), await hasTerm(second, term), await storedTerm(first, term));
  check('„Zusammenführen“ behält, was in beiden Fenstern entstanden ist',
    merged.every(Boolean) && await holdReason(first) === '' && await dialogTitle(first) === '', merged.join(','));

  // Dieselbe Lage, diesmal gilt der Stand des anderen Fensters
  await first.evaluate(() => {
    BAO.store.commit('Test: offen', (draft) => {
      draft.lexemes.push(BAO.schema.makeLexeme({ subjectId: 'sub_fr', groupId: 'grp_fr9b', term: 'WIRD-VERWORFEN' }));
    });
    window.__busy = setInterval(() => {
      BAO.store.commit('Test: weitergeschrieben', (draft) => { draft.ui.probe = Date.now(); }, { undoable: false });
    }, 60);
  });
  await addTerm(second, 'GILT', true);
  await first.waitForFunction(() => !!BAO.store.hold(), null, { timeout: 5000 }).catch(() => null);
  await first.evaluate(() => clearInterval(window.__busy));
  await first.click('.modal__foot button:text-is("Stand des anderen Fensters")');
  await first.waitForTimeout(500);
  check('„Stand des anderen Fensters“ übernimmt ihn und verwirft die eigenen Änderungen',
    await hasTerm(first, 'GILT') && !(await hasTerm(first, 'WIRD-VERWORFEN')) && !(await storedTerm(first, 'WIRD-VERWORFEN'))
    && await holdReason(first) === '');

  // Das andere Fenster ist eine neuere Programmversion
  const planted = await second.evaluate((key) => {
    BAO.store.flush();
    const data = JSON.parse(localStorage.getItem(key));
    data.schemaVersion = 42;
    const raw = JSON.stringify(data);
    localStorage.setItem(key, raw);
    return raw;
  }, STATE_KEY);
  await first.waitForFunction(() => !!BAO.store.hold(), null, { timeout: 5000 }).catch(() => null);
  await first.waitForTimeout(200);
  const foreignTitle = await dialogTitle(first);
  await first.click('.modal__foot button:text-is("Später")').catch(() => null);
  await addTerm(first, 'NACH-DEM-ANHALTEN', true);
  await first.waitForTimeout(450);
  check('Speichert ein Fenster mit neuerer Programmversion, hält dieses an und überschreibt nichts',
    await holdReason(first) === 'foreign' && foreignTitle.includes('in einem anderen Fenster geändert')
    && await storedRaw(first) === planted && await first.locator('.alarm button:has-text("Einzelheiten")').count() === 1,
    foreignTitle);

  check('keine Fehler mit zwei Fenstern', errors.length === 0, errors.slice(0, 3).join(' | '));
  await context.close();
}

/* --- 14h. Vollbild: Meldungen, Schnellsuche und Dialoge ------------------------ */
async function checkFullscreenLayers(browser) {
  section('14h. Vollbild: Meldungen, Schnellsuche und Dialoge bleiben sichtbar');
  const { context, page, errors } = await openOwnApp(browser);

  /** Liegt das zuletzt entstandene Element dieser Art sichtbar obenauf – im Vollbild auch im Vollbild-Element? */
  const seen = (selector) => page.evaluate((sel) => {
    const list = document.querySelectorAll(sel);
    const node = list[list.length - 1];
    if (!node) return 'fehlt';
    const box = node.getBoundingClientRect();
    if (!box.width || !box.height) return 'ohne Fläche';
    const full = document.fullscreenElement;
    if (full && !full.contains(node)) return 'außerhalb des Vollbilds';
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return top && (node === top || node.contains(top)) ? 'sichtbar' : 'verdeckt';
  }, selector);
  const fullName = () => page.evaluate(() => (document.fullscreenElement ? document.fullscreenElement.className : ''));
  const homes = () => page.evaluate(() => ['palette-root', 'modal-root', 'toast-root'].map((id) => {
    const node = document.getElementById(id);
    if (!node || !node.parentNode) return 'fehlt';
    return node.parentNode === document.body ? 'body' : node.parentNode.className;
  }).join(' '));
  const toolNow = () => page.evaluate(() => BAO.views.whiteboard.controller().getTools().tool);
  const focusTag = () => page.evaluate(() => {
    const active = document.activeElement;
    return active ? active.tagName + (active.className ? '.' + String(active.className).split(' ')[0] : '') : '';
  });

  await page.evaluate(() => { BAO.app.setContext('sub_fr', 'grp_fr9b'); BAO.app.go('whiteboard/wbd_fr_notes'); });
  await page.waitForSelector('.wb-ink');
  await page.waitForTimeout(250);
  await page.keyboard.press('f');
  await page.waitForFunction(() => !!document.fullscreenElement);
  check('Das Whiteboard steht im Vollbild', (await fullName()).split(' ')[0] === 'wb', await fullName());

  // Kurzmeldung
  await page.evaluate(() => { window.__closeToast = BAO.toast.show('Probe im Vollbild', { timeout: 0 }); });
  check('Eine Kurzmeldung ist im Vollbild zu sehen', await seen('.toast') === 'sichtbar', await seen('.toast'));
  await page.evaluate(() => window.__closeToast());

  // Schnellsuche
  await page.keyboard.press('Control+k');
  await page.waitForSelector('.palette');
  check('Die Schnellsuche öffnet sich im Vollbild sichtbar', await seen('.palette') === 'sichtbar', await seen('.palette'));
  check('Der Cursor steht im Suchfeld', await focusTag() === 'INPUT.palette__input', await focusTag());
  await page.keyboard.type('stage');
  await page.waitForTimeout(150);
  check('Im Vollbild getippt, in der Suche gelandet: Es gibt Treffer',
    await page.evaluate(() => document.querySelectorAll('.palette__item').length) > 0);
  check('Das Tippen hat kein Werkzeug umgeschaltet', await toolNow() === 'pen', await toolNow());
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  check('Esc schließt die Schnellsuche',
    await page.evaluate(() => !document.querySelector('.palette')));

  // Live-Hilfe
  await page.keyboard.press('Control+l');
  await page.waitForSelector('.modal');
  await page.waitForTimeout(150);
  check('Die Live-Hilfe öffnet sich im Vollbild sichtbar', await seen('.modal') === 'sichtbar', await seen('.modal'));
  check('Der Cursor steht im ersten Feld des Dialogs', (await focusTag()).startsWith('INPUT'), await focusTag());
  await page.keyboard.type('m');
  check('Ein Buchstabe landet im Feld und wechselt kein Werkzeug',
    await page.evaluate(() => document.querySelector('.modal input').value) === 'm' && await toolNow() === 'pen',
    await toolNow());
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');          // das Feld war ausgefüllt: erst die Rückfrage, dann zu
  await page.waitForTimeout(150);
  check('Der Dialog ist wieder zu', await dialogTitle(page) === '', await dialogTitle(page));
  await page.keyboard.press('m');
  check('Danach gehören die Tasten wieder dem Whiteboard (M wählt den Marker)', await toolNow() === 'marker', await toolNow());
  await page.keyboard.press('t');
  await page.screenshot({ path: join(shotDir, 'whiteboard-vollbild-ebenen.png') });

  // Vollbild beenden: Die Ebenen ziehen zurück ans Ende der Seite
  await page.keyboard.press('f');
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.waitForTimeout(100);
  check('Nach dem Vollbild liegen die Ebenen wieder am Ende der Seite', await homes() === 'body body body', await homes());

  // Aus dem Vollbild heraus über die Schnellsuche woandershin
  await page.keyboard.press('f');
  await page.waitForFunction(() => !!document.fullscreenElement);
  await page.keyboard.press('Control+k');
  await page.waitForSelector('.palette');
  await page.keyboard.type('Parler de son stage');
  await page.waitForTimeout(150);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => BAO.app.currentRoute().path !== 'whiteboard');
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.waitForTimeout(150);
  check('Ein Treffer führt aus dem Vollbild heraus – die Ebenen gehen nicht mit der Fläche verloren',
    await homes() === 'body body body', await homes());
  await page.evaluate(() => { window.__closeToast = BAO.toast.show('Probe danach', { timeout: 0 }); });
  check('Kurzmeldungen erscheinen danach wie gewohnt', await seen('.toast') === 'sichtbar', await seen('.toast'));
  await page.evaluate(() => window.__closeToast());

  // Leinwand der Projektion im Vollbild: Dialoge ja, Kurzmeldungen nein
  await page.evaluate(() => {
    BAO.app.go('projektion');
    BAO.session.start(BAO.store.getState().banks[0].id, {});
  });
  await page.waitForTimeout(250);
  await page.keyboard.press('f');
  await page.waitForFunction(() => !!document.fullscreenElement);
  check('Die Projektion steht im Vollbild', (await fullName()).split(' ')[0] === 'stage-overlay', await fullName());
  await page.keyboard.press('Control+l');
  await page.waitForSelector('.modal');
  await page.waitForTimeout(150);
  check('Die Live-Hilfe ist auch über der Leinwand zu sehen', await seen('.modal') === 'sichtbar', await seen('.modal'));
  check('… und nimmt die Tastatur an', (await focusTag()).startsWith('INPUT'), await focusTag());
  check('Kurzmeldungen bleiben von der Leinwand fern', (await homes()).split(' ')[2] === 'body', await homes());
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  check('Esc schließt zuerst nur den Dialog',
    await dialogTitle(page) === '' && await page.evaluate(() => BAO.output.isOverlayOpen()));
  await page.keyboard.press('Control+l');
  await page.waitForSelector('.modal');
  await page.evaluate(() => BAO.output.closeOverlay());
  await page.waitForTimeout(200);
  check('Schließt die Leinwand, bleibt ein offener Dialog in der App',
    await seen('.modal') === 'sichtbar' && (await homes()).split(' ')[1] === 'body', await seen('.modal') + ' / ' + await homes());
  await page.keyboard.press('Escape');

  check('keine Fehler im Vollbild', errors.length === 0, errors.slice(0, 3).join(' | '));
  await context.close();
}

/* --- 14i. Drei kleine Fehler ----------------------------------------------------- */
async function checkSmallFixes(browser) {
  section('14i. Sehr langer Strich, verstümmelte Adresse, Automatik nach der Uhr');
  const { context, page, errors, watch } = await openOwnApp(browser);

  // Sehr langer Strich: Nach 6.000 Stellen setzt unbemerkt ein zweiter an.
  await page.evaluate(() => { BAO.app.setContext('sub_fr', 'grp_fr9b'); BAO.app.go('whiteboard/wbd_fr_notes'); });
  await page.waitForSelector('.wb-ink');
  await page.waitForTimeout(250);
  const before = await page.evaluate(() => BAO.views.whiteboard.controller().strokeCount());
  const drawn = await page.evaluate(() => {
    const canvas = document.querySelector('.wb-ink');
    const box = canvas.getBoundingClientRect();
    const fire = (kind, x, y, more) => canvas.dispatchEvent(new PointerEvent(kind, Object.assign({
      pointerType: 'mouse', pointerId: 1, isPrimary: true, bubbles: true, cancelable: true,
      clientX: x, clientY: y, pressure: 0.5, buttons: 1, button: 0
    }, more || {})));
    const left = box.left + 80;
    const span = box.width - 160;
    const steps = 6400;
    let x = left;
    let y = box.top + 80;
    fire('pointerdown', x, y);
    for (let i = 1; i <= steps; i++) {
      // Schlangenlinie: Zeile für Zeile hin und her, immer 3 Pixel weiter
      const way = i * 3;
      const row = Math.floor(way / span);
      const within = way % span;
      x = left + (row % 2 ? span - within : within);
      y = box.top + 80 + row * 14;
      fire('pointermove', x, y);
    }
    fire('pointerup', x, y, { buttons: 0, pressure: 0 });
    return { steps: steps, x: x, y: y };
  });
  await page.waitForTimeout(300);
  const long = await page.evaluate((count) => {
    const strokes = BAO.select.whiteboard(BAO.store.getState(), 'wbd_fr_notes').strokes.slice(count);
    return strokes.map((s) => ({ n: s.points.length / 3, first: s.points.slice(0, 3), last: s.points.slice(-3), tool: s.tool, nib: s.nib || '' }));
  }, before);
  check('Aus einem endlosen Strich werden zwei', long.length === 2, JSON.stringify(long.map((s) => s.n)));
  check('Der erste fasst genau 6.000 Stellen', long[0] && long[0].n === 6000, long[0] ? String(long[0].n) : '');
  check('Der zweite setzt genau am Ende des ersten an – in derselben Art',
    long[1] && long[0].last[0] === long[1].first[0] && long[0].last[1] === long[1].first[1]
      && long[0].last[2] === long[1].first[2] && long[1].tool === long[0].tool && long[1].nib === long[0].nib,
    JSON.stringify(long.map((s) => [s.first, s.last])));
  check('Die Tinte folgt dem Stift bis zum Schluss: Keine Stelle geht verloren',
    long.length === 2 && long[0].n + long[1].n === drawn.steps + 2, long.map((s) => s.n).join(' + ') + ' von ' + (drawn.steps + 1));
  await page.screenshot({ path: join(shotDir, 'whiteboard-langer-strich.png') });
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(150);
  check('Zweimal „Rückgängig“ nimmt beide Teile zurück',
    await page.evaluate(() => BAO.views.whiteboard.controller().strokeCount()) === before);

  // Verstümmelte Adresse
  for (const hash of ['#/wortbank/100%', '#/%E0%A4%A', '#/%']) {
    const broken = watch(await context.newPage());
    await broken.goto(appUrl + hash);
    await appReady(broken);
    await broken.waitForTimeout(200);
    const state = await broken.evaluate(() => ({
      failed: (document.querySelector('.empty__title') || {}).textContent === 'Die App konnte nicht starten',
      filled: document.querySelector('#view').children.length > 0 && document.querySelector('#rail').children.length > 0,
      path: BAO.app.currentRoute().path
    }));
    check('Start mit der Adresse „' + hash + '“: Die App läuft', !state.failed && state.filled, JSON.stringify(state));
    await broken.evaluate(() => { window.location.hash = '#/tafeln/%zz'; });
    await broken.waitForTimeout(150);
    check('… und auch ein späterer Sprung auf eine verstümmelte Adresse hält sie nicht auf',
      await broken.evaluate(() => BAO.app.currentRoute().path) === 'tafeln');
    await broken.close();
  }

  // Automatik: Die Restzeit folgt der Uhr, nicht der Zahl der Takte.
  await page.evaluate(() => {
    BAO.app.go('projektion');
    const state = BAO.store.getState();
    const bank = state.banks.filter((b) => b.title === 'Parler de son stage')[0] || state.banks[0];
    BAO.session.start(bank.id, {});
  });
  await page.waitForTimeout(250);
  const auto = await page.evaluate(async () => {
    const out = { total: BAO.session.totalSlides(), started: BAO.session.play(), seconds: BAO.session.getState().auto.seconds };
    await new Promise((resolve) => setTimeout(resolve, 700));
    out.early = BAO.session.getState().index;
    out.remainingEarly = BAO.session.getState().auto.remaining;
    // Das Fenster lag im Hintergrund und bekam keine Takte: Die Uhr ist trotzdem weitergelaufen.
    const realNow = Date.now;
    Date.now = () => realNow.call(Date) + (out.seconds - 1) * 1000;
    await new Promise((resolve) => setTimeout(resolve, 900));
    out.late = BAO.session.getState().index;
    out.remainingLate = BAO.session.getState().auto.remaining;
    Date.now = realNow;
    BAO.session.pause();
    return out;
  });
  check('Die Automatik läuft und zählt herunter',
    auto.started && auto.total > 1 && auto.early === 0 && auto.remainingEarly < auto.seconds && auto.remainingEarly > auto.seconds - 2,
    JSON.stringify(auto));
  check('Ist die eingestellte Zeit auf der Uhr um, wechselt die Seite – auch wenn Takte ausgefallen sind',
    auto.late === 1, JSON.stringify(auto));
  check('Danach beginnt die Restzeit von vorn', auto.remainingLate > auto.seconds - 2, String(auto.remainingLate));

  check('keine Fehler bei den drei Korrekturen', errors.length === 0, errors.slice(0, 3).join(' | '));
  await context.close();
}

/* --- 14j. Genusfarben je Sprache -------------------------------------------------- */
async function checkGenderByLanguage(browser) {
  section('14j. Genusfarben je Sprache');
  const { context, page, errors } = await openOwnApp(browser);

  // Die Regeln selbst – ohne Oberfläche
  const rules = await page.evaluate(() => {
    const genders = (article, gram, lang, term) =>
      BAO.lang.articleGenders(String(article).split(/[\s/]+/).filter(Boolean), gram, lang, term).join(',');
    return {
      guess: ['Französisch', 'Franz. bilingual', 'Spanisch', 'Italienisch', 'DaZ', 'Englisch', 'Sport'].map((name) => BAO.lang.guess(name)).join(' '),
      seed: BAO.store.getState().subjects.map((s) => BAO.lang.ofSubject(s)).join(' '),
      frLe: genders('le', '', 'fr'), itLe: genders('le', '', 'it', 'ragazze'),
      frBoth: genders('le / la', 'm./f.', 'fr'), frElided: genders('l’', 'f.', 'fr'), frElidedBoth: genders('l’', 'm./f.', 'fr'),
      frPlural: genders('les', 'm. pl.', 'fr'), frPluralBare: genders('les', '', 'fr'),
      esAguaHint: genders('el', 'f.', 'es', 'agua'), esAgua: genders('el', '', 'es', 'agua'), esLibro: genders('el', '', 'es', 'libro'),
      esLas: genders('las', '', 'es', 'casas'), esLos: genders('los', '', 'es', 'libros'),
      itUn: genders('un’', '', 'it', 'amica'), itGli: genders('gli', '', 'it', 'amici'),
      deDie: genders('die', '', 'de', 'Bewerbung'), dePlural: genders('die', 'Pl.', 'de', 'Eltern'), deDas: genders('das', '', 'de'),
      enNoun: genders('the', 'n.', 'en'), nl: genders('de', '', 'nl') + '|' + genders('het', '', 'nl'),
      unknown: genders('der', '', '') + '|' + genders('le', '', ''),
      inArticle: BAO.ui.genderOf({ article: 'l’ (m.)', term: 'hôtel', lang: 'fr' })
    };
  });
  check('Die Sprache ergibt sich aus dem Namen des Fachs', rules.guess === 'fr fr es it de en ' && rules.seed === 'fr en', rules.guess + ' / ' + rules.seed);
  check('„le“ ist französisch maskulin, italienisch feminin', rules.frLe === 'm' && rules.itLe === 'f', rules.frLe + ' ' + rules.itLe);
  check('„le / la“ behält beide Farben – auch mit dem Hinweis „m./f.“', rules.frBoth === 'm,f', rules.frBoth);
  check('„l’“ richtet sich nach dem Formhinweis; nennt er beide Genera, bleibt es grau',
    rules.frElided === 'f' && rules.frElidedBoth === '', rules.frElided + ' ' + rules.frElidedBoth);
  check('„les“ bekommt nur mit Hinweis eine Farbe', rules.frPlural === 'm' && rules.frPluralBare === '', rules.frPlural + ' ' + rules.frPluralBare);
  check('Der Formhinweis geht dem Artikel vor: „el agua“ (f.) ist feminin', rules.esAguaHint === 'f', rules.esAguaHint);
  check('… und auch ohne Hinweis, weil „agua“ als Femininum mit „el“ bekannt ist', rules.esAgua === 'f' && rules.esLibro === 'm', rules.esAgua + ' ' + rules.esLibro);
  check('Spanische Pluralartikel zeigen ihr Genus (las, los)', rules.esLas === 'f' && rules.esLos === 'm', rules.esLas + ' ' + rules.esLos);
  check('Italienisch: „un’“ ist feminin, „gli“ maskulin', rules.itUn === 'f' && rules.itGli === 'm', rules.itUn + ' ' + rules.itGli);
  check('Deutsch: der/die/das – aber „die Eltern“ (Pl.) bleibt ohne Farbe',
    rules.deDie === 'f' && rules.deDas === 'n' && rules.dePlural === '', rules.deDie + ' ' + rules.deDas + ' „' + rules.dePlural + '“');
  check('Englisch bleibt ohne Farbe, auch wenn „n.“ (noun) dasteht', rules.enNoun === '', rules.enNoun);
  check('Niederländisch: „het“ ist neutrum, „de“ bleibt offen', rules.nl === '|n', rules.nl);
  check('Ohne bekannte Sprache gilt die bisherige gemeinsame Tabelle', rules.unknown === 'm|m', rules.unknown);
  check('Ein Hinweis direkt hinter dem Artikel zählt: „l’ (m.)“', rules.inArticle === 'm', rules.inArticle);

  // Ein neues Fach: Die Sprache wird beim Tippen erkannt.
  await page.evaluate(() => {
    if (BAO.store.getState().settings.simpleMode) BAO.store.commit('Vollständige Ansicht', (draft) => { draft.settings.simpleMode = false; });
    BAO.app.go('verwaltung');
  });
  await page.waitForTimeout(250);
  await page.click('button:has-text("Neues Fach")');
  await page.waitForSelector('.modal');
  const autoBefore = await page.evaluate(() => document.querySelector('.modal select').options[0].textContent);
  await page.fill('.modal input >> nth=0', 'Spanisch');
  const autoAfter = await page.evaluate(() => document.querySelector('.modal select').options[0].textContent);
  check('Der Dialog zeigt, welche Sprache er aus dem Namen erkennt',
    autoBefore.includes('nicht erkannt') && autoAfter.includes('(Spanisch)'), autoBefore + ' → ' + autoAfter);
  await page.click('.modal button:text-is("Anlegen")');
  await page.waitForTimeout(250);
  const spanish = await page.evaluate(() => {
    const subject = BAO.store.getState().subjects.filter((s) => s.name === 'Spanisch')[0];
    return subject ? { id: subject.id, lang: subject.lang, resolved: BAO.lang.ofSubject(subject) } : null;
  });
  check('Das Fach ist angelegt; ohne eigene Wahl gilt die erkannte Sprache',
    !!spanish && spanish.lang === '' && spanish.resolved === 'es', JSON.stringify(spanish));

  // Einträge in drei Sprachen – und wie sie in der Liste aussehen
  const ids = await page.evaluate((spanishId) => {
    const out = {};
    BAO.store.commit('Test: Sprachen', (draft) => {
      const add = (key, subjectName, lang) => {
        const subject = BAO.schema.makeSubject({ name: subjectName, short: subjectName.slice(0, 2).toUpperCase(), lang: lang || '' });
        draft.subjects.push(subject);
        return subject.id;
      };
      out.it = add('it', 'Italienisch');
      out.de = add('de', 'Deutsch als Zweitsprache');
      out.es = spanishId;
      const group = (subjectId, name) => {
        const g = BAO.schema.makeGroup({ subjectId: subjectId, name: name, grade: 8 });
        draft.groups.push(g);
        return g.id;
      };
      out.esGroup = group(out.es, '8s');
      out.itGroup = group(out.it, '8i');
      out.deGroup = group(out.de, '8d');
      const lex = (subjectId, groupId, article, term, gram) =>
        draft.lexemes.push(BAO.schema.makeLexeme({ subjectId: subjectId, groupId: groupId, article: article, term: term, gram: gram || '' }));
      lex(out.es, out.esGroup, 'el', 'agua', 'f.');
      lex(out.es, out.esGroup, 'el', 'libro');
      lex(out.es, out.esGroup, 'las', 'casas');
      lex(out.it, out.itGroup, 'le', 'ragazze');
      lex(out.it, out.itGroup, 'il', 'ragazzo');
      lex(out.de, out.deGroup, 'die', 'Eltern', 'Pl.');
      lex(out.de, out.deGroup, 'das', 'Praktikum');
    });
    return out;
  }, spanish.id);

  const listed = async (subjectId, groupId) => {
    await page.evaluate(([s, g]) => { BAO.app.setContext(s, g); BAO.app.go('wortschatz'); }, [subjectId, groupId]);
    await page.waitForTimeout(300);
    return page.evaluate(() => {
      const out = {};
      document.querySelectorAll('.lex__term').forEach((node) => {
        const part = node.querySelector('.art__part');
        if (!part) return;
        const [r, g, b] = getComputedStyle(part).color.match(/\d+/g).map(Number);
        const tone = g > r + 20 && g > b + 20 ? 'grün' : (b > r + 40 ? 'blau' : (r > b + 40 ? 'rot' : 'grau'));
        out[node.textContent.trim().replace(/\s+/g, ' ')] = (part.dataset.gender || '-') + ' ' + tone;
      });
      return out;
    });
  };
  const es = await listed(ids.es, ids.esGroup);
  const esKeys = Object.keys(es);
  const find = (map, word) => map[Object.keys(map).filter((key) => key.includes(word))[0]] || 'fehlt';
  check('Spanisch in der Liste: „el agua“ rot, „el libro“ blau, „las casas“ rot',
    find(es, 'agua') === 'f rot' && find(es, 'libro') === 'm blau' && find(es, 'casas') === 'f rot', JSON.stringify(es) + ' ' + esKeys.length);
  const it = await listed(ids.it, ids.itGroup);
  check('Italienisch in der Liste: „le ragazze“ rot, „il ragazzo“ blau',
    find(it, 'ragazze') === 'f rot' && find(it, 'ragazzo') === 'm blau', JSON.stringify(it));
  const de = await listed(ids.de, ids.deGroup);
  check('Deutsch in der Liste: „die Eltern“ (Pl.) grau, „das Praktikum“ grün',
    find(de, 'Eltern') === '- grau' && find(de, 'Praktikum') === 'n grün', JSON.stringify(de));
  await page.screenshot({ path: join(shotDir, 'genus-deutsch.png') });

  // Die Sprache lässt sich am Fach ausdrücklich wählen.
  await page.evaluate(() => BAO.app.go('verwaltung'));
  await page.waitForTimeout(250);
  await page.evaluate(() => {
    const heads = Array.from(document.querySelectorAll('.tree__subjectHead'));
    const head = heads.filter((node) => node.querySelector('h2').textContent === 'Italienisch')[0];
    head.querySelector('button[title="Fach bearbeiten"]').click();
  });
  await page.waitForSelector('.modal');
  check('Beim Bearbeiten steht die Auswahl auf „Automatisch“ und nennt die erkannte Sprache',
    await page.evaluate(() => { const s = document.querySelector('.modal select'); return s.value === '' && s.options[0].textContent.includes('(Italienisch)'); }));
  await page.selectOption('.modal select', 'fr');
  await page.click('.modal button:text-is("Übernehmen")');
  await page.waitForTimeout(250);
  const forced = await listed(ids.it, ids.itGroup);
  check('Mit gewählter Sprache „Französisch“ gilt deren Tabelle: „le“ wird blau', find(forced, 'ragazze') === 'm blau', JSON.stringify(forced));
  await page.evaluate((id) => BAO.store.commit('Test: andere Sprache', (draft) => { BAO.select.subject(draft, id).lang = BAO.lang.OTHER; }), ids.it);
  const other = await listed(ids.it, ids.itGroup);
  check('„Andere Sprache“: Artikel bleiben ohne Farbe, solange kein Formhinweis da ist', find(other, 'ragazze') === '- grau', JSON.stringify(other));

  // Die Wahl übersteht Speichern und Neustart.
  await page.evaluate(() => BAO.store.flush());
  await restartApp(page);
  check('Die gewählte Sprache bleibt nach dem Neustart erhalten',
    await page.evaluate((id) => BAO.select.subject(BAO.store.getState(), id).lang, ids.it) === 'und');

  // Auf der Tafel gelten dieselben Farben.
  const onBoard = await page.evaluate(async ([subjectId, groupId]) => {
    BAO.app.setContext(subjectId, groupId);
    let boardId = '';
    BAO.store.commit('Test: Tafel', (draft) => {
      const board = BAO.schema.makeBoard({ subjectId: subjectId, groupId: groupId, title: 'Agua' });
      draft.lexemes.filter((l) => l.groupId === groupId).forEach((l, i) => {
        board.items.push({ id: 'bit_' + i, kind: 'lex', refId: l.id, x: 0.2 + i * 0.25, y: 0.4, scale: 1 });
      });
      draft.boards.push(board);
      boardId = board.id;
    });
    BAO.app.go('tafel/' + boardId);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const out = {};
    document.querySelectorAll('.stage-frame .bcard__text').forEach((node) => {
      const part = node.querySelector('.art__part');
      out[node.textContent.trim()] = part ? (part.dataset.gender || '-') : 'ohne Artikel';
    });
    return out;
  }, [ids.es, ids.esGroup]);
  check('Auf der Tafel: „el agua“ feminin, „el libro“ maskulin',
    find(onBoard, 'agua') === 'f' && find(onBoard, 'libro') === 'm', JSON.stringify(onBoard));

  check('keine Fehler bei den Genusfarben', errors.length === 0, errors.slice(0, 3).join(' | '));
  await context.close();
}

/* --- 14k. CSV-Import ------------------------------------------------------------ */
async function checkCsvImport(browser) {
  section('14k. CSV-Import: Überschriften, Trennzeichen und Dubletten');
  const { context, page, errors } = await openOwnApp(browser);

  const logic = await page.evaluate(() => {
    const C = BAO.csv;
    const fr = { lang: 'fr', subjectName: 'Französisch' };
    const map = (line, ctx) => {
      const m = C.guessMapping(line.split(';'), ctx);
      return Object.keys(m).sort().map((key) => key + '=' + m[key]).join(' ');
    };
    const existing = [BAO.schema.makeLexeme({ article: 'le', term: 'stage' }), BAO.schema.makeLexeme({ article: 'la', term: 'tour' }),
      BAO.schema.makeLexeme({ term: 'ou' })];
    const rows = [['le stage'], ['stage'], ['le tour'], ['la tour'], ['où'], ['Stage'], ['neu'], ['neu'], ['']];
    const all = C.toLexemes(rows, { term: 0 }, { subjectId: 's', groupId: 'g' }, existing);
    const skip = C.toLexemes(rows, { term: 0 }, { subjectId: 's', groupId: 'g' }, existing, { skipDuplicates: true });
    return {
      languages: map('Französisch;Deutsch', fr),
      languagesHeader: C.looksLikeHeader(['Französisch', 'Deutsch'], fr),
      field: map('Wortfeld;Wort;Deutsch', fr),
      kind: map('Wortart;Wort;Deutsch', fr),
      kindOnly: map('Wortart;Lemma;Bedeutung', fr),
      bridge: map('Zielwort;Deutsch;Englisch', fr),
      german: map('Deutsch;Türkisch', { lang: 'de', subjectName: 'DaZ' }),
      english: map('English;German', { lang: 'en', subjectName: 'Englisch' }),
      abbreviated: map('Wort (frz.);Bedeutung (dt.);Beispielsatz 1', fr),
      classic: map('Zielwort;Artikel;Deutsch;Wortverbindung;Thema;Status', fr),
      noHeader: [['le thème', 'das Thema'], ['Deutschland', 'l’Allemagne'], ['le français', 'Französisch']]
        .map((row) => C.looksLikeHeader(row, fr)).join(' '),
      tabs: C.detectDelimiter('le stage, les stages\tdas Praktikum, die Praktika\nla réunion\tdie Besprechung\nl’entreprise, f.\tdas Unternehmen\n'),
      semicolon: C.detectDelimiter('Zielwort;Deutsch\nle stage;das Praktikum, die Praktika\n'),
      comma: C.detectDelimiter('a,b,c\n1,2,3\n'),
      quoted: C.detectDelimiter('"le stage; les stages",das Praktikum\n"la réunion; les réunions",die Besprechung\n'),
      single: C.detectDelimiter('nur ein Wort\nnoch eins\n'),
      tabRows: C.parse('le stage, les stages\tdas Praktikum\nla réunion\tdie Besprechung\n').rows,
      all: [all.entries.length, all.duplicates.length, all.skipped].join('/'),
      skip: skip.entries.map((entry) => entry.term).join('|') + ' ' + skip.duplicates.length + '/' + skip.skipped
    };
  });
  check('„Französisch;Deutsch“ gilt als Überschrift: Zielwort und Deutsch',
    logic.languages === 'term=0 translation=1' && logic.languagesHeader === true, logic.languages);
  check('„Wortfeld;Wort;Deutsch“: „Wort“ ist das Zielwort, „Wortfeld“ nur das Thema', logic.field === 'term=1 topics=0 translation=2', logic.field);
  check('„Wortart;Wort;Deutsch“: „Wortart“ wird nicht zum Zielwort', logic.kind === 'term=1 translation=2', logic.kind);
  check('… auch dann nicht, wenn sonst keine Spalte als Zielwort erkannt wird', logic.kindOnly === 'term=1 translation=2', logic.kindOnly);
  check('Eine weitere Sprachspalte verdrängt das Zielwort nicht', logic.bridge === 'term=0 translation=1', logic.bridge);
  check('In einem Deutsch-Fach ist „Deutsch“ das Zielwort', logic.german === 'term=0 translation=1', logic.german);
  check('Englische Überschriften und Abkürzungen („frz.“, „dt.“) werden verstanden',
    logic.english === 'term=0 translation=1' && logic.abbreviated === 'example=2 term=0 translation=1', logic.english + ' / ' + logic.abbreviated);
  check('Die gewohnten Spaltennamen gelten weiter',
    logic.classic === 'article=1 collocation=3 status=5 term=0 topics=4 translation=2', logic.classic);
  check('Gewöhnliche Einträge in der ersten Zeile gelten nicht als Überschrift', logic.noHeader === 'false false false', logic.noHeader);
  check('Tabulatoren gewinnen gegen Kommas im Text',
    logic.tabs === '\t' && logic.tabRows.length === 2 && logic.tabRows[0][0] === 'le stage, les stages' && logic.tabRows[0][1] === 'das Praktikum',
    JSON.stringify(logic.tabRows));
  check('Semikolon, Komma und Anführungszeichen werden richtig gelesen',
    logic.semicolon === ';' && logic.comma === ',' && logic.quoted === ',' && logic.single === ';',
    [logic.semicolon, logic.comma, logic.quoted, logic.single].join(' '));
  check('Dubletten werden erkannt: gleiche Schreibweise, auch ohne Artikel und innerhalb der Datei', logic.all === '8/4/1', logic.all);
  check('„le tour“ ist nicht „la tour“, „où“ nicht „ou“, „Stage“ nicht „stage“ – übersprungen wird nur, was wirklich gleich ist',
    logic.skip === 'le tour|où|Stage|neu 4/1', logic.skip);

  // Der Dialog
  await page.evaluate(() => { BAO.app.setContext('sub_fr', 'grp_fr9b'); BAO.app.go('daten'); });
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => BAO.select.lexemesOfGroup(BAO.store.getState(), 'grp_fr9b').length);
  const drop = (text) => page.evaluate((content) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([content], 'liste.csv', { type: 'text/csv' }));
    document.querySelector('#view').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, text);
  const dialog = () => page.evaluate(() => {
    const modal = document.querySelector('.modal');
    const boxes = modal.querySelectorAll('.toggle-row input');
    const selects = modal.querySelectorAll('select');
    return {
      delimiter: selects[0].value,
      delimiterLabel: selects[0].selectedOptions[0].textContent,
      header: boxes[0].checked,
      duplicatesShown: !boxes[1].closest('.toggle-row').hidden,
      duplicates: boxes[1].checked,
      duplicateLabel: boxes[1].closest('.toggle-row').textContent,
      summary: modal.querySelector('.note[role="status"]').textContent,
      preview: Array.from(modal.querySelectorAll('table.mini tbody tr')).map((row) => row.textContent),
      columns: Array.from(modal.querySelectorAll('table.mini thead th')).map((cell) => cell.textContent).join('|')
    };
  });

  await drop('Französisch;Deutsch\nle stage;das Praktikum\nla candidature spontanée;die Initiativbewerbung\nle tuteur;der Betreuer\nle tuteur;der Tutor\n;leer\n');
  await page.waitForSelector('.modal');
  await page.waitForTimeout(150);
  let state = await dialog();
  check('Der Dialog erkennt Semikolon und Überschrift',
    state.delimiter === ';' && state.delimiterLabel.includes('erkannt') && state.header === true, JSON.stringify(state));
  check('Die Überschrift steht nicht in der Vorschau', state.columns === 'Zielwort|Deutsch' && !state.preview.some((row) => row.includes('Französisch')),
    state.columns + ' ' + JSON.stringify(state.preview));
  check('Vor dem Import steht da, was geschieht: 2 neu, 2 Dubletten, 1 ohne Zielwort',
    state.summary.startsWith('5 Zeilen · 2 werden importiert · 2 gibt es') && state.summary.endsWith('1 ohne Zielwort'), state.summary);
  check('Dubletten werden übersprungen – das lässt sich abwählen',
    state.duplicatesShown && state.duplicates && state.duplicateLabel.includes('(2)'), state.duplicateLabel);
  await page.screenshot({ path: join(shotDir, 'csv-import.png') });

  await page.uncheck('.modal .toggle-row input >> nth=1');
  state = await dialog();
  check('Ohne den Haken kommen auch die Dubletten mit', state.summary.includes('4 werden importiert'), state.summary);
  await page.check('.modal .toggle-row input >> nth=1');

  await page.uncheck('.modal .toggle-row input >> nth=0');
  state = await dialog();
  check('„Erste Zeile ist Überschrift“ abgewählt: Die Zeile zählt als Eintrag',
    state.summary.startsWith('6 Zeilen') && state.preview[0].includes('Französisch') && state.columns === 'Zielwort|Deutsch', state.summary);
  await page.check('.modal .toggle-row input >> nth=0');

  await page.selectOption('.modal select >> nth=0', ',');
  state = await dialog();
  check('Ein anderes Trennzeichen liest die Datei neu: mit dem Komma bleibt eine einzige Spalte',
    state.columns === 'Zielwort' && state.header === false && state.preview[1] === 'le stage;das Praktikum', JSON.stringify(state.preview));
  await page.selectOption('.modal select >> nth=0', ';');
  state = await dialog();
  check('Zurück beim Semikolon stimmt alles wieder', state.header && state.summary.includes('2 werden importiert'), state.summary);

  await page.click('.modal button:text-is("Einträge importieren")');
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => {
    const list = BAO.select.lexemesOfGroup(BAO.store.getState(), 'grp_fr9b');
    return {
      count: list.length,
      stage: list.filter((l) => BAO.ui.termLabel(l) === 'le stage').length,
      tuteur: list.filter((l) => l.term === 'le tuteur').map((l) => l.translation).join('|'),
      header: list.some((l) => l.term === 'Französisch'),
      toast: Array.from(document.querySelectorAll('.toast__text')).map((node) => node.textContent).join(' ')
    };
  });
  check('Importiert sind genau die zwei neuen Einträge', after.count === before + 2 && after.stage === 1 && after.tuteur === 'der Betreuer' && !after.header,
    JSON.stringify(after));
  check('Die Meldung nennt die übersprungenen Dubletten', after.toast.includes('2 Einträge importiert') && after.toast.includes('2 Dubletten übersprungen'), after.toast);

  // Tabulatoren mit Kommas, ohne Überschrift
  await drop('le métier, les métiers\tder Beruf\nla formation\tdie Ausbildung, die Schulung\n');
  await page.waitForSelector('.modal');
  await page.waitForTimeout(150);
  state = await dialog();
  check('Eine Liste mit Tabulatoren und Kommas: Tabulator erkannt, keine Überschrift, zwei Spalten',
    state.delimiter === '\t' && state.header === false && state.columns === 'Zielwort|Deutsch'
      && state.preview[0] === 'le métier, les métiersder Beruf', JSON.stringify(state));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);

  // Alles schon vorhanden
  await drop('Zielwort;Deutsch\nle stage;das Praktikum\n');
  await page.waitForSelector('.modal');
  await page.waitForTimeout(150);
  await page.click('.modal button:text-is("Einträge importieren")');
  await page.waitForTimeout(200);
  check('Gibt es alle Zeilen schon, bleibt der Dialog offen und sagt es',
    await dialogTitle(page) === 'CSV-Datei einlesen'
      && (await page.evaluate(() => Array.from(document.querySelectorAll('.toast__text')).map((node) => node.textContent).join(' '))).includes('gibt es in dieser Lerngruppe schon'));
  await page.keyboard.press('Escape');

  check('keine Fehler beim CSV-Import', errors.length === 0, errors.slice(0, 3).join(' | '));
  await context.close();
}

/* ==========================================================================
   14l. Beschriftungen, Kontrast, schmale Bildschirme, Bedienung mit dem Finger
   ========================================================================== */

/** Läuft im Browser: alle Texte der Seite, deren Kontrast zum Grund unter dem Mindestwert liegt. */
function lowContrastTexts(rootSelector) {
  const parse = (value) => {
    let m = /^rgba?\(([^)]+)\)$/.exec(value);
    if (m) {
      const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    }
    m = /^color\(srgb ([^)]+)\)$/.exec(value);
    if (m) {
      const p = m[1].split(/[\s/]+/).filter(Boolean).map(Number);
      return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p.length > 3 ? p[3] : 1 };
    }
    return { r: 0, g: 0, b: 0, a: 0 };
  };
  const over = (top, base) => ({
    r: top.r * top.a + base.r * (1 - top.a), g: top.g * top.a + base.g * (1 - top.a),
    b: top.b * top.a + base.b * (1 - top.a), a: 1
  });
  const backgroundOf = (el) => {
    const layers = [];
    for (let node = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.backgroundImage !== 'none') return null;          // Verläufe lassen sich so nicht beurteilen
      const color = parse(style.backgroundColor);
      if (color.a > 0) layers.push(color);
      if (color.a >= 1) break;
    }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
    return base;
  };
  const channel = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const luminance = (c) => 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
  const ratio = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const dimmed = (el) => {
    for (let node = el; node; node = node.parentElement) {
      if (Number(getComputedStyle(node).opacity) < 1 || node.disabled || node.getAttribute('aria-disabled') === 'true') return true;
    }
    return false;
  };

  const low = [];
  let lowest = 99;
  document.querySelectorAll(rootSelector + ' *').forEach((el) => {
    const own = Array.prototype.some.call(el.childNodes, (n) => n.nodeType === 3 && n.textContent.trim());
    if (!own) return;
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (!box.width || !box.height || style.visibility === 'hidden' || dimmed(el)) return;
    if (el.closest('.visually-hidden, .skip-link, option')) return;
    const background = backgroundOf(el);
    if (!background) return;
    const size = parseFloat(style.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    const value = ratio(over(parse(style.color), background), background);
    if (value < lowest) lowest = value;
    if (value < (large ? 3 : 4.5)) {
      low.push((el.className ? '.' + String(el.className).trim().split(/\s+/).join('.') : el.tagName.toLowerCase()) +
        ' „' + el.textContent.trim().slice(0, 18) + '“ ' + value.toFixed(2));
    }
  });
  return { low: low.slice(0, 5), count: low.length, lowest: Math.round(lowest * 100) / 100 };
}

async function checkAccessibility(browser) {
  section('14l. Beschriftungen, Kontrast, schmale Bildschirme, Bedienung mit dem Finger');
  const { context, page, errors } = await openOwnApp(browser);
  const go = async (route) => { await page.evaluate((r) => BAO.app.go(r), route); await page.waitForTimeout(350); };
  await page.evaluate(() => {
    BAO.store.commit('Test: volle Ansicht, helles Thema', (draft) => {
      draft.settings.simpleMode = false;
      draft.settings.theme = 'light';
    }, { undoable: false });
    BAO.app.setContext('sub_fr', 'grp_fr9b');
  });

  // --- Felder tragen ihren Namen -------------------------------------------
  await go('wortschatz');
  await page.click('button:has-text("Neuer Eintrag")');
  await page.waitForSelector('.modal');
  const fields = await page.evaluate(() => {
    const controls = Array.from(document.querySelectorAll('.modal input:not([type="hidden"]), .modal select, .modal textarea'));
    const labelOf = (el) => (el.labels && el.labels.length ? el.labels[0].textContent.trim() : '');
    const byLabel = (start) => controls.filter((el) => labelOf(el).indexOf(start) === 0)[0] || {};
    return {
      all: controls.length,
      named: controls.filter(labelOf).length,
      first: labelOf(controls[0]),
      placeholder: controls[0].placeholder,
      termLang: byLabel('Zielwort').lang,
      germanLang: byLabel('Deutsch').lang,
      described: !!document.querySelector('.modal [aria-describedby]') || !document.querySelector('.modal .field .hint')
    };
  });
  check('im Eintragsdialog ist jedes Feld mit seiner Beschriftung verknüpft',
    fields.all >= 15 && fields.named === fields.all, JSON.stringify(fields));
  check('das erste Feld heißt „Zielwort oder Ausdruck“ – nicht wie sein Beispieltext',
    fields.first === 'Zielwort oder Ausdruck' && fields.placeholder !== fields.first, JSON.stringify(fields));
  check('das Zielwort trägt die Sprache des Fachs, die Übersetzung Deutsch',
    fields.termLang === 'fr' && fields.germanLang === 'de', JSON.stringify(fields));
  await page.click('.modal label:text-is("Beispielsatz")');
  check('ein Klick auf die Beschriftung setzt die Schreibmarke ins Feld',
    await page.evaluate(() => document.activeElement.tagName === 'INPUT' &&
      document.activeElement.labels[0].textContent === 'Beispielsatz'));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);

  await go('satzanfaenge');
  await page.click('button:has-text("Neuer Satzanfang")');
  await page.waitForSelector('.modal');
  const starterForm = await page.evaluate(() => {
    const button = Array.from(document.querySelectorAll('.modal button')).filter((b) => b.textContent.indexOf('Leerstelle') >= 0)[0];
    const controls = Array.from(document.querySelectorAll('.modal input:not([type="hidden"]), .modal select, .modal textarea'));
    return {
      button: !!button,
      insideLabel: !!(button && button.closest('label')),
      besideLabel: !!(button && button.parentElement.querySelector('label')),
      named: controls.filter((el) => el.labels && el.labels.length).length,
      all: controls.length
    };
  });
  check('„Leerstelle einfügen“ steht neben der Beschriftung, nicht in ihr',
    starterForm.button && !starterForm.insideLabel && starterForm.besideLabel, JSON.stringify(starterForm));
  check('auch im Dialog für Satzanfänge ist jedes Feld verknüpft',
    starterForm.all >= 4 && starterForm.named === starterForm.all, JSON.stringify(starterForm));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);

  await go('verwaltung');
  await page.locator('button[title="Fach bearbeiten"]').first().click();
  await page.waitForSelector('.modal');
  const swatches = await page.evaluate(() => {
    const group = document.querySelector('.modal [role="group"]');
    const buttons = Array.from(document.querySelectorAll('.modal .color-swatch'));
    const pressed = buttons.filter((b) => b.getAttribute('aria-pressed') === 'true')[0];
    return {
      group: group ? document.getElementById(group.getAttribute('aria-labelledby')).textContent : '',
      names: buttons.map((b) => b.getAttribute('aria-label')),
      ring: pressed ? getComputedStyle(pressed).boxShadow !== 'none' : false,
      mark: pressed ? getComputedStyle(pressed, '::after').content : ''
    };
  });
  check('die Farbwahl ist eine benannte Gruppe, jede Farbe hat ihren Namen',
    swatches.group === 'Farbe' && swatches.names.length === 6 && new Set(swatches.names).size === 6 &&
    swatches.names[0] === 'Blau', JSON.stringify(swatches));
  check('die gewählte Farbe ist an Ring und Haken zu erkennen', swatches.ring && swatches.mark.indexOf('✓') >= 0,
    JSON.stringify(swatches));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);

  // --- Aufbau für Vorleseprogramme -------------------------------------------
  const outline = [];
  for (const route of ['start', 'tafeln', 'tafel/brd_fr_stage', 'whiteboards', 'wortschatz', 'satzanfaenge',
    'wortbanken', 'wortbank/bnk_fr_stage', 'projektion', 'verwaltung', 'daten']) {
    await go(route);
    const levels = await page.evaluate(() => Array.from(document.querySelectorAll('.main h1, .main h2, .main h3, .main h4'))
      .filter((heading) => heading.getBoundingClientRect().width > 0 && !heading.closest('.bao-stage'))
      .map((heading) => Number(heading.tagName.charAt(1))));
    const jump = levels.some((level, i) => level - (i ? levels[i - 1] : 0) > 1);
    if (jump || levels[0] !== 1) outline.push(route + ': ' + levels.join(''));
  }
  check('Überschriften beginnen bei Ebene 1 und überspringen keine Ebene', outline.length === 0, outline.join(' · '));

  await go('tafel/brd_fr_stage');
  const board = await page.evaluate(() => {
    const list = document.querySelector('.main dl.kv');
    const card = document.querySelector('.stage-preview .bcard');
    return {
      list: !!list && list.querySelectorAll('dt').length > 3 && list.querySelectorAll('dt').length === list.querySelectorAll('dd').length,
      label: card.getAttribute('aria-label'),
      description: card.getAttribute('aria-description') || '',
      lang: card.querySelector('.bcard__text').lang
    };
  });
  check('die Tastenübersicht der Tafel ist eine Liste aus Begriff und Erklärung', board.list, JSON.stringify(board));
  check('ein Tafelelement heißt, wie es an der Tafel steht; die Bedienung steht in der Beschreibung',
    board.label === null && /Pfeiltasten/.test(board.description), JSON.stringify(board));
  check('der Text eines Tafelelements trägt die Sprache des Fachs', board.lang === 'fr', JSON.stringify(board));

  await go('satzanfaenge');
  const gap = await page.evaluate(() => {
    const node = document.querySelector('.starter__text .gap');
    const text = document.querySelector('.starter__text');
    return node ? { role: node.getAttribute('role'), label: node.getAttribute('aria-label'), lang: text.lang } : null;
  });
  check('eine Leerstelle wird als „Leerstelle“ vorgelesen', !!gap && gap.role === 'img' && gap.label === 'Leerstelle',
    JSON.stringify(gap));

  await go('wortschatz');
  const listLang = await page.evaluate(() => {
    const term = document.querySelector('.lex__term');
    return term ? term.lang : '';
  });
  check('Einträge der Liste tragen die Sprache des Fachs', listLang === 'fr', listLang);
  await page.evaluate(() => { BAO.app.setContext('sub_en', 'grp_en10a'); BAO.app.go('wortschatz'); });
  await page.waitForTimeout(350);
  check('im Englischkurs ist es Englisch',
    (await page.evaluate(() => { const term = document.querySelector('.lex__term'); return term ? term.lang : ''; })) === 'en');
  await page.evaluate(() => { BAO.app.setContext('sub_fr', 'grp_fr9b'); });

  await page.keyboard.press('Control+k');
  await page.waitForSelector('.palette');
  const palette = await page.evaluate(() => {
    const node = document.querySelector('.palette');
    return { role: node.getAttribute('role'), modal: node.getAttribute('aria-modal'), label: node.getAttribute('aria-label') };
  });
  check('die Schnellsuche meldet sich als Dialog mit Namen',
    palette.role === 'dialog' && palette.modal === 'true' && palette.label === 'Schnellsuche', JSON.stringify(palette));
  await page.keyboard.press('Escape');

  // --- Kontrast ----------------------------------------------------------------
  const contrast = [];
  const contrastRoutes = ['start', 'wortschatz', 'satzanfaenge', 'tafel/brd_fr_stage', 'whiteboard/wbd_fr_notes',
    'projektion', 'verwaltung', 'daten'];
  for (const route of contrastRoutes) {
    await go(route);
    const found = await page.evaluate(lowContrastTexts, '.shell');
    if (found.count) contrast.push(route + ': ' + found.low.join(', '));
  }
  check('im hellen Thema erreicht jeder Text der Oberfläche den Mindestkontrast (4,5 : 1)',
    contrast.length === 0, contrast.join(' · '));
  await go('tafel/brd_fr_stage');
  const stageContrast = await page.evaluate(lowContrastTexts, '.stage-preview');
  check('auch Kopf- und Nebentexte der projizierten Fläche erreichen ihn',
    stageContrast.count === 0 && stageContrast.lowest >= 4.5, JSON.stringify(stageContrast));
  await page.evaluate(() => BAO.store.commit('Test: dunkles Thema', (draft) => { draft.settings.theme = 'dark'; }, { undoable: false }));
  const darkOn = await page.evaluate(() => {
    const rgb = getComputedStyle(document.querySelector('.main')).backgroundColor.match(/\d+/g).map(Number);
    return document.documentElement.dataset.theme === 'dark' && rgb[0] + rgb[1] + rgb[2] < 200;
  });
  check('eine geänderte Helligkeit gilt sofort, auch wenn sie nicht über den Knopf kommt', darkOn);
  const dark = [];
  for (const route of contrastRoutes) {
    await go(route);
    const found = await page.evaluate(lowContrastTexts, '.shell');
    if (found.count) dark.push(route + ': ' + found.low.join(', '));
  }
  check('im dunklen Thema ebenso', darkOn && dark.length === 0, dark.join(' · '));
  await page.evaluate(() => { BAO.toast.show('Gespeichert.', { kind: 'ok' }); BAO.toast.show('Fehlgeschlagen.', { kind: 'danger' }); });
  await page.waitForSelector('.toast--danger');
  const toasts = await page.evaluate(lowContrastTexts, '.toast-root');
  check('auch Meldungen in Grün und Rot bleiben im dunklen Thema lesbar', toasts.count === 0 && toasts.lowest >= 4.5,
    JSON.stringify(toasts));
  await page.evaluate(() => BAO.store.commit('Test: helles Thema', (draft) => { draft.settings.theme = 'light'; }, { undoable: false }));

  // --- Schmale Bildschirme -------------------------------------------------------
  const overlap = (a, b) => page.evaluate(([first, second]) => {
    const one = document.querySelector(first), two = document.querySelector(second);
    if (!one || !two) return null;
    const p = one.getBoundingClientRect(), q = two.getBoundingClientRect();
    if (!p.width || !q.width) return false;
    return p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1;
  }, [a, b]);

  await go('whiteboard/wbd_fr_notes');
  const bars = [];
  for (const [width, height] of [[1440, 900], [1024, 768], [820, 1180], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    const state = await page.evaluate(() => {
      const wb = document.querySelector('.wb').getBoundingClientRect();
      const tools = document.querySelector('.wb-tools');
      const last = tools.lastElementChild.getBoundingClientRect();
      const box = tools.getBoundingClientRect();
      return {
        toolsInside: box.right <= wb.right + 1,
        lastReachable: last.right <= box.right + 1 || tools.scrollWidth > tools.clientWidth,
        zoomInside: document.querySelector('.wb-zoom').getBoundingClientRect().left >= wb.left,
        checkbox: document.querySelector('.wb-hint input').getBoundingClientRect().width > 0
      };
    });
    const clash = await overlap('.wb-hint', '.wb-zoom');
    if (clash !== false || !state.toolsInside || !state.lastReachable || !state.zoomInside || !state.checkbox) {
      bars.push(width + ': ' + JSON.stringify({ clash, ...state }));
    }
  }
  check('am Whiteboard liegen Hinweis und Zoom bei keiner Breite übereinander, kein Werkzeug ist abgeschnitten',
    bars.length === 0, bars.join(' · '));

  const header = [];
  for (const width of [1440, 1280, 1180, 1100, 900]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(150);
    const state = await page.evaluate(() => {
      const boxes = Array.from(document.querySelectorAll('.topbar__brand, .topbar__context > *, .topbar__actions'))
        .map((node) => node.getBoundingClientRect()).filter((box) => box.width > 0);
      let clash = false;
      for (let i = 1; i < boxes.length; i++) if (boxes[i].left < boxes[i - 1].right - 1) clash = true;
      const inner = Array.from(document.querySelectorAll('.ctx-select')).some((pill) =>
        pill.querySelector('select').getBoundingClientRect().right > pill.getBoundingClientRect().right + 1);
      return { clash, inner, wide: document.documentElement.scrollWidth > window.innerWidth };
    });
    if (state.clash || state.inner || state.wide) header.push(width + ': ' + JSON.stringify(state));
  }
  check('in der Kopfzeile schiebt sich bei keiner Breite etwas übereinander', header.length === 0, header.join(' · '));

  await page.setViewportSize({ width: 390, height: 844 });
  const phone = [];
  for (const route of ['start', 'tafel/brd_fr_stage', 'verwaltung']) {
    await go(route);
    const cut = await page.evaluate(() => {
      const limit = document.documentElement.clientWidth + 1;
      return Array.from(document.querySelectorAll('.main .card, .main .dash__hero, .main .stage-preview, .main .ctrl-panel, .main .grp'))
        .filter((node) => node.getBoundingClientRect().right > limit).length;
    });
    if (cut) phone.push(route + ': ' + cut);
  }
  check('auf Handybreite ragt keine Karte über den Rand', phone.length === 0, phone.join(' · '));
  await page.setViewportSize({ width: 1400, height: 900 });

  await go('wortbank/bnk_fr_stage');
  const arrows = await page.evaluate(() => Array.from(document.querySelectorAll('.bsection__head .btn--icon'))
    .map((button) => Math.round(button.getBoundingClientRect().width)));
  check('Knöpfe mit nur einem Zeichen behalten ihre Breite', arrows.length >= 3 && Math.min.apply(null, arrows) >= 30,
    arrows.join(' '));

  check('14l: keine Fehler in der Konsole', errors.length === 0, errors.join(' | '));
  await context.close();

  // --- Bedienung mit dem Finger ---------------------------------------------------
  const touch = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true });
  const tablet = await touch.newPage();
  const touchErrors = [];
  tablet.on('pageerror', (error) => touchErrors.push('pageerror: ' + error.message));
  await tablet.goto(appUrl);
  await appReady(tablet);
  await tablet.evaluate(() => {
    BAO.store.commit('Test: volle Ansicht', (draft) => { draft.settings.simpleMode = false; }, { undoable: false });
    BAO.app.setContext('sub_fr', 'grp_fr9b');
    BAO.app.go('wortschatz');
  });
  await tablet.waitForTimeout(350);
  const sizes = await tablet.evaluate(() => {
    const smallest = (selector) => {
      const values = Array.from(document.querySelectorAll(selector)).map((node) => node.getBoundingClientRect())
        .filter((box) => box.width > 0).map((box) => Math.round(Math.min(box.width, box.height)));
      return values.length ? Math.min.apply(null, values) : 0;
    };
    return {
      coarse: matchMedia('(pointer: coarse)').matches,
      buttons: smallest('.view__actions .btn'),
      rowButtons: smallest('.lex__actions .btn'),
      filters: smallest('.filterbar .btn'),
      fields: smallest('.toolbar input[type="search"], .toolbar select'),
      boxes: smallest('.lex input[type="checkbox"]'),
      rail: smallest('.rail__item'),
      wide: document.documentElement.scrollWidth > window.innerWidth
    };
  });
  check('mit dem Finger als Zeigegerät sind Schaltflächen und Felder mindestens 44 px hoch',
    sizes.coarse && sizes.buttons >= 44 && sizes.fields >= 44 && sizes.rail >= 44, JSON.stringify(sizes));
  check('kleine Knöpfe der Zeilen und die Filter messen mindestens 40 px, Kästchen 24 px',
    sizes.rowButtons >= 40 && sizes.filters >= 40 && sizes.boxes >= 24 && !sizes.wide, JSON.stringify(sizes));
  await tablet.evaluate(() => BAO.app.go('whiteboard/wbd_fr_notes'));
  await tablet.waitForTimeout(400);
  const pen = await tablet.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    const tools = box('.wb-tools'), options = box('.wb-options');
    return {
      tool: Math.round(box('.wb-tool').width),
      swatch: Math.round(box('.wb-swatch').width),
      apart: options.left >= tools.right
    };
  });
  check('am Whiteboard wachsen Werkzeuge und Farben mit, die Leisten bleiben nebeneinander',
    pen.tool >= 44 && pen.swatch >= 32 && pen.apart, JSON.stringify(pen));

  // --- Fußzeile bei breiter Schrift ---
  // Wie breit die Fußzeile wird, bestimmt die Schrift des Geräts. Eine große Schrift
  // stellt hier ein Gerät nach, dessen Schrift breiter läuft als die der Testmaschine.
  await tablet.setViewportSize({ width: 768, height: 1024 });
  await tablet.evaluate(() => BAO.app.go('tafeln'));
  await tablet.addStyleTag({ content: '.appfoot { font-size: 19px !important; }' });
  await tablet.waitForTimeout(250);
  const foot = await tablet.evaluate(() => {
    const bar = document.querySelector('.appfoot');
    const limit = bar.getBoundingClientRect().right;
    const part = (selector) => bar.querySelector(selector);
    const cut = (node) => node.scrollWidth > node.clientWidth;
    const state = part('.appfoot__right');
    return {
      over: document.documentElement.scrollWidth - window.innerWidth,
      inside: Array.from(bar.querySelectorAll('*')).every((node) => node.getBoundingClientRect().right <= limit + 1),
      nameCut: cut(part('.appfoot__left')),
      nameWidth: Math.round(part('.appfoot__left').getBoundingClientRect().width),
      stateWidth: Math.round(state.getBoundingClientRect().width),
      backupWidth: Math.round(part('.appfoot__backup').getBoundingClientRect().width),
      text: state.textContent,
      title: state.title
    };
  });
  check('Fußzeile bei breiter Schrift: nichts ragt über den Rand, die Angaben weichen mit Auslassungspunkten',
    foot.over <= 1 && foot.inside && foot.nameCut, JSON.stringify(foot));
  check('zuerst weicht der Programmname; der Speicherstand steht vollständig im Tooltip',
    foot.nameWidth < foot.stateWidth && foot.nameWidth < foot.backupWidth && foot.text.length > 10 && foot.title === foot.text,
    JSON.stringify(foot));
  check('14l: keine Fehler bei Fingerbedienung', touchErrors.length === 0, touchErrors.join(' | '));
  await touch.close();
}

/* ==========================================================================
   14m. Sicherungsdatei von selbst in einen Ordner
   Den Ordnerdialog des Browsers kann ein Test nicht bedienen. Ihn vertritt
   ein Ordner im privaten Dateisystem des Browsers: ein echter Ordnerverweis,
   der sich merken, beschreiben und auflisten lässt. Dieses Dateisystem gibt
   es nur unter einer http-Adresse – deshalb läuft dieser eine Abschnitt über
   den kleinen Server aus tools/serve.mjs.

   Und er läuft in einem richtigen Browserprofil statt im privaten Fenster,
   das die übrigen Abschnitte benutzen: Was sich der Browser über einen
   Neustart merken soll, merkt er sich verlässlich nur dort. Chromium 153
   schließt im privaten Fenster sogar die Seite, sobald ein gemerkter
   Ordnerverweis zurückgelesen wird. Im Unterricht läuft die App ebenfalls in
   einem gewöhnlichen Profil.
   ========================================================================== */
async function checkAutoBackup(browser) {
  section('14m. Sicherungsdatei von selbst in einen Ordner');

  // --- Ohne die Schnittstelle (Firefox, Safari): Es bleibt beim Herunterladen ---
  {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
    await context.addInitScript(() => { delete window.showDirectoryPicker; });
    const page = await context.newPage();
    const downloads = [];
    page.on('download', (download) => downloads.push(download.suggestedFilename()));
    await page.goto(appUrl);
    await appReady(page);
    await page.evaluate(() => BAO.app.go('daten'));
    await page.waitForTimeout(350);
    const block = await page.evaluate(() => {
      const node = document.querySelector('.autobackup');
      return { state: node.dataset.auto, text: node.textContent, buttons: node.querySelectorAll('button').length };
    });
    check('ohne die Schnittstelle sagt die Datenansicht, dass es in Chrome und Edge geht',
      block.state === 'unsupported' && /Chrome und Edge/.test(block.text) && block.buttons === 0, JSON.stringify(block));
    await addTerm(page, 'von Hand gesichert', true);
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(400);
    check('Strg + S lädt dort wie bisher eine Datei herunter',
      downloads.some((name) => /^boite-a-oublis_\d{4}-\d{2}-\d{2}_\d{4}\.json$/.test(name)), downloads.join(', '));
    await context.close();
  }

  const server = createAppServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = 'http://127.0.0.1:' + server.address().port + '/';
  const profileDir = await mkdtemp(join(tmpdir(), 'bao-profil-'));
  const context = await playwright.chromium.launchPersistentContext(profileDir,
    Object.assign({}, LAUNCH, { viewport: { width: 1400, height: 900 }, acceptDownloads: true }));
  await context.addInitScript(() => {
    if (typeof FileSystemHandle === 'undefined') return;      // die leere Seite vor dem ersten Laden
    window.showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle('Sicherungen', { create: true });
    // „Nach dem Neustart des Browsers“: Die Freigabe fehlt, bis sie neu erteilt wird.
    const lost = () => sessionStorage.getItem('test.freigabe') === 'fehlt';
    const query = FileSystemHandle.prototype.queryPermission;
    FileSystemHandle.prototype.queryPermission = function (options) {
      return lost() ? Promise.resolve('prompt') : query.call(this, options);
    };
    FileSystemHandle.prototype.requestPermission = function () {
      sessionStorage.removeItem('test.freigabe');
      return Promise.resolve('granted');
    };
    // „Der Ordner ist weg“ und „der Browser hat die Freigabe eingezogen“
    const getFile = FileSystemDirectoryHandle.prototype.getFileHandle;
    FileSystemDirectoryHandle.prototype.getFileHandle = function (name, options) {
      const failure = sessionStorage.getItem('test.fehler');
      if (failure && options && options.create) return Promise.reject(new DOMException('Test', failure));
      return getFile.call(this, name, options);
    };
  });
  const page = context.pages()[0] || await context.newPage();
  const errors = [];
  const downloads = [];
  page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push('console: ' + message.text()); });
  page.on('download', (download) => downloads.push(download.suggestedFilename()));

  const response = await page.goto(base);
  await appReady(page);
  check('die Startadresse des lokalen Servers führt in die lauffähige App',
    response.ok() && new URL(page.url()).pathname === '/app/' && errors.length === 0, page.url() + ' ' + errors.join(' | '));

  const folder = () => page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Sicherungen', { create: true });
    const names = [];
    for await (const name of dir.keys()) names.push(name);
    return names.sort();
  });
  const readFile = (name) => page.evaluate(async (file) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Sicherungen', { create: true });
    return (await (await dir.getFileHandle(file)).getFile()).text();
  }, name);
  const auto = () => page.evaluate(() => BAO.autoBackup.info());
  const blockState = () => page.evaluate(() => document.querySelector('.autobackup').dataset.auto);
  const foot = () => page.evaluate(() => {
    const node = document.querySelector('[data-bind="backup-state"]');
    return { text: node.textContent, state: node.dataset.backup };
  });
  const toasts = () => page.evaluate(() => Array.from(document.querySelectorAll('.toast')).map((node) => node.textContent).join(' | '));
  const today = await page.evaluate(() => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  });
  const todaysFile = 'boite-a-oublis_auto_' + today + '.json';

  await page.evaluate(() => BAO.app.go('daten'));
  await page.waitForTimeout(350);
  check('zu Beginn ist kein Ordner gewählt', await blockState() === 'off' && (await folder()).length === 0);

  // --- Ordner wählen: sofort die erste Datei ----------------------------------------
  await addTerm(page, 'vor der Wahl', true);
  await page.click('.autobackup button:has-text("Ordner wählen")');
  await page.waitForFunction(() => BAO.autoBackup.info().lastFile);
  await page.waitForTimeout(250);
  const first = JSON.parse(await readFile(todaysFile));
  check('nach der Wahl des Ordners liegt dort die Sicherungsdatei von heute',
    (await folder()).join() === todaysFile && first.kind === 'boite-a-oublis.backup'
    && first.data.lexemes.some((entry) => entry.term === 'vor der Wahl'), (await folder()).join());
  check('die Datenansicht nennt Ordner und Datei, die Fußzeile „gerade eben“',
    await blockState() === 'granted'
    && /Sicherungen/.test(await page.textContent('.autobackup .note')) && (await page.textContent('.autobackup .note')).includes(todaysFile)
    && /Sicherungsdatei: gerade eben/.test((await foot()).text) && (await foot()).state === 'ok', JSON.stringify(await foot()));
  check('der Bestand gilt danach als gesichert – auch der in der Datei',
    await page.evaluate(() => !BAO.backup.status(BAO.store.getState()).dirty) && first.data.meta.unsavedSince === '');

  // --- Von selbst nach einer Änderung -------------------------------------------------
  await page.evaluate(() => { BAO.autoBackup.timing.delay = 700; BAO.app.go('wortschatz'); });
  await page.waitForTimeout(350);
  await page.fill('input[aria-label="Wortschatz durchsuchen"]', 'stag');
  await addTerm(page, 'von selbst gesichert', false);
  // Die Änderung selbst baut die Liste neu auf. Erst danach wird die Ansicht
  // markiert: Das Schreiben in den Ordner darf die Marke nicht mehr entfernen.
  await page.waitForTimeout(250);
  await page.evaluate(() => { document.querySelector('.view').dataset.probe = 'steht'; });
  check('eine Änderung macht den Bestand ungesichert', await page.evaluate(() => BAO.backup.status(BAO.store.getState()).dirty));
  await page.waitForFunction(() => !BAO.backup.status(BAO.store.getState()).dirty, null, { timeout: 5000 });
  const second = JSON.parse(await readFile(todaysFile));
  check('kurz darauf steht sie von selbst in der Datei von heute',
    second.data.lexemes.some((entry) => entry.term === 'von selbst gesichert') && (await folder()).join() === todaysFile);
  check('das Schreiben baut die Ansicht nicht neu auf: Suchfeld und Schreibmarke bleiben',
    await page.evaluate(() => document.querySelector('.view').dataset.probe === 'steht'
      && document.activeElement.getAttribute('aria-label') === 'Wortschatz durchsuchen' && document.activeElement.value === 'stag'));
  await page.fill('input[aria-label="Wortschatz durchsuchen"]', '');
  await page.evaluate(() => { BAO.autoBackup.timing.delay = 250; });

  // --- Kompakt geschrieben ---------------------------------------------------------------
  const compact = await page.evaluate(() => {
    const ctx = BAO.select.context(BAO.store.getState());
    BAO.store.commit('Test: Handschrift', (draft) => {
      const board = BAO.schema.makeWhiteboard({ subjectId: ctx.subject.id, groupId: ctx.group.id, title: 'Viel Tinte' });
      for (let i = 0; i < 300; i++) {
        const points = [];
        for (let k = 0; k < 80; k++) points.push(Math.round((i * 3 + k * 0.9) * 10) / 10, Math.round((i % 40) * 12.5 * 10) / 10, 0.5);
        board.strokes.push(BAO.schema.makeStroke({ tool: 'pen', points }));
      }
      draft.whiteboards.push(board);
    });
    const payload = BAO.backup.buildExport(BAO.store.getState());
    const text = BAO.backup.serialize(payload);
    const lines = text.split('\n');
    return {
      same: JSON.stringify(JSON.parse(text)) === JSON.stringify(payload),
      ratio: text.length / JSON.stringify(payload, null, 2).length,
      readable: lines.length > 1000 && lines.some((line) => /^\s+"points": \[[-\d.,]+\],?$/.test(line)),
      longestKey: lines.filter((line) => line.length > 400).every((line) => /"points": \[/.test(line))
    };
  });
  check('die Datei bleibt gegliedert, Zahlenreihen der Handschrift stehen in einer Zeile',
    compact.same && compact.readable && compact.longestKey, JSON.stringify(compact));
  check('mit viel Handschrift ist sie weniger als halb so groß wie bisher', compact.ratio < 0.5, compact.ratio.toFixed(2));
  await page.waitForFunction(() => !BAO.backup.status(BAO.store.getState()).dirty, null, { timeout: 5000 });
  check('auch die große Datei lässt sich wieder einlesen',
    await page.evaluate(async (file) => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Sicherungen');
      const text = await (await (await dir.getFileHandle(file)).getFile()).text();
      const result = BAO.backup.analyse(text, BAO.store.getState());
      return result.ok && result.incoming.whiteboards.some((board) => board.title === 'Viel Tinte' && board.strokes.length === 300);
    }, todaysFile));

  // --- Je Tag eine Datei, die jüngsten 14 bleiben ---------------------------------------
  await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Sicherungen');
    const put = async (name, text) => {
      const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await writable.write(text);
      await writable.close();
    };
    for (let day = 1; day <= 16; day++) await put('boite-a-oublis_auto_2026-01-' + String(day).padStart(2, '0') + '.json', '{}');
    await put('notizen.txt', 'gehört nicht der App');
    await put('boite-a-oublis_2026-01-01_0900.json', 'von Hand exportiert');
    await put('boite-a-oublis_auto_kopie.json', 'sieht nur ähnlich aus');
  });
  await page.evaluate(() => BAO.autoBackup.writeNow());
  const kept = await folder();
  const own = kept.filter((name) => /^boite-a-oublis_auto_\d{4}-\d{2}-\d{2}\.json$/.test(name));
  check('ältere Tagesdateien werden entfernt, die jüngsten 14 bleiben',
    own.length === 14 && own[0] === 'boite-a-oublis_auto_2026-01-04.json' && own[13] === todaysFile, own.join(' '));
  check('was die App nicht selbst so benannt hat, bleibt unberührt',
    kept.includes('notizen.txt') && kept.includes('boite-a-oublis_2026-01-01_0900.json') && kept.includes('boite-a-oublis_auto_kopie.json'),
    kept.join(' '));

  // --- Neustart: Der Ordner ist gemerkt ---------------------------------------------------
  await addTerm(page, 'kurz vor dem Schließen', true);
  await page.reload();
  await appReady(page);
  await page.waitForFunction(() => BAO.autoBackup.info().folder);
  check('nach dem Neustart kennt die App den Ordner noch', (await auto()).permission === 'granted' && (await auto()).folder === 'Sicherungen');
  await page.waitForFunction(() => !BAO.backup.status(BAO.store.getState()).dirty, null, { timeout: 9000 });
  check('was vor dem Schließen noch offen war, schreibt sie kurz nach dem Start',
    JSON.parse(await readFile(todaysFile)).data.lexemes.some((entry) => entry.term === 'kurz vor dem Schließen'));

  // --- Neustart ohne Freigabe ---------------------------------------------------------------
  await page.evaluate(() => sessionStorage.setItem('test.freigabe', 'fehlt'));
  await page.reload();
  await appReady(page);
  await page.waitForFunction(() => BAO.autoBackup.info().permission === 'prompt');
  await page.waitForTimeout(200);
  check('fehlt nach dem Neustart die Freigabe, sagt die App das: Meldung und Fußzeile',
    /braucht der Ordner wieder die Freigabe/.test(await toasts()) && (await foot()).text === 'Ordner für die Sicherung freigeben'
    && (await foot()).state === 'due', JSON.stringify(await foot()) + ' ' + await toasts());
  const before = await readFile(todaysFile);
  await page.evaluate(() => { BAO.autoBackup.timing.delay = 150; });
  await addTerm(page, 'ohne Freigabe', true);
  await page.waitForTimeout(700);
  check('ohne Freigabe schreibt sie nichts – und hält den Bestand nicht für gesichert',
    await readFile(todaysFile) === before && await page.evaluate(() => BAO.backup.status(BAO.store.getState()).dirty));
  await page.evaluate(() => BAO.app.go('daten'));
  await page.waitForTimeout(350);
  check('die Datenansicht bietet an, den Ordner wieder freizugeben',
    await blockState() === 'prompt' && await page.locator('.autobackup button:has-text("Ordner wieder freigeben")').count() === 1);
  await page.click('[data-action="backup-now"]');
  await page.waitForFunction(() => !BAO.backup.status(BAO.store.getState()).dirty, null, { timeout: 5000 });
  await page.waitForTimeout(200);
  check('ein Klick auf die Fußzeile holt die Freigabe zurück und schreibt',
    (await auto()).permission === 'granted' && JSON.parse(await readFile(todaysFile)).data.lexemes.some((entry) => entry.term === 'ohne Freigabe')
    && await blockState() === 'granted' && !/braucht der Ordner wieder/.test(await toasts()) && /geschrieben/.test(await toasts()),
    await toasts());

  // --- Fehler beim Schreiben ----------------------------------------------------------------
  await page.evaluate(() => { sessionStorage.setItem('test.fehler', 'NotFoundError'); BAO.autoBackup.timing.delay = 150; });
  await addTerm(page, 'Ordner fehlt', true);
  await page.waitForFunction(() => BAO.autoBackup.info().error, null, { timeout: 5000 });
  await page.waitForTimeout(600);
  const failed = await auto();
  check('ist der Ordner nicht mehr da, steht das in Fußzeile und Datenansicht – der Bestand bleibt „ungesichert“',
    /nicht mehr da/.test(failed.error) && failed.permission === 'granted' && await blockState() === 'error'
    && (await foot()).text === 'Sicherung in den Ordner gescheitert'
    && await page.evaluate(() => BAO.backup.status(BAO.store.getState()).dirty), JSON.stringify(failed));
  await page.evaluate(() => sessionStorage.removeItem('test.fehler'));
  await page.click('.autobackup button:has-text("Noch einmal versuchen")');
  await page.waitForFunction(() => !BAO.autoBackup.info().error && !BAO.backup.status(BAO.store.getState()).dirty, null, { timeout: 5000 });
  check('„Noch einmal versuchen“ schreibt, sobald der Ordner wieder da ist',
    JSON.parse(await readFile(todaysFile)).data.lexemes.some((entry) => entry.term === 'Ordner fehlt') && await blockState() === 'granted');
  await page.evaluate(() => sessionStorage.setItem('test.fehler', 'NotAllowedError'));
  await addTerm(page, 'Freigabe eingezogen', true);
  await page.waitForFunction(() => BAO.autoBackup.info().permission === 'prompt', null, { timeout: 5000 });
  check('zieht der Browser die Freigabe im Betrieb ein, fragt die App wieder danach',
    (await foot()).text === 'Ordner für die Sicherung freigeben');
  await page.evaluate(() => sessionStorage.removeItem('test.fehler'));
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => !BAO.backup.status(BAO.store.getState()).dirty, null, { timeout: 5000 });
  check('Strg + S holt sie zurück und schreibt in den Ordner statt in den Download-Ordner',
    (await auto()).permission === 'granted' && downloads.length === 0
    && JSON.parse(await readFile(todaysFile)).data.lexemes.some((entry) => entry.term === 'Freigabe eingezogen'), downloads.join(', '));

  // --- Angehaltener Bestand: nichts überschreiben --------------------------------------------
  const good = await readFile(todaysFile);
  await page.evaluate((key) => {
    BAO.store.flush();
    const data = JSON.parse(localStorage.getItem(key));
    data.schemaVersion = 99;
    localStorage.setItem(key, JSON.stringify(data));
  }, STATE_KEY);
  await page.reload();
  await appReady(page);
  await page.waitForFunction(() => BAO.autoBackup.info().folder);
  await page.click('.modal__foot button:has-text("Verstanden, nur ansehen")');
  await page.evaluate(() => { BAO.autoBackup.timing.delay = 150; });
  await addTerm(page, 'nur angesehen', false);
  await page.waitForTimeout(700);
  const held = await page.evaluate(() => BAO.autoBackup.writeNow());
  check('solange der Bestand angehalten ist, bleibt die Datei im Ordner, wie sie war',
    held.reason === 'hold' && await readFile(todaysFile) === good, JSON.stringify(held));
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(400);
  check('Strg + S gibt dann eine Datei in die Hand, statt in den Ordner zu schreiben',
    downloads.length === 1 && await readFile(todaysFile) === good, downloads.join(', '));
  await page.evaluate((key) => {
    const data = JSON.parse(localStorage.getItem(key));
    data.schemaVersion = BAO.schema.SCHEMA_VERSION;
    localStorage.setItem(key, JSON.stringify(data));
  }, STATE_KEY);
  await page.reload();
  await appReady(page);
  await page.waitForFunction(() => BAO.autoBackup.info().folder);

  // --- Abschalten -------------------------------------------------------------------------------
  await page.evaluate(() => BAO.app.go('daten'));
  await page.waitForTimeout(350);
  await page.click('.autobackup button:has-text("Nicht mehr von selbst sichern")');
  await page.waitForFunction(() => !BAO.autoBackup.info().folder);
  await page.waitForTimeout(200);
  const filesAfter = await folder();
  await page.reload();
  await appReady(page);
  await page.waitForTimeout(400);
  check('„Nicht mehr von selbst sichern“ vergisst den Ordner, die Dateien bleiben liegen',
    (await auto()).folder === '' && (await auto()).permission === 'none' && filesAfter.includes(todaysFile)
    && (await folder()).length === filesAfter.length);

  // --- Viel Handschrift: Die Datei entsteht in Stücken, die App bleibt bedienbar ------------
  await page.evaluate(() => BAO.autoBackup.chooseFolder());
  await addHeavyWhiteboard(page, 12000);
  await page.waitForFunction(() => !BAO.store.storageInfo().unsaved, null, { timeout: 20000 }).catch(() => null);
  const large = await page.evaluate(async () => {
    BAO.autoBackup.timing.delay = 3600000;
    BAO.autoBackup.timing.maxWait = 3600000;
    await new Promise((resolve) => setTimeout(resolve, 600));
    const state = BAO.store.getState();
    const strokes = (source) => source.whiteboards.reduce((sum, wb) => sum + wb.strokes.length, 0);
    // Zum Vergleich: dieselbe Datei am Stück – so lange stünde die App still.
    let started = performance.now();
    const whole = BAO.backup.serialize(BAO.backup.exportFrame(state));
    const atOnce = performance.now() - started;
    let writes = 0;
    const write = FileSystemWritableFileStream.prototype.write;
    FileSystemWritableFileStream.prototype.write = function (data) { writes += 1; return write.call(this, data); };
    // Ein Taktgeber misst, wie lange die App höchstens nicht zum Zug kommt.
    let last = performance.now();
    let worst = 0;
    const clock = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; }, 1);
    const result = await BAO.autoBackup.writeNow();
    clearInterval(clock);
    FileSystemWritableFileStream.prototype.write = write;
    if (!result.ok) return { ok: false, reason: result.reason || result.error || '' };
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Sicherungen');
    const text = await (await (await dir.getFileHandle(result.file)).getFile()).text();
    const read = BAO.backup.analyse(text, BAO.schema.emptyState());
    return {
      ok: true, writes, atOnce: Math.round(atOnce), worst: Math.round(worst), megabytes: Math.round(text.length / 104857.6) / 10,
      sameLength: text.length === whole.length, expected: strokes(state), found: read.ok ? strokes(read.incoming) : -1
    };
  });
  check('Viel Handschrift: Die Sicherungsdatei entsteht in Stücken und ist vollständig',
    large.ok && large.writes >= 10 && large.sameLength && large.expected > 12000 && large.found === large.expected,
    JSON.stringify(large));
  check('Die App bleibt währenddessen bedienbar – am Stück geschrieben stünde sie um ein Vielfaches länger still',
    large.ok && large.worst < large.atOnce / 2 && large.worst < 250, JSON.stringify(large));

  check('keine Fehler bei der Sicherung in den Ordner', errors.length === 0, errors.slice(0, 3).join(' | '));
  await context.close();
  await rm(profileDir, { recursive: true, force: true });
  await new Promise((done) => server.close(done));
}

/* ==========================================================================
   14n. Handballen
   Wer mit dem Stift schreibt, legt die Hand auf. Die Fläche darf sich davon
   nicht verschieben – weder wenn die Hand nach dem Stift kommt noch davor.
   Ein Finger, der wirklich verschieben will, muss es weiterhin können.
   Die Ereignisse sind künstlich: Was ein echtes Gerät meldet, zeigt nur das
   Gerät selbst.
   ========================================================================== */
async function checkPalm(browser) {
  section('14n. Handballen: Die aufgelegte Hand verschiebt die Fläche nicht');
  const { context, page, errors } = await openOwnApp(browser);
  await page.evaluate(() => { BAO.app.setContext('sub_fr', 'grp_fr9b'); BAO.app.go('whiteboard/wbd_fr_notes'); });
  await page.waitForSelector('.wb-ink');
  await page.waitForTimeout(250);
  await page.evaluate(() => {
    const ctrl = BAO.views.whiteboard.controller();
    ctrl.setTool('pen');
    ctrl.resetView();
  });

  /** Feuert eine Folge von Zeigerereignissen ohne Pause: [Art, Gerät, Kennung, x, y, mehr]. */
  const fire = (events) => page.evaluate((list) => {
    const canvas = document.querySelector('.wb-ink');
    const box = canvas.getBoundingClientRect();
    list.forEach(([kind, type, id, x, y, more]) => {
      const lifted = kind === 'pointerup' || kind === 'pointercancel' || (more && more.hover);
      canvas.dispatchEvent(new PointerEvent(kind, Object.assign({
        pointerType: type, pointerId: id, isPrimary: true, bubbles: true, cancelable: true,
        clientX: box.left + box.width / 2 + x, clientY: box.top + box.height / 2 + y,
        pressure: lifted ? 0 : 0.5, buttons: lifted ? 0 : 1, button: 0
      }, more || {})));
    });
    const ctrl = BAO.views.whiteboard.controller();
    return { view: ctrl.getView(), strokes: ctrl.strokeCount() };
  }, events);
  const now = () => fire([]);
  const same = (a, b) => a.cx === b.cx && a.cy === b.cy && a.zoom === b.zoom;
  const lastStroke = () => page.evaluate(() => {
    const list = BAO.select.whiteboard(BAO.store.getState(), 'wbd_fr_notes').strokes;
    return list[list.length - 1];
  });
  const calm = () => page.waitForTimeout(700);          // länger als die Schonfrist nach dem Stift

  const palm = await page.evaluate(() => BAO.whiteboard.palm);
  check('Kennwerte: Schonfrist nach dem Stift, Vorlauf der Hand, Schwelle fürs Verschieben',
    palm.guard === 600 && palm.lead === 1200 && palm.slop === 6, JSON.stringify(palm));

  // --- Ein Finger, der nur aufliegt, verschiebt nichts -------------------------------------
  const start = (await now()).view;
  let state = await fire([['pointerdown', 'touch', 40, 200, 150], ['pointermove', 'touch', 40, 203, 152]]);
  check('ein aufliegender Finger, der nur zittert, verschiebt die Fläche nicht', same(state.view, start), JSON.stringify(state.view));
  state = await fire([['pointermove', 'touch', 40, 230, 150]]);
  check('zieht er deutlich, folgt die Fläche – der Punkt unter dem Finger bleibt unter dem Finger',
    Math.abs(start.cx - state.view.cx - 30) < 0.01 && state.view.cy === start.cy, JSON.stringify(state.view));
  state = await fire([['pointerup', 'touch', 40, 230, 150]]);
  const base = state.view;
  const inkBefore = state.strokes;

  // --- Die Hand kommt vor dem Stift ---------------------------------------------------------
  state = await fire([
    ['pointerdown', 'touch', 41, 200, 150],
    ['pointermove', 'touch', 41, 220, 160],
    ['pointermove', 'touch', 41, 240, 175]
  ]);
  check('Vorbedingung: Die zuerst aufgesetzte Hand hat die Fläche verschoben', !same(state.view, base), JSON.stringify(state.view));
  state = await fire([['pointerdown', 'pen', 7, -100, 0]]);
  check('setzt kurz darauf der Stift auf, steht die Ansicht wieder, wo sie war', same(state.view, base),
    JSON.stringify(state.view) + ' statt ' + JSON.stringify(base));
  state = await fire([
    ['pointermove', 'pen', 7, -80, 5],
    ['pointermove', 'touch', 41, 300, 220],
    ['pointermove', 'pen', 7, -60, 0],
    ['pointermove', 'touch', 41, 340, 260],
    ['pointerup', 'pen', 7, -60, 0],
    ['pointermove', 'touch', 41, 380, 300],
    // … und gleich danach legt sich die Hand neu auf, um weiterzuschreiben
    ['pointerup', 'touch', 41, 380, 300],
    ['pointerdown', 'touch', 42, 260, 160],
    ['pointermove', 'touch', 42, 320, 200]
  ]);
  await page.waitForTimeout(150);
  const written = await lastStroke();
  check('der Strich steht dort, wo der Stift aufgesetzt hat',
    (await now()).strokes === inkBefore + 1 && Math.abs(written.points[0] - (base.cx - 100 / base.zoom)) < 1
      && Math.abs(written.points[1] - base.cy) < 1, JSON.stringify(written.points.slice(0, 3)));
  check('die Hand verschiebt auch danach nichts: weder die liegende noch die neu aufgesetzte',
    same(state.view, base), JSON.stringify(state.view));

  // --- Einmal Handballen, immer Handballen – ein neuer Finger darf wieder ---------------------
  await calm();
  state = await fire([['pointermove', 'touch', 42, 400, 260]]);
  check('eine als Handballen erkannte Berührung bleibt es, auch wenn der Stift längst ruht', same(state.view, base));
  state = await fire([
    ['pointerup', 'touch', 42, 400, 260],
    ['pointerdown', 'touch', 43, 100, 100],
    ['pointermove', 'touch', 43, 150, 100]
  ]);
  check('ist der Stift weg, verschiebt ein neu aufgesetzter Finger wieder',
    Math.abs(base.cx - state.view.cx - 50 / base.zoom) < 0.01, JSON.stringify(state.view));

  // --- Ein bewusstes Verschieben bleibt, auch wenn danach der Stift kommt ---------------------
  const moved = state.view;
  await page.waitForTimeout(1300);                    // länger als der Vorlauf, den eine Hand vor dem Stift hat
  state = await fire([
    ['pointerdown', 'pen', 7, -200, 100], ['pointermove', 'pen', 7, -180, 100], ['pointerup', 'pen', 7, -180, 100],
    ['pointerup', 'touch', 43, 150, 100]
  ]);
  check('liegt der Finger schon länger, war es Absicht: Die Verschiebung bleibt', same(state.view, moved),
    JSON.stringify(state.view) + ' statt ' + JSON.stringify(moved));

  // --- Der Stift schwebt -------------------------------------------------------------------------
  await calm();
  state = await fire([
    ['pointermove', 'pen', 7, -150, 60, { hover: true }],
    ['pointermove', 'pen', 7, -140, 62, { hover: true }],
    ['pointerdown', 'touch', 44, 220, 180],
    ['pointermove', 'touch', 44, 280, 240],
    ['pointerup', 'touch', 44, 280, 240]
  ]);
  check('schwebt der Stift dicht über der Fläche, gilt eine Berührung als Handballen', same(state.view, moved));
  // Ein abgelegter Stift meldet sich weiter, ohne sich zu bewegen: Er sperrt die Finger nicht aus.
  for (let i = 0; i < 3; i++) {
    await fire([['pointermove', 'pen', 7, -140 + (i % 2), 62, { hover: true }]]);
    await page.waitForTimeout(350);
  }
  state = await fire([
    ['pointermove', 'pen', 7, -139, 62, { hover: true }],
    ['pointerdown', 'touch', 45, 100, 100],
    ['pointermove', 'touch', 45, 140, 100],
    ['pointerup', 'touch', 45, 140, 100]
  ]);
  check('ein abgelegter Stift, der nur zittert, sperrt die Finger nicht aus',
    Math.abs(moved.cx - state.view.cx - 40 / moved.zoom) < 0.01, JSON.stringify(state.view));

  // --- Das System nimmt eine Berührung zurück ---------------------------------------------------
  const kept = state.view;
  state = await fire([['pointerdown', 'touch', 46, 0, 0], ['pointermove', 'touch', 46, 70, 40]]);
  const shifted = !same(state.view, kept);
  state = await fire([['pointercancel', 'touch', 46, 70, 40]]);
  check('nimmt das System eine Berührung zurück, gilt auch nicht, was sie verschoben hat',
    shifted && same(state.view, kept), JSON.stringify(state.view));

  // --- Handballen mit zwei Auflagepunkten: kein Zoom ----------------------------------------------
  state = await fire([
    ['pointerdown', 'touch', 47, 150, 150], ['pointerdown', 'touch', 48, 230, 170],
    ['pointermove', 'touch', 47, 120, 150], ['pointermove', 'touch', 48, 290, 180]
  ]);
  const zoomed = state.view.zoom !== kept.zoom;
  state = await fire([
    ['pointerdown', 'pen', 7, -220, -80], ['pointermove', 'pen', 7, -200, -80], ['pointerup', 'pen', 7, -200, -80],
    ['pointerup', 'touch', 47, 120, 150], ['pointerup', 'touch', 48, 290, 180]
  ]);
  check('zwei Auflagepunkte der Hand zoomen nicht: Auch die Vergrößerung kehrt zurück',
    zoomed && same(state.view, kept), JSON.stringify(state.view) + ' statt ' + JSON.stringify(kept));

  // --- „Finger zeichnet“: Der Handballen malt nicht mit ---------------------------------------------
  await calm();
  await page.evaluate(() => BAO.views.whiteboard.controller().setTouchDraws(true));
  const inkNow = (await now()).strokes;
  state = await fire([
    ['pointerdown', 'touch', 49, 200, 200], ['pointermove', 'touch', 49, 215, 210], ['pointermove', 'touch', 49, 230, 215],
    ['pointerdown', 'pen', 7, -50, -150], ['pointermove', 'pen', 7, -20, -150], ['pointerup', 'pen', 7, -20, -150],
    ['pointermove', 'touch', 49, 260, 240], ['pointerup', 'touch', 49, 260, 240]
  ]);
  await page.waitForTimeout(150);
  const afterPalm = await lastStroke();
  check('mit „Finger zeichnet“ hinterlässt der Handballen keinen Strich – nur der Stift schreibt',
    (await now()).strokes === inkNow + 1 && Math.abs(afterPalm.points[1] - (kept.cy - 150 / kept.zoom)) < 1,
    (await now()).strokes - inkNow + ' neue Striche, ' + JSON.stringify(afterPalm.points.slice(0, 3)));
  await calm();
  state = await fire([
    ['pointerdown', 'touch', 50, 0, 200], ['pointermove', 'touch', 50, 30, 205], ['pointermove', 'touch', 50, 60, 200],
    ['pointerup', 'touch', 50, 60, 200]
  ]);
  await page.waitForTimeout(150);
  check('ohne Stift in der Nähe zeichnet der Finger weiterhin', (await now()).strokes === inkNow + 2 && same(state.view, kept),
    String((await now()).strokes - inkNow));
  await page.evaluate(() => BAO.views.whiteboard.controller().setTouchDraws(false));

  check('keine Fehler in der Konsole', errors.length === 0, errors.join(' | '));
  await context.close();
}

/* ==========================================================================
   14o. Whiteboard auf dem Beamer
   Das Beamerfenster zeigt die Fläche des Whiteboards: denselben Ausschnitt,
   dieselbe Tinte, den Strich, der gerade entsteht – und nichts von dem, was
   nur der Lehrkraft gehört (Werkzeuge, Auswahl, Radierkreis).
   ========================================================================== */
async function checkWhiteboardBeam(browser) {
  section('14o. Whiteboard auf dem Beamer: Die Klasse sieht die Tinte, nicht die Werkzeuge');
  const { context, page, errors, watch } = await openOwnApp(browser);

  // Eine eigene Fläche mit bekannter Handschrift: drei Striche um den Ursprung.
  const wbId = await page.evaluate(() => {
    BAO.app.setContext('sub_fr', 'grp_fr9b');
    let id = '';
    BAO.store.commit('Test: Whiteboard für den Beamer', (draft) => {
      const board = BAO.schema.makeWhiteboard({ subjectId: 'sub_fr', groupId: 'grp_fr9b', title: 'Beamerprobe' });
      [[-260, -120], [-40, 60], [180, -30]].forEach(([x, y]) => {
        const points = [];
        for (let k = 0; k <= 30; k++) points.push(x + k * 4, y + Math.round(Math.sin(k / 4) * 18 * 10) / 10, 0.6);
        board.strokes.push(BAO.schema.makeStroke({ tool: 'pen', nib: 'fountain', color: 'ink', width: 3, points }));
      });
      draft.whiteboards.push(board);
      id = board.id;
    }, { undoable: false });
    BAO.app.go('whiteboard/' + id);
    return id;
  });
  await page.waitForSelector('.wb-ink');
  await page.waitForTimeout(300);

  const beamState = () => page.evaluate(() => BAO.whiteboardBeam.getState());
  const button = () => page.evaluate(() => {
    const node = document.querySelector('[data-action="beamer"]');
    return node ? { label: node.textContent.trim(), pressed: node.dataset.on } : null;
  });
  /* Wo die Tinte auf einer Leinwand liegt – als Anteil an Breite und Höhe, damit sich
     Laptop und Beamer trotz verschiedener Größe vergleichen lassen. */
  const inkOf = (target, selector) => target.evaluate((sel) => {
    const canvas = document.querySelector(sel);
    if (!canvas) return null;
    const { width, height } = canvas;
    const data = canvas.getContext('2d').getImageData(0, 0, width, height).data;
    let dark = 0, any = 0, x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if (data[i + 3] > 0) any++;
        if (data[i + 3] > 200 && data[i] + data[i + 1] + data[i + 2] < 300) {
          dark++;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    const share = (value, total) => Math.round(value / total * 1000) / 1000;
    return {
      dark, any, ratio: Math.round(width / height * 1000) / 1000,
      box: dark ? [share(x0, width), share(y0, height), share(x1, width), share(y1, height)] : null
    };
  }, selector);
  const sameBox = (a, b, slack) => !!(a && b && a.box && b.box && a.box.every((v, i) => Math.abs(v - b.box[i]) <= slack));
  const layerOf = (target) => target.evaluate(() => {
    const root = document.querySelector('.wb-beam');
    if (!root) return { layer: false };
    const sheet = root.querySelector('.wb-beam__sheet').getBoundingClientRect();
    return {
      layer: true,
      canvases: root.querySelectorAll('canvas').length,
      controls: document.querySelectorAll('button, input, select, .wb-tools, .wb-options, .wb-zoom, .wb-hint').length,
      sheet: [Math.round(sheet.left), Math.round(sheet.top), Math.round(sheet.width), Math.round(sheet.height)],
      inside: sheet.left >= -1 && sheet.top >= -1 && sheet.right <= innerWidth + 1 && sheet.bottom <= innerHeight + 1,
      fills: Math.abs(sheet.width - innerWidth) <= 1 || Math.abs(sheet.height - innerHeight) <= 1,
      hint: (document.querySelector('.stage__hint') || {}).textContent || '',
      ready: (document.querySelector('.stage__empty') || {}).textContent || ''
    };
  });

  const before = await button();
  check('Die Ansicht des Whiteboards hat einen Knopf „Beamerfenster“',
    !!before && before.label === 'Beamerfenster' && before.pressed === 'false', JSON.stringify(before));

  let [beamer] = await Promise.all([
    context.waitForEvent('page').catch(() => null),
    page.click('[data-action="beamer"]')
  ]);
  if (!beamer) {
    check('Beamerfenster für das Whiteboard konnte geöffnet werden', false, 'kein zweites Fenster erhalten');
    await context.close();
    return;
  }
  watch(beamer);
  await beamer.waitForTimeout(400);
  const opened = await button();
  let state = await beamState();
  check('Der Knopf öffnet ein zweites Fenster und heißt danach „Fenster schließen“',
    opened.label === 'Fenster schließen' && opened.pressed === 'true' && state.active && state.whiteboardId === wbId && state.live,
    JSON.stringify([opened, state]));

  let shown = await layerOf(beamer);
  let far = await inkOf(beamer, '.wb-beam__ink');
  let near = await inkOf(page, '.wb-ink');
  check('Das Beamerfenster zeigt die Tinte – ohne Werkzeuge, Knöpfe und Leisten',
    shown.layer && shown.canvases === 2 && shown.controls === 0 && far.dark > 200, JSON.stringify([shown, far]));
  check('Die Fläche füllt das Fenster, so weit ihr Seitenverhältnis es zulässt',
    shown.inside && shown.fills && Math.abs(far.ratio - near.ratio) < 0.01, JSON.stringify([shown, far.ratio, near.ratio]));
  check('Laptop und Beamer zeigen denselben Ausschnitt', sameBox(far, near, 0.006), JSON.stringify([far.box, near.box]));
  await beamer.screenshot({ path: join(shotDir, 'whiteboard-beamer.png') });

  // --- Schreiben ---
  const box = await page.locator('.wb-ink').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const countOf = () => page.evaluate(() => BAO.views.whiteboard.controller().strokeCount());
  await page.evaluate(() => BAO.views.whiteboard.controller().setTool('pen'));
  await page.mouse.move(cx - 150, cy + 150);
  await page.mouse.down();
  for (let i = 1; i <= 16; i++) await page.mouse.move(cx - 150 + i * 18, cy + 150 + Math.sin(i / 2) * 25);
  await page.waitForTimeout(150);
  const whileFar = await inkOf(beamer, '.wb-beam__live');
  const whileNear = await inkOf(page, '.wb-live');
  const inkWhile = await inkOf(beamer, '.wb-beam__ink');
  check('Der Strich erscheint im Beamerfenster, während er entsteht',
    whileFar.dark > 100 && whileNear.dark > 100 && inkWhile.dark === far.dark && sameBox(whileFar, whileNear, 0.006),
    JSON.stringify([whileFar, whileNear.box, inkWhile.dark, far.dark]));
  await page.mouse.up();
  await page.waitForTimeout(250);
  const afterLive = await inkOf(beamer, '.wb-beam__live');
  let farNow = await inkOf(beamer, '.wb-beam__ink');
  let nearNow = await inkOf(page, '.wb-ink');
  check('Nach dem Absetzen steht der Strich auf der Tinte, darüber ist nichts mehr',
    afterLive.any === 0 && farNow.dark > far.dark + 100 && (await countOf()) === 4 && sameBox(farNow, nearNow, 0.006),
    JSON.stringify([afterLive.any, farNow, nearNow.box]));

  // --- Was der Lehrkraft gehört ---
  await page.evaluate(() => BAO.views.whiteboard.controller().setTool('lasso'));
  await page.mouse.move(cx - 300, cy - 170);
  await page.mouse.down();
  for (const [x, y] of [[cx - 110, cy - 170], [cx - 110, cy - 70], [cx - 300, cy - 70], [cx - 300, cy - 165]]) await page.mouse.move(x, y, { steps: 4 });
  await page.waitForTimeout(120);
  const lassoFar = await inkOf(beamer, '.wb-beam__live');
  const lassoNear = await inkOf(page, '.wb-live');
  await page.mouse.up();
  await page.waitForTimeout(200);
  const picked = await page.evaluate(() => BAO.views.whiteboard.controller().getSelection().length);
  const markFar = await inkOf(beamer, '.wb-beam__live');
  const markNear = await inkOf(page, '.wb-live');
  check('Lasso und Auswahl bleiben auf dem Laptop',
    picked === 1 && lassoNear.any > 0 && lassoFar.any === 0 && markNear.any > 0 && markFar.any === 0,
    JSON.stringify({ picked, lassoNear: lassoNear.any, lassoFar: lassoFar.any, markNear: markNear.any, markFar: markFar.any }));

  // Die Auswahl verschieben: Auf dem Beamer wandert die Tinte mit, der Rahmen nicht.
  await page.mouse.move(cx - 200, cy - 118);
  await page.mouse.down();
  await page.mouse.move(cx - 200, cy - 60, { steps: 5 });
  await page.waitForTimeout(150);
  const movingFar = await inkOf(beamer, '.wb-beam__live');
  const movingInk = await inkOf(beamer, '.wb-beam__ink');
  await page.mouse.up();
  await page.waitForTimeout(250);
  farNow = await inkOf(beamer, '.wb-beam__ink');
  nearNow = await inkOf(page, '.wb-ink');
  const restFar = await inkOf(beamer, '.wb-beam__live');
  check('Wird eine Auswahl verschoben, wandert ihre Tinte auf dem Beamer mit',
    movingFar.dark > 100 && movingInk.dark < farNow.dark - 100 && restFar.any === 0 && sameBox(farNow, nearNow, 0.006),
    JSON.stringify([movingFar.dark, movingInk.dark, farNow.dark, restFar.any, farNow.box, nearNow.box]));
  await page.evaluate(() => BAO.views.whiteboard.controller().clearSelection());

  await page.evaluate(() => BAO.views.whiteboard.controller().setTool('eraser'));
  await page.mouse.move(cx + 300, cy + 200);
  await page.mouse.move(cx + 310, cy + 205);
  await page.waitForTimeout(150);
  const circleNear = await inkOf(page, '.wb-live');
  const circleFar = await inkOf(beamer, '.wb-beam__live');
  check('Der Radierkreis bleibt auf dem Laptop', circleNear.any > 0 && circleFar.any === 0,
    JSON.stringify([circleNear.any, circleFar.any]));

  // --- Radieren und Rückgängig ---
  const fullInk = farNow.dark;
  await page.mouse.move(cx + 240, cy - 80);
  await page.mouse.down();
  await page.mouse.move(cx + 240, cy + 10, { steps: 6 });
  await page.waitForTimeout(120);
  const erasingFar = await inkOf(beamer, '.wb-beam__ink');
  await page.mouse.up();
  await page.waitForTimeout(250);
  const erasedCount = await countOf();
  const erasedFar = await inkOf(beamer, '.wb-beam__ink');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  const undoneFar = await inkOf(beamer, '.wb-beam__ink');
  check('Radieren ist auf dem Beamer sofort zu sehen, Rückgängig ebenso',
    erasedCount === 3 && erasingFar.dark < fullInk - 100 && erasedFar.dark === erasingFar.dark && undoneFar.dark === fullInk
      && (await countOf()) === 4,
    JSON.stringify({ erasedCount, fullInk, erasing: erasingFar.dark, erased: erasedFar.dark, undone: undoneFar.dark }));

  // --- Ausschnitt ---
  await page.evaluate(() => BAO.views.whiteboard.controller().setTool('hand'));
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 140, cy - 60, { steps: 6 });
  await page.mouse.up();
  await page.evaluate(() => BAO.views.whiteboard.controller().zoomIn());
  await page.waitForTimeout(450);
  const movedFar = await inkOf(beamer, '.wb-beam__ink');
  const movedNear = await inkOf(page, '.wb-ink');
  check('Verschieben und Zoomen gelten auch im Beamerfenster',
    sameBox(movedFar, movedNear, 0.006) && !sameBox(movedFar, farNow, 0.02), JSON.stringify([movedFar.box, movedNear.box, farNow.box]));

  await beamer.setViewportSize({ width: 820, height: 900 });
  await beamer.waitForTimeout(350);
  shown = await layerOf(beamer);
  const tallFar = await inkOf(beamer, '.wb-beam__ink');
  check('Ändert das Beamerfenster seine Größe, passt sich die Fläche ein und zeigt weiter denselben Ausschnitt',
    shown.inside && shown.fills && Math.abs(tallFar.ratio - movedNear.ratio) < 0.01 && sameBox(tallFar, movedNear, 0.008),
    JSON.stringify([shown, tallFar, movedNear.box]));
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.waitForTimeout(450);
  shown = await layerOf(beamer);
  const narrowFar = await inkOf(beamer, '.wb-beam__ink');
  const narrowNear = await inkOf(page, '.wb-ink');
  check('Ändert die Fläche auf dem Laptop ihre Form, folgt das Beamerfenster',
    shown.inside && shown.fills && Math.abs(narrowFar.ratio - narrowNear.ratio) < 0.01 && sameBox(narrowFar, narrowNear, 0.008),
    JSON.stringify([shown, narrowFar, narrowNear]));
  await page.setViewportSize({ width: 1400, height: 900 });
  await beamer.setViewportSize({ width: 1280, height: 760 });
  await page.waitForTimeout(400);

  // --- Tastatur im Beamerfenster ---
  await beamer.evaluate(() => {
    window.__fullscreen = 0;
    document.documentElement.requestFullscreen = () => { window.__fullscreen++; return Promise.resolve(); };
  });
  await beamer.bringToFront();
  await beamer.keyboard.press('f');
  await beamer.keyboard.press('Alt+f');
  await beamer.waitForTimeout(100);
  shown = await layerOf(beamer);
  check('Im Beamerfenster schalten F und Alt + F das Vollbild; die Kurzhilfe nennt es',
    (await beamer.evaluate(() => window.__fullscreen)) === 2 && shown.hint.includes('Vollbild'), shown.hint);
  await page.bringToFront();

  // --- Die Ansicht verlassen ---
  const leftWith = await inkOf(beamer, '.wb-beam__ink');
  await page.evaluate(() => BAO.app.go('wortschatz'));
  await page.waitForTimeout(350);
  state = await beamState();
  const frozen = await inkOf(beamer, '.wb-beam__ink');
  check('Wer die Ansicht verlässt, lässt das Bild auf dem Beamer stehen',
    state.active && !state.live && frozen.dark === leftWith.dark && sameBox(frozen, leftWith, 0.002),
    JSON.stringify([state, frozen, leftWith]));
  await page.evaluate((id) => BAO.whiteboard.clearStrokes(id), wbId);
  await page.waitForTimeout(250);
  const cleared = await inkOf(beamer, '.wb-beam__ink');
  await page.evaluate(() => BAO.store.undo());
  await page.waitForTimeout(250);
  const restored = await inkOf(beamer, '.wb-beam__ink');
  check('Das stehende Bild folgt dem Bestand', cleared.dark === 0 && restored.dark === frozen.dark,
    JSON.stringify([cleared.dark, restored.dark, frozen.dark]));

  // --- Es gibt nur eine Leinwand ---
  const ids = await page.evaluate(() => {
    const stock = BAO.store.getState();
    return { board: stock.boards.filter((b) => b.groupId === 'grp_fr9b')[0].id, bank: stock.banks.filter((b) => b.groupId === 'grp_fr9b')[0].id };
  });
  await page.evaluate((id) => BAO.app.go('tafel/' + id), ids.board);
  await page.waitForTimeout(400);
  state = await beamState();
  shown = await layerOf(beamer);
  const cards = await beamer.evaluate(() => document.querySelectorAll('.bcard').length);
  check('Eine Tafel übernimmt die Leinwand: Das Beamerfenster zeigt jetzt sie',
    !state.active && !shown.layer && cards > 0 && (await page.evaluate(() => BAO.board.isActive())), JSON.stringify([state, shown, cards]));
  await page.evaluate((id) => BAO.app.go('whiteboard/' + id), wbId);
  await page.waitForSelector('.wb-ink');
  await page.waitForTimeout(400);
  state = await beamState();
  shown = await layerOf(beamer);
  check('Zurück im Whiteboard nimmt es die Leinwand wieder; die Tafel gibt sie ab',
    state.active && state.live && shown.layer && !(await page.evaluate(() => BAO.board.isActive()))
      && (await inkOf(beamer, '.wb-beam__ink')).dark > 200, JSON.stringify([state, shown]));
  await page.evaluate((id) => { BAO.session.start(id); }, ids.bank);
  await page.waitForTimeout(300);
  state = await beamState();
  shown = await layerOf(beamer);
  const items = await beamer.evaluate(() => document.querySelectorAll('.pitem').length);
  check('Eine Wortbank übernimmt die Leinwand ebenso',
    !state.active && !shown.layer && items > 0, JSON.stringify([state, shown, items]));
  await page.evaluate(() => BAO.app.go('wortschatz'));
  await page.waitForTimeout(200);
  await page.evaluate((id) => BAO.app.go('whiteboard/' + id), wbId);
  await page.waitForSelector('.wb-ink');
  await page.waitForTimeout(400);
  state = await beamState();
  check('Das Whiteboard löst die Wortbank wieder ab',
    state.active && !(await page.evaluate(() => BAO.session.getState().active)) && (await layerOf(beamer)).layer, JSON.stringify(state));

  // --- Strg + B ---
  await page.locator('.wb-ink').hover();
  await page.keyboard.press('Control+b');
  await page.waitForTimeout(350);
  const closed = await button();
  state = await beamState();
  check('Strg + B schließt das Beamerfenster',
    beamer.isClosed() && !state.active && closed.label === 'Beamerfenster' && closed.pressed === 'false'
      && !(await page.evaluate(() => BAO.output.isWindowOpen())), JSON.stringify([closed, state]));
  [beamer] = await Promise.all([
    context.waitForEvent('page').catch(() => null),
    page.keyboard.press('Control+b')
  ]);
  if (beamer) {
    watch(beamer);
    await beamer.waitForTimeout(400);
    state = await beamState();
    shown = await layerOf(beamer);
    check('Strg + B öffnet es wieder – mit der Fläche, nicht mit einer leeren Bühne',
      state.active && shown.layer && (await inkOf(beamer, '.wb-beam__ink')).dark > 200
        && !(await page.evaluate(() => BAO.output.isOverlayOpen())), JSON.stringify([state, shown]));

    // Das gezeigte Whiteboard verschwindet: Das Fenster räumt auf.
    await page.evaluate((id) => {
      BAO.store.commit('Test: Whiteboard gelöscht', (draft) => {
        draft.whiteboards = draft.whiteboards.filter((w) => w.id !== id);
      });
    }, wbId);
    await page.waitForTimeout(400);
    state = await beamState();
    shown = await layerOf(beamer);
    check('Wird das gezeigte Whiteboard gelöscht, zeigt das Beamerfenster wieder die leere Bühne',
      !state.active && !shown.layer
        && (await beamer.evaluate(() => (document.querySelector('.stage__empty') || {}).textContent || '')).startsWith('Bereit'),
      JSON.stringify([state, shown]));
    await page.evaluate(() => BAO.store.undo());
    await page.waitForTimeout(200);
    await page.evaluate(() => BAO.output.closeWindow());
    await page.waitForTimeout(200);
  } else {
    check('Strg + B öffnet das Beamerfenster wieder', false, 'kein zweites Fenster erhalten');
  }

  // --- Der Browser blockiert das Fenster ---
  await page.evaluate((id) => BAO.app.go('whiteboard/' + id), wbId);
  await page.waitForSelector('.wb-ink');
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.open = () => null; });
  await page.click('[data-action="beamer"]');
  await page.waitForTimeout(250);
  const blocked = await page.evaluate(() => ({
    toast: Array.from(document.querySelectorAll('.toast')).map((node) => node.textContent).join(' | '),
    overlay: BAO.output.isOverlayOpen(), open: BAO.output.isWindowOpen(), active: BAO.whiteboardBeam.isActive()
  }));
  check('Blockiert der Browser das Fenster, sagt die App das; die Bühne legt sich nicht über die Fläche',
    blocked.toast.includes('blockiert') && !blocked.overlay && !blocked.open && !blocked.active, JSON.stringify(blocked));
  await page.locator('.wb-ink').hover();
  await page.keyboard.press('Control+b');
  await page.waitForTimeout(250);
  check('Dasselbe gilt für Strg + B',
    await page.evaluate(() => !BAO.output.isOverlayOpen() && !BAO.output.isWindowOpen() && !!document.querySelector('.wb-ink')));

  check('14o: keine Fehler, weder im Laptop- noch im Beamerfenster', errors.length === 0, errors.slice(0, 3).join(' | '));
  await context.close();
}

/* --- 14p. Handschrift in der Datenbank des Browsers ----------------------- */
async function checkInkDatabase(browser) {
  section('14p. Handschrift in der Datenbank des Browsers');

  /** Wartet, bis die Handschrift in der Datenbank liegt und nichts mehr offen ist. */
  const settled = (page) => page.waitForFunction(() => {
    const info = BAO.store.storageInfo();
    return info.ink.place === 'idb' && !info.ink.moving && !info.unsaved && info.state === 'ok';
  }, null, { timeout: 20000 }).then(() => true, () => false);
  /** Strichzahl eines Whiteboards, gesucht nach Kennung oder Titel; -1: Das Whiteboard gibt es nicht. */
  const strokeCount = (page, which) => page.evaluate((wanted) => {
    const board = BAO.store.getState().whiteboards.find((item) => item.id === wanted || item.title === wanted);
    return board ? board.strokes.length : -1;
  }, which);
  const inkJson = (page, which) => page.evaluate((wanted) => {
    const board = BAO.store.getState().whiteboards.find((item) => item.id === wanted || item.title === wanted);
    return board ? JSON.stringify(board.strokes) : '';
  }, which);
  const storedDoc = async (page) => JSON.parse(await storedRaw(page));
  /** Was die Datenbank selbst zu einer Generation enthält – an der App vorbei gelesen. */
  const inDatabase = (page, gen) => page.evaluate((generation) => new Promise((resolve, reject) => {
    const request = indexedDB.open('bao.ink');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const out = { rev: null, generations: 0, blocks: 0, largest: 0, boards: {} };
      let keys = [];
      let values = [];
      const tx = db.transaction(['gens', 'blocks'], 'readonly');
      tx.objectStore('gens').get(generation).onsuccess = (event) => { out.rev = event.target.result ? event.target.result.rev : null; };
      tx.objectStore('gens').count().onsuccess = (event) => { out.generations = event.target.result; };
      const range = IDBKeyRange.bound([generation], [generation, []]);
      tx.objectStore('blocks').getAllKeys(range).onsuccess = (event) => { keys = event.target.result; };
      tx.objectStore('blocks').getAll(range).onsuccess = (event) => { values = event.target.result; };
      tx.oncomplete = () => {
        keys.forEach((key, i) => {
          const size = values[i].s.length;
          out.boards[key[1]] = (out.boards[key[1]] || 0) + size;
          out.blocks += 1;
          out.largest = Math.max(out.largest, size);
        });
        db.close();
        resolve(out);
      };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }), gen);
  /** Ein Strich, wie ihn das Whiteboard beim Absetzen des Stifts ablegt. */
  const drawIn = (page, which, top) => page.evaluate(([wanted, y]) => {
    const points = [];
    for (let k = 0; k < 40; k++) points.push(60 + k * 5, Math.round((y + Math.sin(k / 4) * 8) * 10) / 10, 0.5);
    BAO.store.commit('Strich gezeichnet', (draft) => {
      const board = draft.whiteboards.find((item) => item.id === wanted || item.title === wanted);
      board.strokes = board.strokes.concat([BAO.schema.makeStroke({ tool: 'pen', points })]);
      board.updatedAt = BAO.util.nowISO();
    });
  }, [which, top]);

  // Erster Start, Zeichnen mit der Maus, Rückgängig, Neuladen
  {
    const { context, page, errors } = await openOwnApp(browser);
    const seedInk = await inkJson(page, 'wbd_fr_notes');
    const moved = await settled(page);
    const doc = await storedDoc(page);
    const ref = doc.inkStore || {};
    check('Beim ersten Start zieht die Handschrift in die Datenbank des Browsers um',
      moved && !!ref.gen && !!ref.counts && ref.counts.wbd_fr_notes === 5
      && doc.whiteboards.every((wb) => wb.strokes === undefined), JSON.stringify(doc.inkStore));
    const first = await inDatabase(page, ref.gen);
    check('In der Datenbank liegen dieselben Striche, im lokalen Speicher steht nur noch der Verweis',
      first.rev === ref.rev && first.boards.wbd_fr_notes === 5 && await inkJson(page, 'wbd_fr_notes') === seedInk,
      JSON.stringify(first));

    await page.evaluate(() => { BAO.app.setContext('sub_fr', 'grp_fr9b'); BAO.app.go('whiteboard/wbd_fr_notes'); });
    await page.waitForSelector('.wb-ink');
    await page.waitForTimeout(400);
    await page.evaluate(() => BAO.views.whiteboard.controller().setTool('pen'));
    const box = await page.locator('.wb-ink').boundingBox();
    const sizeBefore = (await storedRaw(page)).length;
    for (let n = 0; n < 3; n++) {
      const y = box.y + box.height / 2 + 40 + n * 40;
      await page.mouse.move(box.x + 220, y);
      await page.mouse.down();
      for (let i = 1; i <= 25; i++) await page.mouse.move(box.x + 220 + i * 12, y + Math.sin(i / 3) * 14);
      await page.mouse.up();
      await page.waitForTimeout(120);
    }
    await settled(page);
    const drawn = await storedDoc(page);
    const second = await inDatabase(page, ref.gen);
    check('Jeder Strich geht einzeln in die Datenbank – das Dokument im lokalen Speicher wächst dabei nicht',
      drawn.inkStore.gen === ref.gen && drawn.inkStore.rev === ref.rev + 3 && drawn.inkStore.counts.wbd_fr_notes === 8
      && second.rev === drawn.inkStore.rev && second.boards.wbd_fr_notes === 8 && second.blocks === 1
      && Math.abs((await storedRaw(page)).length - sizeBefore) < 200,
      JSON.stringify([drawn.inkStore, second, (await storedRaw(page)).length - sizeBefore]));

    await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);
    await settled(page);
    const undone = await inDatabase(page, ref.gen);
    check('„Rückgängig“ gilt auch in der Datenbank',
      await strokeCount(page, 'wbd_fr_notes') === 7 && undone.boards.wbd_fr_notes === 7
      && (await storedDoc(page)).inkStore.counts.wbd_fr_notes === 7, JSON.stringify(undone));

    // Das Whiteboard zu öffnen, vermerkt „zuletzt benutzt“ – der Vergleich braucht eine Seite, die nichts ändert.
    await page.evaluate(() => BAO.app.go('daten'));
    await page.waitForSelector('[data-ink]');
    await settled(page);
    const beforeReload = await inkJson(page, 'wbd_fr_notes');
    const rawBeforeReload = await storedRaw(page);
    await restartApp(page);
    check('Nach dem Neuladen ist die Handschrift Strich für Strich wieder da – ohne Rückfrage',
      await inkJson(page, 'wbd_fr_notes') === beforeReload && await holdReason(page) === ''
      && await page.evaluate(() => BAO.store.storageInfo().ink.place) === 'idb');
    await page.waitForTimeout(500);
    check('Ein Start, bei dem sich nichts ändert, schreibt auch nichts', await storedRaw(page) === rawBeforeReload);

    await page.waitForSelector('[data-ink]');
    await page.waitForTimeout(300);
    const place = await page.textContent('[data-ink]');
    check('Unter „Daten“ steht, wo die Handschrift liegt und wie viele Striche es sind',
      await page.locator('[data-ink="idb"]').count() === 1 && /^7 Striche in der Datenbank des Browsers/.test(place), place);
    await page.screenshot({ path: join(shotDir, 'daten-handschrift.png') });
    check('keine Fehler mit der Handschrift in der Datenbank', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // Viel Handschrift: die Sicherheitskopie und der lokale Speicher
  {
    const { context, page, errors, downloads } = await openOwnApp(browser);
    await settled(page);
    await addHeavyWhiteboard(page, 2700);
    await settled(page);
    const heavy = await inkJson(page, 'Groß');
    const result = await page.evaluate(async () => {
      const fresh = BAO.schema.emptyState();
      BAO.seed.fill(fresh);
      BAO.store.replaceState(fresh, 'Alles zurückgesetzt');
      await new Promise((resolve) => setTimeout(resolve, 300));
      const copy = localStorage.getItem('bao.safety.v1') || '';
      return { safety: copy.length, share: BAO.storage.usage().share };
    });
    await settled(page);
    await page.waitForTimeout(300);
    check('Mit Datenbank bleibt die Sicherheitskopie auch bei 2.700 Strichen im Browser – ohne Datei',
      result.safety > 0 && result.safety < 300000 && result.share < 0.2 && downloads.length === 0
      && await strokeCount(page, 'Groß') === -1,
      JSON.stringify(result) + ' · ' + downloads.join(', '));

    await page.evaluate(() => BAO.app.go('daten'));
    await page.click('button:has-text("Sicherheitskopie wiederherstellen")');
    await page.click('.modal__foot button:text-is("Wiederherstellen")');
    await page.waitForFunction(() => BAO.store.getState().whiteboards.some((wb) => wb.title === 'Groß'), null, { timeout: 10000 })
      .catch(() => null);
    check('Die Sicherheitskopie bringt die Handschrift vollständig zurück',
      await inkJson(page, 'Groß') === heavy && heavy.length > 1000000
      && await page.locator('.toast:has-text("Sicherheitskopie wiederhergestellt.")').count() === 1);
    await settled(page);
    await restartApp(page);
    check('Auch der wiederhergestellte Bestand übersteht das Neuladen',
      await inkJson(page, 'Groß') === heavy && await holdReason(page) === '');
    check('keine Fehler bei Sicherheitskopie und Wiederherstellung', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // Dreimal so viel, wie bisher in den Speicher passte
  {
    const { context, page, errors } = await openOwnApp(browser);
    await settled(page);
    await addHeavyWhiteboard(page, 12000);
    const saved = await settled(page);
    const lift = await page.evaluate(() => {
      const id = BAO.store.getState().whiteboards.find((wb) => wb.title === 'Groß').id;
      const times = [];
      for (let n = 0; n < 9; n++) {
        const points = [];
        for (let k = 0; k < 60; k++) points.push(40 + k * 3, 900 + n * 12 + Math.round(Math.sin(k / 4) * 60) / 10, 0.5);
        const stroke = BAO.schema.makeStroke({ tool: 'pen', points });
        const start = performance.now();
        BAO.store.commit('Strich gezeichnet', (draft) => {
          const board = draft.whiteboards.find((wb) => wb.id === id);
          board.strokes = board.strokes.concat([stroke]);
        });
        times.push(performance.now() - start);
      }
      return times.sort((a, b) => a - b)[4];
    });
    await settled(page);
    const info = await page.evaluate(() => ({ share: BAO.storage.usage().share, ink: BAO.store.storageInfo().ink }));
    const before = await inkJson(page, 'Groß');
    await restartApp(page);
    check('12.000 Striche – dreimal so viel, wie bisher in den Speicher passte – sind nach dem Neuladen vollständig da',
      saved && await strokeCount(page, 'Groß') === 12009 && await inkJson(page, 'Groß') === before
      && await holdReason(page) === '', String(await strokeCount(page, 'Groß')));
    check('Der lokale Speicher bleibt dabei fast leer, und kein Hinweis auf vollen Speicher erscheint',
      info.share < 0.1 && info.ink.strokes === 12014 && await page.locator('.toast:has-text("gefüllt")').count() === 0,
      JSON.stringify(info));
    check('Ein Strich mehr kostet auch dann nur Millisekunden', lift < 40, lift.toFixed(1) + ' ms');
    check('keine Fehler mit 12.000 Strichen', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // Zwei Fenster
  {
    const { context, page: first, errors, watch } = await openOwnApp(browser);
    await settled(first);
    const before = await storedRaw(first);
    const second = watch(await context.newPage());
    await second.goto(appUrl);
    await appReady(second);
    await second.waitForTimeout(500);
    check('Ein zweites Fenster liest die Handschrift aus der Datenbank und ändert nichts am Speicher',
      await storedRaw(first) === before && await strokeCount(second, 'wbd_fr_notes') === 5
      && await second.evaluate(() => BAO.store.storageInfo().ink.place) === 'idb');

    await drawIn(second, 'wbd_fr_notes', 300);
    await first.waitForFunction(() => BAO.store.getState().whiteboards[0].strokes.length === 6, null, { timeout: 6000 })
      .catch(() => null);
    check('Ein Strich aus dem zweiten Fenster erscheint im ersten – ohne Neuladen',
      await strokeCount(first, 'wbd_fr_notes') === 6 && await inkJson(first, 'wbd_fr_notes') === await inkJson(second, 'wbd_fr_notes'));
    await settled(second);

    // Beide zeichnen, bevor eines abgelegt hat. Das erste ist „mitten im Schreiben“.
    await drawIn(first, 'wbd_fr_notes', 340);
    await first.evaluate(() => {
      window.__busy = setInterval(() => {
        BAO.store.commit('Test: weitergeschrieben', (draft) => { draft.ui.probe = Date.now(); }, { undoable: false });
      }, 60);
    });
    await second.evaluate(() => {
      const ctx = BAO.select.context(BAO.store.getState());
      BAO.store.commit('Whiteboard angelegt', (draft) => {
        const board = BAO.schema.makeWhiteboard({ subjectId: ctx.subject.id, groupId: ctx.group.id, title: 'Nebenan' });
        board.strokes.push(BAO.schema.makeStroke({ tool: 'pen', points: [10, 10, 0.5, 60, 40, 0.5, 120, 20, 0.5] }));
        draft.whiteboards.push(board);
      });
    });
    await first.waitForFunction(() => !!BAO.store.hold(), null, { timeout: 10000 }).catch(() => null);
    await first.evaluate(() => clearInterval(window.__busy));
    await first.waitForTimeout(450);
    check('Zeichnen zwei Fenster zugleich, überschreibt keines die Striche des anderen: Die App fragt nach',
      await holdReason(first) === 'conflict' && (await dialogTitle(first)).includes('Zwei Fenster')
      && await strokeCount(first, 'wbd_fr_notes') === 7 && await strokeCount(first, 'Nebenan') === -1
      && await strokeCount(second, 'wbd_fr_notes') === 6 && await strokeCount(second, 'Nebenan') === 1,
      await holdReason(first) + ' · ' + await dialogTitle(first));
    await first.click('.modal__foot button:has-text("Zusammenführen")');
    await settled(first);
    check('„Zusammenführen“ behält die Handschrift aus beiden Fenstern',
      await holdReason(first) === '' && await strokeCount(first, 'wbd_fr_notes') === 7 && await strokeCount(first, 'Nebenan') === 1,
      [await strokeCount(first, 'wbd_fr_notes'), await strokeCount(first, 'Nebenan')].join(' / '));
    await second.waitForFunction(() => BAO.store.getState().whiteboards[0].strokes.length === 7, null, { timeout: 6000 })
      .catch(() => null);
    check('Das andere Fenster zeigt danach denselben Stand',
      await inkJson(second, 'wbd_fr_notes') === await inkJson(first, 'wbd_fr_notes') && await strokeCount(second, 'Nebenan') === 1
      && await holdReason(second) === '');
    await restartApp(first);
    check('Der zusammengeführte Stand übersteht das Neuladen',
      await strokeCount(first, 'wbd_fr_notes') === 7 && await strokeCount(first, 'Nebenan') === 1 && await holdReason(first) === '');
    check('keine Fehler mit zwei Fenstern und Handschrift', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // Abgelegte Stände als Datei: mit den Strichen, nicht nur mit dem Verweis
  {
    const { context, page, errors } = await openOwnApp(browser);
    await settled(page);
    await drawIn(page, 'wbd_fr_notes', 300);
    await settled(page);
    const files = [];
    page.on('download', (download) => files.push(download.path().then((path) => readFile(path, 'utf8'))));
    const planted = await page.evaluate((key) => {
      const data = JSON.parse(localStorage.getItem(key));
      data.lexemes = 'kaputt';
      const raw = JSON.stringify(data);
      localStorage.setItem(key, raw);
      return raw;
    }, STATE_KEY);
    await restartApp(page);
    check('Ein teilweise beschädigter Bestand behält beim Start seine Handschrift',
      await holdReason(page) === 'repaired' && await strokeCount(page, 'wbd_fr_notes') === 6 && await storedRaw(page) === planted,
      await holdReason(page) + ' · ' + await strokeCount(page, 'wbd_fr_notes'));
    await page.click('.modal__foot button:has-text("Unveränderten Stand als Datei sichern")');
    await page.waitForTimeout(700);
    const held = files.length ? JSON.parse(await files[0]) : null;
    check('Die Datei mit dem unveränderten Stand enthält die Striche – nicht nur den Verweis auf die Datenbank',
      !!held && held.inkStore === undefined && held.lexemes === 'kaputt' && held.whiteboards[0].strokes.length === 6
      && !planted.includes('"points"'), held ? String(held.whiteboards[0].strokes && held.whiteboards[0].strokes.length) : 'keine Datei');

    await page.click('.modal__foot button:has-text("Mit dem reparierten Bestand weiterarbeiten")');
    await settled(page);
    const kept = await page.evaluate(() => BAO.storage.listAside().map((copy) => BAO.storage.readAside(copy.key)));
    const now = await storedDoc(page);
    const old = JSON.parse(planted).inkStore;
    check('Weiterarbeiten beginnt eine neue Handschrift-Generation; die des beiseitegelegten Stands bleibt unberührt',
      kept.length === 1 && kept[0] === planted && now.inkStore.gen !== old.gen && now.inkStore.counts.wbd_fr_notes === 6
      && (await inDatabase(page, old.gen)).boards.wbd_fr_notes === 6 && (await inDatabase(page, now.inkStore.gen)).boards.wbd_fr_notes === 6,
      JSON.stringify([old, now.inkStore]));

    await page.evaluate(() => BAO.app.go('daten'));
    await page.click('[data-aside] button:has-text("Als Datei sichern")');
    await page.waitForTimeout(700);
    const aside = files.length > 1 ? JSON.parse(await files[1]) : null;
    check('Auch der beiseitegelegte Stand wird mit seinen Strichen zur Datei',
      !!aside && aside.inkStore === undefined && aside.whiteboards[0].strokes.length === 6);
    const analysed = files.length > 1
      ? await page.evaluate((text) => {
        const data = JSON.parse(text);
        data.lexemes = [];
        const found = BAO.backup.analyse(JSON.stringify(data), BAO.store.getState());
        return { ok: found.ok, strokes: found.incoming ? found.incoming.whiteboards[0].strokes.length : -1 };
      }, await files[1])
      : null;
    check('Eine solche Datei lässt sich unter „Daten“ wieder einlesen', !!analysed && analysed.ok && analysed.strokes === 6,
      JSON.stringify(analysed));

    // Aufräumen: nur, worauf nichts mehr verweist
    const swept = await page.evaluate(async () => {
      BAO.store.timing.cleanupAge = 0;
      const first = await BAO.store.cleanUp();
      BAO.storage.listAside().forEach((copy) => BAO.storage.removeAside(copy.key));
      const second = await BAO.store.cleanUp();
      return [first, second];
    });
    const after = await inDatabase(page, now.inkStore.gen);
    check('Aufgeräumt wird nur Handschrift, auf die kein abgelegter Stand mehr verweist',
      swept[0] === 0 && swept[1] === 1 && after.generations === 1 && after.boards.wbd_fr_notes === 6
      && (await inDatabase(page, old.gen)).rev === null, JSON.stringify([swept, after]));
    await restartApp(page);
    check('Danach startet die App ohne Rückfrage – mit allen Strichen',
      await holdReason(page) === '' && await strokeCount(page, 'wbd_fr_notes') === 6);

    // Eine Datei, die nur den Verweis trägt – so sichert eine ältere Programmdatei den Bestand „unverändert“.
    const pointer = await storedRaw(page);
    await page.evaluate(() => {
      const fresh = BAO.schema.emptyState();
      BAO.seed.fill(fresh);
      BAO.store.replaceState(fresh, 'Alles zurückgesetzt');
    });
    await settled(page);
    const readIn = async (text) => {
      await page.evaluate(() => BAO.app.go('daten'));
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.click('.dropzone button:has-text("Datei auswählen")')
      ]);
      await chooser.setFiles({ name: 'boite-a-oublis_unveraendert.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
      await page.waitForSelector('.modal h2:has-text("Sicherung einlesen")');
      const hints = await page.locator('.modal__body .note--warn li').allTextContents();
      await page.click('.modal__foot button:has-text("Wiederherstellen (ersetzen)")');
      await page.click('.modal__foot button:text-is("Ersetzen")');
      await page.waitForTimeout(400);
      await settled(page);
      return hints;
    };
    const hintsHere = await readIn(pointer);
    check('Eine Datei, die nur auf die Datenbank verweist, bekommt beim Einlesen im selben Browser ihre Striche',
      !pointer.includes('"points"') && hintsHere.length === 0 && await strokeCount(page, 'wbd_fr_notes') === 6,
      hintsHere.join(' | ') + ' · ' + await strokeCount(page, 'wbd_fr_notes'));
    const elsewhere = JSON.parse(pointer);
    elsewhere.inkStore.gen = 'ink_aus_einem_anderen_browser';
    const hintsElsewhere = await readIn(JSON.stringify(elsewhere));
    check('Fehlen die Striche (ein anderer Browser), sagt die App das vor dem Einlesen',
      hintsElsewhere.some((text) => text.includes('enthält keine Handschrift')) && await strokeCount(page, 'wbd_fr_notes') === 0,
      hintsElsewhere.join(' | '));
    check('keine Fehler bei abgelegten Ständen mit Handschrift', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // Die Datenbank ist weg, das Dokument noch da
  {
    const { context, page, errors, downloads } = await openOwnApp(browser);
    await settled(page);
    await addHeavyWhiteboard(page, 40);
    await drawIn(page, 'wbd_fr_notes', 300);
    await settled(page);
    // Die Sicherungsdatei von vorhin – danach geht die Arbeit weiter.
    const backup = await page.evaluate(() => BAO.backup.serialize(BAO.backup.buildExport(BAO.store.getState())));
    await addTerm(page, 'NACH-DER-SICHERUNG', true);
    await drawIn(page, 'wbd_fr_notes', 340);
    await settled(page);
    const planted = await storedRaw(page);
    const wipe = () => page.evaluate(() => new Promise((resolve) => {
      const request = indexedDB.deleteDatabase('bao.ink');
      request.onsuccess = request.onerror = request.onblocked = () => resolve();
    }));
    await wipe();
    await restartApp(page);
    const warning = await page.locator('.modal__body li').allTextContents();
    check('Fehlt die Datenbank, sagt die App, was fehlt – statt leere Whiteboards stillschweigend zu speichern',
      await holdReason(page) === 'repaired' && (await dialogTitle(page)).includes('Handschrift ist nicht mehr zu finden')
      && warning.some((text) => text.includes('47 Striche auf 2 Whiteboards') && text.includes('nicht mehr zu finden'))
      && await storedRaw(page) === planted && await strokeCount(page, 'wbd_fr_notes') === 0 && await strokeCount(page, 'Groß') === 0,
      await dialogTitle(page) + ' · ' + warning.join(' | '));
    await page.screenshot({ path: join(shotDir, 'handschrift-fehlt.png') });

    // Eine Datei, die nicht hilft, ändert nichts.
    const pick = async (text) => {
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.click('.modal__foot button:has-text("Handschrift aus einer Sicherungsdatei holen")')
      ]);
      await chooser.setFiles({ name: 'sicherung.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
    };
    await pick(await page.evaluate(() => {
      const fresh = BAO.schema.emptyState();
      return BAO.backup.serialize(BAO.backup.buildExport(fresh));
    }));
    await page.waitForSelector('.modal h2:has-text("bringt die Handschrift nicht zurück")');
    await page.click('.modal__foot button:text-is("Verstanden")');
    await page.waitForTimeout(300);
    check('Eine Sicherungsdatei ohne die fehlenden Striche wird als solche benannt; es bleibt bei der Rückfrage',
      await holdReason(page) === 'repaired' && (await dialogTitle(page)).includes('Handschrift ist nicht mehr zu finden')
      && await storedRaw(page) === planted, await dialogTitle(page));

    await pick(backup);
    await page.waitForSelector('.modal h2:has-text("Handschrift aus dieser Datei übernehmen?")');
    const offer = await page.textContent('.modal:has(h2:has-text("Handschrift aus dieser Datei übernehmen?")) .modal__body');
    await page.click('.modal__foot button:text-is("Übernehmen")');
    const back = await settled(page);
    check('Eine Sicherungsdatei bringt die Handschrift zurück – und nur sie: Was seitdem dazukam, bleibt',
      back && offer.includes('46 Striche für 2 Whiteboards') && await holdReason(page) === '' && await dialogTitle(page) === ''
      && await strokeCount(page, 'wbd_fr_notes') === 6 && await strokeCount(page, 'Groß') === 40
      && await hasTerm(page, 'NACH-DER-SICHERUNG'), offer);
    await restartApp(page);
    check('Danach startet die App ohne Rückfrage, die Striche liegen wieder in der Datenbank',
      await holdReason(page) === '' && await strokeCount(page, 'wbd_fr_notes') === 6 && await strokeCount(page, 'Groß') === 40
      && await page.evaluate(() => BAO.storage.listAside().length) === 1
      && await page.evaluate(() => BAO.store.storageInfo().ink.place) === 'idb');

    // Der beiseitegelegte Stand verweist auf Striche, die es nicht mehr gibt: Seine Datei sagt das.
    await page.evaluate(() => BAO.app.go('daten'));
    await page.click('[data-aside] button:has-text("Als Datei sichern")');
    await page.waitForTimeout(700);
    check('Wird ein Stand ohne seine Striche zur Datei, sagt die App das deutlich',
      downloads.some((name) => /^boite-a-oublis_unveraendert_.+\.json$/.test(name))
      && await page.locator('.toast:has-text("enthält keine Handschrift")').count() === 1, downloads.join(', '));

    // Noch einmal – diesmal ohne Sicherungsdatei weiter
    await settled(page);
    await wipe();
    await restartApp(page);
    await page.click('.modal__foot button:has-text("Ohne die Handschrift weiterarbeiten")');
    const again = await settled(page);
    await drawIn(page, 'wbd_fr_notes', 300);
    await settled(page);
    await restartApp(page);
    check('Auch ohne Sicherungsdatei geht es weiter: Neue Striche liegen wieder in der Datenbank',
      again && await holdReason(page) === '' && await strokeCount(page, 'wbd_fr_notes') === 1
      && await page.evaluate(() => BAO.storage.listAside().length) === 2);

    // Später ist die Sicherungsdatei doch zur Hand. Zusammenführen brächte die Striche nicht zurück –
    // das leere Whiteboard hier ist nicht älter als das in der Datei. Dafür gibt es den dritten Weg.
    const offerLater = async () => {
      await page.evaluate(() => BAO.app.go('daten'));
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.click('.dropzone button:has-text("Datei auswählen")')
      ]);
      await chooser.setFiles({ name: 'sicherung.json', mimeType: 'application/json', buffer: Buffer.from(backup, 'utf8') });
      await page.waitForSelector('.modal h2:has-text("Sicherung einlesen")');
      return page.locator('.modal__body [data-ink-only]').allTextContents();
    };
    const inkOffer = (await offerLater()).join(' ');
    await page.waitForTimeout(350);
    await page.screenshot({ path: join(shotDir, 'handschrift-spaeter-holen.png') });
    await page.click('.modal__foot button:has-text("Nur die Handschrift übernehmen")');
    const later = await settled(page);
    check('Auch später lässt sich nur die Handschrift holen: beim gewöhnlichen Einlesen einer Sicherungsdatei',
      later && inkOffer.includes('40 Striche für ein Whiteboard, das hier leer ist') && await dialogTitle(page) === ''
      && await strokeCount(page, 'Groß') === 40 && await strokeCount(page, 'wbd_fr_notes') === 1
      && await hasTerm(page, 'NACH-DER-SICHERUNG'), inkOffer);
    await page.evaluate(() => BAO.store.undo());
    const undone = await strokeCount(page, 'Groß');
    await page.evaluate(() => BAO.store.redo());
    await settled(page);
    await restartApp(page);
    check('Der Schritt lässt sich rückgängig machen und übersteht den Neustart',
      undone === 0 && await holdReason(page) === '' && await strokeCount(page, 'Groß') === 40
      && await strokeCount(page, 'wbd_fr_notes') === 1);
    const noOffer = await offerLater();
    check('Fehlt hier nichts, bietet das Einlesen den dritten Weg nicht an',
      noOffer.length === 0 && await page.locator('.modal__foot button:has-text("Nur die Handschrift")').count() === 0,
      noOffer.join(' '));
    await page.click('.modal__foot button:text-is("Abbrechen")');
    check('keine Fehler bei fehlender Datenbank', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // Der Start, solange die Datenbank noch liest – und wenn sie gar nicht antwortet
  {
    const { context, page, errors } = await openOwnApp(browser, { slowInkDb: true });
    await settled(page);
    await drawIn(page, 'wbd_fr_notes', 300);
    await page.evaluate(() => {
      BAO.store.commit('Helligkeit', (draft) => { draft.settings.theme = 'dark'; }, { undoable: false });
    });
    await settled(page);
    const planted = await storedRaw(page);
    const loading = () => page.evaluate(() => ({
      ready: !!BAO.store.getState(),
      theme: document.documentElement.dataset.theme,
      hint: Array.from(document.querySelectorAll('#view p')).some((p) => p.textContent === 'Der Bestand wird geladen …')
    }));

    await page.evaluate(() => localStorage.setItem('pruefung.datenbank-ms', '1500'));
    await page.reload();
    await page.waitForTimeout(800);
    const during = await loading();
    check('Solange die Handschrift gelesen wird, gilt schon die gewählte Helligkeit, und ein Hinweis sagt, worauf die App wartet',
      !during.ready && during.theme === 'dark' && during.hint, JSON.stringify(during));
    await appReady(page);
    await page.waitForTimeout(300);
    const after = await loading();
    check('Danach ist der Bestand vollständig da und der Hinweis verschwunden',
      after.ready && !after.hint && after.theme === 'dark' && await strokeCount(page, 'wbd_fr_notes') === 6
      && await holdReason(page) === '' && await storedRaw(page) === planted, JSON.stringify(after));

    // Die Datenbank antwortet gar nicht: Nach vier Sekunden geht es ohne sie weiter – mit einer Rückfrage.
    await page.evaluate(() => localStorage.setItem('pruefung.datenbank-ms', '6000'));
    await page.reload();
    await appReady(page);
    await page.waitForTimeout(400);
    const warning = await page.locator('.modal__body li').allTextContents();
    check('Antwortet die Datenbank nicht, hält die App an und sagt, dass die Handschrift gerade nicht lesbar ist',
      await holdReason(page) === 'repaired' && (await dialogTitle(page)).includes('Handschrift lässt sich gerade nicht lesen')
      && warning.some((text) => text.includes('lässt sich gerade nicht lesen'))
      && await page.locator('.modal__foot button:text-is("Neu laden")').count() === 1
      && await strokeCount(page, 'wbd_fr_notes') === 0 && await storedRaw(page) === planted,
      await dialogTitle(page) + ' · ' + warning.join(' | '));
    await page.screenshot({ path: join(shotDir, 'handschrift-nicht-lesbar.png') });
    await page.click('.modal__foot button:has-text("Erst ansehen")');
    await drawIn(page, 'wbd_fr_notes', 340);
    await page.evaluate(() => BAO.store.flush());
    await page.waitForTimeout(2600);                 // inzwischen meldet sich die Datenbank doch noch
    check('Bis zur Entscheidung bleibt der abgelegte Bestand unberührt – auch wenn hier weitergezeichnet wird',
      await storedRaw(page) === planted && await holdReason(page) === 'repaired');
    await page.evaluate(() => localStorage.removeItem('pruefung.datenbank-ms'));
    await page.reload();
    await appReady(page);
    await page.waitForTimeout(300);
    check('Ist die Datenbank wieder da, ist nach dem Neuladen alles wie zuvor – kein Strich fehlt',
      await holdReason(page) === '' && await strokeCount(page, 'wbd_fr_notes') === 6 && await storedRaw(page) === planted
      && await page.evaluate(() => BAO.store.storageInfo().ink.place) === 'idb');
    check('keine Fehler bei langsamer und stummer Datenbank', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // Ein Browser ohne Datenbank – und ein Bestand aus der bisherigen Programmversion
  {
    const { context, page, errors } = await openOwnApp(browser, { inkDb: false });
    await page.waitForTimeout(600);
    await addHeavyWhiteboard(page, 300);
    await drawIn(page, 'wbd_fr_notes', 300);
    await page.evaluate(() => BAO.store.flush());
    const inline = await storedDoc(page);
    await restartApp(page);
    check('Ohne Datenbank bleibt die Handschrift wie bisher im lokalen Speicher – und übersteht das Neuladen',
      inline.inkStore === undefined && inline.whiteboards[0].strokes.length === 6 && inline.whiteboards[1].strokes.length === 300
      && await strokeCount(page, 'wbd_fr_notes') === 6 && await strokeCount(page, 'Groß') === 300
      && await page.evaluate(() => BAO.store.storageInfo().ink.place) === 'inline' && await holdReason(page) === '');
    await page.evaluate(() => BAO.app.go('daten'));
    await page.waitForSelector('[data-ink]');
    const place = await page.textContent('[data-ink]');
    check('Unter „Daten“ steht dann der lokale Speicher', /^306 Striche im lokalen Speicher/.test(place), place);
    check('keine Fehler ohne Datenbank', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();

    // Genau dieses Dokument, wie es die bisherige Programmversion abgelegt hat (Datenversion 3).
    inline.schemaVersion = 3;
    const previous = await openOwnApp(browser, { stored: JSON.stringify(inline) });
    const moved = await settled(previous.page);
    const doc = await storedDoc(previous.page);
    const ink = doc.inkStore ? await inDatabase(previous.page, doc.inkStore.gen) : null;
    const same = await previous.page.evaluate((before) => {
      const boards = BAO.store.getState().whiteboards;
      return boards.length === before.length
        && boards.every((board, i) => JSON.stringify(board.strokes) === JSON.stringify(before[i].strokes));
    }, inline.whiteboards);
    check('Ein Bestand aus der bisherigen Programmversion zieht beim ersten Start um – Strich für Strich unverändert',
      moved && same && doc.schemaVersion === 4 && !!ink && ink.boards.wbd_fr_notes === 6 && ink.largest <= 64
      && Object.values(ink.boards).reduce((sum, n) => sum + n, 0) === 306 && await holdReason(previous.page) === '',
      JSON.stringify([doc.schemaVersion, ink]));
    check('keine Fehler beim Umzug eines älteren Bestands', previous.errors.length === 0, previous.errors.slice(0, 3).join(' | '));
    await previous.context.close();
  }
}

/* ==========================================================================
   Der große Durchlauf: Abschnitte 1 bis 14b bauen aufeinander auf und teilen
   sich einen Bestand – so, wie eine Lehrkraft die App nach und nach füllt.
   ========================================================================== */
async function checkMain(browser) {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 950 },
    acceptDownloads: true
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => consoleErrors.push('pageerror: ' + error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push('console: ' + message.text());
  });

  await page.goto(appUrl);
  await page.waitForFunction(() => window.BAO && window.BAO.store && window.BAO.store.getState());

  /* --- 1. Start und Beispieldaten ---------------------------------------- */
  section('1. Start, Beispieldaten und lokale Speicherung');
  const boot = await page.evaluate(() => {
    const state = BAO.store.getState();
    let storage = 'blockiert';
    try { localStorage.setItem('bao.probe', '1'); localStorage.removeItem('bao.probe'); storage = 'ok'; } catch (e) { /* egal */ }
    return {
      storage,
      subjects: state.subjects.map((s) => s.name),
      groups: state.groups.map((g) => g.name),
      lexemes: state.lexemes.length,
      starters: state.starters.length,
      banks: state.banks.length,
      units: state.units.length,
      version: BAO.schema.APP_VERSION
    };
  });
  check('lokale Speicherung verfügbar (file://)', boot.storage === 'ok', boot.storage);
  check('Französisch und Englisch getrennt vorhanden',
    boot.subjects.includes('Französisch') && boot.subjects.includes('Englisch'), boot.subjects.join(', '));
  check('zwei Lerngruppen als Beispiel', boot.groups.length === 2, boot.groups.join(', '));
  check('Wortschatz vorhanden', boot.lexemes >= 40, String(boot.lexemes));
  check('Satzanfänge vorhanden', boot.starters >= 40, String(boot.starters));
  check('Wortbanken vorhanden', boot.banks >= 4, String(boot.banks));
  check('Unterrichtsreihen vorhanden', boot.units >= 4, String(boot.units));
  check('Versionsnummer in der Fußzeile',
    (await page.textContent('.appfoot')).includes(boot.version));
  check('Urheberhinweis in der Fußzeile', (await page.textContent('.appfoot')).includes('Florian Nowak'));

  /* --- 2. Fachwechsel ----------------------------------------------------- */
  section('2. Fächer und Lerngruppen getrennt verwalten');
  await page.evaluate(() => BAO.app.setContext('sub_en', 'grp_en10a'));
  await page.waitForTimeout(120);
  let scoped = await page.evaluate(() => {
    const state = BAO.store.getState();
    const ctx = BAO.select.context(state);
    return {
      subject: ctx.subject.name,
      group: ctx.group.name,
      lexemes: BAO.select.lexemesOfGroup(state, ctx.group.id).length,
      foreign: BAO.select.lexemesOfGroup(state, ctx.group.id).filter((l) => l.subjectId !== 'sub_en').length
    };
  });
  check('Kontextwechsel auf Englisch', scoped.subject === 'Englisch' && scoped.group === '10a');
  check('Wortschatz ist je Lerngruppe getrennt', scoped.foreign === 0 && scoped.lexemes >= 15,
    scoped.lexemes + ' Einträge, ' + scoped.foreign + ' fremd');

  await page.evaluate(() => BAO.app.setContext('sub_fr', 'grp_fr9b'));
  await page.waitForTimeout(120);

  /* --- 3. Lerngruppe und Reihe anlegen ------------------------------------ */
  section('3. Lerngruppe, Unterrichtsreihe und Einträge anlegen');
  const created = await page.evaluate(() => {
    let groupId = '';
    let unitId = '';
    BAO.store.commit('Test: Lerngruppe', (draft) => {
      const group = BAO.schema.makeGroup({ subjectId: 'sub_fr', name: '7c', grade: 7, schoolYear: '2025/26' });
      draft.groups.push(group);
      groupId = group.id;
      const unit = BAO.schema.makeUnit({ groupId: group.id, title: 'Salut, ça va ?', schoolYear: '2025/26', status: 'current' });
      draft.units.push(unit);
      unitId = unit.id;
    });
    return { groupId, unitId };
  });
  check('neue Lerngruppe angelegt', !!created.groupId);
  check('neue Unterrichtsreihe angelegt', !!created.unitId);

  // Wortschatzeintrag über die Oberfläche
  await page.evaluate(() => { BAO.app.setContext('sub_fr', 'grp_fr9b'); BAO.app.go('wortschatz'); });
  await page.waitForTimeout(200);
  await page.click('button:has-text("Neuer Eintrag")');
  await page.waitForSelector('.modal');
  await page.fill('.modal input >> nth=0', 'le CV');
  await page.click('.modal button:text-is("Speichern")');
  await page.waitForTimeout(250);
  check('Eintrag über das Formular gespeichert',
    await page.evaluate(() => BAO.store.getState().lexemes.some((l) => l.term === 'le CV')));

  // Mehrere Zeilen einfügen
  await page.click('button:has-text("Mehrere Zeilen einfügen")');
  await page.waitForSelector('.modal textarea');
  await page.fill('.modal textarea', 'le contrat = der Vertrag\nla formation – die Ausbildung\nle bilan; die Bilanz; faire le bilan');
  await page.click('.modal button:has-text("Einträge anlegen")');
  await page.waitForTimeout(250);
  const bulk = await page.evaluate(() => {
    const terms = BAO.store.getState().lexemes.map((l) => l.term);
    return ['le contrat', 'la formation', 'le bilan'].every((t) => terms.includes(t));
  });
  check('mehrere Zeilen auf einmal eingefügt', bulk);

  // Satzanfang über die Oberfläche, mit frei benannter Verwendung
  await page.evaluate(() => BAO.app.go('satzanfaenge'));
  await page.waitForTimeout(250);
  await page.click('button:has-text("Neuer Satzanfang")');
  await page.waitForSelector('.modal');
  await page.fill('.modal input >> nth=0', 'Es könnte sein, dass ');
  await page.click('.modal button:has-text("Leerstelle einfügen")');
  await page.waitForTimeout(120);
  check('Leerstelle wird per Knopf eingefügt',
    (await page.inputValue('.modal input >> nth=0')) === 'Es könnte sein, dass ___',
    await page.inputValue('.modal input >> nth=0'));
  check('Vorschau zeigt die Leerstelle als Linie',
    await page.evaluate(() => document.querySelectorAll('.modal .starter__text .gap').length === 1));

  await page.fill('.modal input[list]', 'eine Vermutung äußern');
  await page.click('.modal button:text-is("Speichern")');
  await page.waitForTimeout(300);
  const freeFunction = await page.evaluate(() => {
    const state = BAO.store.getState();
    const starter = state.starters.filter((s) => s.text.indexOf('Es könnte sein') === 0)[0];
    const fn = starter ? state.functions.filter((f) => f.id === starter.functionId)[0] : null;
    return { saved: !!starter, label: fn ? fn.label : '', count: state.functions.length };
  });
  check('Satzanfang mit frei benannter Verwendung gespeichert',
    freeFunction.saved && freeFunction.label === 'eine Vermutung äußern', JSON.stringify(freeFunction));
  check('die neue Verwendung steht jetzt im Bestand', freeFunction.count === 13, String(freeFunction.count));
  check('der neue Satzanfang erscheint unter seiner Verwendung',
    await page.evaluate(() => Array.prototype.some.call(
      document.querySelectorAll('.func-group__head h2'), (h) => h.textContent === 'eine Vermutung äußern')));

  const gapForms = await page.evaluate(() => {
    const count = (text) => {
      const wrap = document.createElement('div');
      wrap.appendChild(BAO.ui.gapText(text, document));
      return wrap.querySelectorAll('.gap').length;
    };
    return { unterstriche: count('A ___ B'), punkte: count('A ... B'), auslassung: count('A \u2026 B') };
  });
  check('Unterstriche, drei Punkte und Auslassungszeichen gelten als Leerstelle',
    gapForms.unterstriche === 1 && gapForms.punkte === 1 && gapForms.auslassung === 1,
    JSON.stringify(gapForms));

  // Satzanfang anlegen
  const starterCreated = await page.evaluate(() => {
    const before = BAO.store.getState().starters.length;
    BAO.store.commit('Test: Satzanfang', (draft) => {
      draft.starters.push(BAO.schema.makeStarter({
        subjectId: 'sub_fr', groupId: 'grp_fr9b', functionId: 'fn_opinion',
        text: 'Je dirais que ___, mais ___.', translation: 'Ich würde sagen, dass …, aber …',
        variant: 'anspruchsvoll'
      }));
    });
    return BAO.store.getState().starters.length === before + 1;
  });
  check('Satzanfang mit Leerstellen angelegt', starterCreated);

  /* --- 3b. IPA-Tastatur ---------------------------------------------------- */
  section('3b. Virtuelle IPA-Tastatur');
  await page.evaluate(() => {
    BAO.app.setContext('sub_fr', 'grp_fr9b');
    const lex = BAO.store.getState().lexemes.filter((l) => l.term === 'stage')[0];
    BAO.views.vocab.openEditor(lex);
  });
  await page.waitForSelector('.modal .ipa-field');
  check('Tastatur ist zunächst eingeklappt',
    (await page.isVisible('.modal .ipa-board')) === false);

  await page.fill('.modal .ipa-field input', '');
  await page.click('.modal .ipa-field input');
  await page.waitForTimeout(500);
  check('Klick ins Aussprachefeld öffnet die Tastatur', await page.isVisible('.modal .ipa-board'));
  check('Sprache des Fachs ist vorgewählt',
    (await page.textContent('.modal .ipa-board__tabs .btn[aria-selected="true"]')) === 'Französisch');

  await page.click('.modal .ipa-key[aria-label^="[ ]"]');
  await page.click('.modal .ipa-key[aria-label^="ʁ"]');
  await page.click('.modal .ipa-key[aria-label^="ɛ̃"]');
  await page.waitForTimeout(150);
  check('Zeichen landen zwischen den Klammern',
    (await page.inputValue('.modal .ipa-field input')) === '[ʁɛ̃]',
    await page.inputValue('.modal .ipa-field input'));

  await page.click('.modal .ipa-board__tabs .btn:has-text("Englisch")');
  await page.waitForTimeout(150);
  const englishKeys = await page.evaluate(() =>
    Array.prototype.map.call(document.querySelectorAll('.modal .ipa-key'), (k) => k.textContent));
  check('Englische Zeichen vorhanden (θ, ð, ŋ, æ, Diphthonge)',
    ['θ', 'ð', 'ŋ', 'æ', 'eɪ', 'ɜː'].every((k) => englishKeys.includes(k)));
  await page.click('.modal .ipa-board__tabs .btn:has-text("Spanisch")');
  await page.waitForTimeout(150);
  const spanishKeys = await page.evaluate(() =>
    Array.prototype.map.call(document.querySelectorAll('.modal .ipa-key'), (k) => k.textContent));
  check('Spanische Zeichen vorhanden (β, ɣ, ʎ, ɾ, x)',
    ['β', 'ɣ', 'ʎ', 'ɾ', 'x'].every((k) => spanishKeys.includes(k)));

  await page.click('.modal button:has-text("Löschen")');
  await page.waitForTimeout(120);
  check('Löschen nimmt ein ganzes Zeichen samt Kombinationszeichen zurück',
    (await page.inputValue('.modal .ipa-field input')) === '[ʁ]',
    await page.inputValue('.modal .ipa-field input'));

  await page.click('.modal .ipa-field input');
  await page.waitForTimeout(200);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check('Esc schließt zuerst die Tastatur, nicht den Dialog',
    (await page.isVisible('.modal .ipa-board')) === false && (await page.isVisible('.modal')) === true);

  await page.fill('.modal .ipa-field input', '[ʁɛ̃]');
  await page.click('.modal button:text-is("Änderungen übernehmen")');
  await page.waitForTimeout(250);
  check('Lautschrift wird gespeichert',
    await page.evaluate(() => {
      const lex = BAO.store.getState().lexemes.filter((l) => l.term === 'stage')[0];
      return lex && lex.pronunciation === '[ʁɛ̃]';
    }));
  await page.screenshot({ path: join(shotDir, 'ipa-tastatur.png') });

  // Ursprünglichen Wert zurückschreiben, damit die Projektion später stimmt.
  await page.evaluate(() => BAO.store.commit('Test: Lautschrift zurück', (draft) => {
    const lex = draft.lexemes.filter((l) => l.term === 'stage')[0];
    if (lex) lex.pronunciation = '[sta\u0292]';
  }));

  /* --- 4. Wortbank zusammenstellen ---------------------------------------- */
  section('4. Wortbank zusammenstellen');
  const bankId = await page.evaluate(() => {
    let id = '';
    BAO.store.commit('Test: Wortbank', (draft) => {
      const bank = BAO.schema.makeBank({
        subjectId: 'sub_fr', groupId: 'grp_fr9b', title: 'Testbank Bewerbung', scene: 'Rollenspiel', defaultLevel: 2,
        sections: [
          BAO.schema.makeSection({ title: 'Wortschatz', items: [] }),
          BAO.schema.makeSection({ title: 'Redemittel', layout: 'starters', items: [] })
        ]
      });
      const lexemes = draft.lexemes.filter((l) => l.groupId === 'grp_fr9b').slice(0, 9);
      bank.sections[0].items = lexemes.map((l) => BAO.schema.makeBankItem({ kind: 'lex', refId: l.id }));
      const starters = draft.starters.filter((s) => s.groupId === 'grp_fr9b').slice(0, 6);
      bank.sections[1].items = starters.map((s) => BAO.schema.makeBankItem({ kind: 'starter', refId: s.id }));
      draft.banks.push(bank);
      id = bank.id;
    });
    return id;
  });
  check('Wortbank mit zwei Abschnitten angelegt', !!bankId);

  // Duplizieren über die Oberfläche
  await page.evaluate((id) => BAO.app.go('wortbank/' + id), bankId);
  await page.waitForTimeout(250);
  await page.click('button:has-text("Duplizieren")');
  await page.waitForTimeout(250);
  check('Wortbank dupliziert',
    await page.evaluate(() => BAO.store.getState().banks.some((b) => b.title.includes('(Kopie)'))));

  // Reihenfolge per Ziehen ändern
  await page.evaluate((id) => BAO.app.go('wortbank/' + id), bankId);
  await page.waitForTimeout(300);
  const orderBefore = await page.evaluate((id) =>
    BAO.select.bank(BAO.store.getState(), id).sections[0].items.map((i) => i.refId), bankId);
  await page.locator('.bsection .bitem').first().dragTo(page.locator('.bsection .bitem').nth(3));
  await page.waitForTimeout(300);
  const orderAfter = await page.evaluate((id) =>
    BAO.select.bank(BAO.store.getState(), id).sections[0].items.map((i) => i.refId), bankId);
  check('Reihenfolge per Ziehen und Ablegen geändert',
    orderBefore.join() !== orderAfter.join() && orderBefore.length === orderAfter.length,
    orderBefore.slice(0, 4).join(',') + ' → ' + orderAfter.slice(0, 4).join(','));

  // Eintrag aus dem Bestand hinzufügen
  const addedByClick = await page.evaluate((id) => {
    const count = () => BAO.select.bankItemCount(BAO.select.bank(BAO.store.getState(), id));
    const before = count();
    const button = Array.prototype.find.call(document.querySelectorAll('.picker__item'),
      (b) => b.dataset.inBank === 'false');
    if (!button) return { error: 'kein hinzufügbarer Eintrag' };
    button.click();
    return { before, after: count() };
  }, bankId);
  check('Eintrag aus dem Bestand per Klick hinzugefügt',
    !addedByClick.error && addedByClick.after === addedByClick.before + 1, JSON.stringify(addedByClick));

  /* --- 5. Projektion ------------------------------------------------------ */
  section('5. Projektion, Unterstützungsstufen und Navigation');
  await page.evaluate((id) => { BAO.session.start(id, {}); BAO.app.go('projektion'); }, bankId);
  await page.waitForTimeout(400);
  await page.evaluate(() => { BAO.output.openOverlay(); BAO.session.renderAll({ reason: 'overlay-opened' }); });
  await page.waitForTimeout(400);

  check('Vollbildfläche geöffnet', await page.isVisible('.stage-overlay .bao-stage'));

  await page.evaluate(() => BAO.toast.show('Diese Meldung darf niemand sehen.'));
  await page.waitForTimeout(150);
  check('Kurzmeldungen erscheinen nicht auf der Projektionsfläche',
    (await page.isVisible('.toast')) === false);

  check('keine Bedienelemente in der Projektion',
    await page.evaluate(() => document.querySelectorAll('.stage-overlay button, .stage-overlay input').length === 0));
  const deckInfo = await page.evaluate(() => {
    const deck = BAO.session.getDeck();
    return { slides: deck.slides.length, sections: deck.sections.length };
  });
  check('Wortbank ergibt mindestens zwei Seiten', deckInfo.slides >= 2, JSON.stringify(deckInfo));

  const levels = {};
  for (const level of [1, 2, 3]) {
    await page.evaluate((l) => BAO.session.setLevel(l), level);
    await page.waitForTimeout(250);
    levels[level] = await page.evaluate(() => {
      const body = document.querySelector('.stage-overlay .stage__body');
      return {
        text: body.textContent.trim().length,
        lines: body.querySelectorAll('.pitem__line').length,
        layout: body.dataset.layout,
        overflow: body.scrollHeight > body.clientHeight + 1
      };
    });
    await page.screenshot({ path: join(shotDir, 'stufe-' + level + '.png') });
  }
  check('Stufe 1 zeigt nur Impulse', levels[1].lines === 0, JSON.stringify(levels[1]));
  check('Stufe 2 zeigt Chunks', levels[2].lines > 0 && levels[2].lines <= levels[3].lines);
  check('Stufe 3 zeigt mehr Hilfen als Stufe 2', levels[3].lines > levels[2].lines,
    levels[2].lines + ' vs. ' + levels[3].lines);
  check('keine Stufe läuft über den Bildschirm hinaus',
    !levels[1].overflow && !levels[2].overflow && !levels[3].overflow);

  // Einzelne Hilfe ausblenden
  const toggled = await page.evaluate(() => {
    BAO.session.setLevel(3);
    const before = document.querySelectorAll('.stage-overlay .pitem__de').length;
    BAO.session.setField('translation', false);
    const after = document.querySelectorAll('.stage-overlay .pitem__de').length;
    return { before, after };
  });
  check('einzelne Hilfe lässt sich gezielt ausblenden', toggled.after < toggled.before,
    JSON.stringify(toggled));
  await page.evaluate(() => BAO.session.setLevel(2));
  await page.waitForTimeout(200);

  // Manuell blättern
  const nav = await page.evaluate(async () => {
    BAO.session.goTo(0);
    const first = BAO.session.getState().index;
    BAO.session.next(false);
    const second = BAO.session.getState().index;
    BAO.session.prev();
    const back = BAO.session.getState().index;
    BAO.session.goTo(BAO.session.totalSlides() - 1);
    const atEnd = BAO.session.getState().index;
    const advancedPastEnd = BAO.session.next(false);
    return { first, second, back, atEnd, advancedPastEnd, total: BAO.session.totalSlides() };
  });
  check('manuelles Vor- und Zurückblättern', nav.second === 1 && nav.back === 0);
  check('kein Überspringen über das Ende hinaus', nav.advancedPastEnd === false && nav.atEnd === nav.total - 1);

  // Tastatursteuerung
  await page.evaluate(() => BAO.session.goTo(0));
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(120);
  check('Tastatur: Pfeil rechts blättert weiter',
    await page.evaluate(() => BAO.session.getState().index === 1));
  await page.keyboard.press('b');
  await page.waitForTimeout(120);
  check('Tastatur: B leert den Bildschirm',
    await page.evaluate(() => document.querySelector('.stage-overlay .bao-stage').dataset.blank === 'true'));
  await page.keyboard.press('b');
  await page.waitForTimeout(120);

  // Automatisches Weiterschalten
  const auto = await page.evaluate(async () => {
    BAO.session.goTo(0);
    BAO.session.setSeconds(5);
    const started = BAO.session.play();
    const playing = BAO.session.getState().auto.playing;
    BAO.session.pause();
    const paused = BAO.session.getState().auto.playing;
    return { started, playing, paused };
  });
  check('Automatik startet und pausiert', auto.started && auto.playing && auto.paused === false);

  const autoRun = await page.evaluate(() => new Promise((done) => {
    BAO.session.goTo(0);
    BAO.session.setSeconds(5);
    const startIndex = BAO.session.getState().index;
    BAO.session.play();
    // Die Automatik richtet sich nach der Uhr. Damit der Test nicht wartet,
    // geht die Uhr für diesen Augenblick 4,7 Sekunden vor.
    const realNow = Date.now;
    Date.now = () => realNow.call(Date) + 4700;
    setTimeout(() => {
      const result = { startIndex, nowIndex: BAO.session.getState().index };
      BAO.session.pause();
      Date.now = realNow;
      done(result);
    }, 900);
  }));
  check('Automatik schaltet einen Abschnitt weiter', autoRun.nowIndex > autoRun.startIndex,
    JSON.stringify(autoRun));

  // Abschreibmodus
  const copyMode = await page.evaluate(() => {
    BAO.session.toggleCopyMode();
    const active = BAO.session.getState().copyMode;
    const blocked = BAO.session.play();
    BAO.session.toggleCopyMode();
    return { active, blocked };
  });
  check('Abschreibmodus hält die Automatik an', copyMode.active && copyMode.blocked === false);

  // Fokusmodus
  const focus = await page.evaluate(() => {
    const before = BAO.session.getDeck().sections.length;
    const sectionId = BAO.session.currentSlide().sectionId;
    BAO.session.toggleFocus(sectionId);
    const during = BAO.session.getDeck().sections.length;
    const flag = document.querySelector('.stage-overlay .bao-stage').dataset.focus;
    BAO.session.toggleFocus(sectionId);
    return { before, during, flag, after: BAO.session.getDeck().sections.length };
  });
  check('Fokusmodus zeigt nur einen Abschnitt',
    focus.during === 1 && focus.flag === 'true' && focus.after === focus.before, JSON.stringify(focus));

  // Live-Hilfe
  const live = await page.evaluate(() => {
    BAO.session.play();
    BAO.session.addLive({ type: 'starter', text: 'Autrement dit, ___.', translation: 'Anders gesagt …' });
    const paused = BAO.session.getState().auto.playing === false;
    const slide = BAO.session.currentSlide();
    const visible = document.querySelector('.stage-overlay .pitem--live') !== null;
    return { paused, visible, section: slide ? slide.sectionId : '', count: BAO.session.getState().live.length };
  });
  check('Live-Hilfe erscheint sofort', live.visible && live.count === 1, JSON.stringify(live));
  check('Live-Hilfe pausiert die Automatik', live.paused);
  await page.screenshot({ path: join(shotDir, 'live-hilfe.png') });

  const liveSaved = await page.evaluate(() => {
    const item = BAO.session.getState().live[0];
    const before = BAO.store.getState().starters.length;
    BAO.store.commit('Test: Live gespeichert', (draft) => {
      draft.starters.push(BAO.schema.makeStarter({
        subjectId: 'sub_fr', groupId: 'grp_fr9b', text: item.text, translation: item.translation
      }));
    });
    BAO.session.removeLive(item.id);
    return { added: BAO.store.getState().starters.length === before + 1, remaining: BAO.session.getState().live.length };
  });
  check('Live-Hilfe lässt sich dauerhaft speichern', liveSaved.added && liveSaved.remaining === 0);

  /* --- 6. Beamerfenster --------------------------------------------------- */
  section('6. Eigenes Beamerfenster');
  const [beamer] = await Promise.all([
    context.waitForEvent('page').catch(() => null),
    page.evaluate(() => BAO.output.openWindow())
  ]);
  if (beamer) {
    await beamer.waitForTimeout(400);
    await page.evaluate(() => BAO.session.renderAll({ reason: 'window-opened' }));
    await beamer.waitForTimeout(300);
    const mirrored = await beamer.evaluate(() => {
      const stage = document.querySelector('.bao-stage');
      return {
        exists: !!stage,
        styled: !!document.getElementById('bao-stage-style'),
        title: (document.querySelector('.stage__title') || {}).textContent || '',
        items: document.querySelectorAll('.pitem').length
      };
    });
    check('Beamerfenster zeigt die Bühne', mirrored.exists && mirrored.items > 0, JSON.stringify(mirrored));
    check('Beamerfenster ist eigenständig formatiert', mirrored.styled);
    await beamer.screenshot({ path: join(shotDir, 'beamerfenster.png') });

    await page.evaluate(() => BAO.session.goTo(0));
    await beamer.waitForTimeout(250);
    const synced = await beamer.evaluate(() => (document.querySelector('.stage__pos') || {}).textContent || '');
    check('Beamerfenster folgt der Steuerung', synced.trim().startsWith('1'), synced);
    await page.evaluate(() => BAO.output.closeWindow());
    await page.waitForTimeout(200);
    check('Beamerfenster lässt sich schließen',
      await page.evaluate(() => BAO.output.isWindowOpen() === false));
  } else {
    check('Beamerfenster konnte geöffnet werden', false, 'kein zweites Fenster erhalten');
  }

  /* --- 7. Verschiedene Fenstergrößen -------------------------------------- */
  section('7. Projektion bei verschiedenen Auflösungen');
  const sizes = [[1920, 1080], [1366, 768], [1280, 800], [1024, 640], [800, 600]];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
    await page.evaluate(() => BAO.session.renderAll({ reason: 'resize' }));
    await page.waitForTimeout(200);
    const report = await page.evaluate(() => {
      const deck = BAO.session.getDeck();
      const body = document.querySelector('.stage-overlay .stage__body');
      const results = [];
      for (let i = 0; i < deck.slides.length; i++) {
        BAO.session.goTo(i);
        results.push(body.scrollHeight > body.clientHeight + 1);
      }
      BAO.session.goTo(0);
      const term = document.querySelector('.stage-overlay .pitem__term, .stage-overlay .pitem__starter');
      return {
        slides: deck.slides.length,
        overflow: results.some(Boolean),
        fontSize: term ? parseFloat(getComputedStyle(term).fontSize) : 0
      };
    });
    check(width + '×' + height + ': nichts wird abgeschnitten', !report.overflow,
      report.slides + ' Seiten');
    check(width + '×' + height + ': Schrift bleibt groß genug',
      report.fontSize >= Math.min(20, height / 34), Math.round(report.fontSize) + ' px');
    await page.screenshot({ path: join(shotDir, 'projektion-' + width + 'x' + height + '.png') });
  }
  await page.setViewportSize({ width: 1600, height: 950 });
  await page.evaluate(() => { BAO.output.closeOverlay(); BAO.session.renderAll({ reason: 'overlay-closed' }); });

  /* --- 8. Schuljahreswechsel ---------------------------------------------- */
  section('8. Lerngruppe ins nächste Schuljahr übernehmen');
  const before = await page.evaluate(() => {
    const state = BAO.store.getState();
    const group = BAO.select.group(state, 'grp_fr9b');
    return {
      grade: group.grade,
      year: group.schoolYear,
      lexemes: BAO.select.lexemesOfGroup(state, 'grp_fr9b').length,
      history: (group.history || []).length,
      counts: BAO.select.statusCounts(state, 'grp_fr9b'),
      openUnits: BAO.select.unitsOfGroup(state, 'grp_fr9b').filter((u) => u.status === 'current').length
    };
  });

  // Über die Oberfläche, damit genau der Weg getestet wird, den die Lehrkraft geht.
  await page.evaluate(() => BAO.app.go('verwaltung'));
  await page.waitForTimeout(250);
  await page.click('.grp:has(.grp__name:text-is("9b")) button:has-text("Ins nächste Schuljahr")');
  await page.waitForSelector('.modal');
  await page.screenshot({ path: join(shotDir, 'schuljahreswechsel.png') });
  await page.click('.modal button:has-text("Übernehmen")');
  await page.waitForTimeout(350);

  const after = await page.evaluate(() => {
    const state = BAO.store.getState();
    const group = BAO.select.group(state, 'grp_fr9b');
    return {
      grade: group.grade,
      year: group.schoolYear,
      lexemes: BAO.select.lexemesOfGroup(state, 'grp_fr9b').length,
      history: (group.history || []).length,
      counts: BAO.select.statusCounts(state, 'grp_fr9b'),
      openUnits: BAO.select.unitsOfGroup(state, 'grp_fr9b').filter((u) => u.status === 'current').length
    };
  });

  check('Jahrgangsstufe erhöht', after.grade === before.grade + 1, before.grade + ' → ' + after.grade);
  check('Schuljahr fortgeschrieben', after.year !== before.year, before.year + ' → ' + after.year);
  check('Wortschatz wird nicht dupliziert', after.lexemes === before.lexemes,
    before.lexemes + ' → ' + after.lexemes);
  check('nichts bleibt auf „neu eingeführt“ stehen', after.counts.new === 0, JSON.stringify(after.counts));
  check('gesicherter und aufzufrischender Bestand wächst',
    after.counts.core + after.counts.revisit > before.counts.core + before.counts.revisit,
    JSON.stringify(before.counts) + ' → ' + JSON.stringify(after.counts));
  check('Einträge der letzten Reihe stehen auf „wieder aufgreifen“', after.counts.revisit > 0);
  check('laufende Reihen wurden abgeschlossen', after.openUnits === 0, String(after.openUnits));
  check('Verlauf festgehalten', after.history === before.history + 1);

  /* --- 9. Rückgängig ------------------------------------------------------ */
  section('9. Rückgängig machen');
  const undo = await page.evaluate(() => {
    const grade = () => BAO.select.group(BAO.store.getState(), 'grp_fr9b').grade;
    const start = grade();
    BAO.store.undo();
    const undone = grade();
    BAO.store.redo();
    const redone = grade();
    return { start, undone, redone };
  });
  check('Rückgängig stellt den vorherigen Stand her', undo.undone === undo.start - 1, JSON.stringify(undo));
  check('Wiederherstellen funktioniert', undo.redone === undo.start);

  /* --- 10. Export und Import ---------------------------------------------- */
  section('10. Export, Import und Zusammenführen');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(() => BAO.backup.exportToFile(BAO.store.getState()))
  ]);
  const exportPath = join(shotDir, 'export.json');
  await download.saveAs(exportPath);
  const exported = JSON.parse(await readFile(exportPath, 'utf8'));
  check('Export erzeugt eine Sicherungsdatei', exported.kind === 'boite-a-oublis.backup');
  check('Export enthält alle Bereiche',
    exported.data.lexemes.length > 0 && exported.data.banks.length > 0 && exported.data.starters.length > 0);

  const importResult = await page.evaluate(async (payload) => {
    // Bestand absichtlich verkleinern, danach aus der Sicherung wiederherstellen.
    BAO.store.commit('Test: Bestand geleert', (draft) => {
      draft.lexemes = draft.lexemes.slice(0, 3);
      draft.banks = [];
    });
    const reduced = BAO.store.getState().lexemes.length;
    const analysis = BAO.backup.analyse(payload, BAO.store.getState());
    if (!analysis.ok) return { error: analysis.errors.join('; ') };

    const merged = BAO.backup.merge(BAO.store.getState(), analysis.incoming);
    BAO.store.replaceState(merged.state, 'Test: zusammengeführt');
    const afterMerge = BAO.store.getState().lexemes.length;

    BAO.store.replaceState(analysis.incoming, 'Test: wiederhergestellt');
    const afterRestore = BAO.store.getState().lexemes.length;
    return { reduced, afterMerge, afterRestore, banks: BAO.store.getState().banks.length };
  }, await readFile(exportPath, 'utf8'));
  check('Import wird geprüft und angenommen', !importResult.error, importResult.error);
  check('Zusammenführen ergänzt fehlende Einträge',
    importResult.afterMerge > importResult.reduced, JSON.stringify(importResult));
  check('Wiederherstellen setzt den vollen Bestand zurück',
    importResult.afterRestore === exported.data.lexemes.length && importResult.banks === exported.data.banks.length,
    JSON.stringify(importResult));

  const badImport = await page.evaluate(() => {
    const before = BAO.store.getState().lexemes.length;
    const a = BAO.backup.analyse('{"foo":1}', BAO.store.getState());
    const b = BAO.backup.analyse('kein json', BAO.store.getState());
    return { rejectedA: a.ok === false, rejectedB: b.ok === false, unchanged: BAO.store.getState().lexemes.length === before };
  });
  check('fremde Dateien werden abgelehnt', badImport.rejectedA && badImport.rejectedB);
  check('abgelehnter Import verändert nichts', badImport.unchanged);

  // Import über die Oberfläche (Prüfdialog mit drei Möglichkeiten)
  await page.evaluate(() => BAO.app.go('daten'));
  await page.waitForTimeout(250);
  await page.evaluate((payload) => {
    const file = new File([payload], 'sicherung.json', { type: 'application/json' });
    BAO.views.data.handleBackupFile(file);
  }, await readFile(exportPath, 'utf8'));
  await page.waitForSelector('.modal');
  const dialogText = await page.textContent('.modal');
  check('Import-Dialog zeigt einen Vergleich', dialogText.includes('Wortschatzeinträge'));
  check('Import-Dialog bietet Wiederherstellen, Zusammenführen und Abbrechen',
    dialogText.includes('Zusammenführen') && dialogText.includes('Wiederherstellen') && dialogText.includes('Abbrechen'));
  await page.screenshot({ path: join(shotDir, 'import-dialog.png') });
  await page.click('.modal button:has-text("Abbrechen")');
  await page.waitForTimeout(200);
  check('Abbrechen lässt den Bestand unangetastet',
    await page.evaluate(() => document.querySelector('.modal') === null));

  // Live-Hilfe über die Kopfzeile
  await page.evaluate(() => { BAO.session.start('', {}); BAO.app.openLiveHelp(); });
  await page.waitForSelector('.modal input');
  await page.fill('.modal input >> nth=0', 'Ça dépend de ___.');
  await page.click('.modal button:has-text("Einblenden")');
  await page.waitForTimeout(300);
  check('Live-Hilfe aus der Kopfzeile landet in der Projektion',
    await page.evaluate(() => BAO.session.getState().live.length === 1
      && BAO.app.currentRoute().path === 'projektion'));
  await page.evaluate(() => { BAO.session.clearLive(); BAO.session.stop(); });

  /* --- 11. CSV ------------------------------------------------------------ */
  section('11. CSV-Import');
  const csv = await page.evaluate(() => {
    const text = 'Zielwort;Deutsch;Wortverbindung;Status\n'
      + 'le rendez-vous;der Termin;prendre un rendez-vous;neu\n'
      + 'la réunion;die Besprechung;participer à une réunion;aktiv\n';
    const parsed = BAO.csv.parse(text);
    const mapping = BAO.csv.guessMapping(parsed.rows[0]);
    const result = BAO.csv.toLexemes(parsed.rows.slice(1), mapping, {
      subjectId: 'sub_fr', groupId: 'grp_fr9b', status: 'new'
    }, []);
    return {
      delimiter: parsed.delimiter,
      mapped: Object.keys(mapping).sort(),
      entries: result.entries.map((e) => ({ term: e.term, translation: e.translation, status: e.status }))
    };
  });
  check('CSV-Trennzeichen erkannt', csv.delimiter === ';');
  check('CSV-Spalten automatisch zugeordnet',
    ['status', 'term', 'translation'].every((f) => csv.mapped.includes(f)), csv.mapped.join(','));
  check('CSV-Zeilen werden zu Einträgen',
    csv.entries.length === 2 && csv.entries[0].term === 'le rendez-vous' && csv.entries[1].status === 'active',
    JSON.stringify(csv.entries));

  /* --- 12. Dauerhaftigkeit ------------------------------------------------ */
  section('12. Daten nach einem Neustart');
  const marker = 'Testwort ' + Date.now();
  await page.evaluate((term) => {
    BAO.store.commit('Test: Merkeintrag', (draft) => {
      draft.lexemes.push(BAO.schema.makeLexeme({ subjectId: 'sub_fr', groupId: 'grp_fr9b', term: term }));
    });
    BAO.store.flush();
  }, marker);
  await page.reload();
  await page.waitForFunction(() => window.BAO && window.BAO.store && window.BAO.store.getState());
  const persisted = await page.evaluate((term) => ({
    found: BAO.store.getState().lexemes.some((l) => l.term === term),
    total: BAO.store.getState().lexemes.length
  }), marker);
  check('Daten sind nach dem Neuladen noch da', persisted.found, JSON.stringify(persisted));

  /* --- 12b. Genusfarben der Artikel --------------------------------------- */
  section('12b. Artikel farbig nach Genus');
  const genusLogic = await page.evaluate(() => {
    const state = BAO.store.getState();
    const pick = (term) => state.lexemes.filter((l) => l.term === term)[0];
    return {
      stage: BAO.ui.genderOf(pick('stage')),              // le, m.
      entreprise: BAO.ui.genderOf(pick('entreprise')),    // l’, f.
      responsable: BAO.ui.genderOf(pick('responsable')),  // le / la
      horaires: BAO.ui.genderOf(pick('horaires')),        // les, m. pl.
      englisch: BAO.ui.genderOf(pick('social media')),    // ohne Artikel
      deutschDer: BAO.ui.genderOf({ article: 'der', term: 'Vertrag' }),
      deutschDie: BAO.ui.genderOf({ article: 'die', term: 'Bewerbung' }),
      deutschDas: BAO.ui.genderOf({ article: 'das', term: 'Praktikum' })
    };
  });
  check('maskulin am Artikel erkannt', genusLogic.stage === 'm', genusLogic.stage);
  check('feminin über den Formhinweis erkannt („l’“ + f.)', genusLogic.entreprise === 'f', genusLogic.entreprise);
  check('doppelte Form „le / la“ erkannt', genusLogic.responsable === 'mf', genusLogic.responsable);
  check('Plural greift auf den Formhinweis zurück', genusLogic.horaires === 'm', genusLogic.horaires);
  check('ohne Anhaltspunkt keine Farbe', genusLogic.englisch === '', genusLogic.englisch);
  check('deutsche Artikel der/die/das erkannt',
    genusLogic.deutschDer === 'm' && genusLogic.deutschDie === 'f' && genusLogic.deutschDas === 'n',
    JSON.stringify(genusLogic));

  await page.evaluate(() => {
    BAO.app.setContext('sub_fr', 'grp_fr9b');
    BAO.session.start('bnk_fr_stage', { level: 2 });
    BAO.app.go('projektion');
    BAO.output.openOverlay();
    BAO.session.renderAll({ reason: 'overlay-opened' });
  });
  await page.waitForTimeout(500);

  function rgb(value) {
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(value || '');
    return m ? { r: +m[1], g: +m[2], b: +m[3] } : null;
  }

  const stageColours = await page.evaluate(() => {
    const read = (gender) => {
      const el = document.querySelector('.stage-overlay .art__part[data-gender="' + gender + '"]');
      return el ? { text: el.textContent, color: getComputedStyle(el).color } : null;
    };
    return { m: read('m'), f: read('f'), plain: document.querySelectorAll('.stage-overlay .art__part:not([data-gender])').length };
  });
  const mColour = stageColours.m && rgb(stageColours.m.color);
  const fColour = stageColours.f && rgb(stageColours.f.color);
  check('maskuliner Artikel wird in der Projektion blau dargestellt',
    !!mColour && mColour.b > mColour.r + 40, JSON.stringify(stageColours.m));
  check('femininer Artikel wird in der Projektion rot dargestellt',
    !!fColour && fColour.r > fColour.b + 40, JSON.stringify(stageColours.f));
  await page.screenshot({ path: join(shotDir, 'genusfarben.png') });

  const darkColours = await page.evaluate(() => {
    BAO.session.setTheme('dark');
    const read = (gender) => {
      const el = document.querySelector('.stage-overlay .art__part[data-gender="' + gender + '"]');
      return el ? getComputedStyle(el).color : '';
    };
    const bg = getComputedStyle(document.querySelector('.stage-overlay .bao-stage')).backgroundColor;
    const result = { m: read('m'), f: read('f'), bg: bg };
    BAO.session.setTheme('light');
    return result;
  });
  const darkM = rgb(darkColours.m);
  const darkF = rgb(darkColours.f);
  check('auf dunklem Grund bleiben die Genusfarben hell genug',
    !!darkM && !!darkF && darkM.b > 180 && darkF.r > 180, JSON.stringify(darkColours));
  check('auch aufgehellt bleibt blau blau und rot rot',
    darkM.b > darkM.r + 40 && darkF.r > darkF.b + 40, JSON.stringify(darkColours));

  await page.evaluate(() => { BAO.output.closeOverlay(); BAO.app.go('wortschatz'); });
  await page.waitForTimeout(400);
  const listColours = await page.evaluate(() => {
    const read = (gender) => {
      const el = document.querySelector('.lex__term .art__part[data-gender="' + gender + '"]');
      return el ? getComputedStyle(el).color : '';
    };
    return { m: read('m'), f: read('f') };
  });
  const listM = rgb(listColours.m);
  const listF = rgb(listColours.f);
  check('gleiche Genusfarben in der Wortschatzliste',
    !!listM && !!listF && listM.b > listM.r + 40 && listF.r > listF.b + 40, JSON.stringify(listColours));

  /* --- 12c. Tafel ---------------------------------------------------------- */
  section('12c. Tafel: die einfache Grundform');
  await page.evaluate(() => { BAO.app.setContext('sub_fr', 'grp_fr9b'); BAO.app.go('tafeln'); });
  await page.waitForTimeout(300);
  check('Beispieltafel vorhanden', await page.evaluate(() => BAO.store.getState().boards.length >= 1),
    String(await page.evaluate(() => BAO.store.getState().boards.length)));

  await page.click('button:has-text("Neue Tafel")');
  await page.waitForSelector('.modal');
  await page.fill('.modal input >> nth=0', 'Prüftafel');
  await page.click('.modal button:text-is("Anlegen und öffnen")');
  await page.waitForTimeout(500);
  const boardId = await page.evaluate(() => BAO.board.getState().boardId);
  check('Tafel angelegt und geöffnet', !!boardId && await page.evaluate(() => BAO.board.isActive()));
  check('leere Tafel lädt zum Doppelklick ein',
    (await page.textContent('.stage-frame')).includes('Doppelklick'));

  // Anlegen unmittelbar auf der Fläche
  const frameBox = await page.locator('.stage-frame').boundingBox();
  await page.mouse.dblclick(frameBox.x + frameBox.width * 0.3, frameBox.y + frameBox.height * 0.3);
  await page.waitForTimeout(250);
  check('Doppelklick öffnet die Eingabe auf der Fläche',
    await page.locator('.stage-frame .bcomposer__input').count() === 1);
  await page.keyboard.type('la craie');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);

  // Ein ganzer Satz – dieselbe Bedienung, dieselbe Darstellung
  await page.mouse.dblclick(frameBox.x + frameBox.width * 0.62, frameBox.y + frameBox.height * 0.68);
  await page.waitForTimeout(250);
  await page.keyboard.type('Je voudrais expliquer que ___.');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);

  const boardCreated = await page.evaluate(() => {
    const state = BAO.store.getState();
    const board = BAO.select.board(state, BAO.board.getState().boardId);
    const word = state.lexemes.filter((l) => l.term === 'la craie')[0];
    const sentence = state.lexemes.filter((l) => l.term === 'Je voudrais expliquer que ___.')[0];
    const classes = BAO.util.$$('.stage-frame .bcard').map((n) => n.className);
    return {
      wordInStock: !!word,
      sentenceInStock: !!sentence,
      onBoard: board.items.length,
      sameGroup: !!word && word.groupId === board.groupId && word.subjectId === board.subjectId,
      classes: classes,
      gaps: document.querySelectorAll('.stage-frame .bcard .gap').length
    };
  });
  check('auf der Fläche angelegtes Wort steht im Bestand', boardCreated.wordInStock);
  check('ein ganzer Satz entsteht genauso', boardCreated.sentenceInStock);
  check('beide liegen auf der Tafel', boardCreated.onBoard === 2, String(boardCreated.onBoard));
  check('neues Element gehört der Lerngruppe des Fachs', boardCreated.sameGroup);
  check('Wort und Satz sind auf der Tafel dieselbe Art von Element',
    boardCreated.classes.length === 2 && boardCreated.classes.every((c) => c.trim() === 'bcard'),
    boardCreated.classes.join(' | '));
  check('Leerstellen werden auch auf der Tafel als Linie gezeigt', boardCreated.gaps === 1, String(boardCreated.gaps));

  // Verschieben in der Vorschau
  const firstCard = page.locator('.stage-frame .bcard').first();
  const cardId = await firstCard.getAttribute('data-item-id');
  const cardBox = await firstCard.boundingBox();
  const posBefore = await page.evaluate((id) => {
    const board = BAO.select.board(BAO.store.getState(), BAO.board.getState().boardId);
    return board.items.filter((i) => i.id === id)[0];
  }, cardId);
  await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(cardBox.x + cardBox.width / 2 + 150, cardBox.y + cardBox.height / 2 + 90, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(350);
  const posAfter = await page.evaluate((id) => {
    const board = BAO.select.board(BAO.store.getState(), BAO.board.getState().boardId);
    return board.items.filter((i) => i.id === id)[0];
  }, cardId);
  check('Ziehen verschiebt das Element dauerhaft',
    Math.abs(posAfter.x - posBefore.x) > 0.03 && Math.abs(posAfter.y - posBefore.y) > 0.03,
    JSON.stringify(posBefore) + ' -> ' + JSON.stringify(posAfter));
  check('die Position bleibt innerhalb der Fläche',
    posAfter.x >= 0 && posAfter.x <= 1 && posAfter.y >= 0 && posAfter.y <= 1, JSON.stringify(posAfter));

  // Verschieben und Anlegen im eigenen Beamerfenster
  const [boardBeamer] = await Promise.all([
    context.waitForEvent('page').catch(() => null),
    page.evaluate(() => BAO.output.openWindow())
  ]);
  if (boardBeamer) {
    await boardBeamer.setViewportSize({ width: 1280, height: 760 });
    await boardBeamer.waitForTimeout(500);
    check('Beamerfenster zeigt dieselbe Tafel',
      await boardBeamer.locator('.bcard').count() === 2,
      String(await boardBeamer.locator('.bcard').count()));

    const beamerCard = boardBeamer.locator('.bcard').first();
    const beamerId = await beamerCard.getAttribute('data-item-id');
    const beamerBox = await beamerCard.boundingBox();
    const beforeBeamer = await page.evaluate((id) => {
      const board = BAO.select.board(BAO.store.getState(), BAO.board.getState().boardId);
      return board.items.filter((i) => i.id === id)[0].x;
    }, beamerId);
    await boardBeamer.mouse.move(beamerBox.x + beamerBox.width / 2, beamerBox.y + beamerBox.height / 2);
    await boardBeamer.mouse.down();
    await boardBeamer.mouse.move(beamerBox.x + beamerBox.width / 2 - 220, beamerBox.y + beamerBox.height / 2 + 120, { steps: 10 });
    await boardBeamer.mouse.up();
    await page.waitForTimeout(400);
    const afterBeamer = await page.evaluate((id) => {
      const board = BAO.select.board(BAO.store.getState(), BAO.board.getState().boardId);
      return board.items.filter((i) => i.id === id)[0].x;
    }, beamerId);
    check('Ziehen funktioniert auch auf dem Beamerbild',
      Math.abs(afterBeamer - beforeBeamer) > 0.05, beforeBeamer + ' -> ' + afterBeamer);
    const mirroredLeft = await page.evaluate((id) => {
      const node = document.querySelector('.stage-frame .bcard[data-item-id="' + id + '"]');
      return node ? parseFloat(node.style.left) / 100 : -1;
    }, beamerId);
    check('die Vorschau folgt dem Beamerbild', Math.abs(mirroredLeft - afterBeamer) < 0.06,
      mirroredLeft + ' vs ' + afterBeamer);

    const stageBox = await boardBeamer.locator('.stage__body').boundingBox();
    await boardBeamer.mouse.dblclick(stageBox.x + stageBox.width * 0.82, stageBox.y + stageBox.height * 0.2);
    await boardBeamer.waitForTimeout(250);
    check('im Beamerfenster öffnet sich die Eingabe',
      await boardBeamer.locator('.bcomposer__input').count() === 1);
    await boardBeamer.keyboard.type('le tableau');
    await boardBeamer.keyboard.press('Enter');
    await page.waitForTimeout(400);
    check('unmittelbar am Beamer angelegtes Element steht im Bestand',
      await page.evaluate(() => BAO.store.getState().lexemes.some((l) => l.term === 'le tableau')));
    await boardBeamer.screenshot({ path: join(shotDir, 'tafel-beamer.png') });
    await page.evaluate(() => BAO.output.closeWindow());
    await page.waitForTimeout(250);
  } else {
    check('Beamerfenster für die Tafel konnte geöffnet werden', false, 'kein zweites Fenster erhalten');
  }

  // Später ergänzen: aus dem Text wird ein vollständiger Eintrag
  const enriched = await page.evaluate(() => {
    const state = BAO.store.getState();
    const lex = state.lexemes.filter((l) => l.term === 'la craie')[0];
    const bareBefore = BAO.select.isBareEntry(lex);
    BAO.store.commit('Prüfung: ergänzen', (draft) => {
      const target = BAO.select.lexeme(draft, lex.id);
      target.term = 'craie';
      target.article = 'la';
      target.translation = 'die Kreide';
      const board = BAO.select.board(draft, BAO.board.getState().boardId);
      board.showTranslation = true;
    });
    return { bareBefore: bareBefore, bareAfter: BAO.select.isBareEntry(BAO.select.lexeme(BAO.store.getState(), lex.id)) };
  });
  await page.waitForTimeout(350);
  check('ein nur getipptes Element gilt als „nur Text“', enriched.bareBefore && !enriched.bareAfter,
    JSON.stringify(enriched));
  const afterEnrich = await page.evaluate(() => ({
    article: (document.querySelector('.stage-frame .bcard .art__part[data-gender="f"]') || {}).textContent || '',
    german: BAO.util.$$('.stage-frame .bcard__de').map((n) => n.textContent)
  }));
  check('ergänzter Artikel erscheint farbig auf der Tafel', afterEnrich.article === 'la', afterEnrich.article);
  check('ergänzte Übersetzung lässt sich einblenden',
    afterEnrich.german.includes('die Kreide'), afterEnrich.german.join(' | '));

  // Vorhandene Satzanfänge liegen gleichberechtigt daneben
  const placed = await page.evaluate(() => {
    const state = BAO.store.getState();
    const starter = BAO.select.startersOfGroup(state, 'grp_fr9b', 'sub_fr')[0];
    BAO.board.place('starter', starter.id);
    return starter.id;
  });
  await page.waitForTimeout(350);
  check('ein vorhandener Satzanfang lässt sich auf die Tafel legen',
    await page.evaluate((id) => {
      const board = BAO.select.board(BAO.store.getState(), BAO.board.getState().boardId);
      return board.items.some((i) => i.kind === 'starter' && i.refId === id);
    }, placed));
  check('auch er ist auf der Fläche ein Element wie jedes andere',
    await page.evaluate(() => BAO.util.$$('.stage-frame .bcard')
      .every((n) => n.className.trim() === 'bcard')));

  // Tastatur: rücken, vergrößern, von der Tafel nehmen
  const keyboard = await page.evaluate(async (id) => {
    BAO.board.select(id);
    const board = () => BAO.select.board(BAO.store.getState(), BAO.board.getState().boardId);
    const item = () => board().items.filter((i) => i.id === id)[0];
    const startX = item().x;
    const startScale = item().scale;
    const fire = (key) => document.dispatchEvent(new KeyboardEvent('keydown', { key: key, bubbles: true, cancelable: true }));
    fire('ArrowRight');
    const afterMove = item().x;
    fire('+');
    const afterScale = item().scale;
    fire('Delete');
    return {
      moved: afterMove - startX,
      scaled: afterScale - startScale,
      stillOnBoard: !!item(),
      stillInStock: !!BAO.select.lexeme(BAO.store.getState(), (BAO.store.getState().lexemes.filter((l) => l.term === 'craie')[0] || {}).id)
    };
  }, cardId);
  check('Pfeiltaste rückt das ausgewählte Element', keyboard.moved > 0.005, String(keyboard.moved));
  check('Plustaste vergrößert es', keyboard.scaled > 0.05, String(keyboard.scaled));
  check('Entf nimmt es von der Tafel', !keyboard.stillOnBoard);
  check('der Eintrag selbst bleibt im Bestand', keyboard.stillInStock);

  // Ordnen
  const arranged = await page.evaluate(() => {
    BAO.board.arrange();
    const board = BAO.select.board(BAO.store.getState(), BAO.board.getState().boardId);
    return board.items.map((i) => [Math.round(i.x * 1000) / 1000, Math.round(i.y * 1000) / 1000]);
  });
  await page.waitForTimeout(250);
  check('„Ordnen“ verteilt die Elemente gleichmäßig',
    arranged.length > 1 && new Set(arranged.map((p) => p.join(','))).size === arranged.length,
    JSON.stringify(arranged));
  await page.screenshot({ path: join(shotDir, 'tafel.png') });

  // Eine Tafel gehört einer Lerngruppe – und damit einer Sprache
  await page.evaluate(() => {
    BAO.app.setContext('sub_fr', 'grp_fr9b');
    BAO.app.go('tafel/brd_en_debate');
  });
  await page.waitForTimeout(700);
  const aligned = await page.evaluate(() => {
    const state = BAO.store.getState();
    const context = BAO.select.context(state);
    const board = BAO.select.board(state, 'brd_en_debate');
    return {
      ctx: context.subject.id + '/' + context.group.id,
      board: board.subjectId + '/' + board.groupId
    };
  });
  check('eine geöffnete Tafel setzt den Arbeitskontext auf ihre Lerngruppe',
    aligned.ctx === aligned.board, JSON.stringify(aligned));
  const boardHead = await page.textContent('.view__title .sub');
  check('die Kopfzeile nennt Fach und Lerngruppe der Tafel',
    boardHead.includes('Englisch') && boardHead.includes('10a'), boardHead);

  await page.fill('.ctrl-card input[type="search"]', 'stage');
  await page.waitForTimeout(300);
  check('„Aus dem Bestand holen“ zeigt nur den Bestand dieser Lerngruppe',
    await page.evaluate(() => BAO.util.$$('.picker__item').length) === 0);

  check('ein Eintrag aus einer anderen Sprache lässt sich nicht auf die Tafel legen',
    await page.evaluate(() => {
      const count = () => BAO.select.board(BAO.store.getState(), 'brd_en_debate').items.length;
      const before = count();
      BAO.board.place('lex', 'lex_fr_8');
      return count() === before;
    }));

  // Was aus einem älteren Bestand doch fremd auf einer Tafel liegt, wird benannt
  await page.evaluate(() => {
    BAO.store.commit('Prüfung: fremdes Element', (draft) => {
      BAO.select.board(draft, 'brd_en_debate').items.push(
        BAO.schema.makeBoardItem({ kind: 'lex', refId: 'lex_fr_8', x: 0.5, y: 0.85 }));
    });
  });
  await page.waitForTimeout(450);
  check('ein fremdsprachiges Element wird in der Liste gekennzeichnet',
    await page.evaluate(() => BAO.util.$$('.belem .chip--warn').length) === 1,
    JSON.stringify(await page.evaluate(() => BAO.util.$$('.belem .chip--warn').map((n) => n.textContent))));

  // Der Wechsel der Lerngruppe oben verlässt eine Tafel, die nicht dazugehört
  await page.evaluate(() => BAO.app.setContext('sub_fr', 'grp_fr9b'));
  await page.waitForTimeout(700);
  check('ein Wechsel der Lerngruppe führt zurück zur Tafelübersicht',
    await page.evaluate(() => BAO.app.currentRoute().path === 'tafeln' && BAO.board.isActive() === false));

  // Anlegen mit ausdrücklicher Wahl von Fach und Lerngruppe
  await page.click('button:has-text("Neue Tafel")');
  await page.waitForSelector('.modal');
  const dialogLabels = await page.evaluate(() => BAO.util.$$('.modal .field > label').map((n) => n.textContent));
  check('beim Anlegen lassen sich Fach und Lerngruppe wählen',
    dialogLabels.some((l) => l.indexOf('Fach') === 0) && dialogLabels.some((l) => l.indexOf('Lerngruppe') === 0),
    dialogLabels.join(', '));
  await page.fill('.modal input >> nth=0', 'Tafel für Englisch');
  await page.selectOption('.modal select >> nth=0', 'sub_en');
  await page.waitForTimeout(250);
  check('der Fachwechsel füllt die Lerngruppen neu',
    await page.evaluate(() => BAO.util.$$('.modal select')[1].options[0].value) === 'grp_en10a');
  await page.click('.modal button:text-is("Anlegen und öffnen")');
  await page.waitForTimeout(700);
  const madeFor = await page.evaluate(() => {
    const state = BAO.store.getState();
    const board = BAO.select.board(state, BAO.board.getState().boardId);
    const context = BAO.select.context(state);
    return {
      board: board.subjectId + '/' + board.groupId,
      ctx: context.subject.id + '/' + context.group.id,
      title: board.title
    };
  });
  check('die neue Tafel gehört der gewählten Lerngruppe',
    madeFor.board === 'sub_en/grp_en10a' && madeFor.title === 'Tafel für Englisch', JSON.stringify(madeFor));
  check('der Arbeitskontext zieht mit', madeFor.ctx === madeFor.board, JSON.stringify(madeFor));

  await page.evaluate(() => { BAO.app.setContext('sub_fr', 'grp_fr9b'); BAO.app.go('tafeln'); });
  await page.waitForTimeout(400);

  // Einfache Grundform
  const modes = await page.evaluate(() => {
    const labels = () => BAO.util.$$('.rail__item .rail__label').map((n) => n.textContent);
    BAO.store.commit('Prüfung: Grundform', (d) => { d.settings.simpleMode = true; }, { undoable: false });
    BAO.app.renderView();
    const simple = labels();
    BAO.store.commit('Prüfung: vollständig', (d) => { d.settings.simpleMode = false; }, { undoable: false });
    BAO.app.renderView();
    return { simple: simple, full: labels() };
  });
  check('die einfache Grundform zeigt nur Tafeln, Elemente, Lerngruppen und Daten',
    modes.simple.includes('Tafeln') && modes.simple.includes('Elemente')
    && !modes.simple.includes('Wortbanken') && !modes.simple.includes('Satzanfänge'),
    modes.simple.join(', '));
  check('die vollständige Ansicht bringt alles zurück',
    modes.full.includes('Wortbanken') && modes.full.includes('Satzanfänge') && modes.full.includes('Tafeln'),
    modes.full.join(', '));

  // Eine Wortbank-Projektion löst die Tafel ab – es gibt nur eine Leinwand.
  await page.evaluate(() => BAO.session.start('bnk_fr_stage', { level: 2 }));
  await page.waitForTimeout(300);
  check('eine Wortbank-Projektion beendet die Tafel',
    await page.evaluate(() => BAO.board.isActive() === false && BAO.session.getState().active === true));

  /* --- 12d. Whiteboard: Handschrift mit Stift, Finger und Werkzeugen ------ */
  section('12d. Whiteboard: Handschrift mit Stift, Finger und Werkzeugen');
  await page.evaluate(() => { BAO.app.setContext('sub_fr', 'grp_fr9b'); BAO.app.go('whiteboards'); });
  await page.waitForTimeout(300);
  check('Beispiel-Whiteboard vorhanden', await page.evaluate(() => BAO.store.getState().whiteboards.length >= 1));
  check('Übersicht zeigt Kacheln mit Vorschau',
    await page.locator('.tile[data-whiteboard-id] canvas.wb-thumb').count() >= 1);

  await page.click('button:has-text("Neues Whiteboard")');
  await page.waitForSelector('.modal');
  await page.fill('.modal input >> nth=0', 'Prüf-Whiteboard');
  await page.selectOption('.modal select >> nth=2', 'grid');
  await page.click('.modal button:text-is("Anlegen und öffnen")');
  await page.waitForTimeout(500);
  const wbInfo = await page.evaluate(() => {
    const ctrl = BAO.views.whiteboard.controller();
    const state = BAO.store.getState();
    const board = ctrl ? BAO.select.whiteboard(state, ctrl.whiteboardId) : null;
    return {
      route: BAO.app.currentRoute().path, mounted: !!ctrl,
      background: board && board.background, title: board && board.title,
      canvases: document.querySelectorAll('.wb canvas').length
    };
  });
  check('Whiteboard angelegt und geöffnet',
    wbInfo.route === 'whiteboard' && wbInfo.mounted && wbInfo.title === 'Prüf-Whiteboard', JSON.stringify(wbInfo));
  check('gewählter Hintergrund (Kästchen) übernommen', wbInfo.background === 'grid', String(wbInfo.background));
  check('zwei Leinwände: Tinte und Vorschau', wbInfo.canvases === 2, String(wbInfo.canvases));
  const wbId = await page.evaluate(() => BAO.views.whiteboard.controller().whiteboardId);
  await page.evaluate(() => { BAO.views.whiteboard.controller().__mark = 'erste Fläche'; });

  // Hilfen: Zeigerereignisse, wie sie ein Stift oder ein Finger auslöst
  const pointer = (type, id, points, extra) => page.evaluate(({ type, id, points, extra }) => {
    const canvas = document.querySelector('.wb-ink');
    const fire = (kind, x, y, more) => canvas.dispatchEvent(new PointerEvent(kind, Object.assign({
      pointerType: type, pointerId: id, isPrimary: true, bubbles: true, cancelable: true,
      clientX: x, clientY: y, pressure: 0.5, buttons: 1, button: 0
    }, extra || {}, more || {})));
    points.forEach((p, i) => fire(i === 0 ? 'pointerdown' : 'pointermove', p[0], p[1], p[2] || null));
    const last = points[points.length - 1];
    fire('pointerup', last[0], last[1], { buttons: 0, pressure: 0 });
  }, { type, id, points, extra: extra || null });
  const strokesOf = () => page.evaluate((id) => BAO.select.whiteboard(BAO.store.getState(), id).strokes, wbId);
  const lastStroke = async () => { const s = await strokesOf(); return s[s.length - 1]; };
  const countOf = async () => (await strokesOf()).length;
  const viewOf = () => page.evaluate(() => BAO.views.whiteboard.controller().getView());
  const toolNow = () => page.evaluate(() => BAO.views.whiteboard.controller().getTools().tool);
  const drag = async (points) => {
    await page.mouse.move(points[0][0], points[0][1]);
    await page.mouse.down();
    for (const p of points.slice(1)) await page.mouse.move(p[0], p[1]);
    await page.mouse.up();
    await page.waitForTimeout(120);
  };

  const inkBox = await page.locator('.wb-ink').boundingBox();
  const cx = inkBox.x + inkBox.width / 2;
  const cy = inkBox.y + inkBox.height / 2;

  // Stift schreibt – mit Druck
  const penPoints = [];
  for (let i = 0; i <= 30; i++) {
    penPoints.push([cx - 150 + i * 6, cy - 100 + Math.sin(i / 3) * 18, { pressure: 0.25 + (i % 10) / 16 }]);
  }
  await pointer('pen', 7, penPoints);
  await page.waitForTimeout(150);
  let stroke = await lastStroke();
  check('Stift zeichnet einen Strich', (await countOf()) === 1 && !!stroke && stroke.tool === 'pen',
    JSON.stringify(stroke && stroke.tool));
  check('Punkte sind Tripel (x, y, Druck)', stroke.points.length % 3 === 0 && stroke.points.length >= 60,
    String(stroke.points.length));
  const pressures = stroke.points.filter((v, i) => i % 3 === 2);
  check('Druck wird mitgeschrieben', Math.max(...pressures) - Math.min(...pressures) > 0.1, pressures.slice(0, 5).join(','));
  check('Druck steuert die Strichbreite',
    await page.evaluate((s) => BAO.ink.widthAt(s, 0.2) < BAO.ink.widthAt(s, 0.9), stroke));
  check('Zähler in der Kopfzeile folgt', (await page.textContent('.view__title .sub')).includes('1 Strich'));

  // Finger verschiebt – kein Strich. Erst nach einer Pause: Unmittelbar nach dem Stift
  // gälte die Berührung als Handballen (siehe Abschnitt 14n).
  await page.waitForTimeout(700);
  const v0 = await viewOf();
  const panPoints = [];
  for (let i = 0; i <= 10; i++) panPoints.push([cx + 100 - i * 12, cy + 100 - i * 6]);
  await pointer('touch', 11, panPoints);
  await page.waitForTimeout(120);
  const v1 = await viewOf();
  check('ein Finger verschiebt die Fläche',
    Math.abs(v1.cx - v0.cx - 120) < 2 && Math.abs(v1.cy - v0.cy - 60) < 2, JSON.stringify(v1));
  check('… und zeichnet dabei nichts', (await countOf()) === 1);

  // Zwei Finger zoomen
  await page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('.wb-ink');
    const fire = (kind, px, py, id) => canvas.dispatchEvent(new PointerEvent(kind, {
      pointerType: 'touch', pointerId: id, isPrimary: id === 21, bubbles: true, cancelable: true,
      clientX: px, clientY: py, pressure: 0.5, buttons: 1
    }));
    fire('pointerdown', x - 40, y, 21);
    fire('pointerdown', x + 40, y, 22);
    for (let i = 1; i <= 8; i++) { fire('pointermove', x - 40 - i * 10, y, 21); fire('pointermove', x + 40 + i * 10, y, 22); }
    fire('pointerup', x - 120, y, 21);
    fire('pointerup', x + 120, y, 22);
  }, { x: cx, y: cy });
  await page.waitForTimeout(120);
  const v2 = await viewOf();
  check('zwei Finger zoomen (Pinch)', v2.zoom > v1.zoom * 2.5, v1.zoom + ' -> ' + v2.zoom);
  check('… ohne einen Strich zu hinterlassen', (await countOf()) === 1);
  check('Zoomanzeige folgt', (await page.textContent('.wb-zoom__level')).includes(Math.round(v2.zoom * 100) + ' %'));

  // Mausrad: mit Strg zoomen, ohne Strg rollen
  await page.mouse.move(cx, cy);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 300);
  await page.keyboard.up('Control');
  await page.waitForTimeout(120);
  const v3 = await viewOf();
  check('Strg + Mausrad zoomt', v3.zoom < v2.zoom, v2.zoom + ' -> ' + v3.zoom);
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(120);
  const v4 = await viewOf();
  check('Mausrad allein rollt die Fläche', v4.cy > v3.cy && v4.zoom === v3.zoom, JSON.stringify(v4));

  await page.keyboard.press('0');
  await page.waitForTimeout(100);
  check('Taste 0 setzt den Zoom auf 100 %', (await viewOf()).zoom === 1);
  await page.evaluate(() => BAO.views.whiteboard.controller().resetView());
  await page.waitForTimeout(150);

  // Handballen: Während der Stift schreibt, verschiebt ein Finger nichts
  const v5 = await viewOf();
  await page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('.wb-ink');
    const fire = (kind, px, py, type, id, more) => canvas.dispatchEvent(new PointerEvent(kind, Object.assign({
      pointerType: type, pointerId: id, isPrimary: true, bubbles: true, cancelable: true,
      clientX: px, clientY: py, pressure: 0.5, buttons: 1
    }, more || {})));
    fire('pointerdown', x, y + 40, 'pen', 7);
    fire('pointerdown', x + 60, y + 90, 'touch', 31);
    for (let i = 1; i <= 10; i++) {
      fire('pointermove', x + i * 8, y + 40 + i, 'pen', 7);
      fire('pointermove', x + 60 + i * 10, y + 90 + i * 10, 'touch', 31);
    }
    fire('pointerup', x + 80, y + 50, 'pen', 7, { buttons: 0 });
    fire('pointerup', x + 160, y + 190, 'touch', 31, { buttons: 0 });
  }, { x: cx, y: cy });
  await page.waitForTimeout(120);
  const v6 = await viewOf();
  check('Handballen neben dem Stift verschiebt nichts',
    v6.cx === v5.cx && v6.cy === v5.cy && (await countOf()) === 2, JSON.stringify(v6) + ' / ' + (await countOf()));

  // Textmarker und Marker
  await page.keyboard.press('x');
  check('Taste X wählt den Textmarker', (await toolNow()) === 'highlighter');
  const hlPoints = [];
  for (let i = 0; i <= 12; i++) hlPoints.push([cx - 150 + i * 15, cy - 100]);
  await drag(hlPoints);
  stroke = await lastStroke();
  check('Textmarker-Strich: breit und gelb',
    stroke.tool === 'highlighter' && stroke.width === 20 && stroke.color === 'yellow',
    JSON.stringify([stroke.tool, stroke.width, stroke.color]));
  const order = await page.evaluate((id) => {
    const strokes = BAO.select.whiteboard(BAO.store.getState(), id).strokes;
    const seen = [];
    const real = document.createElement('canvas').getContext('2d');
    const ctx = new Proxy(real, {
      get(target, key) {
        const value = target[key];
        if (typeof value !== 'function') return value;
        return function () {
          if (key === 'stroke' || key === 'fill') seen.push(target.globalAlpha < 1 ? 'textmarker' : 'tinte');
          return value.apply(target, arguments);
        };
      },
      set(target, key, value) { target[key] = value; return true; }
    });
    BAO.whiteboard.drawStrokes(ctx, strokes, { colors: BAO.whiteboard.resolveColors() });
    return seen;
  }, wbId);
  check('Textmarker wird vor der Tinte gezeichnet und liegt deshalb dahinter',
    order.includes('textmarker') && order.includes('tinte') && order.lastIndexOf('textmarker') < order.indexOf('tinte'),
    order.join(','));

  await page.keyboard.press('m');
  const mkPoints = [];
  for (let i = 0; i <= 10; i++) mkPoints.push([cx - 100 + i * 10, cy + 150 + i]);
  await drag(mkPoints);
  stroke = await lastStroke();
  check('Marker: breiter Filzstift in Blau',
    stroke.tool === 'marker' && stroke.width === 6 && stroke.color === 'blue',
    JSON.stringify([stroke.tool, stroke.width, stroke.color]));

  await page.click('.wb-options .wb-swatch[aria-label="Farbe Rot"]');
  await page.click('.wb-options .wb-width[aria-label="Breite breit"]');
  const prefs = await page.evaluate(() => BAO.store.getState().settings.whiteboard.marker);
  check('Farbe und Breite werden in den Einstellungen gemerkt', prefs.color === 'red' && prefs.width === 2, JSON.stringify(prefs));

  // Korrekturzeichen wie in Capy-note: ein Werkzeug für Zeichen und Unterstreichungen
  const railTools = await page.evaluate(() =>
    BAO.util.$$('.wb-tools .wb-tool[data-tool]').map((n) => n.dataset.tool));
  check('Unterstreichen hat kein eigenes Werkzeug mehr',
    railTools.join(',') === 'pen,marker,highlighter,stamp,eraser,lasso,hand', railTools.join(','));
  await page.keyboard.press('k');
  check('Taste K wählt die Korrekturzeichen', (await toolNow()) === 'stamp');
  const markBar = await page.evaluate(() => ({
    stamps: document.querySelectorAll('.wb-options .wb-stamp').length,
    lines: document.querySelectorAll('.wb-options .wb-ustyle').length,
    text: document.querySelector('.wb-options').textContent
  }));
  check('ihre Leiste zeigt Zeichen und Unterstreichungen zusammen',
    markBar.stamps === 9 && markBar.lines === 4 && markBar.text.includes('Unterstreichung'), JSON.stringify(markBar));

  // Ziehen unterstreicht: Stil, doppelt, Haken rechts
  await page.click('.wb-options .wb-ustyle[aria-label="wellig"]');
  await page.click('.wb-options button:has-text("Doppelt")');
  await page.click('.wb-options button:has-text("Haken rechts")');
  await drag([[cx - 150, cy - 60], [cx - 100, cy - 58], [cx + 50, cy - 55]]);
  stroke = await lastStroke();
  check('Unterstreichung entsteht durch waagerechtes Ziehen',
    stroke.tool === 'underline' && Math.abs(stroke.w - 200) < 3, JSON.stringify(stroke));
  check('… wellig, doppelt, mit Haken rechts',
    stroke.style === 'wavy' && stroke.double === true && stroke.hook === true,
    JSON.stringify([stroke.style, stroke.double, stroke.hook]));
  check('… in der Farbe und Stärke des gewählten Zeichens',
    stroke.color === 'red' && stroke.width === 2.4, JSON.stringify([stroke.color, stroke.width]));
  const ulGeometry = await page.evaluate((s) => ({
    lines: BAO.ink.underlineLines(s).length, hook: BAO.ink.underlineHook(s)
  }), stroke);
  check('doppelt = zwei Linien, der Haken zeigt nach rechts unten',
    ulGeometry.lines === 2 && !!ulGeometry.hook && ulGeometry.hook[2] < ulGeometry.hook[0] && ulGeometry.hook[3] > ulGeometry.hook[1],
    JSON.stringify(ulGeometry));
  let count = await countOf();
  await drag([[cx - 150, cy - 30], [cx - 90, cy - 30], [cx - 150, cy - 30]]);
  check('zum Anfang zurückgezogen: weder Unterstreichung noch Zeichen', (await countOf()) === count);

  // Tippen setzt das Zeichen
  await page.mouse.click(cx + 120, cy - 100);
  await page.waitForTimeout(100);
  stroke = await lastStroke();
  check('Häkchen wird mit einem Tipp gesetzt',
    (await countOf()) === count + 1
    && stroke.tool === 'stamp' && stroke.variant === 'check' && stroke.color === 'red' && stroke.size === 30,
    JSON.stringify(stroke));
  const firstStamp = stroke;
  await page.click('.wb-options .wb-stamp[aria-label="halbes Häkchen (durchgestrichen)"]');
  await drag([[cx + 160, cy - 100], [cx + 165, cy - 96]]);
  stroke = await lastStroke();
  check('ein Tipp, der ein wenig verrutscht, bleibt ein Zeichen – dort, wo er aufgesetzt hat',
    stroke.tool === 'stamp' && stroke.variant === 'check_crossed'
    && Math.abs(stroke.x - firstStamp.x - 40) < 0.5 && Math.abs(stroke.y - firstStamp.y) < 0.5,
    JSON.stringify(stroke));
  await page.click('.wb-options .wb-stamp[aria-label="Auslassungszeichen"]');
  await page.mouse.click(cx + 200, cy - 100);
  await page.click('.wb-options .wb-stamp[aria-label="Grammatik"]');
  await page.mouse.click(cx + 240, cy - 100);
  await page.waitForTimeout(120);
  const stamps = (await strokesOf()).filter((s) => s.tool === 'stamp')
    .map((s) => s.variant + ':' + (s.text || '') + ':' + s.color);
  check('alle Zeichen: Häkchen, halbes Häkchen, Auslassungszeichen, Kürzel',
    stamps.join(' ') === 'check::red check_crossed::red omission::red text:Gr:red', stamps.join(' '));
  const stampDefs = await page.evaluate(() => ({
    paths: BAO.whiteboard.STAMP_PATHS,
    badges: BAO.whiteboard.STAMPS.filter((s) => s.variant === 'text').map((s) => s.text).join(',')
  }));
  check('Formen der Zeichen stammen aus Capy-note',
    stampDefs.paths.check.main === 'M 24 36 Q 24 52 28 66 Q 31 78 36 72 Q 55 38 88 9'
    && stampDefs.paths.check_crossed.accent === 'M 48 45 Q 60 44 74 45'
    && stampDefs.paths.omission.main === 'M 23 16 Q 31 40 45 86 Q 61 40 81 16');
  check('Kürzel wie in Capy-note: Gr, O, V, Conj, Acc, G', stampDefs.badges === 'Gr,O,V,Conj,Acc,G', stampDefs.badges);

  // Das gewählte Zeichen bringt Farbe und Größe mit – auch für die Unterstreichung
  await page.click('.wb-options .wb-stamp[aria-label="Orthographie"]');
  await page.click('.wb-options .wb-width[aria-label="Größe breit"]');
  await page.click('.wb-options .wb-ustyle[aria-label="gestrichelt"]');
  await drag([[cx - 150, cy - 30], [cx - 100, cy - 30], [cx - 50, cy - 30]]);
  stroke = await lastStroke();
  check('die Unterstreichung übernimmt Farbe und Größe des Zeichens (O: orange, breit)',
    stroke.tool === 'underline' && stroke.style === 'dashed' && stroke.color === 'orange' && stroke.width === 3.6
    && Math.abs(stroke.w - 100) < 3, JSON.stringify(stroke));
  const markPrefs = await page.evaluate(() => {
    const saved = BAO.store.getState().settings.whiteboard;
    return { stamp: saved.stamp, underline: saved.underline };
  });
  check('Zeichen, Farbe, Größe und Linienstil werden gemeinsam gemerkt',
    markPrefs.stamp.stamp === 'o' && markPrefs.stamp.color === 'orange' && markPrefs.stamp.size === 2
    && markPrefs.underline.style === 'dashed' && markPrefs.underline.double === true && markPrefs.underline.hook === true,
    JSON.stringify(markPrefs));

  // Wer Unterstreichen noch als eigenes Werkzeug kennt, landet bei den Korrekturzeichen
  await page.keyboard.press('t');
  await page.keyboard.press('u');
  check('Taste U führt zu den Korrekturzeichen', (await toolNow()) === 'stamp');
  const legacyTool = await page.evaluate(() => {
    const saved = BAO.util.clone(BAO.store.getState().settings.whiteboard);
    BAO.store.commit('Werkzeug gewählt', (d) => { d.settings.whiteboard.tool = 'underline'; }, { undoable: false });
    const tool = BAO.whiteboard.readTools().tool;
    BAO.store.commit('Werkzeug gewählt', (d) => { d.settings.whiteboard = saved; }, { undoable: false });
    return tool;
  });
  check('ein gemerktes Werkzeug „Unterstreichen“ aus einem älteren Stand öffnet die Korrekturzeichen',
    legacyTool === 'stamp', legacyTool);
  await page.screenshot({ path: join(shotDir, 'whiteboard-werkzeuge.png') });

  // Radierer: ganzer Strich
  count = await countOf();
  await page.keyboard.press('r');
  await drag([[cx + 120, cy - 130], [cx + 120, cy - 100], [cx + 120, cy - 70]]);
  check('Radierer entfernt ein berührtes Zeichen ganz', (await countOf()) === count - 1, count + ' -> ' + (await countOf()));

  // Stift umgedreht (Radierende) radiert ohne Werkzeugwechsel
  await page.keyboard.press('t');
  count = await countOf();
  await pointer('pen', 7, [[cx + 160, cy - 130], [cx + 160, cy - 100], [cx + 160, cy - 70]], { buttons: 32 });
  await page.waitForTimeout(120);
  check('umgedrehter Stift radiert, das Werkzeug bleibt der Stift',
    (await countOf()) === count - 1 && (await toolNow()) === 'pen', count + ' -> ' + (await countOf()));

  // Radierer: fein – teilt einen Strich
  const longPoints = [];
  for (let i = 0; i <= 20; i++) longPoints.push([cx - 200 + i * 20, cy + 220]);
  await drag(longPoints);
  count = await countOf();
  await page.keyboard.press('r');
  await page.click('.wb-options .wb-seg button:has-text("Fein")');
  await drag([[cx, cy + 190], [cx, cy + 220], [cx, cy + 250]]);
  const pieces = (await strokesOf()).filter((s) => s.tool === 'pen' && Math.abs(s.points[1] - 220) < 3);
  check('feiner Radierer teilt einen Strich in zwei Teile', (await countOf()) === count + 1 && pieces.length === 2,
    count + ' -> ' + (await countOf()) + ', Teile: ' + pieces.length);
  check('beide Teile tragen eigene Kennungen', pieces.length === 2 && pieces[0].id !== pieces[1].id);

  // Auswahl: einkreisen, umfärben, verschieben, löschen
  await page.keyboard.press('l');
  await drag([[cx - 230, cy + 180], [cx + 230, cy + 180], [cx + 230, cy + 260], [cx - 230, cy + 260], [cx - 230, cy + 185]]);
  const selected = await page.evaluate(() => BAO.views.whiteboard.controller().getSelection());
  check('Lasso wählt die eingekreisten Striche', selected.length === 2, String(selected.length));
  check('Optionsleiste zeigt die Auswahl', (await page.textContent('.wb-options')).includes('2 Striche ausgewählt'));
  await page.click('.wb-options .wb-swatch[aria-label="Farbe Grün"]');
  await page.waitForTimeout(100);
  const pickSelected = (ids) => page.evaluate(({ ids, id }) => BAO.select.whiteboard(BAO.store.getState(), id).strokes
    .filter((s) => ids.includes(s.id)).map((s) => ({ color: s.color, x: s.points[0], y: s.points[1] })), { ids, id: wbId });
  const recolored = await pickSelected(selected);
  check('Auswahl umfärben', recolored.length === 2 && recolored.every((s) => s.color === 'green'), JSON.stringify(recolored));
  await drag([[cx, cy + 220], [cx + 20, cy + 230], [cx + 40, cy + 250]]);
  const moved = await pickSelected(selected);
  check('Auswahl verschieben',
    moved.every((s, i) => Math.abs(s.x - recolored[i].x - 40) < 1 && Math.abs(s.y - recolored[i].y - 30) < 1),
    JSON.stringify([recolored, moved]));
  check('Auswahl bleibt nach dem Verschieben bestehen',
    (await page.evaluate(() => BAO.views.whiteboard.controller().getSelection().length)) === 2);
  count = await countOf();
  await page.keyboard.press('Delete');
  await page.waitForTimeout(120);
  check('Entf löscht die Auswahl', (await countOf()) === count - 2
    && (await page.evaluate(() => BAO.views.whiteboard.controller().getSelection().length)) === 0);

  // Rückgängig und Wiederherstellen ohne Neuaufbau der Fläche
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(150);
  check('Strg + Z holt die gelöschten Striche zurück', (await countOf()) === count);
  check('die Fläche bleibt dabei dieselbe (kein Neuaufbau)',
    await page.evaluate(() => BAO.views.whiteboard.controller().__mark === 'erste Fläche'));
  await page.keyboard.press('Control+y');
  await page.waitForTimeout(150);
  check('Strg + Y löscht sie wieder', (await countOf()) === count - 2);
  await page.click('.wb-tools button[data-action="undo"]');
  await page.waitForTimeout(150);
  check('Rückgängig-Knopf in der Werkzeugleiste', (await countOf()) === count);

  // Kopfzeile: Hintergrund, Titel
  await page.selectOption('.view__actions select', 'dots');
  await page.waitForTimeout(250);
  check('Hintergrund lässt sich in der Kopfzeile wechseln',
    await page.evaluate((id) => BAO.select.whiteboard(BAO.store.getState(), id).background === 'dots', wbId));
  check('die Fläche zieht in die neu gezeichnete Ansicht um',
    await page.evaluate(() => BAO.views.whiteboard.controller().__mark === 'erste Fläche'
      && document.querySelectorAll('.wb canvas').length === 2));
  await page.click('.view__actions button[title="Titel ändern"]');
  await page.waitForSelector('.modal');
  await page.fill('.modal input', 'Prüf-Whiteboard umbenannt');
  await page.click('.modal button:text-is("Übernehmen")');
  await page.waitForTimeout(250);
  check('Umbenennen', (await page.textContent('.view__title h1')) === 'Prüf-Whiteboard umbenannt');

  // Geräte ohne Stift: Der Finger darf zeichnen
  await page.check('.wb-hint input[type="checkbox"]');
  await page.keyboard.press('t');
  count = await countOf();
  await pointer('touch', 41, [[cx - 50, cy + 300], [cx, cy + 310], [cx + 50, cy + 300]]);
  await page.waitForTimeout(120);
  check('„Finger zeichnet“: ein Finger schreibt, wenn gewünscht', (await countOf()) === count + 1);

  // … und setzt Korrekturzeichen. Zwei Finger zoomen dabei weiterhin, ohne ein Zeichen zu hinterlassen.
  await page.keyboard.press('k');
  count = await countOf();
  await pointer('touch', 42, [[cx + 200, cy + 300], [cx + 203, cy + 302]]);
  await page.waitForTimeout(120);
  stroke = await lastStroke();
  check('„Finger zeichnet“: ein Fingertipp setzt das Zeichen',
    (await countOf()) === count + 1 && stroke.tool === 'stamp', JSON.stringify(stroke));
  await pointer('touch', 43, [[cx + 100, cy + 340], [cx + 160, cy + 341], [cx + 220, cy + 342]]);
  await page.waitForTimeout(120);
  stroke = await lastStroke();
  check('„Finger zeichnet“: ein gezogener Finger unterstreicht',
    (await countOf()) === count + 2 && stroke.tool === 'underline' && Math.abs(stroke.w - 120) < 3, JSON.stringify(stroke));
  const zoomBefore = (await viewOf()).zoom;
  await page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('.wb-ink');
    const fire = (kind, px, py, id) => canvas.dispatchEvent(new PointerEvent(kind, {
      pointerType: 'touch', pointerId: id, isPrimary: id === 51, bubbles: true, cancelable: true,
      clientX: px, clientY: py, pressure: 0.5, buttons: 1
    }));
    fire('pointerdown', x - 40, y, 51);
    fire('pointerdown', x + 40, y, 52);
    for (let i = 1; i <= 8; i++) { fire('pointermove', x - 40 - i * 10, y, 51); fire('pointermove', x + 40 + i * 10, y, 52); }
    fire('pointerup', x - 120, y, 51);
    fire('pointerup', x + 120, y, 52);
  }, { x: cx, y: cy });
  await page.waitForTimeout(120);
  check('zwei Finger zoomen auch bei den Korrekturzeichen – ohne ein Zeichen zu hinterlassen',
    (await viewOf()).zoom > zoomBefore * 2.5 && (await countOf()) === count + 2,
    zoomBefore + ' -> ' + (await viewOf()).zoom + ', Striche: ' + (await countOf()));
  await page.evaluate(() => BAO.views.whiteboard.controller().resetView());
  await page.waitForTimeout(150);
  await page.uncheck('.wb-hint input[type="checkbox"]');
  await page.screenshot({ path: join(shotDir, 'whiteboard.png') });

  // Das Whiteboard gehört seiner Lerngruppe
  await page.evaluate(() => BAO.app.setContext('sub_en', 'grp_en10a'));
  await page.waitForTimeout(300);
  check('Wechsel der Lerngruppe führt zur Übersicht zurück',
    await page.evaluate(() => BAO.app.currentRoute().path === 'whiteboards' && !BAO.views.whiteboard.controller()));
  await page.evaluate((id) => BAO.app.go('whiteboard/' + id), wbId);
  await page.waitForTimeout(400);
  check('Öffnen eines Whiteboards zieht den Arbeitskontext mit',
    await page.evaluate(() => {
      const c = BAO.select.context(BAO.store.getState());
      return c.subject.id === 'sub_fr' && c.group.id === 'grp_fr9b' && !!BAO.views.whiteboard.controller();
    }));
  await page.evaluate(() => BAO.app.go('whiteboards'));
  await page.waitForTimeout(300);
  check('Verlassen räumt die Fläche auf', await page.evaluate(() => !BAO.views.whiteboard.controller()));
  check('Übersicht zeigt beide Whiteboards mit Vorschau',
    await page.locator('.tile[data-whiteboard-id] canvas.wb-thumb').count() === 2);
  await page.screenshot({ path: join(shotDir, 'whiteboards.png') });

  // Daten: Speicherung, Export, Prüfung, Migration, Suche
  const wbPersisted = await countOf();
  await page.waitForTimeout(900);
  await page.reload();
  await page.waitForFunction(() => window.BAO && window.BAO.store && window.BAO.store.getState());
  check('Striche überstehen einen Neustart', (await countOf()) === wbPersisted, String(wbPersisted));
  const dataChecks = await page.evaluate(() => {
    const state = BAO.store.getState();
    const exported = BAO.backup.buildExport(state);
    const broken = BAO.util.clone(state);
    broken.whiteboards[0].strokes.push({ id: 'kaputt', tool: 'pen', points: [1, 2] });
    broken.whiteboards[0].view = { cx: 'x', cy: 0, zoom: 99 };
    const checked = BAO.schema.validateState(broken);
    const migrated = BAO.migrations.migrate({
      schemaVersion: 2, subjects: [], groups: [], units: [], lexemes: [], starters: [], banks: [], boards: [], settings: {}, ui: {}
    });
    return {
      exportCount: exported.counts.whiteboards,
      exportHas: Array.isArray(exported.data.whiteboards),
      brokenRemoved: !checked.state.whiteboards[0].strokes.some((s) => s.id === 'kaputt'),
      warning: checked.warnings.some((w) => w.includes('Whiteboard')),
      viewRepaired: typeof checked.state.whiteboards[0].view.cx === 'number' && checked.state.whiteboards[0].view.zoom <= 8,
      migrated: Array.isArray(migrated.state.whiteboards) && migrated.applied.some((a) => a.startsWith('v3')),
      search: BAO.search.global(state, 'Tafelbild', { limit: 5 }).some((r) => r.type === 'whiteboard')
    };
  });
  check('Export enthält die Whiteboards', dataChecks.exportHas && dataChecks.exportCount >= 2, JSON.stringify(dataChecks));
  check('beschädigte Striche werden beim Laden entfernt', dataChecks.brokenRemoved && dataChecks.warning, JSON.stringify(dataChecks));
  check('eine ungültige Ansicht wird repariert', dataChecks.viewRepaired);
  check('Migration auf Datenversion 3 ergänzt Whiteboards', dataChecks.migrated);
  check('Schnellsuche findet Whiteboards', dataChecks.search);

  // Navigation
  const simpleLabels = await page.evaluate(() => {
    BAO.store.commit('Prüfung: Grundform', (d) => { d.settings.simpleMode = true; }, { undoable: false });
    BAO.app.renderView();
    const labels = BAO.util.$$('.rail__item .rail__label').map((n) => n.textContent);
    BAO.store.commit('Prüfung: vollständig', (d) => { d.settings.simpleMode = false; }, { undoable: false });
    BAO.app.renderView();
    return labels;
  });
  check('Whiteboards gehören zur einfachen Grundform', simpleLabels.includes('Whiteboards'), simpleLabels.join(', '));
  await page.evaluate(() => BAO.app.go('start'));
  await page.waitForTimeout(200);
  await page.keyboard.press('Alt+3');
  await page.waitForTimeout(200);
  check('Alt + 3 öffnet die Whiteboards', await page.evaluate(() => BAO.app.currentRoute().path === 'whiteboards'));

  /* --- 12e. Whiteboard: Der Stift schreibt wie ein Füller ----------------- */
  section('12e. Whiteboard: der Stift schreibt wie ein Füller');
  await page.evaluate((id) => BAO.app.go('whiteboard/' + id), wbId);
  await page.waitForTimeout(400);
  await page.keyboard.press('t');
  const penBox = await page.locator('.wb-ink').boundingBox();
  const fx = penBox.x + penBox.width / 2;
  const fy = penBox.y + penBox.height / 2;

  // Zeigerereignisse mit Zeitstempel – je Stelle [x, y, Druck, Millisekunden seit dem Aufsetzen].
  // probe: eine Stelle, deren Farbe auf der Tinte gleich nach dem Abheben gelesen wird.
  const write = (type, samples, probe) => page.evaluate(({ type, samples, probe }) => {
    const canvas = document.querySelector('.wb-ink');
    const t0 = performance.now();
    const fire = (kind, s, more) => {
      const event = new PointerEvent(kind, Object.assign({
        pointerType: type, pointerId: 61, isPrimary: true, bubbles: true, cancelable: true,
        clientX: s[0], clientY: s[1], pressure: s[2], buttons: 1, button: 0
      }, more || {}));
      Object.defineProperty(event, 'timeStamp', { value: t0 + s[3] });
      canvas.dispatchEvent(event);
    };
    samples.forEach((s, i) => fire(i === 0 ? 'pointerdown' : 'pointermove', s));
    const last = samples[samples.length - 1];
    fire('pointerup', [last[0], last[1], 0, last[3] + 8], { buttons: 0 });
    if (!probe) return null;
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / rect.width;
    return Array.from(canvas.getContext('2d').getImageData(
      Math.round((probe[0] - rect.left) * scale), Math.round((probe[1] - rect.top) * scale), 1, 1).data);
  }, { type, samples, probe: probe || null });
  const row = (x0, y, n, step, dt, pressureAt) =>
    Array.from({ length: n + 1 }, (_, i) => [x0 + i * step, y, pressureAt(i, n), i * dt]);
  const pressuresOf = (s) => s.points.filter((v, i) => i % 3 === 2);
  const median = (list) => list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)];
  const inkWidth = (s, p) => page.evaluate(({ s, p }) => BAO.ink.widthAt(s, p), { s, p });
  const setPressure = async (label) => {
    await page.click(`.wb-seg[aria-label="Druck"] button:text-is("${label}")`);
    await page.waitForTimeout(80);
  };
  // Dicke eines Strichs, wie die Leinwand ihn zeichnet: Deckung quer durch seine Mitte, in Pixeln.
  const drawnThickness = (s) => page.evaluate((s) => {
    const xs = s.points.filter((v, i) => i % 3 === 0);
    const ys = s.points.filter((v, i) => i % 3 === 1);
    const midX = (Math.min(...xs) + Math.max(...xs)) / 2;
    const midY = (Math.min(...ys) + Math.max(...ys)) / 2;
    const canvas = document.createElement('canvas');
    canvas.width = 40;
    canvas.height = 80;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.translate(20 - midX, 40 - midY);
    BAO.whiteboard.drawStrokes(ctx, [s], { colors: BAO.whiteboard.resolveColors() });
    const data = ctx.getImageData(20, 0, 1, 80).data;
    let sum = 0;
    for (let i = 3; i < data.length; i += 4) sum += data[i] / 255;
    return sum;
  }, s);

  // Leicht, fest und mit gewöhnlichem Schreibdruck
  await write('pen', row(fx - 200, fy - 60, 30, 5, 8, (i) => 0.05 + (i % 3) * 0.01));
  await page.waitForTimeout(150);
  const light = await lastStroke();
  const inked = await write('pen', row(fx - 200, fy - 30, 30, 5, 8, (i) => 0.9 - (i % 3) * 0.01), [fx - 125, fy - 30]);
  await page.waitForTimeout(150);
  const firm = await lastStroke();
  await write('pen', row(fx - 200, fy, 30, 5, 8, (i) => 0.3 + (i % 3) * 0.004));
  await page.waitForTimeout(150);
  const usual = await lastStroke();
  check('neue Stiftstriche schreiben mit der Füllerfeder',
    light.tool === 'pen' && light.nib === 'fountain' && firm.nib === 'fountain', JSON.stringify([light.tool, light.nib]));
  // Der Drucksensor verrät sich erst mit der zweiten Meldung – der Ansatz darf trotzdem kein Tupfer werden.
  const onset = pressuresOf(light);
  check('schon der erste Strich auf der Fläche setzt so fein an, wie aufgedrückt wurde',
    onset[0] <= onset[1] + 0.02 && onset[0] < 0.25, onset.slice(0, 4).join(' / '));
  const wLight = await inkWidth(light, median(pressuresOf(light)));
  const wFirm = await inkWidth(firm, median(pressuresOf(firm)));
  const wUsual = await inkWidth(usual, median(pressuresOf(usual)));
  check('fest aufgedrückt wird der Strich mehr als dreimal so breit wie leicht aufgesetzt',
    wFirm > 3 * wLight && wLight < 0.6 * light.width && wFirm > 1.7 * firm.width,
    [wLight, wFirm, light.width].map((v) => v.toFixed(2)).join(' / '));
  check('gewöhnlicher Schreibdruck ergibt die gewählte Breite',
    Math.abs(wUsual - usual.width) < 0.1 * usual.width, wUsual.toFixed(2) + ' bei ' + usual.width);
  check('der fertige Strich steht sofort auf der Tinte',
    !!inked && inked[3] > 250 && inked[0] < 110, JSON.stringify(inked));
  const tLight = await drawnThickness(light);
  const tFirm = await drawnThickness(firm);
  const tUsual = await drawnThickness(usual);
  check('die Leinwand zeichnet, was der Druck vorgibt',
    tFirm > 3 * tLight && Math.abs(tUsual - usual.width) < 0.2 * usual.width && Math.abs(tFirm - wFirm) < 0.2 * wFirm,
    [tLight, tUsual, tFirm].map((v) => v.toFixed(2)).join(' / '));

  // An- und Abschwellen: fein ansetzen, kräftig werden, spitz auslaufen
  await write('pen', row(fx - 200, fy + 30, 40, 4, 8, (i, n) => 0.03 + 0.8 * Math.sin(Math.PI * i / n)));
  await page.waitForTimeout(150);
  const swell = pressuresOf(await lastStroke());
  check('ein Strich setzt fein an, schwillt an und läuft spitz aus',
    swell[0] < 0.3 && swell[swell.length - 1] < 0.3 && Math.max(...swell) > 0.8,
    [swell[0], Math.max(...swell), swell[swell.length - 1]].join(' / '));
  const steps = swell.slice(1).map((p, i) => Math.abs(p - swell[i]));
  check('… und das ohne Sprünge in der Breite', Math.max(...steps) < 0.2, Math.max(...steps).toFixed(2));

  // Ein Tupfer: kurz aufgesetzt und um einen Pixel verwackelt
  await write('pen', [[fx + 150, fy - 60, 0.45, 0], [fx + 151, fy - 60, 0.6, 8], [fx + 150.4, fy - 59.6, 0.7, 16],
    [fx + 150, fy - 60, 0.5, 24]]);
  await page.waitForTimeout(150);
  const dot = await lastStroke();
  const dotWidth = await page.evaluate((s) => BAO.ink.dotWidth(s), dot);
  check('ein Tupfer wird ein Punkt in voller Strichbreite',
    dot.points.length === 3 && dot.points[2] >= 0.6 && dotWidth >= dot.width,
    JSON.stringify(dot.points) + ' → ' + dotWidth.toFixed(2));

  // Einstellung „Druck“: aus, normal, stark
  const ramp = (y) => row(fx - 200, y, 30, 5, 8, (i, n) => 0.1 + 0.8 * i / n);
  await setPressure('aus');
  await write('pen', ramp(fy + 60));
  await page.waitForTimeout(150);
  const even = pressuresOf(await lastStroke());
  check('Druck „aus“: Die Linie bleibt gleichmäßig', even.every((p) => p === 0.5), even.slice(0, 6).join(','));
  await setPressure('stark');
  check('die Einstellung wird gemerkt', await page.evaluate(() =>
    BAO.store.getState().settings.whiteboard.pen.pressure === 'strong'
    && document.querySelector('.wb-seg[aria-label="Druck"] button[aria-pressed="true"]').textContent === 'stark'));
  await write('pen', ramp(fy + 90));
  await page.waitForTimeout(150);
  const strong = pressuresOf(await lastStroke());
  await setPressure('normal');
  await write('pen', ramp(fy + 120));
  await page.waitForTimeout(150);
  const normal = pressuresOf(await lastStroke());
  const span = (list) => Math.max(...list) - Math.min(...list);
  check('Druck „stark“ betont Haar- und Schattenstrich', span(strong) > 1.2 * span(normal) && span(normal) > 0.5,
    span(normal).toFixed(2) + ' → ' + span(strong).toFixed(2));

  // Ohne Drucksensor zählt das Schreibtempo
  await write('mouse', row(fx - 200, fy + 150, 40, 2, 12, () => 0.5));
  await page.waitForTimeout(150);
  const slow = pressuresOf(await lastStroke());
  await write('mouse', row(fx - 200, fy + 180, 16, 24, 12, () => 0.5));
  await page.waitForTimeout(150);
  const fast = pressuresOf(await lastStroke());
  check('ohne Drucksensor bestimmt das Schreibtempo die Breite: langsam breiter, schnell feiner',
    median(slow) > median(fast) + 0.15, median(slow) + ' / ' + median(fast));
  // Ein Stift, der immer denselben Druck meldet, hat keinen Sensor: Nach einem Strich ist das erkannt.
  await write('pen', row(fx - 200, fy + 210, 20, 5, 8, () => 0.5));
  await page.waitForTimeout(150);
  const paced = [];
  for (let i = 0; i <= 30; i++) paced.push([fx - 200 + i * 2, fy + 240, 0.5, i * 12]);
  for (let i = 1; i <= 12; i++) paced.push([fx - 140 + i * 24, fy + 240, 0.5, 360 + i * 12]);
  await write('pen', paced);
  await page.waitForTimeout(150);
  const flat = pressuresOf(await lastStroke());
  check('ein Stift ohne Drucksensor schreibt nach Tempo statt mit starrer Breite',
    median(flat.slice(5, 25)) > median(flat.slice(-6)) + 0.1,
    median(flat.slice(5, 25)) + ' / ' + median(flat.slice(-6)));

  // Die Fläche eines Strichs: ein einziger Umriss, lückenlos gefüllt
  const outline = await page.evaluate(() => {
    const proto = Path2D.prototype;
    const moveTo = proto.moveTo;
    let moves = 0;
    proto.moveTo = function () { moves += 1; return moveTo.apply(this, arguments); };
    const points = [];
    for (let i = 0; i <= 60; i++) {
      points.push(20 + i * 3, Math.round((40 + Math.sin(i / 6) * 14) * 10) / 10, Math.round((0.3 + 0.25 * Math.sin(i / 9)) * 100) / 100);
    }
    try {
      const ctx = document.createElement('canvas').getContext('2d');
      BAO.whiteboard.drawStrokes(ctx, [{ id: 'probe_umriss', tool: 'pen', nib: 'fountain', color: 'ink', width: 3.5, points }],
        { colors: BAO.whiteboard.resolveColors() });
    } finally {
      proto.moveTo = moveTo;
    }
    return moves;
  });
  check('ein Füllerstrich wird als ein einziger geschlossener Umriss gefüllt', outline === 1, String(outline));
  // Maßstab ist die Feder selbst: Kreise dicht an dicht entlang der geglätteten Linie. Was klar
  // innerhalb liegt, muss voll gedeckt sein, was klar außerhalb liegt, leer – auch bei engen
  // Kringeln, Kehren, Gekritzel und jäh wechselndem Druck.
  const solid = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 230;
    canvas.height = 150;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const r1 = (v) => Math.round(v * 10) / 10;
    const r2 = (v) => Math.round(v * 100) / 100;
    const curls = [];                 // enger gekrümmt, als der Strich breit ist
    for (let i = 0; i <= 120; i++) curls.push(r1(30 + i * 0.6 + Math.cos(i / 4) * 2.5), r1(30 + Math.sin(i / 4) * 2.5), r2(0.6 + 0.3 * Math.sin(i / 7)));
    let seed = 7;
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const scribble = [];              // kurze Stücke, harte Wendungen, springender Druck
    let x = 150, y = 40, dir = 0;
    for (let i = 0; i < 90; i++) {
      dir += (rand() - 0.5) * 3.2;
      x = Math.max(125, Math.min(205, x + Math.cos(dir) * (0.4 + rand() * 1.8)));
      y = Math.max(22, Math.min(58, y + Math.sin(dir) * (0.4 + rand() * 1.8)));
      scribble.push(r1(x), r1(y), r2(0.05 + rand() * 0.95));
    }
    const strokes = [
      { id: 'probe_kringel', width: 6, points: curls },
      { id: 'probe_kritzel', width: 6, points: scribble },
      // genau hin und zurück: Die geglättete Linie wendet bei x = 82,5
      { id: 'probe_kehre', width: 6, points: [150, 90, 0.7, 60, 90, 0.7, 150, 90, 0.7] },
      // spitz an, jäh breit, spitz aus – und ein Tupfer mit einem Druckstoß
      { id: 'probe_keil', width: 6, points: [30, 125, 0.02, 34, 125, 0.1, 37, 125.5, 1, 40, 125, 1, 60, 124, 0.3, 90, 126, 0.02] },
      { id: 'probe_stoss', width: 3.5, points: [170, 120, 0.05, 171, 120, 1, 172, 120.5, 0.05, 190, 128, 0.9, 191, 128, 0.1] }
    ].map((s) => Object.assign({ tool: 'pen', nib: 'fountain', color: 'ink' }, s));
    BAO.whiteboard.drawStrokes(ctx, strokes, { colors: BAO.whiteboard.resolveColors() });

    const discs = [];
    strokes.forEach((s) => {
      const pts = s.points;
      const n = pts.length / 3;
      const rad = (i) => BAO.ink.widthAt(s, pts[3 * i + 2]) / 2;
      const mid = (i) => [(pts[3 * i] + pts[3 * i + 3]) / 2, (pts[3 * i + 1] + pts[3 * i + 4]) / 2, (rad(i) + rad(i + 1)) / 2];
      const line = (a, b) => {
        const count = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.05));
        for (let k = 0; k <= count; k++) discs.push([a[0] + (b[0] - a[0]) * k / count, a[1] + (b[1] - a[1]) * k / count, a[2] + (b[2] - a[2]) * k / count]);
      };
      line([pts[0], pts[1], rad(0)], mid(0));
      for (let i = 1; i < n - 1; i++) {
        const a = mid(i - 1), c = [pts[3 * i], pts[3 * i + 1], rad(i)], b = mid(i);
        const count = Math.max(8, Math.ceil((Math.hypot(c[0] - a[0], c[1] - a[1]) + Math.hypot(b[0] - c[0], b[1] - c[1])) / 0.05));
        for (let k = 0; k <= count; k++) {
          const t = k / count, u = 1 - t;
          discs.push([0, 1, 2].map((j) => u * u * a[j] + 2 * u * t * c[j] + t * t * b[j]));
        }
      }
      line(mid(n - 2), [pts[3 * n - 3], pts[3 * n - 2], rad(n - 1)]);
    });
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let holes = 0, spill = 0, inside = 0;
    for (let py = 0; py < canvas.height; py++) {
      for (let px = 0; px < canvas.width; px++) {
        let edge = Infinity;          // Abstand zum Rand der Spur: negativ = innen
        for (let i = 0; i < discs.length; i++) {
          const d = Math.hypot(px + 0.5 - discs[i][0], py + 0.5 - discs[i][1]) - discs[i][2];
          if (d < edge) edge = d;
        }
        const alpha = data[4 * (py * canvas.width + px) + 3];
        if (edge <= -0.8) { inside += 1; if (alpha < 250) holes += 1; }
        if (edge >= 0.8 && alpha > 5) spill += 1;
      }
    }
    const alphaAt = (ax, ay) => data[4 * (Math.round(ay) * canvas.width + Math.round(ax)) + 3];
    return { inside, holes, spill, cap: alphaAt(79.5, 90), beyond: alphaAt(73, 90), body: alphaAt(110, 90) };
  });
  check('die gefüllte Fläche ist genau die Spur der Feder – auch in Kringeln, Kehren und Gekritzel',
    solid.inside > 1500 && solid.holes === 0 && solid.spill === 0, JSON.stringify(solid));
  check('eine Kehrtwende endet rund', solid.cap > 200 && solid.beyond === 0 && solid.body === 255, JSON.stringify(solid));

  // Bestand: Ältere Striche bleiben, wie sie waren; die Feder geht beim Prüfen der Daten nicht verloren
  const nibData = await page.evaluate((id) => {
    const old = { tool: 'pen', width: 2 };
    const nib = { tool: 'pen', width: 2, nib: 'fountain' };
    const checked = BAO.schema.validateState(BAO.util.clone(BAO.store.getState()));
    const pens = checked.state.whiteboards.find((b) => b.id === id).strokes.filter((s) => s.tool === 'pen');
    return {
      old: [BAO.ink.widthAt(old, 0.1), BAO.ink.widthAt(old, 0.5), BAO.ink.widthAt(old, 1)],
      nib: [BAO.ink.widthAt(nib, 0.1), BAO.ink.widthAt(nib, 0.5), BAO.ink.widthAt(nib, 1)],
      kept: pens.length > 0 && pens.every((s) => s.nib === 'fountain'), warnings: checked.warnings.length
    };
  }, wbId);
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  check('ältere Striche ohne Feder behalten ihre Breite', near(nibData.old, [1.28, 2, 2.9]), nibData.old.join(' / '));
  check('die Feder reicht von einem Viertel bis zum Doppelten der gewählten Breite',
    near(nibData.nib, [0.76, 2, 4]), nibData.nib.join(' / '));
  check('die Prüfung der Daten lässt die Feder unangetastet', nibData.kept && nibData.warnings === 0, JSON.stringify(nibData));
  await page.screenshot({ path: join(shotDir, 'whiteboard-fueller.png') });
  await page.evaluate(() => BAO.app.go('whiteboards'));
  await page.waitForTimeout(300);

  /* --- 13. Alle Ansichten zeichnen sich fehlerfrei ------------------------ */
  section('13. Alle Ansichten');
  for (const route of ['start', 'tafeln', 'whiteboards', 'wortschatz', 'satzanfaenge', 'wortbanken', 'projektion', 'verwaltung', 'daten']) {
    await page.evaluate((r) => BAO.app.go(r), route);
    await page.waitForTimeout(220);
    const ok = await page.evaluate(() => {
      const view = document.querySelector('#view .view');
      return !!view && view.textContent.trim().length > 0
        && !view.textContent.includes('konnte nicht dargestellt werden');
    });
    check('Ansicht „' + route + '“ zeichnet sich', ok);
    await page.screenshot({ path: join(shotDir, 'ansicht-' + route + '.png') });
  }

  /* --- 14. Schnellsuche --------------------------------------------------- */
  section('14. Schnellsuche');
  await page.evaluate(() => BAO.app.openSearch());
  await page.waitForSelector('.palette__input');
  await page.fill('.palette__input', 'stage');
  await page.waitForTimeout(220);
  const hits = await page.evaluate(() => document.querySelectorAll('.palette__item').length);
  check('Schnellsuche liefert Treffer', hits > 0, String(hits));
  await page.keyboard.press('Escape');

  const foldSearch = await page.evaluate(() => {
    const results = BAO.search.global(BAO.store.getState(), 'experience', { limit: 10 });
    return results.some((r) => BAO.util.fold(r.title).includes('experience'));
  });
  check('Suche ist akzentunempfindlich („experience“ findet „l’expérience“)', foldSearch);

  /* --- 14b. Lehreralltag ---------------------------------------------------- */
  section('14b. Lehreralltag: suchen, sichern, weitergeben');
  // Eigener Block: Die Namen hier stoßen mit keiner anderen Prüfung zusammen.
  {
    // Ein frischer, bekannter Bestand – unabhängig von allem, was davor geschah.
    await page.evaluate(() => {
      const fresh = BAO.schema.emptyState();
      BAO.seed.fill(fresh);
      fresh.settings.simpleMode = false;
      BAO.store.replaceState(fresh, 'Test: frischer Bestand');
      BAO.app.setContext('sub_fr', 'grp_fr9b');
      BAO.app.go('wortschatz');
    });
    await page.waitForTimeout(300);
    const clearToasts = () => page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
    const focusLabel = () => page.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label'));

    // Suchfelder: Zeichen für Zeichen tippen, ohne dass der Fokus verloren geht
    const allRows = await page.locator('.lex').count();
    await page.click('input[aria-label="Wortschatz durchsuchen"]');
    await page.keyboard.type('stage', { delay: 25 });
    await page.waitForTimeout(150);
    check('Wortschatz: Suchfeld nimmt das ganze Wort an',
      (await page.inputValue('input[aria-label="Wortschatz durchsuchen"]')) === 'stage');
    check('Wortschatz: Suchfeld behält den Fokus', (await focusLabel()) === 'Wortschatz durchsuchen', String(await focusLabel()));
    const foundRows = await page.locator('.lex').count();
    check('Wortschatz: Liste wird beim Tippen gefiltert', foundRows >= 1 && foundRows < allRows, foundRows + ' von ' + allRows);

    // Sicherheitsnetz: Ein Neuaufbau der Ansicht nimmt dem Textfeld weder Fokus noch Schreibmarke.
    await page.evaluate(() => BAO.store.commit('Test: Neuaufbau', (d) => { d.lexemes[0].updatedAt = BAO.util.nowISO(); }));
    await page.waitForTimeout(200);
    const kept = await page.evaluate(() => {
      const el = document.activeElement;
      return { label: el.getAttribute('aria-label'), value: el.value, caret: el.selectionStart };
    });
    check('Neuaufbau der Ansicht lässt Fokus und Schreibmarke im Textfeld',
      kept.label === 'Wortschatz durchsuchen' && kept.value === 'stage' && kept.caret === 5, JSON.stringify(kept));
    await page.fill('input[aria-label="Wortschatz durchsuchen"]', '');
    await page.waitForTimeout(120);

    for (const [route, label, word] of [
      ['satzanfaenge', 'Satzanfänge durchsuchen', 'avis'],
      ['wortbanken', 'Wortbanken durchsuchen', 'stage'],
      ['wortbank/bnk_fr_stage', 'Bestand durchsuchen', 'entre'],
      ['tafel/brd_fr_stage', 'Im Bestand suchen', 'stage']
    ]) {
      await page.evaluate((r) => BAO.app.go(r), route);
      await page.waitForTimeout(350);
      await page.click('input[aria-label="' + label + '"]');
      await page.keyboard.type(word, { delay: 25 });
      await page.waitForTimeout(150);
      const typed = await page.inputValue('input[aria-label="' + label + '"]');
      check('Suchfeld „' + label + '“ bleibt beim Tippen stehen (' + route.split('/')[0] + ')',
        typed === word && (await focusLabel()) === label, typed);
      await page.fill('input[aria-label="' + label + '"]', '');
    }

    // Enter bestätigt Dialoge
    await page.click('button[title="Titel ändern"]');
    await page.waitForSelector('.modal input');
    await page.fill('.modal input', 'Umbenannt per Enter');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(250);
    check('Enter bestätigt eine einfache Eingabe',
      await page.evaluate(() => BAO.store.getState().boards.find((b) => b.id === 'brd_fr_stage').title === 'Umbenannt per Enter')
      && (await page.locator('.modal').count()) === 0);

    await page.evaluate(() => BAO.app.go('wortschatz'));
    await page.waitForTimeout(250);
    await page.click('button:has-text("Neuer Eintrag")');
    await page.waitForSelector('.modal');
    await page.fill('.modal input >> nth=0', 'le test d’entrée');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(250);
    check('Enter speichert einen neuen Eintrag',
      await page.evaluate(() => BAO.store.getState().lexemes.some((l) => l.term === 'le test d’entrée'))
      && (await page.locator('.modal').count()) === 0);

    // Dubletten: Hinweis im Formular, Überspringen beim Einfügen, Wiederverwenden auf der Tafel
    await clearToasts();
    await page.click('button:has-text("Neuer Eintrag")');
    await page.waitForSelector('.modal');
    await page.fill('.modal input >> nth=0', 'stage');
    await page.waitForTimeout(120);
    const twin = await page.evaluate(() => {
      const note = document.querySelector('.modal .twin-note');
      return note && !note.hidden ? note.textContent : '';
    });
    check('Formular weist auf den vorhandenen Eintrag hin', twin.includes('le stage'), twin);
    // Das Formular ist ausgefüllt: Das erste Esc fragt nach, das zweite verwirft.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    const stageCount = () => page.evaluate(() => BAO.store.getState().lexemes
      .filter((l) => l.groupId === 'grp_fr9b' && BAO.ui.termLabel(l) === 'le stage').length);
    await page.click('button:has-text("Mehrere Zeilen einfügen")');
    await page.waitForSelector('.modal textarea');
    await page.fill('.modal textarea', 'le stage = das Praktikum\nle test unique = der Einzeltest');
    await page.waitForTimeout(120);
    check('Mehrere Zeilen: Vorhandenes wird angekündigt',
      (await page.locator('.modal [data-role="known"]').count()) === 1);
    await page.click('.modal button:has-text("Einträge anlegen")');
    await page.waitForTimeout(250);
    check('Mehrere Zeilen: Vorhandenes wird übersprungen, Neues angelegt',
      (await stageCount()) === 1
      && await page.evaluate(() => BAO.store.getState().lexemes.some((l) => l.term === 'le test unique')),
      String(await stageCount()));

    const noTwin = await page.evaluate(() => {
      const before = BAO.store.getState().lexemes.length;
      BAO.board.start('brd_fr_stage');
      const created = BAO.board.add('le stage');
      return { grown: BAO.store.getState().lexemes.length - before, reused: created ? created.reused : -1 };
    });
    check('Tafel: Ein getipptes Wort aus dem Bestand erzeugt keine Dublette',
      noTwin.grown === 0 && noTwin.reused === 1, JSON.stringify(noTwin));

    // Lerngruppe löschen nimmt Tafeln und Whiteboards mit
    const removal = await page.evaluate(() => {
      BAO.store.commit('Test: Gruppe mit Inhalt', (d) => {
        d.groups.push(BAO.schema.makeGroup({ id: 'grp_test_weg', subjectId: 'sub_fr', name: '8x', grade: 8 }));
        d.boards.push(BAO.schema.makeBoard({ id: 'brd_test_weg', subjectId: 'sub_fr', groupId: 'grp_test_weg', title: 'weg' }));
        d.whiteboards.push(BAO.schema.makeWhiteboard({ id: 'wbd_test_weg', subjectId: 'sub_fr', groupId: 'grp_test_weg', title: 'weg' }));
      });
      const text = BAO.stock.describeContent(BAO.stock.contentOfGroups(BAO.store.getState(), ['grp_test_weg']));
      BAO.store.commit('Test: Gruppe gelöscht', (d) => { BAO.stock.removeGroups(d, ['grp_test_weg']); });
      const s = BAO.store.getState();
      return {
        text,
        orphans: s.boards.filter((b) => b.groupId === 'grp_test_weg').length
          + s.whiteboards.filter((w) => w.groupId === 'grp_test_weg').length
      };
    });
    check('Rückfrage vor dem Löschen nennt Tafeln und Whiteboards',
      removal.text.includes('1 Tafel') && removal.text.includes('1 Whiteboard'), removal.text);
    check('Gelöschte Lerngruppe hinterlässt keine verwaisten Tafeln oder Whiteboards', removal.orphans === 0);

    // Sicherung: Stand in der Fußzeile, Strg + S, Vermerk in der Datei
    await page.evaluate(() => BAO.app.go('wortschatz'));
    await page.waitForTimeout(200);
    check('Fußzeile zeigt ungesicherte Änderungen',
      (await page.getAttribute('[data-bind="backup-state"]', 'data-backup')) === 'open');
    const [backupFile] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
    const backupJson = JSON.parse(await readFile(await backupFile.path(), 'utf8'));
    check('Strg + S erstellt die Sicherungsdatei', /\.json$/.test(backupFile.suggestedFilename()), backupFile.suggestedFilename());
    check('Sicherungsdatei enthält Tafeln und Whiteboards und ihren Zeitpunkt',
      backupJson.data.boards.length >= 1 && backupJson.data.whiteboards.length >= 1 && !!backupJson.data.meta.lastBackupAt);
    await page.waitForTimeout(200);
    check('Fußzeile meldet danach: gesichert',
      (await page.getAttribute('[data-bind="backup-state"]', 'data-backup')) === 'ok'
      && (await page.textContent('[data-bind="backup-state"]')).startsWith('Sicherungsdatei'),
      await page.textContent('[data-bind="backup-state"]'));
    await page.evaluate(() => BAO.app.go('daten'));
    await page.waitForTimeout(250);
    check('Datenansicht bestätigt den Stand der Sicherung',
      (await page.locator('.card .note[data-backup="ok"]').count()) === 1);
    check('Datenansicht zählt auch die Whiteboards',
      (await page.textContent('.data-grid')).includes('Whiteboards'));

    const due = await page.evaluate(() => {
      const day = 864e5;
      const at = (days) => new Date(Date.now() - days * day).toISOString();
      return {
        fresh: BAO.backup.status({ meta: { lastBackupAt: at(30), unsavedSince: at(2) } }).due,
        old: BAO.backup.status({ meta: { lastBackupAt: at(30), unsavedSince: at(8) } }).due,
        clean: BAO.backup.status({ meta: { lastBackupAt: at(30), unsavedSince: '' } }).due
      };
    });
    check('Erinnerung erst nach einer Woche ungesicherter Änderungen', !due.fresh && due.old && !due.clean, JSON.stringify(due));

    const track = await page.evaluate(() => {
      BAO.store.commit('Test: vor der Sicherung', (d) => { d.lexemes[0].gram = 'pl. test'; });
      BAO.backup.markBackedUp('2030-01-01T10:00:00.000Z');
      BAO.store.undo();
      const info = BAO.backup.status(BAO.store.getState());
      return { last: info.last, dirty: info.dirty };
    });
    check('Rückgängig nach dem Sichern: Datei bleibt die jüngste, Bestand gilt als geändert',
      track.last === '2030-01-01T10:00:00.000Z' && track.dirty, JSON.stringify(track));

    // Erinnerung beim Start – einmal am Tag
    await page.evaluate(() => {
      BAO.store.commit('Test: alte Änderungen', (d) => {
        d.meta.lastBackupAt = new Date(Date.now() - 30 * 864e5).toISOString();
        d.meta.unsavedSince = new Date(Date.now() - 9 * 864e5).toISOString();
      }, { undoable: false });
      BAO.store.flush();
    });
    await page.reload();
    await page.waitForFunction(() => window.BAO && window.BAO.store && window.BAO.store.getState());
    await page.waitForTimeout(350);
    const reminder = await page.evaluate(() => Array.from(document.querySelectorAll('.toast')).map((t) => t.textContent).join(' | '));
    check('Beim Start erinnert die App an die fällige Sicherung',
      reminder.includes('ohne Sicherungsdatei') && reminder.includes('Jetzt sichern'), reminder);
    check('Fußzeile hebt die fällige Sicherung hervor',
      (await page.getAttribute('[data-bind="backup-state"]', 'data-backup')) === 'due');
    await page.evaluate(() => BAO.store.flush());
    await page.reload();
    await page.waitForFunction(() => window.BAO && window.BAO.store && window.BAO.store.getState());
    await page.waitForTimeout(350);
    check('Die Erinnerung kommt nur einmal am Tag',
      (await page.evaluate(() => Array.from(document.querySelectorAll('.toast')).filter((t) => t.textContent.includes('Sicherungsdatei')).length)) === 0);
    await page.evaluate(() => BAO.backup.markBackedUp());

    // Eine Sicherungsdatei lässt sich überall ins Fenster ziehen
    await page.evaluate(() => BAO.app.go('wortschatz'));
    await page.waitForTimeout(250);
    await page.evaluate(() => {
      const json = JSON.stringify(BAO.backup.buildExport(BAO.store.getState()));
      const transfer = new DataTransfer();
      transfer.items.add(new File([json], 'sicherung.json', { type: 'application/json' }));
      document.querySelector('#view').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    });
    await page.waitForSelector('.modal', { timeout: 5000 });
    check('Abgelegte Sicherungsdatei öffnet den Import – auch außerhalb der Datenansicht',
      (await page.textContent('.modal')).includes('Zusammenführen'));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['Zielwort;Deutsch\nle dossier;die Akte\n'], 'liste.csv', { type: 'text/csv' }));
      document.querySelector('#view').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    });
    await page.waitForSelector('.modal', { timeout: 5000 });
    check('Abgelegte CSV-Liste öffnet den Wortschatz-Import',
      (await page.textContent('.modal')).includes('le dossier'));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    // Auswählen, drucken, kopieren
    await clearToasts();
    await page.check('.lex-all input');
    await page.waitForTimeout(120);
    const listed = await page.locator('.lex').count();
    check('„Alle angezeigten auswählen“ wählt die ganze Liste',
      (await page.textContent('.bulkbar strong')).trim() === listed + ' ausgewählt', await page.textContent('.bulkbar strong'));
    await page.evaluate(() => {
      window.__printed = 0;
      window.print = () => {
        window.__printed += 1;
        window.__printRows = document.querySelectorAll('#print-root .sheet__table tr').length;
        window.__printing = document.documentElement.classList.contains('is-printing');
      };
    });
    await page.click('.bulkbar button:has-text("Drucken")');
    await page.waitForSelector('.modal .sheet');
    check('Druckvorschau zeigt die ausgewählten Einträge',
      (await page.locator('.modal .sheet__table tr').count()) === listed);
    await page.selectOption('.modal select >> nth=0', 'recall');
    await page.waitForTimeout(120);
    const blanks = await page.locator('.modal .sheet__blank').count();
    const withGerman = await page.evaluate(() => {
      const ids = Array.from(document.querySelectorAll('.lex')).map((n) => n.dataset.id);
      return BAO.store.getState().lexemes.filter((l) => ids.includes(l.id) && l.translation).length;
    });
    check('Vokabeltest: eine leere Zeile je Eintrag mit deutscher Entsprechung',
      blanks === withGerman && blanks > 0 && (await page.locator('.modal .sheet__name').count()) === 1, blanks + ' / ' + withGerman);
    await page.click('.modal button:text-is("Drucken")');
    await page.waitForTimeout(250);
    const printed = await page.evaluate(() => ({ n: window.__printed, rows: window.__printRows, on: window.__printing }));
    check('Drucken übergibt genau das Blatt an den Druckdialog',
      printed.n === 1 && printed.rows === blanks && printed.on === true, JSON.stringify(printed));
    await page.keyboard.press('Shift');
    await page.waitForTimeout(120);
    check('Nach dem Drucken ist die App wieder wie zuvor',
      await page.evaluate(() => !document.documentElement.classList.contains('is-printing')
        && document.getElementById('print-root').childElementCount === 0
        && document.title === 'Boîte à Oublis'));
    const asText = await page.evaluate(async () => {
      const stage = BAO.store.getState().lexemes.find((l) => l.groupId === 'grp_fr9b' && BAO.ui.termLabel(l) === 'le stage');
      return {
        line: BAO.stock.rowsToText([{ title: '', rows: BAO.stock.rowsOfLexemes([stage]) }]),
        copied: typeof (await BAO.util.copyText('probe'))
      };
    });
    check('Wortliste als Text: Zielwort und Deutsch mit Tabulator getrennt',
      asText.line === 'le stage\tdas Praktikum' && asText.copied === 'boolean', JSON.stringify(asText));
    const orders = await page.evaluate(() => {
      const rows = BAO.stock.rowsOfLexemes(BAO.store.getState().lexemes.filter((l) => l.groupId === 'grp_fr9b'));
      const list = (options) => BAO.print.prepare([{ title: '', rows }], options).sections[0].rows;
      const mixed = (seed) => list({ order: 'shuffle', seed }).map((row) => row.term).join('|');
      const keys = list({ order: 'alpha' }).map((row) => row.sortKey);
      return {
        same: mixed(7) === mixed(7),
        other: mixed(7) !== mixed(8),
        complete: mixed(7).split('|').sort().join('|') === rows.map((row) => row.term).sort().join('|'),
        alpha: keys.every((key, i) => i === 0 || keys[i - 1].localeCompare(key, 'de') <= 0),
        stageUnderS: keys.includes('stage')
      };
    });
    check('„Gemischt“ zeigt in Vorschau und Druck dieselbe Reihenfolge',
      orders.same && orders.other && orders.complete, JSON.stringify(orders));
    check('„Alphabetisch“ ordnet nach dem Wort, nicht nach dem Artikel', orders.alpha && orders.stageUnderS, JSON.stringify(orders));

    // Auf eine Tafel legen
    await page.click('.bulkbar button:has-text("Auswahl aufheben")');
    await page.waitForTimeout(200);
    for (let i = 0; i < 3; i++) await page.locator('.lex input[type="checkbox"]').nth(i).check();
    await clearToasts();
    await page.click('.bulkbar button:has-text("Auf eine Tafel")');
    await page.waitForSelector('.modal');
    await page.selectOption('.modal select', '__new');
    await page.fill('.modal input[type="text"]', 'Prüf-Tafel');
    await page.click('.modal button:text-is("Auflegen")');
    await page.waitForTimeout(300);
    const placed = await page.evaluate(() => {
      const board = BAO.store.getState().boards.find((b) => b.title === 'Prüf-Tafel');
      return board ? { id: board.id, items: board.items.length, spread: new Set(board.items.map((i) => i.x + '/' + i.y)).size } : null;
    });
    check('Ausgewählte Einträge liegen auf der neuen Tafel – nebeneinander, nicht übereinander',
      !!placed && placed.items === 3 && placed.spread === 3, JSON.stringify(placed));
    for (let i = 0; i < 3; i++) await page.locator('.lex input[type="checkbox"]').nth(i).check();
    await clearToasts();
    await page.click('.bulkbar button:has-text("Auf eine Tafel")');
    await page.waitForSelector('.modal');
    await page.selectOption('.modal select', placed.id);
    await page.click('.modal button:text-is("Auflegen")');
    await page.waitForTimeout(300);
    check('Was schon auf der Tafel liegt, kommt nicht doppelt',
      await page.evaluate((id) => BAO.store.getState().boards.find((b) => b.id === id).items.length, placed.id) === 3);

    // Kopie für die Parallelklasse
    await page.evaluate(() => {
      BAO.store.commit('Test: Parallelklasse', (d) => {
        d.groups.push(BAO.schema.makeGroup({ id: 'grp_test_9a', subjectId: 'sub_fr', name: '9a', grade: 9 }));
      });
      BAO.app.setContext('sub_fr', 'grp_fr9b');
      BAO.app.go('tafeln');
    });
    await page.waitForTimeout(300);
    await clearToasts();
    await page.click('.tile:has-text("Umbenannt per Enter") button[title="Für eine andere Lerngruppe kopieren"]');
    await page.waitForSelector('.modal');
    await page.click('.modal button:has-text("Kopie anlegen")');
    await page.waitForTimeout(300);
    const parallel = () => page.evaluate(() => {
      const s = BAO.store.getState();
      const source = s.boards.find((b) => b.id === 'brd_fr_stage');
      const copies = s.boards.filter((b) => b.groupId === 'grp_test_9a');
      const own = (list) => list.filter((x) => x.groupId === 'grp_test_9a');
      return {
        copies: copies.length,
        sameSize: copies.length > 0 && copies.every((c) => c.items.length === source.items.length),
        resolved: copies.every((c) => BAO.select.boardEntries(s, c).length === c.items.length
          && BAO.select.boardEntries(s, c).every((e) => BAO.select.belongsToBoard(e.ref, c))),
        entries: own(s.lexemes).length + own(s.starters).length,
        allNew: own(s.lexemes).every((l) => l.status === 'new'),
        sourceUntouched: source.groupId === 'grp_fr9b'
      };
    });
    const firstCopy = await parallel();
    check('Tafel für die Parallelklasse kopiert – mit eigenem Bestand',
      firstCopy.copies === 1 && firstCopy.sameSize && firstCopy.resolved && firstCopy.entries > 0
      && firstCopy.allNew && firstCopy.sourceUntouched, JSON.stringify(firstCopy));
    await clearToasts();
    await page.click('.tile:has-text("Umbenannt per Enter") button[title="Für eine andere Lerngruppe kopieren"]');
    await page.waitForSelector('.modal');
    await page.click('.modal button:has-text("Kopie anlegen")');
    await page.waitForTimeout(300);
    const secondCopy = await parallel();
    check('Eine zweite Kopie verwendet die vorhandenen Einträge wieder',
      secondCopy.copies === 2 && secondCopy.entries === firstCopy.entries && secondCopy.resolved, JSON.stringify(secondCopy));

    const otherCopies = await page.evaluate(() => {
      let wb = null;
      let bank = null;
      BAO.store.commit('Test: Whiteboard und Wortbank kopiert', (d) => {
        wb = BAO.stock.copyWhiteboardTo(d, 'wbd_fr_notes', 'grp_test_9a');
        bank = BAO.stock.copyBankTo(d, 'bnk_fr_stage', 'grp_test_9a');
      });
      const s = BAO.store.getState();
      const source = s.whiteboards.find((w) => w.id === 'wbd_fr_notes');
      const copy = s.whiteboards.find((w) => w.id === wb.id);
      const bankCopy = s.banks.find((b) => b.id === bank.id);
      const sourceIds = new Set(source.strokes.map((st) => st.id));
      return {
        strokes: copy.strokes.length === source.strokes.length && copy.strokes.every((st) => !sourceIds.has(st.id)),
        group: copy.groupId === 'grp_test_9a' && bankCopy.groupId === 'grp_test_9a',
        bankItems: BAO.select.bankItemCount(bankCopy) === BAO.select.bankItemCount(s.banks.find((b) => b.id === 'bnk_fr_stage')),
        bankRefs: bankCopy.sections.every((sec) => sec.items.every((item) => {
          const hit = BAO.select.resolveItem(s, item);
          return hit && (hit.ref.groupId === 'grp_test_9a' || !hit.ref.groupId);
        }))
      };
    });
    check('Whiteboard und Wortbank lassen sich ebenso kopieren',
      otherCopies.strokes && otherCopies.group && otherCopies.bankItems && otherCopies.bankRefs, JSON.stringify(otherCopies));

    // Whiteboard als Bild – immer hell
    const picture = await page.evaluate(() => {
      BAO.app.applyTheme('dark');
      const board = BAO.store.getState().whiteboards.find((w) => w.id === 'wbd_fr_notes');
      const canvas = BAO.whiteboardImage.toCanvas(board);
      const corner = Array.from(canvas.getContext('2d').getImageData(1, 1, 1, 1).data);
      const themeKept = document.documentElement.dataset.theme === 'dark';
      BAO.app.applyTheme(BAO.store.getState().settings.theme);
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let inked = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] < 140 || data[i + 1] < 140 || data[i + 2] < 140) inked += 1;
      }
      return {
        width: canvas.width, height: canvas.height, corner, themeKept, inked,
        empty: BAO.whiteboardImage.toCanvas({ strokes: [] })
      };
    });
    check('Whiteboard wird vollständig als Bild gezeichnet',
      picture.width > 200 && picture.height > 100 && picture.inked > 200, JSON.stringify(picture));
    check('Das Bild ist hell wie Papier – auch bei dunkler Darstellung',
      picture.corner[0] > 225 && picture.corner[1] > 225 && picture.corner[2] > 215 && picture.themeKept, JSON.stringify(picture.corner));
    check('Ein leeres Whiteboard ergibt kein Bild', picture.empty === null);
    await page.evaluate(() => { BAO.app.setContext('sub_fr', 'grp_fr9b'); BAO.app.go('whiteboards'); });
    await page.waitForTimeout(350);
    await clearToasts();
    const [pngFile] = await Promise.all([
      page.waitForEvent('download'),
      page.click('.tile[data-whiteboard-id="wbd_fr_notes"] button[title^="Als Bild speichern"]')
    ]);
    check('„Als Bild speichern“ liefert eine PNG-Datei', /^whiteboard_.+\.png$/.test(pngFile.suggestedFilename()), pngFile.suggestedFilename());

    // Schneller in die Stunde
    const switcher = await page.evaluate(() => Array.from(document.querySelectorAll('select[aria-label="Lerngruppe wählen"] optgroup'))
      .map((group) => group.label));
    check('Lerngruppen aller Fächer stehen in einer Auswahl',
      switcher.includes('Französisch') && switcher.includes('Englisch'), switcher.join(', '));
    await page.selectOption('select[aria-label="Lerngruppe wählen"]', 'grp_en10a');
    await page.waitForTimeout(250);
    check('Ein Griff wechselt Fach und Lerngruppe zugleich',
      await page.evaluate(() => BAO.store.getState().ui.subjectId === 'sub_en' && BAO.store.getState().ui.groupId === 'grp_en10a'));
    await page.evaluate(() => BAO.app.setContext('sub_fr', 'grp_fr9b'));
    await page.waitForTimeout(200);

    await page.keyboard.press('Control+k');
    await page.waitForSelector('.palette__input');
    await page.waitForTimeout(150);
    const recents = await page.evaluate(() => Array.from(document.querySelectorAll('.palette__item .chip')).map((n) => n.textContent));
    check('Leere Schnellsuche bietet zuletzt verwendete Tafeln und Whiteboards an',
      recents.includes('Tafel') && recents.includes('Whiteboard'), recents.join(', '));
    await page.keyboard.press('Escape');

    await page.evaluate(() => BAO.app.go('start'));
    await page.waitForTimeout(300);
    check('Startseite führt zur zuletzt verwendeten Tafel oder zum Whiteboard zurück',
      (await page.locator('.dash .tile[data-work]').count()) >= 1
      && (await page.textContent('.dash__heroActions')).includes('Weiter mit'));
    check('Der Knopf „Ansicht“ nennt den geltenden Umfang',
      (await page.textContent('[data-action="toggle-simple"]')).includes('Ansicht: vollständig'));

    // Live-Hilfe bei laufender Tafel: Element auf die Tafel, statt sie zu verdrängen
    await page.evaluate(() => BAO.app.go('tafel/brd_fr_stage'));
    await page.waitForTimeout(450);
    const itemsBefore = await page.evaluate(() => BAO.store.getState().boards.find((b) => b.id === 'brd_fr_stage').items.length);
    await page.evaluate(() => { BAO.app.openLiveHelp(); });
    await page.waitForSelector('.modal');
    const liveTitle = await page.textContent('.modal h2');
    await page.fill('.modal input >> nth=0', 'tenir le coup');
    await page.fill('.modal input >> nth=1', 'durchhalten');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(350);
    const liveBoard = await page.evaluate(() => {
      const s = BAO.store.getState();
      const entry = s.lexemes.find((l) => l.term === 'tenir le coup');
      return {
        items: s.boards.find((b) => b.id === 'brd_fr_stage').items.length,
        translation: entry ? entry.translation : '',
        boardActive: BAO.board.isActive(),
        sessionActive: BAO.session.getState().active,
        hash: window.location.hash
      };
    });
    check('Live-Hilfe legt bei laufender Tafel ein Element auf die Tafel',
      liveTitle.includes('auf die Tafel') && liveBoard.items === itemsBefore + 1 && liveBoard.translation === 'durchhalten',
      JSON.stringify(liveBoard));
    check('Die Tafel bleibt dabei auf dem Beamer',
      liveBoard.boardActive && !liveBoard.sessionActive && liveBoard.hash.indexOf('#/tafel/') === 0, JSON.stringify(liveBoard));

    // Beispieldaten entfernen – Eigenes bleibt
    await page.evaluate(() => BAO.app.go('tafeln'));
    await page.waitForTimeout(300);
    check('Hinweis auf die Beispieldaten erscheint in der Beispiel-Lerngruppe',
      (await page.locator('.sample-note').count()) === 1);
    await clearToasts();
    await page.click('.sample-note button:has-text("Beispiele entfernen")');
    await page.waitForSelector('.modal');
    const sampleQuestion = await page.textContent('.modal');
    await page.click('.modal button:has-text("Beispiele entfernen")');
    await page.waitForTimeout(350);
    const cleaned = await page.evaluate(() => {
      const s = BAO.store.getState();
      const gone = ['grp_fr9b', 'grp_en10a'];
      const left = (list) => list.filter((x) => gone.includes(x.groupId)).length;
      return {
        groups: s.groups.map((g) => g.id),
        subjects: s.subjects.length,
        orphans: left(s.lexemes) + left(s.starters) + left(s.banks) + left(s.boards) + left(s.whiteboards) + left(s.units),
        own: s.boards.filter((b) => b.groupId === 'grp_test_9a').length,
        context: s.ui.groupId,
        sample: BAO.stock.hasSampleData(s)
      };
    });
    check('Rückfrage nennt die Beispiel-Lerngruppen und was dazugehört',
      sampleQuestion.includes('9b') && sampleQuestion.includes('10a') && sampleQuestion.includes('Betroffen'), sampleQuestion.slice(0, 160));
    check('Beispieldaten sind restlos entfernt',
      !cleaned.groups.includes('grp_fr9b') && !cleaned.groups.includes('grp_en10a') && cleaned.orphans === 0 && !cleaned.sample,
      JSON.stringify(cleaned));
    check('Eigene Lerngruppe, ihre Tafeln und die Fächer bleiben erhalten',
      cleaned.groups.includes('grp_test_9a') && cleaned.own === 2 && cleaned.subjects === 2 && cleaned.context === 'grp_test_9a',
      JSON.stringify(cleaned));
    await page.evaluate(() => BAO.store.undo());
    await page.waitForTimeout(250);
    check('Das Entfernen lässt sich rückgängig machen',
      await page.evaluate(() => BAO.store.getState().groups.some((g) => g.id === 'grp_fr9b') && BAO.stock.hasSampleData(BAO.store.getState())));

    // Schmale Bildschirme: Tablet hochkant und Handy
    await page.evaluate(() => { BAO.app.setContext('sub_fr', 'grp_fr9b'); });
    for (const [name, width, height] of [['Tablet hochkant', 768, 1024], ['Handy', 390, 800]]) {
      await page.setViewportSize({ width, height });
      let worst = 0;
      const culprits = [];
      for (const route of ['tafeln', 'wortschatz', 'daten']) {
        await page.evaluate((r) => BAO.app.go(r), route);
        await page.waitForTimeout(250);
        const found = await page.evaluate(() => {
          const frames = [document.documentElement, document.querySelector('.main'), document.querySelector('.topbar')];
          const over = Math.max.apply(null, frames.map((frame) =>
            frame.scrollWidth - (frame === document.documentElement ? window.innerWidth : frame.clientWidth)));
          // Wer ragt hinaus? Das äußerste Element, dessen Elternteil noch im Rahmen liegt.
          const names = [];
          if (over > 1) {
            [document.body].concat(frames.slice(1)).forEach((frame) => {
              const limit = frame === document.body ? window.innerWidth : frame.getBoundingClientRect().right;
              frame.querySelectorAll('*').forEach((el) => {
                const right = el.getBoundingClientRect().right;
                if (right > limit + 1 && el.parentElement.getBoundingClientRect().right <= limit + 1) {
                  const name = el.tagName.toLowerCase() + '.' + String(el.className).trim().split(/\s+/).join('.')
                    + ' „' + (el.textContent || '').trim().slice(0, 30) + '“ +' + Math.round(right - limit);
                  if (names.indexOf(name) < 0) names.push(name);
                }
              });
            });
          }
          return { over, names: names.slice(0, 4) };
        });
        worst = Math.max(worst, found.over);
        found.names.forEach((item) => culprits.push(route + ': ' + item));
      }
      const railWidth = await page.evaluate(() => document.querySelector('.rail').getBoundingClientRect().width);
      check(name + ': nichts läuft seitlich aus dem Bild, die Leiste ist schmal', worst <= 1 && railWidth <= 64,
        'Überstand ' + worst + ' px, Leiste ' + railWidth + ' px' + (culprits.length ? ' – ' + culprits.join('; ') : ''));
      await page.screenshot({ path: join(shotDir, 'schmal-' + width + '.png') });
    }
    await page.setViewportSize({ width: 1600, height: 950 });
    await page.evaluate(() => BAO.app.go('wortschatz'));
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(shotDir, 'wortschatz-auswahl.png') });
  }

  section('Konsolenausgaben');
  check('keine Fehler in der Browserkonsole', consoleErrors.length === 0,
    consoleErrors.slice(0, 5).join(' | '));
  await context.close();
}

/* --- 15. Portable Einzeldatei ---------------------------------------------- */
async function checkPortable(browser) {
  section('15. Portable Einzeldatei (dist/boite-a-oublis.html)');
  const portable = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const distPage = await portable.newPage();
  const distErrors = [];
  distPage.on('pageerror', (error) => distErrors.push('pageerror: ' + error.message));
  distPage.on('console', (message) => {
    if (message.type() === 'error') distErrors.push('console: ' + message.text());
  });
  await distPage.goto(distUrl);
  await distPage.waitForFunction(() => window.BAO && window.BAO.store && window.BAO.store.getState());

  // Der Einbettungsfehler machte aus util.$$ ein util.$ – seither liefert
  // util.$ eine Liste statt eines Elements und jedes Formular bricht ab.
  const helpers = await distPage.evaluate(() => {
    const one = BAO.util.$('.rail__item');
    const many = BAO.util.$$('.rail__item');
    return {
      singleIsElement: !!(one && one.tagName),
      manyIsArray: Array.isArray(many) && many.length > 1
    };
  });
  check('util.$ liefert in der Einzeldatei ein Element', helpers.singleIsElement, JSON.stringify(helpers));
  check('util.$$ liefert in der Einzeldatei eine Liste', helpers.manyIsArray, JSON.stringify(helpers));

  await distPage.evaluate(() => { BAO.app.setContext('sub_fr', 'grp_fr9b'); BAO.app.go('satzanfaenge'); });
  await distPage.waitForTimeout(300);
  await distPage.click('button:has-text("Neuer Satzanfang")');
  await distPage.waitForSelector('.modal', { timeout: 5000 });
  await distPage.fill('.modal input >> nth=0', 'Portable ___.');
  await distPage.click('.modal button:text-is("Speichern")');
  await distPage.waitForTimeout(300);
  check('Satzanfang lässt sich auch in der Einzeldatei anlegen',
    await distPage.evaluate(() => BAO.store.getState().starters.some((s) => s.text === 'Portable ___.')));

  await distPage.evaluate(() => { BAO.app.go('wortschatz'); });
  await distPage.waitForTimeout(300);
  await distPage.click('button:has-text("Neuer Eintrag")');
  await distPage.waitForSelector('.modal');
  await distPage.fill('.modal input >> nth=0', 'la portabilité');
  await distPage.click('.modal button:text-is("Speichern")');
  await distPage.waitForTimeout(300);
  check('Wortschatzeintrag lässt sich auch in der Einzeldatei anlegen',
    await distPage.evaluate(() => BAO.store.getState().lexemes.some((l) => l.term === 'la portabilité')));

  await distPage.evaluate(() => { BAO.app.go('tafel/brd_fr_stage'); });
  await distPage.waitForTimeout(500);
  const distFrame = await distPage.locator('.stage-frame').boundingBox();
  check('Tafel zeichnet sich auch in der Einzeldatei',
    await distPage.locator('.stage-frame .bcard').count() > 0);
  await distPage.mouse.dblclick(distFrame.x + distFrame.width * 0.5, distFrame.y + distFrame.height * 0.85);
  await distPage.waitForTimeout(250);
  await distPage.keyboard.type('le classeur');
  await distPage.keyboard.press('Enter');
  await distPage.waitForTimeout(350);
  check('Element lässt sich auch in der Einzeldatei auf der Fläche anlegen',
    await distPage.evaluate(() => BAO.store.getState().lexemes.some((l) => l.term === 'le classeur')));

  await distPage.evaluate(() => { BAO.app.go('whiteboard/wbd_fr_notes'); });
  await distPage.waitForTimeout(500);
  const distInk = await distPage.locator('.wb-ink').boundingBox();
  const distBefore = await distPage.evaluate(() => BAO.views.whiteboard.controller().strokeCount());
  await distPage.evaluate(({ x, y }) => {
    const canvas = document.querySelector('.wb-ink');
    const fire = (kind, px, py, more) => canvas.dispatchEvent(new PointerEvent(kind, Object.assign({
      pointerType: 'pen', pointerId: 5, isPrimary: true, bubbles: true, cancelable: true,
      clientX: px, clientY: py, pressure: 0.6, buttons: 1
    }, more || {})));
    fire('pointerdown', x, y);
    for (let i = 1; i <= 15; i++) fire('pointermove', x + i * 8, y + Math.cos(i / 2) * 10);
    fire('pointerup', x + 120, y, { buttons: 0, pressure: 0 });
  }, { x: distInk.x + distInk.width * 0.4, y: distInk.y + distInk.height * 0.6 });
  await distPage.waitForTimeout(200);
  check('Whiteboard: der Stift schreibt auch in der Einzeldatei',
    await distPage.evaluate(() => BAO.views.whiteboard.controller().strokeCount()) === distBefore + 1);
  await distPage.screenshot({ path: join(shotDir, 'whiteboard-einzeldatei.png') });


  const [distBeamer] = await Promise.all([
    portable.waitForEvent('page').catch(() => null),
    distPage.click('[data-action="beamer"]')
  ]);
  if (distBeamer) {
    distBeamer.on('pageerror', (error) => distErrors.push('pageerror (Beamerfenster): ' + error.message));
    await distBeamer.waitForTimeout(400);
    const distBeam = await distBeamer.evaluate(() => {
      const canvas = document.querySelector('.wb-beam__ink');
      if (!canvas) return { layer: false, dark: 0 };
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let dark = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200 && data[i] + data[i + 1] + data[i + 2] < 300) dark++;
      return { layer: true, dark, controls: document.querySelectorAll('button, .wb-tools').length };
    });
    check('Whiteboard: Das Beamerfenster zeigt die Tinte auch aus der Einzeldatei',
      distBeam.layer && distBeam.dark > 200 && distBeam.controls === 0, JSON.stringify(distBeam));
    await distPage.evaluate(() => BAO.output.closeWindow());
  } else {
    check('Whiteboard: Beamerfenster aus der Einzeldatei geöffnet', false, 'kein zweites Fenster erhalten');
  }

  check('keine Fehler in der Einzeldatei', distErrors.length === 0, distErrors.slice(0, 3).join(' | '));
  await portable.close();
}

/* ==========================================================================
   Ablauf
   Ohne Angabe läuft alles. Mit Kürzeln laufen nur die genannten Teile:
     node tests/e2e.mjs 14c 14g      (npm test -- 14c 14g)
   „haupt“ steht für die Abschnitte 1 bis 14b, die aufeinander aufbauen.
   ========================================================================== */
const PARTS = [
  ['haupt', checkMain],
  ['14c', checkBoardKeyboard],
  ['14d', checkDialogs],
  ['14e', checkStockAtStart],
  ['14f', checkFullStorage],
  ['14g', checkTwoWindows],
  ['14h', checkFullscreenLayers],
  ['14i', checkSmallFixes],
  ['14j', checkGenderByLanguage],
  ['14k', checkCsvImport],
  ['14l', checkAccessibility],
  ['14m', checkAutoBackup],
  ['14n', checkPalm],
  ['14o', checkWhiteboardBeam],
  ['14p', checkInkDatabase],
  ['15', checkPortable]
];

async function run() {
  const wanted = process.argv.slice(2).filter((arg) => !arg.startsWith('-')).map((arg) => arg.toLowerCase());
  const unknown = wanted.filter((id) => !PARTS.some((part) => part[0] === id));
  if (unknown.length) {
    console.error('Unbekannter Teil: ' + unknown.join(', ') + '. Möglich sind: ' + PARTS.map((part) => part[0]).join(', '));
    process.exit(2);
  }

  await mkdir(shotDir, { recursive: true });
  const browser = await playwright.chromium.launch(LAUNCH);
  console.log('Browser: Chromium ' + browser.version());
  for (const [id, part] of PARTS) {
    if (!wanted.length || wanted.includes(id)) await part(browser);
  }
  await browser.close();

  console.log('\n' + passed + ' Prüfungen bestanden, ' + failed + ' fehlgeschlagen.');
  if (failed) {
    console.log('\nFehlgeschlagen:');
    failures.forEach((f) => console.log('  - ' + f));
    process.exit(1);
  }
  console.log('Bildschirmfotos: tests/output/');
}

run().catch((error) => {
  console.error('\nTestlauf abgebrochen:', error);
  process.exit(1);
});
