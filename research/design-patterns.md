# Pocket Venues: design research and recommended direction

Research date 2026-11-01. Screenshots in `research/shots/` (desktop 1440, mobile 390). Contrast ratios are computed (WCAG 2.x relative luminance) by `research/scripts/contrast.py`.

**Access notes.** Blocked by Cloudflare (403), skipped: Peerspace, Bandsintown, Resident Advisor. **Side Door is gone:** sidedooraccess.com now serves casino spam, and the company shut down Dec 31, 2025 (Billboard Canada) because ticketing and escrow never reached survivable volume. We have no screenshots, so its patterns below come from Ari Herstand's review and press coverage. Not found: a rigorous two-sided-marketplace UX writeup with measured results. What exists is agency portfolio and vendor content (Liminal, Contra, Produktly), so treat the marketplace-UX claims as practitioner consensus, not evidence.

---

## 1. Per-site findings

### Airbnb (search + map, cards, filters)
- **Card anatomy:** 4:3 photo with ~14px radius, status pill top-left ("Guest favorite"), heart top-right, then 3 text lines: "Type in Place" (bold), a muted detail line, then the price. Whole card is one click target, no box or border around it. Photo does all the work.
- **Results page:** count heading ("Over 1,000 homes in Burlington") plus a one-line honesty note under it. Single row of rounded chips (Allows pets, Kitchen, Hot tub...) that act as one-tap filters, with a separate "Filters" button for the full set. List left (2-col grid), map right with pins.
- **Mobile search:** the map is the first screen, with a draggable bottom sheet ("Over 1,000 homes") holding the list. The whole search collapses to one pill with a filter icon.
- **Search form:** one rounded pill split into 3 segments (Where / When / Who), each with a small bold label above a muted placeholder.
- **Listing page:** 1 large + 4 small photo mosaic, "Show all photos" button, a bordered "Guest favorite" trust strip with rating and review count, then a sticky booking card.
- **Avoid:** stacked first-visit modals (a fee notice and an AI-search toggle banner both covered the page in our screenshots). Also avoid price-first cards: we have no price.

### Hipcamp (closest in warmth and host-space feel)
- **Palette and type:** warm off-white page, near-black olive text, deep forest green for primary buttons, a single burnt orange for the search button and logo accent. Heavy, tight-tracked geometric sans for headlines ("Everywhere you want to camp."). Orange is used sparingly, which is why it works.
- **Home search has a mode toggle: "Destination | Roadtrip."** This is the best existing precedent for our "passing through" idea. Same pill, one extra tab.
- **Results card:** horizontal card (photo left ~200px, text right): ranked title ("1. Name"), one muted line "City, ST · 37 sites · Tents, RVs", two-line description, icon+label amenity row, then price and a button. Quick-filter chips carry icons (RV, Lodging, Pets, Fire).
- **Listing page:** hosted-by line is prominent ("Hosted by Kathleen · Oak Ridge, New Jersey"), verified check beside the title, host avatar overlapping the photo on mobile, award rows with laurel icons, sticky bottom action bar on mobile ("from $41/night | Check availability").
- **Host landing:** plain FAQ accordion ("How am I protected as a Host?", "What does Hipcamp expect of me?") on a sand-colored band. Reassurance beats persuasion for hosts.
- **Avoid:** thumbs-up percentages and review counts as the trust signal. We have no reviews at launch, so we need other cues (section 3). Also avoid a zoomed-out world map as the default results view.

### Groupmuse (the actual living-room concert model; plain but instructive)
- **Event page hero:** a real photo of people in a living room, with two overlay tags bottom-left: venue type ("Living room") and genre ("Planetary Music"). Exactly our two filter axes, surfaced as chips on the image.
- **Privacy done right:** location shows as neighborhood and city only ("View Ridge, Seattle"); exact address comes after reservation.
- **Facts row with icons:** "5 of 20 spots still available", "Bring your own drinks", "Dogs live here". This is a great model for venue house-rules chips.
- **Right rail:** a "This is a groupmuse" explainer box ("casual and friendly, hosted by community members") before the hosts list. Hosts show avatar, first name + initial, and a "Superhost" shield badge. Explaining the format on every page is smart for a new category.
- **Host landing:** "Hosting is completely free" and "Chat with our team" are the two reassurances, in a solid panel over a laughing-people photo.
- **Calendar filters:** city select, free-text search, sort select, and a count ("Showing 90 upcoming concerts").
- **Avoid:** default Bootstrap look (underlined link titles, a stark green button, gray "?" placeholder avatars that read as "missing"). Its community standards page states values and a report path but describes no vetting or badges.

