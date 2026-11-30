"""Writes clearly fake sample data into site/data/ so the shell site works before real data exists.

Every name is labeled "Sample". Delete this script once the real pipeline produces the files.
Run from the repo root:  python pipeline/make_sample_data.py
"""

import json
from pathlib import Path

OUT = Path("site/data")
META = {"snapshot": "2025–26 Legislature", "pulled": "SAMPLE DATA"}

LEGISLATORS = [
    {"id": "leg-1001", "name": "Sample Senator A", "party": "D", "chamber": "Senate", "district": 1, "cycle": 2022},
    {"id": "leg-1002", "name": "Sample Representative B", "party": "D", "chamber": "House", "district": 1, "cycle": 2024},
    {"id": "leg-1003", "name": "Sample Representative C", "party": "R", "chamber": "House", "district": 1, "cycle": 2024},
    {"id": "leg-1004", "name": "Sample Senator D", "party": "R", "chamber": "Senate", "district": 36, "cycle": 2024},
    {"id": "leg-1005", "name": "Sample Representative E", "party": "D", "chamber": "House", "district": 36, "cycle": 2024},
    {"id": "leg-1006", "name": "Sample Representative F", "party": "R", "chamber": "House", "district": 36, "cycle": 2024},
]

DONORS = [
    {"donor_id": "org-0001", "name": "Sample Labor Council", "type": "Labor"},
    {"donor_id": "org-0002", "name": "Sample Business Association", "type": "Business"},
    {"donor_id": "org-0003", "name": "Sample Caucus Committee", "type": "Party/caucus"},
    {"donor_id": "org-0004", "name": "Sample Industry PAC", "type": "PACs"},
]

# Which sample donors gave to which sample legislators, and how much
GIFTS = {
    "leg-1001": {"org-0001": 2400, "org-0003": 5000, "org-0004": 1200},
    "leg-1002": {"org-0001": 2400, "org-0002": 1200},
    "leg-1003": {"org-0002": 2400, "org-0004": 2400},
    "leg-1004": {"org-0002": 2400, "org-0004": 1200},
    "leg-1005": {"org-0001": 1200, "org-0003": 4000},
    "leg-1006": {"org-0002": 1200, "org-0004": 2400},
}
INDIVIDUALS = {"leg-1001": 41000, "leg-1002": 22000, "leg-1003": 18000, "leg-1004": 36000, "leg-1005": 15000, "leg-1006": 12500}


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({**META, **data}, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def by_type(gifts, individuals):
    totals = {"Business": 0, "Labor": 0, "Party/caucus": 0, "PACs": 0, "Individuals": individuals}
    for donor_id, amount in gifts.items():
        donor = next(d for d in DONORS if d["donor_id"] == donor_id)
        totals[donor["type"]] += amount
    return totals


def shared(a, b):
    return len(set(GIFTS[a]) & set(GIFTS[b]))


def main():
    short = [{k: leg[k] for k in ("id", "name", "party", "chamber", "district")} for leg in LEGISLATORS]
    write(OUT / "legislators.json", {"legislators": short})

    for leg in LEGISLATORS:
        gifts = GIFTS[leg["id"]]
        top = sorted(
            [{**next(d for d in DONORS if d["donor_id"] == k), "amount": v} for k, v in gifts.items()],
            key=lambda d: -d["amount"],
        )
        connected = []
        for other in LEGISLATORS:
            if other["id"] != leg["id"] and shared(leg["id"], other["id"]):
                n = shared(leg["id"], other["id"])
                connected.append({"id": other["id"], "name": other["name"], "party": other["party"],
                                  "score": n, "shared_donors": n, "cross_party": other["party"] != leg["party"]})
        connected.sort(key=lambda c: -c["score"])
        nodes = [{"id": leg["id"], "label": leg["name"], "kind": "legislator", "party": leg["party"]}]
        nodes += [{"id": d["donor_id"], "label": d["name"], "kind": "donor", "type": d["type"]} for d in top]
        edges = [{"source": d["donor_id"], "target": leg["id"], "amount": d["amount"]} for d in top]
        write(OUT / "legislators" / f"{leg['id']}.json", {
            **leg, "appointed": False,
            "total_raised": sum(gifts.values()) + INDIVIDUALS[leg["id"]],
            "self_funding": 0,
            "top_donors": top,
            "by_type": by_type(gifts, INDIVIDUALS[leg["id"]]),
            "individuals": {"count": INDIVIDUALS[leg["id"]] // 150, "total": INDIVIDUALS[leg["id"]]},
            "connected": connected,
            "personal_network": {"nodes": nodes, "edges": edges},
        })

    for district in sorted({leg["district"] for leg in LEGISLATORS}):
        members = [leg for leg in LEGISLATORS if leg["district"] == district]
        combined, funded = {}, {}
        for leg in members:
            for donor_id, amount in GIFTS[leg["id"]].items():
                combined[donor_id] = combined.get(donor_id, 0) + amount
                funded.setdefault(donor_id, []).append(leg["id"])
        top = sorted(
            [{**next(d for d in DONORS if d["donor_id"] == k), "amount": v, "funded": funded[k]} for k, v in combined.items()],
            key=lambda d: -d["amount"],
        )
        type_totals = {"Business": 0, "Labor": 0, "Party/caucus": 0, "PACs": 0, "Individuals": 0}
        for leg in members:
            for k, v in by_type(GIFTS[leg["id"]], INDIVIDUALS[leg["id"]]).items():
                type_totals[k] += v
        write(OUT / "districts" / f"{district}.json", {
            "district": district,
            "legislators": [{k: leg[k] for k in ("id", "name", "party", "chamber", "cycle")} for leg in members],
            "total_raised": sum(type_totals.values()),
            "top_donors": top,
            "by_type": type_totals,
        })

    nodes = [{"id": leg["id"], "name": leg["name"], "party": leg["party"], "chamber": leg["chamber"],
              "district": leg["district"], "degree": 0, "betweenness": 0.0, "eigenvector": 0.0,
              "community": 0 if leg["party"] == "D" else 1, "x": float(i * 10), "y": 0.0}
             for i, leg in enumerate(LEGISLATORS)]
    edges = []
    for i, a in enumerate(LEGISLATORS):
        for b in LEGISLATORS[i + 1:]:
            n = shared(a["id"], b["id"])
            if n:
                edges.append({"source": a["id"], "target": b["id"], "score": n, "shared_donors": n})
    for node in nodes:
        node["degree"] = sum(1 for e in edges if node["id"] in (e["source"], e["target"]))
    write(OUT / "network" / "legislators.json", {"nodes": nodes, "edges": edges})
    print(f"Wrote sample data for {len(LEGISLATORS)} legislators to {OUT}/")


if __name__ == "__main__":
    main()
