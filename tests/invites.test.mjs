// Round 2: invite-only signup with member invites. Runs against the dev server, which is invite-only with INVITES_PER_MEMBER=5.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { BASE, Client, newUser as baseNewUser, createArtist, adminUser, demoUser, mintInvite, rnd, sql, stripTags, TS_TOKEN } from "./helpers.mjs";

// A member must have a profile before they can invite (review round 2, #3a), so these tests make one first.
const newUser = async (label) => {
  const c = await baseNewUser(label);
  await createArtist(c);
  return c;
};

const sha = (s) => createHash("sha256").update(s).digest("hex");
const codeFrom = (text) => {
  const m = text.match(/name="invite_link" readonly value="([^"]+)"/);
  return m ? new URL(m[1].replace(/&amp;/g, "&")).searchParams.get("code") : null;
};
const make = (c, email = `to-${rnd(8)}@example.test`, note = "") => c.post("/invites", { email, note, "cf-turnstile-response": TS_TOKEN });
const userId = (email) => sql(`SELECT id FROM users WHERE email = '${email}'`)[0]?.id;
const inviteRow = (code) => sql(`SELECT * FROM invites WHERE code_hash = '${sha(code)}'`)[0];

/** Sign a stranger in with a code all the way through /auth/verify. Returns the verify response. */
async function joinWith(code, email = `join-${rnd(8)}@example.test`) {
  const c = new Client();
  const r = await c.requestLink(email, { invite: code });
  return { c, email, r, verify: r.link ? await c.post("/auth/verify", { token: new URL(r.link, BASE).searchParams.get("token") }, { csrf: false }) : null };
}

