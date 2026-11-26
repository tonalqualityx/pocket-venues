// Migration 0007 copies the action and admin of reports resolved before it from admin_log (plan 6.19, resolved reports show what was done and by whom).
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers.mjs";

test("migration 0007 backfills resolved reports from the action log and leaves the rest alone", () => {
  const db = new DatabaseSync(":memory:");
  const dir = join(ROOT, "migrations");
  const files = readdirSync(dir).filter((x) => x.endsWith(".sql")).sort();
  for (const f of files.filter((x) => x < "0007")) db.exec(readFileSync(join(dir, f), "utf8"));
  const at = "2026-11-20T00:00:00.000Z";
  db.exec(`INSERT INTO users (id, email, display_name, is_admin, adult_confirmed_at, created_at) VALUES (1, 'a@t.test', 'Admin One', 1, '${at}', '${at}'), (2, 'r@t.test', 'Reporter', 0, '${at}', '${at}')`);
  const rep = (resolved) => Number(db.prepare(`INSERT INTO reports (reporter_user_id, target_type, target_id, reason, created_at, resolved_at) VALUES (2, 'artist', 7, 'spam', ?, ?)`).run(at, resolved).lastInsertRowid);
  const dismissed = rep(at);
  const hidden = rep(at);
  const unknown = rep(at);
  const open = rep(null);
  db.exec(`INSERT INTO admin_log (admin_user_id, action, target_type, target_id, note, created_at) VALUES
    (1, 'report_dismissed', 'report', ${dismissed}, 'From report ${dismissed}: Spam', '${at}'),
    (1, 'profile_hidden', 'artist', 7, 'From report ${hidden}: Spam', '${at}'),
    (1, 'profile_hidden', 'artist', 7, 'From report ${hidden}0: Spam', '${at}')`);
  for (const f of files.filter((x) => x >= "0007")) db.exec(readFileSync(join(dir, f), "utf8"));
  const row = (id) => db.prepare(`SELECT resolved_by, resolution, resolution_note FROM reports WHERE id = ?`).get(id);
  assert.deepEqual({ ...row(dismissed) }, { resolved_by: 1, resolution: "dismiss", resolution_note: `From report ${dismissed}: Spam` });
  assert.deepEqual({ ...row(hidden) }, { resolved_by: 1, resolution: "hide_profile", resolution_note: `From report ${hidden}: Spam` });
  assert.deepEqual({ ...row(unknown) }, { resolved_by: null, resolution: null, resolution_note: null }, "no matching log row: stays empty");
  assert.deepEqual({ ...row(open) }, { resolved_by: null, resolution: null, resolution_note: null }, "open reports are not touched");
});
