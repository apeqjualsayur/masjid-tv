// Recurring kuliah (_specs/80-PRD-ajk-recurring.md §4.1–§4.5, D5, D6, D11, D14). Pure: no React, no DOM,
// no fetch. The caller passes the time (from now()) and the prayer times (TV: IndexedDB → bundled year
// file; admin: its copy of the zone data). Calendar days are Malaysia days (UTC+8, no DST).
import { daysBetween, formatClockBm, isDateKey } from "./activity";
import { formatTime } from "./format";
import { prayerWindows, type ModeConfig } from "./modes";
import { isFridayDate } from "./schedule";
import { localDateKey, localToEpoch, pad2, parseLocalDateTime, weekdayOfDateKey } from "./time";
import type { PrayerKey, WaktuKey } from "./types";

// ---------------------------------------------------------------------------------------------------
// Types (shape = the DB check valid_recurrence, migration 0013)

/** 1 = Isnin … 7 = Ahad (as `slides.days_of_week` and the roster). */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;
/** 1–4, or -1 = terakhir (last). */
export type NthWeek = 1 | 2 | 3 | 4 | -1;

export type RecurrenceTime =
  | { kind: "fixed"; /** "20:45" */ at: string }
  | { kind: "after_prayer"; waktu: PrayerKey; /** 0–60 */ offsetMin: number };

export interface Recurrence {
  freq: "weekly" | "monthly";
  /** weekly: 1–7 entries, sorted */
  days: IsoWeekday[];
  /** weekly: 1 = setiap minggu, 2 = selang seminggu (weeks counted from the Isnin–Ahad week of startDate) */
  interval: 1 | 2;
  monthlyMode: "nth_weekday" | "day_of_month";
  nth: NthWeek;
  weekday: IsoWeekday;
  /** 1–28 */
  dayOfMonth: number;
  time: RecurrenceTime;
  /** "YYYY-MM-DD", first possible session date */
  startDate: string;
  /** last possible session date (inclusive); null = no end */
  endDate: string | null;
  skipDates: string[];
  /** null = sentiasa papar; 0–14 = show only N calendar days before a session */
  showDaysBefore: number | null;
}

/** Prayer (azan) times of one Malaysia date as epoch ms, or null/undefined when that date has no data. */
export type PrayerLookup = (dateKey: string) => Partial<Record<WaktuKey, number>> | null | undefined;

const PRAYERS: readonly PrayerKey[] = ["subuh", "zohor", "asar", "maghrib", "isyak"];
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const DAY_MS = 86_400_000;
const MIN_MS = 60_000;

/** fields.recurrence → a Recurrence, or null when absent or not a valid shape (mirrors valid_recurrence). */
export function parseRecurrence(v: unknown): Recurrence | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  if (r.freq !== "weekly" && r.freq !== "monthly") return null;
  if (!isDateKey(r.startDate)) return null;
  const endDate = r.endDate == null ? null : isDateKey(r.endDate) && r.endDate >= r.startDate ? r.endDate : undefined;
  if (endDate === undefined) return null;

  const out: Recurrence = {
    freq: r.freq, days: [], interval: 1, monthlyMode: "day_of_month", nth: 1, weekday: 1, dayOfMonth: 1,
    time: { kind: "fixed", at: "00:00" }, startDate: r.startDate, endDate, skipDates: [], showDaysBefore: null,
  };

  if (r.freq === "weekly") {
    if (!Array.isArray(r.days) || r.days.length < 1 || r.days.length > 7) return null;
    if (!r.days.every((d) => isInt(d) && d >= 1 && d <= 7)) return null;
    out.days = [...new Set(r.days as IsoWeekday[])].sort((a, b) => a - b);
    const interval = r.interval ?? 1;
    if (interval !== 1 && interval !== 2) return null;
    out.interval = interval;
  } else if (r.monthlyMode === "nth_weekday") {
    if (![1, 2, 3, 4, -1].includes(r.nth as number) || !isInt(r.weekday) || r.weekday < 1 || r.weekday > 7) return null;
    out.monthlyMode = "nth_weekday";
    out.nth = r.nth as NthWeek;
    out.weekday = r.weekday as IsoWeekday;
  } else if (r.monthlyMode === "day_of_month") {
    if (!isInt(r.dayOfMonth) || r.dayOfMonth < 1 || r.dayOfMonth > 28) return null;
    out.dayOfMonth = r.dayOfMonth;
  } else return null;

  const t = r.time as Record<string, unknown> | null | undefined;
  if (!t || typeof t !== "object") return null;
  if (t.kind === "fixed") {
    if (typeof t.at !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t.at)) return null;
    out.time = { kind: "fixed", at: t.at };
  } else if (t.kind === "after_prayer") {
    if (!PRAYERS.includes(t.waktu as PrayerKey)) return null;
    const off = t.offsetMin ?? 0;
    if (!isInt(off) || off < 0 || off > 60) return null;
    out.time = { kind: "after_prayer", waktu: t.waktu as PrayerKey, offsetMin: off };
  } else return null;

  if (r.skipDates != null) {
    if (!Array.isArray(r.skipDates) || r.skipDates.length > 30 || !r.skipDates.every(isDateKey)) return null;
    out.skipDates = [...(r.skipDates as string[])];
  }
  if (r.showDaysBefore != null) {
    if (!isInt(r.showDaysBefore) || r.showDaysBefore < 0 || r.showDaysBefore > 14) return null;
    out.showDaysBefore = r.showDaysBefore;
  }
  return out;
}

