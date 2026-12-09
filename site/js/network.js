// Network explorer. Owner: data lead.
// Two views of the same contribution records, drawn as plain SVG (no graph library):
//   Legislators: legislators tied by the organizations that fund them both.
//   Donors:      organizations tied by the legislators they both fund.
// Node positions (x, y from 0 to 1) come from the pipeline; nothing is laid out in the browser.
// All edges are one <path> and the highlighted edges a second <path>, so redraws stay fast.

renderChrome("network");

const SVG_NS = "http://www.w3.org/2000/svg";
const W = 1000;            // SVG coordinate space (viewBox)
const H = 700;
const PAD = 28;
const LABEL_COUNT = 7;     // labels with nothing selected
const NEIGHBOR_LABELS = 6; // labels for the selected node's largest neighbors
const TIES_SHOWN = 8;      // "Strongest ties" in the details card

const PARTY_COLOR = { D: "#2b5da8", R: "#b8392e", Other: "#6b6f73" };
const TYPE_COLOR = { PACs: "#2f5d46", Business: "#b06a00", Labor: "#7b4fa0", Other: "#6b6f73" };
const LEAN_GREY = "#a9ada5";
const LEAN_D = "#2b5da8";
const LEAN_R = "#b8392e";

// What each "Size by" choice means, in plain language
const MEASURES = {
  legislators: [
    {
      key: "weighted_degree", label: "Shared donors",
      help: "The number of organizations that gave to this legislator and to at least one colleague. Each shared donor splits one point among the colleagues it funds, so niche donors make strong ties and big donors make many weak ones.",
      format: (v) => Math.round(v).toLocaleString("en-US"),
    },
    {
      key: "betweenness", label: "Bridge role",
      help: "How often a legislator sits on the shortest route between two colleagues. High scores mark people who connect donor circles that otherwise overlap little.",
      format: (v) => v.toFixed(3),
    },
  ],
  donors: [
    {
      key: "reach", label: "Reach",
      help: "The number of current legislators this organization gave to.",
      format: (v) => Math.round(v).toLocaleString("en-US"),
    },
    {
      key: "betweenness", label: "Bridge role",
      help: "How often an organization sits on the shortest route between two others. High scores mark donors that link otherwise separate funding circles.",
      format: (v) => v.toFixed(3),
    },
  ],
};

const DEFAULTS = { view: "legislators", size: { legislators: "weighted_degree", donors: "reach" }, color: "lean", chamber: "Both" };
const state = structuredClone({ ...DEFAULTS, selected: null, query: "" });

const views = {};   // filled in after loading: views.legislators, views.donors
const ui = {};      // element references

// ---------------------------------------------------------------- helpers

function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

const pct = (x) => `${Math.round(x * 100)}%`;
const fmtInt = (v) => Math.round(v).toLocaleString("en-US");

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mix(a, b, t) {
  const [ra, ga, ba] = hexToRgb(a);
  const [rb, gb, bb] = hexToRgb(b);
  const c = (x, y) => Math.round(x + (y - x) * t).toString(16).padStart(2, "0");
  return `#${c(ra, rb)}${c(ga, gb)}${c(ba, bb)}`;
}

// Lean: grey at the Legislature's own Democratic share, blue toward 100% D, red toward 0% D.
function leanColor(share, baseline) {
  if (share >= baseline) return mix(LEAN_GREY, LEAN_D, baseline >= 1 ? 1 : (share - baseline) / (1 - baseline));
  return mix(LEAN_GREY, LEAN_R, (baseline - share) / baseline);
}

