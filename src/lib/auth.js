import { parseCookies, randomToken, sha256Hex } from "./http.js";
import { addMinutes, nowIso } from "./dates.js";
import { sendEmail, logEmail } from "./email.js";

export const COOKIE = "pv_session";
const SESSION_DAYS = 30;
const TOKEN_MINUTES = 15;
export const SIGNIN_LIMIT = 5;
export const SIGNIN_WINDOW_SEC = 15 * 60;

export function sessionCookie(token) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}
export function clearSessionCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export async function loadSession(env, request) {
  const tok = parseCookies(request.headers.get("Cookie"))[COOKIE];
  if (!tok || tok.length < 20 || tok.length > 128) return null;
  const hash = await sha256Hex(tok);
  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.csrf, s.expires_at, u.id, u.email, u.display_name, u.role_pref, u.is_admin, u.can_invite, u.adult_confirmed_at, u.onboarded_at, u.verified_at, u.created_at, u.last_seen_at,
            u.email_hellos, u.email_accepts, u.email_digest, u.alerts_card_dismissed_at
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND u.suspended_at IS NULL`
  ).bind(hash).first();
  if (!row || row.expires_at < nowIso()) return null;
  const { session_id, csrf, expires_at, ...user } = row;
  return { user, session: { id: session_id, csrf, expires_at } };
}

const SEEN_EVERY_MIN = 60;
/** Written at most once an hour: the session row already carries last_seen_at, so a recent one costs no query at all,
 *  and the UPDATE itself only changes a row whose value is empty or an hour old (two tabs racing still write once). */
export async function touchLastSeen(env, user, waitUntil = null) {
  const now = nowIso();
  const cutoff = addMinutes(now, -SEEN_EVERY_MIN);
  if (user.last_seen_at && user.last_seen_at >= cutoff) return;
  await defer(waitUntil, env.DB.prepare(`UPDATE users SET last_seen_at = ? WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)`).bind(now, user.id, cutoff).run());
}

export async function startSession(env, userId) {
  const token = randomToken(32);
  const csrf = randomToken(24);
  const now = nowIso();
  await env.DB.prepare(`INSERT INTO sessions (token_hash, user_id, csrf, created_at, expires_at) VALUES (?,?,?,?,?)`)
    .bind(await sha256Hex(token), userId, csrf, now, addMinutes(now, SESSION_DAYS * 1440))
    .run();
  return { token, cookie: sessionCookie(token) };
}

export async function endSession(env, request) {
  const tok = parseCookies(request.headers.get("Cookie"))[COOKIE];
  if (tok) await env.DB.prepare(`DELETE FROM sessions WHERE token_hash = ?`).bind(await sha256Hex(tok)).run();
}

/**
 * CSRF layer 1: the Origin header must be exactly SITE_URL's origin. A missing Origin on a POST is refused.
 * Only when SITE_URL is unset or unparseable do we fall back to the request's own origin.
 */
export function siteOrigin(env, request) {
  try {
    return new URL(env.SITE_URL).origin;
  } catch {
    return new URL(request.url).origin;
  }
}

export function originOk(request, env) {
  const o = request.headers.get("Origin");
  if (!o || o === "null") return false;
  try {
    return new URL(o).origin === siteOrigin(env, request);
  } catch {
    return false;
  }
}

export function safeNext(next) {
  const n = String(next || "");
  if (!n.startsWith("/") || n.startsWith("//") || n.includes("\\") || n.length > 300 || /[\u0000-\u001F]/.test(n)) return null;
  return n;
}

export const EMAIL_RE = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/;

/** Fixed-window counter in D1. Returns true when this hit is allowed. */
export async function rateLimit(env, key, limit, windowSec) {
  const now = Math.floor(Date.now() / 1000);
  const cutoff = now - windowSec;
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN window_start <= ? THEN 1 ELSE count + 1 END,
       window_start = CASE WHEN window_start <= ? THEN ? ELSE window_start END
     RETURNING count`
  ).bind(key, now, cutoff, cutoff, now).first();
  return (row?.count ?? 1) <= limit;
}

/** Count this sign-in attempt against the per-email and per-network limits. Returns true when it may go ahead. */
export async function signinAllowed(env, request, email) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const ipKey = "signin:ip:" + (await sha256Hex(ip + ":pv")).slice(0, 32);
  const emailKey = "signin:email:" + (await sha256Hex(email)).slice(0, 32);
  const okEmail = await rateLimit(env, emailKey, SIGNIN_LIMIT, SIGNIN_WINDOW_SEC);
  const okIp = await rateLimit(env, ipKey, SIGNIN_LIMIT, SIGNIN_WINDOW_SEC);
  return okEmail && okIp;
}

