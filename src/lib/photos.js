/**
 * Photo bytes live in R2 (binding PHOTOS) when it is there, and in D1 (images.data, base64) when it is not.
 * images.storage says which: 'r2' rows keep an empty images.data. A deploy without the R2 binding still works.
 */
export const r2On = (env) => !!env.PHOTOS && typeof env.PHOTOS.put === "function";
const PHOTO_OBJECT_CACHE = "public, max-age=31536000, immutable";

export function b64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function bytesToB64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin);
}

export async function putPhoto(env, key, bytes, contentType) {
  await env.PHOTOS.put(key, bytes, { httpMetadata: { contentType, cacheControl: PHOTO_OBJECT_CACHE } });
}

/** Delete an R2 object. Cleanup must never fail the user's request, so errors are logged and swallowed. */
export async function deletePhotoObject(env, key) {
  if (!r2On(env) || !key) return;
  try {
    await env.PHOTOS.delete(key);
  } catch (e) {
    console.error("r2 delete failed:", key, e?.message || e);
  }
}

/**
 * Move one batch of D1-stored photos to R2, starting after image id `afterId`. Idempotent: rows already in R2 are skipped.
 * Returns {moved, remaining, next}: next is the last id looked at (pass it back as afterId), or null when the batch was short, i.e. the end.
 * The cursor means a row that keeps failing is passed over instead of blocking every later batch.
 */
export async function movePhotosToR2(env, batch = 20, afterId = 0) {
  if (!r2On(env)) return { moved: 0, remaining: null, next: null };
  const rows = await env.DB.prepare(`SELECT id, key, content_type, data FROM images WHERE storage = 'd1' AND id > ? ORDER BY id LIMIT ?`).bind(afterId, batch).all();
  let moved = 0;
  for (const r of rows.results) {
    try {
      await putPhoto(env, r.key, b64ToBytes(r.data), r.content_type);
      const res = await env.DB.prepare(`UPDATE images SET storage = 'r2', data = '' WHERE id = ? AND storage = 'd1'`).bind(r.id).run();
      if (res.meta.changes) moved++;
    } catch (e) {
      console.error("move to r2 failed:", r.id, e?.message || e);
    }
  }
  const left = await env.DB.prepare(`SELECT COUNT(*) AS n FROM images WHERE storage = 'd1'`).first();
  const last = rows.results.length ? rows.results[rows.results.length - 1].id : null;
  return { moved, remaining: left?.n || 0, next: rows.results.length >= batch ? last : null };
}