/** The slide's recurrence (kuliah only), or null for a one-off slide. */
export function recurrenceOf(fields: Record<string, unknown>): Recurrence | null {
  return parseRecurrence(fields.recurrence);
}

// ---------------------------------------------------------------------------------------------------
// Calendar helpers (date keys "YYYY-MM-DD")

function addDays(dateKey: string, n: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return localDateKey(localToEpoch(y, m, d, 12) + n * DAY_MS);
}

/** 1 = Isnin … 7 = Ahad */
function isoWeekday(dateKey: string): number {
  return weekdayOfDateKey(dateKey) || 7;
}

const key = (y: number, m: number, d: number) => `${y}-${pad2(m)}-${pad2(d)}`;
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The date of the nth (1–4, -1 = last) weekday (1–7) of a month. */
function nthWeekdayOf(y: number, m: number, nth: NthWeek, weekday: number): string {
  if (nth === -1) {
    const last = daysInMonth(y, m);
    return key(y, m, last - ((isoWeekday(key(y, m, last)) - weekday + 7) % 7));
  }
  const first = 1 + ((weekday - isoWeekday(key(y, m, 1)) + 7) % 7);
  return key(y, m, first + 7 * (nth - 1));
}

/** Search limit: no series looks further than this ahead (5 years). */
const HORIZON_DAYS = 5 * 366;

/** Session dates on or after `fromDate`, in order (before startDate, after endDate and skipDates excluded). */
function* occurrenceDates(rec: Recurrence, fromDate: string): Generator<string> {
  const from = fromDate > rec.startDate ? fromDate : rec.startDate;
  const limit = addDays(from, HORIZON_DAYS);
  const last = rec.endDate && rec.endDate < limit ? rec.endDate : limit;
  const skip = new Set(rec.skipDates);

  if (rec.freq === "weekly") {
    const startMonday = addDays(rec.startDate, 1 - isoWeekday(rec.startDate));
    const days = new Set<number>(rec.days);
    for (let d = from; d <= last; d = addDays(d, 1)) {
      if (!days.has(isoWeekday(d)) || skip.has(d)) continue;
      if (rec.interval === 2 && Math.floor(daysBetween(startMonday, d) / 7) % 2 !== 0) continue;
      yield d;
    }
    return;
  }

  let [y, m] = from.split("-").map(Number);
  for (;;) {
    const d = rec.monthlyMode === "nth_weekday" ? nthWeekdayOf(y, m, rec.nth, rec.weekday) : key(y, m, rec.dayOfMonth);
    if (d > last) return;
    if (d >= from && !skip.has(d)) yield d;
    if (++m > 12) { m = 1; y++; }
  }
}

