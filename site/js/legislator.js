// Legislator profile. Owner: design lead.
// The personal network graph is built by the data lead and mounts into #personal-network.

renderChrome("map");

(async () => {
  try {
    const id = getParam("id");
    if (!id) throw new Error("No legislator chosen. Pick one from a district page.");
    const data = await loadJSON(`data/legislators/${encodeURIComponent(id)}.json`);
    document.title = `${data.name} · Olympia Money Map`;

    document.getElementById("app").replaceChildren(
      el("a", { class: "back", href: `district.html?d=${data.district}` }, `Back to District ${data.district}`),
      el("h1", {}, data.name),
      el("p", { class: "meta" },
        partyTag(data.party),
        el("span", {}, data.chamber),
        el("span", {}, `District ${data.district}`)
      ),
      el("section", {},
        el("h2", {}, `Raised in the ${data.cycle} campaign`),
        el("p", { class: "figure" }, money(data.total_raised)),
        data.appointed ? el("p", {}, "Appointed to this seat, so there's no campaign for it.") : null,
        data.self_funding ? el("p", {}, `Includes ${money(data.self_funding)} of the candidate's own money.`) : null
      ),
      el("section", {},
        el("h2", {}, "Top organizational donors"),
        donorTable(data.top_donors)
      ),
      el("section", {},
        el("h2", {}, "Where the money came from"),
        typeBars(data.by_type),
        el("p", {}, `${data.individuals.count.toLocaleString("en-US")} individual donors gave ${money(data.individuals.total)} in total. Individuals aren't named on this site.`)
      ),
      el("section", {},
        el("h2", {}, "Legislators who share donors"),
        el("p", {}, "Legislators funded by many of the same organizations."),
        el("ul", { class: "connected" }, data.connected.map((c) =>
          el("li", {},
            el("span", {}, legislatorLink(c), " ", partyTag(c.party), c.cross_party ? el("span", { class: "tag" }, "Other party") : null),
            el("span", { class: "count" }, `${c.shared_donors} shared ${c.shared_donors === 1 ? "donor" : "donors"}`)
          )
        ))
      ),
      el("section", {},
        el("h2", {}, "Donor network"),
        el("div", { id: "personal-network", class: "placeholder" },
          `The network graph goes here (data lead): ${data.personal_network.nodes.length} people and organizations, ${data.personal_network.edges.length} connections.`)
      )
    );
  } catch (error) {
    showError(error);
  }
})();
