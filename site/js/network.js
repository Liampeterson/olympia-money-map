// Network explorer. Owner: data lead.
// Shell version: a table of legislators and their ties. Replace #network-view with the Sigma.js explorer.

renderChrome("network");

(async () => {
  try {
    const data = await loadJSON("data/network/legislators.json");
    const names = new Map(data.nodes.map((n) => [n.id, n.name]));

    document.getElementById("app").replaceChildren(
      el("h1", {}, "Network explorer"),
      el("p", { class: "lede" }, "Legislators are connected when the same organizations fund them. Explore who sits at the center and who bridges the parties."),
      el("section", {},
        el("div", { id: "network-view", class: "placeholder" },
          `The interactive network goes here (data lead). This sample has ${data.nodes.length} legislators and ${data.edges.length} shared-donor ties.`)
      ),
      el("section", {},
        el("h2", {}, "Legislators"),
        el("table", {},
          el("thead", {}, el("tr", {},
            el("th", { scope: "col" }, "Legislator"),
            el("th", { scope: "col" }, "Party"),
            el("th", { scope: "col", class: "amount" }, "Ties"),
            el("th", { scope: "col", class: "amount" }, "Betweenness")
          )),
          el("tbody", {}, data.nodes.map((n) =>
            el("tr", {},
              el("td", {}, legislatorLink(n)),
              el("td", {}, partyTag(n.party)),
              el("td", { class: "amount" }, n.degree),
              el("td", { class: "amount" }, n.betweenness)
            )
          ))
        )
      ),
      el("section", {},
        el("h2", {}, "Shared-donor ties"),
        el("ul", { class: "connected" }, data.edges.map((e) =>
          el("li", {},
            el("span", {}, `${names.get(e.source)} and ${names.get(e.target)}`),
            el("span", { class: "count" }, `${e.shared_donors} shared ${e.shared_donors === 1 ? "donor" : "donors"}`)
          )
        ))
      )
    );
  } catch (error) {
    showError(error);
  }
})();
