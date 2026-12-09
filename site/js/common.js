// Shared helpers for every page. Owner: design lead.
// Pages call renderChrome("<page>") first, then load their data with loadJSON().

const SNAPSHOT_NOTE =
  "This site shows the Washington State Legislature as it served in 2025–26. It does not reflect the November 2026 election.";

const NAV = [
  { page: "map", href: "index.html", label: "Find your district" },
  { page: "directory", href: "directory.html", label: "District directory" },
  { page: "network", href: "network.html", label: "Network explorer" },
  { page: "about", href: "about.html", label: "About" },
];

// Small element builder. Uses textContent, so data is never interpreted as HTML.
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}


function renderChrome(activePage) {
  const nav = el("nav", { "aria-label": "Main" },
    NAV.map((item) =>
      el("a", {
        href: item.href,
        "aria-current": item.page === activePage ? "page" : null
      }, item.label)
    )
  );

  const brand = el("a", {
    href: "index.html",
    class: "site-brand"
  },
    // Logo: Washington's outline with a red-and-blue donor network (made by scripts/make_logo.py)
    el("img", { class: "brand-logo", src: "img/logo.svg", alt: "", width: "76", height: "51" }),
    el("div", { class: "brand-text" },
      el("span", { class: "site-title" }, "Olympia Money Map")
    )
  );

  const header = el("header", { class: "site-header" },
    el("div", { class: "header-container" },
      brand,
      nav
    )
  );

  const banner = el("div", { class: "banner", role: "note" },
    el("div", { class: "banner-container" },
      el("span", { class: "snapshot-label" }, "Data Snapshot"),
      el("span", {}, SNAPSHOT_NOTE)
    )
  );

  const footer = el("footer", { class: "site-footer" },
    el("div", { class: "footer-container" },
      el("div", { class: "footer-brand" },
        el("h3", {}, "Olympia Money Map"),
        el("p", {}, "Exploring campaign finance in Washington State.")
      ),

      el("div", { class: "footer-links" },
        el("h3", {}, "Explore"),
        NAV.map((item) =>
          el("a", { href: item.href }, item.label)
        )
      ),

      el("div", { class: "footer-sources" },
        el("h3", {}, "Data Sources"),
        el("a", { href: "https://www.pdc.wa.gov/" },
          "Public Disclosure Commission"
        ),
        el("a", { href: "https://leg.wa.gov/" },
          "Washington State Legislature"
        ),
        el("span", { id: "pulled-date" })
      )
    ),

    el("div", { class: "footer-bottom" },
      "Olympia Money Map · 2026"
    )
  );

  document.body.prepend(banner);
  document.body.prepend(header);
  document.body.append(footer);

  watchHeaderHeight(header);
  watchTitleCard();
}

// The header stays at the top of the screen (position: sticky in style.css). Its height goes in
// --header-h so scroll targets and other sticky panels can sit just below it instead of under it.
function watchHeaderHeight(header) {
  const set = () => document.documentElement.style.setProperty("--header-h", `${header.offsetHeight}px`);
  set();
  new ResizeObserver(set).observe(header);
}

// Title cards (the big green card at the top of each page) are the only thing on screen when a
// page loads: edge to edge and the full height of the window (style.css, .has-title-card). The
// header slides in once the visitor has scrolled most of the way past the card, the data-snapshot
// note moves to just below the card, and a "← Back to …" link above the card moves inside it.
// Pages that draw their card after loading data get it picked up when it appears.
const TITLE_CARDS = ".home-hero, .network-hero, .about-hero, .directory-hero, .district-hero, .profile-hero";

