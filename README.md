# Boîte à Oublis

**An der Tafel sammeln, Wortschatz aufbauen, sauber projizieren.**
Eine eigenständige, vollständig lokale Browser-App für den Fremdsprachenunterricht.
Version 1.2.0 · © Florian Nowak

Boîte à Oublis ist keine Vokabelverwaltung, sondern ein Unterrichtswerkzeug. Sie verbindet

* die **Tafel** – eine Fläche, auf der Wörter und Sätze gleichberechtigt stehen und sich frei verschieben lassen,
* das **Whiteboard** – eine unbegrenzte Fläche für Handschrift: Der Stift schreibt, der Finger verschiebt und zoomt;
  dazu Stifte, Textmarker, Radierer, Unterstreichungen und Korrekturzeichen,
* einen **langfristig wachsenden Wortschatzbestand** je Lerngruppe,
* **Wortverbindungen, Chunks und kommunikative Satzanfänge**,
* daraus zusammengestellte, situationsbezogene **Wortbanken**,
* **abgestufte sprachliche Hilfen**, die im Unterricht in Sekunden erweitert oder zurückgenommen werden,
* und eine **Projektionsansicht**, die auch aus der letzten Reihe lesbar ist.

Keine Konten, kein Server, keine Cloud, keine KI, keine Datenübertragung. Alles bleibt auf dem Lehrer-Laptop.

---

## 1. Starten

### Windows (Normalfall)

1. Den Projektordner an einen festen Ort legen, zum Beispiel `C:\Users\<Name>\Documents\boite-a-oublis`.
2. **`start.cmd`** doppelklicken.

`start.cmd` öffnet `dist/boite-a-oublis.html` im Standardbrowser. Diese eine Datei enthält die vollständige
App – kein Webserver, kein Node.js, keine Internetverbindung nötig. Sie lässt sich auch direkt doppelklicken
oder auf einen USB-Stick kopieren.

> **Wichtig:** Immer über dieselbe Datei starten. Browser trennen den lokalen Speicher nach Herkunft;
> wer die App abwechselnd über `dist/boite-a-oublis.html` und über `app/index.html` öffnet, sieht unter
> Umständen zwei getrennte Bestände. Zum Umziehen den Export/Import aus dem Bereich **Daten** verwenden.

### Andere Betriebssysteme

`dist/boite-a-oublis.html` im Browser öffnen. Fertig.

### Mit lokalem Webserver (optional)

Nur nötig, wenn ein Browser das Öffnen lokaler Dateien einschränkt:

```bash
npm start          # startet http://localhost:8765/
```

oder unter Windows `serve.cmd`. Voraussetzung ist eine Node.js-Installation.

### Empfohlene Browser

Aktuelle Versionen von Chrome, Edge oder Firefox. Für das eigene Beamerfenster müssen Pop-ups für
die Seite erlaubt sein – wird das Fenster blockiert, meldet die App das und bietet den Vollbildmodus an.

### Finger, Tastatur, Vorleseprogramm, kleines Fenster

* **Mit dem Finger:** Wo der Finger das Hauptzeigegerät ist – Tablet, Convertible im Tablet-Betrieb –,
  werden Schaltflächen und Felder 44 px hoch, die kleinen Knöpfe der Zeilen 40 px, Kästchen 24 px. Mit Maus
  oder Trackpad bleibt die Oberfläche so kompakt wie bisher. Die Leisten des Whiteboards wachsen nur
  maßvoll mit, weil sie über der Schreibfläche liegen.
* **Mit einem Vorleseprogramm:** Jedes Feld ist mit seiner Beschriftung verknüpft und heißt deshalb
  „Zielwort oder Ausdruck“ statt wie sein Beispieltext. Einträge tragen die Sprache ihres Fachs, die
  Übersetzung ist als Deutsch gekennzeichnet – *le stage* wird französisch ausgesprochen, *das Praktikum*
  deutsch. Überschriften folgen ohne Sprung aufeinander, eine Leerstelle wird als „Leerstelle“ vorgelesen,
  ein Element der Tafel heißt, wie es an der Tafel steht.
* **Kontrast:** Alle Texte der Oberfläche und der projizierten Fläche erreichen im hellen wie im dunklen
  Thema mindestens 4,5 : 1.
* **Kleines Fenster:** Auf dem Laptop mit 1280 Bildpunkten Breite, mit aufgeklappter Seitenleiste oder
  hochkant auf dem Tablet kürzen sich Kopfzeile und Leisten, statt sich zu überdecken. Auch auf Handybreite
  ragt nichts über den Rand – gedacht ist die App aber für Laptop, Tablet und Beamer.

---

## 2. Der erste Unterrichtseinsatz in fünf Klicks

### Mit einer Tafel (die Grundform)

1. Oben im Kopfbereich **Fach** und **Lerngruppe** wählen.
2. **Tafeln → Neue Tafel**, Titel eingeben.
3. **Beamerfenster** öffnet ein zweites Fenster; dieses auf den Beamer-Bildschirm ziehen und dort **Alt + F** drücken.
4. **Doppelklick** auf die Fläche – im Beamerfenster genügt das ebenfalls – und lostippen.
5. Elemente mit der Maus dorthin ziehen, wo sie hingehören.

### Mit einem Whiteboard (Handschrift)

1. **Whiteboards → Neues Whiteboard**, Titel eingeben.
2. Mit dem Stift schreiben. Ein Finger verschiebt die Fläche, zwei Finger zoomen.
3. Links das Werkzeug wählen: Stift, Marker, Textmarker, Korrekturzeichen (samt Unterstreichungen), Radierer, Auswahl.
4. **Vollbild** (`F`) für den Beamer-Bildschirm.

### Mit einer Wortbank (vollständige Ansicht)

1. Auf der Startseite eine Wortbank anklicken → **Projizieren**.
2. **Beamerfenster** oder **Vollbild** für die Projektion auf dem aktuellen Bildschirm.
3. Mit **1 / 2 / 3** die Unterstützungsstufe steuern, mit **← →** blättern.
4. Spontan gebraucht? **Strg + L** → Live-Hilfe eingeben → erscheint sofort am Beamer.

