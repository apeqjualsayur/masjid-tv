// Penggunaan additions (_specs/95-PRD-owner-panel.md §6.2): Kos per masjid and Sumbangan. Pure.
import type { UsageModel } from "./model";

/** RM per unit; null when there is nothing to divide by. */
export const per = (rm: number, n: number): number | null => (n > 0 && Number.isFinite(rm) ? rm / n : null);

export interface CostPerMasjid {
  rmMonth: number;
  perMasjid: number | null;
  perTv: number | null;
  /** The next scale-table row (more masjids), when there is one. */
  next: { n: number; rm: number; perMasjid: number | null; perTv: number | null } | null;
}

/** RM now ÷ active masjids and ÷ online TVs, and the same at the next scale row (no new SQL). */
export function costPerMasjid(u: Pick<UsageModel, "nowRm" | "orgsActive" | "scale">, tvsOnline: number): CostPerMasjid {
  const row = u.scale.find((r) => !r.now && r.n > u.orgsActive);
  return {
    rmMonth: u.nowRm,
    perMasjid: per(u.nowRm, u.orgsActive),
    perTv: per(u.nowRm, tvsOnline),
    next: row ? { n: row.n, rm: row.rm, perMasjid: per(row.rm, row.n), perTv: per(row.rm, row.tvs) } : null,
  };
}

/** "menampung N bulan kos": whole months the total covers at today's monthly cost; null when the cost is 0. */
export function monthsCovered(totalRm: number, rmPerMonth: number): number | null {
  if (!(rmPerMonth > 0) || !Number.isFinite(totalRm)) return null;
  return Math.floor(Math.max(0, totalRm) / rmPerMonth);
}

export const METHODS = ["pindahan", "duitnow", "tunai", "lain"] as const;
export type Method = (typeof METHODS)[number];
export const FROM_MAX = 120;
export const NOTE_MAX = 300;

export interface Contribution {
  id: number;
  received_on: string;
  amount_rm: number | string;
  from_name: string | null;
  org_id: string | null;
  org: string | null;
  method: Method | null;
  note: string | null;
}

export interface Contributions {
  items: Contribution[];
  total_year: number | string;
  total_12m: number | string;
  total_all: number | string;
}

export interface ContributionForm {
  id: number | null;
  received_on: string;
  amount: string;
  from_name: string;
  org_id: string;
  method: Method | "";
  note: string;
}

export const emptyContribution = (today: string): ContributionForm => ({ id: null, received_on: today, amount: "", from_name: "", org_id: "", method: "", note: "" });

export const toContributionForm = (c: Contribution): ContributionForm => ({
  id: c.id,
  received_on: c.received_on,
  amount: String(Number(c.amount_rm)),
  from_name: c.from_name ?? "",
  org_id: c.org_id ?? "",
  method: c.method ?? "",
  note: c.note ?? "",
});

/** "12,50" or "RM 12.50" → 12.5; null when it is not a positive amount with at most 2 decimals. */
export function parseAmount(s: string): number | null {
  const v = s.trim().replace(/^RM\s*/i, "").replace(/,/g, ".");
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(v)) return null;
  const n = Number(v);
  return n > 0 ? n : null;
}

/** i18n keys per field; empty when it may be saved. */
export function contributionErrors(f: ContributionForm, today: string): Partial<Record<keyof ContributionForm, string>> {
  const e: Partial<Record<keyof ContributionForm, string>> = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.received_on)) e.received_on = "usage.contrib.err.date";
  else if (f.received_on > today) e.received_on = "usage.contrib.err.future";
  if (parseAmount(f.amount) === null) e.amount = "usage.contrib.err.amount";
  if ([...f.from_name.trim()].length > FROM_MAX) e.from_name = "usage.contrib.err.long";
  if ([...f.note.trim()].length > NOTE_MAX) e.note = "usage.contrib.err.long";
  return e;
}

/** platform_contribution_save's p. */
export function contributionPayload(f: ContributionForm): Record<string, string | number | null> {
  return {
    ...(f.id ? { id: f.id } : {}),
    received_on: f.received_on,
    amount_rm: parseAmount(f.amount),
    from_name: f.from_name.trim() || null,
    org_id: f.org_id || null,
    method: f.method || null,
    note: f.note.trim() || null,
  };
}

/** Whoever gave it: the masjid, else the free text, else null. */
export const contributor = (c: Contribution): string | null => c.org ?? c.from_name ?? null;
