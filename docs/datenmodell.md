# Datenmodell

Referenz für Weiterentwicklung und für das Verständnis einer Sicherungsdatei.
Quelle der Wahrheit ist `app/js/core/schema.js`.

## Aufbau einer Sicherungsdatei

```json
{
  "kind": "boite-a-oublis.backup",
  "appVersion": "1.2.0",
  "schemaVersion": 3,
  "exportedAt": "2026-09-07T18:12:00.000Z",
  "counts": { "subjects": 2, "groups": 2, "…": 0 },
  "data": { /* der vollständige Zustand, siehe unten */ }
}
```

Ein Import akzeptiert auch den bloßen Zustand (ohne Hülle), sofern er `schemaVersion` und `lexemes` enthält.

## Zustand

```js
{
  schemaVersion: 3,
  meta:     { appVersion, createdAt, updatedAt, seededAt,
              lastBackupAt, unsavedSince, changedAt },   // Stand der Sicherung, siehe unten
  settings: { … },                 // siehe unten
  ui:       { subjectId, groupId, recentBanks[], recentGroups[],
              backupHintOn, usageHintOn, sampleNoteHidden },
  functions: [ { id, label, order } ],   // kommunikative Funktionen
  subjects:  [ … ], groups: [ … ], units: [ … ],
  lexemes:   [ … ], starters: [ … ], banks: [ … ], boards: [ … ],
  whiteboards: [ … ]
}
```

Alle Verweise laufen über Kennungen (`id`). Es gibt keine verschachtelten Kopien.

### Stand der Sicherung (`meta`, `ui`)

Der Bestand merkt sich selbst, wie es um seine Sicherungsdatei steht – ohne Änderung der Datenversion,
denn unbekannte Felder in `meta` und `ui` bleiben beim Laden erhalten.

| Feld | Bedeutung |
|---|---|
| `meta.lastBackupAt` | Zeitpunkt der letzten Sicherungsdatei (Export). Steht auch in der Datei selbst – ein wiederhergestellter Bestand gilt damit als gesichert. |
| `meta.unsavedSince` | Zeitpunkt der ersten inhaltlichen Änderung seit dieser Datei; leer = nichts Ungesichertes. Gesetzt wird es von jeder Änderung, die sich rückgängig machen lässt – Einstellungen und Ansichtswechsel zählen nicht. |
| `meta.changedAt` | Zeitpunkt der letzten inhaltlichen Änderung. Fehlt das Feld, stammt der Bestand aus einer älteren Programmversion und gilt ab dem ersten Start als ungesichert. |
| `ui.backupHintOn` | Tag (`JJJJ-MM-TT`), an dem zuletzt an die Sicherung erinnert wurde – höchstens einmal täglich. |
| `ui.usageHintOn` | Tag (`JJJJ-MM-TT`), an dem zuletzt auf den fast vollen Browserspeicher hingewiesen wurde – höchstens einmal täglich. |
| `ui.sampleNoteHidden` | `true`, sobald der Hinweis auf die Beispieldaten ausgeblendet wurde. |

`BAO.backup.status(state)` wertet das aus: `{ last, never, dirty, ageDays, unsavedDays, due }`. Fällig
(`due`) ist eine Sicherung, wenn seit mindestens sieben Tagen Änderungen ohne Datei aufgelaufen sind.

### Bestandspflege (`BAO.stock`)

`app/js/core/stock.js` bündelt, was mehrere Ansichten über den Bestand wissen müssen: Einträge am Text
wiedererkennen (`findEntry` – damit beim Tippen auf einer Tafel keine Dubletten entstehen), Lerngruppen
und Fächer vollständig entfernen (`removeGroups`, `removeSubject` – einschließlich Tafeln und
Whiteboards), Tafeln, Whiteboards und Wortbanken für eine andere Lerngruppe desselben Fachs kopieren
(`copyBoardTo`, `copyWhiteboardTo`, `copyBankTo`), Einträge auf eine Tafel legen (`placeOnBoard`) und
Wortlisten für Druck und Zwischenablage zusammenstellen (`rowsOfLexemes`, `rowsOfBoard`, `sectionsOfBank`).

Beim Kopieren für eine andere Lerngruppe bleiben Verweise Verweise: Zu jedem Eintrag wird in der
Ziel-Lerngruppe das Gegenstück gesucht (gleiche Schreibweise) oder mit dem Status `new` angelegt.
Fachweite Satzanfänge (ohne `groupId`) gelten ohnehin für alle Lerngruppen und werden nicht kopiert.