### Tastenkürzel

| Überall | |
|---|---|
| `Strg + K` | Schnellsuche über den gesamten Bestand |
| `Strg + L` | Live-Hilfe einblenden |
| `Strg + B` | Beamerfenster öffnen / schließen |
| `Strg + Z` / `Strg + Umschalt + Z` | Rückgängig / Wiederherstellen (in einem Textfeld: die Tipparbeit dort) |
| `Strg + S` | Sicherungsdatei erstellen |
| `Alt + 1 … 9` | Ansicht wechseln |
| `Enter` · `Esc` in einem Dialog | bestätigen · abbrechen (`Strg + Enter` bestätigt auch aus mehrzeiligen Feldern) |

Solange ein Dialog offen ist, gehört die Tastatur dem Dialog: `Strg + Z`, `Strg + K` oder `Alt + Ziffer`
wirken nicht dahinter. Wer schon etwas eingetragen hat, verliert es nicht durch ein versehentliches `Esc`
oder einen Klick daneben – der Dialog fragt erst nach; ein zweites `Esc` verwirft.

| Auf einer Tafel (Vorschau **und** Beamerfenster) | |
|---|---|
| Doppelklick | Element anlegen oder ändern |
| Ziehen | Element verschieben |
| einfach lostippen | Element anlegen – mit jedem Buchstaben |
| `← ↑ ↓ →` · `+` `−` · `Entf` | rücken · Größe · von der Tafel nehmen |
| `Alt + B` · `Alt + F` | Bildschirm leeren oder wieder zeigen · Vollbild |

| Auf einem Whiteboard | |
|---|---|
| `T` `M` `X` `K` `R` `L` `H` | Werkzeug: Stift · Marker · Textmarker · Korrekturzeichen · Radierer · Auswahl · Verschieben |
| `+` `−` `0` · `F` | Zoom · Vollbild |
| `Strg + Mausrad` · `Leertaste` + Ziehen | zoomen · Fläche verschieben |
| `Entf` / `Esc` | Auswahl löschen / aufheben |

| In der Wortbank-Projektion (Steuerfenster **und** Beamerfenster) | |
|---|---|
| `← →` | eine Seite zurück / weiter |
| `Pos1` / `Ende` | erste / letzte Seite |
| `Leertaste` | Automatik starten / anhalten |
| `1` `2` `3` | Unterstützungsstufe |
| `B` | Bildschirm leeren (schwarz) |
| `C` | Abschreibmodus |
| `F` | Vollbild |
| `+` `−` | Schrift größer / kleiner |
| `Esc` | Vollbild-Überlagerung beenden |

---

## 3. Die Tafel – die einfache Grundform

Die Tafel ist Boîte à Oublis auf das Wesentliche zurückgenommen: **eine Fläche, Elemente darauf, sonst nichts.**

**Ob Wort oder Satz, spielt keine Rolle.** Auf der Tafel gibt es nur *Elemente*. „le stage“ steht neben
„Je voudrais expliquer que ___.“ – beides ist dasselbe: ein Stück Sprache an einer selbst gewählten Stelle.
Es gibt keine Abschnitte, keine Seiten und nichts zu blättern.

### Bedienung auf der Fläche

| | |
|---|---|
| **Doppelklick auf eine freie Stelle** | legt dort ein Element an |
| **Doppelklick auf ein Element** | ändert seinen Text |
| **Ziehen** | verschiebt |
| **einfach lostippen** | öffnet die Eingabe – mit jedem Buchstaben |
| `← ↑ ↓ →` | rückt das ausgewählte Element (mit `Umschalt` in größeren Schritten) |
| `+` `−` | Element größer / kleiner |
| `Entf` | von der Tafel nehmen – der Eintrag selbst bleibt im Bestand |
| `Alt + B` / `Alt + F` | Bildschirm leeren oder wieder zeigen / Vollbild |

Buchstaben gehören auf der Tafel immer dem Text – deshalb liegen Schwarzbild und Vollbild auf `Alt`.
Ist der Bildschirm geleert, zeigt die nächste Taste die Tafel wieder, ohne etwas anzulegen. Belegt der
Browser eine der beiden Kombinationen selbst, tun die Schaltflächen **Bildschirm leeren** und
**Vollbild** dasselbe.

Das alles gilt **auch unmittelbar im Beamerfenster.** Wer mitten in der Stunde am Beamer ein Wort ergänzt
oder ein Element an eine andere Stelle zieht, arbeitet in denselben Daten: Vorschau, Vollbild-Überlagerung
und Beamerfenster zeigen immer denselben Stand. Mehrere Zeilen auf einmal eingefügt ergeben mehrere
Elemente, versetzt abgelegt.

Gespeichert wird die **Mitte eines Elements als Anteil der Fläche**. Deshalb sitzt es auf jeder Auflösung
an derselben Stelle – die Vorschau zeigt genau das Bild des Beamers. **Ordnen** stellt jederzeit ein
gleichmäßiges Raster wieder her.

### Eine Tafel gehört einer Lerngruppe

Beim Anlegen werden **Fach (Sprache)** und **Lerngruppe (Klasse)** ausdrücklich gewählt; vorgeschlagen ist,
was oben in der Kopfzeile eingestellt ist. Daran hängt mehr als eine Beschriftung:

* Auf die Tafel kommt nur, was zu dieser Lerngruppe gehört – *Aus dem Bestand holen* durchsucht ausschließlich
  ihren Bestand, und ein Eintrag aus einer anderen Sprache wird abgewiesen. Sonst stünde etwa ein
  französischer Artikel farbig auf einer englischen Tafel.
* Wird eine Tafel geöffnet, **zieht der Arbeitskontext oben mit**. Was auf der Fläche entsteht, landet damit
  im richtigen Bestand.
* Wird die Lerngruppe oben gewechselt, während eine Tafel offen ist, führt der Weg zurück zur Übersicht –
  die Tafel gehört ja nicht zur neuen Gruppe.

