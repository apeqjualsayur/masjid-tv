// Sokongan (_specs/95-PRD-owner-panel.md §6.3): Lapor masalah, Tiket saya and the owner inbox.
// Pure: no React, no Supabase. The server checks the same limits (migration 0017 support_submit).
import { screenStatus } from "../screens/logic";

export const CATEGORIES = ["masalah_tv", "masalah_admin", "soalan", "cadangan", "tukar_akaun", "hapus_akaun", "lain"] as const;
export type Category = (typeof CATEGORIES)[number];

export const STATUSES = ["baru", "dalam_tindakan", "selesai", "ditutup"] as const;
export type TicketStatus = (typeof STATUSES)[number];

export const MSG_MIN = 10;
export const MSG_MAX = 2000;
export const REPLY_MAX = 2000;
/** The server keeps each context value to 200 characters. */
const CTX_MAX = 200;

/** "MV-000123", the same as public.ticket_ref(). */
export const ticketRef = (id: number) => `MV-${String(id).padStart(6, "0")}`;

const len = (s: string) => [...s.trim()].length;

/** i18n key for a problem with the typed message, or null. */
export function messageError(message: string): string | null {
  const n = len(message);
  if (n === 0) return "support.err.empty";
  if (n < MSG_MIN) return "support.err.short";
  if (n > MSG_MAX) return "support.err.long";
  return null;
}

/** support_submit errors → i18n key. */
export function submitErrorKey(error: { message?: string; code?: string } | null): string | null {
  if (!error) return null;
  const m = error.message ?? "";
  if (m.includes("too_many_tickets")) return "support.err.tooMany";
  if (m.includes("bad_screen")) return "support.err.badScreen";
  if (error.code === "23514" || /check constraint/i.test(m)) return "support.err.short";
  if (m.includes("not_authenticated") || error.code === "28000") return "support.err.signedOut";
  if (/failed to fetch|network|load failed/i.test(m)) return "support.err.network";
  return "support.err.generic";
}

/** A short browser label from the user agent: "Chrome 120 · Android". No version detail beyond the major. */
export function browserLabel(ua: string): string {
  const os = /Android/i.test(ua) ? "Android" : /iPhone|iPad|iPod/i.test(ua) ? "iOS" : /Windows/i.test(ua) ? "Windows" : /Mac OS X|Macintosh/i.test(ua) ? "macOS" : /CrOS/i.test(ua) ? "ChromeOS" : /Linux/i.test(ua) ? "Linux" : "";
  const pick = (re: RegExp, name: string) => {
    const m = ua.match(re);
    return m ? `${name} ${m[1]}` : null;
  };
  const b =
    pick(/Edg(?:A|iOS)?\/(\d+)/, "Edge") ??
    pick(/SamsungBrowser\/(\d+)/, "Samsung Internet") ??
    pick(/OPR\/(\d+)/, "Opera") ??
    pick(/Firefox\/(\d+)/, "Firefox") ??
    pick(/FxiOS\/(\d+)/, "Firefox") ??
    pick(/CriOS\/(\d+)/, "Chrome") ??
    pick(/Chrome\/(\d+)/, "Chrome") ??
    pick(/Version\/(\d+)[\d.]* .*Safari/, "Safari") ??
    "";
  return [b, os].filter(Boolean).join(" · ") || "?";
}

export interface ContextInput {
  page: string;
  webVersion: string;
  browser: string;
  lang: string;
  /** Only when a screen is chosen. */
  screen?: { appVersion: string | null; status: string } | null;
}

/** The context sent with a ticket: only the keys the server keeps, each at most 200 characters. */
export function buildContext(c: ContextInput): Record<string, string> {
  const out: Record<string, string> = {
    page: c.page,
    web_version: c.webVersion,
    browser: c.browser,
    lang: c.lang,
  };
  if (c.screen) {
    out.app_version = c.screen.appVersion ?? "-";
    out.screen_status = c.screen.status;
  }
  for (const k of Object.keys(out)) out[k] = [...out[k]].slice(0, CTX_MAX).join("");
  return out;
}

/** Context keys in the order they are shown. */
export const CONTEXT_KEYS = ["page", "web_version", "browser", "lang", "app_version", "screen_status"] as const;

