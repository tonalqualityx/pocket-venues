// The account hub (plan 6.7): /account is a flat list of rows, each opening one screen (name, notifications, blocked people),
// with the email shown locked and Sign out as the last row. Then notification settings (plan 6.6): /account/notifications. One switch per email, each with one sentence, then one block per
// venue with its touring alert controls (the same fields as the venue editor, saved the same way and reconciled at once).
import { html, raw } from "../lib/html.js";
import { redirect } from "../lib/http.js";
import { nowIso } from "../lib/dates.js";
import { ALERT_RADII, GENRE_SET } from "../lib/options.js";
import { Fields } from "../lib/validate.js";
import { computeAlerts } from "../lib/alerts.js";
import { myVenues, ownedVenue } from "../lib/queries.js";
import { page, notFound } from "../views/layout.js";
import { csrfInput, checkField, choiceGroup, genreOptions, errorSummary, icon, textField, emptyState } from "../views/components.js";
import { mutation, requireUser, idParam } from "./util.js";

/** The member's email switches, in screen order. key = the users column. */
export const EMAIL_SWITCHES = [
  { key: "email_hellos", title: "Email me when someone says hello", text: "One short email when a hello arrives, with a link to read it on the site." },
  { key: "email_accepts", title: "Email me when someone accepts my hello", text: "One short email when a hello you sent is accepted, so you can reach each other." },
  { key: "email_digest", title: "Send my touring alerts digest", text: "At most one email a day listing artists passing near your spaces that have alerts on." },
];

let sid = 0;
function switchRow(sw, on) {
  const id = `sw-${sw.key}-${++sid}`;
  return html`<div class="switch-row" data-switch="${sw.key}">
    <label class="switch-label" for="${id}"><span class="switch-title">${sw.title}</span><span class="switch-text muted" id="${id}-text">${sw.text}</span></label>
    <input class="switch" id="${id}" type="checkbox" role="switch" name="${sw.key}" value="1" aria-describedby="${id}-text" ${on ? raw("checked") : ""}>
  </div>`;
}

function venueBlock(ctx, v, { values, errors = {} } = {}) {
  const val = values || { alerts_on: !!v.alerts_on, alert_radius: String(v.alert_radius), alert_genres: v.alert_genres, alerts_paused: !!v.alerts_paused };
  const picked = val.alert_genres.length;
  return html`<form class="form-section venue-alerts" id="venue-${v.id}" method="post" action="/account/notifications/venues/${v.id}" novalidate data-venue-alerts="${v.id}">
    ${csrfInput(ctx)}
    <h3 class="h3">${v.name}</h3>
    <p class="muted">${v.alerts_on ? (v.alerts_paused ? "Touring alerts are paused for this space." : "Touring alerts are on for this space.") : "Touring alerts are off for this space."}</p>
    ${errorSummary(errors)}
    ${checkField({ name: "alerts_on", label: "Alert me when artists pass through", checked: val.alerts_on })}
    ${choiceGroup({ name: "alert_radius", legend: "How close", options: Object.fromEntries(ALERT_RADII.map((r) => [r, `Within ${r} miles`])), value: val.alert_radius, tone: "tone-venue" })}
    <details class="genre-pick"${errors.alert_genres ? raw(" open") : ""}><summary>Genres: ${picked ? `${picked} picked` : "all genres"}</summary>
      ${choiceGroup({ name: "alert_genres", legend: "Only these genres", options: genreOptions(), value: val.alert_genres, type: "checkbox", hint: "Leave all unchecked to hear about everyone.", error: errors.alert_genres, tone: "tone-venue" })}
    </details>
    ${checkField({ name: "alerts_paused", label: "Pause alerts for now", checked: val.alerts_paused })}
    <p><button class="btn btn-primary" type="submit">Save alerts for ${v.name}</button></p>
  </form>`;
}

