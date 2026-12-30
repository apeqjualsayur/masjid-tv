"use client";
// Error tracking with Sentry (_specs/90-PRD-maintenance.md §6). Errors only: no tracing, no replay.
// Called from the /tv and /admin roots only. The SDK is loaded on demand, so a build without
// NEXT_PUBLIC_SENTRY_DSN (and every localhost run unless NEXT_PUBLIC_SENTRY_DEV=1) ships and runs none of it.
// Offline TVs keep up to 30 events in IndexedDB and send them when they reconnect.
import { IGNORE_ERRORS, prepareEvent, shouldInit, type EventLike, type MonitoringContext, type Surface } from "./monitoring-core";

type SentryModule = typeof import("./sentry-sdk");

let sentry: SentryModule | null = null;
let started = false;
/** Tags set before the SDK finished loading; applied once it has. */
let pending: MonitoringContext = {};

const RELEASE = process.env.NEXT_PUBLIC_APP_VERSION ?? "dev";

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function applyTags(ctx: MonitoringContext) {
  const tags = Object.fromEntries(Object.entries(ctx).filter(([, v]) => typeof v === "string" && v !== ""));
  if (sentry) sentry.setTags(tags);
  else pending = { ...pending, ...tags };
}

/** Starts Sentry once per page load (a second call only updates the tags). */
export function initMonitoring(surface: Surface, context: MonitoringContext = {}): void {
  applyTags(context);
  if (started || typeof window === "undefined") return;
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!shouldInit(dsn, window.location.hostname, process.env.NEXT_PUBLIC_SENTRY_DEV)) return;
  started = true;
  import("./sentry-sdk")
    .then((S) => {
      S.init({
        dsn,
        release: RELEASE,
        environment: window.location.hostname.endsWith("masjidview.my") ? "production" : window.location.hostname === "localhost" ? "development" : "preview",
        sampleRate: 1,
        tracesSampleRate: 0,
        // No user data, cookies, bodies or query strings (beforeSend scrubs again as a second line).
        dataCollection: { userInfo: false, cookies: false, httpHeaders: { request: { allow: ["User-Agent"] }, response: false }, httpBodies: [], urlQueryParams: false },
        maxBreadcrumbs: 30,
        ignoreErrors: IGNORE_ERRORS,
        // IndexedDB queue (default and max: 30 events), sent when the TV is back online.
        transport: S.makeBrowserOfflineTransport(S.makeFetchTransport),
        // Console lines can hold announcement text (no Console breadcrumbs); clicks are useful on the
        // admin only; no session pings (errors only).
        integrations: (defaults) => [
          ...defaults.filter((i) => !["Breadcrumbs", "Console", "BrowserSession"].includes(i.name)),
          S.breadcrumbsIntegration({ dom: surface === "admin", fetch: true, xhr: true, history: true }),
        ],
        beforeSend: (event) =>
          prepareEvent(event as unknown as EventLike, {
            surface,
            online: navigator.onLine !== false,
            now: Date.now(),
            storage: storage(),
            page: window.location.pathname,
          }) as typeof event | null,
      });
      S.setTag("surface", surface);
      sentry = S;
      applyTags(pending);
      pending = {};
    })
    .catch(() => {
      // The SDK chunk did not load (offline first boot): run without error tracking.
      started = false;
    });
}

/** Updates the tags (the TV after each bundle; the admin when the masjid changes). */
export function setMonitoringContext(partial: MonitoringContext): void {
  applyTags(partial);
}

/** Errors caught by an error boundary never reach the global handlers: report them here. */
export function captureError(err: unknown): void {
  sentry?.captureException(err);
}
