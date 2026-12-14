// Downloads one year of prayer times for one, several or all JAKIM zones from the same API the app
// uses (api.waktusolat.app, src/data/api.ts), into public/data/{ZONE}-{YEAR}.json (existing format).
//   npm run data:fetch -- --year 2027              (all 60 zones)
//   npm run data:fetch -- --year 2027 --zones SGR01,WLY01
// A zone is written only when all 12 months are published (a half year must never replace a good
// file). Waits 500 ms between zones. Exit 0 = every zone written, 3 = some not published yet, 2 = bad
// arguments. Then run `npm run data:validate -- --year 2027`.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchMonth } from "../src/data/api";
import type { MonthData, YearFile } from "../src/data/types";
import { ZONES, findZone } from "../src/data/zones";

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "data");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const year = Number(arg("year"));
  const zonesArg = (arg("zones") ?? "all").toUpperCase();
  const zones = zonesArg === "ALL" ? ZONES.map((z) => z.jakimCode) : zonesArg.split(",").map((z) => z.trim()).filter(Boolean);
  const bad = zones.filter((z) => !findZone(z));
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || bad.length || zones.length === 0) {
    console.error(`Usage: npm run data:fetch -- --year <YEAR> [--zones all|SGR01,WLY01]${bad.length ? `\nUnknown zones: ${bad.join(", ")}` : ""}`);
    process.exit(2);
  }

  mkdirSync(OUT_DIR, { recursive: true });
  const notReady: string[] = [];
  for (const [i, zone] of zones.entries()) {
    if (i > 0) await sleep(500);
    const months: MonthData[] = [];
    const missing: number[] = [];
    for (let month = 1; month <= 12; month++) {
      try {
        months.push(await fetchMonth(zone, year, month));
      } catch {
        missing.push(month);
        // No later month exists if this one does not (JAKIM publishes a whole year): stop early.
        if (month === 1) break;
      }
    }
    if (missing.length) {
      notReady.push(zone);
      console.log(`${zone} ${year}: not published (missing month${missing.length > 1 ? "s" : ""} ${missing.join(", ")}${missing[0] === 1 ? "…" : ""})`);
      continue;
    }
    const file: YearFile = { zone, year, fetchedAt: Date.now(), months };
    writeFileSync(join(OUT_DIR, `${zone}-${year}.json`), JSON.stringify(file) + "\n");
    console.log(`${zone} ${year}: written (12 months)`);
  }
  console.log(`\n${zones.length - notReady.length}/${zones.length} zones written.${notReady.length ? ` Not published yet: ${notReady.join(", ")}` : ""}`);
  process.exit(notReady.length ? 3 : 0);
}

main();
