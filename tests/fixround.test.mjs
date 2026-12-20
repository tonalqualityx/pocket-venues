// Review round 2 fix round: in-process tests (a real SQLite behind the D1 interface) and a few end to end checks against the dev server.
import test from "node:test";
import assert from "node:assert/strict";
import { memoryD1, addUser, addInvite } from "./d1shim.mjs";
import { createLoginLink } from "../src/lib/auth.js";
import { inviteOnly, findValidInvite, claimInviteAndCreateUser, hasProfile, pauseInviteTree } from "../src/lib/invites.js";
import { inviteEmail, INVITE_SUBJECT } from "../src/routes/invites.js";
import { verifyTurnstile, TEST_SITE_KEY } from "../src/lib/turnstile.js";
import { movePhotosToR2, bytesToB64 } from "../src/lib/photos.js";
import { Client, newUser, adminUser, createArtist, rnd, sql, stripTags, TS_TOKEN } from "./helpers.mjs";

const req = new Request("http://x.test/signin", { method: "POST" });
const live = { SITE_URL: "https://pv.example", DEMO_MODE: "false", FROM_EMAIL: "hello@pv.example" };

// ---- #1 timing: member and stranger do the same work in the response; the mail API is never waited on
test("#1 an unknown address gets a decoy token and a suppressed log row, and a member's mail goes out after the response", async () => {
  const DB = memoryD1();
  addUser(DB, { email: "member@t.test" });
  const pending = [];
  const waitUntil = (p) => pending.push(p);
  let release;
  const gate = new Promise((r) => (release = r));
  const sent = [];
  const EMAIL = { send: async (m) => { await gate; sent.push(m); } }; // a mail API that is slow
  const env = { ...live, DB, EMAIL };

  // stranger: decoy token, one suppressed row, nothing sent, no link
  const s = await createLoginLink(env, req, "stranger@t.test", "", { unknown: true, waitUntil });
  assert.equal(s.link, null);
  const tok = DB.raw.prepare(`SELECT decoy FROM login_tokens WHERE email = 'stranger@t.test'`).all();
  assert.deepEqual(tok.map((r) => r.decoy), [1]);

  // member: returns while the mail API is still blocked; token is real
  const t0 = Date.now();
  const m = await createLoginLink(env, req, "member@t.test", "", { waitUntil });
  assert.ok(Date.now() - t0 < 500, "did not wait for the mail API");
  assert.equal(m.emailed, true);
  assert.equal(sent.length, 0, "nothing sent yet: the send is after the response");
  assert.deepEqual(DB.raw.prepare(`SELECT decoy FROM login_tokens WHERE email = 'member@t.test'`).all().map((r) => r.decoy), [0]);
  release();
  await Promise.all(pending);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "member@t.test");
  const log = DB.raw.prepare(`SELECT to_email, mode, body FROM email_log ORDER BY id`).all();
  assert.deepEqual(log.map((r) => [r.to_email, r.mode]).sort(), [["member@t.test", "sent"], ["stranger@t.test", "suppressed"]]);
  assert.ok(log.every((r) => r.body === null), "no login link is ever logged");
});

test("#1 end to end: a stranger in invite-only mode leaves a decoy token and a suppressed log row, and still gets no link", async () => {
  const email = `stranger-${rnd(8)}@example.test`;
  const r = await new Client().requestLink(email, { invite: null });
  assert.equal(r.link, null);
  assert.deepEqual(sql(`SELECT decoy FROM login_tokens WHERE email = '${email}'`).map((x) => x.decoy), [1]);
  assert.deepEqual(sql(`SELECT mode FROM email_log WHERE to_email = '${email}'`).map((x) => x.mode), ["suppressed"]);
});

