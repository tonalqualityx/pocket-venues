import test from "node:test";
import assert from "node:assert/strict";
import { newUser, createArtist, createVenue, createTour, artistForm, venueForm, Client, stripTags, rnd, future, BASE, sql } from "./helpers.mjs";
import { parseEmbed } from "../src/lib/embeds.js";
import { html, esc } from "../src/lib/html.js";
import { firstHelloId, helloIds } from "./helpers.mjs";

const XSS = ["<script>alert(1)</script>", '"><img src=x onerror=alert(1)>'];
const escaped = (s) => esc(s);

function assertSafe(text, where, payloads = XSS) {
  for (const p of payloads) assert.equal(text.includes(p), false, `raw payload ${JSON.stringify(p)} at ${where}`);
  assert.equal(/<script(?![^>]*\bsrc=)/i.test(text), false, `inline script tag at ${where}`);
  assert.equal(/<img[^>]+onerror/i.test(text), false, `onerror attribute at ${where}`);
  assert.equal(/\son[a-z]+\s*=\s*["']/i.test(text), false, `inline event handler at ${where}`);
}

test("html helper escapes every interpolation and leaves trusted markup alone", () => {
  const evil = `<b onmouseover="x">&'\`</b>`;
  const out = html`<p title="${evil}">${evil}</p>`.toString();
  assert.equal(out.includes("<b "), false);
  assert.match(out, /&lt;b onmouseover=&quot;x&quot;&gt;&amp;&#39;&#96;&lt;\/b&gt;/);
  assert.equal(html`<i>${html`<b>ok</b>`}</i>`.toString(), "<i><b>ok</b></i>");
  assert.equal(html`${[1, "<", html`<u>`]}`.toString(), "1&lt;<u>");
  assert.equal(html`${null}${undefined}${false}`.toString(), "");
});

test("XSS: script and attribute-breaking names are escaped on every page that shows them", async () => {
  const owner = await newUser("xss");
  const host = await newUser("xsshost");
  const viewer = await newUser("xssview");
  const tag = rnd(5);
  const pages = [];
  for (const [i, name] of XSS.entries()) {
    const art = await createArtist(owner, { name: `${name}${tag}${i}`, bio: `Bio with ${name} inside and enough plain words to be honest.`, place: "Montpelier, VT", website: "https://example.test/?q=1", genres: ["Reggae"] });
    const ven = await createVenue(host, { name: `${name}${tag}${i}`, description: `Room with ${name} inside and a few plain words to describe it.`, place: "Burlington, VT", access_note: `Note ${name}`, alerts_on: "1", genres: ["Reggae"] });
    const tour = await createTour(owner, art.id, { title: `${name} tour ${tag}${i}`, notes: `Notes ${name}`, stops: [{ place: "Burlington, VT", from: future(20), to: future(21) }, { place: "Albany, NY", from: future(30) }] });
    pages.push(`/a/${art.slug}`, `/v/${ven.slug}`, `/t/${tour.id}`);
    // hello note + names in the inbox, the sent tab, the composer
    const sent = await owner.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: `Hello ${name} we would love to play your room` });
    assert.equal(sent.status, 303);
    // venue owner sees it all in their own pages
    pages.push(`/dashboard/artists/${art.id}/edit`, `/dashboard/venues/${ven.id}/edit`);
  }
  const lists = ["/artists?near=Montpelier%2C+VT&radius=25&genre=Reggae", "/venues?near=Burlington%2C+VT&radius=25&genre=Reggae", "/passing-through?near=Burlington%2C+VT&radius=25", "/artists?radius=250&genre=Reggae", "/"];
  const anon = new Client();
  for (const u of [...pages, ...lists]) {
    const r = await anon.get(u);
    if (r.status === 200) assertSafe(r.text, `anon ${u}`);
  }
  for (const u of [...pages, ...lists]) {
    const r = await viewer.get(u);
    if (r.status === 200) assertSafe(r.text, `viewer ${u}`);
  }
  for (const who of [owner, host]) {
    for (const u of ["/dashboard", "/dashboard/hellos", "/dashboard/hellos?tab=sent", "/dashboard/alerts", ...pages]) {
      const r = await who.get(u);
      if (r.status === 200) assertSafe(r.text, `owner ${u}`);
    }
  }
  // positive control: the text is there, just inert
  const one = await anon.get(pages[0]);
  assert.ok(one.text.includes(escaped(XSS[0])) || one.text.includes(escaped(XSS[0]).replace(/&#39;/g, "'")), "escaped form is shown");
  const two = await anon.get(pages[5]);
  assert.ok(two.text.includes("&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"), "attribute payload shown as text");
  const title = one.text.match(/<title>([^<]*)<\/title>/)[1];
  assert.ok(!title.includes("<script>"), "title is escaped");
  // the meta description is an attribute built from the bio
  assert.equal(/<meta name="description" content="[^"]*[<>][^"]*"/.test(one.text), false);
});

test("XSS: display name, report details and the admin queue stay inert", async () => {
  const c = new Client();
  const email = `xss-${rnd(8)}@example.test`;
  await c.signIn(email);
  const w = await c.post("/welcome", { display_name: XSS[1], role: "both", adult: "1" });
  assert.equal(w.status, 303);
  const art = await createArtist(c, { name: "Reported Act " + rnd(4) });
  const rep = await newUser("xssrep");
  await rep.post("/report", { type: "artist", id: art.id, reason: "spam", details: XSS.join(" ") });
  const { adminUser } = await import("./helpers.mjs");
  const admin = await adminUser();
  const q = await admin.get("/admin/reports");
  assertSafe(q.text, "admin reports");
  const d = await c.get("/dashboard");
  assert.match(d.text, /Hi &quot;&gt;&lt;img/);
  assertSafe(d.text, "dashboard greeting");
  const v = await createVenue(c, { name: "Display Name Venue " + rnd(4) });
  const page = await new Client().get(`/v/${v.slug}`);
  assertSafe(page.text, "hosted by");
});

test("CSRF: a foreign Origin, a null Origin, a missing Origin and a missing or wrong token are all refused", async () => {
  const c = await newUser("csrf");
  const other = await newUser("csrf2");
  const form = artistForm({ name: "Csrf Artist " + rnd(5) });
  const countBefore = () => sql(`SELECT COUNT(*) AS n FROM artists WHERE name = '${form.name}'`)[0].n;

  assert.equal((await c.post("/dashboard/artists/new", form, { origin: "https://evil.example" })).status, 403, "foreign origin");
  assert.equal((await c.post("/dashboard/artists/new", form, { origin: "null" })).status, 403, "null origin");
  assert.equal((await c.post("/dashboard/artists/new", form, { origin: null })).status, 403, "no origin");
  assert.equal((await c.post("/dashboard/artists/new", form, { origin: BASE.replace("127.0.0.1", "localhost") })).status, 403, "look-alike host");
  assert.equal((await c.post("/dashboard/artists/new", form, { csrf: false })).status, 403, "missing token");
  assert.equal((await c.post("/dashboard/artists/new", { ...form, _csrf: "nope" })).status, 403, "wrong token");
  assert.equal((await c.post("/dashboard/artists/new", { ...form, _csrf: await other.csrf() })).status, 403, "someone else's token");
  assert.equal(countBefore(), 0, "nothing was created by any refused request");
  assert.equal((await c.post("/dashboard/artists/new", form)).status, 303, "the real thing works");
  assert.equal(countBefore(), 1);
});

test("CSRF: every mutating route checks Origin, even with a valid token", async () => {
  const a = await newUser("csrfa");
  const b = await newUser("csrfb");
  const art = await createArtist(a);
  const ven = await createVenue(b);
  const tour = await createTour(a, art.id, { stops: [{ place: "Burlington, VT", from: future(20) }, { place: "Albany, NY", from: future(30) }] });
  await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: "A friendly hello with enough length to be valid." });
  const hid = (await firstHelloId(b));
  const evil = { origin: "https://evil.example" };
  const routes = [
    ["a", "/dashboard/artists/new", artistForm()], ["a", `/dashboard/artists/${art.id}/edit`, art.form], ["a", `/dashboard/artists/${art.id}/hide`, { status: "hidden" }],
    ["a", `/dashboard/artists/${art.id}/delete`, { confirm: "1" }], ["b", "/dashboard/venues/new", venueForm()], ["b", `/dashboard/venues/${ven.id}/edit`, ven.form],
    ["b", `/dashboard/venues/${ven.id}/hide`, { status: "hidden" }], ["b", `/dashboard/venues/${ven.id}/pause`, { paused: "1" }], ["b", `/dashboard/venues/${ven.id}/delete`, { confirm: "1" }],
    ["a", "/dashboard/tours/new", { artist: art.id, title: "x" }], ["a", `/dashboard/tours/${tour.id}/edit`, { title: "x" }], ["a", `/dashboard/tours/${tour.id}/hide`, { status: "hidden" }],
    ["a", `/dashboard/tours/${tour.id}/delete`, { confirm: "1" }], ["b", `/dashboard/hellos/${hid}/accept`, {}], ["b", `/dashboard/hellos/${hid}/decline`, {}],
    ["b", `/dashboard/hellos/${hid}/block`, {}], ["a", `/dashboard/hellos/${hid}/withdraw`, {}], ["a", "/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: "x".repeat(30) }],
    ["a", "/report", { type: "artist", id: art.id, reason: "spam" }], ["a", "/dashboard/alerts/1/dismiss", {}], ["a", "/dashboard/alerts/1/mute", {}], ["a", "/signout", {}], ["a", "/welcome", { display_name: "x", adult: "1" }],
  ];
  for (const [who, path, f] of routes) {
    const c = who === "a" ? a : b;
    assert.equal((await c.post(path, f, evil)).status, 403, `foreign origin on ${path}`);
    assert.equal((await c.post(path, f, { csrf: false })).status, 403, `no token on ${path}`);
  }
  // Pre-session forms are protected by Origin too.
  assert.equal((await new Client().request("POST", "/signin", { form: { email: "a@example.test", _ts: Math.floor(Date.now() / 1000) - 9, _hp: "" }, origin: "https://evil.example" })).status, 403);
  assert.equal((await new Client().request("POST", "/auth/verify", { form: { token: "A".repeat(43) }, origin: "https://evil.example" })).status, 403);
  // Nothing happened.
  assert.equal((await new Client().get(`/a/${art.slug}`)).status, 200);
  assert.equal((await new Client().get(`/v/${ven.slug}`)).status, 200);
  assert.match((await b.get(`/dashboard/hellos/${hid}`)).text, /hellos\/\d+\/accept/, "hello still pending");
  assert.equal((await a.get("/dashboard")).status, 200, "still signed in");
});

test("GET never changes anything, and mutating paths refuse GET", async () => {
  const c = await newUser("getsafe");
  const art = await createArtist(c);
  for (const p of [`/dashboard/artists/${art.id}/delete`, `/dashboard/artists/${art.id}/hide?status=hidden`, "/signout", "/dashboard/hellos/1/accept", "/dashboard/alerts/1/dismiss", "/auth/verify/x"]) {
    const r = await c.get(p);
    assert.ok([404, 405].includes(r.status), `${p} -> ${r.status}`);
  }
  assert.equal((await new Client().get(`/a/${art.slug}`)).status, 200);
  assert.equal((await c.request("POST", "/", { form: {} })).status, 405);
  assert.equal((await c.request("DELETE", "/dashboard", {})).status, 405);
});

test("a signed-out session cookie cannot be replayed", async () => {
  const c = await newUser("replay");
  const cookie = c.cookieHeader();
  assert.equal((await c.get("/dashboard")).status, 200);
  await c.post("/signout");
  const r = await fetch(BASE + "/dashboard", { headers: { Cookie: cookie }, redirect: "manual" });
  assert.equal(r.status, 303);
  const junk = await fetch(BASE + "/dashboard", { headers: { Cookie: "pv_session=" + "z".repeat(43) }, redirect: "manual" });
  assert.equal(junk.status, 303);
});

test("embed URL allowlist: valid links are canonicalized, everything else is rejected", () => {
  const ok = (u) => {
    const r = parseEmbed(u);
    assert.equal(r.ok, true, u);
    return r;
  };
  const no = (u) => assert.equal(parseEmbed(u).ok, false, String(u));

  const sp = ok("https://open.spotify.com/track/4abcdefghij1234567890A?si=tracking&utm=1");
  assert.equal(sp.url, "https://open.spotify.com/track/4abcdefghij1234567890A");
  assert.equal(sp.embed, "https://open.spotify.com/embed/track/4abcdefghij1234567890A");
  assert.equal(ok("https://open.spotify.com/intl-fr/album/4abcdefghij1234567890A").embed, "https://open.spotify.com/embed/album/4abcdefghij1234567890A");
  const sc = ok("https://soundcloud.com/some-artist/a-song");
  assert.equal(sc.embed, "https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fsome-artist%2Fa-song&color=%23b2432a&show_teaser=false");
  ok("https://www.soundcloud.com/some-artist/sets/an-album");
  const yt = ok("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=x&t=3");
  assert.equal(yt.url, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.equal(yt.embed, "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
  assert.equal(ok("https://youtu.be/dQw4w9WgXcQ?si=abc").embed, "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
  assert.equal(ok("https://www.youtube.com/embed/dQw4w9WgXcQ").embed, "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
  const bc = ok("https://someband.bandcamp.com/album/first-record?from=x");
  assert.equal(bc.url, "https://someband.bandcamp.com/album/first-record");
  assert.equal(bc.embed, null, "page links render as a plain link");
  const bp = ok("https://bandcamp.com/EmbeddedPlayer/album=1234567890/size=large/bgcol=ffffff/");
  assert.equal(bp.embed, "https://bandcamp.com/EmbeddedPlayer/album=1234567890/size=large/bgcol=ffffff/linkcol=b2432a/tracklist=false/artwork=small/transparent=true/");

  for (const bad of [
    "javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:x", "file:///etc/passwd", "ftp://open.spotify.com/track/4abcdefghij1234567890A",
    "http://open.spotify.com/track/4abcdefghij1234567890A", "//open.spotify.com/track/4abcdefghij1234567890A", "open.spotify.com/track/4abcdefghij1234567890A",
    "https://evil.example/track/4abcdefghij1234567890A", "https://open.spotify.com.evil.example/track/4abcdefghij1234567890A", "https://evilopen.spotify.com/track/4abcdefghij1234567890A",
    "https://user:pw@open.spotify.com/track/4abcdefghij1234567890A", "https://open.spotify.com/track/short", "https://open.spotify.com/", "https://open.spotify.com/user/someone",
    "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/watch?v=short", "https://www.youtube.com/watch?v=\"onload=alert(1)", "https://notyoutube.com/watch?v=dQw4w9WgXcQ",
    "https://soundcloud.com.evil.example/a/b", "https://soundcloud.com/a", "https://soundcloud.com/you/likes", "https://evil.bandcamp.com.evil.example/album/x", "https://bandcamp.com/EmbeddedPlayer/album=abc/",
    "https://evil.example/https://open.spotify.com/track/4abcdefghij1234567890A", "https://example.com", "", "   ", "not a url", "https://" + "a".repeat(400) + ".bandcamp.com/album/x",
  ]) no(bad);
  // The pasted text is never reused: parse output only contains rebuilt strings.
  const messy = parseEmbed("https://open.spotify.com/track/4abcdefghij1234567890A?x=%22%3E%3Cscript%3E");
  assert.equal(JSON.stringify(messy).includes("script"), false);
});

test("embed URL allowlist at the form: bad links give an error, good ones are stored canonical and render click to load", async () => {
  const c = await newUser("embed");
  for (const bad of ["javascript:alert(1)", "data:text/html;base64,PHNjcmlwdD4=", "https://evil.example/x", "http://open.spotify.com/track/4abcdefghij1234567890A"]) {
    const r = await c.post("/dashboard/artists/new", artistForm({ embed1: bad }));
    assert.equal(r.status, 422, bad);
    assert.match(stripTags(r.text), /Bandcamp, Spotify, SoundCloud and YouTube/);
  }
  const art = await createArtist(c, {
    embed1: "https://open.spotify.com/track/4abcdefghij1234567890A?si=zzz",
    embed2: "https://youtu.be/dQw4w9WgXcQ?si=abc",
    embed3: "https://someband.bandcamp.com/album/first-record",
  });
  const page = await new Client().get(`/a/${art.slug}`);
  assert.match(page.text, /data-embed="https:\/\/open\.spotify\.com\/embed\/track\/4abcdefghij1234567890A"/);
  assert.match(page.text, /data-embed="https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ"/);
  assert.match(page.text, /href="https:\/\/someband\.bandcamp\.com\/album\/first-record"/);
  assert.equal(page.text.includes("si=zzz"), false, "tracking junk removed");
  assert.equal(/<iframe/i.test(page.text), false, "no third party iframe loads with the page");
  assert.match(page.text, /rel="nofollow ugc noopener"/);
  const csp = page.headers.get("content-security-policy");
  assert.match(csp, /frame-src https:\/\/open\.spotify\.com https:\/\/w\.soundcloud\.com https:\/\/www\.youtube-nocookie\.com https:\/\/bandcamp\.com/);
});

test("website and social links must be http(s) and are marked nofollow ugc noopener", async () => {
  const c = await newUser("links");
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://x.example", "//evil.example", "https://u:p@evil.example"]) {
    assert.equal((await c.post("/dashboard/artists/new", artistForm({ website: bad }))).status, 422, bad);
    assert.equal((await c.post("/dashboard/artists/new", artistForm({ social: bad }))).status, 422, bad);
  }
  const art = await createArtist(c, { website: "https://example.test/band", social: "https://instagram.com/someone" });
  const page = await new Client().get(`/a/${art.slug}`);
  assert.match(page.text, /<a href="https:\/\/example\.test\/band" rel="nofollow ugc noopener" target="_blank">/);
  assert.match(page.text, /<a href="https:\/\/instagram\.com\/someone" rel="nofollow ugc noopener"/);
});

// ---- image uploads ----
// Real images (made by Chromium): the server now parses and rewrites every upload, so fake bytes are refused.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers.mjs";
const fixture = (n) => readFileSync(join(ROOT, "tests/fixtures", n));
const PNG = fixture("real-photo.png");
const JPEG = fixture("real-photo.jpg");
const WEBP = fixture("real-photo.webp");
const file = (buf, name, type) => new File([buf], name, { type });

test("image upload: only webp, jpeg and png up to 400 KB, verified by content, served with a fixed type and nosniff", async () => {
  const c = await newUser("upload");
  const post = (f, over = {}) => c.postMultipart("/dashboard/artists/new", { ...artistForm({ name: "Photo Act " + rnd(5) }), photo: f, ...over });

  for (const [buf, name, type] of [[PNG, "a.png", "image/png"], [JPEG, "a.jpg", "image/jpeg"], [WEBP, "a.webp", "image/webp"]]) {
    const r = await post(file(buf, name, type));
    assert.equal(r.status, 303, `${type} accepted`);
  }
  // Fake bytes with a good header are refused now: the file has to parse.
  for (const [fake, type] of [[Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1), Buffer.from([0xff, 0xd9])]), "image/jpeg"], [Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 3)]), "image/png"], [Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x24, 0, 0, 0]), Buffer.from("WEBPVP8 "), Buffer.alloc(30, 2)]), "image/webp"]]) {
    const r = await post(file(fake, "fake", type));
    assert.equal(r.status, 422, `${type} with fake bytes`);
  }

  const big = Buffer.concat([PNG, Buffer.alloc(400 * 1024 + 10, 7)]);
  const tooBig = await post(file(big, "big.png", "image/png"));
  assert.equal(tooBig.status, 422);
  assert.match(stripTags(tooBig.text), /over 400 KB/);
  const justUnder = Buffer.concat([PNG, Buffer.alloc(399 * 1024 - PNG.length, 7)]);
  assert.equal((await post(file(justUnder, "ok.png", "image/png"))).status, 303, "under the limit is fine (trailing bytes are dropped)");

  for (const [buf, name, type, why] of [
    [Buffer.from("<script>alert(1)</script>"), "x.html", "text/html", "html"],
    [Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"), "x.svg", "image/svg+xml", "svg"],
    [Buffer.from("GIF89a......."), "x.gif", "image/gif", "gif"],
    [Buffer.from("<script>alert(1)</script>"), "x.png", "image/png", "html pretending to be png"],
    [JPEG, "x.png", "image/png", "jpeg bytes labelled png"],
    [PNG, "x.jpg", "image/jpeg", "png bytes labelled jpeg"],
    [Buffer.from("MZ......"), "x.exe", "application/octet-stream", "binary"],
    [PNG, "x.png", "", "no type"],
  ]) {
    const r = await post(file(buf, name, type));
    assert.equal(r.status, 422, why);
    assert.match(stripTags(r.text), /Photos need to be WebP, JPEG or PNG|does not look like a real photo/, why);
  }

  // Served image: allowlisted type, nosniff, locked-down CSP.
  const art = await createArtist(c, { name: "Photo Served " + rnd(4) });
  const edit = await c.postMultipart(`/dashboard/artists/${art.id}/edit`, { ...art.form, status: "active", photo: file(PNG, "p.png", "image/png") });
  assert.equal(edit.status, 303);
  const page = await new Client().get(`/a/${art.slug}`);
  const src = page.text.match(/src="(\/photo\/[0-9a-f]{32})"/)[1];
  const img = await fetch(BASE + src);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.equal(img.headers.get("x-content-type-options"), "nosniff");
  assert.match(img.headers.get("content-security-policy"), /default-src 'none'/);
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), PNG, "a PNG with no metadata round trips byte for byte");
  assert.equal((await fetch(BASE + "/photo/999999999")).status, 404);
  assert.equal((await fetch(BASE + "/photo/abc")).status, 404);
  // Remove photo
  const rm = await c.post(`/dashboard/artists/${art.id}/edit`, { ...art.form, status: "active", remove_photo: "1" });
  assert.equal(rm.status, 303);
  assert.equal(/src="\/photo\//.test((await new Client().get(`/a/${art.slug}`)).text), false);
  assert.equal((await fetch(BASE + src)).status, 404, "image row deleted with the photo");
});

