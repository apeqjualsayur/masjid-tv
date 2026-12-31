// Static server for the built site (out/) used by the Playwright smoke tests (playwright.config.ts).
//   node e2e/serve.mjs [port]      default 4410
// 127.0.0.1 counts as localhost for the TV's debug params (?sim=, ?theme=, ?layout=).
import { readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";

const OUT = join(process.cwd(), "out");
const PORT = Number(process.argv[2] ?? process.env.E2E_PORT ?? 4410);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".txt": "text/plain",
  ".xml": "application/xml",
  ".webmanifest": "application/manifest+json",
  ".mp3": "audio/mpeg",
};

createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname));
  let file = join(OUT, path);
  if (!file.startsWith(OUT)) {
    res.writeHead(403).end();
    return;
  }
  try {
    if (statSync(file).isDirectory()) file = join(file, "index.html");
  } catch {
    // not found: answered below
  }
  try {
    const body = readFileSync(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" });
    res.end(body);
  } catch {
    let body = "not found";
    try {
      body = readFileSync(join(OUT, "404.html"));
    } catch {}
    res.writeHead(404, { "content-type": "text/html; charset=utf-8" }).end(body);
  }
}).listen(PORT, "127.0.0.1", () => console.log(`serving out/ on http://127.0.0.1:${PORT}`));
