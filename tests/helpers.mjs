// Test helpers: a tiny cookie-jar HTTP client and a few HTML scrapers. Zero dependencies.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const BASE = (process.env.BASE_URL || "http://127.0.0.1:8787").replace(/\/$/, "");
export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const rnd = (n = 6) => randomBytes(n).toString("hex").slice(0, n);

// What the always-pass Turnstile test key accepts as a token. Local dev runs with that key (see scripts/dev-start.sh).
export const TS_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

// Set by sql(). While a synchronous sql() call blocks the event loop, wrangler dev may close an idle keep-alive socket; the close
// sits unread until the loop turns. request() yields once after a sql() call so the pool drops that socket before the next fetch
// instead of sending a POST down it and failing with "other side closed".
let sqlRan = false;

let ipCounter = 0;
const nextIp = () => `10.${(process.pid >> 8) & 255}.${process.pid & 255}.${(++ipCounter % 250) + 1}`;

export class Client {
  constructor({ ip } = {}) {
    this.jar = new Map();
    this.ip = ip || nextIp();
    this._csrf = null;
  }
  cookieHeader() {
    return [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  absorb(res) {
    for (const c of res.headers.getSetCookie?.() || []) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      const name = pair.slice(0, i).trim();
      const val = pair.slice(i + 1).trim();
      if (/max-age=0/i.test(c) || val === "") this.jar.delete(name);
      else this.jar.set(name, val);
    }
  }
  async request(method, path, { form, body, headers = {}, origin = BASE, redirect = "manual", multipart } = {}) {
    const h = { "CF-Connecting-IP": this.ip, ...headers };
    const ck = this.cookieHeader();
    if (ck) h.Cookie = ck;
    let payload = body;
    if (form) {
      payload = new URLSearchParams();
      for (const [k, v] of Object.entries(form)) {
        if (Array.isArray(v)) v.forEach((x) => payload.append(k, x));
        else if (v !== undefined && v !== null) payload.append(k, String(v));
      }
    }
    if (multipart) payload = multipart;
    if (method !== "GET" && origin) h.Origin = origin;
    if (sqlRan) {
      sqlRan = false;
      await new Promise((r) => setTimeout(r, 25));
    }
    let res;
    try {
      res = await fetch(BASE + path, { method, headers: h, body: method === "GET" ? undefined : payload, redirect });
    } catch (e) {
      // sql() blocks the event loop on a synchronous wrangler call; wrangler dev can close an idle keep-alive socket meanwhile, and
      // the next fetch reuses it and fails before the server sees the request ("other side closed"). A GET changes nothing, so try it once more.
      if (method !== "GET" || e?.cause?.code !== "UND_ERR_SOCKET") throw e;
      res = await fetch(BASE + path, { method, headers: h, redirect });
    }
    this.absorb(res);
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, location: res.headers.get("location"), res };
  }
  get(path, opts) {
    return this.request("GET", path, opts);
  }
  async csrf() {
    if (this._csrf) return this._csrf;
    const r = await this.get("/dashboard");
    const m = (r.text.match(/name="_csrf" value="([^"]+)"/) || []);
    if (!m[1]) {
      const w = await this.get("/welcome");
      this._csrf = (w.text.match(/name="_csrf" value="([^"]+)"/) || [])[1];
    } else this._csrf = m[1];
    return this._csrf;
  }
  /** POST with the session CSRF token attached. Pass csrf:false to omit it. */
  async post(path, form = {}, { csrf = true, ...opts } = {}) {
    const f = { ...form };
    if (csrf && !("_csrf" in f)) f._csrf = await this.csrf();
    return this.request("POST", path, { form: f, ...opts });
  }
  /** multipart POST (photo uploads). fields may include File/Blob values. */
  async postMultipart(path, fields, { csrf = true, ...opts } = {}) {
    const fd = new FormData();
    const all = { ...fields };
    if (csrf && !("_csrf" in all)) all._csrf = await this.csrf();
    for (const [k, v] of Object.entries(all)) {
      if (Array.isArray(v)) v.forEach((x) => fd.append(k, x));
      else if (v !== undefined && v !== null) fd.append(k, v);
    }
    return this.request("POST", path, { multipart: fd, ...opts });
  }
  /** Ask for a sign-in link as `email` (demo mode shows it on screen) and return its token. */
  async requestLink(email, { next = "", ts, invite, turnstile = TS_TOKEN } = {}) {
    // Signup is invite-only: a brand-new @example.test address gets a fresh invite from the admin unless the test says otherwise.
    if (invite === undefined && /@example\.test$/.test(email)) invite = await mintInvite();
    const form = { email, next, invite: invite || "", _ts: ts ?? Math.floor(Date.now() / 1000) - 10, _hp: "" };
    if (turnstile) form["cf-turnstile-response"] = turnstile;
    const r = await this.request("POST", "/signin", { form });
    const m = r.text.match(/data-demo-link href="([^"]+)"/);
    return { ...r, link: m ? m[1].replace(/&amp;/g, "&") : null };
  }
  async signIn(email) {
    const r = await this.requestLink(email);
    if (!r.link) throw new Error(`no sign-in link for ${email}: status ${r.status}`);
    const page = await this.get(r.link);
    if (page.status !== 200) throw new Error("verify page status " + page.status);
    const token = new URL(r.link, BASE).searchParams.get("token");
    const v = await this.post("/auth/verify", { token }, { csrf: false });
    if (v.status !== 303) throw new Error("verify post status " + v.status);
    this._csrf = null;
    return { token, location: v.location };
  }
}