### Side Door (defunct; closest competitor, so study the failure)
- **Worth copying:** one account can own multiple artist profiles. Show calls are posted per city and every host in that city is notified. Staff vetted new profiles, with post-show reviews after that.
- **What broke:** a call needed a single city, so small towns near a big city got ignored. A call could not cover a multi-artist bill, so tour routing was clunky. Ticketing and escrow became the business, and the business could not carry them. **Our "passing through" with a route and radius directly fixes the first two gaps.** Staying free and payment-free avoids the third.
- **Avoid:** making the platform the payment rail.

### Sofar Sounds (curated warmth, secrecy as feature)
- **Palette:** near-black header, cream and gold. Display face is a heavy high-contrast serif (Didone-style) on a geometric sans, gold pill button in uppercase with wide tracking. Feels like a candlelit room.
- **Photography:** crowd-eye-view shots with string lights. Imagery sells "you are in the room."
- **City pages** (e.g. /cities/vermont): the city is the unit of browsing, not the venue.
- **Concept to borrow (from prior knowledge of Sofar, not seen on the pages we captured):** venue addresses are revealed only after you commit. That matches our city-level-only rule, and people accept it.
- **Avoid:** email-gated hero, 10%-off popup over the city page, cookie wall that eats the first screen.

### Bandcamp (artist pages, embeds)
- **Artist pages are skinned by the artist:** custom header image, custom page background (the Khruangbin page is coral, content sits on a white panel). Identity without breaking structure. We can offer an "accent color" picker that only changes a few tokens.
- **Layout:** square art as the main visual unit, a plain player at the top of the page (play button, scrubber, track title), a narrow right rail with avatar, location, bio, **"shows" list with next dates**, links, and discography.
- **Mobile:** artist strip with "follow" on a sticky bar, tabs (music, merch, community), big square art, then the player.
- **Home:** headline stat ("Fans have paid artists $1.83 billion") and a live "Selling right now" ticker with timestamps ("27 seconds ago"). A small live-activity strip builds trust in a platform with little content.
- **Avoid:** Helvetica-gray default chrome and blue underlined links. Embeds should be lazy: render a click-to-load poster, not an iframe, until tapped.

### Songkick (tour dates, "near you" alerts)
- **Artist hero:** a green "On tour" status, a "Track artist" button, and a coach mark: "Get notified when they play near you." Plus social proof: "8,791 fans get concert alerts for this artist."
- **"Nearest concerts to you [your city]"** has a clear empty state with an action ("Track future tour dates. We'll let you know when this artist is touring near you" + "Get notified"). The venue-side mirror of this is our alert opt-in.
- **Filters:** pill rows for date (Tonight / This weekend / This month / month names / custom range) and genre.
- **Avoid:** ads in the page flow, and the dead end on its metro page ("Currently there are 0 upcoming events" with nothing to do). Bandsintown's "trackers" model is the same (fans track an artist, get email/push on each new date), but we could not capture it.

### Dice (and RA, blocked)
- **Event page:** the poster image is the hero. Date in a single accent color (yellow) under the title, venue and city on their own line, one price block with the sentence "The price you'll pay. No surprises later." One big CTA.
- **Browse:** icon-labelled category tiles (Gigs, DJ, Party, Social), a "Connect Spotify" onboarding card inline, then horizontal rails titled "Popular Events in [city]".
- **Takeaway:** the date is the most important piece of metadata, so give it its own color and line. Also, one plain-language trust sentence beside the action.
- **Avoid:** the black, ultra-condensed nightlife aesthetic. Wrong mood. Also the cookie modal that covers the page.

