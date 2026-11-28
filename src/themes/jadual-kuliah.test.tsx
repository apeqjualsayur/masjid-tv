// jadual_kuliah in every theme and area (contract rule 28, 80-PRD §5.3).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildDisplayState, localToEpoch, parseLocalDateTime, THEME_IDS, type LayoutKey, type PrayerLookup, type ThemeId } from "@/core";
import { CONFIG, dayTimes } from "@/core/__fixtures__/sgr01-2026-10";
import { SAMPLE_KULIAH_SCHEDULE, previewSlide, withLive, type SlideView } from "@/templates";
import { getTheme } from "./registry";
import { STAMP_COLORS } from "./shared/notice-stamp";
import { KuliahScheduleBody, scheduleBasePx } from "./shared/kuliah-schedule";
import { ThemeView } from "./ThemeView";

const PRAYER: PrayerLookup = (d) => {
  const [y, m, day] = d.split("-").map(Number);
  return { subuh: localToEpoch(y, m, day, 5, 50), zohor: localToEpoch(y, m, day, 13, 5), maghrib: localToEpoch(y, m, day, 19, 2) };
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
const slide = (key: "jadual_kuliah" | "jadual_kuliah-5", when: string): SlideView =>
  withLive(previewSlide(key), parseLocalDateTime(when)!, false, { kuliahSchedule: SAMPLE_KULIAH_SCHEDULE, prayerForDate: PRAYER, modeSettings: CONFIG });
const render = (id: ThemeId, layout: LayoutKey, sl: SlideView, lite = false) =>
  renderToStaticMarkup(<ThemeView theme={getTheme(id).theme} s={state(layout, lite)} layout={layout} slide={sl} slideKey="k" />);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const MON = "2026-11-30T10:00"; // range Isnin 30 Nov – Ahad 6 Dis

describe.each(THEME_IDS)("%s", (id) => {
  for (const layout of ["bottom", "side", "poster"] as const) {
    it(`${layout}: day groups, today highlighted, tags, ≈ times`, () => {
      const html = render(id, layout, slide("jadual_kuliah", MON));
      const t = text(html);
      expect(t).toContain("Jadual Kuliah Mingguan");
      expect(t).toContain("30 Nov – 6 Dis");
      expect(t).toContain("Hari ini");
      expect(html).toContain('data-schedule-date="2026-11-30"');
      if (layout === "bottom") expect(html).toContain(">Hari<"); // the day column at 12:5
      expect(html).toContain('data-schedule-tag="dibatalkan"'); // Isnin Maghrib, 30 Nov
      expect(html).toContain('data-schedule-tag="ditangguhkan"'); // Khamis Isyak, 3 Dis
      expect(html).toContain('data-schedule-tag="tarikh_baru"'); // moved to Jumaat 4 Dis
      expect(t).toContain("Persediaan Menyambut Ramadan"); // one-off, Rabu 2 Dis
      expect(t).toContain("Selepas Solat Jumaat");
      expect(html).toMatch(/data-approx[^>]*>≈ \d+:\d\d</);
      expect(html).toMatch(/data-today=""/);
      // Penceramah: its own column at 12:5, a second line in the 5:4 box (side, and poster which scales it)
      expect(t).toContain("Ustaz Hafiz");
      if (layout === "bottom") expect(html).toContain(">Penceramah<");
      else expect(html).not.toContain(">Penceramah<");
    });

    it(`${layout}: maxRows 5 → 4 sessions + "+ N sesi lagi"`, () => {
      const html = render(id, layout, slide("jadual_kuliah-5", MON));
      expect(html.match(/data-schedule-row=/g)).toHaveLength(4);
      expect(text(html)).toMatch(/\+ \d+ sesi lagi/);
    });
  }

  it("tags use the NoticeStamp palettes for the card's tone", () => {
    const html = render(id, "bottom", slide("jadual_kuliah", MON));
    const tones = [STAMP_COLORS.batal.light.badge, STAMP_COLORS.batal.dark.badge].map((c) => c.toLowerCase());
    expect(tones.some((c) => html.toLowerCase().includes(c))).toBe(true);
  });

});

it("lite needs nothing different: the body has no shadow (only the inset today bar), blur or animation", () => {
  const live = (slide("jadual_kuliah", MON) as { live?: { kuliahSchedule?: never } }).live?.kuliahSchedule;
  const html = renderToStaticMarkup(
    <KuliahScheduleBody live={live} area="wide" eyebrow={null} s={{ ink: "#111111", muted: "#555555", accent: "#146C4A", accentInk: "#FFFFFF", line: "#DDDDDD", todayFill: "#EEEEEE", tone: "light" }} />,
  );
  expect(html).not.toMatch(/backdrop-filter|filter:blur|text-shadow|animation/);
  for (const m of html.match(/box-shadow:[^;"]+/g) ?? []) expect(m).toMatch(/^box-shadow:inset /);
});

it("the smallest text starts at ≥ 18 px", () => {
  for (const a of ["wide", "tall"] as const) expect(scheduleBasePx(a) * 0.72).toBeGreaterThanOrEqual(18);
});

it("no session in range → no live data (the TV skips the slide)", () => {
  const s = withLive(previewSlide("jadual_kuliah"), parseLocalDateTime(MON)!, false, { kuliahSchedule: [] });
  expect((s as { live?: unknown }).live).toBeUndefined();
});
