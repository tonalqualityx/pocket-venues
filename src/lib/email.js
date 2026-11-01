import { nowIso } from "./dates.js";

/**
 * Send (or, in demo mode, log) an email. Never throws: a failed send is logged and returned.
 * Sign-in emails pass body=null for the log so a login link is never stored.
 */
export async function sendEmail(env, { kind, to, subject, text, html, logBody = true }) {
  const demo = String(env.DEMO_MODE) === "true";
  let mode = demo ? "demo" : "sent";
  if (!demo) {
    try {
      await env.EMAIL.send({
        to,
        from: { email: env.FROM_EMAIL, name: env.FROM_NAME || "Pocket Venues" },
        subject,
        text,
        html,
      });
    } catch (e) {
      mode = "failed";
      console.error("pocket-venues email failed:", e?.message);
    }
  } else {
    console.log(`[demo] would email ${kind} to ${to}: ${subject}`);
  }
  try {
    await env.DB.prepare(`INSERT INTO email_log (kind, to_email, subject, body, mode, created_at) VALUES (?,?,?,?,?,?)`)
      .bind(kind, to, subject, logBody ? text : null, mode, nowIso())
      .run();
  } catch (e) {
    console.error("email_log failed:", e?.message);
  }
  return { ok: mode !== "failed", mode };
}
