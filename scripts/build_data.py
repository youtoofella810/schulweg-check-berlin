#!/usr/bin/env python3
"""Build the Schulweg-Check data files from raw Berlin open data.

Usage: python3 scripts/build_data.py RAW_DIR OUT_DIR

RAW_DIR must contain the files downloaded by scripts/fetch_data.sh.
Only the Python standard library is used.

Catchments are walking-time isochrones on the official Berlin pedestrian
network (Fußgängernetz), not straight-line radii.
"""
import csv
import glob
import heapq
import json
import math
import os
import re
import sys
import unicodedata
from collections import defaultdict

RAW, OUT = sys.argv[1], sys.argv[2]
os.makedirs(os.path.join(OUT, "schulen"), exist_ok=True)

WALK_M_PER_MIN = 4000 / 60        # children walk ~4 km/h
MAX_MIN = 15                       # isochrones are stored up to this time
DEFAULT_MIN = 10                   # walking time used for the index
PARK_MIN = 3                       # parking counted within a 3-minute walk
SNAP_M = 60                        # max snap distance point -> network node
SCHOOL_HOURS = {7, 8, 12, 13, 14, 15, 16}
WEEKDAYS = {"2", "3", "4", "5", "6"}   # Destatis: 1 = Sunday ... 7 = Saturday

EXCLUDED_TYPES = {
    "Oberstufenzentrum", "Kombinierte berufliche Schule", "Fachschule",
    "Berufsfachschule", "Berufsschule mit sonderpäd. Aufgaben", "Berufsschule",
    "Volkshochschule", "Volkshochschul-Kolleg", "Kolleg", "Abend-Gymnasium",
    "Fachoberschule", "Kombinierte allg./berufl. Schule",
}

LAT0 = 52.52
M_LAT = 111_320.0
M_LON = 111_320.0 * math.cos(math.radians(LAT0))


def xy(lon, lat):
    return lon * M_LON, lat * M_LAT


def rnd(v, n=5):
    return round(v, n)


