// The editor tabs. One editor per profile, one tab at a time, each saved on its own.
// The key is the `?tab=` value and the last part of the save URL; basics is the default and has no query.
export const ARTIST_TABS = { basics: "Basics", music: "Music", shows: "Shows", contact: "Contact" };
export const VENUE_TABS = { basics: "Basics", space: "The space", shows: "Shows", contact: "Contact", alerts: "Touring alerts" };

export const TABS = { artist: ARTIST_TABS, venue: VENUE_TABS };
export const PUBLIC_PREFIX = { artist: "a", venue: "v" };

export const hasTab = (kind, tab) => typeof tab === "string" && Object.prototype.hasOwnProperty.call(TABS[kind], tab);

/** The page for one tab of a profile's editor. The first tab is the default, so it has no query. */
export const tabUrl = (kind, id, tab = "basics") => `/dashboard/${kind}s/${id}/edit${tab === "basics" ? "" : `?tab=${tab}`}`;
/** Where one tab's form posts. */
export const tabSaveUrl = (kind, id, tab) => `/dashboard/${kind}s/${id}/edit/${tab}`;
