// The email log page (plan 6.20): the last 100 emails with the recipient's middle hidden, and a test send to the signed-in admin only.
import { html } from "../lib/html.js";
import { redirect } from "../lib/http.js";
import { page, notFound } from "../views/layout.js";
import { csrfInput, emptyState } from "../views/components.js";
import { sendEmail } from "../lib/email.js";
import { mutation } from "./util.js";
import { adminNav, stamp } from "./admin.js";

const isAdmin = (ctx) => !!(ctx.user && ctx.user.is_admin);
export const EMAIL_LOG_LIMIT = 100;

const KINDS = { signin: "Sign-in", invite: "Invite", hello: "Hello", accepted: "Accepted", digest: "Digest", test: "Test" };
const MODES = {
  sent: "Sent",
  demo: "Logged only, demo mode",
  failed: "Failed",
  suppressed: "Not sent, no account for that address",
  capped: "Not sent, over the daily limit of hello emails",
  sending: "Sending",
};

/** "dana@example.com" becomes "d***a@e***.com": enough to recognise, never enough to mail. */
export function maskEmail(addr) {
  const s = String(addr || "");
  const at = s.lastIndexOf("@");
  if (at < 1) return "***";
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  const l = local.length > 2 ? local[0] + "***" + local[local.length - 1] : local[0] + "***";
  const dot = domain.lastIndexOf(".");
  const d = domain[0] + "***" + (dot > 0 ? domain.slice(dot) : "");
  return `${l}@${d}`;
}

export const TEST_SUBJECT = "Pocket Venues test email";
export const TEST_TEXT = "This is a test email from the Pocket Venues admin page. If you can read it, sending works. Nothing else is needed.";

export async function adminEmail(ctx) {
  if (!isAdmin(ctx)) return notFound(ctx);
  const rows = (await ctx.env.DB.prepare(`SELECT kind, to_email, mode, created_at FROM email_log ORDER BY id DESC LIMIT ?`).bind(EMAIL_LOG_LIMIT).all()).results;
  const demo = String(ctx.env.DEMO_MODE) === "true";
  const body = html`<section class="wrap narrow section">
    ${adminNav("Email log")}
    <h1 class="h1">Email log</h1>
    <p class="muted">The last ${EMAIL_LOG_LIMIT} emails the site sent${demo ? " or, in demo mode, would have sent" : ""}: when, what kind, who to with the middle of the address hidden, and whether it went. Bodies are never shown.</p>
    <form class="card stack" method="post" action="/admin/email/test">${csrfInput(ctx)}
      <p>Send one fixed test message to your own address, <strong>${maskEmail(ctx.user.email)}</strong>. It is really sent, even in demo mode, so you can tell sending works. It cannot go to anyone else.</p>
      <p><button class="btn btn-primary" type="submit">Send a test email to me</button></p>
    </form>
    ${rows.length
      ? html`<ol class="log-list" data-email-log>${rows.map((x) => html`<li class="log-row" data-kind="${x.kind}">
          <p><strong>${KINDS[x.kind] || x.kind}</strong> to <span data-masked>${maskEmail(x.to_email)}</span></p>
          <p class="muted small">${MODES[x.mode] || x.mode} · <time datetime="${x.created_at}">${stamp(x.created_at)}</time></p>
        </li>`)}</ol>`
      : emptyState({ title: "No emails yet", text: "Sign-in links, invites, hello emails and digests show up here as they go out. The test message above is the quickest way to see one.", action: html`<a class="btn btn-primary" href="/admin">Back to admin home</a>` })}
  </section>`;
  return page(ctx, { title: "Email log", body, noindex: true });
}

/** The recipient is always the signed-in admin's own address. Nothing in the request chooses it. */
export async function adminEmailTest(ctx) {
  await mutation(ctx);
  if (!isAdmin(ctx)) return notFound(ctx);
  const res = await sendEmail(ctx.env, { kind: "test", to: ctx.user.email, subject: TEST_SUBJECT, text: TEST_TEXT, logBody: false, force: true });
  return redirect(`/admin/email?notice=${res.ok ? "test_sent" : "test_logged"}`);
}
