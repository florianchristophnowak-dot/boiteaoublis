import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, memoryInk, memoryStorage, plain } from './setup.mjs';

const KEY = 'bao.state.v1';

/** Wartet, bis alles abgearbeitet ist, was gerade ansteht (Zusagen und kurze Wartezeiten). */
async function quiet(rounds = 6, ms = 0) {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setTimeout(resolve, ms));
}

/** Ein Fenster der App über einem (gemeinsamen) Speicher und einer (gemeinsamen) Datenbank. */
async function openWindow(storage, ink, options = {}) {
  const BAO = loadApp({ storage, ink, quiet: true });
  BAO.store.timing.stall = [5, 10];
  BAO.store.init(options);
  await new Promise((resolve) => BAO.store.whenReady(resolve));
  await quiet();
  return BAO;
}

let serial = 0;
function makeStroke(BAO) {
  serial += 1;
  return BAO.schema.makeStroke({ tool: 'pen', points: [serial, 1, 0.5, serial + 4, 9, 0.5, serial + 8, 2, 0.5] });
}

function addBoard(BAO, title, count = 0) {
  let id = '';
  BAO.store.commit('Whiteboard angelegt', (draft) => {
    const board = BAO.schema.makeWhiteboard({ title });
    for (let i = 0; i < count; i++) board.strokes.push(makeStroke(BAO));
    draft.whiteboards.push(board);
    id = board.id;
  });
  return id;
}

function draw(BAO, boardId, count = 1) {
  for (let i = 0; i < count; i++) {
    BAO.store.commit('Strich gezeichnet', (draft) => {
      const board = draft.whiteboards.find((item) => item.id === boardId);
      board.strokes = board.strokes.concat([makeStroke(BAO)]);
    });
  }
}

const board = (BAO, id) => BAO.store.getState().whiteboards.find((item) => item.id === id);
const strokeIds = (BAO, id) => board(BAO, id).strokes.map((stroke) => stroke.id);
const stored = (storage) => JSON.parse(storage.getItem(KEY));
const dbIds = (ink, gen, id) => (ink.strokes(gen)[id] || []).map((stroke) => stroke.id);

async function save(BAO) {
  BAO.store.flush();
  await quiet();
}

test('Umzug: Die Striche wandern in die Datenbank, das Dokument verweist nur noch auf sie', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  // Ein Bestand wie aus einer älteren Programmdatei: die Striche im Dokument.
  const old = await openWindow(storage, null, { seed: false });
  const id = addBoard(old, 'Handschrift', 150);
  old.store.flush();
  assert.equal(stored(storage).whiteboards[0].strokes.length, 150);
  assert.equal(stored(storage).inkStore, undefined);

  const BAO = await openWindow(storage, ink);
  const doc = stored(storage);
  assert.equal(doc.whiteboards[0].strokes, undefined, 'keine Striche mehr im Dokument');
  assert.equal(doc.inkStore.rev, 1);
  assert.deepEqual(doc.inkStore.counts, { [id]: 150 });
  assert.deepEqual(dbIds(ink, doc.inkStore.gen, id), plain(strokeIds(BAO, id)));
  assert.equal(BAO.store.storageInfo().ink.place, 'idb');
  assert.equal(BAO.store.storageInfo().ink.strokes, 150);
  assert.equal(doc.schemaVersion, BAO.schema.SCHEMA_VERSION);

  // Ein neuer Start liest sie von dort – und schreibt nichts, weil sich nichts geändert hat.
  const raw = storage.getItem(KEY);
  const writes = ink.log.length;
  const again = await openWindow(storage, ink);
  assert.deepEqual(plain(strokeIds(again, id)), plain(strokeIds(BAO, id)));
  assert.equal(storage.getItem(KEY), raw);
  assert.equal(ink.log.length, writes);
});

test('Ohne Datenbank bleibt alles beim lokalen Speicher', async () => {
  const storage = memoryStorage();
  const BAO = await openWindow(storage, null, { seed: false });
  const id = addBoard(BAO, 'Handschrift', 3);
  draw(BAO, id);
  BAO.store.flush();
  assert.equal(stored(storage).whiteboards[0].strokes.length, 4);
  assert.equal(BAO.store.storageInfo().ink.place, 'inline');
});