async function settingsPage(ctx, { venueErrors = null, status = 200 } = {}) {
  const u = ctx.user;
  const venues = await myVenues(ctx.env, u.id);
  const body = html`<section class="wrap narrow section">
    <h1 class="h1">Notifications</h1>
    <p class="lead lead-sm">Choose which emails Pocket Venues sends you. They never include a note, an address or anyone's contact details.</p>
    <form class="form-section stack" method="post" action="/account/notifications" novalidate data-email-switches>
      ${csrfInput(ctx)}
      <h2 class="h3">Emails</h2>
      ${EMAIL_SWITCHES.map((sw) => switchRow(sw, u[sw.key] !== 0))}
      <p><button class="btn btn-primary" type="submit">Save email choices</button></p>
    </form>
    <section aria-labelledby="ta-h">
      <h2 class="h3 section-h" id="ta-h">${icon("bell")}Touring alerts</h2>
      ${venues.length
        ? html`<p class="muted">Each of your spaces has its own alerts. The digest above only lists spaces with alerts on.</p>
          ${venues.map((v) => venueBlock(ctx, v, venueErrors && venueErrors.id === v.id ? venueErrors : {}))}`
        : html`<p class="muted">Touring alerts are for spaces. <a href="/dashboard/venues/new">List your space</a> to hear when artists pass near you.</p>`}
    </section>
  </section>`;
  return page(ctx, { title: "Notifications", body, noindex: true, status });
}

export async function notificationsPage(ctx) {
  requireUser(ctx);
  return settingsPage(ctx);
}

export async function notificationsSave(ctx) {
  const form = await mutation(ctx);
  const f = new Fields(form);
  const vals = EMAIL_SWITCHES.map((sw) => (f.bool(sw.key) ? 1 : 0));
  await ctx.env.DB.prepare(`UPDATE users SET ${EMAIL_SWITCHES.map((sw) => `${sw.key} = ?`).join(", ")} WHERE id = ?`).bind(...vals, ctx.user.id).run();
  return redirect("/account/notifications?notice=notifications_saved");
}

