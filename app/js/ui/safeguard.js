/* ==========================================================================
   Schutz des Bestands
   Hier steht alles, was die Lehrkraft erfahren muss, bevor Daten verloren
   gehen könnten – und was sie dann tun kann:

     – die bleibende Meldung, wenn nicht gespeichert wird (voller Speicher,
       angehaltener Speicher). Sie bleibt stehen, bis es wieder klappt, und
       ist auch im Vollbild des Whiteboards zu sehen.
     – die Rückfragen, wenn der abgelegte Bestand beschädigt, teilweise
       unlesbar oder aus einer neueren Programmversion ist, und wenn ein
       zweites Fenster dazwischengeschrieben hat.
     – die Datei, die einspringt, wenn für eine zugesagte Kopie im
       Browserspeicher kein Platz ist.

   Der Speicher selbst (core/store.js) kennt keine Oberfläche; er meldet
   über „bao:storage“ und „bao:incident“, was geschehen ist.
   ========================================================================== */
(function (BAO) {
  'use strict';

  var util = BAO.util;
  var h = util.h;

  /* --- Dateien ---------------------------------------------------------------------- */

  function fileStamp() {
    var d = new Date();
    function two(n) { return String(n).padStart(2, '0'); }
    return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate())
      + '_' + two(d.getHours()) + two(d.getMinutes());
  }

  function isReadable(raw) {
    try {
      var data = JSON.parse(raw);
      return !!data && typeof data === 'object' && !Array.isArray(data);
    } catch (err) { return false; }
  }

  /**
   * Lädt einen abgelegten Stand unverändert herunter. Ein lesbarer Stand ist
   * eine gewöhnliche .json-Datei und lässt sich unter „Daten“ wieder
   * einlesen; ein unlesbarer bekommt die Endung .txt, damit ihn niemand für
   * eine Sicherungsdatei hält.
   *
   * Liegt die Handschrift dieses Stands in der Datenbank des Browsers, kommt
   * sie mit in die Datei (BAO.store.completeRaw) – die Datei entsteht dann
   * einen Augenblick später, ihr Name steht sofort fest.
   */
  function saveRawAsFile(raw, word) {
    var readable = isReadable(raw);
    var name = 'boite-a-oublis_' + (word || (readable ? 'unveraendert' : 'beschaedigt')) + '_' + fileStamp()
      + (readable ? '.json' : '.txt');
    var type = readable ? 'application/json' : 'text/plain';
    BAO.store.completeRaw(raw).then(function (complete) {
      util.downloadText(name, complete.text, type);
      if (complete.ink === 'behind') {
        BAO.toast.error('In der Datei ' + name + ' fehlen die zuletzt gezeichneten Striche: Sie waren in der '
          + 'Datenbank des Browsers nicht angekommen.', { timeout: 0 });
      } else if (complete.ink && complete.ink !== 'ok') {
        BAO.toast.error('Die Datei ' + name + ' enthält keine Handschrift: Sie ließ sich nicht aus der Datenbank '
          + 'des Browsers lesen.', { timeout: 0 });
      }
    }, function (err) {
      console.error('Der Stand ließ sich nicht vervollständigen:', err);
      util.downloadText(name, raw, type);
    });
    return name;
  }

  function sizeLabel(chars) {
    if (chars >= 1024 * 1024) return (Math.round(chars / (1024 * 1024) * 10) / 10).toLocaleString('de-DE') + ' Mio. Zeichen';
    return Math.max(1, Math.round(chars / 1024)).toLocaleString('de-DE') + ' Tsd. Zeichen';
  }

  /* --- Bleibende Meldung ---------------------------------------------------------------- */

  var SNOOZE_MS = 3 * 60 * 1000;
  var alarm = { node: null, key: '', shown: '', snoozedKey: '', snoozedUntil: 0, note: '' };

  /* Im Vollbild sieht man nur, was im Vollbild-Element liegt – und auf dem
     Whiteboard wird dort eine ganze Stunde geschrieben. Auf die Leinwand der
     Projektion gehört die Meldung dagegen nicht: Dort bleibt sie im Rahmen
     der App und ist nach dem Vollbild wieder da. */
  function alarmHost() {
    var full = document.fullscreenElement;
    if (full && full !== document.documentElement && !(full.classList && full.classList.contains('stage-overlay'))) return full;
    return document.getElementById('alarm-slot') || document.body;
  }

  function placeAlarm() {
    if (!alarm.node) return;
    var host = alarmHost();
    if (alarm.node.parentNode !== host) host.appendChild(alarm.node);
  }

  function removeAlarm() {
    if (alarm.node && alarm.node.parentNode) alarm.node.parentNode.removeChild(alarm.node);
    alarm.node = null;
    alarm.key = '';
    alarm.shown = '';
    alarm.note = '';
  }

  function backupFromAlarm() {
    // Hier zählt die Datei in der Hand – auch wenn sonst ein Ordner bedient wird.
    BAO.app.backupNow({ download: true });
    alarm.note = 'Sicherungsdatei erstellt um ' + new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr.';
    renderAlarm(BAO.store.storageInfo());
  }

  function describeAlarm(info) {
    if (!info) return null;
    if (info.state === 'error') {
      var full = info.kind === 'quota';
      return {
        key: 'error:' + info.kind,
        strong: full ? 'Der Speicher des Browsers ist voll.' : 'Der Browser konnte nicht speichern.',
        text: ' Was du jetzt änderst, ist nicht gespeichert und geht beim Schließen verloren.',
        actions: [
          { label: 'Sicherungsdatei erstellen', primary: true, run: backupFromAlarm },
          full ? { label: 'Platz schaffen', run: function () { BAO.app.go('daten'); } } : null
        ]
      };
    }
    if (info.state === 'hold') {
      // Solange die Rückfrage offen vor einem steht, sagt sie alles selbst.
      if (holdDialog) return null;
      var trouble = inkTrouble(BAO.store.hold());
      var reasons = {
        corrupt: 'Der gespeicherte Bestand lässt sich nicht lesen.',
        repaired: trouble === 'unavailable' ? 'Die Handschrift lässt sich gerade nicht lesen.'
          : (trouble === 'missing' ? 'Die Handschrift ist nicht mehr zu finden.' : 'Der gespeicherte Bestand war teilweise beschädigt.'),
        newer: 'Der Bestand stammt aus einer neueren Programmversion.',
        conflict: 'Ein anderes Fenster hat den Bestand geändert.',
        foreign: 'Der Bestand wurde in einem anderen Fenster geändert.'
      };
      return {
        key: 'hold:' + info.kind,
        strong: 'In diesem Fenster wird nichts gespeichert.',
        text: ' ' + (reasons[info.kind] || ''),
        actions: [{ label: 'Einzelheiten', primary: true, run: showHoldDialog }]
      };
    }
    return null;
  }

  function renderAlarm(info) {
    var spec = describeAlarm(info);
    if (!spec) { removeAlarm(); return; }
    if (alarm.snoozedKey === spec.key && Date.now() < alarm.snoozedUntil) { removeAlarm(); return; }
    if (alarm.key !== spec.key) alarm.note = '';
    // Jeder Speicherversuch meldet sich erneut. Steht die Meldung schon so
    // da, bleibt sie stehen – samt Fokus auf ihren Schaltflächen.
    var shown = spec.key + '|' + alarm.note;
    if (alarm.node && alarm.shown === shown) { placeAlarm(); return; }
    alarm.shown = shown;

    var node = h('div.alarm', { role: 'alert', dataset: { alarm: spec.key } },
      h('span.alarm__text', {},
        h('strong', { text: spec.strong }), spec.text,
        alarm.note ? h('span.alarm__note', { text: ' ' + alarm.note }) : null),
      h('span.alarm__actions', {},
        spec.actions.filter(Boolean).map(function (action) {
          return h('button.btn.btn--sm' + (action.primary ? '.btn--primary' : ''), {
            type: 'button', text: action.label, onclick: action.run
          });
        }),
        h('button.btn.btn--sm.btn--icon', {
          type: 'button', text: '×', 'aria-label': 'Meldung für einige Minuten ausblenden',
          title: 'Für einige Minuten ausblenden',
          onclick: function () {
            alarm.snoozedKey = spec.key;
            alarm.snoozedUntil = Date.now() + SNOOZE_MS;
            removeAlarm();
          }
        })
      )
    );
    if (alarm.node && alarm.node.parentNode) alarm.node.parentNode.replaceChild(node, alarm.node);
    alarm.node = node;
    alarm.key = spec.key;
    placeAlarm();
  }

  /* --- Rückfragen zum angehaltenen Speicher ------------------------------------------------ */

  var holdDialog = null;          // { reason, close } – die gerade offene Rückfrage

  function closeHoldDialog() {
    if (!holdDialog) return;
    var open = holdDialog;
    holdDialog = null;
    open.close(null);
  }

  /* Eine Rückfrage, die niemand sieht, hilft nicht: Dialoge liegen außerhalb
     des Vollbild-Elements. */
  function leaveFullscreen() {
    if (!document.fullscreenElement || !document.exitFullscreen) return;
    try {
      var promise = document.exitFullscreen();
      if (promise && promise.catch) promise.catch(function () { /* egal */ });
    } catch (err) { /* egal */ }
  }

  function openHoldDialog(reason, config) {
    var body = config.body;
    config.dismissable = false;
    config.guard = false;
    config.body = function (api) {
      holdDialog = { reason: reason, close: api.close };
      return typeof body === 'function' ? body(api) : body;
    };
    var closed = BAO.modal.open(config).then(function (value) {
      if (holdDialog && holdDialog.reason === reason) holdDialog = null;
      renderAlarm(BAO.store.storageInfo());
      return value;
    });
    renderAlarm(BAO.store.storageInfo());
    return closed;
  }

  function downloadHeld(word) {
    var raw = BAO.store.heldRaw();
    if (!raw) return;
    var name = saveRawAsFile(raw, word);
    BAO.toast.ok('Gesichert als ' + name + ' – die Datei liegt im Download-Ordner.', { timeout: 7000 });
  }

  function afterResolve() {
    renderAlarm(BAO.store.storageInfo());
    BAO.app.scheduleRender();
  }

  /* Der abgelegte Bestand ist nicht lesbar. */
  function corruptDialog(info) {
    openHoldDialog('corrupt', {
      title: 'Der gespeicherte Bestand lässt sich nicht lesen',
      subtitle: 'Es wurde nichts überschrieben und nichts gelöscht.',
      width: '620px',
      body: h('div.stack', {},
        h('p', {
          text: 'Die Daten dieser App im Speicher des Browsers sind beschädigt (' + sizeLabel(info.size) + '). '
            + 'Du siehst deshalb gerade einen frischen Bestand mit den Beispieldaten. Abgelegt wird er erst, '
            + 'wenn du entschieden hast, wie es weitergeht.'
        }),
        h('div.note', {},
          h('strong', { text: 'Am sichersten: ' }),
          'eine Sicherungsdatei einlesen. Sie tritt vollständig an die Stelle des beschädigten Bestands.'),
        h('p.hint', {
          text: 'Die beschädigten Daten gehen in keinem Fall verloren: Sie werden unter „Daten“ beiseitegelegt '
            + 'und lassen sich schon jetzt als Datei sichern.'
        })
      ),
      actions: [
        {
          label: 'Beschädigte Daten als Datei sichern', kind: 'ghost',
          onSelect: function () { downloadHeld('beschaedigt'); return false; }
        },
        {
          label: 'Neu beginnen',
          onSelect: function () {
            var result = BAO.store.resolveHold();
            afterResolve();
            if (result && result.kept) {
              BAO.toast.ok('Neu begonnen. Die beschädigten Daten liegen unter „Daten“ bei den beiseitegelegten Ständen.',
                { timeout: 9000 });
            }
            return true;
          }
        },
        {
          label: 'Sicherungsdatei einlesen', kind: 'primary',
          onSelect: function (api) {
            // Der Dialog bleibt stehen, bis wirklich eine Datei eingelesen ist –
            // wer die Dateiauswahl abbricht, steht nicht ohne Rückfrage da.
            util.pickFile('application/json,.json').then(function (file) {
              if (!file) return false;
              return BAO.views.data.restoreBackupFile(file);
            }).then(function (restored) {
              if (!restored) return;
              api.close('restored');
              afterResolve();
            });
            return false;
          }
        }
      ]
    });
  }

  /* --- Nur die Handschrift fehlt -------------------------------------------------------------
     Die Striche liegen in der Datenbank des Browsers, alles andere im lokalen
     Speicher. Antwortet die Datenbank nicht oder ist sie geleert, ist der
     Bestand nicht „beschädigt“ – und die Rückfrage sagt, was wirklich los ist
     und was am ehesten hilft. */

  /** 'unavailable' | 'missing', wenn beim Start nur die Handschrift fehlt – sonst ''. */
  function inkTrouble(info) {
    if (!info || info.reason !== 'repaired' || !info.inkOnly) return '';
    return info.ink === 'unavailable' || info.ink === 'missing' ? info.ink : '';
  }

  function warningList(info) {
    return h('div.note.note--warn', {},
      h('ul', {}, info.warnings.slice(0, 4).map(function (warning) { return h('li', { text: warning }); })));
  }

  function continueWithoutInk() {
    var result = BAO.store.resolveHold();
    afterResolve();
    if (result && result.kept) {
      BAO.toast.ok('Der Bestand ist ohne die Handschrift gespeichert. Der unveränderte Stand liegt unter „Daten“ '
        + 'bei den beiseitegelegten Ständen. Aus einer Sicherungsdatei lässt sich die Handschrift auch später '
        + 'holen: unter „Daten“ beim Einlesen der Datei.', { timeout: 12000 });
    }
    return true;
  }

  /* Die Datenbank antwortet nicht. Meist ist nach dem Neuladen alles wieder da. */
  function inkUnavailableDialog(info) {
    openHoldDialog('repaired', {
      title: 'Die Handschrift lässt sich gerade nicht lesen',
      subtitle: 'Noch ist nichts überschrieben.',
      width: '620px',
      initialFocus: '.modal__foot .btn--primary',
      body: h('div.stack', {},
        h('p', {
          text: 'Wörter, Tafeln und Einstellungen sind vollständig da. Die Striche der Whiteboards liegen in der '
            + 'Datenbank des Browsers – und die antwortet im Augenblick nicht:'
        }),
        warningList(info),
        h('p', {
          text: 'Wer trotzdem weiterarbeitet, hat leere Whiteboards vor sich. Der unveränderte Stand wird dabei unter '
            + '„Daten“ beiseitegelegt; über ihn bleiben die Striche erreichbar, sobald die Datenbank wieder antwortet.'
        })
      ),
      actions: [
        { label: 'Erst ansehen', value: 'later' },
        { label: 'Ohne die Handschrift weiterarbeiten', kind: 'ghost', onSelect: continueWithoutInk },
        { label: 'Neu laden', kind: 'primary', onSelect: function () { window.location.reload(); return false; } }
      ]
    });
  }

  /* Die Datenbank ist da, die Striche sind es nicht mehr. Zurück bringt sie eine Sicherungsdatei. */
  function inkMissingDialog(info) {
    openHoldDialog('repaired', {
      title: 'Die Handschrift ist nicht mehr zu finden',
      subtitle: 'Noch ist nichts überschrieben.',
      width: '620px',
      initialFocus: '.modal__foot .btn--primary',
      body: h('div.stack', {},
        h('p', {
          text: 'Wörter, Tafeln und Einstellungen sind vollständig da. Die Striche der Whiteboards lagen in der '
            + 'Datenbank des Browsers – dort sind sie nicht mehr:'
        }),
        warningList(info),
        h('p', {
          text: 'Das geschieht, wenn Browserdaten gelöscht wurden oder der Browser bei knappem Speicherplatz '
            + 'aufgeräumt hat.'
        }),
        h('div.note', {},
          h('strong', { text: 'So kommt sie zurück: ' }),
          'mit einer Sicherungsdatei. Übernommen wird daraus nur die Handschrift der betroffenen Whiteboards – '
            + 'alles andere bleibt, wie es jetzt ist.')
      ),
      actions: [
        { label: 'Erst ansehen', value: 'later' },
        { label: 'Ohne die Handschrift weiterarbeiten', kind: 'ghost', onSelect: continueWithoutInk },
        {
          label: 'Handschrift aus einer Sicherungsdatei holen', kind: 'primary',
          onSelect: function (api) {
            // Der Dialog bleibt stehen, bis wirklich etwas übernommen ist.
            util.pickFile('application/json,.json').then(function (file) {
              if (!file) return false;
              return BAO.views.data.restoreInkFromFile(file);
            }).then(function (restored) {
              if (!restored) return;
              api.close('restored');
              afterResolve();
            });
            return false;
          }
        }
      ]
    });
  }

  /* Der abgelegte Bestand war lesbar, aber nur nach Reparaturen. */
  function repairedDialog(info) {
    var trouble = inkTrouble(info);
    if (trouble === 'unavailable') { inkUnavailableDialog(info); return; }
    if (trouble === 'missing') { inkMissingDialog(info); return; }
    var shown = info.warnings.slice(0, 8);
    var more = info.warnings.length - shown.length;
    openHoldDialog('repaired', {
      title: 'Der gespeicherte Bestand war teilweise beschädigt',
      subtitle: 'Noch ist nichts überschrieben.',
      width: '620px',
      body: h('div.stack', {},
        h('p', { text: 'Beim Laden musste die App Teile des Bestands reparieren:' }),
        h('div.note.note--warn', {},
          h('ul', {}, shown.map(function (warning) { return h('li', { text: warning }); }),
            more > 0 ? h('li', { text: '… und ' + more + ' weitere ' + util.plural(more, 'Reparatur', 'Reparaturen') + '.' }) : null)),
        h('p', {
          text: 'Du siehst jetzt den reparierten Bestand. Fehlt darin etwas, hilft der unveränderte Stand: '
            + 'Er wird beim Weiterarbeiten unter „Daten“ beiseitegelegt und lässt sich schon jetzt als Datei sichern. '
            + 'Eine ältere Sicherungsdatei kannst du danach unter „Daten“ einlesen.'
        })
      ),
      actions: [
        {
          label: 'Unveränderten Stand als Datei sichern', kind: 'ghost',
          onSelect: function () { downloadHeld('unveraendert'); return false; }
        },
        { label: 'Erst ansehen', value: 'later' },
        {
          label: 'Mit dem reparierten Bestand weiterarbeiten', kind: 'primary',
          onSelect: function () {
            var result = BAO.store.resolveHold();
            afterResolve();
            if (result && result.kept) {
              BAO.toast.ok('Der reparierte Bestand ist gespeichert. Der unveränderte Stand liegt unter „Daten“ '
                + 'bei den beiseitegelegten Ständen.', { timeout: 9000 });
            }
            return true;
          }
        }
      ]
    });
  }

  /* Der abgelegte Bestand stammt aus einer neueren Programmversion. */
  function newerDialog(info) {
    openHoldDialog('newer', {
      title: 'Dieser Bestand stammt aus einer neueren Programmversion',
      subtitle: 'Der Bestand hat die Datenversion ' + info.version + '. Diese Programmdatei (Version '
        + BAO.schema.APP_VERSION + ') kennt nur Datenversion ' + BAO.schema.SCHEMA_VERSION + '.',
      width: '620px',
      body: h('div.stack', {},
        h('p', {
          text: 'Damit nichts verloren geht, speichert dieses Fenster nichts. Du kannst alles ansehen und '
            + 'projizieren. Änderungen gelten aber nur, bis das Fenster geschlossen wird.'
        }),
        h('div.note', {},
          h('strong', { text: 'So geht es weiter: ' }),
          'die neuere Programmdatei öffnen. Dort ist der Bestand vollständig und wird wie gewohnt gespeichert.'),
        h('p.hint', {
          text: 'Wer die neuere Datei nicht zur Hand hat, sichert den Bestand unverändert als Datei und liest '
            + 'ihn später mit der neueren Version ein.'
        })
      ),
      actions: [
        {
          label: 'Bestand unverändert als Datei sichern', kind: 'ghost',
          onSelect: function () { downloadHeld('unveraendert'); return false; }
        },
        { label: 'Verstanden, nur ansehen', kind: 'primary', value: 'view' }
      ]
    });
  }

  /* Ein anderes Fenster hat gespeichert, während hier noch etwas offen war. */
  function conflictDialog() {
    function decide(choice, message) {
      return function () {
        var result = BAO.store.resolveHold(choice);
        afterResolve();
        if (result) BAO.toast.ok(message, { timeout: 6000 });
        return true;
      };
    }
    openHoldDialog('conflict', {
      title: 'Zwei Fenster haben den Bestand geändert',
      subtitle: 'Hier wurde noch nichts überschrieben.',
      width: '620px',
      // Die Rückfrage kommt mitten in die Arbeit. Ein Enter, das noch dem
      // Text galt, soll nichts verwerfen – der Fokus liegt auf dem Weg, der
      // beide Stände behält.
      initialFocus: '.modal__foot .btn--primary',
      body: h('div.stack', {},
        h('p', {
          text: 'In einem anderen Fenster oder Tab dieser App wurde etwas gespeichert, während es hier noch '
            + 'ungespeicherte Änderungen gab. Welcher Stand soll gelten?'
        }),
        h('div.note', {},
          h('strong', { text: 'Zusammenführen ' }),
          'behält beide: Neues aus beiden Fenstern bleibt erhalten, bei demselben Eintrag gilt der jüngere '
            + 'Stand. Was in einem der Fenster gelöscht wurde, kann dabei wieder auftauchen.')
      ),
      actions: [
        {
          label: 'Stand des anderen Fensters', kind: 'ghost',
          onSelect: decide('theirs', 'Dieses Fenster zeigt jetzt den Stand des anderen Fensters.')
        },
        {
          label: 'Stand dieses Fensters', kind: 'ghost',
          onSelect: decide('mine', 'Der Stand dieses Fensters ist gespeichert.')
        },
        {
          label: 'Zusammenführen', kind: 'primary',
          onSelect: decide('merge', 'Beide Stände sind zusammengeführt und gespeichert.')
        }
      ]
    });
  }

  /* Ein anderes Fenster hat etwas abgelegt, das dieses nicht übernehmen kann. */
  function foreignDialog(info) {
    var reasons = {
      newer: 'Ein anderes Fenster arbeitet mit einer neueren Programmversion und hat den Bestand in deren '
        + 'Format gespeichert. Dieses Fenster kann ihn nicht mehr vollständig lesen.',
      changed: 'Während hier eine Rückfrage offen war, hat ein anderes Fenster den Bestand geändert. '
        + 'Die Rückfrage passt deshalb nicht mehr.'
    };
    openHoldDialog('foreign', {
      title: 'Der Bestand wurde in einem anderen Fenster geändert',
      subtitle: 'Dieses Fenster speichert deshalb nichts mehr.',
      width: '600px',
      body: h('div.stack', {},
        h('p', {
          text: reasons[info.problem] || 'Ein anderes Fenster hat den Bestand so gespeichert, dass dieses '
            + 'Fenster ihn nicht unverändert übernehmen kann.'
        }),
        info.unsaved ? h('div.note.note--warn', {},
          h('strong', { text: 'In diesem Fenster gibt es ungespeicherte Änderungen. ' }),
          'Sichere sie als Datei, bevor du neu lädst – sonst gehen sie verloren.') : null,
        h('p.hint', { text: 'Nach dem Neuladen zeigt dieses Fenster den aktuellen Stand.' })
      ),
      actions: [
        info.unsaved ? {
          label: 'Stand dieses Fensters als Datei sichern', kind: 'ghost',
          onSelect: function () { BAO.app.backupNow({ download: true }); return false; }
        } : null,
        { label: 'Später', value: 'later' },
        {
          label: 'Jetzt neu laden', kind: 'primary',
          onSelect: function () { window.location.reload(); return false; }
        }
      ].filter(Boolean)
    });
  }

  function showHoldDialog() {
    var info = BAO.store.hold();
    if (!info) { closeHoldDialog(); renderAlarm(BAO.store.storageInfo()); return; }
    if (holdDialog && holdDialog.reason === info.reason) return;
    closeHoldDialog();
    leaveFullscreen();
    if (info.reason === 'corrupt') corruptDialog(info);
    else if (info.reason === 'repaired') repairedDialog(info);
    else if (info.reason === 'newer') newerDialog(info);
    else if (info.reason === 'conflict') conflictDialog(info);
    else foreignDialog(info);
  }

  /* --- Vorfälle ------------------------------------------------------------------------------ */

  function onIncident(event) {
    var detail = event.detail || {};
    var name;
    if (detail.kind === 'hold') {
      showHoldDialog();
    } else if (detail.kind === 'safety-missing') {
      // Zugesagt ist: Vor dem Ersetzen bleibt der bisherige Stand erhalten.
      // Passt er nicht mehr in den Browserspeicher, wird er eine Datei.
      name = saveRawAsFile(detail.snapshot, 'vorheriger-stand');
      BAO.toast.show('Für die Sicherheitskopie war im Browserspeicher kein Platz. Der vorherige Stand wurde '
        + 'deshalb als Datei gesichert: ' + name, { timeout: 0 });
    } else if (detail.kind === 'original-unkept') {
      name = saveRawAsFile(detail.raw);
      BAO.toast.show('Für eine Kopie des unveränderten Stands war im Browserspeicher kein Platz. Er wurde '
        + 'deshalb als Datei gesichert: ' + name, { timeout: 0 });
    } else if (detail.kind === 'safety-dropped') {
      BAO.toast.show('Der Speicher wurde knapp: Die Sicherheitskopie vom letzten Einlesen musste dem '
        + 'laufenden Bestand weichen.', {
        actionLabel: 'Sicherungsdatei erstellen', onAction: function () { BAO.app.backupNow({ download: true }); }, timeout: 14000
      });
    }
  }

  /* --- Ein zweites Fenster ---------------------------------------------------------------------- */

  var externalPending = false;
  var externalToastAt = 0;

  function announceExternal() {
    externalPending = false;
    var now = Date.now();
    // Wer in zwei Fenstern nebeneinander arbeitet, braucht nicht nach jedem
    // Handgriff dieselbe Meldung.
    if (now - externalToastAt < 30000) return;
    externalToastAt = now;
    BAO.toast.show('In einem anderen Fenster wurde etwas geändert. Dieses Fenster zeigt jetzt den neuen Stand.',
      { timeout: 6000 });
  }

  function onStoreChange(state, meta) {
    if (meta.reason !== 'external') return;
    BAO.app.applyTheme(state.settings.theme);
    if (meta.merged) return;                      // Die Rückfrage hat es schon gesagt.
    if (document.visibilityState === 'visible') announceExternal();
    else externalPending = true;
  }

  /* --- Früher Hinweis ------------------------------------------------------------------------------ */

  /** Höchstens einmal am Tag: Der Speicher ist bald voll. */
  function warnWhenNearlyFull() {
    var info = BAO.store.storageInfo();
    if (!info.available || info.state !== 'ok' || !info.usage || info.usage.share < 0.8) return;
    var state = BAO.store.getState();
    var today = util.nowISO().slice(0, 10);
    if (state.ui.usageHintOn === today) return;
    BAO.store.commit('Hinweis zum Speicher', function (draft) { draft.ui.usageHintOn = today; }, { undoable: false });
    BAO.toast.show('Der Speicher des Browsers ist zu etwa ' + Math.round(info.usage.share * 100)
      + ' % gefüllt. Ist er voll, kann die App nichts mehr speichern.', {
      actionLabel: 'Platz schaffen', onAction: function () { BAO.app.go('daten'); }, timeout: 14000
    });
  }

  /* --- Start ------------------------------------------------------------------------------------------ */

  /** Nach BAO.store.init(): Meldungen anschließen und Offenes vom Start zeigen. */
  function start() {
    document.addEventListener('bao:storage', function (event) { renderAlarm(event.detail); });
    document.addEventListener('bao:incident', onIncident);
    document.addEventListener('fullscreenchange', function () {
      if (alarm.node) placeAlarm(); else renderAlarm(BAO.store.storageInfo());
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && externalPending) announceExternal();
    });
    BAO.store.subscribe(onStoreChange);

    renderAlarm(BAO.store.storageInfo());
    if (BAO.store.hold()) showHoldDialog();
    else warnWhenNearlyFull();
  }

  BAO.safeguard = {
    start: start,
    showHoldDialog: showHoldDialog,
    saveRawAsFile: saveRawAsFile,
    sizeLabel: sizeLabel
  };
})(window.BAO = window.BAO || {});
