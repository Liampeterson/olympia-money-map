"""Build the donor networks for the website.

Run from the repo root, after build_site_data.py:
    python pipeline/build_network.py

Reads the same raw PDC files as build_site_data.py (and reuses its roster and contribution
cleaning), then writes:
    site/data/network/legislators.json   legislators tied by the organizations that fund them
    site/data/network/donors.json        big organizations tied by the legislators they both fund
    site/data/legislators/<id>.json      fills in each legislator's "personal_network"

Privacy: only organizations are used. Individual donors never enter any network.
Party and caucus committees are left out of every network: they fund almost everyone in their
party, so they would tie every Democrat to every Democrat and tell us nothing new.

Vocabulary used in the comments:
    node   a dot in the network (a legislator or an organization)
    edge   a line between two dots, also called a "tie"
    bipartite graph   a network with two kinds of nodes where lines only run between kinds:
                      organization -> legislator it funded
    projection        turning the bipartite graph into a one-kind network: two legislators get
                      a tie if at least one organization funds both of them
"""

import json
import sys
from itertools import combinations
from pathlib import Path

import networkx as nx
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_site_data import (OUT, build_roster, load_raw, prepare_contributions,  # noqa: E402
                             privacy_check, write_json)

LEG_BACKBONE_K = 8     # each legislator keeps its 8 strongest ties in the drawn network
DONOR_BACKBONE_K = 5   # each organization keeps its 5 strongest ties
MIN_REACH = 10         # the donor network only includes organizations funding 10+ legislators
PERSONAL_ORGS = 10     # personal network: the legislator's top 10 organizations...
PERSONAL_PEERS = 15    # ...and up to 15 other legislators those organizations fund most often


# ---------------------------------------------------------------- helpers

def project(members_of):
    """Newman's collaboration weighting.

    members_of maps a "group" to the set of things in it. For the legislator network a group is
    an organization and its members are the legislators it funds.

    Every pair inside a group gets a tie. Two numbers are kept for each tie:
      count  how many groups the pair shares (the plain "shared donors" number)
      score  each shared group adds 1 / (n - 1), where n = the size of that group

    Why 1/(n-1)? An organization that funds only two legislators is a strong signal that those
    two are linked: the pair gets the full 1.0. An organization that funds 100 legislators says
    little about any one pair, so each pair gets only 1/99. A nice side effect: every
    organization adds exactly 1.0 in total to each legislator it funds (n-1 partners x 1/(n-1)),
    so no single big donor can swamp the network.
    Groups with one member create no ties.
    """
    ties = {}
    for members in members_of.values():
        n = len(members)
        if n < 2:
            continue
        w = 1 / (n - 1)
        for a, b in combinations(sorted(members), 2):
            t = ties.setdefault((a, b), [0.0, 0])
            t[0] += w
            t[1] += 1
    return ties


def to_graph(nodes, ties, count_name):
    """A networkx graph with every node (even ones with no ties) and the projected ties."""
    g = nx.Graph()
    g.add_nodes_from(nodes)
    for (a, b), (score, count) in ties.items():
        # "distance" is for path-based measures: a strong tie (high score) is a short distance
        g.add_edge(a, b, score=score, distance=1 / score, **{count_name: count})
    return g


def backbone(g, k):
    """Keep each node's k strongest ties (by score); a tie stays if it is in either end's top k.
    The full network is too dense to draw; this keeps the shape readable.
    Nodes with no ties stay in as lone dots."""
    b = nx.Graph()
    b.add_nodes_from(g.nodes)
    for node in g.nodes:
        strongest = sorted(g[node].items(), key=lambda kv: (-kv[1]["score"], kv[0]))[:k]
        for other, attrs in strongest:
            b.add_edge(node, other, **attrs)
    return b


def layout(g):
    """x, y positions scaled to 0-1. ForceAtlas2 pulls strongly tied nodes together and pushes
    everything else apart, so clusters of legislators with the same funders sit near each other."""
    try:
        pos = nx.forceatlas2_layout(g, weight="score", seed=42)
    except AttributeError:  # older networkx without ForceAtlas2
        pos = nx.spring_layout(g, weight="score", seed=42)
    pos = {n: (float(p[0]), float(p[1])) for n, p in pos.items()}  # numpy float32 -> plain float for JSON
    xs = [p[0] for p in pos.values()]
    ys = [p[1] for p in pos.values()]

    def scale(v, lo, hi):
        return 0.5 if hi == lo else (v - lo) / (hi - lo)

    return {n: (round(scale(p[0], min(xs), max(xs)), 4), round(scale(p[1], min(ys), max(ys)), 4))
            for n, p in pos.items()}


