// Downloads one year of prayer times for one, several or all JAKIM zones into
// public/data/{ZONE}-{YEAR}.json (existing format).
//   npm run data:fetch -- --year 2027              (all 60 zones)
//   npm run data:fetch -- --year 2027 --zones SGR01,WLY01 [--no-esolat]
// Each month comes from both the API the app uses (api.waktusolat.app, src/data/api.ts) and JAKIM's own
// e-Solat (scripts/jakim-esolat.ts; owner decision 20 Dec 2026). JAKIM's is used when waktusolat.app
// lacks the month, fails the app's checks, or disagrees with JAKIM (each difference is logged, to report
// upstream). --no-esolat = waktusolat.app only.
// A zone is written only when all 12 months exist (a half year must never replace a good file). Waits
// 500 ms between zones. Exit 0 = every zone written, 3 = some not available yet, 2 = bad arguments.
// Then run `npm run data:validate -- --year 2027`.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchMonth } from "../src/data/api";
import type { MonthData, YearFile } from "../src/data/types";
import { ZONES, findZone } from "../src/data/zones";
import { fetchEsolatMonth } from "./jakim-esolat";

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "data");

const hhmm = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(11, 16);
/** "10: asar 14:50 ≠ 15:50" for every time that differs between the two sources (whole minutes). */
function monthDiff(a: MonthData, b: MonthData): string[] {
  const out: string[] = [];
  a.days.forEach((d, i) => {
    const e = b.days[i];
    for (const k of Object.keys(d.times) as (keyof typeof d.times)[]) {
      if (!e || hhmm(d.times[k]) !== hhmm(e.times[k])) out.push(`${i + 1}: ${k} ${hhmm(d.times[k])} ≠ ${e ? hhmm(e.times[k]) : "–"}`);
    }
  });
  return out;
}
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

  const useEsolat = !process.argv.includes("--no-esolat");
  mkdirSync(OUT_DIR, { recursive: true });
  const notReady: string[] = [];
  for (const [i, zone] of zones.entries()) {
    if (i > 0) await sleep(500);
    const months: MonthData[] = [];
    const missing: number[] = [];
    const fromEsolat: number[] = [];
    for (let month = 1; month <= 12; month++) {
      let api: MonthData | null = null;
      let jakim: MonthData | null = null;
      try {
        api = await fetchMonth(zone, year, month);
      } catch {
        // missing or failing the checks at waktusolat.app
      }
      if (useEsolat) {
        try {
          await sleep(300);
          jakim = await fetchEsolatMonth(zone, year, month);
        } catch {
          // not at JAKIM (yet)
        }
      }
      // JAKIM is the origin: when both have the month and disagree, JAKIM's is kept (waktusolat.app had
      // WLY02 Asar 14:50 instead of 15:50 on 10 Jan 2027, an error no order check can see).
      const diff = api && jakim ? monthDiff(api, jakim) : [];
      if (diff.length) console.log(`  ${zone} ${year}-${String(month).padStart(2, "0")}: waktusolat.app differs from JAKIM (${diff.slice(0, 3).join("; ")}${diff.length > 3 ? `; +${diff.length - 3} more` : ""}): using JAKIM`);
      const use = jakim && (!api || diff.length) ? jakim : api;
      if (use) {
        months.push(use);
        if (use === jakim) fromEsolat.push(month);
        continue;
      }
      missing.push(month);
      // Neither source has January: the year is not published anywhere yet, so stop early.
      if (month === 1) break;
    }
    if (missing.length) {
      notReady.push(zone);
      console.log(`${zone} ${year}: not available (missing month${missing.length > 1 ? "s" : ""} ${missing.join(", ")}${missing[0] === 1 ? "…" : ""})`);
      continue;
    }
    const file: YearFile = { zone, year, fetchedAt: Date.now(), months };
    writeFileSync(join(OUT_DIR, `${zone}-${year}.json`), JSON.stringify(file) + "\n");
    console.log(`${zone} ${year}: written (12 months${fromEsolat.length ? `; from JAKIM e-Solat: ${fromEsolat.length === 12 ? "all" : fromEsolat.join(", ")}` : ""})`);
  }
  console.log(`\n${zones.length - notReady.length}/${zones.length} zones written.${notReady.length ? ` Not available yet: ${notReady.join(", ")}` : ""}`);
  process.exit(notReady.length ? 3 : 0);
}

main();
