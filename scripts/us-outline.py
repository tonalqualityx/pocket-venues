#!/usr/bin/env python3
"""Census cartographic boundary file -> src/lib/us-outline.js (the US outline the browse map draws).

Standard library only. Run it once; the output is kept in the repo as data, like seed/places.sql.

    python3 -I scripts/us-outline.py            # downloads the file into data/raw/ if it is not there
    python3 -I scripts/us-outline.py <zip>      # or reads a zip you already have

Source: cb_2024_us_state_20m.zip, US Census Bureau cartographic boundary files (public domain),
https://www2.census.gov/geo/tiger/GENZ2024/shp/cb_2024_us_state_20m.zip

The 50 states and DC are projected with Albers equal-area conic: the lower 48 with the USGS parameters, Alaska and Hawaii with
their own parameters and moved into insets in the lower left. The same projection, with the same numbers, is in
src/lib/usmap.js; the `check` points written here let a test prove the two agree.
"""
import io, json, math, os, struct, sys, urllib.request, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URL = "https://www2.census.gov/geo/tiger/GENZ2024/shp/cb_2024_us_state_20m.zip"
RAW = os.path.join(ROOT, "data", "raw", "cb_2024_us_state_20m.zip")
OUT = os.path.join(ROOT, "src", "lib", "us-outline.js")

WIDTH, HEIGHT = 1000, 640
STATES = {"AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME",
          "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI",
          "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY"}
# Albers parameters per region: standard parallels, origin latitude, central meridian.
PARAMS = {"L48": (29.5, 45.5, 23.0, -96.0), "AK": (55.0, 65.0, 50.0, -154.0), "HI": (8.0, 18.0, 3.0, -157.0)}
# Simplification tolerance in output units (the frame is 1000 wide, so 0.12 is about a third of a mile on the lower 48).
TOLERANCE = 0.12
MIN_RING_AREA = 0.02  # drop islands smaller than this, in square output units


def albers(lng, lat, p):
    """Unit sphere Albers equal-area conic. Same formula as albers() in src/lib/usmap.js."""
    lat1, lat2, lat0, lon0 = (math.radians(v) for v in p)
    n = (math.sin(lat1) + math.sin(lat2)) / 2
    c = math.cos(lat1) ** 2 + 2 * n * math.sin(lat1)
    rho0 = math.sqrt(c - 2 * n * math.sin(lat0)) / n
    d = lng - p[3]
    d = (d + 540) % 360 - 180  # the Aleutians cross the 180th meridian
    theta = n * math.radians(d)
    rho = math.sqrt(c - 2 * n * math.sin(math.radians(lat))) / n
    return rho * math.sin(theta), rho0 - rho * math.cos(theta)


def region_of(state):
    return state if state in ("AK", "HI") else "L48"


def read_dbf(data):
    count, hlen, rlen = struct.unpack("<xxxxIHH", data[:12])
    fields, off = [], 32
    while data[off] != 0x0D:
        name = data[off:off + 11].split(b"\0")[0].decode("ascii")
        fields.append((name, data[off + 16]))
        off += 32
    rows = []
    for i in range(count):
        rec = data[hlen + i * rlen: hlen + (i + 1) * rlen]
        pos, row = 1, {}
        for name, size in fields:
            row[name] = rec[pos:pos + size].decode("utf-8", "replace").strip()
            pos += size
        rows.append(row)
    return rows


def read_shp(data):
    """Polygon records (shape type 5) as lists of rings of (lng, lat)."""
    shapes, off = [], 100
    while off < len(data):
        _num, clen = struct.unpack(">ii", data[off:off + 8])
        body = data[off + 8: off + 8 + clen * 2]
        off += 8 + clen * 2
        stype = struct.unpack("<i", body[:4])[0]
        if stype == 0:
            shapes.append([])
            continue
        if stype != 5:
            raise SystemExit(f"unexpected shape type {stype}")
        nparts, npoints = struct.unpack("<ii", body[36:44])
        parts = list(struct.unpack(f"<{nparts}i", body[44:44 + 4 * nparts]))
        pts = struct.unpack(f"<{2 * npoints}d", body[44 + 4 * nparts: 44 + 4 * nparts + 16 * npoints])
        coords = [(pts[2 * i], pts[2 * i + 1]) for i in range(npoints)]
        parts.append(npoints)
        shapes.append([coords[parts[i]:parts[i + 1]] for i in range(nparts)])
    return shapes


