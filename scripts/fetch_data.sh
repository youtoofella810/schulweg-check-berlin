#!/usr/bin/env bash
# Download the raw open data used by Schulweg-Check into RAW_DIR (default: ./raw).
set -euo pipefail
RAW="${1:-raw}"
mkdir -p "$RAW"
cd "$RAW"

WFS="SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&OUTPUTFORMAT=application/json&SRSNAME=EPSG:4326"

# Schulen + Einschulbereiche (Geoportal Berlin, dl-de/zero-2-0)
curl -sSfL "https://gdi.berlin.de/services/wfs/schulen?$WFS&TYPENAMES=schulen:schulen" -o schulen.json
curl -sSfL "https://gdi.berlin.de/services/wfs/schulen?$WFS&TYPENAMES=schulen:schulen_esb" -o esb.json

# Fußgängernetz (Geoportal Berlin, dl-de/zero-2-0) – walking network for travel-time catchments
curl -sSfL "https://gdi.berlin.de/services/wfs/fussgaengernetz?$WFS&TYPENAMES=fussgaengernetz:b_strassenelemente&PROPERTYNAME=von_vp,bis_vp,laenge,el_art,el_lage,str_name,strklasse,geom" -o fgn.json

# Parken im Straßenraum / Parkraumkartierung (Geoportal Berlin, dl-de/by-2-0)
curl -sSfL "https://gdi.berlin.de/services/wfs/parkplaetze?$WFS&TYPENAMES=parkplaetze:parkplaetze" -o pp_parkplaetze.json
curl -sSfL "https://gdi.berlin.de/services/wfs/parkplaetze?$WFS&TYPENAMES=parkplaetze:parkplaetze_aussen" -o pp_parkplaetze_aussen.json

# Verkehrsunfallsituation Berlin (Polizei Berlin, CC BY 4.0) – includes age groups
curl -sSfL "https://www.berlin.de/polizei/_assets/aufgaben/anlagen-verkehrssicherheit/verkehrsunfaelle-2025-csv.csv" -o police2025.csv

# Unfallatlas – Unfallorte (Statistische Ämter des Bundes und der Länder, dl-de/by-2-0)
for Y in 2023 2024 2025; do
  mkdir -p "ua$Y"
  curl -sSfL "https://www.opengeodata.nrw.de/produkte/transport_verkehr/unfallatlas/Unfallorte${Y}_EPSG25832_CSV.zip" -o "ua$Y/u.zip"
  (cd "ua$Y" && unzip -oq u.zip)
done
echo "Raw data in $(pwd)"
