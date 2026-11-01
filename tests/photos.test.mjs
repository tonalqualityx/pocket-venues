// Round 2: photos in R2. End to end against the dev server (which simulates the PHOTOS bucket locally),
// plus in-process checks of the R2 and D1 paths with a fake bucket and database.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BASE, ROOT, Client, newUser, adminUser, createArtist, artistForm, rnd, sql } from "./helpers.mjs";
import { saveImage, deleteImage } from "../src/routes/util.js";
import { movePhotosToR2, bytesToB64 } from "../src/lib/photos.js";

const PNG = readFileSync(join(ROOT, "tests/fixtures/real-photo.png"));
const file = (buf, name, type) => new File([buf], name, { type });

/** A bucket in a Map that records what it was given. */
function fakeBucket({ failPut = false, failDelete = false } = {}) {
  const objects = new Map();
  return {
    objects,
    async put(key, bytes, opts) {
      if (failPut) throw new Error("r2 is down");
      objects.set(key, { bytes: new Uint8Array(bytes), opts });
    },
    async get(key) {
      const o = objects.get(key);
      return o ? { body: o.bytes } : null;
    },
    async delete(key) {
      if (failDelete) throw new Error("r2 is down");
      objects.delete(key);
    },
  };
}

/** Just enough D1 for saveImage and deleteImage: records inserts, answers the rate limit and the image lookup. */
function fakeDb(rows = []) {
  const inserts = [];
  return {
    inserts,
    prepare(q) {
      return {
        bind: (...args) => ({
          first: async () => (/rate_limits/.test(q) ? { count: 1 } : /FROM images WHERE id/.test(q) ? rows.find((r) => r.id === args[0]) || null : null),
          run: async () => {
            if (/INSERT INTO images/.test(q)) inserts.push(args);
            if (/DELETE FROM images/.test(q)) rows.splice(0, rows.length, ...rows.filter((r) => r.id !== args[0]));
            return { meta: { last_row_id: 41, changes: 1 } };
          },
        }),
      };
    },
  };
}

test("an upload goes to R2 with its type and cache headers, and the row records storage r2 with no bytes in D1", async () => {
  const PHOTOS = fakeBucket();
  const DB = fakeDb();
  const res = await saveImage({ PHOTOS, DB }, 7, file(PNG, "p.png", "image/png"));
  assert.equal(res.imageId, 41);
  assert.equal(PHOTOS.objects.size, 1);
  const [key, obj] = [...PHOTOS.objects][0];
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.equal(obj.opts.httpMetadata.contentType, "image/png");
  assert.equal(obj.opts.httpMetadata.cacheControl, "public, max-age=31536000, immutable");
  assert.deepEqual(Buffer.from(obj.bytes), PNG);
  const [owner, type, data, , rowKey, storage] = DB.inserts[0];
  assert.deepEqual([owner, type, data, rowKey, storage], [7, "image/png", "", key, "r2"]);
});

test("without the R2 binding, or when R2 refuses, the photo goes to D1 as before", async () => {
  const none = fakeDb();
  await saveImage({ DB: none }, 7, file(PNG, "p.png", "image/png"));
  assert.equal(none.inserts[0][5], "d1");
  assert.deepEqual(Buffer.from(atob(none.inserts[0][2]), "binary"), PNG);
  const down = fakeDb();
  const res = await saveImage({ PHOTOS: fakeBucket({ failPut: true }), DB: down }, 7, file(PNG, "p.png", "image/png"));
  assert.equal(res.imageId, 41);
  assert.equal(down.inserts[0][5], "d1");
});

test("deleting a photo deletes its R2 object, and a failing delete never fails the request", async () => {
  const PHOTOS = fakeBucket();
  const DB = fakeDb();
  await saveImage({ PHOTOS, DB }, 7, file(PNG, "p.png", "image/png"));
  const key = [...PHOTOS.objects.keys()][0];
  const rows = [{ id: 41, key, storage: "r2" }];
  await deleteImage({ PHOTOS, DB: fakeDb(rows) }, 41);
  assert.equal(PHOTOS.objects.size, 0, "object gone");
  assert.equal(rows.length, 0, "row gone");
  // a D1 row has no object to delete
  const keep = fakeBucket();
  keep.objects.set("k", { bytes: new Uint8Array(1) });
  await deleteImage({ PHOTOS: keep, DB: fakeDb([{ id: 5, key: "k", storage: "d1" }]) }, 5);
  assert.equal(keep.objects.size, 1);
  // cleanup trouble is logged, not thrown
  const bad = fakeBucket({ failDelete: true });
  const orig = console.error;
  const logged = [];
  console.error = (...a) => logged.push(a.join(" "));
  try {
    await deleteImage({ PHOTOS: bad, DB: fakeDb([{ id: 6, key: "z", storage: "r2" }]) }, 6);
  } finally {
    console.error = orig;
  }
  assert.ok(logged.some((l) => /r2 delete failed/.test(l)));
  await deleteImage({ DB: fakeDb() }, null);
});

