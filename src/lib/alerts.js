// Touring alerts: matching, feed queries, and the daily email digest.
import { haversine } from "./geo.js";
import { fmtRange, nowIso, today } from "./dates.js";
import { parseJsonArray } from "./options.js";
import { sendEmail } from "./email.js";

/**
 * Find every (venue, stop) pair that should raise an alert and insert missing rows.
 * Pass tourId (a tour was saved) and/or venueId (a venue was saved or un-paused).
 * Rules: venue alerts on and not paused, profiles visible, stop in the future, stop within the
 * venue's alert radius, genre filter honored, artist not muted, owner not blocked, not the same owner.
 */
export async function computeAlerts(env, { tourId = null, venueId = null } = {}) {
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
       AND (?2 IS NULL OR t.id = ?2) AND (?3 IS NULL OR v.id = ?3)
       AND vp.lat BETWEEN sp.lat - 2.4 AND sp.lat + 2.4
       AND vp.lng BETWEEN sp.lng - 5.0 AND sp.lng + 5.0
       AND v.user_id != a.user_id
       AND NOT EXISTS (SELECT 1 FROM alert_mutes m WHERE m.venue_id = v.id AND m.artist_id = a.id)
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_user_id = v.user_id AND b.blocked_user_id = a.user_id)`
  ).bind(today(), tourId, venueId).all();

  const now = nowIso();
  const stmts = [];
  for (const x of r.results) {
    const d = haversine(x.vlat, x.vlng, x.slat, x.slng);
    if (d > x.alert_radius) continue;
    const want = parseJsonArray(x.alert_genres);
    if (want.length) {
      const have = new Set(parseJsonArray(x.artist_genres));
      if (!want.some((g) => have.has(g))) continue;
    }
    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO tour_alerts (venue_id, tour_id, stop_id, artist_id, distance_mi, created_at) VALUES (?,?,?,?,?,?)`
      ).bind(x.venue_id, x.tour_id, x.stop_id, x.artist_id, Math.round(d), now)
    );
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  return stmts.length;
}

const FEED_FROM = `FROM tour_alerts al
  JOIN venues v ON v.id = al.venue_id
  JOIN tour_stops s ON s.id = al.stop_id
  JOIN tours t ON t.id = al.tour_id AND t.status = 'live' AND t.admin_hidden = 0
  JOIN artists a ON a.id = al.artist_id AND a.status = 'active' AND a.admin_hidden = 0
  JOIN places sp ON sp.id = s.place_id
  WHERE v.user_id = ? AND s.date_to >= ? AND al.dismissed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM alert_mutes m WHERE m.venue_id = v.id AND m.artist_id = a.id)
    AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_user_id = v.user_id AND b.blocked_user_id = a.user_id)`;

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

export async function unseenAlertCount(env, userId) {
  const r = await env.DB.prepare(`SELECT COUNT(*) AS n ${FEED_FROM} AND al.seen_at IS NULL`).bind(userId, today()).first();
  return r?.n || 0;
}

/**
 * Daily digest: one email per venue owner covering alerts not yet emailed.
 * Returns [{to, count, subject}]. In demo mode nothing is sent; the digest is logged to email_log.
 */
export async function runDigest(env) {
  const r = await env.DB.prepare(
    `SELECT al.id, al.distance_mi, u.id AS user_id, u.email, v.name AS venue_name,
            s.date_from, s.date_to, sp.name AS stop_place, sp.state AS stop_state, t.id AS tour_id, t.title AS tour_title,
            a.name AS artist_name, a.genres, a.lineup
     FROM tour_alerts al
     JOIN venues v ON v.id = al.venue_id AND v.alerts_on = 1 AND v.alerts_paused = 0 AND v.status = 'active' AND v.admin_hidden = 0
     JOIN users u ON u.id = v.user_id
     JOIN tour_stops s ON s.id = al.stop_id
     JOIN tours t ON t.id = al.tour_id AND t.status = 'live' AND t.admin_hidden = 0
     JOIN artists a ON a.id = al.artist_id AND a.status = 'active' AND a.admin_hidden = 0
     JOIN places sp ON sp.id = s.place_id
     WHERE al.emailed_at IS NULL AND al.dismissed_at IS NULL AND s.date_to >= ?
       AND NOT EXISTS (SELECT 1 FROM alert_mutes m WHERE m.venue_id = v.id AND m.artist_id = a.id)
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_user_id = v.user_id AND b.blocked_user_id = a.user_id)
     ORDER BY u.id, s.date_from, al.id`
  ).bind(today()).all();

  const byUser = new Map();
  for (const row of r.results) {
    if (!byUser.has(row.user_id)) byUser.set(row.user_id, { email: row.email, rows: [] });
    byUser.get(row.user_id).rows.push(row);
  }
  const base = String(env.SITE_URL || "").replace(/\/$/, "");
  const out = [];
  for (const { email, rows } of byUser.values()) {
    const n = rows.length;
    const subject = n === 1 ? "1 artist is passing near your space" : `${n} artists are passing near your space`;
    const lines = [`${n === 1 ? "An artist is" : "Artists are"} passing through near your space on Pocket Venues.`, ""];
    for (const x of rows) {
      lines.push(`${x.artist_name}: near ${x.stop_place}, ${x.stop_state}, ${fmtRange(x.date_from, x.date_to)}, ${x.distance_mi} mi from ${x.venue_name}`);
      lines.push(`  ${x.tour_title}  ${base}/t/${x.tour_id}`);
    }
    lines.push("", `Say hello or pass on each one: ${base}/dashboard/alerts`, "", "You get this because touring alerts are on for your space. You can pause them or mute an artist from the alerts page.");
    const text = lines.join("\n");
    const res = await sendEmail(env, { kind: "digest", to: email, subject, text });
    if (res.ok) {
      const ids = rows.map((x) => x.id);
      for (let i = 0; i < ids.length; i += 50) {
        const part = ids.slice(i, i + 50);
        await env.DB.prepare(`UPDATE tour_alerts SET emailed_at = ? WHERE id IN (${part.map(() => "?").join(",")})`).bind(nowIso(), ...part).run();
      }
    }
    out.push({ to: email, count: n, subject, mode: res.mode });
  }
  console.log(`digest: ${out.length} email(s), ${out.reduce((a, b) => a + b.count, 0)} alert(s)`);
  return out;
}