Liegt aus einem älteren Bestand doch ein fremdes Element auf einer Tafel, kennzeichnet die Liste neben der
Fläche es mit **andere Lerngruppe**; das Papierkorbsymbol nimmt es herunter.

### Später ergänzen

Ein auf der Fläche getipptes Element ist ein **gewöhnlicher Eintrag des Bestands** – zunächst nur Text.
In der Liste neben der Fläche trägt er die Kennzeichnung **nur Text**; das Stiftsymbol öffnet den
vollständigen Editor mit Artikel, Formhinweis, Wortverbindung, Chunk, Erklärung, Übersetzung, Beispielsatz,
Lautschrift, Thema und Niveau. Er taucht damit auch überall sonst auf: in der Wortschatzliste, in der
Schnellsuche, in Wortbanken, im Export.

Was ergänzt wurde, wirkt sofort auf die Tafel zurück. Zwei Schalter je Tafel entscheiden darüber:

* **Artikel zeigen** – vorhandene Artikel erscheinen farbig nach Genus (`le` blau, `la` rot),
* **Deutsch zeigen** – die deutsche Entsprechung erscheint unter dem Element.

Umgekehrt lässt sich alles, was die Lerngruppe schon kennt, über **Aus dem Bestand holen** auf die Tafel
legen – Wortschatzeinträge und Satzanfänge gleichermaßen. Eine ganze **Wortbank** wird über
*Tafeln → Aus einer Wortbank* zu einer Tafel; die Einträge verteilen sich gleichmäßig und sind danach
frei verschiebbar. Aus der Wortschatzliste heraus geht es ebenso: Einträge ankreuzen (oder
**Alle angezeigten auswählen**) und **Auf eine Tafel** wählen.

Wer auf der Tafel etwas tippt, das die Lerngruppe **schon im Bestand** hat, bekommt genau diesen Eintrag –
mit Artikel und Übersetzung – statt einer Dublette. Derselbe Abgleich warnt im Eintragsformular und
überspringt bei **Mehrere Zeilen einfügen**, was schon vorhanden ist.

Läuft eine Tafel, legt die **Live-Hilfe** (`Strg + L`) ihren Text als Element auf diese Tafel, statt sie
am Beamer zu verdrängen.

### Einfache Grundform oder vollständige Ansicht

Der Knopf **Ansicht** in der Kopfzeile nennt den geltenden Umfang und schaltet zwischen beiden um:

* **einfache Grundform** – Tafeln, Elemente, Lerngruppen, Daten. Mehr nicht.
* **vollständige Ansicht** – zusätzlich Startseite, Satzanfänge, Wortbanken und Projektion.

Ein frisch eingerichteter Bestand startet in der Grundform. Versteckt wird dabei nichts, was verloren ginge:
Es sind dieselben Daten, nur die Navigationsleiste ist kürzer. Ein vorhandener Bestand behält beim
Aktualisieren die vollständige Ansicht.

---

## 4. Das Whiteboard – Handschrift auf unbegrenzter Fläche

Ein Whiteboard ist die zweite Fläche der App: nicht Elemente aus dem Bestand, sondern **freie Handschrift**.
Es gibt keinen Rand – wer nach rechts oder unten schiebt, bekommt mehr Platz – und keine feste Auflösung:
Striche werden als Vektoren gespeichert und bleiben in jeder Vergrößerung scharf.

### Stift und Finger

Die Fläche unterscheidet, womit sie berührt wird:

| Eingabe | Wirkung |
|---|---|
| Stift | schreibt mit dem gewählten Werkzeug – druckempfindlich |
| ein Finger | verschiebt die Fläche |
| zwei Finger | zoomen (Pinch) und verschieben zugleich; der Punkt zwischen den Fingern bleibt unter den Fingern |
| Handballen neben dem Stift | wird ignoriert |
| Stift umgedreht oder Seitentaste | radiert |
| Maus | zeichnet; Mausrad rollt, `Strg + Mausrad` zoomt, mittlere Taste oder `Leertaste` + Ziehen verschiebt |

Für Geräte ohne Stift gibt es unten links den Schalter **„Finger zeichnet“**; zwei Finger verschieben und
zoomen dann weiterhin.

### Der Stift schreibt wie ein Füller

Die Strichbreite folgt dem Druck stufenlos, so wie eine Feder nachgibt: Leicht aufgesetzt entsteht ein
Haarstrich, fest aufgedrückt wird die Linie bis zu doppelt so breit wie eingestellt, und beim Abheben läuft
sie spitz aus. Gewöhnlicher Schreibdruck ergibt genau die gewählte Breite – niemand muss fest aufdrücken, um
lesbar zu schreiben. Ein Tupfer wird ein runder Punkt in voller Breite, damit i-Punkte, Akzente und
Satzzeichen nicht verschwinden.

Wie stark die Feder nachgibt, legt der Schalter **Druck** in den Optionen des Stifts fest:

| Druck | Wirkung |
|---|---|
| aus | gleichmäßige Linie in der gewählten Breite |
| normal | wie ein Füller (Voreinstellung) |
| stark | weiche Feder: Haar- und Schattenstriche unterscheiden sich deutlicher |

Maus, Finger und Stifte ohne Drucksensor schreiben nach dem Tempo: langsam gezogen wird die Linie breiter, im
Schwung feiner. Der Marker gibt dem Druck nur wenig nach, der Textmarker gar nicht. Striche, die vor dieser
Feder geschrieben wurden, behalten ihre Breite.

### Werkzeuge