test('Ein Strich mehr schreibt einen Block, nicht den Bestand', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  const BAO = await openWindow(storage, ink, { seed: false });
  const big = addBoard(BAO, 'Groß', 1000);
  const small = addBoard(BAO, 'Klein', 10);
  await save(BAO);
  const gen = stored(storage).inkStore.gen;
  ink.log.length = 0;

  draw(BAO, small);
  await save(BAO);
  assert.equal(ink.log.length, 1);
  assert.deepEqual([ink.log[0].blocks, ink.log[0].strokes], [1, 11], 'nur der eine Block des kleinen Whiteboards');
  draw(BAO, big);
  await save(BAO);
  assert.equal(ink.log[1].blocks, 1);
  assert.ok(ink.log[1].strokes <= 64);
  assert.deepEqual(stored(storage).inkStore.counts, { [big]: 1001, [small]: 11 });
  assert.equal(stored(storage).inkStore.gen, gen, 'dieselbe Generation wird fortgeschrieben');
  assert.deepEqual(dbIds(ink, gen, big), plain(strokeIds(BAO, big)));

  // Änderungen ohne Handschrift lassen die Datenbank in Ruhe.
  ink.log.length = 0;
  BAO.store.commit('Titel', (draft) => { draft.whiteboards[0].title = 'Umbenannt'; });
  await save(BAO);
  assert.equal(ink.log.length, 0);
});

test('Erst die Striche, dann das Dokument', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  const BAO = await openWindow(storage, ink, { seed: false });
  const id = addBoard(BAO, 'Tafel', 2);
  await save(BAO);
  const before = stored(storage).inkStore;

  ink.pause();
  draw(BAO, id);
  await quiet(4, 120);                       // die verzögerte Speicherung ist fällig, die Datenbank antwortet noch nicht
  assert.deepEqual(stored(storage).inkStore, before, 'das Dokument verweist noch nicht auf den neuen Strich');
  assert.equal(BAO.store.storageInfo().unsaved, true);
  ink.resume();
  await quiet();
  assert.equal(stored(storage).inkStore.rev, before.rev + 1);
  assert.equal(stored(storage).inkStore.counts[id], 3);
  assert.equal(BAO.store.storageInfo().unsaved, false);

});

/** Eine Kopie der Datenbank, wie sie in diesem Augenblick ist – ohne Aufträge, die noch warten. */
function snapshotOfDb(ink) {
  const copy = memoryInk();
  for (const [gen, meta] of ink.gens) copy.gens.set(gen, { ...meta });
  for (const [gen, boards] of ink.blocks) copy.blocks.set(gen, new Map([...boards].map(([key, parts]) => [key, new Map(parts)])));
  return copy;
}

test('Schließt das Fenster, während ein Strich unterwegs ist, nennt das Dokument den Stand davor', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  const BAO = await openWindow(storage, ink, { seed: false });
  const id = addBoard(BAO, 'Tafel', 3);
  await save(BAO);
  const before = stored(storage).inkStore;

  ink.pause();
  draw(BAO, id);
  BAO.store.commit('Eintrag angelegt', (draft) => { draft.lexemes.push(BAO.schema.makeLexeme({ term: 'MIT-DEM-STRICH' })); });
  BAO.store.flush();
  const closing = stored(storage);
  assert.deepEqual(closing.inkStore, before, 'kein Verweis auf etwas, das die Datenbank noch nicht bestätigt hat');
  assert.ok(closing.lexemes.some((entry) => entry.term === 'MIT-DEM-STRICH'), 'alles andere ist abgelegt');

  // Fall 1: Das Fenster ist zu, der Strich kam nie an. Der Bestand ist in sich stimmig – ohne Rückfrage.
  const lost = loadApp({ storage: memoryStorage(), ink: snapshotOfDb(ink), quiet: true });
  lost.storage.writeRaw(storage.getItem(KEY));
  lost.store.init();
  await new Promise((resolve) => lost.store.whenReady(resolve));
  assert.equal(lost.store.hold(), null);
  assert.equal(board(lost, id).strokes.length, 3);

  // Fall 2: Das Fenster lebt weiter (es war nur verdeckt). Sobald die Datenbank bestätigt, folgt das Dokument.
  assert.equal(BAO.store.storageInfo().unsaved, true);
  ink.resume();
  await quiet();
  assert.equal(stored(storage).inkStore.rev, before.rev + 1);
  assert.equal(stored(storage).inkStore.counts[id], 4);
  assert.equal(BAO.store.storageInfo().unsaved, false);
  assert.deepEqual(dbIds(ink, before.gen, id), plain(strokeIds(BAO, id)));
});

