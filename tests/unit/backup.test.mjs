import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, plain } from './setup.mjs';

const BAO = loadApp();
const { schema, backup } = BAO;

function stateWith(build) {
  const state = schema.emptyState();
  build(state);
  return state;
}

test('Sicherungstext: lesbar gegliedert, Zahlenreihen in einer Zeile, verlustfrei', () => {
  const value = {
    title: 'Notizen „9b“',
    points: [0, 0.5, 12.25, -3],
    mixed: [1, 'zwei', null],
    nested: { empty: [], none: {}, flag: true, nothing: null, skipped: undefined },
    list: [{ a: 1 }, { b: [1, 2, 3] }]
  };
  const text = backup.serialize(value);
  assert.deepEqual(JSON.parse(text), JSON.parse(JSON.stringify(value)));
  assert.ok(text.includes('"points": [0,0.5,12.25,-3]'));
  assert.ok(text.includes('"b": [1,2,3]'));
  assert.ok(text.includes('"mixed": [\n    1,\n    "zwei",\n    null\n  ]'), 'gemischte Listen bleiben gegliedert');
  assert.ok(!text.includes('skipped'));
  assert.equal(backup.serialize([undefined, 1, 'x']), JSON.stringify([undefined, 1, 'x'], null, 2));
});

test('Sicherungstext: ein Bestand mit Handschrift wird deutlich kleiner als mit JSON.stringify', () => {
  const state = stateWith((draft) => {
    const board = schema.makeWhiteboard({ title: 'Handschrift' });
    for (let s = 0; s < 40; s++) {
      const points = [];
      for (let i = 0; i < 60; i++) points.push(s * 10 + i, i * 1.5, 0.5);
      board.strokes.push(schema.makeStroke({ tool: 'pen', points }));
    }
    draft.whiteboards.push(board);
  });
  const compact = backup.serialize(backup.buildExport(state));
  const classic = JSON.stringify(backup.buildExport(state), null, 2);
  assert.deepEqual(JSON.parse(compact).data.whiteboards, JSON.parse(classic).data.whiteboards);
  assert.ok(compact.length * 2 < classic.length, compact.length + ' gegen ' + classic.length);
});

test('Prüfung: eine Sicherungsdatei wird erkannt, gezählt und geprüft', () => {
  const state = stateWith((draft) => {
    draft.lexemes.push(schema.makeLexeme({ term: 'le stage' }), schema.makeLexeme({ term: 'la tâche' }));
  });
  const result = backup.analyse(backup.serialize(backup.buildExport(state)), schema.emptyState());
  assert.equal(result.ok, true);
  assert.equal(result.incoming.lexemes.length, 2);
  assert.equal(result.meta.counts.lexemes, 2);
  assert.equal(result.meta.currentCounts.lexemes, 0);
  assert.equal(result.meta.appVersion, schema.APP_VERSION);
});

test('Prüfung: auch der bloße Bestand ohne Umschlag wird angenommen', () => {
  const state = stateWith((draft) => { draft.lexemes.push(schema.makeLexeme({ term: 'x' })); });
  const result = backup.analyse(JSON.stringify(state), schema.emptyState());
  assert.equal(result.ok, true);
  assert.equal(result.incoming.lexemes.length, 1);
});

test('Prüfung: fremde und kaputte Dateien werden mit Begründung abgelehnt', () => {
  const broken = backup.analyse('{"kind": "boite', schema.emptyState());
  assert.equal(broken.ok, false);
  assert.match(broken.errors[0], /keine gültige JSON-Datei/);
  const foreign = backup.analyse('{"name": "etwas anderes"}', schema.emptyState());
  assert.equal(foreign.ok, false);
  assert.match(foreign.errors[0], /stammt nicht aus Boîte à Oublis/);
  assert.equal(backup.analyse('null', schema.emptyState()).ok, false);
});

test('Prüfung: eine ältere Sicherung wird beim Einlesen auf den heutigen Stand gebracht', () => {
  const old = {
    kind: schema.EXPORT_KIND, schemaVersion: 0,
    data: { lexemes: [{ id: 'l1', term: 'alt' }], banks: [{ id: 'b1', title: 'Alt', items: [{ kind: 'lex', refId: 'l1' }] }] }
  };
  const result = backup.analyse(JSON.stringify(old), schema.emptyState());
  assert.equal(result.ok, true);
  assert.equal(result.incoming.schemaVersion, schema.SCHEMA_VERSION);
  assert.equal(result.meta.migrations.length, schema.SCHEMA_VERSION);
  assert.equal(result.incoming.banks[0].sections[0].items[0].refId, 'l1');
});

