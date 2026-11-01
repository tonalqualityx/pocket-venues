import test from "node:test";
import assert from "node:assert/strict";
import { newUser, createArtist, createVenue, createTour, artistForm, venueForm, stripTags, rnd, future, Client } from "./helpers.mjs";

const words = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");

test("artist: create, edit, hide, show, delete", async () => {
  const c = await newUser("artist");
  const a = await createArtist(c, { name: "Pocket Test Band " + rnd(4), genres: ["Folk", "Jazz"], bio: "We play kitchens and barns, mostly on weekends. We bring our own amp." });
  assert.ok(a.slug);
  const pub = await new Client().get(`/a/${a.slug}`);
  assert.equal(pub.status, 200);
  assert.match(stripTags(pub.text), new RegExp(a.name));
  assert.match(pub.text, /Montpelier, VT/);
  assert.match(pub.text, /Email verified/);
  assert.match(pub.text, /Member since/);

  // edit
  const edit = await c.get(`/dashboard/artists/${a.id}/edit`);
  assert.equal(edit.status, 200);
  const r = await c.post(`/dashboard/artists/${a.id}/edit`, { ...a.form, bio: "A brand new bio that is still honest and short.", genres: ["Blues"], lineup: "duo", status: "active" });
  assert.equal(r.status, 303);
  const pub2 = await new Client().get(`/a/${a.slug}`);
  assert.match(pub2.text, /A brand new bio/);
  assert.match(pub2.text, /Blues/);

  // hide -> public 404, owner still sees it, not in search
  const hide = await c.post(`/dashboard/artists/${a.id}/hide`, { status: "hidden" });
  assert.equal(hide.status, 303);
  assert.equal((await new Client().get(`/a/${a.slug}`)).status, 404);
  const own = await c.get(`/a/${a.slug}`);
  assert.equal(own.status, 200);
  assert.match(own.text, /hidden/i);
  const search = await new Client().get(`/artists?near=${encodeURIComponent("Montpelier, VT")}&radius=10`);
  assert.equal(search.text.includes(a.name), false, "hidden profile not in search");

  const show = await c.post(`/dashboard/artists/${a.id}/hide`, { status: "active" });
  assert.equal(show.status, 303);
  assert.equal((await new Client().get(`/a/${a.slug}`)).status, 200);

  // delete needs the confirm box
  const noConfirm = await c.post(`/dashboard/artists/${a.id}/delete`, {});
  assert.equal(noConfirm.status, 303);
  assert.equal((await new Client().get(`/a/${a.slug}`)).status, 200, "not deleted without confirm");
  const del = await c.post(`/dashboard/artists/${a.id}/delete`, { confirm: "1" });
  assert.equal(del.status, 303);
  assert.equal((await new Client().get(`/a/${a.slug}`)).status, 404);
});

test("venue: create, edit, hide, delete, and slugs stay unique", async () => {
  const c = await newUser("venue");
  const name = "Quiet Parlor " + rnd(4);
  const v = await createVenue(c, { name, description: "Our front room holds twelve folding chairs and one old piano that is mostly in tune." });
  const v2 = await createVenue(c, { name });
  assert.notEqual(v.slug, v2.slug);
  const pub = await new Client().get(`/v/${v.slug}`);
  assert.equal(pub.status, 200);
  assert.match(pub.text, /Exact address is shared only after you both agree/);
  const r = await c.post(`/dashboard/venues/${v.id}/edit`, { ...v.form, description: "Changed description, just as plain as before and just as friendly.", capacity: "20-30", status: "active" });
  assert.equal(r.status, 303);
  assert.match((await new Client().get(`/v/${v.slug}`)).text, /Changed description/);
  assert.equal((await c.post(`/dashboard/venues/${v.id}/hide`, { status: "hidden" })).status, 303);
  assert.equal((await new Client().get(`/v/${v.slug}`)).status, 404);
  assert.equal((await c.post(`/dashboard/venues/${v.id}/hide`, { status: "active" })).status, 303);
  assert.equal((await new Client().get(`/v/${v.slug}`)).status, 200);
  assert.equal((await c.post(`/dashboard/venues/${v.id}/delete`, { confirm: "1" })).status, 303);
  assert.equal((await new Client().get(`/v/${v.slug}`)).status, 404);
});

