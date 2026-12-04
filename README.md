# Olympia Money Map

A public website that shows who funds Washington State legislators and how shared donors connect them.
Visitors click their district on a map, see the district's three legislators and where their campaign
money came from, open each legislator's profile, and explore the donor network of the whole Legislature.

**Scope:** the Washington State Legislature as it served in 2025–26 (49 senators, 98 representatives).
It does not reflect the November 2026 election.

**Due:** site published and presentation delivered on **Wednesday, December 9, 2026**.

## Start here

| Document | What's in it |
| --- | --- |
| [`docs/PLAN.md`](docs/PLAN.md) | The full plan: roles, phases, every task with its owner and due date |
| [`docs/data_contract.md`](docs/data_contract.md) | The data files the pipeline produces and the pages read |
| [`docs/WORKFLOW.md`](docs/WORKFLOW.md) | How we use branches and pull requests, step by step |
| [`docs/decisions.md`](docs/decisions.md) | Every decision we've made, with its date |
| [`docs/map.md`](docs/map.md) | How the district map works and how to customize it |
| [Issues](../../issues) and [Projects board](../../projects) | Each task, assigned and tied to a milestone |

## How the project works

```
Public data ──> Python pipeline ──> JSON files in site/data/ ──> static website on GitHub Pages
(PDC, Legislature)   (pipeline/)                                    (site/)
```

The pipeline computes everything once. The website only reads the JSON files and draws them,
so it needs no server and is hosted for free on GitHub Pages.

We build a **walking skeleton** first: on day one the site exists end to end with bare pages
and a few real records. After that, each person improves their own area, and every merge
makes the live site better.

## Team

| Person | Role | Owns |
| --- | --- | --- |
| Liam Peterson | Data and network lead | Data pipeline, data contract, network analysis, network explorer page, personal network graph, deployment |
| Angel Aragon | Map lead | District boundaries, interactive map (home page), district profile page |
| Yousef Alharbi | Design lead | Site shell, design and styles, legislator profile page, About page, slide deck design |

## Repository layout

```
olympia-money-map/
├── README.md
├── requirements.txt          Python packages for the pipeline
├── .github/                  CODEOWNERS, templates, deploy workflow
├── docs/                     plan, data contract, workflow, decisions, design
├── pipeline/                 Python scripts, run in number order      → Liam Peterson
├── data/
│   ├── raw/                  downloads (never committed)
│   ├── interim/              cleaned tables with individual names (never committed)
│   └── reference/            small hand-made lookup tables (committed)
├── scripts/                  one-time helpers (create GitHub issues)
├── site/                     the published website
│   ├── index.html            map (home)                               → Angel Aragon
│   ├── district.html         district profile                         → Angel Aragon
│   ├── legislator.html       legislator profile                       → Yousef Alharbi
│   ├── network.html          network explorer                         → Liam Peterson
│   ├── about.html            about                                    → Yousef Alharbi
│   ├── css/                  shared styles                            → Yousef Alharbi
│   ├── js/                   one script per page + common.js
│   └── data/                 JSON from the pipeline                   → Liam Peterson
└── presentation/             slide deck link and exported images
```

## Preview the site on your computer

```
cd site
python -m http.server
```

Then open <http://localhost:8000>. Opening the HTML files directly won't load the data.

The site currently runs on clearly fake sample data from `pipeline/make_sample_data.py`.
The real pipeline replaces those files in `site/data/`.

## Run the pipeline (data lead only)

```
pip install -r requirements.txt
python pipeline/run_all.py
```

Teammates never need to run it: they use the files committed in `site/data/`.

## Privacy

Individual donors are private people. They appear on the site only as counts and totals, never by name.
Raw and interim data are never committed, and the pipeline's validation step checks that no individual's
name reaches `site/data/`.

## Data sources

- Washington Public Disclosure Commission, "Contributions to Candidates and Political Committees" (data.wa.gov)
- Washington State Legislative Web Services (wslwebservices.leg.wa.gov)
- Washington legislative district boundaries: WSDOT "Legislative Districts (2024)" (Remedial Map 3B)
- Basemaps, 3D terrain and address search: Esri (ArcGIS Maps SDK for JavaScript)

Built with help from Claude Code for coding and data cleaning. The team wrote all text and designed all visuals.
