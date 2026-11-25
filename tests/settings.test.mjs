// Admin settings: /admin/settings switches signup between invite-only and open without a deploy.
// The setting lives in D1 and the dev server shares one database with every suite, so each test that flips it puts it back.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { BASE, Client, adminUser, demoUser, newUser, createArtist, rnd, sql, stripTags, TS_TOKEN } from "./helpers.mjs";
import { inviteOnly } from "../src/lib/invites.js";
import { settingValue, SETTING_DEFS } from "../src/lib/settings.js";

// Opening signup needs the confirm field the confirm page carries; going back to invite-only does not.
const setMode = (admin, value) => admin.post("/admin/settings", { key: "invite_only", value, ...(value === "false" ? { confirm: "1" } : {}) });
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
  assert.match(r.text, /data-signup-mode>Invite-only</, "dev runs INVITE_ONLY=true, so the pill says Invite-only");
  assert.doesNotMatch(r.text, /data-signup-mode>Open signup</);
  assert.match(stripTags(r.text), /Never changed here|Change history/);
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
    assert.match(page.text, /data-signup-mode>Open signup</);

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
    assert.match((await admin.get("/admin/settings")).text, /data-signup-mode>Invite-only</);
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
    assert.ok(text.includes(`${stored.updated_at.slice(0, 16).replace("T", " ")} UTC: Open signup, by ${who}`), "latest change shown: " + text.slice(text.indexOf("Change history"), text.indexOf("Change history") + 160));

    await setMode(admin, "true");
    const text2 = stripTags((await admin.get("/admin/settings")).text);
    assert.match(text2, /Change history/);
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

// ---- card: signup section, confirm to open, and three more settings ----
test("the settings page opens with Signup and a pill, then one titled row per setting", async () => {
  const admin = await adminUser();
  await setMode(admin, "true");
  const r = await admin.get("/admin/settings");
  const t = stripTags(r.text);
  assert.ok(t.indexOf("Signup") < t.indexOf("Invites per member"), "Signup is the first section");
  assert.match(r.text, /<span class="badge badge-live" data-signup-mode>Invite-only<\/span>/);
  assert.match(t, /Let anyone make an account/, "opening sits behind a disclosure");
  assert.match(r.text, /<details class="disclosure"><summary>Let anyone make an account<\/summary>/);
  const signup = r.text.slice(r.text.indexOf('data-setting="invite_only"'), r.text.indexOf('data-setting="invites_per_member"'));
  assert.doesNotMatch(signup, /name="value" value="false"/, "no open-signup control inside the signup section");
  for (const [key, title] of [["invites_per_member", "Invites per member"], ["default_place", "Default place"], ["use_visitor_location", "Start searches near the visitor"]]) {
    assert.match(r.text, new RegExp(`data-setting="${key}"`), key);
    assert.match(t, new RegExp(title), title);
  }
  assert.match(r.text, /type="number"/, "number control");
  assert.match(r.text, /data-place-input/, "the place control reuses the autocomplete");
  assert.doesNotMatch(t, /[–—!]/, "no dashes or exclamation marks");
});

