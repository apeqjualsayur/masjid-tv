import { describe, expect, it } from "vitest";
import { FRESH_MS, HELD_TEXT, autoApproved, decisionEmail, heldText, escapeHtml, mayNotify, mayNotifyTicket, ownerEmail, ticketRef, ticketReplyEmail, type OrgForEmail, type TicketForEmail } from "./email";

const NOW = Date.parse("2026-10-22T10:00:00Z");
const org = (over: Partial<OrgForEmail> = {}): OrgForEmail => ({
  id: "org-1", kind: "surau", full_name: "Surau Al-Hidayah <Taman & Melati>", short_name: "Al-Hidayah",
  state: "Selangor", district: "Gombak", zone: "SGR01", contact_phone: "012-345 6789",
  status: "pending", status_reason: null, created_by: "user-r", created_at: "2026-10-22T09:55:00Z", reviewed_at: null, ...over,
});

describe("mayNotify", () => {
  it("registered: only the registrant, while pending, within 15 minutes", () => {
    expect(mayNotify("registered", org(), "user-r", false, NOW)).toEqual({ ok: true });
    expect(mayNotify("registered", org(), "someone-else", true, NOW)).toMatchObject({ ok: false, status: 403 });
    expect(mayNotify("registered", org({ status: "active" }), "user-r", false, NOW)).toMatchObject({ ok: false, error: "not_pending" });
    expect(mayNotify("registered", org({ created_at: new Date(NOW - FRESH_MS - 1000).toISOString() }), "user-r", false, NOW)).toMatchObject({ ok: false, error: "too_old" });
  });
  it("reviewed: only a platform owner, after approve or reject, within 15 minutes", () => {
    const approved = org({ status: "active", reviewed_at: "2026-10-22T09:59:00Z" });
    expect(mayNotify("reviewed", approved, "owner", true, NOW)).toEqual({ ok: true });
    expect(mayNotify("reviewed", approved, "user-r", false, NOW)).toMatchObject({ ok: false, status: 403 });
    expect(mayNotify("reviewed", org({ status: "rejected", reviewed_at: "2026-10-22T09:59:00Z" }), "owner", true, NOW)).toEqual({ ok: true });
    expect(mayNotify("reviewed", org({ status: "suspended", reviewed_at: "2026-10-22T09:59:00Z" }), "owner", true, NOW)).toMatchObject({ ok: false, error: "not_decided" });
    expect(mayNotify("reviewed", org({ status: "active", reviewed_at: "2026-10-22T08:00:00Z" }), "owner", true, NOW)).toMatchObject({ ok: false, error: "too_old" });
    expect(mayNotify("reviewed", org({ status: "active" }), "owner", true, NOW)).toMatchObject({ ok: false, error: "too_old" });
  });
});

