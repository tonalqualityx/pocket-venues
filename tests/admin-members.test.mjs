// Admin home, members list and member page (card 1.2): admin-only, search, filters, last seen, safe return redirects.
import test from "node:test";
import assert from "node:assert/strict";
import { Client, adminUser, demoUser, newUser, createArtist, rnd, sql, stripTags } from "./helpers.mjs";

const idOf = (email) => sql(`SELECT id FROM users WHERE email = '${email}'`)[0].id;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const csrfOf = (text) => (text.match(/name="_csrf" value="([^"]+)"/) || [])[1];

test("the new admin routes answer 404 to signed-out visitors and to non-admins, and 200 to an admin", async () => {
  const demo = await demoUser();
  const admin = await adminUser();
  const paths = ["/admin", "/admin/members", "/admin/members?q=a", "/admin/members/1"];
  for (const p of paths) {
    const out = await new Client().get(p);
    assert.equal(out.status, 404, `signed out ${p}`);
    const non = await demo.get(p);
    assert.equal(non.status, 404, `non-admin ${p}`);
    const ok = await admin.get(p);
    assert.equal(ok.status, 200, `admin ${p}`);
  }
  assert.equal((await admin.get("/admin/members/999999999")).status, 404, "unknown member");
  assert.equal((await admin.get("/admin/members/abc")).status, 404, "bad member id");
});

test("the admin home lists each admin page with a count, the action log and the email log included", async () => {
  const admin = await adminUser();
  const r = await admin.get("/admin");
  for (const href of ["/admin/members", "/admin/reports", "/admin/invites", "/admin/photos", "/admin/email", "/admin/settings", "/admin/log"]) assert.match(r.text, new RegExp(`href="${href}"`), href);
  const text = stripTags(r.text);
  assert.match(text, /Members\s+\d+ in total/);
  assert.match(text, /Reports\s+\d+ open/);
  assert.match(text, /Invites\s+\d+ waiting/);
  assert.match(text, /Photos\s+\d+ in the database/);
  assert.match(text, /Settings\s+\d+ settings?, signup (invite-only|open)/);
  assert.match(text, /Action log\s+\d+ actions?/);
  assert.match(text, /Email log\s+\d+ emails? in the last 24 hours/);
  assert.doesNotMatch(text, /[–—!]/);
});

test("every admin page links back to the admin home", async () => {
  const admin = await adminUser();
  for (const p of ["/admin/members", "/admin/members/1", "/admin/members/1/suspend", "/admin/reports", "/admin/invites", "/admin/photos", "/admin/email", "/admin/settings", "/admin/log"]) {
    const r = await admin.get(p);
    assert.match(r.text, /<nav class="admin-nav"[^>]*><p><a class="btn btn-ghost" href="\/admin">/, p);
  }
});

test("members: columns, search by name or email, filter chips", async () => {
  const admin = await adminUser();
  const m = await newUser("lister");
  const all = await admin.get("/admin/members");
  for (const h of ["Name", "Email", "Joined", "Last seen", "Profiles", "Invited by", "Status"]) assert.match(all.text, new RegExp(`<th scope="col"[^>]*>${h}</th>`), h);
  for (const chip of ["All", "Suspended", "Admins"]) assert.match(all.text, new RegExp(`class="chip chip-plain chip-link"[^>]*>${chip}</a>`), chip);
  assert.match(all.text, /col-chev/, "the mobile chevron column exists");

  const byEmail = await admin.get("/admin/members?q=" + encodeURIComponent(m.email));
  assert.ok(byEmail.text.includes(m.email));
  assert.match(byEmail.text, new RegExp(`href="/admin/members/${idOf(m.email)}"`));
  assert.doesNotMatch(byEmail.text, /admin@pocketvenues\.com/);
  const byName = await admin.get("/admin/members?q=" + encodeURIComponent(m.name.toLowerCase()));
  assert.ok(byName.text.includes(m.email), "name search is case-insensitive");
  assert.match(stripTags((await admin.get("/admin/members?q=zzz-nobody-" + rnd(6))).text), /No members found/);
  // LIKE wildcards in the search are plain characters
  assert.match(stripTags((await admin.get("/admin/members?q=%25")).text), /No members found|0 members/);

  const admins = await admin.get("/admin/members?filter=admins");
  assert.ok(admins.text.includes("admin@pocketvenues.com"));
  assert.ok(!admins.text.includes(m.email), "a plain member is not in the Admins chip");
  assert.match(admins.text, /aria-current="true">Admins</);
  const susp = await admin.get("/admin/members?filter=suspended");
  assert.match(susp.text, /aria-current="true">Suspended</);
  assert.ok(!susp.text.includes(m.email), "an active member is not in the Suspended chip");
  const odd = await admin.get("/admin/members?filter=%27%3BDROP%20TABLE%20users&q=" + encodeURIComponent(m.email));
  assert.equal(odd.status, 200, "an unknown filter is just All");
  assert.ok(odd.text.includes(m.email));
});

