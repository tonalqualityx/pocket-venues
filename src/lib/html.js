// The one escaping helper. Every piece of user text reaches the page through html`...`.
// Interpolated values are escaped unless they are already Safe (produced by html`` or raw()).

const MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" };

export class Safe {
  constructor(s) {
    this.s = s;
  }
  toString() {
    return this.s;
  }
}

export function esc(v) {
  return String(v ?? "").replace(/[&<>"'`]/g, (c) => MAP[c]);
}

/** Mark a string as trusted markup. Only for static literals we wrote ourselves (icons, art). */
export function raw(s) {
  return new Safe(String(s));
}

function render(v) {
  if (v instanceof Safe) return v.s;
  if (Array.isArray(v)) return v.map(render).join("");
  if (v === false || v === null || v === undefined) return "";
  return esc(v);
}

export function html(strings, ...vals) {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) out += render(vals[i]) + strings[i + 1];
  return new Safe(out);
}

/** Only http(s) URLs may reach an href. Anything else becomes "#". */
export function safeHref(u) {
  try {
    const x = new URL(String(u));
    if (x.protocol === "https:" || x.protocol === "http:") return x.toString();
  } catch {}
  return "#";
}
