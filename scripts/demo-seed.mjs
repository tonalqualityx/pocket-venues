#!/usr/bin/env node
// Generates seed/demo.sql: fictional demo users, profiles, tours, alerts and hellos.
// Every name, bio and address here is made up. Place ids resolve by name + state.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const json = (v) => q(JSON.stringify(v));
const place = (s) => {
  const [n, st] = s.split("|");
  return `(SELECT id FROM places WHERE name = ${q(n)} AND state = ${q(st)} ORDER BY id LIMIT 1)`;
};

// ---- places lookup for alert matching ----
const coords = new Map();
for (const line of readFileSync(join(root, "data", "places.csv"), "utf8").split(/\r?\n/).slice(1)) {
  const m = line.match(/^(?:"([^"]*)"|([^,]*)),([A-Z]{2}),([-\d.]+),([-\d.]+)$/);
  if (m) coords.set(`${m[1] ?? m[2]}|${m[3]}`, [parseFloat(m[4]), parseFloat(m[5])]);
}
const hav = (a, b) => {
  const r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 3958.7613 * Math.asin(Math.min(1, Math.sqrt(x)));
};
const at = (s) => {
  const c = coords.get(s);
  if (!c) throw new Error("unknown place " + s);
  return c;
};

// ---- owners ----
const persons = [
  "Tessa Alder", "Dale Whitcomb", "Ines Calloway", "Priya Raman", "Amos Duquette", "Wren Okafor", "Lillian Sparrow", "Margit Lund", "Ellis Boone", "Camila Vega",
  "Hollis Grange", "Barnaby Pell", "Noor Haddad", "Cassius Reed", "Bess Lindqvist", "Jo Marchetti", "Gus Abernathy", "Sunny Halloran", "Kofi Mensah", "Orla Whitcombe",
  "Delta Prince", "Tamsin Pryce", "Rufus Tilley", "Harlan Voss", "Teodora Brandt", "Colm Rafferty", "Pia Nakamura", "Walt Eriksen",
];
const hosts = [
  "Maeve Doyle", "Nate Ferreira", "Frances Ackley", "Opal Winters", "Jordan Pike", "Alma Reyes", "Ruth Castellano", "Henry Okoye", "Joan Whitaker", "Leo Brandvold",
  "Marguerite Sol", "Ben Aldrich", "Cora Lindgren", "Silas Thorne", "Paulette Roy", "Dev Patel", "Ingrid Soto", "Hannah Moreau", "Walter Quinn",
];
const stamp = (i) => `2026-0${3 + (i % 7)}-${String(2 + ((i * 7) % 25)).padStart(2, "0")}`;
const owners = [
  ["demo@pocketvenues.com", "Sam Rowan", 1, "2026-03-14"],
  ["admin@pocketvenues.com", "Pocket Venues Admin", 0, "2026-03-01"],
  ...persons.map((n, i) => [`artist${String(i + 1).padStart(2, "0")}@seed.pocketvenues.invalid`, n, 0, stamp(i)]),
  ...hosts.map((n, i) => [`host${String(i + 1).padStart(2, "0")}@seed.pocketvenues.invalid`, n, 0, stamp(i + 11)]),
];
const artistUid = (o) => (o === 0 ? 1 : o + 2);
const venueUid = (o) => (o === 0 ? 1 : 30 + o);

