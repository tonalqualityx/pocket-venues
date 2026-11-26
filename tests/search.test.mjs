import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { newUser, createArtist, createVenue, Client, ROOT, rnd, stripTags } from "./helpers.mjs";

// Distances are checked against the same Census coordinates the app uses.
const coords = new Map();
for (const line of readFileSync(join(ROOT, "data/places.csv"), "utf8").split(/\r?\n/).slice(1)) {
  const m = line.match(/^(?:"([^"]*)"|([^,]*)),([A-Z]{2}),([-\d.]+),([-\d.]+)$/);
  if (m) coords.set(`${m[1] ?? m[2]}, ${m[3]}`, [parseFloat(m[4]), parseFloat(m[5])]);
}
const hav = (a, b) => {
  const r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 3958.7613 * Math.asin(Math.sqrt(x));
};
const miles = (a, b) => hav(coords.get(a), coords.get(b));
// Follow "Next" links so a crowded test database never hides a result on page two.
const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:8787";
const allPages = async (client, path) => {
  let out = "", url = path;
  for (let i = 0; i < 20 && url; i++) {
    const r = await client.get(url);
    out += r.text;
    const m = r.text.match(/href="([^"]+)" rel="next"/);
    url = m ? (() => { const u = new URL(m[1].replace(/&amp;/g, "&"), BASE_URL + url); return u.pathname + u.search; })() : null;
  }
  return out;
};
const q = (near, radius, extra = "") => `near=${encodeURIComponent(near)}&radius=${radius}${extra}`;

test("radius search includes places inside the radius and excludes places outside", async () => {
  const c = await newUser("radius");
  const mont = await createArtist(c, { name: "Radius Montpelier " + rnd(4), place: "Montpelier, VT" });
  const ptor = await createArtist(c, { name: "Radius Portland OR " + rnd(4), place: "Portland, OR" });
  const bra = await createArtist(c, { name: "Radius Brattleboro " + rnd(4), place: "Brattleboro, VT" });

  const dMont = miles("Burlington, VT", "Montpelier, VT");
  const dBra = miles("Burlington, VT", "Brattleboro, VT");
  assert.ok(dMont > 25 && dMont < 50, "fixture: Montpelier sits between 25 and 50 miles from Burlington (" + dMont.toFixed(1) + ")");
  assert.ok(dBra > 100 && dBra < 250, "fixture: Brattleboro between 100 and 250 (" + dBra.toFixed(1) + ")");

  const anon = new Client();
  const r25 = await allPages(anon, `/artists?${q("Burlington, VT", 25)}`);
  const r50 = await allPages(anon, `/artists?${q("Burlington, VT", 50)}`);
  const r100 = await allPages(anon, `/artists?${q("Burlington, VT", 100)}`);
  const r250 = await allPages(anon, `/artists?${q("Burlington, VT", 250)}&genre=Folk`);
  assert.equal(r25.includes(mont.name), false, "Montpelier is outside 25 miles");
  assert.equal(r50.includes(mont.name), true, "Montpelier is inside 50 miles");
  assert.equal(r100.includes(bra.name), false, "Brattleboro outside 100");
  assert.equal(r250.includes(bra.name), true, "Brattleboro inside 250");
  for (const t of [r25, r50, r100, r250]) assert.equal(t.includes(ptor.name), false, "Portland, OR is never near Burlington, VT");
  // The distance on the card is the real distance, rounded to whole miles.
  const card = r50.split("<article").find((x) => x.includes(mont.name));
  assert.ok(card.includes(` · ${Math.round(dMont)} mi`), `card shows ${Math.round(dMont)} mi`);
  // From Portland OR, only Portland shows
  const west = await allPages(anon, `/artists?${q("Portland, OR", 25, "&genre=Folk")}`);
  assert.equal(west.includes(ptor.name), true);
  assert.equal(west.includes(mont.name), false);
  // results are nearest first
  const order = [...r250.replace(/<summary class="searchsum-line">[\s\S]*?<\/summary>/g, "").matchAll(/ · (\d+) mi/g)].map((m) => Number(m[1]));
  assert.deepEqual(order, [...order].sort((x, y) => x - y), "sorted by distance");
});