test("a stranger without an invite gets no token, no email, and the same kind of answer", async () => {
  const email = `stranger-${rnd(8)}@example.test`;
  const c = new Client();
  const r = await c.requestLink(email, { invite: null });
  assert.equal(r.status, 200);
  assert.equal(r.link, null, "no link for a stranger");
  // Same work as a member (so timing tells nothing): a decoy token that can never sign anyone in, and a suppressed log row. Nothing is sent.
  assert.deepEqual(sql(`SELECT decoy FROM login_tokens WHERE email = '${email}'`).map((x) => x.decoy), [1], "only a decoy token was created");
  assert.deepEqual(sql(`SELECT mode FROM email_log WHERE to_email = '${email}'`).map((x) => x.mode), ["suppressed"], "nothing was sent");
  assert.match(stripTags(r.text), /does not have an account\. Pocket Venues is invite-only for now/, "demo mode says so on screen");
  assert.match(stripTags(r.text), /New here\? Pocket Venues is invite-only for now\. Ask a member for an invite, or join the waitlist at pocketvenues\.com/);
  // a bad code is treated like no code
  const bad = await new Client().requestLink(email, { invite: "x".repeat(22) });
  assert.equal(bad.link, null);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM login_tokens WHERE email = '${email}' AND decoy = 0`)[0].n, 0, "no real token");
  // an existing account signs in as always, with or without a code
  const d = await new Client().requestLink("demo@pocketvenues.com", { invite: null });
  assert.ok(d.link, "members still get their link");
  const page = await new Client().get("/signin");
  assert.match(stripTags(page.text), /New here\? Pocket Venues is invite-only for now/);
  assert.match(page.text, /<h1 class="h2">Sign in<\/h1>/, "no 'or make an account' under invite-only");
  assert.doesNotMatch(stripTags(page.text), /make an account/);
});

test("a valid code makes one account, records who invited them, and is then spent", async () => {
  const inviter = await newUser("inviter");
  const made = await make(inviter, "friend@example.test", "Come play at our place.");
  assert.equal(made.status, 200);
  assert.match(made.text, /Your invite is ready/);
  const code = codeFrom(made.text);
  assert.ok(code && code.length >= 20);
  // the code itself is not stored, only its hash
  assert.equal(sql(`SELECT COUNT(*) AS n FROM invites WHERE code_hash = '${code}'`)[0].n, 0);
  const row = inviteRow(code);
  assert.equal(row.inviter_user_id, userId(inviter.email));
  assert.equal(row.invitee_email, "friend@example.test");
  assert.equal(row.note, "Come play at our place.");
  assert.ok(row.expires_at > row.created_at);

  // the invite page names the inviter and shows the note
  const page = await new Client().get(`/join?code=${code}`);
  assert.equal(page.status, 200);
  assert.match(stripTags(page.text), /Test inviter invited you to Pocket Venues/);
  assert.match(stripTags(page.text), /Come play at our place\./);
  assert.match(page.text, /name="invite" value="/);

  const { email, r, verify } = await joinWith(code);
  assert.ok(r.link, "a valid code gets a sign-in link");
  assert.equal(sql(`SELECT invite_id FROM login_tokens WHERE email = '${email}'`)[0].invite_id, row.id);
  assert.equal(verify.status, 303);
  assert.equal(verify.location, "/welcome");
  const u = sql(`SELECT id, invited_by FROM users WHERE email = '${email}'`)[0];
  assert.equal(u.invited_by, userId(inviter.email));
  const after = inviteRow(code);
  assert.ok(after.used_at);
  assert.equal(after.used_by_user_id, u.id);

  // single use: the same code is dead for the next stranger and its page says so
  const again = await joinWith(code);
  assert.equal(again.r.link, null);
  const dead = await new Client().get(`/join?code=${code}`);
  assert.equal(dead.status, 410);
  assert.match(stripTags(dead.text), /This invite link does not work/);
  assert.match(stripTags(dead.text), /used, expired or withdrawn/i);
});

test("used, withdrawn, expired and made-up codes all get the same generic page", async () => {
  const inviter = await newUser("deadcodes");
  const codes = {};
  for (const k of ["withdrawn", "expired"]) codes[k] = codeFrom((await make(inviter)).text);
  const w = sql(`SELECT id FROM invites WHERE code_hash = '${sha(codes.withdrawn)}'`)[0].id;
  assert.equal((await inviter.post(`/invites/${w}/withdraw`)).status, 303);
  sql(`UPDATE invites SET expires_at = '2020-01-01T00:00:00.000Z' WHERE code_hash = '${sha(codes.expired)}'`);
  const used = await mintInvite();
  assert.equal((await joinWith(used)).verify.status, 303);
  const pages = [];
  for (const code of [codes.withdrawn, codes.expired, used, "a".repeat(22), "short", "../../etc/passwd", ""]) {
    const r = await new Client().get(`/join?code=${encodeURIComponent(code)}`);
    assert.equal(r.status, 410, code);
    pages.push(r.text.replace(/\s+/g, " "));
  }
  assert.equal(new Set(pages).size, 1, "no page tells you why");
  // a code that was good when the sign-in link was asked for, but is withdrawn before the link is used, creates no account
  const late = await mintInvite();
  const email = `late-${rnd(8)}@example.test`;
  const c = new Client();
  const r = await c.requestLink(email, { invite: late });
  assert.ok(r.link);
  sql(`UPDATE invites SET revoked_at = '2026-01-01T00:00:00.000Z' WHERE code_hash = '${sha(late)}'`);
  const v = await c.post("/auth/verify", { token: new URL(r.link, BASE).searchParams.get("token") }, { csrf: false });
  assert.equal(v.status, 410);
  assert.equal(c.jar.has("pv_session"), false);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM users WHERE email = '${email}'`)[0].n, 0, "no account without a good invite");
});

test("an existing account never spends an invite", async () => {
  const member = await newUser("existing");
  const code = await mintInvite();
  const c = new Client();
  const r = await c.requestLink(member.email, { invite: code });
  assert.ok(r.link);
  assert.equal(sql(`SELECT invite_id FROM login_tokens WHERE email = '${member.email}' ORDER BY id DESC LIMIT 1`)[0].invite_id, null, "no invite rides along for a member");
  const v = await c.post("/auth/verify", { token: new URL(r.link, BASE).searchParams.get("token") }, { csrf: false });
  assert.equal(v.status, 303);
  assert.equal(inviteRow(code).used_at, null, "the invite is still good");
  assert.equal((await new Client().get(`/join?code=${code}`)).status, 200);
});