def betweenness(g):
    """Betweenness: how often a node sits on the shortest path between two other nodes.
    A high value means the node is a bridge: take it out and other nodes drift further apart.
    Distance = 1/score, so the "shortest" path follows the strongest ties.
    Values are normalized to 0-1. Nodes with no ties get 0."""
    return nx.betweenness_centrality(g, weight="distance", normalized=True)


def top_pairs(ties, by, n=10):
    """The n strongest pairs. by=0 sorts by score, by=1 by the plain count."""
    return sorted(ties.items(), key=lambda kv: (-kv[1][by], -kv[1][1 - by], kv[0]))[:n]


def pct(x):
    return f"{100 * x:.1f}%"


def heading(text):
    print(f"\n== {text}")


# ---------------------------------------------------------------- main

def main():
    summary, contrib = load_raw()
    roster, _ = build_roster(summary, contrib)
    _, orgs = prepare_contributions(contrib, roster)
    info = roster.set_index("id")
    name = info["name"].to_dict()
    party = info.party.to_dict()

    # ------------------------------------------------ 1. bipartite graph
    # One row per organization -> legislator link, with the net dollars (gifts minus refunds).
    # Only positive totals count as a link. Party and caucus committees are left out.
    orgs = orgs[orgs.org_type != "Party/caucus"]
    links = (orgs.groupby(["donor_id", "id"]).amount.sum().reset_index().query("amount > 0"))
    org_label = orgs.drop_duplicates("donor_id").set_index("donor_id").org_name.to_dict()
    org_type = orgs.drop_duplicates("donor_id").set_index("donor_id").org_type.to_dict()

    B = nx.Graph()
    B.add_nodes_from(roster.id, kind="legislator")  # every seated member, even with no money
    B.add_nodes_from(links.donor_id.unique(), kind="org")
    B.add_weighted_edges_from(links.itertuples(index=False), weight="amount")
    heading("1. Bipartite graph (organizations -> legislators)")
    print(f"{links.donor_id.nunique():,} organizations, {len(roster)} legislators, {len(links):,} links")
    no_ties = [l for l in roster.id if B.degree(l) == 0]
    print("Legislators with no organization links:", ", ".join(f"{name[l]} ({l})" for l in no_ties) or "none")

    funds = links.groupby("donor_id").id.apply(set).to_dict()   # org -> legislators it funds
    reach = {o: len(s) for o, s in funds.items()}

    # ------------------------------------------------ 2. data check
    heading("2. Data check")
    bins = pd.cut(pd.Series(reach), [0, 1, 5, 20, 10_000], labels=["1", "2-5", "6-20", "21+"])
    print("Organizations by how many legislators they fund:")
    for label, count in bins.value_counts().sort_index().items():
        print(f"  {label:>5}: {count:,}")
    multi = [o for o, s in funds.items() if len(s) >= 2]
    both = [o for o in multi if {"D", "R"} <= {party[l] for l in funds[o]}]
    print(f"Of the {len(multi):,} organizations funding 2+ legislators, {len(both):,} ({pct(len(both) / len(multi))}) "
          "give to both parties")
    # Baseline: if an organization gave to legislators at random, this is the share of its
    # legislators we'd expect to be Democrats. Used to judge whether a donor leans one way.
    baseline = (roster.party == "D").mean()
    print(f"Baseline: {pct(baseline)} of the {len(roster)} seated legislators are Democrats")

    # ------------------------------------------------ 4. legislator projection (computed before step 3 prints)
    ties = project(funds)
    by_score, by_count = top_pairs(ties, 0), top_pairs(ties, 1)

    # ------------------------------------------------ 3. gift-size diagnostic (print only)
    heading("3. Gift size (diagnostic only; nothing is dropped)")
    for cut in (250, 500, 1000):
        n = (links.amount < cut).sum()
        print(f"  links under ${cut:,}: {n:,} of {len(links):,} ({pct(n / len(links))})")
    big = links[links.amount >= 250]
    ties_250 = project(big.groupby("donor_id").id.apply(set).to_dict())
    for label, by, top in (("score", 0, by_score), ("shared_donors", 1, by_count)):
        kept = {p for p, _ in top_pairs(ties_250, by)}
        changed = sum(1 for p, _ in top if p not in kept)
        print(f"  Top 10 pairs by {label}: {changed} of 10 would change if links under $250 were dropped")

    # ------------------------------------------------ 4. print the projection
    heading("4. Legislator pairs (Newman weighting)")
    print(f"{len(ties):,} pairs share at least one organization")

    def pair_text(a, b):
        return f"{name[a]} ({party[a]}) - {name[b]} ({party[b]})"

    print("\nTop 10 by shared_donors (plain count of organizations funding both):")
    for (a, b), (score, count) in by_count:
        print(f"  {count:>4} shared  score {score:6.2f}  {pair_text(a, b)}")
    print("\nTop 10 by score (shared organizations, small focused donors count more):")
    for (a, b), (score, count) in by_score:
        shared = sorted((1 / (reach[o] - 1), o) for o in funds if a in funds[o] and b in funds[o])
        top3 = ", ".join(f"{org_label[o]} (+{w:.2f}, funds {reach[o]})" for w, o in sorted(shared, reverse=True)[:3])
        print(f"  score {score:6.2f}  {count:>4} shared  {pair_text(a, b)}")
        print(f"       biggest contributors to the score: {top3}")

    # ------------------------------------------------ 5. measures on the full legislator network
    G = to_graph(roster.id, ties, "shared_donors")
    # degree: how many other legislators this one shares at least one organization with
    degree = dict(G.degree())
    # weighted_degree: the sum of the scores of all of a legislator's ties. Because each
    # organization adds exactly 1.0 to each legislator it funds (see project()), this equals the
    # number of the legislator's organizations that also fund at least one other legislator.
    weighted = dict(G.degree(weight="score"))
    btw = betweenness(G)

    heading("5. Full legislator network")
    print(f"{G.number_of_nodes()} nodes, {G.number_of_edges():,} ties")
    # density: the share of all possible pairs that have a tie (1.0 = everyone tied to everyone)
    print(f"Density: {nx.density(G):.3f}")
    expected = {l: sum(1 for o in funds if l in funds[o] and reach[o] >= 2) for l in roster.id}
    off = [l for l in roster.id if abs(weighted[l] - expected[l]) > 1e-6]
    print("Check, weighted_degree = number of the legislator's organizations that fund someone else:",
          "OK for all 147" if not off else f"MISMATCH for {', '.join(off)}")

    print("\nTop 10 by weighted_degree (most organizations shared with colleagues):")
    for l in sorted(roster.id, key=lambda l: -weighted[l])[:10]:
        print(f"  {weighted[l]:7.1f}  degree {degree[l]:>3}  {name[l]} ({party[l]}, {info.chamber[l]} {info.district[l]})")
    print("\nTop 10 by betweenness (bridges between groups of legislators):")
    for l in sorted(roster.id, key=lambda l: -btw[l])[:10]:
        print(f"  {btw[l]:.4f}  {name[l]} ({party[l]}, {info.chamber[l]} {info.district[l]})")
    cross = [(p, t) for p, t in ties.items() if party[p[0]] != party[p[1]]]
    print(f"\n10 strongest cross-party ties (of {len(cross):,}):")
    for (a, b), (score, count) in sorted(cross, key=lambda kv: (-kv[1][0], kv[0]))[:10]:
        print(f"  score {score:5.2f}  {count:>4} shared  {pair_text(a, b)}")

    # ------------------------------------------------ 6-7. backbone, layout, write
    BB = backbone(G, LEG_BACKBONE_K)
    pos = layout(BB)
    write_json(OUT / "network" / "legislators.json", {
        "total_ties": G.number_of_edges(),
        "nodes": [{"id": l, "name": name[l], "party": party[l], "chamber": info.chamber[l],
                   "district": int(info.district[l]), "appointed": bool(info.appointed[l]),
                   "weighted_degree": round(weighted[l], 3), "betweenness": round(btw[l], 5),
                   "x": pos[l][0], "y": pos[l][1]} for l in roster.id],
        "edges": [{"source": a, "target": b, "score": round(d["score"], 4), "shared_donors": d["shared_donors"]}
                  for a, b, d in sorted(BB.edges(data=True))],
    })
    heading("6-7. Legislator backbone")
    print(f"Each legislator's {LEG_BACKBONE_K} strongest ties: {BB.number_of_edges():,} of {G.number_of_edges():,} ties kept "
          f"-> site/data/network/legislators.json")

    # ------------------------------------------------ 8. donor network
    # The same idea turned around: organizations are the nodes, and two organizations are tied
    # when they fund the same legislator. Only organizations funding MIN_REACH+ legislators.
    big_orgs = {o for o, r in reach.items() if r >= MIN_REACH}
    funded_by = {}  # legislator -> the big organizations funding them
    for o in big_orgs:
        for l in funds[o]:
            funded_by.setdefault(l, set()).add(o)
    # each legislator that two organizations both fund adds 1/(m-1), m = big orgs funding that legislator
    dties = project(funded_by)
    D = to_graph(sorted(big_orgs), dties, "shared_legislators")
    dbtw = betweenness(D)
    # dem_share: the share of the legislators an organization funds who are Democrats.
    # Compare with the baseline: well above leans Democratic, well below leans Republican.
    dem_share = {o: sum(party[l] == "D" for l in funds[o]) / reach[o] for o in big_orgs}
    DB = backbone(D, DONOR_BACKBONE_K)
    dpos = layout(DB)
    write_json(OUT / "network" / "donors.json", {
        "baseline_dem_share": round(baseline, 4),
        "min_reach": MIN_REACH,
        "total_ties": D.number_of_edges(),
        "nodes": [{"id": o, "label": org_label[o], "type": org_type[o], "reach": reach[o],
                   "betweenness": round(dbtw[o], 5), "dem_share": round(dem_share[o], 4),
                   "x": dpos[o][0], "y": dpos[o][1]} for o in sorted(big_orgs)],
        "edges": [{"source": a, "target": b, "score": round(d["score"], 4), "shared_legislators": d["shared_legislators"]}
                  for a, b, d in sorted(DB.edges(data=True))],
    })
    heading(f"8. Donor network (organizations funding {MIN_REACH}+ legislators)")
    print(f"{D.number_of_nodes()} organizations, {D.number_of_edges():,} ties; backbone keeps {DB.number_of_edges():,} "
          f"-> site/data/network/donors.json")
    print(f"{sum(1 for o in big_orgs if {'D', 'R'} <= {party[l] for l in funds[o]})} of {len(big_orgs)} give to both parties")
    print("\nTop 10 by betweenness:")
    for o in sorted(big_orgs, key=lambda o: -dbtw[o])[:10]:
        print(f"  {dbtw[o]:.4f}  {org_label[o]} ({org_type[o]}, funds {reach[o]}, {pct(dem_share[o])} D)")
    print(f"\nOrganizations funding 20+ legislators closest to the {pct(baseline)} baseline (least partisan lean):")
    for o in sorted((o for o in big_orgs if reach[o] >= 20), key=lambda o: (abs(dem_share[o] - baseline), -reach[o]))[:10]:
        print(f"  {pct(dem_share[o]):>6} D  funds {reach[o]:>3}  {org_label[o]} ({org_type[o]})")
    wc = [o for o in org_label if org_label[o].upper().startswith("WEST COAST MOBILE")]
    print("\nWest Coast Mobile Home Parks after merging:", "; ".join(f"{org_label[o]} ({o}, funds {reach.get(o, 0)})" for o in wc))

    # ------------------------------------------------ 9. personal networks
    # For each legislator: their top organizations by dollars, and the other legislators those
    # same organizations fund most often. Shows "who else this legislator's money also backs".
    amount = links.set_index(["donor_id", "id"]).amount.to_dict()
    empty = []
    for l in roster.id:
        mine = links[links.id == l].sort_values(["amount", "donor_id"], ascending=[False, True]).head(PERSONAL_ORGS)
        nodes, edges = [], []
        if len(mine):
            nodes.append({"id": l, "label": name[l], "kind": "legislator", "party": party[l]})
            peers = {}
            for o in mine.donor_id:
                nodes.append({"id": o, "label": org_label[o], "kind": "org", "type": org_type[o]})
                edges.append({"source": o, "target": l, "amount": round(amount[(o, l)])})
                for other in funds[o] - {l}:
                    c, total = peers.get(other, (0, 0))
                    peers[other] = (c + 1, total + amount[(o, other)])
            # most often = funded by the most of these organizations; ties broken by dollars
            top_peers = sorted(peers, key=lambda p: (-peers[p][0], -peers[p][1], p))[:PERSONAL_PEERS]
            for p in top_peers:
                nodes.append({"id": p, "label": name[p], "kind": "legislator", "party": party[p]})
                edges += [{"source": o, "target": p, "amount": round(amount[(o, p)])}
                          for o in mine.donor_id if p in funds[o]]
        else:
            empty.append(l)
        path = OUT / "legislators" / f"{l}.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        data["personal_network"] = {"nodes": nodes, "edges": edges}
        write_json(path, {k: v for k, v in data.items() if k not in ("snapshot", "pulled")})
    heading("9. Personal networks")
    print(f"Filled {len(roster)} legislator files; empty (no organization money): "
          + (", ".join(f"{name[l]} ({l})" for l in empty) or "none"))

    # ------------------------------------------------ 10. privacy check
    heading("10. Privacy check")
    hits, review = privacy_check(contrib, roster)
    if hits:
        print("PRIVACY CHECK FAILED. Names only ever reported as individuals are in site/data/. Don't commit.")
        print(f"{len(hits)} hits; see the list by running privacy_check() locally.")
        raise SystemExit(1)
    print("Privacy check passed: no names that were only reported as individuals in site/data/ "
          "(top donors, network nodes, personal networks).")
    print(f"{len(review)} published donor names look like a person's name -> data/reference/donor_names_to_review.csv")


if __name__ == "__main__":
    main()
