import { describe, expect, it } from "vitest";
import { DEDUPE_KEY, DEDUPE_MS, fingerprint, isOfflineNetworkError, prepareEvent, scrubEvent, scrubUrl, seenRecently, shellTag, shouldInit, type EventLike } from "./monitoring-core";

const memStore = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

const err = (type: string, value: string, file = "https://masjidview.my/_next/static/chunks/app.js", fn = "render"): EventLike => ({
  exception: { values: [{ type, value, stacktrace: { frames: [{ filename: file, function: fn, lineno: 10 }] } }] },
});

describe("shouldInit", () => {
  it("needs a DSN", () => {
    expect(shouldInit(undefined, "masjidview.my", undefined)).toBe(false);
    expect(shouldInit("", "masjidview.my", undefined)).toBe(false);
    expect(shouldInit("https://k@o.ingest.sentry.io/1", "masjidview.my", undefined)).toBe(true);
  });
  it("skips localhost unless NEXT_PUBLIC_SENTRY_DEV=1", () => {
    expect(shouldInit("dsn", "localhost", undefined)).toBe(false);
    expect(shouldInit("dsn", "127.0.0.1", "0")).toBe(false);
    expect(shouldInit("dsn", "localhost", "1")).toBe(true);
  });
});

describe("scrubUrl", () => {
  it("blanks secret query values only", () => {
    expect(scrubUrl("https://x.supabase.co/rest/v1/rpc/screen_bundle?p_secret=abc123&p_since=5")).toBe(
      "https://x.supabase.co/rest/v1/rpc/screen_bundle?p_secret=[redacted]&p_since=5",
    );
    expect(scrubUrl("/admin/auth/callback/?code=xyz&next=/admin/")).toBe("/admin/auth/callback/?code=[redacted]&next=/admin/");
    expect(scrubUrl("https://a/b?token=t1#secret=s2")).toBe("https://a/b?token=[redacted]#secret=[redacted]");
    expect(scrubUrl("https://a/tv/?local=1&theme=tenang")).toBe("https://a/tv/?local=1&theme=tenang");
  });
});

describe("scrubEvent", () => {
  it("removes the user, cookies, body and headers other than User-Agent", () => {
    const e: EventLike = {
      user: { email: "a@b.c", ip_address: "1.2.3.4" },
      request: { url: "https://m/tv/?secret=s", query_string: "secret=s", cookies: { a: "b" }, data: "x", headers: { "User-Agent": "TV", Referer: "https://m/?code=c" } },
    };
    scrubEvent(e);
    expect(e.user).toBeUndefined();
    expect(e.request).toEqual({ url: "https://m/tv/?secret=[redacted]", headers: { "User-Agent": "TV" } });
  });
  it("redacts tokens in messages, frames and breadcrumbs", () => {
    const e = err("Error", "bad Bearer abc.def.ghi at ?token=zz", "https://m/x.js?token=q");
    e.breadcrumbs = [{ message: "GET ?p_secret=1", data: { url: "https://s/rpc?p_secret=2" } }];
    scrubEvent(e);
    const v = e.exception!.values![0];
    expect(v.value).toBe("bad Bearer [token] at ?token=[redacted]");
    expect(v.stacktrace!.frames![0].filename).toBe("https://m/x.js?token=[redacted]");
    expect(e.breadcrumbs[0]).toEqual({ message: "GET ?p_secret=[redacted]", data: { url: "https://s/rpc?p_secret=[redacted]" } });
  });
});

describe("isOfflineNetworkError", () => {
  it("drops network failures only while offline", () => {
    const e = err("TypeError", "Failed to fetch");
    expect(isOfflineNetworkError(e, false)).toBe(true);
    expect(isOfflineNetworkError(e, true)).toBe(false);
    expect(isOfflineNetworkError(err("TypeError", "x is undefined"), false)).toBe(false);
  });
});

describe("fingerprint + seenRecently (TV, 6 h)", () => {
  it("treats numbers in the message as the same error", () => {
    expect(fingerprint(err("Error", "slide 12 failed"))).toBe(fingerprint(err("Error", "slide 7 failed")));
    expect(fingerprint(err("Error", "a"))).not.toBe(fingerprint(err("Error", "a", "other.js")));
  });
  it("sends once per 6 h per fingerprint", () => {
    const s = memStore();
    const t = 1_800_000_000_000;
    expect(seenRecently("A", t, s)).toBe(false);
    expect(seenRecently("A", t + 1000, s)).toBe(true);
    expect(seenRecently("B", t + 1000, s)).toBe(false);
    expect(seenRecently("A", t + DEDUPE_MS, s)).toBe(false);
  });
  it("never drops when storage is broken or holds junk", () => {
    const bad = { getItem: () => { throw new Error("blocked"); }, setItem: () => undefined };
    expect(seenRecently("A", 1, bad)).toBe(false);
    const s = memStore();
    s.m.set(DEDUPE_KEY, "[1,2]");
    expect(seenRecently("A", 1, s)).toBe(false);
    expect(seenRecently("A", 2, s)).toBe(true);
  });
  it("keeps at most 50 fingerprints", () => {
    const s = memStore();
    for (let i = 0; i < 60; i++) seenRecently(`F${i}`, 1000 + i, s);
    expect(Object.keys(JSON.parse(s.m.get(DEDUPE_KEY)!))).toHaveLength(50);
  });
});

describe("prepareEvent", () => {
  const base = { online: true, now: 5000, page: "/tv/" };
  it("dedupes on the TV but not on the admin", () => {
    const s = memStore();
    expect(prepareEvent(err("Error", "x"), { ...base, surface: "tv", storage: s })).not.toBeNull();
    expect(prepareEvent(err("Error", "x"), { ...base, surface: "tv", storage: s })).toBeNull();
    expect(prepareEvent(err("Error", "x"), { ...base, surface: "admin", storage: s })).not.toBeNull();
    expect(prepareEvent(err("Error", "x"), { ...base, surface: "admin", storage: s })).not.toBeNull();
  });
  it("tags the page and drops offline network errors", () => {
    expect(prepareEvent(err("Error", "y"), { ...base, surface: "admin", storage: null })!.tags).toEqual({ page: "/tv/" });
    expect(prepareEvent(err("TypeError", "Load failed"), { ...base, online: false, surface: "admin", storage: null })).toBeNull();
  });
});

describe("shellTag", () => {
  it("names the shell", () => {
    expect(shellTag("1.2.0")).toBe("apk 1.2.0");
    expect(shellTag(null)).toBe("browser");
  });
});
