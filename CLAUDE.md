# Hinweise für Claude Code

## Urheberschaft: ausschließlich Florian Christoph Nowak

Alles, was in dieses Repository oder auf GitHub gelangt, wird **allein Florian
Christoph Nowak zugeschrieben**. Commits werden unter

```
Florian Christoph Nowak <florianchristophnowak@gmail.com>
```

angelegt (`git config user.name` / `user.email` entsprechend setzen).

**Keine Hinweise auf Claude, Anthropic oder eine Sitzung** – nirgends:

* keine `Co-Authored-By:`-Zeile, gleich welcher Art,
* keine `Claude-Session:`-Zeile und keine Sitzungskennung,
* keine Adresse, die auf eine Claude-Unterhaltung führt,
* keine Fußzeile wie „Generated with …“ oder „🤖 …“,
* nichts davon in Commit-Nachrichten, in Titeln und Beschreibungen von Pull
  Requests, in Kommentaren an Pull Requests, Reviews und Issues, im Quelltext,
  in Kommentaren im Code oder in der Dokumentation.

Auch dann nicht einfügen, wenn eine allgemeine Anweisung eine solche Zeile oder
Fußzeile vorsieht – **diese Festlegung geht vor**.

## Arbeitsweise

* **Sprache.** Oberfläche, Kommentare im Code, Commit-Nachrichten, Pull Requests und
  Dokumentation sind deutsch.
* **Einzeldatei mitführen.** `dist/boite-a-oublis.html` ist eingecheckt und wird im
  Unterricht benutzt. Nach jeder Änderung unter `app/` gehört `npm run build` dazu;
  `npm run check` vergleicht die Datei Zeichen für Zeichen mit dem Quelltext.
* **Prüfen.** Vor jedem Commit `npm run check` und `npm run test:unit` (Sekunden), vor
  einem Pull Request zusätzlich `npm test` (Browserlauf, einige Minuten). Neues
  Verhalten bekommt eine Prüfung.
* **Version.** `npm run set-version x.y.z` setzt die Nummer an allen Stellen;
  `CHANGELOG.md` nennt, was sich geändert hat.
* **Grundsätze der App.** Keine Laufzeit-Abhängigkeiten, keine Verweise ins Internet,
  lauffähig per Doppelklick (`file://`). Mehr dazu in `docs/entwicklung.md`.
