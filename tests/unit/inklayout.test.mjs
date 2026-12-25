import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, plain } from './setup.mjs';

const BAO = loadApp();
const layout = BAO.inkLayout;
const BLOCK = layout.BLOCK;

let serial = 0;
const stroke = () => ({ id: 's' + (serial += 1) });
const strokes = (n) => Array.from({ length: n }, stroke);

/**
 * Eine Datenbank im Kleinen: Ordnungszahl -> Striche. apply() führt aus, was
 * plan() verlangt, und zählt mit, wie viele Striche dafür geschrieben wurden.
 */
function memoryBoard(initial = []) {
  const blocks = new Map();
  let current = null;
  let written = 0;
  let puts = 0;
  const board = {
    blocks,
    get written() { return written; },
    get puts() { return puts; },
    resetCount() { written = 0; puts = 0; },
    /** Die Striche, wie sie beim Lesen herauskämen. */
    read() {
      return [...blocks.keys()].sort((a, b) => a - b).flatMap((order) => blocks.get(order));
    },
    set(next) {
      const plan = layout.plan(current, next);
      if (!plan) return null;
      if (plan.reset) blocks.clear();
      plan.del.forEach((order) => {
        assert.ok(blocks.has(order), 'gelöscht wird nur, was es gibt');
        blocks.delete(order);
      });
      plan.put.forEach(([order, list]) => {
        assert.ok(list.length > 0 && list.length <= BLOCK, 'ein Block trägt 1 bis ' + BLOCK + ' Striche');
        blocks.set(order, list);
        written += list.length;
        puts += 1;
      });
      current = plan.layout;
      // Die Aufteilung beschreibt genau das, was in der Datenbank liegt.
      const orders = [...blocks.keys()].sort((a, b) => a - b);
      assert.deepEqual(plain(current.orders), orders, 'Ordnungszahlen stimmen und steigen');
      assert.deepEqual(plain(current.counts), orders.map((order) => blocks.get(order).length));
      assert.equal(current.strokes, next);
      const stored = board.read();
      assert.equal(stored.length, next.length);
      assert.ok(stored.every((item, i) => item === next[i]), 'gelesen ergibt sich die neue Liste');
      return plan;
    }
  };
  if (initial.length) board.set(initial);
  board.resetCount();
  return board;
}

test('Blöcke: ein neues Whiteboard wird in Blöcke zu höchstens 64 Strichen geteilt', () => {
  const board = memoryBoard();
  const plan = board.set(strokes(150));
  assert.equal(plan.reset, true);
  assert.deepEqual([...board.blocks.keys()], [1, 2, 3]);
  assert.deepEqual([...board.blocks.values()].map((list) => list.length), [64, 64, 22]);
});

test('Blöcke: ein leeres Whiteboard braucht keinen Block', () => {
  const board = memoryBoard();
  const plan = board.set([]);
  assert.deepEqual(plain(plan.put), []);
  assert.equal(board.blocks.size, 0);
});

test('Blöcke: ein Strich am Ende schreibt höchstens einen Block neu', () => {
  const board = memoryBoard(strokes(1000));
  let list = board.read();
  for (let i = 0; i < 200; i++) {
    board.resetCount();
    list = list.concat([stroke()]);
    board.set(list);
    assert.equal(board.puts, 1, 'ein Block je Strich');
    assert.ok(board.written <= BLOCK);
  }
  assert.equal(board.read().length, 1200);
  assert.ok([...board.blocks.values()].every((part) => part.length <= BLOCK));
});

test('Blöcke: dieselbe Liste und eine inhaltsgleiche neue Liste schreiben nichts', () => {
  const list = strokes(100);
  const board = memoryBoard(list);
  assert.equal(layout.plan(layout.fromBlocks([{ order: 1, strokes: list }]), list.slice()).put.length, 0);
  assert.equal(board.set(list), null, 'dieselbe Liste: nichts zu tun');
  const plan = board.set(list.slice());
  assert.deepEqual([plan.put.length, plan.del.length, plan.reset], [0, 0, false]);
});

test('Blöcke: Radieren in der Mitte trifft nur den betroffenen Block', () => {
  const list = strokes(640);
  const board = memoryBoard(list);
  const next = list.slice(0, 300).concat(list.slice(301));
  board.set(next);
  assert.equal(board.puts, 1);
  assert.equal(board.written, 63);
});