// "A, B and C"
function listText(items) {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

// Competition ranking: 1 + the number of nodes with a strictly higher value
function rankOf(view, node, key) {
  return 1 + view.nodes.filter((n) => n[key] > node[key]).length;
}

// ---------------------------------------------------------------- data

function prepare(kind, data) {
  const nodes = data.nodes.map((n) => ({ ...n, title: kind === "legislators" ? n.name : n.label }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map(nodes.map((n) => [n.id, []]));
  for (const e of data.edges) {
    adj.get(e.source)?.push({ other: e.target, edge: e });
    adj.get(e.target)?.push({ other: e.source, edge: e });
  }
  for (const list of adj.values()) list.sort((a, b) => b.edge.score - a.edge.score);
  const max = {};
  for (const m of MEASURES[kind]) max[m.key] = Math.max(...nodes.map((n) => n[m.key]), 0);
  return { kind, data, nodes, byId, adj, max };
}

function headline(view) {
  const { kind, data, byId, nodes } = view;
  if (kind === "legislators") {
    const cross = data.edges.filter((e) => byId.get(e.source).party !== byId.get(e.target).party);
    const best = cross.reduce((a, b) => (b.score > a.score ? b : a), cross[0]);
    if (!best) return "No ties across party lines are drawn.";
    const a = byId.get(best.source), b = byId.get(best.target);
    return `Example: ${a.name} (${a.party}) and ${b.name} (${b.party}) share ${fmtInt(best.shared_donors)} organizational donors, so they have a shared score of ${best.score.toFixed(2)}.`;
  }
  const both = nodes.filter((n) => n.dem_share > 0 && n.dem_share < 1).length;
  const bridges = [...nodes].sort((a, b) => b.betweenness - a.betweenness).slice(0, 3).map((n) => n.title);
  return `${fmtInt(both)} of these ${fmtInt(nodes.length)} organizations (${pct(both / nodes.length)}) gave to legislators in both parties. ` +
    `The ones that most often link otherwise separate parts of the network: ${listText(bridges)}.`;
}

function explainer(view) {
  if (view.kind === "legislators") {
    return "Two legislators are tied when they share organizational donors. Ties are scored so that a niche donor shared by two people counts more than a donor who funds everyone.";
  }
  return `Two organizations are tied when they fund the same legislators. Drawn: the ${fmtInt(view.nodes.length)} organizations that gave to at least ${view.data.min_reach} legislators.`;
}

function note(view, shownEdges) {
  const who = view.kind === "legislators" ? "legislator's 8" : "organization's 5";
  let text = `Showing each ${who} strongest ties: ${fmtInt(view.data.edges.length)} of ${fmtInt(view.data.total_ties)}.`;
  if (view.kind === "legislators" && state.chamber !== "Both") {
    text += ` Filtered to the ${state.chamber}: ${fmtInt(shownEdges)} ties shown.`;
  }
  return text;
}

// ---------------------------------------------------------------- per-view helpers

const current = () => views[state.view];
const measure = (view = current()) => MEASURES[view.kind].find((m) => m.key === state.size[view.kind]);

function isVisible(node) {
  return node.chamber === undefined || state.chamber === "Both" || node.chamber === state.chamber;
}

function colorOf(view, node) {
  if (view.kind === "legislators") return PARTY_COLOR[node.party] || PARTY_COLOR.Other;
  if (state.color === "type") return TYPE_COLOR[node.type] || TYPE_COLOR.Other;
  return leanColor(node.dem_share, view.data.baseline_dem_share);
}

// Screen pixels per SVG unit, so labels and dots stay readable on small screens
function pxScale() {
  const w = ui.svg?.clientWidth || W;
  return Math.max(w / W, 0.35);
}

function radius(view, node) {
  const m = measure(view);
  const [rMin, rMax] = view.kind === "legislators" ? [3.5, 15] : [2.5, 12];
  const t = view.max[m.key] > 0 ? Math.sqrt(Math.max(node[m.key], 0) / view.max[m.key]) : 0;
  // Keep dots at least about the intended size in screen pixels when the SVG is narrow
  return (rMin + (rMax - rMin) * t) / Math.min(1, Math.max(pxScale(), 0.55));
}

// Positions: the file's x and y, rescaled to the extent of the nodes that have ties.
// Nodes with no ties (an appointed member with no campaign) would otherwise sit at an edge of the
// layout and squeeze everything else; they are drawn in the lower-left corner instead.
const px = (node) => node.px;
const py = (node) => node.py;

function placeNodes(view) {
  const tied = view.nodes.filter((n) => view.adj.get(n.id).length);
  const xs = tied.map((n) => n.x), ys = tied.map((n) => n.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const sx = (v) => PAD + ((v - x0) / (x1 - x0 || 1)) * (W - 2 * PAD);
  const sy = (v) => PAD + ((v - y0) / (y1 - y0 || 1)) * (H - 2 * PAD - 24);
  let lonely = 0;
  for (const n of view.nodes) {
    if (view.adj.get(n.id).length) { n.px = sx(n.x); n.py = sy(n.y); n.lonely = false; }
    else { n.px = PAD + 6 + lonely * 18; n.py = H - PAD + 4; n.lonely = true; lonely += 1; }
  }
  view.lonelyCount = lonely;
}

function hoverLines(view, node) {
  if (view.kind === "legislators") return [node.name, `${partyName(node.party)}, ${node.chamber}, District ${node.district}`];
  return [node.label, `${node.type}, gave to ${fmtInt(node.reach)} legislators, ${pct(node.dem_share)} Democrats`];
}

// ---------------------------------------------------------------- page skeleton

function buildPage(pulled) {
  ui.tabs = ["legislators", "donors"].map((kind) =>
    el("button", {
      type: "button", role: "tab", id: `tab-${kind}`, class: "net-tab",
      "aria-controls": "net-tabpanel", "data-view": kind,
    }, kind === "legislators" ? "Legislators" : "Donors")
  );
  const tablist = el("div", { class: "net-tabs", role: "tablist", "aria-label": "Network view" }, ui.tabs);
  tablist.addEventListener("click", (e) => {
    const tab = e.target.closest("[data-view]");
    if (tab) setView(tab.dataset.view);
  });
  tablist.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const next = state.view === "legislators" ? "donors" : "legislators";
    setView(next);
    document.getElementById(`tab-${next}`).focus();
    e.preventDefault();
  });

  const reset = el("button", { type: "button", class: "net-button" }, "Reset view");
  reset.addEventListener("click", resetAll);

  ui.explainer = el("p", { class: "net-explainer" });
  ui.headline = el("p", { class: "net-headline" });
  ui.legend = el("ul", { class: "net-legend", "aria-label": "Legend" });
  ui.svg = svg("svg", { class: "net-svg", viewBox: `0 0 ${W} ${H}`, role: "img", preserveAspectRatio: "xMidYMid meet" });
  ui.tooltip = el("div", { class: "net-tooltip", hidden: "" });
  ui.note = el("p", { class: "net-note" });
  const wrap = el("div", { class: "net-graph-wrap" }, ui.svg, ui.tooltip);
  ui.wrap = wrap;

  ui.controls = el("div", { class: "net-controls" });
  ui.searchInput = el("input", { id: "net-search", type: "search", autocomplete: "off", "aria-describedby": "net-search-help" });
  ui.results = el("ul", { class: "net-results", "aria-label": "Search results" });
  ui.searchHelp = el("p", { id: "net-search-help", class: "visually-hidden" }, "Type at least 2 characters. Matches appear below as buttons.");
  const search = el("div", { class: "net-search" },
    el("label", { for: "net-search" }, "Find a legislator or organization"), ui.searchInput, ui.searchHelp, ui.results);
  ui.searchInput.addEventListener("input", () => { state.query = ui.searchInput.value; renderResults(); });
  ui.detail = el("div", { class: "net-detail", "aria-live": "polite" });

  const card = el("div", { class: "net-card" }, ui.legend, ui.headline, wrap, ui.note);
  const panel = el("aside", { class: "net-panel", "aria-label": "Controls and details" }, ui.controls, search, ui.detail);

  ui.methods = methodsSection(pulled);

  document.getElementById("app").replaceChildren(

    el("div", { class: "network-hero" },

      el("h1", {}, "Donor Network Explorer Tool"),

      el("p", {},
        "Explore the relationships between Washington State legislators and the organizations that fund their campaigns."
      ),

      // The two views drawn as two linked nodes: a circle each, joined by a line
      el("div", { class: "network-overview" },

        el("div", { class: "overview-node" },
          el("h2", {}, "Legislators"),
          el("p", {}, "Connected by the organizational donors they share.")
        ),

        el("span", { class: "overview-link", "aria-hidden": "true" }),

        el("div", { class: "overview-node" },
          el("h2", {}, "Donors"),
          el("p", {}, "Connected by the legislators they fund together.")
        )
      )
    ),

    el("section", { class: "network-explorer", "aria-label": "Network explorer" },

      // View buttons first, then what the current view shows, then what's included
      el("div", { class: "net-bar" },
        tablist,
        reset
      ),

      ui.explainer,

      el("p", { class: "net-intro" },
        `Organizations that gave to the 147 members of the Washington Legislature seated for the 2026 session, from Public Disclosure Commission reports (pulled ${pulled}). ` +
        "Individual donors and party or caucus committees are left out. Both views are built from the same contribution records."
      ),

      el("div", {
        class: "net-main",
        id: "net-tabpanel",
        role: "tabpanel"
      }, card, panel)
    ),

    ui.methods
  );

  // Graph interaction: hover shows a tooltip, click selects, click on empty space clears
  ui.svg.addEventListener("pointerover", (e) => {
    const id = e.target.dataset?.id;
    if (id) showTooltip(id, e);
  });
  ui.svg.addEventListener("pointermove", (e) => {
    if (e.target.dataset?.id) moveTooltip(e);
  });
  ui.svg.addEventListener("pointerout", (e) => {
    if (e.target.dataset?.id) ui.tooltip.hidden = true;
  });
  ui.svg.addEventListener("click", (e) => {
    const id = e.target.dataset?.id;
    select(id || null);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.selected) select(null);
  });
  new ResizeObserver(() => renderGraph()).observe(ui.svg);
}

// ---------------------------------------------------------------- methods section

// One collapsed <details> per subsection. Ids let the "How is this calculated?" links open them.
function methodsSection(pulled) {
  const totalTies = fmtInt(views.legislators.data.total_ties);
  const baseline = Math.round(views.donors.data.baseline_dem_share * 100);
  const parts = [
    ["methods-included", "Who and what is included",
      `The 147 members seated at the start of the 2026 session (Jan 12, 2026), and every organization that gave to their winning campaigns, as reported to the Public Disclosure Commission (pulled ${pulled}). Individual donors and party or caucus committees are left out. Each member is counted with the campaign that won the seat they held in January 2026. Appointed members with no such campaign appear with no ties.`],
    ["methods-score", "How a tie is scored",
      "Two legislators are tied when at least one organization gave to both. Each shared organization adds to the tie, but not equally: an organization that funds n legislators adds 1 ÷ (n − 1) to each pair it connects. A donor that funds only two legislators adds a full point to their tie. One that funds 100 adds about 0.01. This way a niche donor shared by two people counts for more than a donor who gives to everyone. In the Donors view the same rule runs the other way: two organizations are tied by each legislator they both fund."],
    ["methods-drawn", "Why only some ties are drawn",
      `Almost every pair of legislators shares at least one donor (${totalTies} ties among 147 people), which would draw as a solid blur. The graph shows each legislator's 8 strongest ties (each organization's 5 in the Donors view). All measures are calculated on the full network, not just the ties drawn.`],
    ["methods-shared", "Shared donors",
      "The number of organizations that gave to this legislator and to at least one colleague. It also equals the sum of the legislator's tie scores, because each shared donor splits exactly one point among the colleagues it funds."],
    ["methods-bridge", "Bridge role",
      "Strong ties are treated as short distances (distance = 1 ÷ tie score). For every pair of legislators, the shortest route between them is found. It can be their direct tie, or a path through others when that adds up shorter. A legislator's bridge role is the share of all those shortest routes that pass through them. A score of 0 means no shortest route runs through them. Because nearly everyone is directly tied, this measure mostly rewards legislators with many very strong ties; it is more distinctive in the Donors view."],
    ["methods-reach", "Reach and lean (Donors view)",
      `Reach is the number of seated legislators an organization gave to. Lean compares the share of its recipients who are Democrats with the Legislature as a whole (${baseline}% Democrats), so grey means it gives in the same proportions as the Legislature, not 50/50.`],
    ["methods-names", "How names were cleaned",
      "Campaigns type donor names themselves, so one organization can appear under several spellings. That would make it look like several small donors and inflate tie scores. We merged spellings by hand in three review rounds, starting with the ones that most affected the strongest ties. An association and its own PAC count as one donor. Smaller spelling variants remain."],
    ["methods-limits", "What this does and doesn't show",
      "A shared donor means two legislators received money from the same organization. It does not show coordination, influence or how anyone votes. The strongest ties are the most reliable results; the exact order of lower-ranked ties can shift with further name cleanup."],
  ];
  return el("section", {
    class: "net-methods editorial-panel dark-panel",
    "aria-labelledby": "methods-heading"
  },

    el("div", { class: "editorial-heading" },

      el("h2", { id: "methods-heading" },
        "Understanding the network"
      )
    ),

    el("div", { class: "editorial-content" },

      el("p", { class: "editorial-lead" },
        "How these measures are calculated."
      ),

      parts.map(([id, title, text]) =>
        el("details", {
          id,
          class: "net-method"
        },
          el("summary", {}, title),
          el("p", {}, text)
        )
      )
    )
  );
}

// Which subsection explains each "Size by" choice
const METHOD_FOR = { weighted_degree: "methods-shared", betweenness: "methods-bridge", reach: "methods-reach" };

function openMethod(id) {
  const details = document.getElementById(id);
  if (!details) return;
  details.open = true;
  details.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  details.querySelector("summary").focus({ preventScroll: true });
}

// "How is this calculated?" for a "Size by" measure key, or for a methods subsection id directly
function methodLink(key) {
  const id = METHOD_FOR[key] || key;
  const a = el("a", { href: `#${id}`, class: "net-method-link" }, "How is this calculated?");
  a.addEventListener("click", (e) => { e.preventDefault(); openMethod(id); });
  return a;
}

// ---------------------------------------------------------------- state changes

function setView(kind) {
  if (state.view === kind) return;
  state.view = kind;
  state.selected = null;
  renderAll();
}

function select(id, { focusDetail = false } = {}) {
  const view = current();
  if (id && !view.byId.has(id)) id = null;
  if (id && !isVisible(view.byId.get(id))) state.chamber = "Both";  // a hidden legislator: show everyone
  state.selected = id;
  ui.tooltip.hidden = true;
  renderControls();
  renderGraph();
  renderDetail();
  if (focusDetail) ui.detail.querySelector("h3")?.focus();
}

function resetAll() {
  Object.assign(state, structuredClone(DEFAULTS), { selected: null, query: "" });
  ui.searchInput.value = "";
  renderAll();
}

function renderAll() {
  const view = current();
  for (const tab of ui.tabs) {
    const active = tab.dataset.view === state.view;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  }
  document.getElementById("net-tabpanel").setAttribute("aria-labelledby", `tab-${state.view}`);
  ui.explainer.textContent = explainer(view);
  // The legislator example mentions a tie score, so it links to how ties are scored
  ui.headline.replaceChildren(view.headlineText,
    ...(view.kind === "legislators" ? [" ", methodLink("methods-score")] : []));
  renderControls();
  renderLegend();
  renderGraph();
  renderResults();
  renderDetail();
}

// ---------------------------------------------------------------- side panel controls

function toggleGroup(name, title, options, currentValue, onPick, help) {
  const group = el("div", { class: "net-toggle", role: "group", "aria-label": title },
    options.map((o) => {
      const b = el("button", {
        type: "button", "aria-pressed": String(o.value === currentValue), "data-ctl": `${name}:${o.value}`,
      }, o.label);
      b.addEventListener("click", () => onPick(o.value));
      return b;
    })
  );
  return el("div", { class: "net-control" }, el("h2", {}, title), group, help ? el("p", { class: "net-help" }, ...[].concat(help)) : null);
}

function renderControls() {
  const view = current();
  const focused = document.activeElement?.dataset?.ctl;
  const parts = [
    toggleGroup("size", "Size by",
      MEASURES[view.kind].map((m) => ({ value: m.key, label: m.label })),
      state.size[view.kind],
      (v) => { state.size[view.kind] = v; renderControls(); renderGraph(); renderDetail(); },
      [measure(view).help, " ", methodLink(measure(view).key)]),
  ];
  if (view.kind === "donors") {
    parts.push(toggleGroup("color", "Color by",
      [{ value: "lean", label: "Lean" }, { value: "type", label: "Donor type" }],
      state.color,
      (v) => { state.color = v; renderControls(); renderLegend(); renderGraph(); renderDetail(); }));
  } else {
    parts.push(toggleGroup("chamber", "Chamber",
      ["Both", "House", "Senate"].map((c) => ({ value: c, label: c })),
      state.chamber,
      (v) => {
        state.chamber = v;
        if (state.selected && !isVisible(view.byId.get(state.selected))) state.selected = null;
        renderControls(); renderGraph(); renderResults(); renderDetail();
      }));
  }
  ui.controls.replaceChildren(...parts);
  if (focused) ui.controls.querySelector(`[data-ctl="${focused}"]`)?.focus();
}

function renderLegend() {
  const view = current();
  const item = (color, text) => el("li", {}, el("span", { class: "net-swatch", style: `background:${color}`, "aria-hidden": "true" }), text);
  let items;
  if (view.kind === "legislators") {
    items = [item(PARTY_COLOR.D, "Democrat"), item(PARTY_COLOR.R, "Republican")];
  } else if (state.color === "type") {
    items = Object.entries(TYPE_COLOR).map(([t, c]) => item(c, t));
  } else {
    const base = Math.round(view.data.baseline_dem_share * 100);
    items = [
      item(LEAN_D, "Favors D more than the Legislature does"),
      item(LEAN_GREY, `Matches the Legislature (${base}% D)`),
      item(LEAN_R, "Favors R more"),
    ];
  }
  items.push(el("li", { class: "net-size-note" }, `Dot size: ${measure(view).label.toLowerCase()}`));
  ui.legend.replaceChildren(...items);
}

// ---------------------------------------------------------------- graph

function renderGraph() {
  const view = current();
  if (!view) return;
  const k = pxScale();
  const visible = view.nodes.filter(isVisible);
  const visibleIds = new Set(visible.map((n) => n.id));
  const edges = view.data.edges.filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target));
  const sel = state.selected;
  const neighbors = new Set(sel ? view.adj.get(sel).map((a) => a.other).filter((id) => visibleIds.has(id)) : []);
  const lit = (id) => !sel || id === sel || neighbors.has(id);

  // All edges in one path; the selected node's edges in a second path on top
  let d = "", dHl = "";
  for (const e of edges) {
    const a = view.byId.get(e.source), b = view.byId.get(e.target);
    const seg = `M${px(a).toFixed(1)} ${py(a).toFixed(1)}L${px(b).toFixed(1)} ${py(b).toFixed(1)}`;
    if (sel && (e.source === sel || e.target === sel)) dHl += seg; else d += seg;
  }
  const base = svg("path", { class: "net-edges", d, "stroke-width": (0.8 / k).toFixed(2), "stroke-opacity": sel ? 0.05 : view.kind === "legislators" ? 0.22 : 0.16 });
  const hl = svg("path", { class: "net-edges-hl", d: dHl, "stroke-width": (1.4 / k).toFixed(2), "stroke-opacity": 0.65 });

  // Big dots first so small ones stay on top and clickable
  const order = [...visible].sort((a, b) => radius(view, b) - radius(view, a));
  const dots = svg("g");
  const hits = svg("g");
  for (const n of order) {
    const r = radius(view, n);
    const c = svg("circle", {
      class: `net-node${lit(n.id) ? "" : " is-faded"}${n.id === sel ? " is-selected" : ""}`,
      cx: px(n).toFixed(1), cy: py(n).toFixed(1), r: r.toFixed(2), fill: colorOf(view, n),
      "stroke-width": ((n.id === sel ? 2.5 : 0.8) / k).toFixed(2),
    });
    dots.append(c);
    hits.append(svg("circle", { class: "net-hit", cx: px(n).toFixed(1), cy: py(n).toFixed(1), r: (r + 4 / k).toFixed(2), "data-id": n.id }));
  }

  // Labels (Donors view only; legislator names show on hover):
  // the 7 largest nodes, or the selection and its 6 largest neighbors
  const key = measure(view).key;
  const bySize = (a, b) => b[key] - a[key];
  const labelled = view.kind === "legislators" ? []
    : sel
      ? [view.byId.get(sel), ...[...neighbors].map((id) => view.byId.get(id)).sort(bySize).slice(0, NEIGHBOR_LABELS)]
      : [...visible].sort(bySize).slice(0, LABEL_COUNT);
  const labels = svg("g");
  const fontSize = 13 / k;
  const placed = [];  // label boxes already drawn, to nudge the next one up or down instead of overlapping
  const overlaps = (b) => placed.some((p) => b.x0 < p.x1 && b.x1 > p.x0 && b.y0 < p.y1 && b.y1 > p.y0);
  for (const n of labelled) {
    const r = radius(view, n);
    const right = px(n) > W * 0.8;  // near the right edge: put the label on the left
    const x = px(n) + (right ? -(r + 4 / k) : r + 4 / k);
    const width = n.title.length * fontSize * 0.56;  // rough text width for the overlap check
    let y = py(n) + fontSize * 0.35;
    for (const step of [0, -1, 1, -2, 2, -3, 3]) {
      const yy = py(n) + fontSize * 0.35 + step * fontSize * 1.15;
      const box = { x0: right ? x - width : x, x1: right ? x : x + width, y0: yy - fontSize, y1: yy + fontSize * 0.2 };
      if (!overlaps(box)) { y = yy; placed.push(box); break; }
    }
    const t = svg("text", {
      class: "net-label",
      x: x.toFixed(1),
      y: y.toFixed(1),
      "text-anchor": right ? "end" : "start",
      "font-size": fontSize.toFixed(1),
      "stroke-width": (3 / k).toFixed(2),
    });
    t.textContent = n.title;
    labels.append(t);
  }

  // Caption for nodes with no ties, drawn in the lower-left corner
  const lonely = visible.filter((n) => n.lonely);
  const extra = [];
  if (lonely.length) {
    const cap = svg("text", {
      class: "net-label", x: (PAD + 6 + lonely.length * 18).toFixed(1), y: (H - PAD + 4 + fontSize * 0.35).toFixed(1),
      "font-size": (fontSize * 0.9).toFixed(1), "stroke-width": (3 / k).toFixed(2), "font-weight": "500",
    });
    cap.textContent = view.kind === "legislators" ? "No ties (appointed, no campaign data)" : "No ties";
    extra.push(cap);
  }

  ui.svg.replaceChildren(base, hl, dots, labels, ...extra, hits);
  ui.svg.setAttribute("aria-label", svgSummary(view, visible.length));
  ui.note.textContent = note(view, edges.length);
}

