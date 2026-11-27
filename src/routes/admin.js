import { html } from "../lib/html.js";
import { redirect } from "../lib/http.js";
import { nowIso } from "../lib/dates.js";
import { inviteStatus, inviteOnly, pauseInviteTree } from "../lib/invites.js";
import { r2On, movePhotosToR2 } from "../lib/photos.js";
import { page, notFound, errorPage } from "../views/layout.js";
import { SETTING_DEFS, settingValue, saveSetting, settingHistory, settingDisplay } from "../lib/settings.js";
import { csrfInput, icon, emptyState, pagination, textField, textareaField, placeField, placeDatalist, errorSummary } from "../views/components.js";
import { label, REPORT_REASONS } from "../lib/options.js";
import { logAction, ADMIN_ACTIONS } from "../lib/adminlog.js";
import { suspendMember, restoreMember, SUSPEND_HIDDEN, SUSPEND_REASON_MAX } from "../lib/suspend.js";
import { Fields } from "../lib/validate.js";
import { mutation, idParam, requireUser } from "./util.js";

const isAdmin = (ctx) => !!(ctx.user && ctx.user.is_admin);

/** Every admin page opens with a way back to the admin home and the title of the page you are on. */
export function adminNav(title) {
  return html`<nav class="admin-nav" aria-label="Admin"><p><a class="btn btn-ghost" href="/admin">${icon("arrow", "flip")}Admin home</a> <span class="admin-here">${title}</span></p></nav>`;
}

/** A return target after an admin action: only a plain /admin path on this site, never a query, a host or a dot segment. */
export function adminReturn(v) {
  const s = String(v || "");
  return /^\/admin(\/[A-Za-z0-9_\-\/]*)?$/.test(s) && !s.includes("//") ? s : null;
}


