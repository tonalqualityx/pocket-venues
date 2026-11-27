// All profile reads. Public loaders list their columns explicitly so private fields
// (private_address, contact_value, owner email) can never ride along by accident.
import { bbox, haversine } from "./geo.js";
import { today } from "./dates.js";
import { parseJsonArray } from "./options.js";

const A_PUBLIC = `a.id, a.user_id, a.slug, a.name, a.image_id, a.genres, a.bio, a.place_id, a.travel_radius, a.medium, a.lineup, a.set_length,
  a.originals, a.payment, a.payment_min, a.embeds, a.website, a.social, a.accent, a.needs_power, a.needs_pa, a.needs_stay,
  a.all_ages, a.status, a.admin_hidden, a.is_demo, a.created_at`;
const V_PUBLIC = `v.id, v.user_id, v.slug, v.name, v.image_id, v.type, v.capacity, v.description, v.genres, v.formats, v.sound, v.offers,
  v.payment, v.all_ages, v.access_note, v.place_id, v.alerts_on, v.status, v.admin_hidden, v.is_demo, v.created_at`;
const A_JOIN = `FROM artists a JOIN places p ON p.id = a.place_id JOIN users u ON u.id = a.user_id`;
const V_JOIN = `FROM venues v JOIN places p ON p.id = v.place_id JOIN users u ON u.id = v.user_id`;
const PLACE_OWNER = `, p.name AS place_name, p.state AS place_state, p.lat AS lat, p.lng AS lng, u.display_name AS owner_name, u.verified_at AS owner_verified, u.created_at AS member_since,
  (SELECT NULLIF(TRIM(b.display_name), '') FROM users b WHERE b.id = u.invited_by AND b.suspended_at IS NULL AND instr(b.display_name, '@') = 0
     AND (EXISTS (SELECT 1 FROM artists x WHERE x.user_id = b.id AND x.admin_hidden = 0) OR EXISTS (SELECT 1 FROM venues x WHERE x.user_id = b.id AND x.admin_hidden = 0)
       OR NOT (EXISTS (SELECT 1 FROM artists x WHERE x.user_id = b.id) OR EXISTS (SELECT 1 FROM venues x WHERE x.user_id = b.id)))) AS invited_by_name`;
// Photos are addressed by a random key, never by the sequential id.
const A_EXTRA = `${PLACE_OWNER}, (SELECT key FROM images WHERE id = a.image_id) AS image_key`;
const V_EXTRA = `${PLACE_OWNER}, (SELECT key FROM images WHERE id = v.image_id) AS image_key`;
const ON_TOUR = `EXISTS (SELECT 1 FROM tours t JOIN tour_stops s ON s.tour_id = t.id WHERE t.artist_id = a.id AND t.status = 'live' AND t.admin_hidden = 0 AND s.date_to >= ?)`;

export const isVisible = (r) => !!r && r.status === "active" && !r.admin_hidden;

export function shape(r) {
  if (!r) return r;
  const o = { ...r };
  for (const k of ["genres", "formats", "offers", "embeds", "alert_genres", "needs"]) if (typeof o[k] === "string") o[k] = parseJsonArray(o[k]);
  return o;
}

export async function artistBySlug(env, slug) {
  const r = await env.DB.prepare(`SELECT ${A_PUBLIC}${A_EXTRA}, ${ON_TOUR} AS on_tour ${A_JOIN} WHERE a.slug = ?`).bind(today(), slug).first();
  return shape(r);
}
export async function venueBySlug(env, slug) {
  const r = await env.DB.prepare(`SELECT ${V_PUBLIC}${V_EXTRA} ${V_JOIN} WHERE v.slug = ?`).bind(slug).first();
  return shape(r);
}
export async function artistPublicById(env, id) {
  const r = await env.DB.prepare(`SELECT ${A_PUBLIC}${A_EXTRA}, ${ON_TOUR} AS on_tour ${A_JOIN} WHERE a.id = ?`).bind(today(), id).first();
  return shape(r);
}
export async function venuePublicById(env, id) {
  const r = await env.DB.prepare(`SELECT ${V_PUBLIC}${V_EXTRA} ${V_JOIN} WHERE v.id = ?`).bind(id).first();
  return shape(r);
}

/** Owner-only: full rows including private fields. Always pass the signed-in user id. */
export async function ownedArtist(env, id, userId) {
  const r = await env.DB.prepare(`SELECT a.*${A_EXTRA}, ${ON_TOUR} AS on_tour ${A_JOIN} WHERE a.id = ? AND a.user_id = ?`).bind(today(), id, userId).first();
  return shape(r);
}
export async function ownedVenue(env, id, userId) {
  const r = await env.DB.prepare(`SELECT v.*${V_EXTRA} ${V_JOIN} WHERE v.id = ? AND v.user_id = ?`).bind(id, userId).first();
  return shape(r);
}
export async function myArtists(env, userId) {
  const r = await env.DB.prepare(`SELECT a.*${A_EXTRA}, ${ON_TOUR} AS on_tour ${A_JOIN} WHERE a.user_id = ? ORDER BY a.created_at, a.id`).bind(today(), userId).all();
  return r.results.map(shape);
}
export async function myVenues(env, userId) {
  const r = await env.DB.prepare(`SELECT v.*${V_EXTRA} ${V_JOIN} WHERE v.user_id = ? ORDER BY v.created_at, v.id`).bind(userId).all();
  return r.results.map(shape);
}

