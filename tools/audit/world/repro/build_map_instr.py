#!/usr/bin/env python3
import sys; sys.path.insert(0, "/tmp/claude-0/s/403591834359/scratchpad/audit/world/pylib")
"""
World generation step 2: Overture raw features -> compact game map (assets/maps/boise.json).

  1. project lon/lat to local metres (x = east, z = SOUTH, so three.js -Z is north)
  2. clip to the playable circle
  3. simplify footprints, assign heights (real where the data has them, estimated otherwise - flagged)
  4. classify buildings by function (from OSM class + Overture places that fall inside)
  5. choose door edges for enterable buildings (edge closest to a street, not a party wall)
  6. place parked cars, trees, taxi spawns (seeded, deterministic)

Nothing is moved to "look nicer": every footprint stays where the source data puts it.
Usage: python3 build_map.py  (after tools/gis/fetch_overture.py)
"""
import json, math, os, random, sys, hashlib
from shapely.geometry import shape, Point, LineString, Polygon, box
from shapely.strtree import STRtree
from shapely import affinity

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = "/home/user/boise_shoothouss/tools/gis/cache/overture_raw.json"
OUT = "/tmp/claude-0/s/403591834359/scratchpad/audit/world/repro/boise_instr.json"
SEED = 8_1863  # Boise was founded in 1863

raw = json.load(open(RAW))
LON0, LAT0 = raw["center"]
RADIUS = raw["radius_m"]
KY = 111_132.0  # metres per degree latitude at 43.6N (close enough over 3 km)
KX = 111_412.84 * math.cos(math.radians(LAT0)) - 93.5 * math.cos(math.radians(3 * LAT0))

def proj(lon, lat):
    return ((lon - LON0) * KX, -(lat - LAT0) * KY)

def proj_geom(g):
    t = g["type"]; c = g["coordinates"]
    if t == "Point": return Point(proj(*c[:2]))
    if t == "LineString": return LineString([proj(*p[:2]) for p in c])
    if t == "Polygon": return Polygon([proj(*p[:2]) for p in c[0]])
    if t == "MultiPolygon": return [Polygon([proj(*p[:2]) for p in poly[0]]) for poly in c]
    if t == "MultiLineString": return [LineString([proj(*p[:2]) for p in l]) for l in c]
    return None

def as_list(g):
    if g is None: return []
    return g if isinstance(g, list) else [g]

def flat(coords, nd=1):
    out = []
    for x, z in coords:
        out += [round(x, nd), round(z, nd)]
    return out

def hrand(key):
    return int(hashlib.md5(str(key).encode()).hexdigest()[:8], 16) / 0xFFFFFFFF

circle = Point(0, 0).buffer(RADIUS + 40, 64)
L = raw["layers"]

# ---------------------------------------------------------------- roads
ROAD_W = {"motorway": 14, "trunk": 14, "primary": 14, "secondary": 12, "tertiary": 10, "residential": 8.5,
          "unclassified": 8, "living_street": 6, "service": 4.5, "pedestrian": 5, "footway": 2.2, "path": 1.8,
          "cycleway": 2.6, "steps": 2.2, "track": 3, "unknown": 4}
DRIVABLE = {"motorway", "trunk", "primary", "secondary", "tertiary", "residential", "unclassified", "living_street", "service"}
roads = []
for s in L["segments"]:
    if s.get("subtype") not in ("road", "rail"): continue
    cls = "rail" if s.get("subtype") == "rail" else s.get("class", "unknown")
    for line in as_list(proj_geom(s["geometry"])):
        clipped = line.intersection(circle)
        parts = [clipped] if clipped.geom_type == "LineString" else list(getattr(clipped, "geoms", []))
        for part in parts:
            if part.geom_type != "LineString" or part.length < 1.5: continue
            part = part.simplify(0.15)
            r = {"c": cls, "w": 3.2 if cls == "rail" else ROAD_W.get(cls, 4), "p": flat(part.coords)}
            if s.get("name"): r["n"] = s["name"]
            if "is_bridge" in s.get("flags", []): r["b"] = 1
            if "is_tunnel" in s.get("flags", []): continue
            r["_g"] = part
            roads.append(r)
drive_geoms = [r["_g"] for r in roads if r["c"] in DRIVABLE]
drive_tree = STRtree(drive_geoms)
street_geoms = [r["_g"] for r in roads if r["c"] in DRIVABLE or r["c"] in ("pedestrian", "footway")]
street_tree = STRtree(street_geoms)

# ---------------------------------------------------------------- buildings
places = [(proj_geom(p["geometry"]), p.get("category") or "") for p in L["places"] if p.get("confidence", 0) >= 0.5]
place_tree = STRtree([p[0] for p in places])