| Werkzeug | Taste | |
|---|---|---|
| Stift | `T` | Handschrift wie mit dem Füller: leicht aufgesetzt fein, fest aufgedrückt breit, die Enden laufen spitz aus |
| Marker | `M` | breiter Filzstift |
| Textmarker | `X` | halbtransparent; liegt immer hinter der Tinte, auch wenn er später gezogen wird |
| Korrekturzeichen | `K` (auch `U`) | **Tippen** setzt das gewählte Zeichen: Häkchen, halbes Häkchen (durchgestrichen), Auslassungszeichen oder ein Kürzel (Gr, O, V, Conj, Acc, G). **Waagerecht ziehen** unterstreicht – durchgezogen, gestrichelt, gepunktet oder wellig; einfach oder doppelt; mit Haken rechts |
| Radierer | `R` | „Ganzer Strich“ entfernt berührte Striche, „Fein“ nur die berührte Stelle |
| Auswahl | `L` | einkreisen, dann verschieben, umfärben oder mit `Entf` löschen |
| Verschieben | `H` | Fläche mit Stift oder Maus verschieben |

Unterstreichungen und Korrekturzeichen folgen dem Korrekturwerkzeug *Capy-note*: dieselben Formen, dieselben
Kürzel, dieselbe Bedienung (waagerecht ziehen, Haken am rechten Ende). Beides ist **ein** Werkzeug, ohne
Umschalten: Die Unterstreichung übernimmt Farbe und Größe des gewählten Zeichens – wer das orange „O“ wählt,
unterstreicht auch orange. Ein Tipp darf dabei ein paar Pixel verrutschen, ohne zur Linie zu werden; wer eine
begonnene Linie zum Anfang zurückzieht, bricht sie ab. Farbe, Breite und Stil jedes Werkzeugs
bleiben gemerkt. Acht Tintenfarben – Blau, Rot und Grün sind die Genusfarben der App – und fünf
Textmarkerfarben passen sich hellem und dunklem Papier an.

### Fläche und Daten

Der Hintergrund ist Blanko, Linien, Kästchen oder Punkte. `F` schaltet das Vollbild ein, `+` `−` `0` steuern
den Zoom, **Einpassen** holt alles Geschriebene ins Bild. Auch im Vollbild bleibt alles erreichbar:
Meldungen, die Schnellsuche (`Strg + K`) und die Live-Hilfe (`Strg + L`) erscheinen über der Fläche. Wer
sehr lange ohne abzusetzen schreibt, merkt nichts davon, dass die App den Strich nach 6.000 Stellen
teilt – die Tinte folgt dem Stift weiter. Ein Whiteboard gehört wie eine Tafel einer
Lerngruppe; die Übersicht zeigt eine Vorschau jedes Whiteboards. Die Striche liegen im gewöhnlichen Bestand:
automatisch lokal gespeichert, in Export und Import enthalten und mit `Strg + Z` rückgängig – Strich für Strich.

**Als Bild speichern** (Pfeilsymbol in der Übersicht und im Kopf des Whiteboards) schreibt alles
Geschriebene als PNG-Datei – nicht nur den sichtbaren Ausschnitt, stets hell wie auf Papier und in
doppelter Auflösung. So kommt ein Tafelbild aufs Arbeitsblatt oder auf die Lernplattform.

---

## 5. Wie die Inhalte organisiert sind

```
Fach (Französisch, Englisch, …)
└── Lerngruppe (9b, Jg. 9, Schuljahr 2025/26)
    ├── Unterrichtsreihe („Le stage en entreprise“)
    ├── Wortschatzbestand      ← wächst über Jahre, wird nie dupliziert
    ├── Satzanfänge            ← nach kommunikativen Funktionen geordnet
    ├── Wortbanken             ← Auswahl für eine konkrete Unterrichtsszene
    └── Tafeln                 ← freie Fläche, Elemente an selbst gewählter Stelle
```

**Der Bestand gehört der Lerngruppe, nicht der Reihe.** Eine Wortbank und eine Tafel enthalten keine
Kopien, sondern Verweise. Deshalb kann derselbe Eintrag in beliebig vielen Wortbanken auftauchen, ohne sich zu vervielfachen –
und beim Schuljahreswechsel bleibt alles erhalten.

Die Auswahl **Lerngruppe** in der Kopfzeile führt die Lerngruppen aller Fächer: Ein Griff wechselt von
der 9b in Französisch zur 10a in Englisch.

### Drucken, kopieren, weitergeben

* **Wortliste oder Vokabeltest drucken** – in der Wortschatzliste (alles Angezeigte oder die Auswahl), auf
  einer Tafel und in einer Wortbank. Das Blatt gibt es als Liste mit beiden Spalten oder als Test mit
  leerer Spalte (Deutsch → Fremdsprache oder umgekehrt), in der angezeigten Reihenfolge, alphabetisch
  oder gemischt. Gedruckt wird über den Druckdialog des Browsers; dort lässt es sich auch als PDF speichern.
* **Als Text kopieren** – dieselben Zeilen, Zielwort und Deutsch durch Tabulator getrennt, zum Einfügen in
  Textverarbeitung, Tabelle oder Lernplattform.
* **Für eine andere Lerngruppe kopieren** (Pfeilsymbol auf den Kacheln der Tafeln, Whiteboards und
  Wortbanken) – die Parallelklasse bekommt dieselbe Stunde. Was es im Bestand der anderen Lerngruppe noch
  nicht gibt, kommt dort als „neu“ hinzu; Vorhandenes wird wiederverwendet. Angeboten wird es, sobald
  ein Fach mehr als eine Lerngruppe hat.

### Satzanfänge erfassen

Satzanfänge sind nach ihrer **Verwendung** geordnet – „eine Meinung äußern“, „begründen“,
„widersprechen“ und so weiter. Diese Bezeichnungen sind **frei benennbar**: Im Editor lässt sich eine
vorhandene auswählen oder einfach eine neue eintippen; sie wird beim Speichern angelegt und steht
danach überall zur Verfügung (Filter, Projektionsüberschriften, Einstellungen).

Für die Leerstellen gibt es einen Knopf **Leerstelle einfügen** – man muss keine Unterstriche tippen.
Als Leerstelle erkannt werden `___` (mehrere Unterstriche), `...` und `…`; in der Projektion erscheinen
sie als ruhige Linie.

### Lautschrift eingeben

Das Feld **Aussprache / Betonung** im Eintragseditor öffnet beim Anklicken eine **virtuelle IPA-Tastatur**.
Sie hat vier Register – Französisch, Englisch, Spanisch und ein Register mit Klammern, Betonungs- und
Längenzeichen sowie Diakritika. Das zum Fach passende Register ist vorgewählt.

