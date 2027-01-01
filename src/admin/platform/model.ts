// Owner panel rules (_specs/95-PRD-owner-panel.md §2–§3). Pure: no React, no Supabase.
// Data: platform_ops() (migration 0015), platform_overview() (0017), platform_usage() via usage/model.ts.
import type { UsageModel } from "../usage/model";

export type Level = "ok" | "warn" | "crit";
const RANK: Record<Level, number> = { ok: 0, warn: 1, crit: 2 };
const asLevel = (v: unknown): Level => (v === "crit" || v === "warn" ? v : "ok");

/** The most serious of the levels (ok when none). */
export function worst(...levels: (Level | null | undefined)[]): Level {
  return levels.reduce<Level>((w, l) => (l && RANK[l] > RANK[w] ? l : w), "ok");
}

// ---------------------------------------------------------------------------- data shapes

export interface OpsTask {
  key: string;
  label_ms: string;
  label_en: string;
  interval_days: number;
  last_done_at: string | null;
  due_on: string | null;
  level: Level;
}
export interface OpsReport {
  generated_at: string;
  today: string;
  backups: { db: { last_ok_at: string | null; level: Level }; media: { last_ok_at: string | null; level: Level } };
  prayer_data: { next_year: number; level: Level; events_until: string | null; events_level: Level };
  sentry: { value: { unresolved_24h?: number | null; top?: { title: string; count: number; permalink: string }[] } | null; updated_at: string | null; level: Level };
  screens: {
    tracked: number;
    online: number;
    offline_open: number;
    orgs_all_offline: { org_id: string; org: string; since: string }[];
    offline_list: { screen_id: string; org_id: string; org: string; screen: string; since: string }[];
  };
  tasks: OpsTask[];
  dates: { key: string; date: string; days_left: number; level: Level }[];
}
export interface Overview {
  generated_at: string;
  orgs: Record<string, number> | null;
  screens: { total: number; online: number };
  funnel: { days: number | null; registered: number; approved: number; first_tv: number; active: number; median_days_to_approve: number | null; median_days_to_first_tv: number | null };
  pending: { org_id: string; name: string; zone: string; waiting_days: number }[];
  tickets: { new: number; open: number; accounts: number };
  stale: number;
  broadcasts_active: number;
}

// ---------------------------------------------------------------------------- Kesihatan strip

export type HealthKey = "backup" | "tv" | "errors" | "prayer" | "usage" | "dates";
export interface HealthCard {
  key: HealthKey;
  level: Level;
  /** i18n key of the main line, with its values. */
  line: { key: string; vars: Record<string, string | number> };
  /** i18n key of the second line (or null). */
  sub: { key: string; vars: Record<string, string | number> } | null;
}

/** Hours (rounded down) since an ISO time; null when there is none. */
export const hoursSince = (iso: string | null | undefined, now: number): number | null =>
  iso ? Math.max(0, Math.floor((now - Date.parse(iso)) / 3_600_000)) : null;

/** "5 min", "3 j", "2 h" style age: { unit, n } so the caller translates. */
export function age(iso: string | null | undefined, now: number): { unit: "never" | "min" | "hour" | "day"; n: number } {
  if (!iso) return { unit: "never", n: 0 };
  const min = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (min < 60) return { unit: "min", n: min };
  if (min < 48 * 60) return { unit: "hour", n: Math.floor(min / 60) };
  return { unit: "day", n: Math.floor(min / 1440) };
}

