import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client, newUser, demoUser, adminUser, createArtist, createVenue, stripTags, ROOT } from "./helpers.mjs";

const attrs = (html) => [...html.matchAll(/\s(?:aria-label|placeholder|title|alt|content)="([^"]*)"/g)].map((m) => m[1]).join(" ");
const DASH = /[–—‒―]/;

function lint(html, where) {
  const body = html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "");
  assert.equal(DASH.test(body), false, `em or en dash on ${where}`);
  const text = stripTags(html) + " " + attrs(html);
  assert.equal(text.includes("!"), false, `exclamation mark on ${where}: ${text.slice(Math.max(0, text.indexOf("!") - 40), text.indexOf("!") + 20)}`);
  // accessibility basics that are cheap to check on the markup
  assert.match(html, /<html lang="en">/, where);
  assert.match(html, /class="skip" href="#main"/, `skip link on ${where}`);
  assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, `exactly one h1 on ${where}`);
  assert.equal((html.match(/<main[\s>]/g) || []).length, 1, `one main on ${where}`);
  for (const m of html.matchAll(/<img\b[^>]*>/g)) assert.match(m[0], /\balt=/, `img alt on ${where}`);
  // every visible form control has a label
  for (const m of html.matchAll(/<(input|select|textarea)\b([^>]*)>/g)) {
    const a = m[2];
    if (/type="(hidden|submit|button)"/.test(a)) continue;
    const id = (a.match(/\bid="([^"]+)"/) || [])[1];
    const labelled = (id && new RegExp(`<label[^>]*for="${id}"`).test(html)) || /aria-label=|aria-labelledby=/.test(a);
    // inputs wrapped in a label (chips, checkboxes, honeypot) are fine
    const idx = m.index;
    const wrapped = html.lastIndexOf("<label", idx) > html.lastIndexOf("</label>", idx) && html.lastIndexOf("<label", idx) !== -1;
    assert.ok(labelled || wrapped, `unlabelled ${m[1]} ${a.slice(0, 80)} on ${where}`);
  }
  for (const m of html.matchAll(/<(input|select|textarea)\b([^>]*)>/g)) {
    if (/type="(hidden|submit|button|checkbox|radio|file)"/.test(m[2])) continue;
    assert.ok(/\bname="/.test(m[2]), `control without a name on ${where}`);
  }
  // 16px inputs prevent iOS zoom: no inline size overrides
  assert.equal(/<[a-z]+[^>]*\sstyle=/i.test(html), false);
}

test("copy and markup rules hold on every public page", async () => {
  const c = new Client();
  const list = await c.get("/venues?radius=250");
  const artists = await c.get("/artists?radius=250");
  const pt = await c.get("/passing-through?radius=250");
  const slugs = new Set([...list.text.matchAll(/href="(\/v\/[a-z0-9-]+)"/g), ...artists.text.matchAll(/href="(\/a\/[a-z0-9-]+)"/g), ...pt.text.matchAll(/href="(\/t\/\d+)"/g)].map((m) => m[1]));
  assert.ok(slugs.size >= 40, "profiles to lint: " + slugs.size);
  const pages = ["/", "/venues", "/artists", "/passing-through", "/signin", "/safety", "/faq", "/about", "/nope", "/venues?near=Fairbanks%2C+AK&radius=10", "/auth/verify?token=" + "x".repeat(40), ...slugs];
  for (const p of pages) {
    const r = await c.get(p);
    assert.ok([200, 400, 404].includes(r.status), `${p} ${r.status}`);
    lint(r.text, p);
  }
});

