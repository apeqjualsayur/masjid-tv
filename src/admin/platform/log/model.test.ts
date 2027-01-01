import { describe, expect, it } from "vitest";
import { PAGE_SIZE, actionKey, actionLabel, appendPage, detailText, inRange, logArgs, mytDate, needsMore, nextBefore, type AuditRow } from "./model";
import en from "../../i18n/en.json";
import ms from "../../i18n/ms.json";

const row = (id: number, at: string, action = "org.approve"): AuditRow => ({ id, at, actor_email: "o@x", action, org_id: null, org: null, target: null, detail: null });

describe("Log", () => {
  it("group → prefixes, masjid and the page cursor", () => {
    expect(logArgs("all", null, null)).toEqual({ p_before: null, p_limit: PAGE_SIZE, p_org: null, p_prefixes: null });
    expect(logArgs("kawalan", "org-1", 120)).toEqual({ p_before: 120, p_limit: PAGE_SIZE, p_org: "org-1", p_prefixes: ["broadcast", "flag", "ops", "org.bump"] });
    expect(logArgs("lihat", null, null).p_prefixes).toEqual(["view_as"]);
  });
  it("pages: newest first, no duplicates, a short page ends the list", () => {
    const a = appendPage([], [row(10, "2027-01-01T00:00:00Z"), row(9, "2027-01-01T00:00:00Z")]);
    expect(a.done).toBe(true);
    const full = Array.from({ length: PAGE_SIZE }, (_, i) => row(100 - i, "2027-01-01T00:00:00Z"));
    const b = appendPage([], full);
    expect(b.done).toBe(false);
    expect(nextBefore(b.rows)).toBe(51);
    expect(appendPage(b.rows, [row(51, "2027-01-01T00:00:00Z"), row(50, "2027-01-01T00:00:00Z")]).rows.map((r) => r.id).slice(-2)).toEqual([51, 50]);
    expect(nextBefore([])).toBeNull();
  });
  it("date range in Malaysian time, and paging on until its start", () => {
    expect(mytDate("2026-12-31T17:30:00Z")).toBe("2027-01-01");
    const rows = [row(3, "2027-01-05T02:00:00Z"), row(2, "2027-01-03T02:00:00Z"), row(1, "2026-12-31T17:30:00Z")];
    expect(inRange(rows, "2027-01-01", "2027-01-03").map((r) => r.id)).toEqual([2, 1]);
    expect(inRange(rows, "", "").map((r) => r.id)).toEqual([3, 2, 1]);
    expect(needsMore(rows, "2026-12-01", false)).toBe(true);
    expect(needsMore(rows, "2027-01-04", false)).toBe(false);
    expect(needsMore(rows, "2026-12-01", true)).toBe(false);
  });
  it("labels for every action the database writes, in BM and EN; unknown ones stay raw", () => {
    const actions = ["org.register", "org.approve", "org.reject", "org.suspend", "org.reactivate", "org.delete", "org.purge", "org.checked", "org.bump", "org.note",
      "member.add", "member.replace", "member.remove", "screen.pair", "screen.revoke", "screen.remove", "screen.command",
      "broadcast.create", "broadcast.update", "broadcast.cancel", "flag.save", "flag.delete", "ops.settings", "ticket.update",
      "contribution.create", "contribution.update", "contribution.delete", "view_as.open"];
    for (const d of [ms, en]) {
      const labels = d.platform.log.action as Record<string, string>;
      for (const a of actions) expect(labels[actionKey(a).split(".").pop()!], a).toBeTruthy();
    }
    expect(actionKey("view_as.open")).toBe("platform.log.action.view_as_open");
    expect(actionLabel((k) => k, "something.new")).toBe("something.new");
  });
  it("detail as short pairs", () => {
    expect(detailText({ from: "pending", to: "active", reason: null, tags: [] })).toEqual(["from: pending", "to: active"]);
    expect(detailText({ keys: ["a", "b"], n: { x: 1 } })).toEqual(["keys: a, b", 'n: {"x":1}']);
    expect(detailText({ long: "x".repeat(200) })[0]).toHaveLength(80);
    expect(detailText(null)).toEqual([]);
  });
});
