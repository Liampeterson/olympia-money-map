"""Build the website's data files from the PDC CSVs in data/raw/.

Run from the repo root:
    python pipeline/build_site_data.py

Reads (never committed):
    data/raw/*Campaign_Finance_Summary*.csv                       one row per campaign, with election results
    data/raw/Contributions_to_Candidates_and_Political_Committees*.csv   one row per contribution

Writes (committed, safe to publish):
    site/data/legislators.json
    site/data/districts/<n>.json
    site/data/legislators/<id>.json
    data/reference/roster.csv           the legislator list this run used, for hand-checking

Rules (see docs/decisions.md):
    - Roster: the members seated on Jan 12, 2026, listed by hand in
      data/reference/roster_2026_session.csv. Each member's money is the campaign that won the
      seat they held that day (filer_id + election_year in that file). Appointed members with no
      such campaign have a blank filer_id and get no contributions. Party and name fixes go in
      data/reference/roster_overrides.csv.
    - "Raised" = all contributions to the campaign, with refunds (negative amounts) subtracted.
    - Individual donors are only counted and totaled. Their names never leave this script.
"""

import json
import re
from datetime import date
from pathlib import Path

import pandas as pd

RAW = Path("data/raw")
REF = Path("data/reference")
PRIVATE = Path("data/private")  # never committed
OUT = Path("site/data")

SNAPSHOT = "2026 session (members as of Jan 12, 2026)"
PULLED = "2026-12-06"  # date in the PDC file names
ROSTER_FILE = REF / "roster_2026_session.csv"

LEG_OFFICES = ["STATE SENATOR", "STATE REPRESENTATIVE"]

# PDC "code" column -> the donor types shown on the site
TYPE_MAP = {
    "Individual": "Individuals",
    "Business": "Business",
    "Political Action Committee": "PACs",
    "Union": "Labor",
    "Party": "Party/caucus",
    "Caucus": "Party/caucus",
    "Self": "Candidate's own money",
    "Other": "Other",
    "Low-cost Fundraiser": "Other",
}
TYPE_ORDER = ["Individuals", "Business", "PACs", "Labor", "Party/caucus", "Other", "Candidate's own money"]
TOP_N = 10


# ---------------------------------------------------------------- helpers

def find_one(pattern):
    matches = sorted(RAW.glob(pattern))
    if not matches:
        raise SystemExit(f"Couldn't find {pattern} in {RAW}/. Put the PDC CSV there and run again.")
    return matches[-1]


def tidy_case(text):
    """Title-case a name only if it's written in all capitals."""
    return text.title() if text.isupper() else text


def display_name(filer_name):
    """'Andrew R Stokesbary (Drew Stokesbary)' -> 'Drew Stokesbary'."""
    filer_name = str(filer_name).strip()
    match = re.match(r"^(.*?)\s*\(([^)]*)\)\s*$", filer_name)
    if not match:
        return tidy_case(filer_name)
    outside, inside = match.group(1).strip(), match.group(2).strip()
    if inside and not inside.isupper():
        return inside
    if outside and not outside.isupper():
        return outside
    return tidy_case(inside or outside)


SUFFIXES = r"\b(INC|INCORPORATED|LLC|L L C|LLP|CORP|CORPORATION|CO|COS|COMPANY|COMPANIES|LTD|PC|PLLC)\b"

# Entries in the data that aren't a real donor; their money still counts in totals
NOT_A_DONOR = {"MISCELLANEOUS RECEIPTS", "ANONYMOUS", "SMALL CONTRIBUTIONS", "UNITEMIZED"}


def org_key(name):
    """Normalize an organization's name so spelling variants match.
    'Regence Blue Shield' and 'Regence BlueShield' -> 'REGENCEBLUESHIELD'."""
    key = str(name).upper().replace("&", " AND ")
    key = re.sub(r"[^A-Z0-9 ]", " ", key)
    key = re.sub(SUFFIXES, " ", key)
    key = re.sub(r"\bTHE\b", " ", key)
    return re.sub(r"\s+", "", key)


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {"snapshot": SNAPSHOT, "pulled": PULLED, **data}
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def whole(x):
    return int(round(float(x)))


