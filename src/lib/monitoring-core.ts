// Pure parts of the Sentry setup (_specs/90-PRD-maintenance.md §6), unit-tested in
// monitoring-core.test.ts. No Sentry import here: src/lib/monitoring.ts wires these into the SDK.
import { redact } from "./redact";

export type Surface = "tv" | "admin";

/** Tags we attach. Never names, emails, announcement text or secrets. */
export interface MonitoringContext {
  shell?: string;
  screen_id?: string;
  org_id?: string;
  theme?: string;
  layout?: string;
  zone?: string;
}

/** Sentry runs only with a DSN, and on localhost only when NEXT_PUBLIC_SENTRY_DEV=1. */
export function shouldInit(dsn: string | undefined, hostname: string, devFlag: string | undefined): boolean {
  if (!dsn) return false;
  const local = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname.endsWith(".local");
  return !local || devFlag === "1";
}

const SECRET_PARAMS = ["p_secret", "secret", "token", "code"];

/** Blanks the value of p_secret / secret / token / code in a URL or query string; other text stays. */
export function scrubUrl(url: string): string {
  return url.replace(/([?&#])([^=&#]+)=([^&#]*)/g, (all, sep: string, key: string) =>
    SECRET_PARAMS.includes(key.toLowerCase()) ? `${sep}${key}=[redacted]` : all,
  );
}

// Minimal shape of a Sentry event: only the fields we read or clean.
interface Frame {
  filename?: string;
  abs_path?: string;
  function?: string;
  lineno?: number;
}
interface ExceptionValue {
  type?: string;
  value?: string;
  stacktrace?: { frames?: Frame[] };
}
export interface EventLike {
  message?: string;
  exception?: { values?: ExceptionValue[] };
  request?: { url?: string; query_string?: unknown; headers?: Record<string, string>; cookies?: unknown; data?: unknown };
  user?: unknown;
  breadcrumbs?: { message?: string; data?: Record<string, unknown> }[];
  tags?: Record<string, unknown>;
}

/** Ignored by message (PRD §6): browser noise and cancelled requests. */
export const IGNORE_ERRORS: (string | RegExp)[] = [/ResizeObserver loop/, /AbortError/, /The operation was aborted/];

const NETWORK = /Failed to fetch|NetworkError|Network request failed|Load failed|fetch failed|ERR_INTERNET_DISCONNECTED|ERR_NETWORK/i;

/** A network failure while the device says it is offline: expected on a TV, not a bug. */
export function isOfflineNetworkError(e: EventLike, online: boolean): boolean {
  if (online) return false;
  const texts = [e.message ?? "", ...(e.exception?.values ?? []).map((v) => `${v.type ?? ""}: ${v.value ?? ""}`)];
  return texts.some((t) => NETWORK.test(t));
}

/** The same error from the same place: type + message (numbers removed) + the top frame. */
export function fingerprint(e: EventLike): string {
  const ex = e.exception?.values?.[e.exception.values.length - 1];
  const frames = ex?.stacktrace?.frames ?? [];
  const top = frames[frames.length - 1];
  const where = top ? `${(top.filename ?? "").split("/").pop()}:${top.function ?? ""}` : "";
  const what = ex ? `${ex.type ?? ""}:${ex.value ?? ""}` : (e.message ?? "");
  return `${what.replace(/\d+/g, "#").slice(0, 200)}@${where}`;
}

export const DEDUPE_KEY = "mv:sentry-sent";
export const DEDUPE_MS = 6 * 3600_000;
const DEDUPE_MAX = 50;

interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

/**
 * TV only: true when this fingerprint was already sent from this screen in the last 6 h (then the
 * event is dropped); otherwise remembers it and returns false. Storage errors never drop an event.
 */
export function seenRecently(fp: string, now: number, storage: StorageLike | null): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(DEDUPE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    const map: Record<string, number> = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, number>) : {};
    const kept = Object.entries(map).filter(([, t]) => typeof t === "number" && now - t < DEDUPE_MS && t <= now);
    if (kept.some(([k]) => k === fp)) return true;
    kept.push([fp, now]);
    storage.setItem(DEDUPE_KEY, JSON.stringify(Object.fromEntries(kept.slice(-DEDUPE_MAX))));
    return false;
  } catch {
    return false;
  }
}

const scrubText = (s: string) => redact(scrubUrl(s));

/** Removes user data and secrets from an event (in place) and returns it. */
export function scrubEvent<E extends EventLike>(e: E): E {
  delete e.user;
  if (e.request) {
    if (e.request.url) e.request.url = scrubUrl(e.request.url);
    delete e.request.query_string;
    delete e.request.cookies;
    delete e.request.data;
    const ua = e.request.headers?.["User-Agent"];
    e.request.headers = ua ? { "User-Agent": ua } : {};
  }
  if (e.message) e.message = scrubText(e.message);
  for (const v of e.exception?.values ?? []) {
    if (v.value) v.value = scrubText(v.value);
    for (const f of v.stacktrace?.frames ?? []) {
      if (f.filename) f.filename = scrubUrl(f.filename);
      if (f.abs_path) f.abs_path = scrubUrl(f.abs_path);
    }
  }
  for (const b of e.breadcrumbs ?? []) {
    if (b.message) b.message = scrubText(b.message);
    if (b.data) for (const k of ["url", "from", "to"]) if (typeof b.data[k] === "string") b.data[k] = scrubUrl(b.data[k] as string);
  }
  return e;
}

/** "apk 1.2.0" inside the Android TV app, else "browser". */
export const shellTag = (apkVersion: string | null | undefined): string => (apkVersion ? `apk ${apkVersion}` : "browser");

/** The whole beforeSend decision: null drops the event. */
export function prepareEvent<E extends EventLike>(e: E, opts: { surface: Surface; online: boolean; now: number; storage: StorageLike | null; page: string }): E | null {
  if (isOfflineNetworkError(e, opts.online)) return null;
  scrubEvent(e);
  e.tags = { ...e.tags, page: scrubUrl(opts.page) };
  if (opts.surface === "tv" && seenRecently(fingerprint(e), opts.now, opts.storage)) return null;
  return e;
}
