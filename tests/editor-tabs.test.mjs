// The tabbed profile editors: each tab saves only its own columns, ownership / origin / CSRF still hold, unknown tabs are refused.
import test from "node:test";
import assert from "node:assert/strict";
import { BASE, newUser, createArtist, createVenue, sql, stripTags, rnd, Client } from "./helpers.mjs";

const row = (table, id) => sql(`SELECT * FROM ${table} WHERE id = ${Number(id)}`)[0];
/** Columns that differ between two rows, ignoring updated_at. */
const diff = (a, b) => Object.keys(a).filter((k) => k !== "updated_at" && a[k] !== b[k]).sort();
const tabUrl = (kind, id, tab) => `/dashboard/${kind}s/${id}/edit${tab === "basics" ? "" : `?tab=${tab}`}`;
const post = (c, kind, id, tab, form, opts) => c.post(`/dashboard/${kind}s/${id}/edit/${tab}`, form, opts);

// What each tab posts, and which columns it is allowed to change.
const ARTIST = {
  basics: { form: { name: "Renamed Band", place: "Burlington, VT", genres: ["Blues", "Jazz"], bio: "A new bio, plain and honest.", accent: "pine", status: "active" }, cols: ["accent", "bio", "genres", "name", "place_id"] },
  music: { form: { lineup: "trio", set_length: "90", originals: "mix", embed1: "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC", website: "https://example.test/band", social: "https://example.test/social" }, cols: ["embeds", "lineup", "originals", "set_length", "social", "website"] },
  shows: { form: { payment: "guarantee", payment_min: "150", travel_radius: "100", needs_pa: "provided", needs_power: "1", needs_stay: "1" }, cols: ["all_ages", "needs_pa", "needs_power", "needs_stay", "payment", "payment_min", "travel_radius"] },
  contact: { form: { contact_method: "phone", contact_value: "802 555 0142" }, cols: ["contact_method", "contact_value"] },
};
const VENUE = {
  basics: { form: { name: "Renamed Parlor", place: "Burlington, VT", description: "A new description, plain and friendly.", status: "active" }, cols: ["description", "name", "place_id"] },
  space: { form: { type: "barn", capacity: "30-50", sound: "loud", offers: ["food", "stay"], access_note: "Two steps at the door.", private_address: "12 Maple Street" }, cols: ["access_note", "capacity", "offers", "private_address", "sound", "type"] },
  shows: { form: { formats: ["listening", "circle"], payment: "door", genres: ["Blues"] }, cols: ["all_ages", "formats", "genres", "payment"] },
  contact: { form: { contact_method: "phone", contact_value: "802 555 0143" }, cols: ["contact_method", "contact_value"] },
  alerts: { form: { alerts_on: "1", alert_radius: "100", alert_genres: ["Folk"] }, cols: ["alert_genres", "alert_radius", "alerts_on"] },
};

async function setup() {
  const c = await newUser("tabs");
  const art = await createArtist(c, { name: "Tab Band " + rnd(4), genres: ["Folk"], lineup: "solo", payment: "tips", embed1: "https://bandcamp.com/EmbeddedPlayer/album=1" });
  const ven = await createVenue(c, { name: "Tab Parlor " + rnd(4), genres: ["Folk"], formats: ["listening"], offers: ["parking"], access_note: "Level entry" });
  return { c, art, ven };
}

test("a tab save changes only that tab's columns (artist and venue)", async () => {
  const { c, art, ven } = await setup();
  for (const [kind, id, tabs, table] of [["artist", art.id, ARTIST, "artists"], ["venue", ven.id, VENUE, "venues"]]) {
    for (const [tab, { form, cols }] of Object.entries(tabs)) {
      const before = row(table, id);
      const r = await post(c, kind, id, tab, form);
      assert.equal(r.status, 303, `${kind} ${tab}: ${stripTags(r.text).slice(0, 200)}`);
      assert.equal(r.location, `${tabUrl(kind, id, tab)}${tab === "basics" ? "?" : "&"}notice=saved`, "saving a tab comes back to that tab");
      const after = row(table, id);
      const changed = diff(before, after);
      assert.deepEqual(changed, cols, `${kind} ${tab} changed exactly its own columns`);
    }
  }
  // the saved values are on the public pages
  const pub = await new Client().get(`/a/${art.slug}`);
  assert.match(stripTags(pub.text), /Renamed Band/);
  assert.match(pub.text, /Trio/);
});

