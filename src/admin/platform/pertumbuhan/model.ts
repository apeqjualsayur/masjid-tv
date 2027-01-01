// Pertumbuhan tab (_specs/95-PRD-owner-panel.md §6.1). Pure: no React, no Supabase.
// Data: platform_overview(days).funnel and platform_growth(weeks) (migration 0017).

/** Funnel period: 30 / 90 / 365 days, or everything (null). */
export const PERIODS = [30, 90, 365, null] as const;
export type Period = (typeof PERIODS)[number];

export interface Funnel {
  days: number | null;
  registered: number;
  approved: number;
  first_tv: number;
  active: number;
  median_days_to_approve: number | null;
  median_days_to_first_tv: number | null;
}

export interface GrowthWeek {
  week: string;
  registered: number;
  approved: number;
  /** usage_daily.orgs_seen (weekly max); null before usage snapshots existed. */
  active: number | null;
}

export interface StateRow {
  state: string;
  active: number;
  pending: number;
}

export type FeatureGroup = "theme" | "layout" | "template" | "feature";

export interface FeatureRow {
  group: FeatureGroup;
  key: string;
  count: number | null;
  orgs: number;
}

export interface Growth {
  generated_at: string;
  weeks: number;
  active_orgs: number;
  weekly: GrowthWeek[];
  by_state: StateRow[];
  features: FeatureRow[];
}

/** Whole percent of n out of d; null when d is 0 (nothing to compare with). */
export function pct(n: number, d: number): number | null {
  if (!d || d <= 0) return null;
  return Math.round((n / d) * 100);
}

export const FUNNEL_STEPS = ["registered", "approved", "first_tv", "active"] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

export interface FunnelRow {
  step: FunnelStep;
  n: number;
  /** % of registered. */
  ofTotal: number | null;
  /** % of the previous step (null for the first step). */
  ofPrev: number | null;
}

export function funnelRows(f: Funnel): FunnelRow[] {
  return FUNNEL_STEPS.map((step, i) => ({
    step,
    n: f[step],
    ofTotal: pct(f[step], f.registered),
    ofPrev: i === 0 ? null : pct(f[step], f[FUNNEL_STEPS[i - 1]]),
  }));
}

// ---------------------------------------------------------------------------- weekly chart

/** A "nice" axis top (1, 2, 5 × 10ⁿ) at least max; 1 when everything is 0. */
export function niceMax(max: number): number {
  if (!(max > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 5, 10]) if (m * p >= max) return m * p;
  return 10 * p;
}

/** The active line as runs of consecutive weeks with a value (no line across missing weeks). */
export function lineRuns(values: (number | null)[]): { i: number; v: number }[][] {
  const runs: { i: number; v: number }[][] = [];
  let cur: { i: number; v: number }[] = [];
  values.forEach((v, i) => {
    if (v === null || v === undefined || !Number.isFinite(v)) {
      if (cur.length) runs.push(cur);
      cur = [];
    } else cur.push({ i, v });
  });
  if (cur.length) runs.push(cur);
  return runs;
}

// ---------------------------------------------------------------------------- negeri

/** States with any active or pending masjid, most active first; bar widths share one scale. */
export function stateBars(rows: StateRow[]): (StateRow & { activePct: number; pendingPct: number })[] {
  const list = rows.filter((r) => r.active + r.pending > 0).sort((a, b) => b.active - a.active || b.pending - a.pending || a.state.localeCompare(b.state));
  const max = Math.max(1, ...list.map((r) => r.active + r.pending));
  return list.map((r) => ({ ...r, activePct: (r.active / max) * 100, pendingPct: (r.pending / max) * 100 }));
}

// ---------------------------------------------------------------------------- ciri

export const FEATURE_GROUPS: FeatureGroup[] = ["theme", "layout", "template", "feature"];
/** Below this share of active masjids a row is "jarang digunakan". */
export const RARE_PCT = 10;

export interface FeatureView extends FeatureRow {
  share: number | null;
  rare: boolean;
}

/** Rows per group, most masjids first, with their share of active masjids and the rarely-used marker. */
export function featureGroups(rows: FeatureRow[], activeOrgs: number): { group: FeatureGroup; rows: FeatureView[] }[] {
  return FEATURE_GROUPS.map((group) => ({
    group,
    rows: rows
      .filter((r) => r.group === group)
      .map((r) => {
        const share = pct(r.orgs, activeOrgs);
        return { ...r, share, rare: share !== null && (r.orgs / activeOrgs) * 100 < RARE_PCT };
      })
      .sort((a, b) => b.orgs - a.orgs || a.key.localeCompare(b.key)),
  })).filter((g) => g.rows.length > 0);
}

/** i18n key for a feature row's label. Themes, layouts and templates reuse the admin's own labels. */
export function featureLabelKey(group: FeatureGroup, key: string): string {
  if (group === "theme") return `theme.${key}`;
  if (group === "layout") return `layout.${key}`;
  if (group === "template") return `template.${key}`;
  return `platform.growth.feature.${key}`;
}

/** The label, or the raw key when there is none (translate() returns the key path when it is missing). */
export function featureLabel(t: (k: string) => string, group: FeatureGroup, key: string): string {
  const k = featureLabelKey(group, key);
  const v = t(k);
  return v === k ? key : v;
}
