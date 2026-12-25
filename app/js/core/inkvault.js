/* ==========================================================================
   Handschrift ablegen – die Schreibseite eines Fensters
   Der Zustandsspeicher (core/store.js) hält alle Striche im Arbeitsspeicher.
   Dieses Modul sorgt dafür, dass die Datenbank des Browsers (core/inkstore.js)
   dasselbe enthält – und zwar so, dass ein Strich mehr nur einen Block
   kostet (core/inklayout.js).

   Begriffe:
     Generation  ein in sich geschlossener Satz Handschrift in der Datenbank.
                 Im laufenden Betrieb wird sie fortgeschrieben; wer einen
                 fremden oder ersetzten Stand übernimmt, beginnt eine neue.
                 Die alte bleibt unberührt liegen – auf sie verweisen die
                 Sicherheitskopie und die beiseitegelegten Stände.
     Stand (rev) zählt die Schreibaktionen einer Generation. Jede Aktion
                 nennt den Stand, auf dem sie aufbaut. Hat ein anderes
                 Fenster dazwischen geschrieben, scheitert sie – dann ist
                 dieses Fenster „unterbrochen“ (broken), bis der
                 Zustandsspeicher entschieden hat, wie es weitergeht.

   Aufträge laufen streng nacheinander. sync() und takeover() rechnen sofort
   und merken sich, was nach allen Aufträgen in der Datenbank stehen wird;
   geschrieben wird im Hintergrund.
   ========================================================================== */
