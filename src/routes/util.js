import { redirect, htmlResponse, sha256Hex } from "../lib/http.js";
import { originOk } from "../lib/auth.js";
import { nowIso } from "../lib/dates.js";
import { errorPage } from "../views/layout.js";

export const MAX_IMAGE = 400 * 1024;

/** Throw a Response to stop a handler early. The dispatcher returns it. */
export const halt = (response) => {
  throw response;
};

export function requireUser(ctx) {
  if (!ctx.user) {
    if (ctx.method === "GET" || ctx.method === "HEAD") halt(redirect(`/signin?next=${encodeURIComponent(ctx.url.pathname + ctx.url.search)}`));
    halt(new Response("Sign in first.", { status: 401, headers: { "Content-Type": "text/plain" } }));
  }
  if (!ctx.user.adult_confirmed_at) halt(redirect("/welcome"));
  return ctx.user;
}

function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/**
 * Every mutating route starts here: POST only (the router enforces it), Origin must be this site,
 * a session is required (unless auth:false), and the per-session CSRF token must match.
 */
export async function mutation(ctx, { auth = true, csrf = true, adult = true, maxBytes = 1_500_000 } = {}) {
  if (!originOk(ctx.request, ctx.env)) halt(await errorPage(ctx, 403, "Request blocked", "That request did not come from this site, so we did not act on it. Go back and try again from the page itself."));
  if (auth) {
    if (!ctx.user) halt(new Response("Sign in first.", { status: 401, headers: { "Content-Type": "text/plain" } }));
    if (adult && !ctx.user.adult_confirmed_at) halt(redirect("/welcome"));
  }
  const len = parseInt(ctx.request.headers.get("Content-Length") || "0", 10);
  if (len > maxBytes) halt(await errorPage(ctx, 413, "That is too big", "The upload is larger than we accept. Photos can be up to 400 KB."));
  let form;
  try {
    form = await ctx.request.formData();
  } catch {
    halt(await errorPage(ctx, 400, "We could not read that", "Please go back and try again."));
  }
  if (csrf && auth && !timingSafeEqual(String(form.get("_csrf") || ""), ctx.session.csrf)) {
    halt(await errorPage(ctx, 403, "Request blocked", "Your page was out of date, so we did not act on it. Go back, refresh, and try again."));
  }
  return form;
}

export function slugify(name) {
  const s = String(name || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return s || "profile";
}

export async function uniqueSlug(env, table, name) {
  const base = slugify(name);
  for (let i = 0; i < 6; i++) {
    const cand = i === 0 ? base : `${base}-${i + 1}`;
    const hit = await env.DB.prepare(`SELECT 1 AS x FROM ${table} WHERE slug = ?`).bind(cand).first();
    if (!hit) return cand;
  }
  return `${base}-${crypto.randomUUID().slice(0, 6)}`;
}

// ---- images ----
function sniff(bytes) {
  const b = bytes;
  if (b.length > 12 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

export const IMAGE_TYPES = new Set(["image/webp", "image/jpeg", "image/png"]);

/** Returns {skip:true} when no file was chosen, {error} when refused, or {imageId}. */
export async function saveImage(env, userId, file) {
  if (!file || typeof file === "string" || !file.size) return { skip: true };
  if (file.size > MAX_IMAGE) return { error: "That photo is over 400 KB. Try a smaller one." };
  if (!IMAGE_TYPES.has(String(file.type).toLowerCase())) return { error: "Photos need to be WebP, JPEG or PNG." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const real = sniff(bytes);
  if (!real || real !== String(file.type).toLowerCase()) return { error: "That file does not look like a real photo of the type it says." };
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const res = await env.DB.prepare(`INSERT INTO images (owner_user_id, content_type, data, created_at) VALUES (?,?,?,?)`).bind(userId, real, btoa(bin), nowIso()).run();
  return { imageId: res.meta.last_row_id };
}

export async function serveImage(env, id) {
  const row = await env.DB.prepare(`SELECT content_type, data FROM images WHERE id = ?`).bind(id).first();
  if (!row || !IMAGE_TYPES.has(row.content_type)) return null;
  const bin = atob(row.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, {
    headers: {
      "Content-Type": row.content_type,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=3600",
      "Content-Security-Policy": "default-src 'none'; style-src 'none'",
      "Content-Disposition": "inline",
    },
  });
}

export async function deleteImage(env, id) {
  if (id) await env.DB.prepare(`DELETE FROM images WHERE id = ?`).bind(id).run();
}

export const idParam = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 1e12 ? n : null;
};

export { htmlResponse, redirect, sha256Hex };
