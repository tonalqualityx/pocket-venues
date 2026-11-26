import { nowIso } from "./dates.js";

/**
 * Send (or, in demo mode, log) an email. Never throws: a failed send is logged and returned.
 * Sign-in emails pass body=null for the log so a login link is never stored.
 * force=true sends for real even in demo mode. Only the admin test email uses it, and only to the admin's own address.
 */
export async function sendEmail(env, { kind, to, subject, text, html, logBody = true, force = false }) {
  const demo = !force && String(env.DEMO_MODE) === "true";
  let mode = demo ? "demo" : "sent";
  if (!demo) {
    if (!(await deliver(env, { to, subject, text, html }))) mode = "failed";
  } else {
    console.log(`[demo] would email ${kind} to ${to}: ${subject}`);
  }
  await logEmail(env, { kind, to, subject, body: logBody ? text : null, mode });
  return { ok: mode !== "failed", mode };
}

/** Write one email_log row. Never throws. mode: demo | sent | failed | suppressed (an address we deliberately did not mail) | capped (over the daily notice limit) | sending (claimed, not yet answered). */
export async function logEmail(env, { kind, to, subject, body = null, mode }) {
  try {
    await env.DB.prepare(`INSERT INTO email_log (kind, to_email, subject, body, mode, created_at) VALUES (?,?,?,?,?,?)`)
      .bind(kind, to, subject, body, mode, nowIso())
      .run();
  } catch (e) {
    console.error("email_log failed:", e?.message);
  }
}

/** Hand one message to the send_email binding. Never throws: returns true when it was accepted. */
export async function deliver(env, { to, subject, text, html }) {
  try {
    await env.EMAIL.send({
      to,
      from: { email: env.FROM_EMAIL, name: env.FROM_NAME || "Pocket Venues" },
      subject,
      text,
      html,
    });
    return true;
  } catch (e) {
    console.error("pocket-venues email failed:", e?.message);
    return false;
  }
}
