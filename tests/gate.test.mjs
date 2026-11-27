// Finding 1: the private preview gate, and demo mode behind it.
// A second wrangler dev starts on its own port with PREVIEW_KEY set, its own empty database (migrations only),
// and DEMO_SHOW_ADMIN_LINK off, exactly like the shared preview. The server is stopped when the suite ends.
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdirSync, openSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers.mjs";
import { gate, previewToken, withRobots, PREVIEW_COOKIE, gateOn } from "../src/lib/gate.js";
import { originOk } from "../src/lib/auth.js";

const KEY = "testkey-" + Math.random().toString(36).slice(2, 10);
const PORT = Number(process.env.GATE_PORT || 8791);
const URL_ = `http://127.0.0.1:${PORT}`;
const STATE = join(ROOT, ".wrangler/state-gate");
const WR = ["--config", join(ROOT, "wrangler.jsonc")];
const expectedCookie = createHmac("sha256", KEY).update("pocket-venues-preview-v1").digest("hex");

// ---- unit: the gate function itself (no server) ----
describe("gate function", () => {
  const req = (path, { cookie, method = "GET" } = {}) => new Request("http://x.test" + path, { method, headers: cookie ? { Cookie: cookie } : {} });
  test("off without PREVIEW_KEY: passes everything", async () => {
    assert.equal(gateOn({}), false);
    assert.equal(await gate(req("/"), {}, "/"), null);
    assert.equal(await gate(req("/dashboard"), { PREVIEW_KEY: "" }, "/dashboard"), null);
    const res = new Response("x");
    assert.equal(withRobots(res, {}), res, "no header added when off");
  });
  test("on: 401 without the cookie, open for robots.txt, cookie is an HMAC of a fixed string", async () => {
    const env = { PREVIEW_KEY: KEY };
    assert.equal((await gate(req("/"), env, "/")).status, 401);
    assert.equal(await gate(req("/robots.txt"), env, "/robots.txt"), null);
    assert.equal(await previewToken(env), expectedCookie);
    assert.equal(await gate(req("/", { cookie: `${PREVIEW_COOKIE}=${expectedCookie}` }), env, "/"), null);
    assert.equal((await gate(req("/", { cookie: `${PREVIEW_COOKIE}=${expectedCookie.slice(0, -1)}${expectedCookie.endsWith("0") ? "1" : "0"}` }), env, "/")).status, 401);
    assert.equal((await gate(req("/", { cookie: `${PREVIEW_COOKIE}=` }), env, "/")).status, 401);
    const wrong = await gate(req("/preview?key=nope"), env, "/preview");
    assert.equal(wrong.status, 401);
    assert.equal(wrong.headers.get("set-cookie"), null);
    const right = await gate(req(`/preview?key=${KEY}`), env, "/preview");
    assert.equal(right.status, 303);
    assert.equal(right.headers.get("location"), "/");
    const c = right.headers.get("set-cookie");
    assert.match(c, new RegExp(`^${PREVIEW_COOKIE}=${expectedCookie};`));
    for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Max-Age=2592000", "Path=/"]) assert.ok(c.includes(part), part);
  });
});

describe("origin check (finding 17)", () => {
  const request = new Request("http://127.0.0.1:8787/dashboard", { method: "POST", headers: { Origin: "http://127.0.0.1:8787" } });
  test("exactly SITE_URL's origin is accepted, the request's own origin is not", () => {
    const prod = { SITE_URL: "https://pocket-venues.mike-837.workers.dev" };
    assert.equal(originOk(new Request("https://pocket-venues.mike-837.workers.dev/x", { method: "POST", headers: { Origin: "https://pocket-venues.mike-837.workers.dev" } }), prod), true);
    assert.equal(originOk(request, prod), false, "a localhost origin is not trusted on the preview");
    assert.equal(originOk(new Request("https://pocket-venues.mike-837.workers.dev/x", { method: "POST", headers: { Origin: "https://pocket-venues.mike-837.workers.dev.evil.example" } }), prod), false);
    assert.equal(originOk(new Request("https://pocket-venues.mike-837.workers.dev/x", { method: "POST", headers: { Origin: "http://pocket-venues.mike-837.workers.dev" } }), prod), false, "scheme must match");
    assert.equal(originOk(new Request("https://pocket-venues.mike-837.workers.dev/x", { method: "POST" }), prod), false, "no Origin");
  });
  test("wrangler.jsonc ships the preview URL, not a localhost one", () => {
    const lines = readFileSync(join(ROOT, "wrangler.jsonc"), "utf8").split("\n").filter((l) => !l.trim().startsWith("//"));
    const site = lines.find((l) => /"SITE_URL"/.test(l));
    assert.match(site, /"SITE_URL":\s*"https:\/\/pocket-venues\.mike-837\.workers\.dev"/);
    assert.equal(/127\.0\.0\.1|localhost/.test(site), false);
    // round 2 config: invite-only, mail from the product's own domain, real Turnstile site key, photos bucket bound
    const cfg = lines.join("\n");
    assert.match(cfg, /"INVITE_ONLY":\s*"true"/);
    assert.match(cfg, /"FROM_EMAIL":\s*"no-reply@pocketvenues\.com"/);
    assert.match(cfg, /"TURNSTILE_SITE_KEY":\s*"0x4AAAAAAFvxe8N0XYJtgeCb"/);
    assert.match(cfg, /"binding":\s*"PHOTOS"[^}]*"bucket_name":\s*"pocket-venues-photos"/);
    assert.match(cfg, /"DEMO_MODE":\s*"true"/);
  });
});

