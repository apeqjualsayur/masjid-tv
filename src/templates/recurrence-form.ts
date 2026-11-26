// Kuliah berulang in the admin (_specs/80-PRD-ajk-recurring.md §4.1, §4.5, §4.6): the editor's form ↔
// fields.recurrence, Sekali ↔ Berulang switching, ends_at from the end date, and the notice rules for a
// recurring slide (scope "occurrence" / "series"). Pure: no React, no Supabase.
import {
  activeNotice, isDateKey, localToEpoch, nextSession, parseRecurrence, recurrenceOf, recurringNoticeOf, sessionMinutes,
  noticeExpiresAt, type ModeConfig, type PrayerKey, type PrayerLookup, type Recurrence, type Session,
} from "@/core";
import { applyNotice, noticeOf, type NoticeInput, type NoticeRow } from "./notice";
import type { ActivityNoticeFields } from "./types";

/** The one-off date/time fields of a kuliah, unused (and cleared) while it recurs (R1 audit point 1). */
export const ONE_OFF_KEYS = ["date", "dateIso", "time"] as const;
export const SKIP_DATES_MAX = 30;
export const OFFSET_MAX = 60;
export const SHOW_DAYS_MAX = 14;

/** What the Berulang section edits (every control has a value, so switching modes keeps choices). */
export interface RecurrenceForm {
  freq: "weekly" | "monthly";
  days: number[];
  interval: 1 | 2;
  monthlyMode: "nth_weekday" | "day_of_month";
  nth: 1 | 2 | 3 | 4 | -1;
  weekday: number;
  dayOfMonth: number;
  timeKind: "fixed" | "after_prayer";
  /** "HH:MM" */
  at: string;
  waktu: PrayerKey;
  offsetMin: number;
  startDate: string;
  /** "" = no end */
  endDate: string;
  skipDates: string[];
  /** "always" = Sentiasa papar */
  show: "always" | "before";
  showDaysBefore: number;
}

/** A new series: Mingguan, today's weekday, selepas Maghrib, from today. */
export function defaultRecurrenceForm(todayKey: string): RecurrenceForm {
  const [y, m, d] = todayKey.split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
  return {
    freq: "weekly", days: [wd], interval: 1, monthlyMode: "nth_weekday", nth: 1, weekday: wd, dayOfMonth: Math.min(d, 28),
    timeKind: "after_prayer", at: "20:45", waktu: "maghrib", offsetMin: 0,
    startDate: todayKey, endDate: "", skipDates: [], show: "always", showDaysBefore: 1,
  };
}

/** fields.recurrence → the form (null when the slide does not recur). */
export function formFromFields(fields: Record<string, unknown>, todayKey: string): RecurrenceForm | null {
  const r = recurrenceOf(fields);
  if (!r) return null;
  const f = defaultRecurrenceForm(r.startDate);
  return {
    ...f,
    freq: r.freq,
    days: r.freq === "weekly" ? [...r.days] : f.days,
    interval: r.interval,
    monthlyMode: r.freq === "monthly" ? r.monthlyMode : f.monthlyMode,
    nth: r.freq === "monthly" && r.monthlyMode === "nth_weekday" ? r.nth : f.nth,
    weekday: r.freq === "monthly" && r.monthlyMode === "nth_weekday" ? r.weekday : f.weekday,
    dayOfMonth: r.freq === "monthly" && r.monthlyMode === "day_of_month" ? r.dayOfMonth : f.dayOfMonth,
    timeKind: r.time.kind,
    at: r.time.kind === "fixed" ? r.time.at : f.at,
    waktu: r.time.kind === "after_prayer" ? r.time.waktu : f.waktu,
    offsetMin: r.time.kind === "after_prayer" ? r.time.offsetMin : 0,
    startDate: r.startDate || todayKey,
    endDate: r.endDate ?? "",
    skipDates: [...r.skipDates],
    show: r.showDaysBefore === null ? "always" : "before",
    showDaysBefore: r.showDaysBefore ?? 1,
  };
}

/** The form → the JSON saved in fields.recurrence (only the keys its kind uses; DB shape). */
export function recurrenceJson(f: RecurrenceForm): Record<string, unknown> {
  const out: Record<string, unknown> = { freq: f.freq };
  if (f.freq === "weekly") {
    out.days = [...new Set(f.days)].sort((a, b) => a - b);
    out.interval = f.interval;
  } else {
    out.monthlyMode = f.monthlyMode;
    if (f.monthlyMode === "nth_weekday") {
      out.nth = f.nth;
      out.weekday = f.weekday;
    } else out.dayOfMonth = f.dayOfMonth;
  }
  out.time = f.timeKind === "fixed" ? { kind: "fixed", at: f.at } : { kind: "after_prayer", waktu: f.waktu, offsetMin: f.offsetMin };
  out.startDate = f.startDate;
  out.endDate = f.endDate || null;
  out.skipDates = [...new Set(f.skipDates)].sort();
  out.showDaysBefore = f.show === "always" ? null : f.showDaysBefore;
  return out;
}

export type RecurrenceErrors = Partial<Record<"days" | "dayOfMonth" | "at" | "offsetMin" | "startDate" | "endDate" | "skipDates" | "showDaysBefore", "required" | "invalid" | "range" | "beforeStart" | "tooMany">>;

