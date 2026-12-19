#!/usr/bin/env python3
"""Build the Schulweg-Check data files from raw Berlin open data.

Usage: python3 scripts/build_data.py RAW_DIR OUT_DIR

RAW_DIR must contain the files downloaded by scripts/fetch_data.sh.
Only the Python standard library is used.
"""
import csv
import glob
import json
import math
import os
import re
import sys
from collections import defaultdict

RAW, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)

ACC_RADIUS_M = 300      # accidents counted around a school
PARK_RADIUS_M = 150     # street parking counted around a school
SCHOOL_HOURS = {7, 8, 12, 13, 14, 15, 16}   # arrival + departure hours
WEEKDAYS = {"2", "3", "4", "5", "6"}       # Destatis: 1 = Sunday ... 7 = Saturday

EXCLUDED_TYPES = {
    "Oberstufenzentrum", "Kombinierte berufliche Schule", "Fachschule",
    "Berufsfachschule", "Berufsschule mit sonderpäd. Aufgaben", "Berufsschule",
    "Volkshochschule", "Volkshochschul-Kolleg", "Kolleg", "Abend-Gymnasium",
    "Fachoberschule", "Kombinierte allg./berufl. Schule",
}

LAT0 = 52.52
M_PER_DEG_LAT = 111_320.0
M_PER_DEG_LON = 111_320.0 * math.cos(math.radians(LAT0))


def xy(lon, lat):
    return lon * M_PER_DEG_LON, lat * M_PER_DEG_LAT