# ---------------------------------------------------------------- 1. roster

def build_roster(summary, contrib):
    if not ROSTER_FILE.exists():
        raise SystemExit(f"Couldn't find {ROSTER_FILE}. It lists the members seated on Jan 12, 2026.")
    # dtype=str keeps filer_ids exactly as PDC writes them (some have inner spaces)
    roster = pd.read_csv(ROSTER_FILE, dtype=str, keep_default_na=False)
    if (roster.id.str.strip() == "").any():
        raise SystemExit(f"{ROSTER_FILE} has members with no id: "
                         + ", ".join(roster.loc[roster.id.str.strip() == "", "name"]))
    roster["district"] = roster.district.astype(int)
    roster["position"] = pd.to_numeric(roster.position, errors="coerce").astype("Int64")
    roster["filer_id"] = roster.filer_id.replace("", pd.NA)
    roster["election_year"] = pd.to_numeric(roster.election_year, errors="coerce").astype("Int64")
    roster["appointed"] = roster.filer_id.isna() | roster.how_seated.str.lower().eq("appointed")
    roster["cycle"] = roster.election_year  # blank for appointed members

    # Party: from the roster file, else from that campaign's contribution rows,
    # else the same person's party from any campaign in the summary file
    to_letter = lambda p: {"DEMOCRATIC": "D", "REPUBLICAN": "R", "D": "D", "R": "R"}.get(str(p).upper())
    roster["party"] = roster.party.map(to_letter)
    contrib_party = (contrib.dropna(subset=["party"])
                     .groupby(["filer_id", "election_year"]).party.agg(lambda s: s.mode().iat[0]))
    missing = roster.party.isna() & roster.filer_id.notna()
    roster.loc[missing, "party"] = [
        to_letter(contrib_party.get((f, y))) for f, y in zip(roster.loc[missing, "filer_id"], roster.loc[missing, "election_year"])
    ]
    person_party = (summary.dropna(subset=["party"]).groupby("person_id").party
                    .agg(lambda s: s.mode().iat[0]))
    missing = roster.party.isna()
    person_ids = pd.to_numeric(roster.id.str.removeprefix("leg-"), errors="coerce")
    roster.loc[missing, "party"] = person_ids[missing].map(person_party).map(to_letter)
    roster["party"] = roster.party.fillna("Other")

    # Hand fixes for appointments, resignations and name spellings
    overrides = REF / "roster_overrides.csv"
    if overrides.exists():
        fixes = pd.read_csv(overrides, dtype=str).fillna("")
        for _, fix in fixes.iterrows():
            rows = roster.id == fix["id"]
            if fix.get("action") == "remove":
                roster = roster[~rows]
                continue
            for col in ("name", "party"):
                if fix.get(col):
                    roster.loc[rows, col] = fix[col]
            if fix.get("appointed", "").lower() == "true":
                roster.loc[rows, "appointed"] = True

    cols = ["id", "name", "party", "chamber", "district", "position", "cycle", "appointed", "filer_id", "election_year",
            "how_seated", "note"]
    roster = roster[cols].sort_values(["district", "chamber", "position"], ascending=[True, False, True]).reset_index(drop=True)

    problems = []
    if len(roster) != 147:
        problems.append(f"Roster has {len(roster)} legislators, expected 147.")
    seats = roster.groupby(["district", "chamber"]).size()
    for (district, chamber), n in seats.items():
        expected = 1 if chamber == "Senate" else 2
        if n != expected:
            problems.append(f"District {district} {chamber} has {n} legislators, expected {expected}.")
    if (roster.party == "Other").any():
        problems.append("Party unknown for: " + ", ".join(roster.loc[roster.party == "Other", "name"]))
    return roster, problems


# ---------------------------------------------------------------- 2. contributions

