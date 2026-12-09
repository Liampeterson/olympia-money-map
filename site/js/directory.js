renderChrome("directory");

(async () => {
  try {
    const roster = await loadJSON("data/legislators.json");
    const order = { Senate: 0, House: 1 };

    const districts = Array.from({ length: 49 }, (_, i) => {
      const n = i + 1;

      return {
        n,
        legislators: roster.legislators
          .filter((leg) => Number(leg.district) === n)
          .sort((a, b) => order[a.chamber] - order[b.chamber])
      };
    });

    const tiles = districts.map((d) =>
      el("li", { class: "district-tile" },
        el("a", {
          href: `district.html?d=${d.n}`,
          "aria-label": `District ${d.n}`
        },
          el("span", {
            class: "number",
            "aria-hidden": "true"
          }, d.n),

          el("span", { class: "members" },
            d.legislators.length
              ? d.legislators.map((m, i) => [
                  i ? el("br") : null,
                  `${m.name} (${m.party})`
                ])
              : "Legislators coming soon"
          )
        )
      )
    );

    document.getElementById("district-list").replaceChildren(
      el("ul", { class: "district-grid" }, tiles)
    );

  } catch (error) {
    showError(error);
  }
})();