/** Session dates between fromDate and toDate (both inclusive, Malaysia calendar), §4.3. */
export function occurrencesBetween(rec: Recurrence, fromDate: string, toDate: string): string[] {
  const out: string[] = [];
  for (const d of occurrenceDates(rec, fromDate)) {
    if (d > toDate) break;
    out.push(d);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------
// Session time (§4.2, D11)

/**
 * Start of the session on `date` (epoch ms): the fixed time, or the end of the TV's own solat screen for
 * `waktu` that day (azan + azanMin + iqamah | Friday zohor: khutbah, + solat) + offsetMin. Null when the
 * prayer time for that date is unknown: never a guessed time.
 */
export function sessionStart(rec: Recurrence, date: string, prayerForDate: PrayerLookup, settings: ModeConfig): number | null {
  if (!isDateKey(date)) return null;
  const [y, m, d] = date.split("-").map(Number);
  if (rec.time.kind === "fixed") {
    const [h, mi] = rec.time.at.split(":").map(Number);
    return localToEpoch(y, m, d, h, mi);
  }
  const azan = prayerForDate(date)?.[rec.time.waktu];
  if (typeof azan !== "number" || !Number.isFinite(azan)) return null;
  const windows = prayerWindows(rec.time.waktu, azan, isFridayDate(date), settings);
  const solatEnd = windows.length ? windows[windows.length - 1].endMs : azan;
  return Math.max(azan, solatEnd) + rec.time.offsetMin * MIN_MS;
}

// ---------------------------------------------------------------------------------------------------
// Notices (§4.5)

export interface RecurringNotice {
  kind: "tangguh" | "batal";
  scope: "series" | "occurrence";
  /** occurrence scope: the session it is about */
  occurrenceDate: string | null;
  /** tangguh: "2026-12-01T20:45" (Malaysia time); null = akan dimaklumkan */
  newAt: string | null;
  reason: string | null;
}

/** fields.notice with scope (a notice without scope is a series notice, as before). Null when absent/invalid. */
export function recurringNoticeOf(fields: Record<string, unknown>): RecurringNotice | null {
  const n = fields.notice;
  if (!n || typeof n !== "object" || Array.isArray(n)) return null;
  const o = n as Record<string, unknown>;
  if (o.kind !== "tangguh" && o.kind !== "batal") return null;
  const scope = o.scope === "occurrence" ? "occurrence" : "series";
  const occurrenceDate = isDateKey(o.occurrenceDate) ? o.occurrenceDate : null;
  if (scope === "occurrence" && !occurrenceDate) return null;
  const newAt = o.kind === "tangguh" && typeof o.newAt === "string" && parseLocalDateTime(o.newAt) !== null ? o.newAt : null;
  const reason = typeof o.reason === "string" && o.reason.trim() ? o.reason.trim() : null;
  return { kind: o.kind, scope, occurrenceDate: scope === "occurrence" ? occurrenceDate : null, newAt, reason };
}

/** How long "Sedang berlangsung" lasts (fields.durationMin, default 90, as the countdown). */
export function sessionMinutes(fields: Record<string, unknown>): number {
  const v = fields.durationMin;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(v, 1440) : 90;
}

/** End of a Malaysia date (the first instant of the next day). */
function endOfDate(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  return localToEpoch(y, m, d) + DAY_MS;
}

/** When an occurrence notice stops counting (§4.5); series notices never expire on the TV. */
export function noticeExpiresAt(notice: RecurringNotice, durationMin: number): number | null {
  if (notice.scope === "series" || !notice.occurrenceDate) return null;
  const dayEnd = endOfDate(notice.occurrenceDate);
  if (notice.kind === "tangguh" && notice.newAt) {
    // a session moved EARLIER must not reappear on its old date once the new one is over
    return Math.max(parseLocalDateTime(notice.newAt)! + durationMin * MIN_MS, dayEnd);
  }
  return dayEnd;
}

/** The notice the TV honours at `now`: a series notice always; an occurrence notice until it expires. */
export function activeNotice(fields: Record<string, unknown>, now: number): RecurringNotice | null {
  const n = recurringNoticeOf(fields);
  if (!n) return null;
  if (n.scope === "occurrence" && !recurrenceOf(fields)) return null; // the DB forbids it; ignore if seen
  const exp = noticeExpiresAt(n, sessionMinutes(fields));
  return exp === null || now < exp ? n : null;
}

// ---------------------------------------------------------------------------------------------------
// Sessions

export type SessionStatus =
  /** takes place as planned */
  | "scheduled"
  /** a tangguh'd session at its new date/time ("Tarikh baru") */
  | "moved"
  /** the original date of a tangguh'd session ("Ditangguhkan") */
  | "postponed"
  /** "Dibatalkan" */
  | "cancelled";

export interface Session {
  /** Malaysia date the session is (or was) on */
  date: string;
  /** Epoch ms start; null = time unknown (after_prayer without prayer data for that date) */
  startAt: number | null;
  /** startAt + durationMin; with startAt null, the end of the date */
  endAt: number;
  status: SessionStatus;
  /** moved: the date it was moved from */
  originalDate: string | null;
}

function scheduled(rec: Recurrence, date: string, prayer: PrayerLookup, settings: ModeConfig, durMin: number): Session {
  const startAt = sessionStart(rec, date, prayer, settings);
  return { date, startAt, endAt: startAt === null ? endOfDate(date) : startAt + durMin * MIN_MS, status: "scheduled", originalDate: null };
}

function movedSession(n: RecurringNotice, durMin: number): Session | null {
  if (n.kind !== "tangguh" || !n.newAt || !n.occurrenceDate) return null;
  const startAt = parseLocalDateTime(n.newAt)!;
  return { date: localDateKey(startAt), startAt, endAt: startAt + durMin * MIN_MS, status: "moved", originalDate: n.occurrenceDate };
}

/**
 * Every session from fromDate to toDate (inclusive) with its status at `now`, sorted by start — for
 * Jadual Kuliah (§5.3) and the admin list. An active occurrence notice marks its date (cancelled /
 * postponed) and adds the moved session; an active series notice marks every session.
 */
export function sessionsBetween(
  fields: Record<string, unknown>, fromDate: string, toDate: string, now: number, prayerForDate: PrayerLookup, settings: ModeConfig,
): Session[] {
  const rec = recurrenceOf(fields);
  if (!rec) return [];
  const dur = sessionMinutes(fields);
  const n = activeNotice(fields, now);
  const out = occurrencesBetween(rec, fromDate, toDate).map((d) => {
    const s = scheduled(rec, d, prayerForDate, settings, dur);
    if (n && (n.scope === "series" || n.occurrenceDate === d)) s.status = n.kind === "batal" ? "cancelled" : "postponed";
    return s;
  });
  if (n?.scope === "occurrence") {
    const mv = movedSession(n, dur);
    if (mv && mv.date >= fromDate && mv.date <= toDate) out.push(mv);
  }
  const startOf = (s: Session) => s.startAt ?? endOfDate(s.date) - DAY_MS;
  return out.sort((a, b) => startOf(a) - startOf(b) || a.date.localeCompare(b.date));
}

/**
 * The session the slide is about at `now` (§4.3): the first one taking place that has not ended
 * (current until startAt + durationMin, so "Sedang berlangsung" works; without a start time, until the
 * end of its date). An occurrence batal / tangguh-without-date skips that date; a tangguh with newAt
 * replaces it with the moved session (status "moved"). Null when there is no session left, and under an
 * active series notice (series batal = ended, series tangguh = "Sehingga diberitahu kelak").
 * Null for a one-off slide.
 */
export function nextSession(fields: Record<string, unknown>, now: number, prayerForDate: PrayerLookup, settings: ModeConfig): Session | null {
  const rec = recurrenceOf(fields);
  if (!rec) return null;
  const n = activeNotice(fields, now);
  if (n?.scope === "series") return null;
  const dur = sessionMinutes(fields);
  const moved = n ? movedSession(n, dur) : null;
  const movedLive = moved && moved.endAt > now ? moved : null;

  // yesterday: a late session can still be running after midnight
  for (const d of occurrenceDates(rec, addDays(localDateKey(now), -1))) {
    if (n && n.occurrenceDate === d) continue;
    const s = scheduled(rec, d, prayerForDate, settings, dur);
    if (s.endAt <= now) continue;
    if (movedLive && (movedLive.startAt ?? 0) <= (s.startAt ?? endOfDate(d) - DAY_MS)) return movedLive;
    return s;
  }
  return movedLive;
}

/**
 * §4.3 skip rule for a recurring kuliah: true when there is no session left, or when showDaysBefore is
 * set and the next session is more than N calendar days away. Never empty while a notice is active (the
 * stamp is the news). False for a one-off slide.
 */
export function isEmptyRecurring(
  fields: Record<string, unknown>, now: number, prayerForDate: PrayerLookup = () => null, settings: ModeConfig = NO_SETTINGS,
): boolean {
  const rec = recurrenceOf(fields);
  if (!rec) return false;
  if (activeNotice(fields, now)) return false;
  const s = nextSession(fields, now, prayerForDate, settings);
  if (!s) return true;
  return rec.showDaysBefore !== null && daysBetween(localDateKey(now), s.date) > rec.showDaysBefore;
}

const NO_SETTINGS: ModeConfig = {
  durations: { preAzanMin: 0, azanMin: 0, solatMin: 0, khutbahMin: 0, jumaatSolatMin: 0, showFridayInfo: false },
  iqamahMin: { subuh: 0, zohor: 0, asar: 0, maghrib: 0, isyak: 0 },
};

/** True while an occurrence notice is active: the playlist treats the slide as priority (§4.5, D13). */
export function occurrenceNoticePriority(fields: Record<string, unknown>, now: number): boolean {
  return activeNotice(fields, now)?.scope === "occurrence";
}

// ---------------------------------------------------------------------------------------------------
// Labels (§4.4): "Setiap Isnin & Khamis · 8:45 malam"

export type RecurrenceLang = "ms" | "en";

const HARI_ISO = ["", "Isnin", "Selasa", "Rabu", "Khamis", "Jumaat", "Sabtu", "Ahad"];
const DAY_EN = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const NTH_MS: Record<string, string> = { "1": "pertama", "2": "kedua", "3": "ketiga", "4": "keempat", "-1": "terakhir" };
const NTH_EN: Record<string, string> = { "1": "First", "2": "Second", "3": "Third", "4": "Fourth", "-1": "Last" };
const WAKTU_NAME: Record<PrayerKey, string> = { subuh: "Subuh", zohor: "Zohor", asar: "Asar", maghrib: "Maghrib", isyak: "Isyak" };

/** "Isnin & Khamis", "Isnin, Rabu & Jumaat" */
function listOf(names: string[], and: string): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} ${and} ${names[names.length - 1]}`;
}

const ordinalEn = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

/** "8:45 malam" / "8:45 pm" / "20:45" for a fixed "HH:MM". */
function clockLabel(hhmm: string, lang: RecurrenceLang, clock24h: boolean): string {
  if (clock24h) return hhmm;
  if (lang === "ms") return formatClockBm(hhmm);
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}:${pad2(m)} ${h < 12 ? "am" : "pm"}`;
}