def prepare_contributions(contrib, roster):
    # Members with no campaign (appointed) get no rows. Drop them first: a blank key would
    # otherwise match contribution rows whose filer_id is blank too.
    keys = roster.loc[roster.filer_id.notna(), ["id", "filer_id", "election_year"]].astype({"election_year": int})
    c = contrib.merge(keys, on=["filer_id", "election_year"], how="inner")
    c["donor_type"] = c.code.map(TYPE_MAP).fillna("Other")
    c["is_org"] = c.contributor_category.eq("Organization") & ~c.donor_type.isin(["Individuals", "Candidate's own money"])
    c["is_person"] = c.donor_type.eq("Individuals")

    # Names to never publish as donors: listed by hand in data/private/hidden_donor_names.csv
    # (column: name), for example a person a campaign reported as an organization
    hidden = set(NOT_A_DONOR)
    hidden_file = PRIVATE / "hidden_donor_names.csv"
    if hidden_file.exists():
        hidden |= set(pd.read_csv(hidden_file, dtype=str).name.dropna().str.upper().str.strip())
    c.loc[c.contributor_name.str.upper().str.strip().isin(hidden), "is_org"] = False

    orgs = c[c.is_org].copy()
    orgs["org_key"] = orgs.contributor_name.map(org_key)

    # Manual merges: data/reference/donor_merges.csv with columns variant_key,canonical_key
    merges = REF / "donor_merges.csv"
    if merges.exists():
        m = pd.read_csv(merges, dtype=str).dropna()
        orgs["org_key"] = orgs.org_key.replace(dict(zip(m.variant_key, m.canonical_key)))

    # One display name and one stable id per organization
    names = (orgs.groupby(["org_key", "contributor_name"]).size().reset_index(name="n")
             .sort_values(["org_key", "n"], ascending=[True, False]).drop_duplicates("org_key"))
    names = names.reset_index(drop=True)
    names["donor_id"] = ["org-" + str(i + 1).zfill(5) for i in range(len(names))]
    names["org_name"] = names.contributor_name.map(tidy_case)
    # Hand-picked display names: data/reference/donor_display_names.csv with columns org_key,display_name
    display = REF / "donor_display_names.csv"
    if display.exists():
        d = pd.read_csv(display, dtype=str).dropna()
        fixed = names.org_key.map(dict(zip(d.org_key, d.display_name)))
        names["org_name"] = fixed.fillna(names.org_name)
    orgs = orgs.merge(names[["org_key", "donor_id", "org_name"]], on="org_key")
    # An organization's type is its most common code
    org_type = orgs.groupby("donor_id").donor_type.agg(lambda s: s.mode().iat[0]).rename("org_type")
    orgs = orgs.join(org_type, on="donor_id")
    return c, orgs


# ---------------------------------------------------------------- 3. profiles

def by_type(rows):
    sums = rows.groupby("donor_type").amount.sum()
    return {t: whole(sums.get(t, 0)) for t in TYPE_ORDER if t in sums.index or t != "Candidate's own money"}


def top_orgs(org_rows, n=TOP_N):
    net = (org_rows.groupby(["donor_id", "org_name", "org_type"]).amount.sum()
           .reset_index().query("amount > 0").sort_values("amount", ascending=False).head(n))
    return net


def cycle_of(member):
    """Election year of the member's seat-winning campaign; None for appointed members."""
    return None if pd.isna(member.cycle) else int(member.cycle)


