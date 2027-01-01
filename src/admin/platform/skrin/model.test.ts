import { describe, expect, it } from "vitest";
import type { LatestApk } from "@/config/app-shell";
import { commandNote, filterFleet, fleetStates, fleetSummary, inBrowser, nextFleetSort, oldApp, sortFleet, versionSummary, type FleetScreen } from "./model";

const NOW = Date.parse("2027-01-01T12:00:00Z");
const latest: LatestApk = { versionCode: 3, versionName: "1.2.0", sha256: "", bytes: 1, date: "2026-12-01T00:00:00Z", notes: "" };

function scr(over: Partial<FleetScreen> = {}): FleetScreen {
  return {
    id: "s1", org_id: "o1", org: "Al-Hidayah", state: "Selangor", org_status: "active", name: "Dewan", theme: "tenang", layout: "full",
    app_version: "0.5.0+apk1.2.0", web_version: "0.5.0", apk_version: "1.2.0", last_seen_at: "2027-01-01T11:59:00Z", revoked_at: null,
    created_at: "2026-11-01T00:00:00Z", status: "online", offline_since: null, outages_7d: 0, last_cmd: null, ...over,
  };
}

const a = scr({ id: "a", org: "Bandar", status: "online" });
const b = scr({ id: "b", org: "Cahaya", status: "offline", offline_since: "2027-01-01T08:00:00Z", apk_version: "1.1.9", app_version: "0.5.0+apk1.1.9", state: "Johor", outages_7d: 4 });
const c = scr({ id: "c", org: "Ambang", status: "quiet", apk_version: null, app_version: "0.4.0", web_version: "0.4.0" });
const d = scr({ id: "d", org: "Dusun", status: "never", apk_version: null, app_version: null, web_version: null, last_seen_at: null });
const r = scr({ id: "r", org: "Lama", status: "offline", revoked_at: "2026-12-01T00:00:00Z" });
const all = [a, b, c, d, r];
const q = { filter: "all" as const, state: "", search: "", showRevoked: false };

describe("fleet filters", () => {
  it("old app compares with /apk/latest.json; browsers are screens seen without the app", () => {
    expect(oldApp(b, latest)).toBe(true);
    expect(oldApp(a, latest)).toBe(false);
    expect(oldApp(b, null)).toBe(false);
    expect(inBrowser(c)).toBe(true);
    expect(inBrowser(d)).toBe(false);
  });
  it("chips, state, search and the revoked toggle", () => {
    expect(filterFleet(all, q, latest).map((s) => s.id)).toEqual(["a", "b", "c", "d"]);
    expect(filterFleet(all, { ...q, showRevoked: true }, latest)).toHaveLength(5);
    expect(filterFleet(all, { ...q, filter: "offline" }, latest).map((s) => s.id)).toEqual(["b"]);
    expect(filterFleet(all, { ...q, filter: "quiet" }, latest).map((s) => s.id)).toEqual(["c"]);
    expect(filterFleet(all, { ...q, filter: "oldApp" }, latest).map((s) => s.id)).toEqual(["b"]);
    expect(filterFleet(all, { ...q, filter: "browser" }, latest).map((s) => s.id)).toEqual(["c"]);
    expect(filterFleet(all, { ...q, state: "Johor" }, latest).map((s) => s.id)).toEqual(["b"]);
    expect(filterFleet(all, { ...q, search: "ambang dewan" }, latest).map((s) => s.id)).toEqual(["c"]);
    expect(fleetStates(all)).toEqual(["Johor", "Selangor"]);
  });
});

describe("summary and sorting", () => {
  it("summary line counts live screens only", () => {
    expect(fleetSummary(all, latest)).toEqual({ total: 4, online: 1, offline: 1, quiet: 1, oldApp: 1 });
  });
  it("status sorts worst first; outages start descending", () => {
    expect(sortFleet([a, b, c, d], { key: "status", dir: "asc" }).map((s) => s.id)).toEqual(["b", "c", "d", "a"]);
    expect(sortFleet([a, b, c, d], { key: "org", dir: "asc" }).map((s) => s.id)).toEqual(["c", "a", "b", "d"]);
    expect(sortFleet([a, b, c], nextFleetSort({ key: "status", dir: "asc" }, "outages")).map((s) => s.id)[0]).toBe("b");
    expect(nextFleetSort({ key: "org", dir: "asc" }, "org")).toEqual({ key: "org", dir: "desc" });
  });
  it("version sort: app versions numerically (1.10 after 1.9), browsers last when descending", () => {
    const v10 = scr({ id: "v10", apk_version: "1.10.0" });
    const v9 = scr({ id: "v9", apk_version: "1.9.0" });
    expect(sortFleet([v9, c, v10], { key: "version", dir: "desc" }).map((s) => s.id)).toEqual(["v10", "v9", "c"]);
  });
  it("version summary: seen in 30 days, app versions newest first and browsers last", () => {
    const old = scr({ id: "o", apk_version: "1.0.0", last_seen_at: "2026-11-01T00:00:00Z" });
    const v = versionSummary([a, b, c, d, r, old], NOW);
    expect(v.apk).toEqual([{ version: "1.2.0", n: 1 }, { version: "1.1.9", n: 1 }, { version: null, n: 1 }]);
    expect(v.web).toEqual([{ version: "0.5.0", n: 2 }, { version: "0.4.0", n: 1 }]);
  });
});

describe("command note", () => {
  it("sent, then received; nothing after a day", () => {
    const cmd = { id: 1, kind: "reload" as const, at: "2027-01-01T11:58:00Z", received: false };
    expect(commandNote(scr({ last_cmd: cmd }), NOW)).toEqual({ state: "sent", at: cmd.at, kind: "reload" });
    expect(commandNote(scr({ last_cmd: { ...cmd, received: true } }), NOW)?.state).toBe("received");
    expect(commandNote(scr({ last_cmd: { ...cmd, at: "2026-12-30T00:00:00Z" } }), NOW)).toBeNull();
    expect(commandNote(scr(), NOW)).toBeNull();
  });
});