function watchTitleCard() {
  const app = document.getElementById("app");
  if (!app) return;
  const found = () => {
    const card = app.querySelector(TITLE_CARDS);
    if (!card || card.dataset.titleCard) return false;
    card.dataset.titleCard = "on";
    card.classList.add("title-card");
    // Hide the header at once (no slide) when the card first appears; scrolling slides it after that
    document.body.classList.add("has-title-card", "title-card-settling");
    setTimeout(() => document.body.classList.remove("title-card-settling"), 600);

    // Nothing above the card: the back link goes inside it, the snapshot note right after it
    const back = card.previousElementSibling;
    if (back && back.matches("a.back")) { back.classList.add("title-back"); card.prepend(back); }
    const banner = document.querySelector(".banner");
    if (banner) card.after(banner);

    revealHeaderAfter(card);
    animateTitleCard(card);
    return true;
  };
  if (found()) return;
  const watch = new MutationObserver(() => { if (found()) watch.disconnect(); });
  watch.observe(app, { childList: true, subtree: true });
}

// The header stays hidden while the card fills the screen and slides in once 60% of the card has
// scrolled away. Keyboard users who tab into it always see it.
function revealHeaderAfter(card) {
  const header = document.querySelector(".site-header");
  if (!header) return;
  let focused = false;
  const update = () => {
    const hidden = !focused && window.scrollY < card.offsetHeight * 0.6;
    document.body.classList.toggle("header-hidden", hidden);
  };
  header.addEventListener("focusin", () => { focused = true; update(); });
  header.addEventListener("focusout", () => { focused = false; update(); });
  window.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update);
  update();
}

// --scroll-out goes from 0 (card fully in view) to 1 (scrolled past); style.css turns it into
// a slight shrink, lift and fade. Skipped for visitors who prefer reduced motion.
function animateTitleCard(card) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let ticking = false;
  const update = () => {
    ticking = false;
    // Based on scroll distance, not the card's on-screen box, which the animation itself transforms
    const passed = Math.min(Math.max(window.scrollY / Math.max(card.offsetHeight, 1), 0), 1);
    card.style.setProperty("--scroll-out", passed.toFixed(3));
  };
  window.addEventListener("scroll", () => {
    if (!ticking) { ticking = true; requestAnimationFrame(update); }
  }, { passive: true });
  update();
}


async function loadJSON(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Couldn't load ${path} (status ${response.status}). Check the address and try again.`);
  const data = await response.json();
  if (data.pulled) {
    const slot = document.getElementById("pulled-date");
    if (slot) slot.textContent = `Data pulled: ${data.pulled}.`;
  }
  return data;
}

function getParam(name) {
  return new URLSearchParams(window.location.search).get(name);
}

function money(amount) {
  if (amount === null || amount === undefined) return "Not available";
  return amount.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function partyName(code) {
  return { D: "Democrat", R: "Republican" }[code] || "Other";
}

function partyTag(code) {
  return el("span", { class: `party party-${code}` }, partyName(code));
}

function legislatorLink(leg) {
  return el("a", { href: `legislator.html?id=${encodeURIComponent(leg.id)}` }, leg.name);
}

// Table of donors: rank, name, type, amount
function donorTable(donors) {
  return el("table", {},
    el("thead", {}, el("tr", {},
      el("th", { scope: "col" }, el("span", { class: "visually-hidden" }, "Rank")),
      el("th", { scope: "col" }, "Donor"),
      el("th", { scope: "col" }, "Type"),
      el("th", { scope: "col", class: "amount" }, "Given")
    )),
    el("tbody", {}, donors.map((d, i) =>
      el("tr", {},
        el("td", { class: "rank" }, i + 1),
        el("td", {}, d.name),
        el("td", {}, d.type),
        el("td", { class: "amount" }, money(d.amount))
      )
    ))
  );
}

// Horizontal bars for money by donor type
function typeBars(byType) {
  const entries = Object.entries(byType).sort((a, b) => b[1] - a[1]);
  const max = Math.max(...entries.map(([, v]) => v), 1);
  return el("ul", { class: "bars" }, entries.map(([type, amount]) =>
    el("li", {},
      el("span", {}, type),
      el("span", { class: "track", "aria-hidden": "true" },
        el("span", { class: "fill", style: `width: ${Math.round((amount / max) * 100)}%` })
      ),
      el("span", { class: "amount" }, money(amount))
    )
  ));
}

function showError(error) {
  const app = document.getElementById("app");
  app.replaceChildren(el("p", { class: "error" }, error.message));
  console.error(error);
}