test("a tab that is posted with missing fields never nulls the other tabs", async () => {
  const { c, art, ven } = await setup();
  const before = row("artists", art.id);
  // an empty music form: its own fields fall back to defaults, nothing else moves
  assert.equal((await post(c, "artist", art.id, "music", {})).status, 303);
  assert.deepEqual(diff(before, row("artists", art.id)).filter((k) => !["lineup", "set_length", "originals", "embeds", "website", "social"].includes(k)), []);
  const vBefore = row("venues", ven.id);
  assert.equal((await post(c, "venue", ven.id, "alerts", {})).status, 303);
  const vAfter = row("venues", ven.id);
  for (const k of ["name", "description", "private_address", "contact_value", "formats", "offers", "genres", "type", "capacity", "place_id", "image_id", "status"]) assert.equal(vAfter[k], vBefore[k], k);
});

test("a tab with a mistake is refused, shows the tab with the error, and saves nothing", async () => {
  const { c, art, ven } = await setup();
  const aBefore = row("artists", art.id);
  const bad = await post(c, "artist", art.id, "contact", { contact_method: "email", contact_value: "not an email" });
  assert.equal(bad.status, 422);
  assert.match(bad.text, /aria-current="page">Contact</);
  assert.match(stripTags(bad.text), /email address does not look right/);
  const bad2 = await post(c, "artist", art.id, "basics", { ...ARTIST.basics.form, place: "Nowheresville, ZZ" });
  assert.equal(bad2.status, 422);
  assert.deepEqual(diff(aBefore, row("artists", art.id)), []);
  const vBefore = row("venues", ven.id);
  const bad3 = await post(c, "venue", ven.id, "shows", { ...VENUE.shows.form, genres: ["Folk", "Jazz", "Blues", "Soul", "Celtic", "Rock", "Country", "Bluegrass", "Gospel"] });
  assert.equal(bad3.status, 422);
  assert.deepEqual(diff(vBefore, row("venues", ven.id)), []);
});

test("ownership: another member cannot open or save any tab, and nothing changes", async () => {
  const { art, ven } = await setup();
  const other = await newUser("tabsother");
  const aBefore = row("artists", art.id);
  const vBefore = row("venues", ven.id);
  for (const [kind, id, tabs] of [["artist", art.id, ARTIST], ["venue", ven.id, VENUE]]) {
    for (const [tab, { form }] of Object.entries(tabs)) {
      assert.equal((await other.get(tabUrl(kind, id, tab))).status, 404, `${kind} ${tab} page`);
      const r = await post(other, kind, id, tab, { ...form, name: "Hijacked", contact_value: "x@example.test" });
      assert.equal(r.status, 404, `${kind} ${tab} save`);
    }
  }
  assert.deepEqual(diff(aBefore, row("artists", art.id)), []);
  assert.deepEqual(diff(vBefore, row("venues", ven.id)), []);
  // signed out
  const anon = new Client();
  assert.equal((await anon.get(tabUrl("artist", art.id, "music"))).status, 303);
  assert.ok([401, 403].includes((await post(anon, "artist", art.id, "music", { lineup: "band" }, { csrf: false })).status));
});

test("origin and CSRF are still enforced on every tab", async () => {
  const { c, art, ven } = await setup();
  const other = await newUser("tabscsrf");
  const aBefore = row("artists", art.id);
  const vBefore = row("venues", ven.id);
  for (const [kind, id, tabs] of [["artist", art.id, ARTIST], ["venue", ven.id, VENUE]]) {
    for (const [tab, { form }] of Object.entries(tabs)) {
      const where = `${kind} ${tab}`;
      assert.equal((await post(c, kind, id, tab, form, { origin: "https://evil.example" })).status, 403, where + " foreign origin");
      assert.equal((await post(c, kind, id, tab, form, { origin: null })).status, 403, where + " no origin");
      assert.equal((await post(c, kind, id, tab, form, { csrf: false })).status, 403, where + " no token");
      assert.equal((await post(c, kind, id, tab, { ...form, _csrf: "nope" })).status, 403, where + " wrong token");
      assert.equal((await post(c, kind, id, tab, { ...form, _csrf: await other.csrf() })).status, 403, where + " someone else's token");
    }
  }
  assert.deepEqual(diff(aBefore, row("artists", art.id)), []);
  assert.deepEqual(diff(vBefore, row("venues", ven.id)), []);
});

