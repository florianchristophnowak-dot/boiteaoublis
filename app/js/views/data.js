/* ==========================================================================
   Daten: Sicherung, Import, CSV, Einstellungen, Programminformationen
   Grundsatz: Nichts geht unbemerkt verloren. Vor jedem Import wird der
   bisherige Bestand gesichert und der Vorgang lässt sich rückgängig machen.
   ========================================================================== */
(function (BAO) {
  'use strict';

  var util = BAO.util;
  var h = util.h;
  var ui = BAO.ui;
  var schema = BAO.schema;
  var select = BAO.select;

  /* --- Export ------------------------------------------------------------------ */

  function exportAll() {
    var payload = BAO.backup.exportToFile(BAO.store.getState());
    var summary = BAO.stock.describeContent(Object.assign({}, payload.counts, { units: 0 }));
    BAO.toast.ok('Sicherungsdatei erstellt' + (summary ? ': ' + summary : '')
      + '. Sie liegt im Download-Ordner – am besten zusätzlich auf einem Stick oder in der Schul-Cloud ablegen.',
      { timeout: 7000 });
    return payload;
  }

  /* --- Stand der Sicherung -------------------------------------------------------- */

  /** Der Hinweis über der Exportschaltfläche: Wie steht es um die Sicherung? */
  function backupNote(state) {
    var info = BAO.backup.status(state);
    if (info.never && !info.dirty) {
      return h('div.note', { dataset: { backup: 'none' }, text: 'Noch nichts Eigenes zu sichern. Sobald du etwas änderst, lohnt sich eine Sicherungsdatei.' });
    }
    if (info.never) {
      return h('div.note.note--warn', { dataset: { backup: 'never' } },
        h('strong', { text: 'Es gibt noch keine Sicherungsdatei. ' }),
        'Alle Daten liegen nur im Speicher dieses Browsers – wird er geleert, sind sie verloren.');
    }
    var when = util.formatDateTime(info.last);
    if (info.due) {
      return h('div.note.note--warn', { dataset: { backup: 'due' } },
        h('strong', { text: 'Seit ' + info.unsavedDays + ' Tagen gibt es Änderungen ohne Sicherungsdatei. ' }),
        'Letzte Sicherungsdatei: ' + when + '.');
    }
    if (info.dirty) {
      return h('div.note', { dataset: { backup: 'open' }, text: 'Letzte Sicherungsdatei: ' + when + '. Seitdem gibt es Änderungen.' });
    }
    return h('div.note.note--ok', { dataset: { backup: 'ok' }, text: 'Alles gesichert – Sicherungsdatei vom ' + when + '.' });
  }

  /* --- Von selbst in einen Ordner --------------------------------------------------- */

  function chooseBackupFolder() {
    BAO.autoBackup.chooseFolder().then(function (result) {
      var folder = BAO.autoBackup.info().folder;
      if (result.ok) {
        BAO.toast.ok('Ab jetzt schreibt die App die Sicherungsdatei von selbst in den Ordner „' + folder + '“.',
          { timeout: 7000 });
      } else if (result.denied) {
        BAO.toast.show('Ohne Freigabe kann die App nicht in den Ordner „' + folder + '“ schreiben.');
      } else if (!result.cancelled) {
        BAO.toast.error('Der Ordner ließ sich nicht einrichten. ' + (result.error || ''));
      }
    });
  }

  /**
   * Der Abschnitt „Von selbst in einen Ordner“ der Sicherungskarte: Was gilt
   * gerade, und was lässt sich tun?
   */
  function autoBackupBlock(app) {
    var auto = BAO.autoBackup.info();
    var heading = h('span.label', { text: 'Von selbst in einen Ordner' });
    if (!auto.supported) {
      return h('div.autobackup', { dataset: { auto: 'unsupported' } }, heading,
        h('p.hint', {
          text: 'Dieser Browser kann nicht selbst in einen Ordner schreiben – das geht in Chrome und Edge. '
            + 'Hier bleibt es bei der Datei im Download-Ordner.'
        }));
    }
    if (!auto.folder) {
      return h('div.autobackup', { dataset: { auto: 'off' } }, heading,
        h('p.hint', {
          text: 'Einmal einen Ordner wählen – am besten auf dem Stick oder in der Schul-Cloud. Die App schreibt '
            + 'die Sicherungsdatei dann selbst hinein, sobald sich etwas geändert hat: je Tag eine Datei, die jüngsten '
            + BAO.autoBackup.KEEP_FILES + ' bleiben liegen.'
        }),
        h('button.btn.btn--wide', { type: 'button', text: 'Ordner wählen …', onclick: chooseBackupFolder }));
    }

    var name = '„' + auto.folder + '“';
    var note;
    var primary = null;
    if (auto.permission === 'granted' && !auto.error) {
      note = h('div.note.note--ok', {},
        h('strong', { text: 'Die App sichert von selbst in den Ordner ' + name + '. ' }),
        auto.lastFile ? 'Zuletzt geschrieben: ' + auto.lastFile + ', ' + util.relativeDate(auto.lastWriteAt) + '.'
          : 'Geschrieben wird, sobald sich etwas geändert hat.',
        auto.remembered ? null : ' Merken konnte sich der Browser den Ordner nicht – nach dem Schließen muss er neu gewählt werden.');
      primary = h('button.btn', {
        type: 'button', text: 'Jetzt schreiben', title: 'Sicherungsdatei jetzt in den Ordner schreiben (Strg + S)',
        onclick: function () { app.backupNow(); }
      });
    } else if (auto.permission === 'granted') {
      note = h('div.note.note--warn', {},
        h('strong', { text: 'In den Ordner ' + name + ' ließ sich nicht schreiben. ' }), auto.error);
      primary = h('button.btn.btn--primary', {
        type: 'button', text: 'Noch einmal versuchen', onclick: function () { app.backupNow(); }
      });
    } else {
      note = h('div.note.note--warn', {},
        h('strong', { text: 'Der Ordner ' + name + ' braucht wieder die Freigabe. ' }),
        auto.permission === 'denied'
          ? 'Sie wurde abgelehnt. Solange sie fehlt, schreibt die App nicht von selbst.'
          : 'Nach einem Neustart fragt der Browser erneut – es sei denn, du erlaubst es in seiner Rückfrage dauerhaft. '
            + 'Solange die Freigabe fehlt, schreibt die App nicht von selbst.');
      primary = h('button.btn.btn--primary', {
        type: 'button', text: 'Ordner wieder freigeben',
        onclick: function () {
          BAO.autoBackup.grant().then(function (result) {
            if (result.ok) BAO.toast.ok('Freigegeben – die Sicherungsdatei ist geschrieben.');
            else if (result.denied) BAO.toast.show('Die Freigabe wurde nicht erteilt.');
            else if (result.error) BAO.toast.error(result.error);
          });
        }
      });
    }
    return h('div.autobackup', { dataset: { auto: auto.error && auto.permission === 'granted' ? 'error' : auto.permission } },
      heading, note,
      h('div.row', {},
        primary,
        h('button.btn', { type: 'button', text: 'Anderen Ordner wählen …', onclick: chooseBackupFolder }),
        h('button.btn.btn--ghost', {
          type: 'button', text: 'Nicht mehr von selbst sichern',
          onclick: function () {
            BAO.autoBackup.forget().then(function () {
              BAO.toast.show('Die App schreibt nicht mehr von selbst. Die Dateien im Ordner bleiben liegen.');
            });
          }
        })));
  }

  /**
   * Wie voll ist der lokale Speicher des Browsers? Liegt die Handschrift
   * dort (ein Browser ohne Datenbank), braucht sie am meisten Platz.
   */
  function usageNote(storage) {
    var usage = storage.usage;
    if (!usage || !storage.available) return null;
    var percent = Math.round(usage.share * 100);
    if (usage.share < 0.6) return null;
    var inline = !storage.ink || storage.ink.place !== 'idb';
    return h('div.note' + (usage.share >= 0.8 ? '.note--warn' : ''), { dataset: { usage: String(percent) } },
      h('strong', { text: 'Der Speicher des Browsers ist zu etwa ' + percent + ' % gefüllt. ' }),
      inline
        ? 'Am meisten Platz brauchen Whiteboards mit viel Handschrift. Eine Sicherungsdatei erstellen und danach '
          + 'nicht mehr benötigte Whiteboards löschen schafft Luft.'
        : 'Die Handschrift zählt hier nicht mit – sie liegt in der Datenbank des Browsers. Eine Sicherungsdatei '
          + 'erstellen und danach nicht mehr Benötigtes löschen schafft Luft.');
  }

  /** Wo die Handschrift liegt und wie viel es ist – für die Programminformationen. */
  function inkPlace(storage) {
    var ink = storage.ink || { place: 'inline', strokes: 0 };
    var count = ink.strokes.toLocaleString('de-DE') + ' ' + util.plural(ink.strokes, 'Strich', 'Striche');
    if (ink.place !== 'idb') {
      return h('span', { dataset: { ink: 'inline' } },
        count + ' im lokalen Speicher' + (ink.moving ? ' – zieht gerade in die Datenbank des Browsers um' : ''));
    }
    var size = h('span');
    // Wie viel Platz der Browser dafür hergibt, sagt er nur auf Nachfrage.
    BAO.inkStore.estimate().then(function (estimate) {
      if (!estimate || !estimate.quota) return;
      var megabytes = estimate.usage / (1024 * 1024);
      var used = megabytes < 10 ? (Math.round(megabytes * 10) / 10).toLocaleString('de-DE') : Math.round(megabytes).toLocaleString('de-DE');
      var room = estimate.quota / (1024 * 1024 * 1024);
      size.textContent = ' – belegt sind rund ' + used + ' MB, der Browser gibt bis zu '
        + (room >= 10 ? Math.round(room) : Math.round(room * 10) / 10).toLocaleString('de-DE') + ' GB';
    });
    return h('span', { dataset: { ink: 'idb' } }, count + ' in der Datenbank des Browsers (IndexedDB)', size);
  }

  /* --- Beiseitegelegte Stände --------------------------------------------------------- */

  /**
   * Was die App nicht überschrieben hat, als der abgelegte Bestand beschädigt
   * war oder aus einer neueren Programmversion stammte (siehe core/store.js).
   * Hier lässt es sich als Datei sichern und – wenn es nicht mehr gebraucht
   * wird – löschen. Das Löschen schafft Platz im Browserspeicher.
   */
  function asideNote(app) {
    var copies = BAO.storage.listAside();
    if (!copies.length) return null;
    var one = copies.length === 1;
    return h('div.note.note--warn', { dataset: { aside: String(copies.length) } },
      h('strong', { text: (one ? 'Ein beiseitegelegter Stand. ' : copies.length + ' beiseitegelegte Stände. ') }),
      'Die App hat ' + (one ? 'ihn' : 'sie') + ' nicht überschrieben, als der Bestand beschädigt war oder aus einer '
        + 'neueren Programmversion stammte. Ein lesbarer Stand lässt sich als Datei sichern und oben wieder einlesen.',
      h('div.stack.stack--tight', { style: { 'margin-top': 'var(--sp-2)' } },
        copies.map(function (copy) {
          var when = copy.savedAt ? util.formatDateTime(copy.savedAt) : 'ohne Datum';
          return h('div.row', { dataset: { asideKey: copy.key } },
            h('span', { text: when + ' · ' + BAO.safeguard.sizeLabel(copy.size) }),
            h('span.spacer'),
            h('button.btn.btn--sm', {
              type: 'button', text: 'Als Datei sichern',
              onclick: function () {
                var raw = BAO.storage.readAside(copy.key);
                if (raw === null) { app.renderView(); return; }
                BAO.toast.ok('Gesichert als ' + BAO.safeguard.saveRawAsFile(raw) + ' – die Datei liegt im Download-Ordner.',
                  { timeout: 7000 });
              }
            }),
            h('button.btn.btn--sm.btn--danger', {
              type: 'button', text: 'Löschen',
              onclick: function () {
                BAO.modal.confirm({
                  title: 'Beiseitegelegten Stand löschen?',
                  text: 'Der Stand vom ' + when + ' wird aus dem Speicher des Browsers entfernt.',
                  detail: 'Das lässt sich nicht rückgängig machen. Wer ihn noch brauchen könnte, sichert ihn vorher als Datei.',
                  confirmLabel: 'Löschen', danger: true
                }).then(function (confirmed) {
                  if (!confirmed) return;
                  BAO.storage.removeAside(copy.key);
                  // War der Speicher voll, ist jetzt wieder Platz für den Bestand.
                  BAO.store.flush();
                  BAO.toast.ok('Der beiseitegelegte Stand ist gelöscht.');
                  app.renderView();
                });
              }
            })
          );
        })
      )
    );
  }

  /* --- Beispieldaten ---------------------------------------------------------------- */

  function removeSamples() {
    var state = BAO.store.getState();
    var groups = BAO.stock.sampleGroups(state);
    if (!groups.length) return Promise.resolve(false);
    var content = BAO.stock.describeContent(BAO.stock.contentOfGroups(state, groups.map(function (g) { return g.id; })));
    return BAO.modal.confirm({
      title: 'Beispieldaten entfernen?',
      text: 'Entfernt ' + util.plural(groups.length, 'wird die Beispiel-Lerngruppe ', 'werden die Beispiel-Lerngruppen ')
        + groups.map(function (g) {
          var subject = select.subject(state, g.subjectId);
          return g.name + (subject ? ' (' + subject.name + ')' : '');
        }).join(' und ') + ' mit allem, was dazugehört.',
      detail: (content ? 'Betroffen: ' + content + '. ' : '')
        + 'Fächer und eigene Lerngruppen bleiben erhalten. Der Schritt lässt sich mit Strg + Z rückgängig machen.',
      confirmLabel: 'Beispiele entfernen', danger: true
    }).then(function (confirmed) {
      if (!confirmed) return false;
      BAO.store.commit('Beispieldaten entfernt', function (draft) { BAO.stock.removeSampleData(draft); });
      BAO.toast.undoable('Die Beispieldaten sind entfernt.');
      return true;
    });
  }

  function exportCsv(ctx) {
    if (!ctx.group) return;
    var lexemes = select.lexemesOfGroup(BAO.store.getState(), ctx.group.id);
    if (!lexemes.length) { BAO.toast.error('Diese Lerngruppe hat noch keinen Wortschatz.'); return; }
    var csv = BAO.csv.lexemesToCsv(lexemes);
    var name = 'wortschatz_' + util.fold(ctx.subject.name).slice(0, 3) + '_' + util.fold(ctx.group.name) + '.csv';
    // Byte Order Mark, damit Excel die Umlaute richtig erkennt.
    util.downloadText(name, '\uFEFF' + csv, 'text/csv');
    BAO.toast.ok(lexemes.length + ' Einträge als CSV gespeichert.');
  }

  /* --- Import einer Sicherung --------------------------------------------------- */

  function countRow(label, before, after) {
    return h('tr', {},
      h('td', { text: label }),
      h('td', { text: String(before) }),
      h('td', { text: String(after) }),
      h('td', { text: (after - before >= 0 ? '+' : '') + (after - before) })
    );
  }

  /** „46 Striche für 2 Whiteboards“ – found: das Ergebnis von backup.inkFrom. */
  function inkSummary(found) {
    return found.strokes.toLocaleString('de-DE') + ' ' + util.plural(found.strokes, 'Strich', 'Striche')
      + ' für ' + (found.boards === 1 ? 'ein Whiteboard' : found.boards + ' Whiteboards');
  }

  /** Setzt die Striche aus einer Datei in die betroffenen Whiteboards ein – und sonst nichts. */
  function takeInk(found) {
    // Erst jetzt endet ein Anhalten: Der unveränderte Stand wandert beiseite, und es wird wieder gespeichert.
    if (BAO.store.hold()) BAO.store.resolveHold();
    BAO.store.commit('Handschrift aus Sicherungsdatei übernommen', function (draft) {
      draft.whiteboards.forEach(function (wb) {
        if (found.ink[wb.id]) wb.strokes = found.ink[wb.id];
      });
    });
  }

  function showImportDialog(result) {
    var state = BAO.store.getState();
    var incoming = result.incoming;
    var before = BAO.backup.counts(state);
    var after = BAO.backup.counts(incoming);

    // Whiteboards, die hier leer sind und in der Datei nicht – etwa, nachdem der Browser seine Datenbank
    // geleert hat. Zusammenführen brächte ihre Striche nicht zurück, solange der Stand hier nicht älter
    // ist. Dafür gibt es den dritten Weg: nur die Handschrift.
    var held = BAO.store.hold();
    var inkOnly = (!held || held.reason === 'repaired') ? BAO.backup.inkFrom(state, incoming) : null;
    if (inkOnly && !inkOnly.strokes) inkOnly = null;

    var table = h('table.mini', {},
      h('thead', {}, h('tr', {},
        h('th', { text: 'Inhalt' }), h('th', { text: 'jetzt' }),
        h('th', { text: 'in der Datei' }), h('th', { text: 'Differenz' })
      )),
      h('tbody', {},
        Object.keys(BAO.backup.COUNT_LABELS).map(function (key) {
          return countRow(BAO.backup.COUNT_LABELS[key], before[key], after[key]);
        })
      )
    );

    return BAO.modal.open({
      title: 'Sicherung einlesen',
      subtitle: result.meta.exportedAt
        ? 'Erstellt am ' + util.formatDateTime(result.meta.exportedAt)
          + (result.meta.appVersion ? ' mit Version ' + result.meta.appVersion : '')
        : 'Herkunft der Datei unbekannt.',
      width: '640px',
      dismissable: true,
      body: h('div.stack', {},
        h('div.table-wrap', {}, table),
        result.meta.migrations && result.meta.migrations.length
          ? h('div.note', { text: 'Die Datei wurde auf die aktuelle Datenversion angehoben: ' + result.meta.migrations.join('; ') })
          : null,
        result.warnings.length
          ? h('div.note.note--warn', {}, h('strong', { text: 'Hinweise beim Prüfen:' }),
            h('ul', {}, result.warnings.slice(0, 6).map(function (w) { return h('li', { text: w }); })))
          : null,
        inkOnly
          ? h('div.note', { dataset: { inkOnly: String(inkOnly.strokes) } },
            h('strong', { text: 'Leere Whiteboards: ' }),
            'Die Datei enthält ' + inkSummary(inkOnly) + ', '
              + (inkOnly.boards === 1 ? 'das hier leer ist' : 'die hier leer sind')
              + '. „Nur die Handschrift übernehmen“ setzt allein diese Striche ein – alles andere bleibt, wie es jetzt ist.')
          : null,
        h('div.stack.stack--tight', {},
          h('strong', { text: 'Wie sollen die Daten übernommen werden?' }),
          h('div.note', {
            text: 'Zusammenführen: Vorhandenes bleibt erhalten, Neues kommt hinzu, bei gleicher Kennung gewinnt '
              + 'der jüngere Stand. Wiederherstellen: Der jetzige Bestand wird vollständig ersetzt.'
          }),
          h('span.hint', { text: 'Beides lässt sich mit Strg + Z rückgängig machen; zusätzlich wird eine Sicherheitskopie abgelegt.' })
        )
      ),
      actions: [
        { label: 'Abbrechen', value: null, kind: 'ghost' }
      ].concat(inkOnly ? [{
        label: 'Nur die Handschrift übernehmen',
        onSelect: function () {
          takeInk(inkOnly);
          BAO.toast.undoable('Handschrift übernommen: ' + inkSummary(inkOnly) + '.', { timeout: 12000 });
          return true;
        }
      }] : [], [
        {
          label: 'Zusammenführen', kind: 'primary',
          onSelect: function () {
            var merged = BAO.backup.merge(BAO.store.getState(), incoming);
            var lines = BAO.backup.summariseReport(merged.report);
            // Der zusammengeführte Bestand steht so in keiner Sicherungsdatei.
            if (lines.length && !merged.state.meta.unsavedSince) merged.state.meta.unsavedSince = util.nowISO();
            BAO.store.replaceState(merged.state, 'Sicherung zusammengeführt');
            BAO.toast.undoable(lines.length ? 'Zusammengeführt – ' + lines.join(', ') : 'Nichts Neues gefunden.', { timeout: 12000 });
            return true;
          }
        },
        {
          label: 'Wiederherstellen (ersetzen)', kind: 'danger',
          onSelect: function () {
            return BAO.modal.confirm({
              title: 'Bestand wirklich ersetzen?',
              text: 'Der jetzige Bestand wird durch den Inhalt der Datei ersetzt.',
              detail: 'Eine Sicherheitskopie des jetzigen Standes wird angelegt, und der Schritt lässt sich rückgängig machen.',
              confirmLabel: 'Ersetzen', danger: true
            }).then(function (confirmed) {
              if (!confirmed) return false;
              restoreIncoming(result);
              BAO.toast.undoable('Bestand aus der Sicherung wiederhergestellt.', { timeout: 12000 });
              return true;
            });
          }
        }
      ])
    });
  }

  function showRejectedFile(result) {
    return BAO.modal.open({
      title: 'Diese Datei kann nicht eingelesen werden',
      width: '520px',
      body: h('div.stack', {},
        h('div.note.note--danger', {}, h('ul', {}, result.errors.map(function (e) { return h('li', { text: e }); }))),
        h('p', { text: 'Der vorhandene Bestand wurde nicht verändert.' })
      ),
      actions: [{ label: 'Verstanden', value: null, kind: 'primary' }]
    });
  }

  /** Der Bestand entspricht nach dem Wiederherstellen genau der Datei. */
  function restoreIncoming(result) {
    var incoming = result.incoming;
    if (!incoming.meta.lastBackupAt && result.meta.exportedAt) incoming.meta.lastBackupAt = result.meta.exportedAt;
    incoming.meta.unsavedSince = '';
    incoming.meta.changedAt = incoming.meta.changedAt || '';
    BAO.store.replaceState(incoming, 'Sicherung wiederhergestellt');
  }

  /**
   * Eine „unverändert“ gesicherte Datei kann statt der Striche nur den
   * Verweis auf die Datenbank dieses Browsers tragen – etwa, wenn eine ältere
   * Programmdatei sie geschrieben hat. Liegen die Striche hier noch, kommen
   * sie dazu. Sonst bleibt der Text, wie er ist, und die Prüfung der Datei
   * sagt, was fehlt.
   */
  function withLocalInk(text) {
    return BAO.store.completeRaw(text).then(function (complete) {
      return complete.ink === 'ok' ? complete.text : text;
    }, function () { return text; });
  }

  function handleBackupFile(file) {
    if (!file) return;
    util.readFileAsText(file).then(withLocalInk).then(function (text) {
      var result = BAO.backup.analyse(text, BAO.store.getState());
      if (!result.ok) { showRejectedFile(result); return; }
      showImportDialog(result);
    }).catch(function (err) {
      BAO.toast.error('Die Datei konnte nicht gelesen werden: ' + err.message);
    });
  }

  /**
   * Setzt eine Sicherungsdatei an die Stelle des Bestands – ohne die Frage
   * nach dem Zusammenführen. Gedacht für den Start mit einem beschädigten
   * Bestand: Dort gibt es nichts, womit sich zusammenführen ließe.
   * @returns {Promise<boolean>} true, wenn die Datei eingelesen wurde
   */
  function restoreBackupFile(file) {
    if (!file) return Promise.resolve(false);
    return util.readFileAsText(file).then(withLocalInk).then(function (text) {
      var result = BAO.backup.analyse(text, BAO.store.getState());
      if (!result.ok) { showRejectedFile(result); return false; }
      var content = BAO.stock.describeContent(Object.assign({}, result.meta.counts, { units: 0 }));
      return BAO.modal.confirm({
        title: 'Diese Sicherungsdatei einlesen?',
        text: (result.meta.exportedAt ? 'Erstellt am ' + util.formatDateTime(result.meta.exportedAt) + '. ' : '')
          + (content ? 'Sie enthält: ' + content + '.' : 'Sie enthält noch keine eigenen Inhalte.'),
        detail: 'Der Inhalt der Datei wird zum Bestand dieser App.'
          + (result.warnings.length ? ' Hinweis beim Prüfen: ' + result.warnings[0] : ''),
        confirmLabel: 'Einlesen'
      }).then(function (confirmed) {
        if (!confirmed) return false;
        restoreIncoming(result);
        BAO.toast.ok('Bestand aus der Sicherungsdatei wiederhergestellt.', { timeout: 7000 });
        return true;
      });
    }).catch(function (err) {
      BAO.toast.error('Die Datei konnte nicht gelesen werden: ' + err.message);
      return false;
    });
  }

  /**
   * Holt nur die Handschrift aus einer Sicherungsdatei – für Whiteboards,
   * deren Striche in der Datenbank des Browsers nicht mehr zu finden sind.
   * Alles andere im Bestand bleibt, wie es ist.
   * @returns {Promise<boolean>} true, wenn Striche übernommen wurden
   */
  function restoreInkFromFile(file) {
    if (!file) return Promise.resolve(false);
    return util.readFileAsText(file).then(withLocalInk).then(function (text) {
      var result = BAO.backup.analyse(text, BAO.store.getState());
      if (!result.ok) { showRejectedFile(result); return false; }
      var held = BAO.store.hold();
      var found = BAO.backup.inkFrom(BAO.store.getState(), result.incoming, held ? held.inkLost : null);
      if (!found.strokes) {
        return BAO.modal.open({
          title: 'Diese Datei bringt die Handschrift nicht zurück',
          width: '520px',
          body: h('div.stack', {},
            h('p', { text: 'Sie enthält keine Striche für die betroffenen Whiteboards. Der Bestand wurde nicht verändert.' }),
            h('p.hint', { text: 'Vielleicht gibt es eine jüngere Sicherungsdatei – etwa im Ordner, in den die App von selbst sichert.' })),
          actions: [{ label: 'Verstanden', value: null, kind: 'primary' }]
        }).then(function () { return false; });
      }
      var summary = inkSummary(found);
      return BAO.modal.confirm({
        title: 'Handschrift aus dieser Datei übernehmen?',
        text: (result.meta.exportedAt ? 'Erstellt am ' + util.formatDateTime(result.meta.exportedAt) + '. ' : '')
          + 'Sie enthält ' + summary + '.'
          + (found.missing ? ' Für ' + (found.missing === 1 ? 'ein Whiteboard' : found.missing + ' Whiteboards')
            + ' hat sie keine Striche.' : ''),
        detail: 'Übernommen wird nur die Handschrift. Alles andere bleibt, wie es jetzt ist.',
        confirmLabel: 'Übernehmen'
      }).then(function (confirmed) {
        if (!confirmed) return false;
        takeInk(found);
        BAO.toast.ok('Handschrift übernommen: ' + summary + '.', { timeout: 8000 });
        return true;
      });
    }).catch(function (err) {
      BAO.toast.error('Die Datei konnte nicht gelesen werden: ' + err.message);
      return false;
    });
  }

  /* --- CSV-Import ---------------------------------------------------------------- */

  function showCsvDialog(text, ctx) {
    if (!BAO.csv.parse(text).rows.length) { BAO.toast.error('Die CSV-Datei enthält keine Daten.'); return; }

    // Sprache und Name des Fachs helfen bei Überschriften wie „Französisch;Deutsch“.
    var context = { lang: BAO.lang.ofSubject(ctx.subject), subjectName: ctx.subject.name };
    var detected = BAO.csv.detectDelimiter(text);
    var plan = { delimiter: detected, hasHeader: false, header: [], dataRows: [], mapping: {}, skipDuplicates: true };

    /* Liest die Datei mit diesem Trennzeichen neu. hasHeader: true/false legt
       fest, ob die erste Zeile Überschrift ist; ohne Angabe entscheidet die App. */
    function read(delimiter, hasHeader) {
      var rows = BAO.csv.parse(text, delimiter).rows;
      var first = rows[0] || [];
      var width = rows.reduce(function (max, row) { return Math.max(max, row.length); }, 0);
      plan.delimiter = delimiter;
      plan.hasHeader = hasHeader === undefined ? BAO.csv.looksLikeHeader(first, context) : hasHeader;
      plan.header = [];
      for (var i = 0; i < width; i++) {
        plan.header.push(plan.hasHeader && first[i] ? first[i] : 'Spalte ' + (i + 1));
      }
      plan.dataRows = plan.hasHeader ? rows.slice(1) : rows;
      if (plan.hasHeader) plan.mapping = BAO.csv.guessMapping(first, context);
      else plan.mapping = width > 1 ? { term: 0, translation: 1 } : { term: 0 };
    }

    function outcomeNow() {
      var state = BAO.store.getState();
      var unitId = util.$('select', fieldUnit).value;
      var unit = unitId ? select.unit(state, unitId) : null;
      return BAO.csv.toLexemes(plan.dataRows, plan.mapping, {
        subjectId: ctx.subject.id, groupId: ctx.group.id,
        status: util.$('select', fieldStatus).value,
        unitId: unitId, schoolYear: unit ? unit.schoolYear : ctx.group.schoolYear
      }, select.lexemesOfGroup(state, ctx.group.id), { skipDuplicates: plan.skipDuplicates });
    }

    var fieldStatus = ui.selectField({ label: 'Status für alle neuen Einträge', value: 'new', options: ui.statusOptions() });
    var fieldUnit = ui.selectField({
      label: 'Unterrichtsreihe', value: ctx.unit ? ctx.unit.id : '',
      options: ui.unitOptions(BAO.store.getState(), ctx.group.id)
    });

    var fieldDelimiter = ui.selectField({
      label: 'Trennzeichen', value: detected,
      options: BAO.csv.DELIMITERS.map(function (d) {
        return { value: d.char, label: d.label + (d.char === detected ? ' (erkannt)' : '') };
      }),
      onChange: function (value) { read(value); renderAll(); }
    });

    function checkRow(label, onChange) {
      var id = util.uid('chk');
      var box = h('input', { type: 'checkbox', id: id, onchange: function () { onChange(box.checked); } });
      var caption = h('label', { for: id, text: label });
      return { row: h('div.toggle-row', {}, box, caption), box: box, caption: caption };
    }
    var headerToggle = checkRow('Erste Zeile ist Überschrift', function (checked) {
      read(plan.delimiter, checked);
      renderAll();
    });
    var duplicateToggle = checkRow('Dubletten überspringen', function (checked) {
      plan.skipDuplicates = checked;
      renderSummary();
    });

    var mappingGrid = h('div.grid3');
    var previewWrap = h('div.table-wrap');
    var summary = h('div.note', { role: 'status' });

    function renderMapping() {
      util.clear(mappingGrid);
      Object.keys(BAO.csv.FIELD_LABELS).forEach(function (field) {
        var options = [{ value: '', label: '– nicht übernehmen –' }].concat(plan.header.map(function (name, index) {
          return { value: String(index), label: name };
        }));
        mappingGrid.appendChild(ui.selectField({
          label: BAO.csv.FIELD_LABELS[field] + (field === 'term' ? ' *' : ''),
          value: plan.mapping[field] === undefined ? '' : String(plan.mapping[field]),
          options: options,
          onChange: function (value) {
            if (value === '') delete plan.mapping[field];
            else plan.mapping[field] = parseInt(value, 10);
            renderPreview();
            renderSummary();
          }
        }));
      });
    }

    function renderPreview() {
      util.clear(previewWrap);
      var fields = Object.keys(BAO.csv.FIELD_LABELS).filter(function (key) {
        return plan.mapping[key] !== null && plan.mapping[key] !== undefined;
      });
      previewWrap.appendChild(h('table.mini', {},
        h('thead', {}, h('tr', {}, fields.map(function (f) { return h('th', { text: BAO.csv.FIELD_LABELS[f] }); }))),
        h('tbody', {}, plan.dataRows.slice(0, 5).map(function (row) {
          return h('tr', {}, fields.map(function (f) { return h('td', { text: row[plan.mapping[f]] || '' }); }));
        }))
      ));
    }

    function renderSummary() {
      var parts = [plan.dataRows.length + ' ' + util.plural(plan.dataRows.length, 'Zeile', 'Zeilen')];
      if (plan.mapping.term === undefined) {
        parts.push('noch keine Spalte für das Zielwort');
        duplicateToggle.row.hidden = true;
      } else {
        var outcome = outcomeNow();
        var doubles = outcome.duplicates.length;
        parts.push(outcome.entries.length + ' ' + util.plural(outcome.entries.length, 'wird', 'werden') + ' importiert');
        if (doubles) {
          parts.push(doubles + ' gibt es in der Lerngruppe oder weiter oben in der Datei schon');
        }
        if (outcome.skipped) parts.push(outcome.skipped + ' ohne Zielwort');
        duplicateToggle.row.hidden = !doubles;
        duplicateToggle.caption.textContent = 'Dubletten überspringen (' + doubles + ')';
      }
      summary.textContent = parts.join(' · ');
    }

    function renderAll() {
      headerToggle.box.checked = plan.hasHeader;
      duplicateToggle.box.checked = plan.skipDuplicates;
      renderMapping();
      renderPreview();
      renderSummary();
    }

    read(detected);
    renderAll();
    util.$('select', fieldStatus).addEventListener('change', renderSummary);

    return BAO.modal.open({
      title: 'CSV-Datei einlesen',
      subtitle: 'Trennzeichen, Überschrift und Spalten lassen sich vor dem Import prüfen.',
      width: '760px',
      body: h('div.stack', {},
        h('div.note', {
          text: 'Die Einträge werden der Lerngruppe ' + ctx.group.name + ' (' + ctx.subject.name + ') hinzugefügt.'
        }),
        h('div.grid2', {}, fieldDelimiter,
          h('div.field', { style: { 'justify-content': 'flex-end', 'padding-bottom': '9px' } }, headerToggle.row)),
        h('div.grid2', {}, fieldStatus, fieldUnit),
        summary,
        duplicateToggle.row,
        h('div.field', {}, h('label', { text: 'Vorschau' }), previewWrap),
        h('details.form-more', { open: true },
          h('summary', { text: 'Spaltenzuordnung prüfen' }),
          mappingGrid
        )
      ),
      actions: [
        { label: 'Abbrechen', value: null, kind: 'ghost' },
        {
          label: 'Einträge importieren', kind: 'primary',
          onSelect: function () {
            if (plan.mapping.term === undefined) {
              BAO.toast.error('Bitte eine Spalte für das Zielwort zuordnen.');
              return false;
            }
            var outcome = outcomeNow();
            var doubles = outcome.duplicates.length;
            if (!outcome.entries.length) {
              BAO.toast.error(doubles
                ? 'Alle Zeilen gibt es in dieser Lerngruppe schon. Ohne den Haken bei „Dubletten überspringen“ werden sie trotzdem importiert.'
                : 'Keine Zeile enthielt ein Zielwort.');
              return false;
            }

            BAO.store.commit(outcome.entries.length + ' Einträge importiert', function (draft) {
              outcome.entries.forEach(function (entry) { draft.lexemes.push(entry); });
            });
            var message = outcome.entries.length + ' ' + util.plural(outcome.entries.length, 'Eintrag', 'Einträge') + ' importiert.';
            if (doubles) {
              message += plan.skipDuplicates
                ? ' ' + doubles + ' ' + util.plural(doubles, 'Dublette', 'Dubletten') + ' übersprungen.'
                : ' ' + doubles + ' davon gibt es bereits ähnlich.';
            }
            if (outcome.skipped) message += ' ' + outcome.skipped + ' ' + util.plural(outcome.skipped, 'Zeile', 'Zeilen') + ' ohne Zielwort übersprungen.';
            BAO.toast.undoable(message, { timeout: 12000 });
            return true;
          }
        }
      ]
    });
  }

  function handleCsvFile(file, ctx) {
    if (!file) return;
    if (!ctx.group) { BAO.toast.error('Bitte zuerst eine Lerngruppe wählen.'); return; }
    util.readFileAsText(file).then(function (text) { showCsvDialog(text, ctx); })
      .catch(function (err) { BAO.toast.error('Die Datei konnte nicht gelesen werden: ' + err.message); });
  }

  /* --- Einstellungen -------------------------------------------------------------- */

  function settingsCard(state) {
    var levelGrid = h('div.grid2');
    schema.FIELDS.forEach(function (field) {
      var levelSelect = ui.selectField({
        value: String(state.settings.fieldLevels[field.key] === undefined ? field.level : state.settings.fieldLevels[field.key]),
        ariaLabel: 'Ab Stufe: ' + field.label,
        options: schema.LEVELS.map(function (l) { return { value: String(l.id), label: 'ab Stufe ' + l.id + ' (' + l.name + ')' }; }),
        onChange: function (value) {
          BAO.store.commit('Zuordnung der Unterstützungsstufen', function (draft) {
            draft.settings.fieldLevels[field.key] = parseInt(value, 10);
          });
          if (BAO.session.getState().active) BAO.session.setLevel(BAO.session.getState().level);
        }
      });
      levelSelect.style.width = 'auto';
      levelSelect.style.minWidth = '13rem';
      levelGrid.appendChild(h('div.row', {},
        h('span', { style: { flex: '1 1 auto', 'min-width': '8ch' }, text: field.label }),
        levelSelect
      ));
    });

    var scenes = h('div.row');
    (state.settings.scenes || []).forEach(function (scene) {
      scenes.appendChild(h('span.chip.chip--tag', {}, scene,
        h('button', {
          type: 'button', text: '×', 'aria-label': 'Szene entfernen: ' + scene,
          onclick: function () {
            BAO.store.commit('Szene entfernt', function (draft) {
              draft.settings.scenes = draft.settings.scenes.filter(function (s) { return s !== scene; });
            });
          }
        })
      ));
    });
    scenes.appendChild(h('button.btn.btn--sm', {
      type: 'button', text: '+ Szene',
      onclick: function () {
        BAO.modal.prompt({ title: 'Neue Unterrichtsszene', label: 'Bezeichnung', placeholder: 'z. B. Debatte' })
          .then(function (value) {
            if (!value) return;
            BAO.store.commit('Szene ergänzt', function (draft) {
              if (draft.settings.scenes.indexOf(value) < 0) draft.settings.scenes.push(value);
            });
          });
      }
    }));

    var functions = h('div.row');
    select.functions(state).forEach(function (fn) {
      functions.appendChild(h('span.chip.chip--tag', {}, fn.label,
        h('button', {
          type: 'button', text: '×', 'aria-label': 'Verwendung entfernen: ' + fn.label,
          onclick: function () {
            var used = state.starters.filter(function (s) { return s.functionId === fn.id; }).length;
            BAO.modal.confirm({
              title: 'Verwendung entfernen?',
              text: '„' + fn.label + '“ wird aus der Liste entfernt.',
              detail: used ? used + ' Satzanfänge verlieren ihre Zuordnung, bleiben aber erhalten.' : '',
              confirmLabel: 'Entfernen', danger: true
            }).then(function (confirmed) {
              if (!confirmed) return;
              BAO.store.commit('Funktion entfernt', function (draft) {
                draft.functions = draft.functions.filter(function (f) { return f.id !== fn.id; });
                draft.starters.forEach(function (s) { if (s.functionId === fn.id) s.functionId = ''; });
              });
            });
          }
        })
      ));
    });
    functions.appendChild(h('button.btn.btn--sm', {
      type: 'button', text: '+ Verwendung',
      onclick: function () {
        BAO.modal.prompt({ title: 'Neue Verwendung', label: 'Bezeichnung', placeholder: 'z. B. eine Vermutung äußern' })
          .then(function (value) {
            if (!value) return;
            BAO.store.commit('Funktion ergänzt', function (draft) {
              draft.functions.push({ id: util.uid('fn'), label: value, order: draft.functions.length });
            });
          });
      }
    }));

    return h('div.card', {},
      h('div.card__head', {}, h('h2', { text: 'Einstellungen' })),
      h('div.card__body.stack', {},
        h('div.field', {},
          h('label', { text: 'Welche Angaben ab welcher Unterstützungsstufe erscheinen' }),
          h('span.hint', { text: 'Gilt für alle Wortbanken. Im Unterricht lässt sich jede Angabe zusätzlich einzeln ein- und ausblenden.' }),
          levelGrid
        ),
        h('div.field', {}, h('label', { text: 'Unterrichtsszenen' }), scenes),
        h('div.field', {},
          h('label', { text: 'Verwendungen der Satzanfänge' }),
          h('span.hint', { text: 'Neue Bezeichnungen entstehen auch direkt beim Anlegen eines Satzanfangs.' }),
          functions)
      )
    );
  }

  /* --- Ansicht -------------------------------------------------------------------- */

  function render(host, context) {
    var state = context.state;
    var ctx = context.ctx;
    var app = context.app;
    var view = h('div.view');
    var storage = BAO.store.storageInfo();
    var totals = select.totals(state);
    var safety = BAO.storage.loadSafetyCopy();

    view.appendChild(h('div.view__head', {},
      h('div.view__title', {},
        h('h1', { text: 'Daten und Sicherung' }),
        h('span.sub', { text: 'Alles bleibt auf diesem Rechner. Exportieren, einlesen, einstellen.' })
      )
    ));

    var dropzone = h('div.dropzone', {},
      h('strong', { text: 'Sicherungsdatei hierher ziehen' }),
      h('p', { text: 'oder Datei auswählen (.json) – das Ablegen klappt überall im Fenster' }),
      h('button.btn', {
        type: 'button', text: 'Datei auswählen',
        onclick: function () { util.pickFile('application/json,.json').then(handleBackupFile); }
      })
    );
    ['dragenter', 'dragover'].forEach(function (type) {
      dropzone.addEventListener(type, function (event) {
        event.preventDefault();
        dropzone.classList.add('is-over');
      });
    });
    ['dragleave', 'drop'].forEach(function (type) {
      dropzone.addEventListener(type, function (event) {
        event.preventDefault();
        dropzone.classList.remove('is-over');
        if (type === 'drop' && event.dataTransfer.files && event.dataTransfer.files[0]) {
          handleBackupFile(event.dataTransfer.files[0]);
        }
      });
    });

    var grid = h('div.data-grid', {},
      h('div.card', {},
        h('div.card__head', {}, h('h2', { text: 'Sicherung erstellen' })),
        h('div.card__body.stack', {},
          backupNote(state),
          usageNote(storage),
          h('p', {
            text: 'Die Sicherungsdatei enthält alles in einer einzigen Datei: Fächer, Lerngruppen, Reihen, '
              + 'Wortschatz, Satzanfänge, Wortbanken, Tafeln, Whiteboards und Einstellungen. '
              + 'Mit ihr zieht der Bestand auch auf einen anderen Rechner um.'
          }),
          h('dl.kv', {},
            h('dt', { text: 'Fächer' }), h('dd', { text: String(totals.subjects) }),
            h('dt', { text: 'Lerngruppen' }), h('dd', { text: String(totals.groups) }),
            h('dt', { text: 'Wortschatz' }), h('dd', { text: String(totals.lexemes) }),
            h('dt', { text: 'Satzanfänge' }), h('dd', { text: String(totals.starters) }),
            h('dt', { text: 'Wortbanken' }), h('dd', { text: String(totals.banks) }),
            h('dt', { text: 'Tafeln' }), h('dd', { text: String(totals.boards) }),
            h('dt', { text: 'Whiteboards' }), h('dd', { text: String(totals.whiteboards) })
          ),
          h('button.btn.btn--primary.btn--wide', {
            type: 'button', title: 'Sicherungsdatei erstellen (Strg + S)', onclick: exportAll
          }, ui.icon('download', 16), 'Alle Daten exportieren'),
          h('span.hint', { text: 'Geht von überall mit Strg + S oder einem Klick auf den Sicherungsstand unten in der Fußzeile.' }),
          autoBackupBlock(app),
          h('button.btn.btn--wide', {
            type: 'button',
            text: ctx.group ? 'Wortschatz von ' + ctx.group.name + ' als CSV' : 'CSV-Export (Lerngruppe wählen)',
            disabled: ctx.group ? null : true,
            onclick: function () { exportCsv(ctx); }
          })
        )
      ),

      h('div.card', {},
        h('div.card__head', {}, h('h2', { text: 'Sicherung einlesen' })),
        h('div.card__body.stack', {},
          dropzone,
          h('p.hint', {
            text: 'Nach dem Prüfen entscheidest du: zusammenführen, vollständig wiederherstellen oder abbrechen.'
          }),
          safety
            ? h('div.note.note--warn', {},
              h('div', { text: 'Sicherheitskopie vorhanden vom ' + util.formatDateTime(safety.savedAt) + '.' }),
              h('button.btn.btn--sm', {
                type: 'button', text: 'Sicherheitskopie wiederherstellen',
                style: { 'margin-top': 'var(--sp-2)' },
                onclick: function () {
                  BAO.modal.confirm({
                    title: 'Sicherheitskopie wiederherstellen?',
                    text: 'Der jetzige Bestand wird durch den Stand vom ' + util.formatDateTime(safety.savedAt) + ' ersetzt.',
                    confirmLabel: 'Wiederherstellen', danger: true
                  }).then(function (confirmed) {
                    if (!confirmed) return null;
                    // Die Handschrift der Sicherheitskopie liegt in der Datenbank des Browsers.
                    return BAO.store.safetyCopy();
                  }).then(function (copy) {
                    if (!copy || !copy.state) return;
                    if (copy.ink === 'unavailable') {
                      // Wiederherstellen würde die Kopie ersetzen – und ihre Striche wären dann für immer verwaist.
                      BAO.toast.error('Die Handschrift der Sicherheitskopie liegt in der Datenbank des Browsers, und '
                        + 'die lässt sich gerade nicht lesen. Es wurde nichts geändert. Oft hilft es, alle Fenster der '
                        + 'App zu schließen und sie neu zu öffnen.', { timeout: 0 });
                      return;
                    }
                    var checked = schema.validateState(copy.state);
                    BAO.store.replaceState(checked.state, 'Sicherheitskopie wiederhergestellt');
                    if (copy.ink && copy.ink !== 'ok') {
                      BAO.toast.error('Sicherheitskopie wiederhergestellt – ihre Handschrift war in der Datenbank des '
                        + 'Browsers aber nicht mehr ' + (copy.ink === 'behind' ? 'vollständig ' : '') + 'zu finden. '
                        + '„Rückgängig“ holt den Stand von eben zurück.', { timeout: 0 });
                    } else {
                      BAO.toast.undoable('Sicherheitskopie wiederhergestellt.');
                    }
                  });
                }
              }))
            : null,
          asideNote(app)
        )
      ),

      h('div.card', {},
        h('div.card__head', {}, h('h2', { text: 'Wortschatzliste als CSV einlesen' })),
        h('div.card__body.stack', {},
          h('p', {
            text: 'Für vorhandene Listen aus Tabellenprogrammen. Trennzeichen, Überschrift und Spalten werden '
              + 'erkannt und lassen sich vor dem Import prüfen. Was es schon gibt, wird übersprungen.'
          }),
          h('button.btn.btn--wide', {
            type: 'button',
            text: ctx.group ? 'CSV-Datei auswählen' : 'Erst eine Lerngruppe wählen',
            disabled: ctx.group ? null : true,
            onclick: function () {
              util.pickFile('.csv,text/csv,text/plain').then(function (file) { handleCsvFile(file, ctx); });
            }
          }),
          h('span.hint', {
            text: 'Erkannte Spaltennamen: Zielwort, Artikel, Deutsch, Wortverbindung, Chunk, Erklärung, '
              + 'Beispiel, Aussprache, Thema, Tags, Niveau, Status – oder die Namen der Sprachen („Französisch“, „Deutsch“).'
          })
        )
      )
    );
    view.appendChild(grid);

    view.appendChild(h('div', { style: { 'margin-top': 'var(--sp-5)' } }, settingsCard(state)));

    /* --- Programminformationen ---------------------------------------------- */
    view.appendChild(h('div.card', { style: { 'margin-top': 'var(--sp-5)' } },
      h('div.card__head', {}, h('h2', { text: 'Über Boîte à Oublis' })),
      h('div.card__body', {},
        h('dl.kv', {},
          h('dt', { text: 'Version' }), h('dd', { text: schema.APP_VERSION }),
          h('dt', { text: 'Datenversion' }), h('dd', { text: String(state.schemaVersion) }),
          h('dt', { text: 'Speicherung' }), h('dd', {
            text: storage.available
              ? 'lokal im Browser (localStorage), etwa ' + Math.round(storage.bytes / 1024) + ' kB'
                + (storage.usage ? ' – rund ' + Math.max(1, Math.round(storage.usage.share * 100)) + ' % des üblichen Platzes' : '')
              : 'nicht verfügbar – bitte regelmäßig exportieren'
          }),
          h('dt', { text: 'Handschrift' }), h('dd', {}, inkPlace(storage)),
          h('dt', { text: 'Zuletzt gespeichert' }), h('dd', { text: util.formatDateTime(storage.savedAt) || '–' }),
          h('dt', { text: 'Datenschutz' }), h('dd', {
            text: 'Keine Konten, keine Server, keine Übertragung. Alles bleibt auf diesem Rechner.'
          }),
          h('dt', { text: 'Urheber' }), h('dd', { text: '© Florian Nowak' })
        ),
        h('div.row', { style: { 'margin-top': 'var(--sp-4)', 'flex-wrap': 'wrap' } },
          BAO.stock.hasSampleData(state) ? h('button.btn.btn--sm', {
            type: 'button', text: 'Beispieldaten entfernen',
            title: 'Entfernt die mitgelieferten Beispiel-Lerngruppen – Eigenes bleibt erhalten',
            onclick: removeSamples
          }) : null,
          h('button.btn.btn--danger.btn--sm', {
            type: 'button', text: 'Alle lokalen Daten zurücksetzen',
            onclick: function () {
              BAO.modal.confirm({
                title: 'Wirklich alles zurücksetzen?',
                text: 'Der gesamte lokale Bestand wird gelöscht und die Beispieldaten werden neu angelegt.',
                detail: 'Bitte vorher exportieren. Der Schritt lässt sich mit Strg + Z rückgängig machen.',
                confirmLabel: 'Zurücksetzen', danger: true
              }).then(function (confirmed) {
                if (!confirmed) return;
                var fresh = schema.emptyState();
                BAO.seed.fill(fresh);
                BAO.store.replaceState(fresh, 'Alles zurückgesetzt');
                BAO.toast.undoable('Zurückgesetzt – die Beispieldaten sind wieder da.');
                app.go('start');
              });
            }
          })
        )
      )
    ));

    host.appendChild(view);
  }

  BAO.views = BAO.views || {};
  BAO.views.data = {
    render: render, exportAll: exportAll, removeSamples: removeSamples, restoreInkFromFile: restoreInkFromFile,
    handleBackupFile: handleBackupFile, restoreBackupFile: restoreBackupFile, handleCsvFile: handleCsvFile
  };
})(window.BAO = window.BAO || {});
