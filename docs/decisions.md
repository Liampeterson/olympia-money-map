# Decisions

One line per decision, newest at the bottom. The reasons and alternatives behind them are in [`design-decisions.md`](design-decisions.md).

| Date | Decision |
| --- | --- |
| 2026-11-30 | **Scope:** the Washington State Legislature as seated for the 2026 session (49 senators, 98 representatives). Donors come from each member's campaign for that seat: 2024, or 2022 for senators elected that year. |
| 2026-11-30 | **2026 election:** not included. A site-wide banner and per-page labels say the site shows the Legislature as it served in 2025–26. |
| 2026-11-30 | **Stack:** a Python pipeline writes JSON; the site is static HTML, CSS and JavaScript on GitHub Pages. No server, no database, no framework. |
| 2026-11-30 | **Libraries:** Leaflet (map), Sigma.js with graphology (network explorer), Chart.js (charts), loaded from a CDN. |
| 2026-11-30 | **Repo:** public. Raw and interim data are never committed. |
| 2026-11-30 | **Privacy:** individual donors appear only as counts and totals; organizations, PACs and committees appear by name. |
| 2026-11-30 | **District money:** money raised by the district's three legislators. |
| 2026-11-30 | **Raised:** all money a legislator's campaign received, net of refunds; self-funding shown as its own category. |
| 2026-11-30 | **Approach:** walking skeleton. A working shell site and a first real data extract both exist on December 1; everyone then improves their own area. |
| 2026-11-30 | **Done on December 9:** site live with map, district profile, legislator profile, network explorer and About; slide presentation with live demo. |
| 2026-12-04 | **District boundaries:** WSDOT "Legislative Districts (2024)", the court-ordered Remedial Map 3B used for the 2024 elections. Built into `site/data/districts.geojson` by `scripts/make_districts_geojson.py` (shared borders simplified together, about 210 KB). |
| 2026-12-04 | **Map library:** the ArcGIS Maps SDK for JavaScript 4.34 replaces Leaflet for the home map and the district locator map (3D view, tour, address search). It uses only Esri services that need no API key. Look and behavior are set in `site/js/map-config.js`. |
| 2026-12-04 | **Map shading:** the home map opens shaded by the party of each district's three legislators; visitors can switch to money raised or share from individuals. A chosen donor or legislator replaces the shading with a highlight. |
| 2026-12-04 | **Donor reach on the map** counts a district when the donor is in that district's top-ten list (`top_donors` in `districts/<n>.json`), so it shows where an organization is a major donor, not every district it gave to. |
| 2026-12-06 | **Washington only:** both maps cover everything outside the state (outline in `site/data/washington.geojson`, built by `scripts/make_districts_geojson.py`) and stop visitors from zooming or dragging away from it. |
| 2026-12-06 | **Full-width map:** the home map spans the window; on wide screens the district panel and legend float over its right side. |
| 2026-12-06 | **District donut:** hovering a slice fades the others; clicking a slice opens a report on that donor type (who received it, its largest named donors, how much of it they cover). Built from each legislator's `top_donors`, `by_type`, `individuals` and `self_funding`. |
| 2026-12-06 | **Roster:** members as of the January 12, 2026 session, with 2022–2025 PDC data (Liam). An appointed member with no campaign yet shows $0 and no donor ties. |
| 2026-12-06 | **Search by city, town, ZIP code or county:** `site/data/places.json` (built by `scripts/make_place_lookup.py` from 2020 Census blocks) lists every place's districts and the share of its residents in each. Suggestions appear as you type, from our own data; only street addresses go to Esri's geocoder. |
| 2026-12-06 | **Map opens in 2D over shaded relief; 3D shows spikes:** 2D is fast on every device. 3D draws a spike per district instead of raising whole districts, with real terrain off. Measured: the page is ready in about 1.8 s instead of 5.4 s. |
| 2026-12-06 | **Page scroll isn't trapped by the map:** the wheel zooms the map only after a click on it (or with Ctrl). |
| 2026-12-07 | **Home page is map-first:** under the header come the search bar and the map, filling the window; the title, numbers, district list and purpose are below it. |
| 2026-12-08 | **Home page merged with Yousef's redesign:** the map stays first; his green title block, district directory and "Why this project matters" follow it. |
| 2026-12-08 | **District list moves to its own page (Yousef):** the home page links to `directory.html` under the map instead of listing all 49 districts. |
| 2026-12-08 | **Home page back to Yousef's layout, with the full map:** the opening animation plays when the map scrolls into view and again from "Find your district ↓". |
