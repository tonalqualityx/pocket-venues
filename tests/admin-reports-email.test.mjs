// The reports queue and the email log (card 1.9, plan 6.19 and 6.20).
import test from "node:test";
import assert from "node:assert/strict";
import { Client, adminUser, demoUser, newUser, createArtist, createVenue, sql, stripTags, rnd } from "./helpers.mjs";
import { firstHelloId, helloIds } from "./helpers.mjs";

const ADMIN_EMAIL = "admin@pocketvenues.com";
const NOTE_TEXT = "Hello there, I would love to play your space sometime this year.";
const reportIdFor = (type, id) => sql(`SELECT id FROM reports WHERE target_type = '${type}' AND target_id = ${id} ORDER BY id DESC LIMIT 1`)[0].id;
const logRows = (action, targetId) => sql(`SELECT * FROM admin_log WHERE action = '${action}' AND target_id = ${targetId} ORDER BY id DESC`);
const logCount = () => sql(`SELECT COUNT(*) AS n FROM admin_log`)[0].n;
const act = (admin, id, form) => admin.post(`/admin/reports/${id}/act`, form);

async function reportedArtist(reason = "spam") {
  const owner = await newUser("rqowner");
  const art = await createArtist(owner, { name: "Queue Act " + rnd(5) });
  const rep = await newUser("rqrep");
  assert.equal((await rep.post("/report", { type: "artist", id: art.id, reason, details: "Looks fake to me." })).status, 303);
  return { owner, art, rep, rid: reportIdFor("artist", art.id) };
}

