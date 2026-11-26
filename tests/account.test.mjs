// The account hub, name, blocked people and the Me menu entry (plan 6.7).
import test from "node:test";
import assert from "node:assert/strict";
import { Client, newUser, createArtist, createVenue, stripTags, rnd, sql, firstHelloId } from "./helpers.mjs";

const NOTE = "Hello there, we would love to have you play our living room some evening.";
const uid = (email) => Number(sql(`SELECT id FROM users WHERE email = '${email}'`)[0].id);
const blocksOf = (id) => sql(`SELECT blocker_user_id AS a, blocked_user_id AS b FROM blocks WHERE blocker_user_id = ${id} ORDER BY blocked_user_id`).map((r) => [Number(r.a), Number(r.b)]);
const addBlock = (a, b) => sql(`INSERT OR IGNORE INTO blocks (blocker_user_id, blocked_user_id, created_at) VALUES (${a}, ${b}, '2026-01-01T00:00:00.000Z')`);
const meMenus = (text) => [...text.matchAll(/<details class="me-menu[^"]*" data-me>[\s\S]*?<\/details>/g)].map((m) => m[0]);

test("signed out: the account pages send you to sign in and the POSTs refuse", async () => {
  const anon = new Client();
  for (const p of ["/account", "/account/name", "/account/blocked"]) {
    const r = await anon.get(p);
    assert.equal(r.status, 303, p);
    assert.match(r.location, /^\/signin\?next=/);
  }
  assert.equal((await anon.post("/account/name", { display_name: "Nope" }, { csrf: false })).status, 401);
  assert.equal((await anon.post("/account/blocked/1/unblock", {}, { csrf: false })).status, 401);
});

test("/account is a flat list of rows: name, locked email, notifications, blocked people, sign out", async () => {
  const m = await newUser("acct-hub");
  const r = await m.get("/account");
  assert.equal(r.status, 200);
  assert.equal((r.text.match(/<h1[\s>]/g) || []).length, 1);
  const list = r.text.match(/<ul class="settings-list" data-account-list>[\s\S]*?<\/ul>/)[0];
  assert.deepEqual([...list.matchAll(/<span class="settings-title">([^<]+)<\/span>/g)].map((x) => x[1]), ["Name", "Email", "Notifications", "Blocked people"]);
  for (const href of ["/account/name", "/account/notifications", "/account/blocked"]) assert.match(list, new RegExp(`<a class="settings-row" href="${href}"`));
  assert.match(list, /Name<\/span><span class="settings-value muted">Test acct-hub</);
  // email: shown, greyed, not a link, with the plain line
  const email = list.match(/<li class="settings-row is-locked" data-locked="email">[\s\S]*?<\/li>/)[0];
  assert.ok(email.includes(m.email));
  assert.match(stripTags(email), /Write to us to change it/);
  assert.doesNotMatch(email, /<a |<input|<form/);
  // sign out is a CSRF-protected POST row
  assert.match(list, /<form class="inline" method="post" action="\/signout">[\s\S]*name="_csrf"[\s\S]*Sign out/);
  assert.match(list, /No one blocked/);
  assert.doesNotMatch(stripTags(r.text), /[–—!]/);
  // no delete account, no sign out of other devices
  assert.doesNotMatch(stripTags(r.text), /delete (my )?account|other devices/i);
});

test("the hub counts blocked people and opens each screen", async () => {
  const a = await newUser("acct-cnt");
  const b = await newUser("acct-cnt-b");
  addBlock(uid(a.email), uid(b.email));
  assert.match((await a.get("/account")).text, /1 blocked/);
  for (const p of ["/account/name", "/account/blocked", "/account/notifications"]) assert.equal((await a.get(p)).status, 200, p);
});

test("name: shows the current name, saves with CSRF, validates like /welcome, escapes output", async () => {
  const m = await newUser("acct-name");
  const form = await m.get("/account/name");
  assert.equal(form.status, 200);
  assert.match(form.text, /name="display_name"[^>]*value="Test acct-name"/);
  assert.match(form.text, /name="_csrf"/);
  // too short and empty are refused with an error and the page re-rendered
  for (const bad of ["A", "   ", "x".repeat(61)]) {
    const r = await m.post("/account/name", { display_name: bad });
    assert.equal(r.status, 422, JSON.stringify(bad.slice(0, 5)));
    assert.match(r.text, /aria-invalid="true"/);
  }
  assert.equal(sql(`SELECT display_name FROM users WHERE email = '${m.email}'`)[0].display_name, "Test acct-name");
  // saved
  const r = await m.post("/account/name", { display_name: `  New Name ${"7"}  ` });
  assert.equal(r.status, 303);
  assert.equal(r.location, "/account?notice=name_saved");
  assert.equal(sql(`SELECT display_name FROM users WHERE email = '${m.email}'`)[0].display_name, "New Name 7");
  const hub = await m.get("/account?notice=name_saved");
  assert.match(hub.text, /Saved\. Your name is updated\./);
  assert.match(hub.text, />New Name 7</);
  // output is escaped
  const evil = `<script>alert(1)</script>${rnd(3)}`;
  assert.equal((await m.post("/account/name", { display_name: evil })).status, 303);
  const after = (await m.get("/account")).text + (await m.get("/account/name")).text;
  assert.equal(after.includes("<script>alert(1)"), false);
  assert.match(after, /&lt;script&gt;alert\(1\)/);
});

test("name: a missing or wrong CSRF token or a foreign origin changes nothing", async () => {
  const m = await newUser("acct-csrf");
  await m.get("/account/name");
  const noCsrf = await m.request("POST", "/account/name", { form: { display_name: "Hacked" } });
  assert.equal(noCsrf.status, 403);
  const bad = await m.request("POST", "/account/name", { form: { display_name: "Hacked", _csrf: "nope" } });
  assert.equal(bad.status, 403);
  const foreign = await m.post("/account/name", { display_name: "Hacked" }, { origin: "https://evil.example" });
  assert.equal(foreign.status, 403);
  assert.equal(sql(`SELECT display_name FROM users WHERE email = '${m.email}'`)[0].display_name, "Test acct-csrf");
});

test("name: changing it touches only the member's own row", async () => {
  const a = await newUser("acct-own-a");
  const b = await newUser("acct-own-b");
  const idB = uid(b.email);
  const r = await a.post("/account/name", { display_name: "Renamed A", id: idB, user_id: idB, email: b.email });
  assert.equal(r.status, 303);
  assert.equal(sql(`SELECT display_name FROM users WHERE id = ${idB}`)[0].display_name, "Test acct-own-b");
  assert.equal(sql(`SELECT email FROM users WHERE email = '${a.email}'`).length, 1, "email is not changeable here");
});

test("blocked people: empty state, then each blocked member with an Unblock button", async () => {
  const a = await newUser("blk-list");
  const empty = await a.get("/account/blocked");
  assert.equal(empty.status, 200);
  assert.match(empty.text, /data-blocked-empty/);
  assert.match(stripTags(empty.text), /You have not blocked anyone/);
  assert.doesNotMatch(empty.text, /data-blocked-list/);
  const b = await newUser("blk-list-b");
  const c = await newUser("blk-list-c");
  addBlock(uid(a.email), uid(b.email));
  addBlock(uid(a.email), uid(c.email));
  const r = await a.get("/account/blocked");
  const rows = [...r.text.matchAll(/<li class="settings-row" data-blocked="(\d+)">([\s\S]*?)<\/li>/g)];
  assert.deepEqual(rows.map((x) => Number(x[1])).sort(), [uid(b.email), uid(c.email)].sort());
  for (const [, id, inner] of rows) {
    assert.match(inner, new RegExp(`<form class="inline" method="post" action="/account/blocked/${id}/unblock">[\\s\\S]*name="_csrf"[\\s\\S]*>Unblock<`));
    assert.match(inner, /aria-label="Unblock Test blk-list-[bc]"/);
  }
  assert.doesNotMatch(r.text, /data-blocked-empty/);
  // it lists only my blocks, never someone else's
  const other = await newUser("blk-list-other");
  assert.match((await other.get("/account/blocked")).text, /data-blocked-empty/);
});

test("blocking from a hello shows up on the list and Unblock removes it, so hellos can flow again", async () => {
  const host = await newUser("blk-host");
  const player = await newUser("blk-player");
  const tag = rnd(5);
  const ven = await createVenue(host, { name: `Block Room ${tag}` });
  const art = await createArtist(player, { name: `Block Player ${tag}` });
  assert.equal((await player.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: NOTE })).status, 303);
  const hid = await firstHelloId(host);
  assert.equal((await host.post(`/dashboard/hellos/${hid}/block`, {})).status, 303);
  const list = await host.get("/account/blocked");
  assert.ok(list.text.includes(`data-blocked="${uid(player.email)}"`));
  const r = await host.post(`/account/blocked/${uid(player.email)}/unblock`, {});
  assert.equal(r.status, 303);
  assert.equal(r.location, "/account/blocked?notice=unblocked");
  assert.deepEqual(blocksOf(uid(host.email)), []);
  const after = await host.get(r.location);
  assert.match(after.text, /Unblocked\. They can send you hellos again\./);
  assert.match(after.text, /data-blocked-empty/);
});