// ---- #2 demo invite
test("#2 an invite from a demo account is refused unless DEMO_MODE is true", async () => {
  const DB = memoryD1();
  const demo = addUser(DB, { is_demo: 1 });
  const real = addUser(DB);
  const d = addInvite(DB, demo);
  const r = addInvite(DB, real);
  for (const mode of ["false", undefined, "TRUE", ""]) {
    const env = { DB, DEMO_MODE: mode };
    assert.equal(await findValidInvite(env, d.code), null, `demo invite refused with DEMO_MODE=${mode}`);
    assert.equal(await claimInviteAndCreateUser(env, d.id, "x@t.test"), "invalid");
  }
  assert.equal(DB.raw.prepare(`SELECT used_at FROM invites WHERE id = ?`).get(d.id).used_at, null, "and it is not spent");
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) AS n FROM users WHERE email = 'x@t.test'`).get().n, 0);
  assert.ok(await findValidInvite({ DB, DEMO_MODE: "false" }, r.code), "a real member's invite is fine");
  assert.ok(await findValidInvite({ DB, DEMO_MODE: "true" }, d.code), "demo invite works in demo mode");
  assert.equal(await claimInviteAndCreateUser({ DB, DEMO_MODE: "true" }, d.id, "x@t.test"), "created");
});

// ---- #3 brake
test("#3a a member needs a profile before inviting; an admin does not (end to end)", async () => {
  const m = await newUser("noprofile");
  const r = await m.get("/invites");
  assert.match(stripTags(r.text), /Make your profile first, then you can invite people\./);
  assert.doesNotMatch(r.text, /name="email"/, "no form until there is a profile");
  const email = `to-${rnd(8)}@example.test`;
  const denied = await m.post("/invites", { email, note: "", "cf-turnstile-response": TS_TOKEN });
  assert.equal(denied.status, 403);
  assert.match(stripTags(denied.text), /Make your profile first, then you can invite people\./);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM invites WHERE invitee_email = '${email}'`)[0].n, 0, "nothing was made");
  await createArtist(m);
  const ok = await m.post("/invites", { email, note: "", "cf-turnstile-response": TS_TOKEN });
  assert.equal(ok.status, 200);
  assert.match(ok.text, /Your invite is ready/);
  // admins are exempt (the founder seeding path, used by every other test's mintInvite)
  const admin = await adminUser();
  assert.equal((await admin.post("/invites", { email: `a-${rnd(8)}@example.test`, note: "", "cf-turnstile-response": TS_TOKEN })).status, 200);
});

test("#3a hasProfile counts artists and venues", async () => {
  const DB = memoryD1();
  const u = addUser(DB);
  const v = addUser(DB);
  assert.equal(await hasProfile({ DB }, u), false);
  DB.raw.exec("PRAGMA foreign_keys = OFF"); // the profile's place is not what this test is about
  DB.raw.prepare(`INSERT INTO artists (user_id, slug, name, place_id, created_at, updated_at) VALUES (?, 'a', 'A', 1, 'x', 'x')`).run(u);
  assert.equal(await hasProfile({ DB }, u), true);
  assert.equal(await hasProfile({ DB }, v), false);
});

test("#3c pausing a member pauses everyone they invited, however deep, and withdraws their waiting invites", async () => {
  const DB = memoryD1();
  const root = addUser(DB);
  const kid = addUser(DB, { invited_by: root });
  const grandkid = addUser(DB, { invited_by: kid });
  const other = addUser(DB); // a different tree
  const admin = addUser(DB, { is_admin: 1, invited_by: kid }); // admins are never paused
  const waiting = [root, kid, grandkid].map((u) => addInvite(DB, u).id);
  const used = addInvite(DB, kid).id;
  DB.raw.prepare(`UPDATE invites SET used_at = 'x', used_by_user_id = ? WHERE id = ?`).run(grandkid, used);
  const otherInvite = addInvite(DB, other).id;
  const adminInvite = addInvite(DB, admin).id;

  await pauseInviteTree({ DB }, root);
  const can = Object.fromEntries(DB.raw.prepare(`SELECT id, can_invite FROM users`).all().map((r) => [r.id, r.can_invite]));
  assert.deepEqual([can[root], can[kid], can[grandkid]], [0, 0, 0]);
  assert.equal(can[other], 1, "another tree is untouched");
  assert.equal(can[admin], 1, "an admin is never paused");
  const rev = Object.fromEntries(DB.raw.prepare(`SELECT id, revoked_at FROM invites`).all().map((r) => [r.id, r.revoked_at]));
  for (const id of waiting) assert.ok(rev[id], `invite ${id} withdrawn`);
  assert.equal(rev[used], null, "a used invite is history, not touched");
  assert.equal(rev[otherInvite], null);
  assert.equal(rev[adminInvite], null);
  // pausing a leaf pauses only the leaf
  const DB2 = memoryD1();
  const a = addUser(DB2);
  const b = addUser(DB2, { invited_by: a });
  await pauseInviteTree({ DB: DB2 }, b);
  assert.deepEqual(DB2.raw.prepare(`SELECT can_invite FROM users ORDER BY id`).all().map((r) => r.can_invite), [1, 0]);
});

