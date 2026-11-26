// Round 1 review fixes (findings 2 to 17) and the design items. Each test fails without its fix.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import zlib from "node:zlib";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  Client, BASE, ROOT, newUser, adminUser, createArtist, createVenue, createTour, artistForm, venueForm, stopFields, stripTags, rnd, sql, future,
} from "./helpers.mjs";
import { cleanJpeg, cleanPng, cleanWebp, cleanImage } from "../src/lib/images.js";
import { readBodyLimited, BodyError } from "../src/lib/body.js";
import { weekStart, fmtRange, fmtDay, fmtMonthYear, isDate, addMonths, addDays, today } from "../src/lib/dates.js";

// Dates the server judges against US Eastern "today", so boundary tests count from there, not from UTC.
const day = (n) => addDays(today(), n);
import { artistArt } from "../src/lib/art.js";
import worker from "../src/index.js";

const NOTE = "Hello there, I would love to play your space sometime this year.";
const fixture = (n) => readFileSync(join(ROOT, "tests/fixtures", n));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const file = (buf, name, type) => new File([buf], name, { type });
const venueSlugs = async (n = 14) => {
  const page = await new Client().get("/venues?radius=250");
  const out = [];
  for (const m of page.text.matchAll(/href="\/v\/([a-z0-9-]+)"/g)) if (!out.includes(m[1])) out.push(m[1]);
  assert.ok(out.length >= n, "enough seeded venues: " + out.length);
  return out;
};
const cron = async () => {
  // the run can keep the server busy for a few seconds; a dropped idle connection is worth one more try
  for (let i = 0; ; i++) {
    try {
      return assert.equal((await fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent("0 13 * * *")}`)).status, 200);
    } catch (e) {
      if (i >= 2 || e.name === "AssertionError") throw e;
      await sleep(1500);
    }
  }
};
const digestMails = (email) => sql(`SELECT id FROM email_log WHERE kind = 'digest' AND to_email = '${email}'`).length;
async function waitFor(fn, ms = 12000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return v;
    await sleep(400);
  }
}
const cards = (html, who) => html.split('<article class="alert-row').slice(1).filter((x) => x.includes(who));
const feedFor = async (c, who, venue) => cards((await c.get(`/dashboard/alerts?${venue ? `venue=${venue.id}&` : ""}limit=400`)).text, who);

// ---------------------------------------------------------------- finding 3: photos
const u16 = (n) => Buffer.from([n >> 8, n & 255]);
const exifSegment = () => {
  const payload = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), Buffer.from("II*\0\x08\0\0\0 GPSLatitude 44.2619 N GPSLongitude 72.5806 W Make SecretCam", "latin1")]);
  return Buffer.concat([Buffer.from([0xff, 0xe1]), u16(payload.length + 2), payload]);
};
const comSegment = (t) => Buffer.concat([Buffer.from([0xff, 0xfe]), u16(t.length + 2), Buffer.from(t, "latin1")]);
function withExifJpeg(jpeg) {
  const at = 4 + jpeg.readUInt16BE(4); // after SOI and the JFIF segment
  return Buffer.concat([jpeg.subarray(0, at), exifSegment(), comSegment("SECRETCOMMENT"), jpeg.subarray(at)]);
}
const pngChunk = (type, data) => {
  const t = Buffer.from(type, "latin1");
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  t.copy(head, 4);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([head, data, crc]);
};
const markers = ["Exif", "GPSLatitude", "SECRETCOMMENT", "SecretCam", "SECRETTEXT", "<x:xmpmeta"];
const hasMarker = (buf) => markers.find((m) => buf.includes(Buffer.from(m, "latin1")));

test("photos: JPEG metadata (EXIF GPS block, comments) is stripped server side and the result still parses", () => {
  const real = fixture("real-photo.jpg");
  const dirty = withExifJpeg(real);
  assert.ok(hasMarker(dirty), "the test image really carries an EXIF GPS block");
  const clean = cleanJpeg(dirty);
  assert.ok(clean, "parses");
  assert.equal(hasMarker(Buffer.from(clean)), undefined, "no EXIF, GPS or comment text left");
  assert.equal(clean[0], 0xff);
  assert.equal(clean[1], 0xd8);
  assert.deepEqual([...clean.subarray(2, 4)], [0xff, 0xe0], "APP0 JFIF kept");
  assert.deepEqual([...clean.subarray(-2)], [0xff, 0xd9], "ends with EOI");
  assert.ok(cleanJpeg(clean), "the cleaned file parses again");
  assert.deepEqual(Buffer.from(cleanJpeg(clean)), Buffer.from(clean), "cleaning is stable");
  assert.equal(cleanJpeg(real.subarray(0, real.length - 500)), null, "a truncated JPEG is refused");
  assert.equal(cleanJpeg(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1), Buffer.from([0xff, 0xd9])])), null, "fake bytes with a JPEG header are refused");
});

test("photos: PNG text, EXIF and time chunks are dropped and the CRCs still check", () => {
  const real = fixture("real-photo.png");
  const ihdrEnd = 8 + 12 + 13;
  const dirty = Buffer.concat([
    real.subarray(0, ihdrEnd),
    pngChunk("tEXt", Buffer.from("Comment\0SECRETTEXT", "latin1")),
    pngChunk("zTXt", Buffer.from("Key\0\0xx")),
    pngChunk("iTXt", Buffer.from("Key\0\0\0\0\0SECRETTEXT <x:xmpmeta>")),
    pngChunk("eXIf", Buffer.from("Exif\0\0II*\0 GPSLatitude")),
    pngChunk("tIME", Buffer.from([7, 234, 10, 31, 12, 0, 0])),
    real.subarray(ihdrEnd),
  ]);
  assert.ok(hasMarker(dirty));
  const clean = cleanPng(dirty);
  assert.ok(clean);
  assert.equal(hasMarker(Buffer.from(clean)), undefined);
  for (const t of ["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]) assert.equal(Buffer.from(clean).includes(Buffer.from(t)), false, t);
  assert.ok(cleanPng(clean), "re-parses");
  const broken = Buffer.from(real);
  broken[40] ^= 0xff; // flips a byte inside a chunk: the CRC no longer matches
  assert.equal(cleanPng(broken), null, "a corrupt PNG is refused");
});

test("photos: WebP EXIF and XMP chunks are dropped, the VP8X flags cleared and the RIFF size fixed", () => {
  const real = fixture("real-photo.webp");
  assert.equal(real.subarray(12, 16).toString(), "VP8X", "fixture is an extended WebP");
  const chunk = (id, data) => {
    const h = Buffer.alloc(8);
    h.write(id, 0, "latin1");
    h.writeUInt32LE(data.length, 4);
    return Buffer.concat([h, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const body = Buffer.from(real.subarray(12));
  body[8] |= 0x08 | 0x04; // claim EXIF and XMP
  const extra = Buffer.concat([chunk("EXIF", Buffer.from("Exif\0\0II*\0 GPSLatitude 44.26 N")), chunk("XMP ", Buffer.from("<x:xmpmeta SECRETTEXT/>"))]);
  const all = Buffer.concat([body, extra]);
  const head = Buffer.alloc(12);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(all.length + 4, 4);
  head.write("WEBP", 8, "latin1");
  const dirty = Buffer.concat([head, all]);
  assert.ok(hasMarker(dirty));
  const clean = Buffer.from(cleanWebp(dirty));
  assert.equal(hasMarker(clean), undefined);
  assert.equal(clean.readUInt32LE(4), clean.length - 8, "RIFF size matches");
  assert.equal(clean[20] & 0x0c, 0, "EXIF and XMP flags are off");
  assert.equal(clean[20] & 0x20, real[20] & 0x20, "the colour profile flag is untouched");
  assert.ok(cleanWebp(clean), "re-parses");
  assert.equal(cleanWebp(real.subarray(0, 40)), null, "truncated WebP refused");
  assert.equal(cleanImage(Buffer.from("not an image at all")), null);
});

async function uploadArtist(c, buf, type, over = {}) {
  const r = await c.postMultipart("/dashboard/artists/new", { ...artistForm({ name: "Photo Check " + rnd(5) }), photo: file(buf, "p", type), ...over });
  if (r.status !== 303) return { r };
  const id = r.location.match(/profile=a:(\d+)/)[1];
  const dash = await c.get(`/dashboard?profile=a:${id}`);
  const slug = dash.text.match(/href="\/a\/([a-z0-9-]+)"[^>]*>View public page/)[1];
  const pub = await new Client().get(`/a/${slug}`);
  const key = pub.text.match(/src="\/photo\/([0-9a-f]{32})"/)?.[1];
  return { r, id, slug, key };
}

test("photos: an upload with an EXIF GPS block is stored without it (DB bytes and served bytes), under a random key", async () => {
  const c = await newUser("exif");
  const { key } = await uploadArtist(c, withExifJpeg(fixture("real-photo.jpg")), "image/jpeg");
  assert.match(key, /^[0-9a-f]{32}$/, "a 128-bit hex key, not a counter");
  // Photos live in R2 now, so the stored bytes are what the photo route serves; a D1 row (no R2 binding) still holds them in data.
  const row = sql(`SELECT data, storage FROM images WHERE key = '${key}'`)[0];
  const stored = row.storage === "r2" ? Buffer.from(await (await fetch(`${BASE}/photo/${key}`)).arrayBuffer()) : Buffer.from(row.data, "base64");
  assert.equal(hasMarker(stored), undefined, "stored bytes carry no Exif, GPS or comment text");
  assert.equal(stored.includes(Buffer.from("Exif")), false);
  assert.ok(cleanJpeg(stored), "stored bytes are a valid JPEG");
  const served = Buffer.from(await (await fetch(`${BASE}/photo/${key}`)).arrayBuffer());
  assert.equal(hasMarker(served), undefined);
  // PNG and WebP uploads go through the same filter
  const png = Buffer.concat([fixture("real-photo.png").subarray(0, 33), pngChunk("tEXt", Buffer.from("Comment\0SECRETTEXT")), fixture("real-photo.png").subarray(33)]);
  const p = await uploadArtist(c, png, "image/png");
  assert.equal(hasMarker(Buffer.from(await (await fetch(`${BASE}/photo/${p.key}`)).arrayBuffer())), undefined);
});

test("photos: keys are random, sequential ids do not work, and a photo is served only for a visible profile or to its owner", async () => {
  const owner = await newUser("photoown");
  const a = await uploadArtist(owner, fixture("real-photo.jpg"), "image/jpeg");
  const b = await uploadArtist(owner, fixture("real-photo.webp"), "image/webp");
  assert.notEqual(a.key, b.key);
  const idOf = (k) => sql(`SELECT id FROM images WHERE key = '${k}'`)[0].id;
  assert.equal((await fetch(`${BASE}/photo/${idOf(a.key)}`)).status, 404, "the old sequential URL is gone");
  assert.equal((await fetch(`${BASE}/photo/${idOf(a.key) + 1}`)).status, 404);
  assert.equal((await fetch(`${BASE}/photo/${a.key.toUpperCase()}`)).status, 404);
  assert.equal((await fetch(`${BASE}/photo/${a.key}`)).status, 200, "visible profile: public");

  // the owner hides the profile: the stranger loses the photo, the owner keeps it
  await owner.post(`/dashboard/artists/${a.id}/hide`, { status: "hidden" });
  assert.equal((await fetch(`${BASE}/photo/${a.key}`)).status, 404, "hidden profile's photo is not public");
  assert.equal((await new Client().get(`/photo/${a.key}`)).status, 404);
  assert.equal((await owner.get(`/photo/${a.key}`)).status, 200, "the owner still sees it");
  assert.equal((await newUser("photoother").then((u) => u.get(`/photo/${a.key}`))).status, 404, "another signed-in user does not");
  await owner.post(`/dashboard/artists/${a.id}/hide`, { status: "active" });
  assert.equal((await fetch(`${BASE}/photo/${a.key}`)).status, 200);

  // a moderator hides it: still gone for strangers
  const rep = await newUser("photorep");
  await rep.post("/report", { type: "artist", id: b.id, reason: "spam", details: "x" });
  const rid = sql(`SELECT id FROM reports WHERE target_type = 'artist' AND target_id = ${b.id} ORDER BY id DESC LIMIT 1`)[0].id;
  assert.equal((await (await adminUser()).post(`/admin/reports/${rid}/act`, { action: "hide_profile", note: "Looked at it." })).status, 303);
  assert.equal((await fetch(`${BASE}/photo/${b.key}`)).status, 404, "moderator-hidden photo is not public");
  assert.equal((await owner.get(`/photo/${b.key}`)).status, 200);
});

// ---------------------------------------------------------------- finding 9: caps
test("caps: five artist profiles and five venue profiles per person, also under parallel requests", async () => {
  const c = await newUser("capprof");
  for (let i = 0; i < 5; i++) await createArtist(c);
  const sixth = await c.post("/dashboard/artists/new", artistForm());
  assert.equal(sixth.status, 422);
  assert.match(stripTags(sixth.text), /up to 5 artist profiles/);
  for (let i = 0; i < 5; i++) await createVenue(c);
  const sixthV = await c.post("/dashboard/venues/new", venueForm());
  assert.equal(sixthV.status, 422);
  assert.match(stripTags(sixthV.text), /up to 5 venue profiles/);
  // deleting one makes room
  const first = (await c.get("/dashboard")).text.match(/profile=a:(\d+)/)[1];
  assert.equal((await c.post(`/dashboard/artists/${first}/delete`, { confirm: "1" })).status, 303);
  assert.equal((await c.post("/dashboard/artists/new", artistForm())).status, 303);

  const racer = await newUser("caprace");
  const results = await Promise.all(Array.from({ length: 9 }, () => racer.post("/dashboard/artists/new", artistForm())));
  const made = results.filter((r) => r.status === 303).length;
  assert.equal(made, 5, "exactly five get through nine parallel requests: " + results.map((r) => r.status));
});

test("caps: 20 photo uploads per person per day", async () => {
  const c = await newUser("capphoto");
  const art = await createArtist(c);
  const real = fixture("real-photo.jpg");
  let ok = 0;
  for (let i = 0; i < 20; i++) {
    const r = await c.postMultipart(`/dashboard/artists/${art.id}/edit`, { ...art.form, status: "active", photo: file(real, "p.jpg", "image/jpeg") });
    if (r.status === 303) ok++;
  }
  assert.equal(ok, 20);
  const over = await c.postMultipart(`/dashboard/artists/${art.id}/edit`, { ...art.form, status: "active", photo: file(real, "p.jpg", "image/jpeg") });
  assert.equal(over.status, 422);
  assert.match(stripTags(over.text), /20 photos in a day/);
  // saving without a photo is still fine
  assert.equal((await c.post(`/dashboard/artists/${art.id}/edit`, { ...art.form, status: "active" })).status, 303);
});

// ---------------------------------------------------------------- finding 4: hello cap
test("hellos: twelve parallel sends, exactly ten accepted", async () => {
  const c = await newUser("race");
  const art = await createArtist(c);
  const targets = await venueSlugs(12);
  const res = await Promise.all(targets.slice(0, 12).map((t) => c.post("/hello/new", { to: `v:${t}`, from: `a:${art.id}`, note: NOTE })));
  const codes = res.map((r) => r.status).sort();
  assert.equal(res.filter((r) => r.status === 303).length, 10, "ten accepted: " + codes);
  assert.equal(res.filter((r) => r.status === 429).length, 2, "two refused with 429: " + codes);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM hellos WHERE from_user_id = (SELECT user_id FROM artists WHERE id = ${art.id})`)[0].n, 10);
});

