import { randomToken, sha256Hex } from "./http.js";
import { addMinutes, nowIso } from "./dates.js";
import { siteOrigin } from "./auth.js";
import { settingValue } from "./settings.js";

export const INVITE_DAYS = 30;
export const INVITE_DAILY_LIMIT = 10;
export const INVITE_NOTE_MAX = 280;
export const CODE_RE = /^[A-Za-z0-9_-]{16,64}$/;

/**
 * Signup is invite-only unless the value in force is exactly "false". A missing or odd value fails closed.
 * `settings` is what the request loaded from D1 ({invite_only: "true"|"false"} when an admin has set it): a stored value wins over the
 * INVITE_ONLY Worker variable, which is the default when no row exists. Pass nothing to use the variable alone. null means the stored
 * settings could not be read, which is invite-only.
 */
export function inviteOnly(env, settings) {
  if (settings === null) return true;
  const stored = settings && Object.hasOwn(settings, "invite_only") ? settings.invite_only : undefined;
  return String(stored === undefined ? env.INVITE_ONLY : stored) !== "false";
}

/** Invites from demo accounts (the public demo code in the seed) work only while DEMO_MODE is "true". */
const demoOn = (env) => (String(env.DEMO_MODE) === "true" ? 1 : 0);

/**
 * Invites a member may have pending or used at once. Admins have no limit (see invitesLeft and createInvite).
 * `settings` is the request's loaded settings: a stored invites_per_member (0 to 20) wins; a missing, bad or unreadable one falls back to
 * the INVITES_PER_MEMBER Worker variable. 0 means members cannot invite.
 */
export function inviteAllowance(env, settings) {
  return parseInt(settingValue(env, settings, "invites_per_member"), 10);
}

export const inviteLink = (env, request, code) => `${siteOrigin(env, request)}/join?code=${code}`;

/**
 * An invite that can still be used right now, or null. The code itself is never stored: we look it up by hash.
 * It must be unused, not withdrawn, not expired, and its inviter must still be allowed to invite.
 */
export async function findValidInvite(env, code) {
  const c = String(code || "");
  if (!CODE_RE.test(c)) return null;
  return env.DB.prepare(
    `SELECT i.id, i.inviter_user_id, i.note, u.display_name AS inviter_name
     FROM invites i JOIN users u ON u.id = i.inviter_user_id
     WHERE i.code_hash = ? AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ? AND u.can_invite = 1 AND (u.is_demo = 0 OR ?3 = 1)`
  ).bind(await sha256Hex(c), nowIso(), demoOn(env)).first();
}

/**
 * Spend an invite and create the account in ONE D1 batch (one transaction), so a failed insert cannot leave a spent invite
 * with no account. Only one caller can win the claim, so two sign-ups with one code create one account.
 * Returns "created", "exists" (the address already had an account: nothing is spent) or "invalid" (the invite is no longer good).
 * A thrown error means the batch rolled back and the invite is untouched.
 */
