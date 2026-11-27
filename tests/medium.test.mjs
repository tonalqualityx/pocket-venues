// Artist medium (plan 6.11b): saved on the Music tab, validated, shown on the profile and card, and filterable with the same count.
import test from "node:test";
import assert from "node:assert/strict";
import { newUser, createArtist, sql, stripTags, rnd, Client, BASE } from "./helpers.mjs";

const MEDIUMS = ["music", "comedy", "theatre", "spoken_word", "other"];
const medium = (id) => sql(`SELECT medium FROM artists WHERE id = ${Number(id)}`)[0].medium;
const q = (extra = "") => `near=${encodeURIComponent("Montpelier, VT")}&radius=50${extra}`;
const names = (html) => [...html.matchAll(/class="card-link" href="\/a\/[^"]+">([^<]+)</g)].map((m) => m[1]);
/** Every page of a search, following the Next links: the full suite leaves many artists near Montpelier. Returns the first page's html and every card name. */
async function allPages(client, path) {
  let url = path;
  let first = null;
  const all = [];
  for (let i = 0; i < 30 && url; i++) {
    const r = await client.get(url);
    first ??= r;
    all.push(...names(r.text));
    const next = r.text.match(/href="([^"]+)" rel="next"/);
    url = next ? (() => { const u = new URL(next[1].replace(/&amp;/g, "&"), BASE + url); return u.pathname + u.search; })() : null;
  }
  return { first, all };
}
const count = async (client, extra) => JSON.parse((await client.get(`/api/count?kind=artists&${q(extra)}`)).text).count;

test("a new artist is Music, and the Music tab saves each medium", async () => {
  const c = await newUser("medium");
  const art = await createArtist(c, { name: "Medium Default " + rnd(4) });
  assert.equal(medium(art.id), "music");
  const editor = await c.get(`/dashboard/artists/${art.id}/edit?tab=music`);
  assert.equal(editor.status, 200);
  for (const m of MEDIUMS) assert.match(editor.text, new RegExp(`<input type="radio" name="medium" value="${m}"`), m);
  assert.match(editor.text, /name="medium" value="music" checked/);
  for (const m of MEDIUMS) {
    const r = await c.post(`/dashboard/artists/${art.id}/edit/music`, { medium: m });
    assert.equal(r.status, 303, m);
    assert.equal(medium(art.id), m);
  }
  // an artist can also be made with a medium from the start
  const made = await createArtist(c, { name: "Medium Made " + rnd(4), medium: "comedy" });
  assert.equal(medium(made.id), "comedy");
});

test("a bad medium is refused on save and nothing changes", async () => {
  const c = await newUser("medium-bad");
  const art = await createArtist(c, { name: "Medium Bad " + rnd(4), medium: "theatre" });
  const bad = await c.post(`/dashboard/artists/${art.id}/edit/music`, { medium: "podcast", lineup: "band" });
  assert.equal(bad.status, 422);
  assert.match(stripTags(bad.text), /Pick one of the choices/);
  assert.equal(medium(art.id), "theatre");
  assert.equal(sql(`SELECT lineup FROM artists WHERE id = ${art.id}`)[0].lineup, "solo");
  const bad2 = await c.post("/dashboard/artists/new", { ...art.form, name: "Medium Bad Two " + rnd(4), medium: "<script>" });
  assert.equal(bad2.status, 422);
});

test("the profile shows the medium, and the card shows a chip only when it is not Music", async () => {
  const c = await newUser("medium-show");
  const tag = rnd(4);
  const comic = await createArtist(c, { name: "Medium Comic " + tag, medium: "comedy" });
  const band = await createArtist(c, { name: "Medium Band " + tag });
  const anon = new Client();
  assert.match(stripTags((await anon.get(`/a/${comic.slug}`)).text), /Comedy · Solo/);
  assert.match(stripTags((await anon.get(`/a/${band.slug}`)).text), /Music · Solo/);
  const comics = (await allPages(anon, `/artists?${q("&medium=comedy")}`)).first.text;
  const card = (html, name) => html.split("<article").find((a) => a.includes(`>${name}<`)) || "";
  assert.match(card(comics, comic.name), /<ul class="chips" aria-label="Medium"><li class="chip chip-artist">Comedy</);
  const music = await allPages(anon, `/artists?${q("&medium=music")}`);
  assert.ok(music.all.includes(band.name));
  assert.doesNotMatch(music.first.text, /aria-label="Medium"/, "no medium chip on a music card");
});

test("the medium filter, its chip, and the sheet count agree; a bad value is ignored", async () => {
  const c = await newUser("medium-filter");
  const tag = rnd(4);
  const mk = (m) => createArtist(c, { name: `Medium ${m} ${tag}`, place: "Montpelier, VT", medium: m, genres: ["Folk"] });
  const made = {};
  for (const m of MEDIUMS) made[m] = await mk(m);
  const anon = new Client();
  const all = await count(anon, "");
  for (const m of MEDIUMS) {
    const extra = `&medium=${m}`;
    const page = await anon.get(`/artists?${q(extra)}`);
    assert.equal(page.status, 200);
    const n = await count(anon, extra);
    assert.match(stripTags(page.text), new RegExp(`${n} artists? within`), m);
    const found = (await allPages(anon, `/artists?${q(extra)}`)).all;
    assert.equal(found.length, n, `${m} cards match the count`);
    assert.ok(found.includes(made[m].name), `${m} shows its artist`);
    for (const o of MEDIUMS) if (o !== m) assert.ok(!found.includes(made[o].name), `${m} hides ${o}`);
    // filled chip, the chosen radio, and the count on the Filters button
    assert.match(page.text, /class="fchip is-on" href="#fg-medium"/);
    assert.match(page.text, new RegExp(`name="medium" value="${m}" checked`));
    assert.ok(n < all, `${m} narrows the count`);
  }
  // combined with another filter, the count still equals the page
  const both = `&medium=comedy&genre=Folk`;
  assert.equal(await count(anon, both), (await allPages(anon, `/artists?${q(both)}`)).all.length);
  // no medium, or one that is not a medium: no filter, no filled chip
  for (const extra of ["", "&medium=", "&medium=podcast"]) {
    assert.equal(await count(anon, extra), all, extra);
    assert.doesNotMatch((await anon.get(`/artists?${q(extra)}`)).text, /class="fchip is-on" href="#fg-medium"/, extra);
  }
  // passing through is not filtered by medium
  const tour = await anon.get(`/passing-through?${q("&medium=comedy")}`);
  assert.equal(tour.status, 200);
});
