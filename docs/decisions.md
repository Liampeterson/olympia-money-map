# Decisions

One line per decision, newest at the bottom.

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
