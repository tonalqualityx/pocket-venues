import { html, raw } from "../lib/html.js";
import { redirect } from "../lib/http.js";
import { nowIso, fmtRange, weekStart, fmtDay, today } from "../lib/dates.js";
import { computeAlerts, alertFeed } from "../lib/alerts.js";
import { label, LINEUPS, VENUE_TYPES, DRAW, TOUR_NEEDS, ARTIST_PAY } from "../lib/options.js";
import { myArtists, myVenues, upcomingTours, ownedVenue } from "../lib/queries.js";
import { wordCount } from "../lib/validate.js";
import { page, notFound } from "../views/layout.js";
import { artistMedia, venueMedia, icon, demoBadge, csrfInput, emptyState, genreChips } from "../views/components.js";
import { artistArt } from "../lib/art.js";
import { mutation, requireUser, idParam } from "./util.js";

function artistChecklist(a, tours) {
  return [
    { done: !!a.image_id, text: "Add a photo", href: `/dashboard/artists/${a.id}/edit#photo` },
    { done: wordCount(a.bio) >= 40, text: "Write a bio of at least 40 words", href: `/dashboard/artists/${a.id}/edit` },
    { done: a.embeds.length > 0, text: "Add a song to listen to", href: `/dashboard/artists/${a.id}/edit` },
    { done: !!(a.website || a.social), text: "Add a website or social link", href: `/dashboard/artists/${a.id}/edit` },
    { done: tours.length > 0, text: "Post a passing through tour", href: `/dashboard/tours/new?artist=${a.id}` },
  ];
}
function venueChecklist(v) {
  return [
    { done: !!v.image_id, text: "Add a photo", href: `/dashboard/venues/${v.id}/edit#photo` },
    { done: wordCount(v.description) >= 40, text: "Describe your space in at least 40 words", href: `/dashboard/venues/${v.id}/edit` },
    { done: !!v.access_note, text: "Add an access note", href: `/dashboard/venues/${v.id}/edit` },
    { done: v.offers.length > 0, text: "Tell artists what you offer", href: `/dashboard/venues/${v.id}/edit` },
    { done: !!v.alerts_on, text: "Turn on touring alerts", href: `/dashboard/venues/${v.id}/edit` },
  ];
}

const statusBadge = (row) => (row.admin_hidden ? html`<span class="badge badge-warn">Hidden by a moderator</span>` : row.status === "active" ? html`<span class="badge badge-live">Live</span>` : html`<span class="badge badge-muted">Hidden</span>`);

function checklist(items) {
  const n = items.filter((i) => i.done).length;
  return html`<div class="complete"><p class="complete-label" id="cl">${n} of ${items.length} done</p><progress class="meter" max="${items.length}" value="${n}" aria-labelledby="cl"></progress>
    <ul class="checklist">${items.map((i) => html`<li class="${i.done ? "is-done" : ""}">${icon(i.done ? "check" : "plus")}${i.done ? html`<span>${i.text}</span>` : html`<a href="${i.href}">${i.text}</a>`}</li>`)}</ul></div>`;
}

