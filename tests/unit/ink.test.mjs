import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, plain } from './setup.mjs';

const BAO = loadApp();
const { ink, schema } = BAO;

/** Ein gerader Stiftstrich von (x0, y) nach (x1, y) mit Punkten im Abstand step. */
function line(x0, x1, y, step = 10, extra = {}) {
  const points = [];
  for (let x = x0; x <= x1; x += step) points.push(x, y, 0.5);
  return schema.makeStroke(Object.assign({ tool: 'pen', width: 2, points }, extra));
}

test('Rahmen: Stiftstrich mit seiner Breite, Korrekturzeichen, leerer Strich', () => {
  const stroke = line(0, 100, 50);
  const box = ink.bbox(stroke);
  const r = ink.maxWidth(stroke) / 2;
  assert.deepEqual(plain(box), { x0: -r, y0: 50 - r, x1: 100 + r, y1: 50 + r });
  const stamp = schema.makeStroke({ tool: 'stamp', x: 10, y: 20, size: 30 });
  assert.deepEqual(plain(ink.bbox(stamp)), { x0: -7, y0: 3, x1: 27, y1: 37 });
  assert.equal(ink.bbox(schema.makeStroke({ tool: 'pen', points: [] })), null);
  assert.equal(ink.contentBox([]), null);
  const both = ink.contentBox([stroke, stamp]);
  assert.deepEqual([both.x0, both.x1], [-7, 100 + r]);
});

test('Abstände: Punkt zu Strecke, Strecke zu Strecke', () => {
  assert.equal(ink.distPointSegment(5, 5, 0, 0, 10, 0), 5);
  assert.equal(ink.distPointSegment(-3, 4, 0, 0, 10, 0), 5, 'vor dem Anfang zählt der Endpunkt');
  assert.equal(ink.distPointSegment(1, 1, 4, 5, 4, 5), 5, 'eine Strecke ohne Länge ist ein Punkt');
  assert.equal(ink.distSegmentSegment(0, 0, 10, 10, 0, 10, 10, 0), 0, 'gekreuzte Strecken berühren sich');
  assert.equal(ink.distSegmentSegment(0, 0, 10, 0, 0, 4, 10, 4), 4);
});

test('Radieren ganzer Striche: nur was der Radierer berührt', () => {
  const near = line(0, 100, 0);
  const far = line(0, 100, 80);
  const result = ink.eraseWhole([near, far], 50, -20, 50, 20, 4);
  assert.equal(result.changed, true);
  assert.deepEqual(plain(result.strokes.map((s) => s.id)), [far.id]);
  const strokes = [near, far];
  const miss = ink.eraseWhole(strokes, 50, 30, 50, 50, 4);
  assert.equal(miss.changed, false);
  assert.equal(miss.strokes, strokes, 'ohne Treffer bleibt dieselbe Liste');
});

test('Teilweises Radieren: der Strich zerfällt in zwei Stücke mit derselben Tinte', () => {
  const stroke = line(0, 100, 0, 10, { color: 'red', width: 3 });
  const result = ink.erasePartial([stroke], 50, -10, 50, 10, 6);
  assert.equal(result.changed, true);
  assert.equal(result.strokes.length, 2);
  const [left, right] = result.strokes;
  assert.ok(left.points[left.points.length - 3] < 50 && right.points[0] > 50);
  assert.deepEqual([left.color, left.width, right.color, right.width], ['red', 3, 'red', 3]);
  assert.notEqual(left.id, stroke.id);
  assert.notEqual(left.id, right.id);
  assert.equal(stroke.points.length, 33, 'der ursprüngliche Strich bleibt, wie er war');
});

test('Teilweises Radieren: auch die Lücke zwischen zwei weit entfernten Punkten wird getroffen', () => {
  const fast = schema.makeStroke({ tool: 'pen', width: 2, points: [0, 0, 0.5, 200, 0, 0.5, 400, 0, 0.5] });
  const result = ink.erasePartial([fast], 100, -10, 100, 10, 4);
  assert.equal(result.changed, true);
  assert.equal(result.strokes.length, 1, 'das erste Teilstück hat nur noch einen Punkt und entfällt');
  assert.deepEqual(plain(result.strokes[0].points), [200, 0, 0.5, 400, 0, 0.5]);
});

test('Teilweises Radieren: Unterstreichung und Korrekturzeichen verschwinden als Ganzes', () => {
  const underline = schema.makeStroke({ tool: 'underline', x: 0, y: 0, w: 100, width: 2 });
  const stamp = schema.makeStroke({ tool: 'stamp', x: 200, y: 0, size: 30 });
  assert.deepEqual(plain(ink.erasePartial([underline, stamp], 50, -5, 50, 5, 4).strokes.map((s) => s.tool)), ['stamp']);
  assert.deepEqual(plain(ink.erasePartial([underline, stamp], 200, -5, 200, 5, 4).strokes.map((s) => s.tool)), ['underline']);
});

test('Lasso: gewählt ist, was mehrheitlich im Kreis liegt', () => {
  const inside = line(10, 90, 50);
  const crossing = line(60, 300, 20);
  const outside = line(200, 300, 50);
  const square = [0, 0, 100, 0, 100, 100, 0, 100];
  assert.deepEqual(plain(ink.lassoSelect([inside, crossing, outside], square)), [inside.id]);
  assert.deepEqual(plain(ink.lassoSelect([inside], [0, 0, 100, 0])), [], 'zwei Punkte sind kein Kreis');
  assert.equal(ink.pointInPolygon(50, 50, square), true);
  assert.equal(ink.pointInPolygon(150, 50, square), false);
});

test('Verschieben: eine Kopie mit gerundeten Koordinaten, der Druck bleibt', () => {
  const stroke = schema.makeStroke({ tool: 'pen', points: [0, 0, 0.3, 10, 5, 0.9] });
  const moved = ink.translate(stroke, 2.26, -1.04);
  assert.deepEqual(plain(moved.points), [2.3, -1, 0.3, 12.3, 4, 0.9]);
  assert.deepEqual(plain(stroke.points), [0, 0, 0.3, 10, 5, 0.9]);
  assert.equal(moved.id, stroke.id);
  const stamp = ink.translate(schema.makeStroke({ tool: 'stamp', x: 1, y: 2 }), 10, 20);
  assert.deepEqual([stamp.x, stamp.y], [11, 22]);
});

test('Einpassen: der Rahmen ist ganz zu sehen, der Zoom bleibt in seinen Grenzen', () => {
  const view = ink.fitView({ x0: 0, y0: 0, x1: 1000, y1: 500 }, 1000, 700, 50);
  assert.deepEqual(plain(view), { cx: 500, cy: 250, zoom: 0.9 });
  assert.equal(ink.fitView({ x0: 0, y0: 0, x1: 10, y1: 10 }, 1000, 700, 50).zoom, 2, 'Kleines wird nicht riesig');
  assert.equal(ink.fitView({ x0: 0, y0: 0, x1: 1e6, y1: 1e6 }, 1000, 700, 50).zoom, 0.15);
});