// ---- artists ----
// [owner, name, place, genres, lineup, set, originals, payment, travel, accent, bio, embeds, needs{pa,power,stay}, allAges, created]
const A = [
  [0, "Juniper Hollow", "Montpelier|VT", ["Folk", "Old-time"], "duo", 60, "mostly", "hat", 100, "pine", "We are two people who met at a contra dance and never stopped playing together. Fiddle, banjo, two voices, and a few songs we wrote about the Winooski. We like small rooms where we can hear people breathe. We bring a little amp but rarely need it. Happy to teach a tune at the end if folks want.", ["https://open.spotify.com/track/0000000000000000000000"], { pa: "own", power: 0, stay: 0 }, 1, "2026-08-10"],
  [0, "Marlow Finch", "Burlington|VT", ["Singer-songwriter", "Indie"], "solo", 45, "originals", "tips", 50, "denim", "I write quiet songs on a guitar that has seen better decades. Most of them are about leaving places and coming back to them. I have played in kitchens, a laundromat, and one very patient barn. Sets run about 45 minutes with a couple of stories in between.", ["https://www.youtube.com/watch?v=aaaaaaaaaaa"], { pa: "own", power: 0, stay: 0 }, 1, "2026-08-22"],
  [1, "Tessa and the Porch Lights", "Ithaca|NY", ["Americana", "Country"], "trio", 90, "mostly", "guarantee", 0, "clay", "Three friends from Ithaca with a lap steel, an upright bass and a lot of harmony. We tour a few weeks every fall and spring and stay with hosts when we can. Our shows are two sets with a break for pie, if the host has pie.", ["https://open.spotify.com/album/1111111111111111111111", "https://soundcloud.com/porchlights/porch-light-sessions"], { pa: "either", power: 1, stay: 1 }, 1, "2026-09-02", 150],
  [2, "Cold Creek Pickers", "Boulder|CO", ["Bluegrass", "Americana"], "band", 90, "mix", "guarantee", 0, "dusk", "Five of us, all acoustic, one microphone if you have it and none if you do not. We play bluegrass the way we learned it, plus some songs we wrote on the road. We have done house shows from Colorado to Maine and love a room with a wooden floor.", [], { pa: "own", power: 0, stay: 1 }, 1, "2026-08-30", 250],
  [3, "Ines Calloway", "Portland|OR", ["Singer-songwriter", "Folk"], "solo", 60, "originals", "flexible", 0, "plum", "I am a songwriter from Oregon who tours with a guitar and a suitcase of harmonicas. My songs are plain and a little sad, and people tell me they laugh more than they expect to. I would love to be in a room where we all sit close.", ["https://ines.bandcamp.com/album/small-weather"], { pa: "own", power: 0, stay: 1 }, 1, "2026-09-12", 250],
  [4, "The Birch Street Quartet", "Northampton|MA", ["Classical"], "band", 60, "mix", "guarantee", 100, "dusk", "Two violins, a viola and a cello. We play Haydn, Beethoven and a lot of living composers, and we talk a little about each piece before we play it. A room with a hard floor and about thirty chairs is perfect. We bring our own stands and need good light.", [], { pa: "own", power: 0, stay: 0 }, 1, "2026-09-05"],
  [5, "Amos Duquette", "Brattleboro|VT", ["Blues", "Americana"], "solo", 60, "mix", "hat", 75, "clay", "I play slide guitar on a resonator that belonged to my uncle. Delta tunes, some Piedmont, and a few I made up in my kitchen. I have been doing this for thirty years and I still get nervous before every show, which I think is a good sign.", [], { pa: "own", power: 0, stay: 0 }, 1, "2026-07-18"],
  [6, "Wren Okafor Trio", "Pittsburgh|PA", ["Jazz"], "trio", 75, "mix", "guarantee", 0, "denim", "Piano, bass and drums, no amps needed in the right room. We play standards, a few originals, and requests if you shout them kindly. A real piano helps us a lot, but we can bring a keyboard if we have to.", ["https://www.youtube.com/watch?v=bbbbbbbbbbb"], { pa: "provided", power: 1, stay: 0 }, 1, "2026-08-15", 250],
  [7, "Lillian Sparrow", "Concord|NH", ["Folk", "Singer-songwriter"], "solo", 45, "originals", "tips", 60, "pine", "Autoharp, a banjo with a wobbly neck, and songs about the state I grew up in. I have been playing living rooms in New Hampshire for six years. I like to keep it low and close, with the lights a little down.", ["https://open.spotify.com/track/2222222222222222222222"], { pa: "own", power: 0, stay: 0 }, 1, "2026-09-20"],
  [8, "Notch Road Singers", "Plymouth|NH", ["Choral", "Gospel"], "band", 45, "mix", "hat", 60, "plum", "A dozen neighbors who sing together on Thursday nights. We do shape note hymns, spirituals and a few rounds, no accompaniment. We can bring all twelve or a smaller group of six for a tight room. Everyone is invited to join the last song.", [], { pa: "own", power: 0, stay: 0 }, 1, "2026-10-04"],
  [9, "Moth Hour", "Portland|ME", ["Electronic", "Experimental"], "solo", 45, "originals", "flexible", 50, "dusk", "Slow electronic music made with synthesizers, a tape loop and a lot of patience. It is for listening, not dancing. I play seated, in low light, at a volume you can talk over. Rooms with good rugs make it sound better.", [], { pa: "own", power: 1, stay: 0 }, 1, "2026-09-28"],
  [10, "Mariposa Vega", "Worcester|MA", ["Latin", "World"], "duo", 60, "mix", "tips", 75, "marigold", "Guitar, charango and two voices. We play boleros, cumbia, nueva cancion and a few songs from our grandparents' villages. We like to explain the stories so people can sing the choruses with us. Families are very welcome.", [], { pa: "own", power: 0, stay: 0 }, 1, "2026-08-08"],
  [11, "Hollis Grange", "Rockland|ME", ["Folk", "Celtic"], "band", 75, "mix", "hat", 100, "pine", "Fiddle, whistle, bouzouki and a bodhran. We play tunes from Ireland and Cape Breton and a few songs about the coast of Maine. We are four people over fifty who still love a session more than a stage.", [], { pa: "own", power: 0, stay: 0 }, 1, "2026-07-30"],
  [12, "Dr. Pell's Medicine Show", "Asheville|NC", ["Old-time", "Bluegrass"], "band", 75, "mostly", "guarantee", 0, "clay", "An old-time string band that plays for dancers and listeners both. We wear ties, mostly as a joke. We tour in a van with a leaky roof and would be glad for a floor to sleep on.", ["https://soundcloud.com/drpell/medicine-show-live"], { pa: "own", power: 0, stay: 1 }, 1, "2026-09-09", 250],
  [13, "Noor and Eli", "Cambridge|MA", ["World", "Jazz"], "duo", 60, "originals", "flexible", 100, "denim", "Oud and clarinet. We write pieces that sit somewhere between Baghdad and Boston and we improvise a lot. No two shows are alike. We bring everything we need and ask only for a quiet room.", [], { pa: "own", power: 0, stay: 0 }, 1, "2026-10-11"],
  [14, "Cassius Reed", "Springfield|VT", ["Soul", "Funk"], "solo", 60, "mix", "tips", 75, "marigold", "One man, a keyboard and a loop pedal. Soul covers, my own funk tunes and a lot of talking. People tell me I sound like a band. I use a small amp and I am glad to turn it down.", [], { pa: "own", power: 1, stay: 0 }, 1, "2026-08-27"],
  [15, "Bess Lindqvist", "Hanover|NH", ["Classical"], "solo", 60, "mix", "guarantee", 100, "plum", "Cello. Bach suites, some Kodaly and a few pieces written for me by friends. I like to play in rooms small enough that I can see everyone's face. I need a sturdy chair without arms.", [], { pa: "own", power: 0, stay: 0 }, 1, "2026-09-16"],
  [16, "The Late Bloomers", "Portsmouth|NH", ["Indie", "Rock"], "band", 60, "originals", "tips", 60, "denim", "Four people in our thirties who started a band because we missed having one. Jangly guitars, honest lyrics, a drummer who plays with brushes in small rooms. We can play unplugged if your neighbors are close.", ["https://open.spotify.com/track/3333333333333333333333"], { pa: "either", power: 1, stay: 0 }, 1, "2026-10-14"],
  [17, "Gus Abernathy", "Belfast|ME", ["Folk", "Country"], "solo", 60, "mostly", "hat", 100, "clay", "A retired boatbuilder who took up songwriting at sixty. Fingerpicked guitar, a voice like gravel in a coffee can, and songs about the water and the people who work on it. I will play anywhere there is a chair.", [], { pa: "own", power: 0, stay: 0 }, 1, "2026-07-25"],
  [18, "Sunny Halloran", "Amherst|MA", ["Children's", "Folk"], "solo", 30, "mix", "guarantee", 50, "marigold", "I play songs for kids and the grownups who bring them. Singalongs, silly ones, a few quiet ones for the end. Forty minutes is plenty for small listeners. I have a puppet named Gordon who helps.", [], { pa: "own", power: 0, stay: 0 }, 1, "2026-08-19"],
  [19, "Kofi Mensah", "Pittsfield|MA", ["Hip hop", "Soul"], "solo", 45, "originals", "flexible", 75, "dusk", "I write and perform spoken word over live beats and a looper. Most of it is about work, family and the town I came back to. I like rooms where people listen closely and talk back after.", [], { pa: "either", power: 1, stay: 0 }, 0, "2026-09-24"],
  [20, "Orla Whitcombe", "Middlebury|VT", ["Celtic", "Folk"], "solo", 60, "mix", "hat", 75, "pine", "Fiddle and voice. Slow airs, jigs and the songs my grandmother sang in the kitchen. I teach fiddle at the college and love playing for people who have never heard a tune up close.", [], { pa: "own", power: 0, stay: 0 }, 1, "2026-08-05"],
  [21, "Delta Mae Prince", "Albany|NY", ["Blues", "Gospel"], "solo", 60, "mix", "guarantee", 150, "plum", "Piano and a big voice. I grew up singing in church and playing barrelhouse on Saturday nights, and my shows have a bit of both. If you have a piano that is in tune, I will make it sing.", [], { pa: "own", power: 0, stay: 0 }, 1, "2026-09-03"],
  [22, "The Quiet Ocean", "Bar Harbor|ME", ["Indie", "Experimental"], "duo", 45, "originals", "tips", 100, "denim", "Two voices, a guitar and a few found instruments, like a jar of sea glass and a hand saw. We make slow songs that sound like fog. We prefer to play without amplification and with the lights low.", [], { pa: "own", power: 0, stay: 1 }, 1, "2026-10-08"],
  [23, "Rufus and Clementine", "Woodstock|VT", ["Country", "Americana"], "duo", 60, "mix", "tips", 75, "clay", "We are married, which makes the harmonies easier and the arguments about set lists louder. Classic country, a few of our own, and a cover of a song we both swear we wrote first.", [], { pa: "own", power: 0, stay: 0 }, 1, "2026-08-12"],
  [24, "Harlan Voss", "Philadelphia|PA", ["Jazz", "Funk"], "trio", 75, "mix", "guarantee", 0, "marigold", "Organ trio, the kind with a Hammond we have to drive in a truck. If your room cannot take the weight, we also have a lighter keyboard setup. We play jazz, funk and soul, and a ballad if you ask nicely.", [], { pa: "own", power: 1, stay: 1 }, 1, "2026-09-07", 250],
  [25, "Teodora Brandt", "Stowe|VT", ["Classical"], "solo", 60, "mix", "guarantee", 100, "plum", "Pianist. Schubert songs transcribed for piano, a little Satie and some pieces I wrote for the winter. I need a decent upright or grand, and a host who does not mind a bit of turning pages.", [], { pa: "own", power: 0, stay: 0 }, 1, "2026-10-01"],
  [26, "The Salt Marsh Revival", "Brunswick|ME", ["Rock", "Americana"], "band", 75, "mostly", "tips", 75, "dusk", "Five friends playing roots rock with a lot of tambourine. We started in a garage and still sound a bit like it. We are happy to play quietly for a living room, but we do love it when you let us turn it up outdoors.", [], { pa: "either", power: 1, stay: 0 }, 1, "2026-09-18"],
  [27, "Pia Nakamura", "Eugene|OR", ["Experimental", "Electronic"], "solo", 40, "originals", "flexible", 0, "denim", "I make music with a modular synthesizer and a prepared piano. It is strange and slow, and people often close their eyes. I am planning my first trip east and would love to find rooms that welcome something odd.", [], { pa: "own", power: 1, stay: 1 }, 1, "2026-10-17"],
  [28, "Walt Eriksen", "Fort Collins|CO", ["Folk", "Bluegrass"], "solo", 60, "mostly", "hat", 250, "pine", "I play banjo and guitar and tell long stories that are mostly true. I grew up in the Dakotas and the songs show it. I have never met a porch I did not like.", [], { pa: "own", power: 0, stay: 1 }, 1, "2026-08-02", 250],
];

