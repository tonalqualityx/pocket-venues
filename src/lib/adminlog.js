// The admin action log: one row per admin action (who, what, on which record, the note, when). Append only.
import { nowIso } from "./dates.js";

/** What each action reads as on /admin/log, after the admin's name. {t} is where the record goes (at the end when absent).
 *  A new admin action adds one entry here. */
export const ADMIN_ACTIONS = {
  member_suspended: "suspended",
  member_restored: "restored",
  inviting_paused: "paused inviting for",
  inviting_allowed: "allowed inviting for",
  branch_paused: "paused inviting for the whole branch of",
  invite_created: "made",
  invite_withdrawn: "withdrew",
  profile_hidden: "hid",
  sender_hidden: "hid {t}, the sender of a reported hello",
  report_dismissed: "dismissed",
  setting_changed: "changed a setting",
  photos_moved: "moved photos to R2",
};

/** A prepared insert, so callers can put the log row in the same batch as the change it records. */
export function logStmt(env, { adminId, action, targetType = null, targetId = null, note = null, at = nowIso() }) {
  if (!Object.hasOwn(ADMIN_ACTIONS, action)) throw new Error("unknown admin action " + action);
  return env.DB.prepare(`INSERT INTO admin_log (admin_user_id, action, target_type, target_id, note, created_at) VALUES (?,?,?,?,?,?)`).bind(
    adminId,
    action,
    targetType,
    targetId === null || targetId === undefined ? null : Number(targetId),
    note ? String(note).slice(0, 1000) : null,
    at
  );
}

export async function logAction(env, entry) {
  await logStmt(env, entry).run();
}
