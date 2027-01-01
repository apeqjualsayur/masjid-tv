// Masjid tab rules (_specs/95-PRD-owner-panel.md §4, §8.2–§8.3). Pure: no React, no Supabase.
// Data: platform_orgs() (migration 0017), one row per masjid with owner-only extras.
import { findZone } from "@/data/zones";
import type { OrgStatus } from "../../routing";

export interface OwnerOrg {
  id: string;
  kind: "masjid" | "surau";
  full_name: string;
  short_name: string;
  state: string;
  district: string;
  zone: string;
  status: OrgStatus;
  status_reason: string | null;
  contact_phone: string | null;
  has_logo: boolean;
  created_at: string;
  reviewed_at: string | null;
  admins: { email: string; last_sign_in_at: string | null }[];
  last_admin_sign_in: string | null;
  screens_total: number;
  screens_online: number;
  slides_running: number;
  slides_updated_at: string | null;
  themes: string[];
  stale: boolean;
  /** Pending masjids only: other masjids in the same zone with a matching name or phone (PRD §8.2). */
  duplicates: { org_id: string; name: string; status: OrgStatus; why: "name" | "phone" }[] | null;
  note: string | null;
  tags: string[];
}

/** Whole days between an ISO time and now (never negative). */
export const daysSince = (iso: string, now: number) => Math.max(0, Math.floor((now - Date.parse(iso)) / 86_400_000));

/** The zone belongs to another state than the one chosen at registration (zone prefix → negeri). */
export function zoneStateMismatch(zone: string, state: string): string | null {
  const z = findZone(zone);
  if (!z) return null;
  return z.negeri.trim().toLowerCase() === state.trim().toLowerCase() ? null : z.negeri;
}

/** Malaysian phone → wa.me digits ("012-345 6789" → "60123456789"); null when it is not a phone. */
export function waDigits(phone: string | null | undefined): string | null {
  const d = (phone ?? "").replace(/\D/g, "");
  if (d.length < 9 || d.length > 13) return null;
  if (d.startsWith("60")) return d;
  if (d.startsWith("0")) return `6${d}`;
  return null;
}

