// Stepped onboarding (plan 6.10): the welcome step, one question per screen, the draft that only its owner sees,
// the safety step that publishes it, "You're in", the Both path, and the onboarded_at migration.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { BASE, ROOT, Client, newUser, adminUser, createArtist, createVenue, createTour, future, sql, stripTags, rnd } from "./helpers.mjs";

const draftId = (loc, kind) => {
  const m = String(loc || "").match(new RegExp(`^/welcome/${kind}/(\\d+)/`));
  return m ? Number(m[1]) : null;
};
const row = (table, id) => sql(`SELECT * FROM ${table} WHERE id = ${id}`)[0];

/** A brand-new account at the welcome step, signed in. */
async function fresh(label) {
  const c = new Client();
  c.email = `${label}-${rnd(8)}@example.test`;
  const { location } = await c.signIn(c.email);
  assert.equal(location, "/welcome");
  return c;
}

/** Walk the artist steps from the name step to the safety step. Returns the draft id and slug. */
async function artistSteps(c, { name, place = "Montpelier, VT", genres = ["Folk"], track = "", photo = null } = {}) {
  const r = await c.post("/welcome/artist", { name, place });
  assert.equal(r.status, 303, stripTags(r.text).slice(0, 300));
  const id = draftId(r.location, "artist");
  assert.ok(id, "the first step makes a draft: " + r.location);
  assert.equal(r.location, `/welcome/artist/${id}/genres`);
  assert.equal((await c.post(`/welcome/artist/${id}/genres`, { genres })).location, `/welcome/artist/${id}/track`);
  assert.equal((await c.post(`/welcome/artist/${id}/track`, { embed1: track })).location, `/welcome/artist/${id}/photo`);
  const ph = photo ? await c.postMultipart(`/welcome/artist/${id}/photo`, { photo }) : await c.post(`/welcome/artist/${id}/photo`, {});
  assert.equal(ph.location, `/welcome/artist/${id}/preview`);
  return { id, slug: row("artists", id).slug };
}

async function venueSteps(c, { name, place = "Montpelier, VT" } = {}) {
  const r = await c.post("/welcome/venue", { name, place });
  assert.equal(r.status, 303, stripTags(r.text).slice(0, 300));
  const id = draftId(r.location, "venue");
  assert.equal(r.location, `/welcome/venue/${id}/space`);
  assert.equal((await c.post(`/welcome/venue/${id}/space`, { type: "barn", capacity: "20-30" })).location, `/welcome/venue/${id}/sound`);
  assert.equal((await c.post(`/welcome/venue/${id}/sound`, { sound: "amplified", offers: ["food", "parking"] })).location, `/welcome/venue/${id}/photo`);
  assert.equal((await c.post(`/welcome/venue/${id}/photo`, {})).location, `/welcome/venue/${id}/preview`);
  return { id, slug: row("venues", id).slug };
}

test("welcome asks the name, 18+ and What brings you here? as three cards, with progress dots", async () => {
  const c = await fresh("onb-welcome");
  const w = await c.get("/welcome");
  assert.equal(w.status, 200);
  const text = stripTags(w.text);
  assert.match(text, /What brings you here\?/);
  for (const [v, label] of [["play", "I play"], ["host", "I host"], ["both", "Both"]]) {
    assert.match(w.text, new RegExp(`class="role-card"><input type="radio" name="role" value="${v}"`), v);
    assert.ok(text.includes(label), label);
  }
  assert.match(text, /I am 18 or older/);
  assert.match(text, /Step 1 of 7/);
  assert.equal((w.text.match(/class="onb-dot[ "]/g) || []).length, 7, "seven dots: about you plus six steps");
  assert.match(w.text, /aria-current="step"/);
  assert.match(w.text, />Back</);
  assert.match(w.text, />Continue</);
  // 18+ is still required, and the role picks the path
  const no18 = await c.post("/welcome", { display_name: "Onb Welcome", role: "host" });
  assert.equal(no18.status, 422);
  assert.match(no18.text, /18 and older/);
  assert.match(no18.text, /value="host" checked/, "the choice survives an error");
  const ok = await c.post("/welcome", { display_name: "Onb Welcome", role: "host", adult: "1" });
  assert.equal(ok.location, "/welcome/venue");
  // until a profile is published, /welcome stays open and signing in comes back to it
  assert.equal((await c.get("/welcome")).status, 200);
  assert.equal(sql(`SELECT onboarded_at FROM users WHERE email = '${c.email}'`)[0].onboarded_at, null);
});