test("hellos: withdrawing never deletes, still counts toward the cap, and an admin can still see it", async () => {
  const c = await newUser("withdrawcap");
  const art = await createArtist(c);
  const targets = await venueSlugs(12);
  for (let i = 0; i < 10; i++) assert.equal((await c.post("/hello/new", { to: `v:${targets[i]}`, from: `a:${art.id}`, note: NOTE })).status, 303);
  const ids = [...(await c.get("/dashboard/hellos?tab=sent")).text.matchAll(/\/dashboard\/hellos\/(\d+)\/withdraw/g)].map((m) => m[1]);
  assert.equal(ids.length, 10);
  for (const id of ids) assert.equal((await c.post(`/dashboard/hellos/${id}/withdraw`, {})).status, 303);
  const rows = sql(`SELECT status FROM hellos WHERE id IN (${ids.join(",")})`);
  assert.equal(rows.length, 10, "no row was deleted");
  assert.ok(rows.every((r) => r.status === "withdrawn"));
  const again = await c.post("/hello/new", { to: `v:${targets[10]}`, from: `a:${art.id}`, note: NOTE });
  assert.equal(again.status, 429, "withdrawn hellos still count");
  assert.match(stripTags((await c.get("/dashboard/hellos?tab=sent")).text), /Withdrawn/);
});

