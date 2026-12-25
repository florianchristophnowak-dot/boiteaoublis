# Boîte à Oublis – Entwicklung

Für alle, die am Programm arbeiten: Aufbau des Projekts, Befehle, die tragenden Entscheidungen und wie geprüft
wird. Die Bedienung beschreibt die [README](../README.md), das Datenformat die
[Referenz des Datenmodells](datenmodell.md), und was sich von Version zu Version geändert hat, steht in
[CHANGELOG.md](../CHANGELOG.md).

---

## 1. Projektstruktur

```
boite-a-oublis/
├── start.cmd                     Windows-Start (öffnet die portable Datei)
├── serve.cmd                     optionaler lokaler Webserver
├── dist/boite-a-oublis.html      portable Einzeldatei (erzeugt aus app/)
├── app/                          Quelltext der Anwendung
│   ├── index.html                Grundgerüst, lädt alle Bausteine in fester Reihenfolge
│   ├── assets/icon.svg
│   ├── styles/
│   │   ├── tokens.css            Farben, Abstände, Typografie (hell und dunkel)
│   │   ├── base.css              Reset und wiederkehrende Bedienelemente
│   │   ├── shell.css             Kopfzeile, Navigation, Inhalt, Fußzeile
│   │   ├── views.css             die einzelnen Ansichten
│   │   ├── whiteboard.css        Whiteboard: Fläche, Werkzeugleisten, Tintenfarben
│   │   ├── projection.css        Rahmen der Projektion in der Lehreransicht
│   │   ├── touch.css             größere Trefferflächen, wo der Finger das Zeigegerät ist
│   │   └── print.css             Wortliste und Vokabeltest auf dem Papier
│   └── js/
│       ├── core/                 util, storage, schema, migrations, store,
│       │                         lang (Sprache eines Fachs, Artikel und Genus),
│       │                         selectors, search, csv, backup,
│       │                         autobackup (Sicherungsdatei von selbst in einen Ordner),
│       │                         stock (Bestandspflege: wiedererkennen, kopieren, entfernen),
│       │                         inklayout, inkstore, inkvault (Handschrift in der Datenbank
│       │                         des Browsers: Aufteilung in Blöcke, Zugriff, Schreibseite)
│       ├── data/seed.js          Beispieldaten
│       ├── ui/                   layers (Meldungen und Dialoge ziehen mit ins Vollbild), toast, modal,
│       │                         components, ipa (Lautschrift-Tastatur),
│       │                         print (Wortliste, Vokabeltest), handover (Kopie für die Parallelklasse),
│       │                         safeguard (Meldungen und Rückfragen zum Schutz des Bestands)
│       ├── projection/           stage-style, deck, render, output, session,
│       │                         board (freie Fläche)
│       ├── whiteboard/           ink (Geometrie: Treffer, Radieren, Lasso),
│       │                         canvas (Zeichnen, Stift/Finger/Maus, Werkzeuge),
│       │                         export (Whiteboard als Bild),
│       │                         beam (die Fläche im Beamerfenster)
│       ├── views/                dashboard, vocab, starters, banks, bank-editor,
│       │                         boards, board, whiteboards, whiteboard, present,
│       │                         manage, data
│       ├── app.js                Navigation, Kontext, Schnellsuche, Tastenkürzel
│       └── main.js               Start
├── tools/
│   ├── build.mjs                 erzeugt dist/boite-a-oublis.html
│   ├── serve.mjs                 kleiner Webserver für die Entwicklung und einen Testabschnitt
│   ├── check.mjs                 Selbstprüfung ohne Browser
│   └── version.mjs               trägt die Versionsnummer an allen Stellen ein
├── tests/
│   ├── unit/                     schnelle Tests der reinen Logik, ohne Browser
│   └── e2e.mjs                   Durchlauf der Bedienabläufe im echten Browser
├── .github/workflows/pruefung.yml   lässt GitHub bei jeder Änderung alles prüfen
├── package.json, package-lock.json  Befehle und die festgelegte Playwright-Version
├── docs/
│   ├── entwicklung.md            diese Datei
│   └── datenmodell.md            Referenz des Datenmodells
├── README.md                     Handbuch: starten, bedienen, sichern
└── CHANGELOG.md                  was sich von Version zu Version geändert hat
```

### Befehle