test("venue search: radius, type and genre filters, and the same rules apply to venues", async () => {
  const c = await newUser("vradius");
  const near = await createVenue(c, { name: "Radius Barn " + rnd(4), place: "Montpelier, VT", type: "barn", genres: ["Bluegrass"] });
  const far = await createVenue(c, { name: "Radius Loft " + rnd(4), place: "Asheville, NC", type: "studio", genres: ["Jazz"] });
  const anon = new Client();
  const a = await allPages(anon, `/venues?${q("Burlington, VT", 50)}`);
  assert.ok(a.includes(near.name));
  assert.equal(a.includes(far.name), false);
  const b = await allPages(anon, `/venues?${q("Burlington, VT", 50, "&type=barn&genre=Bluegrass")}`);
  assert.ok(b.includes(near.name));
  const wrongType = (await anon.get(`/venues?${q("Burlington, VT", 50, "&type=studio")}`)).text;
  assert.equal(wrongType.includes(near.name), false);
  const wrongGenre = (await anon.get(`/venues?${q("Burlington, VT", 50, "&genre=Jazz")}`)).text;
  assert.equal(wrongGenre.includes(near.name), false);
  const ash = await allPages(anon, `/venues?${q("Asheville, NC", 10)}`);
  assert.ok(ash.includes(far.name));
  assert.equal(ash.includes(near.name), false);
});

test("search handles empty results, unknown places and junk parameters without breaking", async () => {
  const anon = new Client();
  const empty = await anon.get(`/venues?${q("Fairbanks, AK", 10)}`);
  assert.equal(empty.status, 200);
  assert.match(stripTags(empty.text), /No spaces within 10 miles yet/);
  const unknown = await anon.get(`/venues?near=${encodeURIComponent("Nowheresville, ZZ")}&radius=25`);
  assert.equal(unknown.status, 200);
  assert.match(stripTags(unknown.text), /could not find "Nowheresville, ZZ"/i);
  for (const junk of ["radius=abc", "radius=-5", "page=999", "page=-1", "genre=%3Cscript%3E", "type=zzz", "near=" + "x".repeat(500)]) {
    const r = await anon.get(`/artists?${junk}`);
    assert.equal(r.status, 200, junk);
  }
});

test("place autocomplete returns matching towns", async () => {
  const r = await fetch(`${process.env.BASE_URL || "http://127.0.0.1:8787"}/api/places?q=burling`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type"), /application\/json/);
  const j = await r.json();
  assert.ok(j.places.some((p) => p.label === "Burlington, VT"));
  assert.deepEqual(Object.keys(j.places[0]), ["label"], "labels only, no coordinates");
  const short = await (await fetch(`${process.env.BASE_URL || "http://127.0.0.1:8787"}/api/places?q=b`)).json();
  assert.deepEqual(short.places, []);
  const st = await (await fetch(`${process.env.BASE_URL || "http://127.0.0.1:8787"}/api/places?q=${encodeURIComponent("Burlington, VT")}`)).json();
  assert.ok(st.places.every((p) => p.label.endsWith(", VT")));
});

test("passing-through lists only future stops, filtered by place, date and genre", async () => {
  const c = await newUser("pt");
  const art = await createArtist(c, { name: "Route Runner " + rnd(4), genres: ["Blues"] });
  const { createTour, future } = await import("./helpers.mjs");
  const tour = await createTour(c, art.id, { title: "Runner Tour " + rnd(4), stops: [{ place: "Burlington, VT", from: future(60), to: future(61) }, { place: "Eugene, OR", from: future(90), to: future(91) }] });
  const anon = new Client();
  const vt = await allPages(anon, `/passing-through?${q("Burlington, VT", 25)}`);
  assert.ok(vt.includes(tour.title));
  const west = await allPages(anon, `/passing-through?${q("Eugene, OR", 25)}`);
  assert.ok(west.includes(tour.title));
  const other = (await anon.get(`/passing-through?${q("Asheville, NC", 100)}`)).text;
  assert.equal(other.includes(tour.title), false);
  const g = await allPages(anon, `/passing-through?${q("Burlington, VT", 25, "&genre=Blues")}`);
  assert.ok(g.includes(tour.title));
  const wrong = (await anon.get(`/passing-through?${q("Burlington, VT", 25, "&genre=Jazz")}`)).text;
  assert.equal(wrong.includes(tour.title), false);
  const dated = (await anon.get(`/passing-through?${q("Burlington, VT", 25, `&from=${future(100)}`)}`)).text;
  assert.equal(dated.includes(tour.title), false, "date window after the stop");
  const inWin = await allPages(anon, `/passing-through?${q("Burlington, VT", 25, `&from=${future(55)}&to=${future(65)}`)}`);
  assert.ok(inWin.includes(tour.title));
});