* Zeichen werden an der Cursorposition eingefügt, der Fokus bleibt im Feld – Tippen und Klicken lassen
  sich mischen.
* Über allen Registern steht eine Zeile mit den ständig gebrauchten Zeichen: `[ ]`, `/ /`, `ˈ`, `ˌ`, `ː`, `.`
  Die Klammertasten setzen den Cursor gleich dazwischen.
* Zu jedem Zeichen gehört ein Beispielwort (`ɛ̃` – *vin*, `θ` – *think*, `β` – *haber*). Es erscheint in der
  Hinweiszeile, sobald man ein Zeichen berührt oder mit der Tabulatortaste anspringt.
* **Löschen** nimmt ein ganzes Zeichen samt Kombinationszeichen zurück – ein Klick eingefügt, ein Klick weg.
* `Esc` schließt zuerst die Tastatur und erst beim zweiten Mal den Dialog, damit keine halb fertige
  Eingabe verloren geht.

### Genus und Artikelfarben

Maskulin ist blau, feminin rot, neutrum grün. Welcher Artikel welches Genus zeigt, hängt von der
**Sprache des Fachs** ab – `le` ist französisch maskulin, italienisch aber feminin Plural:

| Sprache | Artikel mit Farbe | ohne Farbe, solange der Formhinweis fehlt |
|---|---|---|
| Französisch | `le` `un` `du` `au` · `la` `une` | `l’` `les` `des` |
| Spanisch | `el` `un` `los` `unos` · `la` `una` `las` `unas` | – |
| Italienisch | `il` `lo` `un` `uno` `i` `gli` · `la` `una` `un’` `le` | `l’` |
| Portugiesisch | `o` `um` `os` `uns` · `a` `uma` `as` `umas` | – |
| Deutsch | `der` · `die` `eine` · `das` | `ein`; `die` mit dem Hinweis `Pl.` |
| Niederländisch | `het` (neutrum) | `de` |

Der **Formhinweis hat das letzte Wort** (`m.`, `f.`, `n.`, auch `masculin`, `weiblich`, `neutrum`):
`el agua` mit `f.` wird rot, `l’entreprise` mit `f.` ebenso, `les horaires` mit `m. pl.` blau. Der Hinweis
darf auch gleich hinter dem Artikel stehen (`l’ (m.)`). Die häufigsten spanischen Feminina mit `el`
(`el agua`, `el aula`, `el hambre` …) erkennt die App von selbst. `le / la` behält beide Farben. Gibt es
keinen Anhaltspunkt, bleibt der Artikel neutral grau: **lieber keine Farbe als eine falsche.** Englisch
und andere Sprachen ohne Artikelgenus bleiben ungefärbt – auch wenn im Formhinweis `n.` für *noun* steht.

Die Sprache erkennt die App am Namen des Fachs („Französisch“, „Spanisch“, „DaZ“ …). Wer ein Fach anders
nennt, wählt sie unter *Lerngruppen → Fach bearbeiten → Sprache der Einträge*. Ist die Sprache unbekannt,
gilt eine gemeinsame Tabelle der häufigsten Artikel.

Die Farben gelten überall gleich – in der Projektion, in der Wortschatzliste und im Wortbank-Editor.
Auf dunklem Hintergrund werden dieselben Farben aufgehellt, damit sie lesbar bleiben.

### Status eines Wortschatzeintrags

| Status | Bedeutung |
|---|---|
| **neu** | wird gerade eingeführt |
| **aktiv** | gehört zur laufenden Reihe |
| **auffrischen** | aus einer früheren Reihe, soll wieder aufgegriffen werden |
| **gesichert** | Grundbestand der Lerngruppe |
| **archiviert** | vorläufig aus dem aktiven Bestand genommen |

Der Status ist der Kern des Mitwachsens: Er entscheidet, was im Filter auftaucht, was in eine Wortbank
wandert und was beim Schuljahreswechsel passiert.

### Schuljahreswechsel

**Lerngruppen → „Ins nächste Schuljahr“** erhöht die Jahrgangsstufe, schreibt das Schuljahr fort und
notiert den Schritt im Verlauf der Lerngruppe. Auf Wunsch:

* was neu oder aktiv war, wird **Grundbestand**,
* der Wortschatz der letzten Reihe wird auf **auffrischen** gesetzt,
* laufende Reihen werden abgeschlossen,
* eine neue Reihe wird angelegt.

Es entstehen **keine Kopien**. Der Schritt lässt sich mit `Strg + Z` zurücknehmen.

---

## 6. Abgestufte Hilfen

Drei Stufen, die im Unterricht mit einem Tastendruck wechseln:

| Stufe | zeigt |
|---|---|
| **1 · Impuls** | nur die Schlüsselwörter, sehr groß, zentriert |
| **2 · Chunks** | zusätzlich Wortverbindungen, Chunks und Satzanfänge |
| **3 · Vollbild** | zusätzlich Erklärung, Beispielsatz, deutsche Entsprechung, Aussprache |

Welches Feld ab welcher Stufe erscheint, ist unter **Daten → Einstellungen** frei zuzuordnen.
Zusätzlich lässt sich in der Steuerungsansicht **jede einzelne Hilfe** ein- und ausblenden – etwa „alles
außer der Übersetzung“. Ein Stufenwechsel setzt diese Einzelschalter wieder auf die Voreinstellung.

Der **Fokusmodus** zeigt nur einen Abschnitt (zum Beispiel nur die Satzanfänge), dafür deutlich größer.

---

## 7. Projektion

Die Projektionsansicht ist bewusst reduziert: keine Bedienelemente, kein Menü, keine Dekoration.

* **Sehr große Schrift**, die sich an Breite *und* Höhe der Ausgabefläche orientiert.
* **Nichts wird gequetscht.** Passt eine Wortbank nicht auf eine Seite, wird sie automatisch auf mehrere
  Abschnitte verteilt – die Aufteilung entsteht durch echtes Messen im Browser, nicht durch Schätzen.
  Gleichzeitig begrenzt eine einstellbare Obergrenze (Voreinstellung 12) die Einträge je Seite.
