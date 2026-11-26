// Email notices for hellos and the notification settings screen (plan 6.6, 6.5, section 8; card 1.5).
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { BASE, ROOT, Client, newUser, createArtist, createVenue, createTour, stripTags, rnd, future, firstHelloId, adminUser } from "./helpers.mjs";
import { digestSubject } from "../src/lib/alerts.js";
import { helloNotice, acceptNotice, NOTICE_DAILY_CAP } from "../src/lib/notices.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = promisify(execFile);
/**
 * The local database, read without blocking the event loop. helpers.sql() is synchronous, and while it blocks, wrangler dev can
 * close an idle keep-alive socket that the next request then reuses and fails on. Polling here would hit that every time.
 */
async function sql(query) {
  let last;
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const { stdout } = await run("wrangler", ["--config", join(ROOT, "wrangler.jsonc"), "d1", "execute", "pocket-venues", "--local", "--persist-to", join(ROOT, ".wrangler/state"), "--json", "--command", query], { env: { ...process.env, NO_COLOR: "1" }, maxBuffer: 1 << 24 });
      return JSON.parse(stdout)[0].results;
    } catch (e) {
      last = e;
      if (!/SQLITE_BUSY|locked/i.test(String(e.stderr || "") + String(e.stdout || ""))) throw e;
      await sleep(400);
    }
  }
  throw last;
}
const NOTE = "Hello there, we would love to have you play our living room some evening.";
const mails = async (email, kind) => (await sql(`SELECT kind, subject, body, mode FROM email_log WHERE to_email = '${email}'${kind ? ` AND kind = '${kind}'` : ""} ORDER BY id`));
/** Notices go out after the response (waitUntil), so wait until `n` rows exist, then a little longer to catch extras. */
async function waitMails(email, kind, n, ms = 10000) {
  const end = Date.now() + ms;
  let got = [];
  while (Date.now() < end) {
    got = await mails(email, kind);
    if (got.length >= n) break;
    await sleep(300);
  }
  await sleep(n ? 400 : 1500);
  return await mails(email, kind);
}
const sayHello = async (from, artist, venue, note = NOTE) => {
  const r = await from.post("/hello/new", { to: `v:${venue.slug}`, from: `a:${artist.id}`, note });
  assert.equal(r.status, 303, stripTags(r.text).slice(0, 200));
};
const cron = async () => {
  for (let i = 0; ; i++) {
    try {
      return assert.equal((await fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent("0 13 * * *")}`)).status, 200);
    } catch (e) {
      if (i >= 2 || e.name === "AssertionError") throw e;
      await sleep(1500);
    }
  }
};
const switches = async (email) => (await sql(`SELECT email_hellos, email_accepts, email_digest FROM users WHERE email = '${email}'`))[0];

test("migration 0009: three email switches on users, all on for a new member, plus the set-up card column and the log index", async () => {
  const cols = await sql("SELECT name, dflt_value, \"notnull\" FROM pragma_table_info('users')");
  for (const c of ["email_hellos", "email_accepts", "email_digest"]) {
    const col = cols.find((x) => x.name === c);
    assert.ok(col, c);
    assert.equal(String(col.dflt_value), "1", `${c} defaults on`);
  }
  assert.ok(cols.some((x) => x.name === "alerts_card_dismissed_at"));
  for (const old of ["email", "display_name", "is_admin", "suspended_at", "last_seen_at"]) assert.ok(cols.some((x) => x.name === old), `${old} not dropped`);
  assert.ok((await sql("SELECT name FROM pragma_index_list('email_log')")).some((r) => r.name === "idx_email_log_to"));
  const u = await newUser("notif-new");
  assert.deepEqual(await switches(u.email), { email_hellos: 1, email_accepts: 1, email_digest: 1 });
});

test("a hello emails its recipient and an accept emails its sender, with no note, address or contact details in either", async () => {
  const host = await newUser("notif-host");
  const player = await newUser("notif-player");
  const tag = rnd(6);
  const ven = await createVenue(host, { name: `Notice Room ${tag}`, private_address: `12 Secret Lane ${tag}`, contact_value: `hostcontact-${tag}@example.test` });
  const art = await createArtist(player, { name: `Notice Player ${tag}`, contact_value: `playercontact-${tag}@example.test` });
  await sayHello(player, art, ven);

  const got = await waitMails(host.email, "hello", 1);
  assert.equal(got.length, 1, "one hello email to the recipient");
  assert.equal(got[0].mode, "demo", "demo mode logs instead of sending");
  assert.equal(got[0].subject, `Notice Player ${tag} said hello to Notice Room ${tag}`);
  const id = await firstHelloId(host);
  assert.match(got[0].body, new RegExp(`/dashboard/hellos/${id}\\b`));
  assert.match(got[0].body, /\/account\/notifications/);
  assert.equal((await mails(player.email, "hello")).length, 0, "the sender gets no hello email");

  const acc = await host.post(`/dashboard/hellos/${id}/accept`);
  assert.equal(acc.status, 303);
  await host.post(`/dashboard/hellos/${id}/accept`); // a second click accepts nothing new
  const ac = await waitMails(player.email, "accepted", 1);
  assert.equal(ac.length, 1, "one accept email to the sender, even after a second click");
  assert.equal(ac[0].subject, `Notice Room ${tag} accepted your hello`);
  assert.match(ac[0].body, new RegExp(`/dashboard/hellos/${id}\\b`));
  assert.equal((await mails(host.email, "accepted")).length, 0, "the recipient gets no accept email");

  for (const m of [...got, ...ac]) {
    const all = m.subject + "\n" + m.body;
    for (const secret of [NOTE, NOTE.slice(0, 25), `12 Secret Lane ${tag}`, `hostcontact-${tag}`, `playercontact-${tag}`, host.email, player.email]) {
      assert.equal(all.includes(secret), false, `a ${m.kind} notice must not carry "${secret}"`);
    }
  }
});

test("no notice text can carry a note, an address or contact details: the builders take profile names and an id only", () => {
  const env = { SITE_URL: "https://pv.example" };
  const evil = { helloId: 7, fromName: "Sam\r\nBcc: x@evil.test", toName: "The Room", note: "NOTE-TEXT", contact_value: "CONTACT", private_address: "ADDRESS" };
  for (const fn of [helloNotice, acceptNotice]) {
    const m = fn(env, evil);
    assert.doesNotMatch(m.subject, /[\r\n]/, "names are flattened to one line");
    for (const s of ["NOTE-TEXT", "CONTACT", "ADDRESS"]) assert.equal((m.subject + m.text).includes(s), false);
    assert.match(m.text, /https:\/\/pv\.example\/dashboard\/hellos\/7/);
  }
});

test("the switches on /account/notifications stop hello and accept emails, and turn them back on", async () => {
  const host = await newUser("notif-off-host");
  const player = await newUser("notif-off-player");
  const tag = rnd(5);
  const ven = await createVenue(host, { name: `Quiet Room ${tag}` });
  const art = await createArtist(player, { name: `Quiet Player ${tag}` });

  const page = await host.get("/account/notifications");
  assert.equal(page.status, 200);
  const text = stripTags(page.text);
  for (const t of ["Email me when someone says hello", "Email me when someone accepts my hello", "Send my touring alerts digest"]) assert.ok(text.includes(t), t);
  assert.equal((page.text.match(/role="switch"[^>]*checked/g) || []).length, 3, "all three start on");
  assert.match(page.text, new RegExp(`id="venue-${ven.id}"`), "a block for the member's venue");

  for (const who of [host, player]) assert.equal((await who.post("/account/notifications", {})).status, 303);
  assert.deepEqual(await switches(host.email), { email_hellos: 0, email_accepts: 0, email_digest: 0 });
  assert.equal(((await host.get("/account/notifications")).text.match(/role="switch"[^>]*checked/g) || []).length, 0, "the page shows them off");

  await sayHello(player, art, ven);
  const id = await firstHelloId(host);
  assert.equal((await host.post(`/dashboard/hellos/${id}/accept`)).status, 303);
  assert.equal((await waitMails(host.email, "hello", 0)).length, 0, "hello emails off: nothing to the recipient");
  assert.equal((await mails(player.email, "accepted")).length, 0, "accept emails off: nothing to the sender");

  assert.equal((await host.post("/account/notifications", { email_hellos: "1", email_digest: "1" })).status, 303);
  assert.deepEqual(await switches(host.email), { email_hellos: 1, email_accepts: 0, email_digest: 1 });
});

test(`hello and accept emails stop at ${NOTICE_DAILY_CAP} per member per day, counted together, and the extra is logged as capped`, async () => {
  const host = await newUser("notif-cap-host");
  const tag = rnd(5);
  const ven = await createVenue(host, { name: `Busy Room ${tag}` });
  const hostArt = await createArtist(host, { name: `Busy Host Plays ${tag}` });
  const senders = [];
  for (let i = 0; i < NOTICE_DAILY_CAP + 1; i++) {
    const s = await newUser(`notif-cap-${i}`);
    s.art = await createArtist(s, { name: `Cap Sender ${i} ${tag}` });
    senders.push(s);
  }
  for (const s of senders) await sayHello(s, s.art, ven);
  await waitMails(host.email, "hello", NOTICE_DAILY_CAP + 1);
  const rows = await mails(host.email, "hello");
  assert.equal(rows.filter((r) => r.mode === "demo").length, NOTICE_DAILY_CAP, `only ${NOTICE_DAILY_CAP} go out`);
  assert.equal(rows.filter((r) => r.mode === "capped").length, 1, "the sixth is logged as capped");
  assert.equal(rows.find((r) => r.mode === "capped").body, null, "a capped row keeps no body");

  // The same member's accept email counts against the same cap.
  const back = await createVenue(senders[0], { name: `Return Room ${tag}` });
  const r = await host.post("/hello/new", { to: `v:${back.slug}`, from: `a:${hostArt.id}`, note: NOTE });
  assert.equal(r.status, 303);
  const hid = await firstHelloId(senders[0]);
  assert.equal((await senders[0].post(`/dashboard/hellos/${hid}/accept`)).status, 303);
  const acc = await waitMails(host.email, "accepted", 1);
  assert.deepEqual(acc.map((x) => x.mode), ["capped"]);
  assert.equal((await waitMails(senders[0].email, "hello", 1)).filter((x) => x.mode === "demo").length, 1, "the other member's own cap is separate");

  const admin = await adminUser();
  assert.match(stripTags((await admin.get("/admin/email")).text), /Not sent, over the daily limit of hello emails/);
});

test("/account/notifications: signed out goes to sign in; the POST routes check origin, CSRF, session and ownership", async () => {
  const anon = new Client();
  const g = await anon.get("/account/notifications");
  assert.equal(g.status, 303);
  assert.equal(g.location, "/signin?next=%2Faccount%2Fnotifications");
  assert.equal((await anon.request("POST", "/account/notifications", { form: { email_hellos: "1" } })).status, 401);

  const a = await newUser("notif-sec-a");
  const b = await newUser("notif-sec-b");
  const va = await createVenue(a, { name: "Owner Room " + rnd(4) });
  assert.equal((await a.post("/account/notifications", {}, { origin: "https://evil.example" })).status, 403, "foreign origin");
  assert.equal((await a.post("/account/notifications", {}, { csrf: false })).status, 403, "no CSRF token");
  assert.equal((await a.post("/account/notifications", { _csrf: "x".repeat(43) })).status, 403, "wrong CSRF token");
  assert.deepEqual(await switches(a.email), { email_hellos: 1, email_accepts: 1, email_digest: 1 }, "nothing was saved");

  const steal = await b.post(`/account/notifications/venues/${va.id}`, { alerts_on: "1", alert_radius: "150" });
  assert.equal(steal.status, 404, "someone else's venue");
  assert.equal((await sql(`SELECT alerts_on FROM venues WHERE id = ${va.id}`))[0].alerts_on, 0, "and it is unchanged");
  assert.equal((await a.post(`/account/notifications/venues/${va.id}`, { alerts_on: "1" }, { csrf: false })).status, 403);
  assert.equal((await a.post("/account/notifications/venues/abc", { alerts_on: "1" })).status, 404);
  assert.equal((await a.get(`/account/notifications/venues/${va.id}`)).status, 405, "POST only");

  const none = await b.get("/account/notifications");
  assert.match(stripTags(none.text), /Touring alerts are for spaces/, "a member with no venue is told how to get alerts");
  assert.match(none.text, /href="\/account\/notifications" aria-current="page">Notifications</, "the Me menu links here");
});

test("a venue's alert controls on the notification screen save like the venue editor and reconcile alerts at once", async () => {
  const host = await newUser("notif-venue-host");
  const player = await newUser("notif-venue-player");
  const tag = rnd(5);
  const ven = await createVenue(host, { name: `Set Room ${tag}`, place: "Montpelier, VT" });
  const art = await createArtist(player, { name: `Set Player ${tag}`, genres: ["Folk"] });
  await createTour(player, art.id, { title: "Set Tour " + tag, stops: [{ place: "Burlington, VT", from: future(20), to: future(21) }, { place: "Albany, NY", from: future(25), to: future(25) }] });
  const count = async () => (await sql(`SELECT COUNT(*) AS n FROM tour_alerts WHERE venue_id = ${ven.id} AND artist_id = ${art.id}`))[0].n;
  assert.equal(await count(), 0, "alerts are off to start");

  const ok = await host.post(`/account/notifications/venues/${ven.id}`, { alerts_on: "1", alert_radius: "50", alert_genres: ["Folk"] });
  assert.equal(ok.status, 303);
  assert.equal(ok.location, `/account/notifications?notice=alerts_saved#venue-${ven.id}`);
  const v = (await sql(`SELECT alerts_on, alert_radius, alert_genres, alerts_paused FROM venues WHERE id = ${ven.id}`))[0];
  assert.deepEqual(v, { alerts_on: 1, alert_radius: 50, alert_genres: '["Folk"]', alerts_paused: 0 });
  assert.equal(await count(), 1, "the Burlington stop is now an alert (Albany is too far)");
  assert.match(stripTags((await host.get("/dashboard/alerts")).text), new RegExp(`Set Player ${tag}`));

  assert.equal((await host.post(`/account/notifications/venues/${ven.id}`, { alerts_on: "1", alert_radius: "50", alerts_paused: "1" })).status, 303);
  assert.equal((await sql(`SELECT alerts_paused FROM venues WHERE id = ${ven.id}`))[0].alerts_paused, 1);
  assert.doesNotMatch(stripTags((await host.get("/dashboard/alerts")).text), new RegExp(`Set Player ${tag}`), "paused hides the feed");
});

test("the digest skips members who turned it off, and their alerts wait for when they turn it back on", async () => {
  const host = await newUser("notif-digest-host");
  const player = await newUser("notif-digest-player");
  const tag = rnd(5);
  await createVenue(host, { name: `Digest Off Room ${tag}`, place: "Montpelier, VT", alerts_on: "1" });
  const art = await createArtist(player, { name: `Digest Off Player ${tag}` });
  await createTour(player, art.id, { title: "Digest Off Tour " + tag, stops: [{ place: "Burlington, VT", from: future(3), to: future(3) }, { place: "Albany, NY", from: future(5), to: future(5) }] });
  assert.equal((await host.post("/account/notifications", { email_hellos: "1", email_accepts: "1" })).status, 303);

  await cron();
  assert.equal((await waitMails(host.email, "digest", 0)).length, 0, "digest off: nothing sent or logged");

  assert.equal((await host.post("/account/notifications", { email_hellos: "1", email_accepts: "1", email_digest: "1" })).status, 303);
  await cron();
  const got = await waitMails(host.email, "digest", 1);
  assert.equal(got.length, 1, "digest on again: the waiting alert goes out");
  // Other artists (the demo seed, earlier tests) may pass near Montpelier too, so the count is not fixed here.
  assert.match(got[0].subject, new RegExp(`^\\d+ artists? (is|are) passing near Digest Off Room ${tag}( this week)?$`));
  assert.match(got[0].body, new RegExp(`Digest Off Player ${tag}`));
  assert.match(got[0].body, /\/account\/notifications/);
});

test("the digest subject is one plain sentence naming the count and the space", () => {
  const now = new Date("2026-12-01T15:00:00Z");
  const row = (artist_id, venue_name, date_from) => ({ artist_id, venue_name, date_from });
  assert.equal(digestSubject([row(1, "The Back Room", "2026-12-03"), row(2, "The Back Room", "2026-12-05")], now), "2 artists are passing near The Back Room this week");
  assert.equal(digestSubject([row(1, "The Back Room", "2026-12-03"), row(1, "The Back Room", "2026-12-04")], now), "1 artist is passing near The Back Room this week", "two stops by one artist count once");
  assert.equal(digestSubject([row(1, "The Back Room", "2026-12-20")], now), "1 artist is passing near The Back Room", "no 'this week' when a stop is later");
  assert.equal(digestSubject([row(1, "A Room", "2026-12-03"), row(2, "B Room", "2026-12-20")], now), "2 artists are passing near A Room and B Room");
  assert.equal(digestSubject([row(1, "A Room", "2026-12-03"), row(2, "B Room", "2026-12-03"), row(3, "C Room", "2026-12-03")], now), "3 artists are passing near A Room and 2 other spaces this week");
  for (const s of [digestSubject([row(1, "Line\r\nBreak", "2026-12-03")], now)]) assert.doesNotMatch(s, /[\r\n]/);
});

test("the alerts page shows a dismissible set-up card while one of the member's venues has alerts off", async () => {
  const host = await newUser("notif-card");
  const tag = rnd(5);
  const on = await createVenue(host, { name: `Card On ${tag}`, alerts_on: "1" });
  const off = await createVenue(host, { name: `Card Off ${tag}` });
  const p = await host.get("/dashboard/alerts");
  const card = (p.text.match(/<aside class="coach setup-card"[\s\S]*?<\/aside>/) || [])[0];
  assert.ok(card, "the card shows");
  assert.ok(p.text.indexOf("data-setup-card") < p.text.indexOf('class="alert-settings"'), "at the top, above the alert list");
  assert.match(stripTags(card), /Get told when artists pass near you/);
  assert.match(stripTags(card), new RegExp(`Touring alerts are off for Card Off ${tag}`));
  assert.equal((card.match(/class="btn btn-primary[^"]*"/g) || []).length, 1, "one button");
  assert.match(card, new RegExp(`href="/account/notifications#venue-${off.id}"`));

  assert.equal((await host.post("/dashboard/alerts/setup-card/dismiss", {}, { csrf: false })).status, 403, "CSRF checked");
  const d = await host.post("/dashboard/alerts/setup-card/dismiss");
  assert.equal(d.status, 303);
  assert.ok((await sql(`SELECT alerts_card_dismissed_at FROM users WHERE email = '${host.email}'`))[0].alerts_card_dismissed_at);
  assert.doesNotMatch((await host.get("/dashboard/alerts")).text, /data-setup-card/, "gone once dismissed");

  const allOn = await newUser("notif-card-on");
  await createVenue(allOn, { name: `All On ${tag}`, alerts_on: "1" });
  assert.doesNotMatch((await allOn.get("/dashboard/alerts")).text, /data-setup-card/, "no card when every venue has alerts on");
  const noVenue = await newUser("notif-card-none");
  const nv = await noVenue.get("/dashboard/alerts");
  assert.doesNotMatch(nv.text, /data-setup-card/);
  assert.match(stripTags(nv.text), /List your space first/);
  assert.ok(on.id);
});