test("security headers on pages and assets", async () => {
  for (const p of ["/", "/venues", "/signin", "/a/juniper-hollow", "/nope"]) {
    const r = await fetch(BASE + p);
    const csp = r.headers.get("content-security-policy");
    for (const d of ["default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "frame-ancestors 'none'", "form-action 'self'", "base-uri 'none'", "object-src 'none'"]) assert.ok(csp.includes(d), `${p}: ${d}`);
    assert.equal(/unsafe-inline|unsafe-eval|\*/.test(csp), false, "no unsafe CSP sources");
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.equal(r.headers.get("x-frame-options"), "DENY");
    assert.ok(r.headers.get("referrer-policy"));
    assert.match(r.headers.get("cache-control"), /no-store/);
  }
  for (const p of ["/css/app.css", "/js/app.js", "/fonts/Fraunces-var.woff2"]) {
    const r = await fetch(BASE + p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff", p);
  }
  const css = await (await fetch(BASE + "/css/app.css")).text();
  assert.equal(/https?:\/\//.test(css.replace(/xmlns='[^']*'/g, "")), false, "no remote fonts, images or imports in the stylesheet");
});

test("no page uses inline script, inline style, inline handlers or third party code", async () => {
  const c = new Client();
  const pages = ["/", "/venues", "/artists", "/passing-through", "/a/juniper-hollow", "/v/the-maple-street-parlor", "/safety", "/faq", "/about", "/signin", "/nope"];
  for (const p of pages) {
    const r = await c.get(p);
    assert.equal(/\sstyle=/i.test(r.text), false, `inline style attribute on ${p}`);
    assert.equal(/<style/i.test(r.text), false, `style tag on ${p}`);
    assert.equal(/<script(?![^>]*\bsrc=)/i.test(r.text), false, `inline script on ${p}`);
    assert.equal(/<[^>]*\son[a-z]+\s*=/i.test(r.text), false, `inline handler on ${p}`);
    assert.equal(/javascript:/i.test(r.text), false, `javascript: url on ${p}`);
    // The one allowed third party script is Cloudflare's Turnstile loader, and only on the pages that have the sign-in form.
    for (const m of r.text.matchAll(/<script[^>]+src="([^"]+)"/g)) assert.ok(m[1].startsWith("/") || (p === "/signin" && m[1] === "https://challenges.cloudflare.com/turnstile/v0/api.js"), `script ${m[1]} is first party`);
    for (const m of r.text.matchAll(/<link[^>]+href="([^"]+)"/g)) assert.ok(m[1].startsWith("/"), `link ${m[1]} is first party`);
  }
});
