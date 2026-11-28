// Recurring kuliah on the TV (80-PRD §4.4–§4.5, D14): live lines, countdown per session, scoped notices,
// the playlist skip and the dynamic priority.
import { describe, expect, it } from "vitest";
import type { ModeConfig } from "./modes";
import { playlistAt, type PlaylistItem } from "./playlist";
import { parseRecurrence, sessionStart, type PrayerLookup } from "./recurrence";
import { slideBoosted, slideIsEmpty } from "./slide-empty";
import { templateLive, type TemplateContext } from "./template-live";
import { localToEpoch, parseLocalDateTime } from "./time";

const at = (s: string) => parseLocalDateTime(s)!;
const SETTINGS: ModeConfig = {
  durations: { preAzanMin: 10, azanMin: 3, solatMin: 10, khutbahMin: 30, jumaatSolatMin: 15, showFridayInfo: true },
  iqamahMin: { subuh: 10, zohor: 10, asar: 10, maghrib: 10, isyak: 10 },
};
/** Maghrib 19:10 and Zohor 13:05 every day in Nov–Dec 2026; nothing else. */
const PRAYER: PrayerLookup = (d) => {
  if (!/^2026-(11|12)-/.test(d)) return null;
  const [y, m, day] = d.split("-").map(Number);
  return { maghrib: localToEpoch(y, m, day, 19, 10), zohor: localToEpoch(y, m, day, 13, 5) };
};
const CTX: TemplateContext = { prayerForDate: PRAYER, modeSettings: SETTINGS };

const REC = {
  freq: "weekly", days: [1], interval: 1, time: { kind: "after_prayer", waktu: "maghrib", offsetMin: 0 },
  startDate: "2026-11-02", endDate: null, skipDates: [], showDaysBefore: null,
};
const KULIAH = { series: "Kuliah Maghrib", topic: "Tafsir", speaker: "Ustaz Ahmad", date: "", time: "", venue: "Dewan", recurrence: REC };
const START_30 = sessionStart(parseRecurrence(REC)!, "2026-11-30", PRAYER, SETTINGS)!; // Isnin 30 Nov
const clock = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(11, 16);
const live = (fields: Record<string, unknown>, now: number, ctx = CTX) => templateLive("kuliah", fields, now, false, ctx)!;