### `subjects` – Fach / Fremdsprache

| Feld | Bedeutung |
|---|---|
| `id`, `name` | z. B. `sub_fr`, „Französisch“ |
| `short` | Kürzel für die Kopfzeile („FR“) |
| `lang` | Sprache der Einträge als Kürzel (`fr`, `es`, `it`, `de` …). Leer = am Namen des Fachs erkannt, `und` = bewusst keine der Liste. Bestimmt die Artikelfarben und das `lang`-Attribut; ausgewertet von `BAO.lang.ofSubject` (`core/lang.js`). |
| `color`, `colorSoft` | Fachfarbe, konsistent in der ganzen Oberfläche |
| `order` | Reihenfolge in der Auswahl |

### `groups` – Lerngruppe

| Feld | Bedeutung |
|---|---|
| `subjectId` | Zugehöriges Fach |
| `name`, `grade`, `schoolYear` | „9b“, `9`, `"2025/26"` |
| `favorite`, `archived`, `note` | |
| `history[]` | `{ schoolYear, grade, at, note }` je Schuljahreswechsel |

Die Lerngruppe ist der Eigentümer des Wortschatzbestands. Beim Schuljahreswechsel ändern sich nur
`grade`, `schoolYear` und `history` – die Einträge bleiben dieselben Objekte.

### `units` – Unterrichtsreihe

`{ id, groupId, title, description, schoolYear, status, order }`
`status`: `planned` | `current` | `done`. Je Lerngruppe ist höchstens eine Reihe `current`.

### `lexemes` – Wortschatzeintrag

| Feld | Bedeutung |
|---|---|
| `term` | Zielwort **ohne** Artikel |
| `article` | „le“, „la“, „l’“, „le / la“ … (wird nicht doppelt angezeigt, wenn er schon im Zielwort steht) |
| `gram` | Form- oder Pluralhinweis („m.“, „pl. les stages“, „adj.“) – bestimmt bei mehrdeutigen Artikeln das Genus |
| `collocation` | typische Wortverbindung |
| `chunk` | kurzer, sofort verwendbarer Baustein |
| `explanation` | zielsprachige Erklärung |
| `translation` | deutsche Entsprechung (optional) |
| `example` | Beispielsatz |
| `pronunciation` | Aussprache- oder Betonungshinweis; im Editor über die IPA-Tastatur eingebbar (`app/js/ui/ipa.js`) |
| `functionId` | kommunikative Funktion (optional) |
| `topics[]`, `tags[]`, `cefr` | Themen, Schlagwörter, Niveau |
| `status` | `new` \| `active` \| `revisit` \| `core` \| `archived` |
| `introducedUnitId`, `introducedSchoolYear` | Zeitpunkt bzw. Kontext der Einführung |
| `subjectId`, `groupId`, `createdAt`, `updatedAt`, `favorite` | |

Pflichtfeld ist nur `term`.

### `starters` – Satzanfang

| Feld | Bedeutung |
|---|---|
| `text` | Formulierung; `___`, `...` oder `…` markieren eine Leerstelle |
| `translation` | deutsche Entsprechung (optional) |
| `functionId` | Verwendung (kommunikative Funktion) – frei benennbar, siehe unten |
| `variant` | `einfach` \| `standard` \| `anspruchsvoll` |
| `groupId` | leer = im ganzen Fach verfügbar |
| `subjectId`, `tags[]`, `status`, `note` | |

### `banks` – Wortbank

```js
{
  id, subjectId, groupId, unitId, title,
  scene: "Partnergespräch",
  defaultLevel: 2,
  note,                       // nur für die Lehrkraft
  favorite, createdAt, updatedAt, lastUsedAt,
  sections: [
    {
      id, title,
      layout: "auto" | "cards" | "impulse" | "starters",
      items: [ { id, kind: "lex" | "starter", refId } ]
    }
  ]
}
```

Beim Laden entfernt die Prüfung in `schema.validateState` Positionen, deren Ziel es nicht mehr gibt, und
meldet das als Hinweis.

### `boards` – Tafel (die einfache Grundform)

```js
{
  id, subjectId, groupId, unitId, title, note,
  favorite, showArticle, showTranslation,
  createdAt, updatedAt, lastUsedAt,
  items: [ { id, kind: "lex" | "starter", refId, x, y, scale } ]
}
```