class Grid:
    """Simple spatial hash for radius queries in metres."""

    def __init__(self, cell=300):
        self.cell = cell
        self.cells = defaultdict(list)

    def add(self, lon, lat, item):
        x, y = xy(lon, lat)
        self.cells[(int(x // self.cell), int(y // self.cell))].append((x, y, item))

    def near(self, lon, lat, r):
        x, y = xy(lon, lat)
        cx, cy, n = int(x // self.cell), int(y // self.cell), int(r // self.cell) + 1
        r2 = r * r
        for i in range(cx - n, cx + n + 1):
            for j in range(cy - n, cy + n + 1):
                for px, py, item in self.cells.get((i, j), ()):
                    d2 = (px - x) ** 2 + (py - y) ** 2
                    if d2 <= r2:
                        yield math.sqrt(d2), item


def rnd(v, n=5):
    return round(v, n)


# ---------------------------------------------------------------- schools
schools = []
for f in json.load(open(os.path.join(RAW, "schulen.json"), encoding="utf-8"))["features"]:
    p = f["properties"]
    if p["schulart"] in EXCLUDED_TYPES:
        continue
    lon, lat = f["geometry"]["coordinates"][:2]
    schools.append({
        "id": p["bsn"], "name": p["schulname"], "art": p["schulart"],
        "traeger": p["traeger"], "bezirk": p["bezirk"], "ortsteil": p["ortsteil"],
        "strasse": p["strasse"], "hausnr": p["hausnr"], "plz": p["plz"],
        "web": p.get("internet") or "", "lon": rnd(lon), "lat": rnd(lat),
    })
print("schools", len(schools))

# ---------------------------------------------- Einschulbereiche (catchments)
def point_in_ring(x, y, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def point_in_multipolygon(x, y, mp):
    for poly in mp:
        if point_in_ring(x, y, poly[0]) and not any(point_in_ring(x, y, h) for h in poly[1:]):
            return True
    return False


def simplify(ring, tol=0.00005):
    """Drop points closer than tol degrees to the previous kept point."""
    out = [ring[0]]
    for pt in ring[1:-1]:
        if abs(pt[0] - out[-1][0]) > tol or abs(pt[1] - out[-1][1]) > tol:
            out.append(pt)
    out.append(ring[-1])
    return [[rnd(a), rnd(b)] for a, b in out] if len(out) >= 4 else [[rnd(a), rnd(b)] for a, b in ring]


esb_features = []
esb_raw = json.load(open(os.path.join(RAW, "esb.json"), encoding="utf-8"))["features"]
for f in esb_raw:
    g = f["geometry"]
    mp = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
    f["_mp"] = mp
    esb_features.append({
        "type": "Feature",
        "properties": {"esb": f["properties"]["esb"], "bezirk": f["properties"]["bezname"]},
        "geometry": {"type": "MultiPolygon",
                     "coordinates": [[simplify(r) for r in poly] for poly in mp]},
    })
for s in schools:
    s["esb"] = ""
    if s["art"] != "Grundschule":
        continue
    for f in esb_raw:
        if point_in_multipolygon(s["lon"], s["lat"], f["_mp"]):
            s["esb"] = f["properties"]["esb"]
            break
print("primary schools with catchment", sum(1 for s in schools if s["esb"]))

# ----------------------------------------------- Unfallatlas (injury accidents)
acc_grid = Grid()
accidents = []
for path in sorted(glob.glob(os.path.join(RAW, "ua*", "csv", "*.csv"))):
    with open(path, encoding="utf-8-sig") as fh:
        for r in csv.DictReader(fh, delimiter=";"):
            if r["ULAND"] != "11":
                continue
            lon = float(r["XGCSWGS84"].replace(",", "."))
            lat = float(r["YGCSWGS84"].replace(",", "."))
            a = {
                "j": int(r["UJAHR"]), "m": int(r["UMONAT"]), "h": int(r["USTUNDE"]),
                "wd": r["UWOCHENTAG"], "k": int(r["UKATEGORIE"]),
                "fuss": r["IstFuss"] == "1", "rad": r["IstRad"] == "1",
                "lon": lon, "lat": lat,
            }
            a["schulzeit"] = a["wd"] in WEEKDAYS and a["h"] in SCHOOL_HOURS
            accidents.append(a)
            acc_grid.add(lon, lat, len(accidents) - 1)
years = sorted({a["j"] for a in accidents})
print("berlin injury accidents", len(accidents), years)

# ------------------------------------------ Police accident list (child flag)
def norm_street(s):
    s = s.upper().replace("ß", "SS").replace("STRASSE", "STR.").replace("STR ", "STR. ")
    s = re.sub(r"\s+", " ", s).strip()
    if s.endswith("STR"):
        s += "."
    return s


police_child = defaultdict(set)   # (street, plz) -> accident ids with a child involved
police_all = defaultdict(set)     # (street, plz) -> all accident ids with injuries
police_path = os.path.join(RAW, "police2025.csv")
police_year = None
if os.path.exists(police_path):
    with open(police_path, encoding="cp1252") as fh:
        for r in csv.DictReader(fh, delimiter=";"):
            police_year = r["datum"][-4:]
            streets = {norm_street(x) for x in r["name"].split("/") if x.strip()}
            for st in streets:
                key = (st, r["plz"])
                if r["alterjahre"] == "Kinder":
                    police_child[key].add(r["paginiernr"])
                if r["kategorie"] in {"1", "2", "3"}:
                    police_all[key].add(r["paginiernr"])

# ------------------------------------------------------- street parking
park_grid = Grid(cell=150)
park_points = []
for fname, count_key in (("pp_parkplaetze.json", "errechnete_anzahl_parkplaetze"),
                         ("pp_parkplaetze_aussen.json", "anzahl_parkplaetze")):
    path = os.path.join(RAW, fname)
    if not os.path.exists(path):
        continue
    for f in json.load(open(path, encoding="utf-8"))["features"]:
        g = f["geometry"]
        if not g:
            continue
        ring = g["coordinates"][0][0] if g["type"] == "MultiPolygon" else g["coordinates"][0]
        lon = sum(p[0] for p in ring) / len(ring)
        lat = sum(p[1] for p in ring) / len(ring)
        p = f["properties"]
        n = p.get(count_key) or 0
        try:
            n = int(n)
        except (TypeError, ValueError):
            n = 0
        if n <= 0:
            continue
        item = {"n": n, "lon": rnd(lon), "lat": rnd(lat),
                "str": p.get("strassenname") or "",
                "geb": (p.get("parkgebuehr") or "").strip(),
                "cs": p.get("carsharing") == "ja"}
        park_points.append(item)
        park_grid.add(lon, lat, len(park_points) - 1)
print("parking polygons", len(park_points), "spaces", sum(p["n"] for p in park_points))

# -------------------------------------------------- per-school metrics
near_acc_ids = set()
near_park_ids = set()
for s in schools:
    acc = [(d, accidents[i], i) for d, i in acc_grid.near(s["lon"], s["lat"], ACC_RADIUS_M)]
    near_acc_ids.update(i for _, _, i in acc)
    s["unf_gesamt"] = len(acc)
    s["unf_fuss_rad"] = sum(1 for _, a, _ in acc if a["fuss"] or a["rad"])
    s["unf_schulzeit_fuss_rad"] = sum(1 for _, a, _ in acc if a["schulzeit"] and (a["fuss"] or a["rad"]))
    s["unf_schwer"] = sum(1 for _, a, _ in acc if a["k"] <= 2)
    s["unf_tot"] = sum(1 for _, a, _ in acc if a["k"] == 1)

    key = (norm_street(s["strasse"]), s["plz"])
    s["pol_kind"] = len(police_child.get(key, ()))
    s["pol_verletzt"] = len(police_all.get(key, ()))

    park = [(d, park_points[i], i) for d, i in park_grid.near(s["lon"], s["lat"], PARK_RADIUS_M)]
    near_park_ids.update(i for _, _, i in park)
    s["parkplaetze"] = sum(p["n"] for _, p, _ in park)
    s["parkplaetze_gebuehr"] = sum(p["n"] for _, p, _ in park if p["geb"])


def percentile_rank(values):
    srt = sorted(values)
    n = len(srt)
    out = []
    for v in values:
        lo = sum(1 for x in srt if x < v)
        eq = sum(1 for x in srt if x == v)
        out.append((lo + 0.5 * eq) / n)
    return out


WEIGHTS = {"unf_schulzeit_fuss_rad": 0.4, "unf_schwer": 0.2, "pol_kind": 0.2, "parkplaetze": 0.2}
ranks = {k: percentile_rank([s[k] for s in schools]) for k in WEIGHTS}
for i, s in enumerate(schools):
    s["score"] = round(100 * sum(w * ranks[k][i] for k, w in WEIGHTS.items()))
order = sorted(range(len(schools)), key=lambda i: -schools[i]["score"])
for rank, i in enumerate(order, 1):
    schools[i]["rang"] = rank

# ------------------------------------------------------------- write
def fc(features):
    return {"type": "FeatureCollection", "features": features}


def point(lon, lat, props):
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat]}, "properties": props}


with open(os.path.join(OUT, "schools.geojson"), "w", encoding="utf-8") as fh:
    json.dump(fc([point(s["lon"], s["lat"], {k: v for k, v in s.items() if k not in ("lon", "lat")})
                  for s in schools]), fh, ensure_ascii=False, separators=(",", ":"))

with open(os.path.join(OUT, "accidents.geojson"), "w", encoding="utf-8") as fh:
    feats = []
    for i in sorted(near_acc_ids):
        a = accidents[i]
        feats.append(point(rnd(a["lon"]), rnd(a["lat"]), {
            "j": a["j"], "m": a["m"], "h": a["h"], "wd": int(a["wd"]), "k": a["k"],
            "fuss": int(a["fuss"]), "rad": int(a["rad"]), "sz": int(a["schulzeit"])}))
    json.dump(fc(feats), fh, separators=(",", ":"))

with open(os.path.join(OUT, "parking.geojson"), "w", encoding="utf-8") as fh:
    json.dump(fc([point(park_points[i]["lon"], park_points[i]["lat"],
                        {"n": park_points[i]["n"], "str": park_points[i]["str"],
                         "geb": park_points[i]["geb"], "cs": int(park_points[i]["cs"])})
                  for i in sorted(near_park_ids)]), fh, ensure_ascii=False, separators=(",", ":"))

with open(os.path.join(OUT, "esb.geojson"), "w", encoding="utf-8") as fh:
    json.dump(fc(esb_features), fh, ensure_ascii=False, separators=(",", ":"))

meta = {
    "unfall_jahre": years, "polizei_jahr": police_year,
    "radius_unfall_m": ACC_RADIUS_M, "radius_parken_m": PARK_RADIUS_M,
    "schulzeit_stunden": sorted(SCHOOL_HOURS), "gewichte": WEIGHTS,
    "anzahl_schulen": len(schools),
}
with open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8") as fh:
    json.dump(meta, fh, ensure_ascii=False, indent=1)
print("done", meta)
