// Final design review (plan section 10, card 3.3): the fixes it made that a test can hold.
import test from "node:test";
import assert from "node:assert/strict";
import { memoryD1, addUser } from "./d1shim.mjs";
import { loadSettings } from "../src/lib/settings.js";
import { adminInvites } from "../src/routes/admin.js";

/** Run a route handler in this process against an in-memory database (real SQLite, the real migrations). */
async function render(handler, DB, { path, user = null, env = {} }) {
  const url = new URL("http://pv.test" + path);
  const e = { DB, DEMO_MODE: "false", SITE_URL: "http://pv.test", ...env };
  const ctx = { request: new Request(url), env: e, url, method: "GET", params: {}, user, session: user ? { csrf: "t" } : null, settings: await loadSettings(e) };
  const res = await handler(ctx);
  return { status: res.status, text: await res.text() };
}

const rowFor = (text, name) => {
  const row = (text.match(/<tr>[\s\S]*?<\/tr>/g) || []).find((r) => r.includes(`<th scope="row">${name}`));
  assert.ok(row, `a row for ${name}`);
  return row;
};

test("/admin/invites: a suspended member's row offers no Allow inviting, an active member's row keeps its toggle", async () => {
  const DB = memoryD1();
  const adminId = addUser(DB, { is_admin: 1, email: "admin@t.test", display_name: "Admin" });
  const user = { id: adminId, email: "admin@t.test", display_name: "Admin", is_admin: 1 };
  const suspended = addUser(DB, { display_name: "Suspended Sam", can_invite: 0 });
  DB.raw.prepare(`UPDATE users SET suspended_at = '2026-11-01T00:00:00.000Z', suspended_reason = 'test', suspended_by = ? WHERE id = ?`).run(adminId, suspended);
  addUser(DB, { display_name: "Paused Pat", can_invite: 0 });
  addUser(DB, { display_name: "Active Ana", can_invite: 1 });

  const r = await render(adminInvites, DB, { path: "/admin/invites", user, env: { INVITE_ONLY: "true" } });
  assert.equal(r.status, 200);

  const sam = rowFor(r.text, "Suspended Sam");
  assert.doesNotMatch(sam, /Allow inviting/, "no Allow inviting for a suspended member");
  assert.doesNotMatch(sam, new RegExp(`/admin/users/${suspended}/can-invite`), "no can-invite form for a suspended member");
  assert.match(sam, /Paused while suspended/);

  assert.match(rowFor(r.text, "Paused Pat"), /Allow inviting/, "a paused member who is not suspended can still be allowed");
  assert.match(rowFor(r.text, "Active Ana"), /Pause inviting/, "an active member can still be paused");
});
