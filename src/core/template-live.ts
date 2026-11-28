// `live` data for templates (_specs/01-theme-contract.md rule 21): computed here from the slide fields
// and the clock, rendered as given by the themes. Pure; BM text.
import { activityCountdown, activityNotice, formatClockBm, isDateKey, parseClockBm, slideActivityCountdown, type ActivityCountdown } from "./activity";
import { ajkLive, type AjkLive } from "./ajk";
import { formatTime } from "./format";
import { buildKuliahSchedule, scheduleOptions, scheduleRangeLabel, type KuliahEntry, type ScheduleDay } from "./kuliah-schedule";
import { islamicEventsView, type IslamicEvent, type IslamicEventView, type IslamicView } from "./islamic-events";
import type { ModeConfig } from "./modes";
import {
  activeNotice,
  approxClockLabel,
  nextSession,
  recurrenceLabel,
  recurrenceOf,
  recurrencePattern,
  sessionMinutes,
  sessionTimeLabel,
  type PrayerLookup,
  type Recurrence,
} from "./recurrence";
import { HARI_ISNIN_FIRST, dayRoster, rosterDayOf, rosterIsEmpty, weekRoster, type Roster } from "./roster";
import { localDateKey, localParts, pad2, parseLocalDateTime, weekdayOfDateKey } from "./time";

/** Contract §1 `TemplateLive`. */
export interface TemplateLive {
  /** "Lagi 3 hari" (strong "3"), "Bermula dalam 42:15" (strong "42:15") … */
  countdown?: { state: "days" | "tomorrow" | "today" | "minutes" | "ongoing"; text: string; strong?: string };
  /**
   * originalText is drawn struck through ("" = none); newText null = `tba` or "Tarikh baru akan
   * dimaklumkan" (tangguh) / nothing (batal). Recurring kuliah (80-PRD §4.5): `lead` = a plain line
   * ("Sesi Isnin, 30 Nov dibatalkan"), `next` = "Sesi seterusnya: Isnin, 7 Dis", `tba` = "Sehingga
   * diberitahu kelak" (series tangguh).
   */
  notice?: { kind: "tangguh" | "batal"; originalText: string; newText: string | null; reason: string | null; lead?: string; next?: string; tba?: string };
  /** Recurring kuliah (80-PRD §4.4, contract rule 26). */
  recurrence?: RecurrenceLive;
  /** senarai_ajk (80-PRD §3.3, contract rule 27). */
  ajk?: AjkLive;
  /** jadual_kuliah (80-PRD §5.3, contract rule 28). */
  kuliahSchedule?: KuliahScheduleLive;
  /** hari_kebesaran (PRD enhancements §5.4, contract rule 24). */
  islamicEvents?: IslamicLive;
  /** jadual_petugas (PRD enhancements §6.4, contract rule 25). */
  roster?: RosterLive;
}

export interface RecurrenceLive {
  /** "Setiap Isnin & Khamis", "Sabtu pertama setiap bulan" */
  pattern: string;
  /** Primary time text: "Selepas Maghrib", "Selepas Solat Jumaat" (the next session is a Friday), "8:45 malam" */
  time: string;
  /** Secondary, approximate: "≈ 7:42 malam" (after-prayer next session with known prayer data) */
  approx?: string;
  /** "Sesi seterusnya: Isnin, 30 Nov". Absent when the countdown shows that session (today / tomorrow), under a notice, or with no session left. */
  next?: string;
}

export interface KuliahScheduleLive {
  /** "Jadual Kuliah Mingguan" (the slide's own title) */
  title: string;
  /** "30 Nov – 6 Dis" */
  range: string;
  days: ScheduleDay[];
  /** "+ 3 sesi lagi" when > 0 */
  more: number;
}