test("Unblock only removes the member's own blocks, even with a forged id or blocker", async () => {
  const a = await newUser("ub-a");
  const b = await newUser("ub-b");
  const x = await newUser("ub-x");
  const y = await newUser("ub-y");
  const [A, B, X, Y] = [a, b, x, y].map((u) => uid(u.email));
  addBlock(A, X);
  addBlock(B, X); // B blocked X too
  addBlock(B, Y);
  const bBefore = blocksOf(B);
  // A unblocks someone A never blocked: nothing happens to B's blocks or A's
  let r = await a.post(`/account/blocked/${Y}/unblock`, {});
  assert.equal(r.status, 303);
  assert.equal(r.location, "/account/blocked", "no notice when nothing was removed");
  assert.deepEqual(blocksOf(B), bBefore);
  assert.deepEqual(blocksOf(A), [[A, X]]);
  // A forges the blocker in the form body, with B's id and B's blocked id
  r = await a.post(`/account/blocked/${Y}/unblock`, { blocker_user_id: B, blocker: B, blocked_user_id: Y, user_id: B, id: B });
  assert.equal(r.status, 303);
  assert.deepEqual(blocksOf(B), bBefore, "B's blocks survive a forged blocker");
  // A unblocks X (which B also blocked): only A's row goes
  r = await a.post(`/account/blocked/${X}/unblock`, { blocker_user_id: B });
  assert.equal(r.location, "/account/blocked?notice=unblocked");
  assert.deepEqual(blocksOf(A), []);
  assert.deepEqual(blocksOf(B), bBefore, "B still blocks X and Y");
  // the other direction: X blocked A. A unblocking X's id does not remove X's block of A
  addBlock(X, A);
  await a.post(`/account/blocked/${X}/unblock`, {});
  assert.deepEqual(blocksOf(X), [[X, A]]);
  // bad ids are a 404, not an error
  for (const bad of ["abc", "0", "-3", "1.5"]) assert.equal((await a.post(`/account/blocked/${bad}/unblock`, {})).status, 404, bad);
  // GET is not a way to unblock
  assert.notEqual((await a.get(`/account/blocked/${Y}/unblock`)).status, 303);
  assert.deepEqual(blocksOf(B), bBefore);
});

