import { html } from "../lib/html.js";
import { redirect } from "../lib/http.js";
import { nowIso } from "../lib/dates.js";
import { inviteStatus, inviteOnly, pauseInviteTree } from "../lib/invites.js";
import { r2On, movePhotosToR2 } from "../lib/photos.js";
import { page, notFound, errorPage } from "../views/layout.js";
import { SETTING_DEFS, settingValue, saveSetting, settingHistory } from "../lib/settings.js";
import { csrfInput } from "../views/components.js";
import { mutation, idParam, requireUser } from "./util.js";

const isAdmin = (ctx) => !!(ctx.user && ctx.user.is_admin);

export function adminNav(cur) {
  const link = (href, text) => html`<a class="btn ${cur === href ? "btn-primary" : "btn-ghost"}" href="${href}"${cur === href ? html` aria-current="page"` : ""}>${text}</a>`;
  return html`<nav class="admin-nav" aria-label="Admin"><p>${link("/admin/reports", "Reports")} ${link("/admin/invites", "Invites")} ${link("/admin/photos", "Photos")} ${link("/admin/settings", "Settings")}</p></nav>`;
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
    ${adminNav("/admin/invites")}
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
  return redirect(`/admin/invites?notice=${on ? "can_invite_on" : "can_invite_off"}`);
}

/** Pause inviting for a member and everyone below them in the invite tree, and withdraw the invites still waiting. */
export async function adminPauseTree(ctx) {
  await mutation(ctx);
  if (!isAdmin(ctx)) return notFound(ctx);
  const id = idParam(ctx.params.id);
  if (!id) return notFound(ctx);
  const exists = await ctx.env.DB.prepare(`SELECT 1 AS x FROM users WHERE id = ?`).bind(id).first();
  if (!exists) return notFound(ctx);
  await pauseInviteTree(ctx.env, id);
  return redirect("/admin/invites?notice=tree_paused");
}

// ---- photos: move D1-stored photos to R2, a batch at a time ----
export async function adminPhotos(ctx) {
  if (!isAdmin(ctx)) return notFound(ctx);
  const after = Math.max(0, parseInt(ctx.url.searchParams.get("after"), 10) || 0);
  const c = await ctx.env.DB.prepare(`SELECT SUM(storage = 'd1') AS d1, SUM(storage = 'r2') AS r2 FROM images`).first();
  const on = r2On(ctx.env);
  const body = html`<section class="wrap narrow section">
    ${adminNav("/admin/photos")}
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
    ${adminNav("/admin/settings")}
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