CAT_BY_CLASS = {
    "office": "office", "commercial": "office", "government": "civic", "civic": "civic", "public": "civic",
    "retail": "retail", "supermarket": "retail", "kiosk": "retail", "restaurant": "restaurant",
    "hotel": "hotel", "parking": "garage", "garages": "garage", "industrial": "industrial", "warehouse": "industrial",
    "church": "civic", "cathedral": "civic", "school": "civic", "university": "civic", "college": "civic",
    "library": "civic", "hospital": "civic", "fire_station": "civic", "train_station": "civic", "stadium": "civic",
    "detached": "house", "house": "house", "semidetached_house": "house", "terrace": "house", "residential": "house",
    "apartments": "apartments", "dormitory": "apartments", "shed": "shed", "garage": "shed", "carport": "shed",
    "roof": "shed", "shelter": "shed", "hut": "shed", "service": "shed",
}
FOOD = ("restaurant", "cafe", "bar", "food", "pizza", "coffee", "bakery", "brewery", "pub", "diner", "eat", "drink")
SHOP = ("shop", "store", "retail", "boutique", "market", "salon", "beauty", "clothing", "book", "gift", "jewel")
EST_H = {"house": 6.0, "shed": 3.0, "apartments": 10.0, "office": 8.0, "retail": 5.5, "restaurant": 5.0,
         "civic": 9.0, "garage": 9.0, "hotel": 14.0, "industrial": 7.0}

def place_category(poly):
    food = shop = other = 0
    for i in place_tree.query(poly):
        if not poly.contains(places[i][0]): continue
        c = places[i][1].lower()
        if any(k in c for k in FOOD): food += 1
        elif any(k in c for k in SHOP): shop += 1
        else: other += 1
    if food == 0 and shop == 0 and other == 0: return None
    if food >= shop and food >= other: return "restaurant"
    if shop >= other: return "retail"
    return "office"

blds = []
for b in L["buildings"]:
    if b.get("is_underground"): continue
    for poly in as_list(proj_geom(b["geometry"])):
        if not poly.is_valid: poly = poly.buffer(0)
        if poly.geom_type != "Polygon" or poly.area < 6: continue
        c = poly.centroid
        if math.hypot(c.x, c.y) > RADIUS + 25: continue
        poly = Polygon(poly.exterior).simplify(0.25)
        if poly.geom_type != "Polygon" or len(poly.exterior.coords) < 4: continue
        if poly.exterior.is_ccw: poly = Polygon(list(poly.exterior.coords)[::-1])  # consistent winding
        cls = b.get("class")
        cat = CAT_BY_CLASS.get(cls)
        pc = place_category(poly)
        if cat in (None, "office", "retail") and pc: cat = pc
        if cat is None:
            cat = "house" if poly.area < 260 else ("retail" if poly.area < 900 else "office")
        est = 0
        h = b.get("height")
        if not h and b.get("num_floors"): h = b["num_floors"] * 3.3 + 1.0; est = 2
        if not h:
            h = EST_H[cat] * (0.85 + 0.4 * hrand(b["id"])); est = 1
            if cat == "office" and poly.area > 1500: h += 6
        blds.append({"poly": poly, "h": round(max(2.4, float(h)), 1), "cat": cat, "est": est, "name": b.get("name"),
                     "src": b.get("sources", []), "cls": cls, "pc": pc})

blds.sort(key=lambda b: (round(b["poly"].centroid.x, 1), round(b["poly"].centroid.y, 1)))
btree = STRtree([b["poly"] for b in blds])
ENTERABLE = {"office", "retail", "restaurant", "civic", "garage", "hotel", "industrial"}

def door_edges(i, b):
    poly = b["poly"]; pts = list(poly.exterior.coords)[:-1]; n = len(pts); cands = []
    cx, cy = poly.centroid.x, poly.centroid.y
    for e in range(n):
        ax, az = pts[e]; bx, bz = pts[(e + 1) % n]
        ln = math.hypot(bx - ax, bz - az)
        if ln < 3.2: continue
        mx, mz = (ax + bx) / 2, (az + bz) / 2
        nx, nz = (bz - az) / ln, -(bx - ax) / ln
        probe = Point(mx + nx * 1.2, mz + nz * 1.2)
        if poly.contains(probe):
            nx, nz = -nx, -nz; probe = Point(mx + nx * 1.2, mz + nz * 1.2)
        if poly.contains(probe): continue
        if any(j != i and blds[j]["poly"].contains(probe) for j in btree.query(probe)): continue  # party wall
        j = street_tree.nearest(probe)
        cands.append((probe.distance(street_geoms[j]), e, math.atan2(nz, nx)))
    cands.sort()
    if not cands: return None
    out = [cands[0][1]]
    for d, e, ang in cands[1:]:
        da = abs((ang - cands[0][2] + math.pi) % (2 * math.pi) - math.pi)
        if da > 1.0: out.append(e); break
    return out

