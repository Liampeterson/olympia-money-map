"""Make the site logo: Washington's outline with a small red-and-blue donor network inside.

Run from the repo root:
    python scripts/make_logo.py

Reads site/data/washington.geojson and writes site/img/logo.svg. The nodes sit at real places
(so they always land inside the state) and are colored like the site's parties: blue and red.
"""

import json
import math
from pathlib import Path

SRC = Path("site/data/washington.geojson")
OUT = Path("site/img/logo.svg")

WIDTH = 64          # SVG units; the header shows it about 64 x 43 px
PAD = 2
TOLERANCE = 0.35    # outline simplification, in SVG units

BLUE = "#2b5da8"
RED = "#b8392e"

# Nodes: place, longitude, latitude, color
NODES = [
    ("Bellingham", -122.30, 48.70, BLUE),
    ("Seattle", -122.20, 47.55, BLUE),
    ("Olympia", -122.75, 46.90, BLUE),
    ("Vancouver", -122.45, 46.05, RED),
    ("Omak", -119.53, 48.41, RED),
    ("Wenatchee", -120.31, 47.42, BLUE),
    ("Yakima", -120.51, 46.60, RED),
    ("Tri-Cities", -119.20, 46.24, RED),
    ("Spokane", -117.43, 47.66, BLUE),
    ("Pullman", -117.18, 46.73, RED),
]
# Links between node indexes
LINKS = [(0, 1), (1, 2), (2, 3), (1, 5), (0, 4), (4, 5), (5, 6), (6, 7), (2, 6), (5, 8), (4, 8), (8, 9), (7, 9), (1, 6)]


def simplify(points, tol):
    """Douglas-Peucker line simplification."""
    if len(points) < 3:
        return points
    (x1, y1), (x2, y2) = points[0], points[-1]
    dx, dy = x2 - x1, y2 - y1
    norm = math.hypot(dx, dy) or 1e-9
    dists = [abs(dy * (x - x1) - dx * (y - y1)) / norm for x, y in points[1:-1]]
    i = max(range(len(dists)), key=dists.__getitem__)
    if dists[i] <= tol:
        return [points[0], points[-1]]
    left = simplify(points[: i + 2], tol)
    return left[:-1] + simplify(points[i + 1:], tol)


def inside(pt, poly):
    """Ray casting point-in-polygon test."""
    x, y = pt
    hit = False
    for (x1, y1), (x2, y2) in zip(poly, poly[1:] + poly[:1]):
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            hit = not hit
    return hit


def main():
    geom = json.loads(SRC.read_text())["features"][0]["geometry"]
    ring = geom["coordinates"][0][0] if geom["type"] == "MultiPolygon" else geom["coordinates"][0]
    lons = [p[0] for p in ring]
    lats = [p[1] for p in ring]
    k = math.cos(math.radians((min(lats) + max(lats)) / 2))  # keep the state's real proportions
    span_x = (max(lons) - min(lons)) * k
    span_y = max(lats) - min(lats)
    scale = (WIDTH - 2 * PAD) / span_x
    height = round(span_y * scale + 2 * PAD, 1)

    def project(lon, lat):
        return (PAD + (lon - min(lons)) * k * scale, PAD + (max(lats) - lat) * scale)

    # A closed ring starts and ends at the same point, which Douglas-Peucker can't measure against:
    # split it at the point farthest from the start and simplify the two halves
    pts = [project(lon, lat) for lon, lat in ring[:-1]]
    far = max(range(len(pts)), key=lambda i: math.dist(pts[0], pts[i]))
    outline = simplify(pts[: far + 1], TOLERANCE)[:-1] + simplify(pts[far:] + [pts[0]], TOLERANCE)[:-1]
    path = "M" + "L".join(f"{x:.1f} {y:.1f}" for x, y in outline) + "Z"

    nodes = [(name, *project(lon, lat), color) for name, lon, lat, color in NODES]
    for name, x, y, _ in nodes:
        assert inside((x, y), outline), f"{name} falls outside the outline"

    links = "".join(f'<line x1="{nodes[a][1]:.1f}" y1="{nodes[a][2]:.1f}" x2="{nodes[b][1]:.1f}" y2="{nodes[b][2]:.1f}"/>'
                    for a, b in LINKS)
    dots = "".join(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="2.6" fill="{color}"/>' for _, x, y, color in nodes)

    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {height}" width="{WIDTH}" height="{height}">'
        f'<path d="{path}" fill="#e6eee8" stroke="#9cc8b0" stroke-width="1" stroke-linejoin="round"/>'
        f'<g stroke="#55636b" stroke-width="0.8" stroke-linecap="round" opacity="0.75">{links}</g>'
        f'<g stroke="#ffffff" stroke-width="0.8">{dots}</g>'
        "</svg>\n"
    )
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(svg)
    print(f"Wrote {OUT}: {len(outline)} outline points, {len(nodes)} nodes, {len(LINKS)} links, "
          f"{WIDTH} x {height}, {len(svg):,} bytes")


if __name__ == "__main__":
    main()