Eine Tafel ist eine Fläche mit frei platzierten Elementen. `kind` unterscheidet zwar weiterhin, woher ein
Element stammt, aber **nur für die Auflösung des Verweises** – in Bedienung und Darstellung sind Wort und
Satz dasselbe. Neu auf der Fläche angelegte Elemente entstehen immer als Wortschatzeintrag (`kind: "lex"`)
und lassen sich deshalb später mit dem gewöhnlichen Eintragseditor vervollständigen.

| Feld | Bedeutung |
|---|---|
| `x`, `y` | **Mitte** des Elements als Anteil der Fläche (0…1) – auflösungsunabhängig |
| `scale` | 0,5…2; hebt einzelne Elemente hervor |
| `showArticle` | vorhandene Artikel farbig nach Genus mitzeigen |
| `showTranslation` | deutsche Entsprechung unter dem Element einblenden |

Eine Tafel gehört über `groupId` einer Lerngruppe und damit einem Fach. `BAO.select.belongsToBoard(ref, board)`
entscheidet, ob ein Eintrag darauf darf; `BAO.board.place` weist alles andere ab, und die Tafelansicht setzt
beim Öffnen den Arbeitskontext auf die Lerngruppe der Tafel. Fachweite Satzanfänge (ohne `groupId`) gehören
dazu. Das ist kein Formalismus: Ohne diese Bindung stünde ein französischer Artikel farbig auf einer
englischen Tafel.

Beim Laden werden Positionen auf 0…1 zurückgeholt und Verweise ins Leere entfernt (`schema.validateState`).
Die Anzeige korrigiert zusätzlich nach dem Messen: Ein Element, das mit seiner tatsächlichen Breite über den
Rand ragen würde, rückt in die Fläche – der gespeicherte Wert bleibt davon unberührt.

`BAO.select.isBareEntry(ref)` beantwortet, ob ein Eintrag außer dem Text schon weitere Angaben trägt. Die
Tafelansicht kennzeichnet solche Elemente mit „nur Text“.

### `whiteboards` – Whiteboard (Handschrift)

```js
{
  id, subjectId, groupId, unitId, title, note, favorite,
  background: "plain" | "lines" | "grid" | "dots",
  view: { cx, cy, zoom },          // zuletzt gesehener Ausschnitt: Mitte in Weltkoordinaten, Zoom 0,1…8
  createdAt, updatedAt, lastUsedAt,
  strokes: [ … ]
}
```

Ein Strich hat immer `id`, `tool`, `color` und `width`. Die Farbe ist ein Schlüssel (`ink`, `blue`, `red`,
`green`, `orange`, `amber`, `purple`, `grey`; Textmarker: `yellow`, `mint`, `sky`, `pink`, `peach`), den die
Oberfläche je Helligkeit auflöst – so bleibt dieselbe Tinte auf hellem wie dunklem Papier lesbar. Je nach
Werkzeug kommt hinzu:

| `tool` | Felder | Bedeutung |
|---|---|---|
| `pen`, `marker`, `highlighter` | `points: [x, y, p, x, y, p, …]` | flache Liste aus Weltkoordinaten (Zehntelpixel) und Druck 0…1; der Textmarker wird halbtransparent hinter der Tinte gezeichnet |
| `underline` | `x, y, w, style, double, hook` | waagerechte Linie ab `x` mit Länge `w`; `style` ist `solid`, `dashed`, `dotted` oder `wavy`; `double` zeichnet zwei Linien, `hook` einen Haken am rechten Ende |
| `stamp` | `variant, text, x, y, size` | Korrekturzeichen: `check`, `check_crossed`, `omission` (Vektorformen aus Capy-note) oder `text` mit Kürzel (`Gr`, `O`, `V`, `Conj`, `Acc`, `G`) |

`underline` und `stamp` entstehen mit demselben Werkzeug *Korrekturzeichen* – Ziehen ergibt eine Unterstreichung,
Tippen ein Zeichen – und tragen dann dieselbe Farbe. Gespeichert bleiben sie als zwei Stricharten.

Weltkoordinaten sind Bildschirmpixel bei Zoom 1; der Ursprung liegt dort, wo ein neues Whiteboard beginnt.
Die Fläche ist unbegrenzt – es gibt weder Breite noch Höhe. `schema.validateState` entfernt beim Laden
Striche mit unbrauchbarer Geometrie (etwa Punktlisten, deren Länge kein Vielfaches von drei ist) und holt
`view` in den gültigen Bereich zurück.