n_ent = 0
out_b = []
tallest = None
for i, b in enumerate(blds):
    poly = b["poly"]
    o = {"h": b["h"], "c": b["cat"], "p": flat(list(poly.exterior.coords)[:-1])}
    if b["est"]: o["he"] = 1
    if b["name"]: o["n"] = b["name"]
    c = poly.centroid
    if b["cat"] in ENTERABLE and 70 <= poly.area <= 6000 and b["h"] >= 3.4 and math.hypot(c.x, c.y) < RADIUS - 30:
        d = door_edges(i, b)
        if d: o["d"] = d; n_ent += 1
    if not b["est"] and (tallest is None or b["h"] > tallest["h"]):
        tallest = {"i": i, "h": b["h"], "n": b["name"] or "unnamed"}
    out_b.append(o)

# ---------------------------------------------------------------- areas (parks, water, river)
areas = []
AREA_T = {"park": "park", "grass": "grass", "garden": "grass", "pitch": "pitch", "playground": "park",
          "pedestrian": "plaza", "cemetery": "grass", "golf_course": "grass", "recreation_ground": "park"}
for a in L["land_use"]:
    t = AREA_T.get(a.get("class"))
    if not t: continue
    for poly in as_list(proj_geom(a["geometry"])):
        if not isinstance(poly, Polygon): continue
        if not poly.is_valid: poly = poly.buffer(0)
        poly = poly.intersection(circle)
        for g in ([poly] if poly.geom_type == "Polygon" else getattr(poly, "geoms", [])):
            if g.geom_type == "Polygon" and g.area > 30:
                g = Polygon(g.exterior).simplify(0.5)
                areas.append({"t": t, "p": flat(list(g.exterior.coords)[:-1]), "_g": g})
waterways = []
for w in L["water"]:
    geoms = as_list(proj_geom(w["geometry"]))
    for g in geoms:
        if isinstance(g, Polygon):
            if w.get("class") == "swimming_pool": continue
            if not g.is_valid: g = g.buffer(0)
            g = g.intersection(circle)
            for q in ([g] if g.geom_type == "Polygon" else getattr(g, "geoms", [])):
                if q.geom_type == "Polygon" and q.area > 20:
                    areas.append({"t": "water", "p": flat(list(Polygon(q.exterior).simplify(0.5).exterior.coords)[:-1])})
        elif isinstance(g, LineString):
            width = {"river": 38, "canal": 4, "stream": 3}.get(w.get("class") if w.get("subtype") != "river" else "river", 2)
            g = g.intersection(circle)
            for q in ([g] if g.geom_type == "LineString" else getattr(g, "geoms", [])):
                if q.geom_type == "LineString" and q.length > 5:
                    waterways.append({"w": width, "p": flat(q.simplify(0.4).coords)})

# ---------------------------------------------------------------- parked cars / trees / spawns
rng = random.Random(SEED)
cars, car_geoms = [], []
def car_rect(x, z, ang, l=4.6, w=1.9):
    return affinity.translate(affinity.rotate(box(-l / 2, -w / 2, l / 2, w / 2), ang, use_radians=True), x, z)
for ri, r in enumerate(roads):
    if r["c"] not in ("residential", "tertiary", "secondary", "unclassified"): continue
    g = r["_g"]; d = 9.0
    while d < g.length - 9.0:
        step = rng.uniform(5.6, 7.5)
        for side in (-1, 1):
            if rng.random() < 0.72: continue
            p = g.interpolate(d); p2 = g.interpolate(d + 0.5)
            ang = math.atan2(p2.y - p.y, p2.x - p.x)
            off = r["w"] / 2 - 1.15
            x = p.x - math.sin(ang) * off * side; z = p.y + math.cos(ang) * off * side
            if math.hypot(x, z) > RADIUS - 20: continue
            rect = car_rect(x, z, ang)
            if any(rect.intersects(blds[j]["poly"]) for j in btree.query(rect)): continue
            bad = False
            for j in drive_tree.query(rect.buffer(6)):
                og = drive_geoms[j]
                if og is g: continue
                if og.distance(rect) < 5.5: bad = True; break
            if bad or any(rect.distance(c) < 0.8 for c in car_geoms[-6:]): continue
            cars.append([round(x, 2), round(z, 2), round(ang + (math.pi if side < 0 else 0), 3), rng.randrange(8)])
            car_geoms.append(rect)
        d += step
