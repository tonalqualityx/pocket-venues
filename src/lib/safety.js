// The safety guide's advice, in one place. /safety lists all of it; the onboarding safety step shows four lines from it.
export const SAFETY_HOST = [
  ["Talk first.", "Say hello in the app, then trade a few messages or a short call before you share anything else."],
  ["Hold your address back.", "Share it only after you have talked and feel comfortable. Pocket Venues never shows it."],
  ["Meet in public first", "if you can, or have a friend there the first time."],
  ["Ask for a video or a reference.", "A real artist will not mind."],
  ["Be clear about the plan.", "Who comes, how long, where people park, and whether anyone is staying over."],
  ["Trust your gut.", "You never owe anyone a yes. Not this time is a full answer."],
];
export const SAFETY_PLAY = [
  ["Tell someone where you are going.", "Share the address and the time with a friend before you head out."],
  ["Never pay to play.", "Hosts do not charge artists. If someone asks for money up front, walk away and report it."],
  ["Confirm in writing.", "Date, time, pay, what you need, and whether there is a place to stay."],
  ["Be careful with lodging.", "If you will sleep over, agree on it plainly and ahead of time. Have a backup."],
  ["Check the room.", "Look up the host, ask who else will be there, and keep your own transport."],
  ["Leave if it feels wrong.", "The show can wait. You cannot."],
];

/** The four lines the onboarding safety step shows for each path, by their place in the lists above. */
export const ONBOARDING_SAFETY = {
  artist: [SAFETY_PLAY[0], SAFETY_PLAY[1], SAFETY_PLAY[2], SAFETY_PLAY[5]],
  venue: [SAFETY_HOST[0], SAFETY_HOST[1], SAFETY_HOST[2], SAFETY_HOST[5]],
};
