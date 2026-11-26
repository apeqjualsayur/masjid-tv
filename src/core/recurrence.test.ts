import { describe, expect, it } from "vitest";
import { DEFAULT_DURATIONS, type ModeConfig } from "./modes";
import {
  activeNotice, approxClockLabel, isEmptyRecurring, nextSession, occurrenceNoticePriority, occurrencesBetween,
  parseRecurrence, recurrenceLabel, sessionStart, sessionTimeLabel, sessionsBetween, type PrayerLookup, type Recurrence,
} from "./recurrence";
import { localDateKey, localToEpoch, parseLocalDateTime } from "./time";

const at = (s: string) => parseLocalDateTime(s)!;
const rec = (r: Record<string, unknown>): Recurrence => {
  const p = parseRecurrence({ startDate: "2026-12-01", time: { kind: "fixed", at: "20:45" }, ...r });
  if (!p) throw new Error("invalid recurrence in test");
  return p;
};
const kuliah = (r: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  series: "Kuliah Maghrib", topic: "Tafsir", speaker: "Ustaz Ali", venue: "Dewan",
  recurrence: { startDate: "2026-12-01", time: { kind: "fixed", at: "20:45" }, ...r }, ...extra,
});

/** Settings: azan 3 min, solat 12, khutbah 40, Jumaat 12; iqamah 10 everywhere. */
const CFG: ModeConfig = { durations: { ...DEFAULT_DURATIONS }, iqamahMin: { subuh: 10, zohor: 10, asar: 10, maghrib: 10, isyak: 10 } };
/** Every date has zohor 13:15 and maghrib 19:20, except the dates in `missing`. */
const prayer = (missing: string[] = []): PrayerLookup => (date) => {
  if (missing.includes(date)) return null;
  const [y, m, d] = date.split("-").map(Number);
  return { zohor: localToEpoch(y, m, d, 13, 15), maghrib: localToEpoch(y, m, d, 19, 20), isyak: localToEpoch(y, m, d, 20, 33) };
};
const P = prayer();
const hhmm = (ms: number | null) => (ms === null ? null : new Date(ms + 8 * 3_600_000).toISOString().slice(0, 16).replace("T", " "));

describe("parseRecurrence (same rules as the DB check)", () => {
  it("accepts the PRD shapes and fills defaults", () => {
    const r = rec({ freq: "weekly", days: [4, 1] });
    expect(r.days).toEqual([1, 4]);
    expect(r.interval).toBe(1);
    expect(r.endDate).toBeNull();
    expect(r.showDaysBefore).toBeNull();
    expect(rec({ freq: "monthly", monthlyMode: "nth_weekday", nth: -1, weekday: 6 }).nth).toBe(-1);
    expect(rec({ freq: "weekly", days: [1], time: { kind: "after_prayer", waktu: "maghrib" } }).time).toEqual({ kind: "after_prayer", waktu: "maghrib", offsetMin: 0 });
  });
  it("rejects what valid_recurrence rejects", () => {
    const base = { startDate: "2026-12-01", time: { kind: "fixed", at: "20:45" } };
    expect(parseRecurrence({ ...base, freq: "monthly", monthlyMode: "day_of_month", dayOfMonth: 31 })).toBeNull();
    expect(parseRecurrence({ ...base, freq: "weekly", days: [] })).toBeNull();
    expect(parseRecurrence({ ...base, freq: "weekly", days: [0] })).toBeNull();
    expect(parseRecurrence({ ...base, freq: "weekly", days: [1], interval: 3 })).toBeNull();
    expect(parseRecurrence({ ...base, freq: "weekly", days: [1], endDate: "2026-11-30" })).toBeNull();
    expect(parseRecurrence({ ...base, freq: "weekly", days: [1], time: { kind: "fixed", at: "24:00" } })).toBeNull();
    expect(parseRecurrence({ ...base, freq: "weekly", days: [1], time: { kind: "after_prayer", waktu: "syuruk" } })).toBeNull();
    expect(parseRecurrence({ ...base, freq: "weekly", days: [1], time: { kind: "after_prayer", waktu: "isyak", offsetMin: 61 } })).toBeNull();
    expect(parseRecurrence({ ...base, freq: "weekly", days: [1], showDaysBefore: 15 })).toBeNull();
    expect(parseRecurrence({ ...base, freq: "weekly", days: [1], skipDates: Array(31).fill("2027-01-04") })).toBeNull();
    expect(parseRecurrence(null)).toBeNull();
  });
});

