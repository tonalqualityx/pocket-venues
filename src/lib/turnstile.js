/**
 * Cloudflare Turnstile, server side. Off when TURNSTILE_SITE_KEY is empty.
 * Fails closed: a missing token, a network error or a bad answer all mean "not verified".
 * fetch is injectable so tests can stub siteverify.
 */
const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 5000;
// Cloudflare's documented always-pass site key. Its answers carry no real action or hostname.
export const TEST_SITE_KEY = "1x00000000000000000000AA";
export const TURNSTILE_FAIL_MESSAGE = "We could not check that you are a person. Please try again.";

/** The always-pass test key may skip the action and hostname checks only on a local dev host. Anywhere else it fails closed. */
function isLocalSite(env) {
  try {
    const h = new URL(env.SITE_URL).hostname;
    // *.localhost always resolves to this machine (RFC 6761), so a dev copy at app.localhost counts as local too.
    return h === "localhost" || h.endsWith(".localhost") || h === "127.0.0.1";
  } catch {
    return false;
  }
}

export const turnstileOn = (env) => !!String(env.TURNSTILE_SITE_KEY || "").trim();

/** Returns {ok:true} or {ok:false, reason}. Never throws. */
export async function verifyTurnstile(env, request, form, action, { fetchImpl = fetch } = {}) {
  if (!turnstileOn(env)) return { ok: true, skipped: true };
  const token = String(form.get("cf-turnstile-response") || "");
  if (!token || token.length > 2048) return { ok: false, reason: "missing" };
  const body = new URLSearchParams({ secret: String(env.TURNSTILE_SECRET || ""), response: token, idempotency_key: crypto.randomUUID() });
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) body.set("remoteip", ip);
  let data;
  try {
    // TURNSTILE_VERIFY_URL lets local tests answer siteverify offline; it is honoured only on a local dev host.
    const url = isLocalSite(env) && env.TURNSTILE_VERIFY_URL ? String(env.TURNSTILE_VERIFY_URL) : VERIFY_URL;
    const res = await fetchImpl(url, { method: "POST", body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    data = await res.json();
  } catch (e) {
    console.error("turnstile siteverify failed:", e?.message || e);
    return { ok: false, reason: "network" };
  }
  if (data?.success !== true) return { ok: false, reason: "rejected" };
  if (!(String(env.TURNSTILE_SITE_KEY).trim() === TEST_SITE_KEY && isLocalSite(env))) {
    if (data.action !== action) return { ok: false, reason: "action" };
    let host = "";
    try {
      host = new URL(env.SITE_URL).hostname;
    } catch {}
    if (!host || data.hostname !== host) return { ok: false, reason: "hostname" };
  }
  return { ok: true };
}