test("an unknown tab is refused, for the page and for the save", async () => {
  const { c, art, ven } = await setup();
  const aBefore = row("artists", art.id);
  for (const t of ["nope", "alerts", "constructor", "__proto__", "BASICS", "../x"]) {
    assert.equal((await c.get(`/dashboard/artists/${art.id}/edit?tab=${encodeURIComponent(t)}`)).status, 404, "artist page " + t);
    if (t !== "alerts") assert.equal((await c.get(`/dashboard/venues/${ven.id}/edit?tab=${encodeURIComponent(t)}`)).status, 404, "venue page " + t);
  }
  for (const t of ["nope", "alerts", "constructor", "toString", "hasOwnProperty"]) {
    assert.equal((await post(c, "artist", art.id, t, { name: "Nope Band", place: "Montpelier, VT" })).status, 404, "artist save " + t);
  }
  assert.equal((await post(c, "venue", ven.id, "music", { name: "Nope" })).status, 404);
  assert.deepEqual(diff(aBefore, row("artists", art.id)), []);
});

test("every tab renders: tab row, current tab marked, its own fields only, preview and Preview button", async () => {
  const { c, art, ven } = await setup();
  const fieldsOn = { // a field that should be on this tab and not on the others
    artist: { basics: "bio", music: "embed1", shows: "payment", contact: "contact_value" },
    venue: { basics: "description", space: "private_address", shows: "formats", contact: "contact_value", alerts: "alert_radius" },
  };
  for (const [kind, id, tabs] of [["artist", art.id, ARTIST], ["venue", ven.id, VENUE]]) {
    for (const tab of Object.keys(tabs)) {
      const r = await c.get(tabUrl(kind, id, tab));
      assert.equal(r.status, 200, `${kind} ${tab}`);
      assert.match(r.text, /<nav class="editor-tabs" aria-label="Profile sections">/);
      assert.equal((r.text.match(/aria-current="page"/g) || []).length >= 1, true);
      assert.match(r.text, new RegExp(`class="editor-tab is-current" href="${tabUrl(kind, id, tab).replace("?", "\\?")}"[^>]*aria-current="page"`));
      assert.match(r.text, new RegExp(`<form class="editor-form" method="post" action="/dashboard/${kind}s/${id}/edit/${tab}"`));
      for (const [t2, name] of Object.entries(fieldsOn[kind])) {
        assert.equal(new RegExp(`<(input|textarea|select)[^>]*name="${name}"`).test(r.text), t2 === tab, `${kind} ${tab}: field ${name} ${t2 === tab ? "is" : "is not"} here`);
      }
      assert.match(r.text, /id="editor-preview"/);
      assert.match(r.text, /data-preview-toggle[^>]*>Preview</);
      // every tab link goes to the other tabs
      for (const other of Object.keys(tabs)) assert.match(r.text, new RegExp(`href="${tabUrl(kind, id, other).replace("?", "\\?")}"`));
    }
  }
  // the touring alerts tab carries the #alerts anchor
  assert.match((await c.get(tabUrl("venue", ven.id, "alerts"))).text, /<div id="alerts">/);
  // the public link under the name, and the photo Edit pill, are on Basics
  const basics = (await c.get(tabUrl("artist", art.id, "basics"))).text;
  assert.match(basics, new RegExp(`pocketvenues\\.com/a/<span data-slug-saved>${art.slug}</span>`));
  // a saved profile's link never follows the name; the note that says so waits hidden for the typing
  assert.match(basics, /data-slug-kept aria-live="polite"><span hidden> A new name keeps this link/);
  assert.doesNotMatch(basics, /data-slug-out/);
  assert.match(basics, /<label class="edit-pill" for="photo">/);
  assert.match(basics, /id="photo"/);
  assert.match((await c.get(tabUrl("venue", ven.id, "basics"))).text, new RegExp(`pocketvenues\\.com/v/<span data-slug-saved>${ven.slug}</span>`));
});

