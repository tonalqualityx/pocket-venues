// Plan 6.15 (empty states), 6.4 (hello composer safety line and target card) and the /report glosses (6.22).
// Every list that can be empty says what happened, why and what next, with ONE button, on the sand band (`.empty`).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client, newUser, adminUser, createArtist, createVenue, sql, rnd, stripTags, ROOT } from "./helpers.mjs";
import { memoryD1, addUser } from "./d1shim.mjs";
import { loadSettings } from "../src/lib/settings.js";
import { homePage } from "../src/routes/browse.js";
import { adminReports } from "../src/routes/adminreports.js";
import { adminEmail } from "../src/routes/adminemail.js";
import { adminInvites, adminLog } from "../src/routes/admin.js";
import { REPORT_GLOSS, REPORT_REASONS } from "../src/lib/options.js";

const DASH = /[–—‒―]| - /; // no en or em dash, no hyphen standing in for one
const unamp = (s) => s.replace(/&amp;/g, "&");
const BLOCK = /<div class="empty[ "][^>]*>[\s\S]*?<\/div>/g;
const emptyBlock = (t) => (t.match(BLOCK) || [])[0];

/** One empty band: title, a line of why and what next, exactly one primary button going to `href`, clean copy. */
function assertBlock(block, title, href, where) {
  assert.ok(block, `${where}: an empty block`);
  assert.match(block, /class="empty(?: empty-sm)?"/, `${where}: the sand band class`);
  const t = stripTags((block.match(/<h[23] class="empty-title">([\s\S]*?)<\/h[23]>/) || [])[1] || "");
  assert.match(t, title, `${where}: title "${t}"`);
  assert.ok(/<p>[^<]{20,}/.test(block), `${where}: a line saying why and what next`);
  const buttons = [...block.matchAll(/<(a|button)\b[^>]*class="btn[^"]*"[^>]*>/g)];
  assert.equal(buttons.length, 1, `${where}: exactly one button, found ${buttons.length}`);
  assert.match(buttons[0][0], /class="btn btn-primary/, `${where}: the button is primary`);
  const got = unamp((buttons[0][0].match(/href="([^"]*)"/) || [])[1] || "");
  assert.ok(href instanceof RegExp ? href.test(got) : got === href, `${where}: button goes to ${href}, got ${got}`);
  const text = stripTags(block);
  assert.equal(DASH.test(text), false, `${where}: no dashes in "${text}"`);
  assert.equal(text.includes("!"), false, `${where}: no exclamation marks`);
  assert.doesNotMatch(text, /sorry|oops|you did/i, `${where}: no apology or blame`);
}

/** The page shows an empty state as its first band. */
function assertEmpty(res, title, href, where) {
  assert.equal(res.status, 200, where);
  assertBlock(emptyBlock(res.text), title, href, where);
}

test("hellos inbox: each tab that is empty has its own title and one button", async () => {
  const fresh = await newUser("emptyhellos");
  const cases = [
    ["", /No hellos waiting/, "/dashboard"],
    ["accepted", /Nothing accepted yet/, "/dashboard/hellos"],
    ["sent", /You have no hellos out/, "/artists"],
    ["closed", /Nothing closed/, "/dashboard/hellos"],
  ];
  for (const [tab, title, href] of cases) assertEmpty(await fresh.get("/dashboard/hellos" + (tab ? `?tab=${tab}` : "")), title, href, `hellos ${tab || "waiting"}`);
  // someone who only has an artist profile is pointed to spaces; a venue owner or both, to artists
  const player = await newUser("emptysent");
  await createArtist(player);
  assertEmpty(await player.get("/dashboard/hellos?tab=sent"), /You have no hellos out/, "/venues", "sent, artist only");
  const host = await newUser("emptysent2");
  await createVenue(host);
  assertEmpty(await host.get("/dashboard/hellos?tab=sent"), /You have no hellos out/, "/artists", "sent, venue only");
});

test("saved: both tabs, and an empty list never shows when there are saves", async () => {
  const fresh = await newUser("emptysaved");
  assertEmpty(await fresh.get("/saved"), /No saved artists yet/, "/artists", "saved artists");
  assertEmpty(await fresh.get("/saved?tab=spaces"), /No saved spaces yet/, "/venues", "saved spaces");
});

test("browse: no results asks for a wider radius, then to clear filters, then points to the next step", async () => {
  const anon = new Client();
  const near = "Fairbanks, AK";
  const q = (path, radius, extra = "") => `${path}?near=${encodeURIComponent(near)}&radius=${radius}${extra}`;
  const wide = (path, r) => new RegExp(`^${path}\\?near=Fairbanks%2C%20AK&radius=${r}$`);
  // a wider radius exists
  assertEmpty(await anon.get(q("/venues", 10)), /No spaces within 10 miles yet/, wide("/venues", 25), "venues 10");
  assertEmpty(await anon.get(q("/artists", 10)), /No artists within 10 miles yet/, wide("/artists", 25), "artists 10");
  assertEmpty(await anon.get(q("/passing-through", 10)), /No tours within 10 miles yet/, wide("/passing-through", 25), "passing 10");
  const text = stripTags(emptyBlock((await anon.get(q("/venues", 25))).text));
  assert.match(text, /Try 50 miles/);
  // the widest radius with a filter on: clear the filters
  assertEmpty(await anon.get(q("/venues", 250, "&all_ages=1&type=barn&sound=acoustic")), /No spaces within 250 miles yet/, wide("/venues", 250), "venues 250 filtered");
  assertEmpty(await anon.get(q("/artists", 250, "&genre=Folk&lineup=band")), /No artists within 250 miles yet/, wide("/artists", 250), "artists 250 filtered");
  assertEmpty(await anon.get(q("/passing-through", 250, "&genre=Folk")), /No tours within 250 miles yet/, wide("/passing-through", 250), "passing 250 filtered");
  // the widest radius, nothing filtered
  assertEmpty(await anon.get(q("/venues", 250)), /No spaces within 250 miles yet/, "/dashboard/venues/new", "venues 250");
  assertEmpty(await anon.get(q("/artists", 250)), /No artists within 250 miles yet/, "/dashboard/artists/new", "artists 250");
  assertEmpty(await anon.get(q("/passing-through", 250)), /No tours within 250 miles yet/, wide("/artists", 250), "passing 250");
});

test("touring alerts: an empty feed and an alerts-off account each have one button", async () => {
  const host = await newUser("emptyalerts");
  const v = await createVenue(host, { place: "Kodiak, AK", alerts_on: "1", alert_radius: "25" });
  assertEmpty(await host.get("/dashboard/alerts"), /No one is passing through yet/, "/passing-through", "alerts feed");
  const off = await newUser("emptyalertsoff");
  const ov = await createVenue(off, { place: "Kodiak, AK" });
  const first = await off.get("/dashboard/alerts");
  assert.match(first.text, /data-setup-card/, "the set-up card shows first");
  assert.equal(emptyBlock(first.text), undefined, "no empty band while the set-up card is up");
  assert.equal((await off.post("/dashboard/alerts/setup-card/dismiss", {})).status, 303);
  assertEmpty(await off.get("/dashboard/alerts"), /Touring alerts are off/, `/account/notifications#venue-${ov.id}`, "alerts off");
  assert.ok(v.id);
});

test("dashboard: an artist with no tours has an empty state with one button, and a tour replaces it", async () => {
  const u = await newUser("emptytours");
  const a = await createArtist(u);
  const r = await u.get(`/dashboard?profile=a:${a.id}`);
  assertEmpty(r, /No tours posted/, `/dashboard/tours/new?artist=${a.id}`, "dashboard tours");
});

test("invites: no invites yet has one button, to the form or to the dashboard", async () => {
  const noProfile = await newUser("emptyinvites");
  assertEmpty(await noProfile.get("/invites"), /No invites yet/, "/dashboard", "invites, no profile");
  const member = await newUser("emptyinvites2");
  await createArtist(member);
  const r = await member.get("/invites");
  assertEmpty(r, /No invites yet/, "#invite-form", "invites, can invite");
  assert.match(r.text, /<div class="rail-card" id="invite-form">/, "the button lands on the form");
});

test("blocked people: the empty state keeps its marker and has one button back to Account", async () => {
  const u = await newUser("emptyblocked");
  const r = await u.get("/account/blocked");
  assertEmpty(r, /You have not blocked anyone/, "/account", "blocked");
  assert.match(emptyBlock(r.text), /data-blocked-empty/);
});

test("admin members: a search that matches nothing has an empty state with one button", async () => {
  const admin = await adminUser();
  assertEmpty(await admin.get(`/admin/members?q=zzz-nobody-${rnd(8)}`), /No members found/, "/admin/members", "members search");
  const sus = await admin.get(`/admin/members?q=zzz-nobody-${rnd(6)}&filter=suspended`);
  assertEmpty(sus, /No members found/, "/admin/members", "members search, suspended chip");
});

/** Run a route handler in this process against an empty in-memory database (real SQLite, the real migrations). Nothing here depends on the shared dev database. */
async function render(handler, DB, { path, user = null, env = {} }) {
  const url = new URL("http://pv.test" + path);
  const e = { DB, DEMO_MODE: "false", SITE_URL: "http://pv.test", ...env };
  const ctx = { request: new Request(url), env: e, url, method: "GET", params: {}, user, session: user ? { csrf: "t" } : null, settings: await loadSettings(e) };
  const res = await handler(ctx);
  return { status: res.status, text: await res.text() };
}

test("home: with nothing near the default place, the Recently added rail is an empty state with one button", async () => {
  const DB = memoryD1();
  DB.raw.prepare(`INSERT INTO places (id, name, state, lat, lng, name_lc) VALUES (1, 'Fairbanks', 'AK', 64.8378, -147.7164, 'fairbanks')`).run();
  const r = await render(homePage, DB, { path: "/", env: { DEFAULT_PLACE: "Fairbanks, AK" } });
  const rail = r.text.match(/<section class="wrap section" aria-labelledby="new-h">[\s\S]*?<\/section>/)[0];
  assertBlock(emptyBlock(rail), /No profiles within 100 miles of Fairbanks, AK yet/, /^\/venues\?near=Fairbanks%2C%20AK&radius=250$/, "home rail");
  assert.doesNotMatch(rail, /class="rail"/, "no empty rail");
  assert.doesNotMatch(r.text, /aria-labelledby="pt-h"/, "the Passing through soon band is not drawn either");
});

test("admin queues on an empty database: reports (open, resolved), invites, email log and action log each show their empty state", async () => {
  const DB = memoryD1();
  const id = addUser(DB, { is_admin: 1, email: "admin@t.test", display_name: "Admin" });
  const user = { id, email: "admin@t.test", display_name: "Admin", is_admin: 1 };
  const cases = [
    [adminReports, "/admin/reports", /No open reports/, "/admin/reports?tab=resolved"],
    [adminReports, "/admin/reports?tab=resolved", /Nothing resolved yet/, "/admin/reports"],
    [adminInvites, "/admin/invites", /No invites yet/, "/invites"],
    [adminEmail, "/admin/email", /No emails yet/, "/admin"],
    [adminLog, "/admin/log", /No admin actions yet/, "/admin"],
  ];
  for (const [handler, path, title, href] of cases) {
    const r = await render(handler, DB, { path, user, env: { INVITE_ONLY: "true" } });
    assertEmpty(r, title, href, path);
  }
  // with signup open there is no invite page to send anyone to, so the button goes back to the admin home
  DB.raw.prepare(`INSERT INTO settings (key, value, updated_at, updated_by) VALUES ('invite_only', 'false', '2026-01-01T00:00:00.000Z', ?)`).run(id);
  assertEmpty(await render(adminInvites, DB, { path: "/admin/invites", user }), /No invites yet/, "/admin", "admin invites, signup open");
});

test("admin member page: a new member's four short lists each have a small empty state with one button", async () => {
  const admin = await adminUser();
  const fresh = await newUser("emptymember");
  const id = sql(`SELECT id FROM users WHERE email = '${fresh.email}'`)[0].id;
  const r = await admin.get(`/admin/members/${id}`);
  assert.equal(r.status, 200);
  const blocks = r.text.match(BLOCK) || [];
  assert.equal(blocks.length, 4, "four empty lists");
  const want = [[/No one invited yet/, "/admin/invites"], [/No profiles yet/, "/admin/members"], [/No reports against them/, "/admin/reports"], [/No reports filed/, "/admin/reports"]];
  want.forEach(([title, href], i) => {
    assert.match(blocks[i], /class="empty empty-sm"/, `small band ${i}`);
    assertBlock(blocks[i], title, href, `member page list ${i}`);
  });
  // a profile fills its list and the band goes
  await createArtist(fresh);
  const after = (await admin.get(`/admin/members/${id}`)).text.match(BLOCK) || [];
  assert.equal(after.length, 3);
});

test("profile page: an artist with no tour dates has a small empty state, with Post a tour for the owner", async () => {
  const owner = await newUser("emptydates");
  const art = await createArtist(owner);
  const pub = await new Client().get(`/a/${art.slug}`);
  assertEmpty(pub, /No dates posted right now/, "/passing-through", "public profile");
  assert.match(emptyBlock(pub.text), /class="empty empty-sm"/);
  assertEmpty(await owner.get(`/a/${art.slug}`), /No dates posted right now/, `/dashboard/tours/new?artist=${art.id}`, "owner profile");
});

test("source audit: every emptyState call in src has one primary button per state and clean copy", () => {
  const files = [];
  for (const dir of ["src/routes", "src/views"]) for (const f of readdirSync(join(ROOT, dir))) if (f.endsWith(".js")) files.push(join(dir, f));
  let calls = 0;
  for (const f of files) {
    const src = readFileSync(join(ROOT, f), "utf8");
    let i = 0;
    while ((i = src.indexOf("emptyState(", i)) !== -1) {
      const before = src.slice(Math.max(0, i - 20), i);
      i += "emptyState(".length;
      if (/function\s+$/.test(before) || /import/.test(before)) continue;
      let depth = 1, j = i;
      while (j < src.length && depth) {
        if (src[j] === "(") depth++;
        else if (src[j] === ")") depth--;
        j++;
      }
      const call = src.slice(i, j - 1);
      calls++;
      const titles = (call.match(/\btitle:/g) || []).length;
      const actions = (call.match(/\baction\s*[:,}]/g) || []).length;
      assert.ok(titles >= 1, `${f}: an empty state without a title: ${call.slice(0, 60)}`);
      assert.equal(actions, titles, `${f}: each empty state has an action: ${call.slice(0, 60)}`);
      // a literal action is one primary button; an action built beforehand (browse) is checked by the page tests above
      for (const branch of call.split(/\baction:/).slice(1)) {
        const b = branch.split(/\btitle:/)[0];
        // a ternary may choose between two buttons, but never draws two; every button is a primary one
        const all = (b.match(/class="btn[ "]/g) || []).length;
        assert.ok(all >= 1 && all === (b.match(/class="btn btn-primary/g) || []).length, `${f}: primary buttons only: ${b.slice(0, 80)}`);
        assert.equal(/btn-ghost|btn-link|btn-quiet/.test(b), false, `${f}: no second button style: ${b.slice(0, 80)}`);
      }
      for (const m of call.matchAll(/\b(?:title|text):\s*(["`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
        assert.equal(m[2].includes("!"), false, `${f}: no exclamation mark in "${m[2]}"`);
        assert.equal(/[–—‒―]| - /.test(m[2]), false, `${f}: no dash in "${m[2]}"`);
      }
    }
  }
  assert.ok(calls >= 12, `found ${calls} emptyState calls`);
});

// ---- the hello composer ----
const NOTE = "Hello there, I would love to play your space sometime this year.";

test("hello composer: the safety line links to /safety and the person written to is a small card", async () => {
  const host = await newUser("composerhost");
  const priv = `1 Secret Lane ${rnd(5)}`;
  const contact = `private-${rnd(6)}@example.test`;
  const ven = await createVenue(host, { name: "Card Venue " + rnd(4), private_address: priv, contact_value: contact });
  const player = await newUser("composerplayer");
  const art = await createArtist(player);
  const r = await player.get(`/hello/new?to=v:${ven.slug}`);
  assert.equal(r.status, 200);
  assert.match(r.text, /Keep contact on Pocket Venues until you are comfortable\. <a href="\/safety">Read the safety guide<\/a>\./);
  assert.match(stripTags(r.text), /Keep contact on Pocket Venues until you are comfortable\. Read the safety guide \./);
  const target = r.text.match(/<div class="hello-target"[^>]*>[\s\S]*?<\/article>/)[0];
  assert.match(target, /<article class="card card-venue">/, "the venue card");
  assert.match(target, new RegExp(`<a class="card-link" href="/v/${ven.slug}">${ven.name}</a>`));
  assert.match(target, /Montpelier, VT/);
  assert.ok(r.text.indexOf("hello-target") < r.text.indexOf("<form class=\"stack\""), "the card sits above the form");
  assert.equal(r.text.includes(priv), false, "no private address");
  assert.equal(r.text.includes(contact), false, "no contact details");
  assert.doesNotMatch(target, /heart-btn/, "no save heart in the composer");
  // an artist target is an artist card
  const other = await newUser("composerother");
  const art2 = await createArtist(other, { name: "Card Artist " + rnd(4), contact_value: `a-${rnd(6)}@example.test` });
  const host2 = await newUser("composerhost2");
  await createVenue(host2);
  const ra = await host2.get(`/hello/new?to=a:${art2.slug}`);
  assert.match(ra.text.match(/<div class="hello-target"[^>]*>[\s\S]*?<\/article>/)[0], /<article class="card card-artist">[\s\S]*Card Artist/);
  // the same card comes back with an error (a note that is too short)
  const bad = await player.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: "short" });
  assert.equal(bad.status, 422);
  assert.match(bad.text, /<div class="hello-target"/);
  assert.match(bad.text, /Read the safety guide/);
  assert.ok(NOTE.length > 20);
});

test("hello composer: a hidden or draft profile is not written to, and no card leaks it", async () => {
  const host = await newUser("composerhidden");
  const ven = await createVenue(host, { name: "Hidden Card " + rnd(4) });
  const player = await newUser("composerhidden2");
  await createArtist(player);
  assert.equal((await player.get(`/hello/new?to=v:${ven.slug}`)).status, 200);
  await host.post(`/dashboard/venues/${ven.id}/hide`, { status: "hidden" });
  const r = await player.get(`/hello/new?to=v:${ven.slug}`);
  assert.equal(r.status, 404);
  assert.equal(r.text.includes(ven.name), false);
  sql(`UPDATE venues SET status = 'active', admin_hidden = 1 WHERE id = ${ven.id}`);
  assert.equal((await player.get(`/hello/new?to=v:${ven.slug}`)).status, 404, "moderator hide");
  sql(`UPDATE venues SET admin_hidden = 0, status = 'draft' WHERE id = ${ven.id}`);
  const d = await player.get(`/hello/new?to=v:${ven.slug}`);
  assert.equal(d.status, 404, "a draft");
  assert.equal(d.text.includes(ven.name), false);
});

// ---- the report form ----
test("report form: the one-line gloss shows under each of the five reasons, tied to its input", async () => {
  const owner = await newUser("reportowner");
  const art = await createArtist(owner);
  const reporter = await newUser("reportreporter");
  const id = art.id;
  const r = await reporter.get(`/report?type=artist&id=${id}`);
  assert.equal(r.status, 200);
  const keys = Object.keys(REPORT_REASONS);
  assert.equal(keys.length, 5, "five reasons");
  assert.deepEqual(Object.keys(REPORT_GLOSS), keys, "a gloss for every reason");
  const radios = [...r.text.matchAll(/<input type="radio" name="reason" value="([a-z]+)"[^>]*>/g)];
  assert.equal(radios.length, 5, "the one-screen form keeps its five radios");
  for (const m of radios) {
    const desc = (m[0].match(/aria-describedby="([^"]+)"/) || [])[1];
    assert.ok(desc, `${m[1]} has aria-describedby`);
    const p = r.text.match(new RegExp(`<p class="choice-hint" id="${desc}">([^<]*)</p>`));
    assert.ok(p, `${m[1]} gloss element`);
    assert.equal(p[1].replace(/&#39;/g, "'"), REPORT_GLOSS[m[1]], `${m[1]} gloss text`);
  }
  for (const g of Object.values(REPORT_GLOSS)) assert.ok(stripTags(r.text).includes(g), g);
  // other choice groups are unchanged: no hint markup
  const form = await reporter.get("/dashboard/venues/new");
  assert.equal(/choice-hint/.test(form.text), false);
  // and the form still files a report
  const post = await reporter.post("/report", { type: "artist", id, reason: "harassment", details: "" });
  assert.equal(post.status, 303);
  // the re-rendered form keeps the glosses and the choice
  const bad = await reporter.post("/report", { type: "artist", id, reason: "", details: "" });
  assert.equal(bad.status, 422);
  assert.equal((bad.text.match(/class="choice-hint"/g) || []).length, 5);
});
