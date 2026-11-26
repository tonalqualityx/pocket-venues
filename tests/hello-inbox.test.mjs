// Hellos inbox (plan 6.3): tabs with counts, a page per hello, seen columns, the badge rule, the More menu.
import test from "node:test";
import assert from "node:assert/strict";
import { newUser, createArtist, createVenue, Client, stripTags, rnd, sql, firstHelloId, helloIds } from "./helpers.mjs";
import { ageText } from "../src/routes/hellos.js";

const NOTE = "Hello there, I would love to play your space sometime this year.";
const tabbar = (t) => t.match(/<nav class="tabbar"[\s\S]*?<\/nav>/)[0];
const tabCounts = (t) => {
  const nav = t.match(/<nav class="tabs"[\s\S]*?<\/nav>/)[0];
  return Object.fromEntries([...nav.matchAll(/<a class="tab"[^>]*>(\w+)(?: <span class="count"><span class="sr">(\d+)<\/span>)?/g)].map((m) => [m[1], Number(m[2] || 0)]));
};
const badge = (t) => Number((tabbar(t).match(/Hellos<\/span><span class="count"><span class="sr">(\d+) waiting/) || [])[1] || 0);
const send = async (from, art, ven, note = NOTE, extra = {}) => {
  const r = await from.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note, ...extra });
  assert.equal(r.status, 303);
};
const row = (id) => sql(`SELECT status, seen_at, sender_seen_at FROM hellos WHERE id = ${id}`)[0];

test("migration 0008: seen_at and sender_seen_at exist, with the index on (to_user_id, seen_at)", () => {
  const cols = sql("SELECT name FROM pragma_table_info('hellos')").map((r) => r.name);
  assert.ok(cols.includes("seen_at"), "seen_at");
  assert.ok(cols.includes("sender_seen_at"), "sender_seen_at");
  for (const old of ["status", "note", "responded_at", "to_user_id", "from_user_id"]) assert.ok(cols.includes(old), `${old} not dropped`);
  const idx = sql("SELECT name FROM pragma_index_list('hellos')").map((r) => r.name);
  assert.ok(idx.includes("idx_hellos_seen"));
  assert.deepEqual(sql("SELECT name FROM pragma_index_info('idx_hellos_seen') ORDER BY seqno").map((r) => r.name), ["to_user_id", "seen_at"]);
});

test("age reads as a plain span of time", () => {
  const now = Date.parse("2026-11-26T12:00:00Z");
  assert.equal(ageText("2026-11-26T11:59:40Z", now), "Just now");
  assert.equal(ageText("2026-11-26T11:55:00Z", now), "5 minutes");
  assert.equal(ageText("2026-11-26T09:00:00Z", now), "3 hours");
  assert.equal(ageText("2026-11-25T11:00:00Z", now), "1 day");
  assert.equal(ageText("2026-11-24T11:00:00Z", now), "2 days");
  assert.equal(ageText("2026-07-24T11:00:00Z", now), "4 months");
});

