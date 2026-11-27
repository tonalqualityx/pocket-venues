// Preset lists and labels. Values are stored; labels are shown.

export const GENRES = [
  "Folk", "Americana", "Singer-songwriter", "Bluegrass", "Old-time", "Celtic", "Country", "Blues", "Soul", "Jazz",
  "Classical", "Choral", "Indie", "Rock", "Pop", "World", "Latin", "Gospel", "Hip hop", "Electronic",
  "Experimental", "Funk", "Reggae", "Children's",
];

export const RADII = [10, 25, 50, 100, 250];
export const ALERT_RADII = [25, 50, 100, 150];

export const MEDIUMS = { music: "Music", comedy: "Comedy", theatre: "Theatre", spoken_word: "Spoken word", other: "Other" };
export const LINEUPS = { solo: "Solo", duo: "Duo", trio: "Trio", band: "Band of 4 or more" };
export const SET_LENGTHS = { 30: "30 minutes", 45: "45 minutes", 60: "60 minutes", 90: "90 minutes or more" };
export const ORIGINALS = { originals: "All originals", mostly: "Mostly originals", mix: "A mix", covers: "Mostly covers" };
export const ARTIST_PAY = { tips: "Tips", hat: "Hat or donation", guarantee: "Guarantee", flexible: "Flexible" };
export const TRAVEL = { 10: "Within 10 miles", 25: "Within 25 miles", 50: "Within 50 miles", 100: "Within 100 miles", 250: "Within 250 miles", 0: "I tour" };
export const PA = { own: "I bring my own", provided: "I need one provided", either: "Either works" };

export const VENUE_TYPES = { living_room: "Living room", backyard: "Backyard", barn: "Barn or farm", cafe: "Cafe or restaurant", studio: "Studio or loft", other: "Other space" };
export const CAPACITY = { "<10": "Under 10", "10-20": "10 to 20", "20-30": "20 to 30", "30-50": "30 to 50", "50+": "50 or more" };
export const FORMATS = { listening: "Listening-room house concert", background: "Background music", featured: "Featured set", circle: "Open circle" };
export const SOUND = { acoustic: "Acoustic only", amplified: "Amplified is fine", loud: "Loud is fine" };
export const OFFERS = { food: "Food", stay: "A place to stay", pa: "PA and sound", piano: "Piano", parking: "Parking" };
export const VENUE_PAY = { tips: "Tips", donation: "Suggested donation", fee: "Flat fee", door: "Door split", flexible: "Flexible" };

export const CONTACT_METHODS = { email: "Email", phone: "Phone", website: "Website", instagram: "Instagram", other: "Other" };

export const ACCENTS = { clay: "Clay", pine: "Pine", plum: "Plum", marigold: "Marigold", denim: "Denim", dusk: "Dusk" };

export const DRAW = { "0-10": "About 0 to 10 people", "10-25": "About 10 to 25 people", "25+": "25 or more people", unsure: "Not sure yet" };
export const TOUR_NEEDS = { floor: "Floor space", bed: "A bed", meal: "A meal", pa: "A PA", none: "Nothing special" };

export const REPORT_REASONS = {
  spam: "Spam or a fake profile",
  unsafe: "Feels unsafe",
  harassment: "Harassment or hate",
  misleading: "Misleading or not what it says",
  other: "Something else",
};

/** One plain line under each report reason, for the admin queue. */
export const REPORT_GLOSS = {
  spam: "Ads, scams, or a profile that is not a real person or place.",
  unsafe: "Something about this person or place made the reporter feel unsafe.",
  harassment: "Abuse, threats or hate aimed at someone.",
  misleading: "Photos, claims or details that are not true.",
  other: "None of the above. Read what the reporter wrote.",
};

export const GENRE_SET = new Set(GENRES);

export function label(map, key) {
  return map[key] ?? String(key);
}

export function parseJsonArray(s) {
  try {
    const v = JSON.parse(s || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