class Grid:
    def __init__(self, cell=100):
        self.cell = cell
        self.cells = defaultdict(list)

    def add(self, lon, lat, item):
        x, y = xy(lon, lat)
        self.cells[(int(x // self.cell), int(y // self.cell))].append((x, y, item))

    def near(self, lon, lat, r):
        x, y = xy(lon, lat)
        cx, cy, n = int(x // self.cell), int(y // self.cell), int(r // self.cell) + 1
        for i in range(cx - n, cx + n + 1):
            for j in range(cy - n, cy + n + 1):
                for px, py, item in self.cells.get((i, j), ()):
                    d = math.hypot(px - x, py - y)
                    if d <= r:
                        yield d, item

    def nearest(self, lon, lat, r):
        best = None
        for d, item in self.near(lon, lat, r):
            if best is None or d < best[0]:
                best = (d, item)
        return best


def norm_name(s):
    """Normalise a street name so police and network spellings match."""
    s = s.upper().replace("ß", "SS")
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r"STRASSE\b", "STR", s)
    s = re.sub(r"STR\.", "STR", s)
    return re.sub(r"[^A-Z0-9]", "", s)


# ------------------------------------------------------------ pedestrian network
print("loading pedestrian network …")
node_xy = {}
adj = defaultdict(list)
edges = []          # (u, v, length_m, coords, street_norm)
for f in json.load(open(os.path.join(RAW, "fgn.json"), encoding="utf-8"))["features"]:
    p, g = f["properties"], f["geometry"]
    if not g or g["type"] != "LineString":
        continue
    u, v = p["von_vp"], p["bis_vp"]
    coords = g["coordinates"]
    length = float(p.get("laenge") or 0) or sum(
        math.dist(xy(*coords[i]), xy(*coords[i + 1])) for i in range(len(coords) - 1))
    node_xy.setdefault(u, tuple(coords[0]))
    node_xy.setdefault(v, tuple(coords[-1]))
    ei = len(edges)
    edges.append((u, v, length, coords, norm_name(p.get("str_name") or "")))
    adj[u].append((v, length, ei))
    adj[v].append((u, length, ei))
node_grid = Grid(cell=80)
for n, (lon, lat) in node_xy.items():
    node_grid.add(lon, lat, n)
print("network edges", len(edges), "nodes", len(node_xy))

# street name -> nodes (for geocoding intersections)
street_nodes = defaultdict(set)
for u, v, _, _, st in edges:
    if st:
        street_nodes[st].add(u)
        street_nodes[st].add(v)


def snap(lon, lat, r=SNAP_M):
    hit = node_grid.nearest(lon, lat, r)
    return (hit[1], hit[0]) if hit else (None, None)


def dijkstra(sources, max_m):
    dist = {}
    pq = [(d, n) for n, d in sources]
    heapq.heapify(pq)
    while pq:
        d, n = heapq.heappop(pq)
        if n in dist:
            continue
        dist[n] = d
        for m, w, _ in adj[n]:
            nd = d + w
            if nd <= max_m and m not in dist:
                heapq.heappush(pq, (nd, m))
    return dist


# --------------------------------------------------------------------- schools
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

# ------------------------------------------------- Einschulbereiche (catchments)
def point_in_ring(x, y, ring):
    inside, j = False, len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def point_in_multipolygon(x, y, mp):
    return any(point_in_ring(x, y, poly[0]) and not any(point_in_ring(x, y, h) for h in poly[1:])
               for poly in mp)


def simplify(ring, tol=0.00005):
    out = [ring[0]]
    for pt in ring[1:-1]:
        if abs(pt[0] - out[-1][0]) > tol or abs(pt[1] - out[-1][1]) > tol:
            out.append(pt)
    out.append(ring[-1])
    src = out if len(out) >= 4 else ring
    return [[rnd(a), rnd(b)] for a, b in src]


esb_features = []
esb_raw = json.load(open(os.path.join(RAW, "esb.json"), encoding="utf-8"))["features"]
for f in esb_raw:
    g = f["geometry"]
    f["_mp"] = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
    esb_features.append({
        "type": "Feature",
        "properties": {"esb": f["properties"]["esb"], "bezirk": f["properties"]["bezname"]},
        "geometry": {"type": "MultiPolygon", "coordinates": [[simplify(r) for r in poly] for poly in f["_mp"]]},
    })
for s in schools:
    s["esb"] = ""
    if s["art"] == "Grundschule":
        for f in esb_raw:
            if point_in_multipolygon(s["lon"], s["lat"], f["_mp"]):
                s["esb"] = f["properties"]["esb"]
                break

# ------------------------------------------------ Unfallatlas (injury accidents)
accidents = []
for path in sorted(glob.glob(os.path.join(RAW, "ua*", "csv", "*.csv"))):
    with open(path, encoding="utf-8-sig") as fh:
        for r in csv.DictReader(fh, delimiter=";"):
            if r["ULAND"] != "11":
                continue
            lon = float(r["XGCSWGS84"].replace(",", "."))
            lat = float(r["YGCSWGS84"].replace(",", "."))
            node, d = snap(lon, lat)
            if node is None:
                continue
            wd, h = r["UWOCHENTAG"], int(r["USTUNDE"])
            accidents.append({
                "j": int(r["UJAHR"]), "m": int(r["UMONAT"]), "h": h, "wd": int(wd),
                "k": int(r["UKATEGORIE"]), "fuss": int(r["IstFuss"] == "1"), "rad": int(r["IstRad"] == "1"),
                "sz": int(wd in WEEKDAYS and h in SCHOOL_HOURS),
                "lon": rnd(lon), "lat": rnd(lat), "_node": node, "_d": d,
            })
years = sorted({a["j"] for a in accidents})
acc_by_node = defaultdict(list)
for i, a in enumerate(accidents):
    acc_by_node[a["_node"]].append(i)
print("berlin injury accidents", len(accidents), years)

# --------------------------- police list: child accidents, geocoded at junctions
kids = []           # geocoded child accidents (junctions)
kids_street = []    # child accidents known only by street + PLZ
police_year = None
police_path = os.path.join(RAW, "police2025.csv")
if os.path.exists(police_path):
    by_acc = defaultdict(list)
    with open(police_path, encoding="cp1252") as fh:
        for r in csv.DictReader(fh, delimiter=";"):
            police_year = r["datum"][-4:]
            by_acc[r["paginiernr"]].append(r)
    for rows in by_acc.values():
        if not any(r["alterjahre"] == "Kinder" for r in rows):
            continue
        r0 = rows[0]
        names = [norm_name(x) for x in r0["name"].split("/") if x.strip()]
        rec = {"k": int(r0["kategorie"]), "datum": r0["datum"], "uhr": r0["uhrzeit"],
               "ort": r0["name"].title(), "plz": r0["plz"],
               "fuss": int(any(r["artvkstala"] == "581" for r in rows)),
               "rad": int(any(r["artvkstala"] == "571" for r in rows))}
        placed = None
        known = [n for n in names if n in street_nodes]
        if len(known) >= 2:
            common = street_nodes[known[0]] & street_nodes[known[1]]
            if common:
                pts = [node_xy[n] for n in common]
                lon = sum(p[0] for p in pts) / len(pts)
                lat = sum(p[1] for p in pts) / len(pts)
                spread = max(math.dist(xy(*p), xy(lon, lat)) for p in pts)
                if spread < 150:
                    node, _ = snap(lon, lat, 200)
                    if node:
                        placed = (node, lon, lat)
        if placed:
            rec.update({"lon": rnd(placed[1]), "lat": rnd(placed[2]), "_node": placed[0]})
            kids.append(rec)
        elif known:
            rec["_streets"] = set(known)
            kids_street.append(rec)
kids_by_node = defaultdict(list)
for i, k in enumerate(kids):
    kids_by_node[k["_node"]].append(i)
print("child accidents geocoded", len(kids), "street-only", len(kids_street))

# ------------------------------------------------------------- street parking
park_points = []
park_by_node = defaultdict(list)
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
        try:
            n = int(p.get(count_key) or 0)
        except (TypeError, ValueError):
            n = 0
        if n <= 0:
            continue
        node, _ = snap(lon, lat, 40)
        if node is None:
            continue
        park_by_node[node].append(len(park_points))
        park_points.append({"n": n, "lon": rnd(lon), "lat": rnd(lat),
                            "str": p.get("strassenname") or "", "geb": (p.get("parkgebuehr") or "").strip(),
                            "cs": int(p.get("carsharing") == "ja")})
print("parking polygons", len(park_points))

# ------------------------------------------------ isochrones + per-school metrics
max_m = MAX_MIN * WALK_M_PER_MIN
acc_in_any = set()
for si, s in enumerate(schools):
    src = [(n, d) for d, n in node_grid.near(s["lon"], s["lat"], 150)]
    src.sort(key=lambda t: t[1])
    src = src[:4]
    if not src:
        node, d = snap(s["lon"], s["lat"], 400)
        src = [(node, d)] if node else []
    dist = dijkstra(src, max_m) if src else {}
    mins = {n: d / WALK_M_PER_MIN for n, d in dist.items()}

    # reachable network, drawn as lines coloured by walking minutes
    seen, lines = set(), []
    for n in dist:
        for m, w, ei in adj[n]:
            if ei in seen or m not in dist:
                continue
            seen.add(ei)
            coords = edges[ei][3]
            t = (mins[n] + mins[m]) / 2
            lines.append([round(t, 1), [[rnd(c[0]), rnd(c[1])] for c in coords]])

    def within(by_node, limit):
        for n, t in mins.items():
            if t <= limit:
                for i in by_node.get(n, ()):
                    yield i, round(t, 1)

    acc = sorted(within(acc_by_node, MAX_MIN), key=lambda x: x[1])
    acc_in_any.update(i for i, _ in acc)
    kid = sorted(within(kids_by_node, MAX_MIN), key=lambda x: x[1])
    park = sorted(within(park_by_node, MAX_MIN), key=lambda x: x[1])

    # child accidents known only by street: count if the street is walkable
    # within the default time and the PLZ matches the school's PLZ
    reach_streets = {edges[ei][4] for ei in seen
                     if mins.get(edges[ei][0], 99) <= DEFAULT_MIN or mins.get(edges[ei][1], 99) <= DEFAULT_MIN}
    kid_street = [k for k in kids_street if k["plz"] == s["plz"] and k["_streets"] & reach_streets]

    a10 = [accidents[i] for i, t in acc if t <= DEFAULT_MIN]
    s["unf_gesamt"] = len(a10)
    s["unf_fuss_rad"] = sum(1 for a in a10 if a["fuss"] or a["rad"])
    s["unf_schulzeit_fuss_rad"] = sum(1 for a in a10 if a["sz"] and (a["fuss"] or a["rad"]))
    s["unf_schwer"] = sum(1 for a in a10 if a["k"] <= 2)
    s["kinder_unf"] = sum(1 for _, t in kid if t <= DEFAULT_MIN) + len(kid_street)
    s["parkplaetze"] = sum(park_points[i]["n"] for i, t in park if t <= PARK_MIN)
    s["netz_m"] = round(sum(edges[ei][2] for ei in seen
                            if max(mins[edges[ei][0]], mins[edges[ei][1]]) <= DEFAULT_MIN))

    with open(os.path.join(OUT, "schulen", s["id"] + ".json"), "w", encoding="utf-8") as fh:
        json.dump({
            "lines": lines,
            "acc": acc,
            "kids": kid,
            "kids_street": [{k2: v for k2, v in k.items() if not k2.startswith("_")} for k in kid_street],
            "park": [[park_points[i]["lon"], park_points[i]["lat"], park_points[i]["n"],
                      park_points[i]["str"], park_points[i]["geb"], park_points[i]["cs"], t] for i, t in park],
        }, fh, ensure_ascii=False, separators=(",", ":"))
    if si % 100 == 0:
        print("  isochrones", si, "/", len(schools))


def percentile_rank(values):
    srt = sorted(values)
    n = len(srt)
    return [(sum(1 for x in srt if x < v) + 0.5 * sum(1 for x in srt if x == v)) / n for v in values]


WEIGHTS = {"unf_schulzeit_fuss_rad": 0.4, "unf_schwer": 0.2, "kinder_unf": 0.2, "parkplaetze": 0.2}
ranks = {k: percentile_rank([s[k] for s in schools]) for k in WEIGHTS}
for i, s in enumerate(schools):
    s["score"] = round(100 * sum(w * ranks[k][i] for k, w in WEIGHTS.items()))
for rank, i in enumerate(sorted(range(len(schools)), key=lambda i: -schools[i]["score"]), 1):
    schools[i]["rang"] = rank


# --------------------------------------------------------------------- write
def fc(features):
    return {"type": "FeatureCollection", "features": features}


def point(lon, lat, props):
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat]}, "properties": props}


