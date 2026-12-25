/* ==========================================================================
   Dialoge
   Ein einziger, schlichter Dialogtyp für Formulare, Rückfragen und
   Entscheidungen. Tastaturbedienung inklusive: Esc schließt, Enter in einem
   einzeiligen Feld bestätigt, Strg + Enter bestätigt von überall, der
   Tabulator bleibt im Dialog.

   Wer in einem Dialog schon etwas eingetragen hat, verliert es nicht durch
   ein versehentliches Esc oder einen Klick daneben: Der Dialog fragt erst
   nach. Ein zweites Esc oder „Verwerfen“ schließt ihn dann wirklich.
   ========================================================================== */
(function (BAO) {
  'use strict';

  var util = BAO.util;
  var h = util.h;
  var openStack = [];

  /* Feldarten, in denen Enter den Dialog bestätigt. */
  var ENTER_TYPES = ['text', 'search', 'number', 'email', 'url', 'tel', 'password'];

  /* Untergeordnete Einblendungen (z. B. die IPA-Tastatur) dürfen die
     Esc-Taste zuerst bekommen – sonst schließt Esc gleich den ganzen Dialog
     und eine halb fertige Eingabe wäre verloren. Der Handler meldet mit
     true zurück, dass er die Taste verbraucht hat. */
  var escapeStack = [];

  function onEscape(handler) {
    escapeStack.push(handler);
    return function () {
      var index = escapeStack.indexOf(handler);
      if (index >= 0) escapeStack.splice(index, 1);
    };
  }

  /** true, wenn eine Einblendung die Esc-Taste verbraucht hat. */
  function consumeEscape() {
    for (var i = escapeStack.length - 1; i >= 0; i--) {
      var handled = false;
      try { handled = escapeStack[i]() === true; }
      catch (err) { console.error('Fehler beim Schließen einer Einblendung:', err); }
      if (handled) return true;
    }
    return false;
  }

  function focusables(node) {
    return util.$$('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', node)
      .filter(function (el) { return el.offsetParent !== null || el === document.activeElement; });
  }

  /* Felder, in denen Tipparbeit steckt. Suchfelder zählen nicht: Was dort
     steht, filtert nur eine Liste und ist mit dem Dialog ohnehin erledigt. */
  var WORK_TYPES = ['text', 'number', 'email', 'url', 'tel', 'password'];

  function holdsTypedWork(node) {
    if (!node || !node.tagName) return false;
    if (node.isContentEditable || node.tagName === 'TEXTAREA') return true;
    if (node.tagName !== 'INPUT') return false;
    return WORK_TYPES.indexOf((node.getAttribute('type') || 'text').toLowerCase()) >= 0;
  }

  /** Ist gerade irgendein Dialog offen? Dann gehört ihm die Tastatur. */
  function isOpen() { return openStack.length > 0; }

  /**
   * open({ title, subtitle, body, actions, width, initialFocus, dismissable, guard })
   * actions: [{ label, value, kind: 'primary'|'danger'|'ghost', shortcut: 'enter' }]
   * Rückgabe: Promise mit dem Wert der gewählten Aktion (null bei Abbruch).
   * Ein Aktions-Handler kann false liefern, um den Dialog offen zu halten.
   * guard: false schaltet die Rückfrage vor dem Verwerfen von Eingaben ab.
   */
  function open(config) {
    config = config || {};
    var previousFocus = document.activeElement;

    return new Promise(function (resolve) {
      var backdrop = h('div.modal-backdrop', { role: 'presentation' });
      var dialog = h('div.modal', {
        role: 'dialog', 'aria-modal': 'true', 'aria-label': config.title || 'Dialog',
        style: config.width ? { '--modal-w': config.width } : null
      });

      var head = h('div.modal__head', {}, h('h2', { text: config.title || '' }));
      if (config.subtitle) head.appendChild(h('p', { text: config.subtitle }));
      dialog.appendChild(head);

      var api = {
        dialog: dialog,
        body: null,
        close: function (value) { finish(value); },
        setBusy: function (busy) {
          util.$$('button', dialog).forEach(function (b) { b.disabled = !!busy; });
        }
      };

      var body = h('div.modal__body');
      api.body = body;
      var content = typeof config.body === 'function' ? config.body(api) : config.body;
      util.append(body, content);
      dialog.appendChild(body);

      var actions = config.actions || [{ label: 'Schließen', value: null, kind: 'primary' }];
      var foot = h('div.modal__foot');
      actions.forEach(function (action) {
        var cls = 'button.btn';
        if (action.kind === 'primary') cls += '.btn--primary';
        if (action.kind === 'danger') cls += '.btn--danger';
        if (action.kind === 'ghost') cls += '.btn--ghost';
        foot.appendChild(h(cls, {
          type: 'button',
          text: action.label,
          dataset: { value: String(action.value) },
          onclick: function () { choose(action); }
        }));
      });
      dialog.appendChild(foot);
      backdrop.appendChild(dialog);

      var closed = false;
      function finish(value) {
        if (closed) return;
        closed = true;
        document.removeEventListener('keydown', onKey, true);
        if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
        var i = openStack.indexOf(api);
        if (i >= 0) openStack.splice(i, 1);
        if (previousFocus && previousFocus.focus) {
          try { previousFocus.focus(); } catch (err) { /* Fokusziel verschwunden */ }
        }
        resolve(value);
      }

      /* --- Eingaben vor dem Verwerfen schützen ------------------------------ */

      var touched = false;        // In einem Feld wurde getippt.
      var guardNode = null;       // die eingeblendete Rückfrage
      var guardFocus = null;      // wohin der Fokus nach „Weiter bearbeiten“ zurückgeht

      function hideGuard(refocus) {
        if (!guardNode) return;
        if (guardNode.parentNode) guardNode.parentNode.removeChild(guardNode);
        guardNode = null;
        if (refocus && guardFocus && guardFocus.isConnected && guardFocus.focus) {
          try { guardFocus.focus(); } catch (err) { /* Fokusziel verschwunden */ }
        }
        guardFocus = null;
      }

      function showGuard() {
        if (guardNode) return;
        guardFocus = dialog.contains(document.activeElement) ? document.activeElement : null;
        guardNode = h('div.modal__guard', { role: 'alert' },
          h('span.modal__guard-text', {},
            h('strong', { text: 'Eingaben verwerfen? ' }),
            'Noch einmal Esc schließt den Dialog, ohne zu speichern.'),
          h('button.btn.btn--sm', {
            type: 'button', text: 'Weiter bearbeiten', dataset: { guard: 'keep' },
            onclick: function () { hideGuard(true); }
          }),
          h('button.btn.btn--sm.btn--danger', {
            type: 'button', text: 'Verwerfen', dataset: { guard: 'discard' },
            onclick: function () { finish(null); }
          })
        );
        dialog.insertBefore(guardNode, foot);
      }

      /** Esc oder ein Klick neben den Dialog. Mit Eingaben wird erst nachgefragt. */
      function dismiss(byKeyboard) {
        if (config.dismissable === false) return;
        if (!touched || config.guard === false) { finish(null); return; }
        // Das zweite Esc meint es ernst. Ein zweiter Klick daneben nicht:
        // Ein Doppelklick ist schneller passiert als gedacht.
        if (guardNode && byKeyboard) { finish(null); return; }
        showGuard();
      }

      body.addEventListener('input', function (event) {
        if (holdsTypedWork(event.target)) touched = true;
        // Wer weiterschreibt, hat sich entschieden.
        hideGuard(false);
      });

      function choose(action) {
        if (action.onSelect) {
          var outcome = action.onSelect(api);
          if (outcome === false) return;
          if (outcome && typeof outcome.then === 'function') {
            outcome.then(function (value) { if (value !== false) finish(value === undefined ? action.value : value); });
            return;
          }
          if (outcome !== undefined && outcome !== true) { finish(outcome); return; }
        }
        finish(action.value === undefined ? null : action.value);
      }

      function onKey(event) {
        if (openStack[openStack.length - 1] !== api) return;
        if (event.key === 'Escape') {
          // Nicht an die Projektionssteuerung durchreichen.
          event.preventDefault();
          event.stopPropagation();
          if (consumeEscape()) return;
          dismiss(true);
          return;
        }
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          var primary = actions.filter(function (a) { return a.kind === 'primary'; })[0];
          if (primary) { event.preventDefault(); event.stopPropagation(); choose(primary); }
          return;
        }
        if (event.key === 'Tab') {
          var list = focusables(dialog);
          if (!list.length) return;
          var first = list[0];
          var last = list[list.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }
      }

      // Enter in einem einzeiligen Feld bestätigt den Dialog – wie in jedem
      // Formular. Bewusst erst in der Aufstiegsphase: Ein Feld, das Enter
      // selbst braucht (Schlagwörter), hat das Ereignis dann schon verbraucht.
      // Mehrzeilige Felder, Auswahllisten und Knöpfe bleiben außen vor.
      dialog.addEventListener('keydown', function (event) {
        if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing) return;
        if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
        if (openStack[openStack.length - 1] !== api) return;
        var target = event.target;
        if (!target || target.tagName !== 'INPUT') return;
        var type = (target.getAttribute('type') || 'text').toLowerCase();
        if (ENTER_TYPES.indexOf(type) < 0) return;
        if (target.getAttribute('list')) return;      // Vorschlagsliste: Enter wählt dort aus
        var primary = actions.filter(function (a) { return a.kind === 'primary'; })[0];
        if (!primary) return;
        event.preventDefault();
        choose(primary);
      });

      backdrop.addEventListener('mousedown', function (event) {
        if (event.target === backdrop) dismiss(false);
      });

      openStack.push(api);
      // Beschriftungen, die noch frei stehen, mit ihren Feldern verknüpfen.
      if (BAO.ui && BAO.ui.linkLabels) BAO.ui.linkLabels(dialog);
      BAO.layers.root('modal-root').appendChild(backdrop);
      document.addEventListener('keydown', onKey, true);

      // Der Fokus folgt mit dem nächsten Bild, der Inhalt des ersten Felds wird dabei markiert.
      // Auf einem langsamen Gerät kommt dieses Bild spät. Wer dann schon im Dialog arbeitet,
      // behält Fokus und Eingabe: Sonst wäre das eben Getippte markiert, und der nächste
      // Tastendruck ersetzte es.
      window.requestAnimationFrame(function () {
        if (closed || touched || dialog.contains(document.activeElement)) return;
        var target = config.initialFocus ? util.$(config.initialFocus, dialog) : focusables(body)[0] || focusables(dialog)[0];
        if (target && target.focus) target.focus();
        if (target && target.select && target.tagName === 'INPUT') target.select();
      });
    });
  }

  function confirm(config) {
    return open({
      title: config.title || 'Wirklich fortfahren?',
      subtitle: config.subtitle,
      width: config.width || '460px',
      body: h('div.stack', {},
        config.text ? h('p', { text: config.text }) : null,
        config.detail ? h('div.note' + (config.danger ? '.note--danger' : ''), { text: config.detail }) : null
      ),
      actions: [
        { label: config.cancelLabel || 'Abbrechen', value: false, kind: 'ghost' },
        { label: config.confirmLabel || 'Fortfahren', value: true, kind: config.danger ? 'danger' : 'primary' }
      ]
    }).then(function (value) { return value === true; });
  }

  function prompt(config) {
    var input = h('input', {
      type: 'text', value: config.value || '', placeholder: config.placeholder || ''
    });
    return open({
      title: config.title || 'Eingabe',
      subtitle: config.subtitle,
      width: '460px',
      // Ein einzelnes kurzes Feld ist schneller neu getippt als bestätigt.
      guard: false,
      body: h('div.field', {}, config.label ? h('label', { text: config.label }) : null, input),
      actions: [
        { label: 'Abbrechen', value: null, kind: 'ghost' },
        {
          label: config.confirmLabel || 'Übernehmen', kind: 'primary',
          onSelect: function () {
            var value = input.value.trim();
            if (!value && config.required !== false) { input.focus(); return false; }
            return value;
          }
        }
      ]
    });
  }

  BAO.modal = {
    open: open, confirm: confirm, prompt: prompt, isOpen: isOpen,
    onEscape: onEscape, consumeEscape: consumeEscape
  };
})(window.BAO = window.BAO || {});