(function (BAO) {
  'use strict';

  var BATCH = 1500;                    // Striche je Transaktion beim Aufbau einer Generation

  /* Wartezeiten in Millisekunden – als Objekt, damit Prüfungen sie verkürzen können. */
  var timing = {
    retry: [120, 400, 1200]            // wenn die Datenbank hinter dem Bestand zurückliegt: so oft und so lange nachsehen
  };

  var gen = '';                        // Generation, die dieses Fenster fortschreibt ('' = keine)
  var rev = 0;                         // ihr Stand nach allen Aufträgen
  var confirmed = 0;                   // ihr Stand, soweit die Datenbank ihn bestätigt hat
  var confirmedCounts = {};            // Strichzahl je Whiteboard zu diesem bestätigten Stand
  var layouts = Object.create(null);   // Whiteboard -> Aufteilung nach allen Aufträgen
  var building = false;                // Die Generation entsteht gerade erst.
  var broken = null;                   // { reason, rev } seit einem Fehlschlag
  var deadGens = Object.create(null);  // Generationen, deren Auftragskette gerissen ist
  var chain = Promise.resolve();
  var pending = 0;
  var waiters = [];
  var onFail = null;

  function db() { return BAO.inkStore; }

  /** Strichzahl je Whiteboard – nur, wo es Striche gibt. */
  function countsOf(boards) {
    var counts = {};
    (boards || []).forEach(function (board) {
      if (board.strokes && board.strokes.length) counts[board.id] = board.strokes.length;
    });
    return counts;
  }

  function settle() {
    if (pending > 0) return;
    var list = waiters;
    waiters = [];
    list.forEach(function (fn) {
      try { fn(); } catch (err) { console.error('Fehler nach dem Ablegen der Handschrift:', err); }
    });
  }

  function fail(target, result) {
    deadGens[target] = true;
    if (target !== gen) return;
    broken = { reason: result.reason || 'error', rev: result.rev === undefined ? null : result.rev };
    building = false;
    if (onFail) {
      try { onFail(broken); } catch (err) { console.error('Fehler in der Fehlerbehandlung der Handschrift:', err); }
    }
  }

  /** Reiht einen Auftrag für eine Generation ein. job() liefert Promise<{ok, …}>. */
  function enqueue(target, job, done) {
    pending += 1;
    chain = chain.then(function () {
      if (deadGens[target]) return { ok: false, reason: 'skipped' };
      return job();
    }).then(function (result) { return result; }, function (err) {
      return { ok: false, reason: 'error', error: err };
    }).then(function (result) {
      pending -= 1;
      if (result.ok) {
        if (done) done();
      } else if (result.reason !== 'skipped') {
        fail(target, result);
      }
      settle();
    });
  }

  /**
   * Dieses Fenster schreibt ab jetzt die gelesene Generation fort.
   * @param {string} nextGen
   * @param {number} nextRev – der Stand, mit dem sie gelesen wurde
   * @param {Object<string, object>} nextLayouts – Aufteilung je Whiteboard (inkLayout.fromBlocks)
   */
  function attach(nextGen, nextRev, nextLayouts) {
    gen = nextGen;
    rev = nextRev;
    confirmed = nextRev;
    layouts = nextLayouts || Object.create(null);
    confirmedCounts = countsOf(Object.keys(layouts).map(function (id) { return { id: id, strokes: layouts[id].strokes }; }));
    building = false;
    broken = null;
  }

  /** Keine Generation: Die Handschrift liegt (wieder) im lokalen Speicher. */
  function detach() {
    gen = '';
    rev = 0;
    confirmed = 0;
    confirmedCounts = {};
    layouts = Object.create(null);
    building = false;
    broken = null;
  }

  /** Steht in der Datenbank (nach allen Aufträgen) genau diese Handschrift? */
  function inSync(whiteboards) {
    if (!gen || broken) return false;
    var seen = 0;
    var list = whiteboards || [];
    for (var i = 0; i < list.length; i++) {
      var layout = layouts[list[i].id];
      if (!layout || layout.strokes !== list[i].strokes) return false;
      seen += 1;
    }
    return seen === Object.keys(layouts).length;
  }

  /**
   * Bringt die Generation auf den Stand dieser Whiteboards.
   * @returns {boolean} true, wenn dafür etwas zu schreiben war
   */
  function sync(whiteboards) {
    if (!gen || broken) return false;
    var ops = [];
    var next = Object.create(null);
    var changed = false;
    (whiteboards || []).forEach(function (board) {
      var before = layouts[board.id] || null;
      var plan = BAO.inkLayout.plan(before, board.strokes);
      if (!plan) { next[board.id] = before; return; }
      next[board.id] = plan.layout;
      if (!before || plan.layout !== before) changed = true;
      if (plan.reset || plan.put.length || plan.del.length) {
        // Ein Whiteboard, das die Datenbank noch nicht kennt, braucht kein Löschen.
        ops.push({ w: board.id, drop: plan.reset && !!before, del: plan.del, put: plan.put });
      }
    });
    Object.keys(layouts).forEach(function (id) {
      if (next[id] !== undefined) return;
      changed = true;
      if (layouts[id].orders.length) ops.push({ w: id, drop: true });
    });
    if (changed) layouts = next;
    if (!ops.length) return false;

    var target = gen;
    var from = rev;
    var to = rev + 1;
    var counts = countsOf(whiteboards);
    rev = to;
    enqueue(target, function () { return db().write(target, from, to, ops); }, function () {
      if (target === gen && to > confirmed) { confirmed = to; confirmedCounts = counts; }
    });
    return true;
  }

  /**
   * Beginnt eine neue Generation mit der gesamten Handschrift. Die bisherige
   * bleibt, wie sie ist. Bis der Aufbau bestätigt ist, darf kein Bestand auf
   * die neue verweisen (siehe settled()).
   * @returns {string} die neue Generation
   */
  function takeover(whiteboards) {
    var target = BAO.util.uid('ink');
    var boards = (whiteboards || []).map(function (board) { return { id: board.id, strokes: board.strokes }; });
    var counts = countsOf(boards);
    gen = target;
    rev = 1;
    confirmed = 0;
    confirmedCounts = {};
    broken = null;
    building = true;
    layouts = Object.create(null);
    boards.forEach(function (board) { layouts[board.id] = BAO.inkLayout.fresh(board.strokes).layout; });

    enqueue(target, function () {
      // In Portionen: Eine einzige Transaktion mit zehntausenden Strichen
      // hielte den Browser spürbar an.
      var batches = [];
      var ops = [];
      var load = 0;
      boards.forEach(function (board) {
        BAO.inkLayout.fresh(board.strokes).put.forEach(function (pair) {
          var last = ops[ops.length - 1];
          if (!last || last.w !== board.id) { last = { w: board.id, put: [] }; ops.push(last); }
          last.put.push(pair);
          load += pair[1].length;
          if (load >= BATCH) { batches.push(ops); ops = []; load = 0; }
        });
      });
      var step = db().write(target, null, 0, [], { building: true });
      batches.forEach(function (batch) {
        step = step.then(function (result) {
          return result.ok ? db().write(target, 0, 0, batch, { building: true }) : result;
        });
      });
      return step.then(function (result) {
        return result.ok ? db().write(target, 0, 1, ops) : result;
      });
    }, function () {
      if (target !== gen) return;
      building = false;
      if (confirmed < 1) { confirmed = 1; confirmedCounts = counts; }
    });
    return target;
  }

  /**
   * Verweis für den Bestand im lokalen Speicher: Generation, Stand und
   * Strichzahlen. Genannt wird nur ein Stand, den die Datenbank bestätigt
   * hat – ist noch etwas unterwegs, der davor. Was unterwegs ist, kommt in
   * aller Regel trotzdem an; beim Lesen zählt dann der Stand der Datenbank.
   * (Während eine Generation erst entsteht, gibt es noch keinen Stand, auf
   * den sich verweisen ließe: siehe isBuilding().)
   */
  function ref(whiteboards) {
    if (rev === confirmed) return { gen: gen, rev: rev, counts: countsOf(whiteboards) };
    return { gen: gen, rev: confirmed, counts: confirmedCounts };
  }

  function isRef(value) {
    return !!value && typeof value === 'object' && typeof value.gen === 'string' && !!value.gen
      && typeof value.rev === 'number' && isFinite(value.rev);
  }

  /** Ist alles, was in Auftrag gegeben wurde, in der Datenbank angekommen? */
  function settled() { return pending === 0; }

  function whenSettled(fn) {
    if (pending === 0) { fn(); return; }
    waiters.push(fn);
  }

  /**
   * Liest die Handschrift zu einem Verweis.
   * status: 'ok'          – die Datenbank hat mindestens den genannten Stand
   *         'behind'      – sie liegt dahinter zurück (zuletzt Geschriebenes fehlt)
   *         'missing'     – die Generation gibt es nicht (mehr)
   *         'unavailable' – die Datenbank lässt sich nicht lesen
   * @returns {Promise<{status: string, rev: number|null, layouts: Object<string, object>}>}
   */
  function load(reference, tries) {
    var delays = timing.retry;
    var left = tries === undefined ? delays.length : Math.min(tries, delays.length);
    return db().read(reference.gen).then(function (found) {
      if (!found || found.building) return { status: 'missing', rev: null, layouts: Object.create(null) };
      if (found.rev < reference.rev && left > 0) {
        // Ein anderes Fenster ist vielleicht noch mitten im Schreiben.
        return new Promise(function (resolve) {
          window.setTimeout(resolve, delays[delays.length - left]);
        }).then(function () { return load(reference, left - 1); });
      }
      var result = Object.create(null);
      Object.keys(found.boards).forEach(function (id) {
        result[id] = BAO.inkLayout.fromBlocks(found.boards[id]);
      });
      return { status: found.rev < reference.rev ? 'behind' : 'ok', rev: found.rev, layouts: result };
    }, function () {
      return { status: 'unavailable', rev: null, layouts: Object.create(null) };
    });
  }

  BAO.inkVault = {
    attach: attach,
    detach: detach,
    inSync: inSync,
    sync: sync,
    takeover: takeover,
    ref: ref,
    isRef: isRef,
    settled: settled,
    whenSettled: whenSettled,
    load: load,
    generation: function () { return gen; },
    /** rev: Stand nach allen Aufträgen; confirmed: von der Datenbank bestätigt. */
    mark: function () { return { rev: rev, confirmed: confirmed }; },
    isBuilding: function () { return building; },
    failure: function () { return broken; },
    layoutOf: function (id) { return layouts[id] || null; },
    onFailure: function (fn) { onFail = fn; },
    timing: timing
  };
})(window.BAO = window.BAO || {});