test("Unblock needs the CSRF token and this site as origin", async () => {
  const a = await newUser("ub-csrf");
  const x = await newUser("ub-csrf-x");
  addBlock(uid(a.email), uid(x.email));
  await a.get("/account/blocked");
  assert.equal((await a.request("POST", `/account/blocked/${uid(x.email)}/unblock`, { form: {} })).status, 403);
  assert.equal((await a.request("POST", `/account/blocked/${uid(x.email)}/unblock`, { form: { _csrf: "wrong" } })).status, 403);
  assert.equal((await a.post(`/account/blocked/${uid(x.email)}/unblock`, {}, { origin: "https://evil.example" })).status, 403);
  assert.equal(blocksOf(uid(a.email)).length, 1);
});

test("the Me menu on the bar and in the header has an Account link, current on the account screens", async () => {
  const m = await newUser("acct-nav");
  const r = await m.get("/dashboard");
  const menus = meMenus(r.text);
  assert.equal(menus.length, 2);
  for (const menu of menus) {
    assert.match(menu, /<a href="\/account">Account<\/a>/);
    assert.ok(menu.indexOf('href="/account"') < menu.indexOf("/signout"));
  }
  for (const p of ["/account", "/account/name", "/account/blocked"]) {
    const t = await m.get(p);
    for (const menu of meMenus(t.text)) {
      assert.match(menu.split("</summary>")[0], /aria-current="page"/, p);
      assert.match(menu, /<a href="\/account" aria-current="page">Account<\/a>/, p);
    }
  }
  const notif = meMenus((await m.get("/account/notifications")).text)[0];
  assert.match(notif, /<a href="\/account">Account<\/a>/);
  assert.match(notif, /<a href="\/account\/notifications" aria-current="page">Notifications<\/a>/);
});

test("a suspended member cannot reach the account pages or unblock", async () => {
  const a = await newUser("acct-susp");
  const x = await newUser("acct-susp-x");
  addBlock(uid(a.email), uid(x.email));
  sql(`UPDATE users SET suspended_at = '2026-01-01T00:00:00.000Z' WHERE email = '${a.email}'`);
  assert.equal((await a.get("/account")).status, 303);
  assert.equal((await a.post(`/account/blocked/${uid(x.email)}/unblock`, {})).status, 401);
  assert.equal((await a.post("/account/name", { display_name: "Still Here" })).status, 401);
  assert.equal(blocksOf(uid(a.email)).length, 1);
});
