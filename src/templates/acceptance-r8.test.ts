// 80-PRD §8 acceptance items checked through the TV output (R8):
// AC2: "?sim= checks show the correct next session" for weekly (Isn & Kha), biweekly, "Sabtu terakhir",
// "15 haribulan", skip dates and end date — via the same templateLive the TV renders.
// AC9: the admin's "5 sesi seterusnya" times are the TV's times (same engine, data and durations).
import { describe, expect, it } from "vitest";
import { localToEpoch, parseLocalDateTime, sessionStart, templateLive, recurrenceOf, type ModeConfig, type PrayerLookup } from "@/core";
import { upcomingSessions } from "./recurrence-form";

const at = (s: string) => parseLocalDateTime(s)!;
const SETTINGS: ModeConfig = {
  durations: { preAzanMin: 5, azanMin: 3, solatMin: 12, khutbahMin: 40, jumaatSolatMin: 12, showFridayInfo: true },
  iqamahMin: { subuh: 10, zohor: 10, asar: 10, maghrib: 7, isyak: 10 },
};
const PRAYER: PrayerLookup = (d) => {
  const [y, m, day] = d.split("-").map(Number);
  return { maghrib: localToEpoch(y, m, day, 19, 2), isyak: localToEpoch(y, m, day, 20, 16) };
};
const BASE = { startDate: "2026-11-02", endDate: null, skipDates: [], showDaysBefore: null, interval: 1, time: { kind: "fixed", at: "21:00" } };
const kuliah = (r: Record<string, unknown>) => ({ series: "Kuliah", topic: "T", speaker: "S", venue: "V", date: "", time: "", recurrence: { ...BASE, ...r } });
const next = (r: Record<string, unknown>, sim: string) => {
  const l = templateLive("kuliah", kuliah(r), at(sim), false, { prayerForDate: PRAYER, modeSettings: SETTINGS });
  return l?.recurrence?.next ?? l?.countdown?.text ?? null;
};

describe("AC2: the TV's next session for each pattern (?sim=)", () => {
  it.each([
    // [pattern, recurrence, sim, expected line]
    ["weekly Isnin & Khamis, Sabtu", { freq: "weekly", days: [1, 4] }, "2026-11-28T10:00", "Sesi seterusnya: Isnin, 30 Nov"],
    ["weekly Isnin & Khamis, Selasa", { freq: "weekly", days: [1, 4] }, "2026-12-01T10:00", "Sesi seterusnya: Khamis, 3 Dis"],
    ["weekly Isnin & Khamis, Rabu (the countdown replaces the line)", { freq: "weekly", days: [1, 4] }, "2026-12-02T10:00", "Esok · 9:00 malam"],
    ["weekly Isnin & Khamis, Khamis after the session", { freq: "weekly", days: [1, 4] }, "2026-12-03T23:00", "Sesi seterusnya: Isnin, 7 Dis"],
    ["biweekly Sabtu (week of 2 Nov = on)", { freq: "weekly", days: [6], interval: 2 }, "2026-11-08T10:00", "Sesi seterusnya: Sabtu, 21 Nov"],
    ["biweekly across the year end", { freq: "weekly", days: [6], interval: 2 }, "2026-12-27T10:00", "Sesi seterusnya: Sabtu, 2 Jan"],
    ["Sabtu terakhir", { freq: "monthly", monthlyMode: "nth_weekday", nth: -1, weekday: 6 }, "2026-12-01T10:00", "Sesi seterusnya: Sabtu, 26 Dis"],
    ["15 haribulan", { freq: "monthly", monthlyMode: "day_of_month", dayOfMonth: 15 }, "2026-12-16T10:00", "Sesi seterusnya: Jumaat, 15 Jan"],
    ["skip dates", { freq: "weekly", days: [1], skipDates: ["2026-11-30", "2026-12-07"] }, "2026-11-28T10:00", "Sesi seterusnya: Isnin, 14 Dis"],
  ])("%s", (_, r, sim, line) => expect(next(r, sim)).toBe(line));

  it("end date: the last session, then nothing (the slide is skipped)", () => {
    const r = { freq: "weekly", days: [1], endDate: "2026-12-07" };
    expect(next(r, "2026-12-03T10:00")).toBe("Sesi seterusnya: Isnin, 7 Dis");
    expect(templateLive("kuliah", kuliah(r), at("2026-12-08T10:00"), false, { prayerForDate: PRAYER, modeSettings: SETTINGS })?.recurrence?.next).toBeUndefined();
  });
});

describe("AC9: the admin's '5 sesi seterusnya' matches the TV", () => {
  it("same start times as the TV computes for each date (after Maghrib and after Isyak + 15)", () => {
    for (const time of [{ kind: "after_prayer", waktu: "maghrib", offsetMin: 0 }, { kind: "after_prayer", waktu: "isyak", offsetMin: 15 }]) {
      const f = kuliah({ freq: "weekly", days: [1, 4], time });
      const admin = upcomingSessions(f, at("2026-11-28T10:00"), 5, PRAYER, SETTINGS);
      expect(admin).toHaveLength(5);
      for (const s of admin) expect(s.startAt).toBe(sessionStart(recurrenceOf(f)!, s.date, PRAYER, SETTINGS));
      // and the TV's "≈" for the first session is that same clock
      const tv = templateLive("kuliah", f, at("2026-11-28T10:00"), false, { prayerForDate: PRAYER, modeSettings: SETTINGS })?.recurrence?.approx;
      const p = new Date(admin[0].startAt! + 8 * 3_600_000);
      expect(tv).toBe(`≈ ${p.getUTCHours() % 12 || 12}:${String(p.getUTCMinutes()).padStart(2, "0")} malam`);
    }
  });
});
