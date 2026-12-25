# Änderungen

Was sich von Version zu Version geändert hat. Die Versionsnummer der laufenden App steht in ihrer Fußzeile
und in jeder Sicherungsdatei (`appVersion`).

## 1.3.0 – Dezember 2026

Fasst alles zusammen, was seit dem 6. November 2026 unter der Nummer 1.2.0 dazugekommen ist.

### Zu beachten

* **Überall die neue Programmdatei benutzen.** Der Bestand trägt jetzt die Datenversion 4. Eine ältere
  Programmdatei (bis 1.2.0) öffnet ihn nach dem ersten Start mit dieser Version nur noch zum Ansehen und
  liest Sicherungsdateien aus dieser Version nicht ein. Umgekehrt geht nichts verloren: Bestand und
  Sicherungsdateien aus älteren Versionen liest diese Version wie bisher.

### Neu

* **Sicherungsdatei von selbst.** In Chrome und Edge schreibt die App die Sicherungsdatei in einen einmal
  gewählten Ordner, je Tag eine Datei, die jüngsten 14 bleiben. Verlangt der Browser die Freigabe erneut,
  sagt die App das, statt still nichts zu schreiben.
* **Stand der Sicherungsdatei in der Fußzeile.** Ein Klick oder `Strg + S` erstellt die Datei; nach einer
  Woche ungesicherter Änderungen erinnert die App.
* **Der Stift schreibt wie ein Füller.** Die Strichbreite folgt dem Druck stufenlos; Maus und Finger
  schreiben nach dem Tempo.
* **Korrekturzeichen und Unterstreichung sind ein Werkzeug.** Tippen setzt das Zeichen, waagerechtes Ziehen
  unterstreicht.
* **Weitergeben.** Wortliste und Vokabeltest drucken, als Text kopieren, ein Whiteboard als Bild speichern,
  Tafel, Whiteboard oder Wortbank für die Parallelklasse kopieren.
* **Genusfarben je Sprache.** Spanische, italienische und deutsche Artikel bekommen die richtige Farbe
  („el agua“ bleibt feminin); Englisch bleibt ohne Farbe. Die Sprache eines Fachs lässt sich festlegen.
* **Whiteboard auf dem Beamer.** Ein eigenes Beamerfenster zeigt die Fläche ohne Werkzeuge: denselben
  Ausschnitt wie auf dem Laptop und jeden Strich schon, während er entsteht.
* **Handschrift ohne Obergrenze.** Die Striche der Whiteboards liegen in der Datenbank des Browsers
  (IndexedDB) statt im lokalen Speicher; die Grenze von rund 4.000 Strichen fällt weg. Vorhandene
  Handschrift zieht beim ersten Start von selbst um. Unter *Daten* steht, wo sie liegt und wie viel es ist.
  Gibt ein Browser keine Datenbank her, bleibt alles beim bisherigen Speicher.
* **Handschrift aus einer Sicherungsdatei holen.** Leert der Browser seine Datenbank, sagt die App das mit
  einer eigenen Rückfrage. Ein Knopf übernimmt aus einer Sicherungsdatei nur die Striche der betroffenen
  Whiteboards; alles andere bleibt, wie es ist. Dasselbe bietet das Einlesen einer Sicherungsdatei unter
  *Daten* an, wenn sie Striche für Whiteboards enthält, die hier leer sind.

### Verbessert

* **CSV-Import.** Überschriften in mehreren Sprachen, Trennzeichen und Dubletten werden richtig erkannt.
* **Vollbild.** Meldungen, Schnellsuche, Dialoge und Live-Hilfe bleiben auch im Vollbild des Whiteboards
  sichtbar.
* **Vorleseprogramme und Kontrast.** Jedes Feld ist mit seiner Beschriftung verknüpft, Einträge tragen die
  Sprache ihres Fachs, alle Texte erreichen in beiden Themen den Mindestkontrast.
* **Schmale Bildschirme und Finger.** Kopfzeile und Leisten des Whiteboards überlappen bei keiner Breite,
  Trefferflächen sind bei Fingerbedienung mindestens 40 Pixel groß. Die Fußzeile ragt auch mit einer
  breit laufenden Geräteschrift nicht über den Rand; ihre Angaben enden dann mit „…“.
