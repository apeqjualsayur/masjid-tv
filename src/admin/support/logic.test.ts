import { describe, expect, it } from "vitest";
import {
  browserLabel,
  buildContext,
  byCategory,
  filterArg,
  githubMarkdown,
  messageError,
  redact,
  screenStatusText,
  submitErrorKey,
  supportWaUrl,
  ticketFormErrors,
  ticketPatch,
  ticketRef,
  toTicketForm,
  type OwnerTicket,
} from "./logic";

const NOW = Date.parse("2027-01-01T10:00:00Z");
const ticket = (over: Partial<OwnerTicket> = {}): OwnerTicket => ({
  id: 123,
  ref: "MV-000123",
  category: "masalah_tv",
  message: "TV tak keluar waktu. Hubungi saya di ali@example.com atau 012-345 6789.",
  context: { page: "/admin/skrin/", web_version: "1.4.0", browser: "Chrome 120 · Android", lang: "ms", app_version: "apk 1.2.0", screen_status: "offline 3 h" },
  status: "baru",
  contact_ok: true,
  owner_reply: null,
  owner_note: null,
  github_issue: null,
  created_at: "2026-12-31T08:00:00Z",
  updated_at: "2026-12-31T08:00:00Z",
  resolved_at: null,
  org_id: "org-1",
  org: "Al-Hidayah",
  user_email: "ali@example.com",
  screen_id: "scr-1",
  screen: "TV Dewan Solat",
  screen_last_seen: "2027-01-01T07:00:00Z",
  ...over,
});

