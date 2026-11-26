import test from "node:test";
import assert from "node:assert/strict";
import { newUser, createArtist, createVenue, Client, stripTags, rnd, firstHelloId, helloIds, sql } from "./helpers.mjs";

const NOTE = "Hello there, I would love to play your space sometime this year.";

async function pair() {
  const a = await newUser("sender");
  const h = await newUser("recipient");
  const art = await createArtist(a);
  const ven = await createVenue(h);
  return { a, h, art, ven };
}
const firstHello = async (h) => firstHelloId(h);

test("anonymous visitors are asked to sign in before saying hello", async () => {
  const { ven } = await pair();
  const page = await new Client().get(`/v/${ven.slug}`);
  assert.match(page.text, /Sign in to say hello/);
  assert.match(page.text, /href="\/signin\?next=%2Fhello%2Fnew%3Fto%3Dv%3A/);
  const comp = await new Client().get(`/hello/new?to=v:${ven.slug}`);
  assert.equal(comp.status, 303);
});

test("send a hello, decline it, sender sees a plain Not this time", async () => {
  const { a, h, art, ven } = await pair();
  const composer = await a.get(`/hello/new?to=v:${ven.slug}`);
  assert.equal(composer.status, 200);
  assert.match(composer.text, new RegExp(art.name));
  const r = await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: NOTE, date_from: "2027-05-01", date_to: "2027-05-30" });
  assert.equal(r.status, 303);
  assert.match(r.location, /\/dashboard\/hellos\?tab=sent/);
  const inbox = await h.get("/dashboard/hellos");
  assert.match(inbox.text, new RegExp(art.name));
  const id = await firstHello(h);
  assert.match(stripTags((await h.get(`/dashboard/hellos/${id}`)).text), /May 1 - May 30|May 1-30|May 1 to May 30/);
  assert.equal((await h.post(`/dashboard/hellos/${id}/decline`, {})).status, 303);
  const sent = await a.get("/dashboard/hellos?tab=closed");
  assert.match(stripTags(sent.text), /Not this time/);
  assert.doesNotMatch(sent.text, /hoster@|@example\.test/);
  // can't re-send right away after Not this time
  const again = await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: NOTE });
  assert.equal(again.status, 409);
});

test("block stops further hellos from every profile of that person and hides them from alerts", async () => {
  const a = await newUser("blocked");
  const h = await newUser("blocker");
  const art1 = await createArtist(a);
  const art2 = await createArtist(a);
  const ven1 = await createVenue(h);
  const ven2 = await createVenue(h);
  assert.equal((await a.post("/hello/new", { to: `v:${ven1.slug}`, from: `a:${art1.id}`, note: NOTE })).status, 303);
  const id = await firstHello(h);
  const blk = await h.post(`/dashboard/hellos/${id}/block`, {});
  assert.equal(blk.status, 303);
  // different profile, different target, same person: still refused, and gently
  for (const [from, to] of [[art2.id, ven1.slug], [art1.id, ven2.slug], [art2.id, ven2.slug]]) {
    const r = await a.post("/hello/new", { to: `v:${to}`, from: `a:${from}`, note: NOTE });
    assert.equal(r.status, 403);
    assert.match(stripTags(r.text), /not taking hellos/i);
  }
  const sent = await a.get("/dashboard/hellos?tab=closed");
  assert.match(stripTags(sent.text), /Not this time/);
  assert.equal(/Waiting for a reply/.test(sent.text), false, "pending hello was closed");
  // The block goes one way: the blocker may still write to the blocked person.
  const reverse = await h.post("/hello/new", { to: `a:${art1.slug}`, from: `v:${ven1.id}`, note: NOTE });
  assert.equal(reverse.status, 303);
});

test("daily cap: ten hellos in a day, the eleventh is refused", async () => {
  const a = await newUser("capper");
  const art = await createArtist(a);
  const targets = [];
  const page = await new Client().get("/venues?radius=250");
  for (const m of page.text.matchAll(/href="\/v\/([a-z0-9-]+)"/g)) if (!targets.includes(m[1])) targets.push(m[1]);
  assert.ok(targets.length >= 12, "enough seeded venues: " + targets.length);
  for (let i = 0; i < 10; i++) {
    const r = await a.post("/hello/new", { to: `v:${targets[i]}`, from: `a:${art.id}`, note: NOTE });
    assert.equal(r.status, 303, `hello ${i + 1}`);
  }
  const eleventh = await a.post("/hello/new", { to: `v:${targets[10]}`, from: `a:${art.id}`, note: NOTE });
  assert.equal(eleventh.status, 429);
  assert.match(stripTags(eleventh.text), /daily limit/i);
  // the cap is per person, not per profile
  const art2 = await createArtist(a);
  assert.equal((await a.post("/hello/new", { to: `v:${targets[11]}`, from: `a:${art2.id}`, note: NOTE })).status, 429);
});

