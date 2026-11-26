"use client";
// Kuliah: Sekali | Berulang and the Berulang section (_specs/80-PRD-ajk-recurring.md §4.6): Mingguan /
// Bulanan, day chips, interval, nth weekday or haribulan 1–28, Waktu tetap | Selepas solat + minit,
// Mula / Tamat, Tarikh cuti chips (≤ 30), Paparan; then the live summary and "5 sesi seterusnya".
import { useId, useMemo, useState } from "react";
import {
  approxClockLabel, parseRecurrence, recurrenceLabel, sessionTimeLabel, weekdayOfDateKey,
  type ModeConfig, type PrayerKey, type PrayerLookup,
} from "@/core";
import {
  OFFSET_MAX, SHOW_DAYS_MAX, SKIP_DATES_MAX, recurrenceJson, upcomingSessions, type RecurrenceErrors, type RecurrenceForm,
} from "@/templates";
import { shortDate } from "../content/logic";
import { useT } from "../i18n";

const label = "text-[13px] font-bold text-[#3A4E45]";
const box = "h-12 w-full min-w-0 rounded-xl border bg-white px-3 text-[16px] text-adm-ink focus-visible:outline-2 focus-visible:outline-adm-green";
const errText = "text-[13px] font-semibold text-adm-danger";
const WAKTU: PrayerKey[] = ["subuh", "zohor", "asar", "maghrib", "isyak"];
const NTH = [1, 2, 3, 4, -1] as const;