def build_profiles(roster, c, orgs):
    # Shared organizations between legislators (party and caucus committees left out)
    funding = (orgs[orgs.org_type != "Party/caucus"].groupby(["donor_id", "id"]).amount.sum()
               .reset_index().query("amount > 0"))
    donors_of = funding.groupby("id").donor_id.apply(set).to_dict()
    info = roster.set_index("id")

    for _, leg in roster.iterrows():
        rows = c[c.id == leg.id]
        people = rows[rows.is_person]
        person_key = people.contributor_name.str.upper().str.strip() + "|" + people.contributor_zip.astype(str)
        top = top_orgs(orgs[orgs.id == leg.id])

        mine = donors_of.get(leg.id, set())
        connected = []
        for other_id, theirs in donors_of.items():
            if other_id == leg.id:
                continue
            shared = len(mine & theirs)
            if shared:
                other = info.loc[other_id]
                connected.append({"id": other_id, "name": other["name"], "party": other.party,
                                  "score": shared, "shared_donors": shared, "cross_party": other.party != leg.party})
        connected = sorted(connected, key=lambda x: (-x["score"], x["name"]))[:TOP_N]

        extra = {"note": leg.note} if leg.appointed else {}
        write_json(OUT / "legislators" / f"{leg.id}.json", {
            "id": leg.id, "name": leg["name"], "party": leg.party, "chamber": leg.chamber,
            "district": int(leg.district), "cycle": cycle_of(leg), "appointed": bool(leg.appointed), **extra,
            "total_raised": whole(rows.amount.sum()),
            "self_funding": whole(rows.loc[rows.donor_type == "Candidate's own money", "amount"].sum()),
            "top_donors": [{"donor_id": r.donor_id, "name": r.org_name, "type": r.org_type, "amount": whole(r.amount)}
                           for r in top.itertuples()],
            "by_type": by_type(rows),
            "individuals": {"count": int(person_key[people.amount > 0].nunique()), "total": whole(people.amount.sum())},
            "connected": connected,
            "personal_network": {"ties": [], "donors": []},  # filled in by build_network.py
        })

    for district, members in roster.groupby("district"):
        ids = list(members.id)
        rows = c[c.id.isin(ids)]
        org_rows = orgs[orgs.id.isin(ids)]
        top = top_orgs(org_rows)
        funded = (org_rows[org_rows.amount > 0].groupby("donor_id").id
                  .agg(lambda s: sorted(set(s))).to_dict())
        write_json(OUT / "districts" / f"{int(district)}.json", {
            "district": int(district),
            "legislators": [{"id": m.id, "name": m["name"], "party": m.party, "chamber": m.chamber, "cycle": cycle_of(m)}
                            for _, m in members.iterrows()],
            "total_raised": whole(rows.amount.sum()),
            "top_donors": [{"donor_id": r.donor_id, "name": r.org_name, "type": r.org_type, "amount": whole(r.amount),
                            "funded": funded.get(r.donor_id, [])} for r in top.itertuples()],
            "by_type": by_type(rows),
        })

    write_json(OUT / "legislators.json", {
        "legislators": [{"id": r.id, "name": r["name"], "party": r.party, "chamber": r.chamber, "district": int(r.district)}
                        for _, r in roster.iterrows()],
    })


# ---------------------------------------------------------------- 4. privacy check

ORG_WORDS = re.compile(
    r"\b(PAC|FUND|COMMITTEE|CAUCUS|PARTY|ASSOCIATION|ASSN|ASSOC|COUNCIL|UNION|LOCAL|TRIBE|TRIBAL|NATION|INDIANS|"
    r"COMPANY|CORP|CORPORATION|INC|LLC|LLP|GROUP|BANK|CREDIT|INSURANCE|HOSPITAL|HEALTH|SERVICES|PARTNERS|"
    r"FEDERATION|CLUB|COALITION|ALLIANCE|FOUNDATION|INSTITUTE|SOCIETY|LEAGUE|CHAMBER|DEMOCRATS|REPUBLICANS|"
    r"WASHINGTON|WA|STATE|COUNTY|CITY|AMERICA|AMERICAN|NATIONAL|INTERNATIONAL|ENERGY|FARM|FARMS|DENTAL|"
    r"PROPERTIES|HOLDINGS|ENTERPRISES|CONSTRUCTION|SYSTEMS|TECHNOLOGIES|INDUSTRIES|NETWORK|CENTER|POWER|"
    r"FRIENDS|PEOPLE|VOTERS|CITIZENS|WORKERS|EMPLOYEES|TEACHERS|NURSES|FIREFIGHTERS|BUILDERS|REALTORS|DEALERS)\b"
)


def looks_like_person(name):
    """Two or three plain words and nothing that sounds like an organization."""
    words = re.sub(r"[^A-Za-z ]", " ", name).split()
    return 2 <= len(words) <= 3 and not ORG_WORDS.search(name.upper())


