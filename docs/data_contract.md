# Data contract

**Status:** draft v0. Version 1 is written on December 1 from the first real files the pipeline produces.
Both teammates approve the pull request that makes it v1.

The pipeline writes these files into `site/data/`. The pages read only these files.
**Changing a field after v1 needs a heads-up to whoever reads that file.**

## Files

| File | Read by | Contains |
| --- | --- | --- |
| `districts.geojson` | Map | The 49 district boundaries, each with a `district` number |
| `legislators.json` | Map, search, explorer | All 147 legislators: `id`, `name`, `party`, `chamber`, `district` |
| `districts/<n>.json` | District profile | The district's legislators, money totals, top donors, money by type |
| `legislators/<id>.json` | Legislator profile | Header, money summary, top donors, money by type, individual donors in aggregate, connected legislators, personal network |
| `network/legislators.json` | Network explorer | All 147 legislators with measures and positions; each legislator's 8 strongest shared-donor ties |
| `network/donors.json` | Network explorer | Organizations funding 10+ legislators with measures and positions; each organization's 5 strongest shared-legislator ties |

## Rules for every file

- Money is whole dollars. Party is `D`, `R` or `Other`. Chamber is `Senate` or `House`.
- Unknown values are `null`, never left out.
- Legislator ids are `leg-<number>`, from the Legislature's member id. Donor ids are `org-<number>`, assigned by the pipeline.
- **No field ever holds an individual donor's name, address or employer.** Individuals appear only as counts and totals.
- Every file includes `"snapshot": "2026 session (members as of Jan 12, 2026)"` and `"pulled"`, the date the data was downloaded.

## `legislators.json`

```json
{
  "snapshot": "2025–26 Legislature",
  "pulled": "2026-12-01",
  "legislators": [
    {"id": "leg-1002", "name": "[Name]", "party": "D", "chamber": "House", "district": 36}
  ]
}
```

## `districts/36.json`

```json
{
  "snapshot": "2025–26 Legislature",
  "pulled": "2026-12-01",
  "district": 36,
  "legislators": [
    {"id": "leg-1001", "name": "[Name]", "party": "D", "chamber": "Senate", "cycle": 2022},
    {"id": "leg-1002", "name": "[Name]", "party": "D", "chamber": "House", "cycle": 2024},
    {"id": "leg-1003", "name": "[Name]", "party": "D", "chamber": "House", "cycle": 2024}
  ],
  "total_raised": 1234567,
  "top_donors": [
    {"donor_id": "org-0042", "name": "Example Union", "type": "Labor", "amount": 7200, "funded": ["leg-1001", "leg-1002"]}
  ],
  "by_type": {"Business": 412000, "Labor": 198000, "Party/caucus": 150000, "PACs": 96000, "Individuals": 378567}
}
```

## `legislators/leg-1002.json`

```json
{
  "snapshot": "2025–26 Legislature",
  "pulled": "2026-12-01",
  "id": "leg-1002",
  "name": "[Name]",
  "party": "D",
  "chamber": "House",
  "district": 36,
  "cycle": 2024,
  "appointed": false,
  "total_raised": 412000,
  "self_funding": 0,
  "top_donors": [
    {"donor_id": "org-0042", "name": "Example Union", "type": "Labor", "amount": 2400}
  ],
  "by_type": {"Business": 140000, "Labor": 61000, "Party/caucus": 50000, "PACs": 31000, "Individuals": 130000},
  "individuals": {"count": 214, "total": 130000},
  "connected": [
    {"id": "leg-1077", "name": "[Name]", "party": "R", "score": 3.2, "shared_donors": 14, "cross_party": true}
  ],
  "personal_network": {
    "ties": [
      {"id": "leg-25525", "name": "Drew Stokesbary", "party": "R", "chamber": "House", "district": 31,
       "score": 9.3422, "shared_donors": 145, "top_donors": ["org-02458", "org-00964", "org-03049"]}
    ],
    "donors": [
      {"id": "org-02458", "label": "Washington Ambulatory Surgery Center Association Pac", "type": "PACs", "reach": 2}
    ]
  }
}
```

### `personal_network`

Written by `pipeline/build_network.py` (step 9). Read by the profile page's "Who shares <name>'s donors" section (`js/personal-network.js`).
Party and caucus committees are left out; only organizations appear.

| Field | Meaning |
| --- | --- |
| `ties` | Up to 8 colleagues, strongest first, by tie score on the **full** legislator network (not the drawn backbone). Ties in score are broken by name |
| `ties[].score` | Tie score (Newman weighting, see Network files), 4 decimals |
| `ties[].shared_donors` | Plain count of organizations that gave to both |
| `ties[].top_donors` | Up to 3 donor ids: the shared organizations that fund the **fewest** legislators (they add the most to the score). Ties broken by name |
| `donors` | Every donor named in `top_donors`, once each, sorted by `reach` (fewest first), then name |
| `donors[].reach` | Number of seated legislators the organization gave to |

