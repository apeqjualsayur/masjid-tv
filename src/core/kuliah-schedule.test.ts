// Jadual Kuliah Mingguan (80-PRD §5): sessions of the range from every published kuliah.
import { describe, expect, it } from "vitest";
import { buildKuliahSchedule, kuliahScheduleIsEmpty, parseKuliahEntries, scheduleOptions, scheduleRange, scheduleRangeLabel, type KuliahEntry } from "./kuliah-schedule";
import type { ModeConfig } from "./modes";
import type { PrayerLookup } from "./recurrence";
import { slideIsEmpty } from "./slide-empty";
import { templateLive } from "./template-live";
import { localToEpoch, parseLocalDateTime } from "./time";

const at = (s: string) => parseLocalDateTime(s)!;
const SETTINGS: ModeConfig = {
  durations: { preAzanMin: 10, azanMin: 3, solatMin: 10, khutbahMin: 30, jumaatSolatMin: 15, showFridayInfo: true },
  iqamahMin: { subuh: 10, zohor: 10, asar: 10, maghrib: 10, isyak: 10 },
};
const PRAYER: PrayerLookup = (d) => {
  const [y, m, day] = d.split("-").map(Number);
  return { subuh: localToEpoch(y, m, day, 5, 50), zohor: localToEpoch(y, m, day, 13, 5), maghrib: localToEpoch(y, m, day, 19, 10) };
};
const REC = { freq: "weekly", days: [1], interval: 1, time: { kind: "after_prayer", waktu: "maghrib", offsetMin: 0 }, startDate: "2026-11-02", endDate: null, skipDates: [], showDaysBefore: null };
const kuliah = (id: string, f: Record<string, unknown>, endsAt: string | null = null): KuliahEntry => ({ id, startsAt: null, endsAt, fields: { series: "Kuliah", topic: `Tajuk ${id}`, speaker: `Ustaz ${id}`, venue: "Dewan", ...f } });
const MAGHRIB = kuliah("M", { recurrence: REC });
const ISYAK = kuliah("I", { recurrence: { ...REC, days: [4], time: { kind: "fixed", at: "21:30" } } });
const ONE_OFF = kuliah("K", { date: "Rabu, 2 Disember 2026", dateIso: "2026-12-02", time: "8:45 malam" });
const OPTS = { range: "7_hari" as const, includeOneOff: true, maxRows: 8 };
const build = (entries: KuliahEntry[], now: string, opts = OPTS) => buildKuliahSchedule(entries, at(now), PRAYER, SETTINGS, opts);
const flat = (s: ReturnType<typeof build>) => s.days.flatMap((d) => d.rows.map((r) => `${r.date} ${r.time}${r.tag ? ` [${r.tag}]` : ""} ${r.topic}`));

describe("range", () => {
  it("7_hari = today + 6; minggu_ini = Isnin–Ahad of this week", () => {
    expect(scheduleRange("7_hari", at("2026-11-28T10:00"))).toEqual({ from: "2026-11-28", to: "2026-12-04" });
    expect(scheduleRange("minggu_ini", at("2026-11-28T10:00"))).toEqual({ from: "2026-11-23", to: "2026-11-29" });
    expect(scheduleRange("minggu_ini", at("2026-11-29T10:00"))).toEqual({ from: "2026-11-23", to: "2026-11-29" }); // Ahad = end of the week
    expect(scheduleRangeLabel("2026-11-28", "2026-12-04")).toBe("28 Nov – 4 Dis");
    expect(scheduleRangeLabel("2026-12-01", "2026-12-07")).toBe("1 – 7 Dis");
  });
});