test('Blöcke: Ein ganzer Block fällt weg, wenn alle seine Striche radiert sind', () => {
  const list = strokes(192);
  const board = memoryBoard(list);
  const plan = board.set(list.slice(0, 64).concat(list.slice(128)));
  assert.deepEqual(plain(plan.del), [2]);
  assert.equal(plan.put.length, 0);
  assert.deepEqual([...board.blocks.keys()].sort((a, b) => a - b), [1, 3]);
});

test('Blöcke: Einfügen zwischen zwei vollen Blöcken bekommt eine Zahl dazwischen', () => {
  const list = strokes(128);
  const board = memoryBoard(list);
  const added = stroke();
  const plan = board.set(list.slice(0, 64).concat([added], list.slice(64)));
  assert.equal(plan.put.length, 1);
  assert.equal(plan.put[0][0], 1.5);
  assert.equal(board.written, 1, 'die vollen Blöcke bleiben unberührt');
});

test('Blöcke: Ein Strich zurück in einen vollen Block teilt ihn', () => {
  const list = strokes(128);
  const board = memoryBoard(list);
  const added = stroke();
  board.set(list.slice(0, 10).concat([added], list.slice(10)));
  assert.deepEqual([...board.blocks.keys()].sort((a, b) => a - b), [1, 1.5, 2]);
  assert.deepEqual([1, 1.5, 2].map((order) => board.blocks.get(order).length), [64, 1, 64]);
});

test('Blöcke: Verschieben vieler Striche schreibt vom ersten bis zum letzten betroffenen Block', () => {
  const list = strokes(640);
  const board = memoryBoard(list);
  const next = list.slice();
  next[70] = stroke();
  next[400] = stroke();
  board.set(next);
  assert.equal(board.puts, 6, 'Blöcke 2 bis 7');
  assert.equal(board.written, 6 * 64);
});

test('Blöcke: Geht die Genauigkeit für Zahlen dazwischen aus, wird neu durchgezählt', () => {
  const first = strokes(64);
  const last = strokes(64);
  const board = memoryBoard(first.concat(last));
  let middle = [];
  let resets = 0;
  // Immer wieder direkt hinter dem ersten Block einfügen: Die Lücke halbiert sich jedes Mal.
  for (let i = 0; i < 80; i++) {
    middle = strokes(64).concat(middle);
    const plan = board.set(first.concat(middle, last));
    if (plan.reset) resets += 1;
  }
  assert.ok(resets >= 1, 'mindestens einmal neu durchgezählt');
  assert.equal(board.read().length, 64 * 82);
});

test('Blöcke: beliebige Folgen von Änderungen bleiben lesbar und vollständig', () => {
  let seed = 20261225;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let round = 0; round < 12; round++) {
    let list = strokes(random(400));
    const board = memoryBoard(list);
    for (let step = 0; step < 120; step++) {
      const kind = random(7);
      const at = list.length ? random(list.length) : 0;
      if (kind <= 1) list = list.concat(strokes(1 + random(3)));                               // schreiben
      else if (kind === 2) list = list.slice(0, at).concat(list.slice(at + 1 + random(5)));    // radieren
      else if (kind === 3) list = list.map((item, i) => (i % (2 + random(9)) === 0 ? stroke() : item));   // umfärben, verschieben
      else if (kind === 4) list = list.slice(0, at).concat(strokes(1 + random(130)), list.slice(at));    // einfügen
      else if (kind === 5) list = list.slice(0, Math.max(0, list.length - 1 - random(3)));     // rückgängig
      else list = random(10) === 0 ? [] : list.slice();                                        // leeren oder nichts
      board.set(list);                                                                         // prüft sich selbst
    }
  }
});

test('Blöcke: Aus gelesenen Blöcken entsteht dieselbe Aufteilung wie beim Schreiben', () => {
  const list = strokes(200);
  const plan = layout.fresh(list);
  const read = layout.fromBlocks(plan.put.map(([order, part]) => ({ order, strokes: part })));
  assert.deepEqual(plain(read.orders), plain(plan.layout.orders));
  assert.deepEqual(plain(read.counts), plain(plan.layout.counts));
  assert.ok(read.strokes.every((item, i) => item === list[i]));
  // Leere Blöcke (ein Überbleibsel) zählen nicht mit.
  assert.deepEqual(plain(layout.fromBlocks([{ order: 1, strokes: [] }, { order: 2, strokes: list.slice(0, 3) }]).orders), [2]);
});
