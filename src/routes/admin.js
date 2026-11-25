import { html } from "../lib/html.js";
import { redirect } from "../lib/http.js";
import { nowIso } from "../lib/dates.js";
import { inviteStatus, inviteOnly, pauseInviteTree } from "../lib/invites.js";
import { r2On, movePhotosToR2 } from "../lib/photos.js";
import { page, notFound, errorPage } from "../views/layout.js";
import { SETTING_DEFS, settingValue, saveSetting, settingHistory } from "../lib/settings.js";
import { csrfInput, icon, emptyState, pagination } from "../views/components.js";
import { label, REPORT_REASONS } from "../lib/options.js";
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
            (SELECT COUNT(*) FROM images WHERE storage = 'd1') AS photos`
  ).bind(nowIso()).first();
  const rows = [
    ["/admin/members", "Members", `${c.members} in total`],
    ["/admin/reports", "Reports", `${c.reports} open`],
    ["/admin/invites", "Invites", `${c.invites} waiting`],
    ["/admin/photos", "Photos", `${c.photos} in the database`],
    ["/admin/settings", "Settings", `${SETTING_DEFS.length} ${SETTING_DEFS.length === 1 ? "setting" : "settings"}, signup ${inviteOnly(ctx.env, ctx.settings) ? "invite-only" : "open"}`],
  ];
  const body = html`<section class="wrap narrow section">
    <h1 class="h1">Admin</h1>
    <ul class="admin-list">${rows.map(([href, name, count]) => html`<li><a class="admin-row" href="${href}"><span class="admin-row-name">${name}</span><span class="admin-row-count">${count}</span>${icon("arrow")}</a></li>`)}</ul>
  </section>`;
  return page(ctx, { title: "Admin", body, noindex: true });
}

// ---- members: search, filter chips, one row each ----
// Suspension arrives with card 1.7 (users.suspended_at). Until then nobody is suspended, so the chip filters to nothing. 1.7 only changes this condition.
export const SUSPENDED_SQL = "0";
const MEMBERS_PER_PAGE = 50;
const FILTERS = { all: ["All", "1"], suspended: ["Suspended", SUSPENDED_SQL], admins: ["Admins", "u.is_admin = 1"] };
const likeOf = (q) => "%" + q.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
const statusOf = (u) => (u.is_admin ? "Admin" : u.can_invite ? "Active" : "Inviting paused");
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
      `SELECT u.id, u.email, u.display_name, u.created_at, u.last_seen_at, u.is_admin, u.can_invite,
         (SELECT COUNT(*) FROM artists WHERE user_id = u.id) + (SELECT COUNT(*) FROM venues WHERE user_id = u.id) AS profiles,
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
          text: fkey === "suspended" && !q ? "Suspending a member is not available yet, so this list stays empty for now." : "Try a different name or email, or pick All.",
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
    `SELECT u.id, u.email, u.display_name, u.role_pref, u.is_admin, u.can_invite, u.created_at, u.last_seen_at, u.invited_by, b.display_name AS by_name, b.email AS by_email
     FROM users u LEFT JOIN users b ON b.id = u.invited_by WHERE u.id = ?`
  ).bind(id).first();
  if (!u) return notFound(ctx);
  const [invitees, artists, venues, filedBy, against] = await Promise.all([
    db.prepare(`SELECT id, email, display_name FROM users WHERE invited_by = ? ORDER BY id LIMIT 100`).bind(id).all(),
    db.prepare(`SELECT id, name, slug, status, admin_hidden FROM artists WHERE user_id = ? ORDER BY id`).bind(id).all(),
    db.prepare(`SELECT id, name, slug, status, admin_hidden FROM venues WHERE user_id = ? ORDER BY id`).bind(id).all(),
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
  const profile = (kind, p) => html`<li><a href="/${kind === "artist" ? "a" : "v"}/${p.slug}">${p.name}</a> <span class="muted small">${kind === "artist" ? "Artist" : "Venue"}${p.status === "hidden" ? ", hidden by the owner" : ""}${p.admin_hidden ? ", hidden by an admin" : ""}</span></li>`;
  const report = (x, extra) => html`<li>${x.target_type} report, ${label(REPORT_REASONS, x.reason)}${extra} <span class="muted small">${day(x.created_at)}, ${x.resolved_at ? "resolved" : "open"}</span></li>`;
  const act = (path, text, extra = "") => html`<form class="inline" method="post" action="/admin/users/${u.id}/${path}">${csrfInput(ctx)}<input type="hidden" name="return" value="/admin/members/${u.id}">${extra}<button class="btn btn-ghost" type="submit">${text}</button></form>`;
  const body = html`<section class="wrap narrow section">
    ${adminNav(name)}
    <h1 class="h1">${name}</h1>
    <dl class="facts">
      <div><dt>Email</dt><dd>${u.email}</dd></div>
      <div><dt>Status</dt><dd>${statusOf(u)}</dd></div>
      <div><dt>Joined</dt><dd>${day(u.created_at)}</dd></div>
      <div><dt>Last seen</dt><dd>${day(u.last_seen_at) || "Not yet"}</dd></div>
      <div><dt>Invited by</dt><dd>${u.invited_by ? html`<a href="/admin/members/${u.invited_by}">${u.by_name || u.by_email || "a removed account"}</a>` : "Founder"}</dd></div>
    </dl>
    <h2 class="h3">Inviting</h2>
    <p class="actions">${act("can-invite", u.can_invite ? "Pause inviting" : "Allow inviting", html`<input type="hidden" name="value" value="${u.can_invite ? "0" : "1"}">`)}
      ${u.is_admin ? "" : act("pause-tree", "Pause inviting for this member and everyone they invited")}</p>
    <h2 class="h3">Invited</h2>
    ${invitees.results.length ? html`<ul>${invitees.results.map((x) => html`<li><a href="/admin/members/${x.id}">${who(x)}</a></li>`)}</ul>` : html`<p class="muted">Nobody yet.</p>`}
    <h2 class="h3">Profiles</h2>
    ${artists.results.length + venues.results.length ? html`<ul>${artists.results.map((p) => profile("artist", p))}${venues.results.map((p) => profile("venue", p))}</ul>` : html`<p class="muted">No profiles yet.</p>`}
    <h2 class="h3">Reports against their profiles and tours</h2>
    ${against.results.length ? html`<ul>${against.results.map((x) => report(x, html` from ${x.reporter_email}`))}</ul>` : html`<p class="muted">None.</p>`}
    <h2 class="h3">Reports they filed</h2>
    ${filedBy.results.length ? html`<ul>${filedBy.results.map((x) => report(x, ""))}</ul>` : html`<p class="muted">None.</p>`}
    <p><a href="/admin/reports">Open the reports page</a> to act on a report.</p>
  </section>`;
  return page(ctx, { title: name, body, noindex: true });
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
      `SELECT u.id, u.email, u.display_name, u.can_invite, u.is_admin, u.is_demo, b.display_name AS by_name, b.email AS by_email,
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
          return html`<article class="hello-row">
            <div class="hello-head"><h3 class="hello-name">${x.inviter_name || x.inviter_email} invited ${x.invitee_email || "no email"}</h3>
              <p class="muted small">${st}${st === "joined" ? html` as ${x.joined_name || x.joined_email || "a new member"}` : ""} · ${x.created_at.slice(0, 10)}</p></div>
            ${st === "waiting" ? html`<div class="hello-actions"><form class="inline" method="post" action="/admin/invites/${x.id}/revoke">${csrfInput(ctx)}<button class="btn btn-ghost" type="submit">Withdraw</button></form></div>` : ""}
          </article>`;
        })}</div>`
      : html`<p class="muted">No invites yet.</p>`}
    <h2 class="h3">Members and who invited them</h2>
    <div class="table-wrap"><table class="table">
      <caption class="sr">Members, who invited each, and whether they can invite</caption>
      <thead><tr><th scope="col">Member</th><th scope="col">Invited by</th><th scope="col">Invites made</th><th scope="col">Inviting</th><th scope="col">Whole branch</th></tr></thead>
      <tbody>${members.results.map((u) => html`<tr>
        <th scope="row">${u.display_name || u.email}${u.is_admin ? " (admin)" : ""}</th>
        <td>${u.by_name || u.by_email || "Founder"}</td>
        <td>${u.sent}</td>
        <td><form class="inline" method="post" action="/admin/users/${u.id}/can-invite">${csrfInput(ctx)}<input type="hidden" name="value" value="${u.can_invite ? "0" : "1"}"><button class="btn btn-ghost" type="submit">${u.can_invite ? "Pause inviting" : "Allow inviting"}</button></form></td>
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
  await ctx.env.DB.prepare(`UPDATE invites SET revoked_at = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL`).bind(nowIso(), id).run();
  return redirect("/admin/invites?notice=invite_revoked");
}

export async function adminCanInvite(ctx) {
  const form = await mutation(ctx);
  if (!isAdmin(ctx)) return notFound(ctx);
  const id = idParam(ctx.params.id);
  if (!id) return notFound(ctx);
  const on = form.get("value") === "1" ? 1 : 0;
  const res = await ctx.env.DB.prepare(`UPDATE users SET can_invite = ? WHERE id = ?`).bind(on, id).run();
  if (!res.meta.changes) return notFound(ctx);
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
  if (res.remaining === null) return redirect("/admin/photos");
  return redirect(`/admin/photos?notice=moved${res.next ? `&after=${res.next}` : ""}`);
}

// ---- settings: values an admin can change without a deploy. Non-admins get 403 (signed-out visitors go to sign in first). ----
const forbidden = (ctx) => errorPage(ctx, 403, "Admins only", "This page is for Pocket Venues admins.");

const whoText = (r) => r.display_name || r.email || "a removed account";

export async function adminSettings(ctx) {
  requireUser(ctx);
  if (!isAdmin(ctx)) return forbidden(ctx);
  const cards = [];
  for (const def of SETTING_DEFS) {
    const current = settingValue(ctx.env, ctx.settings, def.key);
    const history = await settingHistory(ctx.env, def.key, 10);
    const last = history[0];
    cards.push(html`<form class="card stack" method="post" action="/admin/settings">
      ${csrfInput(ctx)}<input type="hidden" name="key" value="${def.key}">
      <fieldset><legend class="h3">${def.label}</legend>
        <p class="muted">${def.help}</p>
        ${def.options.map((o) => html`<p><label><input type="radio" name="value" value="${o.value}"${o.value === current ? " checked" : ""}> <strong>${o.label}</strong> <span class="muted">${o.note}</span></label></p>`)}
      </fieldset>
      <p><button class="btn btn-primary" type="submit">Save</button></p>
      <p class="muted small" data-setting-last>${last ? html`Last changed ${last.changed_at.slice(0, 16).replace("T", " ")} UTC by ${whoText(last)}.` : "Never changed here. The server default applies."}</p>
      ${history.length > 1 ? html`<details><summary>Recent changes</summary><ul>${history.map((h) => html`<li>${h.changed_at.slice(0, 16).replace("T", " ")} UTC: ${def.options.find((o) => o.value === h.value)?.label || h.value}, by ${whoText(h)}</li>`)}</ul></details>` : ""}
    </form>`);
  }
  const body = html`<section class="wrap narrow section">
    ${adminNav("Settings")}
    <h1 class="h1">Settings</h1>
    ${cards}
  </section>`;
  return page(ctx, { title: "Settings", body, noindex: true });
}

export async function adminSettingsSave(ctx) {
  const form = await mutation(ctx);
  if (!isAdmin(ctx)) return forbidden(ctx);
  const ok = await saveSetting(ctx.env, String(form.get("key") || ""), String(form.get("value") || ""), ctx.user.id);
  if (!ok) return errorPage(ctx, 400, "We could not save that", "That choice is not one this setting offers. Go back and pick one of the options.");
  return redirect("/admin/settings?notice=saved");
}
