"""List likely spelling variants of the same organization, for review by hand. Merges nothing.

Run from the repo root:
    python scripts/find_donor_variants.py

Why this matters: the network score gives each organization 1/(n-1) per pair of legislators it
funds, where n = how many legislators it funds. If one organization shows up under two spellings,
each spelling looks like a small, focused donor (small n) and adds far more to the score than
the real organization should. So only pairs where at least one name funds 5 or fewer
legislators are listed.

Uses the cleaned organization names (after data/reference/donor_merges.csv), without
party/caucus committees, exactly as the network uses them.

Writes data/reference/donor_variant_candidates.csv with a blank "merge" column. Fill it with
yes/no; confirmed pairs then go into donor_merges.csv (variant_key,canonical_key) by hand.

Decisions are kept: on each run, any yes/no already filled in the candidates file is copied to
data/reference/donor_variant_decisions.csv before the file is rewritten. Pairs marked "no" are
never listed again (even after either name is merged into another key). Pairs marked "yes" that
aren't merged yet are listed again with "yes" filled in.
"""

import re
import sys
from itertools import combinations
from pathlib import Path

import numpy as np
import pandas as pd
from rapidfuzz import fuzz, process
from rapidfuzz.utils import default_process

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))
from build_network import project, top_pairs  # noqa: E402
from build_site_data import REF, build_roster, load_raw, prepare_contributions  # noqa: E402

MIN_SCORE = 88          # rapidfuzz similarity (0-100) needed to list a pair
MAX_SMALL_REACH = 5     # at least one of the two must fund this many legislators or fewer
TOP_PAIRS = 50          # "important" = changes the score of one of the 50 strongest legislator pairs
FILLER = {"PAC", "ACCOUNT", "POLITICAL", "ACTION", "COMMITTEE", "FUND", "ASSN", "ASSOCIATION",
          "WA", "WASHINGTON", "STATE"}
MIN_CORE_WORDS = 2      # containment needs 2+ words left in both names after dropping filler words


def core(name):
    """The name without filler words, for the 'one name contains the other' test."""
    words = re.sub(r"[^A-Z0-9 ]", " ", name.upper()).split()
    return " ".join(w for w in words if w not in FILLER)


def contains(a, b):
    """True when, after dropping filler words, both names keep at least MIN_CORE_WORDS words
    and every word of the shorter name appears in the longer one.
    ("WA Medical PAC" -> "MEDICAL" is one word, so it no longer matches every *Medical* name.)"""
    short, long_ = sorted((a.split(), b.split()), key=len)
    return len(short) >= MIN_CORE_WORDS and set(short) <= set(long_)


CANDIDATES = REF / "donor_variant_candidates.csv"
DECISIONS = REF / "donor_variant_decisions.csv"


def load_decisions():
    """Copy filled-in yes/no answers from the last candidates file into the decisions file,
    then return {frozenset({key_a, key_b}): "yes"/"no"} with keys mapped through donor_merges.csv."""
    cols = ["key_a", "key_b", "name_a", "name_b", "merge"]
    old = pd.read_csv(DECISIONS, dtype=str, keep_default_na=False) if DECISIONS.exists() else pd.DataFrame(columns=cols)
    if CANDIDATES.exists():
        filled = pd.read_csv(CANDIDATES, dtype=str, keep_default_na=False)
        filled = filled[filled["merge"].str.strip().str.lower().isin(["yes", "no"])][cols]
        filled["merge"] = filled["merge"].str.strip().str.lower()
        old = pd.concat([old, filled], ignore_index=True)
        old["pair"] = [frozenset(p) for p in zip(old.key_a, old.key_b)]
        old = old.drop_duplicates("pair", keep="last").drop(columns="pair")  # newest answer wins
        old.to_csv(DECISIONS, index=False)
    merges = REF / "donor_merges.csv"
    canon = {}
    if merges.exists():
        m = pd.read_csv(merges, dtype=str).dropna()
        canon = dict(zip(m.variant_key, m.canonical_key))
    return {frozenset((canon.get(a, a), canon.get(b, b))): d for a, b, d in zip(old.key_a, old.key_b, old["merge"])}


