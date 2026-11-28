// Recurring kuliah in every theme and area (contract rule 26, 80-PRD §4.4–§4.5).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildDisplayState, localToEpoch, parseLocalDateTime, THEME_IDS, type LayoutKey, type PrayerLookup, type ThemeId } from "@/core";
import { CONFIG, dayTimes } from "@/core/__fixtures__/sgr01-2026-10";
import { previewSlide, withLive, type RecurringPreviewKey, type SlideView } from "@/templates";
import { getTheme } from "./registry";
import { ThemeView } from "./ThemeView";

const PRAYER: PrayerLookup = (d) => {
  const [y, m, day] = d.split("-").map(Number);
  return { maghrib: localToEpoch(y, m, day, 19, 10) };
};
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
const slide = (key: RecurringPreviewKey, when: string): SlideView =>
  withLive(previewSlide(key), parseLocalDateTime(when)!, false, { prayerForDate: PRAYER, modeSettings: CONFIG });
const render = (id: ThemeId, layout: LayoutKey, sl: SlideView, lite = false) =>
  renderToStaticMarkup(<ThemeView theme={getTheme(id).theme} s={state(layout, lite)} layout={layout} slide={sl} slideKey="k" />);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe.each(THEME_IDS)("%s", (id) => {
  for (const layout of ["bottom", "side", "poster"] as const) {
    it(`${layout}: 3 days before → Jadual, Selepas Maghrib + ≈ clock, next session, Lagi 3 hari`, () => {
      const html = render(id, layout, slide("kuliah-berulang", "2026-11-27T10:00"));
      const t = text(html);
      expect(t).toContain("Setiap Isnin");
      expect(t).toContain("Selepas Maghrib");
      expect(html).toMatch(/data-approx="[^"]*"[^>]*>≈ \d+:\d\d malam</);
      expect(t).toContain("Sesi seterusnya: Isnin, 30 Nov");
      expect(t).toContain("Lagi 3 hari");
      expect(t).toContain("Tafsir Surah Al-Kahfi");
      expect(t).not.toContain("Tarikh");
    });

    it(`${layout}: the day before → "Esok · Selepas Maghrib", no next-session line`, () => {
      const html = render(id, layout, slide("kuliah-berulang", "2026-11-29T10:00"));
      expect(text(html)).toContain("Esok · Selepas Maghrib");
      expect(html).not.toContain("data-next-session");
    });

    it(`${layout}: occurrence batal → stamp naming the session + next session`, () => {
      const t = text(render(id, layout, slide("kuliah-berulang-batal", "2026-11-30T10:00")));
      expect(t).toContain("DIBATALKAN");
      expect(t).toContain("Sesi Isnin, 30 Nov dibatalkan");
      expect(t).toContain("Sesi seterusnya: Isnin, 7 Dis");
    });

    it(`${layout}: occurrence tangguh → old date struck, new date`, () => {
      const html = render(id, layout, slide("kuliah-berulang-tangguh", "2026-11-30T10:00"));
      expect(html).toMatch(/<s [^>]*>Isnin, 30 Nov · Selepas Maghrib<\/s>/);
      expect(text(html)).toContain("Tarikh baru: Rabu, 2 Dis · 8:45 malam");
    });

    it(`${layout}: series tangguh → "Sehingga diberitahu kelak", no next session, no countdown`, () => {
      const html = render(id, layout, slide("kuliah-berulang-siri", "2026-11-29T10:00"));
      expect(text(html)).toContain("Sehingga diberitahu kelak");
      expect(text(html)).not.toContain("Sesi seterusnya");
      expect(html).not.toContain("data-countdown");
    });
  }

  it("all recurring text is at least 18 px; lite adds no shadow or blur", () => {
    const html = render(id, "bottom", slide("kuliah-berulang", "2026-11-27T10:00"), true);
    for (const m of html.matchAll(/data-(?:next-session|countdown)[^>]*font-size:(\d+)px/g)) expect(Number(m[1])).toBeGreaterThanOrEqual(18);
    const approx = /font-size:(\d+)px[^>]*>(?:(?!<\/div>).)*data-approx/s.exec(html);
    if (approx) expect(Number(approx[1]) * 0.8).toBeGreaterThanOrEqual(18);
    expect(html).not.toMatch(/backdrop-filter|filter:blur/);
  });
});
