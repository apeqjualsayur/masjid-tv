// The Berulang section (80-PRD §4.6) renders without a session: summary sentence, "5 sesi seterusnya"
// with ≈ times from the prayer data, the error texts, and ≥ 44 px tap targets.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_DURATIONS, localToEpoch, parseLocalDateTime, type ModeConfig, type PrayerLookup } from "@/core";
import { defaultRecurrenceForm, recurrenceJson, type RecurrenceForm } from "@/templates";
import { LangProvider } from "../i18n";
import ms from "../i18n/ms.json";
import { RecurrenceFields } from "./RecurrenceFields";

const CFG: ModeConfig = { durations: { ...DEFAULT_DURATIONS }, iqamahMin: { subuh: 10, zohor: 10, asar: 10, maghrib: 10, isyak: 10 } };
const P: PrayerLookup = (date) => {
  const [y, m, d] = date.split("-").map(Number);
  return { maghrib: localToEpoch(y, m, d, 19, 17) };
};
const NOW = parseLocalDateTime("2026-11-26T12:00")!;
const render = (form: RecurrenceForm, errors = {}, prayer: PrayerLookup = P) =>
  renderToStaticMarkup(
    <LangProvider>
      <RecurrenceFields form={form} onChange={() => {}} errors={errors} fields={{ topic: "Tafsir", recurrence: recurrenceJson(form) }} now={NOW} prayerForDate={prayer} settings={CFG} clock24h={false} />
    </LangProvider>,
  );

describe("Berulang section", () => {
  const monThu: RecurrenceForm = { ...defaultRecurrenceForm("2026-11-30"), days: [1, 4] };

  it("summary sentence and the next 5 sessions with ≈ times", () => {
    const out = render(monThu);
    expect(out).toContain("Setiap Isnin &amp; Khamis · selepas Maghrib");
    expect(out).toContain(ms.recurrence.nextFive);
    expect(out.match(/<li /g)).toHaveLength(5);
    expect(out).toContain("Isn, 30 Nov");
    expect(out).toContain("Kha, 3 Dis");
    expect(out).toContain("≈ 7:42 malam"); // 19:17 + 3 + 10 + 12
  });
  it("no prayer data: the label without a clock, never a guessed time", () => {
    const out = render(monThu, {}, () => null);
    expect(out).not.toContain("≈");
    expect(out).toContain(ms.recurrence.noTimes);
  });
  it("monthly: the nth-weekday selects; fixed time: a time input", () => {
    const out = render({ ...monThu, freq: "monthly", monthlyMode: "nth_weekday", nth: -1, weekday: 6, timeKind: "fixed", at: "09:00" });
    expect(out).toContain("Sabtu terakhir setiap bulan · 9:00 pagi");
    expect(out).toContain('type="time"');
    expect(out).toContain(ms.recurrence.nth["-1"]);
  });
  it("shows the error texts it is given", () => {
    const out = render({ ...monThu, days: [] }, { days: "required" });
    expect(out).toContain(ms.recurrence.err.days.required);
    expect(out).toContain(ms.recurrence.incomplete);
  });
  it("every button is at least 44 px tall", () => {
    const out = render({ ...monThu, skipDates: ["2026-12-28"] });
    const buttons = out.match(/<button[^>]*class="[^"]*"/g) ?? [];
    expect(buttons.length).toBeGreaterThan(10);
    for (const b of buttons) expect(b).toMatch(/\b(min-h-11|h-11|h-12)\b/);
  });
});