Der Druck `p` ist der *wirksame* Druck, nicht der Messwert des Stifts: `0.5` ergibt genau die Breite `width`,
darunter wird die Linie feiner, darüber kräftiger. Kennlinie, Glättung und die Einstellung „Druck“ sind beim
Schreiben schon eingerechnet; ohne Drucksensor (Maus, Finger) steht beim Stift ein Wert aus dem Schreibtempo
dort, beim Marker `0.5`. Wie weit die Breite ausschlägt, hängt am Werkzeug:

| Strich | Breite bei `p` = 0…1 |
|---|---|
| `pen` mit `nib: "fountain"` | Füllerfeder: `width · (0,25 + 1,25·p + 0,5·p²)`, also ein Viertel bis das Doppelte |
| `pen` ohne `nib` | Stiftstriche aus der Zeit vor der Feder: `width · (0,55 + 0,9·p)` |
| `marker` | `width · (0,7 + 0,6·p)` |
| `highlighter` | immer `width` |

`nib` ist das einzige zusätzliche Feld und steht nur an Stiftstrichen. Ältere Striche tragen es nicht und
behalten deshalb ihre Breite – eine Migration ist nicht nötig, die Schemaversion bleibt gleich. Ein Strich
mit nur einem Punkt ist ein Tupfer und wird als runder Punkt gezeichnet, mit der Feder mindestens in der
Breite `width`. Wie stark der Stift dem Druck nachgibt, steht als Vorliebe in
`settings.whiteboard.pen.pressure` (`off`, `normal` oder `strong`) und nicht im Strich.

Die Schreibwerkzeuge merken sich Werkzeug, Farbe, Breite und Stil in `settings.whiteboard`; wie alle
Einstellungen bleiben diese Vorlieben beim Zusammenführen lokal.

### `settings`

| Feld | Bedeutung |
|---|---|
| `theme` | `auto` \| `light` \| `dark` (Lehreransicht) |
| `simpleMode` | einfache Grundform: nur Tafeln, Whiteboards, Elemente, Lerngruppen, Daten |
| `whiteboard{}` | zuletzt gewählte Werkzeuge des Whiteboards (Werkzeug, Farbe, Breite, Stil, „Finger zeichnet“) |
| `stageTheme`, `stageScale` | Projektion: hell/dunkel, Schriftfaktor |
| `autoAdvanceSeconds`, `autoAdvanceLoop` | Automatik |
| `maxItemsPerSlide` | didaktische Obergrenze je Projektionsseite |
| `showProgressOnStage` | Fortschritt am Beamer zeigen |
| `railCollapsed` | Navigationsbreite |
| `scenes[]` | Unterrichtsszenen (erweiterbar) |
| `fieldLevels{}` | ab welcher Unterstützungsstufe ein Feld erscheint |

## Unterstützungsstufen

`fieldLevels` ordnet jedem projizierbaren Feld eine Stufe zu. Voreinstellung:

| Feld | ab Stufe |
|---|---|
| `article` | 1 |
| `collocation`, `chunk` | 2 |
| `gram`, `explanation`, `translation`, `example`, `pronunciation`, `starterTranslation` | 3 |

`BAO.deck.fieldsForLevel(level, fieldLevels)` erzeugt daraus die Sichtbarkeitszuordnung. Die Lehrkraft kann
in der Steuerung einzelne Felder übersteuern; ein Stufenwechsel setzt die Übersteuerung zurück.

## Im Speicher des Browsers

| Schlüssel | Inhalt |
|---|---|
| `bao.state.v1` | der Zustand als JSON-Text |
| `bao.safety.v1` | Sicherheitskopie vor dem letzten Ersetzen (Import, Zurücksetzen): `{ savedAt, state }` |
| `bao.state.v1.broken.<Zeitstempel>` | ein beiseitegelegter Stand, unverändert. Er entsteht, bevor etwas an die Stelle eines unlesbaren oder reparierten Bestands tritt; unter *Daten* lässt er sich als Datei sichern und löschen. |

`app/js/core/store.js` schreibt nur, was sich im eigenen Fenster geändert hat. Vor jedem Schreiben
vergleicht es den abgelegten Text mit dem, den es zuletzt selbst gelesen oder geschrieben hat. Weicht er
ab, hat ein anderes Fenster gespeichert: Dessen Stand wird übernommen (`ui.subjectId` und `ui.groupId`
bleiben die des Fensters) oder – bei eigenen ungespeicherten Änderungen – zur Wahl gestellt.

Solange eine Entscheidung aussteht, ist der Speicher angehalten und es wird nichts geschrieben.
`BAO.store.hold()` nennt den Grund:

