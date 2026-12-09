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

function editorialSection(number, heading, content, dark = false) {
  return el("section", {
    class: dark ? "editorial-panel dark-panel" : "editorial-panel"
  },
    el("div", { class: "editorial-heading" },
      el("span", { class: "editorial-number" }, number),
      el("h2", {}, heading)
    ),
    el("div", { class: "editorial-content" }, content)
  );
}

(async () => {
  try {
    const id = getParam("id");

    if (!id) {
      throw new Error("No legislator chosen. Pick one from a district page.");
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

      // Legislator and campaign overview

      el("div", { class: "profile-hero" },

        el("div", { class: "profile-identity" },

          el("span", { class: "eyebrow" },
            `Washington State Legislature / District ${data.district}`
          ),

          el("h1", {}, data.name),

          el("div", { class: "profile-meta" },
            partyTag(data.party),
            el("span", {}, data.chamber)
          ),

          el("p", { class: "profile-cycle" },
            data.appointed
              ? "Appointed to this legislative seat"
              : `${data.cycle} campaign cycle`
          )
        ),

        el("div", { class: "profile-total" },
          el("span", {}, "Total raised"),
          el("strong", {}, money(data.total_raised))
        )
      ),

      el("div", { class: "profile-stats" },

        statCard(
          "Individual donors",
          data.individuals.count.toLocaleString("en-US")
        ),

        statCard(
          "Candidate's own money",
          money(data.self_funding)
        )
      ),

      // Funding sources

      editorialSection("01", "Where the money came from.", [

        fundingChart(data.by_type),

        el("p", { class: "panel-note" },
          `${data.individuals.count.toLocaleString("en-US")} individual donors gave ${money(data.individuals.total)} in total.`
        ),

        el("p", {},
          "Individual donors are private people. They appear on the site only as counts and totals, never by name."
        )
      ]),

      // Largest organizational donors

      editorialSection("02", "Top organizational donors.", [

        el("p", {},
          "Campaign contributions reported to the Washington Public Disclosure Commission."
        ),

        el("div", { class: "table-wrapper" },
          data.top_donors.length
            ? donorTable(data.top_donors)
            : el("p", {}, "No organizational donors available.")
        )

      ], true),

      // Shared funding connections

      editorialSection("03", "Legislators who share donors.", [

        el("p", { class: "editorial-lead" },
          "Legislators linked by the donors they share."
        ),

        el("p", {},
          "Shared donors show funding patterns, not influence."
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
                      ? el("span", { class: "tag" }, "Other party")
                      : null
                  ),

                  el("span", { class: "connection-count" },
                    `${c.shared_donors} shared ${c.shared_donors === 1 ? "donor" : "donors"}`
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
      ]),

      // Personal network

      el("section", {
        class: "profile-network-section"
      },

        el("div", { class: "editorial-heading" },
          el("span", { class: "editorial-number" }, "04"),
          el("h2", {}, "Donor network.")
        ),

        el("div", {
          id: "personal-network",
          class: "profile-panel"
        }),

        el("a", {
          href: "network.html",
          class: "back"
        }, "Explore the donor network of the whole Legislature →")
      )
    );

    renderPersonalNetwork(
      document.getElementById("personal-network"),
      data
    );

  } catch (error) {
    showError(error);
  }
})();
