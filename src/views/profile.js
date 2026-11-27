import { html, raw, safeHref } from "../lib/html.js";
import { label, MEDIUMS, LINEUPS, SET_LENGTHS, ORIGINALS, ARTIST_PAY, PA, VENUE_TYPES, CAPACITY, FORMATS, SOUND, OFFERS, VENUE_PAY, DRAW, TOUR_NEEDS } from "../lib/options.js";
import { EMBED_LABEL, EMBED_HEIGHT } from "../lib/embeds.js";
import { fmtRange } from "../lib/dates.js";
import { page, NOTICES } from "./layout.js";
import { tabUrl } from "../lib/tabs.js";
import { artistMedia, venueMedia, genreChips, icon, demoBadge, trustLine, csrfInput, heartButton, emptyState } from "./components.js";

const paragraphs = (text) => String(text || "").split(/\n{2,}|\n/).map((p) => p.trim()).filter(Boolean).map((p) => html`<p>${p}</p>`);

function extLink(url, text) {
  let host = url;
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {}
  return html`<a href="${safeHref(url)}" rel="nofollow ugc noopener" target="_blank">${text || host}${icon("external", "icon-inline")}</a>`;
}

export function embedBlock(e) {
  const name = EMBED_LABEL[e.kind] || "link";
  if (!e.embed) {
    return html`<div class="embed embed-link"><a class="embed-poster" href="${safeHref(e.url)}" rel="nofollow ugc noopener" target="_blank">${icon("music")}<span class="embed-text"><span class="embed-label">Listen on ${name}</span><span class="embed-note">Opens in a new tab</span></span>${icon("external", "icon-inline")}</a></div>`;
  }
  return html`<figure class="embed" data-embed="${e.embed}" data-kind="${e.kind}" data-height="${EMBED_HEIGHT[e.kind] || 200}">
    <a class="embed-poster" href="${safeHref(e.url)}" rel="nofollow ugc noopener" target="_blank">${icon("play")}<span class="embed-text"><span class="embed-label">Play on ${name}</span><span class="embed-note">Nothing loads from ${name} until you press play</span></span></a>
  </figure>`;
}

function helloHref(ctx, type, slug) {
  const to = `/hello/new?to=${type}:${encodeURIComponent(slug)}`;
  return ctx.user ? to : `/signin?next=${encodeURIComponent(to)}`;
}

function helloButtons(ctx, type, slug, owner, editHref) {
  if (owner) return html`<a class="btn btn-primary" href="${editHref}">Edit this profile</a>`;
  return html`<a class="btn btn-primary" href="${helloHref(ctx, type, slug)}">${ctx.user ? "Say hello" : "Sign in to say hello"}</a>`;
}

const reportLink = (type, id) => html`<a class="link-quiet" href="/report?type=${type}&amp;id=${id}">${icon("flag", "icon-inline")}Report this ${type === "tour" ? "tour" : "profile"}</a>`;

/** An Edit link from a section of the owner's own profile to the editor tab that holds it. Only ever rendered for the owner. */
const editLink = (kind, id, tab, what, text = "Edit") => html`<a class="edit-link" href="${tabUrl(kind, id, tab)}">${text}<span class="sr"> ${what}</span></a>`;
const secHead = (heading, ...links) => (links.length ? html`<div class="sec-head">${heading}<span class="edit-links">${links}</span></div>` : heading);

function ownerBanner(row, type, ctx) {
  const hidden = row.status !== "active" || row.admin_hidden;
  if (row.status === "draft" && !row.admin_hidden) return html`<div class="owner-banner"><div class="wrap"><p>This profile is a draft. Only you can see it. <a href="/welcome/${type}/${row.id}/preview">Finish and publish</a></p></div></div>`;
  return html`<div class="owner-banner"><div class="wrap"><p>${hidden ? (row.admin_hidden ? "A moderator hid this profile. Only you can see it." : "This profile is hidden. Only you can see it.") : "This is your profile as others see it."} <a href="/dashboard/${type}s/${row.id}/edit">Edit</a></p></div></div>`;
}