* **Farbe nur mit Bedeutung.** Die einzige inhaltliche Farbcodierung ist das **Genus des Artikels**:
  <br>**maskulin = dunkelblau, feminin = dunkelrot, neutrum = dunkelgrün** – die aus dem Unterricht
  vertraute Konvention der/die/das. Bei Doppelformen wird jedes Teilstück einzeln eingefärbt
  („**le** / **la** responsable“). Alles Weitere ist reine Hierarchie: Zielsprache = Tinte,
  Wortverbindung/Chunk = Akzentfarbe, deutsche Entsprechung = gedämpftes Blaugrau,
  Beispielsatz = kursiv, Live-Hilfe = warmer Akzent.
* **Leerstellen** in Satzanfängen werden als ruhige Linie dargestellt (im Text als `___` geschrieben).
* **Zwischenüberschriften** nach kommunikativer Funktion erscheinen automatisch, sobald ein Abschnitt
  mehrere Funktionen enthält – und werden bei einem Seitenumbruch wiederholt, nie allein gelassen.
* **Fortschritt** erscheint dezent: Punkte, Seitenzahl und – nur bei laufender Automatik – ein schmaler
  Zeitbalken. Abschaltbar.
* **Hell oder dunkel** je nach Raum, umschaltbar in der Steuerung.

### Zwei Wege auf den Beamer

1. **Eigenes Beamerfenster** (bevorzugt): ein zweites Browserfenster, das auf den zweiten Bildschirm gezogen
   und dort mit `F` (bei einer Tafel: `Alt + F`) in den Vollbildmodus gesetzt wird. Es zeigt immer denselben
   Stand wie die Steuerung.
2. **Vollbild-Überlagerung**: Wenn der Browser das Pop-up blockiert oder nur ein Bildschirm zur Verfügung
   steht, blendet die App die Projektion als Vollbild über die eigene Oberfläche.

Beide Wege lassen sich jederzeit kombinieren; die kleine Vorschau in der Steuerung spiegelt immer das,
was die Lernenden sehen.

### Automatisches Weiterschalten

Abschnittsweise, nie fließend. Intervall frei wählbar (Voreinstellungen 20–90 s), sofortiges Pausieren und
Fortsetzen, Vor- und Zurückspringen, verständliche Fortschrittsanzeige. Am Ende bleibt die letzte Seite
stehen – ein Neustart passiert nur, wenn er ausdrücklich eingeschaltet ist. Der **Abschreibmodus** friert die
Seite ein und blockiert die Automatik. Eine **Live-Hilfe pausiert automatisch**. Die Restzeit folgt der
Uhr: Auch wenn das Steuerfenster im Hintergrund liegt und der Browser es bremst, wechseln die Seiten zur
eingestellten Zeit. Systemweit reduzierte Bewegung (`prefers-reduced-motion`) schaltet alle Übergänge ab.

---

## 8. Datensicherung

Alles liegt im lokalen Speicher des Browsers (`localStorage`, Schlüssel `bao.state.v1`) und wird nach jeder
Änderung automatisch gesichert. Die Fußzeile zeigt den Speicherstand. Kann der Browser nicht speichern,
bleibt unter der Kopfzeile eine Meldung stehen, bis es wieder klappt (siehe „Wenn etwas nicht stimmt“).

Der Browserspeicher ist aber kein Tresor: Wird er geleert oder der Rechner gewechselt, hilft nur eine
**Sicherungsdatei**. Deshalb steht ihr Stand ebenfalls in der Fußzeile („Sicherungsdatei: heute“ oder
„Letzte Sicherungsdatei: …“, wenn es seither Änderungen gibt). Ein Klick darauf oder `Strg + S` erstellt
die Datei. Laufen eine Woche lang Änderungen ohne Datei auf, erinnert die App beim Start daran –
höchstens einmal am Tag.

### Von selbst in einen Ordner (Chrome und Edge)

Unter **Daten → Von selbst in einen Ordner → Ordner wählen …** lässt sich einmal ein Ordner bestimmen, am
besten auf dem Stick oder in der Schul-Cloud. Von da an schreibt die App die Sicherungsdatei selbst hinein:

* etwa 20 Sekunden nach der letzten Änderung, bei durchgehender Arbeit spätestens nach drei Minuten, und
  wenn man in ein anderes Fenster wechselt;
* **je Tag eine Datei** `boite-a-oublis_auto_JJJJ-MM-TT.json`. Ein Fehler von heute überschreibt also nicht
  die Datei von gestern. Aufbewahrt werden die jüngsten 14 Tage; ältere Tagesdateien entfernt die App.
  Alles andere im Ordner rührt sie nicht an;
* `Strg + S` und der Klick in der Fußzeile schreiben dann sofort in diesen Ordner statt in den
  Download-Ordner. **Alle Daten exportieren** lädt weiterhin eine Datei herunter.

Der Browser fragt beim Wählen, ob die Seite den Ordner bearbeiten darf. **Nach einem Neustart des Browsers
kann er diese Freigabe erneut verlangen.** Die App schreibt dann nicht still ins Leere: Sie meldet es beim
Start, die Fußzeile zeigt „Ordner für die Sicherung freigeben“, und ein Klick darauf (oder `Strg + S`) holt
die Freigabe zurück. Wer in der Rückfrage des Browsers die dauerhafte Erlaubnis wählt, wird nicht wieder
gefragt. Ist der Ordner einmal nicht erreichbar – Stick abgezogen, Laufwerk voll –, steht das ebenfalls in
der Fußzeile, und der Bestand gilt weiter als ungesichert.

Solange die App wegen eines beschädigten, neueren oder geteilten Bestands angehalten ist (siehe „Wenn etwas
nicht stimmt“), schreibt sie nicht in den Ordner; `Strg + S` gibt dann eine Datei in die Hand.

