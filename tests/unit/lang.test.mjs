import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, plain } from './setup.mjs';

const L = loadApp().lang;
const genders = (tokens, gram, lang, term) => plain(L.articleGenders(tokens, gram, lang, term));

test('Sprache aus dem Namen des Fachs', () => {
  assert.equal(L.guess('Französisch'), 'fr');
  assert.equal(L.guess('Spanisch (neu einsetzend)'), 'es');
  assert.equal(L.guess('Englisch LK'), 'en');
  assert.equal(L.guess('Frz. 9b'), 'fr');
  assert.equal(L.guess('DaZ'), 'de');
  assert.equal(L.guess('Latein'), 'la');
  assert.equal(L.guess('Mathematik'), '');
});

test('Sprache eines Fachs: die gewählte geht vor, „andere“ bleibt „andere“', () => {
  assert.equal(L.ofSubject({ name: 'Französisch', lang: '' }), 'fr');
  assert.equal(L.ofSubject({ name: 'Französisch', lang: 'es' }), 'es');
  assert.equal(L.ofSubject({ name: 'Französisch', lang: L.OTHER }), L.OTHER);
  assert.equal(L.ofSubject({ name: 'Wahlpflicht' }), '');
});

test('Französisch: le blau, la rot; l’ nimmt das Genus aus dem Formhinweis', () => {
  assert.deepEqual(genders(['le'], '', 'fr', 'stage'), ['m']);
  assert.deepEqual(genders(['la'], '', 'fr', 'tâche'), ['f']);
  assert.deepEqual(genders(['l’'], 'f.', 'fr', 'entreprise'), ['f']);
  assert.deepEqual(genders(['l’'], '', 'fr', 'ami'), ['']);
  assert.deepEqual(genders(['le', 'la'], '', 'fr', 'collègue'), ['m', 'f']);
});

test('Spanisch: el blau, la rot – aber „el agua“ ist feminin', () => {
  assert.deepEqual(genders(['el'], '', 'es', 'libro'), ['m']);
  assert.deepEqual(genders(['la'], '', 'es', 'casa'), ['f']);
  assert.deepEqual(genders(['el'], '', 'es', 'agua'), ['f']);
  assert.deepEqual(genders(['el'], 'f.', 'es', 'águila'), ['f']);
});

test('Italienisch: il, lo, un maskulin; la, una feminin', () => {
  assert.deepEqual(genders(['il'], '', 'it', 'libro'), ['m']);
  assert.deepEqual(genders(['lo'], '', 'it', 'zaino'), ['m']);
  assert.deepEqual(genders(['la'], '', 'it', 'casa'), ['f']);
});

test('Deutsch: der, die, das – „die“ mit Pluralhinweis bleibt ohne Farbe', () => {
  assert.deepEqual(genders(['der'], '', 'de', 'Tisch'), ['m']);
  assert.deepEqual(genders(['die'], '', 'de', 'Lampe'), ['f']);
  assert.deepEqual(genders(['das'], '', 'de', 'Fenster'), ['n']);
  assert.deepEqual(genders(['die'], 'Pl.', 'de', 'Eltern'), ['']);
});

test('Englisch kennt kein Genus: „the“ bleibt ohne Farbe, auch mit Hinweis', () => {
  assert.deepEqual(genders(['the'], '', 'en', 'table'), ['']);
  assert.equal(L.genderOf(['the'], 'f.', 'en', 'actress'), '');
});

test('Unbekannte Sprache: die frühere gemeinsame Tabelle gilt weiter', () => {
  assert.deepEqual(genders(['le'], '', '', 'stage'), ['m']);
  assert.deepEqual(genders(['das'], '', '', 'Haus'), ['n']);
});

test('Genus eines Eintrags als Ganzes', () => {
  assert.equal(L.genderOf(['le'], '', 'fr', 'stage'), 'm');
  assert.equal(L.genderOf(['le', 'la'], '', 'fr', 'collègue'), 'mf');
  assert.equal(L.genderOf([], 'n.', 'de', 'Haus'), 'n');
  assert.equal(L.genderOf([], '', 'fr', 'vite'), '');
});