function svgSummary(view, shown) {
  const what = view.kind === "legislators"
    ? `Network of ${shown} legislators${state.chamber === "Both" ? "" : ` in the ${state.chamber}`}, tied by shared organizational donors, colored by party`
    : `Network of ${shown} organizations tied by the legislators they both fund, colored by ${state.color === "type" ? "donor type" : "partisan lean"}`;
  const sel = state.selected ? ` ${current().byId.get(state.selected).title} is selected.` : "";
  return `${what}. ${view.headlineText}${sel}`;
}

function showTooltip(id, e) {
  const view = current();
  const node = view.byId.get(id);
  if (!node) return;
  const [title, line] = hoverLines(view, node);
  ui.tooltip.replaceChildren(el("strong", {}, title), el("span", {}, line));
  ui.tooltip.hidden = false;
  moveTooltip(e);
}

function moveTooltip(e) {
  const box = ui.wrap.getBoundingClientRect();
  const tip = ui.tooltip.getBoundingClientRect();
  let x = e.clientX - box.left + 14;
  let y = e.clientY - box.top + 14;
  if (x + tip.width > box.width) x = e.clientX - box.left - tip.width - 14;
  if (y + tip.height > box.height) y = e.clientY - box.top - tip.height - 14;
  ui.tooltip.style.left = `${Math.max(0, x)}px`;
  ui.tooltip.style.top = `${Math.max(0, y)}px`;
}

