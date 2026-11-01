import { Safe } from "./html.js";

const CSP = [
  "default-src 'self'",
  "script-src 'self' https://challenges.cloudflare.com",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' https://challenges.cloudflare.com",
  "frame-src https://open.spotify.com https://w.soundcloud.com https://www.youtube-nocookie.com https://bandcamp.com https://challenges.cloudflare.com",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "base-uri 'none'",
  "object-src 'none'",
].join("; ");

export function secure(headers) {
  headers.set("Content-Security-Policy", CSP);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), interest-cohort=()");
  return headers;
}

export function htmlResponse(body, { status = 200, headers = {}, cookies = [] } = {}) {
  const h = new Headers({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", ...headers });
  for (const c of cookies) h.append("Set-Cookie", c);
  return new Response(body instanceof Safe ? body.s : String(body), { status, headers: secure(h) });
}

export function redirect(location, { status = 303, cookies = [] } = {}) {
  const h = new Headers({ Location: location, "Cache-Control": "private, no-store" });
  for (const c of cookies) h.append("Set-Cookie", c);
  return new Response(null, { status, headers: secure(h) });
}

export function json(data, { status = 200, headers = {} } = {}) {
  const h = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store", ...headers });
  return new Response(JSON.stringify(data), { status, headers: secure(h) });
}

export function textResponse(text, status = 200) {
  return new Response(text, { status, headers: secure(new Headers({ "Content-Type": "text/plain; charset=utf-8" })) });
}

/** Thrown from handlers to short-circuit with a response. */
export class HttpError extends Error {
  constructor(status, message) {
    super(message || String(status));
    this.status = status;
  }
}

export async function sha256Hex(input) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomToken(bytes = 32) {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  let s = "";
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
