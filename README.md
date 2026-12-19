# Schulweg-Check Berlin

Interaktive Karte für alle ~800 allgemeinbildenden Schulen in Berlin: Verkehrsunfälle mit Verletzten im Umkreis, Unfälle mit Kindern in der Schulstraße und Parkdruck vor dem Schultor – zusammengefasst in einem **Handlungsbedarf-Index** (0–100) als Grundlage für sichere Schulwege und Schulstraßen.

Beitrag zum Berliner Open-Data-Wettbewerb.

## Daten

| Datensatz | Quelle | Lizenz | Verwendung |
|---|---|---|---|
| Schulen inkl. Einschulbereiche | Geoportal Berlin / daten.berlin.de (WFS `schulen`) | dl-de/zero-2-0 | Standorte, Schulart, Einschulbereich |
| Parken im Straßenraum (Parkraumkartierung) | Geoportal Berlin / daten.berlin.de (WFS `parkplaetze`) | dl-de/by-2-0 | Parkplätze im 150-m-Umkreis |
| Verkehrsunfallsituation Berlin 2025 | Polizei Berlin / daten.berlin.de | CC BY 4.0 | Unfälle mit Kindern je Straße |
| Unfallatlas – Unfallorte 2023–2025 | Statistische Ämter des Bundes und der Länder | dl-de/by-2-0 | Unfälle mit Personenschaden im 300-m-Umkreis |

## Methode

- **Unfälle im Umkreis:** Unfallatlas-Punkte (nur Personenschaden) im 300-m-Radius. „Schulzeit“ = Mo–Fr, 7–9 und 12–17 Uhr (keine Ferienbereinigung).
- **Unfälle mit Kindern:** Polizei-Datensatz hat Altersgruppen, aber keine Koordinaten. Zuordnung über Straßenname + PLZ der Schuladresse (ganze Straße im PLZ-Gebiet).
- **Parkdruck:** Summe der kartierten Straßenparkplätze im 150-m-Radius (Polygon-Schwerpunkt).
- **Index:** gewichtete Perzentile im Berlin-Vergleich – Fuß-/Radunfälle zu Schulzeiten 40 %, schwere/tödliche Unfälle 20 %, Unfälle mit Kindern 20 %, Parkplätze 20 %.

Prototyp, keine amtliche Bewertung.

## Selbst bauen

```bash
scripts/fetch_data.sh raw          # Rohdaten laden (~250 MB)
python3 scripts/build_data.py raw data   # data/*.geojson erzeugen (nur Python-Standardbibliothek)
python3 -m http.server             # http://localhost:8000
```

Die Web-App ist rein statisch (HTML + JS, MapLibre GL, Basiskarte © OpenStreetMap-Mitwirkende © CARTO) und läuft z. B. auf GitHub Pages.

## Lizenz

Code: MIT. Abgeleitete Daten in `data/`: dl-de/by-2-0 mit Namensnennung der oben genannten Quellen.
