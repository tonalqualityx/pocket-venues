// Suspend and restore a member (plan section 7.3). Nothing is deleted.
// Suspending: sessions end, unspent sign-in links stop working, sign-in answers like an unknown address (src/routes/auth.js),
// profiles and tours leave every public page, search, alert and the digest (admin_hidden = 2), pending hellos either way are
// withdrawn, accepted ones show as no longer active (src/routes/hellos.js), waiting invites are withdrawn and can_invite goes to 0.
// Restoring brings back sign-in and visibility. Inviting stays paused until an admin allows it.
import { nowIso } from "./dates.js";
import { logStmt } from "./adminlog.js";
import { computeAlerts } from "./alerts.js";

/** admin_hidden value for "hidden because the owner is suspended". Every visibility check treats any nonzero value as hidden. */
export const SUSPEND_HIDDEN = 2;
export const SUSPEND_REASON_MAX = 500;

/** Bring their alerts in line with their profiles' new visibility (drops unanswered rows on suspend, adds matches back on restore). */
async function refreshAlerts(env, userId) {
  const [a, v] = await Promise.all([
    env.DB.prepare(`SELECT id FROM artists WHERE user_id = ?`).bind(userId).all(),
    env.DB.prepare(`SELECT id FROM venues WHERE user_id = ?`).bind(userId).all(),
  ]);
  for (const x of a.results) await computeAlerts(env, { artistId: x.id });
  for (const x of v.results) await computeAlerts(env, { venueId: x.id });
}

/** Returns "suspended", "already" (nothing changed) or "missing". The caller has already refused self-suspension. */
export async function suspendMember(env, { userId, adminId, reason }) {
  const u = await env.DB.prepare(`SELECT id, suspended_at FROM users WHERE id = ?`).bind(userId).first();
  if (!u) return "missing";
  if (u.suspended_at) return "already";
  const now = nowIso();
  const H = SUSPEND_HIDDEN;
  const res = await env.DB.batch([
    env.DB.prepare(`UPDATE users SET suspended_at = ?1, suspended_reason = ?2, suspended_by = ?3, can_invite = 0 WHERE id = ?4 AND suspended_at IS NULL`).bind(now, reason, adminId, userId),
    env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(userId),
    env.DB.prepare(`UPDATE login_tokens SET used_at = ?1 WHERE used_at IS NULL AND email = (SELECT email FROM users WHERE id = ?2)`).bind(now, userId),
    env.DB.prepare(`UPDATE artists SET admin_hidden = ${H} WHERE user_id = ? AND admin_hidden = 0`).bind(userId),
    env.DB.prepare(`UPDATE venues SET admin_hidden = ${H} WHERE user_id = ? AND admin_hidden = 0`).bind(userId),
    env.DB.prepare(`UPDATE tours SET admin_hidden = ${H} WHERE admin_hidden = 0 AND artist_id IN (SELECT id FROM artists WHERE user_id = ?)`).bind(userId),
    env.DB.prepare(`UPDATE hellos SET status = 'withdrawn', responded_at = ?1 WHERE status = 'pending' AND (from_user_id = ?2 OR to_user_id = ?2)`).bind(now, userId),
    env.DB.prepare(`UPDATE invites SET revoked_at = ?1 WHERE inviter_user_id = ?2 AND used_at IS NULL AND revoked_at IS NULL`).bind(now, userId),
  ]);
  if (!res[0].meta.changes) return "already"; // another admin got there first; the rest of the batch changed nothing new
  await logStmt(env, { adminId, action: "member_suspended", targetType: "user", targetId: userId, note: reason, at: now }).run();
  await refreshAlerts(env, userId);
  return "suspended";
}

/** Returns "restored", "not_suspended" or "missing". Inviting stays paused (can_invite = 0) until an admin allows it afterwards. */
export async function restoreMember(env, { userId, adminId, note = null }) {
  const u = await env.DB.prepare(`SELECT id, suspended_at FROM users WHERE id = ?`).bind(userId).first();
  if (!u) return "missing";
  if (!u.suspended_at) return "not_suspended";
  const now = nowIso();
  const H = SUSPEND_HIDDEN;
  const res = await env.DB.batch([
    env.DB.prepare(`UPDATE users SET suspended_at = NULL, suspended_reason = NULL, suspended_by = NULL, can_invite = 0 WHERE id = ? AND suspended_at IS NOT NULL`).bind(userId),
    env.DB.prepare(`UPDATE artists SET admin_hidden = 0 WHERE user_id = ? AND admin_hidden = ${H}`).bind(userId),
    env.DB.prepare(`UPDATE venues SET admin_hidden = 0 WHERE user_id = ? AND admin_hidden = ${H}`).bind(userId),
    env.DB.prepare(`UPDATE tours SET admin_hidden = 0 WHERE admin_hidden = ${H} AND artist_id IN (SELECT id FROM artists WHERE user_id = ?)`).bind(userId),
  ]);
  if (!res[0].meta.changes) return "not_suspended";
  await logStmt(env, { adminId, action: "member_restored", targetType: "user", targetId: userId, note, at: now }).run();
  await refreshAlerts(env, userId);
  return "restored";
}
