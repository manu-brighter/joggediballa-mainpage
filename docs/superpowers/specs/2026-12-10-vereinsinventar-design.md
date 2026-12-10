# Vereinsinventar

Das Inventar zeigt, welches Vereinsmaterial vorhanden ist, wo es liegt und wer es gerade ausgeliehen hat. Es erscheint als interner Bereich in der bestehenden Website. Admins und Maintainer sind standardmässig freigeschaltet. Das Admin-Dashboard kann die Berechtigung pro Rolle ändern.

## Bedienung

- Die Übersicht beginnt mit anklickbaren Lagerorten, gefolgt von Suche, Kategorienfilter und der Materialliste. Mobile Geräte können alle Aktionen ausführen. Inter, Teal und die vorhandenen UI-Komponenten folgen `DESIGN.md`.
- Ein Gegenstand hat Name, optionale Notizen, einen optionalen Zustand und mehrere frei benennbare Kategorien. Das optionale Foto lässt sich direkt beim Anlegen und Bearbeiten pflegen.
- Jeder Lagerort hat eine eigene ganzzahlige Menge pro Gegenstand. Ein Artikel mit einem Stück hat entsprechend genau einen Standort. Ein Gegenstand kann beim Speichern auf weitere Orte verteilt oder vollständig umgelagert werden.
- «Mitnehmen» bündelt mehrere Artikel und Mengen eines Ortes. Die Aktion ordnet die Ausleihe automatisch dem eingeloggten Konto zu. Eigene offene Ausleihen sind oben sichtbar. «Alles zurückgebracht» schliesst die jeweilige Ausleihe und macht die Mengen am ursprünglichen Ort wieder verfügbar. Berechtigte Personen können auch fremde Rückgaben bestätigen.
- Der CSV-Export enthält den gesamten aktiven Bestand pro Lagerort inklusive Verfügbarkeit, Kategorien, Zustand und Notizen.

## Daten und Entscheidungen

Separate Einträge pro Ort würden Namen, Kategorien und Notizen duplizieren. Gewählt ist ein Artikelstamm mit Bestandszeilen pro Ort. Der Bestand umfasst auch die aktuell ausgeliehenen Stücke. Die Verfügbarkeit ergibt sich aus dem Bestand abzüglich offener Ausleihen. Eine gemeldete Rückgabe ändert damit nur den Status des Ausleihvorgangs.

Ausleihen und Bestandsänderungen prüfen die Mengen innerhalb einer Transaktion. Mengen unter offenen Ausleihen sind gesperrt. Lagerorte lassen sich archivieren, sobald sie leer sind. Gegenstände mit offenen Ausleihen bleiben aktiv. Fotos werden serverseitig als kleine WebP-Dateien ausserhalb des öffentlichen Upload-Verzeichnisses gespeichert und nur mit Inventarberechtigung ausgeliefert.
