# Design decisions

An ongoing record of how Olympia Money Map was designed and why. Each entry says what we chose,
why, what else we considered, and where it lives in the code, so anyone on the team (or a grader,
or us in a month) can see the reasoning, not just the result.

`docs/decisions.md` stays the one-line-per-decision index; this file is the longer story behind
those lines. Add to both when you make a choice that affects how the site looks, works or reads.

**Adding an entry:** copy the template to the bottom of the right section and fill it in.

```
### Short name of the decision
*YYYY-MM-DD · who decided · status: decided | trying | open*

**Decision:** one or two sentences.
**Why:** the reason, in terms of the people using the site.
**Considered:** the alternatives and why they lost.
**Where:** files, settings or pages.
```

Owners below follow `docs/PLAN.md`: Liam Peterson (data and network lead), Angel Aragon (map lead),
Yousef Alharbi (design lead).

---

## 1. The project as a whole

### Scope: the Legislature as it served in 2025–26
*2026-11-30 · team · decided*

**Decision:** cover the 49 senators and 98 representatives seated for the 2026 session, with donors from
each member's campaign for that seat (2024, or 2022 for senators elected that year). The November 2026
election is not included.
**Why:** one fixed, complete snapshot is something we can check by hand. A banner on every page says
which Legislature the site shows, so nobody mistakes it for live results.
**Where:** `SNAPSHOT_NOTE` in `site/js/common.js`; `docs/decisions.md`.

### A static site, no server
*2026-11-30 · team · decided*

**Decision:** a Python pipeline writes JSON into `site/data/`; the site is plain HTML, CSS and
JavaScript on GitHub Pages. No server, database or framework.
**Why:** free hosting, nothing to keep running, and every number on the site is a file anyone can open.
**Considered:** a framework (React or similar) was more setup than a three-person, ten-day project needs.
**Where:** `pipeline/`, `site/`, `.github/workflows/`.

### Walking skeleton first
*2026-11-30 · team · decided*

**Decision:** on day one, a bare site that clicks all the way through (map → district → legislator →
network) went live with sample data; each person then improved their own area inside it.
**Why:** nobody waits on anyone, and problems joining the parts show up on day one instead of the last day.
**Where:** `docs/PLAN.md`.

### Privacy: individuals are counted, never named
*2026-11-30 · team · decided*

**Decision:** individual donors appear only as counts and totals. Organizations, PACs and committees
appear by name.
**Why:** the site is about organized money; naming private people who gave $50 adds nothing and could
harm them. The pipeline's validation step fails if an individual's name reaches `site/data/`.
**Where:** `docs/data_contract.md`, `pipeline/README.md` (step 7), and every page that lists donors.

### How we work in git
*2026-11-30 · team · decided*

**Decision:** nobody commits to `main`; every change goes through a branch and a pull request one
teammate approves. Each person owns their files (`.github/CODEOWNERS`).
**Why:** merging to `main` republishes the live site, so `main` must always work.
**Where:** `docs/WORKFLOW.md`.

---

## 2. Data (Liam)

### Where the money comes from
*2026-11-30 · Liam · decided*

**Decision:** campaign contributions from the Washington Public Disclosure Commission (data.wa.gov),
matched to the Legislature's roster through a hand-checked legislator-to-campaign crosswalk.
"Raised" is everything a campaign received, net of refunds; a candidate's own money is its own category.
**Where:** `pipeline/`, `data/reference/legislator_campaigns.csv`.

### District money is the sum of its three legislators
*2026-11-30 · Liam · decided*

**Decision:** a district's total is what its senator and two representatives raised.
**Why:** voters elect all three, and the district page shows them together.
**Where:** `site/data/districts/<n>.json`.

### Shared donors as the connection between legislators
*2026-12-04 · Liam · decided*

**Decision:** two legislators are connected by the donors they share. Each legislator's file lists the
legislators they share the most donors with, and flags ties across parties.
**Where:** `connected` in `site/data/legislators/<id>.json`; the network explorer.

### The roster: members as of January 12, 2026
*2026-12-06 · Liam · decided*

**Decision:** the site shows the members seated for the 2026 session (as of January 12, 2026), with
donations from PDC data for 2022–2025. Each member's money comes from their campaign for the seat: 2024
for most, 2022 for some senators, 2025 for nine members who won special elections.
**Why:** the earlier roster still listed members who had left, such as Emily Randall in District 26.
**Edge case:** an appointed member who hasn't run for the seat yet (Zach Hall, District 5) has no campaign
year, $0 raised and no donor ties. The pages show "none" for his money, and the map's "Donor ties" button
explains that instead of drawing an empty map.
**Where:** `data/reference/roster_2026_session.csv`, `pipeline/build_site_data.py`, `site/data/`.