/**
 * Create a single-use login token and (unless demo) email the link.
 * The caller has already checked signinAllowed. Returns {link, emailed}. The token is stored hashed.
 * Demo mode answers every address the same way. An admin address without DEMO_SHOW_ADMIN_LINK gets a decoy:
 * a link that looks live but can never sign anyone in, so the response does not reveal who is an admin.
 */
export async function createLoginLink(env, request, email, next, { inviteId = null, unknown = false, decoyLink = false, waitUntil = null } = {}) {
  const demo = String(env.DEMO_MODE) === "true";
  if (demo) waitUntil = null; // demo mode sends nothing, so there is nothing to wait for: keep its log rows in step with the response
  // decoyLink: an address that must not sign in but must look like any other (a suspended member while signup is open).
  // Outside demo mode that is exactly the unknown-address road; in demo mode it is a link that looks live and never signs anyone in.
  if (decoyLink && !demo) unknown = true;
  let decoy = unknown || decoyLink ? 1 : 0;
  if (demo && !unknown && !decoyLink) {
    const u = await env.DB.prepare(`SELECT is_admin FROM users WHERE email = ?`).bind(email).first();
    decoy = u?.is_admin && String(env.DEMO_SHOW_ADMIN_LINK) !== "true" ? 1 : 0;
  }
  const token = randomToken(32);
  const now = nowIso();
  await env.DB.prepare(`INSERT INTO login_tokens (token_hash, email, next, created_at, expires_at, decoy, invite_id) VALUES (?,?,?,?,?,?,?)`)
    .bind(await sha256Hex(token), email, safeNext(next), now, addMinutes(now, TOKEN_MINUTES), decoy, inviteId)
    .run();
  const link = `${siteOrigin(env, request)}/auth/verify?token=${token}`;
  const subject = "Your Pocket Venues sign-in link";

  // An address with no account takes the same road as a member: one token row now, the rest (the mail call and the log row) after
  // the response. Nothing here waits on the mail API, so response time says nothing about who is a member.
  if (unknown) {
    await defer(waitUntil, logEmail(env, { kind: "signin", to: email, subject, mode: "suppressed" }));
    return { link: null, emailed: !demo };
  }
  if (demo) {
    await sendEmail(env, { kind: "signin", to: email, subject, text: "", logBody: false });
    return { link, emailed: false };
  }
  const text = `Here is your sign-in link for Pocket Venues. It works once and expires in ${TOKEN_MINUTES} minutes.\n\n${link}\n\nIf you did not ask for this, you can ignore this email.`;
  await defer(waitUntil, sendEmail(env, { kind: "signin", to: email, subject, text, logBody: false }));
  return { link: null, emailed: true };
}

/** Run a promise after the response when the platform lets us (ctx.waitUntil); in demo mode and in tests without it, wait for it. */
export async function defer(waitUntil, promise) {
  const safe = Promise.resolve(promise).catch((e) => console.error("deferred work failed:", e?.message || e));
  if (typeof waitUntil === "function") {
    waitUntil(safe);
    return;
  }
  await safe;
}

/** Atomically spend a login token. Returns {email, next, invite_id} or null. */
export async function spendLoginToken(env, token) {
  if (!token || token.length < 20 || token.length > 128) return null;
  const now = nowIso();
  const row = await env.DB.prepare(
    `UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING email, next, decoy, invite_id`
  ).bind(now, await sha256Hex(token), now).first();
  if (!row || row.decoy) return null; // a decoy is spent like any other token but never signs anyone in
  return row;
}

/** The email a live token would sign in (decoys look live too), or null. Shown on the confirm page. */
export async function tokenEmail(env, token) {
  if (!token || token.length < 20 || token.length > 128) return null;
  const row = await env.DB.prepare(`SELECT email FROM login_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`)
    .bind(await sha256Hex(token), nowIso()).first();
  return row ? row.email : null;
}

export async function upsertUserOnLogin(env, email) {
  const now = nowIso();
  await env.DB.prepare(`INSERT OR IGNORE INTO users (email, created_at) VALUES (?, ?)`).bind(email, now).run();
  await env.DB.prepare(`UPDATE users SET verified_at = COALESCE(verified_at, ?) WHERE email = ?`).bind(now, email).run();
  return env.DB.prepare(`SELECT * FROM users WHERE email = ?`).bind(email).first();
}
