import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, plain } from './setup.mjs';

const BAO = loadApp();
const { schema, migrations } = BAO;

test('Ein leerer Bestand ist gültig und trägt die aktuelle Datenversion', () => {
  const checked = schema.validateState(schema.emptyState());
  assert.equal(checked.ok, true);
  assert.equal(checked.state.schemaVersion, schema.SCHEMA_VERSION);
  assert.deepEqual(plain(checked.warnings), []);
});

test('Was kein Datenobjekt ist, wird abgelehnt', () => {
  for (const input of [null, 'text', 42, []]) {
    const checked = schema.validateState(input);
    assert.equal(checked.ok, false);
    assert.equal(checked.state, null);
  }
});

test('Reparatur: beschädigte Liste wird geleert und gemeldet, der Rest bleibt', () => {
  const state = schema.emptyState();
  state.lexemes = [schema.makeLexeme({ term: 'bleibt' })];
  state.starters = 'kaputt';
  const checked = schema.validateState(state);
  assert.equal(checked.ok, true);
  assert.deepEqual(plain(checked.state.starters), []);
  assert.equal(checked.state.lexemes[0].term, 'bleibt');
  assert.ok(checked.warnings.some((line) => line.includes('starters')));
});

test('Reparatur: doppelte und fehlende Kennungen werden ersetzt, nichts geht verloren', () => {
  const state = schema.emptyState();
  const a = schema.makeLexeme({ term: 'eins' });
  const b = schema.makeLexeme({ term: 'zwei' });
  b.id = a.id;
  const c = schema.makeLexeme({ term: 'drei' });
  delete c.id;
  state.lexemes = [a, b, c, null, 'unsinn'];
  const checked = schema.validateState(state);
  const ids = checked.state.lexemes.map((entry) => entry.id);
  assert.deepEqual(plain(checked.state.lexemes.map((entry) => entry.term)), ['eins', 'zwei', 'drei']);
  assert.equal(new Set(ids).size, 3);
  assert.ok(ids.every(Boolean));
});

test('Reparatur: Verweise ins Leere verschwinden aus Wortbank und Tafel', () => {
  const state = schema.emptyState();
  const word = schema.makeLexeme({ term: 'da' });
  state.lexemes = [word];
  const bank = schema.makeBank({ title: 'Bank' });
  bank.sections = [schema.makeSection({ title: 'A' })];
  bank.sections[0].items = [
    schema.makeBankItem({ refId: word.id }),
    schema.makeBankItem({ refId: 'gibt-es-nicht' })
  ];
  state.banks = [bank];
  const board = schema.makeBoard({ title: 'Tafel' });
  board.items = [
    schema.makeBoardItem({ refId: word.id, x: 7, y: -2, scale: 99 }),
    schema.makeBoardItem({ kind: 'starter', refId: 'gibt-es-nicht' })
  ];
  state.boards = [board];
  const checked = schema.validateState(state);
  assert.equal(checked.state.banks[0].sections[0].items.length, 1);
  assert.equal(checked.state.boards[0].items.length, 1);
  const item = checked.state.boards[0].items[0];
  assert.deepEqual([item.x, item.y, item.scale], [1, 0, 2], 'Position und Größe kommen auf die Fläche zurück');
  assert.equal(checked.warnings.length, 2);
});

test('Reparatur: Striche ohne brauchbare Geometrie fallen weg, die Ansicht wird endlich', () => {
  const state = schema.emptyState();
  const board = schema.makeWhiteboard({ title: 'Handschrift' });
  board.view = { cx: NaN, cy: 'x', zoom: 1000 };
  board.background = 'gibt-es-nicht';
  board.strokes = [
    schema.makeStroke({ tool: 'pen', points: [0, 0, 0.5, 10, 10, 0.5] }),
    { tool: 'laser', points: [1, 2, 3] },
    null
  ];
  state.whiteboards = [board];
  const checked = schema.validateState(state);
  const repaired = checked.state.whiteboards[0];
  assert.equal(repaired.strokes.length, 1);
  assert.deepEqual(plain(repaired.view), { cx: 0, cy: 0, zoom: 8 });
  assert.equal(repaired.background, 'plain');
});

test('Unbekannte Felder bleiben erhalten – ein neuerer Bestand verliert nichts', () => {
  const state = schema.emptyState();
  state.zukunft = [{ id: 'z1' }];
  const word = schema.makeLexeme({ term: 'x' });
  word.neuesFeld = 'bleibt';
  state.lexemes = [word];
  const checked = schema.validateState(state);
  assert.deepEqual(plain(checked.state.zukunft), [{ id: 'z1' }]);
  assert.equal(checked.state.lexemes[0].neuesFeld, 'bleibt');
});

test('Migration: ein Bestand der Version 0 kommt Schritt für Schritt auf den heutigen Stand', () => {
  const old = {
    lexemes: [{ id: 'l1', term: 'alt' }],
    banks: [{ id: 'b1', title: 'Alt', items: [{ kind: 'lex', refId: 'l1' }] }],
    groups: [{ id: 'g1', name: '9b' }]
  };
  const migrated = migrations.migrate(old);
  assert.equal(migrated.error, null);
  assert.equal(migrated.applied.length, schema.SCHEMA_VERSION);
  assert.equal(migrated.state.schemaVersion, schema.SCHEMA_VERSION);
  assert.equal(migrated.state.banks[0].sections[0].items.length, 1, 'frühere Liste wird zum ersten Abschnitt');
  assert.equal(migrated.state.banks[0].items, undefined);
  assert.deepEqual(plain(migrated.state.groups[0].history), []);
  assert.deepEqual(plain(migrated.state.boards), []);
  assert.deepEqual(plain(migrated.state.whiteboards), []);
  assert.equal(schema.validateState(migrated.state).ok, true);
});

test('Migration: ein bestehender Bestand behält die vollständige Ansicht', () => {
  const migrated = migrations.migrate({ schemaVersion: 1, settings: {} });
  assert.equal(migrated.state.settings.simpleMode, false);
});

test('Migration: eine neuere Datenversion wird nicht angefasst', () => {
  const future = { schemaVersion: schema.SCHEMA_VERSION + 1, zukunft: true };
  const migrated = migrations.migrate(future);
  assert.match(migrated.error, /neuer als diese Programmversion/);
  assert.equal(migrated.state.schemaVersion, schema.SCHEMA_VERSION + 1);
  assert.deepEqual(plain(migrated.applied), []);
});