// ---------------------------------------------------------------- search

function matches(view, query) {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const key = measure(view).key;
  return view.nodes
    .filter((n) => isVisible(n) && n.title.toLowerCase().includes(q))
    .sort((a, b) => (b.title.toLowerCase().startsWith(q) - a.title.toLowerCase().startsWith(q)) || b[key] - a[key]);
}

function renderResults() {
  const view = current();
  const q = state.query.trim();
  if (q.length < 2) { ui.results.replaceChildren(); return; }
  const found = matches(view, q).slice(0, 6);
  if (found.length) {
    ui.results.replaceChildren(...found.map((n) => el("li", {}, nodeRow(view, n, subLine(view, n)))));
    return;
  }
  // A legislator hidden only by the chamber filter: offer to show both chambers
  if (view.kind === "legislators" && state.chamber !== "Both") {
    const hidden = view.nodes.filter((n) => !isVisible(n) && n.title.toLowerCase().includes(q.toLowerCase()));
    if (hidden.length) {
      const other = state.chamber === "Senate" ? "House" : "Senate";
      const both = el("button", { type: "button", class: "net-button" }, "Show both chambers");
      both.addEventListener("click", () => {
        state.chamber = "Both";
        renderControls(); renderGraph(); renderResults(); renderDetail();
        ui.results.querySelector("button")?.focus();
      });
      ui.results.replaceChildren(el("li", {},
        el("p", {}, `No matches in the ${state.chamber}. ${hidden.length} found in the ${other}.`), both));
      return;
    }
  }
  const otherKind = view.kind === "legislators" ? "donors" : "legislators";
  const otherName = otherKind === "donors" ? "Donors" : "Legislators";
  const inOther = views[otherKind].nodes.filter((n) => n.title.toLowerCase().includes(q.toLowerCase())).length;
  const switchBtn = el("button", { type: "button", class: "net-button" }, `Search the ${otherName} view`);
  switchBtn.addEventListener("click", () => { setView(otherKind); ui.searchInput.focus(); });
  ui.results.replaceChildren(el("li", {},
    el("p", {}, `No matches in this view${view.kind === "legislators" && state.chamber !== "Both" ? ` (${state.chamber} only)` : ""}. ` +
      (inOther ? `${inOther} found in the ${otherName} view.` : `Try the ${otherName} view.`)),
    switchBtn));
}

