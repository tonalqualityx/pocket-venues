import { nowIso } from "./dates.js";
import { resolvePlace, placeLabel } from "./geo.js";

/** Invites per member: a whole number 0 to 20 as typed or stored, else null. */
export const parseAllowance = (v) => {
  const s = String(v ?? "").trim();
  if (!/^(0|[1-9]\d?)$/.test(s)) return null;
  const n = parseInt(s, 10);
  return n <= 20 ? n : null;
};

/** The INVITES_PER_MEMBER Worker variable: the default (and the fallback) for invites_per_member. */
const allowanceVar = (env) => {
  const n = parseInt(env.INVITES_PER_MEMBER, 10);
  return Number.isInteger(n) && n >= 0 && n < 1000 ? n : 5;
};

const DEFAULT_PLACE_FALLBACK = "Burlington, VT";
const onOff = [
  { value: "true", label: "On", note: "" },
  { value: "false", label: "Off", note: "" },
];

/**
 * Settings an admin can change without a deploy. Each definition drives the /admin/settings page, so a new setting is one more entry here.
 * `type` picks the control: "options" (the signup pill and its confirm flow), "toggle" (On or Off), "number" or "place".
 * `effective(env, stored)` turns the stored string (or null/undefined when no row exists) into what the app uses; a missing or bad
 * stored value falls back to the Worker variable (invite_only fails closed to invite-only instead).
 * `validate(env, raw)` checks what an admin typed and returns {value} to store or {error} to show; it never throws on bad input.
 */
export const SETTING_DEFS = [
  {
    key: "invite_only",
    type: "options",
    label: "Signup",
    help: "Invite-only means a new account needs an invite from a member. Open means anyone can make an account with their email address. Existing members sign in the same way either way.",
    options: [
      { value: "true", label: "Invite-only", note: "Only people with an invite can make an account." },
      { value: "false", label: "Open signup", note: "Anyone can make an account." },
    ],
    // No stored row: the INVITE_ONLY Worker variable decides. Either way, only exactly "false" opens signup.
    effective: (env, stored) => (String(stored ?? env.INVITE_ONLY) === "false" ? "false" : "true"),
  },
  {
    key: "invites_per_member",
    type: "number",
    label: "Invites per member",
    fieldLabel: "Invites each member can have (0 to 20)",
    help: "How many invites a member can have waiting or used at once. 0 means members cannot invite anyone. Admins can always invite.",
    effective: (env, stored) => String(parseAllowance(stored) ?? allowanceVar(env)),
    validate: async (env, raw) => {
      const n = parseAllowance(raw);
      return n === null ? { error: "Invites per member must be a whole number from 0 to 20." } : { value: String(n) };
    },
  },
  {
    key: "default_place",
    type: "place",
    label: "Default place",
    fieldLabel: "Where near starts",
    help: "Where near me starts when we do not know where the visitor is. Pick a town from the list.",
    effective: (env, stored) => {
      const s = String(stored ?? "").trim();
      return s || String(env.DEFAULT_PLACE || "").trim() || DEFAULT_PLACE_FALLBACK;
    },
    validate: async (env, raw) => {
      const text = String(raw ?? "").trim();
      const bad = { error: "We do not know that place. Pick a town from the list, like Burlington, VT." };
      if (!text || text.length > 120) return bad;
      const p = await resolvePlace(env, text);
      return p ? { value: placeLabel(p) } : bad;
    },
  },
  {
    key: "use_visitor_location",
    type: "toggle",
    label: "Start searches near the visitor",
    help: "When on, a visitor in the United States starts near where their connection says they are. When off, everyone starts at the default place.",
    options: onOff,
    // A stored "true" or "false" wins. No row, or a bad stored value: the USE_CF_GEO variable decides, and only exactly "true" turns it on.
    effective: (env, stored) => (stored === "true" || stored === "false" ? stored : String(env.USE_CF_GEO) === "true" ? "true" : "false"),
  },
];

/** What a stored value is called on the page and in the history. */
export function settingDisplay(def, value) {
  return def.options?.find((o) => o.value === value)?.label || value;
}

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

/**
 * Change one setting and record who and when, in one batch. Returns {ok: true, value} once saved, or {ok: false, unknown: true} for an
 * unknown key, or {ok: false, error} for a value the setting does not accept (nothing is saved).
 */
export async function saveSetting(env, key, value, userId) {
  const def = defOf(key);
  if (!def) return { ok: false, unknown: true, error: "That setting does not exist." };
  let v;
  if (def.options) {
    if (!def.options.some((o) => o.value === value)) return { ok: false, error: "That is not one of the choices." };
    v = value;
  } else {
    const r = await def.validate(env, value);
    if (r.error) return { ok: false, error: r.error };
    v = r.value;
  }
  const now = nowIso();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
    ).bind(key, v, now, userId),
    env.DB.prepare(`INSERT INTO settings_log (key, value, changed_at, changed_by) VALUES (?1, ?2, ?3, ?4)`).bind(key, v, now, userId),
  ]);
  return { ok: true, value: v };
}

/** The latest changes to a setting, newest first, with who made each. */
export async function settingHistory(env, key, limit = 10) {
  const r = await env.DB.prepare(
    `SELECT l.value, l.changed_at, u.display_name, u.email
     FROM settings_log l LEFT JOIN users u ON u.id = l.changed_by WHERE l.key = ? ORDER BY l.id DESC LIMIT ?`
  ).bind(key, limit).all();
  return r.results || [];
}