export async function claimInviteAndCreateUser(env, inviteId, email) {
  const now = nowIso();
  const [claim, made] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE invites SET used_at = ?1 WHERE id = ?2 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?1
         AND EXISTS (SELECT 1 FROM users u WHERE u.id = invites.inviter_user_id AND u.can_invite = 1 AND (u.is_demo = 0 OR ?3 = 1))`
    ).bind(now, inviteId, demoOn(env)),
    env.DB.prepare(
      `INSERT OR IGNORE INTO users (email, created_at, invited_by)
       SELECT ?1, ?2, inviter_user_id FROM invites WHERE id = ?3 AND used_at = ?2 AND used_by_user_id IS NULL`
    ).bind(email, now, inviteId),
    env.DB.prepare(
      `UPDATE invites SET used_by_user_id = (SELECT id FROM users WHERE email = ?1)
       WHERE id = ?2 AND used_at = ?3 AND used_by_user_id IS NULL AND (SELECT changes()) = 1`
    ).bind(email, inviteId, now),
  ]);
  if (!claim.meta.changes) return "invalid";
  if (!made.meta.changes) {
    await releaseInvite(env, inviteId); // the account appeared in between: sign in, keep the invite
    return "exists";
  }
  return "created";
}

/** Undo a claim when the account turned out to exist already (an invite is never spent on an existing member). */
export async function releaseInvite(env, inviteId) {
  await env.DB.prepare(`UPDATE invites SET used_at = NULL, used_by_user_id = NULL WHERE id = ?`).bind(inviteId).run();
}

/** A member must have made a profile (artist or venue) before they can invite anyone. Admins are exempt. */
export async function hasProfile(env, userId) {
  const r = await env.DB.prepare(`SELECT (SELECT COUNT(*) FROM artists WHERE user_id = ?1) + (SELECT COUNT(*) FROM venues WHERE user_id = ?1) AS n`).bind(userId).first();
  return (r?.n || 0) > 0;
}

export const NEEDS_PROFILE = "Make your profile first, then you can invite people.";

/** At most this many invite emails go to one address per 7 days, across all members. */
export const INVITE_MAIL_PER_ADDRESS = 3;
export const INVITE_MAIL_WINDOW_SEC = 7 * 86400;

/** Pause inviting for a member and everyone below them in the invite tree, and withdraw their waiting invites. Admins are never paused. */
export async function pauseInviteTree(env, userId) {
  const tree = `WITH RECURSIVE tree(id) AS (SELECT id FROM users WHERE id = ?1 UNION SELECT u.id FROM users u JOIN tree t ON u.invited_by = t.id) SELECT id FROM tree`;
  const [paused, revoked] = await env.DB.batch([
    env.DB.prepare(`UPDATE users SET can_invite = 0 WHERE is_admin = 0 AND id IN (${tree})`).bind(userId),
    env.DB.prepare(`UPDATE invites SET revoked_at = ?2 WHERE used_at IS NULL AND revoked_at IS NULL AND inviter_user_id IN (${tree}) AND inviter_user_id NOT IN (SELECT id FROM users WHERE is_admin = 1)`).bind(userId, nowIso()),
  ]);
  return { paused: paused.meta.changes, revoked: revoked.meta.changes };
}

/** How many of a member's invites count against their allowance: waiting or used. Withdrawn and expired ones do not. */
export async function invitesCounted(env, userId) {
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM invites WHERE inviter_user_id = ? AND revoked_at IS NULL AND (used_at IS NOT NULL OR expires_at > ?)`
  ).bind(userId, nowIso()).first();
  return r?.n || 0;
}

export async function invitesLeft(env, user, settings) {
  if (user.is_admin) return null; // no limit
  return Math.max(0, inviteAllowance(env, settings) - (await invitesCounted(env, user.id)));
}

/**
 * Create an invite. The allowance is checked inside the INSERT, so two quick requests cannot both take the last slot.
 * Returns {code, id} or null when the member has no invites left.
 */
export async function createInvite(env, user, { email, note, settings }) {
  const code = randomToken(16);
  const now = nowIso();
  const expiresAt = addMinutes(now, INVITE_DAYS * 1440);
  const limit = user.is_admin ? 1_000_000 : inviteAllowance(env, settings);
  const res = await env.DB.prepare(
    `INSERT INTO invites (code_hash, inviter_user_id, invitee_email, note, created_at, expires_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6
     WHERE (SELECT COUNT(*) FROM invites WHERE inviter_user_id = ?2 AND revoked_at IS NULL AND (used_at IS NOT NULL OR expires_at > ?5)) < ?7`
  ).bind(await sha256Hex(code), user.id, email, note || null, now, expiresAt, limit).run();
  if (!res.meta.changes) return null;
  return { code, id: res.meta.last_row_id, expires_at: expiresAt };
}

export const inviteStatus = (row) => (row.used_at ? "joined" : row.revoked_at ? "withdrawn" : row.expires_at <= nowIso() ? "expired" : "waiting");