/** Two or more mutually exclusive choices as one control (≥ 44 px targets). */
export function Segmented<T extends string | number>({ value, options, onChange, labelledBy }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; labelledBy: string;
}) {
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className="grid rounded-xl bg-[#E3ECE7] p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={`min-h-11 rounded-[9px] px-2 text-[14px] font-bold focus-visible:outline-2 focus-visible:outline-adm-green ${on ? "bg-white text-adm-ink shadow-[0_1px_3px_rgba(18,38,30,0.12)]" : "text-adm-muted"}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** "Isn, 30 Nov" / "Mon, 30 Nov" */
export function sessionDateLabel(date: string, lang: "ms" | "en", dayShort: (d: number) => string): string {
  return `${dayShort(weekdayOfDateKey(date) || 7)}, ${shortDate(date, lang)}`;
}

export function RecurrenceFields({ form, onChange, errors, fields, now, prayerForDate, settings, clock24h }: {
  form: RecurrenceForm;
  onChange: (f: RecurrenceForm) => void;
  errors: RecurrenceErrors;
  /** The slide fields as they will be saved (for the session list). */
  fields: Record<string, unknown>;
  now: number;
  prayerForDate: PrayerLookup;
  settings: ModeConfig | null;
  clock24h: boolean;
}) {
  const { t, lang } = useT();
  const id = useId();
  const [skipInput, setSkipInput] = useState("");
  const set = (patch: Partial<RecurrenceForm>) => onChange({ ...form, ...patch });
  const dayShort = (d: number) => t(`schedule.day.${d}`);
  const err = (k: keyof RecurrenceErrors) => errors[k] && <p role="alert" className={errText}>{t(`recurrence.err.${k}.${errors[k]}`, { max: k === "skipDates" ? SKIP_DATES_MAX : k === "offsetMin" ? OFFSET_MAX : SHOW_DAYS_MAX })}</p>;

  const rec = parseRecurrence(recurrenceJson(form));
  const summary = rec ? recurrenceLabel(rec, lang, clock24h) : null;
  const sessions = useMemo(
    () => (rec && settings ? upcomingSessions(fields, now, 5, prayerForDate, settings) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(fields.recurrence), fields.durationMin, now, prayerForDate, settings],
  );

  const addSkip = () => {
    if (!skipInput || form.skipDates.includes(skipInput) || form.skipDates.length >= SKIP_DATES_MAX) return;
    set({ skipDates: [...form.skipDates, skipInput].sort() });
    setSkipInput("");
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Kekerapan */}
      <div className="flex flex-col gap-2">
        <span id={`${id}-freq`} className={label}>{t("recurrence.freq")}</span>
        <Segmented labelledBy={`${id}-freq`} value={form.freq} onChange={(v) => set({ freq: v })} options={[{ value: "weekly", label: t("recurrence.weekly") }, { value: "monthly", label: t("recurrence.monthly") }]} />
      </div>

      {form.freq === "weekly" ? (
        <>
          <div className="flex flex-col gap-2">
            <span id={`${id}-days`} className={label}>{t("recurrence.days")}</span>
            <div role="group" aria-labelledby={`${id}-days`} className="grid grid-cols-7 gap-1.5">
              {[1, 2, 3, 4, 5, 6, 7].map((d) => {
                const on = form.days.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    aria-label={t(`schedule.dayFull.${d}`)}
                    onClick={() => set({ days: on ? form.days.filter((x) => x !== d) : [...form.days, d].sort((a, b) => a - b) })}
                    className={`h-11 rounded-xl border-[1.5px] text-[13px] font-bold focus-visible:outline-2 focus-visible:outline-adm-green ${on ? "border-adm-green bg-adm-green text-white" : "border-adm-line bg-white text-adm-muted"}`}
                  >
                    {dayShort(d)}
                  </button>
                );
              })}
            </div>
            {err("days")}
          </div>
          <div className="flex flex-col gap-2">
            <span id={`${id}-int`} className="sr-only">{t("recurrence.interval")}</span>
            <Segmented labelledBy={`${id}-int`} value={form.interval} onChange={(v) => set({ interval: v })} options={[{ value: 1, label: t("recurrence.everyWeek") }, { value: 2, label: t("recurrence.everyOtherWeek") }]} />
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-2">
          <span id={`${id}-mm`} className="sr-only">{t("recurrence.monthlyMode")}</span>
          <Segmented labelledBy={`${id}-mm`} value={form.monthlyMode} onChange={(v) => set({ monthlyMode: v })} options={[{ value: "nth_weekday", label: t("recurrence.nthWeekday") }, { value: "day_of_month", label: t("recurrence.dayOfMonth") }]} />
          {form.monthlyMode === "nth_weekday" ? (
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1.5">
                <span className={label}>{t("recurrence.weekday")}</span>
                <select value={form.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })} className={`${box} border-adm-line`}>
                  {[1, 2, 3, 4, 5, 6, 7].map((d) => <option key={d} value={d}>{t(`schedule.dayFull.${d}`)}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1.5">
                <span className={label}>{t("recurrence.week")}</span>
                <select value={form.nth} onChange={(e) => set({ nth: Number(e.target.value) as RecurrenceForm["nth"] })} className={`${box} border-adm-line`}>
                  {NTH.map((n) => <option key={n} value={n}>{t(`recurrence.nth.${n}`)}</option>)}
                </select>
              </label>
            </div>
          ) : (
            <label className="flex flex-col gap-1.5">
              <span className={label}>{t("recurrence.dayOfMonthLabel")}</span>
              <select value={form.dayOfMonth} onChange={(e) => set({ dayOfMonth: Number(e.target.value) })} aria-invalid={Boolean(errors.dayOfMonth)} className={`${box} border-adm-line`}>
                {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
              <span className="text-[12px] text-adm-muted">{t("recurrence.dayOfMonthHint")}</span>
              {err("dayOfMonth")}
            </label>
          )}
        </div>
      )}

      {/* Masa */}
      <div className="flex flex-col gap-2">
        <span id={`${id}-time`} className={label}>{t("recurrence.time")}</span>
        <Segmented labelledBy={`${id}-time`} value={form.timeKind} onChange={(v) => set({ timeKind: v })} options={[{ value: "fixed", label: t("recurrence.fixed") }, { value: "after_prayer", label: t("recurrence.afterPrayer") }]} />
        {form.timeKind === "fixed" ? (
          <>
            <input type="time" aria-label={t("recurrence.fixed")} value={form.at} onChange={(e) => set({ at: e.target.value })} aria-invalid={Boolean(errors.at)} className={`${box} ${errors.at ? "border-adm-danger" : "border-adm-line"}`} />
            {err("at")}
          </>
        ) : (
          <>
            <select aria-label={t("recurrence.waktu")} value={form.waktu} onChange={(e) => set({ waktu: e.target.value as PrayerKey })} className={`${box} border-adm-line`}>
              {WAKTU.map((w) => <option key={w} value={w}>{t(`recurrence.after.${w}`)}</option>)}
            </select>
            <label className="flex items-center gap-2">
              <span className="flex-none text-[14px] font-bold">+</span>
              <input inputMode="numeric" aria-label={t("recurrence.offset")} value={String(form.offsetMin)} onChange={(e) => set({ offsetMin: e.target.value.trim() === "" ? 0 : Number(e.target.value) })} aria-invalid={Boolean(errors.offsetMin)} className={`h-12 w-20 flex-none rounded-xl border bg-white px-3 text-[16px] text-adm-ink focus-visible:outline-2 focus-visible:outline-adm-green ${errors.offsetMin ? "border-adm-danger" : "border-adm-line"}`} />
              <span className="min-w-0 text-[14px] leading-[1.3]">{t("recurrence.minutesAfter")}</span>
            </label>
            <span className="text-[12px] leading-[1.4] text-adm-muted">{t("recurrence.afterPrayerHint")}</span>
            {err("offsetMin")}
          </>
        )}
      </div>

      {/* Mula / Tamat */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className={label}>{t("recurrence.startDate")}</span>
          <input type="date" value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} aria-invalid={Boolean(errors.startDate)} className={`${box} ${errors.startDate ? "border-adm-danger" : "border-adm-line"}`} />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className={label}>{t("recurrence.endDate")}</span>
          <input type="date" value={form.endDate} onChange={(e) => set({ endDate: e.target.value })} aria-invalid={Boolean(errors.endDate)} className={`${box} ${errors.endDate ? "border-adm-danger" : "border-adm-line"}`} />
        </label>
      </div>
      {err("startDate")}
      {err("endDate")}
      <span className="-mt-2 text-[12px] text-adm-muted">{t("recurrence.endHint")}</span>

      {/* Tarikh cuti */}
      <div className="flex flex-col gap-2">
        <span id={`${id}-skip`} className={label}>{t("recurrence.skipDates")} <span className="font-semibold text-adm-muted">({form.skipDates.length}/{SKIP_DATES_MAX})</span></span>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
          <input type="date" aria-labelledby={`${id}-skip`} value={skipInput} onChange={(e) => setSkipInput(e.target.value)} className={`${box} border-adm-line`} />
          <button type="button" onClick={addSkip} disabled={!skipInput || form.skipDates.length >= SKIP_DATES_MAX} className="h-12 rounded-xl border-[1.5px] border-adm-green bg-white px-4 text-[14px] font-bold text-adm-green disabled:opacity-50">
            {t("recurrence.addSkip")}
          </button>
        </div>
        {form.skipDates.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {form.skipDates.map((d) => (
              <li key={d}>
                <button type="button" onClick={() => set({ skipDates: form.skipDates.filter((x) => x !== d) })} aria-label={t("recurrence.removeSkip", { date: sessionDateLabel(d, lang, dayShort) })} className="flex min-h-11 items-center gap-1.5 rounded-full border border-adm-line bg-white px-3 text-[13px] font-semibold">
                  {sessionDateLabel(d, lang, dayShort)} <span aria-hidden className="text-[16px] text-adm-muted">×</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <span className="text-[12px] text-adm-muted">{t("recurrence.skipHint")}</span>
        {err("skipDates")}
      </div>

      {/* Paparan */}
      <div className="flex flex-col gap-2">
        <span id={`${id}-show`} className={label}>{t("recurrence.show")}</span>
        <Segmented labelledBy={`${id}-show`} value={form.show} onChange={(v) => set({ show: v })} options={[{ value: "always", label: t("recurrence.showAlways") }, { value: "before", label: t("recurrence.showBefore") }]} />
        {form.show === "before" && (
          <label className="flex items-center gap-2 text-[14px]">
            <span>{t("recurrence.showBeforeA")}</span>
            <select value={form.showDaysBefore} onChange={(e) => set({ showDaysBefore: Number(e.target.value) })} className="h-12 w-24 flex-none rounded-xl border border-adm-line bg-white px-3 text-[16px] text-adm-ink focus-visible:outline-2 focus-visible:outline-adm-green">
              {Array.from({ length: SHOW_DAYS_MAX + 1 }, (_, i) => i).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <span>{t("recurrence.showBeforeB")}</span>
          </label>
        )}
        {form.show === "before" && <span className="text-[12px] text-adm-muted">{t("recurrence.showBeforeHint")}</span>}
        {err("showDaysBefore")}
      </div>

      {/* Ringkasan + 5 sesi seterusnya */}
      <div aria-live="polite" className="flex flex-col gap-2 rounded-[14px] bg-adm-soft p-3.5">
        <span className="text-[15px] font-extrabold text-adm-green-dark">{summary ?? t("recurrence.incomplete")}</span>
        {rec && (
          <>
            <span className={label}>{t("recurrence.nextFive")}</span>
            {sessions.length === 0 ? (
              <span className="text-[13px] text-adm-muted">{t("recurrence.noSessions")}</span>
            ) : (
              <ol className="flex flex-col gap-1">
                {sessions.map((s) => (
                  <li key={s.date} className="flex flex-wrap items-baseline gap-x-2 text-[14px]">
                    <span className="font-bold">{sessionDateLabel(s.date, lang, dayShort)}</span>
                    <span>· {sessionTimeLabel(rec, lang, clock24h, s.date)}</span>
                    {rec.time.kind === "after_prayer" && (
                      <span className="text-[13px] text-adm-muted">{s.startAt !== null ? approxClockLabel(s.startAt, lang, clock24h) : t("recurrence.noTimes")}</span>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </div>
    </div>
  );
}
