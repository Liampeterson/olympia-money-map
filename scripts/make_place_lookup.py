"""Builds site/data/places.json: which legislative districts every Washington city, town, community,
ZIP code and county falls in, and what share of its residents live in each one.

Owner: map lead. Run from the repo root, after scripts/make_districts_geojson.py:

    pip install "shapely>=2.1" pyshp requests
    python scripts/make_place_lookup.py

Why residents and not land area: ZIP 98304 is almost all Mount Rainier National Park. Splitting it by
area would send people to the wrong district; splitting it by where people live does not.

How: the 2020 Census counts people block by block (Washington has about 158,000 blocks), and
legislative districts are drawn from whole blocks. So each block with residents is placed, by its
Census "internal point", in one district, one ZIP code area and (from the Census block assignment
file) one city, town or community. Adding up the blocks gives every place's split across districts.

Sources (all saved to data/raw/places/, never committed):
  - Census 2020 TIGER/Line blocks for Washington: population and internal point of each block
  - Census 2020 block assignment file: which incorporated place or CDP each block is in
  - Census 2020 Gazetteer: place and county names
  - Census 2020 ZIP Code Tabulation Areas (ZCTAs), the Census's version of ZIP code areas
  - data/raw/districts/wsdot_ld2024_full.geojson: the full-detail district boundaries
"""

import csv
import io
import json
import zipfile
from collections import defaultdict
from pathlib import Path

import requests
import shapefile  # pyshp
import shapely
from shapely.geometry import shape

RAW = Path("data/raw/places")
DISTRICTS = Path("data/raw/districts/wsdot_ld2024_full.geojson")
OUT = Path("site/data/places.json")

CENSUS = "https://www2.census.gov/geo"
FILES = {
    "blocks": f"{CENSUS}/tiger/TIGER2020/TABBLOCK20/tl_2020_53_tabblock20.zip",
    "assign": f"{CENSUS}/docs/maps-data/data/baf2020/BlockAssign_ST53_WA.zip",
    "places": f"{CENSUS}/docs/maps-data/data/gazetteer/2020_Gazetteer/2020_Gaz_place_national.zip",
    "counties": f"{CENSUS}/docs/maps-data/data/gazetteer/2020_Gazetteer/2020_Gaz_counties_national.zip",
    "zctas": f"{CENSUS}/tiger/GENZ2020/shp/cb_2020_us_zcta520_500k.zip",
}
WASHINGTON_2020 = 7_705_281  # the 2020 Census count, to check nobody is lost or counted twice
IDEAL_DISTRICT = WASHINGTON_2020 / 49


def fetch(name):
    path = RAW / Path(FILES[name]).name
    if not path.exists():
        RAW.mkdir(parents=True, exist_ok=True)
        print(f"Downloading {path.name}…")
        response = requests.get(FILES[name], timeout=600)
        response.raise_for_status()
        path.write_bytes(response.content)
    return zipfile.ZipFile(path)


def read_dbf(archive, member):
    return shapefile.Reader(dbf=io.BytesIO(archive.read(member)))


def gazetteer(archive, state="WA"):
    member = archive.namelist()[0]
    rows = csv.DictReader(io.TextIOWrapper(archive.open(member), encoding="utf-8"), delimiter="\t")
    return {r["GEOID"].strip(): r for r in ({k.strip(): v for k, v in row.items()} for row in rows) if r["USPS"] == state}


def place_kind(full_name):
    """'Lacey city' -> ('Lacey', 'city'); 'Spanaway CDP' -> ('Spanaway', 'community')."""
    for suffix, kind in ((" city", "city"), (" town", "town"), (" CDP", "community")):
        if full_name.endswith(suffix):
            return full_name[: -len(suffix)], kind
    return full_name, "community"


def locate(points, geoms, labels):
    """For each point, the label of the polygon that contains it (None if none does)."""
    tree = shapely.STRtree(geoms)
    point_idx, geom_idx = tree.query(points, predicate="within")
    found = [None] * len(points)
    for p, g in zip(point_idx, geom_idx):
        found[p] = labels[g]
    return found


def load_blocks():
    """Every 2020 block with residents: its id, county, population and internal point."""
    reader = read_dbf(fetch("blocks"), "tl_2020_53_tabblock20.dbf")
    fields = [f[0] for f in reader.fields[1:]]
    col = {name: fields.index(name) for name in ("GEOID20", "COUNTYFP20", "POP20", "INTPTLAT20", "INTPTLON20")}
    blocks = {"id": [], "county": [], "pop": [], "lng": [], "lat": []}
    for rec in reader.iterRecords():
        if rec[col["POP20"]] <= 0:
            continue
        blocks["id"].append(rec[col["GEOID20"]])
        blocks["county"].append(rec[col["COUNTYFP20"]])
        blocks["pop"].append(rec[col["POP20"]])
        blocks["lat"].append(float(rec[col["INTPTLAT20"]]))
        blocks["lng"].append(float(rec[col["INTPTLON20"]]))
    total = sum(blocks["pop"])
    assert total == WASHINGTON_2020, f"Block populations add up to {total:,}, not {WASHINGTON_2020:,}"
    print(f"{len(blocks['id']):,} blocks with residents, {total:,} people")
    return blocks


