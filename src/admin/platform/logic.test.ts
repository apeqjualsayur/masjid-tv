import { describe, expect, it } from "vitest";
import { TABS, TOP_TABS, actionsFor, countByTab, filterOrgs, formatBytes, reasonError, tabFromQuery, tabOf, tabQuery, totals, type PlatformOrg } from "./logic";

describe("?tab= on /admin/platform", () => {
  it("?tab=penggunaan opens Penggunaan (the usage-digest e-mail link)", () => {
    expect(tabFromQuery("penggunaan").tab).toBe("usage");
    expect(tabFromQuery("usage").tab).toBe("usage");
    expect(tabFromQuery("maklum-balas").tab).toBe("feedback");
    expect(tabFromQuery("takwim").tab).toBe("takwim");
  });

  it("old org-list links open Masjid with that filter", () => {
    expect(tabFromQuery("menunggu")).toEqual({ tab: "masjid", filter: "pending" });
    expect(tabFromQuery("pending")).toEqual({ tab: "masjid", filter: "pending" });
    expect(tabFromQuery("Aktif")).toEqual({ tab: "masjid", filter: "active" });
    expect(tabFromQuery("active")).toEqual({ tab: "masjid", filter: "active" });
    expect(tabFromQuery("digantung")).toEqual({ tab: "masjid", filter: "suspended" });
    expect(tabFromQuery("masjid")).toEqual({ tab: "masjid", filter: "pending" });
  });

  it("missing or unknown = Ringkasan", () => {
    expect(tabFromQuery(null).tab).toBe("ringkasan");
    expect(tabFromQuery("").tab).toBe("ringkasan");
    expect(tabFromQuery("nonsense").tab).toBe("ringkasan");
  });

  it("every tab's query value leads back to it (and every Masjid filter too)", () => {
    for (const tab of TOP_TABS.filter((t) => t !== "masjid")) expect(tabFromQuery(tabQuery({ tab, filter: "pending" })).tab).toBe(tab);
    for (const filter of TABS) expect(tabFromQuery(tabQuery({ tab: "masjid", filter }))).toEqual({ tab: "masjid", filter });
  });
});

let n = 0;
function org(over: Partial<PlatformOrg>): PlatformOrg {
  n++;
  return {
    id: `o${n}`, kind: "masjid", full_name: `Masjid ${n}`, short_name: `M${n}`, state: "Selangor", district: "Gombak", zone: "SGR01",
    address: null, contact_phone: "012-345 6789", logo_path: null, accent_color: "#146C4A", status: "active", status_reason: null,
    created_at: `2026-10-${String(10 + n).padStart(2, "0")}T02:00:00Z`, reviewed_at: null, registrant_email: `a${n}@example.com`,
    screens_total: 0, screens_online: 0, storage_bytes: 0, ...over,
  };
}

describe("platform tabs and actions", () => {
  it("each status has its own filter (Ditolak is separate from Digantung)", () => {
    expect(tabOf("pending")).toBe("pending");
    expect(tabOf("active")).toBe("active");
    expect(tabOf("suspended")).toBe("suspended");
    expect(tabOf("rejected")).toBe("rejected");
    expect(TABS).toEqual(["pending", "active", "suspended", "rejected", "all"]);
  });
  it("?tab=ditolak and ?tab=semua open the Masjid tab", () => {
    expect(tabFromQuery("ditolak")).toEqual({ tab: "masjid", filter: "rejected" });
    expect(tabFromQuery("all")).toEqual({ tab: "masjid", filter: "all" });
    expect(tabQuery({ tab: "masjid", filter: "all" })).toBe("all");
  });
  it("actions per status (PRD §4.3)", () => {
    expect(actionsFor("pending")).toEqual(["reject", "approve"]);
    expect(actionsFor("active")).toEqual(["suspend"]);
    expect(actionsFor("suspended")).toEqual(["reactivate"]);
    expect(actionsFor("rejected")).toEqual(["reactivate"]);
  });
  it("reject and suspend need a reason", () => {
    expect(reasonError("reject", "  ")).toBe("platform.reasonRequired");
    expect(reasonError("suspend", "")).toBe("platform.reasonRequired");
    expect(reasonError("suspend", "x".repeat(501))).toBe("platform.reasonTooLong");
    expect(reasonError("reject", "Butiran tidak lengkap")).toBeNull();
    expect(reasonError("approve", "")).toBeNull();
    expect(reasonError("reactivate", "")).toBeNull();
  });
});

describe("header totals", () => {
  const list = [
    org({ status: "active", screens_total: 3, screens_online: 2, storage_bytes: 1_500_000 }),
    org({ status: "active", screens_total: 1, screens_online: 0, storage_bytes: 250_000 }),
    org({ status: "pending", storage_bytes: 20_000 }),
    org({ status: "pending" }),
    org({ status: "suspended", screens_total: 2, screens_online: 2, storage_bytes: 5_000 }),
    org({ status: "rejected" }),
  ];
  it("counts active, pending, screens of active masjids and all storage", () => {
    expect(totals(list)).toEqual({ active: 2, pending: 2, screensOnline: 2, screensTotal: 4, storageBytes: 1_775_000 });
  });
  it("counts per tab", () => {
    expect(countByTab(list)).toEqual({ pending: 2, active: 2, suspended: 1, rejected: 1, all: 6 });
  });
  it("empty list", () => {
    expect(totals([])).toEqual({ active: 0, pending: 0, screensOnline: 0, screensTotal: 0, storageBytes: 0 });
  });
});

describe("filterOrgs", () => {
  const a = org({ status: "pending", full_name: "Surau Al-Hidayah", district: "Petaling", created_at: "2026-10-19T00:00:00Z" });
  const b = org({ status: "pending", full_name: "Masjid Jamek", zone: "WLY01", state: "Wilayah Persekutuan", created_at: "2026-10-18T00:00:00Z", registrant_email: "ajk@jamek.my" });
  const c = org({ status: "active", full_name: "Masjid Aktif" });
  it("pending tab shows oldest first", () => {
    expect(filterOrgs([a, b, c], "pending", "").map((o) => o.id)).toEqual([b.id, a.id]);
  });
  it("searches name, area, zone and e-mail", () => {
    expect(filterOrgs([a, b, c], "pending", "hidayah").map((o) => o.id)).toEqual([a.id]);
    expect(filterOrgs([a, b, c], "pending", "wly01").map((o) => o.id)).toEqual([b.id]);
    expect(filterOrgs([a, b, c], "pending", "jamek.my").map((o) => o.id)).toEqual([b.id]);
    expect(filterOrgs([a, b, c], "active", "petaling")).toEqual([]);
  });
});

describe("formatBytes", () => {
  it("formats like Supabase usage (1000-based)", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(850)).toBe("850 B");
    expect(formatBytes(850_000, "en-MY")).toBe("850 KB");
    expect(formatBytes(12_400_000, "en-MY")).toBe("12.4 MB");
    expect(formatBytes(1_234_567_890, "en-MY")).toBe("1.2 GB");
    expect(formatBytes(-5)).toBe("0 B");
  });
});