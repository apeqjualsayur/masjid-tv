import { describe, expect, it } from "vitest";
import { isEligible, playlistAt, type PlaylistItem } from "@/core";
import type { SlideView } from "@/templates";
import {
  BROADCAST_SECONDS, broadcastPreviewSlide, broadcastSlides, hasTvFlag, parseBroadcasts, parseFlags, parsePreviewHash, previewHash, setTvFlags, type BundleBroadcast,
} from "./broadcasts";
import { parseBundleAnswer } from "./bundle";

const at = (iso: string) => Date.parse(iso);
const b = (over: Partial<BundleBroadcast> = {}): BundleBroadcast => ({
  id: "b1", level: "info", title: "Ujian", body: "Mesej ujian", startsAt: "2027-01-01T02:00:00+00:00", endsAt: "2027-01-01T02:10:00+00:00", ...over,
});

describe("parseBroadcasts", () => {
  it("keeps valid items, drops broken ones; Postgres timestamps become ISO", () => {
    const list = parseBroadcasts([
      { id: "a", level: "penting", title: " T ", body: "B", startsAt: "2027-01-01 02:00:00.123456+00", endsAt: "2027-01-01T03:00:00+00:00" },
      { id: "b", level: "weird", title: "T", body: "B", startsAt: "2027-01-01T02:00:00Z", endsAt: "2027-01-01T03:00:00Z" },
      { id: "c", title: "", body: "B", startsAt: "2027-01-01T02:00:00Z", endsAt: "2027-01-01T03:00:00Z" },
      { id: "d", title: "T", body: "B", startsAt: "2027-01-01T03:00:00Z", endsAt: "2027-01-01T02:00:00Z" },
      { id: "e", title: "x".repeat(61), body: "B", startsAt: "2027-01-01T02:00:00Z", endsAt: "2027-01-01T03:00:00Z" },
      "nope",
    ]);
    expect(list.map((x) => [x.id, x.level])).toEqual([["a", "penting"], ["b", "info"]]);
    expect(list[0]).toMatchObject({ title: "T", startsAt: "2027-01-01T02:00:00.123+00:00" });
    expect(parseBroadcasts(undefined)).toEqual([]);
  });
  it("a bundle without broadcasts or flags (older server) gets []", () => {
    const a = parseBundleAnswer({
      status: "ok", version: 1, screen: { id: "s", name: "S" }, org: { fullName: "M", shortName: "M", zone: "SGR01" }, settings: {}, slides: [],
      islamicEvents: [], roster: {}, kuliahSchedule: [],
    });
    expect(a.kind === "ok" && [a.bundle.broadcasts, a.bundle.flags]).toEqual([[], []]);
  });
});

describe("broadcast window on the TV clock", () => {
  const [item] = broadcastSlides([b()]);
  it("before, during, at the end (exclusive) and after", () => {
    expect(isEligible(item, at("2027-01-01T01:59:59Z"))).toBe(false);
    expect(isEligible(item, at("2027-01-01T02:00:00Z"))).toBe(true);
    expect(isEligible(item, at("2027-01-01T02:09:59Z"))).toBe(true);
    expect(isEligible(item, at("2027-01-01T02:10:00Z"))).toBe(false);
    expect(isEligible(item, at("2027-01-01T05:00:00Z"))).toBe(false);
  });
  it("offline: the cached item still ends on time (no server needed)", () => {
    // Same item, no sync since: the playlist alone decides.
    const slides = [...broadcastSlides([b()])];
    expect(playlistAt(slides, at("2027-01-01T02:05:00Z"))?.item.id).toBe("mv-broadcast-b1");
    expect(playlistAt(slides, at("2027-01-01T02:10:00Z"))).toBeNull();
  });
});

describe("playlist ordering", () => {
  const masjid: PlaylistItem<SlideView>[] = [
    { id: "m1", sortOrder: 1, durationS: 20, priority: true, payload: { kind: "poster", imageUrl: "/a.webp" } },
    { id: "m2", sortOrder: 2, durationS: 20, payload: { kind: "poster", imageUrl: "/b.webp" } },
  ];
  const all = [...broadcastSlides([b({ id: "i", level: "info" }), b({ id: "p", level: "penting" })]), ...masjid];
  const cycleAt = (t: number) => {
    const seen: string[] = [];
    const first = playlistAt(all, t)!;
    let x = first.startMs;
    // Walk one full cycle from the start of the cycle containing `t`.
    const total = [15, 15, 20, 20, 20].reduce((a, n) => a + n, 0) * 1000;
    const start = t - (t % total);
    for (x = start; x < start + total; ) {
      const p = playlistAt(all, x)!;
      seen.push(p.item.id);
      x = p.endMs;
    }
    return seen;
  };
  it("penting first, then info, each once per cycle, 15 s; masjid priority slides still doubled", () => {
    const ids = cycleAt(at("2027-01-01T02:05:00Z"));
    expect(ids.slice(0, 2)).toEqual(["mv-broadcast-p", "mv-broadcast-i"]);
    expect(ids.filter((x) => x === "mv-broadcast-p")).toHaveLength(1);
    expect(ids.filter((x) => x === "mv-broadcast-i")).toHaveLength(1);
    expect(ids.filter((x) => x === "m1")).toHaveLength(2);
    expect(all[0].durationS).toBe(BROADCAST_SECONDS);
    expect(all.every((x) => !x.id.startsWith("mv-broadcast") || !x.priority)).toBe(true);
  });
});

describe("flags on the TV", () => {
  it("missing = [] and off; set from the bundle", () => {
    expect(parseFlags(undefined)).toEqual([]);
    expect(parseFlags(["uji", "uji", "Bad Key", 3])).toEqual(["uji"]);
    setTvFlags([]);
    expect(hasTvFlag("uji")).toBe(false);
    setTvFlags(["uji"]);
    expect(hasTvFlag("uji")).toBe(true);
    setTvFlags([]);
  });
});

describe("Lihat di TV preview", () => {
  it("round-trips BM text through #preview= and becomes the first slide", () => {
    const f = { title: "Cuti Aidilfitri — ‘Selamat’", body: "Pejabat ditutup 1–3 Syawal.", level: "penting" as const };
    const h = previewHash(f);
    expect(h).toMatch(/^#preview=[A-Za-z0-9_-]+$/);
    expect(parsePreviewHash(h)).toEqual(f);
    expect(parsePreviewHash("#preview=%%%")).toBeNull();
    expect(parsePreviewHash("")).toBeNull();
    const slide = broadcastPreviewSlide(f);
    expect(playlistAt([slide, ...broadcastSlides([b({ level: "penting" })])], at("2027-01-01T02:05:00Z"))?.item.id).toBe("mv-broadcast-preview");
  });
});
