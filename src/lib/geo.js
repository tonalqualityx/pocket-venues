import { esc } from "./html.js";
import { settingValue } from "./settings.js";

const R_MI = 3958.7613;
const NEAR_FIRST = "CASE WHEN state IN ('VT','NH','MA','ME','NY','CT','RI') THEN 0 ELSE 1 END";

export function haversine(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R_MI * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Bounding box (degrees) that contains a circle of `miles` around the point. */
export function bbox(lat, lng, miles) {
  const dLat = miles / 69;
  const dLng = miles / (69 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  return { minLat: lat - dLat, maxLat: lat + dLat, minLng: lng - dLng, maxLng: lng + dLng };
}

export const placeLabel = (p) => (p ? `${p.name}, ${p.state}` : "");

/** "Burlington, VT" -> {name, state}. Place names may contain commas, so split on the last ", XX". */
export function parsePlaceText(text) {
  const t = String(text || "").trim().replace(/\s+/g, " ");
  const m = t.match(/^(.*?),\s*([A-Za-z]{2})$/);
  if (m) return { name: m[1].trim(), state: m[2].toUpperCase() };
  return { name: t, state: null };
}

export async function resolvePlace(env, text) {
  const { name, state } = parsePlaceText(text);
  if (!name) return null;
  if (state) {
    const exact = await env.DB.prepare(`SELECT * FROM places WHERE name_lc = ? AND state = ? ORDER BY id LIMIT 1`).bind(name.toLowerCase(), state).first();
    if (exact) return exact;
    return null;
  }
  return env.DB.prepare(`SELECT * FROM places WHERE name_lc = ? ORDER BY ${NEAR_FIRST}, id LIMIT 1`).bind(name.toLowerCase()).first();
}

export async function placeById(env, id) {
  return env.DB.prepare(`SELECT * FROM places WHERE id = ?`).bind(id).first();
}

export async function searchPlaces(env, q, limit = 8) {
  const { name, state } = parsePlaceText(q);
  const s = name.toLowerCase();
  if (s.length < 2) return [];
  const hi = s.slice(0, -1) + String.fromCharCode(s.charCodeAt(s.length - 1) + 1);
  const sql = `SELECT id, name, state FROM places WHERE name_lc >= ? AND name_lc < ? ${state ? "AND state = ?" : ""}
    ORDER BY ${NEAR_FIRST}, length(name), name LIMIT ?`;
  const binds = state ? [s, hi, state, limit] : [s, hi, limit];
  const r = await env.DB.prepare(sql).bind(...binds).all();
  return r.results;
}

export async function nearestPlace(env, lat, lng) {
  const b = bbox(lat, lng, 60);
  const r = await env.DB.prepare(`SELECT * FROM places WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?`).bind(b.minLat, b.maxLat, b.minLng, b.maxLng).all();
  let best = null;
  let bd = Infinity;
  for (const p of r.results) {
    const d = haversine(lat, lng, p.lat, p.lng);
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  return best;
}

/**
 * Where "near" starts. `settings` is the request's loaded settings: use_visitor_location (else the USE_CF_GEO variable) decides whether
 * request.cf is honored (US visitors only), and default_place (else the DEFAULT_PLACE variable) is the fallback. A stored place that no
 * longer resolves falls back to the variable, then to the first place in the table.
 */
export async function defaultPlace(env, request, settings) {
  if (settingValue(env, settings, "use_visitor_location") === "true") {
    const cf = request?.cf || {};
    const lat = parseFloat(cf.latitude);
    const lng = parseFloat(cf.longitude);
    if (cf.country === "US" && Number.isFinite(lat) && Number.isFinite(lng)) {
      const p = await nearestPlace(env, lat, lng);
      if (p) return p;
    }
  }
  const stored = settingValue(env, settings, "default_place");
  const fromVar = String(env.DEFAULT_PLACE || "").trim() || "Burlington, VT";
  return (await resolvePlace(env, stored)) || (stored !== fromVar && (await resolvePlace(env, fromVar))) || (await env.DB.prepare(`SELECT * FROM places ORDER BY id LIMIT 1`).first());
}

export function datalistOptions(id) {
  return `<datalist id="${esc(id)}"></datalist>`;
}