/** Resolve "a:slug" / "v:slug" to a public profile (no private fields). */
export async function publicProfile(env, type, slug) {
  return type === "a" || type === "artist" ? { type: "artist", row: await artistBySlug(env, slug) } : { type: "venue", row: await venueBySlug(env, slug) };
}

/** One page of results. `all` is every result, in order, for the browse map: it draws what the list holds across all pages. */
function paginate(items, page, per = 24) {
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / per));
  const p = Math.min(Math.max(1, page | 0 || 1), pages);
  return { items: items.slice((p - 1) * per, p * per), all: items, total, page: p, pages };
}

const likeGenres = (col, genres) => (genres.length ? `AND (${genres.map(() => `${col} LIKE ?`).join(" OR ")})` : "");
const genreBinds = (genres) => genres.map((g) => `%"${g}"%`);

export async function searchArtists(env, c, f) {
  const b = bbox(c.lat, c.lng, f.radius);
  const where = [`a.status = 'active'`, `a.admin_hidden = 0`, `p.lat BETWEEN ? AND ?`, `p.lng BETWEEN ? AND ?`];
  const binds = [today(), b.minLat, b.maxLat, b.minLng, b.maxLng];
  if (f.medium) (where.push("a.medium = ?"), binds.push(f.medium));
  if (f.lineup) (where.push("a.lineup = ?"), binds.push(f.lineup));
  if (f.payment) (where.push("a.payment = ?"), binds.push(f.payment));
  if (f.all_ages) where.push("a.all_ages = 1");
  if (f.touring) (where.push(ON_TOUR), binds.push(today()));
  const extra = likeGenres("a.genres", f.genres);
  binds.push(...genreBinds(f.genres));
  const r = await env.DB.prepare(`SELECT ${A_PUBLIC}${A_EXTRA}, ${ON_TOUR} AS on_tour ${A_JOIN} WHERE ${where.join(" AND ")} ${extra}`).bind(...binds).all();
  const rows = r.results
    .map((x) => ({ ...shape(x), distance: Math.round(haversine(c.lat, c.lng, x.lat, x.lng)) }))
    .filter((x) => haversine(c.lat, c.lng, x.lat, x.lng) <= f.radius)
    .sort((x, y) => x.distance - y.distance || x.name.localeCompare(y.name));
  return paginate(rows, f.page);
}

export async function searchVenues(env, c, f) {
  const b = bbox(c.lat, c.lng, f.radius);
  const where = [`v.status = 'active'`, `v.admin_hidden = 0`, `p.lat BETWEEN ? AND ?`, `p.lng BETWEEN ? AND ?`];
  const binds = [b.minLat, b.maxLat, b.minLng, b.maxLng];
  if (f.type) (where.push("v.type = ?"), binds.push(f.type));
  if (f.capacity) (where.push("v.capacity = ?"), binds.push(f.capacity));
  if (f.sound) (where.push("v.sound = ?"), binds.push(f.sound));
  if (f.payment) (where.push("v.payment = ?"), binds.push(f.payment));
  if (f.stay) where.push(`v.offers LIKE '%"stay"%'`);
  if (f.food) where.push(`v.offers LIKE '%"food"%'`);
  if (f.piano) where.push(`v.offers LIKE '%"piano"%'`);
  if (f.all_ages) where.push("v.all_ages = 1");
  const extra = likeGenres("v.genres", f.genres);
  binds.push(...genreBinds(f.genres));
  const r = await env.DB.prepare(`SELECT ${V_PUBLIC}${V_EXTRA} ${V_JOIN} WHERE ${where.join(" AND ")} ${extra}`).bind(...binds).all();
  const rows = r.results
    .map((x) => ({ ...shape(x), distance: Math.round(haversine(c.lat, c.lng, x.lat, x.lng)) }))
    .filter((x) => haversine(c.lat, c.lng, x.lat, x.lng) <= f.radius)
    .sort((x, y) => x.distance - y.distance || x.name.localeCompare(y.name));
  return paginate(rows, f.page);
}