test("two sign-ups racing on one code create exactly one account", async () => {
  const code = await mintInvite();
  const a = { email: `race-a-${rnd(8)}@example.test`, c: new Client() };
  const b = { email: `race-b-${rnd(8)}@example.test`, c: new Client() };
  for (const x of [a, b]) x.r = await x.c.requestLink(x.email, { invite: code });
  assert.ok(a.r.link && b.r.link, "both links were asked for while the code was still good");
  const [va, vb] = await Promise.all([a, b].map((x) => x.c.post("/auth/verify", { token: new URL(x.r.link, BASE).searchParams.get("token") }, { csrf: false })));
  assert.deepEqual([va.status, vb.status].sort(), [303, 410], "one wins, one is told the invite does not work");
  const n = sql(`SELECT COUNT(*) AS n FROM users WHERE email IN ('${a.email}', '${b.email}')`)[0].n;
  assert.equal(n, 1, "one account");
  const winner = va.status === 303 ? a : b;
  assert.equal(inviteRow(code).used_by_user_id, userId(winner.email));
});

test("allowance: 5 pending or used, withdrawn and expired ones give the spot back, admins have no limit", async () => {
  const m = await newUser("allow");
  const page = await m.get("/invites");
  assert.match(stripTags(page.text), /5 of 5 invites left/);
  const codes = [];
  for (let i = 0; i < 5; i++) {
    const r = await make(m);
    assert.equal(r.status, 200, "invite " + (i + 1));
    codes.push(codeFrom(r.text));
  }
  assert.match(stripTags((await m.get("/invites")).text), /0 of 5 invites left/);
  const sixth = await make(m);
  assert.equal(sixth.status, 422);
  assert.match(stripTags(sixth.text), /used all your invites/);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM invites WHERE inviter_user_id = ${userId(m.email)}`)[0].n, 5);
  // a used invite still counts
  assert.equal((await joinWith(codes[0])).verify.status, 303);
  assert.equal((await make(m)).status, 422);
  // withdrawing frees a spot
  const id = inviteRow(codes[1]).id;
  assert.equal((await m.post(`/invites/${id}/withdraw`)).status, 303);
  assert.match(stripTags((await m.get("/invites")).text), /1 of 5 invites left/);
  assert.equal((await make(m)).status, 200);
  assert.equal((await make(m)).status, 422);
  // an expired, unused invite frees a spot too
  sql(`UPDATE invites SET expires_at = '2020-01-01T00:00:00.000Z' WHERE code_hash = '${sha(codes[2])}'`);
  assert.equal((await make(m)).status, 200);
  assert.equal((await make(m)).status, 422);
  // the admin has no limit
  const admin = await adminUser();
  assert.match(stripTags((await admin.get("/invites")).text), /no limit/i);
  for (let i = 0; i < 7; i++) assert.equal((await make(admin)).status, 200);
});

test("the dashboard shows the Invite someone card with the count", async () => {
  const m = await newUser("card");
  await make(m);
  const d = await m.get("/dashboard");
  assert.match(stripTags(d.text), /Invite someone 4 invites left/);
  assert.match(d.text, /href="\/invites"/);
});

test("pausing a member stops their invites, old and new, and says so", async () => {
  const m = await newUser("paused");
  const code = codeFrom((await make(m)).text);
  const admin = await adminUser();
  const id = userId(m.email);
  assert.equal((await m.post(`/admin/users/${id}/can-invite`, { value: "0" })).status, 404, "members cannot change this");
  assert.equal((await admin.post(`/admin/users/${id}/can-invite`, { value: "0" })).status, 303);
  const page = await m.get("/invites");
  assert.match(stripTags(page.text), /Inviting is paused on your account/);
  assert.equal(page.text.includes('action="/invites"'), false, "no form while paused");
  assert.match(stripTags((await m.get("/dashboard")).text), /Inviting is paused on your account/);
  const refused = await make(m);
  assert.equal(refused.status, 403);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM invites WHERE inviter_user_id = ${id}`)[0].n, 1, "nothing new was made");
  assert.equal((await new Client().get(`/join?code=${code}`)).status, 410, "their waiting invite stops working");
  assert.equal((await admin.post(`/admin/users/${id}/can-invite`, { value: "1" })).status, 303);
  assert.equal((await new Client().get(`/join?code=${code}`)).status, 200, "and works again when inviting is back on");
  assert.equal((await make(m)).status, 200);
});