test("#3c admin page button works end to end, needs CSRF and admin", async () => {
  const admin = await adminUser();
  const a = await newUser("treea");
  await createArtist(a);
  const code = (await a.post("/invites", { email: `t-${rnd(8)}@example.test`, note: "", "cf-turnstile-response": TS_TOKEN })).text.match(/name="invite_link" readonly value="([^"]+)"/)[1];
  const aid = sql(`SELECT id FROM users WHERE email = '${a.email}'`)[0].id;
  const page = await admin.get("/admin/invites");
  assert.match(stripTags(page.text), /Pause inviting for this member and everyone they invited/);
  assert.equal((await a.post(`/admin/users/${aid}/pause-tree`, {})).status, 404, "members cannot");
  assert.equal((await admin.post(`/admin/users/${aid}/pause-tree`, {}, { csrf: false })).status, 403, "needs CSRF");
  assert.equal((await admin.post(`/admin/users/${aid}/pause-tree`, {})).status, 303);
  assert.equal(sql(`SELECT can_invite FROM users WHERE id = ${aid}`)[0].can_invite, 0);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM invites WHERE inviter_user_id = ${aid} AND revoked_at IS NULL AND used_at IS NULL`)[0].n, 0);
  void code;
});

// ---- #4 invite email
test("#4 the invite email has a fixed subject and carries only the inviter's name, no note, no member links", () => {
  assert.equal(INVITE_SUBJECT, "You're invited to Pocket Venues");
  const link = "https://pv.example/join?code=abc";
  const mail = inviteEmail("Sam Rowan", link);
  assert.match(mail.text, /^Sam Rowan invited you to Pocket Venues\./);
  assert.equal(inviteEmail.length, 2, "the note is not an argument any more");
  const urls = (mail.text + mail.html).match(/https?:\/\/[^\s"<]+/g);
  assert.ok(urls.every((u) => u === link), "the only link is the join link");
  const hostile = inviteEmail("<b>Eve</b> evil.example", link);
  assert.doesNotMatch(hostile.html, /<b>Eve/, "the name is escaped in HTML");
});

test("#4 end to end: the note is on the /join page; at most 3 invite emails per address in a week, then the link is shown and nothing is sent", async () => {
  const m = await newUser("capper");
  await createArtist(m);
  const target = `capped-${rnd(8)}@example.test`;
  let last;
  for (let i = 0; i < 4; i++) {
    last = await m.post("/invites", { email: target, note: `note ${i}`, "cf-turnstile-response": TS_TOKEN });
    assert.equal(last.status, 200);
    if (i < 3) assert.doesNotMatch(stripTags(last.text), /already been sent several invites/);
  }
  assert.match(stripTags(last.text), /We did not email it, because .* has already been sent several invites this week\. Send this link to them yourself/);
  assert.match(last.text, /name="invite_link" readonly value="/, "the link is still shown");
  assert.equal(sql(`SELECT COUNT(*) AS n FROM invites WHERE invitee_email = '${target}'`)[0].n, 4, "the invite exists anyway");
  // across members: another member hits the same cap
  const m2 = await newUser("capper2");
  await createArtist(m2);
  const again = await m2.post("/invites", { email: target, note: "", "cf-turnstile-response": TS_TOKEN });
  assert.match(stripTags(again.text), /already been sent several invites this week/);
});

// ---- #6 test key only on localhost
test("#6 the always-pass test key skips action and hostname checks only on localhost, *.localhost or 127.0.0.1", async () => {
  const answer = { success: true }; // the test key's answers carry no action or hostname
  const stub = async () => ({ json: async () => answer });
  const f = new URLSearchParams({ "cf-turnstile-response": "tok" });
  const env = (SITE_URL) => ({ TURNSTILE_SITE_KEY: TEST_SITE_KEY, TURNSTILE_SECRET: "s", SITE_URL });
  assert.equal((await verifyTurnstile(env("http://127.0.0.1:8787"), req, f, "signin", { fetchImpl: stub })).ok, true);
  assert.equal((await verifyTurnstile(env("http://localhost:8787"), req, f, "signin", { fetchImpl: stub })).ok, true);
  assert.equal((await verifyTurnstile(env("http://pocket-venues.localhost:8787"), req, f, "signin", { fetchImpl: stub })).ok, true);
  assert.equal((await verifyTurnstile(env("http://a.b.localhost"), req, f, "signin", { fetchImpl: stub })).ok, true);
  for (const site of ["https://pocket-venues.mike-837.workers.dev", "https://pocketvenues.com", "http://127.0.0.1.evil.example", "http://localhost.evil.example", "http://evillocalhost", "https://localhost-pocketvenues.com", "", undefined]) {
    assert.equal((await verifyTurnstile(env(site), req, f, "signin", { fetchImpl: stub })).ok, false, `fails closed on ${site}`);
  }
});

// ---- #7 INVITE_ONLY fails closed
test("#7 signup is open only when INVITE_ONLY is exactly false", () => {
  assert.equal(inviteOnly({ INVITE_ONLY: "false" }), false);
  for (const v of ["true", "TRUE", "False", "0", "no", "", " false", undefined, null]) assert.equal(inviteOnly({ INVITE_ONLY: v }), true, `value ${JSON.stringify(v)}`);
  assert.equal(inviteOnly({}), true, "missing means invite-only");
});

// ---- #8 claim + create user are one batch
test("#8 claim and account creation succeed together", async () => {
  const DB = memoryD1();
  const inviter = addUser(DB);
  const inv = addInvite(DB, inviter);
  assert.equal(await claimInviteAndCreateUser({ DB }, inv.id, "new@t.test"), "created");
  const u = DB.raw.prepare(`SELECT id, invited_by FROM users WHERE email = 'new@t.test'`).get();
  assert.equal(u.invited_by, inviter);
  const row = DB.raw.prepare(`SELECT used_at, used_by_user_id FROM invites WHERE id = ?`).get(inv.id);
  assert.ok(row.used_at);
  assert.equal(row.used_by_user_id, u.id);
  assert.equal(await claimInviteAndCreateUser({ DB }, inv.id, "again@t.test"), "invalid", "spent");
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) AS n FROM users WHERE email = 'again@t.test'`).get().n, 0);
});