test("artist path: one question per screen, Back and Continue on every step, Skip on track and photo, draft until the safety step", async () => {
  const c = await fresh("onb-artist");
  await c.post("/welcome", { display_name: "Onb Artist", role: "play", adult: "1" });
  const start = await c.get("/welcome/artist");
  assert.equal(start.status, 200);
  assert.match(stripTags(start.text), /Step 2 of 7/);
  assert.match(start.text, /href="\/welcome">Back</, "the first step goes back to the welcome step");

  // the name step checks the town, like the editor
  const badTown = await c.post("/welcome/artist", { name: "X", place: "Nowhere Special, ZZ" });
  assert.equal(badTown.status, 422);
  assert.match(stripTags(badTown.text), /could not find that town/);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM artists a JOIN users u ON u.id = a.user_id WHERE u.email = '${c.email}'`)[0].n, 0, "nothing saved on an error");

  const name = "Onb Artist " + rnd(5);
  const r = await c.post("/welcome/artist", { name, place: "Montpelier, VT" });
  const id = draftId(r.location, "artist");
  const d = row("artists", id);
  assert.equal(d.status, "draft");
  assert.equal(d.name, name);
  assert.equal(d.contact_value, c.email, "contact starts as the account email, as in the editor");

  const steps = ["name", "genres", "track", "photo", "preview", "safety"];
  for (const [i, step] of steps.entries()) {
    const p = await c.get(`/welcome/artist/${id}/${step}`);
    assert.equal(p.status, 200, step);
    const t = stripTags(p.text);
    assert.match(t, new RegExp(`Step ${i + 2} of 7`), step);
    assert.match(p.text, />Back</, `${step} has Back`);
    assert.match(p.text, step === "safety" ? />Publish and continue</ : />Continue</, `${step} has Continue`);
    assert.match(p.text, /aria-current="step"/, step);
    if (step === "track" || step === "photo") assert.match(p.text, />Skip</, `${step} has Skip`);
    if (i > 0) assert.match(p.text, new RegExp(`href="/welcome/artist/${id}/${steps[i - 1]}">Back<`), `${step} Back goes to ${steps[i - 1]}`);
  }

  // genres: tap-to-pick chips, 1 to 5
  const g = await c.get(`/welcome/artist/${id}/genres`);
  assert.match(g.text, /class="choice tone-artist"><input type="checkbox" name="genres" value="Folk"/);
  assert.equal((await c.post(`/welcome/artist/${id}/genres`, {})).status, 422);
  assert.equal((await c.post(`/welcome/artist/${id}/genres`, { genres: ["Folk", "Jazz", "Blues", "Rock", "Pop", "Soul"] })).status, 422);
  assert.equal((await c.post(`/welcome/artist/${id}/genres`, { genres: ["Folk", "Americana"] })).location, `/welcome/artist/${id}/track`);
  assert.deepEqual(JSON.parse(row("artists", id).genres), ["Folk", "Americana"]);

  // track: a bad link is refused, a good one is kept, Skip moves on
  assert.equal((await c.post(`/welcome/artist/${id}/track`, { embed1: "https://evil.example/x" })).status, 422);
  assert.equal((await c.post(`/welcome/artist/${id}/track`, { embed1: "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC" })).location, `/welcome/artist/${id}/photo`);
  assert.equal(JSON.parse(row("artists", id).embeds).length, 1);
  assert.match((await c.get(`/welcome/artist/${id}/track`)).text, new RegExp(`href="/welcome/artist/${id}/photo">Skip<`));

  // photo: Continue with no file is the same as Skip, and leaves the placeholder
  assert.match(stripTags((await c.get(`/welcome/artist/${id}/photo`)).text), /placeholder/);
  assert.equal((await c.post(`/welcome/artist/${id}/photo`, {})).location, `/welcome/artist/${id}/preview`);
  assert.equal(row("artists", id).image_id, null);

  // preview: the card as it shows in search, still a draft
  const pv = await c.get(`/welcome/artist/${id}/preview`);
  assert.match(pv.text, /How your card looks in search/);
  assert.ok(stripTags(pv.text).includes(name));
  assert.match(pv.text, new RegExp(`href="/welcome/artist/${id}/safety"[^>]*>Continue<`));
  assert.equal((await c.post(`/welcome/artist/${id}/preview`, {})).status, 404, "the preview has nothing to post");

  // safety: four lines from /safety and a checkbox; without it nothing is published
  const sf = await c.get(`/welcome/artist/${id}/safety`);
  assert.equal((sf.text.match(/<ul class="onb-safety">([\s\S]*?)<\/ul>/)[1].match(/<li>/g) || []).length, 4);
  const guide = stripTags((await c.get("/safety")).text);
  for (const m of sf.text.match(/<ul class="onb-safety">([\s\S]*?)<\/ul>/)[1].matchAll(/<strong>([^<]+)<\/strong>/g)) assert.ok(guide.includes(m[1]), `"${m[1]}" is on /safety`);
  assert.match(sf.text, /href="\/safety"/);
  const noBox = await c.post(`/welcome/artist/${id}/safety`, {});
  assert.equal(noBox.status, 422);
  assert.equal(row("artists", id).status, "draft");

  const pub = await c.post(`/welcome/artist/${id}/safety`, { safety_ok: "1" });
  assert.equal(pub.location, "/welcome/done");
  assert.equal(row("artists", id).status, "active");
  assert.ok(sql(`SELECT onboarded_at FROM users WHERE email = '${c.email}'`)[0].onboarded_at, "onboarded once published");

  // You're in: three next things
  const done = await c.get("/welcome/done");
  const dt = stripTags(done.text);
  assert.match(dt, /You're in/);
  assert.ok(dt.includes(name));
  for (const t of ["Look around", "Invite someone", "Set up alerts"]) assert.ok(dt.includes(t), t);
  assert.match(done.text, /href="\/venues"/);
  assert.match(done.text, /href="\/invites"/);
  assert.match(done.text, /href="\/account\/notifications"/, "an artist's alerts are their email settings");

  // a published profile leaves the steps; welcome is closed; the next sign-in goes to the dashboard
  assert.equal((await c.get(`/welcome/artist/${id}/genres`)).location, `/dashboard?profile=a:${id}`);
  assert.equal((await c.get("/welcome")).location, "/dashboard");
  const again = new Client();
  const { location } = await again.signIn(c.email);
  assert.equal(location, "/dashboard");
});

test("Both: the venue path follows the artist profile, then You're in offers the venue's touring alerts", async () => {
  const c = await fresh("onb-both");
  assert.equal((await c.post("/welcome", { display_name: "Onb Both", role: "both", adult: "1" })).location, "/welcome/artist");
  const a = await artistSteps(c, { name: "Onb Both Artist " + rnd(5) });
  const pub = await c.post(`/welcome/artist/${a.id}/safety`, { safety_ok: "1" });
  assert.equal(pub.location, "/welcome/venue?notice=artist_live", "Both goes on to the venue path");
  const vstart = await c.get(pub.location);
  assert.match(stripTags(vstart.text), /Your artist profile is live/);
  assert.match(stripTags(vstart.text), /What is your space called\?/);
  // Back from the first venue step stays in the steps: /welcome is still open, and Continue comes back to the space
  assert.match(vstart.text, /href="\/welcome">Back</);
  const back = await c.get("/welcome");
  assert.equal(back.status, 200, "welcome stays open while the space is still to come");
  assert.match(back.text, /value="both" checked/);
  assert.equal((await c.post("/welcome", { display_name: "Onb Both", role: "both", adult: "1" })).location, "/welcome/venue", "never a second artist profile");

  const vname = "Onb Both Room " + rnd(5);
  const v = await venueSteps(c, { name: vname });
  const vr = row("venues", v.id);
  assert.equal(vr.status, "draft");
  assert.equal(vr.type, "barn");
  assert.equal(vr.capacity, "20-30");
  assert.equal(vr.sound, "amplified");
  assert.deepEqual(JSON.parse(vr.offers), ["food", "parking"]);
  for (const [i, step] of ["name", "space", "sound", "photo", "preview", "safety"].entries()) {
    const p = await c.get(`/welcome/venue/${v.id}/${step}`);
    assert.equal(p.status, 200, step);
    assert.match(stripTags(p.text), new RegExp(`Step ${i + 2} of 7`), step);
    assert.match(p.text, />Back</, step);
    assert.match(p.text, step === "safety" ? />Publish and continue</ : />Continue</, step);
  }
  assert.match((await c.get(`/welcome/venue/${v.id}/photo`)).text, />Skip</);
  // the venue's safety lines are the host's
  assert.match(stripTags((await c.get(`/welcome/venue/${v.id}/safety`)).text), /Hold your address back\./);
  assert.equal((await c.post(`/welcome/venue/${v.id}/safety`, { safety_ok: "1" })).location, "/welcome/done");
  assert.equal(row("venues", v.id).status, "active");
  const done = await c.get("/welcome/done");
  assert.ok(stripTags(done.text).includes(vname));
  assert.match(done.text, new RegExp(`href="/dashboard/venues/${v.id}/edit\\?tab=alerts"`));
  assert.equal((await c.get("/welcome")).location, "/dashboard", "once the space is live too, welcome is closed");
});

test("steps belong to their owner: another member, a published profile and a bad step all get turned away", async () => {
  const c = await fresh("onb-owner");
  await c.post("/welcome", { display_name: "Onb Owner", role: "play", adult: "1" });
  const a = await artistSteps(c, { name: "Onb Owner Draft " + rnd(5) });
  const other = await newUser("onb-other");
  assert.equal((await other.get(`/welcome/artist/${a.id}/genres`)).status, 404);
  assert.equal((await other.post(`/welcome/artist/${a.id}/genres`, { genres: ["Jazz"] })).status, 404);
  assert.equal((await other.post(`/welcome/artist/${a.id}/safety`, { safety_ok: "1" })).status, 404);
  assert.equal(row("artists", a.id).status, "draft");
  // an admin does not see the draft on the member's page either
  const admin = await adminUser();
  const uid = sql(`SELECT id FROM users WHERE email = '${c.email}'`)[0].id;
  const am = await admin.get(`/admin/members/${uid}`);
  assert.equal(am.status, 200);
  assert.ok(!am.text.includes(`/a/${a.slug}`), "no draft on the admin member page");
  assert.match(stripTags(am.text), /No profiles yet/);
  assert.equal((await c.get(`/welcome/artist/${a.id}/nope`)).status, 404);
  assert.equal((await c.get(`/welcome/venue/${a.id}/space`)).status, 404, "an artist id is not a venue");
  assert.equal((await c.get(`/welcome/band`)).status, 404);
  // GET /welcome/artist resumes the draft
  assert.equal((await c.get("/welcome/artist")).location, `/welcome/artist/${a.id}/name`);
  // the dashboard shows it as a draft and links to finish it; the hide button cannot publish it
  const dash = stripTags((await c.get(`/dashboard?profile=a:${a.id}`)).text);
  assert.match(dash, /Draft, only you can see it/);
  assert.match(dash, /Finish and publish/);
  assert.equal((await c.post(`/dashboard/artists/${a.id}/hide`, { status: "active" })).location, `/welcome/artist/${a.id}/safety`);
  assert.equal(row("artists", a.id).status, "draft");
  // saving the editor's Basics tab keeps it a draft
  const ed = await c.get(`/dashboard/artists/${a.id}/edit`);
  assert.match(stripTags(ed.text), /This profile is a draft/);
  const save = await c.post(`/dashboard/artists/${a.id}/edit/basics`, { name: "Onb Owner Draft Two", place: "Montpelier, VT", genres: ["Folk"], bio: "A short honest bio.", accent: "clay", status: "active" });
  assert.equal(save.status, 303, stripTags(save.text).slice(0, 200));
  assert.equal(row("artists", a.id).status, "draft");
  // a missing genre sends the safety step back to the genres step
  sql(`UPDATE artists SET genres = '[]' WHERE id = ${a.id}`);
  assert.equal((await c.post(`/welcome/artist/${a.id}/safety`, { safety_ok: "1" })).location, `/welcome/artist/${a.id}/genres?missing=1`);
  assert.equal(row("artists", a.id).status, "draft");
  assert.match(stripTags((await c.get(`/welcome/artist/${a.id}/genres?missing=1`)).text), /Pick at least 1 genre before you publish/);
});

// ---- a draft never shows anywhere public ----
const NOTE = "Hello there, we would love to have you play our living room some evening.";
const cron = async () => assert.equal((await fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent("0 13 * * *")}`)).status, 200);