### Donor networks: weighted ties and merged donor names
*2026-12-06 · Liam · decided*

**Decision:** the legislator network weights each shared donor (Newman weighting), so a donor who gives to
nearly everyone counts for less than one who gives to a few. A second network links donors to each other.
Spelling variants of the same donor ("WA Realtors PAC" and "Washington Realtors PAC") are merged after three
rounds of review, so one donor isn't counted as two.
**Why:** without the merge, shared-donor counts were too low; without the weighting, giant donors made
everyone look connected.
**Where:** `pipeline/build_network.py`, `scripts/find_donor_variants.py`, `data/reference/donor_merges.csv`,
`site/data/network/legislators.json` and `donors.json`. The legislator files kept their format, so the map's
"Donor ties" lines needed no change.

---

## 3. Look and feel (Yousef)

### A "public map" design
*2026-12-04 · Yousef · decided*

**Decision:** Washington civic vernacular: highway-sign lettering (Barlow Condensed) for district numbers
and headlines, Barlow for text, topographic-map paper (`--paper`) and evergreen (`--evergreen`) for
everything else. Party colors are fixed: blue `#2b5da8`, red `#b8392e`.
**Why:** the site should feel like a public, nonpartisan Washington resource, not a campaign ad.
**Where:** the color and font tokens at the top of `site/css/style.css`. Every other stylesheet uses them.

### Shared header, banner and footer
*2026-12-04 · Yousef · decided*

**Decision:** every page gets the same header (logo and navigation), the data-snapshot banner and the
footer from one function, `renderChrome()`.
**Why:** one place to change them, and every page stays consistent.
**Where:** `site/js/common.js`; styles in `site/css/style.css`.

### The homepage
*2026-12-04 · Yousef · trying (copy still to write)*

**Decision:** a hero with an "Explore data" button, three headline numbers (49 districts, 147 seats,
one Legislature), the map in a "Find your district" section, and an "Our purpose" section.
**Where:** `site/index.html`. The hero and cards are waiting on their styles.

### Homepage text
*2026-12-06 · Angel · proposed, for Yousef and Liam to review*

**Decision:** real text in place of the placeholders.
- Hero: "Follow the money in Olympia", a sentence on what visitors can see, and a "Find your district" button.
- The third headline number is "$29.9M raised by their campaigns" (the sum of the 49 district totals)
  instead of "1 state legislature", which told visitors nothing.
- "Our purpose": "Campaign money is public. It should also be easy to read." It says where the data comes
  from (the PDC's 2022–2025 records), what the map lets you do, and the ground rules: organizations
  named, individuals only counted, no endorsements, and a donation is not proof of influence.
- The page description for search engines and link previews says the same in one sentence.

**Why:** every claim is something the site shows; nothing promises more than the data holds.
**Where:** `site/index.html`.

### Legislator profile redesign
*2026-12-06 · Yousef · trying*

**Decision:** stat cards for the headline numbers and a funding donut with its own legend.
**Where:** `site/js/legislator.js`, `site/css/style.css`.

### The About page
*2026-12-06 · Yousef · trying*

**Decision:** an editorial layout of six numbered panels (what the site is, data sources, how it works,
privacy, scope, team), ending in a call to action that links to the map and the network explorer.
**Where:** `site/about.html`; styles under `.about-*` and `.editorial-*` in `site/css/style.css`.

---

## 4. Map and district profile (Angel)

### District boundaries: the 2024 court-ordered map
*2026-12-04 · Angel · decided*

**Decision:** WSDOT "Legislative Districts (2024)", the court-ordered Remedial Map 3B, the map used to
elect the Legislature the site covers. Simplified with shared borders simplified together, so neighbouring
districts never show gaps (213 KB for all 49).
**Considered:** the 2022 Redistricting Commission map, which the court replaced in 2024 (Soto Palmer v.
Hobbs), so it no longer matches the districts these legislators were elected in.
**Where:** `scripts/make_districts_geojson.py` → `site/data/districts.geojson`.

### Districts, not counties
*2026-12-04 · Angel · decided*

**Decision:** the map's shapes are the 49 legislative districts.
**Why:** each district elects exactly the three legislators the site is about. Counties split districts
and districts split counties, so a county map can't say "these are your legislators".

### ArcGIS instead of Leaflet
*2026-12-04 · Angel · decided*

**Decision:** the ArcGIS Maps SDK for JavaScript (4.34) replaces Leaflet for the home map and the
district page's locator map.
**Why:** a 3D view (now spikes, see "2D first, 3D as spikes"), terrain, a camera that flies between districts,
address search, and lines that arc over the map: all built in. It uses only Esri services that need no
API key, so there is no secret in our public repo.
**Considered:** Leaflet (the original plan): lighter, but flat only, and the 3D, flights and search would
each need another library.
**Where:** `site/js/map.js`; every visual setting in `site/js/map-config.js`; guide in `docs/map.md`.

### One settings file for the map
*2026-12-04 · Angel · decided*

**Decision:** every color, height, speed and on/off switch for the map lives in `site/js/map-config.js`,
with a comment on each. `map.js` holds the behavior and never hard-codes a look.
**Why:** the look can be tuned for the demo without touching code that could break.

### What the map shades by
*2026-12-04 · Angel · decided*

**Decision:** it opens shaded by the party of each district's three legislators (four steps: all
Democrats, two of three, two of three Republicans, all Republicans). Visitors can switch to money raised
or the share from individuals. Choosing a donor or legislator replaces the shading with a highlight.
**Why:** party is what most visitors expect to see first; money is the story the site tells next.

