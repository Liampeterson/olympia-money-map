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

  const banner = el("div", { class: "banner", role: "note" },
    el("div", { class: "banner-container" },
      el("span", { class: "snapshot-label" }, "Data Snapshot"),
      el("span", {}, SNAPSHOT_NOTE)
    )
  );

  const header = el("header", { class: "site-header" },
    el("div", { class: "header-container" },
      brand,
      nav
    ),
    banner  // the data-snapshot note stays at the top with the menu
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

  document.body.prepend(header);
  document.body.append(footer);

  watchHeaderHeight(header);
  watchTitleCard();
  startBackgroundNetwork();
}

// The header stays at the top of the screen (position: sticky in style.css). Its height goes in
// --header-h so scroll targets and other sticky panels can sit just below it instead of under it.
function watchHeaderHeight(header) {
  const set = () => document.documentElement.style.setProperty("--header-h", `${header.offsetHeight}px`);
  set();
  new ResizeObserver(set).observe(header);
}

// Title cards (the big green card at the top of each page) fill the screen below the header when
// a page loads (style.css, .has-title-card), with a bouncing arrow at the bottom that scrolls past
// them. A "← Back to …" link above the card moves inside it. Pages that draw their card after loading data get it picked up when it appears.
// The data-snapshot note is part of the sticky header, so it stays at the top of the screen.
const TITLE_CARDS = ".home-hero, .network-hero, .about-hero, .directory-hero, .district-hero, .profile-hero";

function watchTitleCard() {
  const app = document.getElementById("app");
  if (!app) return;
  const found = () => {
    const card = app.querySelector(TITLE_CARDS);
    if (!card || card.dataset.titleCard) return false;
    card.dataset.titleCard = "on";
    card.classList.add("title-card");
    document.body.classList.add("has-title-card");

    // Nothing between the header and the card: the back link goes inside it
    const back = card.previousElementSibling;
    if (back && back.matches("a.back")) { back.classList.add("title-back"); card.prepend(back); }

    card.append(scrollArrow(card));
    addTitleBackdrop(card);
    animateTitleCard(card);
    return true;
  };
  if (found()) return;
  const watch = new MutationObserver(() => { if (found()) watch.disconnect(); });
  watch.observe(app, { childList: true, subtree: true });
}

// How far the green runs past the bottom of the card while fading out (the fade itself is
// TITLE_FADE px tall, in style.css as --title-fade too)
const TITLE_FADE = 260;
const TITLE_FADE_PAST = 160;

// The card's dark green is a separate layer behind the background network (z-index -2, under the
// network's -1), so the network shows at full strength behind the card's text. It follows the card's
// position and size.
function addTitleBackdrop(card) {
  const backdrop = el("div", { class: "title-backdrop", "aria-hidden": "true" });
  document.body.append(backdrop);
  const sync = () => {
    backdrop.style.top = `${card.offsetTop}px`;
    backdrop.style.height = `${card.offsetHeight + TITLE_FADE_PAST}px`;  // fades out below the card
  };
  sync();
  new ResizeObserver(sync).observe(card);
  window.addEventListener("resize", sync);
  window.addEventListener("load", sync);
}

// A bouncing arrow at the bottom of the title card; clicking it scrolls to what comes after the card
function scrollArrow(card) {
  const button = el("button", { type: "button", class: "title-scroll", "aria-label": "Scroll down" });
  button.innerHTML = '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" focusable="false">' +
    '<path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  button.addEventListener("click", () => {
    const header = document.querySelector(".site-header");
    const top = card.offsetTop + card.offsetHeight - (header ? header.offsetHeight : 0);
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
  });
  return button;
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
    document.documentElement.style.setProperty("--scroll-out", passed.toFixed(3));
  };
  window.addEventListener("scroll", () => {
    if (!ticking) { ticking = true; requestAnimationFrame(update); }
  }, { passive: true });
  update();
}


// ---------------------------------------------------------------- background network
// A decorative network drawn on a canvas fixed behind the whole page (cards sit on top of it; the
// title card is slightly see-through so it shows there too). Nodes drift gently. The node under the
// cursor lights up green, its links turn green, and links near the cursor get stronger. The canvas
// never takes clicks; the cursor is tracked on the window, so it reacts even under a card.
// Purely decorative: hidden from screen readers, and still (no drift) for reduced-motion visitors.