### Concerts in Your Home / Listening Room Network
- **Best content in the category:** "What is a house concert?" bullet list: 15-50 people, host spends $50-125 on food and drink, attendees give a suggested $10-20 donation, performers bring their own gear, "host does not profit." Plain facts reassure first-time hosts better than slogans.
- **Photography:** candid joy shots (a woman covering her mouth, laughing at a performer). Real faces sell the idea.
- **Avoid:** white nav text over a busy slider photo (illegible), a dated structure. We found no public browse of artists or venues on the pages we saw, only network sign-up and login.

### Writeups (marketplace and directory UX)
- **Empty states** (eBay Playbook, SAP Fiori, PatternFly): answer what happened, why, and what to do next. Do not apologize or blame the user. Skip large illustrations in small containers.
- **Role-split onboarding** (Produktly, vendor content, low confidence): two paths at signup (listing creation vs discovery) with separate guidance, not one generic tour.
- **Trust** (Liminal healthcare marketplace, agency portfolio): credentials verification, data privacy and reputation signals together. We adapt this to light-touch: verified email, completeness, vouches.
- **Directory cards** (CUNY directory thread): make the whole card clickable but keep secondary links usable inside it (use a stretched pseudo-element link).

---

## 2. Recommended direction

**Mood:** "A lit window in the evening." Warm paper, soft serif headlines, terracotta and pine, one marigold spark for "tonight / passing through." Human, hand-made, a bit editorial. Closer to Hipcamp and Groupmuse's content than Sofar's drama; not nightlife, not SaaS.

### Palette (all contrast ratios computed)
| Token | Hex | Use |
|---|---|---|
| `--paper` | `#FBF6EE` | page background |
| `--card` | `#FFFFFF` | cards, inputs |
| `--sand` | `#F1E7D6` | bands, chips background, hover |
| `--ink` | `#2A211B` | body text |
| `--ink-2` | `#5E5148` | secondary text |
| `--clay` | `#B2432A` | primary buttons, links on light |
| `--clay-dark` | `#8F3320` | hover / pressed / links on sand |
| `--pine` | `#2F5A4D` | venue accent, focus ring, success |
| `--pine-tint` | `#DCE8E1` | venue chip bg |
| `--plum` | `#5A3B58` | artist accent |
| `--marigold` | `#F2B84B` | "passing through" / tonight highlight (background only) |
| `--dusk` | `#241A22` | footer / dark band |
| `--line` | `#E3D6C2` | decorative dividers only |
| `--control` | `#857464` | input and chip borders |

**AA pairs (normal text needs 4.5, UI components 3):**
- ink on paper **14.66**; ink on card 15.77; ink on sand 12.87
- ink-2 on paper **7.11**; ink-2 on sand 6.24
- paper on clay (button text) **5.23**; white on clay 5.63; clay on paper (links) 5.23; clay on sand 4.60
- paper on clay-dark 7.33; clay-dark on sand 6.44
- paper on pine **7.25**; pine on pine-tint 6.20; paper on plum **8.87**
- ink on marigold **8.81** (never white on marigold)
- paper on dusk 15.67; marigold on dusk 9.42
- control border `#857464` vs paper **4.17** (passes the 3:1 UI rule). `--line` is 1.33, so never use it to mark an input.

Rule: clay is the one action color. Artist = plum, venue = pine, passing-through = marigold. Never color alone; pair with an icon and label.

### Type
- **Display:** Fraunces (Google Fonts), weights 600 and 700, optical size axis on. Warm, soft, slightly quirky.
- **Body/UI:** Figtree, weights 400, 500, 600. Friendly geometric sans, good at small sizes.
- Fallbacks: `Fraunces, Georgia, serif`; `Figtree, system-ui, -apple-system, "Segoe UI", sans-serif`.
- Scale (ratio 1.25, body 16px/1.55): 14, 16, 20, 25, 31, 39, 49. Headlines line-height 1.15, letter-spacing -0.01em. Use `clamp()` for h1 (31 to 49). Dates and labels: Figtree 600, 14px, uppercase, 0.06em tracking.
- Body copy never below 16px on mobile (inputs 16px prevents iOS zoom).

