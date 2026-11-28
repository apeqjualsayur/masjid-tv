// senarai_ajk in every theme and area (contract rule 27, 80-PRD §3.3).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildDisplayState, parseLocalDateTime, THEME_IDS, type LayoutKey, type ThemeId } from "@/core";
import { CONFIG, dayTimes } from "@/core/__fixtures__/sgr01-2026-10";
import { SAMPLE_FIELDS, previewSlide, withLive, type SlideView } from "@/templates";
import { ajkBasePx } from "./shared/ajk";
import { getTheme } from "./registry";
import { ThemeView } from "./ThemeView";

const state = (layout: LayoutKey, lite = false) =>
  buildDisplayState({
    at: parseLocalDateTime("2026-10-17T10:00:00")!,
    today: dayTimes(17),
    tomorrowImsak: dayTimes(18).times.imsak,
    tomorrowSubuh: dayTimes(18).times.subuh,
    clock24h: false,
    showArabic: true,
    ticker: [],
    lite,
    masjid: { fullName: "Masjid Al-Hidayah Taman Contoh", shortName: "Al-Hidayah" },
    modeConfig: CONFIG,
    layout,
  });
const slide = (n: 1 | 5 | 6 | 10, highlightFirst = true): SlideView => {
  const base = n === 10 ? previewSlide("senarai_ajk") : previewSlide(`senarai_ajk-${n}` as "senarai_ajk-1");
  const fields = { ...(base as { fields: object }).fields, highlightFirst };
  return withLive({ kind: "template", template: "senarai_ajk", fields } as SlideView, 0, false);
};
const render = (id: ThemeId, layout: LayoutKey, sl: SlideView, lite = false) =>
  renderToStaticMarkup(<ThemeView theme={getTheme(id).theme} s={state(layout, lite)} layout={layout} slide={sl} slideKey="k" />);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe.each(THEME_IDS)("%s", (id) => {
  for (const layout of ["bottom", "side", "poster"] as const) {
    for (const n of [1, 5, 6, 10] as const) {
      it(`${layout}: ${n} member(s) → ${n > 5 ? 2 : 1} column(s), first entry highlighted`, () => {
        const html = render(id, layout, slide(n));
        expect(html).toContain(`data-ajk="${n}"`);
        expect(html).toContain(`data-ajk-cols="${n > 5 ? 2 : 1}"`);
        expect(html.match(/data-ajk-entry="lead"/g)).toHaveLength(1);
        expect(html.match(/data-ajk-entry=""/g) ?? []).toHaveLength(n - 1);
        const t = text(html);
        expect(t).toContain("Ahli Jawatankuasa Masjid Al-Hidayah");
        expect(t).toContain("Sesi 2025–2027");
        expect(t).toContain("Hj. Ahmad Zaki bin Ismail");
      });
    }
  }

  it("contacts only for members with Papar di TV, phone in Malaysian format", () => {
    const t = text(render(id, "bottom", slide(10)));
    expect(t).toContain("012-345 6789"); // Pengerusi
    expect(t).toContain("019-876 5432 · setiausaha@contoh.my");
    expect(t).toContain("bendahari@contoh.my");
    expect(text(render(id, "bottom", slide(10))).match(/data-ajk-contact/g)).toBeNull(); // attribute, not text
    expect(render(id, "bottom", slide(10)).match(/data-ajk-contact/g)).toHaveLength(3);
  });

  it("highlightFirst off: no lead entry", () => {
    expect(render(id, "bottom", slide(6, false))).not.toContain('data-ajk-entry="lead"');
  });

  it("lite: no shadow or blur in the body", () => {
    const html = render(id, "bottom", slide(10), true);
    const body = html.slice(html.indexOf("data-ajk="));
    expect(body).not.toMatch(/backdrop-filter|filter:blur|text-shadow/);
  });
});

it("the smallest line (position, contact) starts at ≥ 18 px in every area and count", () => {
  for (const area of ["wide", "tall"] as const) for (const n of [1, 6]) expect(ajkBasePx(area, n) * 0.6).toBeGreaterThanOrEqual(18);
});

it("the sample has 10 members, 3 of them with contact details", () => {
  const ms = SAMPLE_FIELDS.senarai_ajk.members;
  expect(ms).toHaveLength(10);
  expect(ms.filter((m) => m.phone || m.email)).toHaveLength(3);
});
