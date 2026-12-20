// A local stand-in for Cloudflare's Turnstile siteverify, so the suite runs with no network.
// It answers the way Cloudflare documents its test secrets: 1x...AA always passes, 2x...AA always fails,
// 3x...AA reports a spent token. Any other secret is refused. Started by scripts/test.sh.
import { createServer } from "node:http";

const PORT = Number(process.env.STUB_PORT || 8792);
const answer = (secret) => {
  if (secret === "1x0000000000000000000000000000000AA") return { success: true, "error-codes": [] };
  if (secret === "2x0000000000000000000000000000000AA") return { success: false, "error-codes": ["invalid-input-response"] };
  if (secret === "3x0000000000000000000000000000000AA") return { success: false, "error-codes": ["timeout-or-duplicate"] };
  return { success: false, "error-codes": ["invalid-input-secret"] };
};

createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const secret = new URLSearchParams(body).get("secret") || "";
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(answer(secret)));
  });
}).listen(PORT, "127.0.0.1", () => console.log(`siteverify stub on ${PORT}`));