// ---- venues ----
// [owner, name, place, type, capacity, desc, genres, formats, sound, offers, payment, allAges, access, alerts{on,radius,genres,paused}, created, address]
const V = [
  [0, "The Maple Street Parlor", "Montpelier|VT", "living_room", "10-20", "Our front room holds about fifteen on folding chairs and the good sofa. We have hosted concerts for nine years, usually on a Friday, with soup and bread afterward. The piano is old and sweet. Neighbors are friendly and we end by ten. We love folk, old-time and anything where you can hear the words.", ["Folk", "Americana", "Singer-songwriter", "Old-time"], ["listening"], "acoustic", ["food", "piano", "parking"], "donation", 1, "Two steps up to the porch. A ramp is available if you tell us ahead.", { on: 1, radius: 50, genres: ["Folk", "Americana", "Singer-songwriter"] }, "2026-04-20", "42 Example Street (demo, not a real address)"],
  [0, "Sawmill Hill Barn", "Putney|VT", "barn", "30-50", "A restored post and beam barn on a hill with a hay loft and a stage made of old floorboards. We hold about forty. There is a woodstove, a long table for potluck, and room to park twenty cars. Summer shows spill out onto the lawn. We host a few shows a year and like musicians who are good with a crowd.", ["Folk", "Bluegrass", "Celtic", "World", "Jazz"], ["listening", "featured"], "amplified", ["food", "stay", "pa", "parking"], "door", 1, "Gravel drive, level barn floor, one portable toilet ramp.", { on: 1, radius: 100, genres: [] }, "2026-05-02", "9 Example Road (demo, not a real address)"],
  [1, "Ames Porch", "Brattleboro|VT", "backyard", "20-30", "A deep back porch and yard behind a yellow house near the river. We set up chairs on the lawn in warm weather and move to the porch when it cools down. We have a firepit, string lights and a long extension cord. We like small acoustic acts and the occasional brass band.", ["Folk", "Americana", "Blues", "Country"], ["listening"], "acoustic", ["food", "parking"], "tips", 1, "Flat yard, no steps to the porch.", { on: 1, radius: 50, genres: [] }, "2026-06-11", "17 Example Lane (demo, not a real address)"],
  [2, "The Back Room at the Daily Grind", "Burlington|VT", "cafe", "20-30", "A cafe with a small back room that we turn into a listening room on Thursday evenings. There is a good coffee setup and a few tables. We prefer acoustic sets of about an hour. The owner will gladly bring out soup for the artists.", ["Singer-songwriter", "Indie", "Jazz", "Folk"], ["featured", "background"], "acoustic", ["food", "parking"], "tips", 1, "Street level entrance. Restrooms are accessible.", { on: 0, radius: 50, genres: [] }, "2026-06-25", "Demo cafe, no street address"],
  [3, "Linden Loft", "Rutland|VT", "studio", "10-20", "An old upstairs room over a music shop, with high windows and an upright piano. We seat about fifteen. It is quiet in the evenings and the acoustics are warm. We lean toward jazz and classical, and we welcome unusual ideas.", ["Jazz", "Classical", "Experimental"], ["listening"], "acoustic", ["piano"], "fee", 1, "One flight of stairs. No elevator.", { on: 1, radius: 75, genres: ["Jazz", "Classical", "Experimental"] }, "2026-07-02", "Demo loft, no street address"],
  [4, "Granite Kitchen", "Concord|NH", "living_room", "<10", "A tiny house concert room for six to eight people around a big kitchen table. I make dinner for everyone and the artist plays after. It is the most intimate show you can find. I like songwriters and very quiet music.", ["Folk", "Singer-songwriter"], ["listening"], "acoustic", ["food"], "tips", 0, "Two steps at the front door.", { on: 1, radius: 50, genres: [] }, "2026-07-14", "5 Example Court (demo, not a real address)"],
  [5, "Hearthstone Farmhouse", "Peterborough|NH", "barn", "30-50", "A big farmhouse with an attached barn on twelve acres. We host about forty people in the barn. Artists are welcome to stay in the guest room. We feed everybody a full supper before the show, and there is a woodstove if the night is cold.", ["Folk", "Americana", "Bluegrass", "Celtic", "Old-time"], ["listening", "featured"], "amplified", ["food", "stay", "pa", "parking"], "donation", 1, "Level gravel parking. Barn is step free.", { on: 1, radius: 100, genres: [] }, "2026-05-21", "88 Example Hill Road (demo, not a real address)"],
  [6, "Pinecone Studio", "Keene|NH", "studio", "10-20", "A converted garage with real insulation and a good rug. We use it for acoustic concerts, readings and now and then a quiet dance. It seats twenty comfortably. There is a small kitchen and a restroom.", ["Classical", "Jazz", "World", "Folk"], ["listening"], "acoustic", ["parking"], "tips", 1, "Ground floor, wide door.", { on: 0, radius: 50, genres: [] }, "2026-08-01", "Demo studio, no street address"],
  [7, "Kettle Pond Cottage", "Plymouth|NH", "living_room", "10-20", "A cottage by a pond at the end of a dirt road. We seat twelve to fifteen, with a view of the water when it is light out. We host a few concerts a season and like unplugged music. We have a very friendly dog named Biscuit.", ["Folk", "Singer-songwriter", "Choral"], ["listening"], "acoustic", ["food", "stay"], "donation", 1, "Narrow stairs inside. Dog lives here.", { on: 1, radius: 60, genres: [] }, "2026-08-14", "3 Example Pond Road (demo, not a real address)"],
  [8, "The Lantern Room", "Northampton|MA", "living_room", "20-30", "A big front room in a Victorian near downtown. We move the furniture back and seat twenty five. A real grand piano lives in the corner. We host about once a month, usually Saturday afternoons, followed by tea.", ["Classical", "Jazz", "Folk", "World"], ["listening"], "acoustic", ["piano", "food"], "donation", 1, "Ramp to the side door.", { on: 1, radius: 50, genres: [] }, "2026-06-03", "21 Example Avenue (demo, not a real address)"],
  [9, "Orchard Hill Backyard", "Amherst|MA", "backyard", "30-50", "A big yard under old apple trees. In warm months we put out blankets and chairs and have music at sunset. We can seat about forty. There is a covered porch for rainy nights and a long table for potluck.", ["Folk", "Children's", "World", "Bluegrass"], ["listening", "open circle"].slice(0, 1), "acoustic", ["food", "parking"], "tips", 1, "Lawn is gently sloped. Porch has two steps.", { on: 1, radius: 50, genres: [] }, "2026-07-08", "70 Example Orchard Lane (demo, not a real address)"],
  [10, "Big Elm Cafe", "Pittsfield|MA", "cafe", "30-50", "A neighborhood cafe with a high ceiling and a small stage in the window. We host evening concerts twice a month. Food and drinks are available and the owner pays artists from the door. Great for acts that want a bit of chatter and clinking cups.", ["Soul", "Blues", "Jazz", "Hip hop", "Funk"], ["featured", "background"], "amplified", ["food", "pa"], "door", 1, "Street level, accessible bathroom.", { on: 0, radius: 50, genres: [] }, "2026-09-01", "Demo cafe, no street address"],
  [11, "Tidewater Loft", "Portland|ME", "studio", "20-30", "A sunny loft over a bakery in the Old Port. We seat about twenty five and often have the smell of fresh bread in the air. Music runs on Sunday afternoons. The room has big windows, a rug and a decent sound system.", ["Indie", "Electronic", "Experimental", "Singer-songwriter"], ["featured", "listening"], "amplified", ["pa", "food"], "fee", 1, "Up one flight of stairs.", { on: 1, radius: 50, genres: [] }, "2026-07-27", "Demo loft, no street address"],
  [12, "Seaglass Cottage", "Rockland|ME", "living_room", "10-20", "A small house a few blocks from the harbor. We seat fifteen on folding chairs and cushions, and the windows rattle a little when the ferry goes by. We feed artists lobster rolls in the summer and chowder the rest of the year.", ["Folk", "Celtic", "Country", "Singer-songwriter"], ["listening"], "acoustic", ["food", "stay"], "tips", 1, "Three steps at the front door.", { on: 1, radius: 60, genres: [] }, "2026-08-23", "11 Example Harbor Street (demo, not a real address)"],
  [13, "Birdsong Barn", "Belfast|ME", "barn", "50+", "A big timber barn on a hill outside town. We can seat about sixty and have a real stage, a sound system and a bar. Concerts happen on warm weekends and some winter ones with the woodstove going. Parking for forty cars.", ["Rock", "Americana", "Bluegrass", "Folk", "Soul"], ["featured", "listening"], "loud", ["pa", "parking", "food", "stay"], "door", 1, "Level gravel lot. Barn has a ramp.", { on: 0, radius: 50, genres: [] }, "2026-06-19", "300 Example Ridge Road (demo, not a real address)"],
  [14, "Cedar and Stone", "Hudson|NY", "other", "20-30", "An old stone room that used to be a shop, now a quiet space for readings and music. We seat twenty five. The stone walls make a warm hum. There is a little kitchen and a back garden.", ["Jazz", "Classical", "Experimental", "Folk"], ["listening"], "acoustic", ["piano", "parking"], "fee", 1, "Step free front entrance.", { on: 1, radius: 75, genres: [] }, "2026-09-10", "Demo space, no street address"],
  [15, "Ridgeview Parlor", "Saratoga Springs|NY", "living_room", "10-20", "A parlor in an old house a short walk from the park. We seat fifteen. We have been hosting concerts for four years, mostly on weeknights, and we like songwriters and small string bands.", ["Americana", "Folk", "Country", "Singer-songwriter"], ["listening"], "acoustic", ["food", "stay"], "donation", 1, "Five steps at the front door.", { on: 1, radius: 50, genres: [] }, "2026-08-07", "6 Example Park Place (demo, not a real address)"],
  [16, "Magnolia Porch", "Asheville|NC", "backyard", "20-30", "A wraparound porch and a sloping yard just outside town. We put out thirty chairs and a few hay bales. We host old-time, bluegrass and the occasional quartet. Plenty of parking along the road.", ["Old-time", "Bluegrass", "Folk", "Blues"], ["listening", "featured"], "acoustic", ["food", "parking"], "tips", 1, "Gravel path, porch has a ramp.", { on: 0, radius: 50, genres: [] }, "2026-07-31", "14 Example Mountain Road (demo, not a real address)"],
  [17, "The Stone Cellar", "Boulder|CO", "studio", "10-20", "A finished basement under an old house, with brick walls and a low ceiling that makes everything sound close. We seat fifteen. We host about once a month. Good for chamber music and soft songwriters.", ["Classical", "Singer-songwriter", "Jazz"], ["listening"], "acoustic", ["piano"], "donation", 1, "Stairs down. No step free route.", { on: 0, radius: 50, genres: [] }, "2026-09-14", "Demo cellar, no street address"],
  [18, "Alder Creek Yurt", "Eugene|OR", "other", "10-20", "A big yurt in a wooded yard by a creek. We heat it with a woodstove and seat about eighteen. Shows happen in the evenings with lanterns. Come early for tea and stay late for the conversations.", ["Folk", "Experimental", "World", "Singer-songwriter"], ["listening"], "acoustic", ["food", "stay"], "tips", 1, "Gravel path from the lot. Entry is level.", { on: 1, radius: 100, genres: [] }, "2026-09-22", "Demo yurt, no street address"],
];

