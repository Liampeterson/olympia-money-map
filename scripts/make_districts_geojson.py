"""Builds site/data/districts.geojson: Washington's 49 legislative districts, simplified for the web map,
and site/data/washington.geojson: the state's outline (the districts merged), which the map uses to
hide everything outside Washington.

Owner: map lead. Run from the repo root:

    pip install "shapely>=2.1" requests
    python scripts/make_districts_geojson.py

Source: WSDOT "Legislative Districts (2024)" feature layer, which is the court-ordered
Remedial Map 3B (Soto Palmer v. Hobbs, adopted March 15, 2024). These are the boundaries
used for the 2024 elections and for the Legislature that served in 2025–26.

The full-detail download is saved to data/raw/districts/ (never committed). Shared borders
are simplified together (shapely.coverage_simplify) so neighbouring districts never show
gaps or overlaps on the map.
"""

import json
from pathlib import Path

import requests
import shapely
from shapely.geometry import mapping, shape

SOURCE = (
    "https://data.wsdot.wa.gov/arcgis/rest/services/Shared/LegislativeDistricts/FeatureServer/0/query"
    "?where=1%3D1&outFields=NDISTRICT&outSR=4326&f=geojson"
)
RAW = Path("data/raw/districts/wsdot_ld2024_full.geojson")
OUT = Path("site/data/districts.geojson")
OUTLINE = Path("site/data/washington.geojson")

TOLERANCE = 0.0025  # degrees (about 200 m). Small enough to keep Puget Sound shorelines readable.
DECIMALS = 4        # about 10 m of precision, plenty for a statewide map
SQ_MI_PER_SQ_DEG = 69.0 * 46.6  # 1° lat × 1° lng at 47.5° N; rough factor at Washington's latitude, only for the "area" label


def download():
    if RAW.exists():
        return json.loads(RAW.read_text(encoding="utf-8"))
    RAW.parent.mkdir(parents=True, exist_ok=True)
    response = requests.get(SOURCE, timeout=120)
    response.raise_for_status()
    RAW.write_bytes(response.content)
    return response.json()


def rounded(geom):
    return shapely.set_precision(geom, 10 ** -DECIMALS)


def main():
    raw = download()
    features = sorted(raw["features"], key=lambda f: f["properties"]["NDISTRICT"])
    numbers = [int(f["properties"]["NDISTRICT"]) for f in features]
    assert numbers == list(range(1, 50)), f"Expected districts 1–49, got {numbers}"

    geoms = [shapely.make_valid(shape(f["geometry"])) for f in features]
    simple = shapely.coverage_simplify(geoms, TOLERANCE)

    # Neighbours share a stretch of border (a single touching corner doesn't count)
    tree = shapely.STRtree(geoms)
    neighbors = {n: [] for n in numbers}
    for i, a in enumerate(geoms):
        for j in tree.query(a):
            if j > i and a.boundary.intersection(geoms[j].boundary).length > 1e-4:
                neighbors[numbers[i]].append(numbers[j])
                neighbors[numbers[j]].append(numbers[i])

    out_features = []
    for number, full, geom in zip(numbers, geoms, simple):
        geom = rounded(geom)
        label = full.point_on_surface()  # always inside the district, unlike the centroid
        out_features.append({
            "type": "Feature",
            "properties": {
                "district": number,
                "label_lat": round(label.y, 4),
                "label_lng": round(label.x, 4),
                "area_sq_mi": round(full.area * SQ_MI_PER_SQ_DEG),
                "neighbors": sorted(neighbors[number]),
            },
            "geometry": mapping(geom),
        })

    collection = {
        "type": "FeatureCollection",
        "source": "WSDOT Legislative Districts (2024), Remedial Map 3B",
        "features": out_features,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(collection, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {len(out_features)} districts to {OUT} ({OUT.stat().st_size / 1024:.0f} KB)")

    # The state outline: the simplified districts merged, so it lines up exactly with their outer edges.
    # Inner holes are dropped: the map only needs the coastline and the state line.
    state = shapely.union_all([rounded(g) for g in simple], grid_size=10 ** -DECIMALS)
    parts = [shapely.Polygon(p.exterior) for p in getattr(state, "geoms", [state])]
    outline = {
        "type": "FeatureCollection",
        "source": collection["source"] + ", districts merged",
        "features": [{"type": "Feature", "properties": {"name": "Washington"},
                      "geometry": mapping(rounded(shapely.MultiPolygon(parts)))}],
    }
    OUTLINE.write_text(json.dumps(outline, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote the state outline ({len(parts)} parts) to {OUTLINE} ({OUTLINE.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