### Donor reach means "a top-ten donor here"
*2026-12-04 · Angel · decided*

**Decision:** clicking a donor lights up the districts where it is among the top ten donors.
**Why:** it shows where an organization is a major donor, not every district it sent $50.

### Donor-type colors are fixed to the type, never the rank
*2026-12-04 · Angel · decided*

**Decision:** each donor type always has the same color (Business blue, Labor orange, Party/caucus green,
PACs gold, Individuals pink, the candidate's own money dark green, Other purple). The set was checked for
color-blind readers, and none of the colors is a party's blue or red.
**Why:** a color learned on one chart should mean the same thing on the next. If colors followed size,
Business could be blue in one district and gold in the next.
**Where:** `site/js/donor-types.js`.

### Washington only
*2026-12-06 · Angel · decided*

**Decision:** both maps show Washington and nothing else. A cover in the page's background color hides
every other state and Canada, a soft evergreen glow traces the state border, and visitors can't zoom out
much past the whole state or drag it out of view.
**Why:** the site is only about Washington, and blank surroundings keep attention on the districts. Being
able to scroll to Oregon was a way to get lost. Inspired by the focus-on-one-place style of map
explainers such as Johnny Harris's "How I Make My Maps".
**How it works:** `scripts/make_districts_geojson.py` also writes `site/data/washington.geojson`, the 49
districts merged into one outline (11 KB). The cover is a large rectangle with Washington cut out of it.
The basemap's place names are moved under the cover, because ArcGIS otherwise draws them on top of
everything, so "Portland" would float outside the state. In 3D the sky is the same color as the
cover, so there is no horizon. A 2D map can only stop zooming out at one of the basemap's fixed zoom
levels, so in 2D the limit is the first level that still shows the whole state (about 1.5 times it).
**Considered:** a rectangular clip (still shows Oregon, Idaho and British Columbia inside the rectangle);
turning off the basemap (loses rivers, roads and terrain inside Washington too).
**Where:** `site/js/map-shared.js` (shared by both maps); settings `outside`, `border`, `zoomOutLimit` and
`maxTilt` in `site/js/map-config.js`.

### The map runs the full width of the screen
*2026-12-06 · Angel · decided*

**Decision:** the home map spans the window edge to edge. On wide screens the district panel and
legend float over the map's right side in one column, and the camera always fits the state in the
part of the map left uncovered. Below 900 px they move under the map.
**Why:** the map is the centerpiece and grabs attention best at full width. Floating the panel keeps the
details beside the map without shrinking it.
**Considered:** the legend in the bottom-left corner: it covered southwest Washington, and leaving room
for it pushed ArcGIS's required credit line into the middle of the map.
**Where:** `.map-layout`, `.district-panel` and `.map-legend` in `site/css/map.css`; `framePadding()` in `site/js/map.js`.

### The donor-type donut: hover to focus, click for a report
*2026-12-06 · Angel · decided*

**Decision:** hovering a slice fades the others back so it stands alone, and the middle shows its
amount. Clicking a slice, or its name in the table beside it, opens a report on that kind of money:
- how much each of the three legislators got from it, and what share of their own money it was;
- the largest named donors of that type, who they gave to and how much;
- at a glance: how many named donors there are, what share of the slice they account for, how many gave
  to all three legislators and how many gave to both parties.

Individuals get counts and averages instead of names; the candidates' own money is listed per candidate.
**Why:** the slice says *how much*; visitors want to know *who*. The report answers that without
leaving the page.
**Honesty note:** the pipeline publishes each legislator's ten largest donors, so the report names only
those and says what share of the slice they cover. In District 10, for example, named businesses account
for 4% of the business money; the report says the other 96% came from smaller businesses.
**Accessibility:** every slice has a button in the table, so the report opens from the keyboard; closing
it returns focus to that button. The table is the chart's text version.
**Where:** `donut()` and `typeReport()` in `site/js/district.js`; styles under "The report on one slice"
in `site/css/map.css`.

### One shared copy of map code
*2026-12-06 · Angel · decided*

**Decision:** code both maps need (converting GeoJSON shapes for ArcGIS, the Washington-only cover,
the basemap layers) lives once in `site/js/map-shared.js`.
**Why:** two copies drift apart. They had already been duplicated once.

### Find your district by city, town, ZIP code or county
*2026-12-06 · Angel · decided*

**Decision:** the search box suggests places as you type: cities, towns, unincorporated communities
(Census "CDPs" such as Spanaway), ZIP codes and counties, besides district numbers and legislators. Each
suggestion shows its districts ("Seattle · City · King County · Districts 36, 46, 43, 37 +2"). A place in
one district goes straight there; a place across several lights them all up, and the panel lists each
with the share of the place's residents who live in it and its three legislators. Typing a street
address still gives the exact district.
**Why:** many people don't know their district number or don't want to type their address, but everyone
knows their town and ZIP code. Splitting by *residents* rather than land area keeps the shares honest: ZIP
98304 is mostly Mount Rainier National Park.
**How it works:** `scripts/make_place_lookup.py` places each of Washington's 111,441 populated 2020
Census blocks in one district, one ZIP code area and one place, then adds up the people. Districts are
drawn from whole blocks, so this is exact, and the script checks it: the blocks add up to the state's
7,705,281 people and each district comes out within 2.4% of an equal share. We also measured blocks
that cross a district line in the boundary file: 0.26% of residents, and only 74 people would change
district if blocks were split by area instead.
**Privacy:** suggestions come from our own file (`site/data/places.json`, about 160 KB); nothing typed is
sent anywhere unless it's a street address the visitor asks to look up.
**Considered:** sending every search to Esri's geocoder (a city becomes a single point, so Seattle would
land in one of its six districts and hide the other five).
**Where:** `scripts/make_place_lookup.py` → `site/data/places.json`; the search section of `site/js/map.js`.