// ---- tours ----
// The first tour is always a few days ahead of the seed date, so the demo alerts feed never runs out as the calendar moves.
const ahead = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
// [id, artistIndex, title, notes, draw, ask{lineup,set,pay}, needs, stops [place, from, to, flex]]
const T = [
  [1, 2, "Fall Northeast Run", "Three of us and one very full van. We play two sets and are happy to stay over. We can bring about twenty friends and fans to some of these stops. We would love a home cooked meal more than money.", "10-25", { lineup: "trio", set: 90, pay: "guarantee" }, ["bed", "meal"], [["Saratoga Springs|NY", ahead(5), ahead(6), 0], ["Brattleboro|VT", ahead(7), ahead(8), 1], ["Keene|NH", ahead(13), ahead(13), 0], ["Montpelier|VT", ahead(14), ahead(15), 1], ["Portland|ME", ahead(28), ahead(29), 0]]],
  [2, 3, "Ridge Line Spring Tour", "We are driving east in April with a stack of tunes and a trailer full of banjos. We play acoustic and will bring a single microphone if you have no sound. We can stay anywhere with floor space.", "10-25", { lineup: "band", set: 90, pay: "guarantee" }, ["floor", "meal"], [["Pittsburgh|PA", "2027-03-26", "2027-03-27", 0], ["Burlington|VT", "2027-04-02", "2027-04-04", 1], ["Northampton|MA", "2027-04-09", "2027-04-10", 0], ["Concord|NH", "2027-04-16", "2027-04-17", 1]]],
  [3, 4, "Pacific to Pine", "My first east coast trip in years. I will fly into Boston and rent a car. I am looking for small rooms and good company. I can play two sets or one long one.", "0-10", { lineup: "solo", set: 60, pay: "flexible" }, ["bed", "meal"], [["Middlebury|VT", "2027-04-22", "2027-04-23", 1], ["Hanover|NH", "2027-04-24", "2027-04-25", 1], ["Peterborough|NH", "2027-04-30", "2027-05-01", 0], ["Portsmouth|NH", "2027-05-02", "2027-05-03", 1]]],
  [4, 0, "Sugaring Season Dates", "We are playing a few weekends in sugaring season and are looking for rooms near the sugar houses. We would love to stay for pancakes the next morning.", "10-25", { lineup: "duo", set: 60, pay: "hat" }, ["meal"], [["Amherst|MA", "2027-03-05", "2027-03-06", 0], ["Northampton|MA", "2027-03-12", "2027-03-13", 1], ["Great Barrington|MA", "2027-03-19", "2027-03-20", 0], ["Hudson|NY", "2027-03-26", "2027-03-27", 1]]],
];

