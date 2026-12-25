/* ==========================================================================
   Ebenen über der App
   Kurzmeldungen, Dialoge und die Schnellsuche liegen in eigenen Behältern am
   Ende der Seite. Im Vollbild zeigt der Browser aber nur, was im
   Vollbild-Element selbst liegt: Eine Meldung daneben bliebe unsichtbar, und
   ein Dialog daneben nähme der Fläche die Tastatur, ohne dass ihn jemand
   sieht. Deshalb ziehen die Behälter mit ins Vollbild-Element und danach
   wieder zurück ans Ende der Seite.

   Eine Ausnahme bleibt: Auf der Leinwand der Projektion haben Kurzmeldungen
   nichts verloren – dort sollen die Lernenden nur die sprachlichen Hilfen
   sehen. Dialoge und die Schnellsuche erscheinen auch dort, denn sie ruft
   die Lehrkraft selbst auf.
   ========================================================================== */
(function (BAO) {
  'use strict';

  var IDS = ['palette-root', 'modal-root', 'toast-root'];
  var nodes = {};

  function node(id) {
    if (!nodes[id]) nodes[id] = document.getElementById(id);
    return nodes[id] || null;
  }

  /** Das Element, in dem eine Ebene gerade liegen muss, damit man sie sieht. */
  function homeFor(id) {
    var full = document.fullscreenElement;
    if (!full || !full.isConnected || full === document.documentElement || full === document.body) return document.body;
    if (id === 'toast-root' && full.classList && full.classList.contains('stage-overlay')) return document.body;
    return full;
  }

  function move(element, target) {
    if (!element || !target || element.parentNode === target) return;
    // Umhängen nimmt einem Feld den Cursor – danach bekommt es ihn zurück.
    var active = document.activeElement;
    var keep = active && active !== document.body && element.contains(active) ? active : null;
    target.appendChild(element);
    if (keep && keep.isConnected && document.activeElement !== keep) {
      try { keep.focus({ preventScroll: true }); } catch (err) { /* lässt sich nicht mehr ansteuern */ }
    }
  }

  /** Hängt jede Ebene dorthin, wo sie gerade zu sehen ist. */
  function sync() {
    IDS.forEach(function (id) { move(node(id), homeFor(id)); });
  }

  /**
   * Holt die Ebenen aus einem Teil der Seite heraus, der gleich abgebaut
   * wird – sonst verschwänden sie mit ihm.
   */
  function release(container) {
    if (!container) return;
    IDS.forEach(function (id) {
      var element = node(id);
      if (element && container.contains(element)) move(element, document.body);
    });
  }

  /** Der Behälter einer Ebene – an der Stelle, an der er jetzt gebraucht wird. */
  function root(id) {
    sync();
    return node(id);
  }

  document.addEventListener('fullscreenchange', sync);

  BAO.layers = { root: root, sync: sync, release: release };
})(window.BAO = window.BAO || {});
