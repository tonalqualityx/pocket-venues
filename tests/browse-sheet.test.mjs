import test from "node:test";
import assert from "node:assert/strict";
import { newUser, createArtist, createVenue, createTour, future, Client, BASE, rnd, stripTags } from "./helpers.mjs";
import { thisWeekend, nextDays } from "../src/lib/dates.js";

const q = (extra = "", near = "Montpelier, VT", radius = 50) => `near=${encodeURIComponent(near)}&radius=${radius}${extra}`;
const ENC = (s) => s.replace(/&amp;/g, "&");

// Every page of a search, following the Next links, so the card count is the real number of results.
async function cards(client, path, hrefRe) {
  const seen = new Set();
  let all = 0;
  let url = path;
  for (let i = 0; i < 30 && url; i++) {
    const r = await client.get(url);
    for (const m of r.text.matchAll(hrefRe)) (seen.add(m[1]), all++);
    const next = r.text.match(/href="([^"]+)" rel="next"/);
    url = next ? (() => { const u = new URL(ENC(next[1]), BASE + url); return u.pathname + u.search; })() : null;
  }
  return all;
}
const headline = async (client, path) => {
  const t = stripTags((await client.get(path)).text);
  const m = t.match(/(\d+) (?:spaces?|artists?|stops?) within/);
  return m ? Number(m[1]) : null;
};
const sheetCount = async (client, kind, query) => {
  const r = await client.get(`/api/count?kind=${kind}&${query}`);
  assert.equal(r.status, 200, `/api/count ${kind} ${query}`);
  return JSON.parse(r.text).count;
};

test("the sheet count equals the number of results for the same filters, venues and artists", async () => {
  const c = await newUser("sheet");
  const tag = rnd(4);
  await createVenue(c, { name: "Sheet Barn " + tag, place: "Montpelier, VT", type: "barn", genres: ["Bluegrass"], offers: ["stay"], all_ages: "1" });
  await createVenue(c, { name: "Sheet Room " + tag, place: "Montpelier, VT", type: "living_room", genres: ["Folk", "Jazz"], offers: ["food", "stay"], all_ages: "" });
  await createVenue(c, { name: "Sheet Studio " + tag, place: "Burlington, VT", type: "studio", genres: ["Jazz"], offers: ["piano"], all_ages: "1" });
  await createArtist(c, { name: "Sheet Duo " + tag, place: "Montpelier, VT", lineup: "duo", genres: ["Folk"], all_ages: "1" });
  await createArtist(c, { name: "Sheet Solo " + tag, place: "Burlington, VT", lineup: "solo", genres: ["Jazz", "Blues"], all_ages: "" });
  const anon = new Client();
  const venueSets = ["", "&all_ages=1", "&stay=1", "&type=barn", "&genre=Jazz", "&genre=Jazz&genre=Folk", "&type=living_room&stay=1&food=1", "&all_ages=1&stay=1&genre=Bluegrass", "&type=nope&genre=Zzz"];
  for (const extra of venueSets) {
    for (const [near, radius] of [["Montpelier, VT", 25], ["Montpelier, VT", 100], ["Fairbanks, AK", 10]]) {
      const query = q(extra, near, radius);
      const n = await sheetCount(anon, "venues", query);
      assert.equal(n, await headline(anon, `/venues?${query}`) ?? 0, `venues headline ${query}`);
      assert.equal(n, await cards(anon, `/venues?${query}`, /class="card-link" href="(\/v\/[^"]+)"/g), `venues cards ${query}`);
    }
  }
  const artistSets = ["", "&all_ages=1", "&lineup=duo", "&genre=Jazz", "&genre=Folk&genre=Blues", "&lineup=solo&all_ages=1", "&touring=1", "&payment=tips&lineup=duo"];
  for (const extra of artistSets) {
    for (const [near, radius] of [["Montpelier, VT", 25], ["Montpelier, VT", 100], ["Fairbanks, AK", 10]]) {
      const query = q(extra, near, radius);
      const n = await sheetCount(anon, "artists", query);
      assert.equal(n, await headline(anon, `/artists?${query}`) ?? 0, `artists headline ${query}`);
      assert.equal(n, await cards(anon, `/artists?${query}`, /class="card-link" href="(\/a\/[^"]+)"/g), `artists cards ${query}`);
    }
  }
  // the fixtures themselves show up: the filters are doing something
  assert.ok((await sheetCount(anon, "venues", q("&type=barn", "Montpelier, VT", 25))) >= 1);
  assert.ok((await sheetCount(anon, "venues", q("&type=barn", "Montpelier, VT", 25))) < (await sheetCount(anon, "venues", q("", "Montpelier, VT", 25))));
});