// ---- build SQL ----
const out = [];
const today = new Date().toISOString().slice(0, 10);


owners.forEach((o, i) => {
  out.push(`INSERT INTO users (id, email, display_name, role_pref, is_admin, is_demo, adult_confirmed_at, onboarded_at, verified_at, created_at) VALUES (${i + 1}, ${q(o[0])}, ${q(o[1])}, 'both', ${o[0].startsWith("admin@") ? 1 : 0}, ${o[0].startsWith("admin@") ? 0 : 1}, ${q(o[3] + "T15:00:00.000Z")}, ${q(o[3] + "T15:00:00.000Z")}, ${q(o[3] + "T15:00:00.000Z")}, ${q(o[3] + "T15:00:00.000Z")});`);
});

// ---- invites: the demo account has invited a few people, and some of them invited others ----
// User ids are the owners order: 1 demo, 2 admin, 3.. artists, 31.. hosts. Seed accounts are founders (invited_by NULL) except these.
const sha = (c) => createHash("sha256").update(c).digest("hex");
const when = (days) => `strftime('%Y-%m-%dT%H:%M:%fZ','now','${days} days')`;
// A public DEMO code, safe to print: it only works against a database loaded with this seed.
export const DEMO_INVITE_CODE = "demo-invite-open-door-0001";
[[3, 1], [4, 1], [5, 3], [6, 3], [7, 4], [31, 1], [32, 31], [33, 31]].forEach(([u, by]) => out.push(`UPDATE users SET invited_by = ${by} WHERE id = ${u};`));
const inviteRows = [
  // [inviter, email, used_by, note, created days ago]
  [1, "tessa@example.com", 3, "Tessa plays the best porch shows in the Finger Lakes.", -40],
  [1, "dale@example.com", 4, null, -38],
  [1, "wren@example.com", null, "Come see how the rooms work. No pressure.", -2],
];
inviteRows.forEach(([by, email, used, note, ago], i) => {
  const code = i === 2 ? DEMO_INVITE_CODE : `demo-used-invite-${i}-not-a-live-code`;
  out.push(`INSERT INTO invites (code_hash, inviter_user_id, invitee_email, note, created_at, expires_at, used_by_user_id, used_at) VALUES (${q(sha(code))}, ${by}, ${q(email)}, ${q(note)}, ${when(ago)}, ${when(ago + 30)}, ${used === null ? "NULL" : used}, ${used === null ? "NULL" : when(ago + 1)});`);
});

