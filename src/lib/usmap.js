// The browse map (plan 6.11a): the US outline from scripts/us-outline.py with one circle per town that has results.
// No map library and no tiles. Circles sit at the town's `places` point, never at an address.
import { US_OUTLINE as O } from "./us-outline.js";
import { html, raw } from "./html.js";
import { haversine } from "./geo.js";

/** Unit sphere Albers equal-area conic. Same formula as albers() in scripts/us-outline.py. */
export function albers(lng, lat, p) {
  const rad = Math.PI / 180;
  const [lat1, lat2, lat0] = [p[0] * rad, p[1] * rad, p[2] * rad];
  const n = (Math.sin(lat1) + Math.sin(lat2)) / 2;
  const c = Math.cos(lat1) ** 2 + 2 * n * Math.sin(lat1);
  const rho0 = Math.sqrt(c - 2 * n * Math.sin(lat0)) / n;
  let d = lng - p[3];
  d = ((((d + 540) % 360) + 360) % 360) - 180;
  const theta = n * d * rad;
  const rho = Math.sqrt(c - 2 * n * Math.sin(lat * rad)) / n;
  return [rho * Math.sin(theta), rho0 - rho * Math.cos(theta)];
}

export const regionOf = (state) => (state === "AK" || state === "HI" ? state : "L48");

/** A point on the map frame (1000 wide). Alaska and Hawaii land in their insets. */
export function project(lat, lng, state) {
  const r = regionOf(state);
  const [x, y] = albers(lng, lat, O.params[r]);
  const [k, tx, ty] = O.transform[r];
  return [k * x + tx, -k * y + ty];
}

/**
 * Results grouped by town, biggest first. `rows` are the list's own rows (every page, not just the one shown), so the map holds exactly
 * what the list holds. Each row carries place_name, place_state, lat and lng (the town, from `places`).
 */
export function townsOf(rows) {
  const by = new Map();
  for (const r of rows) {
    const key = `${r.place_name}|${r.place_state}|${r.lat}|${r.lng}`;
    const t = by.get(key);
    if (t) t.count++;
    else by.set(key, { name: r.place_name, state: r.place_state, lat: r.lat, lng: r.lng, count: 1 });
  }
  return [...by.values()].sort((a, b) => b.count - a.count || `${a.name}, ${a.state}`.localeCompare(`${b.name}, ${b.state}`));
}

const fmt = (v) => (Math.round(v * 10) / 10).toString();

/** The search area: a square around the center that holds the whole radius, in frame units. */
export function viewFor(c, radius) {
  const [cx, cy] = project(c.lat, c.lng, c.state);
  const [nx, ny] = project(c.lat + 1, c.lng, c.state);
  const perMile = Math.hypot(nx - cx, ny - cy) / haversine(c.lat, c.lng, c.lat + 1, c.lng);
  const reach = radius * perMile;
  const half = Math.max(radius, 30) * 1.18 * perMile;
  return { cx, cy, reach, half, box: [cx - half, cy - half, 2 * half, 2 * half] };
}

const overlaps = (b, x0, y0, x1, y1) => b[0] <= x1 && b[2] >= x0 && b[1] <= y1 && b[3] >= y0;

/**
 * The map panel. `kind` is venues, artists or passing; `nouns` the [one, many] words; `hrefFor(town)` the search near that town.
 * Returns "" when there is nothing to draw (the list's empty state is the whole answer then).
 */
export function mapPanel({ kind, rows, c, radius, nouns, hrefFor, title }) {
  const towns = townsOf(rows);
  if (!towns.length) return "";
  const v = viewFor(c, radius);
  const [x0, y0, w] = v.box;
  // States drawn: those touching twice the view, so a tall or wide frame (meet) still shows land around it.
  const pad = v.half;
  const states = O.states.filter((s) => overlaps(s.b, x0 - pad, y0 - pad, x0 + w + pad, y0 + w + pad));
  const unit = w / 100;
  const [one, many] = nouns;
  const circles = towns.map((t) => {
    const [x, y] = project(t.lat, t.lng, t.state);
    const r = Math.min(unit * 7, unit * (2.2 + 1.3 * Math.sqrt(t.count)));
    const fs = Math.min(r * 0.95, unit * 3.4);
    const digits = String(t.count).length;
    const room = digits * 0.62 * fs <= 1.6 * r;
    const label = `${t.name}, ${t.state}: ${t.count} ${t.count === 1 ? one : many}`;
    return { t, x, y, r, fs, room, label };
  });
  const id = `map-${kind}`;
  return html`<section class="map-panel" id="map" aria-labelledby="${id}-h" data-map>
    <h2 class="sr" id="${id}-h">${title}</h2>
    <a class="skip-map" href="#after-map">Skip the map</a>
    <div class="map-frame map-${kind}">
      <svg class="usmap" viewBox="${fmt(x0)} ${fmt(y0)} ${fmt(w)} ${fmt(w)}" preserveAspectRatio="xMidYMid meet" role="group" aria-labelledby="${id}-h" focusable="false">
        <g class="map-land" aria-hidden="true">${states.map((s) => raw(`<path d="${s.d}"/>`))}</g>
        <g class="map-insets" aria-hidden="true">${Object.values(O.insets).map((b) => raw(`<rect x="${b[0]}" y="${b[1]}" width="${b[2]}" height="${b[3]}" rx="4"/>`))}</g>
        <circle class="map-reach" cx="${fmt(v.cx)}" cy="${fmt(v.cy)}" r="${fmt(v.reach)}" aria-hidden="true"/>
        <g class="map-towns">${circles.map(
          (m) => html`<a class="map-town" href="${hrefFor(m.t)}" aria-label="${m.label}" data-town="${m.t.name}, ${m.t.state}" data-count="${m.t.count} ${m.t.count === 1 ? one : many}"><title>${m.label}</title><circle cx="${fmt(m.x)}" cy="${fmt(m.y)}" r="${fmt(m.r)}"/>${
            m.room ? html`<text x="${fmt(m.x)}" y="${fmt(m.y)}" font-size="${fmt(m.fs)}" dy=".35em" aria-hidden="true">${m.t.count}</text>` : ""
          }</a>`
        )}</g>
      </svg>
      <div class="map-callout" hidden data-map-callout><p class="map-callout-town"></p><p class="map-callout-count"></p><a class="btn btn-primary map-callout-link" href="#">Search near here</a><button class="map-callout-close" type="button" aria-label="Close">${raw('<svg class="icon" aria-hidden="true" focusable="false"><use href="#i-close"/></svg>')}</button></div>
    </div>
    <p class="muted small map-note">Each circle is a town, sized by how many ${many} it has. Towns only, never addresses. The dashed ring is your ${radius} mile search.</p>
    <span id="after-map" tabindex="-1"></span>
  </section>`;
}
