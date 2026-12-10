# Vereinsinventar

Öffne **Inventar** im Menü oder direkt unter `/inventar`. Der Bereich ist für Admins und Maintainer freigeschaltet. Im Admin-Dashboard lässt sich das unter **Berechtigungen → Inventar verwalten** pro Rolle ändern.

## Material erfassen

1. Lege die Lagerorte an, zum Beispiel «Einstellraum Janis» und «Bei Manu». In den Lagerortnotizen kannst du etwa Regal oder Zugang festhalten.
2. Lege einen Gegenstand an und trage die Stückzahl für jeden seiner Lagerorte ein. Zwei identische Glühweinkocher können zum Beispiel als ein Gegenstand mit je einem Stück an zwei Orten erfasst werden.
3. Ergänze bei Bedarf Notizen, Zustand und Kategorien wie «Christkindlmarkt». Ein Foto kannst du im selben Formular hinzufügen, ansehen, ersetzen oder entfernen. Die Fotoänderung wird beim Speichern übernommen.

Die Lagerort-Karten filtern die Liste. In der Gegenstandsübersicht stehen die verfügbare Menge und der gesamte Bestand pro Ort. **CSV exportieren** lädt den gesamten aktiven Bestand mit einer Zeile je Gegenstand und Lagerort herunter.

## Mitnehmen und zurückbringen

1. Wähle **Mitnehmen**, den Lagerort und die Mengen aller Gegenstände, die du mitnimmst. Die Ausleihe wird automatisch deinem eingeloggten Konto zugeordnet.
2. Sobald du die Gegenstände zurückgebracht hast, klicke bei der Ausleihe auf **Alles zurückgebracht**. Alle Mengen dieses Vorgangs sind am ursprünglichen Ort wieder verfügbar. Berechtigte Personen können auch die Rückgabe fremder Ausleihen bestätigen.

Zum Umlagern bearbeitest du die Mengen des Gegenstands pro Ort. Ausgeliehene Stücke bleiben bis zur Rückgabe ihrem ursprünglichen Ort zugeordnet. Ein Lagerort lässt sich archivieren, sobald er leer ist.

## Einrichtung auf dem Server

- Auf der bestehenden Datenbank einmal [die Inventar-Migration](sql/2026-12-10-inventar.sql) ausführen. Sie legt sieben Tabellen und die anfänglichen Rollenrechte an. Die Rechte danach über das Dashboard verwalten.
- Der App Schreibzugriff auf `${UPLOAD_DIR}-private` geben. Mit `INVENTORY_PHOTO_DIR` kann ein eigener Pfad gesetzt werden. Das Verzeichnis muss ausserhalb von `UPLOAD_DIR` liegen und braucht keinen öffentlichen Nginx-Alias. Bei containerisiertem Betrieb das Verzeichnis persistent mounten.
- Es wird nur ein WebP pro Gegenstand gespeichert, mit höchstens 800 Pixeln Kantenlänge und 192 KiB. Der Upload akzeptiert JPEG, PNG und WebP bis 12 MB. Alte Fotos werden beim Ersetzen, Entfernen oder Archivieren gelöscht.

Für den Datenbanktest ein separates lokales Schema `inventory_verification` mit dem bestehenden Schema und der Inventarmigration initialisieren. Die Verbindung als `INVENTORY_TEST_DATABASE_URL` setzen und `pnpm test server/inventory.integration.test.ts` ausführen.
