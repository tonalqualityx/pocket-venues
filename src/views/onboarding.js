// Stepped onboarding (plan 6.10): one question per screen in a centered card, progress dots, Back and Continue.
// The fields are the same components the tabbed editor uses (src/views/forms.js and components.js).
import { html, raw } from "../lib/html.js";
import { VENUE_TYPES, CAPACITY, SOUND, OFFERS } from "../lib/options.js";
import { ONBOARDING_SAFETY } from "../lib/safety.js";
import { page } from "./layout.js";
import { photoEdit } from "./forms.js";
import { textField, placeField, placeDatalist, selectField, choiceGroup, checkField, errorSummary, csrfInput, genreOptions, artistCard, venueCard, artistMedia, venueMedia, icon } from "./components.js";

/** The steps of each path, in order. The first dot on every path is the /welcome step ("About you"). */
export const STEPS = {
  artist: [["name", "Name and town"], ["genres", "Genres"], ["track", "A track"], ["photo", "Photo"], ["preview", "Preview"], ["safety", "Safety"]],
  venue: [["name", "Name and town"], ["space", "Type and size"], ["sound", "Sound and offers"], ["photo", "Photo"], ["preview", "Preview"], ["safety", "Safety"]],
};
const ALL_DOTS = (kind) => [["about", "About you"], ...STEPS[kind]];

export const hasStep = (kind, step) => STEPS[kind].some(([k]) => k === step);
export const stepUrl = (kind, id, step) => `/welcome/${kind}/${id}/${step}`;
export function nextStep(kind, step) {
  const i = STEPS[kind].findIndex(([k]) => k === step);
  return STEPS[kind][i + 1]?.[0] || null;
}
export function prevStep(kind, step) {
  const i = STEPS[kind].findIndex(([k]) => k === step);
  return i > 0 ? STEPS[kind][i - 1][0] : null;
}

/** Progress dots. The visible line says where you are; each dot carries its name for screen readers. */
function dots(kind, at) {
  const list = ALL_DOTS(kind);
  const i = list.findIndex(([k]) => k === at);
  return html`<div class="onb-progress">
    <p class="onb-count">Step ${i + 1} of ${list.length}</p>
    <ol class="onb-dots">${list.map(([k, name], n) => html`<li class="onb-dot${n < i ? " is-done" : ""}${n === i ? " is-current" : ""}"${n === i ? raw(' aria-current="step"') : ""}><span class="sr">${name}${n < i ? ", done" : n === i ? ", this step" : ""}</span></li>`)}</ol>
  </div>`;
}

const eyebrow = (kind) => (kind === "artist" ? html`<p class="eyebrow">Your artist profile</p>` : html`<p class="eyebrow eyebrow-venue">Your space</p>`);

/** Back on the left, Continue on the right. `back` is a URL; `skip` is an optional URL for a Skip link. */
function actions({ back, skip, label = "Continue", submit = true, next }) {
  return html`<div class="onb-actions">
    <a class="btn btn-ghost" href="${back}">Back</a>
    <span class="onb-actions-end">
      ${skip ? html`<a class="btn btn-quiet" href="${skip}">Skip</a>` : ""}
      ${submit ? html`<button class="btn btn-primary" type="submit">${label}</button>` : html`<a class="btn btn-primary" href="${next}">${label}</a>`}
    </span>
  </div>`;
}

function shell(ctx, { kind, at, title, lead, body, errors = {}, scripts = [], wide = false, doc }) {
  return page(ctx, {
    title: doc || title,
    noindex: true,
    status: Object.keys(errors).length ? 422 : 200,
    scripts,
    body: html`<section class="wrap onb-wrap"><div class="onb-card${wide ? " onb-wide" : ""}">
      ${dots(kind, at)}
      ${at === "about" ? "" : eyebrow(kind)}
      <h1 class="h2">${title}</h1>
      ${lead ? html`<p class="muted onb-lead">${lead}</p>` : ""}
      ${body}
    </div></section>`,
  });
}

const form = (ctx, action, errors, inner, multipart = false) =>
  html`<form class="stack onb-form" method="post" action="${action}"${multipart ? raw(' enctype="multipart/form-data"') : ""} novalidate>${csrfInput(ctx)}${errorSummary(errors)}${inner}</form>`;

// ---------- /welcome: name, 18+ and the role choice ----------
const ROLES = [
  ["play", "I play", "music", "Find rooms and hosts for your music."],
  ["host", "I host", "home", "Open your room to artists, near and passing through."],
  ["both", "Both", "people", "I play, and I have a room too."],
];

