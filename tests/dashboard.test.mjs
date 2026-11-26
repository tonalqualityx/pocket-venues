// Dashboard (plan 6.2): Waiting for you with inline Accept / Not this time, the tiles, the welcome card.
import test from "node:test";
import assert from "node:assert/strict";
import { newUser, createArtist, createVenue, stripTags, rnd, sql, TS_TOKEN } from "./helpers.mjs";

const NOTE = "Hello there, I would love to play your space sometime this year.";
const uid = (c) => sql(`SELECT id FROM users WHERE email = '${c.email}'`)[0].id;
const status = (id) => sql(`SELECT status FROM hellos WHERE id = ${id}`)[0].status;
const waitingSection = (t) => (t.match(/<section class="dash-waiting"[\s\S]*?<\/section>/) || [""])[0];
const send = async (from, art, ven) => {
  const r = await from.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: NOTE });
  assert.equal(r.status, 303);
};
/** A venue owner with `n` waiting hellos from separate artists, newest last. Returns the owner, venue and hello ids oldest first. */
async function withHellos(n) {
  const owner = await newUser("dash-r");
  const ven = await createVenue(owner);
  const senders = [];
  for (let i = 0; i < n; i++) {
    const u = await newUser("dash-s");
    const art = await createArtist(u, { name: `Dash Sender ${i} ${rnd(4)}` });
    await send(u, art, ven);
    senders.push({ u, art });
  }
  const ids = sql(`SELECT id FROM hellos WHERE to_user_id = ${uid(owner)} ORDER BY id`).map((r) => r.id);
  return { owner, ven, senders, ids };
}