Appointed members with no campaign get `{"ties": [], "donors": []}`.

## Network files

Written by `pipeline/build_network.py` (run after `build_site_data.py`). Both are built from the same
records: each organization's net contributions to each seated legislator (only totals above $0).
Individual donors and party or caucus committees are never included.

**Tie score (both files).** Newman's collaboration weighting. In the legislator network, every
organization that funds both legislators adds `1 / (n − 1)` to their tie, where `n` is the number of
legislators that organization funds. In the donor network, every legislator that both organizations
fund adds `1 / (m − 1)`, where `m` is the number of drawn organizations funding that legislator.
A niche donor shared by two legislators adds 1.0; a donor funding 100 legislators adds about 0.01 to each pair.

**Edges are a backbone.** The full networks are nearly complete (about 96% of legislator pairs share a donor),
so the files keep only each node's strongest ties: a tie is kept if it is among the top 8 (legislators)
or top 5 (organizations) for either end. `total_ties` is the size of the full network before this step.
Measures (`weighted_degree`, `betweenness`) are computed on the **full** network, not the backbone.

**Positions.** `x` and `y` run from 0 to 1 (ForceAtlas2 on the backbone, seed 42). Pages scale them; no layout runs in the browser.

### `network/legislators.json`

```json
{
  "snapshot": "2026 session (members as of Jan 12, 2026)",
  "pulled": "2026-12-06",
  "total_ties": 10269,
  "nodes": [
    {"id": "leg-30267", "name": "Davina Duerr", "party": "D", "chamber": "House", "district": 1,
     "appointed": false, "weighted_degree": 46.0, "betweenness": 0.0, "x": 0.9408, "y": 0.4039}
  ],
  "edges": [
    {"source": "leg-1062", "target": "leg-30374", "score": 3.5278, "shared_donors": 26}
  ]
}
```

| Field | Meaning |
| --- | --- |
| `nodes` | All 147 seated legislators, including appointed members with no campaign (they have no edges) |
| `appointed` | `true` for members appointed with no campaign for their seat; their measures are 0 |
| `weighted_degree` | Sum of the legislator's tie scores. Equals the number of organizations that gave to this legislator and to at least one colleague |
| `betweenness` | Normalized betweenness (0–1) on the full network, with distance = 1 / score. 0 when the legislator is never on a shortest route |
| `edges[].score` | Tie score (see above), 4 decimals |
| `edges[].shared_donors` | Plain count of organizations funding both legislators |
| `total_ties` | Number of legislator pairs sharing at least one organization (full network) |

### `network/donors.json`

```json
{
  "snapshot": "2026 session (members as of Jan 12, 2026)",
  "pulled": "2026-12-06",
  "baseline_dem_share": 0.6054,
  "min_reach": 10,
  "total_ties": 60442,
  "nodes": [
    {"id": "org-00031", "label": "Abc Pac Wa", "type": "PACs", "reach": 11, "betweenness": 0.0,
     "dem_share": 0.0, "x": 0.2264, "y": 0.3782}
  ],
  "edges": [
    {"source": "org-00009", "target": "org-00731", "score": 0.2916, "shared_legislators": 14}
  ]
}
```

| Field | Meaning |
| --- | --- |
| `nodes` | Organizations that gave to at least `min_reach` seated legislators |
| `label` | Organization display name (after the pipeline merges spelling variants). Never a person |
| `type` | `PACs`, `Business`, `Labor` or `Other` |
| `reach` | Number of seated legislators the organization gave to |
| `dem_share` | Share of those legislators who are Democrats (0–1) |
| `betweenness` | Normalized betweenness (0–1) on the full donor network, with distance = 1 / score |
| `edges[].score` | Tie score (see above), 4 decimals |
| `edges[].shared_legislators` | Plain count of legislators both organizations fund |
| `baseline_dem_share` | Share of all seated legislators who are Democrats. A donor matching it has no partisan lean |
| `min_reach` | The reach cutoff for this file (10) |
| `total_ties` | Number of organization pairs sharing at least one legislator (full network) |

## Notes

- `score` holds the connection measure once it's chosen (December 3). Until then it is the simple shared-donor count.
- Donor `type` values are placeholders until the categories are set from the real PDC codes.
- `cycle` is the election year of the campaign the money comes from: 2024, or 2022 for senators elected that year.