function subLine(view, n) {
  return view.kind === "legislators" ? `${n.party}, ${n.chamber} ${n.district}` : `${n.type}, ${fmtInt(n.reach)}`;
}

// A clickable row that selects a node: color dot, name, and a short note
function nodeRow(view, n, sub) {
  const b = el("button", { type: "button", class: "net-row" },
    el("span", { class: "net-swatch", style: `background:${colorOf(view, n)}`, "aria-hidden": "true" }),
    el("span", { class: "net-name" }, n.title),
    el("span", { class: "net-sub" }, sub));
  b.addEventListener("click", () => select(n.id, { focusDetail: true }));
  return b;
}

// ---------------------------------------------------------------- details or top 10

function renderDetail() {
  const view = current();
  if (state.selected) {
    ui.detail.replaceChildren(view.kind === "legislators" ? legislatorCard(view, view.byId.get(state.selected)) : donorCard(view, view.byId.get(state.selected)));
  } else {
    ui.detail.replaceChildren(topTen(view));
  }
}

function topTen(view) {
  const m = measure(view);
  const top = view.nodes.filter(isVisible).sort((a, b) => b[m.key] - a[m.key]).slice(0, 10);
  const max = Math.max(top[0]?.[m.key] || 0, 1e-9);
  return el("div", { class: "net-top" },
    el("h2", {}, `Top 10 by ${m.label.toLowerCase()}`),
    el("ol", { class: "net-toplist" }, top.map((n, i) => {
      const b = el("button", { type: "button", class: "net-row", "aria-label": `${i + 1}. ${n.title}, ${m.label} ${m.format(n[m.key])}` },
        el("span", { class: "net-rank", "aria-hidden": "true" }, i + 1),
        el("span", { class: "net-name", "aria-hidden": "true" }, n.title),
        el("span", { class: "net-bar-track", "aria-hidden": "true" },
          el("span", { class: "net-bar-fill", style: `width:${Math.round((n[m.key] / max) * 100)}%;background:${colorOf(view, n)}` })),
        el("span", { class: "net-val", "aria-hidden": "true" }, m.format(n[m.key])));
      b.addEventListener("click", () => select(n.id, { focusDetail: true }));
      return el("li", {}, b);
    }))
  );
}

