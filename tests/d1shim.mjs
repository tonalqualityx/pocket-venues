// A real SQLite behind the D1 interface the Worker uses (prepare/bind/first/run/all/batch), for testing SQL in-process.
// Uses node:sqlite with the real migrations, so what runs here is the actual schema. Zero dependencies.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { ROOT } from "./helpers.mjs";

export function memoryD1() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const dir = join(ROOT, "migrations");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) db.exec(readFileSync(join(dir, f), "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => {
      const r = db.prepare(sql).run(...args);
      return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    },
  });
  return {
    raw: db,
    prepare: (sql) => stmt(sql),
    /** All statements in one transaction: if one throws, none of them stick. */
    async batch(stmts) {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

let n = 0;
/** Insert a user and return its id. */
export function addUser(db, over = {}) {
  const u = { email: `u${++n}@t.test`, display_name: `User ${n}`, is_admin: 0, is_demo: 0, can_invite: 1, invited_by: null, ...over };
  const r = db.raw
    .prepare(`INSERT INTO users (email, display_name, is_admin, is_demo, can_invite, invited_by, adult_confirmed_at, created_at) VALUES (?,?,?,?,?,?,?,?)`)
    .run(u.email, u.display_name, u.is_admin, u.is_demo, u.can_invite, u.invited_by, "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
  return Number(r.lastInsertRowid);
}

/** Insert an invite (live for decades unless told otherwise). Returns {id, code}; the table keeps only the code's sha256. */
export function addInvite(db, inviter, over = {}) {
  const i = { code: `code-${++n}-${"x".repeat(20)}`, expires: "2099-01-01T00:00:00.000Z", ...over };
  const hash = createHash("sha256").update(i.code).digest("hex");
  const r = db.raw
    .prepare(`INSERT INTO invites (code_hash, inviter_user_id, created_at, expires_at) VALUES (?,?,?,?)`)
    .run(hash, inviter, "2026-01-01T00:00:00.000Z", i.expires);
  return { id: Number(r.lastInsertRowid), code: i.code };
}