test("tour: create, edit, hide, delete; needs two future stops", async () => {
  const c = await newUser("tour");
  const a = await createArtist(c);
  const tour = await createTour(c, a.id, { stops: [{ place: "Burlington, VT", from: future(30), to: future(31) }, { place: "Northampton, MA", from: future(40), flex: true }] });
  const page = await new Client().get(`/t/${tour.id}`);
  assert.equal(page.status, 200);
  assert.match(page.text, /Burlington, VT/);
  assert.match(page.text, /Northampton, MA/);
  assert.match(page.text, /Dates flexible/);
  const profile = await new Client().get(`/a/${a.slug}`);
  assert.match(profile.text, /Passing through/);
  assert.match(profile.text, new RegExp(`/t/${tour.id}`));

  // one stop is not a tour
  const one = await c.post("/dashboard/tours/new", { artist: a.id, title: "One stop", notes: "", ...{ nstops: "2", s0_place: "Burlington, VT", s0_from: future(10), s0_to: future(10) } });
  assert.equal(one.status, 422);
  assert.match(one.text, /at least two stops/i);
  // past date refused
  const past = await c.post("/dashboard/tours/new", { artist: a.id, title: "Past", notes: "", nstops: "3", s0_place: "Burlington, VT", s0_from: "2020-01-01", s0_to: "2020-01-02", s1_place: "Albany, NY", s1_from: future(10), s1_to: future(11) });
  assert.equal(past.status, 422);
  assert.match(past.text, /has passed/);
  // unknown town refused
  const bad = await c.post("/dashboard/tours/new", { artist: a.id, title: "Bad", notes: "", nstops: "3", s0_place: "Nowheresville, ZZ", s0_from: future(10), s0_to: future(11), s1_place: "Albany, NY", s1_from: future(12), s1_to: future(13) });
  assert.equal(bad.status, 422);
  assert.match(bad.text, /could not find that town/i);

  // edit: change title, drop a stop, add a stop
  const edit = await c.get(`/dashboard/tours/${tour.id}/edit`);
  assert.equal(edit.status, 200);
  const ids = [...edit.text.matchAll(/name="s(\d)_id" value="(\d+)"/g)].map((m) => ({ i: m[1], id: m[2] }));
  assert.equal(ids.length, 2);
  const upd = await c.post(`/dashboard/tours/${tour.id}/edit`, {
    title: "Renamed Run", notes: "New notes", draw: "25+", ask_lineup: "solo", ask_set_length: "60", ask_pay: "tips", status: "live", nstops: "4",
    s0_id: ids[0].id, s0_place: "Burlington, VT", s0_from: future(30), s0_to: future(31),
    s1_place: "Albany, NY", s1_from: future(50), s1_to: future(51),
    s2_place: "Hudson, NY", s2_from: future(52), s2_to: future(53),
  });
  assert.equal(upd.status, 303);
  const after = await new Client().get(`/t/${tour.id}`);
  assert.match(after.text, /Renamed Run/);
  assert.equal(after.text.includes("Northampton, MA"), false, "dropped stop gone");
  assert.match(after.text, /Albany, NY/);

  // hide / show
  assert.equal((await c.post(`/dashboard/tours/${tour.id}/hide`, { status: "hidden" })).status, 303);
  assert.equal((await new Client().get(`/t/${tour.id}`)).status, 404);
  assert.equal((await c.get(`/t/${tour.id}`)).status, 200, "owner can still open a hidden tour");
  const stopsPage = await new Client().get(`/passing-through?near=${encodeURIComponent("Burlington, VT")}&radius=50`);
  assert.equal(stopsPage.text.includes("Renamed Run"), false);
  assert.equal((await c.post(`/dashboard/tours/${tour.id}/hide`, { status: "live" })).status, 303);
  assert.equal((await new Client().get(`/t/${tour.id}`)).status, 200);

  // delete
  assert.equal((await c.post(`/dashboard/tours/${tour.id}/delete`, { confirm: "1" })).status, 303);
  assert.equal((await new Client().get(`/t/${tour.id}`)).status, 404);
});

test("word limits: bio and description are capped at 200 words, tour notes at 500 characters", async () => {
  const c = await newUser("limits");
  const ok = await c.post("/dashboard/artists/new", artistForm({ bio: words(200) }));
  assert.equal(ok.status, 303, "exactly 200 words is fine");
  const over = await c.post("/dashboard/artists/new", artistForm({ bio: words(201) }));
  assert.equal(over.status, 422);
  assert.match(stripTags(over.text), /201 words\. The limit is 200/);
  assert.match(over.text, /word0 word1/, "what you typed is kept");
  const vOver = await c.post("/dashboard/venues/new", venueForm({ description: words(201) }));
  assert.equal(vOver.status, 422);
  assert.match(stripTags(vOver.text), /limit is 200/);
  assert.equal((await c.post("/dashboard/venues/new", venueForm({ description: words(200) }))).status, 303);

  const a = await createArtist(c);
  const longNotes = "x".repeat(501);
  const tour = await c.post("/dashboard/tours/new", { artist: a.id, title: "Notes", notes: longNotes, nstops: "3", s0_place: "Burlington, VT", s0_from: future(10), s0_to: future(11), s1_place: "Albany, NY", s1_from: future(12), s1_to: future(13) });
  assert.equal(tour.status, 422);
  assert.match(stripTags(tour.text), /at most 500 characters/);

  // required fields and genre count
  const noGenre = await c.post("/dashboard/artists/new", artistForm({ genres: [] }));
  assert.equal(noGenre.status, 422);
  const six = await c.post("/dashboard/artists/new", artistForm({ genres: ["Folk", "Jazz", "Blues", "Soul", "Celtic", "Rock"] }));
  assert.equal(six.status, 422);
  const noContact = await c.post("/dashboard/artists/new", artistForm({ contact_value: "" }));
  assert.equal(noContact.status, 422);
  const badEmail = await c.post("/dashboard/artists/new", artistForm({ contact_value: "nope" }));
  assert.equal(badEmail.status, 422);
  const badPlace = await c.post("/dashboard/artists/new", artistForm({ place: "Nowheresville, ZZ" }));
  assert.equal(badPlace.status, 422);
  const badUrl = await c.post("/dashboard/artists/new", artistForm({ website: "javascript:alert(1)" }));
  assert.equal(badUrl.status, 422);
});

test("dashboard shows every profile the user owns and an empty state for a new user", async () => {
  const c = await newUser("multi");
  const empty = await c.get("/dashboard");
  assert.match(stripTags(empty.text), /Your profile is not live yet/);
  const a = await createArtist(c);
  const v = await createVenue(c);
  const d = await c.get("/dashboard");
  assert.match(d.text, new RegExp(a.name));
  assert.match(d.text, new RegExp(v.name));
  assert.match(d.text, /Add/);
});
