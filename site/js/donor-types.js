// Donor-type colors shared by the map and the district profile. Owner: map lead.
// Each type keeps its color everywhere on the site, whatever its rank or size.
// Hues are a colorblind-checked categorical set, kept in this order: slices are drawn
// in this order too, so neighbouring slices are always a pair that was checked.
// None of them is the party blue or red, so a donor type never reads as a party.

const DONOR_TYPES = [
  { type: "Business", color: "#257de0" },
  { type: "Labor", color: "#f47230" },
  { type: "Party/caucus", color: "#00b894" },
  { type: "PACs", color: "#f2a600" },
  { type: "Individuals", color: "#ee7fac" },
  { type: "Candidate's own money", color: "#008a17" },
  { type: "Other", color: "#6a4ce2" },
];

const PARTY_COLORS = { D: "#2b5da8", R: "#b8392e", Other: "#6b6f73" };

function donorTypeColor(type) {
  const match = DONOR_TYPES.find((t) => t.type === type);
  return match ? match.color : DONOR_TYPES[DONOR_TYPES.length - 1].color;
}

// by_type object -> [{type, amount, share, color}] in the fixed type order, zero amounts dropped.
// Unknown types (if the pipeline adds one) are folded into "Other" rather than given a new color.
function typeEntries(byType) {
  const totals = new Map();
  for (const [type, amount] of Object.entries(byType || {})) {
    if (!amount) continue;
    const key = DONOR_TYPES.some((t) => t.type === type) ? type : "Other";
    totals.set(key, (totals.get(key) || 0) + amount);
  }
  const sum = [...totals.values()].reduce((a, b) => a + b, 0) || 1;
  return DONOR_TYPES.filter((t) => totals.has(t.type)).map((t) => ({
    type: t.type,
    color: t.color,
    amount: totals.get(t.type),
    share: totals.get(t.type) / sum,
  }));
}

function percent(share) {
  if (share > 0 && share < 0.01) return "<1%";
  return `${Math.round(share * 100)}%`;
}

// Thin segmented bar: a quick look at the split, the text beside it gives the figures
function splitBar(byType, label) {
  const entries = typeEntries(byType);
  return el("div", { class: "split-bar", role: "img", "aria-label": label || entries.map((e) => `${e.type} ${percent(e.share)}`).join(", ") },
    entries.map((e) => el("span", { style: `flex-grow: ${e.share}; background: ${e.color}`, title: `${e.type}: ${percent(e.share)}` }))
  );
}

// Like replaceChildren, but skips null/false children and flattens arrays (as el() does)
function fill(node, ...children) {
  node.replaceChildren(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
}

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
