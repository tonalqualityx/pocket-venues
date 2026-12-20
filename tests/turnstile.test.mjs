// Round 2: Turnstile. The server-side check is unit tested with siteverify stubbed; the dev server runs with Cloudflare's always-pass test keys.
import test from "node:test";
import assert from "node:assert/strict";
import { verifyTurnstile, turnstileOn, TEST_SITE_KEY, TURNSTILE_FAIL_MESSAGE } from "../src/lib/turnstile.js";
import { Client, newUser as baseNewUser, createArtist, rnd, sql, stripTags, TS_TOKEN } from "./helpers.mjs";

// A member must have a profile before they can invite (review round 2, #3a), so these tests make one first.
const newUser = async (label) => {
  const c = await baseNewUser(label);
  await createArtist(c);
  return c;
};

const REAL = { TURNSTILE_SITE_KEY: "0x4AAAAAAAreal", TURNSTILE_SECRET: "s3cret", SITE_URL: "https://pocketvenues.example" };
const TEST = { TURNSTILE_SITE_KEY: TEST_SITE_KEY, TURNSTILE_SECRET: "1x0000000000000000000000000000000AA", SITE_URL: "http://127.0.0.1:8787" };
const req = new Request("http://x.test/signin", { method: "POST", headers: { "CF-Connecting-IP": "203.0.113.9" } });
const form = (token) => new URLSearchParams(token === undefined ? {} : { "cf-turnstile-response": token });
const stub = (answer, calls = []) => async (url, init) => {
  calls.push({ url, body: init.body, signal: init.signal });
  if (answer instanceof Error) throw answer;
  return { json: async () => answer };
};

test("off when the site key is empty", async () => {
  assert.equal(turnstileOn({}), false);
  assert.equal(turnstileOn({ TURNSTILE_SITE_KEY: "  " }), false);
  assert.equal(turnstileOn(REAL), true);
  const r = await verifyTurnstile({ TURNSTILE_SITE_KEY: "" }, req, form(), "signin", { fetchImpl: stub(new Error("must not be called")) });
  assert.equal(r.ok, true);
});

