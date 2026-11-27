// Saved artists and spaces with hearts (plan 6.14): the heart, POST /save, the private /saved page and its Me menu link.
// Contract under test: POST /save with _csrf, optional return, and exactly one of save=<type>:<id> or remove=<type>:<id>.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { Client, newUser, createArtist, createVenue, stripTags, sql, rnd, BASE } from "./helpers.mjs";

const uid = (email) => sql(`SELECT id FROM users WHERE email = '${email}'`)[0].id;
const rows = (userId) => sql(`SELECT target_type, target_id FROM saves WHERE user_id = ${userId} ORDER BY rowid`);
const count = (userId, type, id) => sql(`SELECT COUNT(*) AS n FROM saves WHERE user_id = ${userId} AND target_type = '${type}' AND target_id = ${id}`)[0].n;
const hearts = (text) => [...text.matchAll(/<button class="heart-btn"[^>]*>/g)].map((m) => m[0]);
const heartFor = (text, key) => hearts(text).filter((h) => h.includes(`data-heart="${key}"`));
const DASH = /[–—‒―]/;

async function setup() {
  const owner = await newUser("savedowner");
  const art = await createArtist(owner);
  const ven = await createVenue(owner);
  const member = await newUser("saver");
  return { owner, art, ven, member, ownerId: uid(owner.email), memberId: uid(member.email) };
}