test("hello validation: note length, own profile, duplicates, hidden targets, sending from someone else's profile", async () => {
  const { a, h, art, ven } = await pair();
  const short = await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: "too short" });
  assert.equal(short.status, 422);
  assert.match(stripTags(short.text), /at least 20 characters/);
  const long = await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: "x".repeat(801) });
  assert.equal(long.status, 422);
  assert.match(stripTags(long.text), /at most 800 characters/);
  const badDates = await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: NOTE, date_from: "2027-06-10", date_to: "2027-06-01" });
  assert.equal(badDates.status, 422);

  // can't use someone else's profile as the sender
  const theirs = await createArtist(h);
  const spoof = await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${theirs.id}`, note: NOTE });
  assert.equal(spoof.status, 422);

  // can't hello your own profile
  const mine = await createVenue(a);
  const self = await a.post("/hello/new", { to: `v:${mine.slug}`, from: `a:${art.id}`, note: NOTE });
  assert.equal(self.status, 400);

  // duplicates
  assert.equal((await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: NOTE })).status, 303);
  assert.equal((await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: NOTE })).status, 409);

  // hidden target is simply not there
  await h.post(`/dashboard/venues/${ven.id}/hide`, { status: "hidden" });
  const gone = await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: NOTE });
  assert.equal(gone.status, 404);
});

test("the sender can withdraw a pending hello", async () => {
  const { a, h, art, ven } = await pair();
  await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: NOTE });
  const id = await firstHelloId(a, "sent");
  assert.match((await a.get(`/dashboard/hellos/${id}`)).text, /\/withdraw/, "Withdraw is on the hello page");
  assert.equal((await a.post(`/dashboard/hellos/${id}/withdraw`, {})).status, 303);
  assert.doesNotMatch((await h.get("/dashboard/hellos")).text, /hello-row/);
});

test("reports: any signed-in user can report a profile; an admin can hide it", async () => {
  const owner = await newUser("reported");
  const reporter = await newUser("reporter");
  const art = await createArtist(owner);
  const form = await reporter.get(`/report?type=artist&id=${art.id}`);
  assert.equal(form.status, 200);
  const missing = await reporter.post("/report", { type: "artist", id: art.id, details: "x" });
  assert.equal(missing.status, 422);
  const ok = await reporter.post("/report", { type: "artist", id: art.id, reason: "misleading", details: "Photo is not them." });
  assert.equal(ok.status, 303);
  assert.equal((await new Client().get(`/report?type=artist&id=${art.id}`)).status, 303, "signed-out visitors cannot report");

  assert.equal((await reporter.get("/admin/reports")).status, 404, "non-admins cannot see the queue");
  const { adminUser } = await import("./helpers.mjs");
  const admin = await adminUser();
  const q = await admin.get("/admin/reports");
  assert.equal(q.status, 200);
  assert.match(stripTags(q.text), new RegExp(art.name));
  const rid = [...q.text.matchAll(/\/admin\/reports\/(\d+)\/act/g)].map((m) => Number(m[1]));
  // find the report for this artist: it is the newest one
  const newest = Math.max(...rid);
  assert.equal((await reporter.post(`/admin/reports/${newest}/act`, { action: "hide_profile", note: "Looked at it." })).status, 404);
  assert.equal((await admin.post(`/admin/reports/${newest}/act`, { action: "hide_profile", note: "Looked at it." })).status, 303);
  assert.equal((await new Client().get(`/a/${art.slug}`)).status, 404, "moderator hide removes it from the public");
  assert.equal((await owner.get(`/a/${art.slug}`)).status, 200, "owner can still see it");
  // and the owner cannot undo a moderator hide by toggling visibility
  await owner.post(`/dashboard/artists/${art.id}/hide`, { status: "active" });
  assert.equal((await new Client().get(`/a/${art.slug}`)).status, 404);
});
