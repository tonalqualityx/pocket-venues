// Signed-in navigation: the phone tab bar, the desktop header with its Me menu, and the signed-out header left alone.
import test from "node:test";
import assert from "node:assert/strict";
import { Client, adminUser, demoUser, newUser, createArtist, createVenue, stripTags } from "./helpers.mjs";

const NOTE = "Hello there, I would love to play your space sometime this year.";
const tabbar = (text) => (text.match(/<nav class="tabbar" aria-label="You">[\s\S]*?<\/nav>/) || [""])[0];
const tabs = (text) => [...tabbar(text).matchAll(/<a class="tab" href="([^"]+)"([^>]*)>[\s\S]*?<span class="tab-label">([^<]+)<\/span>/g)].map((m) => ({ href: m[1], label: m[3], current: /aria-current="page"/.test(m[2]) }));
const meOf = (nav) => (nav.match(/<details class="me-menu[^"]*" data-me>[\s\S]*?<\/details>/) || [""])[0];
const header = (text) => (text.match(/<header class="site-header">[\s\S]*?<\/header>/) || [""])[0];
const current = (text) => tabs(text).filter((t) => t.current).map((t) => t.label);

test("signed out: no tab bar, no Me menu, the header is the plain one with a Sign in link", async () => {
  const r = await new Client().get("/");
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.text, /class="tabbar"/);
  assert.doesNotMatch(r.text, /data-me[ >]/);
  assert.doesNotMatch(r.text, /has-tabbar/);
  const h = header(r.text);
  assert.match(h, /<a class="btn btn-quiet" href="\/signin">Sign in<\/a>/);
  assert.match(h, /aria-label="Main"/);
  assert.match(h, /<nav aria-label="Menu">[\s\S]*href="\/safety"/);
  assert.doesNotMatch(h, /Sign out|Hellos|Alerts|Dashboard/);
});

test("signed in with venues: five tabs with labels, Alerts included, aria-current follows the page", async () => {
  const demo = await demoUser();
  const r = await demo.get("/dashboard");
  assert.deepEqual(tabs(r.text).map((t) => t.label), ["Home", "Find", "Hellos", "Alerts"]);
  assert.match(tabbar(r.text), /<summary class="me-summary"[^>]*>[\s\S]*<span class="tab-label">Me<\/span>/);
  assert.match(tabbar(r.text), /<svg class="icon[^"]*" aria-hidden="true"/);
  assert.match(r.text, /<body class="[^"]*has-tabbar/);
  assert.deepEqual(current(r.text), ["Home"]);
  assert.deepEqual(current((await demo.get("/dashboard/hellos")).text), ["Hellos"]);
  assert.deepEqual(current((await demo.get("/dashboard/alerts")).text), ["Alerts"]);
  assert.deepEqual(current((await demo.get("/venues")).text), ["Find"]);
  assert.deepEqual(current((await demo.get("/artists")).text), ["Find"]);
  assert.deepEqual(current((await demo.get("/passing-through")).text), ["Find"]);
  assert.deepEqual(current((await demo.get("/about")).text), []);
  const inv = await demo.get("/invites");
  assert.match(meOf(tabbar(inv.text)).split("</summary>")[0], /aria-current="page"/);
  assert.doesNotMatch(stripTags(r.text), /[–—!]/);
});

test("Find goes to artists for a venue owner with no artist profile, otherwise to venues", async () => {
  const demo = await demoUser();
  assert.equal(tabs((await demo.get("/dashboard")).text).find((t) => t.label === "Find").href, "/venues", "demo owns both");
  const host = await newUser("host");
  await createVenue(host);
  const hostTabs = tabs((await host.get("/dashboard")).text);
  assert.equal(hostTabs.find((t) => t.label === "Find").href, "/artists");
});

test("a member with no venue gets four tabs and no Alerts link in the bar or the header", async () => {
  const m = await newUser("noven");
  await createArtist(m);
  const r = await m.get("/dashboard");
  assert.deepEqual(tabs(r.text).map((t) => t.label), ["Home", "Find", "Hellos"]);
  assert.equal(tabs(r.text).find((t) => t.label === "Find").href, "/venues");
  assert.doesNotMatch(tabbar(r.text), /\/dashboard\/alerts/);
  assert.doesNotMatch(header(r.text), /\/dashboard\/alerts/);
  assert.match(tabbar(r.text), /me-menu/);
  const brandNew = await newUser("empty");
  assert.doesNotMatch(tabbar((await brandNew.get("/dashboard")).text), /\/dashboard\/alerts/);
});