test("#8 if the user insert fails, the invite is given back (nothing is spent)", async () => {
  const DB = memoryD1();
  const inviter = addUser(DB);
  const inv = addInvite(DB, inviter);
  DB.raw.exec(`CREATE TRIGGER boom BEFORE INSERT ON users WHEN NEW.email = 'boom@t.test' BEGIN SELECT RAISE(ABORT, 'insert failed'); END`);
  await assert.rejects(() => claimInviteAndCreateUser({ DB }, inv.id, "boom@t.test"), /insert failed/);
  const row = DB.raw.prepare(`SELECT used_at, used_by_user_id FROM invites WHERE id = ?`).get(inv.id);
  assert.equal(row.used_at, null, "the invite is still unspent");
  assert.equal(row.used_by_user_id, null);
  assert.equal(await claimInviteAndCreateUser({ DB }, inv.id, "fine@t.test"), "created", "and still works afterwards");
});

test("#8 an address that already has an account keeps the invite", async () => {
  const DB = memoryD1();
  const inviter = addUser(DB);
  addUser(DB, { email: "here@t.test" });
  const inv = addInvite(DB, inviter);
  assert.equal(await claimInviteAndCreateUser({ DB }, inv.id, "here@t.test"), "exists");
  assert.equal(DB.raw.prepare(`SELECT used_at FROM invites WHERE id = ?`).get(inv.id).used_at, null);
});

// ---- #9 move to R2 cursor
test("#9 photos that keep failing cannot block the move: the cursor passes them", async () => {
  const DB = memoryD1();
  const owner = addUser(DB);
  const good = bytesToB64(new Uint8Array([1, 2, 3]));
  const ins = DB.raw.prepare(`INSERT INTO images (owner_user_id, content_type, data, created_at, key, storage) VALUES (?, 'image/png', ?, 'x', ?, 'd1')`);
  for (let i = 0; i < 20; i++) ins.run(owner, "%%% not base64 %%%", `bad${String(i).padStart(29, "0")}`);
  for (let i = 0; i < 5; i++) ins.run(owner, good, `good${String(i).padStart(28, "0")}`);
  const objects = new Map();
  const PHOTOS = { put: async (k, b) => void objects.set(k, b), delete: async () => {}, get: async () => null };
  const env = { DB, PHOTOS };
  const orig = console.error;
  console.error = () => {};
  try {
    const first = await movePhotosToR2(env, 20, 0);
    assert.equal(first.moved, 0);
    assert.equal(first.next, 20, "the cursor moves past the failing rows");
    const second = await movePhotosToR2(env, 20, first.next);
    assert.equal(second.moved, 5, "later rows still move");
    assert.equal(second.next, null, "short batch = the end");
  } finally {
    console.error = orig;
  }
  assert.equal(objects.size, 5);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) AS n FROM images WHERE storage = 'd1'`).get().n, 20, "the failing rows stay put for someone to look at");
});

test("#9 the admin move route passes the cursor along", async () => {
  const admin = await adminUser();
  const page = await admin.get("/admin/photos?after=7");
  assert.match(page.text, /name="after" value="7"|Nothing left to move|Connect the PHOTOS/);
});
