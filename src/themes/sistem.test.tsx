// The built-in sistem slide (owner broadcast, _specs/95 §6.5) renders in every theme and layout.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildDisplayState, parseLocalDateTime } from "@/core";
import { CONFIG, dayTimes } from "@/core/__fixtures__/sgr01-2026-10";
import type { SlideView } from "@/templates";
import { availableThemes, getTheme } from "./registry";
import { ThemeView } from "./ThemeView";

const s = buildDisplayState({
  at: parseLocalDateTime("2026-10-17T14:30:36")!,
  today: dayTimes(17),
  tomorrowImsak: dayTimes(18).times.imsak,
  tomorrowSubuh: dayTimes(18).times.subuh,
  clock24h: false,
  showArabic: true,
  ticker: [],
  lite: false,
  masjid: { fullName: "Masjid Ujian", shortName: "MU" },
  modeConfig: CONFIG,
});
const slide = (level: "info" | "penting"): SlideView => ({
  kind: "template",
  template: "sistem",
  fields: { title: "Penyelenggaraan sistem", body: "Masjid View akan dikemas kini malam ini, 11:00 malam – 11:30 malam.", level },
});

describe("sistem slide in every theme", () => {
  for (const id of availableThemes()) {
    for (const layout of ["bottom", "side", "poster"] as const) {
      it(`${id} / ${layout}`, () => {
        const { theme } = getTheme(id);
        const info = renderToStaticMarkup(<ThemeView theme={theme} s={s} layout={layout} slide={slide("info")} />);
        expect(info).toContain("Makluman daripada Masjid View");
        expect(info).toContain("Penyelenggaraan sistem");
        expect(info).toContain("11:00 malam");
        expect(info).not.toContain("PENTING");
        const penting = renderToStaticMarkup(<ThemeView theme={theme} s={s} layout={layout} slide={slide("penting")} />);
        expect(penting).toContain("PENTING");
      });
    }
  }
});