test("hellos: deleting a profile keeps its hellos (they count and stay on record), and open ones close", async () => {
  const a = await newUser("delkeep");
  const h = await newUser("delkeeph");
  const art = await createArtist(a);
  const ven = await createVenue(h);
  assert.equal((await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: NOTE })).status, 303);
  assert.equal((await a.post(`/dashboard/artists/${art.id}/delete`, { confirm: "1" })).status, 303);
  const row = sql(`SELECT status FROM hellos WHERE from_user_id = (SELECT id FROM users WHERE email = '${a.email}')`);
  assert.equal(row.length, 1, "the hello row is still there");
  assert.equal(row[0].status, "withdrawn");
  assert.equal(/hello-row/.test((await h.get("/dashboard/hellos")).text), false, "the recipient no longer sees a closed hello");
});

// ---------------------------------------------------------------- findings 5, 6: visibility
test("hellos: a profile that is hidden (by its owner or a moderator) cannot say hello", async () => {
  const a = await newUser("hidsend");
  const h = await newUser("hidsendh");
  const art = await createArtist(a);
  const art2 = await createArtist(a);
  const ven = await createVenue(h);
  await a.post(`/dashboard/artists/${art.id}/hide`, { status: "hidden" });
  const r = await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: NOTE });
  assert.equal(r.status, 422);
  assert.match(stripTags(r.text), /hidden, so it cannot say hello/);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM hellos WHERE from_id = ${art.id} AND from_type = 'artist'`)[0].n, 0);
  assert.doesNotMatch((await a.get(`/hello/new?to=v:${ven.slug}`)).text, new RegExp(`<option value="a:${art.id}"`), "hidden profile is not offered");
  assert.equal((await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art2.id}`, note: NOTE })).status, 303, "a live profile still can");

  // moderator hide
  const m = await newUser("modsend");
  const art3 = await createArtist(m);
  const rep = await newUser("modrep");
  await rep.post("/report", { type: "artist", id: art3.id, reason: "spam" });
  const rid = sql(`SELECT id FROM reports WHERE target_type = 'artist' AND target_id = ${art3.id} ORDER BY id DESC LIMIT 1`)[0].id;
  await (await adminUser()).post(`/admin/reports/${rid}/act`, { action: "hide_profile", note: "Looked at it." });
  const ven2 = await createVenue(h);
  const blocked = await m.post("/hello/new", { to: `v:${ven2.slug}`, from: `a:${art3.id}`, note: NOTE });
  assert.equal(blocked.status, 422, "a moderator-hidden profile cannot send");
  assert.equal(sql(`SELECT COUNT(*) AS n FROM hellos WHERE from_id = ${art3.id} AND from_type = 'artist'`)[0].n, 0);
});

test("reports: hidden or moderator-hidden targets are 404, never named", async () => {
  const owner = await newUser("rephid");
  const rep = await newUser("rephidr");
  const art = await createArtist(owner, { name: "Secret Hidden Name " + rnd(4) });
  const ven = await createVenue(owner, { name: "Secret Hidden Room " + rnd(4) });
  const tour = await createTour(owner, art.id, { title: "Secret Hidden Tour " + rnd(4), stops: [{ place: "Burlington, VT", from: future(30) }, { place: "Albany, NY", from: future(40) }] });
  for (const [type, id] of [["artist", art.id], ["venue", ven.id], ["tour", tour.id]]) assert.equal((await rep.get(`/report?type=${type}&id=${id}`)).status, 200, `${type} visible`);
  await owner.post(`/dashboard/artists/${art.id}/hide`, { status: "hidden" });
  await owner.post(`/dashboard/venues/${ven.id}/hide`, { status: "hidden" });
  for (const [type, id, name] of [["artist", art.id, art.name], ["venue", ven.id, ven.name], ["tour", tour.id, tour.title]]) {
    const g = await rep.get(`/report?type=${type}&id=${id}`);
    assert.equal(g.status, 404, `${type} hidden: GET`);
    assert.equal(g.text.includes(name), false, `${type} name not leaked`);
    assert.equal((await rep.post("/report", { type, id, reason: "spam" })).status, 404, `${type} hidden: POST`);
  }
  assert.equal(sql(`SELECT COUNT(*) AS n FROM reports WHERE target_id = ${art.id} AND target_type = 'artist'`)[0].n, 0);
  // a hidden tour on a live artist
  await owner.post(`/dashboard/artists/${art.id}/hide`, { status: "active" });
  await owner.post(`/dashboard/tours/${tour.id}/hide`, { status: "hidden" });
  assert.equal((await rep.get(`/report?type=tour&id=${tour.id}`)).status, 404);
  // a hello you are in stays reportable even when the sender's profile is hidden
  const a = await newUser("rephello");
  const art2 = await createArtist(a);
  const [someVenue] = await venueSlugs(1);
  assert.equal((await a.post("/hello/new", { to: `v:${someVenue}`, from: `a:${art2.id}`, note: NOTE })).status, 303);
  const hid = (await a.get("/dashboard/hellos?tab=sent")).text.match(/hellos\/(\d+)\/withdraw/)[1];
  assert.equal((await a.get(`/report?type=hello&id=${hid}`)).status, 200, "your own hello is reportable");
});

// ---------------------------------------------------------------- findings 12, 13: blocks
test("blocks: either side blocking removes the pair from alerts (checked in both directions)", async () => {
  const host = await newUser("blkhost");
  const player = await newUser("blkplay");
  const tag = rnd(5);
  const ven = await createVenue(host, { name: `Block Venue ${tag}`, place: "Montpelier, VT", alerts_on: "1" });
  const pv = await createVenue(player, { name: `Player Venue ${tag}`, place: "Montpelier, VT", alerts_on: "1" });
  const hostArt = await createArtist(host, { name: `Host Act ${tag}` });
  const playArt = await createArtist(player, { name: `Player Act ${tag}` });
  const stops = [{ place: "Burlington, VT", from: future(30), to: future(31) }, { place: "Albany, NY", from: future(40), to: future(41) }];
  await createTour(host, hostArt.id, { stops });
  await createTour(player, playArt.id, { stops });
  assert.equal((await feedFor(host, `Player Act ${tag}`)).length, 1, "before: host hears about the player");
  assert.equal((await feedFor(player, `Host Act ${tag}`)).length, 1, "before: player hears about the host");
  // the PLAYER blocks the host (the artist-side block that used to leak)
  assert.equal((await host.post("/hello/new", { to: `v:${pv.slug}`, from: `a:${hostArt.id}`, note: NOTE })).status, 303);
  const hid = (await player.get("/dashboard/hellos")).text.match(/\/dashboard\/hellos\/(\d+)\/block/)[1];
  assert.equal((await player.post(`/dashboard/hellos/${hid}/block`, {})).status, 303);
  assert.equal((await feedFor(player, `Host Act ${tag}`)).length, 0, "blocker no longer hears about the blocked person");
  assert.equal((await feedFor(host, `Player Act ${tag}`)).length, 0, "the blocked person's venue no longer hears about the blocker's artist (symmetric)");
  // and a new tour from either stays quiet for the pair
  await createTour(host, hostArt.id, { title: "Later " + tag, stops: [{ place: "Burlington, VT", from: future(60), to: future(61) }, { place: "Albany, NY", from: future(70), to: future(71) }] });
  assert.equal((await feedFor(player, `Host Act ${tag}`)).length, 0);
});