test("a venue that is hidden still counts as owning a venue", async () => {
  const m = await newUser("hiddenhost");
  const v = await createVenue(m);
  const hide = await m.post(`/dashboard/venues/${v.id}/hide`, { status: "hidden" });
  assert.ok([200, 303].includes(hide.status), "hide status " + hide.status);
  assert.match(tabbar((await m.get("/dashboard")).text), /href="\/dashboard\/alerts"/);
});

test("Hellos shows a waiting badge with screen reader text, and no badge at zero", async () => {
  const a = await newUser("sender");
  const h = await newUser("recipient");
  const art = await createArtist(a);
  const ven = await createVenue(h);
  const before = await h.get("/dashboard");
  assert.doesNotMatch(tabbar(before.text), /class="count"/);
  const r = await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: NOTE });
  assert.equal(r.status, 303);
  const after = await h.get("/dashboard");
  assert.match(tabbar(after.text), /Hellos<\/span><span class="count"><span class="sr">1 waiting<\/span><span aria-hidden="true">1<\/span><\/span>/);
  assert.match(header(after.text), /Hellos<span class="count"><span class="sr">1 waiting<\/span>/);
});

test("the Me menu: Saved, Invites, Account and Sign out for members, Admin only for admins, on the bar and in the header", async () => {
  const demo = await demoUser();
  const admin = await adminUser();
  for (const [who, isAdmin] of [[demo, false], [admin, true]]) {
    const r = await who.get("/dashboard");
    const menus = [...r.text.matchAll(/<details class="me-menu[^"]*" data-me>[\s\S]*?<\/details>/g)].map((m) => m[0]);
    assert.equal(menus.length, 2, "one on the bar, one in the header");
    for (const m of menus) {
      assert.match(m, /<summary class="me-summary"/);
      assert.match(m, /href="\/invites"/);
      assert.match(m, /<form class="inline" method="post" action="\/signout">[\s\S]*name="_csrf"[\s\S]*Sign out/);
      assert.equal(/href="\/admin"/.test(m), isAdmin);
      assert.match(m, /href="\/account"/);
      assert.match(m, /href="\/account\/notifications"/);
      assert.match(m, /<a href="\/saved">Saved<\/a>/);
      assert.ok(m.indexOf('href="/saved"') < m.indexOf('href="/invites"'), "Saved comes first in the menu");
    }
  }
});

test("signed in header: Hellos, Alerts and Dashboard with the Me menu; the phone menu drops the account links and the Dashboard button", async () => {
  const demo = await demoUser();
  const r = await demo.get("/dashboard");
  const h = header(r.text);
  const desktop = h.match(/<div class="header-actions nav-desktop">[\s\S]*?<\/div>\s*<div class="header-mobile">/)[0];
  assert.ok(desktop.indexOf("/dashboard/hellos") < desktop.indexOf("/dashboard/alerts"));
  assert.match(desktop, /<a class="btn btn-quiet" href="\/dashboard" aria-current="page">Dashboard<\/a>/);
  assert.match(desktop, /data-me[ >]/);
  const mobile = h.slice(h.indexOf('<div class="header-mobile">'));
  assert.doesNotMatch(mobile, /Dashboard|Alerts|Hellos|Sign out|\/signout/);
  for (const href of ["/venues", "/artists", "/passing-through", "/safety"]) assert.match(mobile, new RegExp(`href="${href}"`));
  assert.match(mobile, /class="menu-btn"/);
  assert.equal(current((await demo.get("/dashboard/hellos")).text).length, 1);
  assert.doesNotMatch(header((await demo.get("/dashboard/hellos")).text).match(/<div class="header-actions[\s\S]*?header-mobile/)[0], /href="\/dashboard" aria-current/);
});

test("profile pages keep the Say hello bar for members and the tab bar is in the page too", async () => {
  const h = await newUser("viewer");
  const ven = await createVenue(await newUser("owner"));
  const r = await h.get(`/v/${ven.slug}`);
  assert.match(r.text, /class="sticky-bar"/);
  assert.equal(tabs(r.text).length, 3);
});