test("withdraw is owner only and needs the CSRF token", async () => {
  const a = await newUser("own");
  const b = await newUser("other");
  const code = codeFrom((await make(a)).text);
  const id = inviteRow(code).id;
  assert.equal((await b.post(`/invites/${id}/withdraw`)).status, 404, "another member cannot withdraw it");
  assert.equal(inviteRow(code).revoked_at, null);
  assert.equal((await a.post(`/invites/${id}/withdraw`, {}, { csrf: false })).status, 403, "no token");
  assert.equal((await a.post(`/invites/${id}/withdraw`, {}, { origin: "https://evil.example" })).status, 403, "wrong origin");
  assert.equal((await new Client().post(`/invites/${id}/withdraw`, {}, { csrf: false })).status, 401, "signed out");
  assert.equal(inviteRow(code).revoked_at, null);
  assert.equal((await a.post(`/invites/${id}/withdraw`)).status, 303);
  assert.ok(inviteRow(code).revoked_at);
  assert.equal((await a.post(`/invites/${id}/withdraw`)).status, 404, "already withdrawn");
  // a joined invite cannot be withdrawn
  const used = codeFrom((await make(a)).text);
  await joinWith(used);
  assert.equal((await a.post(`/invites/${inviteRow(used).id}/withdraw`)).status, 404);
  // the list shows only my own
  assert.doesNotMatch((await b.get("/invites")).text, new RegExp(`/invites/${id}/withdraw`));
});

test("creating an invite checks CSRF, origin, sign-in, and the email", async () => {
  const m = await newUser("checks");
  const form = { email: "ok@example.test", note: "", "cf-turnstile-response": TS_TOKEN };
  assert.equal((await m.post("/invites", form, { csrf: false })).status, 403);
  assert.equal((await m.post("/invites", form, { origin: "https://evil.example" })).status, 403);
  assert.equal((await new Client().post("/invites", form, { csrf: false })).status, 401);
  assert.equal((await new Client().get("/invites")).status, 303);
  const bad = await make(m, "not an email");
  assert.equal(bad.status, 422);
  assert.match(stripTags(bad.text), /does not look right/);
  const long = await m.post("/invites", { email: "ok@example.test", note: "x".repeat(281), "cf-turnstile-response": TS_TOKEN });
  assert.equal(long.status, 422);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM invites WHERE inviter_user_id = ${userId(m.email)}`)[0].n, 0);
});

test("invite creation is limited to 10 a day per member", async () => {
  const m = await newUser("rate");
  const id = userId(m.email);
  for (let i = 0; i < 10; i++) {
    const r = await make(m);
    assert.equal(r.status, 200, "invite " + (i + 1));
    const row = inviteRow(codeFrom(r.text));
    assert.equal((await m.post(`/invites/${row.id}/withdraw`)).status, 303); // keeps the allowance free, so only the daily limit can stop us
  }
  const eleventh = await make(m);
  assert.equal(eleventh.status, 429);
  assert.match(stripTags(eleventh.text), /lot of invites for one day/);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM invites WHERE inviter_user_id = ${id}`)[0].n, 10);
});

