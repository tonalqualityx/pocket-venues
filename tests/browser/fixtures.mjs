// Data the browser smoke needs and cannot make through the page: members in known states and the default place.
// Run by tests/browser/smoke.py (BASE_URL is passed through). Prints one JSON line. Not a test file.
//   node tests/browser/fixtures.mjs members          a player with no tours, a host with alerts on and nobody passing, a bare member
//   node tests/browser/fixtures.mjs default-place X  set the admin default place to X (a town from the list)
import { newUser, createArtist, createVenue, adminUser, sql } from "../helpers.mjs";

const [cmd, arg] = process.argv.slice(2);
if (cmd === "members") {
  const player = await newUser("smokeplayer");
  const art = await createArtist(player);
  const host = await newUser("smokehost");
  // Kodiak, AK: no tour passes within 25 miles, so the touring alerts feed is empty
  await createVenue(host, { place: "Kodiak, AK", alerts_on: "1", alert_radius: "25" });
  const bare = await newUser("smokebare");
  const bareId = sql(`SELECT id FROM users WHERE email = '${bare.email}'`)[0].id;
  console.log(JSON.stringify({ player: player.jar.get("pv_session"), artistSlug: art.slug, host: host.jar.get("pv_session"), bareId }));
} else if (cmd === "default-place") {
  const admin = await adminUser();
  const r = await admin.post("/admin/settings", { key: "default_place", value: arg });
  console.log(JSON.stringify({ status: r.status }));
  if (r.status !== 303) process.exit(1);
} else {
  console.error("unknown command");
  process.exit(2);
}
