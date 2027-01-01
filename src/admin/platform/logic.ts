// Platform page rules (PRD Phase 2 §4.3, designs/admin/Admin). Pure: no React, no Supabase.
import type { OrgStatus } from "../routing";

/** One row of public.platform_org_list() (migration 0003). */
export interface PlatformOrg {
  id: string;
  kind: "masjid" | "surau";
  full_name: string;
  short_name: string;
  state: string;
  district: string;
  zone: string;
  address: string | null;
  contact_phone: string | null;
  logo_path: string | null;
  accent_color: string;
  status: OrgStatus;
  status_reason: string | null;
  created_at: string;
  reviewed_at: string | null;
  registrant_email: string | null;
  screens_total: number;
  screens_online: number;
  storage_bytes: number;
}

/** Status filter of the Masjid tab (PRD §4: Menunggu · Aktif · Digantung · Ditolak · Semua). */
export type PlatformTab = "pending" | "active" | "suspended" | "rejected" | "all";
export const TABS: PlatformTab[] = ["pending", "active", "suspended", "rejected", "all"];

/**
 * Top-level tabs of /admin/platform (owner panel, _specs/95-PRD-owner-panel.md §2). Ringkasan is the
 * default; Masjid holds the three org lists. Skrin, Pertumbuhan, Sokongan, Kawalan and Log are added
 * by later steps (P3–P8); Maklum balas and Takwim stay until they move into Sokongan / Kawalan.
 */
export type TopTab = "ringkasan" | "masjid" | "skrin" | "pertumbuhan" | "sokongan" | "kawalan" | "log" | "usage" | "feedback" | "takwim";
export const TOP_TABS: TopTab[] = ["ringkasan", "masjid", "skrin", "pertumbuhan", "sokongan", "kawalan", "log", "usage", "feedback", "takwim"];

export interface TabState {
  tab: TopTab;
  /** The Masjid tab's status filter (kept while another tab is open). */
  filter: PlatformTab;
}

/** ?tab= value per tab. The Masjid tab writes its filter (pending | active | suspended), as before. */
export function tabQuery(s: TabState): string {
  if (s.tab === "masjid") return s.filter;
  return { ringkasan: "ringkasan", skrin: "skrin", pertumbuhan: "pertumbuhan", sokongan: "sokongan", kawalan: "kawalan", log: "log", usage: "penggunaan", feedback: "maklum-balas", takwim: "takwim" }[s.tab];
}

/**
 * The tab named by ?tab= (BM or English names accepted). Old links keep working: pending / menunggu,
 * active / aktif and suspended / digantung open Masjid with that filter. Missing or unknown → Ringkasan.
 */
export function tabFromQuery(value: string | null | undefined): TabState {
  const v = (value ?? "").trim().toLowerCase();
  const masjid = (filter: PlatformTab): TabState => ({ tab: "masjid", filter });
  if (v === "skrin" || v === "screens") return { tab: "skrin", filter: "pending" };
  if (v === "pertumbuhan" || v === "growth") return { tab: "pertumbuhan", filter: "pending" };
  if (v === "sokongan" || v === "support" || v === "tiket") return { tab: "sokongan", filter: "pending" };
  if (v === "log" || v === "audit") return { tab: "log", filter: "pending" };
  if (v === "kawalan" || v === "controls") return { tab: "kawalan", filter: "pending" };
  if (v === "penggunaan" || v === "usage") return { tab: "usage", filter: "pending" };
  if (v === "maklum-balas" || v === "feedback") return { tab: "feedback", filter: "pending" };
  if (v === "takwim" || v === "calendar") return { tab: "takwim", filter: "pending" };
  if (v === "masjid" || v === "pending" || v === "menunggu") return masjid("pending");
  if (v === "active" || v === "aktif") return masjid("active");
  if (v === "suspended" || v === "digantung") return masjid("suspended");
  if (v === "rejected" || v === "ditolak") return masjid("rejected");
  if (v === "all" || v === "semua") return masjid("all");
  return { tab: "ringkasan", filter: "pending" };
}

/** The status filter an org belongs to (besides Semua). */
export function tabOf(status: OrgStatus): Exclude<PlatformTab, "all"> {
  return status;
}
const inTab = (status: OrgStatus, tab: PlatformTab) => tab === "all" || tabOf(status) === tab;

export type ReviewAction = "approve" | "reject" | "suspend" | "reactivate";

/** Buttons per status, in display order (secondary first, primary last). */
export function actionsFor(status: OrgStatus): ReviewAction[] {
  if (status === "pending") return ["reject", "approve"];
  if (status === "active") return ["suspend"];
  return ["reactivate"];
}

export const needsReason = (a: ReviewAction) => a === "reject" || a === "suspend";
export const REASON_MAX = 500;

/** i18n key of the problem with a reason, or null when it can be sent. */
export function reasonError(action: ReviewAction, reason: string): string | null {
  if (!needsReason(action)) return null;
  const r = reason.trim();
  if (!r) return "platform.reasonRequired";
  if (r.length > REASON_MAX) return "platform.reasonTooLong";
  return null;
}

export interface PlatformTotals {
  active: number;
  pending: number;
  screensOnline: number;
  screensTotal: number;
  storageBytes: number;
}

/** Header numbers. Screens count for active masjids only (others' TVs cannot sync). */
export function totals(orgs: PlatformOrg[]): PlatformTotals {
  const t: PlatformTotals = { active: 0, pending: 0, screensOnline: 0, screensTotal: 0, storageBytes: 0 };
  for (const o of orgs) {
    if (o.status === "active") {
      t.active++;
      t.screensOnline += o.screens_online;
      t.screensTotal += o.screens_total;
    }
    if (o.status === "pending") t.pending++;
    t.storageBytes += Number(o.storage_bytes) || 0;
  }
  return t;
}

export function countByTab(orgs: PlatformOrg[]): Record<PlatformTab, number> {
  const c: Record<PlatformTab, number> = { pending: 0, active: 0, suspended: 0, rejected: 0, all: 0 };
  for (const o of orgs) {
    c[tabOf(o.status)]++;
    c.all++;
  }
  return c;
}

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Orgs of one tab matching a search over name, area, zone, e-mail and phone. Pending: oldest first. */
export function filterOrgs(orgs: PlatformOrg[], tab: PlatformTab, query: string): PlatformOrg[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const list = orgs.filter((o) => {
    if (!inTab(o.status, tab)) return false;
    if (words.length === 0) return true;
    const hay = fold([o.full_name, o.short_name, o.district, o.state, o.zone, o.registrant_email ?? "", o.contact_phone ?? ""].join(" "));
    return words.every((w) => hay.includes(w));
  });
  return tab === "pending" ? [...list].sort((a, b) => a.created_at.localeCompare(b.created_at)) : list;
}

/** "0 B", "850 KB", "12.4 MB", "1.2 GB" (1000-based, as Supabase reports usage). */
export function formatBytes(bytes: number, locale = "ms-MY"): string {
  const n = Math.max(0, Number(bytes) || 0);
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  const digits = i === 0 || v >= 100 ? 0 : 1;
  return `${v.toLocaleString(locale, { maximumFractionDigits: digits, minimumFractionDigits: 0 })} ${units[i]}`;
}