test("opening signup passes the confirm page: no confirm field means nothing is saved", async () => {
  const admin = await adminUser();
  const open = () => sql(`SELECT COUNT(*) AS n FROM settings WHERE key = 'invite_only' AND value = 'false'`)[0].n;
  try {
    await setMode(admin, "true");
    const direct = await admin.post("/admin/settings", { key: "invite_only", value: "false" });
    assert.equal(direct.status, 200, "shows the confirm page, not a redirect");
    const t = stripTags(direct.text);
    assert.match(t, /Anyone with an email address can make an account/);
    assert.match(t, /Invites that already exist keep working/);
    assert.match(t, /switch back to invite-only at any time/);
    assert.match(direct.text, /name="confirm" value="1"/);
    assert.equal(open(), 0, "not saved");
    for (const confirm of ["0", "", "yes"]) {
      const r = await admin.post("/admin/settings", { key: "invite_only", value: "false", confirm });
      assert.equal(r.status, 200, `confirm=${JSON.stringify(confirm)} is not a confirm`);
    }
    assert.equal(open(), 0);
    assert.equal((await new Client().requestLink(`open-${rnd(8)}@example.test`, { invite: null })).link, null, "still invite-only for strangers");

    // The disclosure leads to the same confirm page.
    const get = await admin.get("/admin/settings/open-signup");
    assert.equal(get.status, 200);
    assert.match(stripTags(get.text), /Let anyone make an account\?/);
    assert.equal(open(), 0, "a GET never saves");

    const ok = await admin.post("/admin/settings", { key: "invite_only", value: "false", confirm: "1" });
    assert.equal(ok.status, 303);
    assert.equal(open(), 1);
    // Open now: the page offers the way back, with no confirm; the confirm page sends you back to settings.
    const page = (await admin.get("/admin/settings")).text;
    assert.match(page, /data-signup-mode>Open signup</);
    assert.match(stripTags(page), /Switch back to invite-only/);
    assert.equal((await admin.get("/admin/settings/open-signup")).location, "/admin/settings");
    const back = await admin.post("/admin/settings", { key: "invite_only", value: "true" });
    assert.equal(back.status, 303, "going back needs no confirm");
    assert.match((await admin.get("/admin/settings")).text, /data-signup-mode>Invite-only</);
  } finally {
    await setMode(admin, "true");
  }
});

test("non-admins cannot reach the confirm page or save any new setting", async () => {
  const user = await newUser("settings2");
  assert.equal((await user.get("/admin/settings/open-signup")).status, 403);
  for (const f of [{ key: "invite_only", value: "false", confirm: "1" }, { key: "invites_per_member", value: "7" }, { key: "default_place", value: "Montpelier, VT" }, { key: "use_visitor_location", value: "true" }]) {
    assert.equal((await user.post("/admin/settings", f)).status, 403, f.key);
  }
  assert.equal(sql(`SELECT COUNT(*) AS n FROM settings WHERE key IN ('invites_per_member','default_place','use_visitor_location') AND value IN ('7','Montpelier, VT','true')`)[0].n, 0);
  assert.equal((await new Client().get("/admin/settings/open-signup")).status, 303, "signed out goes to sign in");
});

test("invalid values for the new settings show an error and save nothing", async () => {
  const admin = await adminUser();
  const rows = () => sql(`SELECT COUNT(*) AS n FROM settings_log WHERE key IN ('invites_per_member','default_place')`)[0].n;
  const before = rows();
  for (const v of ["21", "-1", "abc", "", "2.5", "1e1", " ", "007"]) {
    const r = await admin.post("/admin/settings", { key: "invites_per_member", value: v });
    assert.equal(r.status, 422, `invites_per_member ${JSON.stringify(v)}`);
    assert.match(stripTags(r.text), /Invites per member must be a whole number from 0 to 20/);
  }
  for (const v of ["Nowhereville, ZZ", "", "x".repeat(500), "Burlington, ZZ", "<script>alert(1)</script>"]) {
    const r = await admin.post("/admin/settings", { key: "default_place", value: v });
    assert.equal(r.status, 422, `default_place ${JSON.stringify(v).slice(0, 30)}`);
    assert.match(stripTags(r.text), /We do not know that place/);
    assert.doesNotMatch(r.text, /<script>alert/, "typed value is escaped");
  }
  for (const v of ["maybe", "", "1", "TRUE"]) assert.equal((await admin.post("/admin/settings", { key: "use_visitor_location", value: v })).status, 400, `use_visitor_location ${JSON.stringify(v)}`);
  assert.equal((await admin.post("/admin/settings", { key: "nope", value: "1" })).status, 400, "unknown key");
  assert.equal(rows(), before, "no history rows were written");
  assert.equal(sql(`SELECT COUNT(*) AS n FROM settings WHERE key = 'use_visitor_location' AND value NOT IN ('true','false')`)[0].n, 0);
});