/** Everything valid_recurrence checks, as form errors (keys = the controls). */
export function validateRecurrenceForm(f: RecurrenceForm): RecurrenceErrors {
  const e: RecurrenceErrors = {};
  const int = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi;
  if (f.freq === "weekly" && !f.days.some((d) => int(d, 1, 7))) e.days = "required";
  if (f.freq === "monthly" && f.monthlyMode === "day_of_month" && !int(f.dayOfMonth, 1, 28)) e.dayOfMonth = "range";
  if (f.timeKind === "fixed" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(f.at)) e.at = f.at ? "invalid" : "required";
  if (f.timeKind === "after_prayer" && !int(f.offsetMin, 0, OFFSET_MAX)) e.offsetMin = "range";
  if (!isDateKey(f.startDate)) e.startDate = f.startDate ? "invalid" : "required";
  if (f.endDate) {
    if (!isDateKey(f.endDate)) e.endDate = "invalid";
    else if (isDateKey(f.startDate) && f.endDate < f.startDate) e.endDate = "beforeStart";
  }
  if (f.skipDates.length > SKIP_DATES_MAX) e.skipDates = "tooMany";
  else if (!f.skipDates.every(isDateKey)) e.skipDates = "invalid";
  if (f.show === "before" && !int(f.showDaysBefore, 0, SHOW_DAYS_MAX)) e.showDaysBefore = "range";
  return e;
}

/** Sekali → Berulang: the one-off date/time go, the recurrence comes in. */
export function toRecurring(fields: Record<string, unknown>, form: RecurrenceForm): Record<string, unknown> {
  const out = { ...fields };
  for (const k of ONE_OFF_KEYS) delete out[k];
  out.recurrence = recurrenceJson(form);
  return out;
}

/** Berulang → Sekali: fields.recurrence is removed (the date/time are entered again). */
export function toOneOff(fields: Record<string, unknown>): Record<string, unknown> {
  const out = { ...fields };
  delete out.recurrence;
  return out;
}

/** Does switching to Berulang throw away something the AJK typed (asks to confirm first)? */
export function oneOffHasValues(fields: Record<string, unknown>, days: number[]): boolean {
  return ONE_OFF_KEYS.some((k) => typeof fields[k] === "string" && (fields[k] as string).trim() !== "") || days.length > 0;
}

/** ends_at for a recurring slide: 23:59 (Malaysia) of the end date, or null = no end (§4.1). */
export function recurringEndsAt(endDate: string | null | undefined): number | null {
  if (!endDate || !isDateKey(endDate)) return null;
  const [y, m, d] = endDate.split("-").map(Number);
  return localToEpoch(y, m, d, 23, 59);
}

/** True when the parsed fields.recurrence is usable (what the TV will see). */
export const isRecurring = (fields: Record<string, unknown>): boolean => parseRecurrence(fields.recurrence) !== null;

/** The next `n` sessions that take place (for "5 sesi seterusnya" and the occurrence picker). */
export function upcomingSessions(fields: Record<string, unknown>, now: number, n: number, prayerForDate: PrayerLookup, settings: ModeConfig): Session[] {
  const rec: Recurrence | null = recurrenceOf(fields);
  if (!rec) return [];
  // the list ignores notices: each listed session is a real date of the series
  const plain = { ...fields };
  delete plain.notice;
  const out: Session[] = [];
  let at = now;
  while (out.length < n) {
    const s = nextSession(plain, at, prayerForDate, settings);
    if (!s) break;
    out.push(s);
    // step past this date
    const [y, m, d] = s.date.split("-").map(Number);
    at = Math.max(s.endAt, localToEpoch(y, m, d + 1));
  }
  return out;
}

// ------------------------------------------------------------------ notices on a recurring slide (§4.5)

/**
 * "Sesi ini sahaja": the notice is about one session. Priority and ends_at are NOT changed (the TV
 * applies the priority while the notice is active); prevPriority keeps today's priority so Tarik balik
 * restores it unchanged.
 */
export function applyOccurrenceNotice(row: NoticeRow, input: NoticeInput, occurrenceDate: string, now: number): NoticeRow {
  const prev = noticeOf(row.fields);
  const reason = input.reason.trim();
  const notice: ActivityNoticeFields = {
    kind: input.kind,
    scope: "occurrence",
    occurrenceDate,
    newAt: input.kind === "tangguh" ? input.newAt : null,
    reason: reason || null,
    setAt: new Date(now).toISOString(),
    prevPriority: prev?.prevPriority ?? row.priority,
  };
  return { fields: { ...row.fields, notice }, priority: row.priority, endsAt: row.endsAt };
}

/**
 * "Semua sesi": Batal = the existing rule with the next session as the event date; Tangguh = reason
 * only, never a new date ("Sehingga diberitahu kelak", DB-enforced).
 */
export function applySeriesNotice(row: NoticeRow, input: NoticeInput, nextSessionDate: string | null, now: number, opts: { keepEnd?: boolean } = {}): NoticeRow {
  const fields = nextSessionDate ? { ...row.fields, dateIso: nextSessionDate } : row.fields;
  const r = applyNotice({ ...row, fields }, { ...input, newAt: null }, now, opts);
  const n = r.fields.notice as ActivityNoticeFields;
  const out = { ...row.fields, notice: { ...n, scope: "series" as const } };
  return { ...r, fields: out };
}

/**
 * Stale cleanup (§4.5, cosmetic): fields without an expired occurrence notice, or null when nothing
 * changes. The TV already ignores an expired one.
 */
export function withoutExpiredNotice(fields: Record<string, unknown>, now: number): Record<string, unknown> | null {
  const n = recurringNoticeOf(fields);
  if (!n || n.scope !== "occurrence") return null;
  const exp = noticeExpiresAt(n, sessionMinutes(fields));
  if (exp === null || now < exp || activeNotice(fields, now)) return null;
  const out = { ...fields };
  delete out.notice;
  return out;
}