### 2D first, 3D as spikes
*2026-12-06 · Angel · decided*

**Decision:** the map opens in 2D over **shaded relief** (Esri's hillshade blended over the light gray
map, so the Cascades and Olympics show through the districts). 3D is one click away and now shows a
thin **spike** rising from each district, its height the money raised, instead of raising whole districts
into blocks. Real 3D terrain is off. The 3D code isn't part of the first load: it downloads once the page
is idle (on wider screens) or when the pointer reaches the 3D button. Each view is built once and kept, so
after the first switch, going between 2D and 3D only hides one and shows the other.
**Why:** the 3D map felt clunky, and we measured why (Chrome, 1440×900, same machine):

| | Ready | Frames per second while dragging | Map code files |
| --- | --- | --- | --- |
| Before: 3D blocks over terrain, high quality | 5.4 s | 14–23 (pauses up to 0.75 s) | 317 |
| Now: 2D over shaded relief | 1.8 s | ~60 once warmed up | 104 |
| Now: 3D spikes, no terrain | 4.3 s | ~52–57 once warmed up | 296 |

Terrain was the largest cost (draping every district and the cover over hills), then blending the
hillshade in 3D (so 3D lays it over plainly instead). Blocks also hid the districts behind them; spikes
leave the map readable and work like a bar chart standing on it, a common look in map explainers.
**Considered:** keeping blocks with lower heights (still hide each other); terrain at lower quality
(still the slowest option). Blocks and terrain stay available in `map-config.js` (`heightStyle: "blocks"`,
`terrain3d: true`).
**Where:** `heightStyle`, `spike`, `terrain3d`, `quality3d`, `basemap: "relief"` in `site/js/map-config.js`.

### The map comes first on the home page
*2026-12-07 · Angel · decided*

