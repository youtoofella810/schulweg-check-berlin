# Schulweg-Check Berlin

**Live:** https://youtoofella810.github.io/schulweg-check-berlin/

Interaktive Karte für alle ~800 allgemeinbildenden Schulen in Berlin. Für jede Schule berechnet die App das **Fußweg-Einzugsgebiet auf dem amtlichen Fußgängernetz** (keine Luftlinie) und zeigt darin:

- Verkehrsunfälle mit Verletzten (Unfallatlas 2023–2025), getrennt nach Fuß-/Radbeteiligung und Schulwegzeiten,
- Unfälle mit Kindern (Polizei Berlin 2025), über Kreuzungsnamen auf dem Fußgängernetz verortet,
- Parkplätze im Straßenraum in 3 Gehminuten (Elterntaxi-Zone, Platz für eine Schulstraße),
- den Einschulbereich (Grundschulen).

Ein Gehzeit-Regler (2–15 Min.) aktualisiert Karte, Kennzahlen und Diagramme live. Ein **Handlungsbedarf-Index** (0–100) vergleicht alle Schulen.

Beitrag zum Berliner Open-Data-Wettbewerb.

## Daten

| Datensatz | Quelle | Lizenz | Verwendung |
|---|---|---|---|
| Fußgängernetz | Geoportal Berlin / daten.berlin.de (WFS `fussgaengernetz`) | dl-de/zero-2-0 | Gehzeit-Einzugsgebiete (Dijkstra) |
| Schulen inkl. Einschulbereiche | Geoportal Berlin / daten.berlin.de (WFS `schulen`) | dl-de/zero-2-0 | Standorte, Schulart, Einschulbereich |
| Parken im Straßenraum (Parkraumkartierung) | Geoportal Berlin / daten.berlin.de (WFS `parkplaetze`) | dl-de/by-2-0 | Parkplätze im Einzugsgebiet |
| Verkehrsunfallsituation Berlin 2025 | Polizei Berlin / daten.berlin.de | CC BY 4.0 | Unfälle mit Kindern |
| Unfallatlas – Unfallorte 2023–2025 | Statistische Ämter des Bundes und der Länder | dl-de/by-2-0 | Unfälle mit Personenschaden |

## Methode

- **Einzugsgebiet:** Kürzeste Wege (Dijkstra) ab den Netzknoten am Schulstandort, Kindertempo 4 km/h, bis 15 Minuten. Unfälle und Parkplätze werden dem nächsten Netzknoten (≤ 60 m) zugeordnet.
- **Schulwegzeit:** Mo–Fr, 7–9 und 12–17 Uhr (keine Ferienbereinigung).
- **Unfälle mit Kindern:** Die Polizei-Liste enthält Altersgruppen, aber keine Koordinaten. Kreuzungsangaben („A-Str. / B-Str.“) werden über gemeinsame Knoten der Straßen im Fußgängernetz verortet (~40 %). Fälle mit nur einer Straße zählen, wenn die Straße im 10-Minuten-Einzugsgebiet liegt und die PLZ der Schule entspricht.
- **Index:** gewichtete Perzentile im Berlin-Vergleich bei 10 Gehminuten – Fuß-/Radunfälle zu Schulwegzeiten 40 %, schwere/tödliche Unfälle 20 %, Unfälle mit Kindern 20 %, Parkplätze (3 Min.) 20 %.

Prototyp, keine amtliche Bewertung.

## Selbst bauen

```bash
scripts/fetch_data.sh raw                 # Rohdaten laden (~350 MB)
python3 scripts/build_data.py raw data    # data/ erzeugen (nur Python-Standardbibliothek, ~30 s)
python3 -m http.server                    # http://localhost:8000
```

Statische Web-App (HTML/CSS/JS, MapLibre GL, Basiskarte © OpenStreetMap-Mitwirkende © CARTO). Pro Schule wird eine kleine JSON-Datei mit dem Einzugsgebiet erst bei Auswahl geladen.

## Lizenz

Code: MIT. Abgeleitete Daten in `data/`: dl-de/by-2-0 mit Namensnennung der oben genannten Quellen.