describe("Lapor masalah", () => {
  it("ticketRef pads like the database", () => {
    expect(ticketRef(123)).toBe("MV-000123");
    expect(ticketRef(1234567)).toBe("MV-1234567");
  });
  it("message: 10 to 2000 characters after trimming", () => {
    expect(messageError("   ")).toBe("support.err.empty");
    expect(messageError(" tak jalan ")).toBe("support.err.short");
    expect(messageError("TV tak jalan")).toBeNull();
    expect(messageError("a".repeat(2000))).toBeNull();
    expect(messageError("a".repeat(2001))).toBe("support.err.long");
  });
  it("server errors map to friendly keys", () => {
    expect(submitErrorKey(null)).toBeNull();
    expect(submitErrorKey({ message: "too_many_tickets", code: "P0001" })).toBe("support.err.tooMany");
    expect(submitErrorKey({ message: "bad_screen", code: "P0001" })).toBe("support.err.badScreen");
    expect(submitErrorKey({ message: 'new row violates check constraint "support_tickets_message_check"', code: "23514" })).toBe("support.err.short");
    expect(submitErrorKey({ message: "TypeError: Failed to fetch" })).toBe("support.err.network");
    expect(submitErrorKey({ message: "boom" })).toBe("support.err.generic");
  });
  it("browser label: name, major version and OS only", () => {
    expect(browserLabel("Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.230 Mobile Safari/537.36")).toBe("Chrome 120 · Android");
    expect(browserLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1")).toBe("Safari 17 · iOS");
    expect(browserLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.2210.91")).toBe("Edge 120 · Windows");
    expect(browserLabel("Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36")).toBe("Samsung Internet 23 · Android");
    expect(browserLabel("")).toBe("?");
  });
  it("context: only the allowed keys, screen keys only with a screen, each ≤ 200 characters", () => {
    const base = { page: "/admin/utama/", webVersion: "1.4.0", browser: "Chrome 120 · Android", lang: "ms" };
    expect(buildContext(base)).toEqual({ page: "/admin/utama/", web_version: "1.4.0", browser: "Chrome 120 · Android", lang: "ms" });
    expect(buildContext({ ...base, screen: { appVersion: null, status: "online" } })).toMatchObject({ app_version: "-", screen_status: "online" });
    expect(buildContext({ ...base, page: "/x".repeat(300) }).page).toHaveLength(200);
  });
  it("screen status text", () => {
    expect(screenStatusText({ kind: "online" })).toBe("online");
    expect(screenStatusText({ kind: "never" })).toBe("never");
    expect(screenStatusText({ kind: "offline", forMs: 20 * 60_000 })).toBe("offline 20 min");
    expect(screenStatusText({ kind: "offline", forMs: 3 * 3_600_000 })).toBe("offline 3 h");
    expect(screenStatusText({ kind: "offline", forMs: 5 * 86_400_000 })).toBe("offline 5 d");
  });
  it("WhatsApp link: Malaysian number, text prefilled; nothing when unset", () => {
    expect(supportWaUrl(undefined, "x")).toBeNull();
    expect(supportWaUrl("", "x")).toBeNull();
    expect(supportWaUrl("123", "x")).toBeNull();
    expect(supportWaUrl("012-345 6789", "Salam, Al-Hidayah")).toBe("https://wa.me/60123456789?text=Salam%2C%20Al-Hidayah");
    expect(supportWaUrl("+60 12-345 6789", "x")).toBe("https://wa.me/60123456789?text=x");
  });
});

describe("owner inbox", () => {
  it("filters: open by default, semua = every status", () => {
    expect(filterArg("open")).toBe("open");
    expect(filterArg("selesai")).toBe("selesai");
    expect(filterArg("semua")).toBeNull();
    const list = [ticket(), ticket({ id: 2, category: "soalan" })];
    expect(byCategory(list, "all")).toHaveLength(2);
    expect(byCategory(list, "soalan").map((x) => x.id)).toEqual([2]);
  });
  it("form: only changed fields are sent; empty → null; # allowed in the issue number", () => {
    const t = ticket({ owner_note: "nota", github_issue: 5 });
    const f = toTicketForm(t);
    expect(f).toEqual({ status: "baru", reply: "", note: "nota", github: "5" });
    expect(ticketPatch(t, f)).toEqual({});
    expect(ticketPatch(t, { ...f, status: "dalam_tindakan", reply: "  Sedang disemak.  " })).toEqual({ status: "dalam_tindakan", owner_reply: "Sedang disemak." });
    expect(ticketPatch(t, { ...f, note: " ", github: "" })).toEqual({ owner_note: null, github_issue: null });
    expect(ticketPatch(t, { ...f, github: "#42" })).toEqual({ github_issue: 42 });
  });
  it("form errors", () => {
    const f = toTicketForm(ticket());
    expect(ticketFormErrors(f)).toEqual({});
    expect(ticketFormErrors({ ...f, github: "abc" })).toEqual({ github: "platform.sokongan.err.github" });
    expect(ticketFormErrors({ ...f, github: "0" })).toEqual({ github: "platform.sokongan.err.github" });
    expect(ticketFormErrors({ ...f, reply: "a".repeat(2001) })).toEqual({ reply: "platform.sokongan.err.long" });
  });
  it("redact removes e-mails and phone numbers, keeps short numbers", () => {
    expect(redact("Emel ali.b@example.com.my, tel 012-345 6789 atau +60 12 345 6789")).toBe("Emel [emel], tel [telefon] atau [telefon]");
    expect(redact("Versi 1.4.0, skrin 2, tahun 2027")).toBe("Versi 1.4.0, skrin 2, tahun 2027");
  });
  it("GitHub Markdown: category, message, context, zone, screen status; no e-mails, phones or names", () => {
    const md = githubMarkdown(ticket(), "SGR01", NOW);
    expect(md).toContain("**MV-000123** · TV problem");
    expect(md).toContain("> TV tak keluar waktu.");
    expect(md).toContain("| browser | Chrome 120 · Android |");
    expect(md).toContain("| zone | SGR01 |");
    expect(md).toContain("| screen | offline 3 h |");
    expect(md).not.toContain("ali@example.com");
    expect(md).not.toContain("012-345");
    expect(md).not.toContain("Al-Hidayah");
    expect(md).not.toContain("TV Dewan Solat");
    expect(githubMarkdown(ticket({ screen_id: null, context: {} }), null, NOW)).toContain("| screen | - |");
  });
});