**Decision:** under the site header, the home page opens on the search bar and the map, which fills the
rest of the window. The title ("Follow the money in Olympia"), the three headline numbers, the list of all
49 districts and "Our purpose" follow below the map.
**Why:** the map is what visitors come for; before, it started about 600 px down, under text.
**How:** `site/js/map.js` measures where the map starts (`measureMapTop()`, into the CSS variable
`--map-top`) and the map is sized to the bottom of the window from there. On phones the map keeps a fixed
62% of the screen height, with the legend and panel below it.
**Where:** `site/index.html`; "Home layout" in `site/css/map.css`.
**Merged with Yousef's redesign (2026-12-08):** the sections below the map are his, styled in
`site/css/style.css`: the green "Who funds your legislators?" block with the three counts, a link to his
District directory page (`directory.html`) and "Why this project matters." His "Find your district." heading above the map was left
out to keep the map at the top; its wording lives on in the search label. The search box stays the
suggestion list (not a `<datalist>`), because it lists cities, ZIP codes and legislators. His
side-by-side fix for the panel (`#homepage-map-layout`) was for the old framed map and is not needed here:
the map runs full width and the panel floats on it.

### The page scrolls past the map
*2026-12-06 · Angel · decided*

**Decision:** until the visitor clicks the map, the mouse wheel scrolls the page and a hint says "Click the
map to zoom with the scroll wheel, or hold Ctrl and scroll". After a click it zooms the map until the pointer
leaves it.
**Why:** a full-width map catches every scroll on the way down the page, which made the whole page feel
stuck. This is the same convention as embedded Google Maps.
**Where:** `wireWheel()` in `site/js/map.js`; `wheelZoomNeedsClick` in `map-config.js`.

### Motion that explains something
*2026-12-06 · Angel · decided*

**Decision:** three animations, each showing something the visitor needs to see:
- when the page opens, the state border **draws itself**, and the district outlines **trace themselves**
  and their colors **fill in**, sweeping in from both edges of the state and meeting in the middle (2D; in 3D
  the districts are simply there);
- "Donor ties" lines **grow out of** the legislator's district, strongest tie first;
- in 3D, the spikes **rise out of** the map, again whenever "Spikes show" changes.

The camera flights between districts and the tour were already there. The 2D fly-in at the start is skipped
while the districts draw themselves in: the drawing is the opening, and flying in at the same time made the
map load its tiles at several zoom levels at once, which is what made the start feel laggy.
**Why:** motion draws the eye to where the story is (the ties start *here* and reach *there*), in the
spirit of Johnny Harris's animated maps. Decoration for its own sake would only slow the page.
**Accessibility:** visitors who turn on "reduce motion" get no animation; each can be turned off in `animation`.
**How the fill works:** a district starts sooner the closer it is to the west or east edge of the state.
Each outline traces itself in the border's dark green, then its color fades in and the line turns into the
white district edge; the whole sequence takes `animation.districtSeconds` (3.5). It starts once the basemap
has drawn. It's drawn on a plain canvas over the map, because redrawing 49 changing shapes through ArcGIS
every frame was too slow (the lines froze, then everything popped in at once); each shape is built once and
the canvas only moves and scales to follow the map. Then the real district layer, with the numbers, takes over.
**Where:** `drawStateIn()`, `drawDistrictsIn()`, `drawTies()`, `growSpikes()` in `site/js/map.js`.

---

## 5. Open questions

### Donut colors on the legislator page
*2026-12-06 · raised by Angel · open*

The legislator page's funding donut (`site/js/legislator.js`) colors slices by rank, while the district
page colors them by donor type (`site/js/donor-types.js`). The same type can show in different colors
on the two pages. Proposal: the legislator page uses `donorTypeColor()` so colors match across the site.
Yousef's call.

### Class names shared across stylesheets
*2026-12-06 · raised by Angel · open*

`style.css` and `map.css` both styled `.donut-center`, which put a white disc over the district page's
donut. The district page now uses `.donut-middle`. Proposal: page-specific classes start with the page
name (`legislator-…`, `district-…`), so the two stylesheets can't collide again.

### Emily Randall in District 26
*2026-12-04 · raised by Angel · resolved 2026-12-06*

The roster listed Emily Randall (leg-1026), who left the Senate in January 2025, which inflated
District 26's total. Fixed by the 2026-session roster (see "The roster: members as of January 12, 2026").

### The site banner still says "2025–26"
*2026-12-06 · raised by Angel · open*

The data now describes the 2026 session, but `SNAPSHOT_NOTE` in `site/js/common.js` still says the site
shows the Legislature "as it served in 2025–26". Liam and Yousef to agree on the wording.
The About page's "Scope" panel says the same and needs the same fix.

### About page: missing boundary source and hard-to-read closing panel
*2026-12-06 · raised by Angel · open*

- "Data sources" still says the boundary source is "to be recorded". Suggested text: *WSDOT "Legislative
  Districts (2024)": the court-ordered map in use since 2024 (Soto Palmer v. Hobbs)*; details are in
  "District boundaries" above.
- In the closing green panel, the "Built with help from Claude Code…" line and the "Find your district" link
  are dark text on dark green and almost invisible.