// ---- live: a second server with the gate on ----
describe("preview server (gate on)", () => {
  let child;
  const logPath = join(ROOT, ".wrangler/gate-dev.log");

  const get = (path, headers = {}) => fetch(URL_ + path, { redirect: "manual", headers });
  const authed = { Cookie: `${PREVIEW_COOKIE}=${expectedCookie}` };

  before(async () => {
    mkdirSync(join(ROOT, ".wrangler"), { recursive: true });
    execFileSync("wrangler", [...WR, "d1", "migrations", "apply", "pocket-venues", "--local", "--persist-to", STATE], { stdio: "ignore" });
    // an admin account, so the demo sign-in link can be checked for admins and non-admins alike
    execFileSync("wrangler", [...WR, "d1", "execute", "pocket-venues", "--local", "--persist-to", STATE, "--command",
      "INSERT OR IGNORE INTO users (email, display_name, is_admin, adult_confirmed_at, onboarded_at, verified_at, created_at) VALUES ('admin@gate.test', 'Gate Admin', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"], { stdio: "ignore" });
    const out = openSync(logPath, "w");
    // detached: the child leads its own process group, so stopping it never touches anything else
    child = spawn("wrangler", [...WR, "dev", "--compatibility-date", "2026-07-08", "--port", String(PORT), "--ip", "127.0.0.1", "--persist-to", STATE,
      "--var", `SITE_URL:${URL_}`, "--var", `PREVIEW_KEY:${KEY}`, "--var", "DEMO_SHOW_ADMIN_LINK:false",
      // This suite is about the gate and the demo links, so open signup and no Turnstile keep its sign-in posts simple.
      // Invites and Turnstile have their own suites.
      "--var", "INVITE_ONLY:false", "--var", "TURNSTILE_SITE_KEY:"], { detached: true, stdio: ["ignore", out, out] });
    let up = false;
    for (let i = 0; i < 90 && !up; i++) {
      try {
        up = (await fetch(URL_ + "/robots.txt")).ok;
      } catch {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    assert.ok(up, "gate server did not start; see .wrangler/gate-dev.log");
  });

  after(async () => {
    if (!child?.pid) return;
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {}
    await new Promise((r) => setTimeout(r, 1500));
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {}
  });

  test("no cookie: pages, assets and APIs all answer 401 with noindex", async () => {
    for (const path of ["/", "/about", "/venues", "/signin", "/css/app.css", "/js/app.js", "/fonts/Fraunces-var.woff2", "/api/places?q=bu", "/photo/" + "a".repeat(32), "/dashboard", "/admin/reports", "/nope"]) {
      const r = await get(path);
      assert.equal(r.status, 401, path);
      assert.match(r.headers.get("x-robots-tag"), /noindex/, path);
      assert.match(await r.text(), /This is a private preview\./, path);
    }
    const post = await fetch(URL_ + "/signin", { method: "POST", headers: { Origin: URL_ }, body: new URLSearchParams({ email: "a@example.test" }) });
    assert.equal(post.status, 401, "POST is gated too");
  });

  test("wrong key: 401 and no cookie", async () => {
    for (const q of ["", "?key=", "?key=wrong", `?key=${KEY}x`, `?key=${KEY.slice(0, -1)}`, "?key=" + "z".repeat(500)]) {
      const r = await get("/preview" + q);
      assert.equal(r.status, 401, q);
      assert.equal(r.headers.get("set-cookie"), null, q);
    }
    const bad = await get("/about", { Cookie: `${PREVIEW_COOKIE}=${"0".repeat(64)}` });
    assert.equal(bad.status, 401, "a forged cookie value");
    const other = createHmac("sha256", "another-key").update("pocket-venues-preview-v1").digest("hex");
    assert.equal((await get("/about", { Cookie: `${PREVIEW_COOKIE}=${other}` })).status, 401, "a cookie made with a different key");
  });

  test("right key: 303 to /, cookie set, and then pages, assets and APIs are 200", async () => {
    const unlock = await get(`/preview?key=${encodeURIComponent(KEY)}`);
    assert.equal(unlock.status, 303);
    assert.equal(unlock.headers.get("location"), "/");
    const cookie = unlock.headers.get("set-cookie");
    assert.ok(cookie.startsWith(`${PREVIEW_COOKIE}=${expectedCookie}`));
    for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Max-Age=2592000"]) assert.ok(cookie.includes(part), part);
    const jar = { Cookie: cookie.split(";")[0] };
    for (const path of ["/about", "/signin", "/css/app.css", "/js/app.js", "/api/places?q=bu"]) {
      const r = await get(path, jar);
      assert.equal(r.status, 200, path);
      assert.match(r.headers.get("x-robots-tag"), /noindex, nofollow/, `noindex on ${path}`);
    }
    const about = await (await get("/about", jar)).text();
    assert.match(about, /Prototype\. Everything here is made up\. Please don't enter real details\./, "prototype banner");
  });

  test("robots.txt is open and disallows everything", async () => {
    const r = await get("/robots.txt");
    assert.equal(r.status, 200);
    assert.match(await r.text(), /User-agent: \*\s+Disallow: \/\s*$/);
    assert.match(r.headers.get("x-robots-tag"), /noindex/);
  });

  test("demo sign-in links work behind the gate, and every email gets the same answer", async () => {
    const ask = async (email) => {
      const r = await fetch(URL_ + "/signin", { method: "POST", headers: { ...authed, Origin: URL_, "CF-Connecting-IP": "10.9." + Math.floor(Math.random() * 200) + "." + Math.floor(Math.random() * 200) }, body: new URLSearchParams({ email, next: "", _ts: String(Math.floor(Date.now() / 1000) - 10), _hp: "" }) });
      return { status: r.status, text: await r.text() };
    };
    const norm = (t, email) => t.replaceAll(email, "EMAIL").replace(/token=[A-Za-z0-9_-]+/g, "token=T").replace(/\s+/g, " ");
    const admin = await ask("admin@gate.test");
    const user = await ask("someone@gate.test");
    const nobody = await ask("nobody@gate.test");
    for (const r of [admin, user, nobody]) {
      assert.equal(r.status, 200);
      assert.match(r.text, /data-demo-link href="\/auth\/verify\?token=/);
    }
    assert.equal(norm(admin.text, "admin@gate.test"), norm(user.text, "someone@gate.test"), "admin and non-admin get the identical page");
    assert.equal(norm(nobody.text, "nobody@gate.test"), norm(user.text, "someone@gate.test"));

    const link = (r) => r.text.match(/data-demo-link href="([^"]+)"/)[1];
    // a normal account signs in; the confirm page names the account
    const page = await get(link(user), authed);
    assert.equal(page.status, 200);
    const pageText = await page.text();
    assert.match(pageText, /signing in as[\s\S]*someone@gate\.test/);
    const token = new URL(link(user), URL_).searchParams.get("token");
    const ok = await fetch(URL_ + "/auth/verify", { method: "POST", redirect: "manual", headers: { ...authed, Origin: URL_ }, body: new URLSearchParams({ token }) });
    assert.equal(ok.status, 303);
    assert.match(ok.headers.get("set-cookie"), /pv_session=/);
    // the admin's link looks live, but does not sign anyone in
    const decoyPage = await get(link(admin), authed);
    assert.equal(decoyPage.status, 200, "the confirm page looks the same");
    const decoyToken = new URL(link(admin), URL_).searchParams.get("token");
    const no = await fetch(URL_ + "/auth/verify", { method: "POST", redirect: "manual", headers: { ...authed, Origin: URL_ }, body: new URLSearchParams({ token: decoyToken }) });
    assert.equal(no.status, 400);
    assert.equal(no.headers.get("set-cookie"), null, "no session for a hidden admin link");
  });
});
