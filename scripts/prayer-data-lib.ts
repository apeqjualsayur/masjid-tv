// Yearly prayer data (_specs/90-PRD-maintenance.md §12 M13): checks for public/data/{zone}-{year}.json,
// the manifest the owner panel reads, and the summary table for the PR. Pure: no network, no files.
import type { YearFile } from "../src/data/types";

const ORDER = ["imsak", "subuh", "syuruk", "zohor", "asar", "maghrib", "isyak"] as const;
type Waktu = (typeof ORDER)[number];
const DAY_MS = 86_400_000;
const MYT = 8 * 3_600_000;
/** A time may move at most this much against the same date last year (§12 step 2). */
export const MAX_SHIFT_MIN = 20;
/** Zones whose areas were redrawn that year, so the ±20 min check against last year means nothing:
 *  Sarawak went from 9 to 12 zones on 1 Jan 2027 (same codes, different areas). */
export function rezoned(zone: string, year: number): boolean {
  return year === 2027 && zone.toUpperCase().startsWith("SWK");
}

export const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const daysInYear = (y: number) => (isLeap(y) ? 366 : 365);

/** Minutes after midnight, Malaysia time, of an epoch ms. */
const minuteOfDay = (ms: number) => Math.floor((((ms + MYT) % DAY_MS) + DAY_MS) % DAY_MS / 60_000);
/** Malaysia date "YYYY-MM-DD" of an epoch ms. */
const dateOf = (ms: number) => new Date(ms + MYT).toISOString().slice(0, 10);

export interface ZoneCheck {
  zone: string;
  year: number;
  ok: boolean;
  days: number;
  /** Largest move (minutes) against last year, when last year's file exists */
  maxShiftMin: number | null;
  errors: string[];
}

/**
 * The PRD's rules: 365/366 days, each date once and in the right year, Imsak < Subuh < … < Isyak on the
 * same Malaysia date, Hijri present, and every time within ±20 min of the same date last year (when
 * last year's file is given; 29 Feb has no partner and is skipped).
 */
export function validateYearFile(file: YearFile | null, zone: string, year: number, lastYear: YearFile | null = null): ZoneCheck {
  const errors: string[] = [];
  const out = (days: number, maxShiftMin: number | null): ZoneCheck => ({ zone, year, ok: errors.length === 0, days, maxShiftMin, errors: errors.slice(0, 10) });
  if (!file) {
    errors.push("file missing");
    return out(0, null);
  }
  if (file.zone?.toUpperCase() !== zone.toUpperCase()) errors.push(`zone is ${file.zone}, expected ${zone}`);
  if (file.year !== year) errors.push(`year is ${file.year}, expected ${year}`);
  const months = Array.isArray(file.months) ? file.months : [];
  const monthNums = months.map((m) => m?.month).sort((a, b) => a - b);
  const missingMonths = Array.from({ length: 12 }, (_, i) => i + 1).filter((m) => !monthNums.includes(m));
  if (missingMonths.length) errors.push(`missing months: ${missingMonths.join(", ")}`);

  const seen = new Set<string>();
  let days = 0;
  for (const m of months) {
    for (const d of m?.days ?? []) {
      days++;
      const date = d?.date;
      if (typeof date !== "string" || !date.startsWith(`${year}-`)) {
        errors.push(`bad date ${String(date)}`);
        continue;
      }
      if (seen.has(date)) errors.push(`duplicate date ${date}`);
      seen.add(date);
      if (typeof d.hijri !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d.hijri)) errors.push(`${date}: Hijri missing`);
      const t = d.times as Partial<Record<Waktu, number>> | undefined;
      for (let i = 0; i < ORDER.length; i++) {
        const v = t?.[ORDER[i]];
        if (typeof v !== "number" || !Number.isFinite(v)) {
          errors.push(`${date}: ${ORDER[i]} missing`);
          break;
        }
        if (dateOf(v) !== date) errors.push(`${date}: ${ORDER[i]} falls on ${dateOf(v)}`);
        if (i > 0 && !(v > (t![ORDER[i - 1]] as number))) errors.push(`${date}: ${ORDER[i - 1]} is not before ${ORDER[i]}`);
      }
    }
  }
  const expected = daysInYear(year);
  if (days !== expected) errors.push(`${days} days, expected ${expected}`);

  let maxShift: number | null = null;
  if (lastYear && Array.isArray(lastYear.months)) {
    const prev = new Map<string, Partial<Record<Waktu, number>>>();
    for (const m of lastYear.months) for (const d of m?.days ?? []) if (d?.date) prev.set(d.date.slice(5), d.times as Partial<Record<Waktu, number>>);
    maxShift = 0;
    for (const m of months) {
      for (const d of m?.days ?? []) {
        const p = typeof d?.date === "string" ? prev.get(d.date.slice(5)) : undefined;
        if (!p) continue; // 29 Feb, or a day last year's file lacks
        for (const w of ORDER) {
          const a = (d.times as Partial<Record<Waktu, number>>)[w];
          const b = p[w];
          if (typeof a !== "number" || typeof b !== "number") continue;
          const shift = Math.abs(minuteOfDay(a) - minuteOfDay(b));
          maxShift = Math.max(maxShift, shift);
          if (shift > MAX_SHIFT_MIN) errors.push(`${d.date}: ${w} moved ${shift} min against ${year - 1}`);
        }
      }
    }
  }
  return out(days, maxShift);
}

export interface ManifestEntry {
  zones_ok: number;
  zones_total: number;
  generated_at: string;
}
export type Manifest = Record<string, ManifestEntry>;

/** public/data/manifest.json: this year's entry replaced, other years kept, keys in year order. */
export function mergeManifest(existing: unknown, year: number, entry: ManifestEntry): Manifest {
  const base: Manifest = existing && typeof existing === "object" && !Array.isArray(existing) ? { ...(existing as Manifest) } : {};
  base[String(year)] = entry;
  return Object.fromEntries(Object.entries(base).sort(([a], [b]) => Number(a) - Number(b)));
}

/** Markdown table for the PR / job summary: failing zones first, then the rest. */
export function summaryTable(checks: ZoneCheck[]): string {
  const ok = checks.filter((c) => c.ok).length;
  const rows = [...checks].sort((a, b) => Number(a.ok) - Number(b.ok) || a.zone.localeCompare(b.zone));
  const lines = [
    `**${ok} / ${checks.length} zones pass** (year ${checks[0]?.year ?? "?"}).`,
    "",
    "| Zone | Result | Days | Max move vs last year | Problem |",
    "|---|---|---|---|---|",
    ...rows.map((c) => `| ${c.zone} | ${c.ok ? "✅" : "❌"} | ${c.days} | ${c.maxShiftMin === null ? "–" : `${c.maxShiftMin} min`} | ${c.errors[0]?.replace(/\|/g, "/") ?? ""} |`),
  ];
  return lines.join("\n");
}
