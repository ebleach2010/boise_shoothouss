#!/usr/bin/env python3
"""
Fetch downtown Boise geodata from Overture Maps (public S3 bucket, no credentials).

Overture publishes GeoParquet files that are spatially sorted, so we only read the
parquet footers (a few MB each) and then just the row groups whose bbox statistics
overlap our area of interest. Nothing is scraped; this is the documented access path.

Output: tools/gis/cache/overture_raw.json  (input for tools/world-generation/build_map.py)

Usage:  python3 fetch_overture.py [--release 2026-11-18.0]
Needs:  pip install pyarrow fsspec aiohttp requests shapely
"""
import argparse, json, os, re, sys, concurrent.futures as cf
import requests, fsspec, pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import mapping

BUCKET = "https://overturemaps-us-west-2.s3.amazonaws.com"
# 8th St & Main St, Boise ID
CENTER_LAT, CENTER_LON = 43.61585, -116.20275
RADIUS_M = 1609.344
MARGIN_M = 150.0
DLAT = (RADIUS_M + MARGIN_M) / 111_320.0
DLON = (RADIUS_M + MARGIN_M) / (111_320.0 * 0.7239)  # cos(43.616 deg)
BBOX = (CENTER_LON - DLON, CENTER_LAT - DLAT, CENTER_LON + DLON, CENTER_LAT + DLAT)

LAYERS = {
    "buildings": ("theme=buildings/type=building/",
                  ["id", "geometry", "names", "height", "num_floors", "min_height", "is_underground", "class", "subtype",
                   "roof_shape", "roof_height", "facade_material", "facade_color", "roof_color", "sources"]),
    "building_parts": ("theme=buildings/type=building_part/",
                  ["id", "geometry", "building_id", "height", "num_floors", "min_height", "roof_shape", "roof_height"]),
    "segments": ("theme=transportation/type=segment/",
                 ["id", "geometry", "names", "class", "subtype", "subclass", "road_surface", "road_flags"]),
    "land_use": ("theme=base/type=land_use/", ["id", "geometry", "names", "class", "subtype"]),
    "water": ("theme=base/type=water/", ["id", "geometry", "names", "class", "subtype"]),
    "places": ("theme=places/type=place/", ["id", "geometry", "names", "basic_category", "confidence"]),
}

def list_keys(prefix):
    keys, token = [], None
    while True:
        url = f"{BUCKET}/?list-type=2&prefix={prefix}"
        if token:
            url += "&continuation-token=" + requests.utils.quote(token, safe="")
        xml = requests.get(url, timeout=60).text
        keys += re.findall(r"<Key>([^<]+\.parquet)</Key>", xml)
        m = re.search(r"<NextContinuationToken>([^<]+)</NextContinuationToken>", xml)
        if not m:
            return keys
        token = m.group(1)

def open_pq(key):
    fs = fsspec.filesystem("http", client_kwargs={"trust_env": True})
    f = fs.open(f"{BUCKET}/{key}", block_size=4 * 1024 * 1024, cache_type="readahead")
    return pq.ParquetFile(f)

def scan_file(key, columns):
    """Return matching rows from one parquet file (usually none)."""
    for attempt in range(4):
        try:
            pf = open_pq(key)
            md = pf.metadata
            names = [md.schema.column(i).path for i in range(md.num_columns)]
            ix = {n: names.index("bbox." + n) for n in ("xmin", "xmax", "ymin", "ymax")}
            groups = []
            for g in range(md.num_row_groups):
                rg = md.row_group(g)
                st = {n: rg.column(i).statistics for n, i in ix.items()}
                if any(s is None or not s.has_min_max for s in st.values()):
                    groups.append(g); continue
                if (st["xmin"].min <= BBOX[2] and st["xmax"].max >= BBOX[0] and
                        st["ymin"].min <= BBOX[3] and st["ymax"].max >= BBOX[1]):
                    groups.append(g)
            out = []
            avail = set(pf.schema_arrow.names)
            cols = [c for c in columns if c in avail] + ["bbox"]
            for g in groups:
                t = pf.read_row_group(g, columns=cols).to_pylist()
                for r in t:
                    b = r.pop("bbox")
                    if b["xmin"] <= BBOX[2] and b["xmax"] >= BBOX[0] and b["ymin"] <= BBOX[3] and b["ymax"] >= BBOX[1]:
                        out.append(r)
            return key, len(groups), out
        except Exception as e:  # network hiccup: retry
            err = e
    raise RuntimeError(f"{key}: {err}")

def clean(r):
    geom = wkb.loads(r.pop("geometry"))
    o = {"geometry": mapping(geom)}
    for k, v in r.items():
        if v is None:
            continue
        if k == "names":
            if v.get("primary"):
                o["name"] = v["primary"]
        elif k == "basic_category":
            o["category"] = v
        elif k == "sources":
            o["sources"] = sorted({s.get("dataset") for s in v if s.get("dataset")})
        elif k == "road_flags":
            o["flags"] = sorted({f for e in v for f in (e.get("values") or [])})
        elif k == "road_surface":
            o["surface"] = v[0].get("value") if v else None
        else:
            o[k] = v
    return o

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--release", default="2026-11-18.0")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "cache", "overture_raw.json"))
    a = ap.parse_args()
    result = {"source": "Overture Maps Foundation", "release": a.release, "bbox": BBOX,
              "center": [CENTER_LON, CENTER_LAT], "radius_m": RADIUS_M, "layers": {}}
    for layer, (prefix, cols) in LAYERS.items():
        keys = list_keys(f"release/{a.release}/{prefix}")
        rows, touched = [], 0
        with cf.ThreadPoolExecutor(16) as ex:
            for key, ng, out in ex.map(lambda k: scan_file(k, cols), keys):
                touched += ng
                rows += out
        result["layers"][layer] = [clean(r) for r in rows]
        print(f"{layer}: {len(keys)} files, {touched} row groups read, {len(rows)} features", file=sys.stderr)
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    with open(a.out, "w") as f:
        json.dump(result, f)
    print("wrote", a.out, os.path.getsize(a.out), "bytes", file=sys.stderr)

if __name__ == "__main__":
    main()
