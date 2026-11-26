// Tour editor in three steps (plan 6.13): Route, Dates, What you need. One form payload is carried across steps; only go=save writes.
import test from "node:test";
import assert from "node:assert/strict";
import { newUser, createArtist, createTour, stripTags, sql, future, rnd } from "./helpers.mjs";

const P = { b: "Burlington, VT", a: "Albany, NY", h: "Hudson, NY", m: "Montpelier, VT" };

async function setup(label = "ted") {
  const c = await newUser(label);
  const art = await createArtist(c);
  return { c, art };
}

/** The whole payload of a step page, as the browser would post it: every named input in the form, hidden ones included. */
function payload(html, extra = {}) {
  const form = html.match(/<form class="editor-form[\s\S]*?<\/form>/)[0];
  const out = {};
  const add = (k, v) => (k in out ? (Array.isArray(out[k]) ? out[k].push(v) : (out[k] = [out[k], v])) : (out[k] = v));
  const un = (s) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  for (const m of form.matchAll(/<input\b([^>]*)>/g)) {
    const a = m[1];
    const name = (a.match(/\bname="([^"]*)"/) || [])[1];
    if (!name || /type="(submit|button)"/.test(a)) continue;
    if (/type="(checkbox|radio)"/.test(a) && !/\bchecked\b/.test(a)) continue;
    add(name, un((a.match(/\bvalue="([^"]*)"/) || [, ""])[1]));
  }
  for (const m of form.matchAll(/<textarea\b[^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/textarea>/g)) add(m[1], un(m[2]));
  for (const m of form.matchAll(/<select\b[^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/select>/g)) {
    const sel = m[2].match(/<option value="([^"]*)" selected/) || m[2].match(/<option value="([^"]*)"/);
    add(m[1], sel ? sel[1] : "");
  }
  return { ...out, ...extra };
}
const stepOf = (html) => (html.match(/data-step="(\w+)"/) || [])[1];
const current = (html) => stripTags((html.match(/aria-current="step"[^>]*>([\s\S]*?)<\/span>\s*<\/li>/) || [, ""])[1]);

async function tourWith(c, art, stops = [{ place: P.b, from: future(20), to: future(22) }, { place: P.a, from: future(30), to: future(31) }], extra = {}) {
  return createTour(c, art.id, { stops, notes: "Hello hosts.", extra: { needs: ["bed"], ...extra } });
}
const dbStops = (id) => sql(`SELECT p.name AS town, s.date_from AS f, s.date_to AS t, s.flexible AS x FROM tour_stops s JOIN places p ON p.id = s.place_id WHERE s.tour_id = ${id} ORDER BY s.position`);
const dbTour = (id) => sql(`SELECT title, notes, needs, status, draw FROM tours WHERE id = ${id}`)[0];

test("each step page renders for a new tour and an existing tour", async () => {
  const { c, art } = await setup();
  const n = await c.get(`/dashboard/tours/new?artist=${art.id}`);
  assert.equal(n.status, 200);
  assert.equal(stepOf(n.text), "route");
  assert.match(n.text, /aria-current="step"/);
  assert.equal(current(n.text), "1 Route");
  assert.match(n.text, /Add another town/);
  assert.match(n.text, /data-add-input/);
  assert.match(n.text, /name="go" value="next"/);
  assert.equal(/name="go" value="save"/.test(n.text), false, "a new tour has no Save on the first step");
  const t = await tourWith(c, art);
  const r = await c.get(`/dashboard/tours/${t.id}/edit`);
  assert.equal(stepOf(r.text), "route");
  assert.match(r.text, /name="go" value="save"/);
  assert.match(r.text, /Save tour/);
  assert.match(r.text, /Delete this tour/, "the delete block stays on the edit page");
  const d = await c.get(`/dashboard/tours/${t.id}/edit?step=dates`);
  assert.equal(stepOf(d.text), "dates");
  assert.equal(current(d.text), "2 Dates");
  assert.match(d.text, /data-range/);
  assert.match(d.text, /Stop 1: Burlington, VT/);
  assert.match(d.text, new RegExp(`name="s0_from" type="date" value="${future(20)}"`));
  assert.match(d.text, /range-picker\.js/);
  const w = await c.get(`/dashboard/tours/${t.id}/edit?step=needs`);
  assert.equal(stepOf(w.text), "needs");
  assert.equal(current(w.text), "3 What you need");
  assert.match(w.text, /Notes for hosts/);
  assert.match(w.text, /Show this tour\?/, "visibility sits on the last step of an existing tour");
  assert.equal(stepOf((await c.get(`/dashboard/tours/${t.id}/edit?step=bogus`)).text), "route");
  assert.equal(stepOf((await c.get(`/dashboard/tours/${t.id}/edit?rows=9`)).text), "route", "an old ?rows= link is harmless");
  // the other steps' fields are carried, not shown
  assert.match(d.text, /type="hidden" name="title" value="/);
  assert.equal(/Show this tour\?/.test(d.text), false);
  for (const h of [n, r, d, w]) {
    assert.equal((h.text.match(/<h1[\s>]/g) || []).length, 1);
    assert.equal(/[–—]/.test(stripTags(h.text)), false);
    assert.equal(stripTags(h.text).includes("!"), false);
  }
});

test("a new tour moves Route, Dates, What you need and writes nothing until Post my tour", async () => {
  const { c, art } = await setup();
  const before = () => sql(`SELECT COUNT(*) AS n FROM tours WHERE artist_id = ${art.id}`)[0].n;
  const title = "Walk " + rnd(4);
  let r = await c.post("/dashboard/tours/new", { artist: art.id, title, step: "route", go: "next", nstops: "3", s0_place: P.b, s1_place: P.a });
  assert.equal(r.status, 200);
  assert.equal(stepOf(r.text), "dates");
  r = await c.post("/dashboard/tours/new", payload(r.text, { s0_from: future(10), s0_to: future(12), s1_from: future(20), s1_to: future(20), go: "next" }));
  assert.equal(r.status, 200);
  assert.equal(stepOf(r.text), "needs");
  assert.match(r.text, /Post my tour/);
  assert.equal(before(), 0, "nothing saved while stepping");
  r = await c.post("/dashboard/tours/new", payload(r.text, { go: "save", needs: ["floor", "meal"], notes: "Two lines\nof notes" }));
  assert.equal(r.status, 303, stripTags(r.text).slice(0, 300));
  assert.equal(before(), 1);
  const id = sql(`SELECT id FROM tours WHERE artist_id = ${art.id}`)[0].id;
  assert.deepEqual(dbStops(id).map((s) => [s.town, s.f, s.t]), [["Burlington", future(10), future(12)], ["Albany", future(20), future(20)]]);
  assert.equal(dbTour(id).title, title);
  assert.match(dbTour(id).needs, /floor/);
});

test("stepping validates only the step being left", async () => {
  const { c, art } = await setup();
  const base = { artist: art.id, step: "route", go: "next", nstops: "3", s0_place: P.b, s1_place: P.a };
  let r = await c.post("/dashboard/tours/new", { ...base, title: "" });
  assert.equal(r.status, 422);
  assert.equal(stepOf(r.text), "route");
  assert.match(stripTags(r.text), /Add a tour name/);
  r = await c.post("/dashboard/tours/new", { ...base, title: "Ok name", s1_place: "Nowheresville, ZZ" });
  assert.equal(r.status, 422);
  assert.match(stripTags(r.text), /Stop 2: we could not find that town/);
  r = await c.post("/dashboard/tours/new", { ...base, title: "Ok name", s1_place: "" });
  assert.equal(r.status, 422);
  assert.match(stripTags(r.text), /Add at least two stops|needs a town/);
  // route errors never mention dates, even though no dates were sent
  r = await c.post("/dashboard/tours/new", { ...base, title: "Ok name" });
  assert.equal(r.status, 200, "no dates yet is fine on the Route step");
  const dates = payload(r.text);
  // Dates: bad dates block Next, a missing date does too, with the current messages
  const bad = async (over, re) => {
    const x = await c.post("/dashboard/tours/new", { ...dates, ...over, go: "next" });
    assert.equal(x.status, 422);
    assert.equal(stepOf(x.text), "dates");
    assert.match(stripTags(x.text), re);
  };
  const ok = { s0_from: future(10), s0_to: future(11), s1_from: future(20), s1_to: future(21) };
  await bad({ ...ok, s0_from: "", s0_to: "" }, /Stop 1 needs a start date/);
  await bad({ ...ok, s1_to: future(15) }, /Stop 2: the end date is before the start date/);
  await bad({ ...ok, s0_to: future(40) }, /Stop 1: a stop can last at most 14 days/);
  await bad({ ...ok, s0_from: "2020-01-01", s0_to: "2020-01-02" }, /Stop 1: that date has passed/);
  await bad({ ...ok, s1_from: "9999-12-30", s1_to: "9999-12-31" }, /Stop 2: dates can be at most 18 months ahead/);
  // going back is never blocked by what is on this step
  const back = await c.post("/dashboard/tours/new", { ...dates, s0_from: "", s0_to: "", s1_from: "nope", go: "back" });
  assert.equal(back.status, 200);
  assert.equal(stepOf(back.text), "route");
  // and neither does a title problem on a later step block Dates (it is not on the step being left)
  const fwd = await c.post("/dashboard/tours/new", { ...dates, ...ok, title: "", go: "next" });
  assert.equal(fwd.status, 200);
  // the full save still catches it and shows the step that holds the first error
  const save = await c.post("/dashboard/tours/new", { ...dates, ...ok, title: "", step: "needs", go: "save" });
  assert.equal(save.status, 422);
  assert.equal(stepOf(save.text), "route");
  assert.equal(sql(`SELECT COUNT(*) AS n FROM tours WHERE artist_id = ${art.id}`)[0].n, 0);
  const save2 = await c.post("/dashboard/tours/new", { ...dates, ...ok, title: "Tt", s1_from: "9999-12-30", s1_to: "9999-12-31", step: "needs", go: "save" });
  assert.equal(save2.status, 422);
  assert.equal(stepOf(save2.text), "dates");
  const save3 = await c.post("/dashboard/tours/new", { ...dates, ...ok, title: "Tt", notes: "x".repeat(501), step: "route", go: "save" });
  assert.equal(save3.status, 422);
  assert.equal(stepOf(save3.text), "needs");
  assert.match(stripTags(save3.text), /notes can be at most 500/i);
});

test("carried data survives Route, Dates, What you need and back again", async () => {
  const { c, art } = await setup();
  let r = await c.post("/dashboard/tours/new", { artist: art.id, title: "Carry Me", step: "route", go: "next", nstops: "3", s0_place: P.b, s1_place: P.a, notes: "kept note", needs: ["bed", "meal"], draw: "25+" });
  r = await c.post("/dashboard/tours/new", payload(r.text, { s0_from: future(10), s0_to: future(12), s1_from: future(20), s1_to: future(20), s1_flex: "1", go: "next" }));
  assert.equal(stepOf(r.text), "needs");
  const needs = payload(r.text, { go: "back", needs: ["bed", "meal", "floor"] });
  r = await c.post("/dashboard/tours/new", needs);
  assert.equal(stepOf(r.text), "dates");
  r = await c.post("/dashboard/tours/new", payload(r.text, { go: "back" }));
  assert.equal(stepOf(r.text), "route");
  const p = payload(r.text);
  assert.equal(p.title, "Carry Me");
  assert.equal(p.s0_place, P.b);
  assert.equal(p.s1_place, P.a);
  assert.equal(p.s0_from, future(10));
  assert.equal(p.s1_to, future(20));
  assert.equal(p.s1_flex, "1");
  assert.equal(p.notes, "kept note");
  assert.deepEqual([].concat(p.needs).sort(), ["bed", "floor", "meal"]);
  assert.equal(p.draw, "25+");
  // the nav items go to a step too and carry everything
  r = await c.post("/dashboard/tours/new", { ...p, go: "needs" });
  assert.equal(stepOf(r.text), "needs");
  assert.match(r.text, /kept note/);
});

test("saving from Dates changes dates only; saving from Route keeps dates and needs", async () => {
  const { c, art } = await setup();
  const t = await tourWith(c, art, [{ place: P.b, from: future(20), to: future(22), flex: true }, { place: P.a, from: future(30), to: future(31) }, { place: P.h, from: future(40), to: future(41) }], { status: "live", draw: "25+" });
  sql(`UPDATE tours SET status = 'hidden' WHERE id = ${t.id}`);
  const before = dbTour(t.id);
  assert.equal(before.status, "hidden");
  let d = await c.get(`/dashboard/tours/${t.id}/edit?step=dates`);
  r: {
    const r = await c.post(`/dashboard/tours/${t.id}/edit`, payload(d.text, { s1_from: future(33), s1_to: future(35), go: "save" }));
    assert.equal(r.status, 303);
  }
  const s = dbStops(t.id);
  assert.deepEqual(s.map((x) => x.town), ["Burlington", "Albany", "Hudson"]);
  assert.equal(s[1].f, future(33));
  assert.equal(s[1].t, future(35));
  assert.equal(s[0].f, future(20));
  assert.equal(s[0].x, 1, "flexible kept");
  assert.equal(s[2].f, future(40));
  const after = dbTour(t.id);
  assert.deepEqual(after, before, "title, notes, needs, status and draw unchanged");
  // Route: rename and reorder nothing, change the title and drop the last town; dates and needs stay
  const rt = await c.get(`/dashboard/tours/${t.id}/edit`);
  const p = payload(rt.text, { title: "Renamed", go: "save" });
  assert.equal(p.s1_from, future(33), "the route step carries each stop's dates");
  const r2 = await c.post(`/dashboard/tours/${t.id}/edit`, p);
  assert.equal(r2.status, 303);
  assert.equal(dbTour(t.id).title, "Renamed");
  assert.equal(dbTour(t.id).notes, before.notes);
  assert.equal(dbTour(t.id).needs, before.needs);
  assert.equal(dbTour(t.id).status, "hidden");
  assert.equal(dbStops(t.id)[1].f, future(33));
  // read back through the public page too
  sql(`UPDATE tours SET status = 'live' WHERE id = ${t.id}`);
  assert.match(stripTags((await c.get(`/t/${t.id}`)).text), /Renamed/);
  // needs step: change needs and visibility only
  const nd = await c.get(`/dashboard/tours/${t.id}/edit?step=needs`);
  const r3 = await c.post(`/dashboard/tours/${t.id}/edit`, payload(nd.text, { needs: ["floor"], status: "hidden", go: "save" }));
  assert.equal(r3.status, 303);
  assert.match(dbTour(t.id).needs, /floor/);
  assert.equal(dbTour(t.id).title, "Renamed");
  assert.equal(dbStops(t.id).length, 3);
  assert.equal(dbStops(t.id)[2].f, future(40));
});

test("2 and 30 stop limits hold on the steps and on save", async () => {
  const { c, art } = await setup();
  const stops = (n) => {
    const f = { artist: art.id, title: "Limits", step: "route", nstops: String(n) };
    for (let i = 0; i < n; i++) Object.assign(f, { [`s${i}_place`]: i % 2 ? P.a : P.b, [`s${i}_from`]: future(5 + i * 3), [`s${i}_to`]: future(6 + i * 3) });
    return f;
  };
  let r = await c.post("/dashboard/tours/new", { ...stops(1), go: "next" });
  assert.equal(r.status, 422);
  assert.match(stripTags(r.text), /Add at least two stops/);
  r = await c.post("/dashboard/tours/new", { ...stops(31), go: "next" });
  assert.equal(r.status, 422);
  assert.match(stripTags(r.text), /A tour can have up to 30 stops/);
  r = await c.post("/dashboard/tours/new", { ...stops(30), go: "next" });
  assert.equal(r.status, 200);
  assert.equal(stepOf(r.text), "dates");
  assert.equal((r.text.match(/data-range /g) || []).length, 30);
  assert.equal((await c.post("/dashboard/tours/new", { ...stops(31), go: "save" })).status, 422);
  assert.equal((await c.post("/dashboard/tours/new", { ...stops(2), go: "save" })).status, 303);
  // Add another town: one more empty row, never past 30
  const add = await c.post("/dashboard/tours/new", { ...stops(2), go: "route" });
  assert.equal(add.status, 200);
  assert.equal(stepOf(add.text), "route");
  assert.equal((add.text.match(/name="s\d+_place"/g) || []).length, 3);
  const full = await c.post("/dashboard/tours/new", { ...stops(30), go: "route" });
  assert.equal(full.status, 200);
  assert.equal((full.text.match(/name="s\d+_place"/g) || []).length, 30);
});

test("a past stop stays read-only and unchanged through a save from any step", async () => {
  const { c, art } = await setup();
  const t = await tourWith(c, art, [{ place: P.b, from: future(20), to: future(21) }, { place: P.a, from: future(30), to: future(31) }, { place: P.h, from: future(40), to: future(41) }]);
  const stopId = sql(`SELECT s.id FROM tour_stops s JOIN places p ON p.id = s.place_id WHERE s.tour_id = ${t.id} AND p.name = 'Burlington'`)[0].id;
  sql(`UPDATE tour_stops SET date_from = '2026-10-01', date_to = '2026-10-02' WHERE id = ${stopId}`);
  for (const step of ["route", "dates", "needs"]) {
    const page = await c.get(`/dashboard/tours/${t.id}/edit?step=${step}`);
    assert.equal(page.status, 200);
    assert.match(page.text, new RegExp(`name="s\\d_id" value="${stopId}"`));
    if (step !== "needs") assert.match(stripTags(page.text), /This stop has passed, so it stays as it was/);
    const i = page.text.match(new RegExp(`name="s(\\d)_id" value="${stopId}"`))[1];
    assert.equal(new RegExp(`name="s${i}_(from|to|place)"`).test(page.text), false, `no field for the past stop's dates or town on ${step}`);
    if (step === "route") assert.equal(/Move up Burlington|Remove Burlington/.test(page.text), false);
    // forge changes to the past stop and save
    const p = payload(page.text, { go: "save", [`s${i}_place`]: P.m, [`s${i}_from`]: "2026-10-05", [`s${i}_to`]: "2026-10-06" });
    const r = await c.post(`/dashboard/tours/${t.id}/edit`, p);
    assert.equal(r.status, 303, step);
    const after = sql(`SELECT date_from, date_to, place_id FROM tour_stops WHERE id = ${stopId}`)[0];
    assert.equal(after.date_from, "2026-10-01");
    assert.equal(after.date_to, "2026-10-02");
    assert.equal(sql(`SELECT p.name AS n FROM places p WHERE p.id = ${after.place_id}`)[0].n, "Burlington");
  }
  // stepping with a past stop never trips over it
  const page = await c.get(`/dashboard/tours/${t.id}/edit`);
  assert.equal((await c.post(`/dashboard/tours/${t.id}/edit`, payload(page.text, { go: "next" }))).status, 200);
});

test("a post with no go field still saves the whole form", async () => {
  const { c, art } = await setup();
  const t = await tourWith(c, art);
  const page = await c.get(`/dashboard/tours/${t.id}/edit?step=dates`);
  const p = payload(page.text, { title: "No go", s0_from: future(21), s0_to: future(21) });
  delete p.go;
  delete p.step;
  const r = await c.post(`/dashboard/tours/${t.id}/edit`, p);
  assert.equal(r.status, 303);
  assert.equal(dbTour(t.id).title, "No go");
  assert.equal(dbStops(t.id)[0].f, future(21));
  // and errors on a full post still re-render as before
  const bad = await c.post(`/dashboard/tours/${t.id}/edit`, { ...p, s0_from: future(21), s0_to: future(5) });
  assert.equal(bad.status, 422);
  assert.match(stripTags(bad.text), /the end date is before the start date/);
});

test("another member's tour steps are 404 and nothing leaks", async () => {
  const { c, art } = await setup("tedown");
  const t = await tourWith(c, art);
  const other = await newUser("tedother");
  for (const q of ["", "?step=dates", "?step=needs"]) assert.equal((await other.get(`/dashboard/tours/${t.id}/edit${q}`)).status, 404, q);
  for (const go of ["next", "back", "dates", "needs", "save"]) {
    const r = await other.post(`/dashboard/tours/${t.id}/edit`, { title: "Hijack", step: "route", go, nstops: "2", s0_place: P.b, s1_place: P.a });
    assert.equal(r.status, 404, go);
  }
  // a new tour for someone else's artist is refused on every button
  for (const go of ["next", "save"]) assert.equal((await other.post("/dashboard/tours/new", { artist: art.id, title: "Mine now", step: "route", go, nstops: "2", s0_place: P.b, s1_place: P.a })).status, 404);
  assert.notEqual(dbTour(t.id).title, "Hijack");
});

test("the editor scripts are plain files with no packages and no inline code", async () => {
  const { c, art } = await setup();
  const t = await tourWith(c, art);
  for (const step of ["route", "dates", "needs"]) {
    const html = (await c.get(`/dashboard/tours/${t.id}/edit?step=${step}`)).text;
    assert.equal(/<style|\sstyle=|<script(?![^>]*\ssrc=)/i.test(html), false, step);
  }
  const js = await c.get("/js/range-picker.js");
  assert.equal(js.status, 200);
  assert.match(js.text, /Set /);
  assert.equal((await c.get("/js/tour-form.js")).status, 200);
});

test("a saved route reopens in the order the artist set, while the public page stays in date order", async () => {
  const { c, art } = await setup();
  const t = await tourWith(c, art, [{ place: P.b, from: future(20), to: future(21) }, { place: P.a, from: future(30), to: future(31) }]);
  const page = await c.get(`/dashboard/tours/${t.id}/edit`);
  const p = payload(page.text, { go: "save" });
  // swap the two towns (and their ids and dates) as Move down would
  const swap = (k) => { const x = p[`s0_${k}`]; p[`s0_${k}`] = p[`s1_${k}`]; p[`s1_${k}`] = x; };
  ["id", "place", "from", "to"].forEach(swap);
  assert.equal((await c.post(`/dashboard/tours/${t.id}/edit`, p)).status, 303);
  const again = payload((await c.get(`/dashboard/tours/${t.id}/edit`)).text);
  assert.equal(again.s0_place, P.a);
  assert.equal(again.s1_place, P.b);
  const pub = stripTags((await c.get(`/t/${t.id}`)).text);
  assert.ok(pub.indexOf("Burlington") < pub.indexOf("Albany"), "public page stays in date order");
});

test("changing a saved stop's town keeps its id, dates and flexible flag", async () => {
  const { c, art } = await setup();
  const t = await tourWith(c, art, [{ place: P.b, from: future(20), to: future(22), flex: true }, { place: P.a, from: future(30), to: future(31) }]);
  const before = sql(`SELECT s.id FROM tour_stops s JOIN places p ON p.id = s.place_id WHERE s.tour_id = ${t.id} AND p.name = 'Burlington'`)[0].id;
  const page = await c.get(`/dashboard/tours/${t.id}/edit`);
  const p = payload(page.text, { go: "save", s0_place: P.m });
  assert.equal(p.s0_id, String(before));
  assert.equal((await c.post(`/dashboard/tours/${t.id}/edit`, p)).status, 303);
  const row = sql(`SELECT s.id, s.date_from AS f, s.date_to AS t, s.flexible AS x, p.name AS town FROM tour_stops s JOIN places p ON p.id = s.place_id WHERE s.id = ${before}`)[0];
  assert.deepEqual([row.town, row.f, row.t, row.x], ["Montpelier", future(20), future(22), 1]);
  assert.equal(dbStops(t.id).length, 2);
});
