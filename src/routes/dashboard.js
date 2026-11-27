import { html, raw } from "../lib/html.js";
import { redirect } from "../lib/http.js";
import { nowIso, fmtRange, weekStart, fmtDay, today } from "../lib/dates.js";
import { computeAlerts, alertFeed, groupByTour, unseenAlertCount } from "../lib/alerts.js";
import { label, LINEUPS, VENUE_TYPES, DRAW, TOUR_NEEDS, ARTIST_PAY } from "../lib/options.js";
import { myArtists, myVenues, upcomingTours, ownedVenue } from "../lib/queries.js";
import { wordCount } from "../lib/validate.js";
import { page, notFound } from "../views/layout.js";
import { artistMedia, venueMedia, icon, demoBadge, csrfInput, emptyState, genreChips } from "../views/components.js";
import { artistArt } from "../lib/art.js";
import { inviteOnly, invitesLeft } from "../lib/invites.js";
import { mutation, requireUser, idParam } from "./util.js";
import { dashboardWaiting } from "./hellos.js";
import { tabUrl } from "../lib/tabs.js";

export function artistChecklist(a, tours) {
  return [
    { done: !!a.image_id, text: "Add a photo", href: `${tabUrl("artist", a.id, "basics")}#photo` },
    { done: wordCount(a.bio) >= 40, text: "Write a bio of at least 40 words", href: tabUrl("artist", a.id, "basics") },
    { done: a.embeds.length > 0, text: "Add a song to listen to", href: tabUrl("artist", a.id, "music") },
    { done: !!(a.website || a.social), text: "Add a website or social link", href: tabUrl("artist", a.id, "music") },
    { done: tours.length > 0, text: "Post a passing through tour", href: `${tabUrl("artist", a.id, "shows")}#tours` },
  ];
}
export function venueChecklist(v) {
  return [
    { done: !!v.image_id, text: "Add a photo", href: `${tabUrl("venue", v.id, "basics")}#photo` },
    { done: wordCount(v.description) >= 40, text: "Describe your space in at least 40 words", href: tabUrl("venue", v.id, "basics") },
    { done: !!v.access_note, text: "Add an access note", href: tabUrl("venue", v.id, "space") },
    { done: v.offers.length > 0, text: "Tell artists what you offer", href: tabUrl("venue", v.id, "space") },
    { done: !!v.alerts_on, text: "Turn on touring alerts", href: tabUrl("venue", v.id, "alerts") },
  ];
}

const statusBadge = (row) => (row.admin_hidden ? html`<span class="badge badge-warn">Hidden by a moderator</span>` : row.status === "draft" ? html`<span class="badge badge-muted">Draft, only you can see it</span>` : row.status === "active" ? html`<span class="badge badge-live">Live</span>` : html`<span class="badge badge-muted">Hidden</span>`);

function checklist(items) {
  const n = items.filter((i) => i.done).length;
  return html`<div class="complete"><p class="complete-label" id="cl">${n} of ${items.length} done</p><progress class="meter" max="${items.length}" value="${n}" aria-labelledby="cl"></progress>
    <ul class="checklist">${items.map((i) => html`<li class="${i.done ? "is-done" : ""}">${icon(i.done ? "check" : "plus")}<a href="${i.href}">${i.text}</a></li>`)}</ul></div>`;
}

function hideForm(ctx, kind, row) {
  // A draft is published by the onboarding safety step, so it gets a link there instead of a show or hide button.
  if (row.status === "draft") return html`<a class="btn btn-ghost" href="/welcome/${kind}/${row.id}/preview">Finish and publish</a>`;
  const next = row.status === "active" ? "hidden" : "active";
  return html`<form class="inline" method="post" action="/dashboard/${kind}s/${row.id}/hide">${csrfInput(ctx)}<input type="hidden" name="status" value="${next}"><button class="btn btn-ghost" type="submit">${next === "hidden" ? "Hide from search" : "Show in search"}</button></form>`;
}