* **Aufgelegte Hand.** Beim Schreiben mit dem Stift verschiebt der Handballen die Fläche nicht mehr – auch
  dann nicht, wenn die Hand kurz vor dem Stift aufsetzt. Ein Finger nimmt die Fläche erst mit, wenn er sich
  ein kleines Stück bewegt hat.
* **Suchen und Tippen.** Suchfelder behalten beim Tippen den Fokus, Enter bestätigt Dialoge, ein schon
  vorhandener Eintrag wird wiedererkannt statt verdoppelt.
* **Sicherungsdatei.** Weiterhin lesbar gegliedert, mit viel Handschrift aber weniger als halb so groß.
* **Schreiben bei großem Bestand.** Ein Strich kostet gleich viel, ob schon zehn da sind oder
  zehntausend. Bei 4.000 Strichen dauert das Absetzen des Stifts 0,7 statt 86 Millisekunden, das Speichern
  0,6 statt 68 und „Rückgängig“ 0,7 statt 103. Mit 100.000 Strichen startet die App in einer Sekunde.
* **Sicherung von selbst bei viel Handschrift.** Die Datei entsteht in kleinen Schritten. Bei 20.000
  Strichen steht die App dabei höchstens 24 Millisekunden am Stück still statt 0,6 Sekunden.
* **Start.** Die gewählte Helligkeit gilt vom ersten Augenblick an. Dauert das Laden länger, steht da,
  worauf die App wartet.

### Behoben

* **Schutz des Bestands.** Ein unlesbarer, teilweise unlesbarer oder neuerer Bestand wird beim Start nicht
  mehr stillschweigend ersetzt; die App hält an und fragt. Ein voller Browserspeicher wird mit einer
  bleibenden Meldung angezeigt. Zwei Fenster überschreiben einander nicht mehr.
* **Tafel-Tastatur.** Jeder Buchstabe ist Text; Bildschirm leeren und Vollbild liegen auf `Alt + B` und
  `Alt + F`.
* **Dialoge.** Tastenkürzel wirken nicht mehr hinter einem offenen Dialog; getippte Eingaben gehen nicht
  durch ein versehentliches `Esc` verloren. Auf einem langsamen Gerät markiert ein Dialog nicht mehr, was
  schon getippt ist – der nächste Tastendruck ersetzte es sonst.
* **Löschen.** Wer eine Lerngruppe oder ein Fach löscht, nimmt deren Tafeln und Whiteboards mit.
* **Dunkles Thema.** Ein Wechsel des Themas wirkt sofort; gedrückte Knöpfe und Meldungen sind lesbar.
* **Lokaler Webserver.** `npm start` zeigte eine leere Seite.

### Für die Weiterentwicklung

* Schnelle Tests der reinen Logik ohne Browser, ein Prüfablauf auf GitHub für jede Änderung.
* Der Build ist reproduzierbar; die Selbstprüfung vergleicht die Einzeldatei mit dem Quelltext.
* Ein Befehl setzt die Versionsnummer an allen Stellen.
* Handbuch (`README.md`) und Entwicklerwissen (`docs/entwicklung.md`) sind getrennt.
* Strichlisten und Striche sind eingefroren und werden zwischen Zustand, Entwurf und „Rückgängig“ geteilt.
  Wer Striche ändert, setzt eine neue Liste ein (`docs/entwicklung.md`, „Handschrift gehört zum Zustand“).

## 1.2.0 – 6. November 2026

* **Whiteboard.** Eine unbegrenzte Fläche für Handschrift: Der Stift schreibt, der Finger verschiebt und
  zoomt; Stifte, Textmarker, Radierer, Auswahl und Korrekturzeichen.

## 1.1.0 – 10. September 2026

* **Tafel.** Die einfache Grundform: Wörter und Sätze stehen frei auf einer Fläche und lassen sich
  verschieben, auch im Beamerfenster. Eine Tafel gehört einer Lerngruppe.

## 1.0.0 – 7. September 2026

* Erste Fassung: Wortschatz je Lerngruppe, Satzanfänge, Wortbanken, abgestufte Hilfen und Projektion.
  Kurz darauf: Artikel farbig nach Genus und eine Lautschrift-Tastatur.