test("in demo mode the link is shown once on screen and nothing is emailed or logged", async () => {
  const m = await newUser("demo-link");
  const email = `mailme-${rnd(8)}@example.test`;
  const r = await make(m, email);
  assert.match(r.text, /data-invite-link/);
  assert.match(r.text, /data-copy-invite/, "copy button is in the page (shown by script)");
  assert.match(stripTags(r.text), /shown only this once/);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM email_log WHERE to_email = '${email}'`)[0].n, 0, "demo mode sends nothing");
  const again = await m.get("/invites");
  assert.equal(again.text.includes("data-invite-link"), false, "the link is not shown again");
  assert.match(stripTags(again.text), new RegExp(email.replace(/[.+]/g, "\\$&")));
  assert.match(stripTags(again.text), /Waiting/);
});

test("list statuses: waiting, joined as a name, withdrawn", async () => {
  const m = await newUser("status");
  const w = codeFrom((await make(m, "waiting@example.test")).text);
  const j = codeFrom((await make(m, "joined@example.test")).text);
  const x = codeFrom((await make(m, "gone@example.test")).text);
  const joined = await joinWith(j);
  await joined.c.post("/welcome", { display_name: "Jess Joiner", role: "play", adult: "1" });
  await m.post(`/invites/${inviteRow(x).id}/withdraw`);
  const text = stripTags((await m.get("/invites")).text);
  assert.match(text, /waiting@example\.test Waiting/);
  assert.match(text, /joined@example\.test Joined as Jess Joiner/);
  assert.match(text, /gone@example\.test Withdrawn/);
  assert.match(text, /Withdraw/);
  assert.ok(w);
});

test("admin Invites page: members only see a 404, admins see who invited whom and can withdraw any invite", async () => {
  const m = await newUser("adminview");
  const code = codeFrom((await make(m, "tracked@example.test")).text);
  assert.equal((await m.get("/admin/invites")).status, 404);
  assert.equal((await new Client().get("/admin/invites")).status, 404);
  assert.equal((await m.post(`/admin/invites/${inviteRow(code).id}/revoke`)).status, 404);
  const admin = await adminUser();
  const page = await admin.get("/admin/invites");
  assert.equal(page.status, 200);
  const text = stripTags(page.text);
  assert.match(text, /Test adminview invited tracked@example\.test/);
  assert.match(text, /Sam Rowan/, "seed users are listed");
  assert.match(text, /Pause inviting/);
  // the seed tree is visible: demo invited Tessa and Dale
  assert.match(text, /Tessa Alder Sam Rowan/);
  assert.equal((await admin.post(`/admin/invites/${inviteRow(code).id}/revoke`, {}, { csrf: false })).status, 403);
  assert.equal((await admin.post(`/admin/invites/${inviteRow(code).id}/revoke`)).status, 303);
  assert.ok(inviteRow(code).revoked_at);
  assert.equal((await new Client().get(`/join?code=${code}`)).status, 410);
});

test("seed: the demo account has invited people and the tree is visible", async () => {
  const rows = sql(`SELECT (SELECT COUNT(*) FROM invites WHERE inviter_user_id = 1 AND used_at IS NOT NULL) AS used, (SELECT COUNT(*) FROM invites WHERE inviter_user_id = 1 AND used_at IS NULL AND revoked_at IS NULL) AS waiting, (SELECT COUNT(*) FROM users WHERE invited_by IS NOT NULL) AS tree`)[0];
  assert.equal(rows.used, 2);
  assert.ok(rows.waiting >= 1);
  assert.ok(rows.tree >= 5);
  const demo = await demoUser();
  const text = stripTags((await demo.get("/invites")).text);
  assert.match(text, /Joined as Tessa Alder/);
  assert.match(text, /Joined as Dale Whitcomb/);
});

test("copy: FAQ explains how to join, home points members to sign in", async () => {
  const faq = stripTags((await new Client().get("/faq")).text);
  assert.match(faq, /How do I join\?/);
  assert.match(faq, /invite-only for now/);
  const home = stripTags((await new Client().get("/")).text);
  assert.match(home, /Have an invite\? Use the link in it\./);
  const signed = await newUser("homecta");
  assert.doesNotMatch(stripTags((await signed.get("/")).text), /Have an invite\?/);
});
