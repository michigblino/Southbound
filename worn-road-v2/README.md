# The Worn Road v2

Weltweiter Routen- und Budgetplaner, Neuaufbau nach dem Konzept vom 29.11.2026. Läuft als Claude-Artifact; Reisen werden privat im Claude-Konto gespeichert (ohne Anmeldung nur im Browser).

**Stufe 1 (dieser Stand):** Orte weltweit suchen oder selbst anlegen, Nächte und feste Termine planen, Transfers und Tageskosten als Spanne schätzen, eigene und gebuchte Preise eintragen, Fixkosten, Ziel und Obergrenze, Karte, Buchungslinks, Deutsch/Englisch, Import des Backups der alten App, Export als Datei.

## Dateien

- `core.js` – Rechenlogik ohne DOM (Kalender, Budget, Schätzungen, Import, Suche), läuft auch in Node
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
