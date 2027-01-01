// Video slides on the TV (_specs/98 V2): every theme plays the video over its poster treatment of the
// thumbnail, muted, in the bottom, side and poster layouts.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildDisplayState, parseLocalDateTime, type DisplayInputs } from "@/core";
import { CONFIG, dayTimes } from "@/core/__fixtures__/sgr01-2026-10";
import type { SlideView } from "@/templates";
import { getTheme } from "./registry";
import { seekTarget, videoOf } from "./shared/video";
import { ThemeView } from "./ThemeView";

const THUMB = "https://x.supabase.co/storage/v1/object/public/media/org/clip.webp";
const VIDEO = "https://x.supabase.co/storage/v1/object/public/video/org/clip.mp4";
const slide: SlideView = { kind: "poster", imageUrl: THUMB, videoUrl: VIDEO, videoStartMs: 1000, videoOffsetS: 0 };

const state = (layout: DisplayInputs["layout"], lite = false) =>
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

const THEMES = ["tenang", "serambi", "alam", "falak", "garis", "kerawang", "seterusnya"] as const;

describe.each(THEMES)("%s", (id) => {
  it.each(["bottom", "side", "poster"] as const)("%s layout: muted video over the thumbnail", (layout) => {
    const html = renderToStaticMarkup(<ThemeView theme={getTheme(id).theme} s={state(layout)} layout={layout} slide={slide} slideKey="v1" />);
    expect(html).toContain(`src="${VIDEO}"`);
    expect(html).toMatch(/<video[^>]*muted/);
    expect(html).toMatch(/<video[^>]*playsInline|<video[^>]*playsinline/);
    expect(html).toContain(THUMB);
  });

  it("a plain poster has no video", () => {
    const html = renderToStaticMarkup(<ThemeView theme={getTheme(id).theme} s={state("side")} layout="side" slide={{ kind: "poster", imageUrl: THUMB }} slideKey="p1" />);
    expect(html).not.toContain("<video");
  });
});

describe("video helpers", () => {
  it("videoOf only for poster slides with a video", () => {
    expect(videoOf(slide)).toEqual({ url: VIDEO, startMs: 1000, offsetS: 0 });
    expect(videoOf({ kind: "poster", imageUrl: THUMB })).toBeUndefined();
    expect(videoOf(undefined)).toBeUndefined();
  });
  it("seekTarget joins late, never past the end, not for a normal start", () => {
    expect(seekTarget(0, 30)).toBe(0);
    expect(seekTarget(0.3, 30)).toBe(0);
    expect(seekTarget(12.5, 30)).toBe(12.5);
    expect(seekTarget(44, 30)).toBe(29.75);
    expect(seekTarget(5, Number.NaN)).toBe(0);
  });
});
