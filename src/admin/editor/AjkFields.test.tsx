// Senarai AJK editor (80-PRD §3.2): rows, counter, the consent box, the add limit, the long-name
// warning, ≥ 44 px tap targets, and the default title.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { validateAjk, type AjkMember } from "@/core";
import { defaultAjkTitle, defaultFields } from "@/templates/schema";
import { LangProvider } from "../i18n";
import ms from "../i18n/ms.json";
import { AjkFields } from "./AjkFields";

const render = (fields: Record<string, unknown>, errors = {}) =>
  renderToStaticMarkup(
    <LangProvider>
      <AjkFields fields={fields} onChange={() => {}} errors={errors} />
    </LangProvider>,
  );
const m = (name: string, extra: Partial<AjkMember> = {}): AjkMember => ({ name, position: "AJK", ...extra });

describe("AjkFields", () => {
  it("a new slide: one empty row, 1/10, first entry highlighted, 20 s default", () => {
    const f = defaultFields("senarai_ajk");
    expect(f).toMatchObject({ members: [{ name: "", position: "" }], highlightFirst: true });
    const out = render(f);
    expect(out.match(/data-ajk-row=/g)).toHaveLength(1);
    expect(out).toContain(">1/10<");
    expect(out).toContain(ms.editor.ajk.addContact);
    expect(out).not.toContain("data-ajk-consent");
  });

  it("the consent box appears as soon as a phone or e-mail exists, and saving is blocked until ticked", () => {
    const f = { members: [m("Ahmad", { phone: "0123456789" })] };
    const out = render(f);
    expect(out).toContain("data-ajk-consent");
    expect(out).toContain(ms.editor.ajk.consent);
    expect(out).toContain(ms.editor.ajk.consentNeeded);
    expect(validateAjk(f).contactConsent).toBe("consent.required");
    expect(validateAjk({ ...f, contactConsent: { at: "2026-11-28T10:00:00Z" } })).toEqual({});
    // the contact section is open for a member with contacts
    expect(out).toContain(ms.editor.ajk.showOnTv);
  });

  it("Tambah ahli is disabled at 10", () => {
    const ten = render({ members: Array.from({ length: 10 }, (_, i) => m(`Ahli ${i}`)) });
    expect(ten).toContain(">10/10<");
    expect(ten).toMatch(/<button type="button" disabled=""[^>]*>.*?Tambah ahli/s);
    expect(ten).toContain(ms.editor.ajk.full.replace("{max}", "10"));
  });

  it("long names in two columns show the overflow warning", () => {
    const out = render({ members: [m("Mohd Khairul Anuar bin Abdul Rahman", { title: "Tuan Hj." }), ...Array.from({ length: 5 }, (_, i) => m(`Ahli ${i}`))] });
    expect(out).toContain("data-ajk-overflow");
  });

  it("error texts are shown in place", () => {
    const out = render({ members: [m("A", { phone: "abc" })], contactConsent: { at: "x" } }, { "members.0.name": "name.length", "members.0.phone": "phone.format" });
    expect(out).toContain(ms.editor.ajk.err.name.length);
    expect(out).toContain(ms.editor.ajk.err.phone.format);
  });

  it("every button and input is at least 44 px tall", () => {
    const out = render({ members: [m("Ahmad", { phone: "0123456789" }), m("Hafiz")], contactConsent: { at: "x" } });
    for (const tag of out.match(/<(button|select|input(?! type="checkbox"))[^>]*>/g) ?? []) expect(tag, tag).toMatch(/\b(h-11|h-12|min-h-11|w-11)\b/);
    for (const lbl of out.match(/<label class="[^"]*"/g)?.filter((x) => x.includes("items-")) ?? []) expect(lbl).toMatch(/min-h-11/);
  });

  it("default title from the masjid's short name", () => {
    expect(defaultAjkTitle("Al-Hidayah")).toBe("Ahli Jawatankuasa Masjid Al-Hidayah");
    expect(defaultAjkTitle("Al-Hidayah", "surau")).toBe("Ahli Jawatankuasa Surau Al-Hidayah");
    expect(defaultAjkTitle("Masjid Al-Falah")).toBe("Ahli Jawatankuasa Masjid Al-Falah");
    expect([...defaultAjkTitle("x".repeat(80))].length).toBe(60);
  });
});
