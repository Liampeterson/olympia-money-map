renderChrome("map");

function statCard(label, value) {
  return el("div", { class: "profile-stat" },
    el("span", {}, label),
    el("strong", {}, value)
  );
}

function fundingChart(byType) {
  const colors = [
    "#2f5d46",
    "#82aa94",
    "#d4a853",
    "#748eaa",
    "#a79bc2",
    "#cbd3cc",
    "#55636b"
  ];

  const entries = Object.entries(byType)
    .filter(([, amount]) => amount !== 0)
    .sort((a, b) => b[1] - a[1]);

  const total = entries.reduce(
    (sum, [, amount]) => sum + amount, 0
  );

  if (entries.some(([, amount]) => amount < 0)) {
    return el("div", {},
      entries.map(([type, amount]) =>
        el("p", {}, `${type}: ${money(amount)}`)
      )
    );
  }

  if (total <= 0) {
    return el("p", {}, "No funding data available.");
  }

  let position = 0;

  const segments = entries.map(([, amount], index) => {
    const start = position;
    position += (amount / total) * 100;

    return `${colors[index % colors.length]} ${start}% ${position}%`;
  });

  const chart = el("div", {
    class: "funding-donut",
    style: `background: conic-gradient(${segments.join(", ")})`,
    "aria-hidden": "true"
  },
    el("div", { class: "donut-center" },
      el("strong", {}, money(total)),
      el("span", {}, "Total contributions")
    )
  );

  const legend = el("ul", { class: "funding-legend" },
    entries.map(([type, amount], index) =>
      el("li", {},
        el("span", {
          class: "legend-dot",
          style: `background: ${colors[index % colors.length]}`
        }),
        el("span", { class: "legend-name" }, type),
        el("span", { class: "legend-value" },
          money(amount),
          el("small", {},
            `${((amount / total) * 100).toFixed(1)}%`
          )
        )
      )
    )
  );

  return el("div", { class: "funding-chart" },
    chart,
    legend
  );
}

(async () => {
  try {
    const id = getParam("id");

    if (!id) {
      throw new Error(
        "No legislator chosen. Pick one from a district page."
      );
    }

    const data = await loadJSON(
      `data/legislators/${encodeURIComponent(id)}.json`
    );

    document.title = `${data.name} · Olympia Money Map`;

    const maxShared = Math.max(
      ...data.connected.map(c => c.shared_donors),
      1
    );

    document.getElementById("app").replaceChildren(

      el("a", {
        class: "back",
        href: `district.html?d=${data.district}`
      }, `← Back to District ${data.district}`),

      el("div", { class: "profile-hero" },

        el("span", { class: "eyebrow" },
          "Washington State Legislature"
        ),

        el("h1", {}, data.name),

        el("div", { class: "profile-meta" },
          partyTag(data.party),
          el("span", {}, data.chamber),
          el("span", {}, `District ${data.district}`)
        ),

        el("p", { class: "profile-cycle" },
          data.appointed
            ? "Appointed to this legislative seat"
            : `${data.cycle} campaign cycle`
        )
      ),

      el("div", { class: "profile-stats" },

        statCard(
          "Total raised",
          money(data.total_raised)
        ),

        statCard(
          "Individual donors",
          data.individuals.count.toLocaleString("en-US")
        ),

        statCard(
          "Self-funding",
          money(data.self_funding)
        )
      ),

      el("section", { class: "profile-panel" },

        el("span", { class: "section-label" },
          "Campaign finance"
        ),

        el("h2", {}, "Where the money came from"),

        fundingChart(data.by_type),

        el("p", { class: "panel-note" },
          `${data.individuals.count.toLocaleString("en-US")} individual donors gave ${money(data.individuals.total)} in total. Individuals aren't named on this site.`
        )
      ),

      el("section", { class: "profile-panel" },

        el("span", { class: "section-label" },
          "Campaign contributions"
        ),

        el("h2", {}, "Top organizational donors"),

        el("div", { class: "table-wrapper" },
          data.top_donors.length
            ? donorTable(data.top_donors)
            : el("p", {}, "No organizational donors available.")
        )
      ),

      el("section", { class: "profile-panel" },

        el("span", { class: "section-label" },
          "Financial connections"
        ),

        el("h2", {}, "Legislators who share donors"),

        el("p", {},
          "Explore legislators funded by many of the same organizations."
        ),

        el("div", { class: "connection-list" },

          data.connected.length
            ? data.connected.map(c =>
              el("div", { class: "connection-item" },

                el("div", { class: "connection-header" },

                  el("div", { class: "connection-person" },
                    legislatorLink(c),
                    partyTag(c.party),

                    c.cross_party
                      ? el("span", { class: "tag" },
                        "Other party")
                      : null
                  ),

                  el("span", { class: "connection-count" },
                    `${c.shared_donors} shared donors`
                  )
                ),

                el("div", { class: "connection-track" },
                  el("div", {
                    class: "connection-fill",
                    style: `width: ${(c.shared_donors / maxShared) * 100}%`
                  })
                )
              )
            )
            : el("p", {}, "No shared donor connections available.")
        )
      ),

      el("section", { class: "profile-panel" },

        el("span", { class: "section-label" },
          "Network explorer"
        ),

        el("h2", {}, "Donor network"),

        el("p", {},
          "Visualize the financial relationships between legislators and organizations."
        ),

        el("div", {
          id: "personal-network",
          class: "placeholder"
        }, data.personal_network.nodes.length
          ? `${data.personal_network.nodes.length} nodes and ${data.personal_network.edges.length} connections.`
          : "Network visualization currently unavailable."
        )
      )
    );

  } catch (error) {
    showError(error);
  }
})();