```bash
npm run build               # dist/boite-a-oublis.html neu erzeugen
npm run check               # Dateien, Syntax, Versionsnummer, Einzeldatei, keine externen Verweise
npm run test:unit           # die reine Logik prüfen, ohne Browser, in wenigen Sekunden
npm test                    # dasselbe und danach die Bedienabläufe im Browser (Playwright)
npm run set-version 1.4.0   # die Versionsnummer an allen Stellen setzen
npm start                   # lokaler Webserver auf http://localhost:8765/
```

Es gibt **keine Laufzeit-Abhängigkeiten**. `package.json` enthält keine `dependencies`. Nur der Testlauf im
Browser braucht Playwright; es steht mit fester Version unter `devDependencies`, und `package-lock.json` hält
sie fest. Einmalig einrichten: `npm install`, danach `npx playwright install chromium`. Bauen, Selbstprüfung
und die schnellen Tests kommen ohne jede Installation aus; vorausgesetzt ist Node.js ab Version 22.

Die Versionsnummer steht an fünf Stellen (`package.json`, `package-lock.json`, im Programm, in der `README.md` und
in `docs/datenmodell.md`). `npm run set-version` setzt sie überall zugleich, `npm run check` meldet, wenn die
Stellen auseinanderlaufen. Der Build ist reproduzierbar: Aus demselben Quelltext entsteht Zeichen für Zeichen
dieselbe Einzeldatei, und die Selbstprüfung vergleicht genau das.

---

## 2. Zentrale Architekturentscheidungen

**Handschrift gehört zum Zustand wie alles andere – nur kopiert wird sie nicht.**
Die Striche eines Whiteboards sind Vektoren (Punkte mit Druck) und stehen im gewöhnlichen Zustand, unter
`whiteboards[].strokes`. So gelten Export, Import, Zusammenführen, Migration und Rückgängig ohne Sonderfall
auch für Handschrift. Anders als der Rest wird sie aber nie als Ganzes kopiert oder neu geschrieben, denn
ein Strich mehr darf nicht teurer werden, nur weil schon viele da sind:

* **Striche werden geteilt.** Strichlisten und Striche sind eingefroren (`Object.freeze`). Der Zustand, der
  Entwurf eines Commits und die Momentaufnahmen für „Rückgängig“ zeigen auf dieselben Objekte; eine
  Momentaufnahme besteht aus dem Bestand ohne Striche als Text und je Whiteboard einem Verweis auf dessen
  Strichliste. **Wer Striche ändert, setzt deshalb eine neue Liste ein** –
  `board.strokes = board.strokes.concat([strich])` – und neue Strichobjekte an die Stelle der alten. Ein
  `push` auf die vorhandene Liste scheitert mit einem Fehler, und das ist Absicht. Die Punktlisten der
  Striche sind der Kosten wegen nicht eingefroren; sie gelten trotzdem als unveränderlich.
* **Abgelegt werden sie für sich**, in der Datenbank des Browsers (siehe „Zwei Ablageorte“ weiter unten).
  Ein Strich mehr schreibt dort einen Block von höchstens 64 Strichen, nicht den Bestand.

Dazu kommt, was schon vorher galt: Die Punkte liegen kompakt (Zehntelpixel, Druck in Hundertsteln) und
ausgedünnt vor, und die Fläche zeichnet sich selbst nach, statt die ganze Ansicht neu aufzubauen.
Gezeichnet wird in Weltkoordinaten auf zwei übereinanderliegende Leinwände: unten die fertige Tinte, oben
nur das, was sich gerade bewegt.

Gemessen in Chromium auf dem Entwicklungsrechner, mit Strichen aus je 60 Punkten; „vorher“ ist der Stand,
in dem jede Änderung den ganzen Bestand kopierte und neu schrieb:

| Bestand | Stift absetzen | Speichern | Rückgängig | Start |
|---|---|---|---|---|
| 4.000 Striche, vorher | 86 ms | 68 ms | 103 ms | – |
| 4.000 Striche | 0,7 ms | 0,6 ms | 0,7 ms | 0,1 s |
| 20.000 Striche, vorher | 456 ms | passte nicht in den Speicher | 404 ms | – |
| 20.000 Striche | 0,8 ms | 1,0 ms | 0,8 ms | 0,3 s |
| 100.000 Striche | 1,2 ms | 1,3 ms | 1,1 ms | 1,0 s |