test('Ist die Datenbank weiter als das Dokument, zählt ihr Stand', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  const first = await openWindow(storage, ink, { seed: false });
  const id = addBoard(first, 'Tafel', 3);
  await save(first);
  const document = storage.getItem(KEY);
  // Der Strich kommt in der Datenbank an, das Dokument dazu wird nicht mehr geschrieben (Absturz).
  draw(first, id);
  await quiet(2);
  assert.equal(storage.getItem(KEY), document, 'das Dokument ist noch das alte');

  const later = memoryStorage();
  later.setItem(KEY, document);
  const BAO = await openWindow(later, ink, { seed: false });
  assert.equal(BAO.store.hold(), null);
  assert.equal(board(BAO, id).strokes.length, 4, 'der Strich aus der Datenbank ist da');
  assert.equal(JSON.parse(later.getItem(KEY)).inkStore.counts[id], 4, 'und das Dokument ist nachgezogen');
});

test('Rückgängig und Wiederholen gelten auch in der Datenbank', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  const BAO = await openWindow(storage, ink, { seed: false });
  const id = addBoard(BAO, 'Tafel', 70);
  draw(BAO, id, 3);
  await save(BAO);
  const gen = stored(storage).inkStore.gen;
  const full = plain(strokeIds(BAO, id));

  BAO.store.undo();
  BAO.store.undo();
  await quiet();
  assert.deepEqual(dbIds(ink, gen, id), full.slice(0, 71));
  BAO.store.redo();
  await quiet();
  assert.deepEqual(dbIds(ink, gen, id), full.slice(0, 72));
  assert.equal(stored(storage).inkStore.counts[id], 72);

  // Radieren mittendrin und zurück
  BAO.store.commit('Radiert', (draft) => {
    const target = draft.whiteboards[0];
    target.strokes = target.strokes.filter((stroke, i) => i !== 5 && i !== 40);
  });
  await save(BAO);
  assert.equal(dbIds(ink, gen, id).length, 70);
  BAO.store.undo();
  await quiet();
  assert.deepEqual(dbIds(ink, gen, id), full.slice(0, 72));
  const again = await openWindow(storage, ink);
  assert.deepEqual(plain(strokeIds(again, id)), full.slice(0, 72));
});

test('Striche bleiben beim Ändern dieselben Objekte und lassen sich nicht an Ort und Stelle ändern', async () => {
  const BAO = await openWindow(memoryStorage(), memoryInk(), { seed: false });
  const id = addBoard(BAO, 'Tafel', 3);
  const first = board(BAO, id).strokes;
  draw(BAO, id);
  const second = board(BAO, id).strokes;
  assert.notEqual(first, second);
  assert.ok(first.every((stroke, i) => stroke === second[i]), 'die alten Striche sind dieselben Objekte');
  assert.throws(() => { second.push({}); }, { name: 'TypeError' });
  assert.throws(() => { second[0].color = 'red'; }, { name: 'TypeError' });
  BAO.store.commit('Titel', (draft) => { draft.whiteboards[0].title = 'Neu'; });
  assert.equal(board(BAO, id).strokes, second, 'eine Änderung ohne Handschrift lässt die Liste, wie sie ist');
  BAO.store.undo();
  BAO.store.undo();
  assert.equal(board(BAO, id).strokes, first, 'Rückgängig bringt die frühere Liste zurück, keine Kopie');
});