function closeButton() {
  const b = el("button", { type: "button", class: "net-close", "aria-label": "Close details" }, "×");
  b.addEventListener("click", () => { select(null); ui.searchInput.focus(); });
  return b;
}

function tiesList(view, node, describe) {
  const ties = view.adj.get(node.id).slice(0, TIES_SHOWN);
  if (!ties.length) return el("p", { class: "net-help" }, "No ties drawn.");
  return el("ul", { class: "net-ties" }, ties.map(({ other, edge }) =>
    el("li", {}, nodeRow(view, view.byId.get(other), describe(edge)))));
}

function legislatorCard(view, n) {
  const total = view.nodes.length;
  const facts = [
    ["Shared donors", `${fmtInt(n.weighted_degree)} (#${rankOf(view, n, "weighted_degree")} of ${total})`],
    ["Bridge role", n.betweenness > 0 ? `${n.betweenness.toFixed(3)} (#${rankOf(view, n, "betweenness")} of ${total})` : "none"],
  ];
  return el("div", { class: "net-detail-card" },
    el("h2", {}, "Selected legislator"),
    closeButton(),
    el("h3", { tabindex: "-1" }, n.name),
    el("p", { class: "net-meta-line" }, `${partyName(n.party)}, ${n.chamber}, District ${n.district}`),
    n.appointed ? el("p", { class: "net-note-box" }, "Appointed; no campaign finance data for this period.") : null,
    el("dl", { class: "net-facts" }, facts.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])),
    el("h4", {}, "Strongest ties"),
    tiesList(view, n, (e) => `${fmtInt(e.shared_donors)} shared, score ${e.score.toFixed(2)}`),
    el("a", { class: "net-profile-link", href: `legislator.html?id=${encodeURIComponent(n.id)}` }, `Open ${n.name}'s profile →`)
  );
}

