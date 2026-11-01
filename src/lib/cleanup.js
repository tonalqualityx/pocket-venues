import { nowIso } from "./dates.js";

const RATE_ROW_TTL_SEC = 2 * 86400; // the longest window we use is one day

/** Daily housekeeping: expired login tokens, expired sessions, old rate-limit rows. Returns the counts. */
export async function cleanupExpired(env) {
  const now = nowIso();
  const cutoff = Math.floor(Date.now() / 1000) - RATE_ROW_TTL_SEC;
  const [tokens, sessions, rates] = await env.DB.batch([
    env.DB.prepare(`DELETE FROM login_tokens WHERE expires_at < ?`).bind(now),
    env.DB.prepare(`DELETE FROM sessions WHERE expires_at < ?`).bind(now),
    env.DB.prepare(`DELETE FROM rate_limits WHERE window_start < ?`).bind(cutoff),
  ]);
  const out = { login_tokens: tokens.meta.changes, sessions: sessions.meta.changes, rate_limits: rates.meta.changes };
  console.log(`cleanup: ${out.login_tokens} login token(s), ${out.sessions} session(s), ${out.rate_limits} rate row(s)`);
  return out;
}
