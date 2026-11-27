// Stepped onboarding (plan 6.10). /welcome asks the name, 18+ and "What brings you here?"; then one question per screen.
// The first step creates the profile as a draft (status 'draft'): every public query lists only status 'active', so only the
// owner sees it. Each later step saves its own columns on the draft. The safety step's checkbox publishes it.
import { redirect } from "../lib/http.js";
import { Fields } from "../lib/validate.js";
import { resolvePlace } from "../lib/geo.js";
import { nowIso } from "../lib/dates.js";
import { computeAlerts } from "../lib/alerts.js";
import { GENRE_SET, VENUE_TYPES, CAPACITY, SOUND, OFFERS } from "../lib/options.js";
import { ownedArtist, ownedVenue, myArtists, myVenues } from "../lib/queries.js";
import { ARTIST_TABS, VENUE_TABS } from "../lib/tabs.js";
import { notFound } from "../views/layout.js";
import { artistDefaults, venueDefaults } from "../views/forms.js";
import { welcomeView, stepView, doneView, hasStep, stepUrl, nextStep } from "../views/onboarding.js";
import { ARTIST_READ, VENUE_READ, defaultCols, insertProfile, updateCols, readPhoto, capMessage, atCap, markOnboarded } from "./profiles.js";
import { mutation, requireUser, uniqueSlug, idParam, deleteImage, halt } from "./util.js";

const KIND = { artist: { table: "artists", readers: ARTIST_READ, tabs: ARTIST_TABS, defaults: artistDefaults, own: ownedArtist, short: "a" }, venue: { table: "venues", readers: VENUE_READ, tabs: VENUE_TABS, defaults: venueDefaults, own: ownedVenue, short: "v" } };

const kindOf = (ctx) => (Object.prototype.hasOwnProperty.call(KIND, ctx.params.kind) ? ctx.params.kind : null);

// ---------- /welcome ----------
const hasLive = async (env, table, userId) => !!(await env.DB.prepare(`SELECT 1 FROM ${table} WHERE user_id = ? AND status != 'draft' LIMIT 1`).bind(userId).first());

/** A Both member whose artist profile is live and who has no space yet is still on their way through: /welcome stays open to them. */
async function midBoth(env, user, role = user.role_pref) {
  return role === "both" && (await hasLive(env, "artists", user.id)) && !(await hasLive(env, "venues", user.id));
}

export async function welcomePage(ctx) {
  if (!ctx.user) halt(redirect("/signin?next=/welcome"));
  if (ctx.user.onboarded_at && !(await midBoth(ctx.env, ctx.user))) return redirect("/dashboard");
  return welcomeView(ctx, {}, {});
}

export async function welcomePost(ctx) {
  const form = await mutation(ctx, { adult: false });
  const f = new Fields(form);
  const name = f.text("display_name", { label: "your name", min: 2, max: 60, required: true });
  const role = f.choice("role", { play: 1, host: 1, both: 1 }, "play");
  const adult = f.bool("adult");
  if (!adult) f.fail("adult", "Pocket Venues is for people 18 and older. Check the box to continue.");
  if (!f.ok) return welcomeView(ctx, { ...f.values, adult: adult ? "1" : "" }, f.errors);
  await ctx.env.DB.prepare(`UPDATE users SET display_name = ?, role_pref = ?, adult_confirmed_at = COALESCE(adult_confirmed_at, ?) WHERE id = ?`)
    .bind(name, role, nowIso(), ctx.user.id).run();
  if (await midBoth(ctx.env, ctx.user, role)) return redirect("/welcome/venue"); // the artist is live: on to the space
  if (ctx.user.onboarded_at) return redirect("/dashboard");
  return redirect(role === "host" ? "/welcome/venue" : "/welcome/artist");
}

