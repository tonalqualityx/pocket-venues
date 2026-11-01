const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Today's date (YYYY-MM-DD) in US Eastern time, so a stop ending today stays visible all day. */
export function today(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function isDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function parts(s) {
  const [y, m, d] = s.split("-").map(Number);
  return { y, m, d };
}

/** "Nov 14-16", "Nov 28 - Dec 1", "Dec 30 - Jan 2, 2027". Plain hyphen only. */
export function fmtRange(from, to) {
  const a = parts(from);
  const b = parts(to || from);
  if (from === to || !to) return `${MONTHS[a.m - 1]} ${a.d}${a.y !== b.y ? `, ${a.y}` : ""}`;
  if (a.y === b.y && a.m === b.m) return `${MONTHS[a.m - 1]} ${a.d}-${b.d}`;
  if (a.y === b.y) return `${MONTHS[a.m - 1]} ${a.d} - ${MONTHS[b.m - 1]} ${b.d}`;
  return `${MONTHS[a.m - 1]} ${a.d}, ${a.y} - ${MONTHS[b.m - 1]} ${b.d}, ${b.y}`;
}

export function fmtDay(s) {
  const p = parts(s);
  return `${MONTHS[p.m - 1]} ${p.d}`;
}

export function fmtMonthYear(iso) {
  const d = new Date(iso);
  return `${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Monday of the week containing the date, as YYYY-MM-DD. */
export function weekStart(s) {
  const d = new Date(s + "T00:00:00Z");
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

export function nowIso() {
  return new Date().toISOString();
}

export function addMinutes(iso, min) {
  return new Date(new Date(iso).getTime() + min * 60000).toISOString();
}
