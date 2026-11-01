// Site-wide preview gate. When the Worker has a PREVIEW_KEY, every request except /robots.txt needs the
// pv_preview cookie, which GET /preview?key=<PREVIEW_KEY> sets. Without PREVIEW_KEY the gate is off.
import { parseCookies, secure } from "./http.js";

export const PREVIEW_COOKIE = "pv_preview";
const MESSAGE = "pocket-venues-preview-v1";
const THIRTY_DAYS = 30 * 86400;
const enc = new TextEncoder();

export const gateOn = (env) => typeof env.PREVIEW_KEY === "string" && env.PREVIEW_KEY.length > 0;

async function hmacHex(key, message) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(message)));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time string compare (callers pass equal-length digests). */
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** The cookie value: an HMAC of a fixed string keyed with PREVIEW_KEY. */
export const previewToken = (env) => hmacHex(env.PREVIEW_KEY, MESSAGE);

/** Compare a supplied key with PREVIEW_KEY without leaking length or content through timing. */
async function keyMatches(env, supplied) {
  const [a, b] = await Promise.all([hmacHex(env.PREVIEW_KEY, "key:" + String(supplied ?? "")), hmacHex(env.PREVIEW_KEY, "key:" + env.PREVIEW_KEY)]);
  return safeEqual(a, b);
}

export function withRobots(res, env) {
  if (!gateOn(env)) return res;
  const h = new Headers(res.headers);
  h.set("X-Robots-Tag", "noindex, nofollow");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

function lockedPage() {
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="color-scheme" content="light dark"><title>Private preview</title></head><body><main><h1>This is a private preview.</h1><p>Ask the person who shared it for the access link.</p></main></body></html>`;
  const h = secure(new Headers({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" }));
  return new Response(body, { status: 401, headers: h });
}

/**
 * Returns a Response when the gate answers the request itself (unlock redirect or 401), else null to carry on.
 * /robots.txt is always open so crawlers read "disallow all" instead of a wall.
 */
export async function gate(request, env, path) {
  if (!gateOn(env)) return null;
  if (path === "/robots.txt") return null;
  const token = await previewToken(env);
  if (path === "/preview" && (request.method === "GET" || request.method === "HEAD")) {
    const key = new URL(request.url).searchParams.get("key");
    if (!(await keyMatches(env, key))) return lockedPage();
    const h = secure(new Headers({ Location: "/", "Cache-Control": "private, no-store" }));
    h.append("Set-Cookie", `${PREVIEW_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${THIRTY_DAYS}`);
    return new Response(null, { status: 303, headers: h });
  }
  const have = parseCookies(request.headers.get("Cookie"))[PREVIEW_COOKIE];
  if (have && safeEqual(have, token)) return null;
  return lockedPage();
}