test("tabs: Waiting, Accepted, Sent and Closed hold the right hellos and show their counts", async () => {
  const r = await newUser("tabs-r");
  const rv = await createVenue(r);
  const ra = await createArtist(r, { name: "Tabs Artist " + rnd(4) });
  const t = await newUser("tabs-t");
  const tv1 = await createVenue(t);
  const tv2 = await createVenue(t);
  const names = {};
  const sender = async (key) => {
    const u = await newUser("tabs-" + key);
    const art = await createArtist(u, { name: `Sender ${key} ${rnd(4)}` });
    names[key] = art.name;
    await send(u, art, rv);
    return u;
  };
  const s1 = await sender("one");
  const s2 = await sender("two");
  const s3 = await sender("three");
  const s4 = await sender("four");
  // R answers the third and fourth
  const ids = await helloIds(r);
  assert.equal(ids.length, 4);
  const byName = async (n) => (await Promise.all(ids.map(async (id) => [id, (await r.get(`/dashboard/hellos/${id}`)).text]))).find(([, tx]) => tx.includes(n))[0];
  // opening these pages marks them seen, which is fine here: tab membership does not depend on it
  const id3 = await byName(names.three);
  const id4 = await byName(names.four);
  assert.equal((await r.post(`/dashboard/hellos/${id3}/accept`, {})).status, 303);
  assert.equal((await r.post(`/dashboard/hellos/${id4}/decline`, {})).status, 303);
  // R sends two hellos of their own and withdraws one
  await send(r, ra, tv1);
  await send(r, ra, tv2);
  const outgoing = await helloIds(r, "sent");
  assert.equal(outgoing.length, 2);
  assert.equal((await r.post(`/dashboard/hellos/${outgoing[0]}/withdraw`, {})).status, 303);

  const wait = await r.get("/dashboard/hellos");
  assert.deepEqual(tabCounts(wait.text), { Waiting: 2, Accepted: 1, Sent: 1, Closed: 2 });
  const inTab = async (c, tab) => stripTags((await c.get("/dashboard/hellos" + (tab ? `?tab=${tab}` : ""))).text);
  const w = await inTab(r);
  assert.ok(w.includes(names.one) && w.includes(names.two));
  assert.ok(!w.includes(names.three) && !w.includes(names.four));
  const a = await inTab(r, "accepted");
  assert.ok(a.includes(names.three) && !a.includes(names.one));
  assert.ok(/Accepted/.test(a));
  const sentTab = await inTab(r, "sent");
  assert.match(sentTab, /Waiting/);
  assert.equal((await helloIds(r, "sent")).length, 1);
  const closed = await inTab(r, "closed");
  assert.ok(closed.includes(names.four), "Not this time is in Closed");
  assert.match(closed, /Not this time/);
  assert.match(closed, /Withdrawn/);
  // both sides: the sender of the accepted hello finds it under Accepted, not Sent; the declined one under Closed
  assert.ok((await inTab(s3, "accepted")).includes(rv.name));
  assert.equal((await helloIds(s3, "sent")).length, 0);
  assert.ok((await inTab(s4, "closed")).includes(rv.name));
  assert.equal((await helloIds(s1, "sent")).length, 1);
  // the old tab name still lands on Waiting; an unknown tab does too
  assert.deepEqual(tabCounts((await r.get("/dashboard/hellos?tab=received")).text), { Waiting: 2, Accepted: 1, Sent: 1, Closed: 2 });
  assert.equal((await r.get("/dashboard/hellos?tab=zzz")).status, 200);
  void s2;
});

