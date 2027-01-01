// Owner broadcasts and feature flags on the TV (_specs/95-PRD-owner-panel.md §6.5, §7.5).
// bundle.broadcasts → built-in "sistem" slides; the TV applies start and end itself with its own clock
// (isEligible in the playlist), so a broadcast ends on time even offline. Pure.
import type { PlaylistItem } from "@/core";
import type { SistemFields, SlideView } from "@/templates";

export interface BundleBroadcast {
  id: string;
  level: "info" | "penting";
  title: string;
  body: string;
  startsAt: string;
  endsAt: string;
}

/** Postgres timestamptz ("2027-01-01 02:00:00.123456+00") → ISO the playlist parses, or null. */
function iso(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().replace(" ", "T").replace(/\.(\d{3})\d+/, ".$1").replace(/([+-]\d{2})$/, "$1:00");
  return Number.isFinite(Date.parse(s)) ? s : null;
}

/** bundle.broadcasts: id, title ≤ 60, body ≤ 280, a real window. Anything else is dropped; missing = []. */
export function parseBroadcasts(v: unknown): BundleBroadcast[] {
  if (!Array.isArray(v)) return [];
  const out: BundleBroadcast[] = [];
  for (const x of v) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    const title = typeof o.title === "string" ? o.title.trim() : "";
    const body = typeof o.body === "string" ? o.body.trim() : "";
    const startsAt = iso(o.startsAt);
    const endsAt = iso(o.endsAt);
    if (typeof o.id !== "string" || !o.id || !title || !body || title.length > 60 || body.length > 280 || !startsAt || !endsAt) continue;
    if (Date.parse(endsAt) <= Date.parse(startsAt)) continue;
    out.push({ id: o.id, level: o.level === "penting" ? "penting" : "info", title, body, startsAt, endsAt });
  }
  return out;
}

/** bundle.flags: keys only; missing or not a list = []. */
export function parseFlags(v: unknown): string[] {
  return Array.isArray(v) ? [...new Set(v.filter((k): k is string => typeof k === "string" && /^[a-z][a-z0-9_]{1,39}$/.test(k)))] : [];
}

export const BROADCAST_SECONDS = 15;
/** Sort orders in front of every masjid slide: Penting first, then Info, once each per cycle. */
const ORDER = { penting: -2_000_000_000, info: -1_000_000_000 } as const;

/**
 * One 15 s slide per broadcast, shown once per playlist cycle at its start (Penting first). Not
 * `priority`: the playlist doubles priority slides, and a broadcast is shown once per cycle.
 */
export function broadcastSlides(list: BundleBroadcast[]): PlaylistItem<SlideView>[] {
  return list.map((b, i) => ({
    id: `mv-broadcast-${b.id}`,
    durationS: BROADCAST_SECONDS,
    startsAt: b.startsAt,
    endsAt: b.endsAt,
    sortOrder: ORDER[b.level] + i,
    status: "active",
    payload: { kind: "template", template: "sistem", fields: { title: b.title, body: b.body, level: b.level } },
  }));
}

// ------------------------------------------------------------------ "Lihat di TV" preview

const b64encode = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const b64decode = (s: string) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

/** `#preview=<base64url of {title, body, level}>` for /tv?local=1 (no database read). */
export function previewHash(f: SistemFields): string {
  return `#preview=${b64encode(JSON.stringify({ title: f.title, body: f.body, level: f.level }))}`;
}

/** The preview in a location.hash, or null when there is none or it is not valid. */
export function parsePreviewHash(hash: string): SistemFields | null {
  const m = /(?:^#|&)preview=([A-Za-z0-9_-]+)/.exec(hash);
  if (!m) return null;
  try {
    const o = JSON.parse(b64decode(m[1])) as Record<string, unknown>;
    const title = typeof o.title === "string" ? o.title.trim().slice(0, 60) : "";
    const body = typeof o.body === "string" ? o.body.trim().slice(0, 280) : "";
    if (!title || !body) return null;
    return { title, body, level: o.level === "penting" ? "penting" : "info" };
  } catch {
    return null;
  }
}

/** The preview as the first slide of the local playlist (no window; always eligible). */
export function broadcastPreviewSlide(f: SistemFields): PlaylistItem<SlideView> {
  return { id: "mv-broadcast-preview", durationS: BROADCAST_SECONDS, sortOrder: ORDER.penting - 1, status: "active", payload: { kind: "template", template: "sistem", fields: f } };
}

// ------------------------------------------------------------------ flags on the TV

let tvFlags = new Set<string>();
/** Called with each bundle (BundleDisplay). */
export function setTvFlags(keys: string[]): void {
  tvFlags = new Set(keys);
}
/** A feature flag is on for this TV's masjid (bundle.flags). Unknown key or no bundle yet = false. */
export const hasTvFlag = (key: string): boolean => tvFlags.has(key);
