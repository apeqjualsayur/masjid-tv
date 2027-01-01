import { describe, expect, it } from "vitest";
import { featureGroups, featureLabel, funnelRows, lineRuns, niceMax, pct, stateBars, type Funnel } from "./model";

const funnel = (over: Partial<Funnel> = {}): Funnel => ({ days: 90, registered: 40, approved: 30, first_tv: 18, active: 12, median_days_to_approve: 1.5, median_days_to_first_tv: 3, ...over });

describe("funnel", () => {
  it("percent of registered and of the previous step", () => {
    expect(funnelRows(funnel())).toEqual([
      { step: "registered", n: 40, ofTotal: 100, ofPrev: null },
      { step: "approved", n: 30, ofTotal: 75, ofPrev: 75 },
      { step: "first_tv", n: 18, ofTotal: 45, ofPrev: 60 },
      { step: "active", n: 12, ofTotal: 30, ofPrev: 67 },
    ]);
  });
  it("zero denominators give null, never NaN or Infinity", () => {
    expect(pct(0, 0)).toBeNull();
    expect(pct(3, 0)).toBeNull();
    expect(pct(0, 5)).toBe(0);
    const rows = funnelRows(funnel({ registered: 0, approved: 0, first_tv: 0, active: 0 }));
    expect(rows.map((r) => [r.ofTotal, r.ofPrev])).toEqual([[null, null], [null, null], [null, null], [null, null]]);
    const mid = funnelRows(funnel({ registered: 5, approved: 0, first_tv: 0, active: 0 }));
    expect(mid[2]).toMatchObject({ ofTotal: 0, ofPrev: null });
  });
});

describe("weekly chart", () => {
  it("nice axis maximum", () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(1)).toBe(1);
    expect(niceMax(3)).toBe(5);
    expect(niceMax(7)).toBe(10);
    expect(niceMax(12)).toBe(20);
    expect(niceMax(230)).toBe(500);
  });
  it("the active line skips weeks without data", () => {
    expect(lineRuns([null, null, 3, 4, null, 6])).toEqual([[{ i: 2, v: 3 }, { i: 3, v: 4 }], [{ i: 5, v: 6 }]]);
    expect(lineRuns([null, null])).toEqual([]);
    expect(lineRuns([1, 2])).toEqual([[{ i: 0, v: 1 }, { i: 1, v: 2 }]]);
  });
});

describe("negeri", () => {
  it("drops empty states, most active first, one scale", () => {
    const bars = stateBars([
      { state: "Perak", active: 1, pending: 1 },
      { state: "Selangor", active: 4, pending: 0 },
      { state: "Kedah", active: 0, pending: 0 },
    ]);
    expect(bars.map((b) => b.state)).toEqual(["Selangor", "Perak"]);
    expect(bars[0]).toMatchObject({ activePct: 100, pendingPct: 0 });
    expect(bars[1]).toMatchObject({ activePct: 25, pendingPct: 25 });
  });
});

describe("ciri", () => {
  it("groups, sorts, share of active masjids and the rarely-used marker (< 10%)", () => {
    const g = featureGroups(
      [
        { group: "theme", key: "tenang", count: 12, orgs: 9 },
        { group: "theme", key: "falak", count: 1, orgs: 1 },
        { group: "feature", key: "two_admins", count: null, orgs: 2 },
        { group: "template", key: "poster", count: 30, orgs: 5 },
      ],
      20,
    );
    expect(g.map((x) => x.group)).toEqual(["theme", "template", "feature"]);
    expect(g[0].rows.map((r) => [r.key, r.share, r.rare])).toEqual([["tenang", 45, false], ["falak", 5, true]]);
    expect(g[2].rows[0]).toMatchObject({ share: 10, rare: false });
  });
  it("no active masjids: no share, nothing marked", () => {
    expect(featureGroups([{ group: "theme", key: "tenang", count: 1, orgs: 0 }], 0)[0].rows[0]).toMatchObject({ share: null, rare: false });
  });
  it("labels from the admin dictionaries; unknown keys fall back to the raw key", () => {
    const dict: Record<string, string> = { "theme.tenang": "Tenang", "platform.growth.feature.tv_app": "Aplikasi TV" };
    const t = (k: string) => dict[k] ?? k;
    expect(featureLabel(t, "theme", "tenang")).toBe("Tenang");
    expect(featureLabel(t, "feature", "tv_app")).toBe("Aplikasi TV");
    expect(featureLabel(t, "template", "baru_sangat")).toBe("baru_sangat");
  });
});
