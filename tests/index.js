// Entry point so `node --test tests/` works on Node 24+, where a directory argument is resolved
// like a module instead of being scanned. Importing every suite here runs them in one process,
// one after another, against the server at BASE_URL (default http://127.0.0.1:8787).
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dir = dirname(fileURLToPath(import.meta.url));
for (const f of readdirSync(dir).filter((n) => n.endsWith(".test.mjs")).sort()) {
  await import(pathToFileURL(join(dir, f)).href);
}