describe("recurring kuliah live (§4.4)", () => {
  it("the start is the end of the solat screen: 19:10 + 3 + 10 + 10", () => {
    expect(clock(START_30)).toBe("19:33");
  });

  it("3 days before: pattern, primary 'Selepas Maghrib', ≈ clock, next-session line and 'Lagi 3 hari'", () => {
    const l = live(KULIAH, at("2026-11-27T10:00"));
    expect(l.recurrence).toEqual({ pattern: "Setiap Isnin", time: "Selepas Maghrib", approx: "≈ 7:33 malam", next: "Sesi seterusnya: Isnin, 30 Nov" });
    expect(l.countdown).toEqual({ state: "days", text: "Lagi 3 hari", strong: "3" });
    expect(l.notice).toBeUndefined();
  });

  it("the day before: 'Esok · Selepas Maghrib' replaces the next-session line", () => {
    const l = live(KULIAH, at("2026-11-29T10:00"));
    expect(l.countdown?.text).toBe("Esok · Selepas Maghrib");
    expect(l.recurrence?.next).toBeUndefined();
    expect(l.recurrence?.approx).toBe("≈ 7:33 malam");
  });

  it("30 min before: full countdown mm:ss (D14)", () => {
    expect(live(KULIAH, START_30 - 30 * 60_000).countdown).toEqual({ state: "minutes", text: "Bermula dalam 30:00", strong: "30:00" });
  });

  it("10 min after start: 'Sedang berlangsung'; after durationMin it moves on to the next Monday", () => {
    expect(live(KULIAH, START_30 + 10 * 60_000).countdown?.state).toBe("ongoing");
    const after = live(KULIAH, START_30 + 91 * 60_000);
    expect(after.countdown?.text).toBe("Lagi 7 hari");
    expect(after.recurrence?.next).toBe("Sesi seterusnya: Isnin, 7 Dis");
  });

  it("without prayer data: the label without a clock, day-level states only", () => {
    const l = live(KULIAH, START_30 - 30 * 60_000, {});
    expect(l.countdown?.text).toBe("Hari ini · Selepas Maghrib");
    expect(l.recurrence?.approx).toBeUndefined();
    expect(live(KULIAH, START_30 + 10 * 60_000, {}).countdown?.state).toBe("today"); // no "Sedang berlangsung"
  });

  it("fixed time follows 12h / 24h; Friday zohor reads 'Selepas Solat Jumaat'", () => {
    const fixed = { ...KULIAH, recurrence: { ...REC, days: [1, 4], time: { kind: "fixed", at: "20:45" } } };
    expect(live(fixed, at("2026-11-27T10:00")).recurrence).toMatchObject({ pattern: "Setiap Isnin & Khamis", time: "8:45 malam" });
    expect(templateLive("kuliah", fixed, at("2026-11-27T10:00"), true, CTX)?.recurrence?.time).toBe("20:45");
    expect(live(fixed, at("2026-11-27T10:00")).recurrence?.approx).toBeUndefined();
    const jumaat = { ...KULIAH, recurrence: { ...REC, days: [5], time: { kind: "after_prayer", waktu: "zohor", offsetMin: 0 } } };
    const j = live(jumaat, at("2026-12-03T10:00"));
    expect(j.recurrence?.time).toBe("Selepas Solat Jumaat");
    expect(j.countdown?.text).toBe("Esok · Selepas Solat Jumaat");
  });

  it("showCountdown off: no countdown, the next-session line stays", () => {
    const l = live({ ...KULIAH, showCountdown: false }, at("2026-11-29T10:00"));
    expect(l.countdown).toBeUndefined();
    expect(l.recurrence?.next).toBe("Sesi seterusnya: Isnin, 30 Nov");
  });

  it("a one-off kuliah is unchanged (no recurrence lines)", () => {
    expect(templateLive("kuliah", { ...KULIAH, recurrence: undefined, dateIso: "2026-11-30", time: "8:45 malam" }, at("2026-11-27T10:00"))?.recurrence).toBeUndefined();
  });
});

