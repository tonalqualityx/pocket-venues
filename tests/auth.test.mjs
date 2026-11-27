import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { BASE, Client, newUser, rnd, sql, demoUser, createArtist } from "./helpers.mjs";

const sha = (s) => createHash("sha256").update(s).digest("hex");

test("signed-out visitors are sent to sign in for private pages", async () => {
  const c = new Client();
  for (const p of ["/dashboard", "/dashboard/alerts", "/dashboard/hellos", "/dashboard/artists/new", "/hello/new?to=a:juniper-hollow"]) {
    const r = await c.get(p);
    assert.equal(r.status, 303, p);
    assert.match(r.location, /^\/signin\?next=/, p);
  }
  const post = await c.post("/dashboard/artists/new", { name: "x" }, { csrf: false });
  assert.equal(post.status, 401);
});

test("magic link flow: link shown in demo mode, confirm step, session, sign out", async () => {
  const c = new Client();
  const email = `flow-${rnd(8)}@example.test`;
  const r = await c.requestLink(email);
  assert.equal(r.status, 200);
  assert.ok(r.link, "demo mode shows the link on screen");
  assert.match(r.text, /no email is sent/i);

  // GET only shows a confirm button. It must not sign anyone in.
  const confirm = await c.get(r.link);
  assert.equal(confirm.status, 200);
  assert.equal(c.jar.has("pv_session"), false);
  assert.match(confirm.text, /Sign me in/);
  assert.equal((await c.get("/dashboard")).status, 303);

  const token = new URL(r.link, BASE).searchParams.get("token");
  const v = await c.post("/auth/verify", { token }, { csrf: false });
  assert.equal(v.status, 303);
  assert.equal(v.location, "/welcome", "first sign in goes to the welcome step");
  assert.ok(c.jar.has("pv_session"));

  // single use
  const again = new Client();
  const reuse = await again.post("/auth/verify", { token }, { csrf: false });
  assert.equal(reuse.status, 400);
  assert.equal(again.jar.has("pv_session"), false);

  // welcome needs 18+
  const no18 = await c.post("/welcome", { display_name: "Flow Tester", role: "play" });
  assert.equal(no18.status, 422);
  assert.match(no18.text, /18 and older/);
  const ok = await c.post("/welcome", { display_name: "Flow Tester", role: "play", adult: "1" });
  assert.equal(ok.status, 303);
  assert.equal(ok.location, "/welcome/artist", "the welcome step leads into the artist steps");
  const dash = await c.get("/dashboard");
  assert.equal(dash.status, 200);
  assert.match(dash.text, /Hi Flow/);

  // sign out is POST only, needs the token, and ends the session
  assert.equal((await c.get("/signout")).status, 405);
  const noToken = await c.post("/signout", {}, { csrf: false });
  assert.equal(noToken.status, 403);
  assert.equal((await c.get("/dashboard")).status, 200, "still signed in after a blocked sign out");
  const out = await c.post("/signout");
  assert.equal(out.status, 303);
  assert.equal(c.jar.has("pv_session"), false, "cookie cleared");
  assert.equal((await c.get("/dashboard")).status, 303);
});

test("session cookie flags, random value, and hashed storage", async () => {
  const c = new Client();
  const email = `cookie-${rnd(8)}@example.test`;
  const { link } = await c.requestLink(email);
  const token = new URL(link, BASE).searchParams.get("token");
  const v = await c.post("/auth/verify", { token }, { csrf: false });
  const setCookie = v.res.headers.getSetCookie().find((x) => x.startsWith("pv_session="));
  assert.ok(setCookie, "session cookie set");
  assert.match(setCookie, /;\s*HttpOnly/i);
  assert.match(setCookie, /;\s*Secure/i);
  assert.match(setCookie, /;\s*SameSite=Lax/i);
  assert.match(setCookie, /;\s*Path=\//i);
  assert.match(setCookie, /Max-Age=2592000/, "30 days");
  const value = setCookie.split(";")[0].split("=")[1];
  assert.ok(Buffer.from(value, "base64url").length >= 32, "32 random bytes");

  // At rest: only hashes. The raw values are nowhere in the database.
  const rows = sql(`SELECT token_hash FROM login_tokens WHERE email = '${email}'`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].token_hash, sha(token));
  assert.notEqual(rows[0].token_hash, token);
  const sess = sql(`SELECT token_hash FROM sessions WHERE token_hash = '${sha(value)}'`);
  assert.equal(sess.length, 1, "session stored by hash");
  assert.equal(sql(`SELECT COUNT(*) AS n FROM sessions WHERE token_hash = '${value}'`)[0].n, 0, "raw cookie value not stored");
});

