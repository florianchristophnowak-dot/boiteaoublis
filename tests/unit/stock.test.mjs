import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, plain } from './setup.mjs';

const BAO = loadApp();
const { schema, stock } = BAO;

/** Der Beispielbestand, wie ihn ein erster Start anlegt. */
function seeded() {
  const state = schema.emptyState();
  BAO.seed.fill(state);
  return state;
}

const owned = (state, groupId) => ['units', 'lexemes', 'starters', 'banks', 'boards', 'whiteboards']
  .map((name) => state[name].filter((item) => item.groupId === groupId).length);

test('Vergleichsform: Apostrophe, Leerraum und Leerstellen vereinheitlicht – Akzente zählen', () => {
  assert.equal(stock.normalize('  l\u2019entreprise '), "l'entreprise");
  assert.equal(stock.normalize('Je   pense\tque'), 'Je pense que');
  assert.equal(stock.normalize('Je voudrais ... un'), stock.normalize('Je voudrais \u2026 un'));
  assert.equal(stock.normalize('Je voudrais _____ un'), 'Je voudrais ___ un');
  assert.notEqual(stock.normalize('ou'), stock.normalize('o\u00f9'));
  assert.notEqual(stock.normalize('Stage'), stock.normalize('stage'));
  assert.equal(stock.normalize(null), '');
});

test('Lerngruppe entfernen: alles, was ihr gehört, geht mit – auch Tafeln und Whiteboards', () => {
  const state = seeded();
  assert.ok(owned(state, 'grp_fr9b').every((count) => count > 0), 'die Beispielgruppe besitzt von allem etwas');
  const other = owned(state, 'grp_en10a');
  state.ui.groupId = 'grp_fr9b';
  state.ui.recentGroups = ['grp_fr9b', 'grp_en10a'];
  stock.removeGroups(state, ['grp_fr9b']);
  assert.deepEqual(owned(state, 'grp_fr9b'), [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(owned(state, 'grp_en10a'), other, 'die andere Lerngruppe bleibt unberührt');
  assert.equal(state.groups.some((group) => group.id === 'grp_fr9b'), false);
  assert.equal(state.ui.groupId, '');
  assert.deepEqual(plain(state.ui.recentGroups), ['grp_en10a']);
  assert.deepEqual(plain(schema.validateState(state).warnings), [], 'nichts verweist danach ins Leere');
});

test('Fach entfernen: seine Lerngruppen und fachweiten Einträge gehen mit', () => {
  const state = seeded();
  state.ui.subjectId = 'sub_fr';
  stock.removeSubject(state, 'sub_fr');
  assert.equal(state.subjects.some((subject) => subject.id === 'sub_fr'), false);
  for (const name of ['groups', 'lexemes', 'starters', 'banks', 'boards', 'whiteboards']) {
    assert.equal(state[name].some((item) => item.subjectId === 'sub_fr'), false, name);
  }
  assert.equal(state.ui.subjectId, 'sub_en', 'gewählt ist danach ein Fach, das es noch gibt');
  assert.deepEqual(plain(schema.validateState(state).warnings), []);
});

test('Beispieldaten entfernen: die Fächer bleiben, Eigenes bleibt', () => {
  const state = seeded();
  const own = schema.makeGroup({ subjectId: 'sub_fr', name: '8a' });
  state.groups.push(own);
  state.lexemes.push(schema.makeLexeme({ subjectId: 'sub_fr', groupId: own.id, term: 'eigenes Wort' }));
  state.ui.subjectId = 'sub_fr';
  state.ui.groupId = 'grp_fr9b';
  assert.equal(stock.hasSampleData(state), true);
  assert.equal(stock.removeSampleData(state), 2);
  assert.equal(stock.hasSampleData(state), false);
  assert.deepEqual(plain(state.groups.map((group) => group.name)), ['8a']);
  assert.deepEqual(plain(state.lexemes.map((entry) => entry.term)), ['eigenes Wort']);
  assert.equal(state.subjects.length, 2);
  assert.equal(state.ui.groupId, own.id, 'der Arbeitskontext zeigt auf die eigene Lerngruppe');
});

test('Unterrichtsreihe lösen: die Zuordnung verschwindet überall', () => {
  const state = seeded();
  const unit = state.units[0];
  state.whiteboards[0].unitId = unit.id;
  state.boards[0].unitId = unit.id;
  stock.detachUnit(state, unit.id);
  const still = [state.lexemes.some((entry) => entry.introducedUnitId === unit.id)]
    .concat([state.banks, state.boards, state.whiteboards].map((list) => list.some((item) => item.unitId === unit.id)));
  assert.deepEqual(still, [false, false, false, false]);
});
