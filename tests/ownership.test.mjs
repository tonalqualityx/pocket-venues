import test from "node:test";
import assert from "node:assert/strict";
import { newUser, createArtist, createVenue, createTour, future, Client, stripTags } from "./helpers.mjs";
import { firstHelloId, helloIds } from "./helpers.mjs";

const denied = (r) => [403, 404].includes(r.status);

test("another signed-in user cannot read, edit, hide or delete someone else's profiles and tours", async () => {
  const a = await newUser("owner");
  const b = await newUser("intruder");
  const art = await createArtist(a);
  const ven = await createVenue(a, { private_address: "77 Secret Lane, Testville" });
  const tour = await createTour(a, art.id, { stops: [{ place: "Burlington, VT", from: future(20) }, { place: "Albany, NY", from: future(30) }] });

  // GET edit pages
  assert.ok(denied(await b.get(`/dashboard/artists/${art.id}/edit`)), "artist edit page");
  assert.ok(denied(await b.get(`/dashboard/venues/${ven.id}/edit`)), "venue edit page");
  assert.ok(denied(await b.get(`/dashboard/tours/${tour.id}/edit`)), "tour edit page");

  // POST update / hide / delete
  const upd = await b.post(`/dashboard/artists/${art.id}/edit`, { ...art.form, name: "Hijacked" });
  assert.ok(denied(upd), "artist update");
  assert.ok(denied(await b.post(`/dashboard/artists/${art.id}/hide`, { status: "hidden" })), "artist hide");
  assert.ok(denied(await b.post(`/dashboard/artists/${art.id}/delete`, { confirm: "1" })), "artist delete");
  assert.ok(denied(await b.post(`/dashboard/venues/${ven.id}/edit`, { ...ven.form, name: "Hijacked" })), "venue update");
  assert.ok(denied(await b.post(`/dashboard/venues/${ven.id}/hide`, { status: "hidden" })), "venue hide");
  assert.ok(denied(await b.post(`/dashboard/venues/${ven.id}/pause`, { paused: "1" })), "venue pause");
  assert.ok(denied(await b.post(`/dashboard/venues/${ven.id}/delete`, { confirm: "1" })), "venue delete");
  assert.ok(denied(await b.post(`/dashboard/tours/${tour.id}/edit`, { title: "Hijacked", nstops: "3", s0_place: "Burlington, VT", s0_from: future(20), s0_to: future(20), s1_place: "Albany, NY", s1_from: future(30), s1_to: future(30) })), "tour update");
  assert.ok(denied(await b.post(`/dashboard/tours/${tour.id}/hide`, { status: "hidden" })), "tour hide");
  assert.ok(denied(await b.post(`/dashboard/tours/${tour.id}/delete`, { confirm: "1" })), "tour delete");

  // B cannot post a tour for A's artist either
  const t2 = await b.post("/dashboard/tours/new", { artist: art.id, title: "Mine now", nstops: "3", s0_place: "Burlington, VT", s0_from: future(20), s0_to: future(20), s1_place: "Albany, NY", s1_from: future(30), s1_to: future(30) });
  assert.ok(denied(t2), "tour for someone else's artist");

  // Nothing changed.
  const pub = await new Client().get(`/a/${art.slug}`);
  assert.equal(pub.status, 200);
  assert.ok(pub.text.includes(art.name));
  assert.equal((await new Client().get(`/v/${ven.slug}`)).status, 200);
  assert.equal((await new Client().get(`/t/${tour.id}`)).status, 200);
  const mine = await a.get(`/dashboard/venues/${ven.id}/edit`);
  assert.equal(mine.status, 200, "owner still owns it");
});

test("anonymous requests cannot mutate anything", async () => {
  const a = await newUser("anon-owner");
  const art = await createArtist(a);
  const anon = new Client();
  for (const [p, f] of [
    [`/dashboard/artists/${art.id}/edit`, { name: "x" }],
    [`/dashboard/artists/${art.id}/hide`, { status: "hidden" }],
    [`/dashboard/artists/${art.id}/delete`, { confirm: "1" }],
    ["/hello/new", { to: `a:${art.slug}`, note: "hello there friend, nice to meet you" }],
    ["/report", { type: "artist", id: art.id, reason: "spam" }],
    ["/dashboard/hellos/1/accept", {}],
  ]) {
    const r = await anon.post(p, f, { csrf: false });
    assert.equal(r.status, 401, p);
  }
});

test("hellos, alerts and reports cannot be touched by people who are not part of them", async () => {
  const sender = await newUser("sender");
  const receiver = await newUser("receiver");
  const other = await newUser("bystander");
  const sa = await createArtist(sender);
  const rv = await createVenue(receiver);
  const send = await sender.post("/hello/new", { to: `v:${rv.slug}`, from: `a:${sa.id}`, note: "Hello, we would love to play at your place sometime." });
  assert.equal(send.status, 303);
  const hid = await firstHelloId(receiver);

  // The sender cannot accept their own hello. A bystander cannot do anything with it.
  for (const who of [sender, other]) {
    for (const act of ["accept", "decline", "block"]) {
      const r = await who.post(`/dashboard/hellos/${hid}/${act}`, {});
      assert.ok(denied(r), `${act} by non-recipient`);
    }
  }
  assert.ok(denied(await other.post(`/dashboard/hellos/${hid}/withdraw`, {})), "withdraw by bystander");
  assert.ok(denied(await receiver.post(`/dashboard/hellos/${hid}/withdraw`, {})), "withdraw by recipient");
  assert.ok(denied(await other.get(`/report?type=hello&id=${hid}`)), "reporting a hello you are not in");
  // still pending, nobody got contact details
  const still = await receiver.get(`/dashboard/hellos/${hid}`);
  assert.match(still.text, /\/accept/);
  assert.match(stripTags(still.text), /Waiting/);
  // the page itself is for the two parties only: a bystander and a signed-out visitor get a 404
  assert.equal((await other.get(`/dashboard/hellos/${hid}`)).status, 404);
  assert.equal((await new Client().get(`/dashboard/hellos/${hid}`)).status, 404);

  // Alerts belong to the venue owner.
  const dis = await other.post("/dashboard/alerts/1/dismiss", {});
  assert.ok(denied(dis), "dismiss someone else's alert");
  assert.ok(denied(await other.post("/dashboard/alerts/1/mute", {})), "mute someone else's alert");
});
