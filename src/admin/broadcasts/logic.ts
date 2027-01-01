// Owner broadcasts on masjid admin pages (_specs/95-PRD-owner-panel.md §6.5). Pure.
// Data: my_broadcasts() (migration 0017): active admin/both broadcasts for this user's masjid.

export interface MyBroadcast {
  id: string;
  level: "info" | "penting";
  title: string;
  body: string;
  endsAt: string;
}

export const DISMISSED_KEY = "mv:broadcasts:dismissed";
const KEEP = 50;

export function parseMyBroadcasts(v: unknown): MyBroadcast[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    if (!x || typeof x !== "object") return [];
    const o = x as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.title !== "string" || typeof o.body !== "string") return [];
    return [{ id: o.id, level: o.level === "penting" ? "penting" : "info", title: o.title, body: o.body, endsAt: typeof o.endsAt === "string" ? o.endsAt : "" } as MyBroadcast];
  });
}

/** Ids dismissed in this browser (bad or missing storage = none). */
export function readDismissed(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
export const addDismissed = (list: string[], id: string): string[] => [...list.filter((x) => x !== id), id].slice(-KEEP);

/**
 * What the banner shows: Penting always (it cannot be dismissed until it ends), Info unless dismissed.
 * Penting first; also hides anything past its end in case the page has been open a while.
 */
export function visibleBroadcasts(list: MyBroadcast[], dismissed: string[], now: number): MyBroadcast[] {
  return list
    .filter((b) => !b.endsAt || !(Date.parse(b.endsAt) <= now))
    .filter((b) => b.level === "penting" || !dismissed.includes(b.id))
    .sort((a, b) => (a.level === b.level ? 0 : a.level === "penting" ? -1 : 1));
}