test("rows carry art, name, a type chip, a one line note, age, a status line and link to the hello, with no action buttons", async () => {
  const a = await newUser("row-a");
  const h = await newUser("row-h");
  const art = await createArtist(a, { name: "Row Artist " + rnd(4) });
  const ven = await createVenue(h);
  await send(a, art, ven, "First line of the note.\n\nSecond paragraph that should never show in the row because it is only one line. " + "x".repeat(300));
  const inbox = (await h.get("/dashboard/hellos")).text;
  const id = (await helloIds(h))[0];
  const rowHtml = inbox.split('<article class="hello-row')[1].split("</article>")[0];
  assert.match(rowHtml, new RegExp(`href="/dashboard/hellos/${id}"`));
  assert.match(rowHtml, /class="art/, "art");
  assert.ok(rowHtml.includes(art.name));
  assert.match(rowHtml, /badge-artist">Artist</);
  assert.match(stripTags(rowHtml), /First line of the note\. Second paragraph/, "note collapsed to one line");
  assert.ok(stripTags(rowHtml).length < 400, "note truncated");
  assert.match(rowHtml, /Waiting/);
  assert.match(rowHtml, /Just now|minute|hour/);
  assert.match(rowHtml, /hello-dot/, "unread dot");
  assert.doesNotMatch(rowHtml, /<form|<button|\/accept|\/decline|\/block|\/withdraw/, "no actions on a row");
  const s = (await a.get("/dashboard/hellos?tab=sent")).text;
  assert.match(s, /badge-venue">Venue</);
  assert.doesNotMatch(s, /hello-dot/, "the sender has nothing unread on a pending hello");
});

test("the hello page is for its two parties only: signed out, a stranger and a missing id all get 404", async () => {
  const a = await newUser("page-a");
  const h = await newUser("page-h");
  const x = await newUser("page-x");
  const art = await createArtist(a);
  const ven = await createVenue(h);
  await send(a, art, ven);
  const id = await firstHelloId(h);
  assert.equal((await a.get(`/dashboard/hellos/${id}`)).status, 200);
  assert.equal((await h.get(`/dashboard/hellos/${id}`)).status, 200);
  const anon = await new Client().get(`/dashboard/hellos/${id}`);
  assert.equal(anon.status, 404);
  assert.equal(anon.text.includes(NOTE), false, "the note never reaches a signed-out visitor");
  assert.match(anon.text, new RegExp(`href="/signin\\?next=%2Fdashboard%2Fhellos%2F${id}"`), "a way to sign in and come back");
  // signed out, a real id and a missing id read the same
  assert.equal(stripTags(anon.text), stripTags((await new Client().get("/dashboard/hellos/999999999")).text).replace("999999999", String(id)));
  assert.equal((await x.get(`/dashboard/hellos/${id}`)).status, 404);
  for (const bad of ["999999999", "0", "abc", "-1"]) assert.equal((await h.get(`/dashboard/hellos/${bad}`)).status, 404, bad);
  const stranger = await x.get(`/dashboard/hellos/${id}`);
  assert.equal(stranger.text.includes(NOTE), false, "the note never reaches a stranger");
  // the same 404 body for a stranger and for a missing id
  assert.equal(stripTags((await x.get("/dashboard/hellos/999999999")).text), stripTags(stranger.text));
});

test("the hello page shows the full note, the date window, the other profile's card, and Accept with Not this time beside it", async () => {
  const a = await newUser("full-a");
  const h = await newUser("full-h");
  const art = await createArtist(a, { name: "Full Artist " + rnd(4) });
  const ven = await createVenue(h);
  const long = "Full note start. " + "More words to say about the plan. ".repeat(12) + "Full note end.";
  await send(a, art, ven, long, { date_from: "2027-05-01", date_to: "2027-05-30" });
  const id = await firstHelloId(h);
  const text = (await h.get(`/dashboard/hellos/${id}`)).text;
  assert.ok(text.includes("Full note end."), "the whole note");
  assert.match(stripTags(text), /May 1 - May 30|May 1-30/);
  assert.match(text, new RegExp(`href="/a/${art.slug}"`), "the sender's profile card");
  assert.match(text, /class="card card-artist"/);
  const acc = text.indexOf(`/dashboard/hellos/${id}/accept`);
  const dec = text.indexOf(`/dashboard/hellos/${id}/decline`);
  assert.ok(acc > 0 && dec > acc, "Accept first, Not this time beside it");
  assert.match(text, /btn btn-primary" type="submit">Accept</);
  // the sender sees their own hello with Withdraw, and no Accept
  const sentPage = (await a.get(`/dashboard/hellos/${id}`)).text;
  assert.doesNotMatch(sentPage, /\/accept|\/decline/);
  assert.match(sentPage, new RegExp(`/dashboard/hellos/${id}/withdraw`));
  assert.match(sentPage, /class="card card-venue"/);
});

test("seen_at is set when the recipient opens a hello and not when the sender does; sender_seen_at follows the answer; reloads change nothing", async () => {
  const a = await newUser("seen-a");
  const h = await newUser("seen-h");
  const art = await createArtist(a);
  const ven = await createVenue(h);
  await send(a, art, ven);
  const id = await firstHelloId(h); // listing does not mark anything seen
  assert.equal(row(id).seen_at, null);
  assert.equal((await h.get("/dashboard/hellos")).status, 200);
  assert.equal(row(id).seen_at, null, "the inbox list does not mark seen");
  assert.equal((await a.get(`/dashboard/hellos/${id}`)).status, 200);
  assert.equal(row(id).seen_at, null, "the sender opening it does not set seen_at");
  assert.equal(row(id).sender_seen_at, null, "nor sender_seen_at while it is unanswered");
  assert.equal((await h.get(`/dashboard/hellos/${id}`)).status, 200);
  const first = row(id).seen_at;
  assert.ok(first, "recipient open sets seen_at");
  await new Promise((r) => setTimeout(r, 30));
  await h.get(`/dashboard/hellos/${id}`);
  assert.equal(row(id).seen_at, first, "idempotent: only set when NULL");
  assert.equal(row(id).sender_seen_at, null);
  // a stranger opening it changes nothing
  const x = await newUser("seen-x");
  await x.get(`/dashboard/hellos/${id}`);
  assert.equal(row(id).seen_at, first);
  // the answer: the sender gets a dot until they open it
  assert.equal((await h.post(`/dashboard/hellos/${id}/accept`, {})).status, 303);
  const dotted = (await a.get("/dashboard/hellos?tab=accepted")).text;
  assert.match(dotted, /hello-dot/, "unread answer for the sender");
  assert.equal(row(id).sender_seen_at, null, "listing does not set it");
  await a.get(`/dashboard/hellos/${id}`);
  const s1 = row(id).sender_seen_at;
  assert.ok(s1, "sender open of an answered hello sets sender_seen_at");
  assert.doesNotMatch((await a.get("/dashboard/hellos?tab=accepted")).text, /hello-dot/);
  await new Promise((r) => setTimeout(r, 30));
  await a.get(`/dashboard/hellos/${id}`);
  assert.equal(row(id).sender_seen_at, s1);
  assert.equal(row(id).seen_at, first, "the sender never touches seen_at");
});

test("the Hellos badge counts unread waiting hellos only (tab bar and desktop menu)", async () => {
  const h = await newUser("badge-h");
  const ven = await createVenue(h);
  const own = await createArtist(h);
  const senders = [];
  for (let i = 0; i < 3; i++) {
    const u = await newUser("badge-s" + i);
    senders.push([u, await createArtist(u)]);
    await send(u, senders[i][1], ven);
  }
  assert.equal(badge((await h.get("/dashboard")).text), 3);
  const header = (t) => t.match(/<div class="header-actions[\s\S]*?header-mobile/)[0];
  assert.match(header((await h.get("/dashboard")).text), /Hellos<span class="count"><span class="sr">3 waiting<\/span>/);
  const ids = await helloIds(h);
  await h.get(`/dashboard/hellos/${ids[0]}`);
  assert.equal(badge((await h.get("/dashboard")).text), 2, "an opened hello drops off the badge");
  // answered hellos never count
  assert.equal((await h.post(`/dashboard/hellos/${ids[1]}/accept`, {})).status, 303);
  assert.equal(badge((await h.get("/dashboard")).text), 1, "accepted without a count");
  assert.equal((await h.post(`/dashboard/hellos/${ids[2]}/decline`, {})).status, 303);
  const zero = await h.get("/dashboard");
  assert.equal(badge(zero.text), 0);
  assert.doesNotMatch(tabbar(zero.text), /class="count"/, "no badge at zero");
  // hellos I sent, and unread answers to them, are not counted
  const [u0, a0] = senders[0];
  assert.equal(badge((await u0.get("/dashboard")).text), 0);
  await send(h, own, (await createVenue(senders[1][0])));
  assert.equal(badge((await h.get("/dashboard")).text), 0, "sent hellos are not waiting for me");
});

test("More menu: Report first, Block last and in red; Block only where it is allowed", async () => {
  const a = await newUser("more-a");
  const h = await newUser("more-h");
  const art = await createArtist(a);
  const ven = await createVenue(h);
  await send(a, art, ven);
  const id = await firstHelloId(h);
  const menu = (text) => text.match(/<details class="more-menu"[\s\S]*?<\/details>/)[0];
  const rec = menu((await h.get(`/dashboard/hellos/${id}`)).text);
  assert.match(rec, /<summary class="more-summary">More/);
  assert.ok(rec.indexOf(`/report?type=hello&amp;id=${id}`) > 0, "Report");
  assert.ok(rec.indexOf(">Block<") > rec.indexOf(">Report<") - 0 && rec.indexOf("Report") < rec.indexOf("Block"), "Report before Block");
  const controls = [...rec.matchAll(/<(a|button)\b[^>]*>/g)].map((m) => m[0]);
  assert.match(controls.at(-1), /class="more-block"/, "Block is last");
  assert.match(rec, new RegExp(`action="/dashboard/hellos/${id}/block"`));
  // the sender of a pending hello can report it but cannot block (the block route refuses it too)
  const sen = menu((await a.get(`/dashboard/hellos/${id}`)).text);
  assert.match(sen, /Report/);
  assert.doesNotMatch(sen, /Block/);
  assert.equal((await a.post(`/dashboard/hellos/${id}/block`, {})).status, 404);
  // once accepted the sender gets Block too, still last
  await h.post(`/dashboard/hellos/${id}/accept`, {});
  const sen2 = menu((await a.get(`/dashboard/hellos/${id}`)).text);
  assert.ok(sen2.indexOf("Report") < sen2.indexOf("Block"));
  assert.match([...sen2.matchAll(/<(a|button)\b[^>]*>/g)].map((m) => m[0]).at(-1), /more-block/);
});

test("the contact reveal and the safety link appear only on an accepted hello", async () => {
  const a = await newUser("rev-a");
  const h = await newUser("rev-h");
  const aContact = `rev-a-${rnd(8)}@example.test`;
  const hContact = `rev-h-${rnd(8)}@example.test`;
  const art = await createArtist(a, { contact_value: aContact });
  const ven = await createVenue(h, { contact_value: hContact });
  await send(a, art, ven);
  const id = await firstHelloId(h);
  const pend = (await h.get(`/dashboard/hellos/${id}`)).text;
  assert.doesNotMatch(pend, /class="reveal|contact-grid|safety guide/);
  assert.equal(pend.includes(aContact), false);
  assert.equal((await a.get(`/dashboard/hellos/${id}`)).text.includes(hContact), false);
  const acc = await h.post(`/dashboard/hellos/${id}/accept`, {});
  assert.equal(acc.location, `/dashboard/hellos/${id}?notice=accepted`, "Accept lands on the hello page");
  const rec = (await h.get(`/dashboard/hellos/${id}?notice=accepted`)).text;
  assert.ok(rec.includes(aContact) && rec.includes(hContact));
  assert.match(rec, /class="reveal"/);
  assert.match(rec, /<a href="\/safety">safety guide<\/a>/);
  assert.match(stripTags(rec), /Their contact details are below/);
  const sen = (await a.get(`/dashboard/hellos/${id}`)).text;
  assert.ok(sen.includes(hContact));
  assert.match(sen, /<a href="\/safety">safety guide<\/a>/);
  // a declined hello never reveals anything
  const b = await newUser("rev-b");
  const art2 = await createArtist(b, { contact_value: `rev-b-${rnd(8)}@example.test` });
  await send(b, art2, ven);
  const id2 = await firstHelloId(h);
  const dec = await h.post(`/dashboard/hellos/${id2}/decline`, {});
  assert.equal(dec.location, "/dashboard/hellos?notice=declined");
  for (const c of [h, b]) {
    const t = (await c.get(`/dashboard/hellos/${id2}`)).text;
    assert.doesNotMatch(t, /class="reveal|contact-grid/);
    assert.equal(t.includes(art2.form.contact_value) || t.includes(hContact), false);
  }
});

test("Block from the hello page closes the pair and leaves the page for the inbox", async () => {
  const a = await newUser("blk-a");
  const h = await newUser("blk-h");
  const art = await createArtist(a);
  const ven = await createVenue(h);
  await send(a, art, ven);
  const id = await firstHelloId(h);
  const r = await h.post(`/dashboard/hellos/${id}/block`, {});
  assert.equal(r.status, 303);
  assert.equal(r.location, "/dashboard/hellos?notice=blocked");
  assert.equal(row(id).status, "declined");
  assert.deepEqual(tabCounts((await h.get("/dashboard/hellos")).text), { Waiting: 0, Accepted: 0, Sent: 0, Closed: 1 });
  assert.equal((await x_stranger()).status, 404);
  async function x_stranger() {
    return (await newUser("blk-x")).get(`/dashboard/hellos/${id}`);
  }
});