Firefox und Safari bieten die Schnittstelle dafür nicht an (File System Access API). Dort bleibt es beim
Herunterladen, und die Datenansicht sagt das. Welcher Ordner gewählt ist, merkt sich der Browser in seiner
IndexedDB – es steht nicht im Bestand und wandert nicht mit auf einen anderen Rechner.

### Export

**Daten → Alle Daten exportieren** (oder `Strg + S`) schreibt eine Datei
`boite-a-oublis_JJJJ-MM-TT_hhmm.json` mit dem gesamten Bestand samt Tafeln, Whiteboards und Einstellungen.
Die Datei ist gegliedert und mit einem Texteditor lesbar; nur die Zahlenreihen der Handschrift stehen je
Strich in einer Zeile – das hält sie bei viel Handschrift auf gut einem Drittel der früheren Größe.
Zusätzlich lässt sich der Wortschatz einer Lerngruppe als CSV ausgeben. Die Ansicht *Daten* zeigt, wie
voll der Browserspeicher ist – am meisten Platz brauchen Whiteboards mit viel Handschrift.

### Import

Datei auswählen oder ins Fenster ziehen – das Ablegen klappt in jeder Ansicht, auch für eine CSV-Liste.
Die App **prüft zuerst** (Format, Kennzeichen, Datenversion,
Verweise) und zeigt dann einen Vergleich „jetzt / in der Datei“. Erst danach wird entschieden:

| Möglichkeit | Wirkung |
|---|---|
| **Zusammenführen** | Vorhandenes bleibt, Neues kommt hinzu; bei gleicher Kennung gewinnt der jüngere Stand |
| **Wiederherstellen** | Der jetzige Bestand wird vollständig ersetzt (mit zusätzlicher Rückfrage) |
| **Abbrechen** | Es passiert nichts |

Vor jedem schreibenden Import wird eine **Sicherheitskopie** des bisherigen Standes abgelegt
(wiederherstellbar unter *Daten*), und der Schritt landet im Rückgängig-Verlauf. Passt die Kopie nicht
mehr in den Browserspeicher, lädt die App den bisherigen Stand stattdessen als Datei
`boite-a-oublis_vorheriger-stand_JJJJ-MM-TT_hhmm.json` herunter und sagt das.
Fremde oder beschädigte Dateien werden mit einer verständlichen Meldung abgelehnt, ohne etwas zu verändern.

### Wenn etwas nicht stimmt

Die App überschreibt nichts stillschweigend. In diesen Fällen meldet sie sich:

| Lage | Was geschieht |
|---|---|
| **Der Speicher des Browsers ist voll** | Unter der Kopfzeile bleibt eine Meldung stehen – auch im Vollbild des Whiteboards. Ihre Schaltfläche erstellt sofort eine Sicherungsdatei; **Platz schaffen** führt zu *Daten*. Ist wieder Platz, speichert die App von selbst weiter. Ab etwa 80 % Belegung weist sie schon beim Start darauf hin. |
| **Der gespeicherte Bestand lässt sich nicht lesen** | Die App hält beim Start an und fragt: Sicherungsdatei einlesen oder neu beginnen. Die beschädigten Daten bleiben erhalten und lassen sich als Datei sichern. |
| **Teile des Bestands waren unlesbar** | Die App nennt die Reparaturen, bevor sie etwas speichert. Der unveränderte Stand bleibt erhalten. |
| **Der Bestand stammt aus einer neueren Programmversion** | Er wird nur zum Ansehen geöffnet; dieses Fenster speichert nichts. Mit der neueren Programmdatei geht es wie gewohnt weiter. |
| **Die App ist in zwei Fenstern oder Tabs offen** | Was im einen gespeichert wird, erscheint im anderen. Jedes Fenster behält Fach und Lerngruppe. Haben beide Ungespeichertes, fragt die App, welcher Stand gilt – oder führt beide zusammen. |

Was die App dabei nicht überschreibt, legt sie als **beiseitegelegten Stand** ab. Unter *Daten* lässt er
sich als Datei sichern und, wenn er nicht mehr gebraucht wird, löschen.

### Beispieldaten

Ein frischer Bestand bringt zwei Beispiel-Lerngruppen mit. **Beispiele entfernen** (im Hinweis über den
Tafeln oder unter *Daten*) nimmt genau diese beiden Lerngruppen mit allem Zugehörigen heraus; Fächer und
eigene Lerngruppen bleiben. Wer eine Lerngruppe oder ein Fach löscht, sieht vorher, was daran hängt –
Tafeln und Whiteboards eingeschlossen.

### CSV-Import

Für vorhandene Listen aus Tabellenprogrammen. Die App erkennt das Trennzeichen (Tabulator, `;`, `,`, `|`)
daran, dass es die Zeilen gleichmäßig teilt – Kommas im Text stören eine Liste mit Tabulatoren also
nicht. Gängige Überschriften werden zugeordnet: *Zielwort, Artikel, Deutsch, Wortverbindung, Chunk,
Erklärung, Beispiel, Aussprache, Thema, Tags, Niveau, Status* ebenso wie Sprachnamen
(„Französisch;Deutsch“, „Wort (frz.);Bedeutung (dt.)“).

Vor dem Import zeigt der Dialog eine Vorschau und sagt, was geschehen wird: wie viele Zeilen neu sind,
wie viele es schon gibt und wie viele kein Zielwort haben. Ändern lassen sich das **Trennzeichen**, der
Schalter **Erste Zeile ist Überschrift** und die Zuordnung jeder Spalte. **Dubletten überspringen** ist
voreingestellt. Als Dublette gilt nur, was genauso geschrieben ist wie ein vorhandener Eintrag oder eine
frühere Zeile der Datei, mit oder ohne Artikel – „le tour“ und „la tour“ bleiben zwei Wörter, „où“ ist
nicht „ou“.

Für den Alltag gibt es außerdem **Mehrere Zeilen einfügen**: eine Zeile je Eintrag, getrennt durch
`=`, `–`, `-`, Semikolon oder Tabulator.

