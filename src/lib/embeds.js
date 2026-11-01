// Embed URL allowlist. Input is a pasted link; output is a canonical page URL and a canonical
// embed URL that we build ourselves. The pasted string is never echoed into an iframe src.

const BAD = { ok: false, error: "We can embed links from Bandcamp, Spotify, SoundCloud and YouTube. Paste the link to a track, album or video." };

export function parseEmbed(input) {
  const s = String(input || "").trim();
  if (!s || s.length > 300) return BAD;
  let u;
  try {
    u = new URL(s);
  } catch {
    return BAD;
  }
  if (u.protocol !== "https:" || u.username || u.password) return BAD;
  const host = u.hostname.toLowerCase();
  let m;

  if (host === "open.spotify.com") {
    m = u.pathname.match(/^\/(?:intl-[a-z]{2,5}\/)?(track|album|playlist|episode|artist)\/([A-Za-z0-9]{22})\/?$/);
    if (!m) return BAD;
    return { ok: true, kind: "spotify", url: `https://open.spotify.com/${m[1]}/${m[2]}`, embed: `https://open.spotify.com/embed/${m[1]}/${m[2]}` };
  }

  if (host === "soundcloud.com" || host === "www.soundcloud.com") {
    m = u.pathname.match(/^\/([A-Za-z0-9_-]{1,60})\/(sets\/)?([A-Za-z0-9_-]{1,120})\/?$/);
    if (!m || ["pages", "you", "discover", "search", "upload", "stream"].includes(m[1])) return BAD;
    const canon = `https://soundcloud.com/${m[1]}/${m[2] || ""}${m[3]}`;
    return { ok: true, kind: "soundcloud", url: canon, embed: `https://w.soundcloud.com/player/?url=${encodeURIComponent(canon)}&color=%23b2432a&show_teaser=false` };
  }

  if (["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtube-nocookie.com"].includes(host)) {
    let id = null;
    if (host === "youtu.be") id = (u.pathname.match(/^\/([A-Za-z0-9_-]{11})\/?$/) || [])[1];
    else if (u.pathname === "/watch") id = (u.searchParams.get("v") || "").match(/^[A-Za-z0-9_-]{11}$/)?.[0];
    else id = (u.pathname.match(/^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})\/?$/) || [])[1];
    if (!id) return BAD;
    return { ok: true, kind: "youtube", url: `https://www.youtube.com/watch?v=${id}`, embed: `https://www.youtube-nocookie.com/embed/${id}` };
  }

  if (/^[a-z0-9-]{1,63}\.bandcamp\.com$/.test(host)) {
    m = u.pathname.match(/^\/(album|track)\/([A-Za-z0-9_-]{1,120})\/?$/);
    if (!m) return BAD;
    // Bandcamp's player needs a numeric id that is not in the page URL, so these render as a plain link.
    return { ok: true, kind: "bandcamp", url: `https://${host}/${m[1]}/${m[2]}`, embed: null };
  }
  if (host === "bandcamp.com") {
    m = u.pathname.match(/^\/EmbeddedPlayer\/(album|track)=(\d{1,15})(?:\/|$)/);
    if (!m) return BAD;
    return {
      ok: true,
      kind: "bandcamp",
      url: `https://bandcamp.com/EmbeddedPlayer/${m[1]}=${m[2]}/`,
      embed: `https://bandcamp.com/EmbeddedPlayer/${m[1]}=${m[2]}/size=large/bgcol=ffffff/linkcol=b2432a/tracklist=false/artwork=small/transparent=true/`,
    };
  }
  return BAD;
}

export const EMBED_LABEL = { spotify: "Spotify", soundcloud: "SoundCloud", youtube: "YouTube", bandcamp: "Bandcamp" };
export const EMBED_HEIGHT = { spotify: 152, soundcloud: 166, youtube: 315, bandcamp: 120 };
