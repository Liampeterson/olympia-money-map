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
//   search                -> a district number, a legislator's name, or a street address
//   "Use my location"     -> finds your district (your location never leaves the browser)
//   "Take a tour"         -> flies through the districts that raised the most
//   2D | 3D, basemap and height controls sit in the map's top-right corner
//
// Page addresses: index.html?d=36  ?shade=money  ?view=2d  (combine them with &)
// Reads data/districts.geojson, data/washington.geojson, data/legislators.json, data/districts/<n>.json
// and, on demand, data/legislators/<id>.json (for the shared-donor lines).
// Needs js/map-shared.js (ring conversion, the Washington-only cover) loaded first.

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
  youAreHere: null,       // [lng, lat]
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
  "esri/views/SceneView",
  "esri/Basemap",
  "esri/layers/TileLayer",
  "esri/layers/FeatureLayer",
  "esri/layers/GraphicsLayer",
  "esri/layers/ElevationLayer",
  "esri/Ground",
  "esri/Graphic",
  "esri/Color",
  "esri/geometry/Extent",
  "esri/rest/locator",
  "esri/core/reactiveUtils",
  "esri/geometry/support/webMercatorUtils",
], (esriConfig, EsriMap, MapView, SceneView, Basemap, TileLayer, FeatureLayer, GraphicsLayer, ElevationLayer, Ground,
    Graphic, Color, Extent, locator, reactiveUtils, webMercatorUtils) => {

  if (CFG.apiKey) esriConfig.apiKey = CFG.apiKey;

  const extentOf = ([xmin, ymin, xmax, ymax]) => new Extent({ xmin, ymin, xmax, ymax, spatialReference: { wkid: 4326 } });
  const WA_EXTENT = extentOf(CFG.extent);
  const PUGET_EXTENT = extentOf(CFG.pugetSound);

  function withAlpha(css, alpha) {
    const color = new Color(css);
    color.a = alpha;
    return color;
  }

  const is3d = () => Boolean(state.view) && state.view.type === "3d";
  const extruded = () => is3d() && state.extrude !== "none";

  // ---------- Basemaps ----------

  // The basemap holds only the imagery; its place names go in an ordinary layer (state.places) that sits
  // under the Washington-only cover. Layer order, bottom to top: districts, place names, cover and border.
  function makeBasemap(name) {
    const def = CFG.basemaps[name];
    if (!def) return name; // an Esri style name such as "arcgis/community" (needs apiKey)
    return new Basemap({ baseLayers: [new TileLayer({ url: def.base })], title: def.label });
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
    if (extruded()) {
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

  // While a donor or legislator is chosen, its districts are lit and the rest fade back
  function focusDistricts() {
    const f = state.focus;
    if (!f) return null;
    if (f.kind === "donor") return [...state.donors.get(f.id).districts];
    return [state.roster.get(f.id).district, ...f.ties.map((t) => t.district)];
  }

  function buildRenderer() {
    let renderer;
    const lit = focusDistricts();
    if (lit) {
      renderer = {
        type: "unique-value",
        valueExpression: `IIf(Includes([${[...new Set(lit)].join(",")}], $feature.district), "in", "out")`,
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

    if (extruded()) {
      // Height is proportional to the value: twice the money, twice as tall
      renderer.visualVariables = [{
        type: "size",
        valueExpression: `var v = $feature.${FIELD[state.extrude]}; IIf(IsEmpty(v), 0, v)`,
        stops: [{ value: 0, size: CFG.minHeight }, { value: extrudeMax(), size: CFG.maxHeight }],
      }];
    }
    return renderer;
  }

  function extrudeMax() {
    const values = [...state.districts.values()].map((d) => measure(d, state.extrude)).filter((v) => v !== null);
    return Math.max(...values, 1);
  }

  // Height (meters) of a district's block in 3D, so lines can start from its roof
  function blockHeight(n) {
    if (!extruded()) return 0;
    const v = measure(state.districts.get(n), state.extrude) || 0;
    return CFG.minHeight + (v / extrudeMax()) * (CFG.maxHeight - CFG.minHeight);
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
      if (extruded()) {
        symbol.verticalOffset = { screenLength: 30, maxWorldLength: 60000, minWorldLength: 4000 };
        symbol.callout = { type: "line", size: 0.75, color: halo };
      }
      return [{ labelExpressionInfo: { expression: "Text($feature.district)" }, labelPlacement: "above-center", symbol }];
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
    renderLegend();
    drawTies();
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

  async function makeView(kind, { intro = false } = {}) {
    stopTour();
    const old = state.view;
    const lastExtent = old && old.ready ? old.extent.clone() : null;
    if (old) {
      old.map = null; // keep the map and its layers; only the view is replaced
      old.destroy();
    }
    state.hoverHandle = state.selectHandle = state.layerView = null;
    showLoading();

    const common = { container: "map", map: state.map, popupEnabled: false };
    const view = kind === "3d"
      ? new SceneView({
          ...common,
          qualityProfile: "high",
          environment: { atmosphereEnabled: false, starsEnabled: false, background: skyColor(), lighting: { type: "virtual" } },
          constraints: { tilt: { mode: "manual", max: CFG.maxTilt } },
        })
      : new MapView({ ...common, extent: WA_EXTENT, constraints: { snapToZoom: false, rotationEnabled: false } });
    state.view = view;
    view.padding = framePadding();
    setHighlightColor(view);
    addControls(view);
    wireEvents(view);
    restyle();

    await view.when();
    state.layerView = await view.whenLayerView(state.layer);
    view.padding = framePadding(); // again, now the legend has its content
    const home = await keepInWashington(view);
    hideLoading();

    if (state.selected) {
      highlightSelected();
      goToDistrict(state.selected, { instant: !intro });
    } else if (intro && CFG.introFlight && !prefersReducedMotion()) {
      // Start high above the state, looking straight down and turned a little, then settle into place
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
    drawTies();
  }

  // Leave room for the floating column on the right (panel above, legend below), so "fit the state"
  // means fit it in the part of the map you can actually see
  function framePadding() {
    const map = document.getElementById("map");
    const panel = document.getElementById("district-panel");
    const legend = document.getElementById("map-legend");
    // The panel stops above the legend; CSS reads the legend's height from this variable
    document.querySelector(".map-layout").style.setProperty("--legend-space", `${legend.offsetHeight}px`);
    if (map.clientWidth <= CFG.phoneWidth) return { top: 0, left: 0, right: 0, bottom: 0 };
    const floating = getComputedStyle(panel).position === "absolute";
    return { top: 40, left: 0, right: floating ? panel.offsetWidth + 24 : 0, bottom: 0 };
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

  // The panel floats over the map on wide screens and moves below it on narrow ones
  const resized = new ResizeObserver(() => {
    if (state.view && !state.view.destroyed) state.view.padding = framePadding();
  });
  for (const id of ["map", "map-legend"]) resized.observe(document.getElementById(id));

  function goToTarget(target, { instant = false, seconds = CFG.zoomSeconds, tilt, heading } = {}) {
    const goal = is3d() ? { target, tilt: tilt ?? CFG.tilt, heading: heading ?? CFG.heading } : { target };
    const animate = !instant && !prefersReducedMotion();
    return state.view.goTo(goal, { animate, duration: seconds * 1000, easing: "in-out-cubic" }).catch(() => {});
  }

  function goHome(options = {}) {
    return goToTarget(WA_EXTENT, { tilt: 38, heading: 0, ...options });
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
        else frame.requestFullscreen().catch(() => {});
      }
    });
    view.ui.add(buttons, "top-left");

    if (!CFG.showStyleControls) return;

    const basemapSelect = el("select", { id: "basemap-select" },
      Object.entries(CFG.basemaps).map(([id, b]) => el("option", { value: id }, b.label)));
    basemapSelect.value = state.basemap in CFG.basemaps ? state.basemap : Object.keys(CFG.basemaps)[0];
    basemapSelect.addEventListener("change", () => {
      setBasemap(basemapSelect.value);
      restyle(); // label colors flip on dark basemaps
    });

    const heightSelect = el("select", { id: "height-select", disabled: view.type !== "3d" },
      HEIGHTS.map((h) => el("option", { value: h.id }, h.label)));
    heightSelect.value = state.extrude;
    heightSelect.addEventListener("change", () => { state.extrude = heightSelect.value; restyle(); });

    const toggle = el("div", { class: "view-toggle", role: "group", "aria-label": "Map type" },
      ["2d", "3d"].map((kind) => {
        const b = el("button", { type: "button", "aria-pressed": String(kind === view.type) }, kind.toUpperCase());
        b.addEventListener("click", () => {
          if (kind === state.view.type) return;
          setParam("view", kind);
          makeView(kind);
        });
        return b;
      })
    );

    const more = el("details", { class: "map-style-more" },
      el("summary", {}, "Map style"),
      el("label", { for: "basemap-select" }, "Basemap"),
      basemapSelect,
      el("label", { for: "height-select" }, "Height (3D only)"),
      heightSelect
    );
    more.open = state.styleOpen ?? false;
    more.addEventListener("toggle", () => { state.styleOpen = more.open; });
    view.ui.add(el("div", { class: "esri-widget map-style" }, toggle, more), "top-right");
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
        .catch(() => {})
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
    if (!d || !state.selected || n === state.selected) {
      tip.hidden = true;
      return;
    }
    const donor = state.focus && state.focus.kind === "donor" ? state.donors.get(state.focus.id) : null;
    fill(tip,
      el("strong", {}, `District ${n}`),
      d.legislators.map((l) => el("span", { class: `tip-member party-${l.party}` }, `${l.name} (${l.party})`)),
      donor && donor.districts.has(n) ? el("span", { class: "tip-note" }, `${donor.name} is a top donor here`) : null,
      el("span", { class: "tip-note" }, "Click to switch to this district")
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
    renderPanel();
    goToDistricts([leg.district, ...ties.map((t) => t.district)]);
    const cross = ties.filter((t) => t.cross_party).length;
    setStatus(`Lines join ${leg.name} to the ${plural(ties.length, "legislator")} sharing the most donors with them${cross ? `, ${cross} from the other party` : ""}.`);
  }

  function clearFocus() {
    state.focus = null;
    restyle();
    renderPanel();
    setStatus("");
    if (state.selected) goToDistrict(state.selected);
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

  function drawTies() {
    const view = state.view;
    if (!view) return;
    view.graphics.removeMany(view.graphics.filter((g) => g.attributes && g.attributes.kind === "tie"));
    const f = state.focus;
    if (!f || f.kind !== "legislator") return;
    const home = state.roster.get(f.id).district;
    const most = Math.max(...f.ties.map((t) => t.shared_donors), 1);
    for (const t of f.ties) {
      if (t.district === home) continue; // a colleague from the same district: listed in the panel
      const color = t.cross_party ? CFG.colors.crossParty : partyColor(t.party);
      const width = CFG.network.minWidth + (t.shared_donors / most) * (CFG.network.maxWidth - CFG.network.minWidth);
      const path = arcPath(labelPoint(home), labelPoint(t.district), blockHeight(home) + 800, blockHeight(t.district) + 800);
      const line = is3d()
        ? { type: "line-3d", symbolLayers: [{ type: "line", material: { color: withAlpha(color, 0.9) }, size: width, cap: "round" }] }
        : { type: "simple-line", color: withAlpha(color, 0.85), width, cap: "round", style: t.cross_party ? "short-dash" : "solid" };
      view.graphics.add(new Graphic({
        geometry: { type: "polyline", paths: [path], hasZ: is3d(), spatialReference: { wkid: 4326 } },
        symbol: line,
        attributes: { kind: "tie" },
      }));
      const end = path[path.length - 1];
      view.graphics.add(new Graphic({
        geometry: { type: "point", x: end[0], y: end[1], z: is3d() ? end[2] : undefined, spatialReference: { wkid: 4326 } },
        symbol: { type: "simple-marker", color, size: 9, outline: { color: "white", width: 1.5 } },
        attributes: { kind: "tie" },
      }));
    }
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

  async function find(query) {
    stopTour();
    const text = query.trim();
    if (!text) return;
    const legislators = [...state.roster.values()];

    const number = text.match(/^(?:district\s*|ld\s*)?(\d{1,2})$/i) || text.match(/District (\d{1,2})\)$/);
    if (number) {
      const n = Number(number[1]);
      if (state.districts.has(n)) {
        select(n);
        setStatus(`Showing District ${n}.`);
      } else {
        setStatus("Washington's districts are numbered 1 to 49.");
      }
      return;
    }

    const lower = text.toLowerCase();
    const matches = legislators.filter((l) => l.name.toLowerCase().includes(lower));
    if (matches.length === 1) {
      select(matches[0].district);
      setStatus(`${matches[0].name} represents District ${matches[0].district}.`);
      return;
    }
    if (matches.length > 1) {
      setStatus(`${matches.length} legislators match: ${matches.slice(0, 5).map((l) => `${l.name} (District ${l.district})`).join(", ")}${matches.length > 5 ? "…" : ""}. Pick one from the list.`);
      return;
    }

    // Otherwise treat it as an address or a place name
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
        setStatus(`We couldn't find "${text}". Try a street address with the city, a district number, or a legislator's name.`);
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
    const height = extruded()
      ? el("p", { class: "legend-height" },
          el("span", { class: "height-icon", "aria-hidden": "true" }),
          `Height shows ${state.extrude === "money" ? "money raised" : "the share from individual donors"}: twice as tall means twice as much.`)
      : null;
    const f = state.focus;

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
      el("button", { type: "button", class: "donor-button", "data-donor": donor.donor_id, "aria-pressed": String(on),
                     "data-funded": [...funded].join(" ") },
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
    const n = state.selected ?? state.previewed;
    const d = state.districts.get(n);
    if (!d) {
      fill(panel, overviewPanel());
      return;
    }
    const isSelected = state.selected === n;
    const total = d.money ? d.money.total_raised : null;
    const share = individualsShare(d);
    const donors = (d.money && d.money.top_donors) || [];

    fill(panel,
      el("div", { class: "panel-head" },
        el("span", { class: "panel-number", "aria-hidden": "true" }, n),
        el("div", {},
          el("p", { class: "panel-kicker" }, isSelected ? "Selected district" : "District"),
          el("h2", {}, `Legislative District ${n}`),
          el("p", { class: "panel-area" }, `${d.props.area_sq_mi.toLocaleString("en-US")} square miles · borders ${d.props.neighbors.length} districts`)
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
        el("li", {}, "In 3D, hold right-click (or Ctrl) and drag to tilt and spin.")
      ),
      all.length ? el("div", { class: "panel-money" },
        el("p", { class: "panel-label" }, "The Legislature, 2025–26"),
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
    document.getElementById("district-list").replaceChildren(el("ul", { class: "district-grid" }, tiles));
  }

  function fillSearchOptions() {
    const options = [];
    for (let n = 1; n <= 49; n++) options.push(`District ${n}`);
    for (const leg of [...state.roster.values()].sort((a, b) => a.name.localeCompare(b.name))) {
      options.push(`${leg.name} (${leg.chamber === "Senate" ? "Senator" : "Representative"}, District ${leg.district})`);
    }
    document.getElementById("find-options").replaceChildren(...options.map((value) => el("option", { value })));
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
      renderList();
      renderPanel();
      wirePanel();
      fillSearchOptions();
      document.getElementById("find-form").addEventListener("submit", (event) => {
        event.preventDefault();
        find(document.getElementById("find-input").value);
      });
      document.getElementById("locate").addEventListener("click", locate);
      document.getElementById("tour").addEventListener("click", runTour);

      state.layer = buildLayer(geo);
      state.map = new EsriMap({
        ground: new Ground({ layers: CFG.terrain3d ? [new ElevationLayer({ url: TERRAIN })] : [] }),
        layers: [state.layer],
      });
      setBasemap(state.basemap);
      await makeView(kind, { intro: true });
    } catch (error) {
      console.error(error);
      hideLoading();
      setStatus(`The map couldn't load (${error.message}). You can still pick a district from the list below.`);
    }
  })();
});