test('Bestand ersetzen: neue Generation, die alte gehört der Sicherheitskopie', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  const BAO = await openWindow(storage, ink, { seed: false });
  const id = addBoard(BAO, 'Vorher', 80);
  await save(BAO);
  const oldGen = stored(storage).inkStore.gen;
  const oldIds = plain(strokeIds(BAO, id));

  const next = BAO.schema.emptyState();
  const fresh = BAO.schema.makeWhiteboard({ title: 'Nachher' });
  for (let i = 0; i < 5; i++) fresh.strokes.push(makeStroke(BAO));
  next.whiteboards.push(fresh);
  BAO.store.replaceState(next, 'Sicherung eingelesen');
  await quiet();
  const doc = stored(storage);
  assert.notEqual(doc.inkStore.gen, oldGen);
  assert.deepEqual(doc.inkStore.counts, { [fresh.id]: 5 });
  assert.equal(dbIds(ink, doc.inkStore.gen, fresh.id).length, 5);
  assert.deepEqual(dbIds(ink, oldGen, id), oldIds, 'die alte Generation ist unberührt');

  const safety = BAO.storage.loadSafetyCopy();
  assert.equal(safety.state.inkStore.gen, oldGen);
  assert.equal(safety.state.whiteboards[0].strokes, undefined, 'die Sicherheitskopie trägt die Striche nicht doppelt');
  const complete = await BAO.store.safetyCopy();
  assert.equal(complete.ink, 'ok');
  assert.deepEqual(plain(complete.state.whiteboards[0].strokes.map((stroke) => stroke.id)), oldIds);
  assert.equal(complete.state.inkStore, undefined);

  // Weiterzeichnen ändert die Sicherheitskopie nicht.
  draw(BAO, fresh.id, 2);
  await save(BAO);
  assert.deepEqual(dbIds(ink, oldGen, id), oldIds);

  // „Rückgängig“ holt den alten Bestand zurück – in der neuen Generation, die alte bleibt eingefroren.
  BAO.store.undo();
  BAO.store.undo();
  assert.equal(BAO.store.undo(), 'Sicherung eingelesen');
  await quiet();
  assert.deepEqual(plain(strokeIds(BAO, id)), oldIds);
  assert.equal(stored(storage).inkStore.gen, doc.inkStore.gen);
  assert.deepEqual(dbIds(ink, doc.inkStore.gen, id), oldIds);
  draw(BAO, id);
  await save(BAO);
  assert.deepEqual(dbIds(ink, oldGen, id), oldIds, 'auch danach unberührt');
});

test('Zwei Fenster: Das zweite liest die Striche des ersten aus der Datenbank', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  const a = await openWindow(storage, ink, { seed: false });
  const id = addBoard(a, 'Tafel', 5);
  await save(a);
  const b = await openWindow(storage, ink);
  assert.equal(board(b, id).strokes.length, 5);

  draw(a, id, 2);
  await save(a);
  const seen = [];
  b.store.subscribe((state, meta) => seen.push(meta.reason));
  b.store.checkExternal();
  assert.equal(board(b, id).strokes.length, 5, 'erst wenn die Striche gelesen sind');
  await quiet();
  assert.deepEqual(seen, ['external']);
  assert.deepEqual(plain(strokeIds(b, id)), plain(strokeIds(a, id)));

  // … und schreibt dieselbe Generation fort.
  draw(b, id);
  await save(b);
  assert.equal(b.store.hold(), null);
  a.store.checkExternal();
  await quiet();
  assert.deepEqual(plain(strokeIds(a, id)), plain(strokeIds(b, id)));
  assert.equal(board(a, id).strokes.length, 8);
});

test('Zwei Fenster: Eine Änderung ohne Handschrift braucht die Datenbank nicht', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  const a = await openWindow(storage, ink, { seed: false });
  const id = addBoard(a, 'Tafel', 5);
  await save(a);
  const b = await openWindow(storage, ink);
  const mine = board(b, id).strokes;
  a.store.commit('Titel', (draft) => { draft.whiteboards[0].title = 'Umbenannt'; });
  await save(a);
  b.store.checkExternal();
  assert.equal(board(b, id).title, 'Umbenannt', 'sofort übernommen');
  assert.equal(board(b, id).strokes, mine, 'mit denselben Strichen wie zuvor');
});

