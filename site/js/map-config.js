// =====================================================================================
//  MAP SETTINGS: change how the home-page map looks and behaves. Owner: map lead.
//
//  Edit a value, save, and refresh http://localhost:8000 to see it. No other file needs to change.
//  Colors take any CSS color: "#2b5da8", "rgb(43, 93, 168)", "tomato".
//  Want a different look for the demo? Copy this file, edit, and swap it back after.
// =====================================================================================

window.MAP_CONFIG = {

  // ---------- View ----------

  // "2d": a flat map over shaded relief. Fast on every device, so it's the default.
  // "3d": a spike rises from each district (see `heightStyle`); tilt and spin with right-click or Ctrl and drag.
  // Phones narrower than `phoneWidth` always start in 2D.
  view: "2d",
  phoneWidth: 700,

  // Show the "2D | 3D", basemap and height controls in the map's top-right corner.
  showStyleControls: true,

  // ---------- Basemap ----------

  // The map underneath the districts. One of the names in `basemaps` below.
  basemap: "relief",

  // Basemaps offered in the menu. All of these work without an API key.
  // To add one: give it a name, a label, and the address of any ArcGIS tile service.
  // `relief` lays Esri's hillshade over the light gray map (blended like ink, "multiply"), so the Cascades and
  // Olympics show through the districts without the cost of real 3D terrain.
  basemaps: {
    relief:   { label: "Shaded relief", base: "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer",
                relief: "https://services.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer",
                reference: "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer" },
    light:    { label: "Light gray", base: "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer",
                reference: "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer" },
    dark:     { label: "Dark gray", base: "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer",
                reference: "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer" },
    satellite:{ label: "Satellite", base: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer",
                reference: "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer" },
    terrain:  { label: "Terrain", base: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Terrain_Base/MapServer",
                reference: "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Reference_Overlay/MapServer" },
    topo:     { label: "Topographic", base: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer" },
    natgeo:   { label: "National Geographic", base: "https://services.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer" },
  },

  // In 3D, raise real mountains under the districts. Off by default: it made 3D several times slower
  // (draping the districts over terrain is expensive), and the "Shaded relief" basemap shows the mountains anyway.
  terrain3d: false,
  // 3D drawing quality: "low", "medium" or "high". "high" costs a lot for little visible gain here.
  quality3d: "medium",

  // Optional. An ArcGIS Location Platform API key unlocks Esri's newer vector basemaps:
  // set `basemap` to a style name such as "arcgis/community" or "arcgis/nova".
  // Leave it empty unless the team agrees: a key in a public repo can be used by anyone.
  apiKey: "",

  // ---------- Washington only ----------

  // Everything outside Washington is covered, so the state stands on its own and visitors can't
  // wander off to Oregon or British Columbia. The cover uses `light` on light basemaps and `dark` on
  // the dark and satellite ones; match it to the page background so the state seems to sit on the page.
  outside: { light: "#f2f4f0", dark: "#11191d" },

  // The line around the state: a crisp line over a soft glow.
  border: { light: "#2f5d46", dark: "#e8f2ec", glow: "#9cc8b0", width: 2, glowWidth: 10 },

  // How far visitors can zoom out: 1 = exactly the whole state, 1.2 = a little room around it.
  zoomOutLimit: 1.15,
  // 3D only: how far the camera can tip toward the horizon, in degrees (0 = straight down).
  maxTilt: 65,

  // ---------- Colors and shading ----------

  // How districts are colored when the page opens: "party", "money", "individuals" or "plain".
  startShade: "party",

  colors: {
    // Party of the district's three legislators
    allDem: "#2b5da8",
    mostlyDem: "#93acd6",
    mostlyRep: "#e0a198",
    allRep: "#b8392e",

    // Money and share-from-individuals, light (less) to dark (more). Use 3 to 7 colors.
    moneySteps: ["#dcebe1", "#a9d0b8", "#6dab88", "#3b7f5b", "#1f4c36"],

    plain: "#2f5d46",          // fill for "plain" shading
    noData: "#c9cfc9",         // districts whose data hasn't arrived yet
    outline: "#ffffff",        // the border between districts
    hover: "#ffb000",          // glow around the district under the mouse
    selected: "#18252b",       // outline of the chosen district (2D)
    youAreHere: "#e4572e",     // dot for "Use my location" and address search

    // Donor and network views (after you click a district)
    focus: "#f2a600",          // districts lit up for a chosen donor or legislator
    dimmed: "#d9ddd9",         // every other district while a donor or legislator is chosen
    crossParty: "#8e44ad",     // lines to legislators of the other party
  },

  // ---------- Donor network lines ----------

  // Clicking "Donor ties" on a legislator draws a line to each legislator who shares the most donors
  // with them (from the pipeline's shared-donor network). In 3D the lines arc over the map.
  network: {
    maxTies: 10,               // how many lines to draw
    minWidth: 1.5,             // line thickness (pixels) for the fewest shared donors
    maxWidth: 7,               // ...and for the most
    arcHeight: 0.22,           // how high the 3D arcs rise; 0 = flat, 1 = very tall
  },

  fillOpacity: 0.72,           // 0 = see-through, 1 = solid (2D and flat 3D)
  outlineWidth: 1,             // pixels

  // ---------- 3D heights ----------

  // How 3D shows a number for each district:
  //   "spikes": a thin spike rises from the middle of each district; the map stays flat and readable.
  //   "blocks": the whole district rises as a block (the first version; taller districts hide the ones behind).
  heightStyle: "spikes",
  // What the height shows: "money", "individuals" or "none" (flat).
  extrude: "money",
  minHeight: 1500,             // meters, for the district with the least
  maxHeight: 60000,            // meters, for the district with the most. Bigger = more dramatic.
  spike: {
    width: 4500,               // meters across at the base
    light: "#18252b",          // spike color on light basemaps
    dark: "#f2f4f0",           // ...and on dark ones
  },

  // Camera angle when you click a district in 3D. Tilt: 0 = straight down, 80 = nearly sideways.
  tilt: 55,
  heading: 0,                  // compass direction the camera faces; 0 = north

  // ---------- Motion ----------

  introFlight: true,           // fly in over Washington when the page opens
  introSeconds: 3.5,
  zoomSeconds: 1.4,            // how long the camera takes to reach a clicked district
  animation: {
    border: true,              // the state border draws itself when the page opens
    districts: true,           // (2D) from both edges of the state to the middle, each district's outline draws itself and its color fills in
    districtSeconds: 3.5,      // how long that whole sequence takes
    ties: true,                // "Donor ties" lines grow out from the legislator's district one after another
    spikes: true,              // in 3D, the spikes rise out of the map
  },
  // Visitors who turn on "reduce motion" in their system settings get no animation and instant moves.

  // The mouse wheel scrolls the page until the visitor clicks the map; after that it zooms the map
  // (Ctrl + wheel always zooms). This stops the full-width map from trapping the page scroll.
  wheelZoomNeedsClick: true,

  // ---------- Tour ----------

  // "Take a tour" flies through districts one by one.
  // stops: "top-money" (the five districts that raised the most) or a list like [22, 36, 7].
  tour: { stops: "top-money", secondsPerStop: 5, fallbackStops: [22, 36, 1, 7, 16] },

  // ---------- Labels ----------

  labels: {
    show: true,                // district numbers on the map
    color: "#18252b",
    halo: "#ffffff",
    size: 11,                  // points
  },

  // ---------- Where the map starts ----------

  // The rectangle around Washington the map fits to (west, south, east, north in degrees).
  extent: [-124.85, 45.54, -116.9, 49.0],
  pugetSound: [-122.75, 47.0, -121.95, 48.05],
};