describe("buildKuliahSchedule", () => {
  it("recurring + one-off sorted by start, grouped by day, ≈ times for after-prayer sessions", () => {
    const s = build([ONE_OFF, ISYAK, MAGHRIB], "2026-11-28T10:00");
    expect(flat(s)).toEqual([
      "2026-11-30 Selepas Maghrib Tajuk M",
      "2026-12-02 8:45 malam Tajuk K",
      "2026-12-03 9:30 malam Tajuk I",
    ]);
    expect(s.days.map((d) => d.label)).toEqual(["Isnin, 30 Nov", "Rabu, 2 Dis", "Khamis, 3 Dis"]);
    expect(s.days[0].rows[0]).toMatchObject({ approx: "≈ 7:33", speaker: "Ustaz M", finished: false });
    expect(buildKuliahSchedule([MAGHRIB], at("2026-11-28T10:00"), PRAYER, SETTINGS, OPTS, true).days[0].rows[0].approx).toBe("≈ 19:33");
    expect(s.days[1].rows[0].approx).toBeUndefined();
  });

  it("includeOneOff false leaves one-off kuliah out", () => {
    expect(flat(build([ONE_OFF, MAGHRIB], "2026-11-28T10:00", { ...OPTS, includeOneOff: false }))).toEqual(["2026-11-30 Selepas Maghrib Tajuk M"]);
  });

  it("occurrence batal: the session stays on its day, tagged Dibatalkan", () => {
    const batal = kuliah("M", { recurrence: REC, notice: { kind: "batal", scope: "occurrence", occurrenceDate: "2026-11-30", newAt: null } });
    expect(flat(build([batal], "2026-11-28T10:00"))).toEqual(["2026-11-30 Selepas Maghrib [dibatalkan] Tajuk M"]);
  });

  it("a session moved INTO the range shows on its new date (Tarikh baru); its old date outside is not listed", () => {
    const moved = kuliah("M", { recurrence: REC, notice: { kind: "tangguh", scope: "occurrence", occurrenceDate: "2026-12-07", newAt: "2026-12-01T20:45" } });
    expect(flat(build([moved], "2026-11-28T10:00"))).toEqual(["2026-11-30 Selepas Maghrib Tajuk M", "2026-12-01 8:45 malam [tarikh_baru] Tajuk M"]);
    // within the range: both the old date (Ditangguhkan) and the new one
    const inside = kuliah("I", { recurrence: { ...REC, days: [4], time: { kind: "fixed", at: "21:30" } }, notice: { kind: "tangguh", scope: "occurrence", occurrenceDate: "2026-12-03", newAt: "2026-12-04T21:30" } });
    expect(flat(build([inside], "2026-11-28T10:00"))).toEqual(["2026-12-03 9:30 malam [ditangguhkan] Tajuk I", "2026-12-04 9:30 malam [tarikh_baru] Tajuk I"]);
  });

  it("one-off kuliah with Tangguh: old date tagged, new date added", () => {
    const t = kuliah("K", { date: "x", dateIso: "2026-12-02", time: "8:45 malam", notice: { kind: "tangguh", newAt: "2026-12-04T20:45" } });
    expect(flat(build([t], "2026-11-28T10:00"))).toEqual(["2026-12-02 8:45 malam [ditangguhkan] Tajuk K", "2026-12-04 8:45 malam [tarikh_baru] Tajuk K"]);
  });

  it("today is marked; a session finished today is muted", () => {
    const s = build([ISYAK, MAGHRIB], "2026-11-30T21:15"); // Isnin: Maghrib started 19:33, + 90 min = 21:03
    expect(s.days[0]).toMatchObject({ date: "2026-11-30", today: true });
    expect(s.days[0].rows[0].finished).toBe(true);
    expect(s.days[1]).toMatchObject({ date: "2026-12-03", today: false });
    expect(s.days[1].rows[0].finished).toBe(false);
  });

  it("more sessions than maxRows: maxRows − 1 rows + '+ N sesi lagi'", () => {
    const daily = kuliah("D", { recurrence: { ...REC, days: [1, 2, 3, 4, 5, 6, 7], time: { kind: "fixed", at: "06:30" } } });
    const s = build([daily], "2026-11-28T05:00", { ...OPTS, maxRows: 5 });
    expect(s.total).toBe(7);
    expect(s.days.flatMap((d) => d.rows)).toHaveLength(4);
    expect(s.more).toBe(3);
    expect(build([daily], "2026-11-28T05:00", { ...OPTS, maxRows: 10 }).more).toBe(0);
  });

  it("a slide whose ends_at has passed is left out; starts_at does not hide it", () => {
    expect(build([{ ...MAGHRIB, endsAt: "2026-11-27T00:00:00+08:00" }], "2026-11-28T10:00").total).toBe(0);
    expect(build([{ ...MAGHRIB, startsAt: "2026-12-15T00:00:00+08:00" }], "2026-11-28T10:00").total).toBe(1);
  });

  it("Friday zohor reads 'Selepas Solat Jumaat'", () => {
    const j = kuliah("J", { recurrence: { ...REC, days: [5], time: { kind: "after_prayer", waktu: "zohor", offsetMin: 0 } } });
    expect(flat(build([j], "2026-11-28T10:00"))).toEqual(["2026-12-04 Selepas Solat Jumaat Tajuk J"]);
  });
});