test('Zwei Fenster: Beide zeichnen – es wird gefragt, und nichts geht verloren', async () => {
  for (const choice of ['mine', 'theirs', 'merge']) {
    const storage = memoryStorage();
    const ink = memoryInk();
    const a = await openWindow(storage, ink, { seed: false });
    const id = addBoard(a, 'Tafel', 3);
    await save(a);
    const b = await openWindow(storage, ink);
    const gen = stored(storage).inkStore.gen;

    draw(b, id);                               // B zeichnet und legt ab
    await save(b);
    const fromB = plain(strokeIds(b, id));
    draw(a, id);                               // A zeichnet, ohne von B zu wissen
    const fromA = plain(strokeIds(a, id));
    await quiet(6, 5);
    assert.equal(a.store.hold().reason, 'conflict', choice + ': A hält an');
    assert.deepEqual(dbIds(ink, gen, id), fromB, 'A hat die Striche von B nicht überschrieben');

    const result = a.store.resolveHold(choice);
    assert.equal(result.choice, choice);
    await quiet();
    a.store.flush();
    await quiet();
    assert.equal(a.store.hold(), null);
    const doc = stored(storage);
    const now = dbIds(ink, doc.inkStore.gen, id);
    assert.deepEqual(now, plain(strokeIds(a, id)), 'Datenbank und Fenster stimmen überein');
    if (choice === 'mine') assert.deepEqual(now, fromA);
    if (choice === 'theirs') assert.deepEqual(now, fromB);
    if (choice !== 'theirs') assert.notEqual(doc.inkStore.gen, gen, 'eigener oder zusammengeführter Stand: neue Generation');
    // Das andere Fenster folgt.
    b.store.checkExternal();
    await quiet();
    assert.deepEqual(plain(strokeIds(b, id)), now);
  }
});

test('Fehlt die Handschrift in der Datenbank, wird gefragt statt stillschweigend geleert', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  const first = await openWindow(storage, ink, { seed: false });
  const id = addBoard(first, 'Tafel', 12);
  await save(first);
  const raw = storage.getItem(KEY);
  const gen = stored(storage).inkStore.gen;

  // Der Browser hat die Datenbank geräumt, den lokalen Speicher aber nicht.
  ink.gens.clear();
  ink.blocks.clear();
  const BAO = await openWindow(storage, ink);
  assert.equal(BAO.store.hold().reason, 'repaired');
  assert.match(BAO.store.hold().warnings[0], /12 Striche auf einem Whiteboard.*nicht mehr zu finden/);
  // Die Oberfläche erfährt, dass nur die Handschrift fehlt – und auf welchen Whiteboards.
  assert.deepEqual(plain([BAO.store.hold().ink, BAO.store.hold().inkOnly, BAO.store.hold().inkLost]), ['missing', true, { [id]: 12 }]);
  assert.match(BAO.store.storageInfo().message, /Handschrift ist nicht mehr zu finden/);
  assert.equal(board(BAO, id).strokes.length, 0);
  draw(BAO, id);
  BAO.store.flush();
  await quiet();
  assert.equal(storage.getItem(KEY), raw, 'bis zur Entscheidung wird nichts geschrieben');

  assert.equal(BAO.store.resolveHold().kept, true);
  await quiet();
  const doc = stored(storage);
  assert.notEqual(doc.inkStore.gen, gen);
  assert.deepEqual(doc.inkStore.counts, { [id]: 1 });
  const aside = BAO.storage.listAside();
  assert.equal(aside.length, 1);
  assert.equal(BAO.storage.readAside(aside[0].key), raw, 'der unveränderte Stand liegt beiseite – mit seinem Verweis');
});

test('Datenbank nicht erreichbar: Der Bestand wird gezeigt, aber nicht überschrieben', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  const first = await openWindow(storage, ink, { seed: false });
  const id = addBoard(first, 'Tafel', 4);
  await save(first);
  const raw = storage.getItem(KEY);

  ink.available = false;
  const BAO = await openWindow(storage, ink);
  assert.equal(BAO.store.hold().reason, 'repaired');
  assert.match(BAO.store.hold().warnings[0], /lässt sich gerade nicht lesen/);
  assert.deepEqual(plain([BAO.store.hold().ink, BAO.store.hold().inkOnly, BAO.store.hold().inkLost]), ['unavailable', true, { [id]: 4 }]);
  assert.match(BAO.store.storageInfo().message, /Handschrift lässt sich gerade nicht lesen/);
  assert.equal(board(BAO, id).title, 'Tafel');
  BAO.store.flush();
  assert.equal(storage.getItem(KEY), raw);

  // Beim nächsten Start ist sie wieder da: alles vollständig, keine Rückfrage.
  ink.available = true;
  const later = await openWindow(storage, ink);
  assert.equal(later.store.hold(), null);
  assert.equal(board(later, id).strokes.length, 4);
});

