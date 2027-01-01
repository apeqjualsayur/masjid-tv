import { describe, expect, it } from "vitest";
import {
  VIEW_KEY,
  contactHref,
  csvName,
  daysSince,
  filterOwnerOrgs,
  loadView,
  looksLikeEmail,
  nextSort,
  parseTags,
  saveView,
  searchOrgs,
  sortOrgs,
  toCsv,
  transferError,
  waDigits,
  zoneStateMismatch,
  type OwnerOrg,
} from "./model";

function org(over: Partial<OwnerOrg> = {}): OwnerOrg {
  return {
    id: "o1", kind: "masjid", full_name: "Masjid Al-Hidayah", short_name: "Al-Hidayah", state: "Selangor", district: "Petaling",
    zone: "SGR01", status: "active", status_reason: null, contact_phone: null, has_logo: false,
    created_at: "2026-12-01T00:00:00Z", reviewed_at: null, admins: [], last_admin_sign_in: null,
    screens_total: 0, screens_online: 0, slides_running: 0, slides_updated_at: null, themes: [], stale: false,
    duplicates: null, note: null, tags: [], ...over,
  };
}

describe("approval context", () => {
  it("days since registration, never negative", () => {
    const now = Date.parse("2027-01-01T12:00:00Z");
    expect(daysSince("2026-12-29T11:00:00Z", now)).toBe(3);
    expect(daysSince("2027-01-01T11:00:00Z", now)).toBe(0);
    expect(daysSince("2027-01-02T00:00:00Z", now)).toBe(0);
  });
  it("zone in another state than the chosen one", () => {
    expect(zoneStateMismatch("SGR01", "Selangor")).toBeNull();
    expect(zoneStateMismatch("JHR02", "Selangor")).toBe("Johor");
    expect(zoneStateMismatch("NOPE9", "Selangor")).toBeNull();
  });
});

describe("Hubungi", () => {
  it("Malaysian phone numbers become wa.me digits", () => {
    expect(waDigits("012-345 6789")).toBe("60123456789");
    expect(waDigits("+60 12 345 6789")).toBe("60123456789");
    expect(waDigits("12345")).toBeNull();
    expect(waDigits(null)).toBeNull();
    expect(waDigits("1-800-123-456")).toBeNull();
  });
  it("WhatsApp first, then e-mail to the admins, else nothing", () => {
    const wa = contactHref(org({ contact_phone: "0123456789" }), "Assalamualaikum, kami", "S");
    expect(wa).toBe("https://wa.me/60123456789?text=Assalamualaikum%2C%20kami");
    const mail = contactHref(org({ admins: [{ email: "a@x.my", last_sign_in_at: null }, { email: "b@x.my", last_sign_in_at: null }] }), "hi", "Masjid View");
    expect(mail).toBe("mailto:a%40x.my,b%40x.my?subject=Masjid%20View&body=hi");
    expect(contactHref(org(), "hi", "s")).toBeNull();
  });
});

