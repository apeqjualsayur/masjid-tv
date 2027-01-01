// Log tab (_specs/95-PRD-owner-panel.md §6.4, §7.2). Pure: no React, no Supabase.
// Data: platform_audit_list(p_before, p_limit, p_org, p_prefixes), newest first.

export interface AuditRow {
  id: number;
  at: string;
  actor_email: string | null;
  action: string;
  org_id: string | null;
  org: string | null;
  target: string | null;
  detail: Record<string, unknown> | null;
}

/** Filter groups → prefixes for p_prefixes (an entry matches its prefix before the dot, or the full action). */
export const LOG_GROUPS = {
  masjid: ["org"],
  akaun: ["member"],
  skrin: ["screen"],
  kawalan: ["broadcast", "flag", "ops", "org.bump"],
  sokongan: ["ticket", "contribution"],
  lihat: ["view_as"],
} as const;
export type LogGroup = keyof typeof LOG_GROUPS | "all";
export const LOG_GROUP_KEYS: LogGroup[] = ["all", "masjid", "akaun", "skrin", "kawalan", "sokongan", "lihat"];

export const PAGE_SIZE = 50;

export function logArgs(group: LogGroup, org: string | null, before: number | null) {
  return {
    p_before: before,
    p_limit: PAGE_SIZE,
    p_org: org,
    p_prefixes: group === "all" ? null : [...LOG_GROUPS[group]],
  };
}

/** Rows to add after a page: no duplicates, newest first. A short page means the end. */
export function appendPage(have: AuditRow[], page: AuditRow[]): { rows: AuditRow[]; done: boolean } {
  const seen = new Set(have.map((r) => r.id));
  const rows = [...have, ...page.filter((r) => !seen.has(r.id))].sort((a, b) => b.id - a.id);
  return { rows, done: page.length < PAGE_SIZE };
}

/** The id to ask for the next page (p_before), or null when nothing is loaded. */
export const nextBefore = (rows: AuditRow[]) => (rows.length ? rows[rows.length - 1].id : null);

const MYT_MS = 8 * 3_600_000;
/** Malaysian date (YYYY-MM-DD) of an instant. */
export const mytDate = (iso: string) => new Date(Date.parse(iso) + MYT_MS).toISOString().slice(0, 10);

/** Date range on the loaded rows (inclusive, Malaysian dates). Empty bounds = open. */
export function inRange(rows: AuditRow[], from: string, to: string): AuditRow[] {
  if (!from && !to) return rows;
  return rows.filter((r) => {
    const d = mytDate(r.at);
    return (!from || d >= from) && (!to || d <= to);
  });
}

/** Keep loading while the range's start is newer than the oldest row loaded (the list is newest first). */
export function needsMore(rows: AuditRow[], from: string, done: boolean): boolean {
  if (done || !from || !rows.length) return false;
  return mytDate(rows[rows.length - 1].at) >= from;
}

/** i18n key for an action: platform.log.action.org_approve etc. */
export const actionKey = (action: string) => `platform.log.action.${action.replace(/[^a-z0-9]+/gi, "_")}`;

/** The BM/EN label, or the raw action when none exists. */
export function actionLabel(t: (k: string) => string, action: string): string {
  const k = actionKey(action);
  const v = t(k);
  return v === k ? action : v;
}

/** Detail as short "key: value" pairs (objects as JSON), at most 6, each at most 80 characters. */
export function detailText(detail: AuditRow["detail"]): string[] {
  if (!detail || typeof detail !== "object") return [];
  return Object.entries(detail)
    .filter(([, v]) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0))
    .slice(0, 6)
    .map(([k, v]) => {
      const s = typeof v === "string" ? v : Array.isArray(v) && v.every((x) => typeof x !== "object") ? v.join(", ") : JSON.stringify(v);
      const text = `${k}: ${s}`;
      return [...text].length > 80 ? `${[...text].slice(0, 79).join("")}…` : text;
    });
}