/** A fresh, single-use invite code made by the admin (admins have no allowance and no daily limit). */
let adminForInvites;
export async function mintInvite({ email = `invitee-${rnd(8)}@example.test`, note = "" } = {}) {
  adminForInvites ||= adminUser();
  const admin = await adminForInvites;
  const r = await admin.post("/invites", { email, note, "cf-turnstile-response": TS_TOKEN });
  const m = r.text.match(/name="invite_link" readonly value="([^"]+)"/);
  if (!m) throw new Error("could not make an invite: " + r.status + " " + stripTags(r.text).slice(0, 200));
  return new URL(m[1].replace(/&amp;/g, "&")).searchParams.get("code");
}

/** A brand-new, confirmed user ready to build profiles. */
export async function newUser(label = "user") {
  const c = new Client();
  c.email = `${label}-${rnd(8)}@example.test`;
  const { location } = await c.signIn(c.email);
  if (location !== "/welcome") throw new Error("expected /welcome, got " + location);
  const w = await c.post("/welcome", { display_name: `Test ${label}`, role: "both", adult: "1" });
  if (w.status !== 303) throw new Error("welcome status " + w.status + w.text.slice(0, 200));
  c.name = `Test ${label}`;
  return c;
}

// Seeded accounts reuse one session per database so repeated runs never hit the 5 per 15 minute sign-in limit.
async function seededUser(email) {
  const file = join(ROOT, ".wrangler/test-sessions.json");
  let store = {};
  try {
    store = JSON.parse(readFileSync(file, "utf8"));
  } catch {}
  const key = `${BASE}|${email}`;
  if (store[key]) {
    const c = new Client();
    c.email = email;
    c.jar.set("pv_session", store[key]);
    if ((await c.get("/dashboard")).status === 200) return c;
  }
  const c = new Client();
  c.email = email;
  await c.signIn(email);
  try {
    mkdirSync(join(ROOT, ".wrangler"), { recursive: true });
    let now = {};
    try {
      now = JSON.parse(readFileSync(file, "utf8"));
    } catch {}
    now[key] = c.jar.get("pv_session");
    writeFileSync(file, JSON.stringify(now));
  } catch {}
  return c;
}

export const demoUser = () => seededUser("demo@pocketvenues.com");
export const adminUser = () => seededUser("admin@pocketvenues.com");

// ---- scrapers ----
export const stripTags = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

export const idFromLocation = (loc, re) => (loc && loc.match(re) ? loc.match(re)[1] : null);

export function artistForm(over = {}) {
  return {
    name: "Test Artist " + rnd(5),
    place: "Montpelier, VT",
    genres: ["Folk"],
    bio: "I write songs and play them in kitchens. This is a plain test bio with a few honest words.",
    lineup: "solo", set_length: "60", originals: "originals", payment: "tips", travel_radius: "50",
    needs_pa: "own", all_ages: "1", contact_method: "email", contact_value: `a-${rnd(6)}@example.test`,
    accent: "clay", ...over,
  };
}

export function venueForm(over = {}) {
  return {
    name: "Test Venue " + rnd(5),
    place: "Montpelier, VT",
    type: "living_room", capacity: "10-20",
    description: "A plain test room with a few chairs, a rug, and friendly neighbors who like quiet music.",
    genres: ["Folk"], formats: ["listening"], sound: "acoustic", offers: [], payment: "tips", all_ages: "1",
    access_note: "", private_address: "", contact_method: "email", contact_value: `v-${rnd(6)}@example.test`,
    alert_radius: "50", ...over,
  };
}

