import { describe, expect, it } from "vitest";
import { DEFAULT_DURATIONS, parseLocalDateTime, parseRecurrence, type ModeConfig, type PrayerLookup } from "@/core";
import { withdrawNotice, type NoticeRow } from "./notice";
import { validateFields } from "./schema";
import {
  applyOccurrenceNotice, applySeriesNotice, defaultRecurrenceForm, formFromFields, oneOffHasValues, recurrenceJson,
  recurringEndsAt, toOneOff, toRecurring, upcomingSessions, validateRecurrenceForm, withoutExpiredNotice, type RecurrenceForm,
} from "./recurrence-form";

const at = (s: string) => parseLocalDateTime(s)!;
const CFG: ModeConfig = { durations: { ...DEFAULT_DURATIONS }, iqamahMin: { subuh: 10, zohor: 10, asar: 10, maghrib: 10, isyak: 10 } };
const P: PrayerLookup = (date) => {
  const [y, m, d] = date.split("-").map(Number);
  return { maghrib: Date.UTC(y, m - 1, d, 19, 20) - 8 * 3_600_000 };
};
const ONE_OFF = { series: "Kuliah Maghrib", topic: "Tafsir", speaker: "Ustaz Ali", venue: "Dewan", date: "Isnin, 7 Disember 2026", dateIso: "2026-12-07", time: "Selepas Maghrib", durationMin: 60 };

describe("form ↔ fields.recurrence", () => {
  it("a new series: weekly on today's weekday, selepas Maghrib, from today", () => {
    const f = defaultRecurrenceForm("2026-11-30"); // Isnin
    expect(f).toMatchObject({ freq: "weekly", days: [1], timeKind: "after_prayer", waktu: "maghrib", startDate: "2026-11-30", show: "always" });
    expect(validateRecurrenceForm(f)).toEqual({});
  });
  it("weekly → only the weekly keys, and the DB/TV accept it", () => {
    const f: RecurrenceForm = { ...defaultRecurrenceForm("2026-12-01"), days: [4, 1, 4], interval: 2, skipDates: ["2027-01-04", "2026-12-28"], endDate: "2027-06-30" };
    const j = recurrenceJson(f);
    expect(j).toEqual({
      freq: "weekly", days: [1, 4], interval: 2, time: { kind: "after_prayer", waktu: "maghrib", offsetMin: 0 },
      startDate: "2026-12-01", endDate: "2027-06-30", skipDates: ["2026-12-28", "2027-01-04"], showDaysBefore: null,
    });
    expect(parseRecurrence(j)).not.toBeNull();
  });
  it("monthly nth weekday / day of month, fixed time, show N days before", () => {
    const base = defaultRecurrenceForm("2026-12-01");
    const nth = recurrenceJson({ ...base, freq: "monthly", monthlyMode: "nth_weekday", nth: -1, weekday: 6, timeKind: "fixed", at: "09:00", show: "before", showDaysBefore: 2 });
    expect(nth).toEqual({ freq: "monthly", monthlyMode: "nth_weekday", nth: -1, weekday: 6, time: { kind: "fixed", at: "09:00" }, startDate: "2026-12-01", endDate: null, skipDates: [], showDaysBefore: 2 });
    const dom = recurrenceJson({ ...base, freq: "monthly", monthlyMode: "day_of_month", dayOfMonth: 15 });
    expect(dom).toMatchObject({ freq: "monthly", monthlyMode: "day_of_month", dayOfMonth: 15 });
    expect(dom).not.toHaveProperty("days");
    expect(parseRecurrence(nth)).not.toBeNull();
    expect(parseRecurrence(dom)).not.toBeNull();
  });
  it("round trip: fields → form → fields", () => {
    const j = recurrenceJson({ ...defaultRecurrenceForm("2026-12-01"), freq: "monthly", monthlyMode: "nth_weekday", nth: 2, weekday: 3, waktu: "isyak", offsetMin: 15, show: "before", showDaysBefore: 0 });
    expect(recurrenceJson(formFromFields({ recurrence: j }, "2026-12-01")!)).toEqual(j);
    expect(formFromFields({ topic: "x" }, "2026-12-01")).toBeNull();
  });
  it("validation mirrors the DB check", () => {
    const base = defaultRecurrenceForm("2026-12-01");
    expect(validateRecurrenceForm({ ...base, days: [] })).toEqual({ days: "required" });
    expect(validateRecurrenceForm({ ...base, freq: "monthly", monthlyMode: "day_of_month", dayOfMonth: 31 })).toEqual({ dayOfMonth: "range" });
    expect(validateRecurrenceForm({ ...base, timeKind: "fixed", at: "" })).toEqual({ at: "required" });
    expect(validateRecurrenceForm({ ...base, offsetMin: 61 })).toEqual({ offsetMin: "range" });
    expect(validateRecurrenceForm({ ...base, endDate: "2026-11-30" })).toEqual({ endDate: "beforeStart" });
    expect(validateRecurrenceForm({ ...base, skipDates: Array.from({ length: 31 }, (_, i) => `2027-01-${String(i + 1).padStart(2, "0")}`) })).toEqual({ skipDates: "tooMany" });
    expect(validateRecurrenceForm({ ...base, show: "before", showDaysBefore: 15 })).toEqual({ showDaysBefore: "range" });
    expect(validateRecurrenceForm({ ...base, startDate: "" })).toEqual({ startDate: "required" });
  });
});