test("valid saves of the new settings store the value, canonicalize the place and record who and when", async () => {
  const admin = await adminUser();
  const me = sql(`SELECT id, display_name, email FROM users WHERE email = 'admin@pocketvenues.com'`)[0];
  const who = me.display_name || me.email;
  try {
    // Values equal to the dev defaults, so suites running beside this one see no difference.
    assert.equal((await admin.post("/admin/settings", { key: "invites_per_member", value: "5" })).status, 303);
    assert.equal((await admin.post("/admin/settings", { key: "default_place", value: "  burlington, vt " })).status, 303);
    assert.equal((await admin.post("/admin/settings", { key: "use_visitor_location", value: "false" })).status, 303);
    // Few sql() calls on purpose: each starts a wrangler process (about a second), and a long idle gap lets the dev server close the kept-alive socket.
    const rows = sql(`SELECT key, value, updated_by FROM settings WHERE key IN ('invites_per_member','default_place','use_visitor_location')`);
    const logs = sql(`SELECT key, value, changed_by FROM settings_log WHERE key IN ('invites_per_member','default_place','use_visitor_location') ORDER BY id DESC`);
    for (const [key, value] of [["invites_per_member", "5"], ["default_place", "Burlington, VT"], ["use_visitor_location", "false"]]) {
      const row = rows.find((x) => x.key === key);
      assert.deepEqual([row.value, row.updated_by], [value, me.id], key + (key === "default_place" ? " (stored as the place's own label)" : ""));
      const log = logs.find((x) => x.key === key);
      assert.deepEqual([log.value, log.changed_by], [value, me.id], key + " history row");
    }
    const html = (await admin.get("/admin/settings")).text;
    const t = stripTags(html);
    for (const shown of ["5", "Burlington, VT", "Off"]) assert.ok(t.includes(`UTC: ${shown}, by ${who}`), `history under the setting shows ${shown}`);
    assert.ok((html.match(/data-setting-history/g) || []).length >= 3, "each setting has its own history list");
    assert.match(html, /value="Burlington, VT"/);
  } finally {
    sql(`DELETE FROM settings WHERE key IN ('invites_per_member','default_place','use_visitor_location')`); // test data only, local database
  }
});

// ---- the settings take effect where the Worker variables were read (isolated in-memory databases, so no suite beside this one is affected) ----
const seedPlaces = (DB) => {
  const ins = DB.raw.prepare(`INSERT INTO places (name, state, lat, lng, name_lc) VALUES (?,?,?,?,?)`);
  ins.run("Burlington", "VT", 44.4759, -73.2121, "burlington");
  ins.run("Montpelier", "VT", 44.2601, -72.5754, "montpelier");
  ins.run("Austin", "TX", 30.2672, -97.7431, "austin");
};

test("unit: invites_per_member falls back to the variable on a missing, bad or unreadable value", async () => {
  const { inviteAllowance } = await import("../src/lib/invites.js");
  const env = { INVITES_PER_MEMBER: "5" };
  assert.equal(inviteAllowance(env, {}), 5, "no row");
  assert.equal(inviteAllowance(env, undefined), 5, "no settings at all");
  assert.equal(inviteAllowance(env, null), 5, "failed read");
  assert.equal(inviteAllowance(env, { invites_per_member: "8" }), 8);
  assert.equal(inviteAllowance(env, { invites_per_member: "0" }), 0, "0 is a real value, not a bad one");
  assert.equal(inviteAllowance(env, { invites_per_member: "20" }), 20);
  for (const bad of ["21", "-1", "abc", "", "2.5", "99999"]) assert.equal(inviteAllowance(env, { invites_per_member: bad }), 5, `bad ${JSON.stringify(bad)}`);
  assert.equal(inviteAllowance({ INVITES_PER_MEMBER: "3" }, { invites_per_member: "x" }), 3, "falls back to whatever the variable says");
  assert.equal(inviteAllowance({}, {}), 5, "variable missing: the built-in 5");
  assert.equal(inviteAllowance({ INVITES_PER_MEMBER: "junk" }, null), 5);
});