### Spacing, radius, elevation
- 4px base grid: 4, 8, 12, 16, 24, 32, 48, 72. Page gutter 16px mobile, 32px desktop; max content 1180px; reading column 680px.
- Radius: cards 16px, images inside cards 12px, inputs 12px, chips and buttons fully pill (999px).
- Shadow: `0 1px 2px rgba(42,33,27,.08), 0 8px 24px rgba(42,33,27,.08)` on hover only; at rest use a 1px `--line` border.
- Tap targets 44px minimum. Focus ring: `outline: 3px solid #2F5A4D; outline-offset: 2px` (7.25:1 on paper).

### Imagery when nothing is uploaded (demo data, no photos)
Generate everything in SVG/CSS from a hash of the profile name. No stock photos, ever.
- **Artist (1:1):** diagonal two-stop gradient + big Fraunces initials (first letters of up to 2 words) + a faint concentric-arc pattern (sound ripples) at 12% opacity. Six tile pairs, all with computed text contrast: clay to `#7A2A3A` (white, 5.63 to 9.46); pine to `#1F3F47` (white, 7.81+); plum to `#3A2A4F` (white, 9.54+); marigold to `#E58F5A` (ink, 6.31+); pine-tint to `#9DBFAE` (ink, 7.88+); sand to `#E0B98F` (ink, 8.64+).
- **Venue (4:3):** the same gradient set at dusk tones, with a flat SVG scene by venue type in a single darker tone: living room (lamp + sofa arc), backyard (tree + string-light catenary), barn (gabled roof), café (awning + cup), plus a generic "porch." String lights are the shared motif, so the set feels like one family.
- Always show a quiet "Add a photo" chip for the owner on the placeholder only. Uploaded photos replace tiles with no layout shift (fixed aspect ratios).

---

## 3. Page-by-page layout

**Landing (both audiences).** Two-door hero: headline in Fraunces ("Music in living rooms. Free for everyone.") and, under it, a segmented control **[Find a venue | Find an artist | I'm passing through]** that swaps one location pill (modeled on Hipcamp's Destination/Roadtrip tab). Below: three-step "how it works" per audience as two side-by-side cards (stack on mobile); a "What's a house concert?" fact list in the Concerts-in-Your-Home style (15-50 people, free to host, no payments); a "Recently added near you" rail; a "Passing through soon" strip in marigold. No modals, no cookie wall (we use no ad trackers).

**Browse/search.** Top: one search pill (place + radius) and a tab switch **Artists | Venues**. Chips row (genre for artists, venue type for venues, plus "Has a piano," "Outdoor," "Accessible," "Kids welcome") with a "More filters" drawer; sticky on scroll; active chips filled pine/plum with a check. Result count and distance sort ("12 venues within 25 mi"). Results as a grid: 3 columns desktop, 1 mobile (or 2 for artists). **Map is optional:** a "Show map" toggle (Airbnb style: list left, map right on desktop; list default on mobile with a floating "Map" button). Venue pins are fuzzed to a circle of city-scale, never a point.
- **Artist card:** 1:1 art, name, "City · distance", 2 genre chips, one-line bio, optional marigold "On tour" dot.
- **Venue card:** 4:3 art, name, "Type in City · distance", capacity chip ("Seats ~25"), host first name.
- Whole card is a link; heart/"Save" top-right; no prices anywhere.

**Artist profile.** Hero band with accent color (Bandcamp-style choice from 6 swatches), square portrait/art, name, city, genre chips, "Plays solo / duo / band of 4," typical set length. Player area: lazy click-to-load Bandcamp/YouTube/SoundCloud embeds. Right rail (below on mobile): "Passing through" list with dates and routes, "Needs: no PA / bring own PA", links, contact button ("Say hello," via on-site message). Sticky bottom bar on mobile with the contact button. Report link in the footer of the card.

**Venue profile.** Photo mosaic (or the placeholder scene), title, "Hosted by [first name] · [City, ST]" plus verified-email badge, quick facts row with icons (capacity, seating, indoor/outdoor, parking, dogs live here, accessibility), house-rules chips ("Quiet after 10pm," "Potluck welcome"), short "About our space." **Address is never shown:** a coarse map circle (about 5 km) and the line "Exact address shared after you both agree." Contact button, same sticky bar.