export async function artistProfile(ctx, a, { stops, owner, saved = null }) {
  const needs = [];
  if (a.needs_pa) needs.push(a.needs_pa === "own" ? "Brings their own PA" : a.needs_pa === "provided" ? "Needs a PA provided" : "PA either way");
  if (a.needs_power) needs.push("Needs a power outlet");
  if (a.needs_stay) needs.push("Often needs a place to stay");
  const pay = label(ARTIST_PAY, a.payment) + (a.payment === "guarantee" && a.payment_min ? `, from $${a.payment_min}` : "");
  const travel = a.travel_radius === 0 ? "Tours widely" : `Travels up to ${a.travel_radius} miles`;
  const body = html`
    ${owner ? ownerBanner(a, "artist", ctx) : ""}
    <section class="profile-hero accent-${a.accent}">
      <div class="wrap hero-grid">
        <div class="hero-art">${artistMedia(a, "art-hero")}</div>
        <div class="hero-text">
          <p class="eyebrow">Artist${a.is_demo ? html` ${demoBadge()}` : ""}</p>
          <h1 class="h1 hero-title">${a.name}</h1>
          ${trustLine(a)}
          <p class="hero-place">${icon("pin")}${a.place_name}, ${a.place_state}</p>
          ${genreChips(a.genres, "hero")}
          <p class="hero-facts">${label(MEDIUMS, a.medium)} · ${label(LINEUPS, a.lineup)} · ${label(SET_LENGTHS, a.set_length)} · ${label(ORIGINALS, a.originals)}</p>
          <div class="hero-actions">${helloButtons(ctx, "a", a.slug, owner, `/dashboard/artists/${a.id}/edit`)}${heartButton(ctx, "artist", a, saved, "hero")}${a.on_tour ? html`<a class="btn btn-tour" href="#passing">${icon("calendar")}Passing through soon</a>` : ""}</div>
        </div>
      </div>
    </section>
    <div class="wrap profile-grid">
      <div class="profile-main">
        <section aria-labelledby="about">${secHead(html`<h2 class="h3" id="about">About</h2>`, ...(owner ? [editLink("artist", a.id, "basics", "your name, photo and bio")] : []))}<div class="prose">${paragraphs(a.bio)}</div></section>
        ${a.embeds.length || owner ? html`<section aria-labelledby="listen">${secHead(html`<h2 class="h3" id="listen">Listen</h2>`, ...(owner ? [editLink("artist", a.id, "music", "your tracks")] : []))}${a.embeds.length ? html`<div class="embeds">${a.embeds.map(embedBlock)}</div>` : html`<p class="muted">No tracks yet.</p>`}</section>` : ""}
        <section aria-labelledby="details">${secHead(html`<h2 class="h3" id="details">Good to know</h2>`, ...(owner ? [editLink("artist", a.id, "music", "how you play", "Edit music"), editLink("artist", a.id, "shows", "what you hope for and need", "Edit shows")] : []))}
          <dl class="facts">
            <div><dt>${icon("people")}Plays as</dt><dd>${label(LINEUPS, a.lineup)}</dd></div>
            <div><dt>${icon("clock")}Set length</dt><dd>${label(SET_LENGTHS, a.set_length)}</dd></div>
            <div><dt>${icon("music")}Material</dt><dd>${label(ORIGINALS, a.originals)}</dd></div>
            <div><dt>${icon("star")}Pay</dt><dd>${pay}</dd></div>
            <div><dt>${icon("pin")}Travel</dt><dd>${travel}</dd></div>
            <div><dt>${icon("home")}Ages</dt><dd>${a.all_ages ? "All ages friendly" : "Better for adults"}</dd></div>
          </dl>
          ${needs.length ? html`<h3 class="h4">Needs from the space</h3><ul class="chips">${needs.map((n) => html`<li class="chip chip-plain">${n}</li>`)}</ul>` : ""}
        </section>
      </div>
      <aside class="profile-rail" aria-label="More about ${a.name}">
        <section class="rail-card rail-tour" id="passing" aria-labelledby="pt-h">
          <h2 class="h4" id="pt-h">${icon("calendar")}Passing through</h2>
          ${stops.length
            ? html`<ul class="stoplist">${stops.map((s) => html`<li><a href="/t/${s.tour_id}"><span class="stop-date">${fmtRange(s.date_from, s.date_to)}</span><span class="stop-place">${s.place_name}, ${s.place_state}</span>${s.flexible ? html`<span class="stop-flex">Dates flexible</span>` : ""}</a></li>`)}</ul>`
            : emptyState({ size: "small", title: "No dates posted right now", text: owner ? "Going on the road? Post your dates and venues near your route get a heads up." : `${a.name} has no tour posted. See who else is on the road.`, action: owner ? html`<a class="btn btn-primary" href="/dashboard/tours/new?artist=${a.id}">Post a tour</a>` : html`<a class="btn btn-primary" href="/passing-through">See tours on the road</a>` })}
        </section>
        <section class="rail-card" aria-labelledby="hi-h">
          ${secHead(html`<h2 class="h4" id="hi-h">${icon("lock")}Contact stays private</h2>`, ...(owner ? [editLink("artist", a.id, "contact", "how people reach you")] : []))}
          <p>Send a short hello. If ${a.name} says yes, you both see each other's contact details. Not before.</p>
          ${helloButtons(ctx, "a", a.slug, owner, `/dashboard/artists/${a.id}/edit`)}
        </section>
        ${a.website || a.social || owner
          ? html`<section class="rail-card" aria-labelledby="ln-h">${secHead(html`<h2 class="h4" id="ln-h">Links</h2>`, ...(owner ? [editLink("artist", a.id, "music", "your links")] : []))}${a.website || a.social ? html`<ul class="linklist">${a.website ? html`<li>${extLink(a.website)}</li>` : ""}${a.social ? html`<li>${extLink(a.social)}</li>` : ""}</ul>` : html`<p class="muted">No links yet.</p>`}</section>`
          : ""}
        <p class="rail-meta">${reportLink("artist", a.id)}</p>
      </aside>
    </div>`;
  const bar = owner ? "" : html`<div class="sticky-bar"><div class="wrap sticky-row"><p class="sticky-text"><strong>${a.name}</strong><span class="muted">${a.place_name}, ${a.place_state}</span></p><div class="sticky-actions">${heartButton(ctx, "artist", a, saved, "bar")}${helloButtons(ctx, "a", a.slug, owner, "")}</div></div></div>`;
  return page(ctx, {
    title: a.name,
    description: `${a.name}, ${label(LINEUPS, a.lineup).toLowerCase()} from ${a.place_name}, ${a.place_state}. ${a.bio.slice(0, 120)}`,
    body,
    bar,
    scripts: ["/js/embeds.js"],
    noindex: !owner && false,
  });
}

