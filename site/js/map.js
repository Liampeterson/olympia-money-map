// Home page: the interactive district map, built with the ArcGIS Maps SDK for JavaScript. Owner: map lead.
//
// Change how it looks in js/map-config.js; this file is the machinery.
//
//   hover                 -> the district glows; the side panel (or a tooltip) says who represents it
//   click                 -> the camera flies in; the panel lists the legislators and their top donors
//     hover a donor       -> marks which of the three legislators it gave to
//     click a donor       -> lights up every district where that donor is a top-10 donor
//     "Donor ties"        -> lines to the legislators who share the most donors with that legislator
//   click again           -> opens the district profile
//   search                -> suggestions as you type: a city, town, community, ZIP code or county (lights up
//                            every district it falls in, with the share of its residents in each), a district
//                            number, a legislator's name, or, failing those, a street address
//   "Use my location"     -> finds your district (your location never leaves the browser)
//   "Take a tour"         -> flies through the districts that raised the most
//   2D | 3D, basemap and height controls sit in the map's top-right corner
//
// Page addresses: index.html?d=36  ?shade=money  ?view=3d  (combine them with &)
// Reads data/districts.geojson, data/washington.geojson, data/legislators.json, data/districts/<n>.json;
// on demand, data/places.json (search) and data/legislators/<id>.json (the shared-donor lines).
// Needs js/map-shared.js (ring conversion, the Washington-only cover, basemap layers) loaded first.
// The 3D code (SceneView) isn't part of the first load: it's fetched once the page is idle, or when the
// pointer reaches the 3D button. Each view is built once and kept, so switching back and forth is quick.

renderChrome("map");

const CFG = window.MAP_CONFIG;
const GEOCODER = "https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer";
const TERRAIN = "https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer";

const SHADES = [
  { id: "plain", label: "Plain" },
  { id: "party", label: "Party" },
  { id: "money", label: "Money raised" },
  { id: "individuals", label: "From individuals" },
];
const HEIGHTS = [
  { id: "money", label: "Money raised" },
  { id: "individuals", label: "Share from individuals" },
  { id: "none", label: "Flat" },
];
const PARTY_CLASSES = [
  { key: "D-3", color: () => CFG.colors.allDem, label: "All three Democrats" },
  { key: "D-2", color: () => CFG.colors.mostlyDem, label: "Two of three Democrats" },
  { key: "R-2", color: () => CFG.colors.mostlyRep, label: "Two of three Republicans" },
  { key: "R-3", color: () => CFG.colors.allRep, label: "All three Republicans" },
];
const FIELD = { money: "total_raised", individuals: "ind_share" };

const state = {
  districts: new Map(),   // n -> { n, props, geometry, legislators, money, oid }
  graphics: new Map(),    // n -> ArcGIS Graphic
  roster: new Map(),      // legislator id -> { id, name, party, chamber, district }
  donors: new Map(),      // donor id -> { id, name, type, districts: Set, legislators: Set }
  legislatorFiles: new Map(), // id -> loaded legislators/<id>.json
  shade: CFG.startShade,
  extrude: CFG.extrude,
  basemap: CFG.basemap,
  selected: null,
  previewed: null,
  focus: null,            // { kind: "donor", id } or { kind: "legislator", id, ties: [...] }
  touring: false,
  styleOpen: false,       // whether the "Map style" box is open (kept when the view is rebuilt)
  youAreHere: null,       // [lng, lat]
  place: null,            // the last city, ZIP or county searched for (an entry from data/places.json)
  placeIndex: null,       // data/places.json, loaded the first time someone uses the search box
  spikes: null,           // 3D: one point per district, drawn as a spike
  map: null,
  view: null,
  layer: null,            // the 49 districts
  places: null,           // the basemap's place names (see referenceLayer in map-shared.js)
  frame: null,            // the cover outside Washington and the border glow
  outline: null,          // data/washington.geojson
  layerView: null,
  hoverHandle: null,
  selectHandle: null,
};

// ---------- Data helpers ----------

function delegationKey(d) {
  const parties = d.legislators.map((l) => l.party);
  if (!parties.length) return null;
  const dem = parties.filter((p) => p === "D").length;
  const rep = parties.filter((p) => p === "R").length;
  if (dem === parties.length) return "D-3";
  if (rep === parties.length) return "R-3";
  if (dem > rep) return "D-2";
  if (rep > dem) return "R-2";
  return null;
}

function individualsShare(d) {
  if (!d.money || !d.money.by_type) return null;
  const total = Object.values(d.money.by_type).reduce((a, b) => a + (b || 0), 0);
  return total ? (d.money.by_type.Individuals || 0) / total : null;
}

function measure(d, what) {
  if (what === "money") return d.money ? d.money.total_raised : null;
  if (what === "individuals") return individualsShare(d);
  return null;
}

// Equal-count groups over the districts that have data
function breaks(what) {
  const values = [...state.districts.values()].map((d) => measure(d, what)).filter((v) => v !== null).sort((a, b) => a - b);
  if (!values.length) return [];
  const groups = Math.min(CFG.colors.moneySteps.length, values.length);
  return [...new Set(Array.from({ length: groups - 1 }, (_, i) => values[Math.floor(((i + 1) * values.length) / groups)]))];
}

function stepColors(cuts) {
  const all = CFG.colors.moneySteps;
  return all.slice(all.length - (cuts.length + 1)); // fewer groups use the darker end
}

// Every organization in any district's top-10 list: where it shows up and whom it funded
function buildDonorIndex() {
  state.donors.clear();
  for (const d of state.districts.values()) {
    for (const donor of (d.money && d.money.top_donors) || []) {
      if (!state.donors.has(donor.donor_id)) {
        state.donors.set(donor.donor_id, { id: donor.donor_id, name: donor.name, type: donor.type, districts: new Set(), legislators: new Set() });
      }
      const entry = state.donors.get(donor.donor_id);
      entry.districts.add(d.n);
      for (const id of donor.funded || []) entry.legislators.add(id);
    }
  }
}

function partyColor(party) {
  return party === "D" ? CFG.colors.allDem : party === "R" ? CFG.colors.allRep : PARTY_COLORS.Other;
}

// Even-odd ray casting over every ring, so holes and islands are handled
function containsPoint(geometry, lng, lat) {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  let inside = false;
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
      }
    }
  }
  return inside;
}

function districtAt(lng, lat) {
  return [...state.districts.values()].find((d) => containsPoint(d.geometry, lng, lat)) || null;
}