export async function dashboardPage(ctx) {
  requireUser(ctx);
  const [artists, venues] = await Promise.all([myArtists(ctx.env, ctx.user.id), myVenues(ctx.env, ctx.user.id)]);
  const all = [...artists.map((a) => ({ kind: "a", row: a })), ...venues.map((v) => ({ kind: "v", row: v }))];
  const want = ctx.url.searchParams.get("profile") || "";
  const cur = all.find((p) => `${p.kind}:${p.row.id}` === want) || all[0] || null;
  const first = String(ctx.user.display_name || "there").split(" ")[0];

  let panel = html``;
  if (!all.length) {
    panel = html``; // the welcome card carries the two make-a-profile buttons
  } else if (cur.kind === "a") {
    const a = cur.row;
    const tours = await upcomingTours(ctx.env, a.id, { includeHidden: true });
    panel = html`<article class="panel panel-artist" aria-labelledby="pn">
      <div class="panel-head"><div class="panel-art">${artistMedia(a)}</div>
        <div class="panel-title"><p class="eyebrow">Artist profile ${a.is_demo ? demoBadge() : ""}</p><h2 class="h2" id="pn">${a.name}</h2><p class="muted">${a.place_name}, ${a.place_state} · ${label(LINEUPS, a.lineup)}</p><p>${statusBadge(a)}</p></div></div>
      <div class="panel-actions"><a class="btn btn-primary" href="/a/${a.slug}">View public page</a><a class="btn btn-ghost" href="/dashboard/artists/${a.id}/edit">Edit profile</a>${hideForm(ctx, "artist", a)}</div>
      <div class="panel-grid">
        <section aria-labelledby="cl-h"><h3 class="h4" id="cl-h">Make it stronger</h3>${checklist(artistChecklist(a, tours))}</section>
        <section aria-labelledby="tr-h"><h3 class="h4" id="tr-h">${icon("calendar")}Passing through</h3>
          ${tours.length
            ? html`<ul class="tourlist">${tours.map((t) => html`<li><div><p><a href="/t/${t.id}"><strong>${t.title}</strong></a> ${t.status === "live" ? "" : html`<span class="badge badge-muted">Hidden</span>`}</p><p class="muted small">${t.upcoming ? `${t.upcoming} upcoming ${t.upcoming === 1 ? "stop" : "stops"}, first ${fmtDay(t.first_from)}` : "All dates have passed"}</p></div><a class="btn btn-ghost" href="/dashboard/tours/${t.id}/edit">Edit</a></li>`)}</ul>
              <p><a class="btn btn-tour" href="/dashboard/tours/new?artist=${a.id}">${icon("plus")}Post a tour</a></p>`
            : emptyState({ title: "No tours posted", text: "Going on the road? Post your dates and venues near your route get a heads up.", action: html`<a class="btn btn-primary" href="/dashboard/tours/new?artist=${a.id}">Post a tour</a>` })}
        </section>
      </div></article>`;
  } else {
    const v = cur.row;
    panel = html`<article class="panel panel-venue" aria-labelledby="pn">
      <div class="panel-head"><div class="panel-art panel-art-v">${venueMedia(v)}</div>
        <div class="panel-title"><p class="eyebrow eyebrow-venue">${label(VENUE_TYPES, v.type)} ${v.is_demo ? demoBadge() : ""}</p><h2 class="h2" id="pn">${v.name}</h2><p class="muted">${v.place_name}, ${v.place_state}</p><p>${statusBadge(v)}</p></div></div>
      <div class="panel-actions"><a class="btn btn-primary btn-pine" href="/v/${v.slug}">View public page</a><a class="btn btn-ghost" href="/dashboard/venues/${v.id}/edit">Edit space</a>${hideForm(ctx, "venue", v)}</div>
      <div class="panel-grid">
        <section aria-labelledby="cl-h"><h3 class="h4" id="cl-h">Make it stronger</h3>${checklist(venueChecklist(v))}</section>
        <section aria-labelledby="al-h"><h3 class="h4" id="al-h">${icon("bell")}Touring alerts</h3>
          ${v.alerts_on
            ? html`<p>${v.alerts_paused ? html`<span class="badge badge-muted">Paused</span>` : html`<span class="badge badge-live">On</span>`} Artists passing within <strong>${v.alert_radius} miles</strong>${v.alert_genres.length ? html` who play ${v.alert_genres.slice(0, 4).join(", ")}${v.alert_genres.length > 4 ? " and more" : ""}` : ""}.</p>
              <p><a class="btn btn-primary btn-pine" href="/dashboard/alerts?venue=${v.id}">See alerts</a>
              <form class="inline" method="post" action="/dashboard/venues/${v.id}/pause">${csrfInput(ctx)}<input type="hidden" name="paused" value="${v.alerts_paused ? "0" : "1"}"><button class="btn btn-ghost" type="submit">${v.alerts_paused ? "Resume alerts" : "Pause alerts"}</button></form></p>`
            : html`<p class="muted">Get a heads up when an artist is passing near you. You choose how close and which genres.</p><p><a class="btn btn-primary btn-pine" href="${tabUrl("venue", v.id, "alerts")}">Turn on alerts</a></p>`}
        </section>
      </div></article>`;
  }

  // Waiting for you (plan 6.2): up to three received hellos, answered on the row.
  const waiting = await dashboardWaiting(ctx);

  // Tiles: unseen alerts (venue owners only, the nav's rule) and invites left (only while invite-only is in force).
  const invOn = inviteOnly(ctx.env, ctx.settings);
  const left = invOn ? await invitesLeft(ctx.env, ctx.user, ctx.settings) : null;
  const tiles = [];
  if (venues.length) {
    const n = await unseenAlertCount(ctx.env, ctx.user.id);
    tiles.push(html`<li><a class="tile" href="/dashboard/alerts">${icon("bell")}<span><span class="tile-n">${n}</span><span class="tile-l">New touring alerts</span></span></a></li>`);
  }
  if (invOn) {
    const paused = ctx.user.can_invite === 0;
    const n = paused ? "Paused" : left === null ? "No limit" : left;
    const l = paused ? "Inviting is paused on your account" : left === null ? "Invites: bring in people you would vouch for" : left === 1 ? "Invite left" : "Invites left";
    tiles.push(html`<li><a class="tile" href="/invites">${icon("plus")}<span><span class="tile-n">${n}</span><span class="tile-l">${l}</span></span></a></li>`);
  }

  // Welcome card: each step shows only until it is done; the card goes when none are left.
  const steps = [];
  if (!all.length) {
    steps.push(html`<li class="step-first"><span class="step-text">${icon("plus")}<strong>Make a profile</strong></span><span class="step-buttons"><a class="btn btn-primary" href="/dashboard/artists/new">${icon("music")}I play music</a> <a class="btn btn-primary btn-pine" href="/dashboard/venues/new">${icon("home")}I have a room</a></span></li>`);
  } else {
    // Done once any profile has a photo; until then, link to the first profile.
    const hasPhoto = artists.some((a) => a.image_id) || venues.some((v) => v.image_id);
    if (!hasPhoto) {
      const href = artists.length ? `/dashboard/artists/${artists[0].id}/edit#photo` : `/dashboard/venues/${venues[0].id}/edit#photo`;
      steps.push(html`<li>${icon("plus")}<a href="${href}">Add a photo</a></li>`);
    }
    const hasTrack = artists.some((a) => a.embeds.length > 0) || venues.some((v) => v.alerts_on);
    if (!hasTrack) {
      const art = artists[0];
      const ven = venues[0];
      const trackLink = art ? html`<a href="${tabUrl("artist", art.id, "music")}">${ven ? "Add a track" : "Add a track to listen to"}</a>` : "";
      const alertsLink = ven ? html`<a href="${tabUrl("venue", ven.id, "alerts")}">${art ? "turn on touring alerts" : "Turn on touring alerts"}</a>` : "";
      steps.push(html`<li>${icon("plus")}<span>${trackLink}${art && ven ? " or " : ""}${alertsLink}</span></li>`);
    }
    if (invOn && ctx.user.can_invite !== 0 && (left === null || left > 0)) {
      const made = await ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM invites WHERE inviter_user_id = ?`).bind(ctx.user.id).first();
      if (!made?.n) steps.push(html`<li>${icon("plus")}<a href="/invites">Invite someone you would vouch for</a></li>`);
    }
  }
  const welcome = steps.length ? html`<section class="welcome-card" aria-labelledby="wc-h"><h2 class="h3" id="wc-h">Getting started</h2><ul class="steps">${steps}</ul></section>` : "";

  const body = html`<section class="wrap section dash">
    <h1 class="h1">Hi ${first}</h1>
    ${waiting}
    ${tiles.length ? html`<ul class="tiles" aria-label="At a glance">${tiles}</ul>` : ""}
    ${welcome}
    ${all.length ? html`<nav class="switcher" aria-label="Your profiles"><ul>
      ${all.map((p) => html`<li><a class="avatar-chip avatar-${p.kind === "a" ? "artist" : "venue"}" href="/dashboard?profile=${p.kind}:${p.row.id}" ${p === cur ? raw('aria-current="true"') : ""}><span class="avatar-art">${p.kind === "a" ? artistArt(p.row.name) : venueMedia(p.row)}</span><span class="avatar-text"><span class="avatar-name">${p.row.name}</span><span class="avatar-kind">${p.kind === "a" ? "Artist" : "Venue"}</span></span></a></li>`)}
      <li><a class="avatar-chip avatar-add" href="/dashboard/artists/new">${icon("plus")}<span class="avatar-text"><span class="avatar-name">Artist profile</span><span class="avatar-kind">Add</span></span></a></li>
      <li><a class="avatar-chip avatar-add" href="/dashboard/venues/new">${icon("plus")}<span class="avatar-text"><span class="avatar-name">Venue</span><span class="avatar-kind">Add</span></span></a></li>
    </ul></nav>` : ""}
    ${panel}
    <p class="dash-safety"><a class="quick" href="/safety">${icon("shield")}<span><strong>Safety guide</strong><span class="muted">Before you meet anyone</span></span></a></p>
  </section>`;
  return page(ctx, { title: "Dashboard", body, noindex: true });
}

export async function venuePause(ctx) {
  const form = await mutation(ctx);
  const id = idParam(ctx.params.id);
  const v = id && (await ownedVenue(ctx.env, id, ctx.user.id));
  if (!v) return notFound(ctx);
  const paused = form.get("paused") === "1" ? 1 : 0;
  await ctx.env.DB.prepare(`UPDATE venues SET alerts_paused = ?, updated_at = ? WHERE id = ? AND user_id = ?`).bind(paused, nowIso(), v.id, ctx.user.id).run();
  await computeAlerts(ctx.env, { venueId: v.id });
  return redirect(`/dashboard?profile=v:${v.id}&notice=${paused ? "paused" : "resumed"}`);
}

// ---------------- alerts ----------------
const ALERT_PAGE = 20; // tour cards per page

export async function alertsPage(ctx) {
  requireUser(ctx);
  const venues = await myVenues(ctx.env, ctx.user.id);
  const alertVenues = venues.filter((v) => v.alerts_on);
  const pick = venues.find((v) => v.id === idParam(ctx.url.searchParams.get("venue")));
  const feed = await alertFeed(ctx.env, ctx.user.id, pick ? pick.id : null);
  if (feed.some((x) => !x.seen_at)) {
    const scope = pick ? "user_id = ? AND id = ?" : "user_id = ?";
    await ctx.env.DB.prepare(`UPDATE tour_alerts SET seen_at = ? WHERE seen_at IS NULL AND venue_id IN (SELECT id FROM venues WHERE ${scope})`)
      .bind(nowIso(), ctx.user.id, ...(pick ? [pick.id] : [])).run();
  }

  // One card per artist tour, with the stops near your space(s) listed inside. 20 at a time.
  const all = groupByTour(feed);
  const limit = Math.min(Math.max(parseInt(ctx.url.searchParams.get("limit"), 10) || ALERT_PAGE, ALERT_PAGE), 400);
  const groups = all.slice(0, limit);
  const weeks = new Map();
  for (const g of groups) {
    const k = weekStart(g.date_from);
    if (!weeks.has(k)) weeks.set(k, []);
    weeks.get(k).push(g);
  }
  const t0 = weekStart(today());
  const venueParam = pick ? html`<input type="hidden" name="venue" value="${pick.id}">` : "";
  const STOP_SHOWN = 4;
  const row = (g) => {
    const first = g.stops[0];
    const rest = g.stops.length - STOP_SHOWN;
    return html`<article class="alert-row ${g.unseen ? "is-new" : ""}">
    <div class="alert-art">${artistArt(g.artist_name)}</div>
    <div class="alert-main">
      <h3 class="alert-title"><a href="/a/${g.artist_slug}">${g.artist_name}</a>${g.unseen ? html` <span class="badge badge-tour">New</span>` : ""}${g.artist_demo ? html` ${demoBadge()}` : ""}</h3>
      <p class="alert-sub muted"><a href="/t/${g.tour_id}">${g.tour_title}</a> · ${label(DRAW, g.draw)} · ${label(LINEUPS, g.ask_lineup)}${g.needs.length ? ` · needs ${g.needs.map((n) => label(TOUR_NEEDS, n).toLowerCase()).join(", ")}` : ""}</p>
      <ul class="alert-stops">${g.stops.slice(0, STOP_SHOWN).map((a) => html`<li>Near <strong>${a.stop_place}, ${a.stop_state}</strong> · ${fmtRange(a.date_from, a.date_to)} · ${a.distance_mi} mi from ${a.venue_name}</li>`)}${rest > 0 ? html`<li class="muted">and ${rest} more ${rest === 1 ? "stop" : "stops"} near you</li>` : ""}</ul>
      ${genreChips(g.genres, "artist", 3)}
    </div>
    <div class="alert-actions">
      ${g.responded ? html`<span class="badge badge-live">${icon("check")}You said hello</span>` : html`<a class="btn btn-primary btn-pine" href="/hello/new?to=a:${g.artist_slug}&amp;from=v:${first.venue_slug}&amp;alert=${first.id}">Interested</a>`}
      <form method="post" action="/dashboard/alerts/${first.id}/dismiss" class="inline">${csrfInput(ctx)}${venueParam}<button class="btn btn-ghost" type="submit">Not this time</button></form>
      <form method="post" action="/dashboard/alerts/${first.id}/mute" class="inline">${csrfInput(ctx)}${venueParam}<button class="btn btn-link" type="submit">Mute ${g.artist_name}</button></form>
    </div>
  </article>`;
  };

  const more = all.length > limit ? html`<p class="alert-more"><a class="btn btn-ghost" href="/dashboard/alerts?${pick ? `venue=${pick.id}&amp;` : ""}limit=${limit + ALERT_PAGE}">Show ${Math.min(ALERT_PAGE, all.length - limit)} more</a> <span class="muted small">Showing ${limit} of ${all.length}</span></p>` : "";

  const body = html`<section class="wrap section">
    <h1 class="h1">Touring alerts</h1>
    <p class="lead lead-sm">Artists passing through near your space. Say hello to the ones you like. Artists never see who was alerted.</p>
    ${venues.length > 1 ? html`<nav class="switcher switcher-sm" aria-label="Filter by space"><ul><li><a class="avatar-chip" href="/dashboard/alerts" ${!pick ? raw('aria-current="true"') : ""}><span class="avatar-text"><span class="avatar-name">All spaces</span></span></a></li>${venues.map((v) => html`<li><a class="avatar-chip" href="/dashboard/alerts?venue=${v.id}" ${pick?.id === v.id ? raw('aria-current="true"') : ""}><span class="avatar-text"><span class="avatar-name">${v.name}</span></span></a></li>`)}</ul></nav>` : ""}
    ${setupCard(ctx, venues)}
    ${alertVenues.length
      ? html`<ul class="alert-settings">${alertVenues.map((v) => html`<li><span><strong>${v.name}</strong> · ${v.alerts_paused ? "paused" : "on"} · within ${v.alert_radius} miles${v.alert_genres.length ? ` · ${v.alert_genres.slice(0, 3).join(", ")}${v.alert_genres.length > 3 ? " +" + (v.alert_genres.length - 3) : ""}` : " · all genres"}</span>
          <span class="alert-set-actions"><form class="inline" method="post" action="/dashboard/venues/${v.id}/pause">${csrfInput(ctx)}<input type="hidden" name="paused" value="${v.alerts_paused ? "0" : "1"}"><button class="btn btn-link" type="submit">${v.alerts_paused ? "Resume" : "Pause"}</button></form><a class="btn btn-link" href="/account/notifications#venue-${v.id}">Settings</a></span></li>`)}</ul>`
      : venues.length
        ? (ctx.user.alerts_card_dismissed_at ? emptyState({ title: "Touring alerts are off", text: "Turn them on and artists passing near your space show up here, and in a daily email.", action: html`<a class="btn btn-primary" href="/account/notifications#venue-${venues[0].id}">Turn on touring alerts</a>` }) : "")
        : html`<div class="coach">${icon("bell")}<div><h2 class="h4">Get told when artists pass near you</h2><p>Touring alerts are for spaces. List yours and we will tell you when someone is on the road nearby.</p><p><a class="btn btn-primary btn-pine" href="/dashboard/venues/new">List your space first</a></p></div></div>`}
    ${groups.length
      ? html`${[...weeks.entries()].map(([k, items]) => html`<section class="alert-week" aria-labelledby="w-${k}"><h2 class="h4 week-h" id="w-${k}">${k === t0 ? "This week" : `Week of ${fmtDay(k)}`}</h2>${items.map(row)}</section>`)}${more}`
      : alertVenues.length
        ? emptyState({ title: "No one is passing through yet", text: "Artists post their routes here. When someone plans a stop near you, it shows up in this list and in a daily email.", action: html`<a class="btn btn-primary btn-pine" href="/passing-through">See tours on the road</a>` })
        : ""}
  </section>`;
  return page(ctx, { title: "Touring alerts", body, noindex: true });
}

/**
 * The set-up card (plan 6.5): shown atop the feed while one of the member's venues has touring alerts off, until they close it.
 * One button to the settings (the first such venue's block on /account/notifications) and a close button.
 */
function setupCard(ctx, venues) {
  const off = venues.filter((v) => !v.alerts_on);
  if (!off.length || ctx.user.alerts_card_dismissed_at) return "";
  const text = off.length === venues.length
    ? "Turn on touring alerts and we will tell you when someone is on the road nearby. You pick the distance and the genres."
    : `Touring alerts are off for ${off.length === 1 ? off[0].name : `${off.length} of your spaces`}. Turn them on and we will tell you when someone is on the road nearby.`;
  return html`<aside class="coach setup-card" aria-labelledby="setup-h" data-setup-card>${icon("bell")}<div>
    <h2 class="h4" id="setup-h">Get told when artists pass near you</h2><p>${text}</p>
    <p><a class="btn btn-primary btn-pine" href="/account/notifications#venue-${off[0].id}">Set up touring alerts</a></p></div>
    <form class="setup-close" method="post" action="/dashboard/alerts/setup-card/dismiss">${csrfInput(ctx)}<button class="btn btn-link" type="submit">Dismiss<span class="sr"> the touring alerts card</span></button></form>
  </aside>`;
}

/** Close the set-up card for good. The settings stay one click away in the Me menu. */
export async function alertsCardDismiss(ctx) {
  await mutation(ctx);
  await ctx.env.DB.prepare(`UPDATE users SET alerts_card_dismissed_at = ? WHERE id = ? AND alerts_card_dismissed_at IS NULL`).bind(nowIso(), ctx.user.id).run();
  return redirect("/dashboard/alerts");
}

async function ownedAlert(ctx, id) {
  return ctx.env.DB.prepare(`SELECT al.id, al.venue_id, al.artist_id, al.tour_id FROM tour_alerts al JOIN venues v ON v.id = al.venue_id WHERE al.id = ? AND v.user_id = ?`).bind(id, ctx.user.id).first();
}

/** The venues an action on a card covers: the one the page was filtered to, else all of the owner's. */
async function scopeVenueIds(ctx, form) {
  const want = idParam(form.get("venue"));
  const mine = await ctx.env.DB.prepare(`SELECT id FROM venues WHERE user_id = ?`).bind(ctx.user.id).all();
  const ids = mine.results.map((x) => x.id);
  return want && ids.includes(want) ? [want] : ids;
}

/** Not this time: dismisses the whole tour card, which can hold several stops. */
export async function alertDismiss(ctx) {
  const form = await mutation(ctx);
  const id = idParam(ctx.params.id);
  const al = id && (await ownedAlert(ctx, id));
  if (!al) return notFound(ctx);
  const venueIds = await scopeVenueIds(ctx, form);
  await ctx.env.DB.prepare(`UPDATE tour_alerts SET dismissed_at = ? WHERE tour_id = ? AND dismissed_at IS NULL AND venue_id IN (${venueIds.map(() => "?").join(",")})`)
    .bind(nowIso(), al.tour_id, ...venueIds).run();
  return redirect("/dashboard/alerts?notice=dismissed");
}

/** Mute an artist for the space(s) the card covers. */
export async function alertMute(ctx) {
  const form = await mutation(ctx);
  const id = idParam(ctx.params.id);
  const al = id && (await ownedAlert(ctx, id));
  if (!al) return notFound(ctx);
  const venueIds = await scopeVenueIds(ctx, form);
  await ctx.env.DB.batch(venueIds.map((vid) => ctx.env.DB.prepare(`INSERT OR IGNORE INTO alert_mutes (venue_id, artist_id, created_at) VALUES (?,?,?)`).bind(vid, al.artist_id, nowIso())));
  return redirect("/dashboard/alerts?notice=muted");
}
