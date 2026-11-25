// Admin settings: /admin/settings switches signup between invite-only and open without a deploy.
// The setting lives in D1 and the dev server shares one database with every suite, so each test that flips it puts it back.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { BASE, Client, adminUser, demoUser, newUser, rnd, sql, stripTags } from "./helpers.mjs";
import { inviteOnly } from "../src/lib/invites.js";
import { settingValue, SETTING_DEFS } from "../src/lib/settings.js";

const setMode = (admin, value) => admin.post("/admin/settings", { key: "invite_only", value });
const csrfOf = (text) => (text.match(/name="_csrf" value="([^"]+)"/) || [])[1];

/** A stranger asks for a sign-in link with no invite. Returns the response and, when it worked, the verify response. */
async function strangerJoins() {
  const c = new Client();
  const email = `open-${rnd(8)}@example.test`;
  const r = await c.requestLink(email, { invite: null });
  let verify = null;
  if (r.link) verify = await c.post("/auth/verify", { token: new URL(r.link, BASE).searchParams.get("token") }, { csrf: false });
  return { c, email, r, verify };
}

after(async () => {
  // Leave the shared database invite-only, as the other suites expect.
  const admin = await adminUser();
  await setMode(admin, "true");
});

test("unit: the stored value wins, the env var is the default, and anything odd fails closed", () => {
  assert.equal(inviteOnly({ INVITE_ONLY: "false" }, {}), false, "no row: env default (open)");
  assert.equal(inviteOnly({ INVITE_ONLY: "true" }, {}), true, "no row: env default (closed)");
  assert.equal(inviteOnly({ INVITE_ONLY: "true" }, { invite_only: "false" }), false, "stored open beats env closed");
  assert.equal(inviteOnly({ INVITE_ONLY: "false" }, { invite_only: "true" }), true, "stored closed beats env open");
  for (const v of ["", "FALSE", "False", " false", "0", "no", "open", "null"]) {
    assert.equal(inviteOnly({ INVITE_ONLY: "false" }, { invite_only: v }), true, `stored ${JSON.stringify(v)} fails closed`);
  }
  assert.equal(inviteOnly({ INVITE_ONLY: "false" }, null), true, "unreadable settings fail closed");
  assert.equal(inviteOnly({ INVITE_ONLY: "false" }), false, "no settings argument: env alone");
  const def = SETTING_DEFS.find((d) => d.key === "invite_only");
  assert.equal(def.effective({ INVITE_ONLY: "false" }, null), "false");
  assert.equal(def.effective({}, null), "true");
  assert.equal(settingValue({ INVITE_ONLY: "true" }, { invite_only: "false" }, "invite_only"), "false");
});

test("the default comes from INVITE_ONLY when no row exists", async () => {
  const admin = await adminUser();
  sql(`DELETE FROM settings WHERE key = 'invite_only'`); // test data only, local database
  const r = await admin.get("/admin/settings");
  assert.equal(r.status, 200);
  assert.match(r.text, /name="value" value="true" checked/, "dev runs INVITE_ONLY=true, so invite-only is selected");
  assert.doesNotMatch(r.text, /name="value" value="false" checked/);
  assert.match(stripTags(r.text), /Never changed here|Last changed/);
  const page = await new Client().get("/signin");
  assert.match(stripTags(page.text), /invite-only for now/);
});

test("an admin switches to open signup, a stranger can make an account, then it switches back", async () => {
  const admin = await adminUser();
  try {
    const save = await setMode(admin, "false");
    assert.equal(save.status, 303);
    assert.equal(save.location, "/admin/settings?notice=saved");
    const page = await admin.get("/admin/settings");
    assert.match(page.text, /name="value" value="false" checked/);

    // The very next request sees it: open copy on the sign-in page, and a stranger with no invite gets a real link and an account.
    const signin = await new Client().get("/signin");
    assert.match(stripTags(signin.text), /Sign in or make an account/);
    assert.doesNotMatch(stripTags(signin.text), /invite-only for now/);
    const { r, verify, email } = await strangerJoins();
    assert.ok(r.link, "a stranger gets a sign-in link with no invite");
    assert.equal(verify.status, 303);
    assert.equal(verify.location, "/welcome");
    assert.equal(sql(`SELECT COUNT(*) AS n FROM users WHERE email = '${email}'`)[0].n, 1, "the account exists");

    // Back to invite-only: the next stranger gets nothing.
    const back = await setMode(admin, "true");
    assert.equal(back.status, 303);
    assert.match((await admin.get("/admin/settings")).text, /name="value" value="true" checked/);
    const closed = await strangerJoins();
    assert.equal(closed.r.link, null, "no link for a stranger once invite-only is back");
    assert.equal(sql(`SELECT COUNT(*) AS n FROM users WHERE email = '${closed.email}'`)[0].n, 0, "no account");
    assert.match(stripTags((await new Client().get("/signin")).text), /invite-only for now/);
  } finally {
    await setMode(admin, "true");
  }
});