### Versionierung des Datenformats

Jede Sicherung trägt eine `schemaVersion`. Beim Laden hebt eine Kette von Migrationen
(`app/js/core/migrations.js`) ältere Stände schrittweise an. Neuere Dateien als die installierte
Programmversion werden erkannt und höflich abgelehnt, statt Daten zu beschädigen. Liegt ein neuerer Bestand
schon im Browserspeicher, öffnet ihn die ältere Programmdatei nur zum Ansehen.

---

## 9. Projektstruktur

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
│       │                         stock (Bestandspflege: wiedererkennen, kopieren, entfernen)
│       ├── data/seed.js          Beispieldaten
│       ├── ui/                   layers (Meldungen und Dialoge ziehen mit ins Vollbild), toast, modal,
│       │                         components, ipa (Lautschrift-Tastatur),
│       │                         print (Wortliste, Vokabeltest), handover (Kopie für die Parallelklasse),
│       │                         safeguard (Meldungen und Rückfragen zum Schutz des Bestands)
│       ├── projection/           stage-style, deck, render, output, session,
│       │                         board (freie Fläche)
│       ├── whiteboard/           ink (Geometrie: Treffer, Radieren, Lasso),
│       │                         canvas (Zeichnen, Stift/Finger/Maus, Werkzeuge),
│       │                         export (Whiteboard als Bild)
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
└── docs/datenmodell.md           Referenz des Datenmodells
```

### Befehle

```bash
npm run build               # dist/boite-a-oublis.html neu erzeugen
npm run check               # Dateien, Syntax, Versionsnummer, Einzeldatei, keine externen Verweise
npm run test:unit           # die reine Logik prüfen, ohne Browser, in unter einer Sekunde
npm test                    # dasselbe und danach die Bedienabläufe im Browser (Playwright)
npm run set-version 1.4.0   # die Versionsnummer an allen Stellen setzen
npm start                   # lokaler Webserver auf http://localhost:8765/
```

Es gibt **keine Laufzeit-Abhängigkeiten**. `package.json` enthält keine `dependencies`. Nur der Testlauf im
Browser braucht Playwright; es steht mit fester Version unter `devDependencies`, und `package-lock.json` hält
sie fest. Einmalig einrichten: `npm install`, danach `npx playwright install chromium`. Bauen, Selbstprüfung
und die schnellen Tests kommen ohne jede Installation aus; vorausgesetzt ist Node.js ab Version 22.

Die Versionsnummer steht an fünf Stellen (`package.json`, `package-lock.json`, im Programm, in dieser Datei und
in `docs/datenmodell.md`). `npm run set-version` setzt sie überall zugleich, `npm run check` meldet, wenn die
Stellen auseinanderlaufen. Der Build ist reproduzierbar: Aus demselben Quelltext entsteht Zeichen für Zeichen
dieselbe Einzeldatei, und die Selbstprüfung vergleicht genau das.

---

## 10. Zentrale Architekturentscheidungen

**Handschrift liegt im selben Bestand wie alles andere.**
Die Striche eines Whiteboards sind Vektoren (Punkte mit Druck) im gewöhnlichen Zustand – nicht in einer
zweiten Speicherschicht. So gelten Export, Import, Zusammenführen, Migration und Rückgängig ohne Sonderfall
auch für Handschrift. Damit das beim Schreiben nicht bremst, wird je Strich genau einmal gespeichert, die
Punkte liegen kompakt (Zehntelpixel, Druck in Hundertsteln) und ausgedünnt vor, und die Fläche zeichnet sich
selbst nach, statt die ganze Ansicht neu aufzubauen. Gezeichnet wird in Weltkoordinaten auf zwei
übereinanderliegende Leinwände: unten die fertige Tinte, oben nur das, was sich gerade bewegt.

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
speichert verzögert lokal. Ansichten lesen nur und zeichnen sich nach jeder Änderung neu.

**Speicherung über `localStorage`, nicht IndexedDB.**
Textdaten in dieser Größenordnung passen bequem hinein, das Format ist portabel, und – entscheidend –
`localStorage` funktioniert beim Start über `file://` zuverlässig, IndexedDB nicht überall. Fällt die
Speicherung aus, arbeitet die App weiter und weist sichtbar auf den Nur-Sitzung-Betrieb hin.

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

## 11. Prüfen

```bash
npm run check       # ohne Browser: Dateien, Syntax, Versionsnummer, Einzeldatei, keine externen Verweise
npm run test:unit   # ohne Browser: die reine Logik, in unter einer Sekunde
npm test            # die schnellen Tests und danach mehr als 500 Prüfungen im Browser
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
Der Abschnitt zur Sicherung in einen Ordner läuft als einziger über eine http-Adresse (den Server aus
`tools/serve.mjs`): Den Ordnerdialog des Browsers kann ein Test nicht bedienen, also vertritt ihn ein
Ordner im privaten Dateisystem des Browsers, und das gibt es nur dort. Geprüft werden das Schreiben nach
einer Änderung, die Tagesdateien samt Aufräumen, der Neustart mit und ohne Freigabe, Fehler beim Schreiben
und dass ein angehaltener Bestand nichts überschreibt.
Ein eigener Abschnitt prüft dieselben Abläufe zusätzlich in der portablen
Einzeldatei `dist/boite-a-oublis.html` – dort lief einmal ein Einbettungsfehler auf, den der Quelltext
nicht hatte. Bildschirmfotos landen in `tests/output/`.

Geprüft wird in Chromium, dem Kern von Chrome und Edge. Firefox und Safari sind nicht Teil des Testlaufs;
ebenso wenig lässt sich automatisch prüfen, was nur am Gerät zu sehen ist: der echte Stift, die aufgelegte
Hand, der Ordnerdialog des Browsers und der Beamer.

---

## 12. Bewusst nicht enthalten

Benutzerkonten, Cloud-Synchronisierung, Schülergeräte, künstliche Intelligenz, automatische Übersetzung,
Lernstandsanalysen einzelner Schülerinnen und Schüler, Gamification.

---

© Florian Nowak