export interface RosterLive {
  view: "minggu" | "hari_ini";
  /** "Jadual Imam & Bilal" (the slide's own title) */
  title: string;
  /** hari_ini: "Hari ini · Jumaat" */
  subtitle?: string;
  /** minggu: Isnin … Ahad (all-day names); hari_ini: Subuh … Isyak (Zohor → "Jumaat" on Friday). "—" when empty. */
  rows: { label: string; imam: string; bilal: string; today?: boolean; perWaktu?: boolean }[];
  /** hari_ini: "Esok: Imam … · Bilal …" */
  tomorrow?: string;
}

export interface IslamicLive {
  mode: "greeting" | "malamIni" | "ramadan" | "countdown";
  /** Event name; the greeting; "Malam ini"; "Ramadan · Hari ke-12" */
  title: string;
  /** The big figure: "42", "Esok", "12" (Ramadan day) */
  big?: string;
  /** Next to the big figure: "hari lagi", "Ramadan" */
  bigCaption?: string;
  /** A second line: "Aidilfitri dalam 18 hari"; the event under "Malam ini" */
  sub?: string;
  /** "1 Ramadan 1448H" */
  hijri?: string;
  /** "Isnin, 8 Feb 2027" */
  gregorian?: string;
  /** Date not yet confirmed: show a small "jangkaan" label */
  jangkaan: boolean;
  /** Up to 2 next events: "Nuzul Al-Quran" · "59 hari" */
  more: { label: string; days: string; jangkaan: boolean }[];
}

/** Bundle data some templates need (§7.3) and today's Maghrib (the "Malam ini" state). */
export interface TemplateContext {
  islamicEvents?: readonly IslamicEvent[];
  roster?: Roster;
  /** Epoch ms of today's Maghrib from the prayer engine; null when unknown. */
  maghribTodayMs?: number | null;
  /** Prayer times by date (recurring kuliah "selepas {waktu}", 80-PRD §4.2); missing = unknown. */
  prayerForDate?: PrayerLookup;
  /** The screen's azan / iqamah / solat durations (D11); missing = after-prayer start unknown. */
  modeSettings?: ModeConfig;
  /** Every published kuliah of the masjid (bundle kuliahSchedule, 80-PRD §5.2); missing = none. */
  kuliahSchedule?: readonly KuliahEntry[];
}

const HARI = ["Ahad", "Isnin", "Selasa", "Rabu", "Khamis", "Jumaat", "Sabtu"];
const BULAN_PENDEK = ["Jan", "Feb", "Mac", "Apr", "Mei", "Jun", "Jul", "Ogo", "Sep", "Okt", "Nov", "Dis"];

/** "2026-11-28" → "Sabtu, 28 Nov" (with `year`: "Sabtu, 28 Nov 2026") */
export function formatDateShortBm(dateKey: string, year = false): string {
  if (!isDateKey(dateKey)) return "";
  const [y, m, d] = dateKey.split("-").map(Number);
  return `${HARI[weekdayOfDateKey(dateKey)]}, ${d} ${BULAN_PENDEK[m - 1]}${year ? ` ${y}` : ""}`;
}

/** islamicEventsView → the text the hari_kebesaran template shows (§5.4); undefined when empty (skipped). */
export function islamicLive(v: IslamicView): IslamicLive | undefined {
  const more = v.more.map((m) => ({ label: m.event.label, days: m.days === 1 ? "Esok" : `${m.days} hari`, jangkaan: m.event.jangkaan }));
  const dates = (e: IslamicEventView) => ({ hijri: e.hijri, gregorian: formatDateShortBm(e.date, true), jangkaan: e.jangkaan });
  switch (v.kind) {
    case "countdown":
      return v.days === 1
        ? { mode: "countdown", title: v.event.label, big: "Esok", ...dates(v.event), more }
        : { mode: "countdown", title: v.event.label, big: String(v.days), bigCaption: "hari lagi", ...dates(v.event), more };
    case "malamIni":
      return { mode: "malamIni", title: "Malam ini", sub: v.event.label, ...dates(v.event), more };
    case "greeting":
      return { mode: "greeting", title: v.text, sub: v.text.includes(v.event.label) ? undefined : v.event.label, ...dates(v.event), more };
    case "ramadan": {
      const fitri = v.aidilfitriInDays === null ? undefined : v.aidilfitriInDays === 1 ? "Aidilfitri esok" : `Aidilfitri dalam ${v.aidilfitriInDays} hari`;
      const year = /(\d+)H$/.exec(v.event.hijri)?.[1];
      return {
        mode: "ramadan",
        title: `Ramadan · Hari ke-${v.day}`,
        big: String(v.day),
        bigCaption: "Ramadan",
        sub: fitri,
        hijri: year ? `${v.day} Ramadan ${year}H` : undefined,
        jangkaan: v.event.jangkaan,
        more,
      };
    }
    default:
      return undefined;
  }
}