/** Screen status for the context: "online", "offline 3 h", "never", "revoked". */
export function screenStatusText(s: { kind: string; forMs?: number }): string {
  if (s.kind !== "offline" || s.forMs === undefined) return s.kind;
  const min = Math.round(s.forMs / 60_000);
  if (min < 60) return `offline ${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `offline ${h} h` : `offline ${Math.round(h / 24)} d`;
}

/** NEXT_PUBLIC_SUPPORT_WA → a wa.me link with the text prefilled; null when it is not set or not a number. */
export function supportWaUrl(raw: string | undefined, text: string): string | null {
  let d = (raw ?? "").replace(/\D/g, "");
  if (!d) return null;
  if (d.startsWith("0")) d = `6${d}`;
  if (d.length < 10 || d.length > 15) return null;
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
}

/** Pill tone per status. */
export const STATUS_TONE: Record<TicketStatus, "warn" | "info" | "ok" | "grey"> = {
  baru: "warn",
  dalam_tindakan: "info",
  selesai: "ok",
  ditutup: "grey",
};

// ---------------------------------------------------------------------------- Tiket saya

export interface MyTicket {
  id: number;
  ref: string;
  category: Category;
  message: string;
  status: TicketStatus;
  owner_reply: string | null;
  replied_at: string | null;
  created_at: string;
}

// ---------------------------------------------------------------------------- owner inbox

export interface OwnerTicket {
  id: number;
  ref: string;
  category: Category;
  message: string;
  context: Record<string, string>;
  status: TicketStatus;
  contact_ok: boolean;
  owner_reply: string | null;
  owner_note: string | null;
  github_issue: number | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  org_id: string | null;
  org: string | null;
  user_email: string | null;
  screen_id: string | null;
  screen: string | null;
  screen_last_seen: string | null;
}

/** Owner filter chips. "open" = baru + dalam_tindakan (the default). */
export const TICKET_FILTERS = ["open", "baru", "dalam_tindakan", "selesai", "semua"] as const;
export type TicketFilter = (typeof TICKET_FILTERS)[number];

/** platform_tickets(p_status) for a chip: null = every status. */
export const filterArg = (f: TicketFilter): string | null => (f === "semua" ? null : f);

export const byCategory = (list: OwnerTicket[], cat: Category | "all") => (cat === "all" ? list : list.filter((t) => t.category === cat));

export interface TicketForm {
  status: TicketStatus;
  reply: string;
  note: string;
  github: string;
}

export const toTicketForm = (t: OwnerTicket): TicketForm => ({
  status: t.status,
  reply: t.owner_reply ?? "",
  note: t.owner_note ?? "",
  github: t.github_issue ? String(t.github_issue) : "",
});

/** i18n keys per field, empty when the form may be saved. */
export function ticketFormErrors(f: TicketForm): Partial<Record<keyof TicketForm, string>> {
  const e: Partial<Record<keyof TicketForm, string>> = {};
  if (len(f.reply) > REPLY_MAX) e.reply = "platform.sokongan.err.long";
  if (len(f.note) > REPLY_MAX) e.note = "platform.sokongan.err.long";
  const g = f.github.trim().replace(/^#/, "");
  if (g && (!/^\d{1,9}$/.test(g) || Number(g) <= 0)) e.github = "platform.sokongan.err.github";
  return e;
}

/** platform_ticket_update's p: only the fields that changed. */
export function ticketPatch(t: OwnerTicket, f: TicketForm): Record<string, string | number | null> {
  const p: Record<string, string | number | null> = {};
  if (f.status !== t.status) p.status = f.status;
  if (f.reply.trim() !== (t.owner_reply ?? "").trim()) p.owner_reply = f.reply.trim() || null;
  if (f.note.trim() !== (t.owner_note ?? "").trim()) p.owner_note = f.note.trim() || null;
  const g = f.github.trim().replace(/^#/, "");
  const gi = g ? Number(g) : null;
  if (gi !== (t.github_issue ?? null)) p.github_issue = gi;
  return p;
}

/** E-mails and phone numbers out of text that leaves the panel (GitHub issues are public). */
export function redact(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[emel]")
    .replace(/\+?\d[\d\s-]{7,}\d/g, (m) => (m.replace(/\D/g, "").length >= 9 ? "[telefon]" : m));
}

const CATEGORY_EN: Record<Category, string> = {
  masalah_tv: "TV problem",
  masalah_admin: "Admin panel problem",
  soalan: "Question",
  cadangan: "Suggestion",
  tukar_akaun: "Account change / lost access",
  hapus_akaun: "Delete account and data",
  lain: "Other",
};

/**
 * "Salin untuk GitHub": a Markdown issue body with the category, message, context, screen status and
 * the masjid's zone. No e-mails, phone numbers or names (masjid, screen or person).
 */
export function githubMarkdown(t: OwnerTicket, zone: string | null, now: number): string {
  const ctx = CONTEXT_KEYS.filter((k) => t.context?.[k]).map((k) => `| ${k} | ${redact(String(t.context[k])).replace(/\|/g, "\\|")} |`);
  const screen = t.screen_id ? screenStatusText(screenStatus({ last_seen_at: t.screen_last_seen, revoked_at: null }, now)) : "-";
  const quoted = redact(t.message.trim())
    .split(/\r?\n/)
    .map((l) => `> ${l}`)
    .join("\n");
  return [
    `**${t.ref}** · ${CATEGORY_EN[t.category] ?? t.category}`,
    "",
    quoted,
    "",
    "| Context | |",
    "|---|---|",
    ...ctx,
    `| zone | ${zone ?? "-"} |`,
    `| screen | ${screen} |`,
    `| created | ${t.created_at.slice(0, 10)} |`,
    "",
  ].join("\n");
}
