# The Worn Road v2

Weltweiter Routen- und Budgetplaner, Neuaufbau nach dem Konzept vom 29.11.2026. Läuft als Claude-Artifact; Reisen werden privat im Claude-Konto gespeichert (ohne Anmeldung nur im Browser).

**Stufe 2 (KI-Routenvorschlag):** Wünsche grob oder genau beschreiben, Claude schlägt drei Varianten vor (über das Claude-Konto der Person, keine API). Die App setzt jeden Ort auf echte Koordinaten, rechnet Daten, Transfers, Kosten und Tempo nach, vergibt Punkte und meldet Probleme. Varianten lassen sich mit diesen Rückmeldungen überarbeiten und als neue Reise oder in die aktuelle Reise übernehmen (Buchungen bestehender Orte bleiben). Logik in `plan-core.js`.

**Roadtrips:** Pro Reise ein eigenes oder gemietetes Fahrzeug (Auto, Van, Wohnmobil, Motorrad; Benzin, Diesel, Elektro, LPG; Verbrauch; Übernachten auf Campingplätzen, gemischt, frei stehen oder in Unterkünften; max. Fahrstunden pro Tag). Fahrten werden aus Straßenkilometern, Tankpreisen je Land (Tabelle, von Claude lokal verfeinert, eigener Preis möglich), Maut und Vignetten berechnet, lange Etappen auf Fahrtage mit Übernachtung verteilt; Campingplatzkosten nach Preisniveau, Fahrzeuggröße und Personen; Verschleiß bzw. Miete pro Tag. Claude plant fürs Fahrzeug (Fähren, Pässe, Maut, Umweltzonen) und schlägt konkrete Plätze vor.

**Sicherheit:** `data/safety.json` enthält die Reise- und Sicherheitshinweise des Auswärtigen Amts (Open Data) für 200 Länder: Stufe, Datum, „Aktuelles“, Sicherheitsabschnitt, Link. Aktualisieren mit `node scripts/build-safety.cjs` (braucht Zugriff auf www.auswaertiges-amt.de). Die Hinweise gehen in jede Anfrage an Claude, jede Variante wird dagegen geprüft (Reisewarnung = schweres Problem), und die Reiseansicht zeigt pro Ort und Land den Stand.

**Lange Reisen:** Ab etwa 25 Orten pro Variante holt die App erst einen Überblick über drei Varianten (Regionen, Wochen, grobe Kosten) und arbeitet eine Variante erst beim Aufklappen aus. Abgeschnittene Antworten bleiben erhalten und lassen sich mit „Rest der Route planen“ fortsetzen.

**Preise und Volunteering:** Claude liefert pro Ort Kosten für Reisemonat und Stil (Bett, Essen, vor Ort, große Einzelposten) und die übliche Verbindung vom vorherigen Ort (Verkehrsmittel, Anbieter, Stunden, Preis). Die App übernimmt diese Werte nur, wenn sie gegen das eigene Länder- und Entfernungsmodell plausibel sind (Tempo je Verkehrsmittel, Preisband), sonst rechnet sie mit dem Modell und sagt das. Bestehende Routen lassen sich mit „Kosten mit Claude prüfen“ nachpreisen. Volunteering-Spots schlägt Claude auf Wunsch an Orten mit vielen Angeboten vor; die mögliche Ersparnis wird angezeigt, zählt aber erst nach bestätigter Zusage.

**Stufe 1:** Orte weltweit suchen oder selbst anlegen, Nächte und feste Termine planen, Transfers und Tageskosten als Spanne schätzen, eigene und gebuchte Preise eintragen, Fixkosten, Ziel und Obergrenze, Karte, Buchungslinks, Deutsch/Englisch, Import des Backups der alten App, Export als Datei.

## Dateien

- `core.js` – Rechenlogik ohne DOM (Kalender, Budget, Schätzungen, Import, Suche), läuft auch in Node
- `plan-core.js` – Prompt, Bereinigung der KI-Antwort, Koordinaten, Bewertung (ohne DOM, getestet)
- `i18n.js` – Texte Deutsch/Englisch
- `app.js` – Oberfläche und Speicherung
- `index.html` – Seite (ohne eigenes `<html>`-Gerüst, das ergänzt die Artifact-Plattform)
- `data/` – erzeugt mit `npm install && npm run build:data` aus GeoNames (CC BY 4.0), mledoze/countries (ODbL) und Natural Earth

## Tests

```
node --test tests/*.test.cjs
```

## Grenzen

Tageskosten und Transferpreise sind grobe Planungswerte (Preisniveau je Land, Entfernung), keine Angebote. Alles Eingetragene oder Gebuchte ersetzt die Schätzung.
