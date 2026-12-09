// District profile. Owner: map lead.
// district.html?d=36: the district on a locator map, its three legislators, money raised,
// a donut chart of money by donor type (click a slice for a report on that kind of money), top
// organizational donors and neighboring districts.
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

// Like the home map, it shows Washington only (stateFrameLayer and referenceLayer are in map-shared.js)
function locatorMap(container, geo, outline, n) {
  const cfg = window.MAP_CONFIG;
  require(["esri/Map", "esri/views/MapView", "esri/Basemap", "esri/layers/TileLayer", "esri/layers/GraphicsLayer",
    "esri/Graphic", "esri/Color", "esri/geometry/Extent", "esri/geometry/support/webMercatorUtils"],
    (EsriMap, MapView, Basemap, TileLayer, GraphicsLayer, Graphic, Color, Extent, webMercatorUtils) => {
      const look = cfg.basemaps[cfg.basemap] || cfg.basemaps.light;
      const dark = cfg.basemap === "dark" || cfg.basemap === "satellite";
      const basemap = new Basemap({ baseLayers: baseLayers(TileLayer, look) });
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

      const [xmin, ymin, xmax, ymax] = cfg.extent;
      const washington = new Extent({ xmin, ymin, xmax, ymax, spatialReference: { wkid: 4326 } });
      const layers = [layer, referenceLayer(TileLayer, look), stateFrameLayer({ GraphicsLayer, Graphic, Color }, outline, { dark })];
      const view = new MapView({
        container,
        map: new EsriMap({ basemap, layers: layers.filter(Boolean) }),
        popupEnabled: false,
        constraints: {
          snapToZoom: false,
          rotationEnabled: false,
          geometry: webMercatorUtils.geographicToWebMercator(washington), // the center stays inside the state
          minZoom: 6,                                                      // and you can't zoom out past it
        },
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
//
// Hover a slice: the other slices fade away, so the one under the pointer stands out, and the
// center shows its amount. Click it, or its row in the table: a report on that kind of money opens
// below the chart. Click it again, or "Close", to put the chart back.

// How each donor type reads in a sentence ("came from labor unions")
const TYPE_NOUN = {
  Business: "businesses",
  Labor: "labor unions",
  "Party/caucus": "party and caucus committees",
  PACs: "political action committees (PACs)",
  Individuals: "individual donors",
  "Candidate's own money": "the candidates themselves",
  Other: "other sources",
};

// How faded the other slices get (0 = gone, 1 = full color)
const FADED = 0.14;

// "#257de0", 0.14 -> "rgba(37, 125, 224, 0.14)"
function fadeColor(hex, alpha) {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function donut(data, members, files) {
  const total = data.total_raised;
  const entries = typeEntries(data.by_type);
  const individuals = entries.find((e) => e.type === "Individuals");
  const summary = entries.map((e) => `${e.type} ${money(e.amount)} (${percent(e.share)})`).join(", ");

  const canvas = el("canvas", { role: "img", "aria-label": `Money by donor type: ${summary}.` });
  const center = el("div", { class: "donut-middle", "aria-hidden": "true" });
  const figure = el("div", { class: "donut" }, canvas, center);
  const report = el("section", { id: "type-report", class: "type-report", hidden: true, "aria-live": "polite" });

  // The table doubles as the chart's text version: every slice's name, amount and share.
  // Each name is a button, so the report opens from the keyboard too.
  const rows = [...entries].sort((a, b) => b.amount - a.amount);
  const legend = el("table", { class: "type-legend" },
    el("caption", { class: "visually-hidden" }, "Money by donor type"),
    el("thead", {}, el("tr", {},
      el("th", { scope: "col" }, "Donor type"),
      el("th", { scope: "col", class: "amount" }, "Given"),
      el("th", { scope: "col", class: "amount" }, "Share")
    )),
    el("tbody", {}, rows.map((e) =>
      el("tr", { "data-type": e.type },
        el("td", {}, el("button", { type: "button", class: "type-button", "data-type": e.type, "aria-expanded": "false", "aria-controls": "type-report" },
          el("span", { class: "swatch", style: `background: ${e.color}` }), e.type)),
        el("td", { class: "amount" }, money(e.amount)),
        el("td", { class: "amount" }, percent(e.share))
      )
    ))
  );

  const block = el("div", { class: "donut-area" },
    el("div", { class: "donut-block" },
      el("div", {},
        individuals ? el("p", { class: "donut-headline" },
          el("strong", {}, percent(individuals.share)), " came from individual donors, who are counted but never named.") : null,
        figure
      ),
      legend
    ),
    report
  );

  block.draw = () => {
    let hovered = null; // index of the slice under the pointer
    let chosen = null;  // index of the slice whose report is open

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
        animation: prefersReducedMotion() ? false : { animateRotate: true, duration: 450 },
        layout: { padding: 14 },
        plugins: { legend: { display: false }, tooltip: { enabled: false } }, // the center shows the figures
        onHover: (event, active) => {
          const index = active.length ? active[0].index : null;
          canvas.style.cursor = index === null ? "" : "pointer";
          if (index !== hovered) { hovered = index; paint(); }
        },
        onClick: (event, active) => choose(active.length ? active[0].index : null),
      },
    });

    // Lit slice: the hovered one, else the chosen one. Every other slice fades back.
    function paint() {
      const lit = hovered ?? chosen;
      const dataset = chart.data.datasets[0];
      dataset.backgroundColor = entries.map((e, i) => (lit === null || i === lit ? e.color : fadeColor(e.color, FADED)));
      dataset.offset = entries.map((e, i) => (i === chosen ? 14 : 0));
      chart.update();
      for (const row of legend.querySelectorAll("tbody tr")) {
        row.classList.toggle("active", lit !== null && row.dataset.type === entries[lit].type);
      }
      const e = lit === null ? null : entries[lit];
      fill(center,
        el("span", { class: "donut-figure" }, money(e ? e.amount : total)),
        el("span", { class: "donut-caption" }, e ? `${e.type} · ${percent(e.share)}` : "raised in all"),
        e && lit !== chosen ? el("span", { class: "donut-hint" }, "Click for the report") : null
      );
    }

    function choose(index) {
      chosen = index === chosen ? null : index;
      for (const button of legend.querySelectorAll(".type-button")) {
        button.setAttribute("aria-expanded", String(chosen !== null && button.dataset.type === entries[chosen].type));
      }
      if (chosen === null) {
        report.hidden = true;
        report.replaceChildren();
      } else {
        fill(report, typeReport(entries[chosen], data, members, files));
        report.hidden = false;
        report.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "nearest" });
      }
      paint();
    }

    canvas.addEventListener("mouseleave", () => { if (hovered !== null) { hovered = null; paint(); } });
    for (const button of legend.querySelectorAll(".type-button")) {
      const index = entries.findIndex((e) => e.type === button.dataset.type);
      button.addEventListener("click", () => choose(index));
      button.addEventListener("mouseenter", () => { hovered = index; paint(); });
      button.addEventListener("mouseleave", () => { hovered = null; paint(); });
      button.addEventListener("focus", () => { hovered = index; paint(); });
      button.addEventListener("blur", () => { hovered = null; paint(); });
    }
    report.addEventListener("click", (event) => {
      if (event.target.closest("[data-close-report]")) {
        const button = legend.querySelector(`.type-button[data-type="${CSS.escape(entries[chosen].type)}"]`);
        choose(chosen);
        button.focus();
      }
    });
    paint();
  };
  return block;
}

// ---------- The report on one kind of money ----------
//
// Built from what the pipeline publishes: the district's by_type totals, and from each legislator's
// file their own by_type, their ten largest donors (with types), their individual-donor count and total,
// and their self-funding. Donors outside a legislator's ten largest aren't named anywhere, so the
// report says how much of the money the named donors cover.

function typeReport(entry, data, members, files) {
  const type = entry.type;
  const noun = TYPE_NOUN[type] || type.toLowerCase();
  const fileOf = (m) => files.get(m.id) || null;

  return [
    el("div", { class: "report-head" },
      el("span", { class: "swatch", style: `background: ${entry.color}` }),
      el("h3", {}, type),
      el("button", { type: "button", class: "report-close", "data-close-report": "" }, "Close")
    ),
    el("p", { class: "report-lede" },
      el("strong", {}, money(entry.amount)), ` came from ${noun}: ${percent(entry.share)} of the ${money(data.total_raised)} these three campaigns raised.`),
    recipients(type, members, fileOf),
    type === "Individuals" ? peopleCount(members, fileOf)
      : type === "Candidate's own money" ? selfFunding(members, fileOf)
      : namedDonors(entry, data, members, files),
  ];
}

// How much of this kind of money each legislator got, and what share of their own money it was
function recipients(type, members, fileOf) {
  const got = members.map((m) => {
    const file = fileOf(m);
    const amount = file && file.by_type ? file.by_type[type] || 0 : null;
    return { m, amount, share: amount !== null && file.total_raised ? amount / file.total_raised : null };
  });
  if (got.every((g) => g.amount === null)) return null;
  const most = Math.max(...got.map((g) => g.amount || 0), 1);
  return el("div", { class: "report-part" },
    el("h4", {}, "Who received it"),
    el("ul", { class: "recipients" }, got.map((g) =>
      el("li", { class: `party-${g.m.party}` },
        el("a", { href: `legislator.html?id=${encodeURIComponent(g.m.id)}` }, shortName(g.m)),
        el("span", { class: "recipient-bar", "aria-hidden": "true" },
          el("span", { style: `width: ${((g.amount || 0) / most) * 100}%; background: ${donorTypeColor(type)}` })),
        el("span", { class: "amount" }, g.amount === null ? "not loaded" : g.amount === 0 ? "none" : money(g.amount)),
        el("span", { class: "recipient-share" }, g.share ? `${percent(g.share)} of their money` : "")
      )
    ))
  );
}

// Organizations of this type among the three legislators' ten largest donors, added up across the three
function namedDonors(entry, data, members, files) {
  const byId = new Map(members.map((m) => [m.id, m]));
  const donors = new Map();
  const add = (d, recipientIds, amount) => {
    const row = donors.get(d.donor_id) || { name: d.name, amount: 0, to: new Set() };
    row.amount += amount;
    for (const id of recipientIds) row.to.add(id);
    donors.set(d.donor_id, row);
  };
  if (files.size) {
    for (const m of members) {
      const file = files.get(m.id);
      for (const d of (file && file.top_donors) || []) if (d.type === entry.type) add(d, [m.id], d.amount);
    }
  } else {
    // Legislator files missing: fall back to the district's own top-ten list
    for (const d of data.top_donors || []) if (d.type === entry.type) add(d, d.funded || [], d.amount);
  }
  const list = [...donors.values()].sort((a, b) => b.amount - a.amount);
  const noun = TYPE_NOUN[entry.type] || "donors of this type";

  if (!list.length) {
    return el("div", { class: "report-part" },
      el("p", { class: "report-note" }, `None of the three legislators' ten largest donors were ${noun}. This money came from smaller donors, who aren't listed by name.`));
  }

  const named = list.reduce((sum, d) => sum + d.amount, 0);
  const parties = (d) => new Set([...d.to].map((id) => byId.get(id)?.party));
  const mixedDistrict = new Set(members.map((m) => m.party)).size > 1;
  const facts = [
    [String(list.length), list.length === 1 ? "named donor" : "named donors"],
    [percent(Math.min(named / entry.amount, 1)), "of this money, from them"],
    members.length > 1 ? [String(list.filter((d) => d.to.size === members.length).length), `gave to all ${members.length}`] : null,
    mixedDistrict ? [String(list.filter((d) => parties(d).size > 1).length), "gave to both parties"] : null,
  ].filter(Boolean);

  return el("div", { class: "report-part" },
    el("h4", {}, "At a glance"),
    el("dl", { class: "report-facts" }, facts.map(([value, label]) => el("div", {}, el("dt", {}, label), el("dd", {}, value)))),
    el("h4", {}, `Largest ${noun}`),
    el("table", { class: "donors report-donors" },
      el("thead", {}, el("tr", {},
        el("th", { scope: "col" }, el("span", { class: "visually-hidden" }, "Rank")),
        el("th", { scope: "col" }, "Donor"),
        el("th", { scope: "col" }, "Gave to"),
        el("th", { scope: "col", class: "amount" }, "Given")
      )),
      el("tbody", {}, list.slice(0, 10).map((d, i) =>
        el("tr", {},
          el("td", { class: "rank" }, i + 1),
          el("td", {}, el("span", { class: "donor-name" }, d.name)),
          el("td", {}, el("ul", { class: "funded" }, [...d.to].map((id) => byId.get(id)).filter(Boolean).map((m) =>
            el("li", { class: `party-${m.party}` }, el("a", { href: `legislator.html?id=${encodeURIComponent(m.id)}` }, shortName(m)))))),
          el("td", { class: "amount" }, money(d.amount))
        )
      ))
    ),
    el("p", { class: "report-note" },
      `Named donors are the ones in each legislator's ten largest; the other ${percent(Math.max(1 - named / entry.amount, 0))} came from smaller ${noun}.`)
  );
}

// Individual donors are never named on this site: only how many gave and how much
function peopleCount(members, fileOf) {
  const rows = members.map((m) => ({ m, people: fileOf(m)?.individuals })).filter((r) => r.people && r.people.count);
  if (!rows.length) return null;
  const people = rows.reduce((sum, r) => sum + r.people.count, 0);
  const given = rows.reduce((sum, r) => sum + r.people.total, 0);
  return el("div", { class: "report-part" },
    el("h4", {}, "At a glance"),
    el("dl", { class: "report-facts" },
      el("div", {}, el("dt", {}, "people who gave"), el("dd", {}, people.toLocaleString("en-US"))),
      el("div", {}, el("dt", {}, "average per person"), el("dd", {}, money(Math.round(given / people))))
    ),
    el("ul", { class: "people-counts" }, rows.map((r) =>
      el("li", {}, `${r.people.count.toLocaleString("en-US")} people gave ${shortName(r.m)} ${money(r.people.total)}, about ${money(Math.round(r.people.total / r.people.count))} each.`))),
    el("p", { class: "report-note" }, "Individual donors are counted but never named. Someone who gave to two of the three is counted twice.")
  );
}

function selfFunding(members, fileOf) {
  const rows = members.map((m) => ({ m, own: fileOf(m)?.self_funding || 0 })).filter((r) => r.own > 0);
  if (!rows.length) return null;
  return el("div", { class: "report-part" },
    el("ul", { class: "people-counts" }, rows.map((r) => el("li", {}, `${shortName(r.m)} put ${money(r.own)} of their own money into the campaign.`)))
  );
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

    const [geo, outline, roster, data] = await Promise.all([
      loadJSON("data/districts.geojson"),
      loadJSON("data/washington.geojson"),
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

    // Each legislator's own file feeds the donut's report (their donors by type); the page works without them
    const files = new Map();
    if (data) {
      const loaded = await Promise.all(
        members.map(m => loadOptional(`data/legislators/${encodeURIComponent(m.id)}.json`))
      );
      members.forEach((m, i) => { if (loaded[i]) files.set(m.id, loaded[i]); });
    }

    const chart = data && data.by_type
      ? donut(data, members, files)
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
                "Each slice is one type of donor. Hover a slice to see its amount; click it, or its name in the table, for a report on who gave that money and who got it."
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

    locatorMap(locator, geo, outline, n);

    if (chart) {
      chart.draw();
    }

  } catch (error) {
    showError(error);
  }
})();