/** Create a profile through the real form; returns {id, slug}. */
export async function createArtist(c, over = {}) {
  const form = artistForm(over);
  const r = await c.post("/dashboard/artists/new", form);
  if (r.status !== 303) throw new Error("create artist failed " + r.status + " " + stripTags(r.text).slice(0, 300));
  const id = idFromLocation(r.location, /\/dashboard\/artists\/(\d+)\/edit/);
  const page = await c.get(`/dashboard/artists/${id}/edit`);
  return { id, form, name: form.name, slug: await slugFor(c, "artists", id) };
}
export async function createVenue(c, over = {}) {
  const form = venueForm(over);
  const r = await c.post("/dashboard/venues/new", form);
  if (r.status !== 303) throw new Error("create venue failed " + r.status + " " + stripTags(r.text).slice(0, 300));
  const id = idFromLocation(r.location, /\/dashboard\/venues\/(\d+)\/edit/);
  return { id, form, name: form.name, slug: await slugFor(c, "venues", id) };
}
async function slugFor(c, kind, id) {
  // The dashboard "View public page" link carries the slug.
  const d = await c.get(`/dashboard?profile=${kind === "artists" ? "a" : "v"}:${id}`);
  const m = d.text.match(new RegExp(`href="/${kind === "artists" ? "a" : "v"}/([a-z0-9-]+)"[^>]*>View public page`));
  return m ? m[1] : null;
}

export function stopFields(stops) {
  const f = { nstops: String(Math.max(4, stops.length + 1)) };
  stops.forEach((s, i) => {
    f[`s${i}_place`] = s.place;
    f[`s${i}_from`] = s.from;
    f[`s${i}_to`] = s.to || s.from;
    if (s.flex) f[`s${i}_flex`] = "1";
  });
  return f;
}

export async function createTour(c, artistId, { title = "Test Tour " + rnd(4), stops, notes = "A test tour.", extra = {} } = {}) {
  const r = await c.post("/dashboard/tours/new", { artist: artistId, title, notes, draw: "10-25", ask_lineup: "solo", ask_set_length: "60", ask_pay: "tips", ...stopFields(stops), ...extra });
  if (r.status !== 303) throw new Error("create tour failed " + r.status + " " + stripTags(r.text).slice(0, 400));
  const d = await c.get(`/dashboard?profile=a:${artistId}`);
  const ids = [...d.text.matchAll(/\/dashboard\/tours\/(\d+)\/edit/g)].map((m) => Number(m[1]));
  return { id: Math.max(...ids), title };
}

// ---- local DB (read-only checks, setup writes, and the cron test) ----
// Opens the SQLite file the local dev server keeps for D1 and runs the query in this process: about 1 ms a call, where
// spawning `wrangler d1 execute` took over a second. SQLite's own locking keeps the two processes safe; busy_timeout waits
// out a write in progress. Set SQL_VIA_WRANGLER=1 to go through wrangler instead (the slow, original path).
let localDb = null;
function openLocalDb() {
  const dir = join(ROOT, ".wrangler/state/v3/d1/miniflare-D1DatabaseObject");
  const file = existsSync(dir) && readdirSync(dir).find((n) => /^[0-9a-f]{64}\.sqlite$/.test(n));
  if (!file) throw new Error(`no local D1 database in ${dir}: run scripts/dev-reset.sh first`);
  const db = new DatabaseSync(join(dir, file));
  db.exec("PRAGMA busy_timeout = 10000");
  return db;
}

export function sql(query) {
  sqlRan = true;
  if (process.env.SQL_VIA_WRANGLER === "1") return sqlViaWrangler(query);
  localDb ??= openLocalDb();
  return localDb.prepare(query).all().map((row) => ({ ...row }));
}

function sqlViaWrangler(query) {
  // A second process reads the same SQLite files the dev server writes, so a busy lock is normal. Retry a few times.
  let last;
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const out = execFileSync(
        "wrangler",
        ["--config", join(ROOT, "wrangler.jsonc"), "d1", "execute", "pocket-venues", "--local", "--persist-to", join(ROOT, ".wrangler/state"), "--json", "--command", query],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NO_COLOR: "1" } }
      );
      return JSON.parse(out)[0].results;
    } catch (e) {
      last = e;
      if (!/SQLITE_BUSY|locked/i.test(String(e.stderr || "") + String(e.stdout || ""))) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
    }
  }
  throw last;
}

export const future = (days) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Hello ids on an inbox tab, newest first. The rows link to /dashboard/hellos/:id and carry no action buttons. */
export async function helloIds(client, tab = "") {
  const r = await client.get("/dashboard/hellos" + (tab ? `?tab=${tab}` : ""));
  return [...r.text.matchAll(/href="\/dashboard\/hellos\/(\d+)"/g)].map((m) => m[1]);
}
export async function firstHelloId(client, tab = "") {
  return (await helloIds(client, tab))[0];
}
