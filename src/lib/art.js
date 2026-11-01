// Placeholder art generated from a hash of the profile name. No stock photos, no images to load.
import { html, raw } from "./html.js";

export function hash32(s) {
  let h = 2166136261;
  for (const ch of String(s)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function initials(name) {
  const words = String(name || "").split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);
  const two = words.length > 1 ? words[0][0] + words[1][0] : (words[0] || "?").slice(0, 2);
  return two.toUpperCase();
}

export function artistArt(name, cls = "") {
  const h = hash32(name);
  const tile = h % 6;
  const cx = 18 + (h % 55);
  const cy = 20 + ((h >>> 5) % 55);
  const rings = [14, 26, 38, 50, 64].map((r) => `<circle cx="${cx}" cy="${cy}" r="${r}"/>`).join("");
  // The initials live inside the SVG, sized in viewBox units, so they scale with the tile at every size.
  return html`<div class="art art-a art-t${tile} ${cls}" aria-hidden="true"><svg class="art-svg" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" focusable="false"><g class="art-ripples" fill="none" stroke="currentColor" stroke-width="1.4">${raw(rings)}</g><text class="art-initials" x="50" y="50" text-anchor="middle" dominant-baseline="central" fill="currentColor">${initials(name)}</text></svg></div>`;
}

// Scenes are flat shapes in one dark tone. String lights are the shared motif.
const SCENES = {
  living_room: `<path d="M18 62h84v8H18z M14 52a6 6 0 0 1 6-6h8v24h-14z M92 46h8a6 6 0 0 1 6 6v18H92z M30 56h60v14H30z"/><path d="M62 18h-1.5v22H59v-3h-6l-4 16h26l-4-16h-6z" transform="translate(-4 4) scale(.8)"/>`,
  backyard: `<path d="M0 66h120v24H0z"/><rect x="82" y="46" width="5" height="22"/><circle cx="84.5" cy="38" r="17"/><circle cx="68" cy="46" r="10"/><path d="M16 56h18v10H16z M20 50h10v6H20z"/>`,
  barn: `<path d="M20 70V44l22-16 22 16v26z M62 70V44l22-16 22 16v26z" transform="translate(-4 2)"/><path d="M30 70V54h16v16z" fill="#FBF6EE" fill-opacity=".25" transform="translate(4 0)"/>`,
  cafe: `<path d="M14 36h92l-8 16H22z"/><path d="M20 52h80v24H20z"/><rect x="48" y="58" width="24" height="18" fill="#FBF6EE" fill-opacity=".25"/>`,
  studio: `<path d="M14 24h92v52H14z"/><path d="M26 34h30v14H26z M64 34h30v14H64z M26 54h30v14H26z M64 54h30v14H64z" fill="#FBF6EE" fill-opacity=".22"/>`,
  other: `<path d="M12 36l48-16 48 16z M20 40h6v34h-6z M94 40h6v34h-6z M12 74h96v6H12z M30 62h60v12H30z"/>`,
};

export function venueArt(name, type = "other", cls = "") {
  const h = hash32(name);
  const tile = h % 6;
  const scene = SCENES[type] || SCENES.other;
  const sag = 8 + (h % 6);
  const bulbs = [14, 30, 46, 62, 78, 94, 108]
    .map((x, i) => {
      const t = (x - 6) / 108;
      const y = 8 + sag * 4 * t * (1 - t) * 1.0;
      return `<circle cx="${x}" cy="${y.toFixed(1)}" r="2.2" fill="#F2B84B"/>`;
    })
    .join("");
  const wire = `<path d="M6 8Q60 ${8 + sag * 2} 114 8" fill="none" stroke="#241A22" stroke-opacity=".45" stroke-width="1"/>`;
  return html`<div class="art art-v art-t${tile} ${cls}" aria-hidden="true"><svg viewBox="0 0 120 90" preserveAspectRatio="xMidYMid slice" focusable="false"><g fill="#241A22" fill-opacity=".55">${raw(scene)}</g>${raw(wire + bulbs)}</svg></div>`;
}