const slugs = new Set();
const slug = (n) => {
  let b = n.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
  let s = b, i = 2;
  while (slugs.has(s)) s = `${b}-${i++}`;
  slugs.add(s);
  return s;
};

const artistRows = [];
A.forEach((a, i) => {
  const [o, name, pl, genres, lineup, set, originals, payment, travel, accent, bio, embeds, needs, allAges, created, ...rest] = a;
  const id = i + 1;
  const s = slug(name);
  const embedObjs = embeds.map((u) => {
    if (u.includes("spotify")) { const m = u.match(/\/(track|album)\/(\w+)/); return { kind: "spotify", url: u, embed: `https://open.spotify.com/embed/${m[1]}/${m[2]}` }; }
    if (u.includes("youtube")) { const id2 = u.split("v=")[1]; return { kind: "youtube", url: u, embed: `https://www.youtube-nocookie.com/embed/${id2}` }; }
    if (u.includes("soundcloud")) { const p = u.replace("https://soundcloud.com/", ""); return { kind: "soundcloud", url: u, embed: `https://w.soundcloud.com/player/?url=${encodeURIComponent(u)}&color=%23b2432a&show_teaser=false` }; }
    return { kind: "bandcamp", url: u, embed: null };
  });
  const uid = artistUid(o);
  artistRows.push({ id, name, genres, user: uid, place: pl, slug: s, lineup, payment });
  out.push(`INSERT INTO artists (id, user_id, slug, name, genres, bio, place_id, travel_radius, lineup, set_length, originals, payment, payment_min, embeds, website, social, contact_method, contact_value, accent, needs_power, needs_pa, needs_stay, all_ages, status, is_demo, created_at, updated_at) VALUES (${id}, ${uid}, ${q(s)}, ${q(name)}, ${json(genres)}, ${q(bio)}, ${place(pl)}, ${travel}, ${q(lineup)}, ${q(String(set))}, ${q(originals)}, ${q(payment)}, ${payment === "guarantee" ? 150 : "NULL"}, ${json(embedObjs)}, ${i % 3 === 0 ? q("https://example.invalid/" + s) : "NULL"}, ${i % 4 === 1 ? q("https://example.invalid/social/" + s) : "NULL"}, 'email', ${q(s + "@example.invalid")}, ${q(accent)}, ${needs.power}, ${q(needs.pa)}, ${needs.stay}, ${allAges}, 'active', 1, ${q(created + "T14:00:00.000Z")}, ${q(created + "T14:00:00.000Z")});`);
});