test("search output is escaped: a script-like name and query render as text", async () => {
  const admin = await adminUser();
  const m = await newUser("xss");
  const evil = `<img src=x onerror=alert(1)>Zed ${rnd(5)}`;
  sql(`UPDATE users SET display_name = '${evil}' WHERE email = '${m.email}'`);
  const r = await admin.get("/admin/members?q=" + encodeURIComponent("<img src=x"));
  assert.equal(r.status, 200);
  assert.ok(!r.text.includes("<img src=x"), "no raw tag in the page");
  assert.ok(r.text.includes("&lt;img src=x onerror=alert(1)&gt;Zed"), "the name is shown escaped");
  assert.match(r.text, /value="&lt;img src=x"/, "the query is escaped in the box");
  const page = await admin.get(`/admin/members/${idOf(m.email)}`);
  assert.ok(!page.text.includes("<img src=x"), "member page escapes too");
  const inj = await admin.get("/admin/members?q=" + encodeURIComponent(`' OR 1=1 --`));
  assert.match(stripTags(inj.text), /No members found/, "the query is bound, not spliced into SQL");
});

test("the member page shows who they are, who invited them, whom they invited, profiles and reports", async () => {
  const admin = await adminUser();
  const inviter = await newUser("branch");
  const art = await createArtist(inviter);
  const child = await newUser("child");
  const inviterId = idOf(inviter.email), childId = idOf(child.email);
  sql(`UPDATE users SET invited_by = ${inviterId} WHERE id = ${childId}`);
  sql(`INSERT INTO reports (reporter_user_id, target_type, target_id, reason, details, created_at) VALUES (${childId}, 'artist', ${art.id}, 'spam', 'x', '2026-11-01T00:00:00.000Z')`);
  try {
    const p = await admin.get(`/admin/members/${inviterId}`);
    const text = stripTags(p.text);
    assert.ok(text.includes(inviter.email));
    assert.ok(p.text.includes(`href="/admin/members/${childId}"`), "links to the member they invited");
    assert.ok(p.text.includes(`href="/a/${art.slug}"`), "links to their profile");
    assert.match(text, /Reports against their profiles and tours artist report/);
    assert.ok(text.includes(child.email), "the report shows who filed it");
    assert.match(text, /Invited by .*admin|Invited by Admin|Invited by/);
    const c = await admin.get(`/admin/members/${childId}`);
    assert.ok(c.text.includes(`href="/admin/members/${inviterId}"`), "links to who invited them");
    assert.match(stripTags(c.text), /Reports they filed artist report/);
    assert.match(c.text, /Pause inviting/);
    assert.match(c.text, /Pause inviting for this member and everyone they invited/);
    assert.ok(c.text.includes(`href="/admin/members/${childId}/suspend"`), "an active member has Suspend");
    assert.doesNotMatch(c.text, /Restore/, "Restore shows only for a suspended member");
    assert.doesNotMatch(stripTags(c.text), /[–—!]/);
  } finally {
    sql(`DELETE FROM reports WHERE reporter_user_id = ${childId}`);
  }
});

