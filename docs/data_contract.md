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
| `network/legislators.json` | Network explorer | Legislator nodes with measures and positions; shared-donor edges |
| `network/bipartite.json` | Network explorer | Donor and legislator nodes with positions; contribution edges (organizations funding 3 or more legislators) |

## Rules for every file

- Money is whole dollars. Party is `D`, `R` or `Other`. Chamber is `Senate` or `House`.
- Unknown values are `null`, never left out.
- Legislator ids are `leg-<number>`, from the Legislature's member id. Donor ids are `org-<number>`, assigned by the pipeline.
- **No field ever holds an individual donor's name, address or employer.** Individuals appear only as counts and totals.
- Every file includes `"snapshot": "2025–26 Legislature"` and `"pulled"`, the date the data was downloaded.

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
    "nodes": [
      {"id": "leg-1002", "label": "[Name]", "kind": "legislator", "party": "D"},
      {"id": "org-0042", "label": "Example Union", "kind": "donor", "type": "Labor"}
    ],
    "edges": [
      {"source": "org-0042", "target": "leg-1002", "amount": 2400}
    ]
  }
}
```

## `network/legislators.json`

```json
{
  "snapshot": "2025–26 Legislature",
  "pulled": "2026-12-01",
  "nodes": [
    {"id": "leg-1002", "name": "[Name]", "party": "D", "chamber": "House", "district": 36,
     "degree": 41, "betweenness": 0.012, "eigenvector": 0.08, "community": 2, "x": 120.5, "y": -48.2}
  ],
  "edges": [
    {"source": "leg-1002", "target": "leg-1077", "score": 3.2, "shared_donors": 14}
  ]
}
```

## `network/bipartite.json`

```json
{
  "snapshot": "2025–26 Legislature",
  "pulled": "2026-12-01",
  "nodes": [
    {"id": "org-0042", "label": "Example Union", "kind": "donor", "type": "Labor", "x": 10.0, "y": 22.4},
    {"id": "leg-1002", "label": "[Name]", "kind": "legislator", "party": "D", "x": 120.5, "y": -48.2}
  ],
  "edges": [
    {"source": "org-0042", "target": "leg-1002", "amount": 2400}
  ]
}
```

## Notes

- `score` holds the connection measure once it's chosen (December 3). Until then it is the simple shared-donor count.
- Donor `type` values are placeholders until the categories are set from the real PDC codes.
- `cycle` is the election year of the campaign the money comes from: 2024, or 2022 for senators elected that year.