**Das Whiteboard im Beamerfenster wird nachgezeichnet, nicht abgefilmt.**
Das Beamerfenster bekommt zwei eigene Leinwände, und `whiteboard/beam.js` zeichnet darauf in dem Augenblick,
in dem die Fläche auf dem Laptop zeichnet: dieselben Striche, derselbe Ausschnitt, in der Größe des
Beamers (`canvas.js` meldet, was es eben getan hat – Tinte neu aufgebaut, nur verschoben, einen Strich
angehängt, das Entstehende gezeichnet – und gibt mit `snapshot()` heraus, was dazu nötig ist). Ein
abgefilmtes Bild der Laptop-Leinwand wäre einfacher, zeigte aber Auswahlrahmen und Radierkreis und wäre in
der Auflösung des Laptops unscharf. Die Ebene liegt über der Bühne, die Wortbank und Tafel benutzen; wem
die eine Leinwand gerade gehört, regeln die drei unter sich: Wer startet, lässt die anderen anhalten.

**Tinte ist eine Fläche, keine Linie.**
Eine Linie hat auf der Leinwand genau eine Breite; wer die Breite unterwegs wechselt, muss den Strich in
Stücke teilen – und sieht die Stufen. Stift und Marker werden deshalb als Fläche gefüllt: je Strich ein
einziger geschlossener Umriss, dessen Abstand zur geglätteten Mittellinie dem Druck folgt, mit runden Enden.
Ein einziger Umriss statt vieler überlappender Teilflächen hält auch die Kantenglättung sauber, und weil er
je Strich nur einmal berechnet und dann aufbewahrt wird, zeichnet sich eine volle Fläche nicht langsamer als
zuvor. Im Strich steht nicht der gemessene, sondern der *wirksame* Druck: Kennlinie des Stifts, Glättung und
die Einstellung „Druck“ sind beim Schreiben schon eingerechnet. Derselbe Strich sieht dadurch auf jedem
Gerät, im Export und nach dem Zusammenführen gleich aus.

**Kein Framework, kein Bundler zur Laufzeit.**
Die App besteht aus klassischen Skripten unter einem gemeinsamen Namensraum `BAO`, die `index.html` in
fester Reihenfolge lädt. Das hat einen konkreten Grund: Klassische Skripte funktionieren auch beim Öffnen
per Doppelklick (`file://`), ES-Module dagegen nicht. Dadurch braucht die App weder Webserver noch
Build-Schritt – und ist trotzdem in nachvollziehbare Dateien gegliedert.

**Der Build ist optional und trivial.**
`tools/build.mjs` liest `app/index.html`, bettet alle Stylesheets und Skripte ein und schreibt eine einzige
HTML-Datei. Kein Transpiler, keine Abhängigkeiten, keine Namensmangelung – der Quelltext in der Einzeldatei
ist derselbe wie im Ordner `app/`. Das ist keine Selbstverständlichkeit: `String.replace` deutet `$$`,
`$&` und ``$` `` im Ersatztext als Sonderfolgen. Genau daran wurde aus `util.$$` einmal ein `util.$` –
die ausgelieferte Datei verhielt sich anders als der Quelltext. Deshalb ersetzt der Build ausschließlich
über Funktionen und prüft anschließend, dass jede eingebettete Datei Zeichen für Zeichen in der Ausgabe
steht; `npm run check` prüft dasselbe noch einmal.

**Ein Zustand, eine Schreibstelle.**
`core/store.js` hält den gesamten Bestand. Änderungen laufen ausschließlich über `commit(label, mutator)`.
Jeder Commit legt eine Momentaufnahme für „Rückgängig“ an (bis zu 40 Schritte, mit Wiederherstellen) und
speichert verzögert lokal. Ansichten lesen nur und zeichnen sich nach jeder Änderung neu. Der Mutator
bekommt einen Entwurf, den er frei ändern darf – mit der einen Ausnahme der Strichlisten (siehe oben).

**Zwei Ablageorte: das Dokument im `localStorage`, die Striche in IndexedDB.**
Der Bestand ohne Handschrift ist Text in einer Größe, die bequem in den `localStorage` passt. Das Format
ist portabel, der Speicher funktioniert beim Start über `file://` zuverlässig, und er lässt sich in einem
Zug lesen und schreiben – auch noch in dem Augenblick, in dem das Fenster schließt. Fällt er aus, arbeitet
die App weiter und weist sichtbar auf den Nur-Sitzung-Betrieb hin.