async function fetchOptional(path) {
  try {
    const response = await fetch(path);
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

function setStatus(text) {
  document.getElementById("find-status").textContent = text;
}

function setParam(name, value) {
  const url = new URL(window.location.href);
  if (value === null) url.searchParams.delete(name);
  else url.searchParams.set(name, value);
  history.replaceState(null, "", url);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ---------- The ArcGIS part ----------

require([
  "esri/config",
  "esri/Map",
  "esri/views/MapView",
  "esri/Basemap",
  "esri/layers/TileLayer",
  "esri/layers/FeatureLayer",
  "esri/layers/GraphicsLayer",
  "esri/Graphic",
  "esri/Color",
  "esri/geometry/Extent",
  "esri/rest/locator",
  "esri/core/reactiveUtils",
  "esri/geometry/support/webMercatorUtils",
  "esri/symbols/support/symbolUtils",
], (esriConfig, EsriMap, MapView, Basemap, TileLayer, FeatureLayer, GraphicsLayer,
    Graphic, Color, Extent, locator, reactiveUtils, webMercatorUtils, symbolUtils) => {

  if (CFG.apiKey) esriConfig.apiKey = CFG.apiKey;

  // The 3D classes are large (about two-thirds of the map code), so they load only when 3D is chosen
  let load3d = null;
  function require3d() {
    load3d ??= new Promise((resolve, reject) =>
      require(["esri/views/SceneView", "esri/layers/ElevationLayer", "esri/Ground"],
        (SceneView, ElevationLayer, Ground) => resolve({ SceneView, ElevationLayer, Ground }), reject))
      .catch((error) => {
        load3d = null; // try the download again next time
        throw error;
      });
    return load3d;
  }

  const extentOf = ([xmin, ymin, xmax, ymax]) => new Extent({ xmin, ymin, xmax, ymax, spatialReference: { wkid: 4326 } });
  const WA_EXTENT = extentOf(CFG.extent);
  const PUGET_EXTENT = extentOf(CFG.pugetSound);
  // "The whole state" view: Washington with a margin around it, so the coast and the southern tip clear the
  // map's edges and its credits line
  const HOME_EXTENT = WA_EXTENT.clone().expand(1.1);

  function withAlpha(css, alpha) {
    const color = new Color(css);
    color.a = alpha;
    return color;
  }

  const is3d = () => Boolean(state.view) && state.view.type === "3d";
  const hasHeight = () => is3d() && state.extrude !== "none";
  const blocks = () => hasHeight() && CFG.heightStyle === "blocks";
  const spikes = () => hasHeight() && CFG.heightStyle !== "blocks";
  const animated = (what) => CFG.animation && CFG.animation[what] && !prefersReducedMotion();

  // ---------- Basemaps ----------

  // The basemap holds only the imagery; its place names go in an ordinary layer (state.places) that sits
  // under the Washington-only cover. Layer order, bottom to top: districts, place names, cover and border.
  function makeBasemap(name, kind = state.view ? state.view.type : CFG.view) {
    const def = CFG.basemaps[name];
    if (!def) return name; // an Esri style name such as "arcgis/community" (needs apiKey)
    return new Basemap({ baseLayers: baseLayers(TileLayer, def, { is3d: kind === "3d" }), title: def.label });
  }

  const isDarkBasemap = () => state.basemap === "dark" || state.basemap === "satellite";

  function setBasemap(name) {
    state.basemap = name;
    state.map.basemap = makeBasemap(name);
    if (state.places) state.map.remove(state.places);
    if (state.frame) state.map.remove(state.frame);
    state.places = CFG.basemaps[name] ? referenceLayer(TileLayer, CFG.basemaps[name]) : null;
    state.frame = stateFrameLayer({ GraphicsLayer, Graphic, Color }, state.outline, { dark: isDarkBasemap() });
    state.map.addMany([state.places, state.frame].filter(Boolean));
    document.getElementById("map").classList.toggle("map-dark", isDarkBasemap());
    if (state.view && state.view.type === "3d") state.view.environment.background = skyColor();
  }

  // In 3D, the sky matches the cover, so the state floats on the page with no horizon behind it
  const skyColor = () => ({ type: "color", color: isDarkBasemap() ? CFG.outside.dark : CFG.outside.light });

  // ---------- Symbols, renderer and labels ----------

  function symbolFor(color, opacity = CFG.fillOpacity) {
    if (!is3d()) {
      return {
        type: "simple-fill",
        color: withAlpha(color, opacity),
        outline: { color: CFG.colors.outline, width: CFG.outlineWidth },
      };
    }
    if (blocks()) {
      return {
        type: "polygon-3d",
        symbolLayers: [{
          type: "extrude",
          material: { color: withAlpha(color, Math.min(opacity + 0.2, 0.95)) },
          edges: { type: "solid", color: withAlpha(CFG.colors.outline, 0.6), size: 0.7 },
        }],
      };
    }
    return {
      type: "polygon-3d",
      symbolLayers: [{
        type: "fill",
        material: { color: withAlpha(color, opacity) },
        outline: { color: CFG.colors.outline, size: CFG.outlineWidth },
      }],
    };
  }

  // While a donor, legislator or place is chosen, its districts are lit and the rest fade back
  function focusDistricts() {
    const f = state.focus;
    if (!f) return null;
    if (f.kind === "donor") return [...state.donors.get(f.id).districts];
    if (f.kind === "place") return f.place.districts.map(([n]) => n);
    return [state.roster.get(f.id).district, ...f.ties.map((t) => t.district)];
  }

  // An Arcade expression that sorts districts into "in" (one of `lit`) and "out"
  const litExpression = (lit) => `IIf(Includes([${[...new Set(lit)].join(",")}], $feature.district), "in", "out")`;

  function buildRenderer() {
    let renderer;
    const lit = focusDistricts();
    if (lit) {
      renderer = {
        type: "unique-value",
        valueExpression: litExpression(lit),
        uniqueValueInfos: [
          { value: "in", symbol: symbolFor(CFG.colors.focus, 0.85) },
          { value: "out", symbol: symbolFor(CFG.colors.dimmed, 0.55) },
        ],
      };
    } else if (state.shade === "plain") {
      renderer = { type: "simple", symbol: symbolFor(CFG.colors.plain) };
    } else if (state.shade === "party") {
      renderer = {
        type: "unique-value",
        field: "party_key",
        defaultSymbol: symbolFor(CFG.colors.noData),
        uniqueValueInfos: PARTY_CLASSES.map((c) => ({ value: c.key, symbol: symbolFor(c.color()), label: c.label })),
      };
    } else {
      const cuts = breaks(state.shade);
      renderer = {
        type: "class-breaks",
        field: FIELD[state.shade],
        defaultSymbol: symbolFor(CFG.colors.noData),
        classBreakInfos: stepColors(cuts).map((color, i) => ({
          minValue: i === 0 ? -1e15 : cuts[i - 1],
          maxValue: i === cuts.length ? 1e15 : cuts[i],
          symbol: symbolFor(color),
        })),
      };
    }

    if (blocks()) renderer.visualVariables = [heightVariable()];
    return renderer;
  }

  // Height is proportional to the value: twice the money, twice as tall. `grow` (0 to 1) animates it.
  function heightVariable(grow = 1, axis) {
    return {
      type: "size",
      axis,
      valueExpression: `var v = $feature.${FIELD[state.extrude]}; IIf(IsEmpty(v), 0, v)`,
      stops: [{ value: 0, size: CFG.minHeight * grow }, { value: extrudeMax(), size: CFG.maxHeight * grow }],
    };
  }

  function extrudeMax() {
    const values = [...state.districts.values()].map((d) => measure(d, state.extrude)).filter((v) => v !== null);
    return Math.max(...values, 1);
  }

  // Height (meters) of a district's block or spike in 3D, so lines can start from its top
  function barHeight(n) {
    if (!hasHeight()) return 0;
    const v = measure(state.districts.get(n), state.extrude) || 0;
    return CFG.minHeight + (v / extrudeMax()) * (CFG.maxHeight - CFG.minHeight);
  }

  // ---------- 3D spikes ----------

  // A thin cone on each district's label point. The districts stay flat (and readable), and the spikes
  // read like a bar chart standing on the map.
  function buildSpikeLayer() {
    const source = [...state.districts.values()].map((d) => new Graphic({
      geometry: { type: "point", longitude: d.props.label_lng, latitude: d.props.label_lat },
      attributes: { ObjectID: d.n, district: d.n, total_raised: measure(d, "money"), ind_share: individualsShare(d) },
    }));
    return new FeatureLayer({
      title: "District spikes",
      listMode: "hide",
      source,
      objectIdField: "ObjectID",
      geometryType: "point",
      spatialReference: { wkid: 4326 },
      fields: [
        { name: "ObjectID", type: "oid" },
        { name: "district", type: "integer" },
        { name: "total_raised", type: "double" },
        { name: "ind_share", type: "double" },
      ],
      outFields: ["*"],
      popupEnabled: false,
      elevationInfo: { mode: "on-the-ground" },
    });
  }

  function spikeSymbol(color, alpha) {
    return {
      type: "point-3d",
      symbolLayers: [{
        type: "object",
        resource: { primitive: "cone" },
        anchor: "bottom",
        width: CFG.spike.width,
        material: { color: withAlpha(color, alpha) },
      }],
    };
  }

  function spikeRenderer(grow = 1) {
    const color = isDarkBasemap() ? CFG.spike.dark : CFG.spike.light;
    const lit = focusDistricts();
    const visualVariables = [heightVariable(grow, "height"), { type: "size", axis: "width-and-depth", useSymbolValue: true }];
    if (!lit) return { type: "simple", symbol: spikeSymbol(color, 0.9), visualVariables };
    return {
      type: "unique-value",
      valueExpression: litExpression(lit),
      uniqueValueInfos: [
        { value: "in", symbol: spikeSymbol(color, 0.95) },
        { value: "out", symbol: spikeSymbol(color, 0.18) },
      ],
      visualVariables,
    };
  }

  function restyleSpikes() {
    if (!state.spikes) return;
    state.spikes.visible = spikes();
    if (spikes()) state.spikes.renderer = spikeRenderer();
  }

  // The spikes rise out of the map: about 20 steps over a second (a new renderer each step)
  async function growSpikes() {
    if (!spikes() || !animated("spikes")) return;
    const steps = 20;
    for (let i = 1; i <= steps; i++) {
      if (!spikes()) return;
      const t = i / steps;
      state.spikes.renderer = spikeRenderer(1 - (1 - t) ** 3); // ease out
      await wait(50);
    }
  }

  function buildLabels() {
    if (!CFG.labels.show) return [];
    const dark = isDarkBasemap();
    const ink = dark ? CFG.labels.halo : CFG.labels.color;
    const halo = dark ? CFG.labels.color : CFG.labels.halo;
    if (is3d()) {
      const symbol = {
        type: "label-3d",
        symbolLayers: [{
          type: "text",
          material: { color: ink },
          halo: { color: halo, size: 1.2 },
          size: CFG.labels.size + 1,
          font: { weight: "bold" },
        }],
      };
      if (blocks()) {
        symbol.verticalOffset = { screenLength: 30, maxWorldLength: 60000, minWorldLength: 4000 };
        symbol.callout = { type: "line", size: 0.75, color: halo };
      }
      // Flat districts in 3D take the default placement ("above-center" only works on blocks)
      return [{ labelExpressionInfo: { expression: "Text($feature.district)" }, labelPlacement: blocks() ? "above-center" : undefined, symbol }];
    }
    return [{
      labelExpressionInfo: { expression: "Text($feature.district)" },
      labelPlacement: "always-horizontal",
      symbol: { type: "text", color: ink, haloColor: halo, haloSize: 1.5, font: { size: CFG.labels.size, weight: "bold" } },
    }];
  }

  function restyle() {
    if (!state.layer) return;
    state.layer.renderer = buildRenderer();
    state.layer.labelingInfo = buildLabels();
    state.layer.labelsVisible = CFG.labels.show;
    restyleSpikes();
    renderLegend();
    drawTies({ animate: false });
  }

  // ---------- The district layer ----------

  function buildLayer(geo) {
    const graphics = geo.features.map((feature, i) => {
      const d = state.districts.get(feature.properties.district);
      d.oid = i + 1;
      const graphic = new Graphic({
        geometry: { type: "polygon", rings: toRings(feature.geometry), spatialReference: { wkid: 4326 } },
        attributes: {
          ObjectID: d.oid,
          district: d.n,
          party_key: delegationKey(d),
          total_raised: measure(d, "money"),
          ind_share: individualsShare(d),
        },
      });
      state.graphics.set(d.n, graphic);
      return graphic;
    });

    return new FeatureLayer({
      title: "Washington legislative districts",
      source: graphics,
      objectIdField: "ObjectID",
      geometryType: "polygon",
      spatialReference: { wkid: 4326 },
      fields: [
        { name: "ObjectID", type: "oid" },
        { name: "district", type: "integer" },
        { name: "party_key", type: "string" },
        { name: "total_raised", type: "double" },
        { name: "ind_share", type: "double" },
      ],
      outFields: ["*"],
      popupEnabled: false,
      elevationInfo: { mode: "on-the-ground" },
    });
  }

  // ---------- View (2D or 3D) ----------

  function setHighlightColor(view) {
    const options = { color: CFG.colors.hover, haloOpacity: 1, fillOpacity: 0.06, shadowOpacity: 0 };
    if (view.highlights) {
      for (const h of view.highlights) Object.assign(h, options);
    } else {
      view.highlightOptions = options;
    }
  }

  // Both views are kept once built, each in its own box inside #map; switching between 2D and 3D hides one
  // box and shows the other. Building a view takes about a second and freezes the page while it does, and
  // even detaching one makes it rebuild its layers when it comes back; a hidden view just pauses.
  const views = {};

  function createView(kind) {
    const container = el("div", { class: "map-view" });
    document.getElementById("map").append(container);
    const common = { container, map: state.map, popupEnabled: false };
    if (kind === "2d") {
      return new MapView({ ...common, extent: WA_EXTENT, constraints: { snapToZoom: false, rotationEnabled: false } });
    }
    return require3d().then(({ SceneView, ElevationLayer, Ground }) => {
      state.spikes = buildSpikeLayer();
      state.map.add(state.spikes, state.map.layers.indexOf(state.layer) + 1);
      state.map.ground = new Ground({ layers: CFG.terrain3d ? [new ElevationLayer({ url: TERRAIN })] : [] });
      return new SceneView({
        ...common,
        qualityProfile: CFG.quality3d || "medium",
        environment: { atmosphereEnabled: false, starsEnabled: false, background: skyColor(), lighting: { type: "virtual" } },
        constraints: { tilt: { mode: "manual", max: CFG.maxTilt } },
      });
    });
  }

  // Shows the 2D or 3D view, building it the first time. `intro`: the page has just opened.
  async function showView(kind, { intro = false } = {}) {
    stopTour();
    const old = state.view;
    const lastExtent = old && old.ready ? old.extent.clone() : null;
    if (old) old.container.hidden = true; // kept, with its layers, for switching back
    if (state.hoverHandle) state.hoverHandle.remove();
    if (state.selectHandle) state.selectHandle.remove();
    state.hoverHandle = state.selectHandle = state.layerView = null;
    if (CFG.basemaps[state.basemap] && CFG.basemaps[state.basemap].relief) state.map.basemap = makeBasemap(state.basemap, kind);

    const fresh = !views[kind];
    if (fresh) {
      showLoading();
      views[kind] = await createView(kind);
    }
    const view = views[kind];
    view.container.hidden = false;
    state.view = view;
    if (fresh) {
      setHighlightColor(view);
      addControls(view);
      wireEvents(view);
    } else {
      syncControls(view);
      if (kind === "3d") view.environment.background = skyColor(); // the basemap may have changed meanwhile
    }
    restyle();

    const drawIn = intro && animated("border");
    // Both district animations work in 2D only (3D can't fade the district numbers, and logs a warning)
    const fillIn = intro && kind === "2d" && animated("districts");
    const fadeIn = drawIn && kind === "2d" && !fillIn;
    if (fillIn) hideDistricts();
    if (fadeIn) state.layer.opacity = 0;

    await view.when();
    state.layerView = await view.whenLayerView(state.layer);
    const home = fresh ? await keepInWashington(view) : null;
    // Let the basemap draw before the districts draw themselves in, so the two don't compete
    if (fillIn) await Promise.race([reactiveUtils.whenOnce(() => !view.updating), wait(2500)]);
    hideLoading();
    // The map sits under the page's title block, so the opening waits until visitors can see the map
    if (drawIn || fillIn) {
      whenOnScreen(document.getElementById("map")).then(() => playOpening({ border: drawIn, districts: fillIn, fade: fadeIn }));
    }
    growSpikes();

    highlightHover();
    highlightSelected();
    if (state.selected) {
      goToDistrict(state.selected, { instant: !intro });
    } else if (intro && CFG.introFlight && !fillIn && !prefersReducedMotion()) {
      // Start high above the state, looking straight down and turned a little, then settle into place.
      // (Not while the districts draw themselves in: that is the opening, and the flight would make the
      // map load its tiles over and over while it runs.)
      if (kind === "3d") {
        const start = home.clone();
        start.position.z *= CFG.zoomOutLimit;
        Object.assign(start, { tilt: 0, heading: -25 });
        view.camera = start;
        view.goTo(home, { duration: CFG.introSeconds * 1000, easing: "in-out-cubic" }).catch(() => {});
      } else {
        view.scale = view.constraints.minScale;
        goHome({ seconds: CFG.introSeconds });
      }
    } else if (lastExtent) {
      goToTarget(lastExtent, { instant: true, tilt: 38 });
    }
    drawYouAreHere();
    drawTies({ animate: false });
  }

  // The 3D code is large, so it isn't part of the first load. Fetch it once the page is idle (on wider
  // screens; phones start in 2D and rarely switch), or as soon as the pointer reaches the 3D button.
  function preload3d() {
    require3d().catch(() => {}); // a failed download is retried, and reported, when 3D is chosen
  }

  // ---------- Animation helpers ----------

  const clamp01 = (x) => Math.min(1, Math.max(0, x));
  const smoothstep = (x) => x * x * (3 - 2 * x);

  // Calls step(t) with t from 0 to 1 on each animation frame, eased; resolves when done.
  // A step that returns false ends the animation early.
  function animate(seconds, step, ease = (t) => 1 - (1 - t) ** 3) {
    return new Promise((resolve) => {
      const start = performance.now();
      const frame = (now) => {
        const t = Math.min((now - start) / (seconds * 1000), 1);
        if (step(ease(t)) === false) return resolve();
        if (t < 1) requestAnimationFrame(frame);
        else resolve();
      };
      requestAnimationFrame(frame);
    });
  }

  // The distance along a path (a list of [x, y] or [x, y, z]) at each of its points
  function cumulativeLengths(path) {
    const lengths = [0];
    for (let i = 1; i < path.length; i++) {
      lengths.push(lengths[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
    }
    return lengths;
  }

  // The first `fraction` of a path, measured along its length (`lengths` from cumulativeLengths)
  function pathPrefix(path, lengths, fraction) {
    if (fraction >= 1) return path;
    const goal = lengths[lengths.length - 1] * fraction;
    const out = [path[0]];
    for (let i = 1; i < path.length; i++) {
      if (lengths[i] <= goal) { out.push(path[i]); continue; }
      const k = (goal - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1);
      out.push(path[i - 1].map((v, j) => v + (path[i][j] - v) * k));
      break;
    }
    return out.length > 1 ? out : [path[0], path[0]];
  }

  const partialPath = (path, fraction) => pathPrefix(path, cumulativeLengths(path), fraction);

  // Grows each polyline graphic from the start of its paths to its end over `seconds`
  function drawLines(lines, seconds, onStep = () => {}) {
    const full = lines.map((g) => g.geometry.paths);
    return animate(seconds, (t) => {
      lines.forEach((g, i) => {
        const geometry = g.geometry.clone();
        geometry.paths = full[i].map((path) => partialPath(path, t));
        g.geometry = geometry;
      });
      onStep(t);
    });
  }

  // ---------- Opening animation ----------

  // The state border draws itself, then (2D) the districts, from both edges of the state to the middle.
  // It plays when the map first comes into view, and again from the "Find your district" button.
  let opening = null;
  function playOpening({ border = animated("border"), districts = !is3d() && animated("districts"), fade = false } = {}) {
    if (opening) return opening; // already playing
    if (districts) hideDistricts();
    opening = Promise.all([border && drawStateIn({ fade }), districts && drawDistrictsIn()])
      .finally(() => { opening = null; });
    return opening;
  }

  // Resolves once `share` of the element is on screen, or, for an element taller than the window, that
  // share of the window is filled by it (so short screens count too)
  function whenOnScreen(element, share = 0.35) {
    const steps = Array.from({ length: 21 }, (_, i) => i / 20);
    return new Promise((resolve) => {
      const watch = new IntersectionObserver((entries) => {
        const entry = entries[entries.length - 1];
        const enough = share * Math.min(entry.boundingClientRect.height, window.innerHeight);
        if (entry.isIntersecting && entry.intersectionRect.height >= enough) {
          watch.disconnect();
          resolve();
        }
      }, { threshold: steps });
      watch.observe(element);
    });
  }

  // "Find your district" scrolls down to the search bar and the map, and plays the opening again (unless
  // the visitor has already picked something on the map, which the opening would only hide for a moment)
  function wireFindButton() {
    const button = document.querySelector('a[href="#explore"]');
    if (!button) return;
    button.addEventListener("click", (event) => {
      // Scroll to the search bar rather than the section's heading, so the map is in view on short screens too
      event.preventDefault();
      document.querySelector(".map-tools").scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth" });
      if (!state.layerView || state.selected || state.place || state.focus) return;
      whenOnScreen(document.getElementById("map"), 0.5).then(() => playOpening());
    });
  }

  // The state border draws itself clockwise (and, if `fade`, the districts fade in under it)
  async function drawStateIn({ fade = false } = {}) {
    const lines = state.frame.graphics.filter((g) => g.geometry.type === "polyline").toArray();
    await drawLines(lines, 1.4, (t) => { if (fade) state.layer.opacity = Math.min(1, t * 1.4); });
    if (fade) state.layer.opacity = 1;
  }

  // The real district layer stays invisible while drawDistrictsIn() draws a stand-in for it (2D only)
  function hideDistricts() {
    state.layer.opacity = 0;
    state.layer.labelsVisible = false; // labels ignore the layer's opacity
  }

  // Each district's timeline, as fractions of the whole sequence. A district starts between 0 (on the state's
  // west or east edge) and STAGGER (in the middle), so two fronts sweep in from both sides and meet in the
  // middle. Its outline takes TRACE to draw itself, and its color fades in over FILL, starting just before
  // the outline closes.
  const TRACE = 0.25;
  const FILL = 0.3;
  const STAGGER = 1 - TRACE - FILL;

  // After hideDistricts(): district by district, from both edges of the state toward the middle, the outline
  // traces itself like the state border, then the color fills in. Then the real layer, with the district
  // numbers, takes over.
  // It's drawn on a plain canvas over the map: redrawing 49 changing shapes through ArcGIS every frame is
  // too slow (the lines freeze, then everything pops in at once). Each shape is built once as a Path2D in
  // map meters; a frame only moves and scales the canvas to match the map.
  async function drawDistrictsIn() {
    const view = state.view;
    const shapes = await districtShapes();
    const canvas = el("canvas", { class: "map-draw-in", "aria-hidden": "true" });
    view.surface.append(canvas);
    const ctx = canvas.getContext("2d");
    const traceColor = isDarkBasemap() ? CFG.border.dark : CFG.border.light;
    // Picking a district, a place or a donor (or switching to 3D) skips to the finished map
    const interrupted = () => state.view !== view || state.selected || state.place || state.focus;

    await animate(CFG.animation.districtSeconds ?? 3.5, (t) => {
      if (interrupted()) return false;
      const pixelsPerMeter = fitCanvas(canvas, ctx, view);
      ctx.lineJoin = ctx.lineCap = "round";
      ctx.lineWidth = ((CFG.outlineWidth + 0.75) * (window.devicePixelRatio || 1)) / pixelsPerMeter;
      for (const shape of shapes) {
        const traced = smoothstep(clamp01((t - shape.start) / TRACE));
        const filled = smoothstep(clamp01((t - shape.start - TRACE * 0.8) / FILL));
        if (traced > 0) drawDistrict(ctx, shape, { traced, filled, traceColor });
      }
    }, (t) => t);

    state.layer.opacity = 1;
    state.layer.labelsVisible = CFG.labels.show;
    // Fade the canvas out over the real layer, so the hand-over doesn't blink
    await animate(0.3, (t) => { canvas.style.opacity = String(1 - t); });
    canvas.remove();
  }

  // Where the canvas drawing is anchored, in Web Mercator meters: the middle of Washington. Points are kept
  // relative to it, so the numbers stay small enough to draw precisely.
  const drawOrigin = () => {
    const [west, south, east, north] = CFG.extent;
    return webMercatorUtils.lngLatToXY((west + east) / 2, (south + north) / 2);
  };

  // Every district, with its fill color, its start time, a Path2D of its whole shape, and its rings (with
  // the distance along each, for tracing part of one)
  async function districtShapes() {
    const renderer = state.layer.renderer;
    const [ox, oy] = drawOrigin();
    const [west, , east] = CFG.extent;
    const middle = (west + east) / 2;
    return Promise.all([...state.graphics.values()].map(async (g) => {
      // Ask about a detached copy: for a graphic in the hidden layer, the color comes back with its opacity of 0
      const symbol = await symbolUtils.getDisplayedSymbol(new Graphic({ attributes: { ...g.attributes } }), { renderer });
      const rings = g.geometry.rings.map((ring) => {
        const points = ring.map(([lng, lat]) => {
          const [x, y] = webMercatorUtils.lngLatToXY(lng, lat);
          return [x - ox, y - oy];
        });
        return { points, lengths: cumulativeLengths(points) };
      });
      const path = new Path2D();
      for (const ring of rings) addRing(path, ring.points, true);
      // 0 on the west or east edge of the state, 1 in the middle
      const x = g.geometry.extent.center.x;
      const inward = x < middle ? (x - west) / (middle - west) : (east - x) / (east - middle);
      return { color: symbol.color.toRgba(), rings, path, start: clamp01(inward) * STAGGER };
    }));
  }

  function addRing(path, points, close) {
    points.forEach(([x, y], i) => (i === 0 ? path.moveTo(x, y) : path.lineTo(x, y)));
    if (close) path.closePath();
  }

  // Sizes the canvas to the map, clears it, and sets its transform so drawing in meters (relative to
  // drawOrigin) lands on the map. The 2D map never rotates: it's a scale, a flip and an offset.
  // Returns the scale, in canvas pixels per meter.
  function fitCanvas(canvas, ctx, view) {
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(view.width * ratio);
    const height = Math.round(view.height * ratio);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const [ox, oy] = drawOrigin();
    const center = view.center;
    const anchor = view.toScreen(center);
    const scale = ratio / view.resolution;
    ctx.setTransform(scale, 0, 0, -scale, (ox - center.x) * scale + anchor.x * ratio, (center.y - oy) * scale + anchor.y * ratio);
    return scale;
  }

  // One district: its color at `filled` (0 to 1) of full strength, and the first `traced` of its outline,
  // in the border's color while it draws, turning into the white district edge as the color comes in
  function drawDistrict(ctx, shape, { traced, filled, traceColor }) {
    if (filled > 0) {
      const [r, g, b, a] = shape.color;
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${a * filled})`;
      ctx.fill(shape.path, "evenodd");
    }
    let outline = shape.path;
    if (traced < 1) {
      outline = new Path2D();
      for (const ring of shape.rings) addRing(outline, pathPrefix(ring.points, ring.lengths, traced), false);
    }
    ctx.strokeStyle = CFG.colors.outline;
    ctx.stroke(outline);
    ctx.globalAlpha = 1 - filled;
    ctx.strokeStyle = traceColor;
    ctx.stroke(outline);
    ctx.globalAlpha = 1;
  }

  // Visitors stay in Washington: they can zoom out only a little past the whole state (CFG.zoomOutLimit)
  // and the map won't move its center outside the state. Returns the "whole state" camera (3D).
  async function keepInWashington(view) {
    await goHome({ instant: true });
    if (view.type === "2d") {
      // A 2D map rounds its zoom-out limit to one of the basemap's zoom levels, toward zoomed in, which
      // would stop visitors short of the whole state. Round outward instead, to the next level out.
      const wanted = view.scale * CFG.zoomOutLimit;
      const levels = view.constraints.effectiveLODs || [];
      const outward = levels.map((lod) => lod.scale).filter((scale) => scale >= wanted);
      view.constraints.minScale = outward.length ? Math.min(...outward) : wanted;
      view.constraints.geometry = webMercatorUtils.geographicToWebMercator(WA_EXTENT);
      return null;
    }
    const home = view.camera.clone();
    view.constraints.altitude = { max: home.position.z * CFG.zoomOutLimit };
    // SceneView has no center limit, so pull the camera back once it stops outside the state
    reactiveUtils.when(() => view.stationary, () => {
      const c = view.center;
      if (!c || view.destroyed) return;
      const [xmin, ymin, xmax, ymax] = CFG.extent;
      const lng = Math.min(Math.max(c.longitude, xmin), xmax);
      const lat = Math.min(Math.max(c.latitude, ymin), ymax);
      if (lng !== c.longitude || lat !== c.latitude) {
        view.goTo({ center: [lng, lat] }, { duration: 500, easing: "out-cubic" }).catch(() => {});
      }
    });
    return home;
  }

  // A large map would catch every scroll on the way down the page. Until the visitor clicks the map,
  // the wheel scrolls the page and a hint says how to zoom; after a click (or with Ctrl) it zooms the map.
  function wireWheel() {
    if (!CFG.wheelZoomNeedsClick) return;
    const map = document.getElementById("map");
    const hint = el("div", { class: "map-hint", "aria-hidden": "true" }, "Click the map to zoom with the scroll wheel, or hold Ctrl and scroll");
    hint.hidden = true;
    map.parentElement.append(hint);
    let armed = false;
    let hideTimer = null;
    map.addEventListener("pointerdown", () => { armed = true; hint.hidden = true; });
    map.addEventListener("pointerleave", () => { armed = false; });
    // Capture phase on the container, so ArcGIS (listening further in) never sees the wheel and the page scrolls
    map.addEventListener("wheel", (event) => {
      if (armed || event.ctrlKey || document.fullscreenElement) return;
      event.stopPropagation();
      hint.hidden = false;
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { hint.hidden = true; }, 1600);
    }, { capture: true });
  }

  function goToTarget(target, { instant = false, seconds = CFG.zoomSeconds, tilt, heading } = {}) {
    const goal = is3d() ? { target, tilt: tilt ?? CFG.tilt, heading: heading ?? CFG.heading } : { target };
    const animate = !instant && !prefersReducedMotion();
    return state.view.goTo(goal, { animate, duration: seconds * 1000, easing: "in-out-cubic" }).catch(() => { });
  }

  function goHome(options = {}) {
    return goToTarget(HOME_EXTENT, { tilt: 38, heading: 0, ...options });
  }

  function goToDistrict(n, options = {}) {
    const extent = state.graphics.get(n).geometry.extent.clone().expand(is3d() ? 2 : 1.7);
    return goToTarget(extent, options);
  }

  // Fit the camera to a set of districts (a donor's reach, a legislator's ties)
  function goToDistricts(list) {
    const extents = list.map((n) => state.graphics.get(n).geometry.extent);
    const union = extents.reduce((a, b) => a.clone().union(b));
    return goToTarget(union.clone().expand(1.25), { tilt: 40 });
  }

  // ---------- Map controls ----------

  function addControls(view) {
    const buttons = el("div", { class: "map-buttons" },
      el("button", { type: "button", class: "esri-widget map-quick", "data-go": "state", title: "Show the whole state" }, "Whole state"),
      el("button", { type: "button", class: "esri-widget map-quick", "data-go": "puget", title: "Zoom to the Puget Sound districts" }, "Puget Sound"),
      document.fullscreenEnabled
        ? el("button", { type: "button", class: "esri-widget map-quick", "data-go": "full", title: "Fill the screen with the map" }, "Full screen")
        : null
    );
    buttons.addEventListener("click", (event) => {
      const go = event.target.closest("[data-go]")?.dataset.go;
      stopTour();
      if (go === "state") { clearSelection(); goHome(); }
      if (go === "puget") goToTarget(PUGET_EXTENT, { tilt: 45 });
      if (go === "full") {
        const frame = document.querySelector(".map-layout");
        if (document.fullscreenElement) document.exitFullscreen();
        else frame.requestFullscreen().catch(() => { });
      }
    });
    view.ui.add(buttons, "top-left");

    if (!CFG.showStyleControls) return;

    const basemapSelect = el("select", { id: `basemap-select-${view.type}` },
      Object.entries(CFG.basemaps).map(([id, b]) => el("option", { value: id }, b.label)));
    basemapSelect.value = state.basemap in CFG.basemaps ? state.basemap : Object.keys(CFG.basemaps)[0];
    basemapSelect.addEventListener("change", () => {
      setBasemap(basemapSelect.value);
      restyle(); // label colors flip on dark basemaps
    });

    const heightSelect = el("select", { id: `height-select-${view.type}`, disabled: view.type !== "3d" },
      HEIGHTS.map((h) => el("option", { value: h.id }, h.label)));
    heightSelect.value = state.extrude;
    heightSelect.addEventListener("change", () => { state.extrude = heightSelect.value; restyle(); growSpikes(); });

    const toggle = el("div", { class: "view-toggle", role: "group", "aria-label": "Map type" },
      ["2d", "3d"].map((kind) => {
        const b = el("button", { type: "button", "aria-pressed": String(kind === view.type) }, kind.toUpperCase());
        b.addEventListener("click", () => {
          if (kind === state.view.type) return;
          setParam("view", kind);
          showView(kind);
        });
        if (kind === "3d") {
          b.addEventListener("pointerenter", preload3d, { once: true });
          b.addEventListener("focus", preload3d, { once: true });
        }
        return b;
      })
    );

    const more = el("details", { class: "map-style-more" },
      el("summary", {}, "Map style"),
      el("label", { for: `basemap-select-${view.type}` }, "Basemap"),
      basemapSelect,
      el("label", { for: `height-select-${view.type}` }, CFG.heightStyle === "blocks" ? "Height (3D only)" : "Spikes show (3D only)"),
      heightSelect
    );
    more.open = state.styleOpen;
    more.addEventListener("toggle", () => { state.styleOpen = more.open; });
    view.ui.add(el("div", { class: "esri-widget map-style" }, toggle, more), "top-right");
    styleControls.set(view, { basemapSelect, heightSelect, more });
  }

  // Each view has its own copy of the style box. When a kept view comes back, bring its copy up to date.
  const styleControls = new WeakMap();
  function syncControls(view) {
    const controls = styleControls.get(view);
    if (!controls) return;
    controls.basemapSelect.value = state.basemap;
    controls.heightSelect.value = state.extrude;
    controls.more.open = state.styleOpen;
  }

  // ---------- Hover, click, highlight ----------

  function districtFromHit(response) {
    const hit = response.results.find((r) => r.graphic && r.graphic.layer === state.layer);
    return hit ? hit.graphic.attributes.district : null;
  }

  function wireEvents(view) {
    let busy = false;
    view.on("pointer-move", (event) => {
      if (busy || event.pointerType === "touch") return;
      busy = true;
      view.hitTest(event, { include: [state.layer] })
        .then((response) => {
          const n = districtFromHit(response);
          view.container.style.cursor = n ? "pointer" : "";
          if (n !== state.previewed) preview(n);
          moveTip(n, event);
        })
        .catch(() => { })
        .finally(() => { busy = false; });
    });
    view.on("pointer-leave", () => { preview(null); moveTip(null); });
    view.on("click", (event) => {
      stopTour();
      view.hitTest(event, { include: [state.layer] }).then((response) => {
        const n = districtFromHit(response);
        if (n) activate(n);
      });
    });
    view.on("drag", stopTour);
    view.on("mouse-wheel", stopTour);
  }

  // Once a district is chosen, the panel stays on it and hovering shows a small tooltip instead
  function moveTip(n, event) {
    const tip = document.getElementById("map-tip");
    const d = n && state.districts.get(n);
    const placeFocus = state.focus && state.focus.kind === "place" ? state.focus.place : null;
    if (!d || !(state.selected || placeFocus) || n === state.selected) {
      tip.hidden = true;
      return;
    }
    const donor = state.focus && state.focus.kind === "donor" ? state.donors.get(state.focus.id) : null;
    const share = placeFocus && placeFocus.districts.find(([m]) => m === n);
    fill(tip,
      el("strong", {}, `District ${n}`),
      d.legislators.map((l) => el("span", { class: `tip-member party-${l.party}` }, `${l.name} (${l.party})`)),
      donor && donor.districts.has(n) ? el("span", { class: "tip-note" }, `${donor.name} is a top donor here`) : null,
      share ? el("span", { class: "tip-note" }, `${shareText(share[1])} of ${placeName(placeFocus)}'s residents live here`) : null,
      el("span", { class: "tip-note" }, state.selected ? "Click to switch to this district" : "Click to choose this district")
    );
    tip.hidden = false;
    const box = state.view.container.getBoundingClientRect();
    tip.style.left = `${Math.min(event.x + 16, box.width - tip.offsetWidth - 8)}px`;
    tip.style.top = `${Math.min(event.y + 12, box.height - tip.offsetHeight - 8)}px`;
  }

  // In 2D we draw our own outlines (ArcGIS's 2D highlight tints the fill and hides the party color);
  // in 3D the built-in highlight reads well on the blocks.
  function outline(n, kind, layers) {
    const view = state.view;
    view.graphics.removeMany(view.graphics.filter((g) => g.attributes && g.attributes.kind === kind));
    if (!n || is3d()) return;
    for (const [color, width] of layers) {
      view.graphics.add(new Graphic({
        geometry: state.graphics.get(n).geometry,
        attributes: { kind },
        symbol: { type: "simple-fill", style: "none", outline: { color, width } },
      }));
    }
  }

  function highlightHover() {
    if (state.hoverHandle) state.hoverHandle.remove();
    state.hoverHandle = null;
    const n = state.previewed && state.previewed !== state.selected ? state.previewed : null;
    outline(n, "hover", [[withAlpha(CFG.colors.hover, 0.9), 3.5]]);
    if (n && is3d() && state.layerView) state.hoverHandle = state.layerView.highlight(state.districts.get(n).oid);
  }

  function highlightSelected() {
    if (state.selectHandle) state.selectHandle.remove();
    state.selectHandle = null;
    const n = state.selected;
    outline(n, "selected", [[withAlpha(CFG.colors.hover, 0.85), 7], [CFG.colors.selected, 2.5]]);
    if (n && is3d() && state.layerView) state.selectHandle = state.layerView.highlight(state.districts.get(n).oid);
  }

  function preview(n) {
    state.previewed = n;
    highlightHover();
    if (!state.selected) renderPanel(); // a chosen district keeps the panel
  }

  function select(n, { zoom = true } = {}) {
    const changed = state.focus !== null;
    state.selected = n;
    state.previewed = null;
    state.focus = null;
    highlightHover();
    highlightSelected();
    renderPanel();
    if (changed) restyle();
    if (zoom) goToDistrict(n);
    setParam("d", n);
  }

  function clearSelection() {
    const changed = state.focus !== null;
    state.place = null;
    state.selected = null;
    state.previewed = null;
    state.focus = null;
    highlightHover();
    highlightSelected();
    renderPanel();
    if (changed) restyle();
    document.getElementById("map-tip").hidden = true;
    setParam("d", null);
  }

  function activate(n) {
    if (state.selected === n) window.location.href = `district.html?d=${n}`;
    else select(n);
  }

  // ---------- Donor reach and shared-donor ties ----------

  function focusDonor(id) {
    stopTour();
    if (state.focus && state.focus.kind === "donor" && state.focus.id === id) {
      clearFocus();
      return;
    }
    state.focus = { kind: "donor", id };
    restyle();
    renderPanel();
    const donor = state.donors.get(id);
    goToDistricts([...donor.districts]);
    setStatus(`${donor.name} is one of the top ten donors in ${plural(donor.districts.size, "district")}, lit up on the map.`);
  }

  async function focusLegislator(id) {
    stopTour();
    if (state.focus && state.focus.kind === "legislator" && state.focus.id === id) {
      clearFocus();
      return;
    }
    const leg = state.roster.get(id);
    let file = state.legislatorFiles.get(id);
    if (!file) {
      setStatus(`Loading ${leg.name}'s donor ties…`);
      file = await fetchOptional(`data/legislators/${encodeURIComponent(id)}.json`);
      if (!file) {
        setStatus(`We couldn't load ${leg.name}'s donor ties.`);
        return;
      }
      state.legislatorFiles.set(id, file);
    }
    const ties = (file.connected || []).slice(0, CFG.network.maxTies)
      .map((t) => ({ ...t, district: state.roster.get(t.id)?.district }))
      .filter((t) => t.district);
    if (!ties.length) {
      // e.g. a newly appointed member who hasn't run a campaign for this seat yet
      setStatus(`${leg.name} has no donor ties to show: no campaign donors are recorded for this seat yet.`);
      return;
    }
    state.focus = { kind: "legislator", id, ties };
    restyle();
    drawTies({ animate: true });
    renderPanel();
    goToDistricts([leg.district, ...ties.map((t) => t.district)]);
    const cross = ties.filter((t) => t.cross_party).length;
    setStatus(`Lines join ${leg.name} to the ${plural(ties.length, "legislator")} sharing the most donors with them${cross ? `, ${cross} from the other party` : ""}.`);
  }

  function clearFocus() {
    const wasPlace = state.focus && state.focus.kind === "place";
    if (wasPlace) {
      state.place = null;
      state.youAreHere = null;
      drawYouAreHere();
    }
    state.focus = null;
    restyle();
    renderPanel();
    setStatus("");
    if (state.selected) goToDistrict(state.selected);
    else if (wasPlace) goHome();
  }

  function labelPoint(n) {
    const p = state.districts.get(n).props;
    return [p.label_lng, p.label_lat];
  }

  // A curved line from a to b; in 3D it rises off the map like a flight path
  function arcPath(from, to, startZ, endZ) {
    const [x1, y1] = from;
    const [x2, y2] = to;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const bend = 0.18;
    const cx = (x1 + x2) / 2 - dy * bend;
    const cy = (y1 + y2) / 2 + dx * bend;
    const lift = Math.hypot(dx, dy * 1.5) * 111000 * CFG.network.arcHeight;
    const points = [];
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      const x = (1 - t) ** 2 * x1 + 2 * (1 - t) * t * cx + t ** 2 * x2;
      const y = (1 - t) ** 2 * y1 + 2 * (1 - t) * t * cy + t ** 2 * y2;
      points.push(is3d() ? [x, y, startZ + (endZ - startZ) * t + Math.sin(Math.PI * t) * lift] : [x, y]);
    }
    return points;
  }

  // `animate`: the lines grow out of the legislator's district one after another, strongest tie first
  let tiesDrawing = 0; // bumps on every redraw, so an older animation stops touching the graphics
  function drawTies({ animate: grow = false } = {}) {
    const view = state.view;
    if (!view) return;
    const run = ++tiesDrawing;
    view.graphics.removeMany(view.graphics.filter((g) => g.attributes && g.attributes.kind === "tie"));
    const f = state.focus;
    if (!f || f.kind !== "legislator") return;
    const home = state.roster.get(f.id).district;
    const most = Math.max(...f.ties.map((t) => t.shared_donors), 1);
    const lines = [];
    for (const t of f.ties) {
      if (t.district === home) continue; // a colleague from the same district: listed in the panel
      const color = t.cross_party ? CFG.colors.crossParty : partyColor(t.party);
      const width = CFG.network.minWidth + (t.shared_donors / most) * (CFG.network.maxWidth - CFG.network.minWidth);
      const path = arcPath(labelPoint(home), labelPoint(t.district), barHeight(home) + 800, barHeight(t.district) + 800);
      const symbol = is3d()
        ? { type: "line-3d", symbolLayers: [{ type: "line", material: { color: withAlpha(color, 0.9) }, size: width, cap: "round" }] }
        : { type: "simple-line", color: withAlpha(color, 0.85), width, cap: "round", style: t.cross_party ? "short-dash" : "solid" };
      const geometry = (part) => ({ type: "polyline", paths: [part], hasZ: is3d(), spatialReference: { wkid: 4326 } });
      const line = new Graphic({ geometry: geometry(grow ? [path[0], path[0]] : path), symbol, attributes: { kind: "tie" } });
      const end = path[path.length - 1];
      const dot = new Graphic({
        geometry: { type: "point", x: end[0], y: end[1], z: is3d() ? end[2] : undefined, spatialReference: { wkid: 4326 } },
        symbol: { type: "simple-marker", color, size: 9, outline: { color: "white", width: 1.5 } },
        attributes: { kind: "tie" },
      });
      view.graphics.add(line);
      if (!grow) view.graphics.add(dot);
      lines.push({ line, dot, path, geometry });
    }
    if (!grow || !animated("ties")) {
      if (grow) lines.forEach(({ line, path, geometry, dot }) => { line.geometry = geometry(path); view.graphics.add(dot); });
      return;
    }
    lines.forEach(({ line, dot, path, geometry }, i) => {
      wait(i * 90)
        .then(() => animate(0.9, (t) => { if (run === tiesDrawing) line.geometry = geometry(partialPath(path, t)); }))
        .then(() => { if (run === tiesDrawing) view.graphics.add(dot); });
    });
  }

  // ---------- "You are here" dot ----------

  function drawYouAreHere() {
    const view = state.view;
    view.graphics.removeMany(view.graphics.filter((g) => g.attributes && g.attributes.kind === "you"));
    if (!state.youAreHere) return;
    const [longitude, latitude] = state.youAreHere;
    const symbol = is3d()
      ? {
        type: "point-3d",
        symbolLayers: [{ type: "icon", resource: { primitive: "circle" }, material: { color: CFG.colors.youAreHere }, size: 16, outline: { color: "white", size: 2 } }],
        verticalOffset: { screenLength: 60 },
        callout: { type: "line", color: "white", size: 1.5, border: { color: CFG.colors.youAreHere } },
      }
      : { type: "simple-marker", color: CFG.colors.youAreHere, size: 14, outline: { color: "white", width: 2 } };
    view.graphics.add(new Graphic({ geometry: { type: "point", longitude, latitude }, symbol, attributes: { kind: "you" } }));
  }

  function showPlace(lng, lat, where) {
    const hit = districtAt(lng, lat);
    if (!hit) {
      setStatus(`${where} isn't inside a Washington legislative district. Try another address or a district number.`);
      return;
    }
    state.youAreHere = [lng, lat];
    drawYouAreHere();
    select(hit.n);
    setStatus(`${where} is in District ${hit.n}. The orange dot marks the spot.`);
  }

  // ---------- Tour ----------

  function tourStops() {
    const stops = CFG.tour.stops;
    if (Array.isArray(stops)) return stops.filter((n) => state.districts.has(n));
    const ranked = [...state.districts.values()].filter((d) => d.money).sort((a, b) => b.money.total_raised - a.money.total_raised);
    return ranked.length >= 3 ? ranked.slice(0, 5).map((d) => d.n) : CFG.tour.fallbackStops;
  }

  async function runTour() {
    if (state.touring) { stopTour(); return; }
    state.touring = true;
    updateTourButton();
    const stops = tourStops();
    for (const [i, n] of stops.entries()) {
      if (!state.touring) return;
      select(n);
      const d = state.districts.get(n);
      setStatus(`Tour stop ${i + 1} of ${stops.length}: District ${n}${d.money ? `, ${money(d.money.total_raised)} raised` : ""}.`);
      await wait((CFG.zoomSeconds + CFG.tour.secondsPerStop) * 1000);
    }
    if (state.touring) {
      stopTour();
      clearSelection();
      goHome();
      setStatus("That's the tour. Click any district to explore it.");
    }
  }

  function stopTour() {
    if (!state.touring) return;
    state.touring = false;
    updateTourButton();
  }

  function updateTourButton() {
    const button = document.getElementById("tour");
    button.textContent = state.touring ? "Stop the tour" : "Take a tour";
    button.setAttribute("aria-pressed", String(state.touring));
  }

  // ---------- Search ----------
  //
  // Suggestions come from data on our own site (instant, nothing sent anywhere): cities, towns, communities,
  // ZIP codes and counties from data/places.json, districts, and legislators. Only a street address goes to
  // Esri's geocoder, after the visitor presses Enter or picks "Look up this address".

  const KIND_LABEL = { city: "City", town: "Town", community: "Community", zip: "ZIP code", county: "County" };
  // For matching: accents, capitals and punctuation removed ("St. John" and "st john" match)
  const fold = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

  function loadPlaces() {
    state.placeIndex ??= loadJSON("data/places.json")
      .then((data) => data.places.map((p) => ({ ...p, key: fold(p.name) })))
      .catch(() => []);
    return state.placeIndex;
  }

  const placeName = (p) => (p.kind === "zip" ? `ZIP ${p.name}` : p.name);
  const shareText = (pct) => (pct < 1 ? "Under 1%" : `${pct}%`);
  const districtList = (p) => {
    const ns = p.districts.map(([n]) => n);
    return ns.length === 1 ? `District ${ns[0]}` : `Districts ${ns.slice(0, 4).join(", ")}${ns.length > 4 ? ` +${ns.length - 4}` : ""}`;
  };

  // Up to 8 suggestions for what's typed so far, best first
  async function suggestions(text) {
    const q = fold(text);
    if (!q) return [];
    const out = [];
    const number = q.match(/^(?:district |ld )?(\d{1,2})$/);
    if (number && state.districts.has(Number(number[1]))) {
      const n = Number(number[1]);
      out.push({ kind: "district", n, label: `District ${n}`, meta: state.districts.get(n).legislators.map((l) => l.name).join(", ") });
    }
    const places = await loadPlaces();
    if (/^\d{3,5}$/.test(q)) {
      for (const p of places) if (p.kind === "zip" && p.key.startsWith(q) && out.length < 8) out.push({ kind: "place", place: p });
    } else if (q.length >= 2 && !/^\d/.test(q)) {
      const starts = [];
      const words = [];
      for (const p of places) {
        if (p.kind === "zip") continue;
        if (p.key.startsWith(q)) starts.push(p);
        else if (p.key.includes(` ${q}`)) words.push(p); // "lake" finds "Moses Lake"
      }
      // places.json is sorted by population, so bigger places come first; but "Spokane" means the city
      // more often than the county, so counties follow the cities and towns that match
      const byKind = (list) => [...list.filter((p) => p.kind !== "county"), ...list.filter((p) => p.kind === "county")];
      for (const p of [...byKind(starts), ...byKind(words)].slice(0, 6)) out.push({ kind: "place", place: p });
      for (const leg of state.roster.values()) {
        if (out.length >= 8) break;
        if (fold(leg.name).split(" ").some((w) => w.startsWith(q)) || fold(leg.name).startsWith(q)) {
          out.push({ kind: "legislator", leg, label: leg.name, meta: `${leg.chamber === "Senate" ? "Senator" : "Representative"} · District ${leg.district}` });
        }
      }
    }
    // Anything that might be an address: offer to look it up (always last)
    if (q.length >= 4 && ((/\d/.test(q) && /[a-z]/.test(q)) || out.length === 0)) {
      out.push({ kind: "address", text: text.trim(), label: `Look up “${text.trim()}”`, meta: "Street address" });
    }
    return out.slice(0, 8);
  }

  function choose(s) {
    stopTour();
    if (s.kind === "district") { state.place = null; select(s.n); setStatus(`Showing District ${s.n}.`); }
    else if (s.kind === "legislator") { state.place = null; select(s.leg.district); setStatus(`${s.leg.name} represents District ${s.leg.district}.`); }
    else if (s.kind === "place") showPlaceDistricts(s.place);
    else lookUpAddress(s.text);
  }

  // A city, ZIP code or county: light up every district it falls in. With only one, go straight there.
  function showPlaceDistricts(p) {
    state.place = p;
    state.youAreHere = p.at;
    drawYouAreHere();
    if (p.districts.length === 1) {
      select(p.districts[0][0]);
      setStatus(`${placeName(p)} is entirely in District ${p.districts[0][0]}. The dot marks the middle of where its residents live.`);
      return;
    }
    state.selected = null;
    state.previewed = null;
    highlightHover();
    highlightSelected();
    state.focus = { kind: "place", place: p };
    restyle();
    renderPanel();
    goToDistricts(p.districts.map(([n]) => n));
    setParam("d", null);
    setStatus(`${placeName(p)} is split among ${p.districts.length} districts. Type your street address to find your exact one, or pick a district.`);
  }

  // The search box: a combobox (ARIA pattern) with a list of suggestions under it
  function wireSearch() {
    const input = document.getElementById("find-input");
    const list = document.getElementById("find-suggestions");
    let items = [];
    let active = -1;
    let typed = 0;

    const close = () => {
      list.hidden = true;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
      active = -1;
    };
    const highlight = (i) => {
      active = i;
      [...list.children].forEach((li, j) => li.setAttribute("aria-selected", String(j === i)));
      if (i >= 0) input.setAttribute("aria-activedescendant", list.children[i].id);
      else input.removeAttribute("aria-activedescendant");
    };
    const pick = (i) => {
      const s = items[i];
      if (!s) return;
      input.value = s.kind === "place" ? placeName(s.place) : s.kind === "address" ? s.text : s.label;
      close();
      choose(s);
    };

    const row = (s, i) => {
      let label = s.label;
      let meta = s.meta;
      if (s.kind === "place") {
        const p = s.place;
        label = p.kind === "zip" ? `${p.name}${p.town ? ` · ${p.town}` : ""}` : p.name;
        meta = `${KIND_LABEL[p.kind]}${p.kind !== "county" ? ` · ${p.county}` : ""} · ${districtList(p)}`;
      }
      const li = el("li", { id: `find-option-${i}`, role: "option", class: `suggestion suggestion-${s.kind}`, "aria-selected": "false" },
        el("span", { class: "suggestion-label" }, label),
        el("span", { class: "suggestion-meta" }, meta));
      li.addEventListener("mousedown", (event) => { event.preventDefault(); pick(i); }); // before the input loses focus
      li.addEventListener("mousemove", () => { if (active !== i) highlight(i); });
      return li;
    };

    input.addEventListener("focus", loadPlaces, { once: true });
    input.addEventListener("input", async () => {
      const run = ++typed;
      const found = await suggestions(input.value);
      if (run !== typed) return; // a newer keystroke already answered
      items = found;
      list.replaceChildren(...items.map(row));
      list.hidden = items.length === 0;
      input.setAttribute("aria-expanded", String(!list.hidden));
      highlight(items.length && items[0].kind !== "address" ? 0 : -1);
    });
    input.addEventListener("keydown", (event) => {
      if (list.hidden) return;
      if (event.key === "ArrowDown") { event.preventDefault(); highlight((active + 1) % items.length); }
      else if (event.key === "ArrowUp") { event.preventDefault(); highlight((active - 1 + items.length) % items.length); }
      else if (event.key === "Escape") close();
    });
    input.addEventListener("blur", () => setTimeout(close, 100));

    document.getElementById("find-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!list.hidden && active >= 0) { pick(active); return; }
      close();
      const text = input.value.trim();
      if (!text) return;
      const found = await suggestions(text);
      const exact = found.find((s) => s.kind === "place" && fold(s.place.name) === fold(text))
        || found.find((s) => s.kind === "district" || (s.kind === "legislator" && fold(s.leg.name) === fold(text)));
      if (exact) choose(exact);
      else if (found[0] && found[0].kind !== "address" && !/\d/.test(text)) choose(found[0]);
      else lookUpAddress(text);
    });
  }

  async function lookUpAddress(text) {
    stopTour();
    state.place = null;
    setStatus("Looking up that address…");
    try {
      const results = await locator.addressToLocations(GEOCODER, {
        address: { SingleLine: text },
        maxLocations: 1,
        countryCode: "USA",
        searchExtent: WA_EXTENT,
        outSpatialReference: { wkid: 4326 },
      });
      if (!results.length || results[0].score < 80) {
        setStatus(`We couldn't find "${text}". Try a street address with the city, a city or ZIP code, or a legislator's name.`);
        return;
      }
      showPlace(results[0].location.x, results[0].location.y, results[0].address);
    } catch {
      setStatus("The address lookup isn't responding. Try a district number or a legislator's name.");
    }
  }

  function locate() {
    stopTour();
    if (!navigator.geolocation) {
      setStatus("Your browser can't share its location. Try typing your address instead.");
      return;
    }
    setStatus("Finding your location… It stays in your browser and is never sent to us.");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => showPlace(coords.longitude, coords.latitude, "Your location"),
      () => setStatus("We couldn't get your location. Check your browser's permission, or type your address instead."),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 }
    );
  }

  // ---------- Legend ----------

  function renderLegend() {
    const legend = document.getElementById("map-legend");
    const swatch = (color, text) => el("li", {}, el("span", { class: "swatch", style: `background: ${color}` }), text);
    const lineKey = (color, text, dashed) => el("li", {}, el("span", { class: `line-key${dashed ? " dashed" : ""}`, style: `color: ${color}` }), text);
    const height = hasHeight()
      ? el("p", { class: "legend-height" },
          el("span", { class: `height-icon${spikes() ? " spike-icon" : ""}`, "aria-hidden": "true" }),
          `${spikes() ? "Spike height" : "Height"} shows ${state.extrude === "money" ? "money raised" : "the share from individual donors"}: twice as tall means twice as much.`)
      : null;
    const f = state.focus;

    if (f && f.kind === "place") {
      fill(legend,
        el("p", { class: "legend-title" }, `Districts that include ${placeName(f.place)}`,
          el("span", { class: "legend-note" }, " · hover one to see its share of the residents")),
        el("ul", { class: "legend-items" },
          swatch(CFG.colors.focus, plural(f.place.districts.length, "district")),
          swatch(CFG.colors.dimmed, "Other districts")),
        height);
      return;
    }

    if (f && f.kind === "donor") {
      const donor = state.donors.get(f.id);
      fill(legend,
        el("p", { class: "legend-title" }, `Where ${donor.name} is a top-ten donor`),
        el("ul", { class: "legend-items" },
          swatch(CFG.colors.focus, `${plural(donor.districts.size, "district")}, ${plural(donor.legislators.size, "legislator")} funded`),
          swatch(CFG.colors.dimmed, "Not among the top ten here")),
        height);
      return;
    }
    if (f && f.kind === "legislator") {
      const leg = state.roster.get(f.id);
      fill(legend,
        el("p", { class: "legend-title" }, `Legislators who share the most donors with ${leg.name}`,
          el("span", { class: "legend-note" }, " · thicker lines mean more donors in common")),
        el("ul", { class: "legend-items" },
          lineKey(CFG.colors.allDem, "Democrat"),
          lineKey(CFG.colors.allRep, "Republican"),
          lineKey(CFG.colors.crossParty, "Other party from " + leg.name.split(" ").slice(-1)[0], true),
          swatch(CFG.colors.focus, "Their districts")),
        height);
      return;
    }

    const anyMissing = [...state.districts.values()].some((d) =>
      state.shade === "party" ? !delegationKey(d) : state.shade !== "plain" && measure(d, state.shade) === null);
    const missing = anyMissing ? swatch(CFG.colors.noData, "No data yet") : null;

    if (state.shade === "plain") {
      fill(legend, el("p", { class: "legend-title" }, "Hover or tap a district to see who represents it."), height);
    } else if (state.shade === "party") {
      fill(legend,
        el("p", { class: "legend-title" }, "Party of the district's senator and two representatives"),
        el("ul", { class: "legend-items" }, PARTY_CLASSES.map((c) => swatch(c.color(), c.label)), missing),
        height);
    } else {
      const isMoney = state.shade === "money";
      const fmt = (v) => (isMoney ? money(v) : percent(v));
      const cuts = breaks(state.shade);
      const items = stepColors(cuts).map((color, i) => swatch(color,
        cuts.length === 0 ? "Districts with data"
          : i === 0 ? `Under ${fmt(cuts[0])}`
            : i === cuts.length ? `${fmt(cuts[i - 1])} or more`
              : `${fmt(cuts[i - 1])} to ${fmt(cuts[i])}`));
      fill(legend,
        el("p", { class: "legend-title" },
          isMoney ? "Money raised by the district's three campaigns" : "Share of the money that came from individual donors",
          el("span", { class: "legend-note" }, " · darker is more; each shade holds about the same number of districts")),
        el("ul", { class: "legend-items" }, items, missing),
        height);
    }
  }

  function renderShadeOptions() {
    const box = document.getElementById("shade-options");
    box.replaceChildren(...SHADES.map((s) => {
      const input = el("input", { type: "radio", name: "shade", id: `shade-${s.id}`, value: s.id });
      input.checked = s.id === state.shade;
      input.addEventListener("change", () => {
        state.shade = s.id;
        state.focus = null;
        setParam("shade", s.id);
        restyle();
        renderPanel();
      });
      return el("span", {}, input, el("label", { for: `shade-${s.id}` }, s.label));
    }));
  }

  // ---------- Side panel ----------

  function shortRole(leg) {
    return leg.chamber === "Senate" ? "Sen." : "Rep.";
  }

  function memberLine(leg, { interactive }) {
    const tiesOn = state.focus && state.focus.kind === "legislator" && state.focus.id === leg.id;
    return el("li", { class: `member party-${leg.party}`, "data-leg": leg.id },
      el("span", { class: "member-role" }, leg.chamber === "Senate" ? "Senator" : "Representative"),
      el("a", { href: `legislator.html?id=${encodeURIComponent(leg.id)}`, class: "member-name" }, leg.name),
      partyTag(leg.party),
      interactive
        ? el("button", { type: "button", class: "chip", "data-ties": leg.id, "aria-pressed": String(tiesOn) },
          tiesOn ? "Hide donor ties" : "Donor ties")
        : null
    );
  }

  function donorRow(donor, members) {
    const on = state.focus && state.focus.kind === "donor" && state.focus.id === donor.donor_id;
    const reach = state.donors.get(donor.donor_id);
    const funded = new Set(donor.funded || []);
    return el("li", {},
      el("button", {
        type: "button", class: "donor-button", "data-donor": donor.donor_id, "aria-pressed": String(on),
        "data-funded": [...funded].join(" ")
      },
        el("span", { class: "donor-line" },
          el("span", { class: "donor-name" }, donor.name),
          el("span", { class: "donor-amount" }, money(donor.amount))),
        el("span", { class: "donor-meta" },
          el("span", { class: "swatch", style: `background: ${donorTypeColor(donor.type)}` }),
          donor.type,
          el("span", { class: "dots", "aria-label": `Gave to ${members.filter((m) => funded.has(m.id)).map((m) => m.name).join(", ")}` },
            members.map((m) => el("span", {
              class: `dot party-${m.party}${funded.has(m.id) ? " on" : ""}`,
              title: `${shortRole(m)} ${m.name}${funded.has(m.id) ? "" : " (didn't receive)"}`,
            }))),
          reach && reach.districts.size > 1 ? el("span", { class: "reach" }, `top donor in ${reach.districts.size} districts`) : null
        )
      )
    );
  }

  function focusBlock() {
    const f = state.focus;
    if (!f) return null;
    if (f.kind === "donor") {
      const donor = state.donors.get(f.id);
      const parties = new Set([...donor.legislators].map((id) => state.roster.get(id)?.party).filter(Boolean));
      return el("div", { class: "focus-block" },
        el("p", { class: "panel-kicker" }, "Following the money"),
        el("p", {}, el("strong", {}, donor.name), ` is one of the top ten donors in ${plural(donor.districts.size, "district")}, `,
          `giving to ${plural(donor.legislators.size, "legislator")}`,
          parties.size > 1 ? " in both parties." : "."),
        el("button", { type: "button", class: "link-button", "data-clear-focus": "" }, "Clear and go back to the district"));
    }
    const leg = state.roster.get(f.id);
    return el("div", { class: "focus-block" },
      el("p", { class: "panel-kicker" }, "Shared donors"),
      el("p", {}, el("strong", {}, leg.name), " shares the most donors with:"),
      el("ol", { class: "ties" }, f.ties.map((t) =>
        el("li", {},
          el("span", { class: `tie-swatch${t.cross_party ? " cross" : ""}`, style: `background: ${t.cross_party ? CFG.colors.crossParty : partyColor(t.party)}` }),
          el("a", { href: `legislator.html?id=${encodeURIComponent(t.id)}` }, t.name),
          ` (${t.party}, `,
          el("button", { type: "button", class: "link-button", "data-district": t.district }, `District ${t.district}`),
          `) · ${t.shared_donors} shared`,
          t.cross_party ? el("span", { class: "tag tag-cross" }, "Other party") : null
        ))),
      el("button", { type: "button", class: "link-button", "data-clear-focus": "" }, "Clear and go back to the district"));
  }

  function renderPanel() {
    const panel = document.getElementById("district-panel");
    if (!state.selected && state.focus && state.focus.kind === "place") {
      fill(panel, placePanel(state.focus.place));
      return;
    }
    const n = state.selected ?? state.previewed;
    const d = state.districts.get(n);
    if (!d) {
      fill(panel, overviewPanel());
      return;
    }
    const fromPlace = state.selected === n && state.place && state.place.districts.length > 1
      && state.place.districts.find(([m]) => m === n);
    const isSelected = state.selected === n;
    const total = d.money ? d.money.total_raised : null;
    const share = individualsShare(d);
    const donors = (d.money && d.money.top_donors) || [];

    fill(panel,
      fromPlace
        ? el("button", { type: "button", class: "link-button back-to-place", "data-back-to-place": "" },
            `← All ${state.place.districts.length} districts in ${placeName(state.place)}`)
        : null,
      el("div", { class: "panel-head" },
        el("span", { class: "panel-number", "aria-hidden": "true" }, n),
        el("div", {},
          el("p", { class: "panel-kicker" }, isSelected ? "Selected district" : "District"),
          el("h2", {}, `Legislative District ${n}`),
          el("p", { class: "panel-area" }, fromPlace
            ? `${shareText(fromPlace[1])} of ${placeName(state.place)}'s residents live here`
            : `${d.props.area_sq_mi.toLocaleString("en-US")} square miles · borders ${d.props.neighbors.length} districts`)
        )
      ),
      isSelected ? focusBlock() : null,
      d.legislators.length
        ? el("ul", { class: "members" }, d.legislators.map((l) => memberLine(l, { interactive: isSelected })))
        : el("p", { class: "panel-empty" }, "Legislators for this district aren't in the data yet."),
      total !== null
        ? el("div", { class: "panel-money" },
          el("p", { class: "panel-label" }, "Raised by these three campaigns"),
          el("p", { class: "panel-figure" }, money(total)),
          splitBar(d.money.by_type),
          el("p", { class: "panel-note" }, share !== null ? `${percent(share)} came from individual donors.` : ""))
        : null,
      isSelected && donors.length
        ? el("div", { class: "panel-donors" },
          el("h3", {}, "Top donors"),
          el("p", { class: "panel-note" }, "Dots show which of the three each one gave to. Click a donor to see where else it gives."),
          el("ul", { class: "donor-list" }, donors.map((donor) => donorRow(donor, d.legislators))))
        : null,
      el("a", { class: "button", href: `district.html?d=${n}` }, `Open the District ${n} profile`),
      isSelected
        ? el("button", { type: "button", class: "link-button", "data-clear-selection": "" }, "Back to the whole state")
        : el("p", { class: "panel-hint" }, "Click the district to fly in and see its donors.")
    );
  }

  // One listener for everything clickable in the panel
  function wirePanel() {
    const panel = document.getElementById("district-panel");
    panel.addEventListener("click", (event) => {
      const t = event.target.closest("button");
      if (!t) return;
      if (t.dataset.donor) focusDonor(t.dataset.donor);
      else if (t.dataset.ties) focusLegislator(t.dataset.ties);
      else if (t.dataset.district) select(Number(t.dataset.district));
      else if ("clearFocus" in t.dataset) clearFocus();
      else if ("backToPlace" in t.dataset) showPlaceDistricts(state.place);
      else if ("clearSelection" in t.dataset) { stopTour(); clearSelection(); goHome(); }
    });
    // Hovering or focusing a donor marks the legislators it gave to
    const mark = (event) => {
      const row = event.target.closest(".donor-button");
      const funded = new Set(row ? row.dataset.funded.split(" ") : []);
      for (const li of panel.querySelectorAll(".member")) li.classList.toggle("funded", funded.has(li.dataset.leg));
    };
    panel.addEventListener("mouseover", mark);
    panel.addEventListener("focusin", mark);
    panel.addEventListener("mouseleave", () => mark({ target: panel }));
  }

  // A city, ZIP code or county that spans several districts: each district, its share of the residents,
  // and who represents it
  function placePanel(p) {
    const people = p.pop.toLocaleString("en-US");
    return [
      el("p", { class: "panel-kicker" }, `${KIND_LABEL[p.kind]}${p.kind !== "county" ? ` · ${p.county}` : ""}`),
      el("h2", {}, p.kind === "zip" && p.town ? `ZIP ${p.name} (${p.town})` : placeName(p)),
      el("p", { class: "panel-area" }, `${people} residents in ${plural(p.districts.length, "district")}`),
      el("ol", { class: "place-districts" }, p.districts.map(([n, pct]) => {
        const d = state.districts.get(n);
        return el("li", {},
          el("button", { type: "button", class: "place-district", "data-district": n },
            el("span", { class: "place-number", "aria-hidden": "true" }, n),
            el("span", { class: "place-body" },
              el("span", { class: "place-line" },
                el("strong", {}, `District ${n}`),
                el("span", { class: "place-share" }, `${shareText(pct)} of residents`)),
              el("span", { class: "place-bar", "aria-hidden": "true" }, el("span", { style: `width: ${Math.max(pct, 1)}%` })),
              el("span", { class: "place-members" }, d.legislators.map((l) => `${l.name} (${l.party})`).join(" · ")))));
      })),
      el("p", { class: "panel-note" },
        "Not sure which is yours? Type your street address in the search box: it finds your exact district. ",
        "Shares count where people live (2020 Census), not land area."),
      el("button", { type: "button", class: "link-button", "data-clear-focus": "" }, "Clear and show the whole state"),
    ];
  }

  function overviewPanel() {
    const all = [...state.roster.values()];
    const count = (chamber, party) => all.filter((l) => l.chamber === chamber && l.party === party).length;
    const row = (chamber) => el("li", {},
      el("span", { class: "panel-label" }, chamber),
      el("span", {}, el("span", { class: "party party-D" }, `${count(chamber, "D")} D`), " · ",
        el("span", { class: "party party-R" }, `${count(chamber, "R")} R`))
    );
    const widest = [...state.donors.values()].sort((a, b) => b.districts.size - a.districts.size)[0];
    return [
      el("p", { class: "panel-kicker" }, "How to use the map"),
      el("h2", {}, "49 districts, 147 legislators"),
      el("ul", { class: "how-to" },
        el("li", {}, "Hover a district to see who represents it."),
        el("li", {}, "Click it to fly in and see its top donors."),
        el("li", {}, "Click a donor to light up everywhere it gives, or \"Donor ties\" to see who shares a legislator's donors."),
        el("li", {}, "Don't know your district? Search for your city, town or ZIP code."),
        el("li", {}, "In 3D, hold right-click (or Ctrl) and drag to tilt and spin.")
      ),
      all.length ? el("div", { class: "panel-money" },
        el("p", { class: "panel-label" }, "The Legislature, 2026 session"),
        el("ul", { class: "chamber-counts" }, row("Senate"), row("House"))
      ) : null,
      widest ? el("div", { class: "panel-money" },
        el("p", { class: "panel-label" }, "Widest-reaching donor"),
        el("p", {}, el("strong", {}, widest.name), ` is a top-ten donor in ${plural(widest.districts.size, "district")}.`)
      ) : null,
    ];
  }

  // ---------- List view (the keyboard and screen-reader route to every district) ----------

  function renderList() {
    const container = document.getElementById("district-list");

    if (!container) return;

    const tiles = [...state.districts.values()].map((d) =>
      el("li", { class: "district-tile" },
        el("a", { href: `district.html?d=${d.n}`, "aria-label": `District ${d.n}` },
          el("span", { class: "number", "aria-hidden": "true" }, d.n),
          el("span", { class: "members" },
            d.legislators.length
              ? d.legislators.map((m, i) => [i ? el("br") : null, `${m.name} (${m.party})`])
              : "Legislators coming soon")
        )
      )
    );
    container.replaceChildren(el("ul", { class: "district-grid" }, tiles));
  }

  function showLoading() { document.getElementById("map-loading").hidden = false; }
  function hideLoading() { document.getElementById("map-loading").hidden = true; }

  // ---------- Start ----------

  (async () => {
    try {
      const [geo, outline, roster] = await Promise.all([
        loadJSON("data/districts.geojson"),
        loadJSON("data/washington.geojson"),
        loadJSON("data/legislators.json"),
      ]);
      state.outline = outline;
      const order = { Senate: 0, House: 1 };
      for (const leg of roster.legislators) state.roster.set(leg.id, leg);
      for (const feature of geo.features) {
        const n = feature.properties.district;
        state.districts.set(n, {
          n,
          props: feature.properties,
          geometry: feature.geometry,
          legislators: roster.legislators.filter((l) => l.district === n).sort((a, b) => order[a.chamber] - order[b.chamber]),
          money: null,
          oid: null,
        });
      }
      const moneyResults = await Promise.all([...state.districts.keys()].map(async (n) => [n, await fetchOptional(`data/districts/${n}.json`)]));
      for (const [n, data] of moneyResults) state.districts.get(n).money = data;
      buildDonorIndex();

      // Settings in the page address win over map-config.js
      const shade = getParam("shade");
      if (SHADES.some((s) => s.id === shade)) state.shade = shade;
      const start = Number(getParam("d"));
      if (state.districts.has(start)) state.selected = start;
      const viewParam = getParam("view");
      const kind = ["2d", "3d"].includes(viewParam) ? viewParam
        : window.innerWidth < CFG.phoneWidth ? "2d" : CFG.view;

      renderShadeOptions();
      // A link back to a district (index.html?d=22) goes straight to the map
      if (state.selected) document.getElementById("explore").scrollIntoView();
      renderList();
      renderPanel();
      wirePanel();
      wireSearch();
      wireWheel();
      wireFindButton();
      document.getElementById("locate").addEventListener("click", locate);
      document.getElementById("tour").addEventListener("click", runTour);

      state.layer = buildLayer(geo);
      state.map = new EsriMap({ layers: [state.layer] });
      setBasemap(state.basemap);
      await showView(kind, { intro: true });
      // Fetch the search data (and, on wider screens, the 3D code) while the visitor looks at the map,
      // so the first suggestion and the first switch to 3D don't wait for a download
      const whenIdle = window.requestIdleCallback || setTimeout;
      whenIdle(loadPlaces);
      if (window.innerWidth > CFG.phoneWidth) whenIdle(preload3d, { timeout: 8000 });
    } catch (error) {
      console.error(error);
      hideLoading();
      setStatus(`The map couldn't load (${error.message}). You can still pick a district from the list below.`);
    }
  })();
});
