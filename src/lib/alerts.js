// Touring alerts: matching, feed queries, and the daily email digest.
import { haversine } from "./geo.js";
import { fmtRange, nowIso, today } from "./dates.js";
import { parseJsonArray } from "./options.js";
import { sendEmail } from "./email.js";

const BLOCKED_EITHER = (v, a) => `NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_user_id = ${v}.user_id AND b.blocked_user_id = ${a}.user_id) OR (b.blocker_user_id = ${a}.user_id AND b.blocked_user_id = ${v}.user_id))`;

/**
 * Bring tour_alerts in line with the rules for one scope (a tour, a venue, or an artist).
 * Desired pairs are every (venue, stop) where: venue alerts on, not paused, both profiles visible, stop is today or later,
 * within the venue's alert radius, genre filter honored, artist not muted, neither side blocked, not the same owner.
 * Existing rows are updated in place (keyed by venue + stop), so dismissed stays dismissed and emailed stays emailed.
 * Rows that no longer match are deleted unless the owner already dismissed or answered them. Only new matches insert.
 * Returns {added, removed, kept}.
 */
export async function computeAlerts(env, { tourId = null, venueId = null, artistId = null } = {}) {
  if (tourId === null && venueId === null && artistId === null) throw new Error("computeAlerts needs a scope");
  const r = await env.DB.prepare(
    `SELECT v.id AS venue_id, v.alert_radius, v.alert_genres, vp.lat AS vlat, vp.lng AS vlng,
            t.id AS tour_id, a.id AS artist_id, a.genres AS artist_genres, s.id AS stop_id, sp.lat AS slat, sp.lng AS slng
     FROM tour_stops s
     JOIN tours t ON t.id = s.tour_id AND t.status = 'live' AND t.admin_hidden = 0
     JOIN artists a ON a.id = t.artist_id AND a.status = 'active' AND a.admin_hidden = 0
     JOIN places sp ON sp.id = s.place_id
     JOIN venues v ON v.alerts_on = 1 AND v.alerts_paused = 0 AND v.status = 'active' AND v.admin_hidden = 0
     JOIN places vp ON vp.id = v.place_id
     WHERE s.date_to >= ?1
       AND (?2 IS NULL OR t.id = ?2) AND (?3 IS NULL OR v.id = ?3) AND (?4 IS NULL OR a.id = ?4)
       AND vp.lat BETWEEN sp.lat - 2.4 AND sp.lat + 2.4
       AND vp.lng BETWEEN sp.lng - 5.0 AND sp.lng + 5.0
       AND v.user_id != a.user_id
       AND NOT EXISTS (SELECT 1 FROM alert_mutes m WHERE m.venue_id = v.id AND m.artist_id = a.id)
       AND ${BLOCKED_EITHER("v", "a")}`
  ).bind(today(), tourId, venueId, artistId).all();

  const want = new Map(); // "venue:stop" -> row
  for (const x of r.results) {
    const d = haversine(x.vlat, x.vlng, x.slat, x.slng);
    if (d > x.alert_radius) continue;
    const genres = parseJsonArray(x.alert_genres);
    if (genres.length) {
      const have = new Set(parseJsonArray(x.artist_genres));
      if (!genres.some((g) => have.has(g))) continue;
    }
    want.set(`${x.venue_id}:${x.stop_id}`, { ...x, distance: Math.round(d) });
  }

  const existing = await env.DB.prepare(
    `SELECT id, venue_id, stop_id, dismissed_at, responded_at FROM tour_alerts
     WHERE (?1 IS NULL OR tour_id = ?1) AND (?2 IS NULL OR venue_id = ?2) AND (?3 IS NULL OR artist_id = ?3)`
  ).bind(tourId, venueId, artistId).all();
  const have = new Set(existing.results.map((e) => `${e.venue_id}:${e.stop_id}`));
  const stale = existing.results.filter((e) => !want.has(`${e.venue_id}:${e.stop_id}`) && !e.dismissed_at && !e.responded_at).map((e) => e.id);

  const now = nowIso();
  const stmts = [];
  for (let i = 0; i < stale.length; i += 50) {
    const part = stale.slice(i, i + 50);
    stmts.push(env.DB.prepare(`DELETE FROM tour_alerts WHERE id IN (${part.map(() => "?").join(",")})`).bind(...part));
  }
  let added = 0;
  for (const [k, x] of want) {
    if (!have.has(k)) added++;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO tour_alerts (venue_id, tour_id, stop_id, artist_id, distance_mi, created_at) VALUES (?,?,?,?,?,?)
         ON CONFLICT(venue_id, stop_id) DO UPDATE SET tour_id = excluded.tour_id, artist_id = excluded.artist_id, distance_mi = excluded.distance_mi`
      ).bind(x.venue_id, x.tour_id, x.stop_id, x.artist_id, x.distance, now)
    );
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  return { added, removed: stale.length, kept: want.size - added };
}

// What the owner may see: the venue has alerts on, is not paused, both profiles are visible, nobody blocked anybody.
const FEED_FROM = `FROM tour_alerts al
  JOIN venues v ON v.id = al.venue_id AND v.alerts_on = 1 AND v.alerts_paused = 0 AND v.status = 'active' AND v.admin_hidden = 0
  JOIN tour_stops s ON s.id = al.stop_id
  JOIN tours t ON t.id = al.tour_id AND t.status = 'live' AND t.admin_hidden = 0
  JOIN artists a ON a.id = al.artist_id AND a.status = 'active' AND a.admin_hidden = 0
  JOIN places sp ON sp.id = s.place_id
  WHERE v.user_id = ? AND s.date_to >= ? AND al.dismissed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM alert_mutes m WHERE m.venue_id = v.id AND m.artist_id = a.id)
    AND ${BLOCKED_EITHER("v", "a")}`;

export async function alertFeed(env, userId, venueId = null) {
  const r = await env.DB.prepare(
    `SELECT al.id, al.distance_mi, al.seen_at, al.responded_at, al.venue_id, v.name AS venue_name, v.slug AS venue_slug,
            s.date_from, s.date_to, s.flexible, sp.name AS stop_place, sp.state AS stop_state,
            t.id AS tour_id, t.title AS tour_title, t.draw, t.needs, t.ask_lineup, t.ask_set_length, t.ask_pay,
            a.id AS artist_id, a.slug AS artist_slug, a.name AS artist_name, a.genres, a.is_demo AS artist_demo
     ${FEED_FROM} ${venueId ? "AND v.id = ?" : ""} ORDER BY s.date_from, al.id LIMIT 500`
  ).bind(...(venueId ? [userId, today(), venueId] : [userId, today()])).all();
  return r.results.map((x) => ({ ...x, genres: parseJsonArray(x.genres), needs: parseJsonArray(x.needs) }));
}

/** One card per tour: the stops near the owner's venue(s) are listed inside it. Ordered by the soonest stop. */
export function groupByTour(feed) {
  const groups = new Map();
  for (const a of feed) {
    let g = groups.get(a.tour_id);
    if (!g) {
      g = { ...a, stops: [], unseen: false, responded: false, alertIds: [] };
      groups.set(a.tour_id, g);
    }
    g.stops.push(a);
    g.alertIds.push(a.id);
    if (!a.seen_at) g.unseen = true;
    if (a.responded_at) g.responded = true;
  }
  return [...groups.values()];
}

export async function unseenAlertCount(env, userId) {
  const r = await env.DB.prepare(`SELECT COUNT(*) AS n ${FEED_FROM} AND al.seen_at IS NULL`).bind(userId, today()).first();
  return r?.n || 0;
}

/**
 * The digest subject: one plain sentence with the number of artists and the space they pass near (plan 6.5),
 * "2 artists are passing near The Back Room this week". "this week" only when every stop starts within seven days.
 * Two spaces are both named; three or more name the first and count the rest.
 */
export function digestSubject(rows, now = new Date()) {
  const artists = new Set(rows.map((x) => x.artist_id ?? x.artist_name)).size;
  const spaces = [...new Set(rows.map((x) => String(x.venue_name || "").replace(/[\r\n]+/g, " ").trim()))];
  const where = spaces.length === 1 ? spaces[0] : spaces.length === 2 ? `${spaces[0]} and ${spaces[1]}` : `${spaces[0]} and ${spaces.length - 1} other spaces`;
  const weekEnd = new Date(now);
  weekEnd.setUTCDate(weekEnd.getUTCDate() + 6);
  const soon = rows.every((x) => String(x.date_from) <= today(weekEnd));
  return `${artists} ${artists === 1 ? "artist is" : "artists are"} passing near ${where}${soon ? " this week" : ""}`;
}

/**
 * Daily digest: one email per venue owner covering alerts not yet emailed. Owners who turned the digest off
 * (users.email_digest = 0) are skipped and their alerts stay unemailed, so turning it back on sends the ones still ahead.
 * Returns [{to, count, subject}]. In demo mode nothing is sent; the digest is logged to email_log.
 * Rows are claimed first (UPDATE ... WHERE emailed_at IS NULL RETURNING), so two overlapping runs never email the same alert;
 * only the rows this run claimed are sent. If the send fails the claim is released for tomorrow.
 */
export async function runDigest(env) {
  const r = await env.DB.prepare(
    `SELECT al.id, al.distance_mi, u.id AS user_id, u.email, v.name AS venue_name,
            s.date_from, s.date_to, sp.name AS stop_place, sp.state AS stop_state, t.id AS tour_id, t.title AS tour_title,
            a.id AS artist_id, a.name AS artist_name, a.genres, a.lineup
     FROM tour_alerts al
     JOIN venues v ON v.id = al.venue_id AND v.alerts_on = 1 AND v.alerts_paused = 0 AND v.status = 'active' AND v.admin_hidden = 0
     JOIN users u ON u.id = v.user_id AND u.email_digest = 1
     JOIN tour_stops s ON s.id = al.stop_id
     JOIN tours t ON t.id = al.tour_id AND t.status = 'live' AND t.admin_hidden = 0
     JOIN artists a ON a.id = al.artist_id AND a.status = 'active' AND a.admin_hidden = 0
     JOIN places sp ON sp.id = s.place_id
     WHERE al.emailed_at IS NULL AND al.dismissed_at IS NULL AND s.date_to >= ?
       AND NOT EXISTS (SELECT 1 FROM alert_mutes m WHERE m.venue_id = v.id AND m.artist_id = a.id)
       AND ${BLOCKED_EITHER("v", "a")}
     ORDER BY u.id, s.date_from, al.id`
  ).bind(today()).all();

  const byUser = new Map();
  for (const row of r.results) {
    if (!byUser.has(row.user_id)) byUser.set(row.user_id, { email: row.email, rows: [] });
    byUser.get(row.user_id).rows.push(row);
  }
  const base = String(env.SITE_URL || "").replace(/\/$/, "");
  const out = [];
  for (const { email, rows: candidates } of byUser.values()) {
    // Claim before sending. Whatever another run already took is not ours to send.
    const claimedIds = new Set();
    for (let i = 0; i < candidates.length; i += 50) {
      const part = candidates.slice(i, i + 50).map((x) => x.id);
      const got = await env.DB.prepare(
        `UPDATE tour_alerts SET emailed_at = ? WHERE emailed_at IS NULL AND id IN (${part.map(() => "?").join(",")}) RETURNING id`
      ).bind(nowIso(), ...part).all();
      for (const g of got.results) claimedIds.add(g.id);
    }
    const rows = candidates.filter((x) => claimedIds.has(x.id));
    if (!rows.length) continue;
    const n = rows.length;
    const subject = digestSubject(rows);
    const lines = [`${n === 1 ? "An artist is" : "Artists are"} passing through near your space on Pocket Venues.`, ""];
    for (const x of rows) {
      lines.push(`${x.artist_name}: near ${x.stop_place}, ${x.stop_state}, ${fmtRange(x.date_from, x.date_to)}, ${x.distance_mi} mi from ${x.venue_name}`);
      lines.push(`  ${x.tour_title}  ${base}/t/${x.tour_id}`);
    }
    lines.push("", `Say hello or pass on each one: ${base}/dashboard/alerts`, "", `You get this because touring alerts are on for your space. Pause them, change them or turn this email off here: ${base}/account/notifications`);
    const text = lines.join("\n");
    const res = await sendEmail(env, { kind: "digest", to: email, subject, text });
    if (!res.ok) {
      const ids = rows.map((x) => x.id);
      for (let i = 0; i < ids.length; i += 50) {
        const part = ids.slice(i, i + 50);
        await env.DB.prepare(`UPDATE tour_alerts SET emailed_at = NULL WHERE id IN (${part.map(() => "?").join(",")})`).bind(...part).run();
      }
    }
    out.push({ to: email, count: n, subject, mode: res.mode });
  }
  console.log(`digest: ${out.length} email(s), ${out.reduce((a, b) => a + b.count, 0)} alert(s)`);
  return out;
}