test("a good answer passes, and the request carries secret, response, ip and an idempotency key", async () => {
  const calls = [];
  const r = await verifyTurnstile(REAL, req, form("tok-123"), "signin", { fetchImpl: stub({ success: true, action: "signin", hostname: "pocketvenues.example" }, calls) });
  assert.equal(r.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
  const b = calls[0].body;
  assert.equal(b.get("secret"), "s3cret");
  assert.equal(b.get("response"), "tok-123");
  assert.equal(b.get("remoteip"), "203.0.113.9");
  assert.ok(b.get("idempotency_key").length >= 16);
  assert.ok(calls[0].signal, "has a timeout signal");
});

test("failures all fail closed", async () => {
  const bad = async (answer, token = "tok", env = REAL, action = "signin") => (await verifyTurnstile(env, req, form(token), action, { fetchImpl: stub(answer) }));
  assert.equal((await bad({ success: false, "error-codes": ["invalid-input-response"] })).ok, false);
  assert.equal((await bad({})).ok, false);
  assert.equal((await bad(null)).ok, false);
  assert.equal((await bad({ success: "true", action: "signin", hostname: "pocketvenues.example" })).ok, false, "only the boolean true counts");
  const wrongAction = await bad({ success: true, action: "invite", hostname: "pocketvenues.example" });
  assert.deepEqual([wrongAction.ok, wrongAction.reason], [false, "action"]);
  const wrongHost = await bad({ success: true, action: "signin", hostname: "evil.example" });
  assert.deepEqual([wrongHost.ok, wrongHost.reason], [false, "hostname"]);
  const net = await bad(new Error("network down"));
  assert.deepEqual([net.ok, net.reason], [false, "network"]);
  const missing = await verifyTurnstile(REAL, req, form(), "signin", { fetchImpl: stub({ success: true }) });
  assert.deepEqual([missing.ok, missing.reason], [false, "missing"]);
  assert.equal((await verifyTurnstile(REAL, req, form(""), "signin", { fetchImpl: stub({ success: true }) })).ok, false);
  assert.equal((await verifyTurnstile(REAL, req, form("x".repeat(3000)), "signin", { fetchImpl: stub({ success: true }) })).ok, false, "absurdly long tokens are refused unseen");
});

test("a slow siteverify times out and fails closed", async () => {
  const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
  const t = Date.now();
  // AbortSignal.timeout's timer does not hold the event loop open; on Node 22 the runner would cancel the test while it waits.
  const hold = setTimeout(() => {}, 10000);
  const r = await verifyTurnstile(REAL, req, form("tok"), "signin", { fetchImpl: hang }).finally(() => clearTimeout(hold));
  assert.equal(r.ok, false);
  assert.ok(Date.now() - t < 7000, "gave up after about 5 seconds");
});

test("with the always-pass test key the answer carries no action or hostname, and that is accepted", async () => {
  const r = await verifyTurnstile(TEST, req, form(TS_TOKEN), "invite", { fetchImpl: stub({ success: true, hostname: "example.com" }) });
  assert.equal(r.ok, true);
  assert.equal((await verifyTurnstile(TEST, req, form(TS_TOKEN), "invite", { fetchImpl: stub({ success: false }) })).ok, false, "success is still required");
});

test("sign-in form: the widget, the script, the no-JS note, and a CSP that allows only Cloudflare for it", async () => {
  const r = await new Client().get("/signin");
  assert.match(r.text, /<div class="cf-turnstile" data-sitekey="1x00000000000000000000AA" data-action="signin" data-theme="light" data-size="flexible"><\/div>/);
  assert.match(r.text, /<script src="https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js" async defer><\/script>/);
  assert.match(stripTags(r.text), /Signing in needs JavaScript turned on, so we can check you are a person\./);
  const csp = r.headers.get("content-security-policy");
  assert.match(csp, /script-src 'self' https:\/\/challenges\.cloudflare\.com;/);
  assert.match(csp, /frame-src [^;]*https:\/\/challenges\.cloudflare\.com;/);
  assert.match(csp, /connect-src 'self' https:\/\/challenges\.cloudflare\.com;/);
  assert.match(csp, /style-src 'self';/, "styles stay strict");
  assert.match(csp, /default-src 'self'/);
  assert.equal(/'unsafe-inline'|'unsafe-eval'/.test(csp), false);
  assert.equal(/<script>[^<]/.test(r.text), false, "no inline script");
  // pages without a protected form do not load it
  assert.equal((await new Client().get("/about")).text.includes("challenges.cloudflare.com/turnstile"), false);
});

test("POST /signin: no token, an empty token, or a token siteverify rejects gets the friendly 422 and no sign-in link", async () => {
  const email = `ts-${rnd(8)}@example.test`;
  const c = new Client();
  for (const turnstile of [null, ""]) {
    const r = await c.requestLink(email, { invite: null, turnstile });
    assert.equal(r.status, 422);
    assert.match(stripTags(r.text), new RegExp(TURNSTILE_FAIL_MESSAGE.replace(/[.]/g, "\\.")));
    assert.equal(r.link, null);
    assert.match(r.text, /type="email" value="ts-/, "the form keeps what they typed");
    assert.match(r.text, /class="cf-turnstile"/, "and has a fresh widget");
  }
  assert.equal(sql(`SELECT COUNT(*) AS n FROM login_tokens WHERE email = '${email}'`)[0].n, 0);
  // the order of checks is unchanged: a honeypot still looks like success
  const hp = await c.request("POST", "/signin", { form: { email, _ts: Math.floor(Date.now() / 1000) - 10, _hp: "spam" } });
  assert.equal(hp.status, 200);
});

test("POST /invites needs the token too", async () => {
  const m = await newUser("tsinvite");
  const r = await m.post("/invites", { email: `x-${rnd(6)}@example.test`, note: "" });
  assert.equal(r.status, 422);
  assert.match(stripTags(r.text), /We could not check that you are a person/);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM invites WHERE inviter_user_id = (SELECT id FROM users WHERE email = '${m.email}')`)[0].n, 0);
  const page = await m.get("/invites");
  assert.match(page.text, /data-action="invite"/);
  assert.match(stripTags(page.text), /Sending an invite needs JavaScript turned on/);
});
