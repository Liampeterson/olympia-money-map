// Shared by the home map (map.js) and the district profile's locator map (district.js). Owner: map lead.
//
// Both maps show Washington only: a cover hides everything outside the state, and a glowing line
// traces the state border. The outline comes from data/washington.geojson, which
// scripts/make_districts_geojson.py builds by merging the 49 districts, so it lines up with them exactly.

// ArcGIS wants outer rings clockwise and holes counter-clockwise; GeoJSON is the other way round
function toRings(geometry) {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  const signedArea = (ring) => ring.reduce((sum, [x1, y1], i) => {
    const [x2, y2] = ring[(i + 1) % ring.length];
    return sum + (x1 * y2 - x2 * y1);
  }, 0);
  const rings = [];
  for (const polygon of polygons) {
    polygon.forEach((ring, i) => {
      const clockwise = signedArea(ring) < 0;
      rings.push(clockwise === (i === 0) ? ring : [...ring].reverse());
    });
  }
  return rings;
}

// The cover reaches far past anything the camera is allowed to see (west, south, east, north in degrees)
const COVER_BOUNDS = [-179, 10, -60, 80];

// A GraphicsLayer holding the cover and the border glow. Pass in the ArcGIS classes (GraphicsLayer,
// Graphic, Color), which only exist inside require(), and whether the basemap is dark (the cover then matches a dark page instead).
function stateFrameLayer({ GraphicsLayer, Graphic, Color }, outlineGeo, { dark = false } = {}) {
  const cfg = window.MAP_CONFIG;
  const sr = { wkid: 4326 };
  const [xmin, ymin, xmax, ymax] = COVER_BOUNDS;
  const box = [[xmin, ymin], [xmin, ymax], [xmax, ymax], [xmax, ymin], [xmin, ymin]]; // clockwise
  const washington = outlineGeo.features[0].geometry;
  const outer = toRings(washington);                             // Washington's outer edges, clockwise
  const holes = outer.map((ring) => [...ring].reverse());   // the same edges as holes in the cover

  const cover = new Graphic({
    geometry: { type: "polygon", rings: [box, ...holes], spatialReference: sr },
    symbol: { type: "simple-fill", color: dark ? cfg.outside.dark : cfg.outside.light, outline: { width: 0 } },
  });
  const border = cfg.border;
  const withOpacity = (css, alpha) => Object.assign(new Color(css), { a: alpha });
  const line = (color, width) => new Graphic({
    geometry: { type: "polyline", paths: outer, spatialReference: sr },
    symbol: { type: "simple-line", color, width, cap: "round", join: "round" },
  });

  return new GraphicsLayer({
    title: "Washington outline",
    listMode: "hide",
    elevationInfo: { mode: "on-the-ground" },
    graphics: [
      cover,
      line(withOpacity(border.glow, 0.35), border.glowWidth),        // soft outer glow
      line(withOpacity(border.glow, 0.6), border.glowWidth * 0.5),   // brighter inner glow
      line(dark ? border.dark : border.light, border.width),         // the crisp state line
    ],
  });
}

// The basemap's own layers: the base map, plus (for "Shaded relief") the hillshade blended over it like
// ink on paper, so mountains darken the map instead of covering it. In 3D, blending roughly halved the
// frame rate in our tests, so there the hillshade is simply laid over, half see-through.
function baseLayers(TileLayer, look, { is3d = false } = {}) {
  const layers = [new TileLayer({ url: look.base })];
  if (look.relief) {
    layers.push(is3d
      ? new TileLayer({ url: look.relief, opacity: 0.35 })
      : new TileLayer({ url: look.relief, blendMode: "multiply", opacity: 0.55 }));
  }
  return layers;
}

// The basemap's place names, as an ordinary layer. Basemap reference layers always draw above
// everything, including the cover, which would leave Portland and Vancouver floating outside the state.
function referenceLayer(TileLayer, look) {
  return look.reference ? new TileLayer({ url: look.reference, title: "Place names", listMode: "hide" }) : null;
}
