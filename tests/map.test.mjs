// The browse map (plan 6.11a): one circle per town with results, sized by count, at the town's places point, linked to a search near
// it; the same results as the list with the same filters; hidden, draft and suspended profiles left out; the Map pill and view=map.
// Towns used only here: Hilo, Pahoa and Volcano (HI) and Bethel (AK). Counts are measured before and after, so a rerun on an old
// database still passes.
import test from "node:test";
import assert from "node:assert/strict";
import { newUser, adminUser, createArtist, createVenue, createTour, sql, rnd, future, stripTags, Client } from "./helpers.mjs";
import { US_OUTLINE } from "../src/lib/us-outline.js";
import { project, albers, townsOf, regionOf } from "../src/lib/usmap.js";

const enc = encodeURIComponent;
const unamp = (s) => s.replace(/&amp;/g, "&");

/** Every circle on a page: its label, link, town, count, position and size, and the number drawn inside it. */
function circles(html) {
  return [...html.matchAll(/<a class="map-town" href="([^"]+)" aria-label="([^"]+)" data-town="([^"]+)" data-count="([^"]+)"><title>([^<]+)<\/title><circle cx="([-\d.]+)" cy="([-\d.]+)" r="([\d.]+)"\/>(?:<text[^>]*>(\d+)<\/text>)?<\/a>/g)].map((m) => ({
    href: unamp(m[1]),
    label: m[2],
    town: m[3],
    countText: m[4],
    title: m[5],
    count: parseInt(m[4], 10),
    cx: Number(m[6]),
    cy: Number(m[7]),
    r: Number(m[8]),
    inside: m[9] ? Number(m[9]) : null,
  }));
}
const total = (html) => Number(stripTags(html).match(/(\d+) (?:spaces?|artists?|stops?) within/)[1]);
const at = (cs, town) => cs.find((c) => c.town === town);
const countAt = (cs, town) => (at(cs, town) ? at(cs, town).count : 0);
const place = (name, state) => sql(`SELECT lat, lng FROM places WHERE name = '${name}' AND state = '${state}' ORDER BY id LIMIT 1`)[0];
const userId = (email) => sql(`SELECT id FROM users WHERE email = '${email}'`)[0].id;

test("the app's projection matches the one the outline script used, and Alaska and Hawaii sit in their insets", () => {
  assert.ok(US_OUTLINE.check.length >= 5);
  for (const [lng, lat, st, x, y] of US_OUTLINE.check) {
    const [px, py] = project(lat, lng, st);
    assert.ok(Math.abs(px - x) < 0.01 && Math.abs(py - y) < 0.01, `${st} ${lng},${lat}: ${px},${py} vs ${x},${y}`);
  }
  const ids = US_OUTLINE.states.map((s) => s.id);
  assert.equal(ids.length, 51, "50 states and DC");
  for (const s of US_OUTLINE.states) assert.match(s.d, /^M[-\d.]+ [-\d.]+l/, s.id);
  const inside = (b, box) => b[0] >= box[0] - 0.5 && b[1] >= box[1] - 0.5 && b[2] <= box[0] + box[2] + 0.5 && b[3] <= box[1] + box[3] + 0.5;
  for (const st of ["AK", "HI"]) assert.ok(inside(US_OUTLINE.states.find((s) => s.id === st).b, US_OUTLINE.insets[st]), `${st} inside its inset`);
  for (const s of US_OUTLINE.states.filter((x) => regionOf(x.id) === "L48")) {
    assert.ok(s.b[0] >= 0 && s.b[2] <= US_OUTLINE.width && s.b[1] >= 0 && s.b[3] <= US_OUTLINE.height, `${s.id} inside the frame`);
  }
  // The Aleutians past the 180th meridian stay on Alaska's side of the map.
  const [ax] = albers(179, 52, US_OUTLINE.params.AK);
  const [bx] = albers(-179, 52, US_OUTLINE.params.AK);
  assert.ok(ax < bx, "179E is west of 179W");
});

test("towns are grouped by place and counted, biggest first", () => {
  const row = (name, state, lat, lng) => ({ place_name: name, place_state: state, lat, lng });
  const t = townsOf([row("Hilo", "HI", 19.6, -155), row("Pahoa", "HI", 19.4, -154.9), row("Hilo", "HI", 19.6, -155), row("Hilo", "HI", 19.6, -155)]);
  assert.deepEqual(t.map((x) => [x.name, x.count]), [["Hilo", 3], ["Pahoa", 1]]);
  assert.deepEqual(townsOf([]), []);
});