// A few artists who are not music, so the medium filter and chip have something to show (plan 6.11b). Everyone else is music.
const MEDIUM_BY_NAME = { "Cassius Reed": "comedy", "Sunny Halloran": "theatre", "Gus Abernathy": "spoken_word", "Moth Hour": "other" };
for (const [name, medium] of Object.entries(MEDIUM_BY_NAME)) out.push(`UPDATE artists SET medium = ${q(medium)} WHERE id = ${artistRows.find((r) => r.name === name).id};`);

const venueRows = [];
V.forEach((v, i) => {
  const [o, name, pl, type, cap, desc, genres, formats, sound, offers, payment, allAges, access, alerts, created, address] = v;
  const id = i + 1;
  const s = slug(name);
  const uid = venueUid(o);
  venueRows.push({ id, name, user: uid, place: pl, alerts, slug: s });
  out.push(`INSERT INTO venues (id, user_id, slug, name, type, capacity, description, genres, formats, sound, offers, payment, all_ages, access_note, place_id, private_address, contact_method, contact_value, alerts_on, alert_radius, alert_genres, alerts_paused, status, is_demo, created_at, updated_at) VALUES (${id}, ${uid}, ${q(s)}, ${q(name)}, ${q(type)}, ${q(cap)}, ${q(desc)}, ${json(genres)}, ${json(formats)}, ${q(sound)}, ${json(offers)}, ${q(payment)}, ${allAges}, ${q(access)}, ${place(pl)}, ${q(address)}, 'email', ${q(s + "@example.invalid")}, ${alerts.on}, ${alerts.radius}, ${json(alerts.genres)}, 0, 'active', 1, ${q(created + "T16:00:00.000Z")}, ${q(created + "T16:00:00.000Z")});`);
});

