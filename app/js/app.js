/* ==========================================================================
   Anwendungsrahmen
   Navigation, Arbeitskontext (Fach + Lerngruppe), Schnellsuche, Live-Hilfe,
   Tastenkürzel und das Zeichnen der jeweils aktiven Ansicht.
   ========================================================================== */
(function (BAO) {
  'use strict';

  var util = BAO.util;
  var h = util.h;
  var ui = BAO.ui;
  var select = BAO.select;

  /* Der einfache Modus zeigt nur, was für die Grundform gebraucht wird:
     Tafeln, Elemente, Lerngruppen, Daten. Erreichbar bleibt alles – die
     Adressen ändern sich nicht, nur die Navigationsleiste wird kürzer. */
  var ROUTES = [
    { path: 'start',        view: 'dashboard',   label: 'Start',        icon: 'home',       key: '1' },
    { path: 'tafeln',       view: 'boards',      label: 'Tafeln',       icon: 'beamer',     key: '2', simple: true },
    { path: 'whiteboards',  view: 'whiteboards', label: 'Whiteboards',  icon: 'whiteboard', key: '3', simple: true },
    { path: 'wortschatz',   view: 'vocab',       label: 'Wortschatz',   icon: 'list',       key: '4',
      simple: true, simpleLabel: 'Elemente' },
    { path: 'satzanfaenge', view: 'starters',    label: 'Satzanfänge',  icon: 'quote',      key: '5' },
    { path: 'wortbanken',   view: 'banks',       label: 'Wortbanken',   icon: 'grid',       key: '6' },
    { path: 'projektion',   view: 'present',     label: 'Projektion',   icon: 'play',       key: '7' },
    { path: 'tafel',        view: 'board',       label: 'Tafel',        icon: 'beamer',     hidden: true },
    { path: 'whiteboard',   view: 'whiteboard',  label: 'Whiteboard',   icon: 'whiteboard', hidden: true },
    { path: 'wortbank',     view: 'bankEditor',  label: 'Wortbank',     icon: 'grid',       hidden: true },
    { path: 'verwaltung',   view: 'manage',      label: 'Lerngruppen',  icon: 'school',     key: '8', simple: true },
    { path: 'daten',        view: 'data',        label: 'Daten',        icon: 'data',       key: '9', simple: true }
  ];

  /* Änderungen, die nur die Leinwand betreffen. Ein vollständiger Neuaufbau
     der Lehreransicht wäre hier störend – beim Ziehen sogar sichtbar.
     'always': Die Fläche zeichnet sich selbst, auch nach Rückgängig. */
  var QUIET_LABELS = {
    'Wortbank geöffnet': true, 'Tafel geöffnet': true,
    'Element verschoben': true, 'Elementgröße geändert': true,
    'Whiteboard geöffnet': 'always', 'Whiteboard-Ansicht': 'always', 'Werkzeug gewählt': 'always',
    'Strich gezeichnet': 'always', 'Striche geändert': 'always', 'Radiert': 'always',
    'Strich gelöscht': 'always', 'Striche gelöscht': 'always', 'Strichfarbe geändert': 'always',
    'Striche verschoben': 'always', 'Whiteboard geleert': 'always'
  };

  function isQuiet(meta) {
    // Der Vermerk „gesichert“ ändert nur Fußzeile und Datenansicht. Er fällt
    // auch von selbst an, während jemand schreibt oder tippt – die Ansicht
    // darunter darf er nicht neu aufbauen.
    if (meta.label === 'Sicherung erstellt' && meta.reason === 'commit') return current.path !== 'daten';
    var quiet = QUIET_LABELS[meta.label];
    if (!quiet) return false;
    if (meta.reason === 'commit') return true;
    return quiet === 'always' && (meta.reason === 'undo' || meta.reason === 'redo') && current.path === 'whiteboard';
  }

  var current = { path: 'start', params: [] };
  var renderScheduled = false;
  var viewScrollTop = {};
  var mountedView = null;     // die zuletzt gezeichnete Ansicht (für ihren Abbau)

  /* --- Routen --------------------------------------------------------------- */

  /** Läuft die Oberfläche in der einfachen Grundform? */
  function isSimple() {
    var state = BAO.store.getState();
    return !!(state && state.settings && state.settings.simpleMode);
  }

  function homePath() { return isSimple() ? 'tafeln' : 'start'; }

  /** Beschriftung einer Route – in der Grundform teils schlichter. */
  function routeLabel(route) {
    return (isSimple() && route.simpleLabel) ? route.simpleLabel : route.label;
  }

  /* Eine verstümmelte Adresse („#/wortbank/100%“) darf den Start nicht
     aufhalten: Was sich nicht entschlüsseln lässt, bleibt stehen, wie es ist –
     und führt, weil es zu nichts passt, zur Startseite. */
  function decodePart(part) {
    try { return decodeURIComponent(part); } catch (err) { return part; }
  }

  function parseHash() {
    var hash = String(window.location.hash || '').replace(/^#\/?/, '');
    var parts = hash.split('/').filter(Boolean).map(decodePart);
    var path = parts[0] || homePath();
    var route = ROUTES.filter(function (r) { return r.path === path; })[0];
    if (!route) route = ROUTES.filter(function (r) { return r.path === homePath(); })[0] || ROUTES[0];
    return { path: route.path, route: route, params: parts.slice(1) };
  }

  function go(path) {
    var target = '#/' + String(path).replace(/^#?\/?/, '');
    if (window.location.hash === target) { renderView(); return; }
    window.location.hash = target;
  }

  function currentRoute() { return current; }

  /* --- Arbeitskontext -------------------------------------------------------- */

  function setContext(subjectId, groupId) {
    BAO.store.commit('Arbeitskontext gewechselt', function (draft) {
      if (subjectId) draft.ui.subjectId = subjectId;
      if (groupId !== undefined) draft.ui.groupId = groupId;
      if (groupId) {
        draft.ui.recentGroups = [groupId].concat((draft.ui.recentGroups || [])
          .filter(function (id) { return id !== groupId; })).slice(0, 8);
      }
    }, { undoable: false });
  }

  function renderContextSwitcher() {
    var state = BAO.store.getState();
    var ctx = select.context(state);
    var host = document.getElementById('context-switcher');
    util.clear(host);

    if (!ctx.subject) {
      host.appendChild(h('button.btn.btn--primary.btn--sm', {
        type: 'button', text: 'Erstes Fach anlegen',
        onclick: function () { go('verwaltung'); }
      }));
      return;
    }

    var subjectSelect = h('select', { 'aria-label': 'Fach wählen' });
    ctx.subjects.forEach(function (subject) {
      subjectSelect.appendChild(h('option', {
        value: subject.id, text: subject.name,
        selected: subject.id === ctx.subject.id ? true : null
      }));
    });
    subjectSelect.addEventListener('change', function () {
      var groups = select.groupsOfSubject(BAO.store.getState(), subjectSelect.value);
      setContext(subjectSelect.value, groups.length ? groups[0].id : '');
    });

    host.appendChild(h('div.ctx-select', { style: ui.subjectVars(ctx.subject) },
      h('span.ctx-flag', { text: ctx.subject.short || ctx.subject.name.slice(0, 2).toUpperCase() }),
      h('span.ctx-select__label', { text: 'Fach' }),
      subjectSelect
    ));

    var groupSelect = h('select', { 'aria-label': 'Lerngruppe wählen' });
    if (!ctx.groups.length) {
      groupSelect.appendChild(h('option', { value: '', text: 'keine Lerngruppe' }));
    }
    function groupOption(group) {
      return h('option', {
        value: group.id,
        text: group.name + ' · Jg. ' + group.grade + (group.favorite ? ' ★' : ''),
        selected: ctx.group && group.id === ctx.group.id ? true : null
      });
    }
    // Der Wechsel zwischen zwei Stunden ist oft ein Wechsel des Fachs: Die
    // Lerngruppen der anderen Fächer stehen deshalb in derselben Auswahl,
    // und ein Griff stellt Fach und Lerngruppe zugleich um.
    var elsewhere = ctx.subjects.filter(function (subject) { return subject.id !== ctx.subject.id; })
      .map(function (subject) { return { subject: subject, groups: select.groupsOfSubject(state, subject.id) }; })
      .filter(function (entry) { return entry.groups.length; });
    if (!elsewhere.length) {
      ctx.groups.forEach(function (group) { groupSelect.appendChild(groupOption(group)); });
    } else {
      if (ctx.groups.length) {
        var own = h('optgroup', { label: ctx.subject.name });
        ctx.groups.forEach(function (group) { own.appendChild(groupOption(group)); });
        groupSelect.appendChild(own);
      }
      elsewhere.forEach(function (entry) {
        var other = h('optgroup', { label: entry.subject.name });
        entry.groups.forEach(function (group) { other.appendChild(groupOption(group)); });
        groupSelect.appendChild(other);
      });
    }
    groupSelect.addEventListener('change', function () {
      var chosen = select.group(BAO.store.getState(), groupSelect.value);
      setContext(chosen ? chosen.subjectId : ctx.subject.id, groupSelect.value);
    });

    host.appendChild(h('div.ctx-select', {},
      h('span.ctx-select__label', { text: 'Lerngruppe' }),
      groupSelect
    ));

    if (ctx.unit) {
      host.appendChild(h('span.chip.chip--outline', {
        title: 'Laufende Unterrichtsreihe', text: ctx.unit.title
      }));
    }
  }

  /* --- Navigationsleiste ----------------------------------------------------- */

  function renderRail() {
    var state = BAO.store.getState();
    var ctx = select.context(state);
    var rail = document.getElementById('rail');
    util.clear(rail);

    var counts = {
      vocab: ctx.group ? select.lexemesOfGroup(state, ctx.group.id).length : 0,
      starters: ctx.group ? select.startersOfGroup(state, ctx.group.id, ctx.subject ? ctx.subject.id : '').length : 0,
      banks: ctx.group ? select.banksOfGroup(state, ctx.group.id).length : 0,
      boards: ctx.group ? select.boardsOfGroup(state, ctx.group.id).length : 0,
      whiteboards: ctx.group ? select.whiteboardsOfGroup(state, ctx.group.id).length : 0
    };

    // Welche Ansicht ist im Untermenü einer anderen zu Hause?
    var PARENT = { wortbank: 'wortbanken', tafel: 'tafeln', whiteboard: 'whiteboards' };
    var simple = isSimple();

    ROUTES.filter(function (route) {
      return !route.hidden && (!simple || route.simple);
    }).forEach(function (route) {
      if (route.path === 'wortschatz') rail.appendChild(h('div.rail__title', { text: 'Bestand' }));
      if (route.path === 'verwaltung') rail.appendChild(h('div.rail__sep'));
      var count = route.view === 'vocab' ? counts.vocab
        : route.view === 'starters' ? counts.starters
        : route.view === 'banks' ? counts.banks
        : route.view === 'boards' ? counts.boards
        : route.view === 'whiteboards' ? counts.whiteboards : null;

      var label = routeLabel(route);
      var item = h('button.rail__item', {
        type: 'button',
        'aria-current': current.path === route.path || PARENT[current.path] === route.path ? 'page' : null,
        title: label + (route.key ? '  (Alt + ' + route.key + ')' : ''),
        onclick: function () { go(route.path); }
      },
        h('span.rail__icon', {}, ui.icon(route.icon, 18)),
        h('span.rail__label', { text: label }),
        count !== null ? h('span.rail__count', { text: String(count) }) : null
      );
      rail.appendChild(item);
    });

    rail.appendChild(h('div.spacer'));
    rail.appendChild(h('button.rail__item.rail__item--toggle', {
      type: 'button',
      title: 'Navigationsleiste schmal/breit',
      onclick: function () {
        var shell = document.getElementById('shell');
        var collapsed = shell.dataset.rail === 'collapsed';
        shell.dataset.rail = collapsed ? '' : 'collapsed';
        BAO.store.commit('Navigationsbreite', function (draft) {
          draft.settings.railCollapsed = !collapsed;
        }, { undoable: false });
      }
    },
      h('span.rail__icon', { text: '⇤' }),
      h('span.rail__label', { text: 'Schmaler' })
    ));
  }

  /* --- Ansicht --------------------------------------------------------------- */

  /* Eine Ansicht wird nach jeder Änderung vollständig neu aufgebaut. Wer
     gerade in einem Textfeld schreibt, darf davon nichts merken: Fokus und
     Cursor ziehen in das entsprechende Feld der neuen Ansicht um. Erkannt
     wird es an Art, Beschriftung und Platzhalter – und an seiner Stelle
     unter gleichartigen Feldern.
     Bewusst nur Textfelder: Ein Kontrollkästchen oder eine Auswahlliste, die
     den Fokus behielte, würde die Tastenkürzel der Projektion und des
     Whiteboards verschlucken. */
  var TEXT_TYPES = ['text', 'search', 'number', 'email', 'url', 'tel', 'password'];

  function isTextField(node) {
    if (!node || !node.tagName) return false;
    if (node.tagName === 'TEXTAREA') return true;
    if (node.tagName !== 'INPUT') return false;
    return TEXT_TYPES.indexOf((node.getAttribute('type') || 'text').toLowerCase()) >= 0;
  }

  function fieldSignature(node) {
    return [node.tagName, node.getAttribute('type') || '', node.getAttribute('aria-label') || '',
      node.getAttribute('placeholder') || '', node.getAttribute('name') || ''].join('|');
  }

  function fieldsLike(host, signature) {
    return util.$$('input, textarea', host).filter(function (node) {
      return fieldSignature(node) === signature;
    });
  }

  function captureFocus(host) {
    var node = document.activeElement;
    if (!host || !node || !host.contains(node) || !isTextField(node)) return null;
    var signature = fieldSignature(node);
    var memo = { signature: signature, index: fieldsLike(host, signature).indexOf(node), start: null, end: null };
    try {
      memo.start = node.selectionStart;
      memo.end = node.selectionEnd;
      memo.direction = node.selectionDirection;
    } catch (err) { /* Feldart ohne Textauswahl (Zahl) */ }
    return memo;
  }

  function restoreFocus(host, memo) {
    if (!memo || memo.index < 0) return;
    // Hat die neue Ansicht selbst schon ein Feld ausgewählt, hat das Vorrang.
    var active = document.activeElement;
    if (active && active !== document.body && active !== host && host.contains(active)) return;
    var node = fieldsLike(host, memo.signature)[memo.index];
    if (!node || node.disabled) return;
    try { node.focus({ preventScroll: true }); } catch (err) { node.focus(); }
    if (typeof memo.start === 'number' && typeof memo.end === 'number') {
      var length = node.value.length;
      try {
        node.setSelectionRange(Math.min(memo.start, length), Math.min(memo.end, length), memo.direction || 'none');
      } catch (err) { /* Feldart ohne Textauswahl */ }
    }
  }

  function renderView() {
    var host = document.getElementById('view');
    var state = BAO.store.getState();
    var route = current.route || ROUTES[0];
    var view = BAO.views[route.view];

    // Scrollposition je Ansicht merken – hilft beim Hin- und Herspringen.
    var main = document.querySelector('.main');
    if (main) viewScrollTop[current.lastPath || ''] = main.scrollTop;

    // Nur beim Neuaufbau derselben Ansicht – nach einem Wechsel wäre ein
    // gleich beschriftetes Feld ein anderes.
    var focusMemo = current.lastPath === current.path ? captureFocus(host) : null;

    // Eine Ansicht mit eigener Fläche (Whiteboard) räumt auf, wenn eine andere folgt.
    if (mountedView && mountedView !== view && mountedView.unmount) {
      try { mountedView.unmount(); } catch (err) { console.error('Fehler beim Abbau der Ansicht:', err); }
    }
    mountedView = view || null;

    // Liegen Meldungen und Dialoge gerade im Vollbild einer Fläche, die jetzt
    // abgebaut wird, kommen sie vorher heraus (siehe ui/layers.js).
    BAO.layers.release(host);
    util.clear(host);
    if (!view) {
      host.appendChild(h('div.view', {}, ui.emptyState({
        title: 'Ansicht nicht gefunden',
        text: 'Diese Adresse gibt es nicht. Zurück zum Start.',
        actionLabel: 'Zum Start', onAction: function () { go('start'); }
      })));
      return;
    }

    var ctx = select.context(state);
    try {
      view.render(host, { state: state, ctx: ctx, params: current.params, app: BAO.app });
    } catch (err) {
      console.error('Fehler beim Zeichnen der Ansicht:', err);
      util.clear(host);
      host.appendChild(h('div.view', {}, ui.emptyState({
        title: 'Diese Ansicht konnte nicht dargestellt werden',
        text: String(err && err.message ? err.message : err),
        actionLabel: 'Zum Start', onAction: function () { go('start'); }
      })));
    }

    renderRail();
    renderContextSwitcher();
    renderModeButton();
    renderBackupState();
    current.lastPath = current.path;
    if (main) main.scrollTop = viewScrollTop[current.path] || 0;
    ui.linkLabels(host);
    BAO.layers.sync();
    restoreFocus(host, focusMemo);
  }

  function scheduleRender() {
    if (renderScheduled) return;
    renderScheduled = true;
    window.requestAnimationFrame(function () {
      renderScheduled = false;
      renderView();
    });
  }

  /* --- Schnellsuche ---------------------------------------------------------- */

  var paletteNode = null;

  function closeSearch() {
    if (!paletteNode) return;
    if (paletteNode.parentNode) paletteNode.parentNode.removeChild(paletteNode);
    paletteNode = null;
  }

  function openSearch(initialQuery) {
    if (paletteNode) { util.$('input', paletteNode).focus(); return; }
    var input = h('input.palette__input', {
      type: 'search', placeholder: 'Wort, Satzanfang, Wortbank oder Lerngruppe suchen …',
      'aria-label': 'Schnellsuche', value: initialQuery || ''
    });
    var list = h('div.palette__list');
    var backdrop = h('div.palette-backdrop', {},
      h('div.palette', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Schnellsuche' }, input, list,
        h('div.palette__hint', {},
          h('span', {}, h('kbd', { text: '↑ ↓' }), ' Auswahl'),
          h('span', {}, h('kbd', { text: 'Enter' }), ' Öffnen'),
          h('span', {}, h('kbd', { text: 'Esc' }), ' Schließen')
        )
      )
    );

    var results = [];
    var activeIndex = 0;

    var TYPE_LABEL = { group: 'Lerngruppe', bank: 'Wortbank', board: 'Tafel', whiteboard: 'Whiteboard',
      unit: 'Unterrichtsreihe', lexeme: 'Wortschatz', starter: 'Satzanfang' };

    function draw(query) {
      util.clear(list);
      list.appendChild(h('div.palette__group', {
        text: query ? results.length + ' ' + util.plural(results.length, 'Treffer', 'Treffer') : 'Zuletzt verwendet'
      }));
      if (!results.length) {
        util.clear(list);
        list.appendChild(h('div.palette__group', { text: query ? 'Kein Treffer' : 'Noch nichts geöffnet' }));
        return;
      }
      results.forEach(function (result, index) {
        list.appendChild(h('button.palette__item', {
          type: 'button',
          dataset: { active: index === activeIndex ? 'true' : 'false' },
          onclick: function () { activate(result); }
        },
          h('span.chip.chip--outline', { text: TYPE_LABEL[result.type] || result.type }),
          h('span.palette__main', {},
            h('span.palette__title', { text: result.title }),
            h('span.palette__meta', { text: result.meta || '' })
          )
        ));
      });
    }

    function refresh() {
      var query = input.value.trim();
      var currentState = BAO.store.getState();
      results = query
        ? BAO.search.global(currentState, query, { limit: 30 })
        : BAO.stock.recentWork(currentState, 8, { banks: !isSimple() }).map(function (entry) {
          var subject = select.subject(currentState, entry.item.subjectId);
          return {
            type: entry.type, id: entry.id, title: entry.item.title,
            groupId: entry.item.groupId, subjectId: entry.item.subjectId,
            meta: [subject ? subject.name : '', entry.group.name,
              (entry.used ? 'zuletzt ' : 'bearbeitet ') + util.relativeDate(entry.at)].filter(Boolean).join(' · ')
          };
        });
      activeIndex = 0;
      draw(query);
    }

    function activate(result) {
      closeSearch();
      if (!result) return;
      if (result.subjectId) setContext(result.subjectId, result.groupId || undefined);
      if (result.type === 'bank') { go('wortbank/' + result.id); return; }
      if (result.type === 'board') { go('tafel/' + result.id); return; }
      if (result.type === 'whiteboard') { go('whiteboard/' + result.id); return; }
      if (result.type === 'group') { go('wortschatz'); return; }
      if (result.type === 'unit') { go('verwaltung'); return; }
      if (result.type === 'lexeme') { go('wortschatz/' + result.id); return; }
      if (result.type === 'starter') { go('satzanfaenge/' + result.id); return; }
    }

    input.addEventListener('input', refresh);
    input.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowDown') { event.preventDefault(); activeIndex = Math.min(activeIndex + 1, results.length - 1); draw(input.value.trim()); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); activeIndex = Math.max(activeIndex - 1, 0); draw(input.value.trim()); }
      else if (event.key === 'Enter') { event.preventDefault(); activate(results[activeIndex]); }
      else if (event.key === 'Escape') { event.preventDefault(); closeSearch(); }
    });
    backdrop.addEventListener('mousedown', function (event) { if (event.target === backdrop) closeSearch(); });

    paletteNode = backdrop;
    BAO.layers.root('palette-root').appendChild(backdrop);
    refresh();
    input.focus();
  }

  /* --- Live-Hilfe ------------------------------------------------------------ */

  /**
   * Läuft gerade eine Tafel, gehört die schnelle Hilfe dorthin: Sie erscheint
   * als Element auf der Fläche, statt die Tafel auf dem Beamer zu ersetzen.
   */
  function openBoardHelp(board) {
    var textField = ui.textField({ label: 'Text', placeholder: 'z. B. Je me suis bien débrouillé(e).', full: true });
    var translationField = ui.textField({ label: 'Deutsch (optional)', placeholder: 'z. B. Ich bin gut zurechtgekommen.' });

    return BAO.modal.open({
      title: 'Schnell etwas auf die Tafel',
      subtitle: 'Erscheint sofort als Element auf „' + board.title + '“ und bleibt im Bestand der Lerngruppe.',
      width: '520px',
      body: h('div.stack', {}, textField, translationField),
      initialFocus: 'input',
      actions: [
        { label: 'Abbrechen', value: null, kind: 'ghost' },
        {
          label: 'Auf die Tafel', kind: 'primary',
          onSelect: function () {
            var text = textField.input.value.trim();
            var translation = translationField.input.value.trim();
            if (!text) { textField.input.focus(); return false; }
            var created = BAO.board.add(text);
            if (!created) { BAO.toast.error('Das Element ließ sich nicht anlegen.'); return false; }
            if (translation && !created.reused) {
              BAO.store.commit('Deutsch ergänzt', function (draft) {
                var target = select.board(draft, board.id);
                var item = target ? target.items.filter(function (i) { return i.id === created[0]; })[0] : null;
                var lexeme = item && item.kind === 'lex' ? select.lexeme(draft, item.refId) : null;
                if (!lexeme) return false;
                lexeme.translation = translation;
              });
            }
            BAO.toast.show(created.reused ? '„' + text + '“ kam aus dem Bestand auf die Tafel.' : '„' + text + '“ steht auf der Tafel.',
              current.path === 'tafel' ? { timeout: 2600 } : {
                actionLabel: 'Zur Tafel', onAction: function () { go('tafel/' + board.id); }
              });
            return true;
          }
        }
      ]
    });
  }

  function openLiveHelp() {
    var state = BAO.store.getState();
    var ctx = select.context(state);
    var session = BAO.session.getState();

    var liveBoard = !session.active && BAO.board.isActive() ? BAO.board.getBoard() : null;
    if (liveBoard) return openBoardHelp(liveBoard);

    var typeSelect = ui.selectField({
      label: 'Art', value: 'word',
      options: [{ value: 'word', label: 'Ausdruck / Wort' }, { value: 'starter', label: 'Satzanfang' }]
    });
    var textField = ui.textField({ label: 'Text', placeholder: 'z. B. Je me suis bien débrouillé(e).', full: true });
    var translationField = ui.textField({ label: 'Deutsch (optional)', placeholder: 'z. B. Ich bin gut zurechtgekommen.' });

    return BAO.modal.open({
      title: 'Live-Hilfe einblenden',
      subtitle: 'Sofort projizieren – später entscheiden, ob der Eintrag dauerhaft gespeichert wird.',
      width: '520px',
      body: h('div.stack', {},
        textField, h('div.grid2', {}, typeSelect, translationField),
        h('div.note', { text: 'Die Automatik pausiert automatisch, sobald eine Live-Hilfe erscheint.' })
      ),
      initialFocus: 'input',
      actions: [
        { label: 'Abbrechen', value: null, kind: 'ghost' },
        {
          label: 'Einblenden', kind: 'primary',
          onSelect: function () {
            var text = textField.input.value.trim();
            if (!text) { textField.input.focus(); return false; }
            if (!session.active) {
              BAO.session.start('', {});
              ensureOutput();
            }
            BAO.session.addLive({
              type: util.$('select', typeSelect).value,
              text: text,
              translation: translationField.input.value.trim()
            });
            if (current.path !== 'projektion') go('projektion');
            BAO.toast.show('Live-Hilfe wird projiziert.', {
              actionLabel: 'Dauerhaft speichern',
              onAction: function () { go('projektion'); }
            });
            return true;
          }
        }
      ]
    });
  }

  /** Stellt sicher, dass mindestens eine Ausgabefläche sichtbar ist. */
  function ensureOutput() {
    if (BAO.output.isWindowOpen() || BAO.output.isOverlayOpen()) return true;
    var result = BAO.output.openWindow();
    if (result.ok) return true;
    BAO.output.openOverlay();
    return true;
  }

  /** Der kürzeste Weg vom Bestand zur Projektion. */
  function projectBank(bankId, options) {
    options = options || {};
    BAO.session.start(bankId, options);
    if (options.openOutput !== false) ensureOutput();
    go('projektion');
  }

  /** Dasselbe für eine Tafel. */
  function projectBoard(boardId, options) {
    options = options || {};
    var board = select.board(BAO.store.getState(), boardId);
    if (!board) return;
    // Eine Tafel bringt ihre Lerngruppe mit.
    setContext(board.subjectId, board.groupId);
    if (!BAO.board.start(boardId)) return;
    if (options.openOutput !== false) ensureOutput();
    go('tafel/' + boardId);
  }

  /* --- Tastenkürzel ----------------------------------------------------------- */

  function isTyping(event) {
    var target = event.target;
    if (!target) return false;
    var tag = (target.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
  }

  /* Strg + Z in einem Textfeld meint den Tippfehler, nicht den Bestand. Der
     Browser nimmt dort seine eigene Tipparbeit zurück – aber nur, solange es
     welche gibt: in dem Feld, in dem zuletzt getippt wurde, und nur, wenn
     noch etwas darin steht. Ein leeres Feld (etwa nach „Auf die Tafel“)
     gibt Strg + Z an den Bestand weiter. */
  var typedField = null;

  function trackTyping() {
    document.addEventListener('input', function (event) { typedField = event.target; }, true);
    document.addEventListener('focusout', function (event) {
      if (event.target === typedField) typedField = null;
    }, true);
  }

  function isTextEntry(node) {
    return !!node && (isTextField(node) || node.isContentEditable === true);
  }

  function hasTypedWork(node) {
    if (!isTextEntry(node) || node !== typedField) return false;
    return node.isContentEditable ? node.textContent !== '' : node.value !== '';
  }

  function bindShortcuts() {
    trackTyping();
    document.addEventListener('keydown', function (event) {
      var mod = event.ctrlKey || event.metaKey;
      var key = String(event.key || '').toLowerCase();
      var wantsUndo = mod && key === 'z' && !event.shiftKey;
      var wantsRedo = mod && ((key === 'z' && event.shiftKey) || key === 'y');
      var wantsView = event.altKey && !mod && /^[1-9]$/.test(event.key);

      if (mod && !event.shiftKey && !event.altKey && key === 's') {
        // Strg + S speichert – hier heißt das: die Sicherungsdatei erstellen.
        // (Der Browser würde sonst anbieten, die Seite selbst zu speichern.)
        event.preventDefault();
        if (!BAO.modal.isOpen()) backupNow();
        return;
      }

      // Solange ein Dialog offen ist, gehört die Tastatur dem Dialog. Was
      // hier sonst gilt, würde hinter ihm wirken: die Ansicht wechseln, die
      // Suche darüberlegen oder den Bestand zurückdrehen, während vorn
      // jemand einen Tippfehler korrigieren will.
      if (BAO.modal.isOpen()) {
        if (wantsUndo || wantsRedo) {
          // Im Textfeld macht der Browser die Tipparbeit rückgängig.
          if (!isTextEntry(event.target)) event.preventDefault();
        } else if (wantsView || (mod && (key === 'k' || key === 'l' || key === 'b'))) {
          event.preventDefault();
        }
        return;
      }

      if (mod && key === 'k') { event.preventDefault(); openSearch(); return; }
      if (mod && key === 'l') { event.preventDefault(); openLiveHelp(); return; }
      if (wantsUndo) {
        if (hasTypedWork(event.target)) return;
        event.preventDefault();
        var label = BAO.store.undo();
        BAO.toast.show(label ? 'Rückgängig: ' + label : 'Nichts zum Rückgängigmachen.', { timeout: 2600 });
        return;
      }
      if (wantsRedo) {
        if (hasTypedWork(event.target)) return;
        event.preventDefault();
        var redone = BAO.store.redo();
        BAO.toast.show(redone ? 'Wiederhergestellt: ' + redone : 'Nichts zum Wiederherstellen.', { timeout: 2600 });
        return;
      }
      if (mod && key === 'b') {
        event.preventDefault();
        // Das Whiteboard hat sein eigenes Vollbild: Lässt der Browser kein zweites
        // Fenster zu, meldet es das, statt die leere Bühne über die Fläche zu legen.
        if (current.path === 'whiteboard') BAO.views.whiteboard.toggleBeamer();
        else if (BAO.output.isWindowOpen()) BAO.output.closeWindow();
        else ensureOutput();
        return;
      }
      if (wantsView) {
        var route = ROUTES.filter(function (r) { return r.key === event.key; })[0];
        if (route) { event.preventDefault(); go(route.path); }
        return;
      }
      if (event.key === 'Escape') {
        if (BAO.modal.consumeEscape()) { event.preventDefault(); return; }
        if (BAO.output.isOverlayOpen()) { BAO.output.closeOverlay(); return; }
      }
      if (isTyping(event)) return;
      if (event.key === '/' && !mod) { event.preventDefault(); openSearch(); }
    });
  }

  /** Der Knopf „Ansicht“ sagt, welcher Umfang gerade gilt. */
  function renderModeButton() {
    var button = document.querySelector('[data-action="toggle-simple"]');
    if (!button) return;
    var simple = isSimple();
    var label = button.querySelector('.btn__label');
    if (label) label.textContent = simple ? 'Ansicht: einfach' : 'Ansicht: vollständig';
    button.dataset.mode = simple ? 'simple' : 'full';
    button.title = simple
      ? 'Einfache Grundform. Klick: vollständige Ansicht mit Satzanfängen, Wortbanken und Projektion'
      : 'Vollständige Ansicht. Klick: einfache Grundform mit Tafeln, Whiteboards, Elementen';
    button.setAttribute('aria-label', 'Ansicht: ' + (simple ? 'einfache Grundform' : 'vollständig') + ' – umschalten');
  }

  /* --- Sicherungsdatei ---------------------------------------------------------- */

  /**
   * Strg + S, der Klick in der Fußzeile, „Jetzt sichern“ in der Erinnerung:
   * Ist ein Ordner für die Sicherung gewählt, wird dorthin geschrieben – und
   * eine fehlende Freigabe gleich mit zurückgeholt, denn Klick und Tastendruck
   * sind der Anlass, den der Browser dafür verlangt. Sonst entsteht wie
   * bisher eine Datei im Download-Ordner.
   *
   * options.download: immer als Datei herunterladen. Das gilt auch von selbst,
   * solange der Bestand angehalten ist – dann zählt die Datei in der Hand,
   * und in den Ordner wird nichts geschrieben, was dort Gutes ersetzen könnte.
   */
  function backupNow(options) {
    var auto = BAO.autoBackup.info();
    if ((options && options.download) || !auto.folder || auto.permission === 'denied' || BAO.store.hold()) {
      return BAO.views.data.exportAll();
    }
    var writing = auto.permission === 'granted' ? BAO.autoBackup.writeNow() : BAO.autoBackup.grant();
    return writing.then(function (result) {
      if (result.ok) {
        BAO.toast.ok('Sicherungsdatei im Ordner „' + auto.folder + '“ geschrieben.');
      } else if (result.denied) {
        BAO.toast.show('Ohne Freigabe des Ordners „' + auto.folder + '“ wird nicht von selbst gesichert.',
          { actionLabel: 'Als Datei herunterladen', onAction: BAO.views.data.exportAll, timeout: 12000 });
      } else {
        BAO.toast.error('Die Sicherungsdatei ließ sich nicht in den Ordner „' + auto.folder + '“ schreiben. '
          + (result.error || ''), { actionLabel: 'Als Datei herunterladen', onAction: BAO.views.data.exportAll });
      }
      return result;
    });
  }

  /** Zeigt in der Fußzeile, wie es um die Sicherungsdatei steht. */
  function renderBackupState() {
    var node = document.querySelector('[data-bind="backup-state"]');
    if (!node) return;
    var info = BAO.backup.status(BAO.store.getState());
    var auto = BAO.autoBackup.info();
    var waiting = !!auto.folder && auto.permission === 'prompt';
    var failed = !!auto.folder && !!auto.error && !waiting;
    var label = waiting ? 'Ordner für die Sicherung freigeben'
      : (failed ? 'Sicherung in den Ordner gescheitert' : BAO.backup.statusLabel(info));
    if (node.textContent !== label) node.textContent = label;
    node.dataset.backup = (info.due || waiting || failed) ? 'due' : (info.dirty ? 'open' : 'ok');
    node.dataset.auto = auto.folder ? auto.permission : '';
    if (waiting) {
      node.title = 'Nach dem Neustart des Browsers braucht der Ordner „' + auto.folder
        + '“ wieder die Freigabe. Klick: freigeben und sichern (Strg + S)';
    } else if (failed) {
      node.title = auto.error + ' Klick: noch einmal versuchen (Strg + S)';
    } else {
      node.title = (info.due
        ? 'Seit ' + info.unsavedDays + ' Tagen gibt es Änderungen ohne Sicherungsdatei. '
        : (info.dirty ? 'Es gibt Änderungen, die noch in keiner Sicherungsdatei stehen. ' : ''))
        + (auto.folder && auto.permission === 'granted'
          ? 'Die App schreibt von selbst in den Ordner „' + auto.folder + '“. Klick: jetzt schreiben (Strg + S)'
          : 'Klick: Sicherungsdatei jetzt erstellen (Strg + S)');
    }
  }

  /**
   * Erinnert höchstens einmal am Tag, wenn seit einer Woche Änderungen ohne
   * Sicherungsdatei aufgelaufen sind. Alles liegt nur in diesem Browser.
   */
  function remindBackup() {
    var state = BAO.store.getState();
    var info = BAO.backup.status(state);
    var today = util.nowISO().slice(0, 10);
    if (!info.due || state.ui.backupHintOn === today) return;
    BAO.store.commit('Hinweis zur Sicherung', function (draft) { draft.ui.backupHintOn = today; }, { undoable: false });
    BAO.toast.show(info.never
      ? 'Es gibt noch keine Sicherungsdatei. Alle Daten liegen nur in diesem Browser.'
      : 'Seit ' + info.unsavedDays + ' Tagen gibt es Änderungen ohne Sicherungsdatei.',
      { actionLabel: 'Jetzt sichern', onAction: function () { backupNow(); }, timeout: 14000 });
  }

  /* --- Dateien ins Fenster ziehen ------------------------------------------------ */

  function carriesFiles(event) {
    var types = event.dataTransfer && event.dataTransfer.types;
    return !!types && Array.prototype.indexOf.call(types, 'Files') >= 0;
  }

  /** Eine Sicherungsdatei oder Wortschatzliste lässt sich überall ablegen. */
  function bindFileDrop() {
    document.addEventListener('dragover', function (event) {
      if (carriesFiles(event)) event.preventDefault();
    });
    document.addEventListener('drop', function (event) {
      if (!carriesFiles(event)) return;
      // Die Ablagefläche der Datenansicht hat die Datei schon angenommen.
      var taken = event.defaultPrevented;
      // Ohne dies öffnete der Browser die Datei und verließe die App.
      event.preventDefault();
      if (taken || document.querySelector('.modal-backdrop')) return;
      var file = event.dataTransfer.files && event.dataTransfer.files[0];
      if (!file) return;
      if (/\.csv$/i.test(file.name) || file.type === 'text/csv') {
        BAO.views.data.handleCsvFile(file, select.context(BAO.store.getState()));
      } else if (/\.json$/i.test(file.name) || file.type === 'application/json') {
        BAO.views.data.handleBackupFile(file);
      } else {
        BAO.toast.show('Hier lassen sich Sicherungsdateien (.json) und Wortschatzlisten (.csv) ablegen.');
      }
    });
  }

  /* --- Kopfzeile und Fußzeile -------------------------------------------------- */

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme || 'auto';
  }

  function bindChrome() {
    util.on(document, 'click', '[data-action="open-search"]', function () { openSearch(); });
    util.on(document, 'click', '[data-action="open-live"]', function () { openLiveHelp(); });
    util.on(document, 'click', '[data-action="backup-now"]', function () { backupNow(); });
    util.on(document, 'click', '[data-action="toggle-simple"]', function () {
      var next = !isSimple();
      BAO.store.commit('Ansichtsumfang', function (draft) { draft.settings.simpleMode = next; }, { undoable: false });
      // In der Grundform gibt es manche Ansicht nicht mehr in der Leiste –
      // dann führt der Weg zurück auf die Tafeln.
      var route = ROUTES.filter(function (r) { return r.path === current.path; })[0];
      if (next && route && !route.simple && route.path !== 'tafel' && route.path !== 'whiteboard') go('tafeln'); else renderView();
      BAO.toast.show(next
        ? 'Einfache Grundform: Tafeln, Whiteboards, Elemente, Lerngruppen, Daten.'
        : 'Vollständige Ansicht mit Satzanfängen, Wortbanken und Projektion.', { timeout: 3200 });
    });
    util.on(document, 'click', '[data-action="toggle-theme"]', function () {
      var order = ['auto', 'light', 'dark'];
      var state = BAO.store.getState();
      var next = order[(order.indexOf(state.settings.theme) + 1) % order.length];
      BAO.store.commit('Helligkeit', function (draft) { draft.settings.theme = next; }, { undoable: false });
      applyTheme(next);
      BAO.toast.show('Darstellung: ' + ({ auto: 'automatisch', light: 'hell', dark: 'dunkel' })[next], { timeout: 1800 });
    });

    document.addEventListener('bao:storage', function (event) {
      var foot = document.querySelector('.appfoot');
      var label = document.querySelector('[data-bind="storage-state"]');
      if (!foot || !label) return;
      var detail = event.detail || {};
      // Die Fußzeile nennt nur den Stand. Was zu tun ist, sagt die bleibende
      // Meldung unter der Kopfzeile (ui/safeguard.js) – sie ist nicht zu übersehen.
      var trouble = {
        quota: 'Nicht gespeichert – Speicher voll',
        failed: 'Nicht gespeichert',
        session: 'Nur für diese Sitzung gespeichert'
      };
      foot.dataset.storage = detail.state === 'ok' ? 'ok' : 'error';
      if (detail.state === 'ok') {
        label.textContent = 'Automatisch lokal gespeichert' + (detail.savedAt ? ' · ' + util.relativeDate(detail.savedAt) : '');
      } else if (detail.state === 'hold') {
        label.textContent = 'Speichern angehalten';
      } else {
        label.textContent = trouble[detail.kind] || detail.message || 'Speicherung nicht möglich';
      }
      // Auf schmalen Bildschirmen endet der Text mit „…“ – der Tooltip nennt ihn ganz.
      label.title = detail.message || label.textContent;
    });
  }

  /* --- Start ------------------------------------------------------------------- */

  function start() {
    BAO.store.init();
    if (BAO.store.getState()) { boot(); return; }

    // Die Handschrift liegt in der Datenbank des Browsers: Der Bestand ist erst
    // einen Augenblick später vollständig (siehe core/store.js). Was sofort zu
    // sehen ist, steht schon im Dokument – sonst blitzte bei jedem Start die
    // andere Helligkeit auf.
    var early = BAO.store.loadingSettings();
    if (early) {
      if (early.theme === 'light' || early.theme === 'dark' || early.theme === 'auto') applyTheme(early.theme);
      document.getElementById('shell').dataset.rail = early.railCollapsed === true ? 'collapsed' : '';
    }
    // Meist geht es schneller, als sich ein Hinweis lesen ließe. Dauert es, steht da, warum.
    var view = document.getElementById('view');
    var note = null;
    var waiting = window.setTimeout(function () {
      note = util.h('p.hint', { role: 'status', style: { padding: 'var(--sp-5)' }, text: 'Der Bestand wird geladen …' });
      view.appendChild(note);
    }, 400);
    BAO.store.whenReady(function () {
      window.clearTimeout(waiting);
      if (note && note.parentNode) note.parentNode.removeChild(note);
      boot();
    });
  }

  function boot() {
    var state = BAO.store.getState();

    applyTheme(state.settings.theme);
    document.getElementById('shell').dataset.rail = state.settings.railCollapsed ? 'collapsed' : '';
    var versionLabel = document.querySelector('[data-bind="version"]');
    if (versionLabel) versionLabel.textContent = 'Version ' + BAO.schema.APP_VERSION;

    BAO.render.ensureStyle(document, false);

    window.addEventListener('hashchange', function () {
      current = parseHash();
      renderView();
    });
    current = parseHash();

    BAO.store.subscribe(function (nextState, meta) {
      var label = document.querySelector('[data-bind="context-label"]');
      var ctx = select.context(nextState);
      if (label) {
        label.textContent = ctx.group
          ? ctx.group.name + ' · ' + (ctx.subject ? ctx.subject.name : '') + ' · Jg. ' + ctx.group.grade
          : 'Wortschatz für den Unterricht';
      }
      renderBackupState();
      // Die Helligkeit gehört zum Bestand: Nach Rückgängig, einem Import oder
      // einer Änderung im zweiten Fenster gilt sie sofort, nicht erst beim Neustart.
      if (document.documentElement.dataset.theme !== (nextState.settings.theme || 'auto')) {
        applyTheme(nextState.settings.theme);
      }
      if (isQuiet(meta)) return;
      scheduleRender();
    });

    bindChrome();
    bindShortcuts();
    bindFileDrop();
    renderView();
    renderBackupState();

    var storage = BAO.store.storageInfo();
    document.dispatchEvent(new CustomEvent('bao:storage', { detail: storage }));
    // Meldungen zum Speicher und – falls der abgelegte Bestand beschädigt
    // oder neuer ist – die Rückfrage, bevor irgendetwas überschrieben wird.
    BAO.safeguard.start();
    // Solange darüber noch nicht entschieden ist, wäre die Erinnerung an
    // die Sicherungsdatei nur Lärm.
    if (!BAO.store.hold()) remindBackup();
    // Die Sicherung in den gewählten Ordner: Der Verweis darauf liegt in der
    // Datenbank des Browsers und ist erst einen Augenblick später gelesen.
    var closeWaiting = null;
    BAO.autoBackup.subscribe(function (auto) {
      renderBackupState();
      if (current.path === 'daten') scheduleRender();
      if (closeWaiting && auto.permission !== 'prompt') { closeWaiting(); closeWaiting = null; }
    });
    BAO.autoBackup.init().then(function (auto) {
      if (!auto.folder || auto.permission !== 'prompt' || BAO.store.hold()) return;
      closeWaiting = BAO.toast.show('Die Sicherung in den Ordner „' + auto.folder + '“ wartet: '
        + 'Nach dem Neustart des Browsers braucht der Ordner wieder die Freigabe.',
        { actionLabel: 'Freigeben', onAction: function () { backupNow(); }, timeout: 20000 });
    });
    if (!storage.available) {
      BAO.toast.error('Der Browser erlaubt keine dauerhafte lokale Speicherung. '
        + 'Bitte exportiere deine Daten vor dem Schließen im Bereich „Daten“.', { timeout: 0 });
    }
  }

  BAO.app = {
    ROUTES: ROUTES,
    start: start,
    go: go,
    renderView: renderView,
    scheduleRender: scheduleRender,
    currentRoute: currentRoute,
    setContext: setContext,
    openSearch: openSearch,
    openLiveHelp: openLiveHelp,
    ensureOutput: ensureOutput,
    projectBank: projectBank,
    projectBoard: projectBoard,
    isSimple: isSimple,
    backupNow: backupNow,
    applyTheme: applyTheme
  };
})(window.BAO = window.BAO || {});