describe("Jadual", () => {
  const a = org({ id: "a", full_name: "Masjid Bandar", created_at: "2026-10-01T00:00:00Z", screens_online: 2, screens_total: 2, status: "active" });
  const b = org({ id: "b", full_name: "Surau Ámbang", created_at: "2026-12-01T00:00:00Z", screens_online: 0, screens_total: 3, status: "pending", tags: ["perintis"] });
  const c = org({ id: "c", full_name: "Masjid Cahaya", created_at: "2026-11-01T00:00:00Z", status: "suspended", stale: false, admins: [{ email: "ajk@cahaya.my", last_sign_in_at: null }] });

  it("sorts by text (accents folded) and by date", () => {
    expect(sortOrgs([c, b, a], { key: "name", dir: "asc" }).map((o) => o.id)).toEqual(["a", "c", "b"]);
    expect(sortOrgs([a, b, c], { key: "created", dir: "desc" }).map((o) => o.id)).toEqual(["b", "c", "a"]);
    expect(sortOrgs([c, a, b], { key: "status", dir: "asc" }).map((o) => o.id)).toEqual(["b", "a", "c"]);
    expect(sortOrgs([b, c, a], { key: "screens", dir: "desc" }).map((o) => o.id)).toEqual(["a", "b", "c"]);
  });
  it("a new column starts descending for numbers and dates, ascending for text; same column flips", () => {
    expect(nextSort({ key: "name", dir: "asc" }, "name")).toEqual({ key: "name", dir: "desc" });
    expect(nextSort({ key: "name", dir: "asc" }, "screens")).toEqual({ key: "screens", dir: "desc" });
    expect(nextSort({ key: "screens", dir: "desc" }, "zone")).toEqual({ key: "zone", dir: "asc" });
  });
  it("search covers name, admin e-mail and tags; every word must match", () => {
    expect(searchOrgs([a, b, c], "ambang").map((o) => o.id)).toEqual(["b"]);
    expect(searchOrgs([a, b, c], "cahaya.my").map((o) => o.id)).toEqual(["c"]);
    expect(searchOrgs([a, b, c], "perintis").map((o) => o.id)).toEqual(["b"]);
    expect(searchOrgs([a, b, c], "masjid bandar").map((o) => o.id)).toEqual(["a"]);
    expect(searchOrgs([a, b, c], "  ")).toHaveLength(3);
  });
  it("status chip, Lapuk chip and search combine", () => {
    const s = org({ id: "s", stale: true });
    expect(filterOwnerOrgs([a, b, c, s], "all", false, "").map((o) => o.id)).toEqual(["a", "b", "c", "s"]);
    expect(filterOwnerOrgs([a, b, c, s], "active", false, "").map((o) => o.id)).toEqual(["a", "s"]);
    expect(filterOwnerOrgs([a, b, c, s], "all", true, "").map((o) => o.id)).toEqual(["s"]);
    expect(filterOwnerOrgs([a, b, c, s], "pending", true, "").map((o) => o.id)).toEqual([]);
  });
});

describe("CSV", () => {
  const o = org({ full_name: 'Masjid "Besar"', tags: ["a", "b"], admins: [{ email: "x@y.my", last_sign_in_at: null }], stale: true });
  it("BOM, CRLF, quoted cells; e-mails only when asked", () => {
    const csv = toCsv([o], false);
    expect(csv.startsWith("\ufeff")).toBe(true);
    expect(csv.split("\r\n")).toHaveLength(3);
    expect(csv).toContain('"Masjid ""Besar"""');
    expect(csv).not.toContain("x@y.my");
    expect(csv).not.toContain("emel_admin");
    const withMail = toCsv([o], true);
    expect(withMail).toContain('"emel_admin"');
    expect(withMail).toContain('"x@y.my"');
  });
  it("neutralises spreadsheet formulas", () => {
    expect(toCsv([org({ full_name: "=HYPERLINK(1)" })], false)).toContain(`"'=HYPERLINK(1)"`);
  });
  it("file name uses the Malaysian date", () => {
    expect(csvName(Date.parse("2026-12-31T17:00:00Z"))).toBe("masjid-view-2027-01-01.csv");
  });
});

describe("view toggle storage", () => {
  it("remembers the choice and survives blocked storage", () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(loadView(store)).toBe("kad");
    saveView(store, "jadual");
    expect(m.get(VIEW_KEY)).toBe("jadual");
    expect(loadView(store)).toBe("jadual");
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(loadView(blocked)).toBe("kad");
    expect(() => saveView(blocked, "jadual")).not.toThrow();
    expect(loadView(undefined)).toBe("kad");
  });
});

describe("notes and transfer", () => {
  it("tags: trimmed, lower case, unique, at most 8", () => {
    expect(parseTags(" Pilot, kampung,pilot ,, ")).toEqual(["pilot", "kampung"]);
    expect(parseTags("a,b,c,d,e,f,g,h,i,j")).toHaveLength(8);
    expect(parseTags("x".repeat(40))[0]).toHaveLength(30);
  });
  it("maps transfer_org errors", () => {
    expect(transferError("user_has_org")).toBe("user_has_org");
    expect(transferError('new row violates: org_full')).toBe("org_full");
    expect(transferError("network down")).toBe("other");
    expect(looksLikeEmail(" a@b.my ")).toBe(true);
    expect(looksLikeEmail("a@b")).toBe(false);
  });
});
