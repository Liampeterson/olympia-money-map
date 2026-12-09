// District profile. Owner: map lead.
// district.html?d=36: the district on a locator map, its three legislators, money raised,
// a donut chart of money by donor type, top organizational donors and neighbouring districts.
// Works before the pipeline has produced the district's money file: it then shows the map and the roster.

renderChrome("map");

const CHAMBER_ORDER = { Senate: 0, House: 1 };

async function loadOptional(path) {
  try {
    return await loadJSON(path);
  } catch {
    return null;
  }
}

function shortName(leg) {
  return `${leg.chamber === "Senate" ? "Sen." : "Rep."} ${leg.name}`;
}

// ---------- Locator map (ArcGIS) ----------

// ArcGIS wants outer rings clockwise and holes counter-clockwise; GeoJSON is the other way round
function toRings(geometry) {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  const area = (ring) => ring.reduce((sum, [x1, y1], i) => {
    const [x2, y2] = ring[(i + 1) % ring.length];
    return sum + (x1 * y2 - x2 * y1);
  }, 0);
  return polygons.flatMap((polygon) => polygon.map((ring, i) => ((area(ring) < 0) === (i === 0) ? ring : [...ring].reverse())));
}

function locatorMap(container, geo, n) {
  const cfg = window.MAP_CONFIG;
  require(["esri/Map", "esri/views/MapView", "esri/Basemap", "esri/layers/TileLayer", "esri/layers/GraphicsLayer", "esri/Graphic"],
    (EsriMap, MapView, Basemap, TileLayer, GraphicsLayer, Graphic) => {
      const look = cfg.basemaps[cfg.basemap] || cfg.basemaps.light;
      const basemap = new Basemap({
        baseLayers: [new TileLayer({ url: look.base })],
        referenceLayers: look.reference ? [new TileLayer({ url: look.reference })] : [],
      });
      const quiet = { type: "simple-fill", color: [255, 255, 255, 0.08], outline: { color: [85, 99, 107, 0.9], width: 1, style: "short-dash" } };
      const lit = { type: "simple-fill", color: [156, 200, 176, 0.45], outline: { color: [47, 93, 70, 1], width: 2 } };
      const focus = { type: "simple-fill", color: [47, 93, 70, 0.35], outline: { color: [31, 66, 50, 1], width: 3 } };

      const layer = new GraphicsLayer();
      let current = null;
      for (const f of geo.features) {
        const other = f.properties.district;
        const g = new Graphic({
          geometry: { type: "polygon", rings: toRings(f.geometry), spatialReference: { wkid: 4326 } },
          attributes: { district: other },
          symbol: other === n ? focus : quiet,
        });
        if (other === n) current = g;
        else layer.add(g);
      }
      layer.add(current); // drawn last, so its outline sits on top

      const view = new MapView({
        container,
        map: new EsriMap({ basemap, layers: [layer] }),
        popupEnabled: false,
        constraints: { snapToZoom: false },
      });
      view.on("mouse-wheel", (event) => event.stopPropagation()); // let the page scroll past the map

      const tip = el("div", { class: "locator-tip", hidden: true });
      container.append(tip);
      let hovered = null;
      const setHover = (g, event) => {
        if (hovered && hovered !== g) hovered.symbol = quiet;
        hovered = g;
        if (g) {
          g.symbol = lit;
          tip.textContent = `District ${g.attributes.district}`;
          tip.style.left = `${event.x + 14}px`;
          tip.style.top = `${event.y + 10}px`;
        }
        tip.hidden = !g;
        container.style.cursor = g ? "pointer" : "";
      };
      const hitOther = (event) => view.hitTest(event, { include: [layer] }).then((r) => {
        const hit = r.results.find((x) => x.graphic && x.graphic !== current);
        return hit ? hit.graphic : null;
      });
      view.on("pointer-move", (event) => hitOther(event).then((g) => setHover(g, event)));
      view.on("pointer-leave", () => setHover(null));
      view.on("click", (event) => hitOther(event).then((g) => {
        if (g) window.location.href = `district.html?d=${g.attributes.district}`;
      }));
      view.when(() => view.goTo(current.geometry.extent.clone().expand(1.5), { animate: false }));
    });
}

// ---------- Donut chart ----------

