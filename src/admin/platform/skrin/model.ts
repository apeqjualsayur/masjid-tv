// Skrin tab: the TV fleet board (_specs/95-PRD-owner-panel.md §5). Pure: no React, no Supabase.
// Data: platform_screens() (migration 0017), one row per screen of every masjid.
import { compareVersions, type LatestApk } from "@/config/app-shell";
import type { OrgStatus } from "../../routing";

export type ScreenStatus = "online" | "quiet" | "offline" | "never";

export interface FleetScreen {
  id: string;
  org_id: string;
  org: string;
  state: string;
  org_status: OrgStatus;
  name: string;
  theme: string;
  layout: string;
  app_version: string | null;
  web_version: string | null;
  apk_version: string | null;
  last_seen_at: string | null;
  revoked_at: string | null;
  created_at: string;
  status: ScreenStatus;
  offline_since: string | null;
  outages_7d: number;
  last_cmd: { id: number; kind: "reload" | "resync"; at: string; received: boolean } | null;
}

export type FleetFilter = "all" | "offline" | "quiet" | "oldApp" | "browser";
export const FLEET_FILTERS: FleetFilter[] = ["all", "offline", "quiet", "oldApp", "browser"];

/** Runs the TV app and a newer one is published. */
export const oldApp = (s: FleetScreen, latest: LatestApk | null) => !!s.apk_version && !!latest && compareVersions(s.apk_version, latest.versionName) < 0;
/** Seen at least once in a browser (no "+apk" in app_version). */
export const inBrowser = (s: FleetScreen) => !s.apk_version && s.last_seen_at !== null;

export function matchesFilter(s: FleetScreen, f: FleetFilter, latest: LatestApk | null): boolean {
  switch (f) {
    case "all": return true;
    case "offline": return s.status === "offline";
    case "quiet": return s.status === "quiet";
    case "oldApp": return oldApp(s, latest);
    case "browser": return inBrowser(s);
  }
}

const fold = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export interface FleetQuery {
  filter: FleetFilter;
  /** "" = every state */
  state: string;
  search: string;
  showRevoked: boolean;
}

export function filterFleet(list: FleetScreen[], q: FleetQuery, latest: LatestApk | null): FleetScreen[] {
  const words = fold(q.search).split(/\s+/).filter(Boolean);
  return list.filter((s) => {
    if (!q.showRevoked && s.revoked_at) return false;
    if (q.state && s.state !== q.state) return false;
    if (!matchesFilter(s, q.filter, latest)) return false;
    const hay = fold(`${s.org} ${s.name} ${s.id} ${s.theme}`);
    return words.every((w) => hay.includes(w));
  });
}

export type FleetSortKey = "status" | "org" | "since" | "version" | "theme" | "outages";
export interface FleetSort {
  key: FleetSortKey;
  dir: "asc" | "desc";
}

/** Worst first when ascending: Luar talian, Senyap, Belum pernah, Dalam talian. */
const STATUS_RANK: Record<ScreenStatus, number> = { offline: 0, quiet: 1, never: 2, online: 3 };

function value(s: FleetScreen, k: FleetSortKey): string | number {
  switch (k) {
    case "status": return STATUS_RANK[s.status];
    case "org": return fold(`${s.org} ${s.name}`);
    case "since": return (s.status === "offline" && s.offline_since) || s.last_seen_at || "";
    case "version": return `${s.apk_version ? versionKey(s.apk_version) : "0"} ${s.web_version ?? ""}`;
    case "theme": return `${s.theme} ${s.layout}`;
    case "outages": return s.outages_7d;
  }
}
/** "1.2.10" → "0001.0002.0010" so versions sort as text. */
const versionKey = (v: string) => v.split(".").map((p) => p.padStart(4, "0")).join(".");

export function sortFleet(list: FleetScreen[], sort: FleetSort): FleetScreen[] {
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    const x = value(a, sort.key);
    const y = value(b, sort.key);
    if (x < y) return -sign;
    if (x > y) return sign;
    return fold(`${a.org} ${a.name}`) < fold(`${b.org} ${b.name}`) ? -1 : 1;
  });
}
export function nextFleetSort(cur: FleetSort, key: FleetSortKey): FleetSort {
  if (cur.key === key) return { key, dir: cur.dir === "asc" ? "desc" : "asc" };
  return { key, dir: key === "outages" || key === "version" ? "desc" : "asc" };
}

/** "42 dalam talian · 3 luar talian · 5 app lama" (revoked screens not counted). */
export function fleetSummary(list: FleetScreen[], latest: LatestApk | null) {
  const live = list.filter((s) => !s.revoked_at);
  return {
    total: live.length,
    online: live.filter((s) => s.status === "online").length,
    offline: live.filter((s) => s.status === "offline").length,
    quiet: live.filter((s) => s.status === "quiet").length,
    oldApp: live.filter((s) => oldApp(s, latest)).length,
  };
}

export interface VersionCount {
  /** APK version, or null for "Pelayar" (browser) */
  version: string | null;
  n: number;
}

/**
 * Version summary of screens seen in the last 30 days (older ones tell nothing about today's fleet):
 * per APK version (newest first, browsers last) and per web build (most screens first).
 */
export function versionSummary(list: FleetScreen[], now: number): { apk: VersionCount[]; web: { version: string; n: number }[] } {
  const recent = list.filter((s) => !s.revoked_at && s.last_seen_at && now - Date.parse(s.last_seen_at) <= 30 * 86_400_000);
  const apk = new Map<string | null, number>();
  const web = new Map<string, number>();
  for (const s of recent) {
    apk.set(s.apk_version, (apk.get(s.apk_version) ?? 0) + 1);
    const w = (s.web_version ?? "").trim() || "?";
    web.set(w, (web.get(w) ?? 0) + 1);
  }
  return {
    apk: [...apk.entries()]
      .map(([version, n]) => ({ version, n }))
      .sort((a, b) => (a.version === null ? 1 : b.version === null ? -1 : compareVersions(b.version, a.version))),
    web: [...web.entries()].map(([version, n]) => ({ version, n })).sort((a, b) => b.n - a.n || (a.version < b.version ? 1 : -1)),
  };
}

/** The row's command note: "Arahan dihantar HH:MM", then "Diterima". Older than a day: nothing. */
export function commandNote(s: FleetScreen, now: number): { state: "sent" | "received"; at: string; kind: "reload" | "resync" } | null {
  const c = s.last_cmd;
  if (!c || !Number.isFinite(Date.parse(c.at)) || now - Date.parse(c.at) > 86_400_000) return null;
  return { state: c.received ? "received" : "sent", at: c.at, kind: c.kind };
}

/** Sorted state names present in the list (state filter options). */
export const fleetStates = (list: FleetScreen[]) => [...new Set(list.map((s) => s.state).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ms"));