test('Liegt die Datenbank hinter dem Dokument zurück, wird das gemeldet', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  const first = await openWindow(storage, ink, { seed: false });
  const id = addBoard(first, 'Tafel', 4);
  await save(first);
  // Von selbst kommt es dazu nicht: Das Dokument folgt immer der Datenbank. Hier hat jemand einen
  // älteren Stand der Datenbank zurückgespielt (etwa mit einem wiederhergestellten Browserprofil).
  const other = snapshotOfDb(ink);
  draw(first, id);
  await save(first);
  assert.equal(stored(storage).inkStore.counts[id], 5);

  const BAO = loadApp({ storage, ink: other, quiet: true });
  BAO.store.init();
  await new Promise((resolve) => BAO.store.whenReady(resolve));
  assert.equal(BAO.store.hold().reason, 'repaired');
  assert.match(BAO.store.hold().warnings[0], /fehlt ein Strich/);
  assert.equal(board(BAO, id).strokes.length, 4);
});

test('Nimmt die Datenbank nichts an, stehen die Striche wieder im Dokument', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  const BAO = await openWindow(storage, ink, { seed: false });
  const id = addBoard(BAO, 'Tafel', 6);
  await save(BAO);
  assert.equal(BAO.store.storageInfo().ink.place, 'idb');

  ink.failWrites = 'quota';
  draw(BAO, id);
  await quiet(8, 100);                       // erster Fehlschlag, zweiter Anlauf, Rückfall
  assert.equal(BAO.store.storageInfo().ink.place, 'inline');
  const doc = stored(storage);
  assert.equal(doc.inkStore, undefined);
  assert.equal(doc.whiteboards[0].strokes.length, 7, 'alle Striche liegen im lokalen Speicher');
  assert.equal(BAO.store.storageInfo().state, 'ok');
});

test('Aufräumen: Es bleibt, worauf noch etwas verweist', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  const BAO = await openWindow(storage, ink, { seed: false });
  addBoard(BAO, 'Tafel', 6);
  await save(BAO);
  const first = stored(storage).inkStore.gen;
  BAO.store.replaceState(BAO.schema.emptyState(), 'geleert');      // first gehört jetzt der Sicherheitskopie
  await quiet();
  const second = stored(storage).inkStore.gen;
  BAO.store.replaceState(BAO.schema.emptyState(), 'geleert');      // second gehört der Sicherheitskopie, first niemandem
  await quiet();
  const third = stored(storage).inkStore.gen;
  assert.deepEqual([...ink.gens.keys()].sort(), [first, second, third].sort());

  assert.equal(await BAO.store.cleanUp(), 0, 'was eben noch beschrieben wurde, bleibt');
  BAO.store.timing.cleanupAge = 0;
  assert.equal(await BAO.store.cleanUp(), 1);
  assert.deepEqual([...ink.gens.keys()].sort(), [second, third].sort());
});

test('Ein beiseitegelegter Stand lässt sich mitsamt seinen Strichen sichern', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  const BAO = await openWindow(storage, ink, { seed: false });
  const id = addBoard(BAO, 'Tafel', 9);
  await save(BAO);
  const raw = storage.getItem(KEY);
  const complete = await BAO.store.completeRaw(raw);
  assert.equal(complete.ink, 'ok');
  const doc = JSON.parse(complete.text);
  assert.equal(doc.inkStore, undefined);
  assert.deepEqual(doc.whiteboards[0].strokes.map((stroke) => stroke.id), plain(strokeIds(BAO, id)));
  // Die vollständige Fassung liest sich wie jede Sicherung.
  assert.equal(BAO.backup.analyse(complete.text, BAO.store.getState()).ok, true);
  // Unlesbares und Stände ohne Verweis bleiben, wie sie sind.
  assert.deepEqual(plain(await BAO.store.completeRaw('{kaputt')), { text: '{kaputt', ink: '' });
});