describe("occurrencesBetween", () => {
  it("weekly, several days (Isnin & Khamis), from startDate", () => {
    expect(occurrencesBetween(rec({ freq: "weekly", days: [1, 4] }), "2026-11-20", "2026-12-14"))
      .toEqual(["2026-12-03", "2026-12-07", "2026-12-10", "2026-12-14"]);
  });
  it("every day", () => {
    expect(occurrencesBetween(rec({ freq: "weekly", days: [1, 2, 3, 4, 5, 6, 7] }), "2026-12-30", "2027-01-02"))
      .toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });
  it("selang seminggu across the month and year end", () => {
    expect(occurrencesBetween(rec({ freq: "weekly", days: [6], interval: 2, startDate: "2026-12-19" }), "2026-12-01", "2027-02-01"))
      .toEqual(["2026-12-19", "2027-01-02", "2027-01-16", "2027-01-30"]);
  });
  it("selang seminggu is anchored to the Isnin–Ahad week that contains startDate", () => {
    // startDate Thursday 17 Dec: that week's Monday (14 Dec) is before the start, so the first is 28 Dec
    expect(occurrencesBetween(rec({ freq: "weekly", days: [1, 6], interval: 2, startDate: "2026-12-17" }), "2026-12-01", "2027-01-17"))
      .toEqual(["2026-12-19", "2026-12-28", "2027-01-02", "2027-01-11", "2027-01-16"]);
  });
  it("nth weekday: Sabtu pertama", () => {
    expect(occurrencesBetween(rec({ freq: "monthly", monthlyMode: "nth_weekday", nth: 1, weekday: 6 }), "2026-12-01", "2027-03-31"))
      .toEqual(["2026-12-05", "2027-01-02", "2027-02-06", "2027-03-06"]);
  });
  it("nth weekday: terakhir, incl. a 5-Saturday month (Jan 2027) and a month whose last day is the weekday (May 2027)", () => {
    expect(occurrencesBetween(rec({ freq: "monthly", monthlyMode: "nth_weekday", nth: -1, weekday: 6 }), "2026-12-01", "2027-05-31"))
      .toEqual(["2026-12-26", "2027-01-30", "2027-02-27", "2027-03-27", "2027-04-24", "2027-05-29"]);
    expect(occurrencesBetween(rec({ freq: "monthly", monthlyMode: "nth_weekday", nth: -1, weekday: 7 }), "2027-01-01", "2027-01-31"))
      .toEqual(["2027-01-31"]);
  });
  it("nth weekday: keempat in February", () => {
    expect(occurrencesBetween(rec({ freq: "monthly", monthlyMode: "nth_weekday", nth: 4, weekday: 1 }), "2027-02-01", "2027-02-28"))
      .toEqual(["2027-02-22"]);
  });
  it("haribulan 28, incl. February 2027", () => {
    expect(occurrencesBetween(rec({ freq: "monthly", monthlyMode: "day_of_month", dayOfMonth: 28 }), "2027-01-01", "2027-03-31"))
      .toEqual(["2027-01-28", "2027-02-28", "2027-03-28"]);
  });
  it("monthly: a date before startDate in the start month is not a session", () => {
    expect(occurrencesBetween(rec({ freq: "monthly", monthlyMode: "day_of_month", dayOfMonth: 15, startDate: "2026-12-16" }), "2026-12-01", "2027-01-31"))
      .toEqual(["2027-01-15"]);
  });
  it("skipDates", () => {
    expect(occurrencesBetween(rec({ freq: "weekly", days: [1], skipDates: ["2026-12-14", "2026-12-28"] }), "2026-12-01", "2027-01-04"))
      .toEqual(["2026-12-07", "2026-12-21", "2027-01-04"]);
  });
  it("endDate is inclusive", () => {
    expect(occurrencesBetween(rec({ freq: "weekly", days: [1], endDate: "2026-12-14" }), "2026-12-01", "2027-01-31"))
      .toEqual(["2026-12-07", "2026-12-14"]);
  });
});

