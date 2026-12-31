import { describe, expect, it } from "vitest";
import type { YearFile } from "../src/data/types";
import { daysInYear, mergeManifest, summaryTable, validateYearFile, rezoned } from "./prayer-data-lib";

const MYT = 8 * 3_600_000;
/** Epoch ms of a Malaysia date + HH:MM. */
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00Z`) - MYT;
const pad = (n: number) => String(n).padStart(2, "0");

/** A complete, valid year: the same clock times every day, shifted by `shiftMin` minutes. */
function yearFile(zone: string, year: number, shiftMin = 0): YearFile {
  const base: [string, number][] = [["imsak", 340], ["subuh", 350], ["syuruk", 425], ["zohor", 785], ["asar", 990], ["maghrib", 1155], ["isyak", 1230]];
  const months = Array.from({ length: 12 }, (_, i) => {
    const month = i + 1;
    const n = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return {
      zone, year, month, fetchedAt: 0,
      days: Array.from({ length: n }, (_, j) => {
        const date = `${year}-${pad(month)}-${pad(j + 1)}`;
        const times = Object.fromEntries(base.map(([k, m]) => [k, at(date, `${pad(Math.floor((m + shiftMin) / 60))}:${pad((m + shiftMin) % 60)}`)]));
        return { date, hijri: "1448-07-01", times };
      }),
    };
  });
  return { zone, year, fetchedAt: 0, months } as unknown as YearFile;
}
const clone = (f: YearFile): YearFile => JSON.parse(JSON.stringify(f));

describe("validateYearFile", () => {
  it("a complete year passes (365 days; leap year 366)", () => {
    expect(validateYearFile(yearFile("SGR01", 2027), "SGR01", 2027)).toMatchObject({ ok: true, days: 365, errors: [] });
    expect(daysInYear(2028)).toBe(366);
    expect(validateYearFile(yearFile("SGR01", 2028), "SGR01", 2028)).toMatchObject({ ok: true, days: 366 });
  });

  it("a missing file, a missing month and a missing day fail", () => {
    expect(validateYearFile(null, "SGR01", 2027)).toMatchObject({ ok: false, errors: ["file missing"] });
    const noDec = clone(yearFile("SGR01", 2027));
    noDec.months.pop();
    expect(validateYearFile(noDec, "SGR01", 2027).errors).toEqual(expect.arrayContaining(["missing months: 12", "334 days, expected 365"]));
    const noDay = clone(yearFile("SGR01", 2027));
    noDay.months[1].days.splice(10, 1);
    expect(validateYearFile(noDay, "SGR01", 2027).errors).toContain("364 days, expected 365");
  });

  it("times out of order fail (Asar before Zohor)", () => {
    const f = clone(yearFile("SGR01", 2027));
    const d = f.months[5].days[3];
    d.times.asar = d.times.zohor - 60_000;
    const r = validateYearFile(f, "SGR01", 2027);
    expect(r.ok).toBe(false);
    expect(r.errors).toContain("2027-06-04: zohor is not before asar");
  });

  it("a duplicate date, a wrong year, a missing Hijri date and a time on the wrong day fail", () => {
    const f = clone(yearFile("SGR01", 2027));
    f.months[0].days[1].date = "2027-01-01";
    f.months[2].days[0].hijri = "";
    f.months[3].days[0].times.isyak += 86_400_000;
    const r = validateYearFile(f, "SGR01", 2027);
    expect(r.errors).toEqual(expect.arrayContaining(["duplicate date 2027-01-01", "2027-03-01: Hijri missing", "2027-04-01: isyak falls on 2027-04-02"]));
    expect(validateYearFile(yearFile("SGR01", 2027), "SGR01", 2028).errors).toEqual(expect.arrayContaining(["year is 2027, expected 2028"]));
    expect(validateYearFile(yearFile("WLY01", 2027), "SGR01", 2027).errors).toContain("zone is WLY01, expected SGR01");
  });

  it("±20 minutes against the same date last year (29 Feb has no partner)", () => {
    expect(validateYearFile(yearFile("SGR01", 2028, 3), "SGR01", 2028, yearFile("SGR01", 2027))).toMatchObject({ ok: true, maxShiftMin: 3 });
    const moved = validateYearFile(yearFile("SGR01", 2027, 25), "SGR01", 2027, yearFile("SGR01", 2026));
    expect(moved.ok).toBe(false);
    expect(moved.maxShiftMin).toBe(25);
    expect(moved.errors[0]).toMatch(/moved 25 min against 2026/);
    expect(validateYearFile(yearFile("SGR01", 2027), "SGR01", 2027).maxShiftMin).toBeNull(); // no file last year
  });

  it("Sarawak 2027 is rezoned: no comparison with last year", () => {
    expect(rezoned("SWK09", 2027)).toBe(true);
    expect(rezoned("SWK09", 2028)).toBe(false);
    expect(rezoned("SBH01", 2027)).toBe(false);
  });

  it("keeps at most 10 error lines", () => {
    const f = clone(yearFile("SGR01", 2027));
    for (const d of f.months[0].days) d.hijri = "";
    expect(validateYearFile(f, "SGR01", 2027).errors).toHaveLength(10);
  });
});

describe("manifest and summary", () => {
  it("merges a year into the manifest, keeping other years in order", () => {
    const e = (n: number) => ({ zones_ok: n, zones_total: 60, generated_at: "2026-12-14T00:00:00Z" });
    expect(mergeManifest({ "2027": e(1) }, 2026, e(60))).toEqual({ "2026": e(60), "2027": e(1) });
    expect(Object.keys(mergeManifest({ "2027": e(1) }, 2026, e(60)))).toEqual(["2026", "2027"]);
    expect(mergeManifest("broken", 2027, e(60))).toEqual({ "2027": e(60) });
  });

  it("the table lists failing zones first", () => {
    const t = summaryTable([validateYearFile(yearFile("SGR01", 2027), "SGR01", 2027), validateYearFile(null, "JHR01", 2027)]);
    expect(t).toContain("**1 / 2 zones pass** (year 2027).");
    expect(t.indexOf("| JHR01 | ❌")).toBeLessThan(t.indexOf("| SGR01 | ✅"));
  });
});