// ---- admin home: one row per admin page, with a count ----
export async function adminHome(ctx) {
  if (!isAdmin(ctx)) return notFound(ctx);
  const c = await ctx.env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM users) AS members,
            (SELECT COUNT(*) FROM reports WHERE resolved_at IS NULL) AS reports,
            (SELECT COUNT(*) FROM invites WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > ?) AS invites,
            (SELECT COUNT(*) FROM images WHERE storage = 'd1') AS photos,
            (SELECT COUNT(*) FROM email_log WHERE created_at >= ?) AS emails,
            (SELECT COUNT(*) FROM admin_log) AS actions`
  ).bind(nowIso(), new Date(Date.now() - 24 * 3600 * 1000).toISOString()).first();
  const rows = [
    ["/admin/members", "Members", `${c.members} in total`],
    ["/admin/reports", "Reports", `${c.reports} open`],
    ["/admin/invites", "Invites", `${c.invites} waiting`],
    ["/admin/photos", "Photos", `${c.photos} in the database`],
    ["/admin/email", "Email log", `${c.emails} ${c.emails === 1 ? "email" : "emails"} in the last 24 hours`],
    ["/admin/settings", "Settings", `${SETTING_DEFS.length} ${SETTING_DEFS.length === 1 ? "setting" : "settings"}, signup ${inviteOnly(ctx.env, ctx.settings) ? "invite-only" : "open"}`],
    ["/admin/log", "Action log", `${c.actions} ${c.actions === 1 ? "action" : "actions"}`],
  ];
  const body = html`<section class="wrap narrow section">
    <h1 class="h1">Admin</h1>
    <ul class="admin-list">${rows.map(([href, name, count]) => html`<li><a class="admin-row" href="${href}"><span class="admin-row-name">${name}</span><span class="admin-row-count">${count}</span>${icon("arrow")}</a></li>`)}</ul>
  </section>`;
  return page(ctx, { title: "Admin", body, noindex: true });
}

// ---- members: search, filter chips, one row each ----
export const SUSPENDED_SQL = "u.suspended_at IS NOT NULL";
const MEMBERS_PER_PAGE = 50;
const FILTERS = { all: ["All", "1"], suspended: ["Suspended", SUSPENDED_SQL], admins: ["Admins", "u.is_admin = 1"] };
const likeOf = (q) => "%" + q.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
const statusOf = (u) => (u.suspended_at ? "Suspended" : u.is_admin ? "Admin" : u.can_invite ? "Active" : "Inviting paused");
const day = (iso) => (iso ? iso.slice(0, 10) : "");

export async function adminMembers(ctx) {
  if (!isAdmin(ctx)) return notFound(ctx);
  const q = String(ctx.url.searchParams.get("q") || "").trim().slice(0, 100);
  const fkey = Object.hasOwn(FILTERS, ctx.url.searchParams.get("filter")) ? ctx.url.searchParams.get("filter") : "all";
  const where = [FILTERS[fkey][1]];
  const binds = [];
  if (q) {
    where.push(`(u.display_name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')`);
    binds.push(likeOf(q), likeOf(q));
  }
  const cond = where.join(" AND ");
  const total = (await ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM users u WHERE ${cond}`).bind(...binds).first())?.n || 0;
  const pages = Math.max(1, Math.ceil(total / MEMBERS_PER_PAGE));
  const cur = Math.min(Math.max(1, parseInt(ctx.url.searchParams.get("page"), 10) || 1), pages);
  const rows = (
    await ctx.env.DB.prepare(
      `SELECT u.id, u.email, u.display_name, u.created_at, u.last_seen_at, u.is_admin, u.can_invite, u.suspended_at,
         (SELECT COUNT(*) FROM artists WHERE user_id = u.id AND status != 'draft') + (SELECT COUNT(*) FROM venues WHERE user_id = u.id AND status != 'draft') AS profiles,
         b.display_name AS by_name, b.email AS by_email
       FROM users u LEFT JOIN users b ON b.id = u.invited_by WHERE ${cond} ORDER BY u.id LIMIT ? OFFSET ?`
    ).bind(...binds, MEMBERS_PER_PAGE, (cur - 1) * MEMBERS_PER_PAGE).all()
  ).results;
  const base = new URLSearchParams();
  if (q) base.set("q", q);
  if (fkey !== "all") base.set("filter", fkey);
  const chipHref = (k) => {
    const u = new URLSearchParams();
    if (q) u.set("q", q);
    if (k !== "all") u.set("filter", k);
    return "/admin/members" + (u.size ? "?" + u : "");
  };
  const body = html`<section class="wrap section">
    ${adminNav("Members")}
    <h1 class="h1">Members</h1>
    <form class="member-search" method="get" action="/admin/members" role="search">
      <label class="label" for="member-q">Search by name or email</label>
      <div class="member-search-row"><input class="input" id="member-q" name="q" type="search" value="${q}" maxlength="100" autocomplete="off">
        ${fkey !== "all" ? html`<input type="hidden" name="filter" value="${fkey}">` : ""}
        <button class="btn btn-primary" type="submit">Search</button></div>
    </form>
    <nav aria-label="Filter members"><ul class="chips member-chips">${Object.entries(FILTERS).map(([k, [name]]) => html`<li><a class="chip chip-plain chip-link" href="${chipHref(k)}"${k === fkey ? html` aria-current="true"` : ""}>${name}</a></li>`)}</ul></nav>
    <p class="muted" role="status">${total} ${total === 1 ? "member" : "members"}${q ? html` matching ${q}` : ""}.</p>
    ${rows.length
      ? html`<div class="table-wrap"><table class="table member-table">
        <caption class="sr">Members</caption>
        <thead><tr><th scope="col">Name</th><th scope="col" class="col-extra">Email</th><th scope="col" class="col-extra">Joined</th><th scope="col" class="col-extra">Last seen</th><th scope="col" class="col-extra">Profiles</th><th scope="col" class="col-extra">Invited by</th><th scope="col">Status</th><th scope="col" class="col-chev"><span class="sr">Open</span></th></tr></thead>
        <tbody>${rows.map((u) => html`<tr>
          <th scope="row"><a class="member-link" href="/admin/members/${u.id}">${u.display_name || u.email}</a></th>
          <td class="col-extra">${u.email}</td>
          <td class="col-extra">${day(u.created_at)}</td>
          <td class="col-extra">${day(u.last_seen_at) || "Not yet"}</td>
          <td class="col-extra">${u.profiles}</td>
          <td class="col-extra">${u.by_name || u.by_email || "Founder"}</td>
          <td>${statusOf(u)}</td>
          <td class="col-chev">${icon("arrow")}</td>
        </tr>`)}</tbody>
      </table></div>${pagination(base, cur, pages)}`
      : emptyState({
          title: fkey === "suspended" && !q ? "Nobody is suspended" : "No members found",
          text: fkey === "suspended" && !q ? "Suspended members show up here. Suspend a member from their member page." : "Nothing matches that name or email. Try a different one, or list everyone.",
          action: html`<a class="btn btn-primary" href="/admin/members">${fkey === "suspended" && !q ? "See all members" : "Clear the search"}</a>`,
        })}
  </section>`;
  return page(ctx, { title: "Members", body, noindex: true });
}

// ---- one member ----
export async function adminMember(ctx) {
  if (!isAdmin(ctx)) return notFound(ctx);
  const id = idParam(ctx.params.id);
  if (!id) return notFound(ctx);
  const db = ctx.env.DB;
  const u = await db.prepare(
    `SELECT u.id, u.email, u.display_name, u.role_pref, u.is_admin, u.can_invite, u.created_at, u.last_seen_at, u.invited_by, b.display_name AS by_name, b.email AS by_email,
       u.suspended_at, u.suspended_reason, s.display_name AS susp_name, s.email AS susp_email
     FROM users u LEFT JOIN users b ON b.id = u.invited_by LEFT JOIN users s ON s.id = u.suspended_by WHERE u.id = ?`
  ).bind(id).first();
  if (!u) return notFound(ctx);
  const [invitees, artists, venues, filedBy, against] = await Promise.all([
    db.prepare(`SELECT id, email, display_name FROM users WHERE invited_by = ? ORDER BY id LIMIT 100`).bind(id).all(),
    // Drafts are seen by their owner alone (plan 6.10), so they are left out here until published.
    db.prepare(`SELECT id, name, slug, status, admin_hidden FROM artists WHERE user_id = ? AND status != 'draft' ORDER BY id`).bind(id).all(),
    db.prepare(`SELECT id, name, slug, status, admin_hidden FROM venues WHERE user_id = ? AND status != 'draft' ORDER BY id`).bind(id).all(),
    db.prepare(`SELECT id, target_type, reason, created_at, resolved_at FROM reports WHERE reporter_user_id = ? ORDER BY id DESC LIMIT 50`).bind(id).all(),
    db.prepare(
      `SELECT r.id, r.target_type, r.reason, r.created_at, r.resolved_at, u.email AS reporter_email FROM reports r JOIN users u ON u.id = r.reporter_user_id
       WHERE (r.target_type = 'artist' AND r.target_id IN (SELECT id FROM artists WHERE user_id = ?1))
          OR (r.target_type = 'venue' AND r.target_id IN (SELECT id FROM venues WHERE user_id = ?1))
          OR (r.target_type = 'tour' AND r.target_id IN (SELECT t.id FROM tours t JOIN artists a ON a.id = t.artist_id WHERE a.user_id = ?1))
       ORDER BY r.id DESC LIMIT 50`
    ).bind(id).all(),
  ]);
  const name = u.display_name || u.email;
  const who = (x) => x.display_name || x.email;
  const profile = (kind, p) => html`<li><a href="/${kind === "artist" ? "a" : "v"}/${p.slug}">${p.name}</a> <span class="muted small">${kind === "artist" ? "Artist" : "Venue"}${p.status === "hidden" ? ", hidden by the owner" : ""}${p.admin_hidden === SUSPEND_HIDDEN ? ", hidden while the member is suspended" : p.admin_hidden ? ", hidden by an admin" : ""}</span></li>`;
  const report = (x, extra) => html`<li>${x.target_type} report, ${label(REPORT_REASONS, x.reason)}${extra} <span class="muted small">${day(x.created_at)}, ${x.resolved_at ? "resolved" : "open"}</span></li>`;
  const act = (path, text, extra = "") => html`<form class="inline" method="post" action="/admin/users/${u.id}/${path}">${csrfInput(ctx)}<input type="hidden" name="return" value="/admin/members/${u.id}">${extra}<button class="btn btn-ghost" type="submit">${text}</button></form>`;
  const body = html`<section class="wrap narrow section">
    ${adminNav(name)}
    <h1 class="h1">${name}</h1>
    <dl class="member-facts">
      <div><dt>Email</dt><dd>${u.email}</dd></div>
      <div><dt>Status</dt><dd>${statusOf(u)}</dd></div>
      ${u.suspended_at ? html`<div><dt>Suspended</dt><dd>${stamp(u.suspended_at)} by ${u.susp_name || u.susp_email || "a removed account"}</dd></div><div><dt>Reason</dt><dd class="pre-wrap">${u.suspended_reason}</dd></div>` : ""}
      <div><dt>Joined</dt><dd>${day(u.created_at)}</dd></div>
      <div><dt>Last seen</dt><dd>${day(u.last_seen_at) || "Not yet"}</dd></div>
      <div><dt>Invited by</dt><dd>${u.invited_by ? html`<a href="/admin/members/${u.invited_by}">${u.by_name || u.by_email || "a removed account"}</a>` : "Founder"}</dd></div>
    </dl>
    <h2 class="h3">Inviting</h2>
    <p class="actions">${u.suspended_at ? html`<span class="muted">Inviting stays paused while they are suspended.</span>` : act("can-invite", u.can_invite ? "Pause inviting" : "Allow inviting", html`<input type="hidden" name="value" value="${u.can_invite ? "0" : "1"}">`)}
      ${u.is_admin ? "" : act("pause-tree", "Pause inviting for this member and everyone they invited")}</p>
    ${suspendSection(ctx, u)}
    <h2 class="h3">Invited</h2>
    ${invitees.results.length ? html`<ul>${invitees.results.map((x) => html`<li><a href="/admin/members/${x.id}">${who(x)}</a></li>`)}</ul>` : emptyState({ size: "small", title: "No one invited yet", text: "People this member invites show up here.", action: html`<a class="btn btn-primary" href="/admin/invites">See all invites</a>` })}
    <h2 class="h3">Profiles</h2>
    ${artists.results.length + venues.results.length ? html`<ul>${artists.results.map((p) => profile("artist", p))}${venues.results.map((p) => profile("venue", p))}</ul>` : emptyState({ size: "small", title: "No profiles yet", text: "Live and hidden profiles show up here. A draft stays private to its owner until it is published.", action: html`<a class="btn btn-primary" href="/admin/members">Back to members</a>` })}
    <h2 class="h3">Reports against their profiles and tours</h2>
    ${against.results.length ? html`<ul>${against.results.map((x) => report(x, html` from ${x.reporter_email}`))}</ul>` : emptyState({ size: "small", title: "No reports against them", text: "Reports about their profiles or tours show up here.", action: html`<a class="btn btn-primary" href="/admin/reports">Open reports</a>` })}
    <h2 class="h3">Reports they filed</h2>
    ${filedBy.results.length ? html`<ul>${filedBy.results.map((x) => report(x, ""))}</ul>` : emptyState({ size: "small", title: "No reports filed", text: "Reports this member sends in show up here.", action: html`<a class="btn btn-primary" href="/admin/reports">Open reports</a>` })}
    <p><a href="/admin/reports">Open the reports page</a> to act on a report.</p>
  </section>`;
  return page(ctx, { title: name, body, noindex: true });
}

// ---- suspend and restore (plan 6.18 and 7.3) ----
const SUSPEND_EFFECTS = [
  "Their sessions end and they are signed out everywhere.",
  "Signing in answers them like an address with no account.",
  "Their profiles and tours leave every public page, search, alert and the digest. Nothing is deleted.",
  "Their hellos waiting for an answer are withdrawn, both ways. Accepted connections show as no longer active.",
  "Their waiting invites stop working, and their inviting is paused.",
];

function suspendSection(ctx, u) {
  if (u.suspended_at) {
    return html`<h2 class="h3">Suspension</h2>
      <form class="stack" method="post" action="/admin/users/${u.id}/restore">${csrfInput(ctx)}
        <p class="muted">Restoring brings back sign-in and their profiles and tours. Inviting stays paused until you allow it.</p>
        ${textareaField({ name: "note", label: "Note for the action log", optional: true, rows: 2, chars: SUSPEND_REASON_MAX })}
        <p><button class="btn btn-primary" type="submit">Restore</button></p>
      </form>`;
  }
  if (u.id === ctx.user.id) return html`<h2 class="h3">Suspension</h2><p class="muted">You cannot suspend your own account.</p>`;
  return html`<h2 class="h3">Suspension</h2>
    <p><a class="btn btn-danger" href="/admin/members/${u.id}/suspend">Suspend</a></p>`;
}

const ownAccount = (ctx) => errorPage(ctx, 403, "You cannot suspend yourself", "An admin cannot suspend their own account. Ask another admin if this account needs to be suspended.");

function suspendConfirm(ctx, u, { reason = "", error = "", status = 200 } = {}) {
  const name = u.display_name || u.email;
  const body = html`<section class="wrap narrow section">
    ${adminNav("Suspend " + name)}
    <h1 class="h1">Suspend ${name}?</h1>
    <form class="card stack" method="post" action="/admin/users/${u.id}/suspend" novalidate>${csrfInput(ctx)}<input type="hidden" name="confirm" value="1">
      ${error ? errorSummary({ reason: error }) : ""}
      <p>If you suspend this member, this changes:</p>
      <ul class="list">${SUSPEND_EFFECTS.map((e) => html`<li>${e}</li>`)}</ul>
      <p class="muted">You can restore them from their member page. Restoring brings back sign-in and visibility, and leaves inviting paused.</p>
      ${textareaField({ name: "reason", label: "Reason", hint: "Required. Other admins see it on the member page and in the action log.", value: reason, error, rows: 3, chars: SUSPEND_REASON_MAX, required: true })}
      <p><button class="btn btn-danger" type="submit">Suspend</button> <a class="btn btn-ghost" href="/admin/members/${u.id}">Keep active</a></p>
    </form>
  </section>`;
  return page(ctx, { title: "Suspend " + name, body, noindex: true, status });
}

async function memberRow(ctx, id) {
  return ctx.env.DB.prepare(`SELECT id, email, display_name, suspended_at FROM users WHERE id = ?`).bind(id).first();
}

export async function adminSuspendPage(ctx) {
  if (!isAdmin(ctx)) return notFound(ctx);
  const id = idParam(ctx.params.id);
  const u = id && (await memberRow(ctx, id));
  if (!u) return notFound(ctx);
  if (u.id === ctx.user.id) return ownAccount(ctx);
  if (u.suspended_at) return redirect(`/admin/members/${u.id}`);
  return suspendConfirm(ctx, u);
}

/** Suspends only from the confirm page's form (confirm=1) and with a reason; anything else shows the confirm page and changes nothing. */
export async function adminSuspend(ctx) {
  const form = await mutation(ctx);
  if (!isAdmin(ctx)) return notFound(ctx);
  const id = idParam(ctx.params.id);
  const u = id && (await memberRow(ctx, id));
  if (!u) return notFound(ctx);
  if (u.id === ctx.user.id) return ownAccount(ctx);
  if (u.suspended_at) return redirect(`/admin/members/${u.id}`);
  const f = new Fields(form);
  const reason = f.text("reason", { label: "a reason", max: SUSPEND_REASON_MAX, required: true, multiline: true });
  if (String(form.get("confirm") || "") !== "1") return suspendConfirm(ctx, u, { reason });
  if (!f.ok) return suspendConfirm(ctx, u, { reason, error: f.errors.reason, status: 422 });
  const out = await suspendMember(ctx.env, { userId: u.id, adminId: ctx.user.id, reason });
  if (out === "missing") return notFound(ctx);
  return redirect(`/admin/members/${u.id}?notice=${out === "suspended" ? "suspended" : "already_suspended"}`);
}

export async function adminRestore(ctx) {
  const form = await mutation(ctx);
  if (!isAdmin(ctx)) return notFound(ctx);
  const id = idParam(ctx.params.id);
  if (!id) return notFound(ctx);
  const note = new Fields(form).get("note").slice(0, SUSPEND_REASON_MAX) || null;
  const out = await restoreMember(ctx.env, { userId: id, adminId: ctx.user.id, note });
  if (out === "missing") return notFound(ctx);
  return redirect(`/admin/members/${id}?notice=${out === "restored" ? "restored" : "not_suspended"}`);
}

// ---- action log: every admin action, newest first. Read only. ----
const LOG_PER_PAGE = 50;

/** The record an action was about, as a link where one makes sense. */
function logTarget(x) {
  const t = x.target_type;
  if (t === "user") return x.t_user ? html`<a href="/admin/members/${x.target_id}">${x.t_user}</a>` : html`a removed account`;
  if (t === "artist" || t === "venue") {
    const kind = t === "artist" ? "artist profile" : "venue profile";
    return x.t_slug ? html`the ${kind} <a href="/${t === "artist" ? "a" : "v"}/${x.t_slug}">${x.t_name}</a>` : html`a deleted ${kind}`;
  }
  if (t === "tour") return x.t_name ? html`the tour <a href="/t/${x.target_id}">${x.t_name}</a>` : html`a deleted tour`;
  if (t === "report") return html`report ${x.target_id}`;
  if (t === "invite") return x.t_name ? html`an invite to ${x.t_name}` : html`an invite`;
  return "";
}

export async function adminLog(ctx) {
  if (!isAdmin(ctx)) return notFound(ctx);
  const db = ctx.env.DB;
  const total = (await db.prepare(`SELECT COUNT(*) AS n FROM admin_log`).first())?.n || 0;
  const pages = Math.max(1, Math.ceil(total / LOG_PER_PAGE));
  const cur = Math.min(Math.max(1, parseInt(ctx.url.searchParams.get("page"), 10) || 1), pages);
  const rows = (
    await db.prepare(
      `SELECT l.*, a.display_name AS admin_name, a.email AS admin_email,
         CASE l.target_type WHEN 'user' THEN (SELECT COALESCE(display_name, email) FROM users WHERE id = l.target_id)
           END AS t_user,
         CASE l.target_type WHEN 'artist' THEN (SELECT name FROM artists WHERE id = l.target_id) WHEN 'venue' THEN (SELECT name FROM venues WHERE id = l.target_id)
           WHEN 'tour' THEN (SELECT title FROM tours WHERE id = l.target_id) WHEN 'invite' THEN (SELECT invitee_email FROM invites WHERE id = l.target_id) END AS t_name,
         CASE l.target_type WHEN 'artist' THEN (SELECT slug FROM artists WHERE id = l.target_id) WHEN 'venue' THEN (SELECT slug FROM venues WHERE id = l.target_id) END AS t_slug
       FROM admin_log l LEFT JOIN users a ON a.id = l.admin_user_id ORDER BY l.id DESC LIMIT ? OFFSET ?`
    ).bind(LOG_PER_PAGE, (cur - 1) * LOG_PER_PAGE).all()
  ).results;
  const body = html`<section class="wrap narrow section">
    ${adminNav("Action log")}
    <h1 class="h1">Action log</h1>
    <p class="muted">Every admin action, newest first: who did it, what it was about, the note and when. This page is read only.</p>
    ${rows.length
      ? html`<ol class="log-list" data-admin-log>${rows.map((x) => {
          const target = logTarget(x);
          const [pre, post] = (ADMIN_ACTIONS[x.action] || x.action).split("{t}");
          const what = post === undefined ? html`${pre}${target ? html` ${target}` : ""}` : html`${pre}${target || "a record"}${post}`;
          return html`<li class="log-row" data-action="${x.action}">
            <p><a href="${x.admin_user_id ? `/admin/members/${x.admin_user_id}` : "/admin/members"}">${x.admin_name || x.admin_email || "A removed admin"}</a> ${what}</p>
            ${x.note ? html`<p class="log-note">${x.note}</p>` : ""}
            <p class="muted small"><time datetime="${x.created_at}">${stamp(x.created_at)}</time></p>
          </li>`;
        })}</ol>${pagination(new URLSearchParams(), cur, pages)}`
      : emptyState({ title: "No admin actions yet", text: "Suspending, restoring, hiding, dismissing, invite changes and setting changes show up here as they happen.", action: html`<a class="btn btn-primary" href="/admin">Back to admin home</a>` })}
  </section>`;
  return page(ctx, { title: "Action log", body, noindex: true });
}

// ---- invites: who invited whom, pause a member's inviting, withdraw any invite ----
export async function adminInvites(ctx) {
  if (!isAdmin(ctx)) return notFound(ctx);
  const db = ctx.env.DB;
  const [inv, members] = await Promise.all([
    db.prepare(
      `SELECT i.id, i.invitee_email, i.created_at, i.expires_at, i.used_at, i.revoked_at, a.email AS inviter_email, a.display_name AS inviter_name, j.display_name AS joined_name, j.email AS joined_email
       FROM invites i JOIN users a ON a.id = i.inviter_user_id LEFT JOIN users j ON j.id = i.used_by_user_id ORDER BY i.id DESC LIMIT 60`
    ).all(),
    db.prepare(
      `SELECT u.id, u.email, u.display_name, u.can_invite, u.is_admin, u.is_demo, u.suspended_at, b.display_name AS by_name, b.email AS by_email,
         (SELECT COUNT(*) FROM invites WHERE inviter_user_id = u.id AND revoked_at IS NULL) AS sent
       FROM users u LEFT JOIN users b ON b.id = u.invited_by ORDER BY u.id LIMIT 200`
    ).all(),
  ]);
  const body = html`<section class="wrap section">
    ${adminNav("Invites")}
    <h1 class="h1">Invites</h1>
    <p class="muted">${inviteOnly(ctx.env, ctx.settings) ? "Signup is invite-only." : "Invite-only is off, so signup is open."} Admins can make invites without a limit on the <a href="/invites">invite page</a>.</p>
    <h2 class="h3">Recent invites</h2>
    ${inv.results.length
      ? html`<div class="hello-list">${inv.results.map((x) => {
          const st = inviteStatus(x);
          return html`<article class="hello-row hello-row-plain">
            <div class="hello-head"><h3 class="hello-name">${x.inviter_name || x.inviter_email} invited ${x.invitee_email || "no email"}</h3>
              <p class="muted small">${st}${st === "joined" ? html` as ${x.joined_name || x.joined_email || "a new member"}` : ""} · ${x.created_at.slice(0, 10)}</p></div>
            ${st === "waiting" ? html`<div class="hello-actions"><form class="inline" method="post" action="/admin/invites/${x.id}/revoke">${csrfInput(ctx)}<button class="btn btn-ghost" type="submit">Withdraw</button></form></div>` : ""}
          </article>`;
        })}</div>`
      : emptyState({ title: "No invites yet", text: "Invites members make show up here, and you can withdraw one that is still waiting.", action: inviteOnly(ctx.env, ctx.settings) ? html`<a class="btn btn-primary" href="/invites">Make an invite</a>` : html`<a class="btn btn-primary" href="/admin">Back to admin home</a>` })}
    <h2 class="h3">Members and who invited them</h2>
    <div class="table-wrap"><table class="table">
      <caption class="sr">Members, who invited each, and whether they can invite</caption>
      <thead><tr><th scope="col">Member</th><th scope="col">Invited by</th><th scope="col">Invites made</th><th scope="col">Inviting</th><th scope="col">Whole branch</th></tr></thead>
      <tbody>${members.results.map((u) => html`<tr>
        <th scope="row">${u.display_name || u.email}${u.is_admin ? " (admin)" : ""}</th>
        <td>${u.by_name || u.by_email || "Founder"}</td>
        <td>${u.sent}</td>
        <td>${u.suspended_at
          ? html`<span class="muted">Paused while suspended</span>`
          : html`<form class="inline" method="post" action="/admin/users/${u.id}/can-invite">${csrfInput(ctx)}<input type="hidden" name="value" value="${u.can_invite ? "0" : "1"}"><button class="btn btn-ghost" type="submit">${u.can_invite ? "Pause inviting" : "Allow inviting"}</button></form>`}</td>
        <td>${u.is_admin ? "" : html`<form class="inline" method="post" action="/admin/users/${u.id}/pause-tree">${csrfInput(ctx)}<button class="btn btn-ghost" type="submit">Pause inviting for this member and everyone they invited</button></form>`}</td>
      </tr>`)}</tbody>
    </table></div>
  </section>`;
  return page(ctx, { title: "Invites", body, noindex: true });
}

export async function adminInviteRevoke(ctx) {
  await mutation(ctx);
  if (!isAdmin(ctx)) return notFound(ctx);
  const id = idParam(ctx.params.id);
  if (!id) return notFound(ctx);
  const res = await ctx.env.DB.prepare(`UPDATE invites SET revoked_at = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL`).bind(nowIso(), id).run();
  if (res.meta.changes) await logAction(ctx.env, { adminId: ctx.user.id, action: "invite_withdrawn", targetType: "invite", targetId: id });
  return redirect("/admin/invites?notice=invite_revoked");
}

export async function adminCanInvite(ctx) {
  const form = await mutation(ctx);
  if (!isAdmin(ctx)) return notFound(ctx);
  const id = idParam(ctx.params.id);
  if (!id) return notFound(ctx);
  const on = form.get("value") === "1" ? 1 : 0;
  const was = await ctx.env.DB.prepare(`SELECT can_invite, suspended_at FROM users WHERE id = ?`).bind(id).first();
  if (!was) return notFound(ctx);
  // A suspended member's inviting stays paused; restore them first.
  if (on && was.suspended_at) return redirect(`${adminReturn(form.get("return")) || "/admin/invites"}?notice=suspended_no_invite`);
  const res = await ctx.env.DB.prepare(`UPDATE users SET can_invite = ? WHERE id = ?`).bind(on, id).run();
  if (!res.meta.changes) return notFound(ctx);
  if (was.can_invite !== on) await logAction(ctx.env, { adminId: ctx.user.id, action: on ? "inviting_allowed" : "inviting_paused", targetType: "user", targetId: id });
  return redirect(`${adminReturn(form.get("return")) || "/admin/invites"}?notice=${on ? "can_invite_on" : "can_invite_off"}`);
}

/** Pause inviting for a member and everyone below them in the invite tree, and withdraw the invites still waiting. */
export async function adminPauseTree(ctx) {
  const form = await mutation(ctx);
  if (!isAdmin(ctx)) return notFound(ctx);
  const id = idParam(ctx.params.id);
  if (!id) return notFound(ctx);
  const exists = await ctx.env.DB.prepare(`SELECT 1 AS x FROM users WHERE id = ?`).bind(id).first();
  if (!exists) return notFound(ctx);
  await pauseInviteTree(ctx.env, id);
  await logAction(ctx.env, { adminId: ctx.user.id, action: "branch_paused", targetType: "user", targetId: id });
  return redirect(`${adminReturn(form.get("return")) || "/admin/invites"}?notice=tree_paused`);
}

// ---- photos: move D1-stored photos to R2, a batch at a time ----
export async function adminPhotos(ctx) {
  if (!isAdmin(ctx)) return notFound(ctx);
  const after = Math.max(0, parseInt(ctx.url.searchParams.get("after"), 10) || 0);
  const c = await ctx.env.DB.prepare(`SELECT SUM(storage = 'd1') AS d1, SUM(storage = 'r2') AS r2 FROM images`).first();
  const on = r2On(ctx.env);
  const body = html`<section class="wrap narrow section">
    ${adminNav("Photos")}
    <h1 class="h1">Photo storage</h1>
    <p class="muted">${c?.r2 || 0} in R2, ${c?.d1 || 0} still in the database. ${on ? "R2 is connected." : "R2 is not connected here, so new photos go to the database."}</p>
    ${on && c?.d1
      ? html`<form method="post" action="/admin/images/move-to-r2">${csrfInput(ctx)}<input type="hidden" name="after" value="${after}"><button class="btn btn-primary" type="submit">Move the next 20 to R2</button></form>`
      : html`<p>${on ? "Nothing left to move." : "Connect the PHOTOS bucket first."}</p>`}
  </section>`;
  return page(ctx, { title: "Photo storage", body, noindex: true });
}

export async function adminMoveToR2(ctx) {
  const form = await mutation(ctx);
  if (!isAdmin(ctx)) return notFound(ctx);
  // The page passes the last id it handled, so a photo that keeps failing cannot hold the queue: the next batch starts after it.
  const after = Math.max(0, parseInt(form.get("after"), 10) || 0);
  const res = await movePhotosToR2(ctx.env, 20, after);
  if (res.moved) await logAction(ctx.env, { adminId: ctx.user.id, action: "photos_moved", note: `${res.moved} moved` });
  if (res.remaining === null) return redirect("/admin/photos");
  return redirect(`/admin/photos?notice=moved${res.next ? `&after=${res.next}` : ""}`);
}

// ---- settings: values an admin can change without a deploy. Non-admins get 403 (signed-out visitors go to sign in first). ----
const forbidden = (ctx) => errorPage(ctx, 403, "Admins only", "This page is for Pocket Venues admins.");

const whoText = (r) => r.display_name || r.email || "a removed account";

export const stamp = (iso) => iso.slice(0, 16).replace("T", " ") + " UTC";

/** Who changed what and when, under each setting. */
function historyList(def, history) {
  if (!history.length) return html`<p class="muted small" data-setting-last>Never changed here. The server default applies.</p>`;
  return html`<div class="setting-history"><h3 class="small muted">Change history</h3>
    <ul class="small muted" data-setting-history>${history.map((h) => html`<li>${stamp(h.changed_at)}: ${settingDisplay(def, h.value)}, by ${whoText(h)}</li>`)}</ul></div>`;
}

const SIGNUP_HELP = "Invite-only means a new account needs an invite from a member. Open means anyone with an email address can make an account. Existing members sign in the same way either way.";

function signupSection(ctx, def, current, history) {
  const isInviteOnly = current === "true";
  return html`<section class="card stack" aria-labelledby="signup-h" data-setting="invite_only">
    <h2 class="h3" id="signup-h">Signup</h2>
    <p>Signup is now <span class="badge ${isInviteOnly ? "badge-live" : "badge-tour"}" data-signup-mode>${isInviteOnly ? "Invite-only" : "Open signup"}</span></p>
    <p class="muted">${SIGNUP_HELP}</p>
    ${isInviteOnly
      ? html`<details class="disclosure"><summary>Let anyone make an account</summary>
          <p>Anyone with an email address would be able to make an account. You confirm on the next page, so nothing changes yet.</p>
          <p><a class="btn btn-ghost" href="/admin/settings/open-signup">Review and continue</a></p></details>`
      : html`<form method="post" action="/admin/settings">${csrfInput(ctx)}<input type="hidden" name="key" value="invite_only"><input type="hidden" name="value" value="true">
          <button class="btn btn-primary" type="submit">Switch back to invite-only</button></form>`}
    ${historyList(def, history)}
  </section>`;
}

function settingRow(ctx, def, current, history, { error, typed } = {}) {
  let control;
  if (def.type === "number") {
    control = textField({ name: "value", label: def.fieldLabel, type: "number", value: typed ?? current, min: 0, max: 20, inputmode: "numeric", required: true, error, cls: "narrow-field" });
  } else if (def.type === "place") {
    control = placeField({ name: "value", label: def.fieldLabel, value: typed ?? current, required: true, error });
  } else {
    control = html`<fieldset><legend class="label">${def.label}</legend>${def.options.map((o) => html`<p><label><input type="radio" name="value" value="${o.value}"${o.value === current ? " checked" : ""}> <strong>${o.label}</strong></label></p>`)}</fieldset>`;
  }
  return html`<form class="card stack" method="post" action="/admin/settings" novalidate data-setting="${def.key}">
    ${csrfInput(ctx)}<input type="hidden" name="key" value="${def.key}">
    <h2 class="h3">${def.label}</h2>
    <p class="muted">${def.help}</p>
    ${control}
    <p><button class="btn btn-primary" type="submit">Save</button></p>
    ${historyList(def, history)}
  </form>`;
}

async function settingsView(ctx, { errors = {}, typed = {}, status = 200 } = {}) {
  const histories = await Promise.all(SETTING_DEFS.map((d) => settingHistory(ctx.env, d.key, 10)));
  const rows = SETTING_DEFS.map((def, i) => {
    const current = settingValue(ctx.env, ctx.settings, def.key);
    return def.type === "options" ? signupSection(ctx, def, current, histories[i]) : settingRow(ctx, def, current, histories[i], { error: errors[def.key], typed: typed[def.key] });
  });
  const body = html`<section class="wrap narrow section">
    ${adminNav("Settings")}
    <h1 class="h1">Settings</h1>
    ${errorSummary(errors)}
    ${rows}
    ${placeDatalist()}
  </section>`;
  return page(ctx, { title: "Settings", body, noindex: true, status, scripts: ["/js/places.js"] });
}

export async function adminSettings(ctx) {
  requireUser(ctx);
  if (!isAdmin(ctx)) return forbidden(ctx);
  return settingsView(ctx);
}

/** The page that says what opening signup changes. Opening only happens from this page's form (it carries confirm=1). */
async function openSignupConfirm(ctx) {
  const body = html`<section class="wrap narrow section">
    ${adminNav("Open signup")}
    <h1 class="h1">Let anyone make an account?</h1>
    <div class="card stack">
      <p>If you open signup, this changes:</p>
      <ul class="list">
        <li>Anyone with an email address can make an account. They do not need an invite.</li>
        <li>Invites that already exist keep working.</li>
        <li>You can switch back to invite-only at any time, and it takes effect on the next page anyone opens.</li>
      </ul>
      <form method="post" action="/admin/settings" class="stack">${csrfInput(ctx)}<input type="hidden" name="key" value="invite_only"><input type="hidden" name="value" value="false"><input type="hidden" name="confirm" value="1">
        <p><button class="btn btn-primary" type="submit">Open signup</button> <a class="btn btn-ghost" href="/admin/settings">Keep invite-only</a></p></form>
    </div>
  </section>`;
  return page(ctx, { title: "Open signup", body, noindex: true });
}

export async function adminOpenSignup(ctx) {
  requireUser(ctx);
  if (!isAdmin(ctx)) return forbidden(ctx);
  if (settingValue(ctx.env, ctx.settings, "invite_only") === "false") return redirect("/admin/settings");
  return openSignupConfirm(ctx);
}

export async function adminSettingsSave(ctx) {
  const form = await mutation(ctx);
  if (!isAdmin(ctx)) return forbidden(ctx);
  const key = String(form.get("key") || "");
  const value = String(form.get("value") ?? "");
  const def = SETTING_DEFS.find((d) => d.key === key);
  if (!def) return errorPage(ctx, 400, "We could not save that", "That setting does not exist. Go back to the settings page and try again.");
  // Opening signup is never one click: without the confirm field the confirm page is shown and nothing is saved.
  if (key === "invite_only" && value === "false" && String(form.get("confirm") || "") !== "1") return openSignupConfirm(ctx);
  const res = await saveSetting(ctx.env, key, value, ctx.user.id);
  if (res.ok) await logAction(ctx.env, { adminId: ctx.user.id, action: "setting_changed", targetType: "setting", note: `${def.label}: ${settingDisplay(def, res.value)}` });
  if (!res.ok) {
    // Typed controls (number, place) show the error beside the field; fixed choices cannot be mistyped, so a bad one is a plain 400.
    if (def.type === "number" || def.type === "place") return settingsView(ctx, { errors: { [key]: res.error }, typed: { [key]: value.slice(0, 120) }, status: 422 });
    return errorPage(ctx, 400, "We could not save that", "That choice is not one this setting offers. Go back and pick one of the options.");
  }
  return redirect("/admin/settings?notice=saved");
}
