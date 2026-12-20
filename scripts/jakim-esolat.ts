// JAKIM e-Solat (www.e-solat.gov.my), the source api.waktusolat.app copies from. Used ONLY by the
// yearly script (scripts/fetch-prayer-data.ts) for a month waktusolat.app has not published yet or
// publishes wrongly; the TVs keep using api.waktusolat.app live. Checked 20 Dec 2026: where both have
// a month, every time is identical to the minute. JAKIM's rows go through the app's own parser and
// checks (parseMonthResponse), so a JAKIM month is held to exactly the same rules.
import { parseMonthResponse } from "../src/data/api";
import type { FetchLike, MonthData } from "../src/data/types";

export const ESOLAT_URL = "https://www.e-solat.gov.my/index.php?r=esolatApi/takwimsolat&period=duration";
// e-Solat writes dates with Malay month names ("01-Mac-2027", "Mei", "01-Ogos-2027", "Okt", "Dis");
// August has FOUR letters. English names are accepted too, to be safe.
const MONTH_NAMES: Record<string, number> = {
  jan: 1, feb: 2, mac: 3, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7,
  ogos: 8, ogo: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, dis: 12, dec: 12,
};
const monthOf = (name: string) => MONTH_NAMES[name.toLowerCase()] ?? 0;
const pad = (n: number) => String(n).padStart(2, "0");

interface EsolatRow {
  hijri?: string;
  /** "01-Jan-2027" */
  date?: string;
  imsak?: string;
  fajr?: string;
  syuruk?: string;
  dhuhr?: string;
  asr?: string;
  maghrib?: string;
  isha?: string;
}

/**
 * e-Solat's answer → the waktusolat.app shape the app parses ({zone, prayers:[{day, hijri, imsak, fajr,
 * …}]}, clock strings "05:56:00"). Rows of another month are dropped, so a wrong date can only make the
 * month fail its checks, never shift a day.
 */
export function esolatToApiShape(raw: unknown, zone: string, year: number, month: number): { zone: string; prayers: Record<string, unknown>[] } {
  const rows = ((raw as { prayerTime?: EsolatRow[] } | null)?.prayerTime ?? []).filter((r) => r && typeof r === "object");
  const prayers = rows.flatMap((r) => {
    const m = /^(\d{2})-([A-Za-z]{3,4})-(\d{4})$/.exec(r.date ?? "");
    if (!m || Number(m[3]) !== year || monthOf(m[2]) !== month) return [];
    return [{ day: Number(m[1]), hijri: r.hijri ?? "", imsak: r.imsak, fajr: r.fajr, syuruk: r.syuruk, dhuhr: r.dhuhr, asr: r.asr, maghrib: r.maghrib, isha: r.isha }];
  });
  return { zone, prayers };
}

/** One month from e-Solat as MonthData. Throws when it is not published, not JSON, or fails the checks. */
export async function fetchEsolatMonth(zone: string, year: number, month: number, fetchImpl: FetchLike = fetch): Promise<MonthData> {
  zone = zone.toUpperCase();
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const res = await fetchImpl(`${ESOLAT_URL}&zone=${encodeURIComponent(zone)}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "masjid-view-data-script" },
    body: `datestart=${year}-${pad(month)}-01&dateend=${year}-${pad(month)}-${pad(last)}`,
  });
  if (!res.ok) throw new Error(`e-Solat ${zone} ${year}-${month}: HTTP ${res.status}`);
  let raw: unknown;
  try {
    raw = JSON.parse(await res.text());
  } catch {
    throw new Error(`e-Solat ${zone} ${year}-${month}: not published (no JSON answer)`);
  }
  return parseMonthResponse(esolatToApiShape(raw, zone, year, month), zone, year, month, Date.now());
}
