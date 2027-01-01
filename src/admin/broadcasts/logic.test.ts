import { describe, expect, it, vi } from "vitest";
import { addDismissed, parseMyBroadcasts, readDismissed, visibleBroadcasts, type MyBroadcast } from "./logic";

vi.mock("@/lib/supabase", () => ({ getSupabase: () => ({ rpc: async () => ({ data: ["uji", 3, "beta_x"], error: null }) }) }));

const NOW = Date.parse("2027-01-01T04:00:00Z");
const b = (over: Partial<MyBroadcast>): MyBroadcast => ({ id: "x", level: "info", title: "T", body: "B", endsAt: "2027-01-02T00:00:00Z", ...over });

describe("admin broadcast banner", () => {
  it("parses my_broadcasts; bad rows dropped", () => {
    expect(parseMyBroadcasts([{ id: "a", level: "penting", title: "T", body: "B", endsAt: "2027-01-02T00:00:00Z" }, { id: 1 }, null])).toEqual([
      { id: "a", level: "penting", title: "T", body: "B", endsAt: "2027-01-02T00:00:00Z" },
    ]);
    expect(parseMyBroadcasts(null)).toEqual([]);
  });
  it("info can be dismissed, penting cannot; penting first; ended ones hidden", () => {
    const list = [b({ id: "i1" }), b({ id: "p1", level: "penting" }), b({ id: "i2" }), b({ id: "old", endsAt: "2027-01-01T03:00:00Z" })];
    expect(visibleBroadcasts(list, [], NOW).map((x) => x.id)).toEqual(["p1", "i1", "i2"]);
    expect(visibleBroadcasts(list, ["i1", "p1"], NOW).map((x) => x.id)).toEqual(["p1", "i2"]);
  });
  it("dismissed ids: remembered, no duplicates, capped at 50; bad storage = none", () => {
    let d: string[] = [];
    for (let i = 0; i < 60; i++) d = addDismissed(d, `id${i}`);
    expect(d).toHaveLength(50);
    expect(addDismissed(["a", "b"], "a")).toEqual(["b", "a"]);
    expect(readDismissed("{bad")).toEqual([]);
    expect(readDismissed(null)).toEqual([]);
    expect(readDismissed(JSON.stringify(["a", 1]))).toEqual(["a"]);
  });
});

describe("hasFlag (admin)", () => {
  it("false before loading, then from my_flags(); non-strings dropped; loads once", async () => {
    const { hasFlag, loadFlags, resetFlags } = await import("../flags");
    resetFlags();
    expect(hasFlag("uji")).toBe(false);
    const p = loadFlags();
    expect(loadFlags()).toBe(p);
    await p;
    expect(hasFlag("uji")).toBe(true);
    expect(hasFlag("beta_x")).toBe(true);
    expect(hasFlag("lain")).toBe(false);
    resetFlags();
    expect(hasFlag("uji")).toBe(false);
  });
});
