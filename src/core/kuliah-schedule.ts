// Jadual Kuliah Mingguan (80-PRD §5, D9): every published kuliah of the masjid (bundle key
// kuliahSchedule, whatever their screen targeting) expanded into the sessions of a 7-day range.
// Recurring series via sessionsBetween (notices, moved sessions); one-off kuliah by their event date.
// Pure: the caller passes the time, the prayer times and the screen's durations.
import { activityEventAt, activityNotice, DEFAULT_ACTIVITY_MINUTES, formatClockBm } from "./activity";
import { formatTime } from "./format";
import type { ModeConfig } from "./modes";
import { approxClockLabel, recurrenceOf, sessionsBetween, sessionTimeLabel, type PrayerLookup } from "./recurrence";
import { localDateKey, localParts, localToEpoch, pad2, parseLocalDateTime, weekdayOfDateKey } from "./time";
import type { WaktuKey } from "./types";

/** One kuliah slide as the bundle sends it (bundle_kuliah, migration 0013). */
export interface KuliahEntry {
  id: string;
  fields: Record<string, unknown>;
  startsAt: string | null;
  endsAt: string | null;
}

export type ScheduleRange = "7_hari" | "minggu_ini";
export type ScheduleTag = "ditangguhkan" | "dibatalkan" | "tarikh_baru";

export interface ScheduleOptions {
  range: ScheduleRange;
  includeOneOff: boolean;
  /** 5–10 */
  maxRows: number;
}

export interface ScheduleRow {
  /** Slide id + date (stable key) */
  key: string;
  date: string;
  /** "Selepas Maghrib", "8:45 malam", "20:45" */
  time: string;
  /** "≈ 7:42" (24h "≈ 19:42"): computed start of an after-prayer session */
  approx?: string;
  topic: string;
  speaker: string;
  /** "Kuliah Maghrib" */
  series: string;
  tag?: ScheduleTag;
  /** Already over (start + durationMin passed): muted */
  finished: boolean;
  /** Sort key, epoch ms (an estimate when the start time is unknown) */
  sortAt: number;
}

export interface ScheduleDay {
  date: string;
  /** "Isnin, 30 Nov" */
  label: string;
  today: boolean;
  rows: ScheduleRow[];
}

export interface KuliahSchedule {
  from: string;
  to: string;
  days: ScheduleDay[];
  /** Sessions left out by maxRows ("+ 3 sesi lagi"); 0 = none */
  more: number;
  /** All sessions in range (shown + more) */
  total: number;
}

const DAY_MS = 86_400_000;
const HARI = ["Ahad", "Isnin", "Selasa", "Rabu", "Khamis", "Jumaat", "Sabtu"];
const BULAN = ["Jan", "Feb", "Mac", "Apr", "Mei", "Jun", "Jul", "Ogo", "Sep", "Okt", "Nov", "Dis"];
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

const addDays = (dateKey: string, n: number) => {
  const [y, m, d] = dateKey.split("-").map(Number);
  return localDateKey(localToEpoch(y, m, d, 12) + n * DAY_MS);
};
const dayStart = (dateKey: string) => {
  const [y, m, d] = dateKey.split("-").map(Number);
  return localToEpoch(y, m, d);
};

/** "Isnin, 30 Nov" */
export function scheduleDayLabel(dateKey: string): string {
  const [, m, d] = dateKey.split("-").map(Number);
  return `${HARI[weekdayOfDateKey(dateKey)]}, ${d} ${BULAN[m - 1]}`;
}

/** The range's first and last date (both inclusive): today + 6, or this Isnin–Ahad week. */
export function scheduleRange(range: ScheduleRange, now: number): { from: string; to: string } {
  const today = localDateKey(now);
  if (range === "minggu_ini") {
    const iso = weekdayOfDateKey(today) || 7;
    const from = addDays(today, 1 - iso);
    return { from, to: addDays(from, 6) };
  }
  return { from: today, to: addDays(today, 6) };
}