describe("Sekali ↔ Berulang", () => {
  it("to Berulang: the one-off date/time are cleared and recurrence set; other fields kept", () => {
    const f = toRecurring(ONE_OFF, defaultRecurrenceForm("2026-12-01"));
    expect(f).not.toHaveProperty("date");
    expect(f).not.toHaveProperty("dateIso");
    expect(f).not.toHaveProperty("time");
    expect(f).toMatchObject({ topic: "Tafsir", speaker: "Ustaz Ali", venue: "Dewan", durationMin: 60 });
    expect(parseRecurrence(f.recurrence)).not.toBeNull();
  });
  it("a recurring kuliah needs no one-off date/time (hidden and not validated); a one-off one still does", () => {
    const f = toRecurring(ONE_OFF, defaultRecurrenceForm("2026-12-01"));
    expect(validateFields("kuliah", f)).toEqual({});
    const e = validateFields("kuliah", toOneOff(f));
    expect(Object.keys(e).sort()).toEqual(["date", "time"]);
  });
  it("back to Sekali removes fields.recurrence", () => {
    expect(toOneOff(toRecurring(ONE_OFF, defaultRecurrenceForm("2026-12-01")))).not.toHaveProperty("recurrence");
  });
  it("asks before clearing only when something was entered (date, time or days_of_week)", () => {
    expect(oneOffHasValues(ONE_OFF, [])).toBe(true);
    expect(oneOffHasValues({ topic: "x", date: "", time: "" }, [])).toBe(false);
    expect(oneOffHasValues({ topic: "x" }, [5])).toBe(true);
  });
  it("ends_at = 23:59 Malaysia time of the end date, or none", () => {
    expect(new Date(recurringEndsAt("2027-06-30")!).toISOString()).toBe("2027-06-30T15:59:00.000Z");
    expect(recurringEndsAt("")).toBeNull();
    expect(recurringEndsAt(null)).toBeNull();
  });
});

describe("5 sesi seterusnya", () => {
  const k = toRecurring(ONE_OFF, { ...defaultRecurrenceForm("2026-12-01"), days: [1] });
  it("lists the next sessions with their ≈ start", () => {
    const s = upcomingSessions(k, at("2026-12-02T12:00"), 5, P, CFG);
    expect(s.map((x) => x.date)).toEqual(["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04"]);
    expect(new Date(s[0].startAt! + 8 * 3_600_000).toISOString().slice(11, 16)).toBe("19:45");
  });
  it("still lists a session whose occurrence is cancelled (the picker needs real dates)", () => {
    const c = { ...k, notice: { kind: "batal", scope: "occurrence", occurrenceDate: "2026-12-07" } };
    expect(upcomingSessions(c, at("2026-12-02T12:00"), 2, P, CFG).map((x) => x.date)).toEqual(["2026-12-07", "2026-12-14"]);
  });
  it("stops at the end date", () => {
    const e = toRecurring(ONE_OFF, { ...defaultRecurrenceForm("2026-12-01"), days: [1], endDate: "2026-12-14" });
    expect(upcomingSessions(e, at("2026-12-02T12:00"), 5, P, CFG)).toHaveLength(2);
  });
});

