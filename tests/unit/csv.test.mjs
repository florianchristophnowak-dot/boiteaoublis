import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, plain } from './setup.mjs';

const BAO = loadApp();
const C = BAO.csv;
const fr = { lang: 'fr', subjectName: 'Französisch' };
const mapping = (line, context) => plain(C.guessMapping(line.split(';'), context));

test('Trennzeichen: Tabulator gewinnt gegen Kommas im Text', () => {
  const text = 'le stage, les stages\tdas Praktikum, die Praktika\nla réunion\tdie Besprechung\nl’entreprise, f.\tdas Unternehmen\n';
  assert.equal(C.detectDelimiter(text), '\t');
});

test('Trennzeichen: Semikolon, auch wenn die Übersetzung Kommas enthält', () => {
  assert.equal(C.detectDelimiter('Zielwort;Deutsch\nle stage;das Praktikum, die Praktika\n'), ';');
});

test('Trennzeichen: Komma bei einer schlichten Liste', () => {
  assert.equal(C.detectDelimiter('term,translation\nle stage,das Praktikum\nla tâche,die Aufgabe\n'), ',');
});

test('Überschrift mit Sprachnamen: Fachsprache ist das Zielwort, Deutsch die Übersetzung', () => {
  assert.deepEqual(mapping('Französisch;Deutsch', fr), { term: 0, translation: 1 });
  assert.equal(C.looksLikeHeader(['Französisch', 'Deutsch'], fr), true);
});

test('Im Deutschkurs ist es umgekehrt', () => {
  assert.deepEqual(mapping('Deutsch;Türkisch', { lang: 'de', subjectName: 'DaZ' }), { term: 0, translation: 1 });
});

test('„Wortfeld“ ist ein Thema und kein Zielwort, „Wortart“ wird nicht geraten', () => {
  const field = mapping('Wortfeld;Wort;Deutsch', fr);
  assert.equal(field.term, 1);
  assert.equal(field.translation, 2);
  const kind = mapping('Wortart;Wort;Deutsch', fr);
  assert.equal(kind.term, 1);
  assert.ok(!Object.values(kind).includes(0), 'Die Spalte „Wortart“ bleibt ohne Zuordnung');
});

test('Eine Hilfssprache nimmt dem Zielwort nicht den Platz', () => {
  const bridge = mapping('Zielwort;Deutsch;Englisch', fr);
  assert.equal(bridge.term, 0);
  assert.equal(bridge.translation, 1);
});

test('Datenzeilen gelten nicht als Überschrift', () => {
  for (const row of [['le thème', 'das Thema'], ['Deutschland', 'l’Allemagne'], ['le français', 'Französisch']]) {
    assert.equal(C.looksLikeHeader(row, fr), false, row.join(' | '));
  }
});

test('Dubletten: gleiche Schreibung mit oder ohne Artikel; Akzente und Großschreibung zählen', () => {
  const make = (article, term) => BAO.schema.makeLexeme({ article, term });
  const existing = [make('le', 'stage'), make('la', 'tour'), make('', 'ou')];
  const rows = [['le stage'], ['stage'], ['le tour'], ['la tour'], ['où'], ['Stage'], ['neu'], ['neu'], ['']];
  const defaults = { subjectId: 's', groupId: 'g' };
  const all = C.toLexemes(rows, { term: 0 }, defaults, existing);
  const skipping = C.toLexemes(rows, { term: 0 }, defaults, existing, { skipDuplicates: true });
  assert.equal(all.duplicates.length, 4, 'le stage, stage, la tour und das zweite „neu“');
  assert.equal(all.entries.length, 8, 'ohne „überspringen“ kommen alle Zeilen mit Zielwort');
  assert.equal(all.skipped, 1, 'die leere Zeile');
  assert.deepEqual(plain(skipping.entries.map((entry) => entry.term)), ['le tour', 'où', 'Stage', 'neu']);
});

test('Anführungszeichen: eingebettetes Trennzeichen, verdoppelte Anführungszeichen, leere Zeilen', () => {
  const text = ['"le stage; les stages";"das Praktikum"', '', '"dire ""oui""";ja sagen', ''].join('\n');
  const parsed = plain(C.parse(text, ';'));
  assert.deepEqual(parsed.rows, [['le stage; les stages', 'das Praktikum'], ['dire "oui"', 'ja sagen']]);
});