test("unit: default_place and use_visitor_location fall back to their variables", () => {
  const env = { DEFAULT_PLACE: "Montpelier, VT", USE_CF_GEO: "true" };
  assert.equal(settingValue(env, {}, "default_place"), "Montpelier, VT", "no row: the variable");
  assert.equal(settingValue(env, null, "default_place"), "Montpelier, VT", "failed read");
  assert.equal(settingValue({}, {}, "default_place"), "Burlington, VT", "no variable either");
  assert.equal(settingValue(env, { default_place: "Austin, TX" }, "default_place"), "Austin, TX");
  assert.equal(settingValue(env, { default_place: "  " }, "default_place"), "Montpelier, VT", "a blank stored value is bad");
  assert.equal(settingValue(env, {}, "use_visitor_location"), "true", "no row follows USE_CF_GEO");
  assert.equal(settingValue({ USE_CF_GEO: "false" }, {}, "use_visitor_location"), "false");
  assert.equal(settingValue({}, {}, "use_visitor_location"), "false", "no variable: off");
  assert.equal(settingValue(env, null, "use_visitor_location"), "true", "a failed read falls back to the variable");
  assert.equal(settingValue(env, { use_visitor_location: "false" }, "use_visitor_location"), "false", "stored off beats the variable");
  assert.equal(settingValue({ USE_CF_GEO: "false" }, { use_visitor_location: "true" }, "use_visitor_location"), "true");
  for (const bad of ["", "TRUE", "1", "yes", "on"]) {
    assert.equal(settingValue(env, { use_visitor_location: bad }, "use_visitor_location"), "true", `bad ${JSON.stringify(bad)} falls back to USE_CF_GEO on`);
    assert.equal(settingValue({ USE_CF_GEO: "false" }, { use_visitor_location: bad }, "use_visitor_location"), "false", `bad ${JSON.stringify(bad)} falls back to USE_CF_GEO off`);
    assert.equal(settingValue({}, { use_visitor_location: bad }, "use_visitor_location"), "false", `bad ${JSON.stringify(bad)} with no variable is off`);
  }
});

test("unit: saveSetting validates by kind, stores and logs once, and refuses the rest", async () => {
  const { memoryD1, addUser } = await import("./d1shim.mjs");
  const { saveSetting, settingHistory } = await import("../src/lib/settings.js");
  const DB = memoryD1();
  seedPlaces(DB);
  const admin = addUser(DB, { is_admin: 1, display_name: "Ada" });
  const env = { DB };
  const count = () => DB.raw.prepare(`SELECT COUNT(*) AS n FROM settings_log`).get().n;
  for (const [key, value] of [["invites_per_member", "21"], ["invites_per_member", "-1"], ["invites_per_member", "x"], ["default_place", "Mars, TX"], ["default_place", ""], ["use_visitor_location", "maybe"], ["invite_only", "maybe"], ["nope", "1"]]) {
    const r = await saveSetting(env, key, value, admin);
    assert.equal(r.ok, false, `${key}=${value}`);
    assert.ok(r.error);
  }
  assert.equal(count(), 0, "nothing saved, nothing logged");
  assert.deepEqual(await saveSetting(env, "invites_per_member", "0", admin), { ok: true, value: "0" });
  assert.deepEqual(await saveSetting(env, "invites_per_member", "20", admin), { ok: true, value: "20" });
  assert.deepEqual(await saveSetting(env, "default_place", "montpelier, vt", admin), { ok: true, value: "Montpelier, VT" });
  assert.deepEqual(await saveSetting(env, "use_visitor_location", "true", admin), { ok: true, value: "true" });
  assert.equal(count(), 4);
  const h = await settingHistory(env, "invites_per_member");
  assert.deepEqual(h.map((x) => [x.value, x.display_name]), [["20", "Ada"], ["0", "Ada"]], "newest first, with who");
  assert.ok(h[0].changed_at);
  assert.equal(DB.raw.prepare(`SELECT value FROM settings WHERE key = 'invites_per_member'`).get().value, "20");
});

test("unit: invites_per_member 0 stops members from inviting; admins still can", async () => {
  const { memoryD1, addUser } = await import("./d1shim.mjs");
  const { createInvite, invitesLeft } = await import("../src/lib/invites.js");
  const DB = memoryD1();
  const member = { id: addUser(DB), is_admin: 0 };
  const admin = { id: addUser(DB, { is_admin: 1 }), is_admin: 1 };
  const env = { DB, INVITES_PER_MEMBER: "5" };
  const zero = { invites_per_member: "0" };
  assert.equal(await invitesLeft(env, member, zero), 0);
  assert.equal(await createInvite(env, member, { email: "a@t.test", settings: zero }), null, "a member cannot create an invite");
  assert.equal(await invitesLeft(env, admin, zero), null, "admins have no limit");
  const made = await createInvite(env, admin, { email: "b@t.test", settings: zero });
  assert.ok(made && made.code && made.expires_at, "an admin still can");
  assert.equal(await invitesLeft(env, member, { invites_per_member: "2" }), 2);
  assert.ok(await createInvite(env, member, { email: "c@t.test", settings: { invites_per_member: "2" } }));
  assert.equal(await invitesLeft(env, member, { invites_per_member: "2" }), 1);
  assert.equal(await invitesLeft(env, member, {}), 4, "no row: the variable (5) minus the one used");
  assert.equal(await invitesLeft(env, member, null), 4, "a failed settings read falls back to the variable");
});