describe("sessionStart (§4.2, D11)", () => {
  it("fixed time", () => {
    expect(hhmm(sessionStart(rec({ freq: "weekly", days: [1] }), "2026-12-07", P, CFG))).toBe("2026-12-07 20:45");
  });
  it("selepas Maghrib = end of the solat screen: azan + azanMin + iqamah + solat (+ offset)", () => {
    const r = rec({ freq: "weekly", days: [1], time: { kind: "after_prayer", waktu: "maghrib", offsetMin: 0 } });
    expect(hhmm(sessionStart(r, "2026-12-07", P, CFG))).toBe("2026-12-07 19:45"); // 19:20 + 3 + 10 + 12
    const r15 = rec({ freq: "weekly", days: [1], time: { kind: "after_prayer", waktu: "maghrib", offsetMin: 15 } });
    expect(hhmm(sessionStart(r15, "2026-12-07", P, CFG))).toBe("2026-12-07 20:00");
  });
  it("Friday zohor = azan + azanMin + khutbah + Solat Jumaat", () => {
    const r = rec({ freq: "weekly", days: [4, 5], time: { kind: "after_prayer", waktu: "zohor", offsetMin: 0 } });
    expect(hhmm(sessionStart(r, "2026-12-11", P, CFG))).toBe("2026-12-11 14:10"); // Fri: 13:15 + 3 + 40 + 12
    expect(hhmm(sessionStart(r, "2026-12-10", P, CFG))).toBe("2026-12-10 13:40"); // Thu: 13:15 + 3 + 10 + 12
  });
  it("no prayer data for that date → null (never a guessed time)", () => {
    const r = rec({ freq: "weekly", days: [1], time: { kind: "after_prayer", waktu: "maghrib", offsetMin: 0 } });
    expect(sessionStart(r, "2026-12-07", prayer(["2026-12-07"]), CFG)).toBeNull();
  });
});

describe("nextSession", () => {
  const weekly = kuliah({ freq: "weekly", days: [1, 4] }, { durationMin: 60 }); // Isnin & Khamis 20:45, 1 hour

  it("is the next session, and stays current until startAt + durationMin", () => {
    expect(nextSession(weekly, at("2026-12-07T09:00"), P, CFG)).toMatchObject({ date: "2026-12-07", status: "scheduled" });
    expect(nextSession(weekly, at("2026-12-07T21:44"), P, CFG)?.date).toBe("2026-12-07");
    expect(nextSession(weekly, at("2026-12-07T21:45"), P, CFG)?.date).toBe("2026-12-10");
  });
  it("before startDate → the first session", () => {
    expect(nextSession(weekly, at("2026-11-26T12:00"), P, CFG)?.date).toBe("2026-12-03");
  });
  it("23:59 / 00:00: a late session that runs past midnight is still current the next day", () => {
    const late = kuliah({ freq: "weekly", days: [1], time: { kind: "fixed", at: "23:30" } }, { durationMin: 90 });
    expect(nextSession(late, at("2026-12-07T23:59"), P, CFG)?.date).toBe("2026-12-07");
    expect(nextSession(late, at("2026-12-08T00:00"), P, CFG)?.date).toBe("2026-12-07");
    expect(nextSession(late, at("2026-12-08T00:59"), P, CFG)?.date).toBe("2026-12-07");
    expect(nextSession(late, at("2026-12-08T01:00"), P, CFG)?.date).toBe("2026-12-14");
  });
  it("after_prayer with prayer data: startAt computed; without: startAt null, current until the end of that day", () => {
    const k = kuliah({ freq: "weekly", days: [1], time: { kind: "after_prayer", waktu: "maghrib", offsetMin: 0 } });
    expect(hhmm(nextSession(k, at("2026-12-07T12:00"), P, CFG)!.startAt)).toBe("2026-12-07 19:45");
    const none = prayer(["2026-12-07"]);
    const s = nextSession(k, at("2026-12-07T23:59"), none, CFG)!;
    expect(s).toMatchObject({ date: "2026-12-07", startAt: null });
    expect(nextSession(k, at("2026-12-08T00:00"), none, CFG)?.date).toBe("2026-12-14");
  });
  it("skipDates and endDate; no session left → null", () => {
    const k = kuliah({ freq: "weekly", days: [1], skipDates: ["2026-12-14"], endDate: "2026-12-21" });
    expect(nextSession(k, at("2026-12-08T12:00"), P, CFG)?.date).toBe("2026-12-21");
    expect(nextSession(k, at("2026-12-22T12:00"), P, CFG)).toBeNull();
  });
  it("a one-off kuliah has no session", () => {
    expect(nextSession({ topic: "x", dateIso: "2026-12-07" }, at("2026-12-01T12:00"), P, CFG)).toBeNull();
  });
});