export function healthCards(ops: OpsReport, usage: UsageModel | null, now: number): HealthCard[] {
  const db = age(ops.backups.db.last_ok_at, now);
  const media = age(ops.backups.media.last_ok_at, now);
  const s = ops.screens;
  const allOff = s.orgs_all_offline.length;
  const unresolved = ops.sentry.value?.unresolved_24h;
  const top = ops.sentry.value?.top?.[0]?.title ?? null;
  const date = ops.dates[0] ?? null;
  return [
    {
      key: "backup",
      level: worst(ops.backups.db.level, ops.backups.media.level),
      line: { key: `platform.ring.health.dbAge.${db.unit}`, vars: { n: db.n } },
      sub: { key: `platform.ring.health.mediaAge.${media.unit}`, vars: { n: media.n } },
    },
    {
      key: "tv",
      level: allOff > 0 ? "crit" : s.offline_open > 0 ? "warn" : "ok",
      line: { key: "platform.ring.health.tvLine", vars: { online: s.online, tracked: s.tracked } },
      sub: allOff > 0
        ? { key: "platform.ring.health.tvAllOff", vars: { n: allOff } }
        : { key: "platform.ring.health.tvOff", vars: { n: s.offline_open } },
    },
    {
      key: "errors",
      level: ops.sentry.level,
      line: unresolved == null ? { key: "platform.ring.health.errorsUnknown", vars: {} } : { key: "platform.ring.health.errorsLine", vars: { n: unresolved } },
      sub: top ? { key: "platform.ring.health.errorsTop", vars: { title: top } } : null,
    },
    {
      key: "prayer",
      level: worst(ops.prayer_data.level, ops.prayer_data.events_level),
      line: { key: ops.prayer_data.level === "ok" ? "platform.ring.health.prayerReady" : "platform.ring.health.prayerMissing", vars: { year: ops.prayer_data.next_year } },
      sub: ops.prayer_data.events_until
        ? { key: "platform.ring.health.eventsUntil", vars: { date: ops.prayer_data.events_until } }
        : { key: "platform.ring.health.eventsNone", vars: {} },
    },
    {
      key: "usage",
      level: usage ? usage.worst.level : "ok",
      line: usage ? { key: `platform.ring.health.usage.${usage.worst.level}`, vars: {} } : { key: "platform.ring.health.usageLoading", vars: {} },
      sub: usage ? { key: `usage.metric.${usage.worst.key}`, vars: {} } : null,
    },
    {
      key: "dates",
      level: date ? date.level : "ok",
      line: date ? { key: "platform.ring.health.dateLine", vars: { days: date.days_left } } : { key: "platform.ring.health.dateNone", vars: {} },
      sub: date ? { key: `platform.ring.dateKey.${date.key in DATE_KEYS ? date.key : "other"}`, vars: { key: date.key, date: date.date } } : null,
    },
  ];
}
const DATE_KEYS = { domain_expiry: true, ssl_expiry: true } as const;

// ---------------------------------------------------------------------------- Perlu tindakan

export type ActionKind = "pending" | "tickets" | "accounts" | "allOffline" | "tasks" | "health";
export interface ActionItem {
  kind: ActionKind;
  /** Stable React key. */
  id: string;
  level: Level;
  vars: Record<string, string | number>;
  /** pending: the org; allOffline: the org; health: the card key. */
  ref?: string;
}

export const ACTIONS_MAX = 8;
const TWO_HOURS = 2 * 3_600_000;

/** Ordered per PRD §3.2: approvals (oldest first), tickets, account requests, masjids with every TV
 *  offline > 2 h, overdue tasks (one row), critical health items. Returns all; the view shows 8. */
export function actionItems(ops: OpsReport, ov: Overview, health: HealthCard[], now: number): ActionItem[] {
  const out: ActionItem[] = [];
  for (const p of [...ov.pending].sort((a, b) => b.waiting_days - a.waiting_days)) {
    out.push({ kind: "pending", id: `pending:${p.org_id}`, level: p.waiting_days >= 2 ? "warn" : "ok", vars: { name: p.name, zone: p.zone, days: p.waiting_days }, ref: p.org_id });
  }
  if (ov.tickets.new > 0) out.push({ kind: "tickets", id: "tickets", level: "warn", vars: { n: ov.tickets.new } });
  if (ov.tickets.accounts > 0) out.push({ kind: "accounts", id: "accounts", level: "warn", vars: { n: ov.tickets.accounts } });
  for (const o of ops.screens.orgs_all_offline) {
    if (now - Date.parse(o.since) > TWO_HOURS) {
      out.push({ kind: "allOffline", id: `off:${o.org_id}`, level: "crit", vars: { name: o.org, hours: hoursSince(o.since, now) ?? 0 }, ref: o.org_id });
    }
  }
  const due = ops.tasks.filter((t) => t.level !== "ok");
  if (due.length) out.push({ kind: "tasks", id: "tasks", level: worst(...due.map((t) => t.level)), vars: { n: due.length } });
  // TVs are covered by the per-masjid rows above (PRD: all TVs offline > 2 h), so not repeated here.
  for (const h of health) if (h.level === "crit" && h.key !== "tv") out.push({ kind: "health", id: `health:${h.key}`, level: "crit", vars: { card: h.key }, ref: h.key });
  return out;
}