test("a draft never shows on a public page, in search, in alerts, in a hello or in a digest", async () => {
  const tag = rnd(5);
  // A draft artist with a tour through Nome, AK, and a draft venue in Nome with alerts on.
  const owner = await fresh("onb-draft");
  await owner.post("/welcome", { display_name: "Onb Draft", role: "both", adult: "1" });
  const da = await artistSteps(owner, { name: `Draft Player ${tag}`, place: "Nome, AK", track: "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC" });
  const dtour = await createTour(owner, da.id, { title: `Draft Tour ${tag}`, stops: [{ place: "Nome, AK", from: future(3), to: future(3) }, { place: "Kotzebue, AK", from: future(6), to: future(6) }] });
  const dv = await venueSteps(owner, { name: `Draft Room ${tag}`, place: "Nome, AK" });
  assert.equal((await owner.post(`/dashboard/venues/${dv.id}/edit/alerts`, { alerts_on: "1", alert_radius: "100" })).status, 303);
  assert.equal(row("venues", dv.id).alerts_on, 1);
  assert.equal(row("artists", da.id).status, "draft");
  assert.equal(row("venues", dv.id).status, "draft");

  // A live host near Nome with alerts on, and a live artist touring Nome.
  const host = await newUser("onb-draft-host");
  const lv = await createVenue(host, { name: `Live Room ${tag}`, place: "Nome, AK", alerts_on: "1", alert_radius: "100" });
  const player = await newUser("onb-draft-player");
  const la = await createArtist(player, { name: `Live Player ${tag}`, place: "Nome, AK" });
  await createTour(player, la.id, { title: `Live Tour ${tag}`, stops: [{ place: "Nome, AK", from: future(4), to: future(4) }, { place: "Kotzebue, AK", from: future(7), to: future(7) }] });

  const anon = new Client();
  const stranger = await newUser("onb-draft-stranger");

  // public pages: 404 for everyone but the owner, who sees a draft banner
  for (const [who, cl] of [["signed out", anon], ["another member", stranger]]) {
    assert.equal((await cl.get(`/a/${da.slug}`)).status, 404, `artist page, ${who}`);
    assert.equal((await cl.get(`/v/${dv.slug}`)).status, 404, `venue page, ${who}`);
    assert.equal((await cl.get(`/t/${dtour.id}`)).status, 404, `tour page, ${who}`);
  }
  const own = await owner.get(`/a/${da.slug}`);
  assert.equal(own.status, 200);
  assert.match(stripTags(own.text), /This profile is a draft\. Only you can see it\./);

  // search and browse, and the count on the filter sheet
  const near = "near=Nome%2C+AK&radius=100";
  const artists = stripTags((await anon.get(`/artists?${near}`)).text);
  assert.ok(artists.includes(`Live Player ${tag}`), "control: the live artist is listed");
  assert.ok(!artists.includes(`Draft Player ${tag}`), "draft artist not in search");
  const venues = stripTags((await anon.get(`/venues?${near}`)).text);
  assert.ok(venues.includes(`Live Room ${tag}`), "control: the live venue is listed");
  assert.ok(!venues.includes(`Draft Room ${tag}`), "draft venue not in search");
  const passing = stripTags((await anon.get(`/passing-through?${near}`)).text);
  assert.ok(passing.includes(`Live Tour ${tag}`) || passing.includes(`Live Player ${tag}`), "control: the live tour passes through");
  assert.ok(!passing.includes(`Draft Tour ${tag}`) && !passing.includes(`Draft Player ${tag}`), "draft artist's tour not in passing through");
  const count = async (kind) => (await (await fetch(`${BASE}/api/count?kind=${kind}&${near}`, { headers: { "CF-Connecting-IP": anon.ip } })).json()).count;
  const nArtists = await count("artists");
  // signed in, the stranger's search shows no draft either
  assert.ok(!stripTags((await stranger.get(`/artists?${near}`)).text).includes(`Draft Player ${tag}`));

  // alerts: the live venue is told about the live tour, never the draft artist's; the draft venue gets no alerts at all
  const hostFeed = stripTags((await host.get(`/dashboard/alerts?venue=${lv.id}&limit=400`)).text);
  assert.ok(hostFeed.includes(`Live Player ${tag}`), "control: the live tour alerts the live venue");
  assert.ok(!hostFeed.includes(`Draft Player ${tag}`), "draft artist's tour alerts nobody");
  assert.equal(sql(`SELECT COUNT(*) AS n FROM tour_alerts WHERE artist_id = ${da.id}`)[0].n, 0);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM tour_alerts WHERE venue_id = ${dv.id}`)[0].n, 0, "a draft venue is never alerted");

  // hellos: nobody can say hello to a draft, and a draft cannot say hello
  assert.equal((await stranger.get(`/hello/new?to=a:${da.slug}`)).status, 404);
  assert.equal((await stranger.get(`/hello/new?to=v:${dv.slug}`)).status, 404);
  const sa = await createArtist(stranger, { name: `Stranger Player ${tag}` });
  assert.equal((await stranger.post("/hello/new", { to: `v:${dv.slug}`, from: `a:${sa.id}`, note: NOTE })).status, 404);
  const fromDraft = await owner.post("/hello/new", { to: `v:${lv.slug}`, from: `a:${da.id}`, note: NOTE });
  assert.equal(fromDraft.status, 422);
  assert.match(stripTags(fromDraft.text), /is a draft, so it cannot say hello/);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM hellos WHERE (from_type = 'artist' AND from_id = ${da.id}) OR (to_type = 'artist' AND to_id = ${da.id}) OR (from_type = 'venue' AND from_id = ${dv.id}) OR (to_type = 'venue' AND to_id = ${dv.id})`)[0].n, 0);
  // and nobody can save one
  assert.equal((await stranger.post("/save", { save: `artist:${da.id}` })).status, 404);

  // the digest: the live host's digest names the live artist, never the draft; the draft venue's owner gets none
  await cron();
  let digest = [];
  for (let i = 0; i < 30 && !digest.length; i++) {
    await sleep(300);
    digest = sql(`SELECT body FROM email_log WHERE to_email = '${host.email}' AND kind = 'digest'`);
  }
  assert.equal(digest.length, 1, "control: the live host gets a digest");
  assert.match(digest[0].body, new RegExp(`Live Player ${tag}`));
  assert.doesNotMatch(digest[0].body, new RegExp(`Draft Player ${tag}`));
  assert.equal(sql(`SELECT COUNT(*) AS n FROM email_log WHERE to_email = '${owner.email}' AND kind = 'digest'`)[0].n, 0, "no digest for a draft venue");

  // publishing is what makes it show: the draft artist appears in search once the safety step is done
  assert.equal((await owner.post(`/welcome/artist/${da.id}/safety`, { safety_ok: "1" })).location, "/welcome/venue?notice=artist_live", "Both: the draft venue is next");
  assert.equal((await anon.get(`/a/${da.slug}`)).status, 200);
  assert.ok(stripTags((await anon.get(`/artists?${near}`)).text).includes(`Draft Player ${tag}`));
  assert.equal(await count("artists"), nArtists + 1);
});

test("migration 0011 marks members who already confirmed 18+ as onboarded, and nobody else", () => {
  const db = new DatabaseSync(":memory:");
  const dir = join(ROOT, "migrations");
  const files = readdirSync(dir).filter((x) => x.endsWith(".sql")).sort();
  for (const f of files.filter((x) => x < "0011")) db.exec(readFileSync(join(dir, f), "utf8"));
  const at = "2026-11-20T00:00:00.000Z";
  db.exec(`INSERT INTO users (id, email, adult_confirmed_at, created_at) VALUES (1, 'old@t.test', '${at}', '${at}'), (2, 'new@t.test', NULL, '${at}')`);
  for (const f of files.filter((x) => x >= "0011")) db.exec(readFileSync(join(dir, f), "utf8"));
  const on = (id) => db.prepare(`SELECT onboarded_at FROM users WHERE id = ?`).get(id).onboarded_at;
  assert.equal(on(1), at);
  assert.equal(on(2), null);
});