test("movePhotosToR2 moves D1 rows in batches of 20 and is idempotent", async () => {
  const PHOTOS = fakeBucket();
  const state = Array.from({ length: 25 }, (_, i) => ({ id: i + 1, key: String(i).padStart(32, "0"), content_type: "image/png", data: bytesToB64(PNG), storage: "d1" }));
  const DB = {
    prepare(q) {
      return {
        bind: (...a) => ({
          all: async () => ({ results: state.filter((r) => r.storage === "d1" && r.id > a[0]).slice(0, a[1]) }),
          first: async () => ({ n: state.filter((r) => r.storage === "d1").length }),
          run: async () => {
            const r = state.find((x) => x.id === a[0] && x.storage === "d1");
            if (r) Object.assign(r, { storage: "r2", data: "" });
            return { meta: { changes: r ? 1 : 0 } };
          },
        }),
        first: async () => ({ n: state.filter((r) => r.storage === "d1").length }),
      };
    },
  };
  assert.deepEqual(await movePhotosToR2({ DB, PHOTOS }), { moved: 20, remaining: 5, next: 20 });
  assert.equal(PHOTOS.objects.size, 20);
  assert.deepEqual(await movePhotosToR2({ DB, PHOTOS }), { moved: 5, remaining: 0, next: null });
  assert.deepEqual(await movePhotosToR2({ DB, PHOTOS }), { moved: 0, remaining: 0, next: null });
  assert.equal(PHOTOS.objects.get("0".repeat(32)).opts.httpMetadata.contentType, "image/png");
  assert.deepEqual(await movePhotosToR2({ DB }), { moved: 0, remaining: null, next: null }, "no bucket, nothing to do");
});

test("end to end: a profile photo is stored in R2, served from it, and removed with the photo", async () => {
  const c = await newUser("r2photo");
  const art = await createArtist(c, { name: "R2 Act " + rnd(4) });
  const edit = await c.postMultipart(`/dashboard/artists/${art.id}/edit`, { ...art.form, status: "active", photo: file(PNG, "p.png", "image/png") });
  assert.equal(edit.status, 303);
  const src = (await new Client().get(`/a/${art.slug}`)).text.match(/src="(\/photo\/([0-9a-f]{32}))"/);
  assert.ok(src, "the public page shows the photo");
  const row = sql(`SELECT storage, length(data) AS n, content_type FROM images WHERE key = '${src[2]}'`)[0];
  assert.deepEqual(row, { storage: "r2", n: 0, content_type: "image/png" });
  const img = await fetch(BASE + src[1]);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.equal(img.headers.get("x-content-type-options"), "nosniff");
  assert.match(img.headers.get("content-security-policy"), /default-src 'none'/);
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), PNG, "the bytes come back from R2 unchanged");
  // hidden profiles are still private, owner still sees it
  assert.equal((await c.get(src[1])).status, 200);
  const rm = await c.post(`/dashboard/artists/${art.id}/edit`, { ...art.form, status: "active", remove_photo: "1" });
  assert.equal(rm.status, 303);
  assert.equal((await fetch(BASE + src[1])).status, 404);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM images WHERE key = '${src[2]}'`)[0].n, 0);
  // replacing a photo drops the old one
  await c.postMultipart(`/dashboard/artists/${art.id}/edit`, { ...art.form, status: "active", photo: file(PNG, "a.png", "image/png") });
  const first = (await new Client().get(`/a/${art.slug}`)).text.match(/src="\/photo\/([0-9a-f]{32})"/)[1];
  await c.postMultipart(`/dashboard/artists/${art.id}/edit`, { ...art.form, status: "active", photo: file(PNG, "b.png", "image/png") });
  const second = (await new Client().get(`/a/${art.slug}`)).text.match(/src="\/photo\/([0-9a-f]{32})"/)[1];
  assert.notEqual(first, second);
  assert.equal((await fetch(BASE + "/photo/" + first)).status, 404, "old photo gone");
  assert.equal((await fetch(BASE + "/photo/" + second)).status, 200);
});

test("admin move-to-r2: moves a D1 photo, serves the same bytes after, is idempotent, and is admin only", async () => {
  const c = await newUser("movephoto");
  const uid = sql(`SELECT id FROM users WHERE email = '${c.email}'`)[0].id;
  // A 1x1 PNG: the image route serves stored bytes by type, and a short value fits on the sqlite command line.
  const TINY = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const key = [...Array(32)].map(() => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
  sql(`INSERT INTO images (owner_user_id, content_type, data, created_at, key, storage) VALUES (${uid}, 'image/png', '${TINY.toString("base64")}', '2026-01-01T00:00:00.000Z', '${key}', 'd1')`);
  const own = () => fetch(BASE + "/photo/" + key, { headers: { Cookie: c.cookieHeader() } });
  const before = await own();
  assert.equal(before.status, 200);
  const beforeBytes = Buffer.from(await before.arrayBuffer());
  assert.deepEqual(beforeBytes, TINY, "served from D1 first");
  assert.equal((await c.post("/admin/images/move-to-r2")).status, 404, "members cannot");
  assert.equal((await new Client().post("/admin/images/move-to-r2", {}, { csrf: false })).status, 401);
  const admin = await adminUser();
  assert.equal((await admin.post("/admin/images/move-to-r2", {}, { csrf: false })).status, 403, "needs the CSRF token");
  const page = await admin.get("/admin/photos");
  assert.equal(page.status, 200);
  assert.match(page.text, /Move the next 20 to R2/);
  const moved = await admin.post("/admin/images/move-to-r2");
  assert.equal(moved.status, 303);
  assert.deepEqual(sql(`SELECT storage, length(data) AS n FROM images WHERE key = '${key}'`)[0], { storage: "r2", n: 0 });
  const after = await own();
  assert.equal(after.status, 200);
  assert.deepEqual(Buffer.from(await after.arrayBuffer()), beforeBytes, "the same bytes, now from R2");
  // again: nothing left, nothing breaks
  assert.equal((await admin.post("/admin/images/move-to-r2")).status, 303);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM images WHERE storage = 'd1'`)[0].n, 0);
  assert.equal((await admin.get("/admin/photos")).status, 200);
});