function hideForm(ctx, kind, row) {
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
    panel = emptyState({
      title: "Your profile is not live yet",
      text: "Make one for the music you play, one for a room you host, or both. It takes about five minutes.",
      action: html`<p><a class="btn btn-primary" href="/dashboard/artists/new">${icon("music")}I play music</a> <a class="btn btn-primary btn-pine" href="/dashboard/venues/new">${icon("home")}I have a room</a></p>`,
    });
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
          ${tours.length ? html`<ul class="tourlist">${tours.map((t) => html`<li><div><p><a href="/t/${t.id}"><strong>${t.title}</strong></a> ${t.status === "live" ? "" : html`<span class="badge badge-muted">Hidden</span>`}</p><p class="muted small">${t.upcoming ? `${t.upcoming} upcoming ${t.upcoming === 1 ? "stop" : "stops"}, first ${fmtDay(t.first_from)}` : "All dates have passed"}</p></div><a class="btn btn-ghost" href="/dashboard/tours/${t.id}/edit">Edit</a></li>`)}</ul>` : html`<p class="muted">Going on the road? Post your dates and venues near your route get a heads up.</p>`}
          <p><a class="btn btn-tour" href="/dashboard/tours/new?artist=${a.id}">${icon("plus")}Post a tour</a></p>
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
            : html`<p class="muted">Get a heads up when an artist is passing near you. You choose how close and which genres.</p><p><a class="btn btn-primary btn-pine" href="/dashboard/venues/${v.id}/edit#alerts">Turn on alerts</a></p>`}
        </section>
      </div></article>`;
  }

  const body = html`<section class="wrap section dash">
    <h1 class="h1">Hi ${first}</h1>
    ${all.length ? html`<nav class="switcher" aria-label="Your profiles"><ul>
      ${all.map((p) => html`<li><a class="avatar-chip avatar-${p.kind === "a" ? "artist" : "venue"}" href="/dashboard?profile=${p.kind}:${p.row.id}" ${p === cur ? raw('aria-current="true"') : ""}><span class="avatar-art">${p.kind === "a" ? artistArt(p.row.name) : venueMedia(p.row)}</span><span class="avatar-text"><span class="avatar-name">${p.row.name}</span><span class="avatar-kind">${p.kind === "a" ? "Artist" : "Venue"}</span></span></a></li>`)}
      <li><a class="avatar-chip avatar-add" href="/dashboard/artists/new">${icon("plus")}<span class="avatar-text"><span class="avatar-name">Artist profile</span><span class="avatar-kind">Add</span></span></a></li>
      <li><a class="avatar-chip avatar-add" href="/dashboard/venues/new">${icon("plus")}<span class="avatar-text"><span class="avatar-name">Venue</span><span class="avatar-kind">Add</span></span></a></li>
    </ul></nav>` : ""}
    ${panel}
    ${all.length ? html`<div class="quicklinks"><a class="quick" href="/dashboard/hellos">${icon("mail")}<span><strong>Hellos</strong><span class="muted">Notes from people who want to connect</span></span></a><a class="quick" href="/dashboard/alerts">${icon("bell")}<span><strong>Touring alerts</strong><span class="muted">Artists passing near your spaces</span></span></a><a class="quick" href="/safety">${icon("shield")}<span><strong>Safety guide</strong><span class="muted">Before you meet anyone</span></span></a></div>` : ""}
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
  if (!paused && v.alerts_on) await computeAlerts(ctx.env, { venueId: v.id });
  return redirect(`/dashboard?profile=v:${v.id}&notice=${paused ? "paused" : "resumed"}`);
}