test("copy and markup rules hold on every signed-in page", async () => {
  const demo = await demoUser();
  const d = await demo.get("/dashboard");
  const ids = [...d.text.matchAll(/profile=([av]):(\d+)/g)].map((m) => [m[1], m[2]]);
  const pages = ["/dashboard", "/dashboard/alerts", "/dashboard/hellos", "/dashboard/hellos?tab=sent", "/dashboard/hellos?tab=accepted", "/dashboard/hellos?tab=closed", "/dashboard/artists/new", "/dashboard/venues/new", "/dashboard/tours/new", "/hello/new?to=a:tessa-and-the-porch-lights", "/hello/new?to=v:ames-porch"];
  for (const [k, id] of new Set(ids.map((x) => x.join(":"))).values() ? ids : []) {
    pages.push(`/dashboard?profile=${k}:${id}`, k === "a" ? `/dashboard/artists/${id}/edit` : `/dashboard/venues/${id}/edit`);
  }
  const tourIds = new Set([...(await demo.get("/dashboard?profile=a:1")).text.matchAll(/dashboard\/tours\/(\d+)\/edit/g)].map((m) => m[1]));
  for (const t of tourIds) pages.push(`/dashboard/tours/${t}/edit`, `/dashboard/tours/${t}/edit?step=dates`, `/dashboard/tours/${t}/edit?step=needs`);
  const noAlert = pages.length;
  for (const p of pages) {
    const r = await demo.get(p);
    assert.equal(r.status, 200, p);
    lint(r.text, `demo ${p}`);
  }
  const fresh = new Client();
  await fresh.signIn(`fresh-${Date.now()}@example.test`);
  const w = await fresh.get("/welcome");
  assert.equal(w.status, 200);
  lint(w.text, "/welcome");
  const admin = await adminUser();
  lint((await admin.get("/admin/reports")).text, "/admin/reports");
  lint((await admin.get("/admin/reports?tab=resolved")).text, "/admin/reports?tab=resolved");
  lint((await admin.get("/admin/email")).text, "/admin/email");
  const rep = await demo.get("/report?type=artist&id=1");
  assert.equal(rep.status, 200);
  lint(rep.text, "/report");
});

test("alerts page shows the seeded demo feed grouped by week", async () => {
  const demo = await demoUser();
  const r = await demo.get("/dashboard/alerts");
  assert.equal(r.status, 200);
  const rows = r.text.split('<article class="alert-row').length - 1;
  assert.ok(rows >= 3, "demo user has alerts: " + rows);
  assert.match(r.text, /Week of|This week/);
  assert.match(stripTags(r.text), /Tessa and the Porch Lights/);
  assert.match(r.text, /Interested/);
  assert.match(r.text, /Not this time/);
  const h = await demo.get("/dashboard/hellos");
  assert.ok((h.text.match(/<article class="hello-row/g) || []).length >= 2, "two waiting hellos");
  const acc = await demo.get("/dashboard/hellos?tab=accepted");
  const accId = acc.text.match(/href="\/dashboard\/hellos\/(\d+)"/)[1];
  assert.match(stripTags((await demo.get(`/dashboard/hellos/${accId}`)).text), /You are connected/);
});

test("client scripts and stylesheet respect the copy rules too", () => {
  const dir = join(ROOT, "public/js");
  for (const f of readdirSync(dir)) {
    const src = readFileSync(join(dir, f), "utf8");
    assert.equal(DASH.test(src), false, `dash in ${f}`);
    for (const m of src.matchAll(/(["'])((?:(?!\1)[^\\\n]|\\.)*)\1/g)) {
      const s = m[2];
      if (/[A-Za-z]!( |$)/.test(s)) assert.fail(`exclamation mark in string in ${f}: ${s}`);
    }
    assert.equal(/\b(eval|document\.write|innerHTML)\b/.test(src.replace(/\/\/.*$/gm, "")), false, `unsafe sink in ${f}`);
    assert.equal(/https?:\/\//.test(src.replace(/\/\/.*$/gm, "")), false, `remote URL in ${f}`);
  }
});

test("copy rules hold on pages created with awkward but honest input", async () => {
  const c = await newUser("copy");
  const a = await createArtist(c, { name: "Ünïcode Bänd", bio: "Plain words, with an apostrophe's help, and some commas." });
  const v = await createVenue(c, { name: "Café Ölsen" });
  for (const u of [`/a/${a.slug}`, `/v/${v.slug}`, "/dashboard", `/dashboard/artists/${a.id}/edit`]) lint((await c.get(u)).text, u);
});
