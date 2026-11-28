// Prayer times for the coming months as a PrayerLookup (80-PRD §4.2, D6): the recurring kuliah's
// "selepas Maghrib" start for any session date. Same data as the clock (IndexedDB → bundled year file),
// month by month; a month with no data gives no time (never a guessed one).
import type { PrayerLookup, WaktuKey } from "@/core";
import type { PrayerData } from "./prayer-data";

/** A lookup over the month of `fromDateKey` and the next `months - 1`. */
export async function loadPrayerLookup(data: Pick<PrayerData, "getMonth">, zone: string, fromDateKey: string, months: number): Promise<PrayerLookup> {
  const [year, month] = fromDateKey.split("-").map(Number);
  const days = new Map<string, Partial<Record<WaktuKey, number>>>();
  for (let i = 0; i < months; i++) {
    const y = year + Math.floor((month - 1 + i) / 12);
    const m = ((month - 1 + i) % 12) + 1;
    const r = await data.getMonth(zone.toUpperCase(), y, m).catch(() => null);
    for (const d of r?.data.days ?? []) days.set(d.date, d.times);
  }
  return (date: string) => days.get(date) ?? null;
}