Für Handschrift reicht er nicht: Bei rund 4.000 Strichen war er voll. Die Striche liegen deshalb in der
Datenbank `bao.ink` (IndexedDB), je Whiteboard in Blöcken (`core/inklayout.js` teilt auf,
`core/inkstore.js` spricht mit der Datenbank, `core/inkvault.js` ist die Schreibseite eines Fensters). Das
Dokument trägt an ihrer Stelle einen Verweis `"inkStore": { gen, rev, counts }`; den Aufbau beschreibt die
[Referenz des Datenmodells](datenmodell.md).

Zwei Speicher lassen sich nicht in einem Zug schreiben. Was sie zusammenhält:

* **Erst die Striche, dann das Dokument.** Das Dokument nennt nur Handschrift, deren Ankunft die Datenbank
  bestätigt hat – ohne Ausnahme. Schließt das Fenster, während ein Strich noch unterwegs ist, wird das
  Dokument mit dem zuletzt bestätigten Verweis abgelegt. Ist die Datenbank beim Lesen weiter als das
  Dokument, zählt ihr Stand: Der Strich ist dann angekommen, nur der Verweis hing nach.
* **Generation und Stand.** Eine *Generation* (`gen`) ist ein in sich geschlossener Satz Handschrift, ihr
  *Stand* (`rev`) zählt die Schreibaktionen. Jede Aktion ist eine Transaktion, die zuerst prüft, ob die
  Datenbank noch auf dem Stand ist, auf dem sie aufbaut. Hat ein anderes Fenster dazwischen geschrieben,
  scheitert sie als Ganzes, und es greift, was für zwei Fenster ohnehin gilt: den anderen Stand übernehmen
  oder, bei eigenen offenen Änderungen, zur Wahl stellen.
* **Ersetzen heißt: neue Generation.** Wiederherstellen, Zusammenführen, Zurücksetzen, der Stand eines
  anderen Fensters, ein Fehlschlag der Datenbank und der Umzug eines älteren Bestands beginnen eine neue
  Generation. Die
  bisherige bleibt unberührt liegen, denn auf sie zeigen die Sicherheitskopie und die beiseitegelegten
  Stände, die ebenfalls nur einen Verweis tragen. Generationen, auf die nichts mehr zeigt, räumt die App
  kurz nach dem Start weg, sofern sie zehn Minuten lang nicht beschrieben wurden.
* **Fehlt beim Lesen etwas, wird es gesagt.** Die Strichzahlen im Verweis (`counts`) sind die Kontrolle.
  Antwortet die Datenbank nicht oder fehlen Striche, hält der Speicher an, statt Whiteboards
  stillschweigend leer zu zeigen; `BAO.store.hold()` nennt unter `ink`, was los ist. Die Oberfläche hat
  dafür zwei eigene Rückfragen, und die zweite holt die Handschrift aus einer Sicherungsdatei zurück
  (`backup.inkFrom`). Denselben Weg bietet das gewöhnliche Einlesen an, wenn die Datei Striche für
  Whiteboards enthält, die hier leer sind – Zusammenführen brächte sie nicht zurück, solange das leere
  Whiteboard nicht das ältere ist.
* **Rückfall.** Gibt es keine Datenbank – ein Browser kann sie beim Start über `file://` oder im privaten
  Fenster verweigern –, stehen die Striche wie früher im Dokument, mit der alten Grenze. Dasselbe gilt,
  wenn die Datenbank zweimal nacheinander nichts annimmt. Ein Dokument mit Strichen zieht um, sobald es
  wieder eine Datenbank gibt: erst alle Striche in eine neue Generation, und nur wenn das gelungen ist,
  das Dokument ohne sie.

Bewusst in Kauf genommen:

* **Alle Striche stehen im Arbeitsspeicher.** Das hält Zeichnen, Export und Zusammenführen einfach.
  20.000 Striche belegen knapp 60 MB, 100.000 gut 270 MB. Die Grenze ist damit der Arbeitsspeicher des
  Geräts und nicht mehr der Speicher des Browsers.