function donorCard(view, n) {
  const total = view.nodes.length;
  const base = Math.round(view.data.baseline_dem_share * 100);
  const facts = [
    ["Type", n.type],
    ["Gave to", `${fmtInt(n.reach)} legislators (#${rankOf(view, n, "reach")} of ${total})`],
    ["Share to Democrats", `${pct(n.dem_share)} (Legislature: ${base}%)`],
    ["Bridge role", n.betweenness > 0 ? `${n.betweenness.toFixed(3)} (#${rankOf(view, n, "betweenness")} of ${total})` : "none"],
  ];
  return el("div", { class: "net-detail-card" },
    el("h2", {}, "Selected organization"),
    closeButton(),
    el("h3", { tabindex: "-1" }, n.label),
    el("dl", { class: "net-facts" }, facts.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])),
    el("h4", {}, "Strongest ties"),
    tiesList(view, n, (e) => `${fmtInt(e.shared_legislators)} legislators in common`)
  );
}

// ---------------------------------------------------------------- start

(async () => {
  try {
    const [legs, donors] = await Promise.all([
      loadJSON("data/network/legislators.json"),
      loadJSON("data/network/donors.json"),
    ]);
    views.legislators = prepare("legislators", legs);
    views.donors = prepare("donors", donors);
    for (const v of Object.values(views)) { v.headlineText = headline(v); placeNodes(v); }
    buildPage(legs.pulled);
    renderAll();
    // Links from other pages (e.g. network.html#methods-score) open that methods subsection
    if (location.hash.startsWith("#methods-")) openMethod(location.hash.slice(1));
  } catch (error) {
    showError(error);
  }
})();