// ---------- the first step: name and town, which makes the draft ----------
async function latestDraft(env, table, userId) {
  return env.DB.prepare(`SELECT id FROM ${table} WHERE user_id = ? AND status = 'draft' ORDER BY id DESC LIMIT 1`).bind(userId).first();
}

export async function startPage(ctx) {
  requireUser(ctx);
  const kind = kindOf(ctx);
  if (!kind) return notFound(ctx);
  const draft = await latestDraft(ctx.env, KIND[kind].table, ctx.user.id);
  if (draft) return redirect(stepUrl(kind, draft.id, "name")); // pick up where they left off
  const notice = ctx.url.searchParams.get("notice") === "artist_live" ? "Your artist profile is live. Now tell us about your space." : "";
  return stepView(ctx, { kind, step: "name", row: null, notice });
}

/** Name and town, the same rules as the editor's Basics tab. */
async function readNamePlace(ctx, f, kind) {
  const name = f.text("name", { label: kind === "artist" ? "your name" : "the name of your space", min: 2, max: 80, required: true });
  const placeText = f.text("place", { label: kind === "artist" ? "a home town" : "a town", required: true, max: 100 });
  const place = placeText ? await resolvePlace(ctx.env, placeText) : null;
  if (placeText && !place) f.fail("place", "We could not find that town. Type it and pick from the list, like Burlington, VT.");
  return { name, place };
}

export async function startPost(ctx) {
  const form = await mutation(ctx);
  const kind = kindOf(ctx);
  if (!kind) return notFound(ctx);
  const K = KIND[kind];
  const f = new Fields(form);
  const { name, place } = await readNamePlace(ctx, f, kind);
  if (f.ok && (await atCap(ctx.env, K.table, ctx.user.id))) f.fail("name", capMessage(kind));
  if (!f.ok) return stepView(ctx, { kind, step: "name", row: null, values: f.values, errors: f.errors });
  // Every other column takes the editor's defaults (the contact value starts as the account email), then the draft is saved.
  const cols = {};
  for (const t of Object.keys(K.tabs)) if (t !== "basics") Object.assign(cols, await defaultCols(ctx, K.readers, t, K.defaults()));
  Object.assign(cols, kind === "artist" ? { name, place_id: place.id, genres: "[]", bio: "", accent: "clay" } : { name, place_id: place.id, description: "", alerts_paused: 0 });
  cols.status = "draft";
  const res = await insertProfile(ctx, K.table, await uniqueSlug(ctx.env, K.table, name), cols);
  if (!res.meta.changes) return stepView(ctx, { kind, step: "name", row: null, values: f.values, errors: { name: capMessage(kind) } });
  return redirect(stepUrl(kind, res.meta.last_row_id, nextStep(kind, "name")));
}

// ---------- the other steps, on the draft ----------
async function loadDraft(ctx, kind) {
  const id = idParam(ctx.params.id);
  const row = id && (await KIND[kind].own(ctx.env, id, ctx.user.id));
  if (!row) halt(await notFound(ctx));
  // Published (or hidden) profiles are edited in the full editor; the steps are for drafts only.
  if (row.status !== "draft") halt(redirect(`/dashboard?profile=${KIND[kind].short}:${row.id}`));
  return row;
}

export async function stepPage(ctx) {
  requireUser(ctx);
  const kind = kindOf(ctx);
  if (!kind || !hasStep(kind, ctx.params.step)) return notFound(ctx);
  const row = await loadDraft(ctx, kind);
  const errors = ctx.params.step === "genres" && ctx.url.searchParams.get("missing") ? { genres: "Pick at least 1 genre before you publish." } : {};
  return stepView(ctx, { kind, step: ctx.params.step, row, errors });
}