test("blocks: Block on an accepted connection hides both contact reveals", async () => {
  const a = await newUser("accblk");
  const h = await newUser("accblkh");
  const aContact = `acc-a-${rnd(8)}@example.test`;
  const hContact = `acc-h-${rnd(8)}@example.test`;
  const art = await createArtist(a, { contact_value: aContact });
  const ven = await createVenue(h, { contact_value: hContact });
  await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: NOTE });
  const id = (await h.get("/dashboard/hellos")).text.match(/hellos\/(\d+)\/accept/)[1];
  await h.post(`/dashboard/hellos/${id}/accept`, {});
  const live = await h.get("/dashboard/hellos");
  assert.ok(live.text.includes(aContact) && live.text.includes(hContact), "connected: both shown");
  assert.match(live.text, new RegExp(`/dashboard/hellos/${id}/block`), "Block is offered on the accepted connection");
  assert.ok((await a.get("/dashboard/hellos?tab=sent")).text.includes(hContact));
  assert.match((await a.get("/dashboard/hellos?tab=sent")).text, new RegExp(`/dashboard/hellos/${id}/block`), "and for the sender too");
  // the recipient blocks
  assert.equal((await h.post(`/dashboard/hellos/${id}/block`, {})).status, 303);
  for (const [who, tab] of [[h, ""], [a, "?tab=sent"]]) {
    const t = (await who.get("/dashboard/hellos" + tab)).text;
    assert.equal(t.includes(aContact) || t.includes(hContact), false, "no contact detail for either side after a block");
  }
  assert.match(stripTags((await a.get("/dashboard/hellos?tab=sent")).text), /no longer active/);
  // the sender can block an accepted connection too
  const a2 = await newUser("accblk2");
  const art2 = await createArtist(a2, { contact_value: `x-${rnd(6)}@example.test` });
  const ven2 = await createVenue(h, { contact_value: `y-${rnd(6)}@example.test` });
  await a2.post("/hello/new", { to: `v:${ven2.slug}`, from: `a:${art2.id}`, note: NOTE });
  const id2 = (await h.get("/dashboard/hellos")).text.match(/hellos\/(\d+)\/accept/)[1];
  await h.post(`/dashboard/hellos/${id2}/accept`, {});
  assert.equal((await a2.post(`/dashboard/hellos/${id2}/block`, {})).status, 303);
  assert.equal((await a2.get("/dashboard/hellos?tab=sent")).text.includes(ven2.form.contact_value), false);
  assert.equal((await h.get("/dashboard/hellos")).text.includes(art2.form.contact_value), false);
});

