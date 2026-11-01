import { randomToken, sha256Hex } from "./http.js";
import { addMinutes, nowIso } from "./dates.js";
import { siteOrigin } from "./auth.js";

export const INVITE_DAYS = 30;
export const INVITE_DAILY_LIMIT = 10;
export const INVITE_NOTE_MAX = 280;
export const CODE_RE = /^[A-Za-z0-9_-]{16,64}$/;

export const inviteOnly = (env) => String(env.INVITE_ONLY) === "true";

/** Invites a member may have pending or used at once. Admins have no limit. */
export function inviteAllowance(env) {
  const n = parseInt(env.INVITES_PER_MEMBER, 10);
  return Number.isInteger(n) && n >= 0 && n < 1000 ? n : 5;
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
     WHERE i.code_hash = ? AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ? AND u.can_invite = 1`
  ).bind(await sha256Hex(c), nowIso()).first();
}

/**
 * Spend an invite for a new account. Atomic: only one caller can win the UPDATE, so two sign-ups with one code
 * create one account. Returns the inviter's user id, or null when the invite is no longer good.
 */
export async function claimInvite(env, inviteId) {
  const now = nowIso();
  const row = await env.DB.prepare(
    `UPDATE invites SET used_at = ?1 WHERE id = ?2 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?1
       AND EXISTS (SELECT 1 FROM users u WHERE u.id = invites.inviter_user_id AND u.can_invite = 1)
     RETURNING inviter_user_id`
  ).bind(now, inviteId).first();
  return row ? row.inviter_user_id : null;
}

/** Undo a claim when the account turned out to exist already (an invite is never spent on an existing member). */
export async function releaseInvite(env, inviteId) {
  await env.DB.prepare(`UPDATE invites SET used_at = NULL, used_by_user_id = NULL WHERE id = ?`).bind(inviteId).run();
}

/** How many of a member's invites count against their allowance: waiting or used. Withdrawn and expired ones do not. */
export async function invitesCounted(env, userId) {
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM invites WHERE inviter_user_id = ? AND revoked_at IS NULL AND (used_at IS NOT NULL OR expires_at > ?)`
  ).bind(userId, nowIso()).first();
  return r?.n || 0;
}

export async function invitesLeft(env, user) {
  if (user.is_admin) return null; // no limit
  return Math.max(0, inviteAllowance(env) - (await invitesCounted(env, user.id)));
}

/**
 * Create an invite. The allowance is checked inside the INSERT, so two quick requests cannot both take the last slot.
 * Returns {code, id} or null when the member has no invites left.
 */
export async function createInvite(env, user, { email, note }) {
  const code = randomToken(16);
  const now = nowIso();
  const limit = user.is_admin ? 1_000_000 : inviteAllowance(env);
  const res = await env.DB.prepare(
    `INSERT INTO invites (code_hash, inviter_user_id, invitee_email, note, created_at, expires_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6
     WHERE (SELECT COUNT(*) FROM invites WHERE inviter_user_id = ?2 AND revoked_at IS NULL AND (used_at IS NOT NULL OR expires_at > ?5)) < ?7`
  ).bind(await sha256Hex(code), user.id, email, note || null, now, addMinutes(now, INVITE_DAYS * 1440), limit).run();
  if (!res.meta.changes) return null;
  return { code, id: res.meta.last_row_id };
}

export const inviteStatus = (row) => (row.used_at ? "joined" : row.revoked_at ? "withdrawn" : row.expires_at <= nowIso() ? "expired" : "waiting");
