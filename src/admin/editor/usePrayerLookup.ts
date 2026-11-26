"use client";
// Prayer times for any date in the coming months (80-PRD §4.6 "≈ 7:42 malam"): the same data layer as
// the TV (IndexedDB → bundled year file), month by month. A month with no data gives no time (the list
// then shows "selepas Maghrib" without a clock), never a guessed one.
import { useEffect, useState } from "react";
import { localParts, type PrayerLookup, type WaktuKey } from "@/core";
import { createFallbackLoader, createPrayerData, idbMonthStore } from "@/data";

const NONE: PrayerLookup = () => null;

/** A lookup over this month and the next `months - 1` (default 6 months). */
export function usePrayerLookup(zone: string | null, months = 6): PrayerLookup {
  const [lookup, setLookup] = useState<PrayerLookup>(() => NONE);

  useEffect(() => {
    if (!zone) return;
    let cancelled = false;
    (async () => {
      const data = createPrayerData({ store: idbMonthStore(), loadYear: createFallbackLoader() });
      const p = localParts(Date.now());
      const days = new Map<string, Partial<Record<WaktuKey, number>>>();
      for (let i = 0; i < months; i++) {
        const y = p.year + Math.floor((p.month - 1 + i) / 12);
        const m = ((p.month - 1 + i) % 12) + 1;
        const r = await data.getMonth(zone.toUpperCase(), y, m).catch(() => null);
        for (const d of r?.data.days ?? []) days.set(d.date, d.times);
      }
      if (!cancelled) setLookup(() => (date: string) => days.get(date) ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [zone, months]);

  return lookup;
}
