// "Who shares <name>'s donors": the profile page's donor-network section. Owner: data lead.
// Usage (after common.js): renderPersonalNetwork(containerElement, legislatorJson)
// Reads only legislator.personal_network = { ties: [...], donors: [...] } (see docs/data_contract.md).
// Wide containers get a two-column SVG; under 600px wide, a list with the same data.

(function () {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const PARTY_COLOR = { D: "#2b5da8", R: "#b8392e", Other: "#6b6f73" };
  const TYPE_COLOR = { PACs: "#2f5d46", Business: "#c0841a", Labor: "#7b4f96", Other: "#8a8f86" };
  const NARROW = 600;      // px: below this, show the list instead of the SVG
  const MAX_LABEL = 32;    // characters before a donor name is shortened
  const W = 760;           // SVG coordinate width
  const TOP = 34;          // room for the column headings
  const ROW = 26;          // height per donor row
  const LEFT_X = 14;       // colleague circles
  const RIGHT_X = 440;     // donor squares
  const METHODS_URL = "network.html#methods-score";

  function svg(tag, attrs = {}, text) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const shorten = (s) => (s.length > MAX_LABEL ? `${s.slice(0, MAX_LABEL - 1).trimEnd()}…` : s);
  const partyColor = (p) => PARTY_COLOR[p] || PARTY_COLOR.Other;
  const typeColor = (t) => TYPE_COLOR[t] || TYPE_COLOR.Other;
  const shared = (n) => `${n.toLocaleString("en-US")} shared`;

  // ---------------------------------------------------------------- wide: two-column SVG

  function drawGraph(name, net) {
    const { ties, donors } = net;
    const H = TOP + Math.max(donors.length, ties.length, 1) * ROW + 6;
    const body = H - TOP;
    const donorY = new Map(donors.map((d, i) => [d.id, TOP + ROW * (i + 0.5)]));
    const tieY = (i) => TOP + (body / ties.length) * (i + 0.5);  // colleagues spread over the same height

    const summary = ties.slice(0, 5).map((t) => `${t.name} (${t.party}), ${t.shared_donors} shared donors`).join("; ");
    const root = svg("svg", {
      class: "pn-svg", viewBox: `0 0 ${W} ${H}`, role: "img",
      "aria-label": `Strongest ties for ${name}: ${summary}${ties.length > 5 ? `; and ${ties.length - 5} more` : ""}.`,
    });

    root.append(
      svg("text", { class: "pn-colhead", x: LEFT_X - 6, y: 16 }, "Colleague (shared donors)"),
      svg("text", { class: "pn-colhead", x: RIGHT_X - 6, y: 16 }, "Distinctive shared donor (legislators funded)")
    );

    // Lines first, so dots and labels sit on top
    const lines = svg("g", { class: "pn-lines" });
    const labelEnd = 230;  // curves start after the colleague labels
    ties.forEach((t, i) => {
      const y1 = tieY(i);
      for (const id of t.top_donors) {
        const y2 = donorY.get(id);
        const x1 = labelEnd, x2 = RIGHT_X - 8, mid = (x1 + x2) / 2;
        lines.append(svg("path", {
          class: "pn-line pn-item", "data-tie": t.id, "data-donor": id,
          d: `M${x1} ${y1.toFixed(1)} C${mid} ${y1.toFixed(1)} ${mid} ${y2.toFixed(1)} ${x2} ${y2.toFixed(1)}`,
          stroke: partyColor(t.party),
        }));
      }
    });
    root.append(lines);

    // Colleagues: real links, so keyboard users can tab to them
    ties.forEach((t, i) => {
      const y = tieY(i);
      const a = svg("a", {
        class: "pn-tie pn-item", href: `legislator.html?id=${encodeURIComponent(t.id)}`, "data-tie": t.id,
        "aria-label": `${t.name}, ${t.party}, ${t.shared_donors} shared donors. Open profile.`,
      });
      a.append(
        svg("line", { class: "pn-stub", x1: LEFT_X + 7, y1: y, x2: labelEnd, y2: y, stroke: partyColor(t.party) }),
        svg("circle", { cx: LEFT_X, cy: y, r: 7, fill: partyColor(t.party) }),
        svg("text", { class: "pn-label pn-tie-label", x: LEFT_X + 14, y: y + 4.5 }, `${t.name} (${t.shared_donors})`)
      );
      root.append(a);
    });

    // Donors: small squares colored by type; full name in a <title> tooltip
    for (const d of donors) {
      const y = donorY.get(d.id);
      const g = svg("g", { class: "pn-donor pn-item", "data-donor": d.id });
      g.append(
        svg("title", {}, `${d.label}: ${d.type}, gave to ${d.reach} legislators`),
        svg("rect", { x: RIGHT_X - 6, y: y - 6, width: 12, height: 12, rx: 2, fill: typeColor(d.type) }),
        svg("text", { class: "pn-label", x: RIGHT_X + 12, y: y + 4.5 }, `${shorten(d.label)} (${d.reach})`)
      );
      root.append(g);
    }

    // Hover or focus a colleague: their lines and donors. Hover a donor: every colleague linked to it.
    const items = [...root.querySelectorAll(".pn-item")];
    const highlight = (match) => {
      root.classList.add("is-focus");
      for (const el of items) el.classList.toggle("is-on", match(el));
    };
    const clear = () => {
      root.classList.remove("is-focus");
      for (const el of items) el.classList.remove("is-on");
    };
    const donorsOf = new Map(ties.map((t) => [t.id, new Set(t.top_donors)]));
    const tiesOf = new Map(donors.map((d) => [d.id, new Set(ties.filter((t) => t.top_donors.includes(d.id)).map((t) => t.id))]));
    root.querySelectorAll(".pn-tie").forEach((a) => {
      const id = a.dataset.tie;
      const on = () => highlight((el) => el.dataset.tie === id || (el.classList.contains("pn-donor") && donorsOf.get(id).has(el.dataset.donor)));
      a.addEventListener("pointerenter", on);
      a.addEventListener("focus", on);
      a.addEventListener("pointerleave", clear);
      a.addEventListener("blur", clear);
    });
    root.querySelectorAll(".pn-donor").forEach((g) => {
      const id = g.dataset.donor;
      // this donor, its lines, and every colleague linked to it
      g.addEventListener("pointerenter", () => highlight((el) =>
        el.dataset.donor === id || (el.classList.contains("pn-tie") && tiesOf.get(id).has(el.dataset.tie))));
      g.addEventListener("pointerleave", clear);
    });
    return root;
  }

  // ---------------------------------------------------------------- narrow: list

  function drawList(net) {
    const byId = new Map(net.donors.map((d) => [d.id, d]));
    return el("ol", { class: "pn-list" }, net.ties.map((t) =>
      el("li", {},
        el("div", { class: "pn-list-head" },
          el("span", { class: "pn-dot", style: `background:${partyColor(t.party)}`, "aria-hidden": "true" }),
          el("a", { href: `legislator.html?id=${encodeURIComponent(t.id)}` }, t.name),
          el("span", { class: "pn-muted" }, `${t.party} · ${shared(t.shared_donors)}`)),
        el("ul", { class: "pn-chips", "aria-label": `Distinctive donors shared with ${t.name}` },
          t.top_donors.map((id) => {
            const d = byId.get(id);
            return el("li", { class: "pn-chip", title: `${d.label}: ${d.type}, gave to ${d.reach} legislators` },
              el("span", { class: "pn-square", style: `background:${typeColor(d.type)}`, "aria-hidden": "true" }),
              `${shorten(d.label)} (${d.reach})`);
          }))
      )
    ));
  }

  // ---------------------------------------------------------------- section

  function legend(name) {
    return el("div", { class: "pn-legend" },
      el("span", {}, `All of these donors also gave to ${name}.`),
      el("ul", { "aria-label": "Donor types" }, Object.entries(TYPE_COLOR).map(([type, color]) =>
        el("li", {}, el("span", { class: "pn-square", style: `background:${color}`, "aria-hidden": "true" }), type))));
  }

  function renderPersonalNetwork(container, legislator) {
    const net = legislator.personal_network || { ties: [], donors: [] };
    const name = legislator.name;
    const header = [
      el("span", { class: "section-label" }, "Donor network"),
      el("h2", {}, `Who shares ${name}'s donors`),
    ];
    if (!net.ties || !net.ties.length) {
      container.replaceChildren(...header, el("p", { class: "pn-empty" }, "No campaign finance data for this period, so no ties to show."));
      return;
    }

    const slot = el("div", { class: "pn-figure" });
    container.replaceChildren(
      ...header,
      el("p", { class: "pn-intro" },
        `${name}'s strongest ties to other legislators, and the distinctive donors behind them. ` +
        "A distinctive donor gives to few other legislators, so sharing it says more than sharing a donor who funds everyone."),
      legend(name),
      slot,
      el("p", { class: "pn-note" },
        "Strength is based on shared organizational donors; niche donors count more. ",
        el("a", { href: METHODS_URL }, "See how ties are scored"), ".")
    );

    // Pick the SVG or the list from the space available, and switch when that changes
    let mode = null;
    const draw = () => {
      const next = slot.clientWidth < NARROW ? "list" : "graph";
      if (next === mode) return;
      mode = next;
      slot.replaceChildren(mode === "list" ? drawList(net) : drawGraph(name, net));
    };
    draw();
    new ResizeObserver(draw).observe(slot);
  }

  window.renderPersonalNetwork = renderPersonalNetwork;
})();
