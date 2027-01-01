// Kawalan tab (_specs/95-PRD-owner-panel.md §6.5): broadcasts, feature flags, refresh-all and ops
// settings. Pure: no React, no Supabase. Times in the forms are Malaysian local time (UTC+8, no DST).
import { ZONES } from "@/data/zones";

// ---------------------------------------------------------------------------- time

const MYT_MS = 8 * 3_600_000;

/** "2027-01-05T20:30" (Malaysia) → "2027-01-05T20:30:00+08:00"; null when not a real time. */
export function mytToIso(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local.trim());
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+08:00`;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || isoToMyt(iso) !== local.trim()) return null; // rejects 2027-02-30 etc.
  return iso;
}
/** Any ISO time → "YYYY-MM-DDTHH:mm" in Malaysia (for datetime-local inputs). */
export function isoToMyt(iso: string): string {
  return new Date(Date.parse(iso) + MYT_MS).toISOString().slice(0, 16);
}
/** Epoch ms → Malaysian datetime-local value, rounded up to the next 5 minutes. */
export const mytInput = (ms: number) => isoToMyt(new Date(Math.ceil(ms / 300_000) * 300_000).toISOString());

// ---------------------------------------------------------------------------- broadcasts

export type Audience = "admin" | "tv" | "both";
export type BroadcastLevel = "info" | "penting";
export type BroadcastState = "scheduled" | "active" | "ended" | "cancelled";

/** One row of platform_broadcasts(). */
export interface BroadcastRow {
  id: string;
  audience: Audience;
  level: BroadcastLevel;
  title: string;
  body: string;
  starts_at: string;
  ends_at: string;
  org_ids: string[] | null;
  states: string[] | null;
  cancelled_at: string | null;
  created_at: string;
  state: BroadcastState;
}

export interface BroadcastDraft {
  id?: string;
  audience: Audience;
  level: BroadcastLevel;
  title: string;
  body: string;
  /** datetime-local, Malaysia */
  starts: string;
  ends: string;
  target: "all" | "states" | "orgs";
  states: string[];
  orgIds: string[];
}

export const TITLE_MAX = 60;
export const BODY_MAX = 280;
export const MAX_DAYS = 14;

export function newDraft(now: number): BroadcastDraft {
  return { audience: "both", level: "info", title: "", body: "", starts: mytInput(now), ends: mytInput(now + 86_400_000), target: "all", states: [], orgIds: [] };
}

export function draftFromRow(r: BroadcastRow): BroadcastDraft {
  return {
    id: r.id, audience: r.audience, level: r.level, title: r.title, body: r.body, starts: isoToMyt(r.starts_at), ends: isoToMyt(r.ends_at),
    target: r.org_ids?.length ? "orgs" : r.states?.length ? "states" : "all", states: r.states ?? [], orgIds: r.org_ids ?? [],
  };
}

export type DraftField = "title" | "body" | "starts" | "ends" | "target";

/** i18n suffix (platform.kawalan.err.*) per field; empty = can be saved. Same rules as the database. */
export function draftErrors(d: BroadcastDraft, now: number): Partial<Record<DraftField, string>> {
  const e: Partial<Record<DraftField, string>> = {};
  const title = d.title.trim();
  const body = d.body.trim();
  if (!title) e.title = "required";
  else if (title.length > TITLE_MAX) e.title = "titleLong";
  if (!body) e.body = "required";
  else if (body.length > BODY_MAX) e.body = "bodyLong";
  const s = mytToIso(d.starts);
  const en = mytToIso(d.ends);
  if (!s) e.starts = "time";
  if (!en) e.ends = "time";
  if (s && en) {
    const a = Date.parse(s);
    const b = Date.parse(en);
    if (b <= a) e.ends = "endBeforeStart";
    else if (b - a > MAX_DAYS * 86_400_000) e.ends = "tooLong";
    else if (b <= now) e.ends = "endPast";
  }
  if (d.target === "states" && d.states.length === 0) e.target = "pickState";
  if (d.target === "orgs" && d.orgIds.length === 0) e.target = "pickOrg";
  return e;
}

/** p for platform_broadcast_save. Target "all" sends neither list (null = every active masjid). */
export function draftPayload(d: BroadcastDraft): Record<string, unknown> {
  return {
    ...(d.id ? { id: d.id } : {}),
    audience: d.audience,
    level: d.level,
    title: d.title.trim(),
    body: d.body.trim(),
    starts_at: mytToIso(d.starts),
    ends_at: mytToIso(d.ends),
    org_ids: d.target === "orgs" ? d.orgIds : null,
    states: d.target === "states" ? d.states : null,
  };
}

/** Newest first within: active, scheduled, then ended / cancelled. */
export function sortBroadcasts(list: BroadcastRow[]): BroadcastRow[] {
  const rank: Record<BroadcastState, number> = { active: 0, scheduled: 1, ended: 2, cancelled: 2 };
  return [...list].sort((a, b) => rank[a.state] - rank[b.state] || b.starts_at.localeCompare(a.starts_at));
}

/** Every state name, from the zone list (same names as organisations.state). */
export const STATES: string[] = [...new Set(ZONES.map((z) => z.negeri))].sort((a, b) => a.localeCompare(b, "ms"));

// ---------------------------------------------------------------------------- flags

export interface FlagRow {
  key: string;
  description: string | null;
  enabled_all: boolean;
  org_ids: string[];
  updated_at: string;
  orgs: { id: string; name: string }[];
}
export const FLAG_KEY = /^[a-z][a-z0-9_]{1,39}$/;
export const FLAG_DESC_MAX = 200;
export function flagErrors(key: string, description: string): { key?: string; description?: string } {
  const e: { key?: string; description?: string } = {};
  if (!FLAG_KEY.test(key)) e.key = "flagKey";
  if (description.length > FLAG_DESC_MAX) e.description = "descLong";
  return e;
}

// ---------------------------------------------------------------------------- refresh-all

export const CONFIRM_WORD = "SEMUA";
export const confirmed = (typed: string) => typed.trim() === CONFIRM_WORD;

// ---------------------------------------------------------------------------- ops settings

/** platform_ops().settings (ops_settings without id). */
export interface OpsSettings {
  telegram_chat_id: string | null;
  alert_mode: "instant" | "digest";
  offline_after_min: number;
  /** "23:30:00" */
  quiet_from: string;
  quiet_to: string;
  digest_hour: number;
  burst_orgs: number;
  dates: Record<string, string>;
  notes: string | null;
  /** Auto-approval (_specs/95 §12); missing until migration 0019 is applied. */
  auto_approve?: boolean;
  auto_approve_daily_max?: number;
  /** Video slides switch (_specs/98); missing until migration 0020 is applied. */
  video_enabled?: boolean;
}

export interface SettingsForm {
  telegram_chat_id: string;
  alert_mode: "instant" | "digest";
  offline_after_min: string;
  /** "23:30" */
  quiet_from: string;
  quiet_to: string;
  digest_hour: string;
  burst_orgs: string;
  dates: { key: string; date: string }[];
  notes: string;
  auto_approve: boolean;
  auto_approve_daily_max: string;
  video_enabled: boolean;
}

const hhmm = (t: string) => (t ?? "").slice(0, 5);

export function toForm(s: OpsSettings): SettingsForm {
  return {
    telegram_chat_id: s.telegram_chat_id ?? "",
    alert_mode: s.alert_mode,
    offline_after_min: String(s.offline_after_min),
    quiet_from: hhmm(s.quiet_from),
    quiet_to: hhmm(s.quiet_to),
    digest_hour: String(s.digest_hour),
    burst_orgs: String(s.burst_orgs),
    dates: Object.entries(s.dates ?? {}).map(([key, date]) => ({ key, date: String(date) })).sort((a, b) => a.date.localeCompare(b.date)),
    notes: s.notes ?? "",
    auto_approve: s.auto_approve ?? true,
    auto_approve_daily_max: String(s.auto_approve_daily_max ?? 10),
    video_enabled: s.video_enabled ?? false,
  };
}

/** The auto-approval controls need migration 0019 (ops_update_settings rejects unknown keys before it). */
export const hasAutoApprove = (s: OpsSettings) => typeof s.auto_approve === "boolean";
/** The video switch needs migration 0020. */
export const hasVideo = (s: OpsSettings) => typeof s.video_enabled === "boolean";

export type SettingsField = keyof SettingsForm;
const DATE_KEY = /^[a-z][a-z0-9_]{1,39}$/;
const intIn = (v: string, lo: number, hi: number) => /^\d+$/.test(v.trim()) && +v >= lo && +v <= hi;

/** i18n suffixes per field (platform.kawalan.err.*). dates: the first problem row. */
export function settingsErrors(f: SettingsForm): Partial<Record<SettingsField, string>> {
  const e: Partial<Record<SettingsField, string>> = {};
  if (f.telegram_chat_id.trim().length > 40 || (f.telegram_chat_id.trim() && !/^(-?\d+|@\w{5,})$/.test(f.telegram_chat_id.trim()))) e.telegram_chat_id = "chatId";
  if (!intIn(f.offline_after_min, 5, 1440)) e.offline_after_min = "offlineMin";
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(f.quiet_from)) e.quiet_from = "time";
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(f.quiet_to)) e.quiet_to = "time";
  if (!intIn(f.digest_hour, 0, 23)) e.digest_hour = "hour";
  if (!intIn(f.burst_orgs, 2, 50)) e.burst_orgs = "burst";
  if (!intIn(f.auto_approve_daily_max, 1, 100)) e.auto_approve_daily_max = "dailyMax";
  if (f.notes.length > 4000) e.notes = "notesLong";
  const seen = new Set<string>();
  for (const r of f.dates) {
    const k = r.key.trim();
    if (!k && !r.date) continue; // empty row: ignored
    if (!DATE_KEY.test(k)) return { ...e, dates: "dateKey" };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !Number.isFinite(Date.parse(r.date))) return { ...e, dates: "date" };
    if (seen.has(k)) return { ...e, dates: "dateDup" };
    seen.add(k);
  }
  return e;
}

/** The form as ops_update_settings values (empty date rows dropped). */
function formValues(f: SettingsForm): Record<string, unknown> {
  const dates: Record<string, string> = {};
  for (const r of f.dates) if (r.key.trim()) dates[r.key.trim()] = r.date;
  return {
    telegram_chat_id: f.telegram_chat_id.trim(),
    alert_mode: f.alert_mode,
    offline_after_min: +f.offline_after_min,
    quiet_from: f.quiet_from,
    quiet_to: f.quiet_to,
    digest_hour: +f.digest_hour,
    burst_orgs: +f.burst_orgs,
    dates,
    notes: f.notes,
    auto_approve: f.auto_approve,
    auto_approve_daily_max: +f.auto_approve_daily_max,
    video_enabled: f.video_enabled,
  };
}

const sameDates = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

/** Only the keys that changed (ops_update_settings keeps the rest). */
export function changedSettings(orig: OpsSettings, f: SettingsForm): Record<string, unknown> {
  const before = formValues(toForm(orig));
  const after = formValues(f);
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(after)) {
    const same = k === "dates" ? sameDates(before.dates as Record<string, unknown>, after.dates as Record<string, unknown>) : before[k] === after[k];
    if (!same) out[k] = after[k];
  }
  return out;
}