def dump(name, obj):
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as fh:
        json.dump(obj, fh, ensure_ascii=False, separators=(",", ":"))


dump("schools.geojson", fc([point(s["lon"], s["lat"], {k: v for k, v in s.items() if k not in ("lon", "lat")})
                            for s in schools]))
# accidents: all Berlin injury accidents, indexed by position (per-school files refer to the index)
dump("accidents.geojson", fc([point(a["lon"], a["lat"], dict(
    {k: v for k, v in a.items() if not k.startswith("_") and k not in ("lon", "lat")}, i=i))
    for i, a in enumerate(accidents)]))
dump("kids.geojson", fc([point(k["lon"], k["lat"], dict(
    {k2: v for k2, v in k.items() if not k2.startswith("_") and k2 not in ("lon", "lat")}, i=i))
    for i, k in enumerate(kids)]))
dump("esb.geojson", fc(esb_features))
meta = {
    "unfall_jahre": years, "polizei_jahr": police_year, "gehtempo_kmh": 4,
    "max_min": MAX_MIN, "standard_min": DEFAULT_MIN, "park_min": PARK_MIN,
    "schulzeit_stunden": sorted(SCHOOL_HOURS), "gewichte": WEIGHTS, "anzahl_schulen": len(schools),
    "kinder_unf_verortet": len(kids), "kinder_unf_nur_strasse": len(kids_street),
}
with open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8") as fh:
    json.dump(meta, fh, ensure_ascii=False, indent=1)
print("done", meta)
