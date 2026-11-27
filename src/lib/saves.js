// Saved artists and spaces (plan 6.14). A member's private list: nothing here ever reads or writes
// notifications, email or alerts, and no count of saves is shown to anyone, including the saved profile's owner.
import { nowIso } from "./dates.js";

/** The only target types, and the table each one points at. Table names come from here, never from a request. */
export const TARGETS = { artist: "artists", venue: "venues" };
export const isTargetType = (t) => Object.prototype.hasOwnProperty.call(TARGETS, t);
export const saveKey = (type, id) => `${type}:${id}`;

/**
 * Which of these profiles has this member saved? One query for a whole page.
 * Returns a Set of "artist:12" keys, or null when nobody is signed in (so no heart is drawn at all).
 */
export async function savedFor(ctx, { artists = [], venues = [] } = {}) {
  if (!ctx.user) return null;
  const a = [...new Set(artists.map((x) => x.id))].slice(0, 90);
  const v = [...new Set(venues.map((x) => x.id))].slice(0, 90 - a.length);
  const out = new Set();
  if (!a.length && !v.length) return out;
  const marks = (n, from) => Array.from({ length: n }, (_, i) => `?${from + i}`).join(",");
  const parts = [];
  const binds = [ctx.user.id];
  if (a.length) (parts.push(`(target_type = 'artist' AND target_id IN (${marks(a.length, binds.length + 1)}))`), binds.push(...a));
  if (v.length) (parts.push(`(target_type = 'venue' AND target_id IN (${marks(v.length, binds.length + 1)}))`), binds.push(...v));
  const r = await ctx.env.DB.prepare(`SELECT target_type, target_id FROM saves WHERE user_id = ?1 AND (${parts.join(" OR ")})`).bind(...binds).all();
  for (const x of r.results) out.add(saveKey(x.target_type, x.target_id));
  return out;
}

/**
 * A profile a member may save: it exists, is active, and no moderator hid it (admin_hidden is nonzero for a hide and for a suspended owner).
 * Same conditions as the browse queries in queries.js. Returns {id, user_id, name} or null.
 */
export async function savableTarget(env, type, id) {
  if (!isTargetType(type)) return null;
  const table = TARGETS[type];
  return env.DB.prepare(`SELECT id, user_id, name FROM ${table} WHERE id = ? AND status = 'active' AND admin_hidden = 0`).bind(id).first();
}

/** Insert is idempotent: saving twice leaves one row. user_id is always the session's, passed in by the caller. */
export async function addSave(env, userId, type, id) {
  await env.DB.prepare(`INSERT OR IGNORE INTO saves (user_id, target_type, target_id, created_at) VALUES (?,?,?,?)`).bind(userId, type, id, nowIso()).run();
}
export async function removeSave(env, userId, type, id) {
  await env.DB.prepare(`DELETE FROM saves WHERE user_id = ? AND target_type = ? AND target_id = ?`).bind(userId, type, id).run();
}