| `reason` | Lage |
|---|---|
| `corrupt` | Der abgelegte Bestand ist nicht lesbar. |
| `repaired` | Er war lesbar, aber erst nach Reparaturen durch `validateState`. |
| `newer` | Er hat eine höhere `schemaVersion` als diese Programmversion – nur ansehen. |
| `conflict` | Ein anderes Fenster hat gespeichert, während es hier Ungespeichertes gab. |
| `foreign` | Ein anderes Fenster hat etwas abgelegt, das dieses nicht übernehmen kann – neu laden. |

Der Speicherstand geht als Ereignis `bao:storage` an die Oberfläche, besondere Vorfälle als
`bao:incident`; `app/js/ui/safeguard.js` macht daraus die bleibende Meldung und die Rückfragen.

## Migrationen

`app/js/core/migrations.js` enthält eine geordnete Liste von Schritten, die den Bestand jeweils um genau
eine Version anheben. Version 2 hat `boards` und `settings.simpleMode` ergänzt; ein vorhandener Bestand
behält dabei die vollständige Ansicht, ein frisch angelegter startet in der Grundform. Version 3 hat
`whiteboards` und `settings.whiteboard` ergänzt. Eine neue Version bedeutet:

1. `SCHEMA_VERSION` in `schema.js` erhöhen,
2. einen Schritt `{ to: n, describe, run(state) }` an `STEPS` anhängen,
3. Standardwerte in den Fabriken (`makeLexeme`, `makeBank`, …) ergänzen.

Fehlende Felder werden zusätzlich beim Laden durch `validateState` ergänzt, sodass auch unvollständige
Datensätze nutzbar bleiben.

## Genus der Artikel

`BAO.ui.genderOf(lexeme)` liefert `'m'`, `'f'`, `'n'`, `'mf'` (Doppelform) oder `''` (unbestimmt).
Die Reihenfolge der Auswertung:

1. **Artikel selbst** – `le, un, el, lo, il, uno, der` → maskulin; `la, une, una, die, eine` → feminin;
   `das` → neutrum. Bewusst *nicht* in der Tabelle: `les, des, los, las, l’, the, ein` – sie sind
   mehrdeutig.
2. **Formhinweis** (`gram`) – `m.`, `f.`, `n.` sowie ausgeschriebene Formen wie `maskulin`, `weiblich`,
   `neutrum`. Der Hinweis greift auch für die mehrdeutigen Artikel aus Schritt 1.
3. Sonst: keine Farbe.

`BAO.ui.termNode(lexeme, { doc, gram })` erzeugt daraus die Darstellung. Jedes Teilstück des Artikels
bekommt ein eigenes `<span class="art__part" data-gender="…">`, damit „le / la“ zweifarbig erscheint.
Die Farben stehen als Token `--genus-m/-f/-n` (Lehreransicht) und `--stage-genus-m/-f/-n` (Projektion,
jeweils für hell und dunkel).

Eine weitere Sprache braucht dafür keinen Programmeingriff, solange ihre Artikel in der Tabelle stehen
oder die Lehrkraft den Formhinweis pflegt.

## IPA-Tastatur

`BAO.ipa.field({ label, value, placeholder, hint, subject, full })` liefert ein Eingabefeld mit
eingebauter Zeichentastatur. `BAO.ipa.LAYOUTS` enthält die Register; jede Taste ist entweder

* `'ʃ'` – nur das Zeichen,
* `['ɛ̃', 'vin']` – Zeichen mit Beispielwort, oder
* `{ ins, show, hint, caret }` – für Fälle, in denen sich Eingefügtes und Angezeigtes unterscheiden
  (`{ ins: '[]', show: '[ ]', caret: -1 }` setzt den Cursor zwischen die Klammern; `{ ins: '\u0303',
  show: '◌̃' }` zeigt ein Kombinationszeichen auf dem gepunkteten Kreis).

Ein weiteres Register braucht nur einen zusätzlichen Eintrag in `LAYOUTS`. `layoutForSubject` wählt das
Register anhand der Sprache des Fachs vor.

## Verwendungen (kommunikative Funktionen)

`state.functions` ist eine gewöhnliche Liste `{ id, label, order }` – kein fester Vorrat im Programm.
`BAO.ui.functionField({ state, value, label })` liefert ein Eingabefeld mit Vorschlagsliste; sein
`resolve(draft)` sucht die eingetippte Bezeichnung (akzentunempfindlich) und legt sie andernfalls an.
Aufgerufen wird es **innerhalb** des commit-Mutators, damit Anlegen und Zuordnen ein einziger,
gemeinsam rückgängig zu machender Schritt sind.