describe("e-mail content", () => {
  it("escapes user text in HTML", () => {
    expect(escapeHtml(`<a href="x">&'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
    const mail = ownerEmail(org(), "ajk@example.com", ["owner@example.com"], "https://masjidview.my");
    expect(mail.html).toContain("Surau Al-Hidayah &lt;Taman &amp; Melati&gt;");
    expect(mail.html).not.toContain("<Taman");
  });
  it("owner e-mail: details, platform link, one send per org", () => {
    const mail = ownerEmail(org(), "ajk@example.com", ["owner@example.com"], "https://masjidview.my");
    expect(mail.to).toEqual(["owner@example.com"]);
    expect(mail.subject).toBe("Pendaftaran baharu: Surau Al-Hidayah <Taman & Melati>");
    expect(mail.text).toContain("Lokasi: Gombak, Selangor · SGR01");
    expect(mail.text).toContain("Didaftar oleh: ajk@example.com");
    expect(mail.html).toContain("https://masjidview.my/admin/platform/");
    expect(mail.idempotencyKey).toBe("registered-org-1");
  });
  it("approval e-mail in BM and English", () => {
    const o = org({ status: "active", reviewed_at: "2026-10-22T09:59:00Z" });
    const ms = decisionEmail(o, "ajk@example.com", "ms", "https://masjidview.my");
    expect(ms.subject).toBe("Surau Al-Hidayah <Taman & Melati> telah diluluskan");
    expect(ms.text).toContain("masjidview.my/tv");
    expect(ms.html).toContain("https://masjidview.my/admin/");
    const en = decisionEmail(o, "ajk@example.com", "en", "https://masjidview.my");
    expect(en.subject).toBe("Surau Al-Hidayah <Taman & Melati> has been approved");
    expect(en.idempotencyKey).toBe("reviewed-org-1-active-2026-10-22T09:59:00Z");
  });
  it("rejection e-mail carries the reason, escaped", () => {
    const o = org({ status: "rejected", status_reason: "Butiran <tidak> lengkap", reviewed_at: "2026-10-22T09:59:00Z" });
    const mail = decisionEmail(o, "ajk@example.com", "ms", "https://masjidview.my");
    expect(mail.subject).toBe("Pendaftaran Surau Al-Hidayah <Taman & Melati> tidak diluluskan");
    expect(mail.text).toContain("Sebab: Butiran <tidak> lengkap");
    expect(mail.html).toContain("Sebab: Butiran &lt;tidak&gt; lengkap");
    expect(mail.to).toEqual(["ajk@example.com"]);
  });
});
describe("ticket_reply", () => {
  const ticket = (over: Partial<TicketForEmail> = {}): TicketForEmail => ({ id: 123, owner_reply: "Sila <cuba> semula & maklumkan.", replied_at: "2026-10-22T09:58:00Z", user_id: "user-r", ...over });
  it("only a platform owner, for a reply set in the last 15 minutes", () => {
    expect(mayNotifyTicket(ticket(), true, NOW)).toEqual({ ok: true });
    expect(mayNotifyTicket(ticket(), false, NOW)).toMatchObject({ ok: false, status: 403 });
    expect(mayNotifyTicket(ticket({ owner_reply: "  " }), true, NOW)).toMatchObject({ ok: false, error: "no_reply" });
    expect(mayNotifyTicket(ticket({ user_id: null }), true, NOW)).toMatchObject({ ok: false, error: "no_user" });
    expect(mayNotifyTicket(ticket({ replied_at: "2026-10-22T09:00:00Z" }), true, NOW)).toMatchObject({ ok: false, error: "too_old" });
    expect(mayNotifyTicket(ticket({ replied_at: null }), true, NOW)).toMatchObject({ ok: false, error: "too_old" });
  });
  it("BM and EN subject, escaped reply, link to Tiket saya, one send per reply", () => {
    const ms = ticketReplyEmail(ticket(), "ajk@example.com", "ms", "https://masjidview.my");
    expect(ticketRef(123)).toBe("MV-000123");
    expect(ms.subject).toBe("Balasan tiket MV-000123");
    expect(ms.to).toEqual(["ajk@example.com"]);
    expect(ms.html).toContain("Sila &lt;cuba&gt; semula &amp; maklumkan.");
    expect(ms.html).toContain("https://masjidview.my/admin/tiket/");
    expect(ms.text).toContain("Sila <cuba> semula & maklumkan.");
    expect(ms.idempotencyKey).toBe("ticket-reply-123-2026-10-22T09:58:00Z");
    const en = ticketReplyEmail(ticket(), "ajk@example.com", "en", "https://masjidview.my");
    expect(en.subject).toBe("Reply to ticket MV-000123");
    expect(en.text).toContain("My tickets");
  });
});

describe("auto-approval (_specs/95 §12.3)", () => {
  const auto = org({ status: "active", reviewed_at: "2026-10-22T09:55:00Z", reviewed_by: null });
  it("registered: also allowed for an org approved automatically, still only the registrant within 15 minutes", () => {
    expect(autoApproved(auto)).toBe(true);
    expect(mayNotify("registered", auto, "user-r", false, NOW)).toEqual({ ok: true });
    expect(mayNotify("registered", auto, "someone-else", false, NOW)).toMatchObject({ ok: false, status: 403 });
    expect(mayNotify("registered", { ...auto, created_at: new Date(NOW - FRESH_MS - 1000).toISOString() }, "user-r", false, NOW)).toMatchObject({ ok: false, error: "too_old" });
  });
  it("approved by the owner is not 'automatic' and cannot trigger 'registered'", () => {
    const byOwner = { ...auto, reviewed_by: "owner" };
    expect(autoApproved(byOwner)).toBe(false);
    expect(mayNotify("registered", byOwner, "user-r", false, NOW)).toMatchObject({ ok: false, error: "not_pending" });
    expect(mayNotify("registered", org({ status: "suspended", reviewed_at: "2026-10-22T09:55:00Z", reviewed_by: null }), "user-r", false, NOW)).toMatchObject({ ok: false, error: "not_pending" });
  });
  it("owner e-mail says approved automatically", () => {
    const mail = ownerEmail(auto, "ajk@example.com", ["owner@example.com"], "https://masjidview.my", null);
    expect(mail.subject).toBe("Masjid baharu (diluluskan automatik): Surau Al-Hidayah <Taman & Melati>");
    expect(mail.text).toContain("Masjid baharu diluluskan automatik");
    expect(mail.html).toContain("Baru didaftar");
    expect(mail.text).not.toContain("Sebab menunggu");
  });
  it("owner e-mail when held: today's subject plus the reason", () => {
    const mail = ownerEmail(org(), "ajk@example.com", ["owner@example.com"], "https://masjidview.my", "duplicate");
    expect(mail.subject).toBe("Pendaftaran baharu: Surau Al-Hidayah <Taman & Melati>");
    expect(mail.text).toContain("Pendaftaran baharu menunggu kelulusan");
    expect(mail.text).toContain("Sebab menunggu: Mungkin sama dengan masjid lain di zon yang sama");
    for (const h of ["off", "zone_state", "daily_max"] as const) expect(ownerEmail(org(), null, ["o@x"], "https://m", h).text).toContain(HELD_TEXT[h]);
    expect(ownerEmail(org(), null, ["o@x"], "https://m", "weird").text).not.toContain("Sebab menunggu");
    expect(heldText(null)).toBeNull();
  });
  it("registrant gets the approved e-mail with the TV steps", () => {
    const mail = decisionEmail(auto, "ajk@example.com", "ms", "https://masjidview.my");
    expect(mail.subject).toContain("telah diluluskan");
    expect(mail.text).toContain("masjidview.my/tv");
  });
});