* **Der Start wartet auf die Datenbank.** `BAO.store.init()` liefert `null`, solange die Handschrift
  geladen wird, und `BAO.store.whenReady(fn)` meldet, wann der Bestand steht. Helligkeit und Breite der
  Navigation gelten schon vorher (`loadingSettings()`), damit nichts aufblitzt; dauert es länger als 0,4
  Sekunden, steht da, worauf die App wartet.
* **Der Browser darf die Datenbank räumen**, wenn der Platz auf dem Gerät knapp wird. Die App bittet nach
  dem Umzug um dauerhaften Speicher (`navigator.storage.persist()`), erzwingen kann sie ihn nicht. In
  Firefox unterbleibt die Bitte: Dort wäre sie eine Rückfrage an die Lehrkraft, die beim Start niemand
  einordnen kann. Für den Fall, dass die Datenbank verloren geht, gibt es die eigene Rückfrage und den Weg
  zurück über die Sicherungsdatei.
* **Datenversion 4 ohne Änderung am Zustand.** Der Schritt von 3 auf 4 tut nichts. Die höhere Nummer
  verhindert allein, dass eine ältere Programmdatei ein Dokument ohne Striche für einen Bestand mit leeren
  Whiteboards hält und ihn so wieder ablegt. Sie öffnet ihn nur zum Ansehen. Die Kehrseite: Auch eine
  Sicherungsdatei aus dieser Version liest eine ältere Programmdatei nicht mehr ein.
* **Die Sicherungsdatei wächst mit**, um rund 1,2 kB je Strich: 24 MB bei 20.000 Strichen. Die
  selbsttätige Sicherung baut den Text deshalb in kleinen Schritten und reicht ihn in Stücken weiter
  (`backup.serializeInto`); die App steht dabei höchstens 24 Millisekunden am Stück still statt 0,6
  Sekunden. Der Export von Hand entsteht weiterhin in einem Zug.

**Die Tafel benutzt dieselben Daten wie alles andere.**
Ein Element der Tafel ist ein Verweis auf einen Eintrag des Bestands, ergänzt um Position und Größe. Ein
auf der Fläche getipptes Wort legt deshalb einen ganz gewöhnlichen Wortschatzeintrag an – nur eben ohne
weitere Angaben. Genau das macht die einfache Grundform anschlussfähig: Was in der Stunde entsteht, ist
später vollständig ausbaubar, ohne dass etwas umgezogen oder abgeglichen werden müsste. Es gibt nur eine
Leinwand: Startet eine Wortbank-Projektion, gibt die Tafel sie ab, und umgekehrt.

**Wortbanken verweisen, sie kopieren nicht.**
Eine Wortbank besteht aus Abschnitten mit Verweisen auf Wortschatzeinträge und Satzanfänge. Das ist die
Voraussetzung dafür, dass ein Bestand über Jahre wachsen kann, ohne unübersichtlich zu werden.

**Die Bühnengestaltung steht als Zeichenkette im Programmcode** (`projection/stage-style.js`).
Das Beamerfenster wird über `window.open('')` erzeugt und programmatisch aufgebaut; es teilt sich dadurch
den Ursprung mit der Lehreransicht. Ein dorthin verlinktes Stylesheet wäre beim Start über `file://` nicht
in allen Browsern ladbar – als eingebettete Zeichenkette ist die Projektion immer korrekt formatiert.
Aus demselben Grund braucht die Synchronisierung keine Kanäle: Die Steuerung schreibt direkt in das
Dokument des Beamerfensters.

**Die Seitenaufteilung wird gemessen, nicht geraten.**
`projection/render.js` füllt eine Seite Eintrag für Eintrag und prüft nach jedem Schritt, ob der Inhalt noch
vollständig sichtbar ist. Danach werden die Seiten gleichmäßig ausbalanciert und erneut gemessen. Die
Schriftgröße hängt linear an einer Grundeinheit `--u`, die aus der tatsächlichen Größe der Ausgabefläche
berechnet wird – deshalb zeigt die kleine Vorschau exakt dasselbe Umbruchverhalten wie der Beamer.

**Kommunikative Funktionen und Unterrichtsszenen sind Daten, kein Code.**
Beide Listen stehen im Bestand und lassen sich unter *Daten → Einstellungen* erweitern. Ebenso sind
weitere Fächer und Sprachen ohne Programmänderung anlegbar.

**Alles offline.**
Keine externen Schriften, keine CDNs, keine Netzwerkzugriffe. Symbole sind Inline-SVG, Schriften sind
Systemschriften. `npm run check` prüft das automatisch.