/** A clock text as entered ("8:45 malam") in the masjid's 12h/24h setting; other text unchanged. */
export function clockText(text: string, clock24h: boolean): string {
  const hhmm = parseClockBm(text);
  return hhmm && clock24h ? hhmm : text;
}

/** Countdown state → the line a theme shows (contract rule 23). */
export function countdownLive(c: ActivityCountdown): TemplateLive["countdown"] {
  switch (c.kind) {
    case "days":
      return { state: "days", text: `Lagi ${c.days} hari`, strong: String(c.days) };
    case "tomorrow":
      return { state: "tomorrow", text: c.time ? `Esok · ${c.time}` : "Esok", strong: "Esok" };
    case "today":
      return { state: "today", text: c.time ? `Hari ini · ${c.time}` : "Hari ini", strong: "Hari ini" };
    case "minutes":
      return { state: "minutes", text: `Bermula dalam ${c.text}`, strong: c.text };
    case "ongoing":
      return { state: "ongoing", text: "Sedang berlangsung", strong: "Sedang berlangsung" };
    default:
      return undefined;
  }
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const joinDot = (...xs: string[]) => xs.filter(Boolean).join(" · ");

/** The original date/time as the AJK wrote it on the slide ("Sabtu, 28 November 2026 · 8:45 malam"). */
function originalText(fields: Record<string, unknown>, clock24h: boolean): string {
  return joinDot(str(fields.date), clockText(str(fields.time), clock24h));
}

/** A notice's newAt ("2026-12-05T20:45") → "Sabtu, 5 Dis · 8:45 malam" (24h: "· 20:45"). */
function newAtText(newAt: string, clock24h: boolean): string | null {
  const ms = parseLocalDateTime(newAt);
  if (ms === null) return null;
  const p = localParts(ms);
  const key = `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
  const time = clock24h ? formatTime(ms, true) : formatClockBm(`${pad2(p.hour)}:${pad2(p.minute)}`);
  return joinDot(formatDateShortBm(key), time);
}

/** kuliah / program / mesyuarat: countdown line and, when set, the notice (§3.4, §4.2). */
export function activityLive(fields: Record<string, unknown>, now: number, clock24h = false): TemplateLive {
  const out: TemplateLive = {};
  const cd = countdownLive(slideActivityCountdown(fields, now, clock24h));
  if (cd) out.countdown = cd;
  const n = activityNotice(fields);
  if (n) {
    out.notice = {
      kind: n.kind,
      originalText: originalText(fields, clock24h),
      newText: n.kind === "tangguh" && n.newAt ? newAtText(n.newAt, clock24h) : null,
      reason: n.reason,
    };
  }
  return out;
}

const NO_PRAYER: PrayerLookup = () => null;
/** Placeholder durations; only used together with NO_PRAYER, so no after-prayer time is ever computed. */
const NO_DURATIONS: ModeConfig = { durations: { preAzanMin: 0, azanMin: 0, solatMin: 0, khutbahMin: 0, jumaatSolatMin: 0, showFridayInfo: false }, iqamahMin: { subuh: 0, zohor: 0, asar: 0, maghrib: 0, isyak: 0 } };
const capFirst = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * Recurring kuliah (80-PRD §4.4–§4.5): the recurrence lines, the countdown to the next session (full for a
 * known start, D14; day-level when the start is unknown) and the scoped notice. "Selepas Maghrib" stays the
 * primary text in the day-level states; the computed clock is the secondary "≈ 7:42 malam".
 */
export function recurringLive(fields: Record<string, unknown>, rec: Recurrence, now: number, clock24h: boolean, ctx: TemplateContext): TemplateLive {
  // Without the screen's durations the after-prayer start would be wrong: treat it as unknown.
  const prayer = ctx.modeSettings && ctx.prayerForDate ? ctx.prayerForDate : NO_PRAYER;
  const settings = ctx.modeSettings ?? NO_DURATIONS;
  const n = activeNotice(fields, now);
  const s = nextSession(fields, now, prayer, settings);
  const timeOn = (date?: string) => sessionTimeLabel(rec, "ms", clock24h, date);
  const afterPrayer = rec.time.kind === "after_prayer";
  const out: TemplateLive = {};

  // Countdown to the session the slide is about (a moved session counts to its new time).
  if (s && fields.showCountdown !== false) {
    const moved = s.status === "moved";
    let c = activityCountdown({ dateIso: s.date, atMs: s.startAt, label: moved ? "" : capFirst(timeOn(s.date)) }, sessionMinutes(fields), now, null, clock24h);
    if ((c.kind === "today" || c.kind === "tomorrow") && afterPrayer && !moved) c = { ...c, time: capFirst(timeOn(s.date)) };
    const cd = countdownLive(c);
    if (cd) out.countdown = cd;
  }

  const scheduledNext = s && s.status === "scheduled" ? s : null;
  const rl: RecurrenceLive = { pattern: recurrencePattern(rec), time: capFirst(timeOn(scheduledNext?.date)) };
  if (afterPrayer && scheduledNext?.startAt != null) rl.approx = approxClockLabel(scheduledNext.startAt, "ms", clock24h);
  const nextText = s ? `Sesi seterusnya: ${formatDateShortBm(s.date)}` : undefined;
  const countdownShowsIt = out.countdown && out.countdown.state !== "days";
  if (!n && nextText && !countdownShowsIt) rl.next = nextText;
  out.recurrence = rl;

  if (n) {
    const reason = n.reason;
    if (n.scope === "series") {
      out.notice =
        n.kind === "batal"
          ? { kind: "batal", originalText: recurrenceLabel(rec, "ms", clock24h), newText: null, reason }
          : { kind: "tangguh", originalText: recurrenceLabel(rec, "ms", clock24h), newText: null, reason, tba: "Sehingga diberitahu kelak" };
    } else {
      const occ = n.occurrenceDate!;
      if (n.kind === "batal") {
        out.notice = { kind: "batal", originalText: "", newText: null, reason, lead: `Sesi ${formatDateShortBm(occ)} dibatalkan`, next: nextText };
      } else {
        const newText = n.newAt ? newAtText(n.newAt, clock24h) : null;
        out.notice = {
          kind: "tangguh",
          originalText: joinDot(formatDateShortBm(occ), capFirst(timeOn(occ))),
          newText,
          reason,
          // the moved session is the new date itself; otherwise say which session comes next
          next: s && s.status !== "moved" ? nextText : undefined,
        };
      }
    }
  }
  return out;
}

/**
 * penangguhan (§3.5): always a notice, from its own fields. The new date may have a prayer-relative
 * time ("Selepas Maghrib"), shown as written. No countdown on this template.
 */
export function penangguhanLive(fields: Record<string, unknown>, clock24h = false): TemplateLive {
  const kind = fields.kind === "batal" ? "batal" : "tangguh";
  let newText: string | null = null;
  if (kind === "tangguh" && isDateKey(fields.newDateIso)) {
    newText = joinDot(formatDateShortBm(fields.newDateIso), clockText(str(fields.newTime), clock24h));
  }
  return { notice: { kind, originalText: originalText(fields, clock24h), newText, reason: str(fields.reason) || null } };
}

export const KULIAH_SCHEDULE_TITLE_DEFAULT = "Jadual Kuliah Mingguan";

/** jadual_kuliah (§5.3) at `now`; undefined when the range has no session (the slide is skipped). */
export function kuliahScheduleLive(fields: Record<string, unknown>, now: number, clock24h: boolean, ctx: TemplateContext): KuliahScheduleLive | undefined {
  const prayer = ctx.modeSettings && ctx.prayerForDate ? ctx.prayerForDate : NO_PRAYER;
  const settings = ctx.modeSettings ?? NO_DURATIONS;
  const s = buildKuliahSchedule(ctx.kuliahSchedule ?? [], now, prayer, settings, scheduleOptions(fields), clock24h);
  if (s.total === 0) return undefined;
  const title = typeof fields.title === "string" && fields.title.trim() ? fields.title.trim() : KULIAH_SCHEDULE_TITLE_DEFAULT;
  return { title, range: scheduleRangeLabel(s.from, s.to), days: s.days, more: s.more };
}

export const ROSTER_TITLE_DEFAULT = "Jadual Imam & Bilal";
const dash = (p: { display: string } | null) => p?.display ?? "—";

/**
 * jadual_petugas (§6.3–6.4) at `now`: the week with today marked, or today's 5 waktu + tomorrow.
 * undefined when the roster has no usable slot (the slide is skipped).
 */
export function rosterLive(fields: Record<string, unknown>, roster: Roster | undefined, now: number): RosterLive | undefined {
  if (!roster || rosterIsEmpty(roster)) return undefined;
  const title = typeof fields.title === "string" && fields.title.trim() ? fields.title.trim() : ROSTER_TITLE_DEFAULT;
  const today = localDateKey(now);
  if (fields.view === "hari_ini") {
    const d = dayRoster(roster, today);
    return {
      view: "hari_ini",
      title,
      subtitle: `Hari ini · ${HARI_ISNIN_FIRST[rosterDayOf(today) - 1]}`,
      rows: d.rows.map((r) => ({ label: r.label, imam: dash(r.imam), bilal: dash(r.bilal) })),
      tomorrow: `Esok: Imam ${dash(d.tomorrow.imam)} · Bilal ${dash(d.tomorrow.bilal)}`,
    };
  }
  return {
    view: "minggu",
    title,
    rows: weekRoster(roster, today).map((r) => ({ label: r.label, imam: dash(r.imam), bilal: dash(r.bilal), today: r.isToday, perWaktu: r.hasWaktuExceptions })),
  };
}

/** `live` for a template slide at `now`, or undefined when the template has none. */
export function templateLive(templateKey: string, fields: Record<string, unknown>, now: number, clock24h = false, ctx: TemplateContext = {}): TemplateLive | undefined {
  if (templateKey === "kuliah") {
    const rec = recurrenceOf(fields);
    if (rec) return recurringLive(fields, rec, now, clock24h, ctx);
  }
  if (templateKey === "kuliah" || templateKey === "program" || templateKey === "mesyuarat") return activityLive(fields, now, clock24h);
  if (templateKey === "penangguhan") return penangguhanLive(fields, clock24h);
  if (templateKey === "senarai_ajk") return { ajk: ajkLive(fields) };
  if (templateKey === "jadual_kuliah") {
    const k = kuliahScheduleLive(fields, now, clock24h, ctx);
    return k ? { kuliahSchedule: k } : undefined;
  }
  if (templateKey === "hari_kebesaran") {
    const ev = islamicLive(islamicEventsView(ctx.islamicEvents ?? [], fields, now, ctx.maghribTodayMs ?? null));
    return ev ? { islamicEvents: ev } : undefined;
  }
  if (templateKey === "jadual_petugas") {
    const r = rosterLive(fields, ctx.roster, now);
    return r ? { roster: r } : undefined;
  }
  return undefined;
}