export function welcomeView(ctx, values, errors) {
  const role = values.role || ctx.user.role_pref || "play";
  const roleCards = html`<fieldset class="role-cards${errors.role ? " has-error" : ""}">
    <legend class="label">What brings you here?</legend>
    <div class="role-row">${ROLES.map(([k, name, ic, sub]) => html`<label class="role-card"><input type="radio" name="role" value="${k}" ${k === role ? raw("checked") : ""}><span class="role-body">${icon(ic)}<span class="role-name">${name}</span><span class="role-sub">${sub}</span></span></label>`)}</div>
  </fieldset>`;
  return shell(ctx, {
    kind: "artist",
    at: "about",
    title: "Welcome. Let us get you set up",
    lead: "A few quick questions, one at a time. Your profile stays private until you publish it.",
    doc: "Welcome",
    errors,
    body: form(ctx, "/welcome", errors, html`
      ${textField({ name: "display_name", label: "What should people call you?", value: values.display_name ?? ctx.user.display_name ?? "", autocomplete: "name", required: true, error: errors.display_name, hint: "Your first name is fine. Hosts show up as Hosted by and your first name." })}
      ${roleCards}
      ${checkField({ name: "adult", label: "I am 18 or older", checked: values.adult ?? (ctx.user.adult_confirmed_at ? "1" : "") })}
      ${errors.adult ? html`<p class="error">${icon("flag")}<span>${errors.adult}</span></p>` : ""}
      ${actions({ back: "/" })}`),
  });
}

// ---------- the steps of each path ----------
const TITLES = {
  artist: { name: "What is your artist or band name?", genres: "What do you play?", track: "Share one track", photo: "Add a photo", preview: "Here is your profile", safety: "Before you publish" },
  venue: { name: "What is your space called?", space: "What kind of space is it?", sound: "How loud, and what do you offer?", photo: "Add a photo", preview: "Here is your space", safety: "Before you publish" },
};
const LEADS = {
  artist: { name: "And where is home? We show the town, never more.", genres: "Tap the ones that fit.", track: "Hosts like to hear you first. Paste a link, or skip it for now.", photo: "Or skip it, and we will make you a placeholder from your name.", preview: "It is a draft. Only you can see it until you publish it on the next step.", safety: "A few habits from our safety guide keep house shows warm and uneventful." },
  venue: { name: "And which town is it in? We show the town, never the address.", space: "Pick the closest fit. You can say more later.", sound: "Neighbors close by? Choose acoustic only.", photo: "Or skip it, and we will make you a placeholder from your space's name and type.", preview: "It is a draft. Only you can see it until you publish it on the next step.", safety: "A few habits from our safety guide keep house shows warm and uneventful." },
};

/**
 * One step screen. `row` is the draft (null on the first step before the draft exists). `values` are the typed values to show
 * again after an error; otherwise the draft's own values are shown.
 */
