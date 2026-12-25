import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, memoryStorage, plain } from './setup.mjs';

const KEY = 'bao.state.v1';

/** Ein Fenster der App über einem (gemeinsamen) Speicher. */
function openWindow(storage, options = {}) {
  const BAO = loadApp({ storage, quiet: true });
  BAO.store.init(options);
  return BAO;
}

function addWord(BAO, term) {
  BAO.store.commit('Eintrag angelegt', (draft) => { draft.lexemes.push(BAO.schema.makeLexeme({ term })); });
}

const terms = (BAO) => BAO.store.getState().lexemes.map((entry) => entry.term);

test('Erster Start: Beispielbestand wird angelegt und abgelegt', () => {
  const storage = memoryStorage();
  const BAO = openWindow(storage);
  assert.ok(BAO.store.getState().lexemes.length > 0);
  assert.equal(BAO.store.hold(), null);
  assert.equal(JSON.parse(storage.getItem(KEY)).schemaVersion, BAO.schema.SCHEMA_VERSION);
});

test('Zweiter Start: derselbe Bestand, und nichts wird neu geschrieben', () => {
  const storage = memoryStorage();
  const first = openWindow(storage);
  addWord(first, 'bleibt');
  first.store.flush();
  const raw = storage.getItem(KEY);
  let writes = 0;
  const setItem = storage.setItem;
  storage.setItem = (key, value) => { if (key === KEY) writes += 1; setItem(key, value); };
  const second = openWindow(storage);
  assert.ok(terms(second).includes('bleibt'));
  assert.equal(writes, 0, 'bloßes Öffnen schreibt nicht');
  assert.equal(storage.getItem(KEY), raw);
});

test('Rückgängig und Wiederholen', () => {
  const BAO = openWindow(memoryStorage(), { seed: false });
  addWord(BAO, 'eins');
  addWord(BAO, 'zwei');
  assert.equal(BAO.store.lastUndoLabel(), 'Eintrag angelegt');
  assert.equal(BAO.store.undo(), 'Eintrag angelegt');
  assert.deepEqual(plain(terms(BAO)), ['eins']);
  assert.equal(BAO.store.redo(), 'Eintrag angelegt');
  assert.deepEqual(plain(terms(BAO)), ['eins', 'zwei']);
  BAO.store.undo();
  addWord(BAO, 'drei');
  assert.equal(BAO.store.canRedo(), false, 'eine neue Änderung beendet das Wiederholen');
  assert.deepEqual(plain(terms(BAO)), ['eins', 'drei']);
});

test('Ansichtsänderungen stehen nicht im Verlauf, ein abgebrochener Eingriff ändert nichts', () => {
  const BAO = openWindow(memoryStorage(), { seed: false });
  BAO.store.commit('Thema', (draft) => { draft.settings.theme = 'dark'; }, { undoable: false });
  assert.equal(BAO.store.canUndo(), false);
  assert.equal(BAO.store.getState().settings.theme, 'dark');
  assert.equal(BAO.store.getState().meta.unsavedSince, '', 'keine inhaltliche Änderung');
  const result = BAO.store.commit('Abbruch', (draft) => { draft.lexemes.push({}); return false; });
  assert.equal(result, null);
  assert.equal(BAO.store.getState().lexemes.length, 0);
  addWord(BAO, 'inhaltlich');
  assert.notEqual(BAO.store.getState().meta.unsavedSince, '', 'ab jetzt gibt es Ungesichertes');
});

test('Beschädigter Bestand: nichts wird überschrieben, bevor entschieden ist', () => {
  const storage = memoryStorage();
  const broken = '{"schemaVersion":3,"lexemes":[{"id":"l1","term":"wert';
  storage.setItem(KEY, broken);
  const BAO = openWindow(storage);
  assert.equal(BAO.store.hold().reason, 'corrupt');
  assert.equal(BAO.store.heldRaw(), broken);
  addWord(BAO, 'trotzdem gearbeitet');
  BAO.store.flush();
  assert.equal(storage.getItem(KEY), broken, 'der alte Stand liegt unverändert da');

  const outcome = BAO.store.resolveHold();
  assert.deepEqual(plain(outcome), { reason: 'corrupt', kept: true });
  assert.equal(BAO.store.hold(), null);
  assert.ok(JSON.parse(storage.getItem(KEY)).lexemes.some((entry) => entry.term === 'trotzdem gearbeitet'));
  const aside = BAO.storage.listAside();
  assert.equal(aside.length, 1);
  assert.equal(BAO.storage.readAside(aside[0].key), broken, 'der alte Stand bleibt als Kopie erhalten');
});