test("the sheet count equals the number of stops for passing through, with date windows", async () => {
  const c = await newUser("sheetpt");
  const art = await createArtist(c, { name: "Sheet Roamer " + rnd(4), genres: ["Blues"] });
  await createTour(c, art.id, { title: "Sheet Tour " + rnd(4), stops: [{ place: "Montpelier, VT", from: future(10), to: future(11) }, { place: "Burlington, VT", from: future(40), to: future(41) }] });
  const anon = new Client();
  const wk = thisWeekend(), mo = nextDays(30);
  for (const extra of ["", "&genre=Blues", "&genre=Jazz", `&from=${wk.from}&to=${wk.to}`, `&from=${mo.from}&to=${mo.to}`, `&from=${future(5)}&to=${future(15)}`, `&from=${future(30)}`]) {
    const query = q(extra, "Montpelier, VT", 100);
    const n = await sheetCount(anon, "passing", query);
    assert.equal(n, await headline(anon, `/passing-through?${query}`) ?? 0, `passing headline ${query}`);
    assert.equal(n, await cards(anon, `/passing-through?${query}`, /class="card-link" href="(\/t\/[^"]+)"/g), `passing cards ${query}`);
  }
});

test("the count endpoint rejects an unknown kind and never reveals anything but a number", async () => {
  const anon = new Client();
  assert.equal((await anon.get("/api/count?kind=users")).status, 400);
  assert.equal((await anon.get("/api/count")).status, 400);
  assert.equal((await anon.get("/api/count?kind=__proto__")).status, 400);
  const ok = await anon.get(`/api/count?kind=venues&${q()}`);
  assert.deepEqual(Object.keys(JSON.parse(ok.text)), ["count"]);
});