function startBackgroundNetwork() {
  if (document.getElementById("bg-network")) return;
  const canvas = el("canvas", { id: "bg-network", "aria-hidden": "true" });
  document.body.prepend(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const BLUE = "43, 93, 168", RED = "184, 57, 46", GREEN = "61, 214, 132", LINK = "85, 99, 107";
  const HOVER_RADIUS = 22;    // px: how close the cursor must be to light a node
  const NEAR_RADIUS = 110;    // px: links within this distance of the cursor get stronger
  let nodes = [], links = [], width = 0, height = 0, ratio = 1;
  let mouse = null, hovered = -1, frame = 0, running = false;

  // Roughly one node per 16,000 square pixels, each linked to its 3 nearest neighbors
  function build() {
    ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

    const count = Math.max(24, Math.min(140, Math.round((width * height) / 16000)));
    nodes = Array.from({ length: count }, (_, i) => ({
      hx: Math.random() * width,
      hy: Math.random() * height,
      phase: Math.random() * Math.PI * 2,
      speed: 0.00025 + Math.random() * 0.00035,
      reach: 6 + Math.random() * 10,
      r: 2.2 + Math.random() * 2.2,
      color: i % 2 ? BLUE : RED,
      x: 0, y: 0,
    }));
    const seen = new Set();
    links = [];
    nodes.forEach((a, i) => {
      nodes.map((b, j) => [j, (a.hx - b.hx) ** 2 + (a.hy - b.hy) ** 2])
        .filter(([j]) => j !== i)
        .sort((p, q) => p[1] - q[1])
        .slice(0, 3)
        .forEach(([j]) => {
          const key = i < j ? `${i}-${j}` : `${j}-${i}`;
          if (!seen.has(key)) { seen.add(key); links.push([Math.min(i, j), Math.max(i, j)]); }
        });
    });
    place(performance.now());
  }

  function place(t) {
    for (const n of nodes) {
      const d = still ? 0 : n.reach;
      n.x = n.hx + Math.sin(t * n.speed + n.phase) * d;
      n.y = n.hy + Math.cos(t * n.speed * 0.8 + n.phase) * d;
    }
  }

  // Distance from the cursor to a link (a line segment)
  function nearness(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((mouse.x - a.x) * dx + (mouse.y - a.y) * dy) / len));
    return Math.hypot(mouse.x - (a.x + t * dx), mouse.y - (a.y + t * dy));
  }

  // How much of the dark title backdrop is under a point: 1 on the green, 0 on the page, and in
  // between through the fade at its bottom. Links and nodes are drawn lighter where it's dark.
  let dark = null;
  const darkness = (x, y) => {
    if (!dark || x < dark.left || x > dark.right || y < dark.top || y > dark.bottom) return 0;
    const fadeTop = dark.bottom - TITLE_FADE * dark.scale;
    return y <= fadeTop ? 1 : Math.max(0, (dark.bottom - y) / (dark.bottom - fadeTop));
  };
  const mixRGB = (a, b, t) => a.split(",").map((v, k) => Math.round(+v + (+b.split(",")[k] - +v) * t)).join(", ");

  function draw(t) {
    place(t);
    const backdrop = document.querySelector(".title-backdrop");
    if (backdrop) {
      const r = backdrop.getBoundingClientRect();
      dark = { left: r.left, right: r.right, top: r.top, bottom: r.bottom, scale: r.height / (backdrop.offsetHeight || 1) };
    } else dark = null;
    hovered = -1;
    if (mouse) {
      let best = HOVER_RADIUS;
      nodes.forEach((n, i) => {
        const d = Math.hypot(n.x - mouse.x, n.y - mouse.y);
        if (d < best) { best = d; hovered = i; }
      });
    }
    ctx.clearRect(0, 0, width, height);

    for (const [i, j] of links) {
      const a = nodes[i], b = nodes[j];
      const dk = darkness((a.x + b.x) / 2, (a.y + b.y) / 2);
      let alpha = 0.16 - 0.02 * dk, color = mixRGB(LINK, "255, 255, 255", dk), lineWidth = 1;
      if (hovered === i || hovered === j) {
        alpha = 0.85; color = GREEN; lineWidth = 1.8;          // the lit node's links
      } else if (mouse) {
        const d = nearness(a, b);
        if (d < NEAR_RADIUS) alpha += 0.4 * (1 - d / NEAR_RADIUS);  // stronger near the cursor
      }
      ctx.strokeStyle = `rgba(${color}, ${alpha})`;
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    nodes.forEach((n, i) => {
      ctx.beginPath();
      if (i === hovered) {
        ctx.shadowColor = `rgba(${GREEN}, 0.9)`;
        ctx.shadowBlur = 18;
        ctx.fillStyle = `rgb(${GREEN})`;
        ctx.arc(n.x, n.y, n.r + 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      } else {
        const dk = darkness(n.x, n.y);
        const lightColor = n.color === BLUE ? "120, 160, 230" : "230, 120, 110";
        ctx.fillStyle = `rgba(${mixRGB(n.color, lightColor, dk)}, ${0.5 + 0.25 * dk})`;
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  // Animate while the page is visible; reduced-motion visitors get a redraw only when the cursor moves
  function loop(t) {
    draw(t);
    frame = running ? requestAnimationFrame(loop) : 0;
  }
  function start() {
    if (still || running || document.hidden) return;
    running = true;
    frame = requestAnimationFrame(loop);
  }
  function stop() {
    running = false;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }

  window.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    mouse = { x: e.clientX, y: e.clientY };
    if (still) requestAnimationFrame(draw);
  }, { passive: true });
  document.addEventListener("pointerleave", () => { mouse = null; if (still) requestAnimationFrame(draw); });
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { build(); if (still) draw(performance.now()); }, 150);
  });

  build();
  draw(performance.now());
  start();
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
