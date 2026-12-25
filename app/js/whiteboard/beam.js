/* ==========================================================================
   Whiteboard auf dem Beamer
   Das Beamerfenster zeigt die Fläche so, wie die Lehrkraft sie sieht:
   denselben Ausschnitt, dieselbe Tinte und den Strich, der gerade entsteht.
   Werkzeuge, Auswahl, Lasso und Radierkreis bleiben auf dem Laptop.

   Es gibt nur eine Leinwand (projection/output.js). Wortbank, Tafel und
   Whiteboard lösen einander darauf ab: Zu sehen ist, was zuletzt geöffnet
   wurde. Das Whiteboard nimmt die Leinwand, sobald seine Ansicht offen ist
   und es ein Beamerfenster gibt.

   Die Fläche liegt als eigene Ebene über der Bühne des Beamerfensters, mit
   zwei Leinwänden wie auf dem Laptop: eine für die fertige Tinte, eine für
   das Entstehende. Gezeichnet wird von hier aus – in dem Augenblick, in dem
   die Fläche auf dem Laptop zeichnet, und mit deren Daten (canvas.js:
   tellMirror, snapshot). Haben Laptop und Beamer verschiedene
   Seitenverhältnisse, bleibt neben der Fläche ein dunkler Rand: Die Klasse
   sieht genau den Ausschnitt der Lehrkraft, nicht mehr.

   Wird die Ansicht des Whiteboards verlassen, bleibt das letzte Bild stehen
   und folgt nur noch dem Bestand.
   ========================================================================== */