def privacy_check(contrib, roster):
    """Fail if a name that was only ever reported as an individual appears in site/data/.
    (Some campaigns report organizations as individuals, so names also reported as
    organizations are allowed. Legislators' own names are allowed too.)
    Also lists published donor names that look like a person, for a hand check."""
    names = contrib.dropna(subset=["contributor_name"]).assign(n=lambda d: d.contributor_name.str.upper().str.strip())
    as_person = set(names.loc[names.contributor_category.eq("Individual"), "n"])
    as_org = set(names.loc[names.contributor_category.eq("Organization"), "n"])
    people_only = {p for p in as_person - as_org if len(p) > 5} - set(roster.name.str.upper())

    hits, review = [], set()
    for path in OUT.rglob("*.json"):
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            continue
        # Donor names published anywhere: top-donor lists, organization nodes (id "org-...") in the
        # network files, and the donors in each legislator's personal network
        published = [d["name"] for d in data.get("top_donors", [])]
        for nodes in (data.get("nodes", []), data.get("personal_network", {}).get("donors", [])):
            published += [n["label"] for n in nodes if str(n.get("id", "")).startswith("org-")]
        for name in published:
            if name.upper() in people_only:
                hits.append(f"{path}: {name}")
            elif looks_like_person(name):
                review.add(name)
    pd.DataFrame({"name": sorted(review)}).to_csv(REF / "donor_names_to_review.csv", index=False)
    return hits, sorted(review)


# ---------------------------------------------------------------- main

def load_raw():
    """Read the two PDC files: the campaign summary and the legislative contribution rows.
    Shared with build_network.py so both scripts read the raw data the same way."""
    summary_path = find_one("*Campaign_Finance_Summary*.csv")
    contrib_path = find_one("Contributions_to_Candidates*.csv")
    print(f"Reading {summary_path.name}")
    summary = pd.read_csv(summary_path, low_memory=False)
    print(f"Reading {contrib_path.name} (this takes a minute)")
    contrib = pd.read_csv(contrib_path, low_memory=False,
                          usecols=["filer_id", "election_year", "office", "party", "amount", "code",
                                   "contributor_category", "contributor_name", "contributor_zip"])
    contrib = contrib[contrib.office.isin(LEG_OFFICES)]
    return summary, contrib


def main():
    summary, contrib = load_raw()

    roster, problems = build_roster(summary, contrib)
    REF.mkdir(parents=True, exist_ok=True)
    roster.to_csv(REF / "roster.csv", index=False)
    print(f"Roster: {len(roster)} legislators ({(roster.chamber == 'Senate').sum()} senators, "
          f"{(roster.chamber == 'House').sum()} representatives) -> data/reference/roster.csv")

    c, orgs = prepare_contributions(contrib, roster)
    print(f"Contributions matched to the roster: {len(c):,} ({orgs.donor_id.nunique():,} organizations)")

    # Remove old sample files before writing the real ones
    for old in list(OUT.glob("legislators/*.json")) + list(OUT.glob("districts/*.json")):
        old.unlink()
    build_profiles(roster, c, orgs)
    print(f"Wrote {len(list(OUT.glob('legislators/*.json')))} legislator files and "
          f"{len(list(OUT.glob('districts/*.json')))} district files to {OUT}/")

    hits, review = privacy_check(contrib, roster)
    if hits:
        print("\nPRIVACY CHECK FAILED. These names were only ever reported as individuals. Don't commit until fixed:")
        print("\n".join(hits[:50]))
        raise SystemExit(1)
    print("Privacy check passed: no names that were only reported as individuals in site/data/.")
    if review:
        print(f"{len(review)} published donor names look like a person's name. Check them by hand: "
              "data/reference/donor_names_to_review.csv")

    if problems:
        print("\nCheck these by hand (fix in data/reference/roster_overrides.csv):")
        for p in problems:
            print(" -", p)


if __name__ == "__main__":
    main()
