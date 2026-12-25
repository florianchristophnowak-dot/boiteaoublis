/* ==========================================================================
   Wiederverwendete Oberflächenbausteine
   ========================================================================== */
(function (BAO) {
  'use strict';

  var util = BAO.util;
  var h = util.h;
  var schema = BAO.schema;

  /* --- Symbole -------------------------------------------------------------
     Bewusst als Inline-SVG: keine Symbolschrift, keine externe Ressource,
     gleiche Darstellung auf jedem Rechner. */
  var ICONS = {
    home: 'M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z',
    list: 'M4 7h16M4 12h16M4 17h10',
    quote: 'M4.5 15c3 0 4-1.7 4-4H5V6h5v5c0 3.4-1.8 5.4-5.5 5.7zM14 15c3 0 4-1.7 4-4h-3.5V6h5v5c0 3.4-1.8 5.4-5.5 5.7z',
    grid: 'M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z',
    play: 'M8 5.5 19 12 8 18.5z',
    users: 'M9 11.5a3.4 3.4 0 1 0 0-6.8 3.4 3.4 0 0 0 0 6.8zM3 20c0-3.2 2.7-5.6 6-5.6s6 2.4 6 5.6M16.5 5.2a3.4 3.4 0 0 1 0 6.6M17.5 14.7c2.6.6 4.5 2.6 4.5 5.3',
    data: 'M12 3.5c4.4 0 8 1.3 8 2.9s-3.6 2.9-8 2.9-8-1.3-8-2.9 3.6-2.9 8-2.9zM4 6.4v11.2c0 1.6 3.6 2.9 8 2.9s8-1.3 8-2.9V6.4',
    search: 'M11 18.5a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15zM20.5 20.5l-4.2-4.2',
    plus: 'M12 5.5v13M5.5 12h13',
    edit: 'M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z',
    trash: 'M5 7h14M10 7V5h4v2M6.5 7l.8 12a1 1 0 0 0 1 .9h7.4a1 1 0 0 0 1-.9L17.5 7',
    copy: 'M9 9h10v11H9zM5 15V4h10',
    beamer: 'M3 8h18v8H3zM7 16v3M17 16v3M12 8V5',
    focus: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
    school: 'M12 4 3 8.5 12 13l9-4.5zM7 11v5.2c0 .7 2.2 2.3 5 2.3s5-1.6 5-2.3V11',
    archive: 'M3.5 6.5h17v3.5h-17zM5.5 10v8.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V10M10 13.5h4',
    print: 'M7 8.5V4h10v4.5M7 17H5a1.5 1.5 0 0 1-1.5-1.5V11A2.5 2.5 0 0 1 6 8.5h12a2.5 2.5 0 0 1 2.5 2.5v4.5A1.5 1.5 0 0 1 19 17h-2M7 13.5h10V20H7z',
    download: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14',
    share: 'M4 12h12.5M12 7l5 5-5 5M20 5v14',
    // Whiteboard und seine Werkzeuge
    whiteboard: 'M3 5h18v12H3zM9 17l-2 4M15 17l2 4M7 12c1.5-2.2 3-2.2 4.5 0s3 2.2 4.5 0',
    pen: 'M4 20l4.2-1.1L18.5 8.6a2.2 2.2 0 0 0-3.1-3.1L5.1 15.8zM13.2 7.7l3.1 3.1',
    marker: 'M4 21h16M6.5 17.5l8-8 3.5 3.5-8 8H6.5zM13.5 8.5l2-2a1.5 1.5 0 0 1 2.1 0l1.4 1.4a1.5 1.5 0 0 1 0 2.1l-2 2',
    highlighter: 'M3 21h18M8.5 17.5 5.5 14.5l8-8 5 5-8 8zM5.5 14.5l-1.5 3M13.5 6.5l1.5-1.5 5 5-1.5 1.5',
    stamp: 'M5 10 9.5 14.5 19 4.5M4.5 20h15',
    eraser: 'M5.5 16 14 7.5a2 2 0 0 1 2.8 0l2.7 2.7a2 2 0 0 1 0 2.8L13 19.5H8.5zM9.8 11.7l5.5 5.5M4 20h16',
    lasso: 'M12 4c4.4 0 8 2.5 8 5.5S16.4 15 12 15 4 12.5 4 9.5 7.6 4 12 4zM8.2 14.6c-1.4 1.8-1.5 3.8-.2 5.9M8 18.2c1.3-.5 2.6-.2 3.7 1',
    hand: 'M8 13V6.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v7.5M17 13V9.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1.5a6 6 0 0 1-5-2.7L5 13.5a1.5 1.5 0 0 1 2.5-1.6L8 13',
    undo: 'M9 14 4 9l5-5M4 9h9.5a5.5 5.5 0 0 1 0 11H10',
    redo: 'm15 14 5-5-5-5M20 9h-9.5a5.5 5.5 0 0 0 0 11H14',
    fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M9 9h6v6H9z'
  };

  function icon(name, size) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', size || 18);
    svg.setAttribute('height', size || 18);
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', ICONS[name] || ICONS.list);
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.7');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    return svg;
  }

  /* --- Etiketten ----------------------------------------------------------- */

  function statusChip(statusId, options) {
    options = options || {};
    var info = schema.statusInfo(statusId);
    return h('span.chip.chip--st-' + info.id, { title: info.hint },
      h('i.dot'), options.long ? info.label : info.short);
  }

  function subjectVars(subject) {
    if (!subject) return {};
    return { '--subject-color': subject.color, '--subject-soft': subject.colorSoft };
  }

  function subjectChip(subject) {
    if (!subject) return null;
    return h('span.chip.chip--subject', { style: subjectVars(subject), text: subject.name });
  }

  function variantPips(variant) {
    var levels = { einfach: 1, standard: 2, anspruchsvoll: 3 };
    var value = levels[variant] || 2;
    var titles = { 1: 'einfache Variante', 2: 'Standardvariante', 3: 'anspruchsvolle Variante' };
    return h('span.level-pip', { dataset: { level: value }, title: titles[value] },
      h('i'), h('i'), h('i'));
  }

  function favButton(isFavourite, onToggle, label) {
    return h('button.fav', {
      type: 'button',
      'aria-pressed': isFavourite ? 'true' : 'false',
      'aria-label': label || 'Als Favorit merken',
      title: isFavourite ? 'Favorit entfernen' : 'Als Favorit merken',
      text: isFavourite ? '★' : '☆',
      onclick: function (event) { event.stopPropagation(); onToggle(); }
    });
  }

  /* --- Textdarstellung ------------------------------------------------------ */

  /**
   * Der Artikel wird nur angezeigt, wenn er nicht ohnehin schon im Zielwort
   * steht. So bleibt „le stage“ auch dann korrekt, wenn eine importierte
   * Liste den Artikel mit ins Wort geschrieben hat.
   */
  function displayArticle(lex) {
    if (!lex || !lex.article) return '';
    var article = util.fold(lex.article).replace(/\([^)]*\)/g, '').trim();
    var term = util.fold(lex.term);
    if (!article || !term) return lex.article;
    var parts = article.split(/\s*\/\s*/);
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (!part) continue;
      if (term.indexOf(part + ' ') === 0) return '';
      if (part.charAt(part.length - 1) === "'" && term.indexOf(part) === 0) return '';
    }
    return lex.article;
  }

  /** Vollständige Wortform inklusive Artikel und Formhinweis. */
  function termLabel(lex) {
    if (!lex) return '';
    var article = displayArticle(lex);
    if (article && article.charAt(article.length - 1) === '\u2019') return article + lex.term;
    return [article, lex.term].filter(Boolean).join(' ');
  }

  /* --- Genus des Artikels ----------------------------------------------------
     Artikel werden farbig ausgezeichnet: maskulin blau, feminin rot, neutrum
     grün – die aus dem Unterricht vertraute Konvention der/die/das. Die Farbe
     ist die einzige Bedeutung, die sie trägt.

     Welcher Artikel welches Genus zeigt, hängt von der Sprache des Fachs ab
     (core/lang.js): „le“ ist französisch maskulin, italienisch feminin. Der
     Formhinweis ("m.", "f.", "n.") hat das letzte Wort – so wird „el agua“
     mit „f.“ rot. Gibt es keinen Anhaltspunkt, bleibt der Artikel neutral
     grau – lieber keine Farbe als eine falsche. */

  /**
   * Sprache eines Eintrags: die seines Fachs. Ein Eintrag ohne Fach (etwa in
   * einer Vorschau) darf sie auch selbst mitbringen.
   */
  function langOf(item) {
    if (!item) return '';
    if (typeof item.lang === 'string') return item.lang;
    if (!item.subjectId || !BAO.store || !BAO.store.getState) return '';
    var state = BAO.store.getState();
    var subject = state ? BAO.select.subject(state, item.subjectId) : null;
    return BAO.lang.ofSubject(subject);
  }

  function articleTokens(article) {
    return String(article).split(/[\s/]+/).filter(Boolean);
  }

  /* Der Hinweis auf das Genus steht im Feld „Formhinweis“ – oder, wie es das
     Feld „Artikel / Genus“ anbietet, gleich hinter dem Artikel: „l’ (m.)“. */
  function genderHint(lex, article) {
    return [lex.gram, article].filter(Boolean).join(' ');
  }

  /** Genus eines Eintrags, soweit eindeutig bestimmbar ('mf' bei „le / la“). */
  function genderOf(lex) {
    if (!lex) return '';
    var article = displayArticle(lex);
    return BAO.lang.genderOf(articleTokens(article), genderHint(lex, article), langOf(lex), lex.term);
  }

  /**
   * Artikel als Knoten – jedes Teilstück bekommt seine eigene Genusfarbe.
   * So wird aus "le / la" ein blaues „le“ und ein rotes „la“.
   */
  function articleNode(lex, doc) {
    doc = doc || document;
    var article = displayArticle(lex);
    if (!article) return null;
    var genders = BAO.lang.articleGenders(articleTokens(article), genderHint(lex, article), langOf(lex), lex.term);
    var index = 0;

    var wrap = doc.createElement('span');
    wrap.className = 'art';
    String(article).split(/(\s+|\/)/).forEach(function (token) {
      if (!token) return;
      if (/^(\s+|\/)$/.test(token)) {
        wrap.appendChild(doc.createTextNode(token));
        return;
      }
      var gender = genders[index++] || '';
      var part = doc.createElement('span');
      part.className = 'art__part';
      if (gender) part.dataset.gender = gender;
      part.textContent = token;
      wrap.appendChild(part);
    });
    return wrap;
  }

  /**
   * Vollständige Wortform als Knoten: farbiger Artikel, Zielwort, Formhinweis.
   * Wird in der Projektion und in den Listen der Lehreransicht verwendet,
   * damit die Genusfarbe überall dieselbe Bedeutung hat.
   */
  function termNode(lex, options) {
    options = options || {};
    var doc = options.doc || document;
    var fragment = doc.createDocumentFragment();
    if (!lex) return fragment;

    var article = articleNode(lex, doc);
    if (article) {
      fragment.appendChild(article);
      // Elidierte Artikel („l’“) stehen ohne Leerzeichen am Wort.
      var text = article.textContent;
      if (text.charAt(text.length - 1) !== '\u2019') fragment.appendChild(doc.createTextNode(' '));
    }
    fragment.appendChild(doc.createTextNode(lex.term || ''));

    if (options.gram && lex.gram) {
      var gram = doc.createElement('span');
      gram.className = options.gramClass || 'gram';
      gram.textContent = lex.gram;
      fragment.appendChild(gram);
    }
    return fragment;
  }

  /* Als Leerstelle gilt, was Lehrkräfte üblicherweise schreiben: mehrere
     Unterstriche, drei Punkte oder ein Auslassungszeichen. */
  var GAP_SPLIT = /(_{2,}|\.{3,}|\u2026)/;
  var GAP_MATCH = /^(_{2,}|\.{3,}|\u2026)$/;
  var GAP_GLOBAL = /(_{2,}|\.{3,}|\u2026)/g;

  /**
   * Wandelt Leerstellen in ruhige Linien um.
   * Wird sowohl in der Lehreransicht als auch auf dem Beamer verwendet.
   */
  function gapText(text, doc) {
    doc = doc || document;
    var fragment = doc.createDocumentFragment();
    String(text || '').split(GAP_SPLIT).forEach(function (part) {
      if (!part) return;
      if (GAP_MATCH.test(part)) {
        var span = doc.createElement('span');
        span.className = 'gap';
        // Eine Linie ohne Text: Erst als „Bild“ wird ihre Beschriftung vorgelesen.
        span.setAttribute('role', 'img');
        span.setAttribute('aria-label', 'Leerstelle');
        span.textContent = ' ';
        fragment.appendChild(span);
      } else {
        fragment.appendChild(doc.createTextNode(part));
      }
    });
    return fragment;
  }

  /** Für kompakte Listen: Leerstellen als einzelnes Auslassungszeichen. */
  function plainStarterText(text) {
    return String(text || '').replace(GAP_GLOBAL, '\u2026');
  }

  /* --- Bausteine ----------------------------------------------------------- */

  function emptyState(config) {
    var node = h('div.empty', {},
      config.icon ? h('div', { style: { 'font-size': '2rem' }, text: config.icon }) : null,
      h('div.empty__title', { text: config.title }),
      config.text ? h('p.empty__text', { text: config.text }) : null
    );
    if (config.actionLabel) {
      node.appendChild(h('button.btn.btn--primary', {
        type: 'button', text: config.actionLabel, onclick: config.onAction
      }));
    }
    if (config.secondaryLabel) {
      node.appendChild(h('button.btn.btn--ghost.btn--sm', {
        type: 'button', text: config.secondaryLabel, onclick: config.onSecondary
      }));
    }
    return node;
  }

  /* --- Beschriftungen ----------------------------------------------------------
     Jede Beschriftung gehört zu ihrem Feld: Vorleseprogramme nennen dann den
     Namen des Feldes statt seines Platzhalters, und ein Klick auf die
     Beschriftung setzt den Cursor hinein. */

  function linkLabel(label, control) {
    if (!label || !control) return;
    if (!control.id) control.id = util.uid('fld');
    label.setAttribute('for', control.id);
  }

  /**
   * Verknüpft in einem Teil der Seite die Beschriftungen, die noch frei
   * stehen: mit dem einzigen Feld daneben – oder, wo mehrere Bedienelemente
   * unter einer Beschriftung stehen (Farbauswahl, Tabelle), als Name der Gruppe.
   */
  function linkLabels(root) {
    if (!root) return;
    util.$$('.field', root).forEach(function (field) {
      var label = util.$$('label', field).filter(function (node) {
        return node.parentNode === field || (node.parentNode.parentNode === field && node.parentNode.className === 'field__head');
      })[0];
      if (!label || label.getAttribute('for') || label.id) return;
      if (label.querySelector('input, select, textarea')) return;      // umschließt sein Feld selbst
      var controls = util.$$('input, select, textarea', field).filter(function (control) {
        return control.type !== 'hidden' && control.closest('.field') === field;
      });
      if (controls.length === 1) { linkLabel(label, controls[0]); return; }
      var group = label.parentNode === field ? label.nextElementSibling : label.parentNode.nextElementSibling;
      if (!group) return;
      label.id = util.uid('lbl');
      if (!group.getAttribute('role')) group.setAttribute('role', 'group');
      group.setAttribute('aria-labelledby', label.id);
    });
  }

  function selectField(config) {
    var select = h('select', config.label ? {} : { 'aria-label': config.ariaLabel || '' });
    (config.options || []).forEach(function (option) {
      select.appendChild(h('option', {
        value: option.value,
        text: option.label,
        selected: String(option.value) === String(config.value) ? true : null
      }));
    });
    if (config.onChange) select.addEventListener('change', function () { config.onChange(select.value, select); });
    if (!config.label) return select;
    var label = h('label', { text: config.label });
    linkLabel(label, select);
    return h('div.field', {}, label, select);
  }

  function textField(config) {
    var input = h(config.multiline ? 'textarea' : 'input', {
      type: config.multiline ? null : (config.type || 'text'),
      value: config.multiline ? null : (config.value || ''),
      placeholder: config.placeholder || '',
      rows: config.rows || null
    });
    if (config.multiline) input.value = config.value || '';
    if (config.onInput) input.addEventListener('input', function () { config.onInput(input.value, input); });
    if (config.name) input.name = config.name;

    // Optionaler Knopf in der Beschriftungszeile, z. B. „Leerstelle einfügen“.
    // Er steht neben der Beschriftung, nicht in ihr – sonst gehörte sein Text
    // zum Namen des Feldes.
    var head = null;
    if (config.label) {
      head = h('label', { text: config.label });
      linkLabel(head, input);
      if (config.action) {
        head = h('div.field__head', {}, head, h('button.btn.btn--sm', {
          type: 'button',
          text: config.action.label,
          title: config.action.title || config.action.label,
          // Fokus im Feld lassen, damit die Cursorposition erhalten bleibt.
          onmousedown: function (event) { event.preventDefault(); },
          onclick: function () { config.action.onClick(input); }
        }));
      }
    }

    var hint = config.hint ? h('span.hint', { text: config.hint }) : null;
    if (hint) {
      hint.id = util.uid('hint');
      input.setAttribute('aria-describedby', hint.id);
    }
    if (config.lang) input.lang = config.lang;
    var field = h('div.field' + (config.full ? '.full' : '') + (config.action ? '.field--action' : ''), {},
      head,
      input,
      hint
    );
    field.input = input;
    return field;
  }

  /** Freies Schlagwortfeld mit Chips. */
  function tagEditor(values, config) {
    config = config || {};
    var current = (values || []).slice();
    var wrap = h('div.tag-input');
    var input = h('input', { type: 'text', placeholder: config.placeholder || 'Hinzufügen …' });

    function emit() { if (config.onChange) config.onChange(current.slice()); }

    function draw() {
      util.clear(wrap);
      current.forEach(function (tag, index) {
        wrap.appendChild(h('span.chip.chip--tag', {}, tag,
          h('button', {
            type: 'button', 'aria-label': 'Entfernen: ' + tag, text: '×',
            onclick: function () { current.splice(index, 1); draw(); emit(); }
          })
        ));
      });
      wrap.appendChild(input);
    }

    function add(raw) {
      String(raw).split(/[,;]/).forEach(function (piece) {
        var tag = piece.trim();
        if (tag && current.indexOf(tag) < 0) current.push(tag);
      });
      input.value = '';
      draw();
      emit();
    }

    input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); if (input.value.trim()) add(input.value); }
      else if (event.key === 'Backspace' && !input.value && current.length) { current.pop(); draw(); emit(); }
    });
    input.addEventListener('blur', function () { if (input.value.trim()) add(input.value); });
    wrap.addEventListener('click', function (event) { if (event.target === wrap) input.focus(); });

    draw();
    var label = config.label ? h('label', { text: config.label }) : null;
    if (label) linkLabel(label, input);
    else if (config.ariaLabel) input.setAttribute('aria-label', config.ariaLabel);
    var field = label
      ? h('div.field' + (config.full ? '.full' : ''), {}, label, wrap)
      : wrap;
    field.getValue = function () { return current.slice(); };
    return field;
  }

  function statusOptions() {
    return schema.STATUS.map(function (s) { return { value: s.id, label: s.label }; });
  }

  function sceneOptions(state) {
    return (state.settings.scenes || schema.SCENES).map(function (s) { return { value: s, label: s }; });
  }

  function unitOptions(state, groupId, includeEmpty) {
    var list = BAO.select.unitsOfGroup(state, groupId).map(function (u) {
      return { value: u.id, label: u.title + ' (' + u.schoolYear + ')' };
    });
    if (includeEmpty !== false) list.unshift({ value: '', label: '– keiner Reihe zugeordnet –' });
    return list;
  }

  /**
   * Eingabefeld für die Verwendung (kommunikative Funktion) eines
   * Satzanfangs. Vorhandene Bezeichnungen lassen sich auswählen, neue
   * einfach eintippen – sie werden beim Speichern angelegt.
   */
  function functionField(config) {
    var functions = BAO.select.functions(config.state);
    var current = functions.filter(function (f) { return f.id === config.value; })[0];
    var listId = util.uid('fnlist');

    var input = h('input', {
      type: 'text',
      value: current ? current.label : '',
      list: listId,
      autocomplete: 'off',
      placeholder: config.placeholder || 'z. B. eine Meinung äußern'
    });
    var datalist = h('datalist', { id: listId });
    functions.forEach(function (fn) { datalist.appendChild(h('option', { value: fn.label })); });

    var functionLabel = h('label', { text: config.label || 'Verwendung' });
    linkLabel(functionLabel, input);
    var field = h('div.field' + (config.full ? '.full' : ''), {},
      functionLabel,
      input,
      datalist,
      h('span.hint', {
        text: config.hint || 'Frei benennbar: vorhandene Bezeichnung wählen oder eine neue eintippen.'
      })
    );
    field.input = input;

    /**
     * Sucht die Bezeichnung im Bestand und legt sie sonst an.
     * Muss innerhalb eines commit-Mutators mit dem Entwurf aufgerufen werden.
     */
    field.resolve = function (draft) {
      var label = input.value.trim();
      if (!label) return '';
      var needle = util.fold(label);
      var match = (draft.functions || []).filter(function (fn) {
        return util.fold(fn.label) === needle;
      })[0];
      if (match) return match.id;
      var created = { id: util.uid('fn'), label: label, order: draft.functions.length };
      draft.functions.push(created);
      return created.id;
    };

    return field;
  }

  function functionOptions(state, includeEmpty) {
    var list = BAO.select.functions(state).map(function (f) { return { value: f.id, label: f.label }; });
    if (includeEmpty) list.unshift({ value: '', label: '– ohne Funktion –' });
    return list;
  }

  BAO.ui = {
    icon: icon,
    statusChip: statusChip,
    subjectChip: subjectChip,
    subjectVars: subjectVars,
    variantPips: variantPips,
    favButton: favButton,
    termLabel: termLabel,
    termNode: termNode,
    displayArticle: displayArticle,
    articleNode: articleNode,
    genderOf: genderOf,
    genderFromGram: BAO.lang.genderFromGram,
    langOf: langOf,
    langAttr: function (item) { return BAO.lang.attr(langOf(item)); },
    linkLabel: linkLabel,
    linkLabels: linkLabels,
    gapText: gapText,
    plainStarterText: plainStarterText,
    GAP_MATCH: GAP_MATCH,
    emptyState: emptyState,
    selectField: selectField,
    textField: textField,
    tagEditor: tagEditor,
    statusOptions: statusOptions,
    sceneOptions: sceneOptions,
    unitOptions: unitOptions,
    functionField: functionField,
    functionOptions: functionOptions
  };
})(window.BAO = window.BAO || {});