test("reports queue: Open and Resolved tabs split the list", async () => {
  const admin = await adminUser();
  const { art, rid, rep } = await reportedArtist("harassment");
  const open = await admin.get("/admin/reports");
  assert.equal(open.status, 200);
  assert.match(open.text, new RegExp(`data-report="${rid}"`));
  assert.match(open.text, /Open \(\d+\)/);
  assert.match(open.text, /Resolved \(\d+\)/);
  const card = open.text.split("<article").slice(1).find((x) => x.includes(`data-report="${rid}"`));
  const text = stripTags(card);
  assert.match(text, /Harassment or hate/, "the reason");
  assert.match(text, /Abuse, threats or hate aimed at someone/, "its one-line gloss");
  assert.ok(text.includes(rep.name), "the reporter");
  assert.match(card, /<time datetime="\d{4}-/, "the time");
  assert.match(text, new RegExp(art.name), "the snapshot");
  assert.match(text, /As it was when reported/);
  assert.ok(card.includes("Take action"), "one menu");
  const resolvedBefore = await admin.get("/admin/reports?tab=resolved");
  assert.doesNotMatch(resolvedBefore.text, new RegExp(`data-report="${rid}"`), "an open report is not on the Resolved tab");

  assert.equal((await act(admin, rid, { action: "dismiss", note: "Checked, it is fine." })).status, 303);
  const openAfter = await admin.get("/admin/reports");
  assert.doesNotMatch(openAfter.text, new RegExp(`data-report="${rid}"`), "resolved reports leave the Open tab");
  const done = await admin.get("/admin/reports?tab=resolved");
  assert.match(done.text, new RegExp(`data-report="${rid}"`));
});

test("reports queue: the menu lists the risky action last and only what applies", async () => {
  const admin = await adminUser();
  const { rid } = await reportedArtist();
  const q = (await admin.get("/admin/reports")).text;
  const card = q.split("<article").slice(1).find((x) => x.includes(`data-report="${rid}"`));
  const values = [...card.matchAll(/name="action" value="([a-z_]+)"/g)].map((m) => m[1]);
  assert.deepEqual(values, ["dismiss", "hide_profile", "suspend"]);
  assert.doesNotMatch(card, /hide_sender/, "hide sender is only for a reported hello");
  assert.match(card, /name="note"[^>]* required/);
});

test("reports queue: a note is required, checked on the server, and nothing changes without one", async () => {
  const admin = await adminUser();
  const { art, owner, rid } = await reportedArtist();
  const before = logCount();
  for (const form of [{ action: "hide_profile" }, { action: "hide_profile", note: "   " }, { action: "suspend", note: "" }, { action: "dismiss", note: "\n\t" }]) {
    const r = await act(admin, rid, form);
    assert.equal(r.status, 422, JSON.stringify(form));
    assert.match(stripTags(r.text), /Add a note/);
    assert.match(r.text, new RegExp(`data-report="${rid}"`), "the form comes back with the report");
  }
  const noAction = await act(admin, rid, { note: "A note but no action" });
  assert.equal(noAction.status, 422);
  assert.match(stripTags(noAction.text), /Choose what to do/);
  const tooLong = await act(admin, rid, { action: "dismiss", note: "x".repeat(501) });
  assert.equal(tooLong.status, 422);
  assert.equal((await act(admin, rid, { action: "hide_sender", note: "wrong kind for an artist report" })).status, 400, "an action that does not apply to this report");
  assert.equal((await act(admin, rid, { action: "nonsense", note: "whatever" })).status, 400);
  assert.equal(logCount(), before, "no log rows were written");
  const row = sql(`SELECT resolved_at, resolution FROM reports WHERE id = ${rid}`)[0];
  assert.equal(row.resolved_at, null);
  assert.equal((await new Client().get(`/a/${art.slug}`)).status, 200, "nothing was hidden");
  assert.equal(sql(`SELECT suspended_at FROM users WHERE email = '${owner.email}'`)[0].suspended_at, null);
});

test("reports queue: every action writes the admin's own note to the action log and shows who did what", async () => {
  const admin = await adminUser();
  const adminId = sql(`SELECT id FROM users WHERE email = '${ADMIN_EMAIL}'`)[0].id;
  const resolvedCard = async (rid) => stripTags((await admin.get("/admin/reports?tab=resolved")).text.split("<article").slice(1).find((x) => x.includes(`data-report="${rid}"`)));

  // dismiss
  const d = await reportedArtist();
  const dn = "Dismiss note " + rnd(6);
  assert.equal((await act(admin, d.rid, { action: "dismiss", note: dn })).status, 303);
  const dl = logRows("report_dismissed", d.rid)[0];
  assert.equal(dl.note, dn);
  assert.equal(dl.admin_user_id, adminId);
  assert.equal(dl.target_type, "report");
  const dr = sql(`SELECT resolved_by, resolution, resolution_note FROM reports WHERE id = ${d.rid}`)[0];
  assert.deepEqual(dr, { resolved_by: adminId, resolution: "dismiss", resolution_note: dn });
  const dText = await resolvedCard(d.rid);
  assert.match(dText, /Dismissed the report by/);
  assert.ok(dText.includes(dn));
  assert.equal((await new Client().get(`/a/${d.art.slug}`)).status, 200, "dismiss hides nothing");
  assert.equal((await act(admin, d.rid, { action: "dismiss", note: "again" })).status, 303, "a second try on a resolved report is a no-op redirect");
  assert.equal(logRows("report_dismissed", d.rid).length, 1);

  // hide profile
  const h = await reportedArtist();
  const hn = "Hide note " + rnd(6);
  assert.equal((await act(admin, h.rid, { action: "hide_profile", note: hn })).status, 303);
  assert.equal((await new Client().get(`/a/${h.art.slug}`)).status, 404);
  assert.equal(logRows("profile_hidden", h.art.id)[0].note, hn);
  assert.equal(sql(`SELECT resolution FROM reports WHERE id = ${h.rid}`)[0].resolution, "hide_profile");
  assert.match(await resolvedCard(h.rid), /Hid the profile by/);

  // hide sender (a reported hello)
  const s = await newUser("rqsend");
  const r = await newUser("rqrecv");
  const art = await createArtist(s, { name: "Queue Sender " + rnd(5) });
  const ven = await createVenue(r);
  assert.equal((await s.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: NOTE_TEXT })).status, 303);
  const hid = (await firstHelloId(r));
  await r.post("/report", { type: "hello", id: hid, reason: "unsafe", details: "Scary" });
  const hrid = reportIdFor("hello", hid);
  const hello = (await admin.get("/admin/reports")).text.split("<article").slice(1).find((x) => x.includes(`data-report="${hrid}"`));
  assert.deepEqual([...hello.matchAll(/name="action" value="([a-z_]+)"/g)].map((m) => m[1]), ["dismiss", "hide_sender", "suspend"]);
  const sn = "Sender note " + rnd(6);
  assert.equal((await act(admin, hrid, { action: "hide_sender", note: sn })).status, 303);
  assert.equal((await new Client().get(`/a/${art.slug}`)).status, 404);
  assert.equal(logRows("sender_hidden", art.id)[0].note, sn);
  assert.match(await resolvedCard(hrid), /Hid the sender's profile by/);

  // suspend the member
  const p = await reportedArtist();
  const pn = "Suspend note " + rnd(6);
  assert.equal((await act(admin, p.rid, { action: "suspend", note: pn })).status, 303);
  const ownerId = sql(`SELECT id FROM users WHERE email = '${p.owner.email}'`)[0].id;
  assert.ok(sql(`SELECT suspended_at FROM users WHERE id = ${ownerId}`)[0].suspended_at, "suspended");
  assert.equal(logRows("member_suspended", ownerId)[0].note, pn);
  assert.equal(sql(`SELECT resolution, resolved_by FROM reports WHERE id = ${p.rid}`)[0].resolution, "suspend");
  assert.equal((await new Client().get(`/a/${p.art.slug}`)).status, 404, "their profile is hidden");
  assert.equal(sql(`SELECT admin_hidden FROM artists WHERE id = ${p.art.id}`)[0].admin_hidden, 2, "hidden the suspend way, so restore brings it back");
  const pText = await resolvedCard(p.rid);
  assert.match(pText, /Suspended the member by/);
  assert.ok(pText.includes(pn));
  // the action log page shows the admin's note
  assert.ok(stripTags((await admin.get("/admin/log")).text).includes(pn));
});