/** A rough minute-of-day for a prayer-relative time, only to sort rows when the real time is unknown. */
const WAKTU_SORT: Record<WaktuKey, number> = { imsak: 5 * 60 + 40, subuh: 6 * 60, syuruk: 7 * 60, zohor: 13 * 60 + 30, asar: 16 * 60 + 45, maghrib: 19 * 60 + 30, isyak: 20 * 60 + 45 };
function sortGuess(date: string, text: string): number {
  const m = /(subuh|zohor|jumaat|asar|maghrib|isyak)/i.exec(text);
  const w = (m ? (m[1].toLowerCase() === "jumaat" ? "zohor" : m[1].toLowerCase()) : null) as WaktuKey | null;
  return dayStart(date) + (w ? WAKTU_SORT[w] : 12 * 60) * 60_000;
}

/** "8:45 malam" / "20:45" for an epoch ms. */
function clockOf(ms: number, clock24h: boolean): string {
  if (clock24h) return formatTime(ms, true);
  const p = localParts(ms);
  return formatClockBm(`${pad2(p.hour)}:${pad2(p.minute)}`);
}

/** The one-off `time` text in the masjid's 12h/24h setting ("8:45 malam" → "20:45"). */
function oneOffTime(text: string, atMs: number | null, clock24h: boolean): string {
  if (atMs !== null) return clockOf(atMs, clock24h);
  return text ? text[0].toUpperCase() + text.slice(1) : "";
}

function sessionRows(e: KuliahEntry, from: string, to: string, now: number, prayer: PrayerLookup, settings: ModeConfig, clock24h: boolean): ScheduleRow[] {
  const f = e.fields;
  const base = { topic: str(f.topic), speaker: str(f.speaker), series: str(f.series) };
  const rec = recurrenceOf(f);
  if (rec) {
    return sessionsBetween(f, from, to, now, prayer, settings).map((s) => {
      const moved = s.status === "moved";
      const label = moved ? clockOf(s.startAt!, clock24h) : sessionTimeLabel(rec, "ms", clock24h, s.date);
      const row: ScheduleRow = {
        key: `${e.id}|${s.date}|${s.status}`,
        date: s.date,
        time: label[0].toUpperCase() + label.slice(1),
        ...base,
        finished: s.endAt <= now,
        sortAt: s.startAt ?? sortGuess(s.date, label),
      };
      // short form in the table (§5.3 "≈ 7:42"): the "selepas Maghrib" beside it already says which part of the day
      if (!moved && rec.time.kind === "after_prayer" && s.startAt !== null) row.approx = approxClockLabel(s.startAt, "ms", clock24h).split(" ").slice(0, 2).join(" ");
      if (s.status === "moved") row.tag = "tarikh_baru";
      if (s.status === "postponed") row.tag = "ditangguhkan";
      if (s.status === "cancelled") row.tag = "dibatalkan";
      return row;
    });
  }

  // One-off kuliah: its event date, and with a Tangguh notice that has newAt, the new date too.
  const ev = activityEventAt(f);
  if (!ev) return [];
  const dur = typeof f.durationMin === "number" && f.durationMin > 0 ? Math.min(f.durationMin, 1440) : DEFAULT_ACTIVITY_MINUTES;
  const n = activityNotice(f);
  const out: ScheduleRow[] = [];
  if (ev.dateIso >= from && ev.dateIso <= to) {
    const end = ev.atMs !== null ? ev.atMs + dur * 60_000 : dayStart(ev.dateIso) + DAY_MS;
    out.push({
      key: `${e.id}|${ev.dateIso}`,
      date: ev.dateIso,
      time: oneOffTime(ev.label, ev.atMs, clock24h),
      ...base,
      finished: end <= now,
      sortAt: ev.atMs ?? sortGuess(ev.dateIso, ev.label),
      ...(n ? { tag: n.kind === "batal" ? ("dibatalkan" as const) : ("ditangguhkan" as const) } : {}),
    });
  }
  const newAt = n?.kind === "tangguh" && n.newAt ? parseLocalDateTime(n.newAt) : null;
  if (newAt !== null) {
    const d = localDateKey(newAt);
    if (d >= from && d <= to) out.push({ key: `${e.id}|${d}|new`, date: d, time: clockOf(newAt, clock24h), ...base, tag: "tarikh_baru", finished: newAt + dur * 60_000 <= now, sortAt: newAt });
  }
  return out;
}

