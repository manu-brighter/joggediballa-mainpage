# Vereinsinventar Implementation Plan

**Ziel** ist ein bedienbares Inventar mit mehreren Lagerorten, Sammelausleihe, Rückgabe, Kategorien, Zustand, optionalen Fotos und CSV-Export.

**Architektur** und fachliche Regeln stehen im [Entwurf](../specs/2026-12-10-vereinsinventar-design.md). Die Anwendung verwendet die bestehende Berechtigungsverwaltung, Drizzle, tRPC und die UI-Bausteine des Projekts.

- [x] Datenmodell und SQL bereitstellen. `drizzle/schema.ts`, `docs/sql/2026-12-10-inventar.sql` und die Startwerte für `manage_inventory` ergänzen. Schema und SQL auf dieselben Schlüssel, Mengen und Fremdschlüssel prüfen.
- [x] Server umsetzen. Tests für Zugriff, ganzzahlige Mengen, wiederholte Ausleihe und Rückgabe anlegen. `inventory_router.ts` und `inventory_db.ts` mit Listenabfrage, Verwaltung sowie transaktionaler Ausleihe und Rückgabe bereitstellen.
- [x] Geschützte Fotos ergänzen. JPEG, PNG und WebP prüfen, auf höchstens 800 Pixel verkleinern und nur mit Inventarrecht ausliefern. Beim Ersetzen und Entfernen alte Dateien aufräumen.
- [x] Oberfläche einhängen. `/inventar` über die berechtigungsgesteuerte Navigation zugänglich machen und die Inventarberechtigung im Dashboard ergänzen. Suche, Lagerortauswahl, Kategorien, Zustand, Sammelausleihe, Rückgabe, Foto und CSV im Browser prüfen.
- [x] Bedienung und Einrichtung dokumentieren. Typprüfung, serverseitige Tests, Build und Browserprüfung durchführen. Überschneidende Ausleihen und Rückgaben besonders prüfen.