def simplify(pts, tol):
    """Douglas-Peucker, iterative. Keeps the first and last point."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]
        bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        ll = dx * dx + dy * dy
        best, idx = -1.0, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            if ll == 0:
                dd = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / ll))
                dd = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2
            if dd > best:
                best, idx = dd, i
        if idx > 0 and best > tol * tol:
            keep[idx] = True
            stack.append((a, idx))
            stack.append((idx, b))
    return [p for p, k in zip(pts, keep) if k]


def area(pts):
    return abs(sum(pts[i][0] * pts[i - 1][1] - pts[i - 1][0] * pts[i][1] for i in range(len(pts)))) / 2


def num(v):
    s = f"{v:.1f}"
    s = s.rstrip("0").rstrip(".") if "." in s else s
    return "0" if s in ("-0", "") else s


def path_d(rings):
    out = []
    for ring in rings:
        r = [(round(x, 1), round(y, 1)) for x, y in ring]
        dedup = [r[0]]
        for p in r[1:]:
            if p != dedup[-1]:
                dedup.append(p)
        if dedup[-1] == dedup[0]:
            dedup.pop()
        if len(dedup) < 3:
            continue
        seg = [f"M{num(dedup[0][0])} {num(dedup[0][1])}l"]
        prev = dedup[0]
        deltas = []
        for p in dedup[1:]:
            dx, dy = round(p[0] - prev[0], 1), round(p[1] - prev[1], 1)
            deltas.append(f"{num(dx)}{'' if num(dy).startswith('-') else ' '}{num(dy)}")
            prev = p
        seg.append(" ".join(deltas))
        out.append("".join(seg) + "z")
    return "".join(out)


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else RAW
    if not os.path.exists(src):
        os.makedirs(os.path.dirname(src), exist_ok=True)
        print(f"downloading {URL}", file=sys.stderr)
        with urllib.request.urlopen(URL, timeout=60) as r:
            blob = r.read()
        with open(src, "wb") as f:
            f.write(blob)
    z = zipfile.ZipFile(src)
    base = "cb_2024_us_state_20m"
    rows = read_dbf(z.read(base + ".dbf"))
    shapes = read_shp(z.read(base + ".shp"))
    if len(rows) != len(shapes):
        raise SystemExit("dbf and shp disagree")

    # Project to unit Albers, per region.
    raw = {}
    for row, rings in zip(rows, shapes):
        st = row["STUSPS"]
        if st not in STATES:
            continue
        p = PARAMS[region_of(st)]
        raw[st] = [[albers(lng, lat, p) for lng, lat in ring] for ring in rings]
    missing = STATES - set(raw)
    if missing:
        raise SystemExit(f"states missing from the file: {sorted(missing)}")

    def bounds(states):
        xs = [x for s in states for ring in raw[s] for x, _ in ring]
        ys = [y for s in states for ring in raw[s] for _, y in ring]
        return min(xs), min(ys), max(xs), max(ys)

    # Lower 48 fills the frame with a margin; Alaska and Hawaii sit in the lower left.
    l48 = [s for s in STATES if region_of(s) == "L48"]
    x0, y0, x1, y1 = bounds(l48)
    margin = 12
    k = min((WIDTH - 2 * margin) / (x1 - x0), (HEIGHT - 2 * margin) / (y1 - y0))
    # output x = k*x + tx; output y = -k*y + ty (north is up)
    tf = {"L48": [k, margin - k * x0 + ((WIDTH - 2 * margin) - k * (x1 - x0)) / 2, margin + k * y1]}

    def place_inset(region, box):
        """Fit the region into its inset box, centered."""
        bx0, by0, bx1, by1 = bounds([region])
        kk = min(box[2] / (bx1 - bx0), box[3] / (by1 - by0))
        w, h = kk * (bx1 - bx0), kk * (by1 - by0)
        ix, iy, iw, ih = box
        tx = ix + (iw - w) / 2 - kk * bx0
        ty = iy + (ih - h) / 2 + kk * by1
        tf[region] = [kk, tx, ty]

    insets = {"AK": [6, 452, 200, 182], "HI": [212, 540, 150, 94]}
    place_inset("AK", insets["AK"])
    place_inset("HI", insets["HI"])

    states_out = []
    total_pts = 0
    for st in sorted(raw):
        kk, tx, ty = tf[region_of(st)]
        rings = []
        for ring in raw[st]:
            pts = [(kk * x + tx, -kk * y + ty) for x, y in ring]
            if area(pts) < MIN_RING_AREA:
                continue
            s = simplify(pts, TOLERANCE)
            if len(s) >= 4:
                rings.append(s)
                total_pts += len(s)
        xs = [x for r in rings for x, _ in r]
        ys = [y for r in rings for _, y in r]
        states_out.append({"id": st, "b": [round(min(xs), 1), round(min(ys), 1), round(max(xs), 1), round(max(ys), 1)], "d": path_d(rings)})

    # Points both projections must agree on (tests/map.test.mjs).
    check = []
    for lng, lat, st in [(-73.2121, 44.4759, "VT"), (-122.4194, 37.7749, "CA"), (-80.1918, 25.7617, "FL"), (-149.9003, 61.2181, "AK"),
                         (-157.8583, 21.3069, "HI"), (-97.7431, 30.2672, "TX"), (178.0, 51.8, "AK")]:
        kk, tx, ty = tf[region_of(st)]
        x, y = albers(lng, lat, PARAMS[region_of(st)])
        check.append([lng, lat, st, round(kk * x + tx, 3), round(-kk * y + ty, 3)])

    data = {
        "width": WIDTH,
        "height": HEIGHT,
        "params": {r: list(p) for r, p in PARAMS.items()},
        "transform": {r: [round(v, 6) for v in t] for r, t in tf.items()},
        "insets": insets,
        "check": check,
        "states": states_out,
    }
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("// Generated by scripts/us-outline.py from the Census cartographic boundary file cb_2024_us_state_20m (public domain).\n")
        f.write("// Do not edit by hand: run `python3 -I scripts/us-outline.py` again. Projection and insets: src/lib/usmap.js.\n")
        f.write("export const US_OUTLINE = ")
        json.dump(data, f, separators=(",", ":"))
        f.write(";\n")
    print(f"wrote {len(states_out)} states, {total_pts} points, {os.path.getsize(OUT)} bytes to {OUT}", file=sys.stderr)


if __name__ == "__main__":
    main()