// ---------------- alerts ----------------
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

  const weeks = new Map();
  for (const a of feed) {
    const k = weekStart(a.date_from);
    if (!weeks.has(k)) weeks.set(k, []);
    weeks.get(k).push(a);
  }
  const t0 = weekStart(today());
  const row = (a) => html`<article class="alert-row ${a.seen_at ? "" : "is-new"}">
    <div class="alert-art">${artistArt(a.artist_name)}</div>
    <div class="alert-main">
      <h3 class="alert-title"><a href="/a/${a.artist_slug}">${a.artist_name}</a>${a.seen_at ? "" : html` <span class="badge badge-tour">New</span>`}${a.artist_demo ? html` ${demoBadge()}` : ""}</h3>
      <p class="alert-line">Near <strong>${a.stop_place}, ${a.stop_state}</strong> · ${fmtRange(a.date_from, a.date_to)} · ${a.distance_mi} mi from ${a.venue_name}</p>
      <p class="alert-sub muted"><a href="/t/${a.tour_id}">${a.tour_title}</a> · ${label(DRAW, a.draw)} · ${label(LINEUPS, a.ask_lineup)}${a.needs.length ? ` · needs ${a.needs.map((n) => label(TOUR_NEEDS, n).toLowerCase()).join(", ")}` : ""}</p>
      ${genreChips(a.genres, "artist", 3)}
    </div>
    <div class="alert-actions">
      ${a.responded_at ? html`<span class="badge badge-live">${icon("check")}You said hello</span>` : html`<a class="btn btn-primary btn-pine" href="/hello/new?to=a:${a.artist_slug}&amp;from=v:${a.venue_slug}&amp;alert=${a.id}">Interested</a>`}
      <form method="post" action="/dashboard/alerts/${a.id}/dismiss" class="inline">${csrfInput(ctx)}<button class="btn btn-ghost" type="submit">Not this time</button></form>
      <form method="post" action="/dashboard/alerts/${a.id}/mute" class="inline">${csrfInput(ctx)}<button class="btn btn-link" type="submit">Mute ${a.artist_name}</button></form>
    </div>
  </article>`;

  const body = html`<section class="wrap section">
    <h1 class="h1">Touring alerts</h1>
    <p class="lead lead-sm">Artists passing through near your space. Say hello to the ones you like. Artists never see who was alerted.</p>
    ${venues.length > 1 ? html`<nav class="switcher switcher-sm" aria-label="Filter by space"><ul><li><a class="avatar-chip" href="/dashboard/alerts" ${!pick ? raw('aria-current="true"') : ""}><span class="avatar-text"><span class="avatar-name">All spaces</span></span></a></li>${venues.map((v) => html`<li><a class="avatar-chip" href="/dashboard/alerts?venue=${v.id}" ${pick?.id === v.id ? raw('aria-current="true"') : ""}><span class="avatar-text"><span class="avatar-name">${v.name}</span></span></a></li>`)}</ul></nav>` : ""}
    ${alertVenues.length
      ? html`<ul class="alert-settings">${alertVenues.map((v) => html`<li><span><strong>${v.name}</strong> · ${v.alerts_paused ? "paused" : "on"} · within ${v.alert_radius} miles${v.alert_genres.length ? ` · ${v.alert_genres.slice(0, 3).join(", ")}${v.alert_genres.length > 3 ? " +" + (v.alert_genres.length - 3) : ""}` : " · all genres"}</span>
          <span class="alert-set-actions"><form class="inline" method="post" action="/dashboard/venues/${v.id}/pause">${csrfInput(ctx)}<input type="hidden" name="paused" value="${v.alerts_paused ? "0" : "1"}"><button class="btn btn-link" type="submit">${v.alerts_paused ? "Resume" : "Pause"}</button></form><a class="btn btn-link" href="/dashboard/venues/${v.id}/edit#alerts">Settings</a></span></li>`)}</ul>`
      : html`<div class="coach">${icon("bell")}<div><h2 class="h4">Get notified when artists pass near you</h2><p>Turn on touring alerts for a space and we will tell you when someone is on the road nearby. You pick the distance and genres.</p>${venues.length ? html`<p><a class="btn btn-primary btn-pine" href="/dashboard/venues/${venues[0].id}/edit#alerts">Turn on alerts</a></p>` : html`<p><a class="btn btn-primary btn-pine" href="/dashboard/venues/new">List your space first</a></p>`}</div></div>`}
    ${feed.length
      ? [...weeks.entries()].map(([k, items]) => html`<section class="alert-week" aria-labelledby="w-${k}"><h2 class="h4 week-h" id="w-${k}">${k === t0 ? "This week" : `Week of ${fmtDay(k)}`}</h2>${items.map(row)}</section>`)
      : alertVenues.length
        ? emptyState({ title: "No one is passing through yet", text: "Artists post their routes here. When someone plans a stop near you, it shows up in this list and in a daily email." })
        : ""}
  </section>`;
  return page(ctx, { title: "Touring alerts", body, noindex: true });
}

async function ownedAlert(ctx, id) {
  return ctx.env.DB.prepare(`SELECT al.id, al.venue_id, al.artist_id FROM tour_alerts al JOIN venues v ON v.id = al.venue_id WHERE al.id = ? AND v.user_id = ?`).bind(id, ctx.user.id).first();
}

export async function alertDismiss(ctx) {
  await mutation(ctx);
  const id = idParam(ctx.params.id);
  const al = id && (await ownedAlert(ctx, id));
  if (!al) return notFound(ctx);
  await ctx.env.DB.prepare(`UPDATE tour_alerts SET dismissed_at = ? WHERE id = ?`).bind(nowIso(), al.id).run();
  return redirect("/dashboard/alerts?notice=dismissed");
}

export async function alertMute(ctx) {
  await mutation(ctx);
  const id = idParam(ctx.params.id);
  const al = id && (await ownedAlert(ctx, id));
  if (!al) return notFound(ctx);
  await ctx.env.DB.prepare(`INSERT OR IGNORE INTO alert_mutes (venue_id, artist_id, created_at) VALUES (?,?,?)`).bind(al.venue_id, al.artist_id, nowIso()).run();
  return redirect("/dashboard/alerts?notice=muted");
}