describe("notices on a recurring kuliah (§4.5)", () => {
  const notice = (n: Record<string, unknown>) => kuliah({ freq: "weekly", days: [1] }, { durationMin: 60, notice: n });

  it("occurrence batal hides that date and shows the next; ignored after the end of that date", () => {
    const k = notice({ kind: "batal", scope: "occurrence", occurrenceDate: "2026-12-07", reason: "Penceramah uzur" });
    expect(nextSession(k, at("2026-12-05T12:00"), P, CFG)).toMatchObject({ date: "2026-12-14", status: "scheduled" });
    expect(activeNotice(k, at("2026-12-07T23:59"))?.scope).toBe("occurrence");
    expect(activeNotice(k, at("2026-12-08T00:00"))).toBeNull();
    expect(nextSession(k, at("2026-12-08T00:00"), P, CFG)?.date).toBe("2026-12-14");
  });
  it("occurrence tangguh with newAt moves the session; the series resumes afterwards", () => {
    const k = notice({ kind: "tangguh", scope: "occurrence", occurrenceDate: "2026-12-07", newAt: "2026-12-09T21:00" });
    const s = nextSession(k, at("2026-12-05T12:00"), P, CFG)!;
    expect(s).toMatchObject({ date: "2026-12-09", status: "moved", originalDate: "2026-12-07" });
    expect(hhmm(s.startAt)).toBe("2026-12-09 21:00");
    expect(nextSession(k, at("2026-12-09T21:59"), P, CFG)?.date).toBe("2026-12-09"); // ongoing
    expect(activeNotice(k, at("2026-12-09T22:00"))).toBeNull(); // newAt + durationMin
    expect(nextSession(k, at("2026-12-09T22:00"), P, CFG)).toMatchObject({ date: "2026-12-14", status: "scheduled" });
  });
  it("a session moved past the next regular one comes after it", () => {
    const k = notice({ kind: "tangguh", scope: "occurrence", occurrenceDate: "2026-12-07", newAt: "2026-12-16T20:45" });
    expect(nextSession(k, at("2026-12-05T12:00"), P, CFG)?.date).toBe("2026-12-14");
    expect(nextSession(k, at("2026-12-14T22:00"), P, CFG)).toMatchObject({ date: "2026-12-16", status: "moved" });
  });
  it("occurrence tangguh without a date skips that session until the end of its date", () => {
    const k = notice({ kind: "tangguh", scope: "occurrence", occurrenceDate: "2026-12-07", newAt: null });
    expect(nextSession(k, at("2026-12-07T12:00"), P, CFG)?.date).toBe("2026-12-14");
    expect(activeNotice(k, at("2026-12-08T00:00"))).toBeNull();
  });
  it("series tangguh = no next session, never skipped, never expires", () => {
    const k = notice({ kind: "tangguh", scope: "series" });
    expect(nextSession(k, at("2026-12-05T12:00"), P, CFG)).toBeNull();
    expect(isEmptyRecurring(k, at("2026-12-05T12:00"), P, CFG)).toBe(false);
    expect(activeNotice(k, at("2030-01-01T00:00"))?.scope).toBe("series");
  });
  it("a notice without scope is a series notice (as before 0013)", () => {
    expect(activeNotice(notice({ kind: "batal" }), at("2026-12-05T12:00"))?.scope).toBe("series");
  });
  it("an occurrence notice on a one-off slide is ignored", () => {
    expect(activeNotice({ topic: "x", notice: { kind: "batal", scope: "occurrence", occurrenceDate: "2026-12-07" } }, at("2026-12-05T12:00"))).toBeNull();
  });
  it("priority only while an occurrence notice is active", () => {
    const k = notice({ kind: "batal", scope: "occurrence", occurrenceDate: "2026-12-07" });
    expect(occurrenceNoticePriority(k, at("2026-12-07T12:00"))).toBe(true);
    expect(occurrenceNoticePriority(k, at("2026-12-08T00:00"))).toBe(false);
    expect(occurrenceNoticePriority(notice({ kind: "batal" }), at("2026-12-07T12:00"))).toBe(false);
  });
});

