// Per-template "isEmpty" rule for the playlist skip (_specs/60-PRD-enhancements.md §7.2): a slide whose
// content would be empty right now is not shown. Pure; data comes from the bundle (D7).
import { islamicEventsView, type IslamicEvent } from "./islamic-events";
import { kuliahScheduleIsEmpty, type KuliahEntry } from "./kuliah-schedule";
import type { ModeConfig } from "./modes";
import { isEmptyRecurring, occurrenceNoticePriority, type PrayerLookup } from "./recurrence";
import { rosterIsEmpty, type Roster } from "./roster";

/** The bundle data the rules read. A bundle without the keys = empty arrays (§7.3). */
export interface SlideEmptyData {
  islamicEvents?: readonly IslamicEvent[];
  roster?: Roster;
  /** Recurring kuliah (80-PRD §4.3): prayer times by date and the screen's durations. */
  prayerForDate?: PrayerLookup;
  modeSettings?: ModeConfig;
  /** jadual_kuliah (80-PRD §5.2): every published kuliah; missing = none. */
  kuliahSchedule?: readonly KuliahEntry[];
}

const NO_DURATIONS: ModeConfig = { durations: { preAzanMin: 0, azanMin: 0, solatMin: 0, khutbahMin: 0, jumaatSolatMin: 0, showFridayInfo: false }, iqamahMin: { subuh: 0, zohor: 0, asar: 0, maghrib: 0, isyak: 0 } };

/**
 * True when the slide has nothing to show at `at`: hari_kebesaran with no greeting, Ramadan or event
 * within leadDays (§5.4.6); jadual_petugas with no slots (§6.4); a recurring kuliah with no session left
 * or outside its showDaysBefore window (80-PRD §4.3). Every other template → false.
 * "Malam ini" never decides emptiness: its event is tomorrow, so the countdown already applies.
 */
export function slideIsEmpty(templateKey: string | null | undefined, fields: Record<string, unknown>, data: SlideEmptyData, at: number): boolean {
  if (templateKey === "hari_kebesaran") return islamicEventsView(data.islamicEvents ?? [], fields, at, null).kind === "empty";
  if (templateKey === "jadual_petugas") return rosterIsEmpty(data.roster ?? { petugas: [], slots: [] });
  if (templateKey === "kuliah") return isEmptyRecurring(fields, at, data.prayerForDate, data.modeSettings);
  if (templateKey === "jadual_kuliah") {
    const known = data.prayerForDate && data.modeSettings;
    return kuliahScheduleIsEmpty(fields, data.kuliahSchedule ?? [], at, known ? data.prayerForDate! : () => null, data.modeSettings ?? NO_DURATIONS);
  }
  return false;
}

/**
 * Priority decided on the TV (80-PRD §4.5, D13): a recurring kuliah with an active occurrence notice is
 * shown as a priority slide until the notice expires; slides.priority itself is not changed.
 */
export function slideBoosted(templateKey: string | null | undefined, fields: Record<string, unknown>, at: number): boolean {
  return templateKey === "kuliah" && occurrenceNoticePriority(fields, at);
}
