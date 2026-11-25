import { nowIso } from "./dates.js";

/**
 * Settings an admin can change without a deploy. Each definition drives the /admin/settings page, so a new setting is one more entry here.
 * `value(env, stored)` turns the stored string (or null when no row exists) into what the app uses; it must fail closed on anything odd.
 */
export const SETTING_DEFS = [
  {
    key: "invite_only",
    label: "Signup",
    help: "Invite-only means a new account needs an invite from a member. Open means anyone can make an account with their email address. Existing members sign in the same way either way.",
    options: [
      { value: "true", label: "Invite-only", note: "Only people with an invite can make an account." },
      { value: "false", label: "Open signup", note: "Anyone can make an account." },
    ],
    // No stored row: the INVITE_ONLY Worker variable decides. Either way, only exactly "false" opens signup.
    effective: (env, stored) => (String(stored ?? env.INVITE_ONLY) === "false" ? "false" : "true"),
  },
];

const defOf = (key) => SETTING_DEFS.find((d) => d.key === key) || null;

/**
 * Every stored setting as {key: value}, in one read. Returns null when the read fails, which callers treat as "fail closed".
 */
export async function loadSettings(env) {
  try {
    const rows = await env.DB.prepare(`SELECT key, value FROM settings`).all();
    const out = {};
    for (const r of rows.results || []) out[r.key] = r.value;
    return out;
  } catch (e) {
    console.error("settings read failed:", e?.message || e);
    return null;
  }
}

/** The effective value of one setting for a request: the stored row, else the default. */
export function settingValue(env, settings, key) {
  const def = defOf(key);
  if (!def) return null;
  return def.effective(env, settings ? settings[key] : null);
}

/** Change one setting and record who and when, in one batch. Returns false for an unknown key or a value the setting does not offer. */
export async function saveSetting(env, key, value, userId) {
  const def = defOf(key);
  if (!def || !def.options.some((o) => o.value === value)) return false;
  const now = nowIso();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
    ).bind(key, value, now, userId),
    env.DB.prepare(`INSERT INTO settings_log (key, value, changed_at, changed_by) VALUES (?1, ?2, ?3, ?4)`).bind(key, value, now, userId),
  ]);
  return true;
}

/** The latest changes to a setting, newest first, with who made each. */
export async function settingHistory(env, key, limit = 10) {
  const r = await env.DB.prepare(
    `SELECT l.value, l.changed_at, u.display_name, u.email
     FROM settings_log l LEFT JOIN users u ON u.id = l.changed_by WHERE l.key = ? ORDER BY l.id DESC LIMIT ?`
  ).bind(key, limit).all();
  return r.results || [];
}