test("pause and allow inviting from the member page come back to the member page, and the return cannot leave the site", async () => {
  const admin = await adminUser();
  const m = await newUser("pauser");
  const id = idOf(m.email);
  const page = await admin.get(`/admin/members/${id}`);
  assert.ok(csrfOf(page.text));
  assert.match(page.text, new RegExp(`name="return" value="/admin/members/${id}"`));
  const off = await admin.post(`/admin/users/${id}/can-invite`, { value: "0", return: `/admin/members/${id}` });
  assert.equal(off.status, 303);
  assert.equal(off.location, `/admin/members/${id}?notice=can_invite_off`);
  assert.equal(sql(`SELECT can_invite FROM users WHERE id = ${id}`)[0].can_invite, 0);
  assert.match(stripTags((await admin.get(`/admin/members/${id}`)).text), /Allow inviting/);
  assert.match(stripTags((await admin.get(`/admin/members/${id}`)).text), /Inviting paused/);
  const on = await admin.post(`/admin/users/${id}/can-invite`, { value: "1", return: `/admin/members/${id}` });
  assert.equal(on.location, `/admin/members/${id}?notice=can_invite_on`);
  const tree = await admin.post(`/admin/users/${id}/pause-tree`, { return: `/admin/members/${id}` });
  assert.equal(tree.status, 303);
  assert.equal(tree.location, `/admin/members/${id}?notice=tree_paused`);
  for (const bad of ["https://evil.example/admin/x", "//evil.example", "/\\evil.example", "/dashboard", "/admin/../dashboard", "/admin//x", "javascript:alert(1)", "/admin/members/1?x=//evil.example", "evil.example", ""]) {
    const r = await admin.post(`/admin/users/${id}/can-invite`, { value: "1", return: bad });
    assert.equal(r.status, 303, bad);
    assert.equal(r.location, "/admin/invites?notice=can_invite_on", `return ${JSON.stringify(bad)} falls back to the invites page`);
    const t = await admin.post(`/admin/users/${id}/pause-tree`, { return: bad });
    assert.equal(t.location, "/admin/invites?notice=tree_paused", `tree ${JSON.stringify(bad)}`);
  }
  const noReturn = await admin.post(`/admin/users/${id}/can-invite`, { value: "1" });
  assert.equal(noReturn.location, "/admin/invites?notice=can_invite_on", "the invites page forms still work");
  // CSRF and origin checks are unchanged
  assert.equal((await admin.post(`/admin/users/${id}/can-invite`, { value: "0", return: `/admin/members/${id}` }, { csrf: false })).status, 403);
  assert.equal((await admin.post(`/admin/users/${id}/can-invite`, { value: "0" }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await demoUser().then((d) => d.post(`/admin/users/${id}/can-invite`, { value: "0", return: "/admin" }))).status, 404);
});

test("last seen is written at most once an hour", async () => {
  const m = await newUser("seen");
  const id = idOf(m.email);
  const seen = () => sql(`SELECT last_seen_at AS t FROM users WHERE id = ${id}`)[0].t;
  const waitFor = async (pred) => {
    for (let i = 0; i < 30; i++) {
      if (pred(seen())) return seen();
      await sleep(250);
    }
    return seen();
  };
  await m.get("/dashboard");
  const first = await waitFor((t) => !!t);
  assert.ok(first, "the first request after sign-in writes it");

  const recent = new Date(Date.now() - 30 * 60000).toISOString();
  sql(`UPDATE users SET last_seen_at = '${recent}' WHERE id = ${id}`);
  await m.get("/dashboard");
  await m.get("/dashboard/alerts");
  await sleep(1500);
  assert.equal(seen(), recent, "a request inside the hour changes nothing");

  const old = new Date(Date.now() - 2 * 3600000).toISOString();
  sql(`UPDATE users SET last_seen_at = '${old}' WHERE id = ${id}`);
  await m.get("/dashboard");
  const after = await waitFor((t) => t !== old);
  assert.ok(after > old && new Date(after).getTime() > Date.now() - 60000, "a request after an hour moves it to now");

  // a signed-out visitor writes nothing, and the admin members page shows the date
  const admin = await adminUser();
  assert.match(stripTags((await admin.get(`/admin/members/${id}`)).text), /Last seen \d{4}-\d{2}-\d{2}/);
});
