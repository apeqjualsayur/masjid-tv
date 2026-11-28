// Senarai AJK rules (80-PRD §3.1, D2): the same checks as the DB's valid_ajk, the phone format, and
// the text the TV shows.
import { describe, expect, it } from "vitest";
import { ajkContactsCrowded, ajkLive, ajkNamesTooLong, formatPhoneMy, validateAjk, type AjkMember } from "./ajk";
import { templateLive } from "./template-live";

const m = (name: string, position = "AJK", extra: Partial<AjkMember> = {}): AjkMember => ({ name, position, ...extra });
const CONSENT = { at: "2026-11-28T10:00:00+08:00" };

describe("validateAjk (mirrors valid_ajk)", () => {
  it("1–10 members; 0 and 11 are rejected", () => {
    expect(validateAjk({ members: [m("Ahmad")] })).toEqual({});
    expect(validateAjk({ members: Array.from({ length: 10 }, (_, i) => m(`Ahli ${i + 1}`)) })).toEqual({});
    expect(validateAjk({ members: [] }).members).toBe("members.count");
    expect(validateAjk({ members: Array.from({ length: 11 }, (_, i) => m(`Ahli ${i + 1}`)) }).members).toBe("members.count");
    expect(validateAjk({}).members).toBe("members.count");
  });

  it("lengths: name 2–60 (trimmed), position 1–40, gelaran ≤ 20, title ≤ 60, sesi ≤ 40", () => {
    expect(validateAjk({ members: [m(" A ")] })["members.0.name"]).toBe("name.length");
    expect(validateAjk({ members: [m("")] })["members.0.name"]).toBe("name.required");
    expect(validateAjk({ members: [m("x".repeat(61))] })["members.0.name"]).toBe("name.length");
    expect(validateAjk({ members: [m("Ahmad", " ")] })["members.0.position"]).toBe("position.required");
    expect(validateAjk({ members: [m("Ahmad", "x".repeat(41))] })["members.0.position"]).toBe("position.tooLong");
    expect(validateAjk({ members: [m("Ahmad", "AJK", { title: "x".repeat(21) })] })["members.0.title"]).toBe("memberTitle.tooLong");
    expect(validateAjk({ title: "x".repeat(61), sesi: "y".repeat(41), members: [m("Ahmad")] })).toEqual({ title: "title.tooLong", sesi: "sesi.tooLong" });
  });

  it("phone ^\\+?[0-9 -]{7,20}$ and a simple e-mail shape", () => {
    const ok = (phone: string) => validateAjk({ contactConsent: CONSENT, members: [m("Ahmad", "AJK", { phone })] })["members.0.phone"];
    expect(ok("012-345 6789")).toBeUndefined();
    expect(ok("+60123456789")).toBeUndefined();
    expect(ok("012345")).toBe("phone.format"); // too short
    expect(ok("012-ABC-6789")).toBe("phone.format");
    expect(ok("+60 12 345 6789 00000000")).toBe("phone.format"); // too long
    const mail = (email: string) => validateAjk({ contactConsent: CONSENT, members: [m("Ahmad", "AJK", { email })] })["members.0.email"];
    expect(mail("a@b.my")).toBeUndefined();
    expect(mail("a@b")).toBe("email.format");
    expect(mail("a b@c.my")).toBe("email.format");
  });

  it("PDPA: any phone or e-mail needs contactConsent, even when not shown on the TV", () => {
    const f = { members: [m("Ahmad", "Pengerusi", { phone: "0123456789", showContact: false })] };
    expect(validateAjk(f).contactConsent).toBe("consent.required");
    expect(validateAjk({ ...f, contactConsent: CONSENT })).toEqual({});
    expect(validateAjk({ members: [m("Ahmad")] }).contactConsent).toBeUndefined();
  });
});

describe("formatPhoneMy", () => {
  it.each([
    ["0123456789", "012-345 6789"],
    ["012 345 6789", "012-345 6789"],
    ["01123456789", "011-2345 6789"],
    ["+60123456789", "+60 12-345 6789"],
    ["60198765432", "+60 19-876 5432"],
    ["03-6201 1234", "03-6201 1234"], // a landline: as typed
    [" 012-345 6789 ", "012-345 6789"],
  ])("%s → %s", (raw, out) => expect(formatPhoneMy(raw)).toBe(out));
});

describe("ajkLive (the TV text)", () => {
  const f = {
    title: "Ahli Jawatankuasa Masjid Al-Hidayah",
    sesi: "Sesi 2025–2027",
    contactConsent: CONSENT,
    members: [
      m("Ahmad Zaki", "Pengerusi", { title: "Hj.", phone: "0123456789", email: "zaki@contoh.my", showContact: true }),
      m("Hafiz", "Setiausaha", { phone: "0198765432" }), // contact saved but not shown
      m("Kamarul", "Bendahari", { showContact: true }), // shown, but nothing to show
    ],
  };

  it("gelaran + nama, position, and a contact line only with Papar di TV", () => {
    const l = ajkLive(f);
    expect(l).toEqual({
      title: "Ahli Jawatankuasa Masjid Al-Hidayah",
      sesi: "Sesi 2025–2027",
      highlightFirst: true,
      members: [
        { position: "Pengerusi", name: "Hj. Ahmad Zaki", contact: "012-345 6789 · zaki@contoh.my" },
        { position: "Setiausaha", name: "Hafiz" },
        { position: "Bendahari", name: "Kamarul" },
      ],
    });
  });

  it("defaults: title 'Ahli Jawatankuasa', highlightFirst on unless false", () => {
    expect(ajkLive({ members: [m("Ahmad")] })).toMatchObject({ title: "Ahli Jawatankuasa", highlightFirst: true });
    expect(ajkLive({ members: [m("Ahmad")], highlightFirst: false }).highlightFirst).toBe(false);
    expect(templateLive("senarai_ajk", f, 0)?.ajk?.members).toHaveLength(3);
  });

  it("long-name warning: > 30 characters with 6+ members, > 50 with up to 5", () => {
    const long = m("Mohd Khairul Anuar bin Abdul Rahman", "Nazir", { title: "Tuan Hj." }); // 44 characters with gelaran
    expect(ajkNamesTooLong({ members: [long] })).toBe(false);
    expect(ajkNamesTooLong({ members: [long, ...Array.from({ length: 5 }, (_, i) => m(`Ahli ${i}`))] })).toBe(true);
    // 6+ members with more than 5 contacts on the TV
    const withContact = (n: number) => Array.from({ length: 8 }, (_, i) => m(`Ahli ${i}`, "AJK", i < n ? { phone: "0123456789", showContact: true } : {}));
    expect(ajkContactsCrowded({ members: withContact(5) })).toBe(false);
    expect(ajkContactsCrowded({ members: withContact(6) })).toBe(true);
    expect(ajkNamesTooLong({ members: withContact(6) })).toBe(false);
  });
});