test('Prüfung: eine Sicherung aus einer neueren Programmversion wird nicht eingelesen', () => {
  const future = { kind: schema.EXPORT_KIND, schemaVersion: 99, data: { schemaVersion: 99, lexemes: [] } };
  const result = backup.analyse(JSON.stringify(future), schema.emptyState());
  assert.equal(result.ok, false);
  assert.match(result.errors[0], /neuer als diese Programmversion/);
});

test('Zusammenführen: Neues kommt dazu, der jüngere Stand gewinnt, der ältere verliert', () => {
  const shared = schema.makeLexeme({ term: 'gemeinsam', updatedAt: '2026-03-01T10:00:00.000Z' });
  const stale = schema.makeLexeme({ term: 'hier neuer', updatedAt: '2026-05-01T10:00:00.000Z' });
  const current = stateWith((draft) => { draft.lexemes.push(shared, stale); });
  const incoming = stateWith((draft) => {
    draft.lexemes.push(
      Object.assign({}, shared, { term: 'gemeinsam, überarbeitet', updatedAt: '2026-04-01T10:00:00.000Z' }),
      Object.assign({}, stale, { term: 'dort älter', updatedAt: '2026-02-01T10:00:00.000Z' }),
      schema.makeLexeme({ term: 'ganz neu' })
    );
  });
  const before = JSON.stringify(current);
  const merged = backup.merge(current, incoming);
  assert.deepEqual(plain(merged.state.lexemes.map((entry) => entry.term)), ['gemeinsam, überarbeitet', 'hier neuer', 'ganz neu']);
  assert.deepEqual(
    [merged.report.added.lexemes, merged.report.updated.lexemes, merged.report.kept.lexemes],
    [1, 1, 1]
  );
  assert.equal(JSON.stringify(current), before, 'der vorhandene Bestand selbst bleibt unberührt');
  assert.deepEqual(plain(backup.summariseReport(merged.report)), ['Wortschatzeinträge: 1 neu, 1 aktualisiert']);
});

test('Zusammenführen: die eigenen Einstellungen bleiben, wie sie sind', () => {
  const current = stateWith((draft) => { draft.settings.theme = 'dark'; });
  const incoming = stateWith((draft) => { draft.settings.theme = 'light'; });
  assert.equal(backup.merge(current, incoming).state.settings.theme, 'dark');
});

test('Zusammenführen: eine Wortbank, deren Wort fehlt, verliert nur diese Position', () => {
  const word = schema.makeLexeme({ term: 'da' });
  const bank = schema.makeBank({ title: 'Bank' });
  bank.sections = [schema.makeSection({ title: 'A', items: [
    schema.makeBankItem({ refId: word.id }),
    schema.makeBankItem({ refId: 'fehlt' })
  ] })];
  const incoming = stateWith((draft) => { draft.lexemes.push(word); draft.banks.push(bank); });
  const merged = backup.merge(schema.emptyState(), incoming);
  assert.equal(merged.state.banks[0].sections[0].items.length, 1);
  assert.equal(merged.report.warnings.length, 1);
});

test('Erinnerung: fällig erst nach einer Woche ungesicherter Änderungen', () => {
  const now = '2026-06-20T12:00:00.000Z';
  const status = (meta) => plain(backup.status({ meta }, now));
  assert.deepEqual(status({}), { last: '', never: true, dirty: false, ageDays: null, unsavedDays: 0, due: false });
  assert.equal(status({ unsavedSince: '2026-06-14T12:00:01.000Z' }).due, false, 'knapp sechs Tage');
  assert.equal(status({ unsavedSince: '2026-06-13T12:00:00.000Z' }).due, true, 'genau sieben Tage');
  const saved = status({ lastBackupAt: '2026-06-01T12:00:00.000Z', unsavedSince: '' });
  assert.deepEqual([saved.never, saved.dirty, saved.ageDays, saved.due], [false, false, 19, false]);
  assert.equal(backup.statusLabel(backup.status({ meta: {} }, now)), 'Noch nichts zu sichern');
  assert.equal(backup.statusLabel(backup.status({ meta: { unsavedSince: now } }, now)), 'Noch keine Sicherungsdatei');
});
