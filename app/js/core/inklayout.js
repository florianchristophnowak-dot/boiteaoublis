/* ==========================================================================
   Handschrift in Blöcken
   In der Datenbank des Browsers liegen die Striche eines Whiteboards nicht
   einzeln und nicht als ein großes Stück, sondern in Blöcken zu höchstens
   BLOCK Strichen. Einzeln abgelegt läse sich ein großer Bestand zu langsam
   (gemessen: 1,3 Sekunden für 20.000 Striche gegenüber 0,15 Sekunden in
   Blöcken); als ein Stück müsste jeder neue Strich das ganze Whiteboard neu
   schreiben.

   Dieses Modul rechnet nur: Aus der Aufteilung, wie sie in der Datenbank
   liegt, und der neuen Strichliste ergibt sich, welche Blöcke zu schreiben
   und welche zu löschen sind. Ein Strich am Ende trifft höchstens einen
   Block; wird mittendrin radiert oder verschoben, sind es die Blöcke vom
   ersten bis zum letzten geänderten Strich.

   Jeder Block trägt eine Ordnungszahl; aufsteigend gelesen ergeben die
   Blöcke die Strichliste. Neue Blöcke zwischen zwei alten bekommen Zahlen
   dazwischen. Geht dafür die Genauigkeit aus, wird das Whiteboard neu
   durchgezählt (reset).

   Striche gelten als unverändert, wenn sie dasselbe Objekt sind – der
   Zustandsspeicher friert sie ein und ersetzt sie bei jeder Änderung durch
   neue (core/store.js).
   ========================================================================== */