/** One venue's alert controls, read exactly as the venue editor reads them. */
export async function venueAlertsSave(ctx) {
  const form = await mutation(ctx);
  const id = idParam(ctx.params.id);
  const v = id && (await ownedVenue(ctx.env, id, ctx.user.id));
  if (!v) return notFound(ctx);
  const f = new Fields(form);
  const alerts_on = f.bool("alerts_on");
  const alert_radius = Number(f.choice("alert_radius", Object.fromEntries(ALERT_RADII.map((r) => [r, 1])), "50"));
  const alert_genres = f.multi("alert_genres", GENRE_SET, { max: 24 });
  const alerts_paused = f.bool("alerts_paused");
  if (!f.ok) {
    return settingsPage(ctx, {
      venueErrors: { id: v.id, errors: f.errors, values: { alerts_on, alert_radius: String(alert_radius), alert_genres: f.values.alert_genres, alerts_paused } },
      status: 422,
    });
  }
  await ctx.env.DB.prepare(`UPDATE venues SET alerts_on = ?, alert_radius = ?, alert_genres = ?, alerts_paused = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
    .bind(alerts_on, alert_radius, JSON.stringify(alert_genres), alerts_paused, nowIso(), v.id, ctx.user.id).run();
  await computeAlerts(ctx.env, { venueId: v.id });
  return redirect(`/account/notifications?notice=alerts_saved#venue-${v.id}`);
}

// ---- the hub (plan 6.7) ----
const chevron = icon("arrow", "row-chevron");

export async function accountPage(ctx) {
  const u = requireUser(ctx);
  const n = (await ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM blocks WHERE blocker_user_id = ?`).bind(u.id).first())?.n || 0;
  const row = (href, title, value) => html`<li><a class="settings-row" href="${href}"><span class="settings-title">${title}</span><span class="settings-value muted">${value}</span>${chevron}</a></li>`;
  const body = html`<section class="wrap narrow section">
    <h1 class="h1">Account</h1>
    <p class="lead lead-sm">Your details and choices, one screen each.</p>
    <ul class="settings-list" data-account-list>
      ${row("/account/name", "Name", u.display_name || "Add your name")}
      <li class="settings-row is-locked" data-locked="email"><span class="settings-title">Email</span><span class="settings-value">${u.email}</span><span class="settings-lock muted">${icon("lock")}Write to us to change it</span></li>
      ${row("/account/notifications", "Notifications", "Emails and touring alerts")}
      ${row("/account/blocked", "Blocked people", n ? `${n} blocked` : "No one blocked")}
      <li class="settings-row settings-signout"><form class="inline" method="post" action="/signout">${csrfInput(ctx)}<button class="btn btn-link" type="submit">Sign out</button></form></li>
    </ul>
  </section>`;
  return page(ctx, { title: "Account", body, noindex: true });
}

// ---- name ----
function nameView(ctx, values = {}, errors = {}) {
  const body = html`<section class="wrap narrow section">
    <p class="muted"><a href="/account">Back to Account</a></p>
    <h1 class="h1">Name</h1>
    <form class="form-section stack" method="post" action="/account/name" novalidate>
      ${csrfInput(ctx)}
      ${errorSummary(errors)}
      ${textField({ name: "display_name", label: "What should people call you?", value: values.display_name ?? ctx.user.display_name ?? "", autocomplete: "name", required: true, maxlength: 60, error: errors.display_name, hint: "Your first name is fine. Hosts show up as Hosted by and your first name." })}
      <p><button class="btn btn-primary" type="submit">Save name</button></p>
    </form>
  </section>`;
  return page(ctx, { title: "Name", body, noindex: true, status: Object.keys(errors).length ? 422 : 200 });
}

export async function namePage(ctx) {
  requireUser(ctx);
  return nameView(ctx);
}

/** The display name lives in users.display_name, the same column /welcome sets, with the same 2 to 60 character check. */
export async function nameSave(ctx) {
  const form = await mutation(ctx);
  const f = new Fields(form);
  const name = f.text("display_name", { label: "your name", min: 2, max: 60, required: true });
  if (!f.ok) return nameView(ctx, f.values, f.errors);
  await ctx.env.DB.prepare(`UPDATE users SET display_name = ? WHERE id = ?`).bind(name, ctx.user.id).run();
  return redirect("/account?notice=name_saved");
}

// ---- blocked people ----
export async function blockedPage(ctx) {
  const u = requireUser(ctx);
  const { results } = await ctx.env.DB.prepare(
    `SELECT b.blocked_user_id AS id, u.display_name AS name FROM blocks b JOIN users u ON u.id = b.blocked_user_id
     WHERE b.blocker_user_id = ? ORDER BY b.created_at DESC, b.blocked_user_id DESC`
  ).bind(u.id).all();
  const body = html`<section class="wrap narrow section">
    <p class="muted"><a href="/account">Back to Account</a></p>
    <h1 class="h1">Blocked people</h1>
    <p class="lead lead-sm">People you blocked cannot send you hellos, and they stay out of your alerts. Unblocking lets them find you again.</p>
    ${results.length
      ? html`<ul class="settings-list" data-blocked-list>${results.map((b) => html`<li class="settings-row" data-blocked="${b.id}"><span class="settings-title">${b.name || "A member"}</span>
          <form class="inline" method="post" action="/account/blocked/${b.id}/unblock">${csrfInput(ctx)}<button class="btn btn-quiet" type="submit" aria-label="Unblock ${b.name || "this member"}">Unblock</button></form></li>`)}</ul>`
      : emptyState({ title: "You have not blocked anyone", text: "People you block show up here, and you can unblock them. You can block someone from the hello page.", attrs: "data-blocked-empty", action: html`<a class="btn btn-primary" href="/account">Back to Account</a>` })}
  </section>`;
  return page(ctx, { title: "Blocked people", body, noindex: true });
}

/** Unblock removes only a row whose blocker is the signed-in member. The blocker never comes from the request, only the blocked id in the path. */
export async function unblock(ctx) {
  await mutation(ctx);
  const id = idParam(ctx.params.id);
  if (!id) return notFound(ctx);
  const res = await ctx.env.DB.prepare(`DELETE FROM blocks WHERE blocker_user_id = ? AND blocked_user_id = ?`).bind(ctx.user.id, id).run();
  return redirect(res.meta?.changes ? "/account/blocked?notice=unblocked" : "/account/blocked");
}