// ---------------------------------------------------------------------------- Funnel and cost

export interface FunnelStep {
  key: "registered" | "approved" | "first_tv" | "active";
  n: number;
  /** % of the previous step (null for the first step or when the previous step is 0). */
  pct: number | null;
}
export function funnelSteps(f: Overview["funnel"]): FunnelStep[] {
  const keys = ["registered", "approved", "first_tv", "active"] as const;
  return keys.map((key, i) => {
    const n = Number(f[key]) || 0;
    const prev = i === 0 ? 0 : Number(f[keys[i - 1]]) || 0;
    return { key, n, pct: i === 0 || prev === 0 ? null : Math.round((n / prev) * 100) };
  });
}

export interface CostSummary {
  rmMonth: number;
  perMasjid: number | null;
  perTv: number | null;
  /** Masjids at which the first limit is reached (null = none in range). */
  firstAt: number | null;
  firstKey: string | null;
}
export function costSummary(u: UsageModel, screensOnline: number): CostSummary {
  return {
    rmMonth: u.nowRm,
    perMasjid: u.activeNow > 0 ? u.nowRm / u.activeNow : null,
    perTv: screensOnline > 0 ? u.nowRm / screensOnline : null,
    firstAt: u.first?.runsOutAt ?? null,
    firstKey: u.first?.key ?? null,
  };
}

// ---------------------------------------------------------------------------- Tugasan

/** Task pill: "Belum pernah" (never done), "Lewat" (overdue), "Hampir" (due within 7 days), "OK". */
export function taskPill(t: OpsTask, today: string): { tone: Level; key: "never" | "overdue" | "soon" | "ok" } {
  if (!t.last_done_at || !t.due_on) return { tone: "warn", key: "never" };
  if (t.due_on < today) return { tone: asLevel(t.level === "ok" ? "warn" : t.level), key: "overdue" };
  const days = (Date.parse(`${t.due_on}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
  return days <= 7 ? { tone: "warn", key: "soon" } : { tone: "ok", key: "ok" };
}

// ---------------------------------------------------------------------------- Baru didaftar — semak (_specs/95 §12.4)

/** platform_new_unchecked() row (0019): approved automatically in the last 14 days, not checked yet. */
export interface UncheckedOrg {
  org_id: string;
  name: string;
  full_name: string;
  zone: string;
  state: string;
  created_at: string;
  zone_state_ok: boolean;
  duplicates: { org_id: string; name: string; status: string; why: "phone" | "name" }[];
  screens: number;
}

/** Notes under a row, as i18n keys (platform.ring.new.note.*). Empty = nothing suspicious. */
export function uncheckedNotes(o: UncheckedOrg): { key: string; vars?: Record<string, string | number> }[] {
  const out: { key: string; vars?: Record<string, string | number> }[] = [];
  const phone = o.duplicates.filter((d) => d.why === "phone").map((d) => d.name);
  const name = o.duplicates.filter((d) => d.why === "name").map((d) => d.name);
  if (name.length) out.push({ key: "platform.ring.new.note.name", vars: { names: name.join(", ") } });
  if (phone.length) out.push({ key: "platform.ring.new.note.phone", vars: { names: phone.join(", ") } });
  if (!o.zone_state_ok) out.push({ key: "platform.ring.new.note.zone", vars: { zone: o.zone, state: o.state } });
  return out;
}