export async function venueProfile(ctx, v, { owner, saved = null }) {
  const offers = v.offers.map((k) => ({ k, text: label(OFFERS, k) }));
  const offerIcon = { food: "food", stay: "bed", pa: "speaker", piano: "piano", parking: "car" };
  const host = String(v.owner_name || "a neighbor").split(" ")[0];
  const body = html`
    ${owner ? ownerBanner(v, "venue", ctx) : ""}
    <section class="venue-hero">
      <div class="wrap venue-hero-grid">
        <div class="venue-media">${venueMedia(v, "art-hero")}</div>
        <div class="venue-head">
          <p class="eyebrow eyebrow-venue">${label(VENUE_TYPES, v.type)}${v.is_demo ? html` ${demoBadge()}` : ""}</p>
          <h1 class="h1">${v.name}</h1>
          ${trustLine(v)}
          <p class="hero-place hero-place-dark">${icon("pin")}${v.place_name}, ${v.place_state}</p>
          <p class="hosted">Hosted by <strong>${host}</strong></p>
          ${genreChips(v.genres, "venue")}
          <div class="hero-actions">${helloButtons(ctx, "v", v.slug, owner, `/dashboard/venues/${v.id}/edit`)}${heartButton(ctx, "venue", v, saved, "hero")}</div>
        </div>
      </div>
    </section>
    <div class="wrap profile-grid">
      <div class="profile-main">
        <section aria-labelledby="facts-h">
          <h2 class="sr" id="facts-h">Quick facts</h2>
          ${owner ? html`<p class="edit-links">${editLink("venue", v.id, "space", "the room and sound", "Edit the space")}${editLink("venue", v.id, "shows", "pay and ages", "Edit shows")}</p>` : ""}
          <dl class="facts facts-venue">
            <div><dt>${icon("people")}Room for</dt><dd>${label(CAPACITY, v.capacity)} people</dd></div>
            <div><dt>${icon("speaker")}Sound</dt><dd>${label(SOUND, v.sound)}</dd></div>
            <div><dt>${icon("star")}Pay</dt><dd>${label(VENUE_PAY, v.payment)}</dd></div>
            <div><dt>${icon("home")}Ages</dt><dd>${v.all_ages ? "All ages welcome" : "Adults only"}</dd></div>
          </dl>
        </section>
        <section aria-labelledby="about">${secHead(html`<h2 class="h3" id="about">About our space</h2>`, ...(owner ? [editLink("venue", v.id, "basics", "your name, photo and description")] : []))}<div class="prose">${paragraphs(v.description)}</div></section>
        ${v.formats.length || owner ? html`<section aria-labelledby="fm">${secHead(html`<h2 class="h3" id="fm">What we host</h2>`, ...(owner ? [editLink("venue", v.id, "shows", "what you host")] : []))}${v.formats.length ? html`<ul class="chips">${v.formats.map((k) => html`<li class="chip chip-venue">${label(FORMATS, k)}</li>`)}</ul>` : html`<p class="muted">Nothing picked yet.</p>`}</section>` : ""}
        ${offers.length || owner ? html`<section aria-labelledby="of">${secHead(html`<h2 class="h3" id="of">What we offer</h2>`, ...(owner ? [editLink("venue", v.id, "space", "what you offer")] : []))}${offers.length ? html`<ul class="offers">${offers.map((o) => html`<li>${icon(offerIcon[o.k] || "check")}<span>${o.text}</span></li>`)}</ul>` : html`<p class="muted">Nothing picked yet.</p>`}</section>` : ""}
        ${v.access_note || owner ? html`<section aria-labelledby="ac">${secHead(html`<h2 class="h3" id="ac">Access</h2>`, ...(owner ? [editLink("venue", v.id, "space", "the access note")] : []))}${v.access_note ? html`<p class="with-icon">${icon("access")}<span>${v.access_note}</span></p>` : html`<p class="muted">No access note yet.</p>`}</section>` : ""}
        <section class="privacy-note" aria-labelledby="pv-h">
          ${secHead(html`<h2 class="h4" id="pv-h">${icon("lock")}Where is it?</h2>`, ...(owner ? [editLink("venue", v.id, "space", "your private address")] : []))}
          <p>We show the town only: ${v.place_name}, ${v.place_state}. Exact address is shared only after you both agree.</p>
        </section>
      </div>
      <aside class="profile-rail" aria-label="Contact ${v.name}">
        <section class="rail-card" aria-labelledby="hi-h">
          ${secHead(html`<h2 class="h4" id="hi-h">${icon("mail")}Say hello</h2>`, ...(owner ? [editLink("venue", v.id, "contact", "how people reach you")] : []))}
          <p>Send a short note. If ${host} says yes, you both see each other's contact details. Read our <a href="/safety">safety guide</a> first if this is your first time.</p>
          ${helloButtons(ctx, "v", v.slug, owner, `/dashboard/venues/${v.id}/edit`)}
        </section>
        ${owner ? html`<section class="rail-card" aria-labelledby="ta-h">${secHead(html`<h2 class="h4" id="ta-h">${icon("bell")}Touring alerts</h2>`, editLink("venue", v.id, "alerts", "touring alerts"))}<p class="muted">${v.alerts_on ? "On. You hear when an artist passes through near you." : "Off right now."}</p></section>` : ""}
        <p class="rail-meta">${reportLink("venue", v.id)}</p>
      </aside>
    </div>`;
  const bar = owner ? "" : html`<div class="sticky-bar"><div class="wrap sticky-row"><p class="sticky-text"><strong>${v.name}</strong><span class="muted">${v.place_name}, ${v.place_state}</span></p><div class="sticky-actions">${heartButton(ctx, "venue", v, saved, "bar")}${helloButtons(ctx, "v", v.slug, owner, "")}</div></div></div>`;
  return page(ctx, { title: v.name, description: `${v.name}, a ${label(VENUE_TYPES, v.type).toLowerCase()} in ${v.place_name}, ${v.place_state}. ${v.description.slice(0, 120)}`, body, bar });
}