function donut(byType, total) {
  const entries = typeEntries(byType);
  const individuals = entries.find((e) => e.type === "Individuals");
  const summary = entries.map((e) => `${e.type} ${money(e.amount)} (${percent(e.share)})`).join(", ");

  const canvas = el("canvas", { role: "img", "aria-label": `Money by donor type: ${summary}.` });
  const figure = el("div", { class: "donut" },
    canvas,
    el("div", { class: "donut-center", "aria-hidden": "true" },
      el("span", { class: "donut-figure" }, money(total)),
      el("span", { class: "donut-caption" }, "raised in all")
    )
  );

  // The legend doubles as the table view: every slice's name, amount and share in text
  const rows = [...entries].sort((a, b) => b.amount - a.amount);
  const legend = el("table", { class: "type-legend" },
    el("caption", { class: "visually-hidden" }, "Money by donor type"),
    el("thead", {}, el("tr", {},
      el("th", { scope: "col" }, "Donor type"),
      el("th", { scope: "col", class: "amount" }, "Given"),
      el("th", { scope: "col", class: "amount" }, "Share")
    )),
    el("tbody", {}, rows.map((e) =>
      el("tr", { "data-type": e.type, tabindex: "0" },
        el("td", {}, el("span", { class: "swatch", style: `background: ${e.color}` }), e.type),
        el("td", { class: "amount" }, money(e.amount)),
        el("td", { class: "amount" }, percent(e.share))
      )
    ))
  );

  const block = el("div", { class: "donut-block" },
    el("div", {},
      individuals ? el("p", { class: "donut-headline" },
        el("strong", {}, percent(individuals.share)), " came from individual donors, who are counted but never named.") : null,
      figure
    ),
    legend
  );

  // Chart.js draws once the canvas is on the page
  block.draw = () => {
    const chart = new Chart(canvas, {
      type: "doughnut",
      data: {
        labels: entries.map((e) => e.type),
        datasets: [{
          data: entries.map((e) => e.amount),
          backgroundColor: entries.map((e) => e.color),
          borderColor: "#ffffff",
          borderWidth: 2,
          hoverOffset: 10,
          borderRadius: 4,
        }],
      },
      options: {
        cutout: "64%",
        maintainAspectRatio: true,
        animation: prefersReducedMotion() ? false : { animateRotate: true, duration: 700 },
        layout: { padding: 12 },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: "#18252b",
            padding: 10,
            titleFont: { family: "Barlow", weight: "600", size: 14 },
            bodyFont: { family: "Barlow", size: 14 },
            callbacks: { label: (ctx) => ` ${money(ctx.parsed)} · ${percent(entries[ctx.dataIndex].share)}` },
          },
        },
        onHover: (event, active) => highlightRow(active.length ? entries[active[0].index].type : null),
      },
    });

    // Hovering or focusing a legend row lights up its slice
    const highlightRow = (type) => {
      for (const row of legend.querySelectorAll("tbody tr")) row.classList.toggle("active", row.dataset.type === type);
    };
    const showSlice = (type) => {
      const index = entries.findIndex((e) => e.type === type);
      const active = index < 0 ? [] : [{ datasetIndex: 0, index }];
      chart.setActiveElements(active);
      chart.tooltip.setActiveElements(active, { x: chart.width / 2, y: chart.height / 2 });
      chart.update();
      highlightRow(type);
    };
    for (const row of legend.querySelectorAll("tbody tr")) {
      row.addEventListener("mouseenter", () => showSlice(row.dataset.type));
      row.addEventListener("focus", () => showSlice(row.dataset.type));
      row.addEventListener("mouseleave", () => showSlice(null));
      row.addEventListener("blur", () => showSlice(null));
    }
  };
  return block;
}

// ---------- Donor table ----------

function donorRows(donors, members) {
  const byId = new Map(members.map((m) => [m.id, m]));
  return el("table", { class: "donors" },
    el("thead", {}, el("tr", {},
      el("th", { scope: "col" }, el("span", { class: "visually-hidden" }, "Rank")),
      el("th", { scope: "col" }, "Donor"),
      el("th", { scope: "col" }, "Gave to"),
      el("th", { scope: "col", class: "amount" }, "Given")
    )),
    el("tbody", {}, donors.map((d, i) => {
      const funded = (d.funded || []).map((id) => byId.get(id)).filter(Boolean);
      const parties = new Set(funded.map((f) => f.party));
      return el("tr", {},
        el("td", { class: "rank" }, i + 1),
        el("td", {},
          el("span", { class: "donor-name" }, d.name),
          el("span", { class: "donor-type" }, el("span", { class: "swatch", style: `background: ${donorTypeColor(d.type)}` }), d.type || "Unknown type"),
          funded.length === members.length && members.length > 1 ? el("span", { class: "tag" }, "Funded all three") : null,
          parties.size > 1 ? el("span", { class: "tag tag-cross" }, "Both parties") : null
        ),
        el("td", {}, el("ul", { class: "funded" }, funded.map((f) =>
          el("li", { class: `party-${f.party}` },
            el("a", { href: `legislator.html?id=${encodeURIComponent(f.id)}` }, shortName(f)))
        ))),
        el("td", { class: "amount" }, money(d.amount))
      );
    }))
  );
}

// ---------- Page ----------


// ---------- Page ----------

function districtHeading(number, heading) {
  return el("div", { class: "editorial-heading" },
    el("span", { class: "editorial-number" }, number),
    el("h2", {}, heading)
  );
}

