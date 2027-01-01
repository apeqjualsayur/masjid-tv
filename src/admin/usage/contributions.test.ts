import { describe, expect, it } from "vitest";
import { contributionErrors, contributionPayload, contributor, costPerMasjid, emptyContribution, monthsCovered, parseAmount, per, toContributionForm } from "./contributions";
import type { ScaleRow } from "./model";

const row = (n: number, rm: number, tvs: number, now = false) => ({ n, rm, tvs, now }) as ScaleRow;

describe("Kos per masjid", () => {
  it("RM now ÷ active masjids and ÷ online TVs, and at the next scale row", () => {
    const c = costPerMasjid({ nowRm: 10, orgsActive: 20, scale: [row(20, 10, 25, true), row(50, 120, 60), row(100, 200, 120)] }, 25);
    expect(c.perMasjid).toBe(0.5);
    expect(c.perTv).toBe(0.4);
    expect(c.next).toEqual({ n: 50, rm: 120, perMasjid: 2.4, perTv: 2 });
  });
  it("zero masjids or TVs: null, not Infinity; no next row past the table", () => {
    const c = costPerMasjid({ nowRm: 5, orgsActive: 0, scale: [row(0, 5, 0, true)] }, 0);
    expect(c.perMasjid).toBeNull();
    expect(c.perTv).toBeNull();
    expect(c.next).toBeNull();
    expect(per(5, 0)).toBeNull();
    expect(per(Number.NaN, 3)).toBeNull();
  });
});

describe("menampung N bulan kos", () => {
  it("whole months at today's cost", () => {
    expect(monthsCovered(100, 30)).toBe(3);
    expect(monthsCovered(89.99, 30)).toBe(2);
    expect(monthsCovered(0, 30)).toBe(0);
  });
  it("no monthly cost: null (free plan covers itself)", () => {
    expect(monthsCovered(100, 0)).toBeNull();
    expect(monthsCovered(100, -1)).toBeNull();
    expect(monthsCovered(Number.NaN, 10)).toBeNull();
  });
});

describe("Sumbangan form", () => {
  const today = "2027-01-01";
  it("amounts: positive, at most 2 decimals, comma or RM accepted", () => {
    expect(parseAmount("10")).toBe(10);
    expect(parseAmount("RM 12,50")).toBe(12.5);
    expect(parseAmount("0")).toBeNull();
    expect(parseAmount("-5")).toBeNull();
    expect(parseAmount("1.234")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
  });
  it("errors", () => {
    const f = { ...emptyContribution(today), amount: "10" };
    expect(contributionErrors(f, today)).toEqual({});
    expect(contributionErrors({ ...f, amount: "" }, today)).toEqual({ amount: "usage.contrib.err.amount" });
    expect(contributionErrors({ ...f, received_on: "2027-01-02" }, today)).toEqual({ received_on: "usage.contrib.err.future" });
    expect(contributionErrors({ ...f, received_on: "" }, today)).toEqual({ received_on: "usage.contrib.err.date" });
    expect(contributionErrors({ ...f, note: "x".repeat(301) }, today)).toEqual({ note: "usage.contrib.err.long" });
  });
  it("payload: new without id, edit with id, blanks as null", () => {
    expect(contributionPayload({ ...emptyContribution(today), amount: "10", from_name: "  " })).toEqual({ received_on: today, amount_rm: 10, from_name: null, org_id: null, method: null, note: null });
    const c = { id: 7, received_on: "2026-12-01", amount_rm: "25.00", from_name: null, org_id: "org-1", org: "Al-Hidayah", method: "duitnow" as const, note: "Terima kasih" };
    expect(contributionPayload(toContributionForm(c))).toEqual({ id: 7, received_on: "2026-12-01", amount_rm: 25, from_name: null, org_id: "org-1", method: "duitnow", note: "Terima kasih" });
    expect(contributor(c)).toBe("Al-Hidayah");
    expect(contributor({ ...c, org: null, from_name: "Hamba Allah" })).toBe("Hamba Allah");
  });
});
