# The district map

Owner: map lead. The home page map (`site/index.html`, `site/js/map.js`) and the district profile's
locator map (`site/district.html`, `site/js/district.js`) use the ArcGIS Maps SDK for JavaScript 4.34.

## Change how it looks: `site/js/map-config.js`

Every setting is in this one file, with a comment above it. Save, refresh <http://localhost:8000>, done.

| To change | Edit |
| --- | --- |
| Start in 2D or 3D | `view` (phones narrower than `phoneWidth` always start in 2D) |
| The map underneath | `basemap`: `light`, `dark`, `satellite`, `terrain`, `topo` or `natgeo`; add your own in `basemaps` |
| Party, money, hover and highlight colors | `colors` |
| How tall the 3D blocks are | `minHeight`, `maxHeight` (meters) |
| What the height shows | `extrude`: `money`, `individuals` or `none` |
| Camera angle on a clicked district | `tilt`, `heading` |
| The fly-in when the page opens | `introFlight`, `introSeconds` |
| Tour stops and speed | `tour` (`"top-money"` or a list like `[22, 36, 7]`) |
| Shared-donor lines | `network` (how many, thickness, arc height) |
| District numbers | `labels` |

The page address can also set things, which is handy for the demo:
`index.html?view=3d&shade=money&d=22` opens in 3D, shaded by money, with District 22 selected.

## What visitors can do

- **Hover** a district: outline and preview (or a tooltip, once a district is chosen).
- **Click** a district: the camera flies in; the side panel lists its three legislators and top ten donors.
  Click it again to open the district profile.
- **Hover a donor** in the panel: marks which of the three legislators it gave to.
- **Click a donor**: lights up every district where it's a top-ten donor.
- **Donor ties** on a legislator: lines to the legislators who share the most donors with them
  (`connected` in `legislators/<id>.json`). Lines to the other party are purple and dashed. In 3D they arc over the map.
- **Search**: a district number, a legislator's name or a street address (looked up by Esri's geocoder).
- **Use my location**: matched to a district inside the browser; the location isn't sent anywhere.
- **Take a tour**: flies through the five districts that raised the most.
- **2D / 3D**, basemap and height: the box in the map's top-right corner.

Keyboard and screen-reader users reach every district through the search box and the "All 49 districts" list.

## Data it reads

| File | Used for |
| --- | --- |
| `data/districts.geojson` | District shapes, label points, areas, neighbors |
| `data/legislators.json` | Who represents each district; search |
| `data/districts/<n>.json` | Money totals, shading, top donors, donor reach |
| `data/legislators/<id>.json` | Shared-donor lines (loaded when "Donor ties" is clicked) |

## Rebuilding the district boundaries

Only needed if the source changes.

```
pip install "shapely>=2.1" requests
python scripts/make_districts_geojson.py
```

Source: WSDOT "Legislative Districts (2024)", Remedial Map 3B. The full-detail download is cached in
`data/raw/districts/` (not committed).

## No API key needed

The basemaps, 3D terrain and address search all use Esri services that work without a key.
An optional `apiKey` in `map-config.js` unlocks Esri's newer vector basemaps, but a key in a public repo
can be used by anyone, so agree as a team before adding one.