(async () => {
  try {
    const n = Number.parseInt(getParam("d"), 10);

    if (!(n >= 1 && n <= 49)) {
      throw new Error("No district chosen. Pick one from the map on the home page.");
    }

    const [geo, roster, data] = await Promise.all([
      loadJSON("data/districts.geojson"),
      loadOptional("data/legislators.json"),
      loadOptional(`data/districts/${n}.json`)
    ]);

    document.title = `District ${n} · Olympia Money Map`;

    const feature = geo.features.find(
      f => f.properties.district === n
    );

    const members = (
      data
        ? data.legislators
        : roster
          ? roster.legislators.filter(l => l.district === n)
          : []
    ).slice().sort(
      (a, b) => CHAMBER_ORDER[a.chamber] - CHAMBER_ORDER[b.chamber]
    );

    const cycles = data
      ? [...new Set(members.map(l => l.cycle).filter(Boolean))]
          .sort().join(" and ")
      : "";

    const neighbors = feature.properties.neighbors;

    const locator = el("div", {
      class: "locator",
      role: "region",
      "aria-label": `Map of District ${n} and the districts around it`
    });

    const chart = data && data.by_type
      ? donut(data.by_type, data.total_raised)
      : null;

    fill(document.getElementById("app"),

      el("a", {
        class: "back",
        href: `index.html?d=${n}`
      }, "← Back to the map"),

      el("div", { class: "district-hero" },

        el("span", {
          class: "route-number",
          "aria-hidden": "true"
        }, String(n).padStart(2, "0")),

        el("div", { class: "district-identity" },

          el("span", { class: "eyebrow" },
            "Washington State Legislature"
          ),

          el("h1", {}, `Legislative District ${n}`),

          el("p", {},
            `One senator and two representatives · ${feature.properties.area_sq_mi.toLocaleString("en-US")} square miles`
          )
        ),

        data ? el("div", { class: "district-total" },

          el("span", {},
            "Combined campaign contributions"
          ),

          el("strong", {}, money(data.total_raised)),

          cycles ? el("p", {},
            `Combined from the ${cycles} campaigns.`
          ) : null

        ) : null
      ),

      // District map and elected officials

      el("section", { class: "district-editorial" },

        districtHeading("01", "Your legislators."),

        el("p", { class: "district-intro" },
          "Explore your elected officials, where their campaign money came from, and who else their donors fund."
        ),

        el("div", { class: "district-overview" },

          locator,

          el("div", { class: "overview-people" },

            members.length
              ? el("ul", {
                  class: "people people-stacked"
                }, members.map(leg =>

                  el("li", {
                    class: `person party-${leg.party}`
                  },

                    el("span", { class: "legislator-chamber" },
                      leg.chamber
                    ),

                    el("a", {
                      class: "name",
                      href: `legislator.html?id=${encodeURIComponent(leg.id)}`
                    }, leg.name),

                    partyTag(leg.party),

                    el("span", { class: "detail" },
                      leg.cycle
                        ? `${leg.cycle} campaign`
                        : "Legislative profile"
                    ),

                    el("a", {
                      class: "profile-link",
                      href: `legislator.html?id=${encodeURIComponent(leg.id)}`
                    }, "View funding profile →")
                  )
                ))
              : el("p", { class: "placeholder" },
                  "This district's legislators aren't in the data yet."
                )
          )
        )
      ),

      // Campaign funding

      data
        ? [

            chart ? el("section", {
              class: "district-editorial"
            },

              districtHeading("02", "Where the money came from."),

              el("p", { class: "district-intro" },
                "Each slice represents a type of donor. Hover over a slice or a table row to explore the contributions."
              ),

              chart

            ) : null,

            // Organizational donors

            el("section", {
              class: "district-editorial dark-panel"
            },

              districtHeading("03", "Top organizational donors."),

              el("p", { class: "district-intro" },
                "Organizations, PACs and committees that gave to at least one of the district's legislators."
              ),

              el("p", {},
                "Individual donors are counted but not named."
              ),

              el("div", { class: "table-wrapper" },

                data.top_donors && data.top_donors.length
                  ? donorRows(data.top_donors, members)
                  : el("p", {},
                      "No organizational donors recorded."
                    )
              )
            )
          ]

        : el("section", { class: "district-editorial" },

            districtHeading("02", "Campaign contributions."),

            el("p", { class: "placeholder" },
              `The money data for District ${n} isn't ready yet. Check back soon.`
            )
          ),

      // Neighboring districts

      el("section", { class: "editorial-panel" },

        districtHeading("04", "Neighboring districts."),

        el("div", { class: "editorial-content" },

          el("p", {},
            "Districts that share a border with this one. You can also select them on the map above."
          ),

          el("ul", { class: "neighbors" },
            neighbors.map(other =>
              el("li", {},
                el("a", {
                  href: `district.html?d=${other}`,
                  "aria-label": `District ${other}`
                }, other)
              )
            )
          )
        )
      ),

      el("nav", {
        class: "district-steps",
        "aria-label": "Other districts"
      },

        n > 1
          ? el("a", {
              href: `district.html?d=${n - 1}`
            }, `← District ${n - 1}`)
          : el("span"),

        n < 49
          ? el("a", {
              href: `district.html?d=${n + 1}`
            }, `District ${n + 1} →`)
          : el("span")
      )
    );

    locatorMap(locator, geo, n);

    if (chart) {
      chart.draw();
    }

  } catch (error) {
    showError(error);
  }
})();