car_tree = STRtree(car_geoms)

trees = []
for a in areas:
    if a["t"] not in ("park", "grass"): continue
    g = a["_g"]; n = min(40, int(g.area / 260)); minx, miny, maxx, maxy = g.bounds
    for _ in range(n * 3):
        if n <= 0: break
        p = Point(rng.uniform(minx, maxx), rng.uniform(miny, maxy))
        if not g.contains(p): continue
        if any(blds[j]["poly"].distance(p) < 2.5 for j in btree.query(p.buffer(3))): continue
        if any(street_geoms[j].distance(p) < 3.5 for j in street_tree.query(p.buffer(8))): continue
        trees.append([round(p.x, 1), round(p.y, 1), round(rng.uniform(5, 13), 1)]); n -= 1

spawns = []
cand = []
for r in roads:
    if r["c"] not in ("residential", "tertiary", "secondary") or r["_g"].length < 40: continue
    g = r["_g"]
    for f in (0.35, 0.65):
        p = g.interpolate(f, normalized=True); p2 = g.interpolate(min(1, f + 0.01), normalized=True)
        dist = math.hypot(p.x, p.y)
        if not (140 < dist < 520): continue
        rect = car_rect(p.x, p.y, math.atan2(p2.y - p.y, p2.x - p.x)).buffer(1.5)
        if any(rect.intersects(blds[j]["poly"]) for j in btree.query(rect)): continue
        if any(rect.intersects(car_geoms[j]) for j in car_tree.query(rect)): continue
        cand.append((p.x, p.y, math.atan2(p2.y - p.y, p2.x - p.x)))
rng.shuffle(cand)
for c in cand:  # greedy well-separated set
    if all(math.hypot(c[0] - s[0], c[1] - s[1]) > 150 for s in spawns):
        spawns.append([round(c[0], 2), round(c[1], 2), round(c[2], 3)])
    if len(spawns) >= 16: break

for r in roads: del r["_g"]
for a in areas: a.pop("_g", None)
result = {
    "meta": {
        "name": "Downtown Boise, Idaho", "center": {"lon": LON0, "lat": LAT0, "label": "8th St & Main St"},
        "radius": round(RADIUS, 1), "source": "Overture Maps Foundation release " + raw["release"],
        "license": "ODbL (OpenStreetMap contributors) + CDLA-Permissive-2.0 (Microsoft ML Buildings, Overture places)",
        "axes": "x = metres east of center, z = metres SOUTH of center, y up", "seed": SEED,
        "tallest": tallest,
    },
    "buildings": out_b, "roads": roads, "areas": areas, "waterways": waterways,
    "cars": cars, "trees": trees, "spawns": spawns,
}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump(result, open(OUT, "w"), separators=(",", ":"))
print(f"buildings {len(out_b)} (enterable {n_ent}, est. heights {sum(1 for b in out_b if b.get('he'))}), roads {len(roads)}, "
      f"areas {len(areas)}, waterways {len(waterways)}, cars {len(cars)}, trees {len(trees)}, spawns {len(spawns)}", file=sys.stderr)
print("tallest:", tallest, "->", OUT, os.path.getsize(OUT), "bytes", file=sys.stderr)
import collections
print("height source x dataset:", file=sys.stderr)
c = collections.Counter(({0: "height field", 1: "type guess", 2: "num_floors*3.3+1"}[b["est"]], "+".join(b["src"])) for b in blds)
for k, v in sorted(c.items()): print("   ", k, v, file=sys.stderr)
print("by est kind:", collections.Counter(b["est"] for b in blds), file=sys.stderr)
ent = [b for b, o in zip(blds, out_b) if o.get("d")]
print("enterable by est kind:", collections.Counter(b["est"] for b in ent), file=sys.stderr)
print("cat source: OSM class present on", sum(1 for b in L["buildings"] if b.get("class")), "of", len(L["buildings"]), "raw buildings", file=sys.stderr)
hs = collections.Counter(round(b["h"], 1) for b in blds if b["est"] == 0)
print("most common 'real' heights:", hs.most_common(8), file=sys.stderr)
def csrc(b):
    c = CAT_BY_CLASS.get(b["cls"])
    if c in (None, "office", "retail") and b["pc"]: return "overture places inside footprint"
    if c is None: return "footprint-area fallback (no class, no place)"
    return "OSM building class"
print("category source, all:", dict(collections.Counter(csrc(b) for b in blds)), file=sys.stderr)
print("category source, enterable:", dict(collections.Counter(csrc(b) for b in ent)), file=sys.stderr)
print("category source x cat, enterable:", dict(collections.Counter((csrc(b)[:8], b["cat"]) for b in ent)), file=sys.stderr)
