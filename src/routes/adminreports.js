// The admin reports queue (plan 6.19): Open and Resolved tabs, one menu of actions per report, a required note on every action.
import { html } from "../lib/html.js";
import { redirect } from "../lib/http.js";
import { nowIso, fmtRange } from "../lib/dates.js";
import { REPORT_REASONS, REPORT_GLOSS, label } from "../lib/options.js";
import { page, notFound, errorPage } from "../views/layout.js";
import { icon, csrfInput, emptyState, pagination, choiceGroup, textareaField } from "../views/components.js";
import { logStmt } from "../lib/adminlog.js";
import { suspendMember } from "../lib/suspend.js";
import { Fields } from "../lib/validate.js";
import { mutation, idParam } from "./util.js";
import { adminNav, stamp } from "./admin.js";

const REPORTS_PER_PAGE = 25;
export const NOTE_MAX = 500;
const isAdmin = (ctx) => !!(ctx.user && ctx.user.is_admin);

/** What was done, as a resolved report reads it. */
const DONE = {
  hide_profile: "Hid the profile",
  hide_sender: "Hid the sender's profile",
  suspend: "Suspended the member",
  dismiss: "Dismissed the report",
};

const PROFILE_TABLE = { artist: "artists", venue: "venues", tour: "tours" };