test("unit: default_place and use_visitor_location take effect where the place is chosen", async () => {
  const { memoryD1 } = await import("./d1shim.mjs");
  const { defaultPlace } = await import("../src/lib/geo.js");
  const DB = memoryD1();
  seedPlaces(DB);
  const env = { DB, DEFAULT_PLACE: "Burlington, VT", USE_CF_GEO: "false" };
  const texan = { cf: { country: "US", latitude: "30.3", longitude: "-97.7" } };
  const name = async (e, req, settings) => (await defaultPlace(e, req, settings)).name;
  assert.equal(await name(env, texan, {}), "Burlington", "no rows: the variables (visitor location off)");
  assert.equal(await name(env, texan, null), "Burlington", "failed read: the variables");
  assert.equal(await name(env, texan, { default_place: "Montpelier, VT" }), "Montpelier", "stored default place wins over DEFAULT_PLACE");
  assert.equal(await name(env, texan, { default_place: "Nowhere, ZZ" }), "Burlington", "a stored place that no longer resolves falls back to the variable");
  assert.equal(await name({ ...env, DEFAULT_PLACE: "Nowhere, ZZ" }, texan, { default_place: "Nowhere, ZZ" }), "Burlington", "and then to the first place in the table");
  assert.equal(await name(env, texan, { use_visitor_location: "true" }), "Austin", "stored on: the visitor's place");
  assert.equal(await name({ ...env, USE_CF_GEO: "true" }, texan, {}), "Austin", "no row follows USE_CF_GEO");
  assert.equal(await name({ ...env, USE_CF_GEO: "true" }, texan, { use_visitor_location: "false" }), "Burlington", "stored off beats USE_CF_GEO");
  assert.equal(await name({ ...env, USE_CF_GEO: "true" }, texan, { use_visitor_location: "bogus" }), "Austin", "a bad stored value falls back to USE_CF_GEO on");
  assert.equal(await name(env, texan, { use_visitor_location: "bogus" }), "Burlington", "a bad stored value falls back to USE_CF_GEO off");
  assert.equal(await name(env, { cf: { country: "FR", latitude: "48.8", longitude: "2.3" } }, { use_visitor_location: "true" }), "Burlington", "only US visitors");
  assert.equal(await name(env, {}, { use_visitor_location: "true" }), "Burlington", "no cf data");
  assert.equal(await name(env, undefined, { use_visitor_location: "true" }), "Burlington", "no request");
});

test("/invites says when the new link expires, from the invite's own expiry", async () => {
  const m = await newUser("expiry");
  await createArtist(m);
  const r = await m.post("/invites", { email: `to-${rnd(8)}@example.test`, note: "", "cf-turnstile-response": TS_TOKEN });
  assert.equal(r.status, 200);
  const code = new URL(r.text.match(/name="invite_link" readonly value="([^"]+)"/)[1].replace(/&amp;/g, "&")).searchParams.get("code");
  const row = sql(`SELECT expires_at FROM invites WHERE code_hash = '${createHash("sha256").update(code).digest("hex")}'`)[0];
  const d = new Date(row.expires_at);
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const want = `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
  const t = stripTags(r.text);
  assert.ok(t.includes(`This link works once and expires on ${want}`), `expiry line with ${want}: ` + t.slice(t.indexOf("This link"), t.indexOf("This link") + 80));
  assert.match(r.text, /data-copy-invite hidden>Copy link<\/button> <span class="muted small" data-invite-expiry>/, "beside the copy button");
  assert.doesNotMatch(t, /[–—!]/);
});