test("/venues draws one circle per town, sized by its count, at the town's point, linked to a search near it", async () => {
  const path = `/venues?near=${enc("Hilo, HI")}&radius=50`;
  const anon = new Client();
  const before = circles((await anon.get(path)).text);
  const host = await newUser("map-venues");
  const tag = rnd(4);
  for (let i = 0; i < 3; i++) await createVenue(host, { name: `Map Hilo Room ${i} ${tag}`, place: "Hilo, HI", private_address: `12 Secret Lane ${tag}` });
  await createVenue(host, { name: `Map Pahoa Room ${tag}`, place: "Pahoa, HI" });

  const page = await anon.get(path);
  assert.equal(page.status, 200);
  const cs = circles(page.text);
  assert.equal(countAt(cs, "Hilo, HI"), countAt(before, "Hilo, HI") + 3);
  assert.equal(countAt(cs, "Pahoa, HI"), countAt(before, "Pahoa, HI") + 1);
  assert.equal(cs.reduce((n, c) => n + c.count, 0), total(page.text), "the circles hold every result the list holds");
  assert.equal(new Set(cs.map((c) => c.town)).size, cs.length, "one circle per town");

  const hilo = at(cs, "Hilo, HI");
  const pahoa = at(cs, "Pahoa, HI");
  assert.equal(hilo.label, `Hilo, HI: ${hilo.count} venues`);
  assert.equal(hilo.title, hilo.label);
  if (pahoa.count === 1) assert.equal(pahoa.label, "Pahoa, HI: 1 venue");
  assert.ok(hilo.r > pahoa.r || hilo.count === pahoa.count, "a town with more results gets a bigger circle");
  assert.equal(hilo.inside, hilo.count, "the count is drawn inside");
  // At the town's places point, never anything more exact.
  for (const [c, name] of [[hilo, "Hilo"], [pahoa, "Pahoa"]]) {
    const p = place(name, "HI");
    const [x, y] = project(p.lat, p.lng, "HI");
    assert.ok(Math.abs(c.cx - x) <= 0.06 && Math.abs(c.cy - y) <= 0.06, `${name} at its places point`);
  }
  assert.ok(!page.text.includes(`Secret Lane ${tag}`), "the private address never reaches the page");
  // The link searches near the town with the existing near and radius parameters.
  const u = new URL(hilo.href, "http://x");
  assert.equal(u.pathname, "/venues");
  assert.equal(u.searchParams.get("near"), "Hilo, HI");
  assert.equal(u.searchParams.get("radius"), "25");
  assert.equal(u.searchParams.get("page"), null);
  assert.equal(u.searchParams.get("view"), null);
  // A 10 mile search keeps 10 miles in the town links.
  const ten = circles((await anon.get(`/venues?near=${enc("Hilo, HI")}&radius=10`)).text);
  assert.equal(new URL(at(ten, "Hilo, HI").href, "http://x").searchParams.get("radius"), "10");
  // The map is labelled, and can be skipped.
  assert.match(page.text, /<section class="map-panel" id="map" aria-labelledby="map-venues-h" data-map>/);
  assert.match(page.text, /<h2 class="sr" id="map-venues-h">Map of venues near Hilo, HI<\/h2>/);
  assert.match(page.text, /<a class="skip-map" href="#after-map">Skip the map<\/a>/);
  assert.match(page.text, /<span id="after-map" tabindex="-1"><\/span>/);
  assert.match(page.text, /<g class="map-land" aria-hidden="true"><path d="M/);
});

test("the map keeps to the list's filters, and its links keep them too", async () => {
  const host = await newUser("map-filter");
  const tag = rnd(4);
  const base = `/venues?near=${enc("Volcano, HI")}&radius=10`;
  const anon = new Client();
  const barnBefore = countAt(circles((await anon.get(`${base}&type=barn`)).text), "Volcano, HI");
  const allBefore = countAt(circles((await anon.get(base)).text), "Volcano, HI");
  await createVenue(host, { name: `Map Barn ${tag}`, place: "Volcano, HI", type: "barn", offers: ["stay"] });
  await createVenue(host, { name: `Map Studio ${tag}`, place: "Volcano, HI", type: "studio" });
  const barn = await anon.get(`${base}&type=barn&stay=1`);
  const cs = circles(barn.text);
  assert.equal(countAt(cs, "Volcano, HI"), barnBefore + 1);
  assert.equal(cs.reduce((n, c) => n + c.count, 0), total(barn.text));
  const href = new URL(at(cs, "Volcano, HI").href, "http://x");
  assert.equal(href.searchParams.get("type"), "barn");
  assert.equal(href.searchParams.get("stay"), "1");
  assert.equal(countAt(circles((await anon.get(base)).text), "Volcano, HI"), allBefore + 2);
  // The count endpoint and the map agree for the same query.
  const count = JSON.parse((await anon.get(`/api/count?kind=venues&near=${enc("Volcano, HI")}&radius=10&type=barn&stay=1`)).text).count;
  assert.equal(count, total(barn.text));
});

test("hidden, draft, moderator-hidden and suspended profiles never reach the map", async () => {
  const path = `/artists?near=${enc("Bethel, AK")}&radius=25`;
  const anon = new Client();
  const n = async () => countAt(circles((await anon.get(path)).text), "Bethel, AK");
  const start = await n();
  const owner = await newUser("map-hide");
  const tag = rnd(4);
  const a = await createArtist(owner, { name: `Map Bethel A ${tag}`, place: "Bethel, AK" });
  await createArtist(owner, { name: `Map Bethel B ${tag}`, place: "Bethel, AK" });
  assert.equal(await n(), start + 2);
  // Alaska points land in the Alaska inset.
  const bethel = at(circles((await anon.get(path)).text), "Bethel, AK");
  const box = US_OUTLINE.insets.AK;
  assert.ok(bethel.cx >= box[0] && bethel.cx <= box[0] + box[2] && bethel.cy >= box[1] && bethel.cy <= box[1] + box[3], "in the Alaska inset");

  assert.equal((await owner.post(`/dashboard/artists/${a.id}/hide`, { status: "hidden" })).status, 303);
  assert.equal(await n(), start + 1, "hidden by the owner");
  await owner.post(`/dashboard/artists/${a.id}/hide`, { status: "active" });
  assert.equal(await n(), start + 2);
  sql(`UPDATE artists SET admin_hidden = 1 WHERE id = ${Number(a.id)}`);
  assert.equal(await n(), start + 1, "hidden by a moderator");
  sql(`UPDATE artists SET admin_hidden = 0 WHERE id = ${Number(a.id)}`);
  sql(`UPDATE artists SET status = 'draft' WHERE id = ${Number(a.id)}`);
  assert.equal(await n(), start + 1, "a draft");
  sql(`UPDATE artists SET status = 'active' WHERE id = ${Number(a.id)}`);
  assert.equal(await n(), start + 2);

  // A suspended member: both their profiles leave the map, through the real suspend route.
  const admin = await adminUser();
  const r = await admin.post(`/admin/users/${userId(owner.email)}/suspend`, { reason: "map test", confirm: "1" });
  assert.equal(r.status, 303, "suspended");
  assert.equal(await n(), start, "a suspended member");
});

test("/passing-through draws a circle per town with stops, and drops hidden tours and hidden artists", async () => {
  const path = `/passing-through?near=${enc("Hilo, HI")}&radius=50`;
  const anon = new Client();
  const n = async () => countAt(circles((await anon.get(path)).text), "Hilo, HI");
  const start = await n();
  const player = await newUser("map-tour");
  const tag = rnd(4);
  const art = await createArtist(player, { name: `Map Touring ${tag}`, place: "Bethel, AK" });
  const tour = await createTour(player, art.id, { title: `Map Island Run ${tag}`, stops: [{ place: "Hilo, HI", from: future(5), to: future(5) }, { place: "Hilo, HI", from: future(9), to: future(9) }, { place: "Bethel, AK", from: future(20), to: future(20) }] });
  const page = await anon.get(path);
  const cs = circles(page.text);
  assert.equal(countAt(cs, "Hilo, HI"), start + 2, "two stops in Hilo");
  assert.match(at(cs, "Hilo, HI").label, /^Hilo, HI: \d+ stops?$/);
  assert.equal(cs.reduce((x, c) => x + c.count, 0), total(page.text));
  assert.match(page.text, /<div class="map-frame map-passing">/);
  // A window that leaves out the second Hilo date.
  const windowed = circles((await anon.get(`${path}&from=${future(4)}&to=${future(6)}`)).text);
  assert.ok(countAt(windowed, "Hilo, HI") >= 1 && countAt(windowed, "Hilo, HI") <= start + 1);
  // The artist's own artist page counts Bethel, not the tour stops.
  assert.ok(countAt(circles((await anon.get(`/artists?near=${enc("Bethel, AK")}&radius=10`)).text), "Bethel, AK") >= 1);

  assert.equal((await player.post(`/dashboard/tours/${tour.id}/hide`, { status: "hidden" })).status, 303);
  assert.equal(await n(), start, "a hidden tour");
  await player.post(`/dashboard/tours/${tour.id}/hide`, { status: "live" });
  assert.equal(await n(), start + 2);
  sql(`UPDATE artists SET admin_hidden = 1 WHERE id = ${Number(art.id)}`);
  assert.equal(await n(), start, "the artist hidden by a moderator");
  sql(`UPDATE artists SET admin_hidden = 0 WHERE id = ${Number(art.id)}`);
});

test("the map holds every page of results, not just the first", async () => {
  const anon = new Client();
  const path = `/artists?near=${enc("Montpelier, VT")}&radius=250`;
  const have = total((await anon.get(path)).text);
  if (have <= 24) {
    const c = await newUser("map-pages");
    for (let i = have; i <= 24; i++) await createArtist(c, { name: `Map Pages ${i} ${rnd(4)}`, place: "Montpelier, VT" });
  }
  const page = await anon.get(path);
  const t = total(page.text);
  assert.ok(t > 24, `needs more than one page (has ${t})`);
  const cards = [...page.text.matchAll(/class="card-link" href="\/a\//g)].length;
  assert.equal(cards, 24, "the list shows one page");
  assert.equal(circles(page.text).reduce((n, c) => n + c.count, 0), t, "the map shows them all");
  // Page 2 draws the same map.
  const p2 = await anon.get(`/artists?near=${enc("Montpelier, VT")}&radius=250&page=2`);
  assert.deepEqual(circles(p2.text).map((c) => c.label).sort(), circles(page.text).map((c) => c.label).sort());
});

test("the Map pill switches views through the query string, and an empty search has no map", async () => {
  const anon = new Client();
  const base = `/venues?near=${enc("Burlington, VT")}&radius=100`;
  const list = await anon.get(base);
  assert.match(list.text, /<div class="results" data-results data-view="list">/);
  const pill = list.text.match(/<a class="map-pill" href="([^"]+)" data-map-toggle>[\s\S]*?<span data-map-toggle-text>(\w+)<\/span><\/a>/);
  assert.ok(pill, "the pill is on the page");
  assert.equal(pill[2], "Map");
  const to = new URL(unamp(pill[1]), "http://x");
  assert.equal(to.searchParams.get("view"), "map");
  assert.equal(to.searchParams.get("near"), "Burlington, VT");
  assert.match(list.text, /<input type="hidden" name="view" value="map" data-view-input disabled>/);

  const map = await anon.get(to.pathname + to.search);
  assert.match(map.text, /<div class="results" data-results data-view="map">/);
  const back = map.text.match(/<a class="map-pill" href="([^"]+)" data-map-toggle>[\s\S]*?<span data-map-toggle-text>(\w+)<\/span><\/a>/);
  assert.equal(back[2], "List");
  assert.equal(new URL(unamp(back[1]), "http://x").searchParams.get("view"), null);
  assert.match(map.text, /<input type="hidden" name="view" value="map" data-view-input >/);
  // Quick chips keep the map view; circle links go back to the list.
  const chip = map.text.match(/<a class="fchip " href="([^"]+)"[^>]*>All ages<\/a>/);
  assert.equal(new URL(unamp(chip[1]), "http://x").searchParams.get("view"), "map");
  assert.equal(new URL(circles(map.text)[0].href, "http://x").searchParams.get("view"), null);
  // The same circles either way.
  assert.deepEqual(circles(map.text).map((c) => c.label), circles(list.text).map((c) => c.label));
  // Any other view value is the list.
  assert.match((await anon.get(`${base}&view=%3Cscript%3E`)).text, /data-view="list"/);

  // No results: the empty state is the whole answer, with no map and no pill.
  const none = await anon.get(`/venues?near=${enc("Pahoa, HI")}&radius=10&type=other&capacity=50%2B&sound=loud&view=map`);
  assert.equal(total(none.text), 0);
  assert.doesNotMatch(none.text, /data-map>|map-pill|class="map-town"/);
  assert.match(none.text, /data-view="list"/);
  for (const p of ["/artists", "/passing-through"]) {
    const r = await anon.get(`${p}?near=${enc("Burlington, VT")}&radius=250`);
    assert.match(r.text, /data-map-toggle/, p);
    assert.ok(circles(r.text).length > 0, p);
  }
});