describe("notices on a recurring kuliah (§4.5)", () => {
  const notice = (n: Record<string, unknown>) => ({ ...KULIAH, notice: { setAt: "2026-11-28T10:00:00+08:00", prevPriority: false, reason: "Penceramah uzur", ...n } });
  const BATAL = notice({ kind: "batal", scope: "occurrence", occurrenceDate: "2026-11-30", newAt: null });
  const TANGGUH = notice({ kind: "tangguh", scope: "occurrence", occurrenceDate: "2026-11-30", newAt: "2026-12-02T20:45" });

  it("occurrence batal: 'Sesi Isnin, 30 Nov dibatalkan' + the next session; countdown to 7 Dis", () => {
    const l = live(BATAL, at("2026-11-30T10:00"));
    expect(l.notice).toEqual({ kind: "batal", originalText: "", newText: null, reason: "Penceramah uzur", lead: "Sesi Isnin, 30 Nov dibatalkan", next: "Sesi seterusnya: Isnin, 7 Dis" });
    expect(l.countdown?.text).toBe("Lagi 7 hari");
    expect(l.recurrence?.next).toBeUndefined(); // the stamp carries it
  });

  it("the day after an occurrence batal: the normal slide, no admin action", () => {
    const l = live(BATAL, at("2026-12-01T10:00"));
    expect(l.notice).toBeUndefined();
    expect(l.recurrence?.next).toBe("Sesi seterusnya: Isnin, 7 Dis");
  });

  it("occurrence tangguh with a new date: old date struck, new date, countdown targets newAt", () => {
    const l = live(TANGGUH, at("2026-11-30T10:00"));
    expect(l.notice).toMatchObject({ kind: "tangguh", originalText: "Isnin, 30 Nov · Selepas Maghrib", newText: "Rabu, 2 Dis · 8:45 malam" });
    expect(l.notice?.next).toBeUndefined();
    expect(l.countdown?.text).toBe("Lagi 2 hari");
    expect(live(TANGGUH, at("2026-12-02T20:15")).countdown?.text).toBe("Bermula dalam 30:00");
    // after the moved session the series resumes as normal
    const later = live(TANGGUH, at("2026-12-03T10:00"));
    expect(later.notice).toBeUndefined();
    expect(later.recurrence?.next).toBe("Sesi seterusnya: Isnin, 7 Dis");
  });

  it("occurrence tangguh without a date: 'Tarikh baru akan dimaklumkan' + the next session", () => {
    const l = live(notice({ kind: "tangguh", scope: "occurrence", occurrenceDate: "2026-11-30", newAt: null }), at("2026-11-30T10:00"));
    expect(l.notice).toMatchObject({ newText: null, next: "Sesi seterusnya: Isnin, 7 Dis" });
    expect(l.notice?.tba).toBeUndefined();
  });

  it("series tangguh: 'Sehingga diberitahu kelak', no next-session line, no countdown", () => {
    const l = live(notice({ kind: "tangguh", scope: "series", newAt: null }), at("2026-11-29T10:00"));
    expect(l.notice).toMatchObject({ kind: "tangguh", originalText: "Setiap Isnin · selepas Maghrib", newText: null, tba: "Sehingga diberitahu kelak" });
    expect(l.notice?.next).toBeUndefined();
    expect(l.recurrence?.next).toBeUndefined();
    expect(l.countdown).toBeUndefined();
  });

  it("series batal: stamp with the recurrence struck through, no countdown", () => {
    const l = live(notice({ kind: "batal" }), at("2026-11-29T10:00"));
    expect(l.notice).toMatchObject({ kind: "batal", originalText: "Setiap Isnin · selepas Maghrib" });
    expect(l.countdown).toBeUndefined();
  });

  it("priority only while an occurrence notice is active; series notices never boost", () => {
    expect(slideBoosted("kuliah", BATAL, at("2026-11-30T10:00"))).toBe(true);
    expect(slideBoosted("kuliah", BATAL, at("2026-12-01T00:00"))).toBe(false);
    expect(slideBoosted("kuliah", notice({ kind: "batal" }), at("2026-11-30T10:00"))).toBe(false);
    expect(slideBoosted("program", BATAL, at("2026-11-30T10:00"))).toBe(false);
  });
});

describe("playlist (§4.3, §4.5)", () => {
  it("skips a recurring kuliah outside showDaysBefore, and one with no session left", () => {
    const two = { ...KULIAH, recurrence: { ...REC, showDaysBefore: 2 } };
    expect(slideIsEmpty("kuliah", two, CTX, at("2026-11-27T10:00"))).toBe(true); // 3 days away
    expect(slideIsEmpty("kuliah", two, CTX, at("2026-11-28T10:00"))).toBe(false); // 2 days away
    const ended = { ...KULIAH, recurrence: { ...REC, endDate: "2026-11-23" } };
    expect(slideIsEmpty("kuliah", ended, CTX, at("2026-11-27T10:00"))).toBe(true);
    expect(slideIsEmpty("kuliah", { ...KULIAH, recurrence: undefined }, CTX, at("2026-11-27T10:00"))).toBe(false); // one-off: unchanged
  });

  it("boost makes the slide priority (shown twice per cycle) without changing the item", () => {
    const item = (id: string, boosted = false): PlaylistItem<{ boosted: boolean }> => ({ id, durationS: 10, sortOrder: id.charCodeAt(0), payload: { boosted } });
    const list = [item("a", true), item("b"), item("c")];
    const seen = (boost?: (x: PlaylistItem<{ boosted: boolean }>) => boolean) => {
      const ids: string[] = [];
      for (let t = 0; t < 40_000; t += 10_000) ids.push(playlistAt(list, at("2026-11-30T10:00") - (at("2026-11-30T10:00") % 40_000) + t, undefined, boost)!.item.id);
      return ids;
    };
    expect(seen((x) => x.payload.boosted).filter((x) => x === "a")).toHaveLength(2);
    expect(list[0].priority).toBeUndefined();
  });
});