export function stepView(ctx, { kind, step, row, values = {}, errors = {}, notice = "" }) {
  const id = row?.id;
  const action = row ? stepUrl(kind, id, step) : `/welcome/${kind}`;
  const back = step === "name" ? "/welcome" : stepUrl(kind, id, prevStep(kind, step));
  const after = row ? stepUrl(kind, id, nextStep(kind, step) || "safety") : "";
  const v = (k, fallback = "") => (k in values ? values[k] : fallback);
  const intro = notice ? html`<p class="notice" role="status">${icon("check")}<span>${notice}</span></p>` : "";
  let body;
  let scripts = [];
  let wide = false;
  if (step === "name") {
    body = form(ctx, action, errors, html`${intro}
      ${textField({ name: "name", label: kind === "artist" ? "Artist or band name" : "Name of your space", value: v("name", row?.name || ""), error: errors.name, maxlength: 80, required: true, autocomplete: "off", hint: kind === "venue" ? "Something friendly, like The Maple Street Parlor." : "" })}
      ${placeField({ name: "place", label: kind === "artist" ? "Home town" : "Town", value: v("place", row ? `${row.place_name}, ${row.place_state}` : ""), error: errors.place, hint: "Type a town and pick it from the list, like Burlington, VT." })}
      ${placeDatalist()}
      ${actions({ back })}`);
    scripts = ["/js/places.js"];
  } else if (step === "genres") {
    body = form(ctx, action, errors, html`${choiceGroup({ name: "genres", legend: "Genres", options: genreOptions(), value: v("genres", row.genres), type: "checkbox", hint: "Pick 1 to 5.", error: errors.genres, tone: "tone-artist" })}${actions({ back })}`);
  } else if (step === "track") {
    body = form(ctx, action, errors, html`
      ${textField({ name: "embed1", label: "Track link", value: v("embed1", row.embeds[0]?.url || ""), error: errors.embed1, optional: true, type: "url", placeholder: "https://open.spotify.com/track/...", autocomplete: "off", hint: "Works with Bandcamp, Spotify, SoundCloud and YouTube links. It stays a plain play button until someone presses play." })}
      ${actions({ back, skip: after })}`);
  } else if (step === "space") {
    body = form(ctx, action, errors, html`
      ${selectField({ name: "type", label: "Type of space", options: VENUE_TYPES, value: v("type", row.type) })}
      ${choiceGroup({ name: "capacity", legend: "How many people fit?", options: CAPACITY, value: v("capacity", row.capacity), tone: "tone-venue" })}
      ${actions({ back })}`);
  } else if (step === "sound") {
    body = form(ctx, action, errors, html`
      ${choiceGroup({ name: "sound", legend: "Sound level", options: SOUND, value: v("sound", row.sound), tone: "tone-venue" })}
      ${choiceGroup({ name: "offers", legend: "What you offer", options: OFFERS, value: v("offers", row.offers), type: "checkbox", tone: "tone-venue", hint: "Leave them all unchecked if none fit." })}
      ${actions({ back })}`);
  } else if (step === "photo") {
    const media = kind === "artist" ? artistMedia(row, "photo-art") : venueMedia(row, "photo-art");
    body = form(ctx, action, errors, html`${photoEdit(row, errors.photo, kind === "artist" ? "name" : "name and type", media)}${actions({ back, skip: after })}`, true);
    scripts = ["/js/upload.js"];
  } else if (step === "preview") {
    const card = kind === "artist" ? artistCard(row) : venueCard(row);
    body = html`<div class="preview-box onb-preview"><p class="preview-label">How your card looks in search</p><div class="preview-card">${card}</div></div>
      <p class="onb-note"><a href="/${kind === "artist" ? "a" : "v"}/${row.slug}">See your full page</a>. You can add ${kind === "artist" ? "a bio, more tracks and what you need for a show" : "a description, an access note and touring alerts"} from your dashboard any time.</p>
      ${actions({ back, submit: false, next: after })}`;
    wide = true;
  } else {
    const lines = ONBOARDING_SAFETY[kind];
    body = form(ctx, action, errors, html`
      <ul class="onb-safety">${lines.map(([b, t]) => html`<li>${icon("shield")}<span><strong>${b}</strong> ${t}</span></li>`)}</ul>
      <p class="onb-note"><a href="/safety">Read the whole safety guide</a></p>
      ${checkField({ name: "safety_ok", label: "I have read these and will keep them in mind", checked: v("safety_ok", "") })}
      ${errors.safety_ok ? html`<p class="error">${icon("flag")}<span>${errors.safety_ok}</span></p>` : ""}
      ${actions({ back, label: "Publish and continue" })}`);
  }
  return shell(ctx, { kind, at: step, title: TITLES[kind][step], lead: LEADS[kind][step], body, errors, scripts, wide, doc: `${TITLES[kind][step]}, set up` });
}

// ---------- You're in ----------
export function doneView(ctx, { live, venues }) {
  const host = live.some((p) => p.kind === "venue");
  const play = live.some((p) => p.kind === "artist");
  const look = host && !play ? { href: "/artists", text: "Look around", sub: "See artists near you and who is passing through." } : { href: "/venues", text: "Look around", sub: "See spaces near you and say hello." };
  const firstVenue = venues[0];
  const alerts = firstVenue
    ? { href: `/dashboard/venues/${firstVenue.id}/edit?tab=alerts`, text: "Set up alerts", sub: "Get told when artists pass near your space." }
    : { href: "/account/notifications", text: "Set up alerts", sub: "Choose the emails you get when someone says hello." };
  const next = [
    { ...look, ic: "search" },
    { href: "/invites", text: "Invite someone", sub: "Bring in a host or an artist you would vouch for.", ic: "people" },
    { ...alerts, ic: "bell" },
  ];
  return page(ctx, {
    title: "You're in",
    noindex: true,
    body: html`<section class="wrap onb-wrap"><div class="onb-card onb-done">
      <p class="onb-badge">${icon("check")}<span>Published</span></p>
      <h1 class="h2">You're in</h1>
      <p class="muted onb-lead">${live.length === 1 ? html`<a href="${live[0].href}">${live[0].name}</a> is live. People can find it in search now.` : html`Your profiles are live: ${live.map((p, i) => html`${i ? (i === live.length - 1 ? " and " : ", ") : ""}<a href="${p.href}">${p.name}</a>`)}.`}</p>
      <h2 class="h4">Three good next things</h2>
      <ul class="onb-next">${next.map((n) => html`<li><a class="quick" href="${n.href}">${icon(n.ic)}<span><strong>${n.text}</strong><span class="muted">${n.sub}</span></span></a></li>`)}</ul>
      <p class="onb-note"><a href="/dashboard">Go to your dashboard</a></p>
    </div></section>`,
  });
}