function parseSnapshot(s) {
  try {
    const v = JSON.parse(s || "null");
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

const profileLink = (p) => (p && p.slug ? html`<a href="/${p.type === "artist" ? "a" : "v"}/${p.slug}">${p.name}</a>` : html`${p?.name || "a deleted profile"}`);

/** What the report was about, as it stood when it was filed. */
function snapshotView(x) {
  const sn = parseSnapshot(x.snapshot);
  if (!sn) return x.details ? "" : html`<p class="muted small">No snapshot was saved for this older report.</p>`;
  if (sn.kind === "hello") {
    return html`<div class="report-snap"><p class="small muted">The hello, as it was reported${sn.sent_at ? ` (sent ${String(sn.sent_at).slice(0, 10)}, ${sn.status})` : ""}</p>
      <p class="hello-note">${sn.note}</p>
      ${sn.date_from ? html`<p class="small">${icon("calendar")} ${fmtRange(sn.date_from, sn.date_to || sn.date_from)}</p>` : ""}
      <p class="small">From: ${profileLink({ ...sn.sender })} (${sn.sender?.type}) to ${profileLink({ ...sn.recipient })} (${sn.recipient?.type})</p></div>`;
  }
  return html`<div class="report-snap"><p class="small muted">As it was when reported</p><p><strong>${sn.name}</strong>${sn.artist ? html` by ${sn.artist}` : ""}</p>${sn.text ? html`<p class="hello-note">${sn.text}</p>` : ""}</div>`;
}

/** Every report with its target's name, the member who owns the reported thing and who resolved it. The WHERE goes on the inner query. */
const REPORT_SQL = (where, order, tail = "") => `SELECT x.*, o.display_name AS owner_name, o.email AS owner_email, o.suspended_at AS owner_suspended,
    b.display_name AS by_name, b.email AS by_email
  FROM (
    SELECT r.*, u.email AS reporter_email, u.display_name AS reporter_name,
      CASE r.target_type WHEN 'artist' THEN (SELECT name FROM artists WHERE id = r.target_id) WHEN 'venue' THEN (SELECT name FROM venues WHERE id = r.target_id)
           WHEN 'tour' THEN (SELECT title FROM tours WHERE id = r.target_id) ELSE 'a hello' END AS target_name,
      CASE r.target_type WHEN 'artist' THEN (SELECT slug FROM artists WHERE id = r.target_id) WHEN 'venue' THEN (SELECT slug FROM venues WHERE id = r.target_id) ELSE NULL END AS target_slug,
      CASE r.target_type
        WHEN 'artist' THEN (SELECT user_id FROM artists WHERE id = r.target_id)
        WHEN 'venue' THEN (SELECT user_id FROM venues WHERE id = r.target_id)
        WHEN 'tour' THEN (SELECT a.user_id FROM tours t JOIN artists a ON a.id = t.artist_id WHERE t.id = r.target_id)
        WHEN 'hello' THEN CASE r.sender_type WHEN 'artist' THEN (SELECT user_id FROM artists WHERE id = r.sender_id) WHEN 'venue' THEN (SELECT user_id FROM venues WHERE id = r.sender_id) END
      END AS owner_id
    FROM reports r JOIN users u ON u.id = r.reporter_user_id WHERE ${where}
  ) x LEFT JOIN users o ON o.id = x.owner_id LEFT JOIN users b ON b.id = x.resolved_by ORDER BY ${order} ${tail}`;

/** The actions that make sense for this report and this admin, safest first and the riskiest last. */
export function actionsFor(rep, adminId) {
  const out = { dismiss: "Dismiss. Nothing is hidden." };
  if (PROFILE_TABLE[rep.target_type]) out.hide_profile = rep.target_type === "tour" ? "Hide this tour" : "Hide this profile";
  if (rep.target_type === "hello" && rep.sender_id && ["artist", "venue"].includes(rep.sender_type)) out.hide_sender = "Hide the sender's profile";
  if (rep.owner_id && rep.owner_id !== adminId && !rep.owner_suspended) out.suspend = `Suspend the member (${rep.owner_name || rep.owner_email})`;
  return out;
}

function menu(ctx, x, { errors = {}, values = {}, open = false } = {}) {
  const opts = actionsFor(x, ctx.user.id);
  return html`<details class="disclosure report-menu"${open || errors.action || errors.note ? html` open` : ""}><summary>Take action</summary>
    <form class="stack" method="post" action="/admin/reports/${x.id}/act" novalidate>${csrfInput(ctx)}
      ${choiceGroup({ name: "action", legend: "What do you want to do?", options: opts, value: values.action || "", error: errors.action, cls: "choices-stack" })}
      ${textareaField({ name: "note", label: "Note for the action log", hint: "Required. A line or two on why. Admins see it in the action log.", value: values.note || "", error: errors.note, rows: 2, chars: NOTE_MAX, required: true })}
      <p><button class="btn btn-primary" type="submit">Do this</button></p>
    </form></details>`;
}

function doneView(x) {
  if (!x.resolution) return html`<p class="muted small">Resolved ${stamp(x.resolved_at)}. This report was resolved before actions were recorded.</p>`;
  const by = x.resolved_by ? html`<a href="/admin/members/${x.resolved_by}">${x.by_name || x.by_email}</a>` : "a removed admin";
  return html`<div class="report-done"><p><strong>${DONE[x.resolution] || x.resolution}</strong> by ${by}</p>
    ${x.resolution_note ? html`<p class="log-note">${x.resolution_note}</p>` : ""}
    <p class="muted small"><time datetime="${x.resolved_at}">${stamp(x.resolved_at)}</time></p></div>`;
}

function reportCard(ctx, x, state) {
  const who = x.reporter_name || x.reporter_email;
  return html`<article class="hello-row hello-row-plain ${x.resolved_at ? "hello-declined" : ""}" data-report="${x.id}">
    <div class="hello-head"><h2 class="hello-name">${x.target_type}: ${x.target_slug ? html`<a href="/${x.target_type === "artist" ? "a" : "v"}/${x.target_slug}">${x.target_name || "deleted"}</a>` : x.target_name || "deleted"}</h2>
      <p><span class="badge badge-warn" data-reason="${x.reason}">${label(REPORT_REASONS, x.reason)}</span> <span class="muted">${label(REPORT_GLOSS, x.reason)}</span></p>
      <p class="muted small">Reported by <a href="/admin/members/${x.reporter_user_id}">${who}</a> · <time datetime="${x.created_at}">${stamp(x.created_at)}</time></p></div>
    ${x.details ? html`<p class="hello-note">${x.details}</p>` : ""}
    ${snapshotView(x)}
    ${x.resolved_at ? doneView(x) : menu(ctx, x, state)}
  </article>`;
}

/** The queue. `only` shows one report (used to put a refused form back in front of the admin with its error). */
async function reportsView(ctx, { only = null, errors = {}, values = {}, status = 200 } = {}) {
  const db = ctx.env.DB;
  const tab = only ? "open" : ctx.url.searchParams.get("tab") === "resolved" ? "resolved" : "open";
  const counts = await db.prepare(`SELECT SUM(resolved_at IS NULL) AS open, SUM(resolved_at IS NOT NULL) AS resolved FROM reports`).first();
  const open = counts?.open || 0;
  const resolved = counts?.resolved || 0;
  const total = tab === "open" ? open : resolved;
  const pages = Math.max(1, Math.ceil(total / REPORTS_PER_PAGE));
  const cur = Math.min(Math.max(1, parseInt(ctx.url.searchParams.get("page"), 10) || 1), pages);
  let rows;
  if (only) rows = (await db.prepare(REPORT_SQL("r.id = ?", "x.id")).bind(only).all()).results;
  else if (tab === "open") rows = (await db.prepare(REPORT_SQL("r.resolved_at IS NULL", "x.created_at DESC, x.id DESC", "LIMIT ? OFFSET ?")).bind(REPORTS_PER_PAGE, (cur - 1) * REPORTS_PER_PAGE).all()).results;
  else rows = (await db.prepare(REPORT_SQL("r.resolved_at IS NOT NULL", "x.resolved_at DESC, x.id DESC", "LIMIT ? OFFSET ?")).bind(REPORTS_PER_PAGE, (cur - 1) * REPORTS_PER_PAGE).all()).results;
  const tabs = [["open", `Open (${open})`, "/admin/reports"], ["resolved", `Resolved (${resolved})`, "/admin/reports?tab=resolved"]];
  const base = new URLSearchParams();
  if (tab === "resolved") base.set("tab", "resolved");
  const body = html`<section class="wrap section">
    ${adminNav("Reports")}
    <h1 class="h1">Reports</h1>
    <p class="muted">Hiding a profile removes it from search and public pages. The owner can still see it. Suspending a member signs them out and hides everything of theirs. Every action needs a short note, and it goes in the <a href="/admin/log">action log</a>.</p>
    <nav aria-label="Report tabs"><ul class="chips member-chips">${tabs.map(([k, name, href]) => html`<li><a class="chip chip-plain chip-link" href="${href}"${k === tab ? html` aria-current="true"` : ""}>${name}</a></li>`)}</ul></nav>
    ${rows.length
      ? html`<div class="hello-list">${rows.map((x) => reportCard(ctx, x, only === x.id ? { errors, values } : {}))}</div>${only ? "" : pagination(base, cur, pages)}`
      : emptyState(tab === "open"
          ? { title: "No open reports", text: "Nothing needs a look right now. New reports show up here, and the admin home shows the count.", action: html`<a class="btn btn-primary" href="/admin/reports?tab=resolved">See resolved reports</a>` }
          : { title: "Nothing resolved yet", text: "Reports you act on show up here with what was done and who did it.", action: html`<a class="btn btn-primary" href="/admin/reports">See open reports</a>` })}
  </section>`;
  return page(ctx, { title: "Reports", body, noindex: true, status });
}

export async function adminReports(ctx) {
  if (!isAdmin(ctx)) return notFound(ctx);
  return reportsView(ctx);
}

/** One endpoint for the whole menu. The note is required and checked here, not only in the page. */
export async function adminReportAct(ctx) {
  const form = await mutation(ctx);
  if (!isAdmin(ctx)) return notFound(ctx);
  const id = idParam(ctx.params.id);
  const db = ctx.env.DB;
  const rep = id && (await db.prepare(REPORT_SQL("r.id = ?", "x.id")).bind(id).first());
  if (!rep) return notFound(ctx);
  if (rep.resolved_at) return redirect("/admin/reports?notice=report_gone");

  const allowed = actionsFor(rep, ctx.user.id);
  const f = new Fields(form);
  const action = f.get("action");
  const note = f.text("note", { label: "a note", max: NOTE_MAX, required: true, multiline: true });
  const errors = {};
  if (!action) errors.action = "Choose what to do with this report.";
  if (f.errors.note) errors.note = f.errors.note;
  if (action && !Object.hasOwn(allowed, action)) return errorPage(ctx, 400, "That does not apply", "That action does not apply to this report. Go back to the reports page and pick one from the list.");
  if (Object.keys(errors).length) return reportsView(ctx, { only: id, errors, values: { action, note }, status: 422 });

  const now = nowIso();
  const claim = db.prepare(`UPDATE reports SET resolved_at = ?1, resolved_by = ?2, resolution = ?3, resolution_note = ?4 WHERE id = ?5 AND resolved_at IS NULL`).bind(now, ctx.user.id, action, note, id);
  const admin = ctx.user.id;
  if (action === "dismiss") {
    await db.batch([claim, logStmt(ctx.env, { adminId: admin, action: "report_dismissed", targetType: "report", targetId: id, note, at: now })]);
  } else if (action === "hide_profile") {
    await db.batch([
      db.prepare(`UPDATE ${PROFILE_TABLE[rep.target_type]} SET admin_hidden = 1 WHERE id = ?`).bind(rep.target_id),
      claim,
      logStmt(ctx.env, { adminId: admin, action: "profile_hidden", targetType: rep.target_type, targetId: rep.target_id, note, at: now }),
    ]);
  } else if (action === "hide_sender") {
    const table = PROFILE_TABLE[rep.sender_type];
    await db.batch([
      db.prepare(`UPDATE ${table} SET admin_hidden = 1 WHERE id = ?`).bind(rep.sender_id),
      // A reported sender stops inviting too (admins are never paused).
      db.prepare(`UPDATE users SET can_invite = 0 WHERE is_admin = 0 AND id = (SELECT user_id FROM ${table} WHERE id = ?)`).bind(rep.sender_id),
      claim,
      logStmt(ctx.env, { adminId: admin, action: "sender_hidden", targetType: rep.sender_type, targetId: rep.sender_id, note, at: now }),
    ]);
  } else if (action === "suspend") {
    // suspendMember writes its own action log row (member_suspended) with this note as the reason.
    const out = await suspendMember(ctx.env, { userId: rep.owner_id, adminId: admin, reason: note });
    if (out !== "suspended") return redirect("/admin/reports?notice=report_suspend_failed");
    await claim.run();
  }
  return redirect("/admin/reports?notice=report_done");
}
