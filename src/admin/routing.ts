// Admin routing rules (PRD Phase 2 §4.1, §3). Pure: no React, no Supabase.

export type OrgStatus = "pending" | "active" | "rejected" | "suspended";
/** Every member is a Pentadbir with full rights (PRD §3 v0.3: up to 2 equal admins). */
export type MemberRole = "pentadbir";

export interface Membership {
  orgId: string;
  role: MemberRole;
  status: OrgStatus;
  statusReason: string | null;
  fullName: string;
  shortName: string;
  kind: "masjid" | "surau";
  zone: string;
  state: string;
  district: string;
  logoPath: string | null;
  accentColor: string;
  /** When registered and when approved; equal (same transaction) = approved automatically (_specs/95 §12). */
  createdAt?: string | null;
  reviewedAt?: string | null;
}

/** /admin/skrin/?tambah=1 opens "Tambah skrin" (the welcome card on Utama). */
export const ADD_PARAM = "tambah";

/** Static export: real folders with trailing slashes, no dynamic segments. */
export const ROUTES = {
  signIn: "/admin/",
  home: "/admin/utama/",
  register: "/admin/daftar/",
  pending: "/admin/menunggu/",
  content: "/admin/kandungan/",
  picker: "/admin/baru/",
  template: "/admin/templat/",
  poster: "/admin/poster/",
  video: "/admin/video/",
  petugas: "/admin/petugas/",
  screens: "/admin/skrin/",
  settings: "/admin/tetapan/",
  members: "/admin/ahli/",
  feedback: "/admin/maklum-balas/",
  tickets: "/admin/tiket/",
  platform: "/admin/platform/",
  privacy: "/privasi/",
  privacyEn: "/en/privasi/",
  /** The public TV setup guide (/panduan), in the admin's language. */
  guide: "/panduan/",
  guideEn: "/en/panduan/",
} as const;
export type AdminRoute = (typeof ROUTES)[keyof typeof ROUTES];

/**
 * Where to go right after sign-in:
 * any active masjid → Utama; only pending/rejected/suspended → Menunggu;
 * no masjid → Platform for a platform owner, otherwise Daftar masjid.
 */
export function routeAfterSignIn(p: { isPlatformAdmin: boolean; orgs: Membership[]; viewAs?: Membership | null }): AdminRoute {
  if (p.viewAs) return ROUTES.home; // "Lihat sebagai": the viewed masjid's pages
  if (p.orgs.some((o) => o.status === "active")) return ROUTES.home;
  if (p.orgs.length > 0) return ROUTES.pending;
  return p.isPlatformAdmin ? ROUTES.platform : ROUTES.register;
}

/** The masjid to work on: one masjid per account, so its active membership (savedId kept for old sessions). */
export function pickCurrentOrg(orgs: Membership[], savedId: string | null): Membership | null {
  const active = orgs.filter((o) => o.status === "active");
  return active.find((o) => o.orgId === savedId) ?? active[0] ?? null;
}


// ---------------------------------------------------------------------------- Lihat sebagai (_specs/95 §8.5)

export const VIEW_AS_PARAM = "lihat";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The masjid to view read-only from ?lihat=<org_id>: platform owners only, a valid id only. */
export function viewAsTarget(search: string, isPlatformAdmin: boolean): string | null {
  if (!isPlatformAdmin) return null;
  const v = new URLSearchParams(search).get(VIEW_AS_PARAM)?.trim().toLowerCase() ?? "";
  return UUID.test(v) ? v : null;
}

/** The search string with ?lihat= set (kept on internal links while the mode is on). */
export function withViewAs(search: string, orgId: string): string {
  const q = new URLSearchParams(search);
  q.set(VIEW_AS_PARAM, orgId);
  return `?${q.toString()}`;
}

/** Platform pages are the owner's own: entering them ends "Lihat sebagai". */
export const endsViewAs = (path: string) => /^\/admin\/platform(\/|$)/.test(path);