test("reports queue and email log are admin only", async () => {
  const { rid } = await reportedArtist();
  const demo = await demoUser();
  const admin = await adminUser();
  const before = logCount();
  for (const who of [new Client(), demo]) {
    for (const p of ["/admin/reports", "/admin/reports?tab=resolved", "/admin/email"]) assert.equal((await who.get(p)).status, 404, p);
  }
  assert.equal((await demo.post(`/admin/reports/${rid}/act`, { action: "dismiss", note: "I am not an admin" })).status, 404);
  assert.equal((await demo.post("/admin/email/test", {})).status, 404);
  assert.equal((await new Client().post(`/admin/reports/${rid}/act`, { action: "dismiss", note: "x" }, { csrf: false })).status, 401);
  assert.equal((await new Client().post("/admin/email/test", {}, { csrf: false })).status, 401);
  // the admin's own protections: no CSRF token, wrong origin
  assert.equal((await admin.post(`/admin/reports/${rid}/act`, { action: "dismiss", note: "x" }, { csrf: false })).status, 403);
  assert.equal((await admin.post(`/admin/reports/${rid}/act`, { action: "dismiss", note: "x" }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await admin.post("/admin/email/test", {}, { csrf: false })).status, 403);
  assert.equal((await admin.post("/admin/email/test", {}, { origin: "https://evil.example" })).status, 403);
  assert.equal((await admin.get(`/admin/reports/${rid}/act`)).status >= 400, true, "not a GET route");
  assert.equal(logCount(), before);
  assert.equal(sql(`SELECT resolved_at FROM reports WHERE id = ${rid}`)[0].resolved_at, null);
});

test("email log: lists the newest 100, masks every address, never shows a body", async () => {
  const admin = await adminUser();
  const tag = rnd(6);
  sql(`INSERT INTO email_log (kind, to_email, subject, body, mode, created_at) VALUES ('invite', 'dana.${tag}@example.test', 'SUBJECTLEAK${tag}', 'BODYLEAK${tag}', 'sent', strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);
  sql(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 110) INSERT INTO email_log (kind, to_email, subject, body, mode, created_at) SELECT 'digest', 'cap' || i || '.${tag}@bulk${tag}.example.test', 's', NULL, 'demo', strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM n`);
  const page = await admin.get("/admin/email");
  assert.equal(page.status, 200);
  const rows = page.text.split('<li class="log-row"').length - 1;
  assert.equal(rows, 100, "capped at 100");
  const text = stripTags(page.text);
  assert.doesNotMatch(page.text, new RegExp(`@bulk${tag}\\.example\\.test`), "no full address");
  assert.doesNotMatch(page.text, /cap\d+\.[a-z0-9]+@/, "no local part either");
  assert.doesNotMatch(page.text, new RegExp(`dana\\.${tag}`));
  assert.doesNotMatch(text, /BODYLEAK|SUBJECTLEAK/, "no bodies or subjects");
  assert.match(page.text, /data-masked>c\*\*\*[0-9a-f]@b\*\*\*\.test</, "the middle is hidden");
  assert.match(text, /Digest/);
  assert.match(text, /Logged only, demo mode/);
  assert.match(page.text, /<time datetime="\d{4}-/);
  // the dana row is older than the 110 bulk rows, so it is pushed out; a recent one shows with its kind and status
  sql(`INSERT INTO email_log (kind, to_email, subject, body, mode, created_at) VALUES ('invite', 'dana.${tag}@example.test', 'x', NULL, 'sent', strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);
  const again = await admin.get("/admin/email");
  assert.match(again.text, /data-masked>d\*\*\*[0-9a-f]@e\*\*\*\.test</);
  assert.match(stripTags(again.text.split('<li class="log-row" data-kind="invite"')[1]), /Sent/);
  assert.equal(again.text.split('<li class="log-row"').length - 1, 100);
  // the page is its own copy-clean page: no dashes or exclamation marks
  assert.equal(/[–—]/.test(page.text), false);
  assert.equal(stripTags(page.text).includes("!"), false);
});

test("email log: the test send goes only to the signed-in admin, even when the request names someone else", async () => {
  const admin = await adminUser();
  const lastId = () => sql(`SELECT COALESCE(MAX(id), 0) AS n FROM email_log`)[0].n;
  const before = lastId();
  const page = await admin.get("/admin/email");
  assert.match(page.text, /action="\/admin\/email\/test"/);
  assert.match(stripTags(page.text), /Send a test email to me/);
  assert.doesNotMatch(page.text, /name="(to|email|recipient|address)"/, "the form has no recipient field");
  const r = await admin.post("/admin/email/test", { to: "victim@example.test", recipient: "victim@example.test", email: "victim@example.test", address: "victim@example.test", cc: "victim@example.test", bcc: "victim@example.test" });
  assert.equal(r.status, 303);
  assert.match(r.location, /^\/admin\/email\?notice=test_(sent|logged)$/);
  const rows = sql(`SELECT kind, to_email, mode, body FROM email_log WHERE id > ${before}`);
  assert.equal(rows.length, 1, "exactly one email");
  assert.equal(rows[0].kind, "test");
  assert.equal(rows[0].to_email, ADMIN_EMAIL);
  assert.equal(rows[0].body, null);
  assert.notEqual(rows[0].mode, "demo", "a test send is real even in demo mode, so it is never just logged");
  assert.ok(["sent", "failed"].includes(rows[0].mode));
  assert.equal(sql(`SELECT COUNT(*) AS n FROM email_log WHERE to_email LIKE 'victim%'`)[0].n, 0);
  const shown = await admin.get(r.location);
  assert.match(stripTags(shown.text), /Test/);
});

test("admin home counts the emails of the last 24 hours", async () => {
  const admin = await adminUser();
  const count = async () => {
    const t = stripTags((await admin.get("/admin")).text);
    const m = t.match(/Email log (\d+) emails? in the last 24 hours/);
    assert.ok(m, "an Email log row: " + t.slice(0, 300));
    return Number(m[1]);
  };
  assert.match((await admin.get("/admin")).text, /href="\/admin\/email"/);
  const n0 = await count();
  sql(`INSERT INTO email_log (kind, to_email, subject, body, mode, created_at) VALUES ('digest', 'old@example.test', 's', NULL, 'demo', strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 days'))`);
  assert.equal(await count(), n0, "an email from two days ago is not counted");
  sql(`INSERT INTO email_log (kind, to_email, subject, body, mode, created_at) VALUES ('digest', 'new@example.test', 's', NULL, 'demo', strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 hours'))`);
  assert.equal(await count(), n0 + 1, "an email from an hour ago is");
});
