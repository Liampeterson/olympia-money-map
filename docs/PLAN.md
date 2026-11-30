# Project plan

**Goal:** by Wednesday, December 9, 2026, the site is live on GitHub Pages with a working map, district profiles,
legislator profiles, network explorer and About page, and the team delivers a slide presentation with a live demo.

## Approach: walking skeleton

Instead of each person building in isolation and connecting everything at the end, we connect everything first:

1. **Day 1:** a bare site exists end to end (map → district → legislator → explorer), published on GitHub Pages,
   showing real data for a few legislators as plain text. At the same time, the real data is extracted, so the
   data format is based on what the data actually contains.
2. **Days 2–5:** each person improves their own area inside the working site and merges daily.
3. **Days 6–9:** freeze, polish, present.

Nobody waits on anyone: the pipeline depends on nothing, the shell site depends on nothing, and the map depends
only on the district boundary file.

## Roles

| Person | Role | Responsible for |
| --- | --- | --- |
| [YOUR NAME] | Data and network lead | Data pipeline (download, clean, match donors, compute everything), the data contract, network analysis, the network explorer page, the personal network graph used on legislator profiles, GitHub Pages deployment |
| [TEAMMATE A] | Map lead | District boundary file, the interactive map on the home page (hover, click-to-zoom), the district profile page including its donor pie chart |
| [TEAMMATE B] | Design lead | The shell site (all pages, navigation, shared helpers), Figma wireframes and style guide, shared CSS, the legislator profile page, the About page, the slide deck design |
| All | Shared | Reviewing pull requests in each other's areas, drafting slides for your own part, rehearsal, presenting |

## What must work on December 9

1. **Map (home):** Washington's 49 legislative districts; hover shows the district and its legislators; click zooms in and opens the district profile.
2. **District profile:** the district's senator and two representatives (linking to their profiles), total raised by all three, top organizational donors, pie chart of money by donor type.
3. **Legislator profile:** name, party, chamber, district; total raised in their most recent campaign; ranked top organizational donors; money by donor type; individual donors in aggregate; most connected legislators with cross-party ties flagged; personal network graph.
4. **Network explorer:** toggle between the legislator network and the donor–legislator network; color by party or community; size by a chosen measure with a plain explanation; filter by chamber; search; click to open a profile.
5. **About:** why we built this, the team, data sources and snapshot date, how the numbers work, privacy, limitations, Claude Code disclosure.
6. **Presentation:** slides plus a live demo, with a backup recording.

**Stretch (only after December 5):** donor profile pages, ZIP code search, a link to legislation (bill co-sponsorship), map shading.

## Timeline

### Phase 0: Walking skeleton (Tuesday, Dec 1)

| Owner | Task | Done when |
| --- | --- | --- |
| [YOUR NAME] | Repo setup: settings, branch protection, GitHub Pages, labels, milestones, issues | Everyone can clone, branch and open a pull request |
| [YOUR NAME] | Quick extraction: legislator roster, draft legislator-to-campaign crosswalk, raw contributions download | Raw data is on your machine and you've looked at the real columns |
| [YOUR NAME] | Rough JSON for 2–3 real legislators and their districts in `site/data/` | Files exist in the shape of the data contract |
| [YOUR NAME] | Data contract v1, written from those real files | Both teammates approve the pull request |
| [YOUR NAME] | **Done Nov 30:** shell site with all five pages, navigation, banner, `common.js` with `loadJSON()`, and sample data, live on GitHub Pages | Clicking through the live site goes map → district → legislator → explorer |
| [TEAMMATE B] | Take ownership of the shell: read `common.js` and `style.css`, plan how the design replaces the placeholder styles | Comfortable editing the shell |
| [TEAMMATE B] | Figma wireframes and style guide (colors including party colors, fonts, spacing) | Shared Figma link in `docs/design/` |
| [TEAMMATE A] | District boundaries: current boundaries, simplified, saved as `site/data/districts.geojson` | File loads quickly and has a `district` number on each shape |
| [TEAMMATE A] | Standalone map prototype: districts drawn, hover, click-to-zoom | Works on its own test page |

The shell uses clearly fake sample data (`pipeline/make_sample_data.py`) until the real pipeline replaces it.

### Phase 1: Build (Wednesday, Dec 2 – Saturday, Dec 5)

| Owner | Task | Due |
| --- | --- | --- |
| [YOUR NAME] | Finish the crosswalk: all 147 legislators matched to their campaigns, hand-checked | Dec 2 |
| [YOUR NAME] | Clean and match donors; set donor categories from the PDC contributor codes | Dec 3 |
| [YOUR NAME] | Data check: how many legislators each organization funds, how many fund both parties; choose the connection score and log it | Dec 3 |
| [YOUR NAME] | Profile JSON for all legislators and districts | Dec 4 |
| [YOUR NAME] | Network build: projection, centrality, communities, layout positions | Dec 4 |
| [YOUR NAME] | Network explorer page | Dec 5 |
| [YOUR NAME] | Personal network graph component for legislator profiles | Dec 5 |
| [YOUR NAME] | Validation step: schema, totals, privacy check | Dec 5 |
| [TEAMMATE A] | Map moved into `index.html`, using real `legislators.json` for hover | Dec 3 |
| [TEAMMATE A] | District profile page complete with real data and the pie chart | Dec 5 |
| [TEAMMATE B] | Design applied to the shell: `style.css`, header, footer, banner | Dec 3 |
| [TEAMMATE B] | Legislator profile page complete with real data | Dec 5 |
| [TEAMMATE B] | About page draft | Dec 5 |

**Check-in Thursday, Dec 3 (15 min):** data check results, connection score choice, anything blocked.
**Check-in Saturday, Dec 5 (15 min):** every core page works with real data? Decide what stretch work, if any, fits.

### Phase 2: Ship (Sunday, Dec 6 – Monday, Dec 7)

| Owner | Task | Due |
| --- | --- | --- |
| [YOUR NAME] | Hand-check 10 legislators against the PDC website | Dec 6 |
| [TEAMMATE A] | Phone and accessibility pass on the map and district pages | Dec 7 |
| [TEAMMATE B] | Phone and accessibility pass on the legislator and About pages and shared styles | Dec 7 |
| [TEAMMATE B] | Slide deck template and design | Dec 6 |
| All | Draft slides for your own part | Dec 7 |
| All | **Feature freeze:** final merge, live site checked end to end | Dec 7 |

### Phase 3: Present (Tuesday, Dec 8 – Wednesday, Dec 9)

| Owner | Task | Due |
| --- | --- | --- |
| All | Full rehearsal with the live demo; record a backup screen video | Dec 8 |
| All | Present | Dec 9 |

## Presentation outline

1. Why we built it (design lead)
2. The data: where it comes from and what's in it (data lead)
3. How the donor network works (data lead)
4. Live demo: map → district → legislator (map lead, design lead) → network explorer (data lead)
5. What we found
6. Privacy and limitations
7. How we worked as a team

## Hours (rough)

About 30 team hours: roughly 13 for the data lead, 9 for the map lead and 8 for the design lead.

## Still to decide

- Connection score: simple shared-donor count, distinctive shared donors, or overlap (Dec 3, after the data check)
- Donor categories for the pie chart (once the real PDC codes are visible)
- How aggressively to merge donor name variants
- Map shading: plain, or shaded by a measure