/**
 * The time part for one session date: "selepas Maghrib", "15 minit selepas Isyak", "selepas Solat
 * Jumaat" (Friday zohor; give `date`), or the fixed clock in the masjid's 12h/24h setting.
 */
export function sessionTimeLabel(rec: Recurrence, lang: RecurrenceLang = "ms", clock24h = false, date?: string): string {
  if (rec.time.kind === "fixed") return clockLabel(rec.time.at, lang, clock24h);
  const { waktu, offsetMin } = rec.time;
  const friday = waktu === "zohor" && (date ? isFridayDate(date) : rec.freq === "weekly" && rec.days.length === 1 && rec.days[0] === 5);
  const name = friday ? (lang === "ms" ? "Solat Jumaat" : "Friday prayer") : WAKTU_NAME[waktu];
  if (lang === "ms") return offsetMin ? `${offsetMin} minit selepas ${name}` : `selepas ${name}`;
  return offsetMin ? `${offsetMin} min after ${name}` : `after ${name}`;
}

/** "≈ 7:42 malam" / "≈ 7:42 pm" / "≈ 19:42": the computed clock of an after-prayer session (secondary text). */
export function approxClockLabel(startAt: number, lang: RecurrenceLang = "ms", clock24h = false): string {
  return `≈ ${clockLabel(formatTime(startAt, true), lang, clock24h)}`;
}