test("browse pages carry the summary line, the quick chips and a form that still works without scripts", async () => {
  const anon = new Client();
  const v = (await anon.get(`/venues?${q("&all_ages=1&genre=Folk")}`)).text;
  assert.match(stripTags(v), /Venues near Montpelier, VT · 50 mi/);
  assert.match(v, /<details class="searchsum" open data-searchsum/);
  assert.match(v, /name="near"/);
  assert.match(v, /<form method="get" action="\/venues"/, "filters stay a plain GET form");
  const chips = v.match(/<ul class="fchips"[\s\S]*?<\/ul>/)[0];
  const names = [...chips.matchAll(/<a class="fchip[^>]*>([\s\S]*?)<\/a>/g)].map((m) => stripTags(m[1]).trim());
  assert.deepEqual(names.map((n) => n.replace(/\s+\d+ on$/, "")), ["Filters", "Genre: Folk", "Kind of space", "All ages", "A place to stay"]);
  // on chips are filled and flagged; off chips are not
  assert.match(chips, /class="fchip is-on" href="[^"]*" aria-current="true"[^>]*>Genre: Folk/);
  assert.match(chips, /class="fchip is-on" href="[^"]*" aria-current="true"[^>]*>All ages/);
  assert.doesNotMatch(chips, /is-on[^>]*>(?:A place to stay|Kind of space)/);
  // a toggle chip's link flips exactly its own filter and keeps the rest
  const allAges = chips.match(/href="([^"]*)"[^>]*>All ages/)[1];
  const stay = chips.match(/href="([^"]*)"[^>]*>A place to stay/)[1];
  const off = new URL(ENC(allAges), BASE).searchParams, on = new URL(ENC(stay), BASE).searchParams;
  assert.equal(off.has("all_ages"), false);
  assert.equal(off.get("genre"), "Folk");
  assert.equal(off.get("near"), "Montpelier, VT");
  assert.equal(on.get("stay"), "1");
  assert.equal(on.get("all_ages"), "1");
  assert.match(v, /data-show-button data-count="\d+" data-one="venue" data-many="venues"/);
  assert.match(v, /src="\/js\/browse\.js"/);
  const a = (await anon.get(`/artists?${q()}`)).text;
  const an = [...a.match(/<ul class="fchips"[\s\S]*?<\/ul>/)[0].matchAll(/<a class="fchip[^>]*>([\s\S]*?)<\/a>/g)].map((m) => stripTags(m[1]).trim());
  assert.deepEqual(an, ["Filters", "Genre", "Medium", "Lineup", "All ages", "Passing through soon"]);
  assert.match(a, /data-one="artist" data-many="artists"/);
  // a place we could not find keeps the editor open
  const missed = (await anon.get("/venues?near=Nowheresville%2C%20ZZ&radius=25")).text;
  assert.match(missed, /data-searchsum data-keep-open/);
});

test("passing through puts This weekend and Next 30 days before the custom dates", async () => {
  const anon = new Client();
  const wk = thisWeekend(), mo = nextDays(30);
  const p = (await anon.get(`/passing-through?${q()}`)).text;
  const chips = p.match(/<ul class="fchips"[\s\S]*?<\/ul>/)[0];
  const names = [...chips.matchAll(/<a class="fchip[^>]*>([\s\S]*?)<\/a>/g)].map((m) => stripTags(m[1]).trim());
  assert.deepEqual(names, ["Filters", "This weekend", "Next 30 days", "Pick dates", "Genre"]);
  const href = chips.match(/href="([^"]*)"[^>]*>This weekend/)[1];
  const sp = new URL(ENC(href), BASE).searchParams;
  assert.equal(sp.get("from"), wk.from);
  assert.equal(sp.get("to"), wk.to);
  assert.equal(sp.get("near"), "Montpelier, VT");
  const wkPage = (await anon.get(`/passing-through?${q(`&from=${wk.from}&to=${wk.to}`)}`)).text;
  assert.match(wkPage, /class="fchip is-on" href="[^"]*" aria-current="true"\s*>This weekend/);
  assert.doesNotMatch(wkPage, /is-on[^>]*>Pick dates/);
  const moPage = (await anon.get(`/passing-through?${q(`&from=${mo.from}&to=${mo.to}`)}`)).text;
  assert.match(moPage, /is-on" href="[^"]*" aria-current="true"\s*>Next 30 days/);
  const custom = (await anon.get(`/passing-through?${q(`&from=${future(3)}&to=${future(9)}`)}`)).text;
  assert.match(custom, /is-on" href="[^"]*" aria-current="true"[^>]*>Custom dates/);
  assert.match(custom, /id="from" name="from"/, "the date window inputs are still there");
});

test("This weekend is Friday to Sunday, from today when today is already in it", () => {
  const at = (iso) => thisWeekend(new Date(iso + "T17:00:00Z"));
  // 2026-11-23 is a Monday
  assert.deepEqual(at("2026-11-23"), { from: "2026-11-27", to: "2026-11-29" });
  assert.deepEqual(at("2026-11-26"), { from: "2026-11-27", to: "2026-11-29" }, "Thursday");
  assert.deepEqual(at("2026-11-27"), { from: "2026-11-27", to: "2026-11-29" }, "Friday");
  assert.deepEqual(at("2026-11-28"), { from: "2026-11-28", to: "2026-11-29" }, "Saturday");
  assert.deepEqual(at("2026-11-29"), { from: "2026-11-29", to: "2026-11-29" }, "Sunday");
  assert.deepEqual(at("2026-11-30"), { from: "2026-12-04", to: "2026-12-06" }, "Monday, across a month end");
  assert.deepEqual(nextDays(30, new Date("2026-11-26T17:00:00Z")), { from: "2026-11-26", to: "2026-12-26" });
});
