"use client";
// Prayer times for any date in the coming months (80-PRD §4.6 "≈ 7:42 malam"): the same data layer as
// the TV (IndexedDB → bundled year file), month by month. A month with no data gives no time (the list
// then shows "selepas Maghrib" without a clock), never a guessed one.
import { useEffect, useState } from "react";
import { localDateKey, type PrayerLookup } from "@/core";
import { createFallbackLoader, createPrayerData, idbMonthStore, loadPrayerLookup } from "@/data";

const NONE: PrayerLookup = () => null;

/** A lookup over this month and the next `months - 1` (default 6 months). */
export function usePrayerLookup(zone: string | null, months = 6): PrayerLookup {
  const [lookup, setLookup] = useState<PrayerLookup>(() => NONE);

  useEffect(() => {
    if (!zone) return;
    let cancelled = false;
    const data = createPrayerData({ store: idbMonthStore(), loadYear: createFallbackLoader() });
    loadPrayerLookup(data, zone, localDateKey(Date.now()), months).then((l) => !cancelled && setLookup(() => l));
    return () => {
      cancelled = true;
    };
  }, [zone, months]);

  return lookup;
}