(function (BAO) {
  'use strict';

  var BLOCK = 64;

  /** Zerlegt strokes[from, to) in Stücke zu höchstens BLOCK Strichen. */
  function pieces(strokes, from, to) {
    var out = [];
    for (var i = from; i < to; i += BLOCK) out.push(strokes.slice(i, Math.min(to, i + BLOCK)));
    return out;
  }

  /**
   * Aufteilung eines Whiteboards, wie sie in der Datenbank liegt.
   * @param {{order: number, strokes: object[]}[]} blocks – aufsteigend nach order
   * @returns {{strokes: object[], orders: number[], counts: number[]}}
   */
  function fromBlocks(blocks) {
    var layout = { strokes: [], orders: [], counts: [] };
    (blocks || []).forEach(function (block) {
      var list = Array.isArray(block.strokes) ? block.strokes : [];
      if (!list.length) return;
      layout.orders.push(block.order);
      layout.counts.push(list.length);
      for (var i = 0; i < list.length; i++) layout.strokes.push(list[i]);
    });
    return layout;
  }

  /**
   * Ein Whiteboard von Grund auf: Blöcke mit den Ordnungszahlen 1, 2, 3 …
   * @returns {{layout: object, put: Array, del: number[], reset: boolean}}
   */
  function fresh(strokes) {
    var list = strokes || [];
    var parts = pieces(list, 0, list.length);
    return {
      layout: {
        strokes: list,
        orders: parts.map(function (part, i) { return i + 1; }),
        counts: parts.map(function (part) { return part.length; })
      },
      put: parts.map(function (part, i) { return [i + 1, part]; }),
      del: [],
      reset: true
    };
  }

  /** Dieselbe Aufteilung, aber mit der neuen (inhaltsgleichen) Liste als Bezug. */
  function rebased(layout, next) {
    return { strokes: next, orders: layout.orders, counts: layout.counts };
  }

  /**
   * Was ist zu schreiben, damit aus der abgelegten Aufteilung die neue Liste wird?
   * @param {object|null} layout – Aufteilung in der Datenbank; null: Das Whiteboard ist dort neu.
   * @param {object[]} next – die neue Strichliste
   * @returns {null|{layout: object, put: Array, del: number[], reset: boolean}}
   *   null: nichts zu tun. put: [[Ordnungszahl, Striche], …]; del: Ordnungszahlen;
   *   reset: Vor dem Schreiben sind alle Blöcke des Whiteboards zu löschen.
   */
  function plan(layout, next) {
    next = next || [];
    if (!layout) return next.length ? fresh(next) : { layout: fresh(next).layout, put: [], del: [], reset: false };
    var old = layout.strokes;
    if (old === next) return null;

    var oldLen = old.length;
    var newLen = next.length;
    var limit = Math.min(oldLen, newLen);
    var same = 0;                                   // gemeinsamer Anfang
    while (same < limit && old[same] === next[same]) same += 1;
    if (same === oldLen && same === newLen) return { layout: rebased(layout, next), put: [], del: [], reset: false };
    var tail = 0;                                   // gemeinsames Ende, ohne den Anfang zu überlappen
    limit -= same;
    while (tail < limit && old[oldLen - 1 - tail] === next[newLen - 1 - tail]) tail += 1;

    // Geändert ist alt [a, b) – daraus wird neu [a, newLen - tail).
    var a = same;
    var b = oldLen - tail;
    var orders = layout.orders;
    var counts = layout.counts;
    var n = orders.length;
    var first = -1;
    var last = -2;                                  // first > last: kein Block betroffen
    var start = 0;
    var i;
    var firstStart = a;
    var lastEnd = a;

    if (a < b) {
      // Blöcke, die mindestens einen der geänderten Striche tragen
      for (i = 0; i < n; i++) {
        var end = start + counts[i];
        if (end > a && start < b) {
          if (first < 0) { first = i; firstStart = start; }
          last = i;
          lastEnd = end;
        }
        start = end;
      }
    } else {
      // Reines Einfügen an der Stelle a: in den Block, der die Stelle umschließt –
      // an einer Blockgrenze in den Nachbarn, der noch Platz hat, sonst in einen neuen.
      var boundary = n;                             // Index des Blocks, der bei a beginnt (n: am Ende)
      for (i = 0; i < n; i++) {
        var until = start + counts[i];
        if (start < a && a < until) { first = last = i; firstStart = start; lastEnd = until; break; }
        if (start === a) { boundary = i; break; }
        start = until;
      }
      if (first < 0) {
        if (boundary > 0 && counts[boundary - 1] < BLOCK) {
          first = last = boundary - 1;
          firstStart = a - counts[boundary - 1];
          lastEnd = a;
        } else if (boundary < n && counts[boundary] < BLOCK) {
          first = last = boundary;
          firstStart = a;
          lastEnd = a + counts[boundary];
        } else {
          first = boundary;
          last = boundary - 1;
        }
      }
    }

    // Neuer Inhalt der betroffenen Blöcke: alles zwischen dem unveränderten
    // Stück davor und dem unveränderten Stück dahinter.
    var parts = pieces(next, firstStart, newLen - (oldLen - lastEnd));
    var affected = last - first + 1;
    var lower = first > 0 ? orders[first - 1] : 0;
    var upper = last + 1 < n ? orders[last + 1] : Infinity;
    var newOrders = [];
    var reuse = Math.min(parts.length, affected);
    for (i = 0; i < reuse; i++) newOrders.push(orders[first + i]);
    var extra = parts.length - reuse;
    if (extra > 0) {
      var base = reuse > 0 ? newOrders[reuse - 1] : lower;
      var step = upper === Infinity ? 1 : (upper - base) / (extra + 1);
      for (i = 1; i <= extra; i++) newOrders.push(base + step * i);
    }
    // Reicht die Genauigkeit nicht mehr für Zahlen dazwischen, wird neu durchgezählt.
    var previous = lower;
    for (i = 0; i < newOrders.length; i++) {
      if (!(newOrders[i] > previous) || !(newOrders[i] < upper) || !isFinite(newOrders[i])) return fresh(next);
      previous = newOrders[i];
    }

    var del = [];
    for (i = first + reuse; i <= last; i++) del.push(orders[i]);
    return {
      layout: {
        strokes: next,
        orders: orders.slice(0, first).concat(newOrders, orders.slice(last + 1)),
        counts: counts.slice(0, first).concat(parts.map(function (part) { return part.length; }), counts.slice(last + 1))
      },
      put: parts.map(function (part, index) { return [newOrders[index], part]; }),
      del: del,
      reset: false
    };
  }

  BAO.inkLayout = {
    BLOCK: BLOCK,
    fromBlocks: fromBlocks,
    fresh: fresh,
    plan: plan
  };
})(window.BAO = window.BAO || {});