test('Fehlt die Handschrift und ist der Bestand auch sonst beschädigt, bleibt es bei der allgemeinen Rückfrage', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  const first = await openWindow(storage, ink, { seed: false });
  const id = addBoard(first, 'Tafel', 3);
  await save(first);
  const broken = stored(storage);
  broken.lexemes = 'kaputt';
  storage.setItem(KEY, JSON.stringify(broken));
  ink.gens.clear();
  ink.blocks.clear();
  const BAO = await openWindow(storage, ink);
  const hold = BAO.store.hold();
  assert.equal(hold.reason, 'repaired');
  assert.equal(hold.ink, 'missing');
  assert.equal(hold.inkOnly, false);
  assert.ok(hold.warnings.length >= 2, String(hold.warnings.length));
  assert.match(BAO.store.storageInfo().message, /teilweise beschädigt/);
  assert.equal(board(BAO, id).strokes.length, 0);
});

test('Handschrift aus einer Sicherungsdatei: nur die Striche der betroffenen Whiteboards', async () => {
  const storage = memoryStorage();
  const ink = memoryInk();
  const first = await openWindow(storage, ink, { seed: false });
  const lostBoard = addBoard(first, 'verloren', 7);
  const cleared = addBoard(first, 'später geleert', 5);
  await save(first);
  // Die Sicherungsdatei von heute Morgen
  const file = first.backup.serialize(first.backup.buildExport(first.store.getState()));
  // Danach: ein Wort dazu, ein Whiteboard absichtlich geleert, ein Strich mehr auf dem anderen
  first.store.commit('Eintrag angelegt', (draft) => { draft.lexemes.push(first.schema.makeLexeme({ term: 'NACH-DER-SICHERUNG' })); });
  first.store.commit('Whiteboard geleert', (draft) => { draft.whiteboards.find((item) => item.id === cleared).strokes = []; });
  draw(first, lostBoard);
  await save(first);

  ink.gens.clear();
  ink.blocks.clear();
  const BAO = await openWindow(storage, ink);
  const hold = BAO.store.hold();
  assert.deepEqual(plain(hold.inkLost), { [lostBoard]: 8 });
  const incoming = BAO.backup.analyse(file, BAO.store.getState()).incoming;
  const found = BAO.backup.inkFrom(BAO.store.getState(), incoming, hold.inkLost);
  assert.deepEqual(plain([found.boards, found.strokes, found.missing, Object.keys(found.ink)]), [1, 7, 0, [lostBoard]]);

  BAO.store.resolveHold();
  BAO.store.commit('Handschrift aus Sicherungsdatei übernommen', (draft) => {
    draft.whiteboards.forEach((wb) => { if (found.ink[wb.id]) wb.strokes = found.ink[wb.id]; });
  });
  await save(BAO);
  assert.equal(board(BAO, lostBoard).strokes.length, 7, 'der Stand der Datei – der achte Strich entstand danach');
  assert.equal(board(BAO, cleared).strokes.length, 0, 'was absichtlich geleert wurde, bleibt leer');
  assert.ok(BAO.store.getState().lexemes.some((entry) => entry.term === 'NACH-DER-SICHERUNG'), 'alles andere bleibt aktuell');

  const later = await openWindow(storage, ink);
  assert.equal(later.store.hold(), null);
  assert.equal(board(later, lostBoard).strokes.length, 7);

  // Ohne Angabe, wo etwas fehlt, gelten alle leeren Whiteboards als betroffen.
  const guess = later.backup.inkFrom(later.store.getState(), incoming, null);
  assert.deepEqual(plain([guess.boards, guess.strokes, Object.keys(guess.ink)]), [1, 5, [cleared]]);
  // Eine Datei ohne Striche für die betroffenen Whiteboards bringt nichts.
  const empty = later.backup.inkFrom(later.store.getState(), later.schema.emptyState(), { [lostBoard]: 8 });
  assert.deepEqual(plain([empty.boards, empty.strokes, empty.missing]), [0, 0, 1]);
});
