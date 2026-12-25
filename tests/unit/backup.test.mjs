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

test('Prüfung: Trägt eine Datei nur den Verweis auf die Datenbank eines Browsers, wird das gesagt', () => {
  const state = stateWith((draft) => {
    draft.lexemes.push(schema.makeLexeme({ term: 'x' }));
    draft.whiteboards.push(schema.makeWhiteboard({ title: 'Tafel' }));
  });
  // So liegt der Bestand im lokalen Speicher, wenn die Striche in der Datenbank stehen.
  const stored = JSON.parse(JSON.stringify(state));
  const id = stored.whiteboards[0].id;
  delete stored.whiteboards[0].strokes;
  stored.inkStore = { gen: 'ink_abc', rev: 7, counts: { [id]: 12 } };
  const result = backup.analyse(JSON.stringify(stored), schema.emptyState());
  assert.equal(result.ok, true);
  assert.match(result.warnings[0], /enthält keine Handschrift/);
  assert.equal(result.incoming.inkStore, undefined, 'der Verweis gerät nicht in den Bestand');
  assert.equal(result.incoming.whiteboards[0].strokes.length, 0);
  assert.equal(result.incoming.lexemes.length, 1);
  // Eine gewöhnliche Sicherungsdatei bekommt den Hinweis nicht.
  assert.equal(backup.analyse(backup.serialize(backup.buildExport(state)), schema.emptyState()).warnings.length, 0);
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

/** Ein Bestand mit drei Whiteboards: ohne Striche, mit einem Stempel, mit viel Handschrift. */
function inkState() {
  return stateWith((draft) => {
    draft.lexemes.push(schema.makeLexeme({ term: 'Text mit @@ink:0@@, „Anführungszeichen“ und "strokes": [' }));
    const empty = schema.makeWhiteboard({ title: 'leer' });
    const one = schema.makeWhiteboard({ title: 'ein Stempel' });
    one.strokes.push(schema.makeStroke({ tool: 'stamp', variant: 'check', color: 'red', x: 12, y: 30, size: 30 }));
    const many = schema.makeWhiteboard({ title: 'viel Handschrift' });
    for (let s = 0; s < 150; s++) {
      const points = [];
      for (let p = 0; p < 20; p++) points.push(s + p * 1.5, 40 + Math.round(Math.sin(p) * 100) / 10, 0.5);
      many.strokes.push(schema.makeStroke({ tool: 'pen', points }));
    }
    draft.whiteboards.push(empty, one, many);
  });
}

test('Sicherungsdatei ohne Kopie: Der Umschlag teilt sich den Bestand und ändert ihn nicht', () => {
  const state = inkState();
  const before = JSON.stringify(state);
  const payload = backup.exportFrame(state);
  assert.equal(payload.data.whiteboards, state.whiteboards, 'keine Kopie der Handschrift');
  assert.equal(payload.data.meta.lastBackupAt, payload.exportedAt);
  assert.equal(payload.data.meta.unsavedSince, '');
  assert.equal(JSON.stringify(state), before, 'der Bestand selbst bleibt, wie er war');
  // Derselbe Text wie auf dem bisherigen Weg über eine vollständige Kopie
  const classic = backup.buildExport(state);
  classic.exportedAt = payload.exportedAt;
  classic.data.meta = Object.assign({}, classic.data.meta, { lastBackupAt: payload.exportedAt, unsavedSince: '' });
  assert.equal(backup.serialize(payload), backup.serialize(classic));
  assert.equal(backup.analyse(backup.serialize(payload), schema.emptyState()).incoming.whiteboards[2].strokes.length, 150);
});

test('Sicherung in Stücken: Zeichen für Zeichen derselbe Text wie am Stück', async () => {
  const payload = backup.exportFrame(inkState());
  const whole = backup.serialize(payload);
  const runs = [];
  for (const options of [{ budget: 1e-9, chunk: 64 }, { budget: 50, chunk: 1 << 20 }, {}]) {
    const chunks = [];
    const length = await backup.serializeInto(payload, (chunk) => {
      chunks.push(chunk);
      return new Promise((resolve) => setTimeout(resolve, 0));   // eine Datei nimmt die Stücke auch nicht sofort
    }, options);
    assert.equal(chunks.join(''), whole);
    assert.equal(length, whole.length);
    runs.push(chunks.length);
  }
  assert.ok(runs[0] > 150, 'mit winzigem Zeitrahmen ein Strich je Durchgang: ' + runs[0] + ' Stücke');
  assert.equal(runs[1], 1, 'mit großzügigem Rahmen ein einziges Stück');
});

test('Sicherung in Stücken: Was währenddessen gezeichnet wird, verfälscht die Datei nicht', async () => {
  const app = loadApp({ quiet: true });
  app.store.init({ seed: false });
  app.store.replaceState(inkState(), 'Bestand eingelesen');
  const id = app.store.getState().whiteboards[2].id;
  const payload = app.backup.exportFrame(app.store.getState());
  const whole = app.backup.serialize(payload);
  const chunks = [];
  let drawn = 0;
  await app.backup.serializeInto(payload, (chunk) => {
    chunks.push(chunk);
    // Mitten im Schreiben der Datei kommt ein Strich dazu.
    app.store.commit('Strich gezeichnet', (draft) => {
      const board = draft.whiteboards.find((item) => item.id === id);
      board.strokes = board.strokes.concat([app.schema.makeStroke({ tool: 'pen', points: [1, 2, 0.5, 3, 4, 0.5] })]);
    });
    drawn += 1;
  }, { budget: 1e-9, chunk: 256 });
  assert.ok(drawn > 20, String(drawn));
  assert.equal(chunks.join(''), whole, 'die Datei zeigt den Stand vom Beginn');
  assert.equal(app.store.getState().whiteboards[2].strokes.length, 150 + drawn);
});