export async function tourPage(ctx, { tour, artist, stops, owner }) {
  const needs = tour.needs.map((k) => label(TOUR_NEEDS, k));
  const first = stops[0];
  const body = html`
    ${owner ? html`<div class="owner-banner"><div class="wrap"><p>${tour.status !== "live" ? "This tour is hidden. Only you can see it." : "This is your tour as others see it."} <a href="/dashboard/tours/${tour.id}/edit">Edit</a></p></div></div>` : ""}
    <section class="wrap narrow-wide section">
      <p class="eyebrow eyebrow-tour">${icon("calendar")}Passing through</p>
      <h1 class="h1">${tour.title}</h1>
      <p class="lead">${artist.name} · ${stops.length} ${stops.length === 1 ? "stop" : "stops"}${first ? html` · starting ${fmtRange(first.date_from, first.date_to)}` : ""}</p>
      <div class="tour-grid">
        <div>
          <h2 class="h3">The route</h2>
          <ol class="route">${stops.map((s) => html`<li class="route-stop"><span class="route-dot" aria-hidden="true"></span><div><p class="route-date">${fmtRange(s.date_from, s.date_to)}${s.flexible ? html` <span class="chip chip-tour">Dates flexible</span>` : ""}</p><p class="route-place">${s.place_name}, ${s.place_state}</p></div></li>`)}</ol>
          ${tour.notes ? html`<h2 class="h3">Notes from ${artist.name}</h2><div class="prose">${paragraphs(tour.notes)}</div>` : ""}
        </div>
        <aside class="rail-card rail-tour" aria-label="The ask">
          <h2 class="h4">The ask</h2>
          <dl class="facts facts-stack">
            <div><dt>${icon("people")}Expected draw</dt><dd>${label(DRAW, tour.draw)}</dd></div>
            <div><dt>${icon("music")}Lineup</dt><dd>${label(LINEUPS, tour.ask_lineup)}, ${label(SET_LENGTHS, tour.ask_set_length).toLowerCase()}</dd></div>
            <div><dt>${icon("star")}Pay</dt><dd>${label(ARTIST_PAY, tour.ask_pay)}</dd></div>
            ${needs.length ? html`<div><dt>${icon("bed")}Needs</dt><dd>${needs.join(", ")}</dd></div>` : ""}
          </dl>
          <p class="with-icon"><a href="/a/${artist.slug}">See ${artist.name}'s profile</a></p>
          ${helloButtons(ctx, "a", artist.slug, owner, `/dashboard/tours/${tour.id}/edit`)}
          ${!owner ? html`<p class="rail-meta">${reportLink("tour", tour.id)}</p>` : ""}
        </aside>
      </div>
    </section>`;
  return page(ctx, { title: tour.title, body, description: `${artist.name} is passing through. ${stops.length} stops starting ${first ? fmtRange(first.date_from, first.date_to) : ""}.` });
}