test('Teilweise beschädigter Bestand: Reparatur erst nach Zustimmung', () => {
  const storage = memoryStorage();
  const seedWindow = openWindow(storage);
  const damaged = plain(seedWindow.store.getState());
  damaged.starters = 'kaputt';
  const raw = JSON.stringify(damaged);
  storage.setItem(KEY, raw);

  const BAO = openWindow(storage);
  const hold = BAO.store.hold();
  assert.equal(hold.reason, 'repaired');
  assert.match(hold.warnings[0], /Liste „starters“ war beschädigt/);
  assert.equal(hold.warnings.length, 3, 'auch die Verweise auf die verlorenen Satzanfänge werden genannt');
  assert.equal(BAO.store.getState().lexemes.length, damaged.lexemes.length, 'der lesbare Teil ist da');
  addWord(BAO, 'weitergearbeitet');
  BAO.store.flush();
  assert.equal(storage.getItem(KEY), raw, 'der beschädigte Stand liegt unverändert da');
  BAO.store.resolveHold();
  const stored = JSON.parse(storage.getItem(KEY));
  assert.deepEqual(stored.starters, []);
  assert.ok(stored.lexemes.some((entry) => entry.term === 'weitergearbeitet'));
  assert.equal(BAO.storage.readAside(BAO.storage.listAside()[0].key), raw);
});

test('Bestand aus einer neueren Programmversion: dieses Fenster schreibt nie', () => {
  const storage = memoryStorage();
  const future = JSON.stringify({ schemaVersion: 99, lexemes: [{ id: 'l1', term: 'von morgen' }], zukunft: { feld: 1 } });
  storage.setItem(KEY, future);
  const BAO = openWindow(storage);
  assert.equal(BAO.store.hold().reason, 'newer');
  assert.deepEqual(plain(terms(BAO)), ['von morgen']);
  addWord(BAO, 'geht nicht verloren, wird aber nicht abgelegt');
  BAO.store.flush();
  assert.equal(BAO.store.resolveHold(), null, 'hier hilft nur das neuere Programm');
  assert.equal(storage.getItem(KEY), future);
});

test('Zwei Fenster: wer nichts Offenes hat, übernimmt den Stand des anderen', () => {
  const storage = memoryStorage();
  const a = openWindow(storage);
  const b = openWindow(storage);
  a.store.commit('Gruppe', (draft) => { draft.ui.groupId = 'grp_en10a'; draft.ui.subjectId = 'sub_en'; }, { undoable: false });
  a.store.flush();
  b.store.checkExternal();
  b.store.commit('Gruppe', (draft) => { draft.ui.groupId = 'grp_fr9b'; draft.ui.subjectId = 'sub_fr'; }, { undoable: false });
  addWord(b, 'aus Fenster B');
  b.store.flush();

  const seen = [];
  a.store.subscribe((state, meta) => seen.push(meta.reason));
  a.store.checkExternal();
  assert.ok(terms(a).includes('aus Fenster B'));
  assert.deepEqual(seen, ['external']);
  assert.equal(a.store.hold(), null);
  assert.equal(a.store.getState().ui.groupId, 'grp_en10a', 'die eigene Lerngruppe bleibt gewählt');
  assert.equal(a.store.canUndo(), false, 'der Verlauf des alten Stands gilt nicht mehr');
});

test('Zwei Fenster: bei eigenen offenen Änderungen wird gefragt statt überschrieben', () => {
  const storage = memoryStorage();
  const a = openWindow(storage);
  const b = openWindow(storage);
  addWord(a, 'aus Fenster A');             // noch nicht abgelegt
  addWord(b, 'aus Fenster B');
  b.store.flush();
  const fromB = storage.getItem(KEY);

  a.store.flush();
  assert.equal(a.store.hold().reason, 'conflict');
  assert.equal(storage.getItem(KEY), fromB, 'Fenster A hat nichts überschrieben');

  assert.deepEqual(plain(a.store.resolveHold('merge')), { reason: 'conflict', choice: 'merge' });
  const merged = JSON.parse(storage.getItem(KEY)).lexemes.map((entry) => entry.term);
  assert.ok(merged.includes('aus Fenster A') && merged.includes('aus Fenster B'));
});

