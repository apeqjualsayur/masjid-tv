// After `next build`, before build-sw.ts (_specs/90-PRD-maintenance.md §6): with SENTRY_AUTH_TOKEN,
// SENTRY_ORG and SENTRY_PROJECT set (Cloudflare Pages build variables), inject Sentry debug IDs into
// out/_next/**/*.js and upload their source maps for the release; then ALWAYS delete every *.map from
// out/, so the source never goes public (and the service worker never precaches a map).
// An upload failure is a warning: the site still deploys, only stack traces stay minified.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const OUT = join(process.cwd(), "out");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/** The same release string as NEXT_PUBLIC_APP_VERSION (next.config.ts writes it to version.json). */
function release(): string {
  return (JSON.parse(readFileSync(join(OUT, "version.json"), "utf8")) as { version: string }).version;
}

function upload() {
  const { SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT } = process.env;
  if (!SENTRY_AUTH_TOKEN || !SENTRY_ORG || !SENTRY_PROJECT) {
    console.log("sentry-sourcemaps: SENTRY_AUTH_TOKEN / SENTRY_ORG / SENTRY_PROJECT not set, no upload");
    return;
  }
  const dir = join(OUT, "_next");
  const rel = release();
  // The CLI's own JS entry through node, no shell: the release ("0.1.0 (2026-12-30 10:17)") has spaces.
  const cli = join(process.cwd(), "node_modules", "@sentry", "cli", "dist", "bin.cjs");
  const run = (args: string[]) => execFileSync(process.execPath, [cli, ...args], { stdio: "inherit", env: { ...process.env, SENTRY_FORCE_ENV_TOKEN: "1" } });
  try {
    run(["sourcemap", "inject", dir]);
    run(["sourcemap", "upload", `${SENTRY_ORG}/${SENTRY_PROJECT}`, dir, `--release=${rel}`, "--url-prefix=~/_next", "--wait=120"]);
    console.log(`sentry-sourcemaps: uploaded for release "${rel}"`);
  } catch (e) {
    console.warn(`::warning::sentry-sourcemaps: upload failed (${(e as Error).message.split("\n")[0]}); deploying without source maps`);
  }
}

function main() {
  upload();
  const maps = walk(OUT).filter((f) => f.endsWith(".map"));
  for (const f of maps) rmSync(f);
  console.log(`sentry-sourcemaps: deleted ${maps.length} .map file(s) from out/`);
}

main();