describe("notices on a recurring kuliah", () => {
  const rec = toRecurring(ONE_OFF, { ...defaultRecurrenceForm("2026-12-01"), days: [1] });
  const row: NoticeRow = { fields: rec, priority: false, endsAt: null };

  it("Sesi ini sahaja: scope + occurrenceDate saved; priority and ends_at unchanged", () => {
    const r = applyOccurrenceNotice(row, { kind: "batal", newAt: null, reason: " Penceramah uzur " }, "2026-12-07", at("2026-12-02T12:00"));
    expect(r.fields.notice).toMatchObject({ kind: "batal", scope: "occurrence", occurrenceDate: "2026-12-07", newAt: null, reason: "Penceramah uzur", prevPriority: false });
    expect(r.priority).toBe(false);
    expect(r.endsAt).toBeNull();
    const t = applyOccurrenceNotice({ ...row, priority: true, endsAt: 123 }, { kind: "tangguh", newAt: "2026-12-09T20:45", reason: "" }, "2026-12-07", at("2026-12-02T12:00"));
    expect(t).toMatchObject({ priority: true, endsAt: 123 });
    expect(t.fields.notice).toMatchObject({ newAt: "2026-12-09T20:45", reason: null });
  });
  it("Tarik balik after Sesi ini sahaja keeps the priority as it was", () => {
    const on = applyOccurrenceNotice({ ...row, priority: true }, { kind: "batal", newAt: null, reason: "" }, "2026-12-07", at("2026-12-02T12:00"));
    expect(withdrawNotice(on).priority).toBe(true);
    const off = applyOccurrenceNotice(row, { kind: "batal", newAt: null, reason: "" }, "2026-12-07", at("2026-12-02T12:00"));
    expect(withdrawNotice(off).priority).toBe(false);
  });
  it("Semua sesi · Tangguh: never a new date; priority on as before", () => {
    const r = applySeriesNotice(row, { kind: "tangguh", newAt: "2026-12-09T20:45", reason: "Cuti" }, "2026-12-07", at("2026-12-02T12:00"));
    expect(r.fields.notice).toMatchObject({ kind: "tangguh", scope: "series", newAt: null, reason: "Cuti" });
    expect(r.priority).toBe(true);
    expect(r.fields).not.toHaveProperty("dateIso");
  });
  it("Semua sesi · Batal: ends after the next session (as 60-PRD §3.3, E = next session)", () => {
    const r = applySeriesNotice(row, { kind: "batal", newAt: null, reason: "" }, "2026-12-07", at("2026-12-02T12:00"));
    expect(new Date(r.endsAt!).toISOString()).toBe("2026-12-07T15:59:00.000Z");
    expect(r.fields.notice).toMatchObject({ kind: "batal", scope: "series" });
  });
  it("stale cleanup removes an expired occurrence notice only", () => {
    const n = applyOccurrenceNotice(row, { kind: "batal", newAt: null, reason: "" }, "2026-12-07", at("2026-12-02T12:00")).fields;
    expect(withoutExpiredNotice(n, at("2026-12-07T23:59"))).toBeNull();
    expect(withoutExpiredNotice(n, at("2026-12-08T00:00"))).not.toHaveProperty("notice");
    const series = applySeriesNotice(row, { kind: "tangguh", newAt: null, reason: "" }, null, at("2026-12-02T12:00")).fields;
    expect(withoutExpiredNotice(series, at("2030-01-01T00:00"))).toBeNull();
    expect(withoutExpiredNotice(rec, at("2030-01-01T00:00"))).toBeNull();
  });
});