/** The pattern part: "Setiap Isnin & Khamis", "Selang seminggu, Sabtu", "Sabtu pertama setiap bulan", "Setiap 15 haribulan". */
export function recurrencePattern(rec: Recurrence, lang: RecurrenceLang = "ms"): string {
  if (rec.freq === "weekly") {
    if (lang === "ms") {
      const days = rec.days.length === 7 ? "hari" : listOf(rec.days.map((d) => HARI_ISO[d]), "&");
      return rec.interval === 2 ? `Selang seminggu, ${rec.days.length === 7 ? "setiap hari" : days}` : `Setiap ${days}`;
    }
    const days = rec.days.length === 7 ? "day" : listOf(rec.days.map((d) => DAY_EN[d]), "&");
    return rec.interval === 2 ? `Every other week, ${rec.days.length === 7 ? "every day" : days}` : `Every ${days}`;
  }
  if (rec.monthlyMode === "nth_weekday") {
    return lang === "ms"
      ? `${HARI_ISO[rec.weekday]} ${NTH_MS[String(rec.nth)]} setiap bulan`
      : `${NTH_EN[String(rec.nth)]} ${DAY_EN[rec.weekday]} of every month`;
  }
  return lang === "ms" ? `Setiap ${rec.dayOfMonth} haribulan` : `Every ${ordinalEn(rec.dayOfMonth)} of the month`;
}

/** The recurrence line (§4.4): "Setiap Isnin & Khamis · 8:45 malam", "Selang seminggu, Sabtu · selepas Maghrib". */
export function recurrenceLabel(rec: Recurrence, lang: RecurrenceLang = "ms", clock24h = false): string {
  return `${recurrencePattern(rec, lang)} · ${sessionTimeLabel(rec, lang, clock24h)}`;
}
