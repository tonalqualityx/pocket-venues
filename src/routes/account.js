// Notification settings (plan 6.6): /account/notifications. One switch per email, each with one sentence, then one block per
// venue with its touring alert controls (the same fields as the venue editor, saved the same way and reconciled at once).
import { html, raw } from "../lib/html.js";
import { redirect } from "../lib/http.js";
import { nowIso } from "../lib/dates.js";
import { ALERT_RADII, GENRE_SET } from "../lib/options.js";
import { Fields } from "../lib/validate.js";
import { computeAlerts } from "../lib/alerts.js";
import { myVenues, ownedVenue } from "../lib/queries.js";
import { page, notFound } from "../views/layout.js";
import { csrfInput, checkField, choiceGroup, genreOptions, errorSummary, icon } from "../views/components.js";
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
    <p><button class="btn btn-primary btn-pine" type="submit">Save alerts for ${v.name}</button></p>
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
      <h2 class="h2" id="ta-h">${icon("bell")}Touring alerts</h2>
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