test("a new profile saves Basics first; the other tabs are locked until it exists", async () => {
  const c = await newUser("tabsnew");
  const page = await c.get("/dashboard/artists/new");
  assert.equal(page.status, 200);
  assert.match(page.text, /editor-tab is-current" aria-current="page">Basics</);
  assert.equal((page.text.match(/editor-tab is-locked/g) || []).length, 3);
  assert.doesNotMatch(page.text, /\?tab=/);
  assert.match(page.text, /data-slug-source/);
  assert.match(page.text, /pocketvenues\.com\/a\/<span data-slug-out>your-name<\/span>/);
  const name = "Basics First " + rnd(4);
  const r = await c.post("/dashboard/artists/new", { name, place: "Montpelier, VT", genres: ["Folk"], bio: "Only the basics so far, and that is fine for a first save." });
  assert.equal(r.status, 303, stripTags(r.text).slice(0, 200));
  const id = r.location.match(/\/dashboard\/artists\/(\d+)\/edit\?tab=music&notice=created/)?.[1];
  assert.ok(id, "opens the next tab: " + r.location);
  const a = row("artists", id);
  assert.equal(a.lineup, "solo");
  assert.equal(a.payment, "tips");
  assert.equal(a.embeds, "[]");
  assert.equal((await c.get(tabUrl("artist", id, "music"))).status, 200);
  // venue: same
  const vr = await c.post("/dashboard/venues/new", { name: "Basics First Parlor " + rnd(4), place: "Montpelier, VT", description: "A room with a few chairs, just the basics for now." });
  assert.equal(vr.status, 303, stripTags(vr.text).slice(0, 200));
  assert.match(vr.location, /\/dashboard\/venues\/\d+\/edit\?tab=space&notice=created/);
  const vp = await c.get("/dashboard/venues/new");
  assert.equal((vp.text.match(/editor-tab is-locked/g) || []).length, 4);
});

test("the old single-form post still works and never wipes a tab it did not carry", async () => {
  const { c, art, ven } = await setup();
  const before = row("artists", art.id);
  // only the Basics fields: nothing else may move
  const r = await c.post(`/dashboard/artists/${art.id}/edit`, { name: "Legacy Band", place: "Montpelier, VT", genres: ["Folk"], bio: "Just the basics from an old client." });
  assert.equal(r.status, 303);
  assert.deepEqual(diff(before, row("artists", art.id)), ["bio", "name"]);
  const vb = row("venues", ven.id);
  const vr = await c.post(`/dashboard/venues/${ven.id}/edit`, { contact_method: "email", contact_value: "legacy@example.test" });
  assert.equal(vr.status, 303);
  assert.deepEqual(diff(vb, row("venues", ven.id)), ["contact_value"]);
});

test("old #alerts links are gone: the dashboard links straight to the Touring alerts tab", async () => {
  const c = await newUser("tabsalerts");
  const ven = await createVenue(c, { name: "Alerts Parlor " + rnd(4) });
  const dash = (await c.get(`/dashboard?profile=v:${ven.id}`)).text;
  assert.match(dash, new RegExp(`href="/dashboard/venues/${ven.id}/edit\\?tab=alerts"`));
  assert.doesNotMatch(dash, /#alerts/);
});

test("the owner sees an Edit link per section on their own profile; nobody else does", async () => {
  const { c, art, ven } = await setup();
  const mine = (await c.get(`/a/${art.slug}`)).text;
  for (const tab of ["basics", "music", "shows", "contact"]) assert.match(mine, new RegExp(`class="edit-link" href="${tabUrl("artist", art.id, tab).replace("?", "\\?")}"`), "artist " + tab);
  const vmine = (await c.get(`/v/${ven.slug}`)).text;
  for (const tab of ["basics", "space", "shows", "contact", "alerts"]) assert.match(vmine, new RegExp(`class="edit-link" href="${tabUrl("venue", ven.id, tab).replace("?", "\\?")}"`), "venue " + tab);
  const other = await newUser("tabsviewer");
  for (const [who, client] of [["stranger", new Client()], ["another member", other]]) {
    for (const u of [`/a/${art.slug}`, `/v/${ven.slug}`]) {
      const t = (await client.get(u)).text;
      assert.doesNotMatch(t, /edit-link|\/edit\?tab=|\/edit"/, `${who} sees no edit links on ${u}`);
    }
  }
});
