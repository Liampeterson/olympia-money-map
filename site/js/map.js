// Home page. Owner: map lead.
// Shell version: district tiles from legislators.json. The Leaflet map replaces .map-slot.

renderChrome("map");

(async () => {
  try {
    const data = await loadJSON("data/legislators.json");
    const byDistrict = new Map();
    for (const leg of data.legislators) {
      if (!byDistrict.has(leg.district)) byDistrict.set(leg.district, []);
      byDistrict.get(leg.district).push(leg);
    }
    const tiles = [...byDistrict.keys()].sort((a, b) => a - b).map((district) => {
      const members = byDistrict.get(district).sort((a, b) => (a.chamber === "Senate" ? -1 : 1));
      return el("li", { class: "district-tile" },
        el("a", { href: `district.html?d=${district}`, "aria-label": `District ${district}` },
          el("span", { class: "number", "aria-hidden": "true" }, district),
          el("span", { class: "members" }, members.map((m, i) => [i ? el("br") : null, `${m.name} (${m.party})`]))
        )
      );
    });
    document.getElementById("district-list").replaceChildren(el("ul", { class: "district-grid" }, tiles));
  } catch (error) {
    showError(error);
  }
})();