// tours, stops, alerts
let stopId = 0;
const alertRows = [];
for (const [tid, ai, title, notes, draw, ask, needs, stops] of T) {
  const a = artistRows[ai];
  out.push(`INSERT INTO tours (id, artist_id, title, notes, draw, ask_lineup, ask_set_length, ask_pay, needs, status, created_at, updated_at) VALUES (${tid}, ${a.id}, ${q(title)}, ${q(notes)}, ${q(draw)}, ${q(ask.lineup)}, ${q(String(ask.set))}, ${q(ask.pay)}, ${json(needs)}, 'live', '2026-10-20T12:00:00.000Z', '2026-10-20T12:00:00.000Z');`);
  stops.forEach(([pl, from, to, flex], pos) => {
    const sid = ++stopId;
    out.push(`INSERT INTO tour_stops (id, tour_id, place_id, date_from, date_to, flexible, position) VALUES (${sid}, ${tid}, ${place(pl)}, ${q(from)}, ${q(to)}, ${flex}, ${pos});`);
    for (const v of venueRows) {
      if (!v.alerts.on || v.user === a.user || to < today) continue;
      const d = hav(at(v.place), at(pl));
      if (d > v.alerts.radius) continue;
      if (v.alerts.genres.length && !v.alerts.genres.some((g) => a.genres.includes(g))) continue;
      alertRows.push(`(${v.id}, ${tid}, ${sid}, ${a.id}, ${Math.round(d)}, '2026-10-21T12:00:00.000Z')`);
    }
  });
}
if (alertRows.length) out.push(`INSERT OR IGNORE INTO tour_alerts (venue_id, tour_id, stop_id, artist_id, distance_mi, created_at) VALUES\n${alertRows.join(",\n")};`);

// hellos (ids explicit). status, created
const byName = (n) => artistRows.find((a) => a.name === n);
const vByName = (n) => venueRows.find((v) => v.name === n);
const H = [
  ["artist", byName("Lillian Sparrow"), "venue", vByName("The Maple Street Parlor"), "Hi, I am Lillian, a songwriter from Concord. A friend told me about your Friday nights and I would love to play one in the new year. I bring an autoharp and a banjo and keep it quiet. Would a date in January or February work?", "2027-01-15", "2027-02-27", "pending", "2026-10-29T18:20:00.000Z"],
  ["venue", vByName("Hearthstone Farmhouse"), "artist", byName("Juniper Hollow"), "We heard you at a dance in Peterborough and loved the fiddle and banjo. Would you ever want to play our barn this spring? We feed everyone and the guest room is yours if you want it.", "2027-04-10", "2027-05-31", "pending", "2026-10-30T09:05:00.000Z"],
  ["artist", byName("Amos Duquette"), "venue", vByName("The Maple Street Parlor"), "Hello from Brattleboro. I have played a few rooms like yours and would be glad to do an evening of slide guitar and stories. I need nothing but a chair. I am free most Fridays in November.", "2026-11-06", "2026-11-27", "accepted", "2026-10-22T13:10:00.000Z"],
  ["artist", byName("Marlow Finch"), "venue", vByName("Ames Porch"), "Hi, I am Marlow, a songwriter in Burlington. I have been watching your porch shows from afar and would like to play one next summer. Quiet songs, about forty five minutes.", "2027-06-01", "2027-08-31", "pending", "2026-10-27T20:45:00.000Z"],
  ["artist", byName("Juniper Hollow"), "venue", vByName("Big Elm Cafe"), "We are a fiddle and banjo duo from Montpelier and we would love to try a night at Big Elm. We can play a quiet set for people who came to eat or a full listening set.", null, null, "declined", "2026-10-15T11:00:00.000Z"],
];
H.forEach(([ft, f, tt, t, note, df, dt, status, created], i) => {
  out.push(`INSERT INTO hellos (id, from_type, from_id, from_user_id, to_type, to_id, to_user_id, note, date_from, date_to, status, created_at, responded_at) VALUES (${i + 1}, ${q(ft)}, ${f.id}, ${f.user}, ${q(tt)}, ${t.id}, ${t.user}, ${q(note)}, ${q(df)}, ${q(dt)}, ${q(status)}, ${q(created)}, ${status === "pending" ? "NULL" : q(created.replace(/T.*/, "T21:00:00.000Z"))});`);
});

mkdirSync(join(root, "seed"), { recursive: true });
writeFileSync(join(root, "seed", "demo.sql"), out.join("\n") + "\n");
console.error(`demo.sql: ${owners.length} users, ${A.length} artists, ${V.length} venues, ${T.length} tours, ${stopId} stops, ${alertRows.length} alerts, ${H.length} hellos`);
