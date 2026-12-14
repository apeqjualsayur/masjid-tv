// Bundled 12-month fallback: public/data/{zone}-{year}.json, built by scripts/fetch-prayer-data.ts.
import { localParts } from "@/core";
import type { FetchLike, MonthData, YearFile } from "./types";

export type YearLoader = (zone: string, year: number) => Promise<YearFile | null>;

export function fallbackUrl(zone: string, year: number, baseUrl = "/data"): string {
  return `${baseUrl}/${zone.toUpperCase()}-${year}.json`;
}

/** Loads (and remembers) bundled year files. Missing or broken files resolve to null. */
export function createFallbackLoader(fetchImpl: FetchLike = fetch, baseUrl = "/data"): YearLoader {
  const loaded = new Map<string, YearFile>();
  return async (zone, year) => {
    const url = fallbackUrl(zone, year, baseUrl);
    const hit = loaded.get(url);
    if (hit) return hit;
    try {
      const res = await fetchImpl(url);
      if (!res.ok) return null;
      const file = (await res.json()) as YearFile;
      if (!file || !Array.isArray(file.months)) return null;
      loaded.set(url, file);
      return file;
    } catch {
      return null;
    }
  };
}

/** The years whose bundled file a TV keeps: this year, and from 1 November also next year (Malaysia time). */
export function fallbackYears(atMs: number): number[] {
  const { year, month } = localParts(atMs);
  return month >= 11 ? [year, year + 1] : [year];
}

/**
 * Fetches this zone's bundled year file(s) once, so the service worker keeps them for offline use (the
 * worker does not precache the 60 zones' files). A file not published yet (404) or no network is fine:
 * the next boot tries again. Returns the years that were fetched.
 */
export async function warmFallback(zone: string, atMs: number, fetchImpl: FetchLike = fetch, baseUrl = "/data"): Promise<number[]> {
  const ok: number[] = [];
  for (const year of fallbackYears(atMs)) {
    try {
      const res = await fetchImpl(fallbackUrl(zone, year, baseUrl));
      if (res.ok) ok.push(year);
    } catch {
      // offline: try again at the next boot
    }
  }
  return ok;
}

export function monthFromYearFile(file: YearFile | null, month: number): MonthData | undefined {
  return file?.months.find((m) => m && m.month === month);
}