describe("sessionsBetween (Jadual Kuliah rows)", () => {
  it("tags a cancelled date, a postponed date and the moved session, sorted by start", () => {
    const k = kuliah({ freq: "weekly", days: [1, 4] }, { notice: { kind: "tangguh", scope: "occurrence", occurrenceDate: "2026-12-07", newAt: "2026-12-09T20:45" } });
    expect(sessionsBetween(k, "2026-12-07", "2026-12-13", at("2026-12-06T12:00"), P, CFG).map((s) => `${s.date} ${s.status}`))
      .toEqual(["2026-12-07 postponed", "2026-12-09 moved", "2026-12-10 scheduled"]);
    const b = kuliah({ freq: "weekly", days: [1, 4] }, { notice: { kind: "batal", scope: "occurrence", occurrenceDate: "2026-12-10" } });
    expect(sessionsBetween(b, "2026-12-07", "2026-12-13", at("2026-12-06T12:00"), P, CFG).map((s) => s.status))
      .toEqual(["scheduled", "cancelled"]);
  });
});

describe("isEmptyRecurring (§4.3)", () => {
  it("no future session → empty", () => {
    const k = kuliah({ freq: "weekly", days: [1], endDate: "2026-12-14" });
    expect(isEmptyRecurring(k, at("2026-12-14T12:00"), P, CFG)).toBe(false);
    expect(isEmptyRecurring(k, at("2026-12-15T00:00"), P, CFG)).toBe(true);
  });
  it("showDaysBefore = 2: skipped until 2 calendar days before, at the 23:59 / 00:00 boundary", () => {
    const k = kuliah({ freq: "weekly", days: [1], showDaysBefore: 2 }); // Mon 7 Dec
    expect(isEmptyRecurring(k, at("2026-12-04T23:59"), P, CFG)).toBe(true); // Fri: 3 days
    expect(isEmptyRecurring(k, at("2026-12-05T00:00"), P, CFG)).toBe(false); // Sat: 2 days
    expect(isEmptyRecurring(k, at("2026-12-07T21:00"), P, CFG)).toBe(false); // during the session
    expect(isEmptyRecurring(k, at("2026-12-08T09:00"), P, CFG)).toBe(true); // next is 14 Dec
  });
  it("showDaysBefore = 0: on the day only", () => {
    const k = kuliah({ freq: "weekly", days: [1], showDaysBefore: 0 });
    expect(isEmptyRecurring(k, at("2026-12-06T23:59"), P, CFG)).toBe(true);
    expect(isEmptyRecurring(k, at("2026-12-07T00:00"), P, CFG)).toBe(false);
  });
  it("not empty while a notice is active, even outside showDaysBefore", () => {
    const k = kuliah({ freq: "weekly", days: [1], showDaysBefore: 0 }, { notice: { kind: "batal", scope: "occurrence", occurrenceDate: "2026-12-14" } });
    expect(isEmptyRecurring(k, at("2026-12-09T12:00"), P, CFG)).toBe(false);
  });
  it("a one-off kuliah is never empty by this rule", () => {
    expect(isEmptyRecurring({ topic: "x" }, at("2026-12-09T12:00"))).toBe(false);
  });
});