describe("skip rule, options, bundle parsing, live", () => {
  it("no session in range → empty (the slide is skipped)", () => {
    expect(kuliahScheduleIsEmpty({}, [], at("2026-11-28T10:00"), PRAYER, SETTINGS)).toBe(true);
    expect(kuliahScheduleIsEmpty({}, [MAGHRIB], at("2026-11-28T10:00"), PRAYER, SETTINGS)).toBe(false);
    expect(slideIsEmpty("jadual_kuliah", {}, { kuliahSchedule: [MAGHRIB] }, at("2026-11-28T10:00"))).toBe(false);
    expect(slideIsEmpty("jadual_kuliah", {}, {}, at("2026-11-28T10:00"))).toBe(true);
    expect(templateLive("jadual_kuliah", {}, at("2026-11-28T10:00"))).toBeUndefined();
  });

  it("options: defaults and clamping", () => {
    expect(scheduleOptions({})).toEqual({ range: "7_hari", includeOneOff: true, maxRows: 8 });
    expect(scheduleOptions({ range: "minggu_ini", includeOneOff: false, maxRows: 99 })).toEqual({ range: "minggu_ini", includeOneOff: false, maxRows: 10 });
    expect(scheduleOptions({ maxRows: 2 }).maxRows).toBe(5);
  });

  it("bundle kuliahSchedule: missing or bad → [], at most 30", () => {
    expect(parseKuliahEntries(undefined)).toEqual([]);
    expect(parseKuliahEntries([{ id: "a", fields: {} }, { id: 1 }, null, { id: "b", fields: [] }])).toEqual([{ id: "a", fields: {}, startsAt: null, endsAt: null }]);
    expect(parseKuliahEntries(Array.from({ length: 40 }, (_, i) => ({ id: `k${i}`, fields: {} })))).toHaveLength(30);
  });

  it("live: title (default), range label, days and more", () => {
    const l = templateLive("jadual_kuliah", {}, at("2026-11-28T10:00"), false, { kuliahSchedule: [MAGHRIB, ONE_OFF], prayerForDate: PRAYER, modeSettings: SETTINGS })?.kuliahSchedule;
    expect(l).toMatchObject({ title: "Jadual Kuliah Mingguan", range: "28 Nov – 4 Dis", more: 0 });
    expect(l?.days).toHaveLength(2);
    // without the screen's durations no ≈ time is guessed
    const noSettings = templateLive("jadual_kuliah", { title: "Kuliah Minggu Ini" }, at("2026-11-28T10:00"), false, { kuliahSchedule: [MAGHRIB], prayerForDate: PRAYER });
    expect(noSettings?.kuliahSchedule?.title).toBe("Kuliah Minggu Ini");
    expect(noSettings?.kuliahSchedule?.days[0].rows[0].approx).toBeUndefined();
  });
});