/** "Hubungi" link: WhatsApp when the masjid has a phone, else an e-mail to its admins. */
export function contactHref(o: Pick<OwnerOrg, "contact_phone" | "admins">, text: string, subject: string): string | null {
  const wa = waDigits(o.contact_phone);
  if (wa) return `https://wa.me/${wa}?text=${encodeURIComponent(text)}`;
  const to = o.admins.map((a) => a.email).filter(Boolean);
  if (to.length === 0) return null;
  return `mailto:${to.map(encodeURIComponent).join(",")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
}

// ---------------------------------------------------------------------------- Jadual

export type SortKey = "name" | "kind" | "state" | "zone" | "status" | "created" | "admins" | "screens" | "slides" | "updated" | "theme";
export interface Sort {
  key: SortKey;
  dir: "asc" | "desc";
}

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const STATUS_ORDER: Record<OrgStatus, number> = { pending: 0, active: 1, suspended: 2, rejected: 3 };

function value(o: OwnerOrg, k: SortKey): string | number {
  switch (k) {
    case "name": return fold(o.full_name);
    case "kind": return o.kind;
    case "state": return fold(`${o.state} ${o.district}`);
    case "zone": return o.zone;
    case "status": return STATUS_ORDER[o.status];
    case "created": return o.created_at;
    case "admins": return o.last_admin_sign_in ?? "";
    case "screens": return o.screens_online * 1000 + o.screens_total;
    case "slides": return o.slides_running;
    case "updated": return o.slides_updated_at ?? "";
    case "theme": return o.themes.join(",");
  }
}

export function sortOrgs(list: OwnerOrg[], s: Sort): OwnerOrg[] {
  const sign = s.dir === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    const x = value(a, s.key);
    const y = value(b, s.key);
    if (x < y) return -sign;
    if (x > y) return sign;
    return fold(a.full_name) < fold(b.full_name) ? -1 : 1;
  });
}

/** Clicking a header: same column flips the direction; a new column starts descending for
 *  dates and numbers (newest / most first) and ascending for text. */
export function nextSort(cur: Sort, key: SortKey): Sort {
  if (cur.key === key) return { key, dir: cur.dir === "asc" ? "desc" : "asc" };
  const numeric: SortKey[] = ["created", "admins", "screens", "slides", "updated"];
  return { key, dir: numeric.includes(key) ? "desc" : "asc" };
}

/** Search over name, short name, zone and admin e-mails (every word must match). */
export function searchOrgs(list: OwnerOrg[], query: string): OwnerOrg[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((o) => {
    const hay = fold([o.full_name, o.short_name, o.zone, o.district, o.state, ...o.admins.map((a) => a.email), ...o.tags].join(" "));
    return words.every((w) => hay.includes(w));
  });
}

// ---------------------------------------------------------------------------- CSV

const cell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  // Quote, and neutralise spreadsheet formulas (=, +, -, @ at the start).
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** CSV of the table (UTF-8 with BOM for Excel). E-mails only when asked (PRD §4). */
export function toCsv(list: OwnerOrg[], withEmails: boolean): string {
  const head = ["id", "nama", "nama_pendek", "jenis", "negeri", "daerah", "zon", "status", "daftar", "admin", "log_masuk_terakhir", "tv_dalam_talian", "tv_jumlah", "slaid_aktif", "slaid_dikemas_kini", "tema", "tag", "lapuk"];
  if (withEmails) head.push("emel_admin");
  const rows = list.map((o) => {
    const r: unknown[] = [o.id, o.full_name, o.short_name, o.kind, o.state, o.district, o.zone, o.status, o.created_at, o.admins.length, o.last_admin_sign_in, o.screens_online, o.screens_total, o.slides_running, o.slides_updated_at, o.themes.join(" "), o.tags.join(" "), o.stale ? "ya" : ""];
    if (withEmails) r.push(o.admins.map((a) => a.email).join(" "));
    return r.map(cell).join(",");
  });
  return `\ufeff${[head.map(cell).join(","), ...rows].join("\r\n")}\r\n`;
}

// ---------------------------------------------------------------------------- view + filters

export type MasjidView = "kad" | "jadual";
export const VIEW_KEY = "mv:platform:masjid-view";

/** The remembered Kad/Jadual choice (storage can be blocked: private mode, TV browsers). */
export function loadView(storage: Pick<Storage, "getItem"> | undefined): MasjidView {
  try {
    return storage?.getItem(VIEW_KEY) === "jadual" ? "jadual" : "kad";
  } catch {
    return "kad";
  }
}
export function saveView(storage: Pick<Storage, "setItem"> | undefined, v: MasjidView): void {
  try {
    storage?.setItem(VIEW_KEY, v);
  } catch {
    /* not remembered; the toggle still works */
  }
}

/** Status chip ("all" = Semua) plus the Lapuk chip (stale active masjids only). */
export function filterOwnerOrgs(list: OwnerOrg[], status: OrgStatus | "all", staleOnly: boolean, query: string): OwnerOrg[] {
  return searchOrgs(list.filter((o) => (status === "all" || o.status === status) && (!staleOnly || o.stale)), query);
}

/** `masjid-view-2027-01-01.csv` (Malaysian date). */
export function csvName(now: number): string {
  const d = new Date(now + 8 * 3_600_000).toISOString().slice(0, 10);
  return `masjid-view-${d}.csv`;
}

// ---------------------------------------------------------------------------- Tukar akaun

const TRANSFER_ERRORS = ["not_allowed", "org_not_found", "user_not_found", "user_has_org", "member_not_found", "org_full"] as const;
export type TransferError = (typeof TRANSFER_ERRORS)[number] | "email" | "other";

/** i18n suffix for a transfer_org error (the database raises the code as the message). */
export function transferError(message: string): TransferError {
  return TRANSFER_ERRORS.find((k) => message.includes(k)) ?? "other";
}
export const looksLikeEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

// ---------------------------------------------------------------------------- notes

export const NOTE_MAX = 2000;
export const TAGS_MAX = 8;

/** "pilot, kampung,  Pilot " → ["pilot", "kampung"] (trimmed, lower case, unique, at most 8 of 30 chars). */
export function parseTags(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(",")) {
    const t = raw.trim().toLowerCase().slice(0, 30);
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, TAGS_MAX);
}

// ---------------------------------------------------------------------------- Padam masjid (§8.6)

/** The typed confirmation matches the short name (case and outer spaces ignored, like the database). */
export const confirmMatches = (typed: string, shortName: string) => typed.trim().length > 0 && typed.trim().toLowerCase() === shortName.trim().toLowerCase();

const DELETE_ERRORS = ["confirm_mismatch", "org_not_found", "not_allowed", "not_signed_in", "storage_failed", "finish_failed", "prepare_failed"];
/** platform-delete-org error code → i18n key. */
export const deleteErrorKey = (code: string | undefined) => `platform.masjid.del.err.${code && DELETE_ERRORS.includes(code) ? code : "generic"}`;