test("signed out: no heart anywhere, /saved sends you to sign in, POST /save is refused, GET /save is not allowed", async () => {
  const { art, ven } = await setup();
  const anon = new Client();
  for (const u of [`/a/${art.slug}`, `/v/${ven.slug}`, "/artists?radius=250", "/venues?radius=250", "/"]) {
    const r = await anon.get(u);
    assert.equal(r.status, 200, u);
    assert.doesNotMatch(r.text, /heart-btn|save-form|class="heart/, `no heart for a visitor on ${u}`);
  }
  const s = await anon.get("/saved");
  assert.equal(s.status, 303);
  assert.equal(s.location, "/signin?next=%2Fsaved");
  const s2 = await anon.get("/saved?tab=spaces");
  assert.equal(s2.location, "/signin?next=%2Fsaved%3Ftab%3Dspaces");
  const post = await anon.post("/save", { save: `artist:${art.id}`, _csrf: "x" });
  assert.equal(post.status, 401);
  assert.equal((await anon.get("/save")).status, 405);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM saves WHERE target_type = 'artist' AND target_id = ${art.id}`)[0].n, 0);
});

test("signed in: a heart on artist and venue profiles, on the phone bar, and on browse cards; none on your own profile", async () => {
  const { owner, art, ven, member } = await setup();
  const ar = await member.get(`/a/${art.slug}`);
  const hs = heartFor(ar.text, `artist:${art.id}`);
  assert.equal(hs.length, 2, "one in the hero, one in the sticky bar");
  for (const h of hs) {
    assert.match(h, /type="submit" form="save-form" name="save" value="artist:\d+"/);
    assert.match(h, /aria-pressed="false"/);
    assert.match(h, new RegExp(`aria-label="Save ${art.name}"`));
  }
  const bar = ar.text.match(/<div class="sticky-bar">[\s\S]*?<\/div><\/div><\/div>/)[0];
  assert.match(bar, /class="heart-btn"/);
  assert.ok(bar.indexOf("heart-btn") < bar.indexOf("Say hello"), "heart sits next to Say hello");
  const form = ar.text.match(/<form id="save-form" method="post" action="\/save">[\s\S]*?<\/form>/)[0];
  assert.match(form, /name="_csrf" value="[^"]+"/);
  assert.match(form, new RegExp(`name="return" value="/a/${art.slug}"`));
  const vr = await member.get(`/v/${ven.slug}`);
  assert.equal(heartFor(vr.text, `venue:${ven.id}`).length, 2);
  // the owner sees none on their own profile
  assert.equal(hearts((await owner.get(`/a/${art.slug}`)).text).length, 0);
  assert.equal(hearts((await owner.get(`/v/${ven.slug}`)).text).length, 0);
  // browse cards carry a heart for each profile that is not yours
  const b = await member.get("/artists?radius=250");
  assert.ok(hearts(b.text).length >= 10, "hearts on artist cards");
  assert.ok(hearts(b.text).every((h) => /name="save" value="artist:\d+"/.test(h)));
  const bv = await member.get("/venues?radius=250");
  assert.ok(hearts(bv.text).every((h) => /name="save" value="venue:\d+"/.test(h)) && hearts(bv.text).length >= 10);
  // a heart is never a nested form: the browse filter form stays the only form around the cards
  assert.doesNotMatch(b.text, /<form[^>]*class="heart/);
  // phone sizing and no inline styles or scripts (CSP)
  assert.doesNotMatch(ar.text, /<[a-z]+[^>]*\sstyle=/i);
});

test("save, save again, remove, remove again: one row, always the session's own member", async () => {
  const { art, ven, member, memberId } = await setup();
  const r1 = await member.post("/save", { save: `artist:${art.id}`, return: `/a/${art.slug}` });
  assert.equal(r1.status, 303);
  assert.equal(r1.location, `/a/${art.slug}`);
  assert.equal((await member.post("/save", { save: `artist:${art.id}`, return: `/a/${art.slug}` })).status, 303);
  assert.equal(count(memberId, "artist", art.id), 1, "saving twice is one row");
  const pressed = await member.get(`/a/${art.slug}`);
  assert.equal(heartFor(pressed.text, `artist:${art.id}`).length, 2);
  for (const h of heartFor(pressed.text, `artist:${art.id}`)) {
    assert.match(h, /aria-pressed="true"/);
    assert.match(h, new RegExp(`aria-label="Remove ${art.name} from saved"`));
    assert.match(h, /name="remove"/);
  }
  const json = await member.post("/save", { save: `venue:${ven.id}` }, { headers: { Accept: "application/json" } });
  assert.equal(json.status, 200);
  assert.deepEqual(JSON.parse(json.text), { saved: true });
  assert.deepEqual(rows(memberId).map((x) => `${x.target_type}:${x.target_id}`), [`artist:${art.id}`, `venue:${ven.id}`]);
  const noReturn = await member.post("/save", { remove: `artist:${art.id}` });
  assert.equal(noReturn.location, "/saved");
  assert.equal(count(memberId, "artist", art.id), 0);
  assert.equal((await member.post("/save", { remove: `artist:${art.id}` })).status, 303, "removing twice is fine");
  const j2 = await member.post("/save", { remove: `venue:${ven.id}` }, { headers: { Accept: "application/json" } });
  assert.deepEqual(JSON.parse(j2.text), { saved: false });
  assert.equal(rows(memberId).length, 0);
  // you cannot save your own profile
  const mine = await createArtist(member);
  const own = await member.post("/save", { save: `artist:${mine.id}` });
  assert.equal(own.status, 400);
  assert.equal(count(memberId, "artist", mine.id), 0);
});

test("the return path is only used when it is a plain local path", async () => {
  const { art, member } = await setup();
  const go = async (ret) => (await member.post("/save", { save: `artist:${art.id}`, return: ret })).location;
  assert.equal(await go("/artists?near=Burlington%2C+VT"), "/artists?near=Burlington%2C+VT");
  for (const bad of ["//evil.test/x", "https://evil.test/", "javascript:alert(1)", "/\\evil.test", "evil.test", "", "/a\nb", "/" + "x".repeat(400)]) assert.equal(await go(bad), "/saved", JSON.stringify(bad.slice(0, 30)));
});

test("refused: wrong or missing Origin, wrong or missing CSRF token, malformed values, chunked and oversized bodies", async () => {
  const { art, member, memberId } = await setup();
  const key = `artist:${art.id}`;
  assert.equal((await member.post("/save", { save: key }, { origin: "https://evil.test" })).status, 403);
  assert.equal((await member.post("/save", { save: key }, { origin: null })).status, 403);
  assert.equal((await member.post("/save", { save: key }, { origin: BASE + ".evil.test" })).status, 403);
  assert.equal((await member.post("/save", { save: key }, { csrf: false })).status, 403);
  assert.equal((await member.post("/save", { save: key, _csrf: "nope" })).status, 403);
  assert.equal(count(memberId, "artist", art.id), 0, "nothing was saved by any refused request");
  assert.equal((await member.post("/save", {})).status, 400, "neither save nor remove");
  assert.equal((await member.post("/save", { save: key, remove: key })).status, 400, "both");
  for (const bad of ["user:1", "artist:abc", "artist:0", "artist:-1", "artist:1e3", "artist:1:2", "artists:1", "ARTIST:1", "artist:9999999999999999", `artist:${art.id} `]) {
    assert.equal((await member.post("/save", { save: bad })).status, 404, `save=${bad}`);
  }
  assert.equal((await member.post("/save", { save: "artist:999999999" })).status, 404, "no such profile");
  const big = await member.post("/save", { save: key, pad: "x".repeat(70_000) });
  assert.equal(big.status, 413);
  assert.equal(count(memberId, "artist", art.id), 0);
  // multipart gets the same 64 KB limit: no photo ever posts to /save
  const bigMulti = await member.postMultipart("/save", { save: key, pad: "x".repeat(70_000) });
  assert.equal(bigMulti.status, 413);
  assert.equal(count(memberId, "artist", art.id), 0);
  // a chunked body (no Content-Length) is refused
  const csrf = await member.csrf();
  const chunked = await new Promise((resolve) => {
    const u = new URL(BASE);
    const req = http.request({ host: u.hostname, port: u.port, path: "/save", method: "POST", headers: { "Transfer-Encoding": "chunked", "Content-Type": "application/x-www-form-urlencoded", Origin: BASE, Cookie: member.cookieHeader(), "CF-Connecting-IP": "10.7.7.8" } }, (res) => {
      res.resume();
      res.on("end", () => resolve({ status: res.statusCode }));
    });
    req.on("error", (e) => resolve({ error: e.code }));
    req.write(`_csrf=${encodeURIComponent(csrf)}&save=${encodeURIComponent(key)}`);
    req.end();
  });
  assert.ok(chunked.status === 411 || chunked.status === 413, "chunked refused, got " + JSON.stringify(chunked));
  assert.equal(count(memberId, "artist", art.id), 0);
});

test("one member cannot touch another member's saves, even by sending a user id", async () => {
  const { art, ven, member, memberId } = await setup();
  const other = await newUser("saver2");
  const otherId = uid(other.email);
  await member.post("/save", { save: `artist:${art.id}` });
  await member.post("/save", { save: `venue:${ven.id}` });
  await other.post("/save", { remove: `artist:${art.id}`, user_id: memberId, userId: memberId });
  assert.equal(count(memberId, "artist", art.id), 1, "removing as someone else does nothing to theirs");
  await other.post("/save", { save: `artist:${art.id}`, user_id: memberId });
  assert.equal(count(otherId, "artist", art.id), 1);
  assert.equal(count(memberId, "artist", art.id), 1);
  assert.equal(rows(otherId).length, 1);
  const theirPage = await other.get("/saved?tab=spaces");
  assert.doesNotMatch(theirPage.text, new RegExp(ven.name), "their list does not show mine");
  assert.match((await member.get("/saved?tab=spaces")).text, new RegExp(ven.name));
});

test("/saved: two tabs with counts, newest first, hearts pressed, Me menu link current", async () => {
  const { owner, art, ven, member } = await setup();
  const art2 = await createArtist(owner);
  const ven2 = await createVenue(owner);
  for (const k of [`artist:${art.id}`, `artist:${art2.id}`, `venue:${ven.id}`, `venue:${ven2.id}`]) assert.equal((await member.post("/save", { save: k })).status, 303);
  sql(`UPDATE saves SET created_at = '2026-01-01T00:00:00.000Z' WHERE target_type = 'artist' AND target_id = ${art.id} AND user_id = ${uid(member.email)}`);
  const a = await member.get("/saved");
  assert.equal(a.status, 200);
  assert.match(a.text, /<nav class="tabs" aria-label="Saved">/);
  const tabLinks = [...a.text.matchAll(/<a class="tab" href="([^"]+)"([^>]*)>(\w+) <span class="tab-num">(\d+)<\/span>/g)].map((m) => [m[1], /aria-current="page"/.test(m[2]), m[3], m[4]]);
  assert.deepEqual(tabLinks, [["/saved", true, "Artists", "2"], ["/saved?tab=spaces", false, "Spaces", "2"]]);
  const order = [...a.text.matchAll(/<a class="card-link" href="\/a\/([a-z0-9-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, [art2.slug, art.slug], "newest saved first");
  assert.match(a.text, /card card-artist/);
  assert.equal(hearts(a.text).length, 2);
  assert.ok(hearts(a.text).every((h) => /aria-pressed="true"/.test(h)));
  assert.match(a.text, new RegExp(`name="return" value="/saved"`));
  const s = await member.get("/saved?tab=spaces");
  assert.deepEqual([...s.text.matchAll(/<a class="card-link" href="\/v\/([a-z0-9-]+)"/g)].map((m) => m[1]), [ven2.slug, ven.slug]);
  assert.match(s.text, /card card-venue/);
  assert.equal([...s.text.matchAll(/<a class="tab" href="[^"]*" aria-current="page">(\w+)/g)].map((m) => m[1]).join(), "Spaces");
  assert.equal((await member.get("/saved?tab=junk")).text.includes("card-artist"), true, "an unknown tab shows artists");
  // the Me menu, on the bar and in the header, carries Saved, current on /saved
  const menus = [...a.text.matchAll(/<details class="me-menu[^"]*" data-me>[\s\S]*?<\/details>/g)].map((m) => m[0]);
  assert.equal(menus.length, 2);
  for (const m of menus) {
    assert.match(m, /<a href="\/saved" aria-current="page">Saved<\/a>/);
    assert.match(m.split("</summary>")[0], /aria-current="page"/);
  }
  const elsewhere = await member.get("/dashboard");
  assert.match(elsewhere.text, /<a href="\/saved">Saved<\/a>/);
  // removing from the list
  await member.post("/save", { remove: `artist:${art.id}`, return: "/saved" });
  assert.deepEqual([...(await member.get("/saved")).text.matchAll(/<a class="card-link" href="\/a\/([a-z0-9-]+)"/g)].map((m) => m[1]), [art2.slug]);
});

test("/saved empty states: one plain line and one link to browse, no dashes or exclamation marks", async () => {
  const fresh = await newUser("nosaves");
  const a = await fresh.get("/saved");
  assert.match(stripTags(a.text), /No saved artists yet/);
  assert.match(a.text, /<div class="empty">[\s\S]*href="\/artists">Find an artist/);
  const s = await fresh.get("/saved?tab=spaces");
  assert.match(stripTags(s.text), /No saved spaces yet/);
  assert.match(s.text, /<div class="empty">[\s\S]*href="\/venues">Find a venue/);
  for (const r of [a, s]) {
    assert.doesNotMatch(r.text.replace(/<script[\s\S]*?<\/script>/g, ""), DASH);
    assert.equal(stripTags(r.text).includes("!"), false);
    assert.match(r.text, /<meta name="robots" content="noindex">/);
  }
});

test("hidden, draft, moderator-hidden and suspended profiles cannot be saved and drop out of /saved", async () => {
  const { owner, art, ven, member, memberId, ownerId } = await setup();
  // not saved while hidden by the owner (draft), by a moderator, or because the owner is suspended
  const hide = await owner.post(`/dashboard/artists/${art.id}/hide`, { status: "hidden" });
  assert.equal(hide.status, 303);
  assert.equal((await member.post("/save", { save: `artist:${art.id}` })).status, 404);
  sql(`UPDATE artists SET admin_hidden = 1 WHERE id = ${art.id}`);
  await owner.post(`/dashboard/artists/${art.id}/hide`, { status: "active" });
  assert.equal((await member.post("/save", { save: `artist:${art.id}` })).status, 404, "moderator hidden");
  sql(`UPDATE artists SET admin_hidden = 0 WHERE id = ${art.id}`);
  sql(`UPDATE venues SET admin_hidden = 2 WHERE id = ${ven.id}`);
  const refused = await member.post("/save", { save: `venue:${ven.id}` });
  assert.equal(refused.status, 404, "suspended owner");
  assert.doesNotMatch(refused.text, new RegExp(ven.name), "a hidden target is never named");
  assert.equal(rows(memberId).length, 0);
  sql(`UPDATE venues SET admin_hidden = 0 WHERE id = ${ven.id}`);
  // saved while visible, then hidden: it leaves /saved and comes back when shown again; removing still works
  assert.equal((await member.post("/save", { save: `artist:${art.id}` })).status, 303);
  assert.equal((await member.post("/save", { save: `venue:${ven.id}` })).status, 303);
  assert.match((await member.get("/saved")).text, new RegExp(art.name));
  sql(`UPDATE artists SET admin_hidden = 2 WHERE user_id = ${ownerId}`);
  sql(`UPDATE venues SET status = 'hidden' WHERE id = ${ven.id}`);
  const hiddenList = await member.get("/saved");
  assert.doesNotMatch(hiddenList.text, new RegExp(art.name));
  assert.match(hiddenList.text, /<span class="tab-num">0<\/span>/);
  assert.doesNotMatch((await member.get("/saved?tab=spaces")).text, new RegExp(ven.name));
  sql(`UPDATE artists SET admin_hidden = 0 WHERE user_id = ${ownerId}`);
  sql(`UPDATE venues SET status = 'active' WHERE id = ${ven.id}`);
  assert.match((await member.get("/saved")).text, new RegExp(art.name));
  sql(`UPDATE artists SET admin_hidden = 2 WHERE user_id = ${ownerId}`);
  assert.equal((await member.post("/save", { remove: `artist:${art.id}` })).status, 303);
  assert.equal(count(memberId, "artist", art.id), 0, "a member can always remove their own row");
  sql(`UPDATE artists SET admin_hidden = 0 WHERE user_id = ${ownerId}`);
});

test("saving is private: the saved profile's owner sees nothing, and no email, alert or notification is written", async () => {
  const { owner, art, ven, member } = await setup();
  const pages = ["/dashboard", "/dashboard/hellos", "/dashboard/alerts", "/account/notifications", `/a/${art.slug}`, `/v/${ven.slug}`, `/dashboard/artists/${art.id}/edit`];
  const text = async () => Promise.all(pages.map(async (p) => stripTags((await owner.get(p)).text)));
  const before = await text();
  const tables = () => sql(`SELECT (SELECT COUNT(*) FROM email_log) AS mail, (SELECT COUNT(*) FROM tour_alerts) AS alerts, (SELECT COUNT(*) FROM hellos) AS hellos, (SELECT COUNT(*) FROM reports) AS reports, (SELECT COUNT(*) FROM saves) AS saves`)[0];
  const t0 = tables();
  for (const k of [`artist:${art.id}`, `venue:${ven.id}`]) assert.equal((await member.post("/save", { save: k })).status, 303);
  const t1 = tables();
  assert.equal(t1.saves, t0.saves + 2);
  assert.deepEqual({ ...t1, saves: 0 }, { ...t0, saves: 0 }, "only the saves table changed");
  const after = await text();
  assert.deepEqual(after, before, "the owner's pages are word for word the same");
  for (const t of after) assert.doesNotMatch(t, /saved by|people saved|\d+ saves?\b|\bsaved you\b/i);
  // the public profile shows no count to anyone
  const pub = stripTags((await new Client().get(`/a/${art.slug}`)).text);
  assert.doesNotMatch(pub, /\b\d+ (saves?|hearts?|likes?)\b/i);
});

test("names are escaped on /saved and in the heart's label", async () => {
  const owner = await newUser("xsssaved");
  const member = await newUser("xssmember");
  const payload = `<script>alert(1)</script>${rnd(4)}`;
  const art = await createArtist(owner, { name: payload });
  const ven = await createVenue(owner, { name: `"><img src=x onerror=alert(1)>${rnd(4)}` });
  await member.post("/save", { save: `artist:${art.id}` });
  await member.post("/save", { save: `venue:${ven.id}` });
  for (const u of ["/saved", "/saved?tab=spaces", `/a/${art.slug}`, `/v/${ven.slug}`]) {
    const r = await member.get(u);
    assert.equal(r.text.includes("<script>alert(1)"), false, u);
    assert.equal(/<img[^>]+onerror/i.test(r.text), false, u);
    assert.equal(/<script(?![^>]*\bsrc=)/i.test(r.text), false, u);
  }
  const page = await member.get("/saved");
  assert.match(page.text, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(page.text, /aria-label="Remove &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test("deleting a profile removes the saves that point at it", async () => {
  const { owner, art, member, memberId } = await setup();
  await member.post("/save", { save: `artist:${art.id}` });
  assert.equal(count(memberId, "artist", art.id), 1);
  const del = await owner.post(`/dashboard/artists/${art.id}/delete`, { confirm: "1" });
  assert.equal(del.status, 303);
  assert.equal(count(memberId, "artist", art.id), 0);
});

test("a heart on a demo card saves and shows pressed on browse, and the home page carries hearts", async () => {
  const member = await newUser("browser");
  const b = await member.get("/artists?radius=250");
  const first = hearts(b.text)[0].match(/data-heart="(artist:\d+)"/)[1];
  assert.equal((await member.post("/save", { save: first, return: "/artists?radius=250" })).status, 303);
  const again = await member.get("/artists?radius=250");
  assert.match(heartFor(again.text, first)[0], /aria-pressed="true"/);
  assert.match((await member.get("/")).text, /class="heart-btn"/);
});