**"Passing through" post.** A simple 3-step form: where from/to (add stops as city chips), dates per stop (a day range), what you need (floor space, a place to sleep, none). Output: a card with a route line (dots connected by a line, marigold at today). **Venue-side alert feed:** a "Passing through" tab on the venue dashboard. Rows: artist tile, "Arriving Nov 14-16 · 20 miles from you," two buttons: **"Interested"** (sends a hello) and **"Not this time."** Group by week. Opt-in controls: radius slider (10-100 mi), genres, "pause alerts." Songkick-style coach mark on first view: "Get notified when artists pass near you."

**Account dashboard (multi-profile).** Profile switcher at the top (avatar chips with "+ Add profile," Side Door's multi-profile model done with visible chips, not a dropdown). Each profile is a card with status ("Draft," "Live"), completeness bar ("3 of 5 done"), and quick actions. Sections: Messages, Saved, Alerts. One account, many hats; make the current hat obvious with the accent color (plum or pine) in the header bar.

**Onboarding.** Step 0: "I want to play / I want to host / Both." Split paths (role-split principle), 3-4 screens each, one question per screen, a progress dots bar, skippable photo step ("We'll make you a pretty placeholder"). Finish with a live preview of the card the user just built, then a prompt to create the second profile if they chose Both.

**Empty states** (what happened, why, what next; no apology): "No venues within 25 miles yet. Try 60 miles, or [get notified when one joins]." A grid of ghost cards is not needed; one clear block with one button, set on sand. Dashboard empty: "Your profile is not live yet. Add a photo and a few words to publish." Alert feed empty: "No one is passing through yet. Artists post their routes here."

**Trust and safety** (light and visible, no payment risk).
- Verified-email badge (a check in a pine circle, with the label spelled out), "Member since," completeness badge.
- **Report** link on every profile and message; a one-screen form with 5 reasons.
- A **Safety guide**, linked in the footer and in the first-message composer: meet in public first, bring a friend, share your plans, trust your gut. Groupmuse-style community standards: inclusive, respectful, accessible.
- Address-privacy line on every venue. The first message composer carries a reminder: "Keep contact on Pocket Venues until you're comfortable."
- Hipcamp-style host reassurance FAQ ("What is expected of me?").

---

## 4. Mobile-first notes
- Design at 390px and add columns up. Gutters 16px; one primary action per screen. Sticky bottom action bar on profiles (Hipcamp pattern). Search collapses to a single pill that opens a full-screen sheet.
- Filters: horizontal scrolling chip row (no wrapping), "More filters" opens a bottom sheet with an Apply button showing the result count. Map: a floating "Map" pill toggles a full-screen map; no split view under 900px.
- Alert feed rows are swipeable cards but always keep visible buttons.
- Inputs 16px font; `inputmode` and `autocomplete` set; tap targets 44px; avoid hover-only affordances.
- Perf for plain HTML/CSS/JS: the placeholders are inline SVG, so no image weight; fonts: 2 families, `display=swap`, preload Fraunces 600. Lazy-load embeds as click-to-play posters. Respect `prefers-reduced-motion` and add a dark `--dusk` theme later, not at launch.
- No modals on first load, no cookie wall: in our captures Airbnb, Sofar, Dice and Bandcamp each had an overlay covering their own first screen.

---

## Screenshots index (all in `research/shots/`, each as -desktop.png and -mobile.png)
Worked: airbnb-home, airbnb-page2 (search), airbnb-listing; hipcamp-home, hipcamp-page2 (search), hipcamp-listing, hipcamp-host; sofar-home, sofar-vermont; groupmuse-home, groupmuse-event, groupmuse-host, groupmuse-calendar; bandcamp-home, bandcamp-page2 (Daily), bandcamp-artist, bandcamp-album; songkick-home, songkick-metro, songkick-artist; dice-home, dice-browse, dice-event; concertsinyourhome-home, concertsinyourhome-org, concertsinyourhome-houseconcerts.
Partly obscured by a popup/cookie dialog: sofar-vermont, sofar-home (mobile), airbnb-home/page2 (fee modal), bandcamp-home, dice-browse and dice-event (cookie bar).
Skipped/blocked: peerspace, bandsintown, ra (403 Cloudflare); sidedoor (domain lapsed, serves spam; shot is not usable); houseconcerts.com (domain for sale).
