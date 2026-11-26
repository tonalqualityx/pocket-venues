// Email notices for hellos (plan 6.6, section 3 "Contact"): one when a hello arrives, one when your hello is accepted.
// A notice names the two profiles and links to the hello page. It never carries the note, an address or contact details:
// those stay on the site, behind sign-in, where the hello page already decides who may see them.
import { nowIso, addMinutes } from "./dates.js";
import { deliver, logEmail } from "./email.js";

/** Hello and accept emails a member can get in a rolling day, counted together. Over it, the notice is logged as capped. */
export const NOTICE_DAILY_CAP = 5;
export const NOTICE_KINDS = ["hello", "accepted"];

const oneLine = (s) => String(s || "").replace(/[\r\n]+/g, " ").trim();
const siteBase = (env) => String(env.SITE_URL || "").replace(/\/$/, "");

/** The two notices as plain text. Inputs are profile names only, so nothing private can reach the message. */
export function helloNotice(env, { helloId, fromName, toName }) {
  const base = siteBase(env);
  const from = oneLine(fromName);
  const to = oneLine(toName);
  return {
    subject: `${from} said hello to ${to}`,
    text: [
      `${from} said hello to ${to} on Pocket Venues.`,
      "",
      `Read it and answer here: ${base}/dashboard/hellos/${helloId}`,
      "",
      "Contact details stay private until you accept.",
      "",
      `You get this because hello emails are on. Turn them off here: ${base}/account/notifications`,
    ].join("\n"),
  };
}

export function acceptNotice(env, { helloId, fromName, toName }) {
  const base = siteBase(env);
  const from = oneLine(fromName);
  const to = oneLine(toName);
  return {
    subject: `${to} accepted your hello`,
    text: [
      `${to} accepted the hello from ${from} on Pocket Venues.`,
      "",
      `See how to reach each other here: ${base}/dashboard/hellos/${helloId}`,
      "",
      `Before you meet, read the safety guide: ${base}/safety`,
      "",
      `You get this because accepted hello emails are on. Turn them off here: ${base}/account/notifications`,
    ].join("\n"),
  };
}

/**
 * Send (or, in demo mode, log) one notice, under the daily cap. Never throws.
 * The cap check and the log row are one statement, so parallel hellos cannot all get under it.
 * Returns the mode: demo | sent | failed | capped | error.
 */
export async function sendNotice(env, { kind, to, subject, text }) {
  try {
    const demo = String(env.DEMO_MODE) === "true";
    const now = nowIso();
    const res = await env.DB.prepare(
      `INSERT INTO email_log (kind, to_email, subject, body, mode, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6
       WHERE (SELECT COUNT(*) FROM email_log WHERE to_email = ?2 AND kind IN ('hello','accepted') AND mode != 'capped' AND created_at > ?7) < ?8`
    ).bind(kind, to, subject, text, demo ? "demo" : "sending", now, addMinutes(now, -1440), NOTICE_DAILY_CAP).run();
    if (!res.meta.changes) {
      await logEmail(env, { kind, to, subject, body: null, mode: "capped" });
      return "capped";
    }
    if (demo) {
      console.log(`[demo] would email ${kind} to ${to}: ${subject}`);
      return "demo";
    }
    const mode = (await deliver(env, { to, subject, text })) ? "sent" : "failed";
    await env.DB.prepare(`UPDATE email_log SET mode = ? WHERE id = ?`).bind(mode, res.meta.last_row_id).run();
    return mode;
  } catch (e) {
    console.error("notice failed:", e?.message);
    return "error";
  }
}

const PROFILE_NAME = (type, id) => `COALESCE(CASE ${type} WHEN 'artist' THEN (SELECT name FROM artists WHERE id = ${id}) ELSE (SELECT name FROM venues WHERE id = ${id}) END, 'A profile')`;

/**
 * Tell the right member about a hello. which: "hello" (its recipient, when it arrives) or "accepted" (its sender).
 * Honors the member's switch (users.email_hellos / email_accepts) and skips suspended members. Never throws.
 */
export async function notifyHello(env, helloId, which) {
  try {
    const col = which === "hello" ? "email_hellos" : "email_accepts";
    const who = which === "hello" ? "to_user_id" : "from_user_id";
    const row = await env.DB.prepare(
      `SELECT h.id, u.email, ${PROFILE_NAME("h.from_type", "h.from_id")} AS from_name, ${PROFILE_NAME("h.to_type", "h.to_id")} AS to_name
       FROM hellos h JOIN users u ON u.id = h.${who}
       WHERE h.id = ? AND u.${col} = 1 AND u.suspended_at IS NULL`
    ).bind(helloId).first();
    if (!row) return "off";
    const msg = (which === "hello" ? helloNotice : acceptNotice)(env, { helloId: row.id, fromName: row.from_name, toName: row.to_name });
    return await sendNotice(env, { kind: which, to: row.email, ...msg });
  } catch (e) {
    console.error("notice failed:", e?.message);
    return "error";
  }
}

/** Run a notice after the response when the platform allows, so a slow send never slows the page. */
export function later(ctx, promise) {
  if (typeof ctx.execCtx?.waitUntil === "function") ctx.execCtx.waitUntil(promise);
  else return promise;
}