---

## 3. Prüfen

```bash
npm run check       # ohne Browser: Dateien, Syntax, Versionsnummer, Einzeldatei, keine externen Verweise
npm run test:unit   # ohne Browser: die reine Logik, in wenigen Sekunden
npm test            # die schnellen Tests und danach mehr als 600 Prüfungen im Browser
npm test -- 14l 14m # die schnellen Tests und nur die genannten Abschnitte des Browserlaufs
```

Auf GitHub läuft all das von selbst: `.github/workflows/pruefung.yml` prüft jeden Pull Request und jeden
Stand der Hauptlinie und hebt die Bildschirmfotos auf, wenn etwas fehlschlägt.

**Die schnellen Tests** (`tests/unit/`) laden die Bausteine der App ohne Browser und prüfen, was sich ohne
Oberfläche entscheiden lässt: die Erkennung von Trennzeichen, Überschriften und Dubletten beim CSV-Import,
Sprache und Genus, die Reparatur beschädigter Bestände und die Migrationen, Sicherungsdatei, Prüfen und
Zusammenführen, den Speicher mit seinen Zusagen (unlesbarer, reparierter und neuerer Bestand, zwei Fenster,
voller Speicher, Rückgängig), die Geometrie der Handschrift und das vollständige Entfernen von Lerngruppen
und Fächern. Sie sind das Netz für Änderungen am Kern: Ein Fehler dort zeigt sich in Sekunden statt erst
nach dem langen Browserlauf.

Für die Handschrift in der Datenbank gibt es dort eine Nachbildung (`memoryInk()` in `tests/unit/setup.mjs`):
Sie verhält sich wie `core/inkstore.js`, lässt sich aber anhalten, zum Scheitern bringen und von zwei
nachgebildeten Fenstern zugleich benutzen. So lassen sich die Reihenfolgen prüfen, auf die es ankommt und
die im Browser kaum gezielt herzustellen sind: Das Fenster schließt, während ein Strich unterwegs ist; zwei
Fenster schreiben an derselben Handschrift; die Datenbank ist weiter oder weniger weit als das Dokument.

