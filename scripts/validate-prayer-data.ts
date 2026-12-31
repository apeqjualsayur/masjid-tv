// Checks every zone's public/data/{ZONE}-{YEAR}.json (_specs/90-PRD-maintenance.md §12 step 2) and
// prints a per-zone table plus a JSON summary line. Every JAKIM zone is expected: a missing file fails.
//   npm run data:validate -- --year 2027                   (all zones)
//   npm run data:validate -- --year 2026 --zones SGR01,WLY01
//   … --manifest     also writes public/data/manifest.json with this year's zones_ok / zones_total (also
//                    when some zones fail: the PR ships the zones that pass; owner decision 20 Dec 2026)
//   … --summary-file path   writes the Markdown table there (for the PR body)
// Exit 0 = all pass, 1 = any zone fails.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { YearFile } from "../src/data/types";
import { ZONES } from "../src/data/zones";
import { mergeManifest, rezoned, summaryTable, validateYearFile } from "./prayer-data-lib";

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "data");

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function read(zone: string, year: number): YearFile | null {
  const p = join(DATA_DIR, `${zone}-${year}.json`);
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, "utf8")) as YearFile;
  } catch {
    return null;
  }
}

const year = Number(arg("year"));
if (!Number.isInteger(year) || year < 2000 || year > 2100) {
  console.error("Usage: npm run data:validate -- --year <YEAR> [--zones all|SGR01,WLY01] [--manifest] [--summary-file <path>]");
  process.exit(2);
}
const zonesArg = (arg("zones") ?? "all").toUpperCase();
const zones = zonesArg === "ALL" ? ZONES.map((z) => z.jakimCode) : zonesArg.split(",").map((z) => z.trim()).filter(Boolean);

const checks = zones.map((zone) => validateYearFile(read(zone, year), zone, year, rezoned(zone, year) ? null : read(zone, year - 1)));
const table = summaryTable(checks);
console.log(table);
const failing = checks.filter((c) => !c.ok).map((c) => c.zone);
const summary = { year, zones_ok: checks.length - failing.length, zones_total: checks.length, failing };
console.log(`\nSUMMARY ${JSON.stringify(summary)}`);

const summaryFile = arg("summary-file");
if (summaryFile) writeFileSync(summaryFile, table + "\n");

if (process.argv.includes("--manifest") && summary.zones_ok > 0) {
  const path = join(DATA_DIR, "manifest.json");
  const existing = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  const before = existing?.[String(year)];
  // Same counts as before: keep the old date, so a run that found nothing new changes no file.
  const same = before && before.zones_ok === summary.zones_ok && before.zones_total === summary.zones_total;
  const entry = { zones_ok: summary.zones_ok, zones_total: summary.zones_total, generated_at: same ? before.generated_at : new Date().toISOString() };
  writeFileSync(path, JSON.stringify(mergeManifest(existing, year, entry), null, 2) + "\n");
  console.log(`Wrote ${path}`);
}
process.exit(failing.length ? 1 : 0);