(function (BAO) {
  'use strict';

  var output = BAO.output;
  var select = BAO.select;
  var wb = BAO.whiteboard;

  var HINT = [['F', 'Vollbild']];
  var EDGE = '#0b0e12';               // der Rand neben der Fläche
  var READY = 'Bereit. Wortbank, Tafel oder Whiteboard öffnen.';
  var STYLE = '.wb-beam{position:absolute;inset:0;z-index:3;overflow:hidden;background:' + EDGE + ';}'
    + '.wb-beam__sheet{position:absolute;overflow:hidden;}'
    + '.wb-beam canvas{position:absolute;left:0;top:0;display:block;}';

  var state = { active: false, whiteboardId: '' };
  var mounted = null;                 // Steuerung der Fläche, deren Ansicht gerade offen ist – auch ohne Beamerfenster
  var source = null;                  // dieselbe Steuerung, solange sie das Beamerbild speist
  var frame = null;                   // zuletzt gezeigter Ausschnitt { view, size }; gilt weiter, wenn die Ansicht verlassen ist
  var layer = null;                   // die Ebene im Beamerfenster
  var painted = null;                 // Ansicht, mit der die Tinte zuletzt vollständig gezeichnet wurde
  var liveShown = false;              // auf der oberen Leinwand steht etwas
  var stockSig = '';                  // daran zeigt sich eine Änderung des Bestands, solange keine Fläche meldet
  var repaintFrame = 0;
  var listeners = [];

  function subscribe(fn) {
    listeners.push(fn);
    return function () {
      var i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  function emit(reason) {
    listeners.forEach(function (fn) {
      try { fn(reason); } catch (err) { console.error('Fehler im Beobachter des Beamerbilds:', err); }
    });
  }

  /* --- Die Ebene im Beamerfenster ------------------------------------------------- */

  function dropLayer() {
    if (layer && layer.root.parentNode) layer.root.parentNode.removeChild(layer.root);
    layer = null;
    painted = null;
    liveShown = false;
  }

  function ensureLayer() {
    var surface = output.getSurface('window');
    if (!surface) { dropLayer(); return null; }
    if (layer && layer.doc === surface.doc && layer.root.isConnected) return layer;
    dropLayer();

    var doc = surface.doc;
    if (!doc.getElementById('bao-wb-beam-style')) {
      var style = doc.createElement('style');
      style.id = 'bao-wb-beam-style';
      style.textContent = STYLE;
      (doc.head || doc.documentElement).appendChild(style);
    }
    var root = doc.createElement('div');
    root.className = 'wb-beam';
    root.setAttribute('role', 'img');
    root.setAttribute('aria-label', 'Whiteboard');
    var sheet = doc.createElement('div');
    sheet.className = 'wb-beam__sheet';
    var ink = doc.createElement('canvas');
    ink.className = 'wb-beam__ink';
    var live = doc.createElement('canvas');
    live.className = 'wb-beam__live';
    sheet.appendChild(ink);
    sheet.appendChild(live);
    root.appendChild(sheet);
    // Über der Bühne, unter der Kurzhilfe.
    var stageRoot = surface.stage.root;
    stageRoot.parentNode.insertBefore(root, stageRoot.nextSibling);

    layer = {
      doc: doc, win: surface.win, root: root, sheet: sheet, ink: ink, live: live,
      ictx: ink.getContext('2d'), lctx: live.getContext('2d'),
      w: 0, h: 0, dpr: 0, boxW: 0, boxH: 0
    };
    return layer;
  }

  /**
   * Maße der Fläche im Beamerfenster und die Ansicht dazu: derselbe Ausschnitt
   * wie auf dem Laptop, so groß, wie das Fenster ihn fasst.
   */
  function geometry(snap) {
    if (!layer || !snap || !snap.size || !snap.size.w || !snap.size.h) return null;
    var win = layer.win;
    var boxW = layer.root.clientWidth || (win && win.innerWidth) || 0;
    var boxH = layer.root.clientHeight || (win && win.innerHeight) || 0;
    if (!boxW || !boxH) return null;
    var k = Math.min(boxW / snap.size.w, boxH / snap.size.h);
    var w = Math.max(1, Math.round(snap.size.w * k));
    var h = Math.max(1, Math.round(snap.size.h * k));
    var dpr = Math.min((win && win.devicePixelRatio) || 1, 3);

    if (w !== layer.w || h !== layer.h || dpr !== layer.dpr) {
      [layer.ink, layer.live].forEach(function (canvas) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        canvas.style.width = w + 'px';
        canvas.style.height = h + 'px';
      });
      // Eine Leinwand, deren Größe sich ändert, ist leer.
      painted = null;
      liveShown = false;
    }
    if (w !== layer.w || h !== layer.h || boxW !== layer.boxW || boxH !== layer.boxH) {
      layer.sheet.style.left = Math.round((boxW - w) / 2) + 'px';
      layer.sheet.style.top = Math.round((boxH - h) / 2) + 'px';
      layer.sheet.style.width = w + 'px';
      layer.sheet.style.height = h + 'px';
    }
    layer.w = w;
    layer.h = h;
    layer.dpr = dpr;
    layer.boxW = boxW;
    layer.boxH = boxH;
    return {
      size: { w: w, h: h, dpr: dpr },
      view: { cx: snap.view.cx, cy: snap.view.cy, zoom: snap.view.zoom * (w / snap.size.w) }
    };
  }

  /* --- Zeichnen ------------------------------------------------------------------- */

  function paintInk(snap) {
    var g = geometry(snap);
    if (!g) return;
    var ctx = layer.ictx;
    layer.ink.style.transform = '';
    layer.sheet.style.background = snap.colors.paper;
    wb.drawBackground(ctx, snap.background, snap.colors, g.size, g.view);
    wb.applyView(ctx, g.view, g.size);
    wb.drawStrokes(ctx, snap.strokes, {
      colors: snap.colors, cull: wb.visibleBox(g.view, g.size), exclude: snap.hidden
    });
    ctx.setTransform(g.size.dpr, 0, 0, g.size.dpr, 0, 0);
    painted = g.view;
  }

  /* Wie auf dem Laptop: Wird eine volle Fläche verschoben, wandert die fertige
     Tinte nur mit; der saubere Neuaufbau folgt, sobald die Hand ruht. */
  function shiftInk(snap) {
    var g = geometry(snap);
    if (!g) return;
    if (!painted) { paintInk(snap); return; }
    var now = g.view;
    var ox = now.cx - g.size.w / 2 / now.zoom;
    var oy = now.cy - g.size.h / 2 / now.zoom;
    var lox = painted.cx - g.size.w / 2 / painted.zoom;
    var loy = painted.cy - g.size.h / 2 / painted.zoom;
    layer.ink.style.transformOrigin = '0 0';
    layer.ink.style.transform = 'translate(' + ((lox - ox) * now.zoom) + 'px,' + ((loy - oy) * now.zoom) + 'px) scale('
      + (now.zoom / painted.zoom) + ')';
  }

  /** Ein fertiger Strich kommt obenauf – ohne die ganze Fläche neu zu zeichnen. */
  function appendInk(snap, stroke) {
    var g = geometry(snap);
    if (!g) return;
    var same = painted && painted.cx === g.view.cx && painted.cy === g.view.cy && painted.zoom === g.view.zoom;
    if (!same || layer.ink.style.transform) { paintInk(snap); return; }
    var ctx = layer.ictx;
    wb.applyView(ctx, g.view, g.size);
    wb.drawStroke(ctx, stroke, snap.colors, 0, g.size.dpr * g.view.zoom, true);
    ctx.setTransform(g.size.dpr, 0, 0, g.size.dpr, 0, 0);
  }

  /** Das Entstehende: der Strich unter dem Stift oder die Auswahl, die gerade verschoben wird. */
  function paintLive(snap) {
    var g = geometry(snap);
    if (!g) return;
    if (!painted) paintInk(snap);
    var busy = !!(snap.drawing || snap.moving);
    if (!busy && !liveShown) return;
    var ctx = layer.lctx;
    ctx.setTransform(g.size.dpr, 0, 0, g.size.dpr, 0, 0);
    ctx.clearRect(0, 0, g.size.w, g.size.h);
    liveShown = false;
    if (!busy) return;
    wb.applyView(ctx, g.view, g.size);
    if (snap.drawing) {
      wb.drawStroke(ctx, snap.drawing, snap.colors);
    } else {
      ctx.save();
      ctx.translate(snap.moving.dx, snap.moving.dy);
      wb.drawStrokes(ctx, snap.moving.strokes, { colors: snap.colors });
      ctx.restore();
    }
    ctx.setTransform(g.size.dpr, 0, 0, g.size.dpr, 0, 0);
    liveShown = true;
  }

  /** Ohne laufende Fläche: der Bestand im zuletzt gezeigten Ausschnitt. */
  function stockSnapshot() {
    var board = select.whiteboard(BAO.store.getState(), state.whiteboardId);
    if (!board || !frame) return null;
    return {
      view: frame.view, size: frame.size, colors: wb.resolveColors(document),
      background: board.background, strokes: board.strokes || [],
      hidden: null, drawing: null, moving: null
    };
  }

  function signature() {
    var stock = BAO.store.getState();
    var board = select.whiteboard(stock, state.whiteboardId);
    if (!board) return '';
    return [board.updatedAt, (board.strokes || []).length, board.background, stock.settings.theme].join('|');
  }

  function repaint() {
    if (!state.active || !ensureLayer()) return;
    var snap = source ? source.snapshot() : stockSnapshot();
    if (!snap) return;
    if (source) frame = { view: snap.view, size: snap.size };
    paintInk(snap);
    paintLive(snap);
  }

  function scheduleRepaint() {
    if (repaintFrame) return;
    repaintFrame = window.requestAnimationFrame(function () {
      repaintFrame = 0;
      repaint();
    });
  }

  /** Die Fläche auf dem Laptop hat eben gezeichnet (canvas.js: tellMirror). */
  function onPaint(what, extra) {
    if (what === 'gone') { leave(source); return; }
    if (!state.active || !source || !ensureLayer()) return;
    var snap = source.snapshot();
    frame = { view: snap.view, size: snap.size };
    if (what === 'ink') paintInk(snap);
    else if (what === 'shift') shiftInk(snap);
    else if (what === 'append') appendInk(snap, extra);
    else if (what === 'live') paintLive(snap);
  }

  /* --- Die Leinwand nehmen und abgeben ----------------------------------------------- */

  /** Das Whiteboard nimmt die Leinwand: Wortbank und Tafel geben sie hier ab. */
  function start(ctrl) {
    if (!ctrl || !output.isWindowOpen()) return false;
    if (BAO.session && BAO.session.getState().active) BAO.session.stop();
    if (BAO.board && BAO.board.isActive()) BAO.board.stop();
    if (source && source !== ctrl) source.setMirror(null);
    output.setHint(HINT);

    state.active = true;
    state.whiteboardId = ctrl.whiteboardId;
    source = ctrl;
    ctrl.setMirror(onPaint);
    repaint();
    emit('start');
    return true;
  }

  function stop() {
    if (!state.active) return;
    state.active = false;
    state.whiteboardId = '';
    if (source) source.setMirror(null);
    source = null;
    frame = null;
    // Unter der Ebene steht noch, was die Bühne zuletzt zeigte. Eine längst
    // beendete Wortbank oder Tafel soll nicht wieder auftauchen.
    var surface = output.getSurface('window');
    if (surface && BAO.render) BAO.render.renderStage(surface.stage, null, { emptyText: READY });
    dropLayer();
    emit('stop');
  }

  /** Die Ansicht eines Whiteboards ist offen: Gibt es ein Beamerfenster, zeigt es ab jetzt diese Fläche. */
  function follow(ctrl) {
    mounted = ctrl || null;
    if (mounted && output.isWindowOpen()) start(mounted);
  }

  /** Die Ansicht ist verlassen. Das Beamerbild bleibt stehen und folgt dem Bestand. */
  function leave(ctrl) {
    if (!ctrl) return;
    if (mounted === ctrl) mounted = null;
    if (source !== ctrl) return;
    ctrl.setMirror(null);
    source = null;
    stockSig = signature();
    repaint();
  }

  output.onChange(function (reason) {
    if (reason === 'window-closed') {
      if (state.active) stop(); else emit('window');
      return;
    }
    if (reason === 'window-opened') {
      // Ein neues Fenster ist leer. Ist die Ansicht eines Whiteboards offen, gehört es ihr.
      dropLayer();
      if (mounted) start(mounted);
      else if (state.active) repaint();
      emit('window');
      return;
    }
    if (state.active && (reason === 'resize' || reason === 'fullscreen')) scheduleRepaint();
  });

  /* Im Beamerfenster gilt F wie bei der Wortbank und Alt + F wie bei der Tafel –
     wer das Fenster auf den Beamer gezogen hat, soll nicht überlegen müssen. */
  output.onKey(function (event, from) {
    if (!state.active || from !== 'window') return;
    if (event.ctrlKey || event.metaKey) return;
    if (event.code === 'KeyF' || String(event.key).toLowerCase() === 'f') {
      event.preventDefault();
      output.requestWindowFullscreen();
    }
  });

  BAO.store.subscribe(function () {
    if (!state.active) return;
    if (!select.whiteboard(BAO.store.getState(), state.whiteboardId)) { stop(); return; }
    if (source) return;                 // die laufende Fläche meldet jede Änderung selbst
    var sig = signature();
    if (sig === stockSig) return;
    stockSig = sig;
    repaint();
  });

  BAO.whiteboardBeam = {
    subscribe: subscribe,
    follow: follow,
    leave: leave,
    start: start,
    stop: stop,
    repaint: repaint,
    isActive: function () { return state.active; },
    isShowing: function (whiteboardId) { return state.active && state.whiteboardId === whiteboardId; },
    getState: function () { return { active: state.active, whiteboardId: state.whiteboardId, live: !!source }; }
  };
})(window.BAO = window.BAO || {});