def main():
    decisions = load_decisions()
    print(f"{len(decisions)} earlier decisions ({sum(d == 'no' for d in decisions.values())} no) from {DECISIONS}")
    summary, contrib = load_raw()
    roster, _ = build_roster(summary, contrib)
    _, orgs = prepare_contributions(contrib, roster)
    orgs = orgs[orgs.org_type != "Party/caucus"]
    name_of = roster.set_index("id")["name"].to_dict()

    links = orgs.groupby(["donor_id", "id"]).amount.sum().reset_index().query("amount > 0")
    funds = links.groupby("donor_id").id.apply(frozenset).to_dict()
    info = orgs.drop_duplicates("donor_id").set_index("donor_id").loc[list(funds)]
    ids = list(funds)
    names = info.org_name.tolist()
    reach = np.array([len(funds[o]) for o in ids])
    print(f"{len(ids):,} organizations with legislator links")

    # ---- candidate pairs: fuzzy score >= MIN_SCORE, or one core name contains the other
    clean = [default_process(n) for n in names]
    tset = process.cdist(clean, clean, scorer=fuzz.token_set_ratio, score_cutoff=MIN_SCORE, workers=-1)
    plain = process.cdist(clean, clean, scorer=fuzz.ratio, workers=-1)
    small = reach <= MAX_SMALL_REACH
    cand = set()
    for i, j in zip(*np.nonzero((tset >= MIN_SCORE) | (plain >= MIN_SCORE))):
        if i < j and (small[i] or small[j]):
            cand.add((i, j))
    cores = [core(n) for n in names]
    for i in np.nonzero(small)[0]:
        for j in range(len(ids)):
            if i != j and cores[i] and cores[j] and contains(cores[i], cores[j]):
                cand.add((min(i, j), max(i, j)))
    keys = info.org_key.tolist()
    rejected = {p for p in cand if decisions.get(frozenset((keys[p[0]], keys[p[1]]))) == "no"}
    cand -= rejected
    print(f"{len(cand):,} candidate pairs (at least one side funds {MAX_SMALL_REACH} or fewer legislators); "
          f"{len(rejected)} left out as already rejected")

    # ---- importance: how much merging the two would change the 50 strongest legislator pairs
    top = [p for p, _ in top_pairs(project(funds), 0, TOP_PAIRS)]

    def share(group, pair):
        return 1 / (len(group) - 1) if len(group) >= 2 and pair[0] in group and pair[1] in group else 0.0

    rows = []
    for i, j in cand:
        a, b = funds[ids[i]], funds[ids[j]]
        merged = a | b
        touched, change = 0, 0.0
        for pair in top:
            delta = share(merged, pair) - share(a, pair) - share(b, pair)
            if abs(delta) > 1e-9:
                touched += 1
                change += abs(delta)

        def leg_list(group):
            return "; ".join(sorted(name_of[l] for l in group)) if len(group) <= 10 else f"({len(group)} legislators)"

        rows.append({
            "name_a": names[i], "reach_a": len(a), "name_b": names[j], "reach_b": len(b),
            "shared_legislators": len(a & b),
            "token_set_ratio": round(float(fuzz.token_set_ratio(clean[i], clean[j])), 1),
            "ratio": round(float(plain[i, j]), 1),
            "contained": contains(cores[i], cores[j]) if cores[i] and cores[j] else False,
            "top50_pairs_touched": touched, "top50_score_change": round(change, 3),
            "type_a": info.org_type.iat[i], "type_b": info.org_type.iat[j],
            "legislators_a": leg_list(a), "legislators_b": leg_list(b),
            "key_a": info.org_key.iat[i], "key_b": info.org_key.iat[j],
            "donor_id_a": ids[i], "donor_id_b": ids[j],
            "merge": decisions.get(frozenset((keys[i], keys[j])), ""),
        })

    out = (pd.DataFrame(rows)
           .sort_values(["top50_score_change", "top50_pairs_touched", "shared_legislators", "token_set_ratio"],
                        ascending=False)
           .reset_index(drop=True))
    out.insert(0, "rank", out.index + 1)
    path = CANDIDATES
    out.to_csv(path, index=False)
    print(f"{(out.top50_pairs_touched > 0).sum():,} of them touch the top {TOP_PAIRS} legislator pairs -> {path}\n")

    print("30 most important pairs (score change = total change to the top-50 pair scores if merged):")
    for r in out.head(30).itertuples():
        print(f"{r.rank:>3}. {r.name_a}  [{r.reach_a}]\n     {r.name_b}  [{r.reach_b}]")
        print(f"     shared {r.shared_legislators}, token_set {r.token_set_ratio:.0f}, ratio {r.ratio:.0f}"
              f"{', contained' if r.contained else ''}; touches {r.top50_pairs_touched} top pairs, "
              f"score change {r.top50_score_change:.2f}")
        small_side = r.legislators_a if r.reach_a <= r.reach_b else r.legislators_b
        print(f"     smaller one funds: {small_side}")


if __name__ == "__main__":
    main()