test('Zwei Fenster: „der andere Stand gilt“ und „mein Stand gilt“', () => {
  for (const choice of ['theirs', 'mine']) {
    const storage = memoryStorage();
    const a = openWindow(storage);
    const b = openWindow(storage);
    addWord(a, 'aus Fenster A');
    addWord(b, 'aus Fenster B');
    b.store.flush();
    a.store.flush();
    assert.equal(a.store.resolveHold(choice).choice, choice);
    a.store.flush();
    const stored = JSON.parse(storage.getItem(KEY)).lexemes.map((entry) => entry.term);
    assert.equal(stored.includes('aus Fenster A'), choice === 'mine');
    assert.equal(stored.includes('aus Fenster B'), choice === 'theirs');
  }
});

test('Bestand ersetzen: der bisherige liegt als Sicherheitskopie bereit und kommt mit „Rückgängig“ zurück', () => {
  const storage = memoryStorage();
  const BAO = openWindow(storage);
  const before = BAO.store.getState().lexemes.length;
  BAO.store.replaceState(BAO.schema.emptyState(), 'Bestand geleert');
  assert.equal(BAO.store.getState().lexemes.length, 0);
  assert.equal(BAO.storage.loadSafetyCopy().state.lexemes.length, before);
  assert.equal(BAO.store.undo(), 'Bestand geleert');
  assert.equal(BAO.store.getState().lexemes.length, before);
});

test('Voller Speicher: wird gemeldet, die Arbeit geht im Fenster weiter', () => {
  const roomy = memoryStorage();
  openWindow(roomy, { seed: false });
  const empty = roomy.getItem(KEY);
  // Platz für den leeren Bestand und einen kurzen Eintrag, nicht für einen langen.
  const tight = memoryStorage(KEY.length + empty.length + 1000);
  tight.setItem(KEY, empty);
  const BAO = openWindow(tight, { seed: false });
  BAO.store.commit('Viel Text', (draft) => {
    draft.lexemes.push(BAO.schema.makeLexeme({ term: 'x'.repeat(2000) }));
  });
  BAO.store.flush();
  const info = BAO.store.storageInfo();
  assert.deepEqual([info.state, info.kind, info.unsaved], ['error', 'quota', true]);
  assert.equal(BAO.store.getState().lexemes.length, 1, 'der Eintrag ist im Fenster noch da');
  assert.equal(JSON.parse(tight.getItem(KEY)).lexemes.length, 0, 'abgelegt ist der Stand von vorher');

  // Wird wieder Platz, kommt der offene Stand beim nächsten Ablegen an.
  BAO.store.commit('Gekürzt', (draft) => { draft.lexemes[0].term = 'kurz'; });
  BAO.store.flush();
  assert.equal(BAO.store.storageInfo().state, 'ok');
  assert.equal(JSON.parse(tight.getItem(KEY)).lexemes[0].term, 'kurz');
});

test('Die Reihenfolge der Felder eines Whiteboards bleibt über jede Änderung hinweg dieselbe', () => {
  // Bei jeder Änderung werden die Striche aus dem Bestand genommen und wieder eingesetzt.
  // Rutschte das Feld dabei ans Ende, änderte sich der abgelegte Text, ohne dass sich
  // am Whiteboard etwas getan hat.
  const storage = memoryStorage();
  const BAO = loadApp({ storage, quiet: true });
  BAO.store.init({ seed: false });
  BAO.store.commit('Whiteboard angelegt', (draft) => {
    const board = BAO.schema.makeWhiteboard({ title: 'Tafel' });
    board.strokes.push(BAO.schema.makeStroke({ tool: 'pen', points: [1, 2, 0.5, 3, 4, 0.5] }));
    draft.whiteboards.push(board);
  });
  const keys = () => Object.keys(BAO.store.getState().whiteboards[0]).join(',');
  const before = keys();
  assert.doesNotMatch(before, /strokes$/, 'die Striche stehen nicht ohnehin am Ende: ' + before);
  BAO.store.flush();
  const stored = JSON.stringify(JSON.parse(storage.getItem('bao.state.v1')).whiteboards);
  BAO.store.commit('Eintrag angelegt', (draft) => { draft.lexemes.push(BAO.schema.makeLexeme({ term: 'x' })); });
  assert.equal(keys(), before);
  BAO.store.undo();
  BAO.store.redo();
  assert.equal(keys(), before);
  BAO.store.flush();
  assert.equal(JSON.stringify(JSON.parse(storage.getItem('bao.state.v1')).whiteboards), stored);
});