test("invalid, expired and tampered tokens are refused", async () => {
  const c = new Client();
  for (const t of ["", "short", "A".repeat(43), "x".repeat(200)]) {
    const r = await c.post("/auth/verify", { token: t }, { csrf: false });
    assert.equal(r.status, 400);
  }
  const page = await c.get("/auth/verify?token=" + "B".repeat(43));
  assert.equal(page.status, 400);
  // Expire a real token in the database, then try it.
  const email = `exp-${rnd(8)}@example.test`;
  const { link } = await c.requestLink(email);
  const token = new URL(link, BASE).searchParams.get("token");
  sql(`UPDATE login_tokens SET expires_at = '2020-01-01T00:00:00.000Z' WHERE email = '${email}'`);
  const r = await c.post("/auth/verify", { token }, { csrf: false });
  assert.equal(r.status, 400);
});

test("next is only followed for same-site paths", async () => {
  const c = new Client();
  const email = `next-${rnd(8)}@example.test`;
  // Finish onboarding first so next is honored.
  await c.signIn(email);
  await c.post("/welcome", { display_name: "Next Tester", role: "play", adult: "1" });
  await createArtist(c); // a member with a live profile is past onboarding
  await c.post("/signout");
  const c2 = new Client();
  const { link } = await c2.requestLink(email, { next: "https://evil.example/steal" });
  const t = new URL(link, BASE).searchParams.get("token");
  const v = await c2.post("/auth/verify", { token: t }, { csrf: false });
  assert.equal(v.location, "/dashboard");
  const c3 = new Client();
  const l3 = await c3.requestLink(email, { next: "/dashboard/alerts" });
  const v3 = await c3.post("/auth/verify", { token: new URL(l3.link, BASE).searchParams.get("token") }, { csrf: false });
  assert.equal(v3.location, "/dashboard/alerts");
});

test("sign-in rate limit: 5 per email per 15 minutes", async () => {
  const email = `limit-${rnd(8)}@example.test`;
  const results = [];
  for (let i = 0; i < 7; i++) {
    const c = new Client(); // a fresh network address each time, so only the email limit can trip
    results.push((await c.requestLink(email)).status);
  }
  assert.deepEqual(results.slice(0, 5), [200, 200, 200, 200, 200]);
  assert.equal(results[5], 429);
  assert.equal(results[6], 429);
});

test("sign-in rate limit: 5 per network address per 15 minutes", async () => {
  const ip = `203.0.113.${100 + Math.floor(Math.random() * 100)}`;
  const results = [];
  for (let i = 0; i < 7; i++) {
    const c = new Client({ ip });
    results.push((await c.requestLink(`ip-${rnd(8)}@example.test`)).status);
  }
  assert.deepEqual(results.slice(0, 5), [200, 200, 200, 200, 200]);
  assert.equal(results[5], 429);
});

test("bot defence on the sign-in form: honeypot and minimum fill time", async () => {
  const c = new Client();
  const email = `bot-${rnd(8)}@example.test`;
  const hp = await c.request("POST", "/signin", { form: { email, _ts: Math.floor(Date.now() / 1000) - 10, _hp: "http://spam.example" } });
  assert.equal(hp.status, 200);
  assert.equal(/data-demo-link/.test(hp.text), false, "no link for a bot");
  assert.equal(sql(`SELECT COUNT(*) AS n FROM login_tokens WHERE email = '${email}'`)[0].n, 0);
  const fast = await c.request("POST", "/signin", { form: { email, _ts: Math.floor(Date.now() / 1000), _hp: "" } });
  assert.equal(fast.status, 400);
  const nots = await c.request("POST", "/signin", { form: { email, _hp: "" } });
  assert.equal(nots.status, 400);
  const bad = await c.request("POST", "/signin", { form: { email: "not an email", _ts: Math.floor(Date.now() / 1000) - 10, _hp: "" } });
  assert.equal(bad.status, 422);
});

test("sign-in never reveals or stores the link in the email log", async () => {
  const email = `log-${rnd(8)}@example.test`;
  const c = new Client();
  await c.requestLink(email);
  const rows = sql(`SELECT kind, body, mode FROM email_log WHERE to_email = '${email}'`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, "signin");
  assert.equal(rows[0].mode, "demo", "nothing was sent");
  assert.ok(!rows[0].body, "no body, so no token, is stored");
});

test("demo user can sign in and sees their own dashboard", async () => {
  const c = await demoUser();
  const d = await c.get("/dashboard");
  assert.equal(d.status, 200);
  assert.match(d.text, /Juniper Hollow/);
  assert.match(d.text, /The Maple Street Parlor/);
  assert.match(d.text, /Demo profile/);
});
