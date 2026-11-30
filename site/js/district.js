// District profile. Owner: map lead.
// Shell version: hero number, legislators, total, donors table, type bars. Add the pie chart.

renderChrome("map");

(async () => {
  try {
    const district = getParam("d");
    if (!district) throw new Error("No district chosen. Pick one from the home page.");
    const data = await loadJSON(`data/districts/${encodeURIComponent(district)}.json`);
    document.title = `District ${data.district} · Olympia Money Map`;

    const cycles = [...new Set(data.legislators.map((l) => l.cycle))].sort().join(" and ");

    document.getElementById("app").replaceChildren(
      el("div", { class: "district-hero" },
        el("span", { class: "route-number", "aria-hidden": "true" }, data.district),
        el("div", {},
          el("h1", {}, `Legislative District ${data.district}`),
          el("p", {}, "One senator and two representatives")
        )
      ),
      el("section", {},
        el("h2", {}, "Your legislators"),
        el("ul", { class: "people" }, data.legislators.map((leg) =>
          el("li", { class: `person party-${leg.party}` },
            partyTag(leg.party),
            el("a", { class: "name", href: `legislator.html?id=${encodeURIComponent(leg.id)}` }, leg.name),
            el("span", { class: "detail" }, `${leg.chamber}, money from the ${leg.cycle} campaign`)
          )
        ))
      ),
      el("section", {},
        el("h2", {}, "Money raised by these three campaigns"),
        el("p", { class: "figure" }, money(data.total_raised)),
        el("p", {}, `Combined from the ${cycles} campaigns.`)
      ),
      el("section", {},
        el("h2", {}, "Top organizational donors"),
        el("p", {}, "Organizations, PACs and committees that gave to at least one of the three. Individual donors are counted but not named."),
        donorTable(data.top_donors)
      ),
      el("section", {},
        el("h2", {}, "Where the money came from"),
        el("p", { class: "placeholder" }, "The pie chart goes here (map lead). Bars show the same numbers for now."),
        typeBars(data.by_type)
      )
    );
  } catch (error) {
    showError(error);
  }
})();