test("Waiting for you lists the three newest received hellos and a See all hellos link", async () => {
  const { owner, senders, ids } = await withHellos(4);
  const t = (await owner.get("/dashboard")).text;
  const sec = waitingSection(t);
  assert.match(sec, /Waiting for you/);
  const shown = [...sec.matchAll(/href="\/dashboard\/hellos\/(\d+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(shown, [ids[3], ids[2], ids[1]], "newest first, three only");
  assert.ok(!sec.includes(senders[0].art.name), "the oldest is not shown");
  assert.ok(sec.includes(senders[3].art.name));
  assert.match(sec, /Artist<\/span>/);
  assert.match(stripTags(sec), /See all hellos/);
  assert.match(sec, /href="\/dashboard\/hellos"/);
  assert.equal([...sec.matchAll(/action="\/dashboard\/hellos\/\d+\/accept"/g)].length, 3);
  assert.equal([...sec.matchAll(/action="\/dashboard\/hellos\/\d+\/decline"/g)].length, 3);
});

test("sent and closed hellos are not listed; with nothing waiting the section is gone", async () => {
  const { owner, ven, senders, ids } = await withHellos(2);
  // the owner sends one of their own (needs an artist profile) and declines one received
  const oa = await createArtist(owner, { name: "Dash Own Artist " + rnd(4) });
  const other = await newUser("dash-v");
  const ov = await createVenue(other);
  await send(owner, oa, ov);
  assert.equal((await owner.post(`/dashboard/hellos/${ids[0]}/decline`, {})).status, 303);
  const sec = waitingSection((await owner.get("/dashboard")).text);
  assert.deepEqual([...sec.matchAll(/href="\/dashboard\/hellos\/(\d+)"/g)].map((m) => Number(m[1])), [ids[1]], "only the one still waiting");
  assert.ok(!sec.includes(ov.name), "a sent hello is not listed");
  assert.equal((await owner.post(`/dashboard/hellos/${ids[1]}/accept`, {})).status, 303);
  assert.equal(waitingSection((await owner.get("/dashboard")).text), "");
  // the sender sees nothing for the hello they sent
  assert.equal(waitingSection((await senders[0].u.get("/dashboard")).text), "");
});

test("Accept from the dashboard form accepts and lands on the hello page", async () => {
  const { owner, ids } = await withHellos(1);
  const t = (await owner.get("/dashboard")).text;
  assert.match(t, new RegExp(`action="/dashboard/hellos/${ids[0]}/accept"`));
  const r = await owner.post(`/dashboard/hellos/${ids[0]}/accept`, {});
  assert.equal(r.status, 303);
  assert.match(r.location, new RegExp(`^/dashboard/hellos/${ids[0]}\\?notice=accepted`));
  assert.equal(status(ids[0]), "accepted");
});

test("Not this time from the dashboard declines and returns to /dashboard; back cannot go anywhere else", async () => {
  const { owner, ids } = await withHellos(3);
  const t = (await owner.get("/dashboard")).text;
  assert.match(t, /name="back" value="dashboard"/);
  const r = await owner.post(`/dashboard/hellos/${ids[0]}/decline`, { back: "dashboard" });
  assert.equal(r.status, 303);
  assert.equal(r.location, "/dashboard?notice=declined");
  assert.equal(status(ids[0]), "declined");
  for (const [i, bad] of ["https://evil.example/", "//evil.example", "/account", "/dashboard/hellos", "Dashboard", ""].entries()) {
    const x = await owner.post(`/dashboard/hellos/${ids[1 + (i % 2)]}/decline`, { back: bad });
    assert.equal(x.status, 303);
    assert.equal(x.location, "/dashboard/hellos?notice=declined", `back=${bad} falls back to the inbox`);
    if (i === 0) assert.equal(status(ids[1]), "declined");
    // reopen for the next attempt is not possible; declining twice is a harmless no-op
  }
  // absent field keeps today's behaviour
  const { owner: o2, ids: i2 } = await withHellos(1);
  assert.equal((await o2.post(`/dashboard/hellos/${i2[0]}/decline`, {})).location, "/dashboard/hellos?notice=declined");
});

test("CSRF: Accept and Not this time without the token are refused and the hello stays pending", async () => {
  const { owner, ids } = await withHellos(1);
  assert.equal((await owner.post(`/dashboard/hellos/${ids[0]}/accept`, {}, { csrf: false })).status, 403);
  assert.equal((await owner.post(`/dashboard/hellos/${ids[0]}/decline`, { back: "dashboard" }, { csrf: false })).status, 403);
  assert.equal((await owner.post(`/dashboard/hellos/${ids[0]}/accept`, { _csrf: "nope" })).status, 403);
  assert.equal(status(ids[0]), "pending");
});

test("Origin: Accept and Not this time from a foreign Origin are refused and the hello stays pending", async () => {
  const { owner, ids } = await withHellos(1);
  const evil = { origin: "https://evil.example" };
  assert.equal((await owner.post(`/dashboard/hellos/${ids[0]}/accept`, {}, evil)).status, 403);
  assert.equal((await owner.post(`/dashboard/hellos/${ids[0]}/decline`, { back: "dashboard" }, evil)).status, 403);
  assert.equal((await owner.post(`/dashboard/hellos/${ids[0]}/decline`, {}, { origin: null })).status, 403);
  assert.equal(status(ids[0]), "pending");
});

test("Ownership: only the recipient can answer; the sender and a stranger get 404 and the hello stays pending", async () => {
  const { senders, ids } = await withHellos(1);
  const stranger = await newUser("dash-x");
  for (const who of [senders[0].u, stranger]) {
    assert.equal((await who.post(`/dashboard/hellos/${ids[0]}/accept`, {})).status, 404);
    assert.equal((await who.post(`/dashboard/hellos/${ids[0]}/decline`, { back: "dashboard" })).status, 404);
  }
  assert.equal(status(ids[0]), "pending");
  assert.equal(waitingSection((await stranger.get("/dashboard")).text), "");
});

test("tiles: alerts for a venue owner only; invites left while invite-only is in force", async () => {
  const v = await newUser("dash-tv");
  await createVenue(v);
  const vt = (await v.get("/dashboard")).text;
  assert.match(vt, /class="tile" href="\/dashboard\/alerts"/);
  assert.match(stripTags(vt), /New touring alerts/);
  assert.match(stripTags(vt), /Invites left/);
  assert.match(vt, /class="tile" href="\/invites"/);
  const a = await newUser("dash-ta");
  await createArtist(a);
  const at = (await a.get("/dashboard")).text;
  assert.ok(!at.includes("New touring alerts"), "no alerts tile for an artist-only member");
  assert.match(stripTags(at), /Invites left/);
  assert.ok(!at.includes('class="quick" href="/invites"') && !at.includes("Touring alerts</strong>"), "the old quick links are gone");
});

test("welcome card: steps disappear as they are done and the card goes when all are", async () => {
  const c = await newUser("dash-wc");
  // empty account: one step with the two make-a-profile buttons, once
  let t = (await c.get("/dashboard")).text;
  assert.match(t, /Getting started/);
  assert.equal([...t.matchAll(/href="\/dashboard\/artists\/new"/g)].length, 1, "I play music appears once");
  assert.match(stripTags(t), /I play music/);
  assert.match(stripTags(t), /I have a room/);
  const art = await createArtist(c);
  t = (await c.get("/dashboard")).text;
  assert.ok(!t.includes("Make a profile"), "profile step done");
  assert.match(t, new RegExp(`href="/dashboard/artists/${art.id}/edit#photo"`));
  assert.match(stripTags(t), /Add a track to listen to/);
  assert.match(t, /href="\/invites">Invite someone you would vouch for/);
  // an invite is created: that step goes
  const inv = await c.post("/invites", { email: `wc-${rnd(8)}@example.test`, note: "", "cf-turnstile-response": TS_TOKEN });
  assert.ok([200, 303].includes(inv.status), "invite made " + inv.status);
  t = (await c.get("/dashboard")).text;
  assert.ok(!t.includes("Invite someone you would vouch for"));
  assert.match(stripTags(t), /Add a photo/);
  // a track (embed) is added: that step goes
  sql(`UPDATE artists SET embeds = '["https://www.youtube.com/watch?v=dQw4w9WgXcQ"]' WHERE id = ${art.id}`);
  t = (await c.get("/dashboard")).text;
  assert.ok(!t.includes("Add a track"));
  // a photo is set: card is gone
  sql(`INSERT INTO images (owner_user_id, content_type, data, created_at) VALUES (${uid(c)}, 'image/png', x'00', '2026-11-26T00:00:00Z')`);
  sql(`UPDATE artists SET image_id = (SELECT MAX(id) FROM images WHERE owner_user_id = ${uid(c)}) WHERE id = ${art.id}`);
  t = (await c.get("/dashboard")).text;
  assert.ok(!t.includes("Getting started"), "no steps left, no card");
  // leave no D1 photo row behind (the move-to-R2 test expects none)
  sql(`UPDATE artists SET image_id = NULL WHERE id = ${art.id}`);
  sql(`DELETE FROM images WHERE owner_user_id = ${uid(c)}`);
  // the profile chips and panel still work
  assert.match(t, /class="switcher"/);
  assert.match(t, new RegExp(art.name));
});

test("a venue with alerts off gets the alerts step; turning them on removes it", async () => {
  const c = await newUser("dash-va");
  const v = await createVenue(c);
  sql(`UPDATE venues SET alerts_on = 0 WHERE id = ${v.id}`);
  const card = (t) => t.match(/<section class="welcome-card"[\s\S]*?<\/section>/)?.[0] || "";
  let w = card((await c.get("/dashboard")).text);
  assert.match(w, new RegExp(`href="/dashboard/venues/${v.id}/edit\\?tab=alerts">Turn on touring alerts`));
  sql(`UPDATE venues SET alerts_on = 1 WHERE id = ${v.id}`);
  w = card((await c.get("/dashboard")).text);
  assert.ok(!w.includes("Turn on touring alerts"));
});

test("artist and venue owner: one photo on any profile clears the photo step; the track-or-alerts step links to both editors", async () => {
  const c = await newUser("dash-both");
  const a = await createArtist(c);
  const v = await createVenue(c);
  sql(`UPDATE venues SET alerts_on = 0 WHERE id = ${v.id}`);
  const card = (t) => t.match(/<section class="welcome-card"[\s\S]*?<\/section>/)?.[0] || "";
  let w = card((await c.get("/dashboard")).text);
  assert.match(w, new RegExp(`href="/dashboard/artists/${a.id}/edit\\?tab=music">Add a track</a>`));
  assert.match(w, new RegExp(`href="/dashboard/venues/${v.id}/edit\\?tab=alerts">turn on touring alerts</a>`));
  assert.match(stripTags(w), /Add a track or turn on touring alerts/);
  assert.match(stripTags(w), /Add a photo/);
  // a photo on the artist only: the photo step is done even though the venue has none
  sql(`INSERT INTO images (owner_user_id, content_type, data, created_at) VALUES (${uid(c)}, 'image/png', x'00', '2026-11-26T00:00:00Z')`);
  sql(`UPDATE artists SET image_id = (SELECT MAX(id) FROM images WHERE owner_user_id = ${uid(c)}) WHERE id = ${a.id}`);
  w = card((await c.get("/dashboard")).text);
  assert.ok(!stripTags(w).includes("Add a photo"), "photo step done once any profile has a photo");
  // leave no D1 photo row behind (the move-to-R2 test expects none)
  sql(`UPDATE artists SET image_id = NULL WHERE id = ${a.id}`);
  sql(`DELETE FROM images WHERE owner_user_id = ${uid(c)}`);
});

test("the profile switcher still works with ?profile=", async () => {
  const c = await newUser("dash-sw");
  const a = await createArtist(c);
  const v = await createVenue(c);
  const t = (await c.get(`/dashboard?profile=v:${v.id}`)).text;
  assert.match(t, /panel-venue/);
  assert.match((await c.get(`/dashboard?profile=a:${a.id}`)).text, /panel-artist/);
});