/** Upcoming public stops. */
export async function searchStops(env, c, f) {
  const b = bbox(c.lat, c.lng, f.radius);
  const where = [`t.status = 'live'`, `t.admin_hidden = 0`, `a.status = 'active'`, `a.admin_hidden = 0`, `s.date_to >= ?`, `p.lat BETWEEN ? AND ?`, `p.lng BETWEEN ? AND ?`];
  const binds = [today(), b.minLat, b.maxLat, b.minLng, b.maxLng];
  if (f.from) (where.push("s.date_to >= ?"), binds.push(f.from));
  if (f.to) (where.push("s.date_from <= ?"), binds.push(f.to));
  const extra = likeGenres("a.genres", f.genres);
  binds.push(...genreBinds(f.genres));
  const r = await env.DB.prepare(
    `SELECT s.id AS stop_id, s.date_from, s.date_to, s.flexible, p.name AS place_name, p.state AS place_state, p.lat, p.lng,
            t.id AS tour_id, t.title AS tour_title, a.id AS artist_id, a.slug, a.name, a.genres, (SELECT key FROM images WHERE id = a.image_id) AS image_key, a.lineup, a.is_demo
     FROM tour_stops s JOIN tours t ON t.id = s.tour_id JOIN artists a ON a.id = t.artist_id JOIN places p ON p.id = s.place_id
     WHERE ${where.join(" AND ")} ${extra} ORDER BY s.date_from, s.id`
  ).bind(...binds).all();
  const rows = r.results
    .map((x) => ({ ...shape(x), distance: Math.round(haversine(c.lat, c.lng, x.lat, x.lng)) }))
    .filter((x) => haversine(c.lat, c.lng, x.lat, x.lng) <= f.radius);
  return paginate(rows, f.page);
}

export async function tourById(env, id) {
  const t = await env.DB.prepare(`SELECT * FROM tours WHERE id = ?`).bind(id).first();
  return shape(t);
}
/** A tour's stops, by date for the public page and alerts. `{ byPosition: true }` gives the artist's own route order, as the editor saved it. */
export async function stopsForTour(env, tourId, { byPosition = false } = {}) {
  const r = await env.DB.prepare(
    `SELECT s.*, p.name AS place_name, p.state AS place_state, p.lat, p.lng FROM tour_stops s JOIN places p ON p.id = s.place_id WHERE s.tour_id = ? ORDER BY ${byPosition ? "s.position, s.id" : "s.date_from, s.position, s.id"}`
  ).bind(tourId).all();
  return r.results;
}
export async function upcomingTours(env, artistId, { includeHidden = false } = {}) {
  const r = await env.DB.prepare(
    `SELECT t.*, (SELECT COUNT(*) FROM tour_stops s WHERE s.tour_id = t.id AND s.date_to >= ?) AS upcoming,
            (SELECT MIN(s.date_from) FROM tour_stops s WHERE s.tour_id = t.id AND s.date_to >= ?) AS first_from
     FROM tours t WHERE t.artist_id = ? ${includeHidden ? "" : "AND t.status = 'live' AND t.admin_hidden = 0"} ORDER BY first_from IS NULL, first_from`
  ).bind(today(), today(), artistId).all();
  return r.results.map(shape);
}
export async function upcomingStopsForArtist(env, artistId) {
  const r = await env.DB.prepare(
    `SELECT s.id, s.date_from, s.date_to, s.flexible, t.id AS tour_id, t.title, p.name AS place_name, p.state AS place_state
     FROM tour_stops s JOIN tours t ON t.id = s.tour_id JOIN places p ON p.id = s.place_id
     WHERE t.artist_id = ? AND t.status = 'live' AND t.admin_hidden = 0 AND s.date_to >= ? ORDER BY s.date_from LIMIT 12`
  ).bind(artistId, today()).all();
  return r.results;
}

/**
 * A member's saved profiles, newest save first. Same visibility as browse: active, not hidden by a moderator, owner not suspended
 * (a suspended owner's profiles carry admin_hidden = 2). A saved profile that goes hidden simply drops out, and comes back if it is shown again.
 */
export async function savedArtists(env, userId) {
  const r = await env.DB.prepare(
    `SELECT ${A_PUBLIC}${A_EXTRA}, ${ON_TOUR} AS on_tour ${A_JOIN} JOIN saves s ON s.target_type = 'artist' AND s.target_id = a.id
     WHERE s.user_id = ? AND a.status = 'active' AND a.admin_hidden = 0 ORDER BY s.created_at DESC, s.rowid DESC`
  ).bind(today(), userId).all();
  return r.results.map(shape);
}
export async function savedVenues(env, userId) {
  const r = await env.DB.prepare(
    `SELECT ${V_PUBLIC}${V_EXTRA} ${V_JOIN} JOIN saves s ON s.target_type = 'venue' AND s.target_id = v.id
     WHERE s.user_id = ? AND v.status = 'active' AND v.admin_hidden = 0 ORDER BY s.created_at DESC, s.rowid DESC`
  ).bind(userId).all();
  return r.results.map(shape);
}

export async function profilesForOwner(env, userId) {
  const [artists, venues] = await Promise.all([myArtists(env, userId), myVenues(env, userId)]);
  return { artists, venues };
}