// ---------------------------------------------------------------- finding 7: reports
test("reports: a reported hello keeps a snapshot; the admin sees the note and can hide the sender profile", async () => {
  const s = await newUser("snapsender");
  const r = await newUser("snaprecv");
  const tag = rnd(6);
  const art = await createArtist(s, { name: "Snap Sender " + tag });
  const ven = await createVenue(r);
  const note = `Snapshot note ${tag}, please look at this one carefully.`;
  assert.equal((await s.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note })).status, 303);
  const hid = (await r.get("/dashboard/hellos")).text.match(/hellos\/(\d+)\/accept/)[1];
  assert.equal((await r.post("/report", { type: "hello", id: hid, reason: "harassment", details: "rude" })).status, 303);
  const admin = await adminUser();
  const q = await admin.get("/admin/reports?page=1");
  const mine = q.text.split('<article class="hello-row').slice(1).find((x) => x.includes(note));
  assert.ok(mine, "the note is on the admin page");
  assert.match(stripTags(mine), new RegExp(`Snap Sender ${tag}`), "sender profile shown");
  assert.match(mine, /Hide the sender/);
  // the sender deletes their profile: the evidence is still there
  const rid = mine.match(/\/admin\/reports\/(\d+)\/act/)[1];
  assert.equal((await s.post(`/dashboard/artists/${art.id}/delete`, { confirm: "1" })).status, 303);
  const after = (await admin.get("/admin/reports?page=1")).text;
  assert.ok(after.includes(note), "the snapshot survives profile deletion");
  assert.equal(sql(`SELECT COUNT(*) AS n FROM hellos WHERE id = ${hid}`)[0].n, 1, "and so does the hello");

  // hide sender on a live profile
  const s2 = await newUser("snapsender2");
  const art2 = await createArtist(s2, { name: "Snap Hide " + tag });
  await s2.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art2.id}`, note: note + " second" });
  const hid2 = (await r.get("/dashboard/hellos")).text.match(/hellos\/(\d+)\/accept/)[1];
  await r.post("/report", { type: "hello", id: hid2, reason: "spam" });
  const rid2 = sql(`SELECT id FROM reports WHERE target_type = 'hello' AND target_id = ${hid2}`)[0].id;
  assert.equal((await new Client().get(`/a/${art2.slug}`)).status, 200);
  assert.equal((await r.post(`/admin/reports/${rid2}/act`, { action: "hide_sender", note: "Looked at it." })).status, 404, "only moderators");
  assert.equal((await admin.post(`/admin/reports/${rid2}/act`, { action: "hide_sender", note: "Looked at it." })).status, 303);
  assert.equal((await new Client().get(`/a/${art2.slug}`)).status, 404, "the sender's profile is hidden");
  assert.equal(sql(`SELECT resolved_at IS NOT NULL AS done FROM reports WHERE id = ${rid2}`)[0].done, 1);
  assert.equal(sql(`SELECT can_invite FROM users WHERE email = '${s2.email}'`)[0].can_invite, 0, "a hidden sender stops inviting too");
  assert.equal(sql(`SELECT can_invite FROM users WHERE email = '${r.email}'`)[0].can_invite, 1, "the reporter is untouched");
  void rid;
});

test("reports: ten per person per day, and the admin list is paginated", async () => {
  const owner = await newUser("repcap");
  const art = await createArtist(owner);
  const rep = await newUser("repcapr");
  for (let i = 0; i < 10; i++) assert.equal((await rep.post("/report", { type: "artist", id: art.id, reason: "spam" })).status, 303, `report ${i + 1}`);
  const over = await rep.post("/report", { type: "artist", id: art.id, reason: "spam" });
  assert.equal(over.status, 429);
  assert.match(stripTags(over.text), /reports in a day/);
  // enough reports to need a second page
  for (let u = 0; u < 2; u++) {
    const more = await newUser("repmore");
    for (let i = 0; i < 9; i++) await more.post("/report", { type: "artist", id: art.id, reason: "other" });
  }
  const admin = await adminUser();
  const one = await admin.get("/admin/reports");
  assert.equal(one.text.split('<article class="hello-row').length - 1, 25, "25 per page");
  assert.match(one.text, /Page 1 of \d+/);
  assert.match(one.text, /rel="next"/);
  const two = await admin.get("/admin/reports?page=2");
  assert.equal(two.status, 200);
  assert.match(two.text, /Page 2 of/);
  assert.notEqual(one.text.match(/\/admin\/reports\/(\d+)\//)[1], two.text.match(/\/admin\/reports\/(\d+)\//)[1], "a different slice");
  assert.equal((await admin.get("/admin/reports?page=99999")).status, 200, "an out of range page is clamped");
  assert.equal((await admin.get("/admin/reports?page=-3")).status, 200);
});

// ---------------------------------------------------------------- finding 8: alert freshness
// Counted per artist: the demo database holds plenty of other tours near the same towns.
const alertCount = (venueId, artistId) => sql(`SELECT COUNT(*) AS n FROM tour_alerts WHERE venue_id = ${venueId}${artistId ? ` AND artist_id = ${artistId}` : ""}`)[0].n;

test("alerts: saving a venue recomputes its alerts (toggle, radius, genre filter, place, pause, hide)", async () => {
  const host = await newUser("recomp");
  const player = await newUser("recompp");
  const tag = rnd(5);
  const v = await createVenue(host, { name: `Recompute ${tag}`, place: "Montpelier, VT", alerts_on: "1", alert_radius: "50" });
  const art = await createArtist(player, { name: `Recompute Act ${tag}`, genres: ["Folk"] });
  await createTour(player, art.id, { stops: [{ place: "Burlington, VT", from: future(40), to: future(41) }, { place: "Albany, NY", from: future(60), to: future(61) }] });
  const here = async () => (await feedFor(host, `Recompute Act ${tag}`, v)).length;
  const save = (over) => host.post(`/dashboard/venues/${v.id}/edit`, { ...v.form, status: "active", ...over });
  assert.equal(await here(), 1, "starts with the alert");

  assert.equal((await save({ alerts_on: "" })).status, 303);
  assert.equal(alertCount(v.id, art.id), 0, "alerts off: the rows are deleted, not just hidden");
  assert.equal(await here(), 0);
  await save({ alerts_on: "1" });
  assert.equal(await here(), 1, "back on: it returns");

  await save({ alerts_on: "1", alert_radius: "25" });
  assert.equal(await here(), 0, "Burlington is about 36 miles away, outside 25");
  assert.equal(alertCount(v.id, art.id), 0);
  await save({ alerts_on: "1", alert_radius: "50" });
  assert.equal(await here(), 1);

  await save({ alerts_on: "1", alert_genres: ["Jazz"] });
  assert.equal(await here(), 0, "genre filter now excludes the artist");
  await save({ alerts_on: "1" });
  assert.equal(await here(), 1);

  await save({ alerts_on: "1", place: "Asheville, NC" });
  assert.equal(await here(), 0, "moved away from the route");
  assert.equal(alertCount(v.id, art.id), 0);
  await save({ alerts_on: "1", place: "Montpelier, VT" });
  assert.equal(await here(), 1);

  await save({ alerts_on: "1", alerts_paused: "1" });
  assert.equal(await here(), 0, "paused: gone from the feed");
  assert.equal(alertCount(v.id, art.id), 0, "and the unanswered rows are gone");
  await host.post(`/dashboard/venues/${v.id}/pause`, { paused: "0" });
  assert.equal(await here(), 1, "resume brings it back");
  await host.post(`/dashboard/venues/${v.id}/pause`, { paused: "1" });
  assert.equal(await here(), 0);
  assert.equal(alertCount(v.id, art.id), 0);
  await host.post(`/dashboard/venues/${v.id}/pause`, { paused: "0" });
  await host.post(`/dashboard/venues/${v.id}/hide`, { status: "hidden" });
  assert.equal(await here(), 0, "hidden venue");
  assert.equal(alertCount(v.id, art.id), 0);
});

test("alerts: the feed itself ignores venues with alerts off, paused or hidden, even if old rows linger", async () => {
  const host = await newUser("feedfilter");
  const player = await newUser("feedfilterp");
  const tag = rnd(5);
  const v = await createVenue(host, { name: `Filter ${tag}`, place: "Montpelier, VT", alerts_on: "1" });
  const art = await createArtist(player, { name: `Filter Act ${tag}` });
  await createTour(player, art.id, { stops: [{ place: "Burlington, VT", from: future(40) }, { place: "Albany, NY", from: future(60) }] });
  assert.equal((await feedFor(host, `Filter Act ${tag}`)).length, 1);
  // flip the flags behind the app's back, leaving the alert rows in place
  sql(`UPDATE venues SET alerts_paused = 1 WHERE id = ${v.id}`);
  assert.ok(alertCount(v.id, art.id) > 0);
  assert.equal((await feedFor(host, `Filter Act ${tag}`)).length, 0, "paused");
  sql(`UPDATE venues SET alerts_paused = 0, alerts_on = 0 WHERE id = ${v.id}`);
  assert.equal((await feedFor(host, `Filter Act ${tag}`)).length, 0, "alerts off");
  sql(`UPDATE venues SET alerts_on = 1 WHERE id = ${v.id}`);
  assert.equal((await feedFor(host, `Filter Act ${tag}`)).length, 1, "control: back on");
  sql(`UPDATE artists SET admin_hidden = 1 WHERE id = ${art.id}`);
  assert.equal((await feedFor(host, `Filter Act ${tag}`)).length, 0, "moderator-hidden artist");
});

test("alerts: a tour edit updates alert rows in place, so dismissed stays dismissed and emailed stays emailed", async () => {
  const hostA = await newUser("inplacea");
  const hostB = await newUser("inplaceb");
  const player = await newUser("inplacep");
  const tag = rnd(5);
  const va = await createVenue(hostA, { name: `InPlace A ${tag}`, place: "Montpelier, VT", alerts_on: "1" });
  const vb = await createVenue(hostB, { name: `InPlace B ${tag}`, place: "Montpelier, VT", alerts_on: "1" });
  const art = await createArtist(player, { name: `InPlace Act ${tag}` });
  const tour = await createTour(player, art.id, { title: "InPlace Run " + tag, stops: [{ place: "Burlington, VT", from: future(40), to: future(41) }, { place: "Albany, NY", from: future(60), to: future(61) }] });
  const rowFor = (vid) => sql(`SELECT id, dismissed_at, emailed_at, stop_id FROM tour_alerts WHERE venue_id = ${vid} AND tour_id = ${tour.id}`);
  assert.equal(rowFor(va.id).length, 1);

  // host A says Not this time; host B gets the digest
  const dismissId = (await hostA.get("/dashboard/alerts?limit=400")).text.split('<article class="alert-row').slice(1).find((x) => x.includes(`InPlace Act ${tag}`)).match(/alerts\/(\d+)\/dismiss/)[1];
  await hostA.post(`/dashboard/alerts/${dismissId}/dismiss`, {});
  await cron();
  assert.ok(await waitFor(() => rowFor(vb.id)[0].emailed_at), "B's alert was emailed");
  const beforeA = rowFor(va.id)[0];
  const beforeB = rowFor(vb.id)[0];
  assert.ok(beforeA.dismissed_at);
  const mailsBefore = digestMails(hostB.email);
  assert.equal(mailsBefore, 1);

  // the artist moves the Burlington dates and adds another stop near both venues
  const edit = await player.get(`/dashboard/tours/${tour.id}/edit`);
  const ids = [...edit.text.matchAll(/name="s(\d)_id" value="(\d+)"/g)].map((m) => m[2]);
  const upd = await player.post(`/dashboard/tours/${tour.id}/edit`, {
    title: "InPlace Run " + tag, notes: "n", draw: "10-25", ask_lineup: "solo", ask_set_length: "60", ask_pay: "tips", status: "live", nstops: "4",
    s0_id: ids[0], s0_place: "Burlington, VT", s0_from: future(45), s0_to: future(47),
    s1_id: ids[1], s1_place: "Albany, NY", s1_from: future(60), s1_to: future(61),
    s2_place: "Burlington, VT", s2_from: future(70), s2_to: future(71),
  });
  assert.equal(upd.status, 303);
  const afterA = rowFor(va.id);
  const afterB = rowFor(vb.id);
  assert.equal(afterA.length, 2, "A: the old row plus one new match");
  const oldA = afterA.find((r) => r.id === beforeA.id);
  assert.ok(oldA, "A: same row id as before (updated in place)");
  assert.ok(oldA.dismissed_at, "A: still dismissed");
  assert.equal(afterA.find((r) => r.id !== beforeA.id).dismissed_at, null, "A: the genuinely new stop is a new, undismissed alert");
  const oldB = afterB.find((r) => r.id === beforeB.id);
  assert.ok(oldB, "B: same row id");
  assert.equal(oldB.emailed_at, beforeB.emailed_at, "B: still marked emailed, not reset");
  assert.equal(afterB.find((r) => r.id !== beforeB.id).emailed_at, null, "B: only the new stop is unemailed");
  // A's feed: the dismissed stop does not come back, the new one shows
  const aCards = await feedFor(hostA, `InPlace Act ${tag}`, va);
  assert.equal(aCards.length, 1);
  const aText = stripTags(aCards[0]);
  assert.match(aText, /Near Burlington, VT/);
  assert.equal((aText.match(/Near Burlington/g) || []).length, 1, "only the new stop is listed");
  // the next digest mentions only the new stop for B (one more email, not a repeat of the old alert)
  await cron();
  assert.ok(await waitFor(() => digestMails(hostB.email) === 2), "one new digest for the new stop");
  const body = sql(`SELECT body FROM email_log WHERE kind = 'digest' AND to_email = '${hostB.email}' ORDER BY id DESC LIMIT 1`)[0].body;
  assert.equal((body.match(/near Burlington/g) || []).length, 1, "the digest lists just the one new alert");
  // moving a stop out of range removes only unanswered rows
  const edit2 = await player.get(`/dashboard/tours/${tour.id}/edit`);
  const ids2 = [...edit2.text.matchAll(/name="s(\d)_id" value="(\d+)"/g)].map((m) => m[2]);
  await player.post(`/dashboard/tours/${tour.id}/edit`, {
    title: "InPlace Run " + tag, notes: "n", draw: "10-25", ask_lineup: "solo", ask_set_length: "60", ask_pay: "tips", status: "live", nstops: "4",
    s0_id: ids2[0], s0_place: "Portland, OR", s0_from: future(45), s0_to: future(47),
    s1_id: ids2[1], s1_place: "Albany, NY", s1_from: future(60), s1_to: future(61),
    s2_id: ids2[2], s2_place: "Portland, OR", s2_from: future(70), s2_to: future(71),
  });
  assert.equal(rowFor(vb.id).length, 0, "B: no stops near it any more, so no alerts");
  assert.equal(rowFor(va.id).length, 1, "A: the dismissed row is kept (it records the answer), the unanswered one is gone");
});

// ---------------------------------------------------------------- finding 14: digest claim
test("digest: overlapping runs send each alert once", async () => {
  const host = await newUser("claim");
  const player = await newUser("claimp");
  const tag = rnd(5);
  await createVenue(host, { name: `Claim ${tag}`, place: "Montpelier, VT", alerts_on: "1" });
  const art = await createArtist(player, { name: `Claim Act ${tag}` });
  await createTour(player, art.id, { stops: [{ place: "Burlington, VT", from: future(40) }, { place: "Albany, NY", from: future(60) }] });
  await Promise.all(Array.from({ length: 6 }, () => cron()));
  assert.ok(await waitFor(() => digestMails(host.email) >= 1));
  await sleep(2500);
  assert.equal(digestMails(host.email), 1, "one email even though six runs overlapped");
  await cron();
  await sleep(1500);
  assert.equal(digestMails(host.email), 1, "and nothing more on a later run");
});

test("daily cron cleans expired login tokens, sessions and rate-limit rows, and keeps live ones", async () => {
  const uid = sql("SELECT id FROM users ORDER BY id LIMIT 1")[0].id;
  const tag = rnd(8);
  const old = "2020-01-01T00:00:00.000Z";
  const future1 = "2099-01-01T00:00:00.000Z";
  const nowSec = Math.floor(Date.now() / 1000);
  sql(`INSERT INTO login_tokens (token_hash, email, created_at, expires_at) VALUES ('old-${tag}', 'old@example.test', '${old}', '${old}'), ('live-${tag}', 'live@example.test', '${old}', '${future1}')`);
  sql(`INSERT INTO sessions (token_hash, user_id, csrf, created_at, expires_at) VALUES ('old-${tag}', ${uid}, 'c', '${old}', '${old}'), ('live-${tag}', ${uid}, 'c', '${old}', '${future1}')`);
  sql(`INSERT INTO rate_limits (key, window_start, count) VALUES ('old-${tag}', ${nowSec - 5 * 86400}, 3), ('live-${tag}', ${nowSec - 60}, 1)`);
  await cron();
  const gone = await waitFor(() => sql(`SELECT (SELECT COUNT(*) FROM login_tokens WHERE token_hash = 'old-${tag}') + (SELECT COUNT(*) FROM sessions WHERE token_hash = 'old-${tag}') + (SELECT COUNT(*) FROM rate_limits WHERE key = 'old-${tag}') AS n`)[0].n === 0);
  assert.ok(gone, "expired rows are deleted");
  assert.equal(sql(`SELECT (SELECT COUNT(*) FROM login_tokens WHERE token_hash = 'live-${tag}') + (SELECT COUNT(*) FROM sessions WHERE token_hash = 'live-${tag}') + (SELECT COUNT(*) FROM rate_limits WHERE key = 'live-${tag}') AS n`)[0].n, 3, "unexpired rows stay");
});

// ---------------------------------------------------------------- findings 2, 15: dates
const T = (c, art, stops, extra = {}) =>
  c.post("/dashboard/tours/new", { artist: art.id, title: "Date Test " + rnd(4), notes: "", draw: "10-25", ask_lineup: "solo", ask_set_length: "60", ask_pay: "tips", ...stopFields(stops), ...extra });
const okStop = { place: "Albany, NY", from: future(20), to: future(21) };

test("tour dates: impossible dates, far-future dates, backwards windows and long windows are refused", async () => {
  const c = await newUser("dates");
  const art = await createArtist(c);
  const before = sql(`SELECT COUNT(*) AS n FROM tours WHERE artist_id = ${art.id}`)[0].n;
  const bad = async (label, stop, re) => {
    const r = await T(c, art, [{ place: "Burlington, VT", ...stop }, okStop]);
    assert.equal(r.status, 422, label);
    assert.match(stripTags(r.text), re, label);
  };
  await bad("month 13", { from: "2026-13-45", to: "2026-13-46" }, /start date does not look right/);
  await bad("day 45", { from: future(10).slice(0, 8) + "45", to: future(10).slice(0, 8) + "46" }, /does not look right/);
  await bad("Feb 30", { from: "2027-02-30", to: "2027-02-30" }, /does not look right/);
  await bad("bad end", { from: future(10), to: "9999-99-99" }, /end date does not look right/);
  await bad("year 9999", { from: "9999-12-30", to: "9999-12-31" }, /18 months ahead/);
  await bad("end far ahead", { from: future(10), to: "9999-12-31" }, /18 months ahead|at most/);
  await bad("19 months ahead", { from: addMonths(today(), 19), to: addMonths(today(), 19) }, /18 months ahead/);
  await bad("end before start", { from: future(20), to: future(15) }, /before the start date/);
  await bad("15 day window", { from: future(20), to: future(35) }, /at most 14 days/);
  await bad("30 day window", { from: future(20), to: future(50) }, /at most 14 days/);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM tours WHERE artist_id = ${art.id}`)[0].n, before, "nothing was saved by any of them");
  // the limits themselves are fine
  assert.equal((await T(c, art, [{ place: "Burlington, VT", from: future(20), to: future(34) }, okStop])).status, 303, "14 days is the longest allowed");
  assert.equal((await T(c, art, [{ place: "Burlington, VT", from: addMonths(today(), 17), to: addMonths(today(), 17) }, okStop])).status, 303, "17 months ahead is fine");
  assert.equal((await T(c, art, [{ place: "Burlington, VT", from: today(), to: today() }, okStop])).status, 303, "today is fine");
  assert.equal((await T(c, art, [{ place: "Burlington, VT", from: day(-1), to: day(2) }, okStop])).status, 422, "yesterday is not");
});