/** What each step reads. Each returns the columns it saves; nothing else on the draft changes. */
const READ = {
  artist: {
    async name(ctx, f) {
      const { name, place } = await readNamePlace(ctx, f, "artist");
      return { name, ...(place ? { place_id: place.id } : {}) };
    },
    async genres(ctx, f) {
      return { genres: JSON.stringify(f.multi("genres", GENRE_SET, { min: 1, max: 5, label: "genre" })) };
    },
    async track(ctx, f) {
      return { embeds: JSON.stringify(f.embeds("embed", 1)) };
    },
  },
  venue: {
    async name(ctx, f) {
      const { name, place } = await readNamePlace(ctx, f, "venue");
      return { name, ...(place ? { place_id: place.id } : {}) };
    },
    async space(ctx, f) {
      return { type: f.choice("type", VENUE_TYPES, "living_room"), capacity: f.choice("capacity", CAPACITY, "10-20") };
    },
    async sound(ctx, f) {
      return { sound: f.choice("sound", SOUND, "acoustic"), offers: JSON.stringify(f.multi("offers", OFFERS)) };
    },
  },
};

export async function stepPost(ctx) {
  const form = await mutation(ctx);
  const kind = kindOf(ctx);
  const step = ctx.params.step;
  if (!kind || !hasStep(kind, step) || step === "preview") return notFound(ctx);
  const row = await loadDraft(ctx, kind);
  const K = KIND[kind];
  const f = new Fields(form);
  if (step === "safety") return publish(ctx, kind, row, f);
  if (step === "photo") {
    const ph = await readPhoto(ctx, form, row);
    if (ph.error) return stepView(ctx, { kind, step, row, errors: { photo: ph.error } });
    if ("imageId" in ph) {
      await updateCols(ctx, K.table, row.id, { image_id: ph.imageId });
      if (ph.oldImage) await deleteImage(ctx.env, ph.oldImage);
    }
    return redirect(stepUrl(kind, row.id, nextStep(kind, step)));
  }
  const cols = await READ[kind][step](ctx, f);
  if (!f.ok) return stepView(ctx, { kind, step, row, values: f.values, errors: f.errors });
  await updateCols(ctx, K.table, row.id, cols);
  return redirect(stepUrl(kind, row.id, nextStep(kind, step)));
}

// ---------- publish (the safety step), then You're in ----------
async function publish(ctx, kind, row, f) {
  if (!f.bool("safety_ok")) {
    f.fail("safety_ok", "Check the box to say you have read the safety lines. Then we can publish.");
    return stepView(ctx, { kind, step: "safety", row, values: f.values, errors: f.errors });
  }
  if (kind === "artist" && !row.genres.length) return redirect(`${stepUrl(kind, row.id, "genres")}?missing=1`);
  const K = KIND[kind];
  await ctx.env.DB.prepare(`UPDATE ${K.table} SET status = 'active', updated_at = ? WHERE id = ? AND user_id = ? AND status = 'draft'`).bind(nowIso(), row.id, ctx.user.id).run();
  await markOnboarded(ctx.env, ctx.user.id);
  await computeAlerts(ctx.env, kind === "artist" ? { artistId: row.id } : { venueId: row.id });
  // "Both" goes on to the space after the artist profile, unless they already have a live one.
  if (kind === "artist" && ctx.user.role_pref === "both" && !(await hasLive(ctx.env, "venues", ctx.user.id))) return redirect("/welcome/venue?notice=artist_live");
  return redirect(`/welcome/done`);
}

export async function donePage(ctx) {
  requireUser(ctx);
  const [artists, venues] = await Promise.all([myArtists(ctx.env, ctx.user.id), myVenues(ctx.env, ctx.user.id)]);
  const live = [
    ...artists.filter((a) => a.status === "active").map((a) => ({ kind: "artist", name: a.name, href: `/a/${a.slug}` })),
    ...venues.filter((v) => v.status === "active").map((v) => ({ kind: "venue", name: v.name, href: `/v/${v.slug}` })),
  ];
  if (!live.length) return redirect("/welcome");
  return doneView(ctx, { live, venues: venues.filter((v) => v.status === "active") });
}