/**
 * The sessions of the range (§5.3), sorted by start and grouped by day. A slide's own end (ends_at)
 * still applies; its display start (starts_at) does not: a kuliah advertised from next week is still
 * on the schedule. At most maxRows rows; the rest are counted in `more` ("+ 3 sesi lagi").
 */
export function buildKuliahSchedule(
  entries: readonly KuliahEntry[],
  now: number,
  prayer: PrayerLookup,
  settings: ModeConfig,
  opts: ScheduleOptions,
  clock24h = false,
): KuliahSchedule {
  const { from, to } = scheduleRange(opts.range, now);
  const rows: ScheduleRow[] = [];
  for (const e of entries) {
    if (e.endsAt) {
      const end = Date.parse(e.endsAt);
      if (Number.isFinite(end) && end <= now) continue;
    }
    if (!recurrenceOf(e.fields) && !opts.includeOneOff) continue;
    rows.push(...sessionRows(e, from, to, now, prayer, settings, clock24h));
  }
  rows.sort((a, b) => a.sortAt - b.sortAt || a.key.localeCompare(b.key));
  const max = Math.min(10, Math.max(5, Math.round(opts.maxRows) || 8));
  const shown = rows.length > max ? rows.slice(0, max - 1) : rows;
  const today = localDateKey(now);
  const days: ScheduleDay[] = [];
  for (const r of shown) {
    let d = days[days.length - 1];
    if (!d || d.date !== r.date) days.push((d = { date: r.date, label: scheduleDayLabel(r.date), today: r.date === today, rows: [] }));
    d.rows.push(r);
  }
  return { from, to, days, more: rows.length - shown.length, total: rows.length };
}

/** jadual_kuliah fields → options (defaults: 7_hari, include one-off, 8 rows). */
export function scheduleOptions(fields: Record<string, unknown>): ScheduleOptions {
  const mr = typeof fields.maxRows === "number" && Number.isFinite(fields.maxRows) ? fields.maxRows : 8;
  return { range: fields.range === "minggu_ini" ? "minggu_ini" : "7_hari", includeOneOff: fields.includeOneOff !== false, maxRows: Math.min(10, Math.max(5, Math.round(mr))) };
}

/** "30 Nov – 6 Dis" */
export function scheduleRangeLabel(from: string, to: string): string {
  const [, fm, fd] = from.split("-").map(Number);
  const [, tm, td] = to.split("-").map(Number);
  return fm === tm ? `${fd} – ${td} ${BULAN[tm - 1]}` : `${fd} ${BULAN[fm - 1]} – ${td} ${BULAN[tm - 1]}`;
}

/** §5.3: the slide is skipped when the range has no session. */
export function kuliahScheduleIsEmpty(fields: Record<string, unknown>, entries: readonly KuliahEntry[], now: number, prayer: PrayerLookup, settings: ModeConfig): boolean {
  return buildKuliahSchedule(entries, now, prayer, settings, scheduleOptions(fields)).total === 0;
}

/** Bundle kuliahSchedule → entries (missing or invalid = []). Never throws. */
export function parseKuliahEntries(v: unknown): KuliahEntry[] {
  if (!Array.isArray(v)) return [];
  const out: KuliahEntry[] = [];
  for (const x of v) {
    if (!x || typeof x !== "object" || Array.isArray(x)) continue;
    const o = x as Record<string, unknown>;
    if (typeof o.id !== "string" || !o.id || !o.fields || typeof o.fields !== "object" || Array.isArray(o.fields)) continue;
    out.push({ id: o.id, fields: o.fields as Record<string, unknown>, startsAt: typeof o.startsAt === "string" ? o.startsAt : null, endsAt: typeof o.endsAt === "string" ? o.endsAt : null });
  }
  return out.slice(0, 30);
}