**Der Browserlauf** (`tests/e2e.mjs`) öffnet die App als Datei (`file://`) – genau so, wie sie im Unterricht
gestartet wird – und prüft unter anderem: Beispieldaten und getrennte Fächer, Anlegen von Lerngruppen, Reihen, Einträgen und
Satzanfängen, die IPA-Tastatur, die Tafel (Anlegen per Doppelklick, Verschieben per Ziehen – beides auch
im Beamerfenster –, die Bindung einer Tafel an ihre Lerngruppe und das spätere Ergänzen eines Elements),
das Whiteboard (Stift mit Druck, Finger und Pinch-Zoom, Handballen, alle Werkzeuge einschließlich der
Capy-note-Zeichen, beide Radierer, Auswahl, Rückgängig ohne Neuaufbau der Fläche, Speicherung, Export,
Migration), Wortbanken samt Ziehen und Ablegen, die drei
Unterstützungsstufen, Fokus- und
Abschreibmodus, Automatik, Live-Hilfe, das eigene Beamerfenster, die Projektion bei fünf Auflösungen
(dabei: nichts wird abgeschnitten, die Schrift bleibt groß), Genuserkennung und Artikelfarben in hell und
dunkel, Schuljahreswechsel, Rückgängig, Export/Import/Zusammenführen, CSV und die Dauerhaftigkeit nach
einem Neustart. Der Abschnitt „Lehreralltag“ prüft, was im Unterrichtsalltag trägt: Suchfelder, die beim
Tippen den Fokus behalten, Enter in Dialogen, keine Dubletten, vollständiges Löschen einer Lerngruppe,
den Stand der Sicherungsdatei samt `Strg + S` und Erinnerung, Drucken von Wortliste und Vokabeltest,
die Kopie für die Parallelklasse, das Whiteboard als Bild und die Bedienung auf schmalen Bildschirmen.
Fünf Abschnitte gelten dem Schutz vor Datenverlust, jeder mit eigenem, frischem Browserspeicher: die
Tastatur der Tafel (jeder Buchstabe ist Text, `Alt + B` und `Alt + F`), die Dialoge (Kürzel wirken nicht
dahinter, Rückfrage vor dem Verwerfen), der Start mit unlesbarem, teilweise unlesbarem und neuerem
Bestand, der volle Speicher und zwei Fenster mit demselben Bestand.
Weitere Abschnitte prüfen das Vollbild (Meldungen, Schnellsuche und Dialoge bleiben sichtbar), die
Genusfarben je Sprache, den CSV-Import und die Zugänglichkeit: verknüpfte Beschriftungen, die Abfolge der
Überschriften, den Kontrast jedes Textes in beiden Themen, die Kopfzeile und die Leisten des Whiteboards
bei mehreren Breiten und die Trefferflächen bei Bedienung mit dem Finger.
Der Abschnitt zum Handballen stellt nach, was beim Schreiben geschieht: Die Hand setzt nach dem Stift
auf, vor ihm oder während er dicht über der Fläche schwebt; das System nimmt eine Berührung nachträglich
zurück; ein abgelegter Stift zittert nur. In keinem Fall darf sich die Ansicht verschieben – und ein
Finger, der wirklich verschieben will, muss es weiterhin können.
Der Abschnitt zum Whiteboard auf dem Beamer vergleicht beide Fenster Bildpunkt für Bildpunkt: Wo die
Tinte auf dem Laptop liegt, liegt sie auch auf dem Beamer – beim Schreiben, Radieren, Verschieben und nach
einer Größenänderung –, und was der Lehrkraft gehört (Lasso, Auswahl, Radierkreis), kommt dort nicht an.
Der Abschnitt zur Sicherung in einen Ordner läuft als einziger über eine http-Adresse (den Server aus
`tools/serve.mjs`): Den Ordnerdialog des Browsers kann ein Test nicht bedienen, also vertritt ihn ein
Ordner im privaten Dateisystem des Browsers, und das gibt es nur dort. Geprüft werden das Schreiben nach
einer Änderung, die Tagesdateien samt Aufräumen, der Neustart mit und ohne Freigabe, Fehler beim Schreiben
und dass ein angehaltener Bestand nichts überschreibt.
Der Abschnitt zur Handschrift in der Datenbank arbeitet mit der echten IndexedDB des Browsers: der erste
Start und der Umzug eines älteren Bestands, Zeichnen, Rückgängig und Neustart, 2.700 und 12.000 Striche
(mehr, als je in den lokalen Speicher passten), Sicherheitskopie und beiseitegelegte Stände, zwei Fenster
samt Rückfrage und Zusammenführen, das Aufräumen alter Generationen und die verlorene Datenbank samt
Zurückholen aus einer Sicherungsdatei, sofort oder später. `openOwnApp` kennt dafür drei Schalter: `inkDb: false` nimmt dem
Browser die Datenbank (so laufen die Abschnitte zum vollen Speicher, die den Rückfall brauchen),
`slowInkDb: true` lässt sie verzögert oder gar nicht antworten, und `stored` legt vor dem Start ein
Dokument in den lokalen Speicher.
Ein eigener Abschnitt prüft dieselben Abläufe zusätzlich in der portablen
Einzeldatei `dist/boite-a-oublis.html` – dort lief einmal ein Einbettungsfehler auf, den der Quelltext
nicht hatte. Bildschirmfotos landen in `tests/output/`.

Geprüft wird in Chromium, dem Kern von Chrome und Edge – und zwar im vollständigen Browser ohne Fenster,
nicht in der abgespeckten „Headless Shell“, die Playwright sonst nimmt. Mit
`BAO_CHROMIUM=/pfad/zu/chrome npm run test:e2e` läuft derselbe Durchlauf in einem anderen Chromium. Jeder
Abschnitt beginnt in einem frischen privaten Fenster; nur der Abschnitt zur Sicherung in einen Ordner
benutzt ein richtiges Profil, weil sich der Browser einen Ordner nur dort verlässlich merkt. Firefox und
Safari sind nicht Teil des Testlaufs – offen ist dort auch, ob sie die Datenbank beim Start per Doppelklick
überhaupt hergeben; wenn nicht, greift der Rückfall. Ebenso wenig lässt sich automatisch prüfen, was nur am
Gerät zu sehen ist: der echte Stift, die aufgelegte Hand, der Ordnerdialog des Browsers, der Beamer und ein
Browser, der seine Datenbank bei knappem Platz wirklich räumt.