test("a stored value that is not exactly false is invite-only", async () => {
  const admin = await adminUser();
  const id = sql(`SELECT id FROM users WHERE email = 'admin@pocketvenues.com'`)[0].id;
  try {
    for (const odd of ["FALSE", "open", ""]) {
      sql(`INSERT INTO settings (key, value, updated_at, updated_by) VALUES ('invite_only', '${odd}', '2026-01-01T00:00:00.000Z', ${id}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
      const { r } = await strangerJoins();
      assert.equal(r.link, null, `stored ${JSON.stringify(odd)} means invite-only`);
    }
  } finally {
    await setMode(admin, "true");
  }
});

test("each change records who and when, and the page shows it", async () => {
  const admin = await adminUser();
  const row = sql(`SELECT id, display_name, email FROM users WHERE email = 'admin@pocketvenues.com'`)[0];
  try {
    const before = new Date().toISOString().slice(0, 16);
    await setMode(admin, "false");
    const stored = sql(`SELECT value, updated_by, updated_at FROM settings WHERE key = 'invite_only'`)[0];
    assert.equal(stored.value, "false");
    assert.equal(stored.updated_by, row.id, "the admin's user id is stored");
    assert.ok(stored.updated_at.slice(0, 16) >= before, "and the time");
    const log = sql(`SELECT changed_by, value FROM settings_log WHERE key = 'invite_only' ORDER BY id DESC LIMIT 1`)[0];
    assert.deepEqual([log.changed_by, log.value], [row.id, "false"]);

    const text = stripTags((await admin.get("/admin/settings")).text);
    const who = row.display_name || row.email;
    assert.ok(text.includes(`Last changed ${stored.updated_at.slice(0, 16).replace("T", " ")} UTC by ${who}`), "latest change shown: " + text.slice(text.indexOf("Last changed"), text.indexOf("Last changed") + 120));

    await setMode(admin, "true");
    const text2 = stripTags((await admin.get("/admin/settings")).text);
    assert.match(text2, /Recent changes/);
    assert.ok(text2.includes(`Open signup, by ${who}`) && text2.includes(`Invite-only, by ${who}`), "short history lists both changes");
  } finally {
    await setMode(admin, "true");
  }
});

test("signed-in non-admins get 403 on GET and POST; signed-out visitors cannot use it", async () => {
  for (const user of [await demoUser(), await newUser("settings")]) {
    const g = await user.get("/admin/settings");
    assert.equal(g.status, 403);
    const p = await user.post("/admin/settings", { key: "invite_only", value: "false" });
    assert.equal(p.status, 403);
    assert.equal(sql(`SELECT COUNT(*) AS n FROM settings WHERE key = 'invite_only' AND value = 'false'`)[0].n, 0, "nothing changed");
  }
  const anon = new Client();
  const g = await anon.get("/admin/settings");
  assert.equal(g.status, 303);
  assert.match(g.location, /^\/signin/);
  assert.equal((await anon.post("/admin/settings", { key: "invite_only", value: "false" }, { csrf: false })).status, 401);
});

test("a POST with no CSRF token, a wrong one, or a wrong Origin is refused and changes nothing", async () => {
  const admin = await adminUser();
  const open = () => sql(`SELECT COUNT(*) AS n FROM settings WHERE key = 'invite_only' AND value = 'false'`)[0].n;
  await setMode(admin, "true");
  const none = await admin.post("/admin/settings", { key: "invite_only", value: "false" }, { csrf: false });
  assert.equal(none.status, 403);
  const wrong = await admin.post("/admin/settings", { key: "invite_only", value: "false", _csrf: "nope" });
  assert.equal(wrong.status, 403);
  const origin = await admin.post("/admin/settings", { key: "invite_only", value: "false" }, { origin: "https://evil.example" });
  assert.equal(origin.status, 403);
  const noOrigin = await admin.post("/admin/settings", { key: "invite_only", value: "false" }, { origin: null });
  assert.equal(noOrigin.status, 403);
  assert.equal(open(), 0, "invite-only is unchanged");
  const bad = await setMode(admin, "maybe");
  assert.equal(bad.status, 400, "a value the setting does not offer is refused");
  assert.equal(open(), 0);
});

test("every admin page links back to the admin home, and they still work", async () => {
  const admin = await adminUser();
  for (const path of ["/admin/reports", "/admin/invites", "/admin/photos", "/admin/settings", "/admin/members"]) {
    const r = await admin.get(path);
    assert.equal(r.status, 200, path);
    assert.match(r.text, /class="btn btn-ghost" href="\/admin"/, `${path} links back to the admin home`);
  }
  const page = (await admin.get("/admin/settings")).text;
  assert.ok(csrfOf(page), "the form carries a CSRF token");
  assert.doesNotMatch(stripTags(page), /[–—!]/, "no dashes or exclamation marks in the copy");
});