def assign_districts(points, pop):
    """The legislative district of each block, checked against equal district populations."""
    raw = json.loads(DISTRICTS.read_text(encoding="utf-8"))
    geoms = [shapely.make_valid(shape(f["geometry"])) for f in raw["features"]]
    numbers = [int(f["properties"]["NDISTRICT"]) for f in raw["features"]]
    district = locate(points, geoms, numbers)
    missing = [i for i, d in enumerate(district) if d is None]
    if missing:
        # A block whose internal point sits a hair outside the boundary (e.g. on a shoreline): use the nearest district
        tree = shapely.STRtree(geoms)
        for i in missing:
            district[i] = numbers[tree.nearest(points[i])]
    print(f"{len(missing)} blocks placed in the nearest district (internal point just outside a boundary)")

    totals = defaultdict(int)
    for d, p in zip(district, pop):
        totals[d] += p
    worst = max(abs(t - IDEAL_DISTRICT) / IDEAL_DISTRICT for t in totals.values())
    print(f"District populations {min(totals.values()):,}–{max(totals.values()):,} (ideal {IDEAL_DISTRICT:,.0f}, worst {worst:.2%} off)")
    # Districts must be within a few percent of equal; a bigger gap means blocks landed in the wrong district
    assert len(totals) == 49 and worst < 0.05, "District populations are too uneven: check the district boundaries"
    return district


def assign_zip_codes(points):
    """The ZIP Code Tabulation Area of each block (None for the few outside every ZCTA)."""
    archive = fetch("zctas")
    reader = shapefile.Reader(
        shp=io.BytesIO(archive.read("cb_2020_us_zcta520_500k.shp")),
        dbf=io.BytesIO(archive.read("cb_2020_us_zcta520_500k.dbf")),
    )
    code_field = [f[0] for f in reader.fields[1:]].index("ZCTA5CE20")
    geoms, codes = [], []
    for item in reader.iterShapeRecords():
        code = item.record[code_field]
        if "980" <= code[:3] <= "994":  # Washington's ZIP codes
            geoms.append(shapely.make_valid(shape(item.shape.__geo_interface__)))
            codes.append(code)
    return locate(points, geoms, codes)


def place_codes():
    """Block id -> the FIPS code of the city, town or community (CDP) it is in."""
    archive = fetch("assign")
    rows = csv.reader(io.TextIOWrapper(archive.open("BlockAssign_ST53_WA_INCPLACE_CDP.txt"), encoding="utf-8"), delimiter="|")
    next(rows)  # header
    return {block: fp for block, fp in rows if fp}


def new_group():
    return {"pop": 0, "districts": defaultdict(int), "x": 0.0, "y": 0.0, "towns": defaultdict(int), "counties": defaultdict(int)}


def add_up(blocks, district, zcta, place_fp, place_names):
    """Residents per (kind, key) group: by district, by county, and a population-weighted center."""
    groups = defaultdict(new_group)

    def add(key, i, town=None):
        p = blocks["pop"][i]
        g = groups[key]
        g["pop"] += p
        g["districts"][district[i]] += p
        g["x"] += blocks["lng"][i] * p  # population-weighted center: where people live, not the middle of the map shape
        g["y"] += blocks["lat"][i] * p
        g["counties"][blocks["county"][i]] += p
        if town:
            g["towns"][town] += p

    for i, block in enumerate(blocks["id"]):
        fp = place_fp.get(block)
        town = place_kind(place_names[f"53{fp}"]["NAME"])[0] if fp else None
        add(("county", blocks["county"][i]), i)
        if fp:
            add(("place", fp), i)
        if zcta[i]:
            add(("zip", zcta[i]), i, town)
    return groups


def entry(name, kind, group, county_names):
    """One search entry for places.json."""
    districts = sorted(group["districts"].items(), key=lambda kv: -kv[1])
    main_county = max(group["counties"], key=group["counties"].get)
    item = {
        "name": name,
        "kind": kind,
        "county": county_names[f"53{main_county}"]["NAME"],
        "pop": group["pop"],
        # [district, share of residents in percent]; under 1% shows as 0 and the site says "under 1%"
        "districts": [[d, round(100 * p / group["pop"])] for d, p in districts],
        "at": [round(group["x"] / group["pop"], 4), round(group["y"] / group["pop"], 4)],
    }
    if kind == "zip":
        item["town"] = max(group["towns"], key=group["towns"].get) if group["towns"] else None
    return item


def main():
    blocks = load_blocks()
    points = shapely.points(blocks["lng"], blocks["lat"])
    district = assign_districts(points, blocks["pop"])
    zcta = assign_zip_codes(points)
    place_names = gazetteer(fetch("places"))
    county_names = gazetteer(fetch("counties"))
    groups = add_up(blocks, district, zcta, place_codes(), place_names)

    entries = []
    for (kind, key), group in groups.items():
        if kind == "county":
            entries.append(entry(county_names[f"53{key}"]["NAME"], "county", group, county_names))
        elif kind == "place":
            name, place_type = place_kind(place_names[f"53{key}"]["NAME"])
            entries.append(entry(name, place_type, group, county_names))
        else:
            entries.append(entry(key, "zip", group, county_names))
    entries.sort(key=lambda e: (-e["pop"], e["name"]))

    county_pop = sum(e["pop"] for e in entries if e["kind"] == "county")
    assert county_pop == WASHINGTON_2020, "Counties should add up to the whole state"
    kinds = defaultdict(int)
    for e in entries:
        kinds[e["kind"]] += 1
    print("Entries:", dict(kinds))

    OUT.write_text(json.dumps({
        "source": "US Census Bureau, 2020 Census blocks, block assignment file, Gazetteer and ZIP Code Tabulation Areas; "
                  "WSDOT Legislative Districts (2024)",
        "method": "Each 2020 Census block with residents is placed in one district, place and ZIP code area by its "
                  "internal point; shares are of residents (2020 Census), not land area.",
        "places": entries,
    }, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {OUT} ({OUT.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