describe("labels (§4.4)", () => {
  it("BM", () => {
    expect(recurrenceLabel(rec({ freq: "weekly", days: [1, 4] }))).toBe("Setiap Isnin & Khamis · 8:45 malam");
    expect(recurrenceLabel(rec({ freq: "weekly", days: [1, 3, 5] }), "ms", true)).toBe("Setiap Isnin, Rabu & Jumaat · 20:45");
    expect(recurrenceLabel(rec({ freq: "weekly", days: [6], interval: 2, time: { kind: "after_prayer", waktu: "maghrib" } })))
      .toBe("Selang seminggu, Sabtu · selepas Maghrib");
    expect(recurrenceLabel(rec({ freq: "monthly", monthlyMode: "nth_weekday", nth: 1, weekday: 6, time: { kind: "fixed", at: "09:00" } })))
      .toBe("Sabtu pertama setiap bulan · 9:00 pagi");
    expect(recurrenceLabel(rec({ freq: "monthly", monthlyMode: "nth_weekday", nth: -1, weekday: 6 }))).toBe("Sabtu terakhir setiap bulan · 8:45 malam");
    expect(recurrenceLabel(rec({ freq: "monthly", monthlyMode: "day_of_month", dayOfMonth: 15, time: { kind: "after_prayer", waktu: "isyak" } })))
      .toBe("Setiap 15 haribulan · selepas Isyak");
    expect(recurrenceLabel(rec({ freq: "weekly", days: [1, 2, 3, 4, 5, 6, 7] }))).toBe("Setiap hari · 8:45 malam");
    expect(recurrenceLabel(rec({ freq: "weekly", days: [2], time: { kind: "after_prayer", waktu: "maghrib", offsetMin: 15 } })))
      .toBe("Setiap Selasa · 15 minit selepas Maghrib");
  });
  it("EN", () => {
    expect(recurrenceLabel(rec({ freq: "weekly", days: [1, 4] }), "en")).toBe("Every Monday & Thursday · 8:45 pm");
    expect(recurrenceLabel(rec({ freq: "weekly", days: [6], interval: 2, time: { kind: "after_prayer", waktu: "maghrib" } }), "en"))
      .toBe("Every other week, Saturday · after Maghrib");
    expect(recurrenceLabel(rec({ freq: "monthly", monthlyMode: "nth_weekday", nth: 1, weekday: 6, time: { kind: "fixed", at: "09:00" } }), "en"))
      .toBe("First Saturday of every month · 9:00 am");
    expect(recurrenceLabel(rec({ freq: "monthly", monthlyMode: "day_of_month", dayOfMonth: 22 }), "en", true)).toBe("Every 22nd of the month · 20:45");
  });
  it("Friday zohor reads 'selepas Solat Jumaat'", () => {
    const fri = rec({ freq: "weekly", days: [5], time: { kind: "after_prayer", waktu: "zohor" } });
    expect(sessionTimeLabel(fri)).toBe("selepas Solat Jumaat");
    expect(sessionTimeLabel(fri, "en")).toBe("after Friday prayer");
    const thuFri = rec({ freq: "weekly", days: [4, 5], time: { kind: "after_prayer", waktu: "zohor" } });
    expect(sessionTimeLabel(thuFri)).toBe("selepas Zohor");
    expect(sessionTimeLabel(thuFri, "ms", false, "2026-12-11")).toBe("selepas Solat Jumaat");
    expect(sessionTimeLabel(thuFri, "ms", false, "2026-12-10")).toBe("selepas Zohor");
  });
  it("≈ clock for an after-prayer session", () => {
    const ms = localToEpoch(2026, 12, 7, 19, 42);
    expect(approxClockLabel(ms)).toBe("≈ 7:42 malam");
    expect(approxClockLabel(ms, "en")).toBe("≈ 7:42 pm");
    expect(approxClockLabel(ms, "ms", true)).toBe("≈ 19:42");
    expect(localDateKey(ms)).toBe("2026-12-07");
  });
});