test("tour dates: a stop that has already happened is read-only in the editor and cannot be changed or dropped", async () => {
  const c = await newUser("pastro");
  const art = await createArtist(c);
  const tour = await createTour(c, art.id, { stops: [{ place: "Burlington, VT", from: future(20), to: future(21) }, { place: "Albany, NY", from: future(30), to: future(31) }, { place: "Hudson, NY", from: future(40), to: future(41) }] });
  const stopId = sql(`SELECT s.id FROM tour_stops s JOIN places p ON p.id = s.place_id WHERE s.tour_id = ${tour.id} AND p.name = 'Burlington'`)[0].id;
  sql(`UPDATE tour_stops SET date_from = '2026-10-01', date_to = '2026-10-02' WHERE id = ${stopId}`);
  const page = await c.get(`/dashboard/tours/${tour.id}/edit`);
  assert.equal(page.status, 200);
  assert.match(stripTags(page.text), /This stop has passed, so it stays as it was/);
  assert.match(page.text, new RegExp(`name="s\\d_id" value="${stopId}"`));
  const rows = [...page.text.matchAll(/name="s(\d)_id" value="(\d+)"/g)].map((m) => ({ i: m[1], id: m[2] }));
  const past = rows.find((r) => r.id === String(stopId));
  assert.equal(new RegExp(`name="s${past.i}_from"`).test(page.text), false, "no editable date field for the past stop");
  // forge a change to the past stop
  const f = { title: "Past RO", notes: "", draw: "10-25", ask_lineup: "solo", ask_set_length: "60", ask_pay: "tips", status: "live", nstops: String(rows.length + 1) };
  for (const r of rows) {
    f[`s${r.i}_id`] = r.id;
    if (r.id === String(stopId)) Object.assign(f, { [`s${r.i}_place`]: "Portland, OR", [`s${r.i}_from`]: "2026-10-05", [`s${r.i}_to`]: "2026-10-06" });
  }
  const other = rows.filter((r) => r.id !== String(stopId));
  Object.assign(f, { [`s${other[0].i}_place`]: "Albany, NY", [`s${other[0].i}_from`]: future(30), [`s${other[0].i}_to`]: future(31), [`s${other[1].i}_place`]: "Hudson, NY", [`s${other[1].i}_from`]: future(40), [`s${other[1].i}_to`]: future(41) });
  assert.equal((await c.post(`/dashboard/tours/${tour.id}/edit`, f)).status, 303);
  const after = sql(`SELECT date_from, date_to, place_id FROM tour_stops WHERE id = ${stopId}`)[0];
  assert.equal(after.date_from, "2026-10-01");
  assert.equal(after.date_to, "2026-10-02");
  // leaving the past stop out of the form does not delete it either
  const g = { ...f, nstops: "2" };
  for (const k of Object.keys(g)) if (/^s\d_/.test(k)) delete g[k];
  Object.assign(g, { s0_id: other[0].id, s0_place: "Albany, NY", s0_from: future(30), s0_to: future(31), s1_id: other[1].id, s1_place: "Hudson, NY", s1_from: future(40), s1_to: future(41) });
  assert.equal((await c.post(`/dashboard/tours/${tour.id}/edit`, g)).status, 303);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM tour_stops WHERE id = ${stopId}`)[0].n, 1, "the past stop is still there");
});

test("dates: formatting helpers never throw and never print undefined", () => {
  for (const bad of [undefined, null, "", "2026-13-45", "9999-99-99", "garbage", "2026-02-30", 12345, {}]) {
    assert.doesNotThrow(() => weekStart(bad));
    assert.ok(isDate(weekStart(bad)), "weekStart always returns a real date");
    for (const out of [fmtRange(bad, bad), fmtRange("2026-11-14", bad), fmtRange(bad, "2026-11-14"), fmtDay(bad), fmtMonthYear(bad)]) {
      assert.equal(String(out).includes("undefined"), false, JSON.stringify(bad));
      assert.equal(String(out).includes("NaN"), false, JSON.stringify(bad));
    }
  }
  assert.equal(fmtRange("2026-11-14", "2026-11-16"), "Nov 14-16");
  assert.equal(fmtRange("2026-11-14", undefined), "Nov 14");
  assert.equal(weekStart("2026-11-01"), "2026-10-26");
});

test("dates: bad dates already in the data do not break the alerts page, tour page or passing-through", async () => {
  const host = await newUser("baddate");
  const player = await newUser("baddatep");
  const tag = rnd(5);
  await createVenue(host, { name: `Bad Date Venue ${tag}`, place: "Montpelier, VT", alerts_on: "1" });
  const art = await createArtist(player, { name: `Bad Date Act ${tag}` });
  const tour = await createTour(player, art.id, { title: "Bad Date Tour " + tag, stops: [{ place: "Burlington, VT", from: future(40), to: future(41) }, { place: "Albany, NY", from: future(60), to: future(61) }] });
  sql(`UPDATE tour_stops SET date_from = '2026-13-45' WHERE tour_id = ${tour.id} AND id = (SELECT MIN(id) FROM tour_stops WHERE tour_id = ${tour.id})`);
  for (const [who, path] of [[host, "/dashboard/alerts?limit=400"], [player, `/t/${tour.id}`], [new Client(), `/t/${tour.id}`], [new Client(), "/passing-through?radius=250"], [new Client(), "/"], [player, "/dashboard"]]) {
    const r = await who.get(path);
    assert.equal(r.status, 200, path);
    assert.equal(/undefined|NaN/.test(stripTags(r.text)), false, `no undefined or NaN on ${path}`);
  }
});

// ---------------------------------------------------------------- finding 10: body size
test("body size: a missing Content-Length (chunked) is refused, and bytes are counted as they stream", async () => {
  const streamOf = (n, size = 65536) => {
    let sent = 0;
    return new ReadableStream({
      pull(ctl) {
        const left = Math.min(size, n - sent);
        if (left <= 0) return ctl.close();
        ctl.enqueue(new Uint8Array(left));
        sent += left;
      },
    });
  };
  const post = (body, headers = {}) => new Request("http://x.test/", { method: "POST", body, headers, duplex: "half" });
  await assert.rejects(readBodyLimited(post(streamOf(100)), 1000), (e) => e instanceof BodyError && e.status === 411, "no Content-Length");
  await assert.rejects(readBodyLimited(post("a", { "Content-Length": "9999999" }), 1000), (e) => e.status === 413, "declared too big");
  await assert.rejects(readBodyLimited(post("a", { "Content-Length": "abc" }), 1000), (e) => e.status === 400, "not a number");
  // the header lies: says 10 bytes, sends 5 MB
  const liar = post(streamOf(5_000_000), { "Content-Length": "10" });
  await assert.rejects(readBodyLimited(liar, 1_500_000), (e) => e.status === 413, "stream is cut off at the limit");
  const fine = await readBodyLimited(post("hello", { "Content-Length": "5" }), 1000);
  assert.equal(Buffer.from(fine).toString(), "hello");
});

test("body size: a chunked upload and an oversized upload are refused by the server", async () => {
  const c = await newUser("chunked");
  const cookie = c.cookieHeader();
  const csrf = await c.csrf();
  const boundary = "----pvtest";
  const chunked = (path, totalBytes) =>
    new Promise((resolve) => {
      const u = new URL(BASE);
      const req = http.request({ host: u.hostname, port: u.port, path, method: "POST", headers: { "Transfer-Encoding": "chunked", "Content-Type": `multipart/form-data; boundary=${boundary}`, Origin: BASE, Cookie: cookie, "CF-Connecting-IP": "10.7.7.7" } }, (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode }));
      });
      req.on("error", (e) => resolve({ error: e.code }));
      req.write(`--${boundary}\r\nContent-Disposition: form-data; name="_csrf"\r\n\r\n${csrf}\r\n--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`);
      let sent = 0;
      const chunk = Buffer.alloc(65536, 7);
      const pump = () => {
        while (sent < totalBytes) {
          sent += chunk.length;
          if (!req.write(chunk)) return req.once("drain", pump);
        }
        req.end(`\r\n--${boundary}--\r\n`);
      };
      pump();
    });
  const r = await chunked("/dashboard/artists/new", 3_000_000);
  assert.ok(r.status === 411 || r.status === 413, "chunked upload refused, got " + JSON.stringify(r));
  // declared and honest, but too big: 413, and the server is fine afterwards
  const big = await c.postMultipart("/dashboard/artists/new", { ...artistForm(), photo: file(Buffer.alloc(2_500_000, 1), "big.png", "image/png") });
  assert.equal(big.status, 413);
  assert.equal((await c.get("/dashboard")).status, 200);
  // a normal form still works
  assert.equal((await c.post("/dashboard/artists/new", artistForm())).status, 303);
  // plain forms have a much smaller limit than photo forms
  const huge = await c.post("/dashboard/artists/new", { ...artistForm(), bio: "x".repeat(200_000) });
  assert.equal(huge.status, 413);
});

// ---------------------------------------------------------------- finding 11: bad URLs
test("bad percent-encoding is a 404, never a 500, and nothing in the fuzz set is a 500", async () => {
  const anon = new Client();
  const bad = ["/a/%E0%A4%A", "/v/%", "/t/%zz", "/photo/%E0%A4%A", "/a/%C0%AF", "/v/%ff%fe", "/a/%E0%A4%A/", "/dashboard/artists/%E0%A4%A/edit"];
  for (const p of bad) {
    const r = await anon.get(p);
    assert.ok([404, 303].includes(r.status), `${p} -> ${r.status}`);
  }
  assert.equal((await anon.get("/a/%E0%A4%A")).status, 404);
  assert.equal((await anon.get("/v/%E0%A4%A")).status, 404);
  const signed = await newUser("fuzz");
  const fuzz = [
    ...bad, "/a/%00", "/a/..%2f..%2fetc%2fpasswd", "/a/" + "x".repeat(5000), "/v/%F0%9F%8E%B8", "/t/99999999999999999999", "/t/-1", "/t/1e3", "/t/0x10", "/photo/", "/photo/" + "f".repeat(32),
    "//a//b", "/a/a/b/c", "/venues?near=%E0%A4%A&radius=%", "/venues?genre=%00&genre=" + "x".repeat(300), "/artists?page=-5&radius=NaN", "/artists?page=99999999999999999999",
    "/passing-through?from=%E0%A4%A&to=%", "/passing-through?from=9999-99-99&to=0000-00-00", "/api/places?q=%E0%A4%A", "/api/places?q=" + "%".repeat(40), "/api/places?q='%20OR%201=1--",
    "/hello/new?to=a:%E0%A4%A", "/hello/new?to=v:", "/report?type=hello&id=%", "/report?type=%E0%A4%A&id=1", "/auth/verify?token=%E0%A4%A", "/dashboard?profile=%E0%A4%A",
    "/dashboard/alerts?venue=%&limit=%", "/dashboard/alerts?limit=-1", "/dashboard/hellos?tab=%E0%A4%A", "/dashboard/tours/new?artist=%E0%A4%A", "/admin/reports?page=%E0%A4%A", "/dashboard/artists/0/edit", "/dashboard/tours/NaN/edit",
  ];
  for (const who of [anon, signed]) {
    for (const p of fuzz) {
      const r = await who.get(p);
      assert.ok(r.status < 500, `${p} -> ${r.status}`);
    }
  }
  for (const p of ["/dashboard/artists/%E0%A4%A/delete", "/signin", "/hello/new", "/report", "/dashboard/alerts/%/dismiss"]) {
    const r = await signed.post(p, { _hp: "%E0%A4%A" });
    assert.ok(r.status < 500, `POST ${p} -> ${r.status}`);
  }
});

test("router: an unexpected error becomes a friendly 500 page, logged, never a stack trace", async () => {
  const errors = [];
  const orig = console.error;
  console.error = (...a) => errors.push(a.join(" "));
  try {
    // an environment with no database: any page that needs data throws inside its handler
    const res = await worker.fetch(new Request("http://x.test/venues"), { SITE_URL: "http://x.test", DEMO_MODE: "true" }, { waitUntil() {} });
    assert.equal(res.status, 500);
    const text = await res.text();
    assert.match(text, /Something broke on our side/);
    assert.equal(/at \w+.*\.js|TypeError|Cannot read/.test(text), false, "no stack trace or error text on the page");
    assert.match(res.headers.get("content-security-policy") || "", /default-src 'self'/, "still a proper page with headers");
    assert.ok(errors.some((e) => e.includes("pocket-venues error")), "the error was logged");
    const nf = await worker.fetch(new Request("http://x.test/a/%E0%A4%A"), { SITE_URL: "http://x.test", DEMO_MODE: "true" }, { waitUntil() {} });
    assert.equal(nf.status, 404, "bad percent-encoding is a 404 even with no database behind it");
  } finally {
    console.error = orig;
  }
});

// ---------------------------------------------------------------- finding 16
test("sign-in confirm page names the account being signed in", async () => {
  const c = new Client();
  const email = `victim-${rnd(8)}@example.test`;
  const r = await c.requestLink(email);
  const page = await c.get(r.link);
  assert.equal(page.status, 200);
  const text = stripTags(page.text);
  assert.match(text, new RegExp(`signing in as ${email.replace(/[.+]/g, "\\$&")}`));
  assert.match(text, /If that is not your address, close this page/);
  assert.match(page.text, /Sign me in/);
});

// ---------------------------------------------------------------- design items
test("D1: the alerts page shows one card per tour, with its stops inside, one Interested, 20 cards at a time", async () => {
  const host = await newUser("d1host");
  const player = await newUser("d1play");
  const tag = rnd(5);
  const v = await createVenue(host, { name: `D1 Venue ${tag}`, place: "Montpelier, VT", alerts_on: "1" });
  const art = await createArtist(player, { name: `D1 Act ${tag}` });
  const tour = await createTour(player, art.id, { title: "D1 Run " + tag, stops: [
    { place: "Burlington, VT", from: future(40), to: future(41) }, { place: "Barre, VT", from: future(43), to: future(44) },
    { place: "Stowe, VT", from: future(46), to: future(47) }, { place: "Waterbury, VT", from: future(48), to: future(49) }, { place: "Albany, NY", from: future(90), to: future(91) },
  ] });
  const mine = await feedFor(host, `D1 Act ${tag}`, v);
  assert.equal(mine.length, 1, "one card, not one per stop");
  const text = stripTags(mine[0]);
  for (const town of ["Burlington, VT", "Barre, VT", "Stowe, VT", "Waterbury, VT"]) assert.ok(text.includes(`Near ${town}`), town);
  assert.equal((mine[0].match(/class="btn btn-primary btn-pine"/g) || []).length, 1, "Interested once per tour");
  assert.equal((mine[0].match(/\/dismiss"/g) || []).length, 1);
  assert.match(mine[0], new RegExp(`alert=\\d+`));
  // Interested prefills the earliest stop window
  const href = mine[0].match(/href="(\/hello\/new\?[^"]+)"/)[1].replace(/&amp;/g, "&");
  const composer = await host.get(href);
  assert.match(composer.text, new RegExp(`value="${future(40)}"`));
  // one Not this time removes the whole card
  const did = mine[0].match(/alerts\/(\d+)\/dismiss/)[1];
  await host.post(`/dashboard/alerts/${did}/dismiss`, { venue: v.id });
  assert.equal((await feedFor(host, `D1 Act ${tag}`, v)).length, 0);
  void tour;

  // 21 tours: only 20 cards at first, and a Show more link
  const host2 = await newUser("d1many");
  await createVenue(host2, { name: `D1 Many ${tag}`, place: "Montpelier, VT", alerts_on: "1" });
  const art2 = await createArtist(player, { name: `D1 Many Act ${tag}` });
  for (let i = 0; i < 21; i++) await createTour(player, art2.id, { title: `D1 Many ${i} ${tag}`, stops: [{ place: "Burlington, VT", from: future(100 + i), to: future(100 + i) }, { place: "Albany, NY", from: future(200 + i), to: future(200 + i) }] });
  const page = (await host2.get("/dashboard/alerts")).text;
  assert.equal(page.split('<article class="alert-row').length - 1, 20, "capped at 20 cards");
  const total = Number(stripTags(page).match(/Showing 20 of (\d+)/)[1]);
  assert.ok(total >= 21, "a Show more link when there are more than 20: " + total);
  const more = page.match(/href="(\/dashboard\/alerts\?[^"]*limit=40[^"]*)"/)[1].replace(/&amp;/g, "&");
  assert.equal((await host2.get(more)).text.split('<article class="alert-row').length - 1, Math.min(40, total));
});

test("D2: home 'Passing through soon' shows distinct artists, with the extra stops counted", async () => {
  const home = (await new Client().get("/")).text;
  const band = home.split('id="pt-h"')[1].split("</section>")[0];
  const names = [...band.matchAll(/<h3 class="card-title"><a class="card-link" href="\/t\/\d+">([^<]+)<\/a>/g)].map((m) => m[1]);
  assert.ok(names.length >= 2 && names.length <= 3, "two or three cards: " + names);
  assert.equal(new Set(names).size, names.length, "no artist twice: " + names);
  assert.match(stripTags(band), /and \d+ more stops?/, "the artist's other stops are summarised");
});

test("D3: placeholder initials are drawn inside the SVG in viewBox units so they scale with any size", () => {
  const svg = artistArt("Juniper Hollow").toString();
  assert.match(svg, /<text class="art-initials" x="50" y="50" text-anchor="middle"[^>]*>JH<\/text>/);
  assert.equal(/<span class="art-initials"/.test(svg), false, "no HTML span whose size depends on the container");
  assert.match(svg, /viewBox="0 0 100 100"/);
});

test("the prototype banner shows on every page while DEMO_MODE is on", async () => {
  for (const p of ["/", "/venues", "/signin", "/about", "/nope"]) {
    const t = (await new Client().get(p)).text;
    assert.match(t, /class="proto-banner"[^>]*><p>Prototype\. Everything here is made up\. Please don't enter real details\.<\/p>/, p);
  }
  assert.match((await (await newUser("banner")).get("/dashboard")).text, /Everything here is made up/);
});

test("robots: the preview wall is off locally; robots.txt lists the private areas", async () => {
  const r = await fetch(`${BASE}/robots.txt`);
  assert.equal(r.headers.get("x-robots-tag"), null, "no blanket noindex without PREVIEW_KEY");
  const t = await r.text();
  for (const d of ["/dashboard", "/admin", "/api", "/hello", "/auth"]) assert.ok(t.includes(`Disallow: ${d}`), d);
});
