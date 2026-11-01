import { redirect, htmlResponse, sha256Hex } from "../lib/http.js";
import { originOk, rateLimit } from "../lib/auth.js";
import { readBodyLimited, formFromBytes, BodyError } from "../lib/body.js";
import { cleanImage } from "../lib/images.js";
import { nowIso } from "../lib/dates.js";
import { errorPage } from "../views/layout.js";
import { r2On, putPhoto, deletePhotoObject, b64ToBytes, bytesToB64 } from "../lib/photos.js";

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
 * The body is counted as it streams: no Content-Length (chunked) is refused, and so is anything over the limit.
 */
export async function mutation(ctx, { auth = true, csrf = true, adult = true, maxBytes = 1_500_000 } = {}) {
  if (!originOk(ctx.request, ctx.env)) halt(await errorPage(ctx, 403, "Request blocked", "That request did not come from this site, so we did not act on it. Go back and try again from the page itself."));
  if (auth) {
    if (!ctx.user) halt(new Response("Sign in first.", { status: 401, headers: { "Content-Type": "text/plain" } }));
    if (adult && !ctx.user.adult_confirmed_at) halt(redirect("/welcome"));
  }
  const type = ctx.request.headers.get("Content-Type") || "";
  const limit = /^multipart\/form-data/i.test(type) ? maxBytes : Math.min(maxBytes, 64 * 1024); // only photo forms may be big
  let form;
  try {
    const bytes = await readBodyLimited(ctx.request, limit);
    form = await formFromBytes(bytes, type);
  } catch (e) {
    if (e instanceof BodyError) {
      if (e.status === 413) halt(await errorPage(ctx, 413, "That is too big", "The upload is larger than we accept. Photos can be up to 400 KB."));
      if (e.status === 411) halt(await errorPage(ctx, 411, "We could not read that", "The request did not say how big it was. Please go back and try again from the page itself."));
    }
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
export const IMAGE_TYPES = new Set(["image/webp", "image/jpeg", "image/png"]);
export const PHOTO_DAILY_CAP = 20;

/**
 * Returns {skip:true} when no file was chosen, {error} when refused, or {imageId}.
 * The file is rewritten without metadata (EXIF, GPS, XMP) and re-parsed before it is stored.
 */
export async function saveImage(env, userId, file) {
  if (!file || typeof file === "string" || !file.size) return { skip: true };
  if (file.size > MAX_IMAGE) return { error: "That photo is over 400 KB. Try a smaller one." };
  if (!IMAGE_TYPES.has(String(file.type).toLowerCase())) return { error: "Photos need to be WebP, JPEG or PNG." };
  const raw = new Uint8Array(await file.arrayBuffer());
  const cleaned = cleanImage(raw);
  if (!cleaned || cleaned.type !== String(file.type).toLowerCase()) return { error: "That file does not look like a real photo of the type it says." };
  if (!(await rateLimit(env, `photo:${userId}`, PHOTO_DAILY_CAP, 86400))) return { error: `That is ${PHOTO_DAILY_CAP} photos in a day, which is our limit. Try again tomorrow.`, limited: true };
  const key = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  // R2 when the binding is there; otherwise (or if R2 refuses) the bytes go into D1 as before.
  let stored = false;
  if (r2On(env)) {
    try {
      await putPhoto(env, key, cleaned.bytes, cleaned.type);
      stored = true;
    } catch (e) {
      console.error("r2 put failed, falling back to D1:", e?.message || e);
    }
  }
  try {
    const res = await env.DB.prepare(`INSERT INTO images (owner_user_id, content_type, data, created_at, key, storage) VALUES (?,?,?,?,?,?)`)
      .bind(userId, cleaned.type, stored ? "" : bytesToB64(cleaned.bytes), nowIso(), key, stored ? "r2" : "d1").run();
    return { imageId: res.meta.last_row_id };
  } catch (e) {
    if (stored) await deletePhotoObject(env, key);
    throw e;
  }
}

export const IMAGE_KEY = /^[0-9a-f]{32}$/;

/** Serve a photo by its random key, only if it belongs to a visible profile or to the signed-in owner. */
export async function serveImage(env, key, userId = null) {
  if (!IMAGE_KEY.test(String(key))) return null;
  const row = await env.DB.prepare(
    `SELECT i.content_type, i.data, i.storage FROM images i
     WHERE i.key = ?1 AND (
       i.owner_user_id = ?2
       OR EXISTS (SELECT 1 FROM artists a WHERE a.image_id = i.id AND a.status = 'active' AND a.admin_hidden = 0)
       OR EXISTS (SELECT 1 FROM venues v WHERE v.image_id = i.id AND v.status = 'active' AND v.admin_hidden = 0))`
  ).bind(key, userId).first();
  if (!row || !IMAGE_TYPES.has(row.content_type)) return null;
  let bytes;
  if (row.storage === "r2") {
    const obj = r2On(env) ? await env.PHOTOS.get(key) : null;
    if (!obj) return null;
    bytes = obj.body;
  } else {
    bytes = b64ToBytes(row.data);
  }
  return new Response(bytes, {
    headers: {
      "Content-Type": row.content_type,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=300",
      "Content-Security-Policy": "default-src 'none'; style-src 'none'",
      "Content-Disposition": "inline",
    },
  });
}

export async function deleteImage(env, id) {
  if (!id) return;
  const row = await env.DB.prepare(`SELECT key, storage FROM images WHERE id = ?`).bind(id).first();
  await env.DB.prepare(`DELETE FROM images WHERE id = ?`).bind(id).run();
  if (row?.storage === "r2") await deletePhotoObject(env, row.key);
}

export const idParam = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 1e12 ? n : null;
};

export { htmlResponse, redirect, sha256Hex };
