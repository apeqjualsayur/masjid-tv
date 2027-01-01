// Announcement template field schemas (PRD section 7). Templates render as HTML on the TV,
// never as images. Dates and times are display strings entered by the AJK.
import type { AjkMember, PrayerKey, Recurrence, TemplateLive } from "@/core";

export type { TemplateLive };

export type TemplateKey =
  | "pengumuman"
  | "kuliah"
  | "kematian"
  | "program"
  | "infaq"
  | "mesyuarat"
  | "imam_bilal"
  | "kewangan"
  | "ayat"
  | "ucapan"
  | "penangguhan"
  | "hari_kebesaran"
  | "jadual_petugas"
  | "senarai_ajk"
  | "jadual_kuliah";

export const TEMPLATE_KEYS: readonly TemplateKey[] = [
  "pengumuman", "kuliah", "kematian", "program", "infaq",
  "mesyuarat", "imam_bilal", "kewangan", "ayat", "ucapan",
  "penangguhan", "hari_kebesaran", "jadual_petugas", "senarai_ajk", "jadual_kuliah",
];

/**
 * Not offered in the admin template picker (they still render and stay editable): imam_bilal, replaced
 * by jadual_petugas (the roster from the Petugas page) since E15 (PRD D9).
 */
export const PICKER_HIDDEN: readonly TemplateKey[] = ["imam_bilal"];

/** A template the admin picker offers (and the landing page shows). */
export type PickerKey = Exclude<TemplateKey, "imam_bilal">;
/** The templates on offer, in picker order: what "N templat" counts everywhere. */
export const PICKER_KEYS = TEMPLATE_KEYS.filter((k) => !PICKER_HIDDEN.includes(k)) as PickerKey[];

/** A ?key= value (or a slides.template_key) as one of the template keys, or null when it is not one. */
export function resolveTemplateKey(k: string | null | undefined): TemplateKey | null {
  return k && (TEMPLATE_KEYS as readonly string[]).includes(k) ? (k as TemplateKey) : null;
}

export interface PengumumanFields {
  title: string;
  body: string;
  issuedBy: string;
  validUntil: string;
}

export interface KuliahFields {
  /** e.g. "Kuliah Maghrib" */
  series: string;
  topic: string;
  speaker: string;
  date: string;
  time: string;
  venue: string;
  speakerPhoto?: string;
  /** Kuliah berulang (80-PRD §4.1): when set, date/time/dateIso are unused and days_of_week is null. */
  recurrence?: Recurrence;
}

/** Sober styling, no decoration, in every theme. */
export interface KematianFields {
  name: string;
  age?: number;
  address: string;
  solatJenazah: { time: string; place: string };
  burialPlace: string;
}

export interface ProgramFields {
  title: string;
  description: string;
  date: string;
  time: string;
  venue: string;
  organiser: string;
  contact: string;
}

export interface InfaqFields {
  fundName: string;
  purpose: string;
  /** RM */
  collected: number;
  /** RM */
  target: number;
  updatedAt: string;
  qrImage?: string;
  accountName: string;
}

export interface MesyuaratFields {
  title: string;
  invitation: string;
  date: string;
  time: string;
  venue: string;
  issuedBy: string;
}

export interface ImamBilalFields {
  weekRange: string;
  /** One row per prayer, 5 rows. */
  table: { waktu: PrayerKey; imam: string; bilal: string }[];
}

export interface MoneyLine {
  label: string;
  /** RM, positive */
  amount: number;
}

export interface KewanganFields {
  weekRange: string;
  income: MoneyLine[];
  expense: MoneyLine[];
  /** RM */
  balance: number;
}

/** Translations must come from an approved source, never free text (PRD section 7). */
export const APPROVED_TRANSLATION_SOURCES = {
  "jakim-pimpinan-ar-rahman": "Tafsir Pimpinan Ar-Rahman (JAKIM)",
  /** Entries in ayat-sources.json until an ustaz replaces them with the approved text (shown honestly on the TV). */
  "draf-belum-disemak": "Terjemahan draf, belum disemak",
} as const;
export type ApprovedSourceId = keyof typeof APPROVED_TRANSLATION_SOURCES;

export interface AyatFields {
  arabic: string;
  translation: string;
  /** e.g. "Surah Al-Baqarah 2:153" */
  reference: string;
  source: ApprovedSourceId;
}

export type UcapanOccasion = "aidilfitri" | "aidiladha" | "maal_hijrah" | "maulidur_rasul";

export interface UcapanFields {
  occasion: UcapanOccasion;
  message: string;
  from: string;
}

/** fields.notice on kuliah / program / mesyuarat (PRD enhancements §3.1). */
export interface ActivityNoticeFields {
  kind: "tangguh" | "batal";
  /** "2026-11-28T20:45" (Malaysia time); null = "Tarikh baru akan dimaklumkan". Tangguh only. */
  newAt?: string | null;
  reason?: string | null;
  setAt?: string;
  prevPriority?: boolean;
  /** Recurring kuliah only (80-PRD §4.5). Missing = "series". */
  scope?: "series" | "occurrence";
  /** scope "occurrence": the session date "YYYY-MM-DD" the notice is about. */
  occurrenceDate?: string;
}

/** Event time fields shared by kuliah / program / mesyuarat (PRD enhancements §4.1). */
export interface ActivityExtras {
  /** "YYYY-MM-DD", written by the editor next to the display `date`. */
  dateIso?: string;
  /** Missing counts as on. */
  showCountdown?: boolean;
  /** How long "Sedang berlangsung" shows; default 90. */
  durationMin?: number;
  notice?: ActivityNoticeFields;
}

/** Standalone notice for an activity that was never a slide (PRD enhancements §3.5). */
export interface PenangguhanFields {
  /** Tajuk aktiviti, ≤ 80 */
  title: string;
  kind: "tangguh" | "batal";
  /** Original date (display + ISO) and time */
  date: string;
  dateIso?: string;
  time: string;
  /** New date and time (Tangguh only, optional) */
  newDate?: string;
  newDateIso?: string;
  newTime?: string;
  /** Penceramah / penganjur, ≤ 60 */
  person?: string;
  /** ≤ 100 */
  reason?: string;
  /** ≤ 140 */
  note?: string;
}

/** Hari kebesaran Islam slide (PRD enhancements §5.3). Dates come from the platform takwim, never the slide. */
export interface HariKebesaranFields {
  /** Event keys to include; missing = all 9. */
  events?: string[];
  /** Start showing an event this many days before (7–365, default 60). */
  leadDays?: number;
  /** Following events shown small (0–2, default 2). */
  showMore?: number;
}

/** Jadual Imam & Bilal slide (PRD enhancements §6.3). The names come from the masjid's roster (Petugas). */
export interface JadualPetugasFields {
  /** minggu (default) = the week; hari_ini = today's 5 waktu + tomorrow */
  view?: "minggu" | "hari_ini";
  /** Default "Jadual Imam & Bilal", ≤ 40 */
  title?: string;
}

/** Senarai AJK slide (80-PRD §3.1). Shape checked by the DB (valid_ajk) and validateAjk. */
export interface SenaraiAjkFields {
  /** ≤ 60, default "Ahli Jawatankuasa {shortName}" */
  title: string;
  /** optional ≤ 40, e.g. "Sesi 2025–2027" */
  sesi?: string;
  /** 1–10, in display order */
  members: AjkMember[];
  /** default true */
  highlightFirst?: boolean;
  /** required when any phone/email is present (D2) */
  contactConsent?: { at: string };
}

/** Jadual Kuliah Mingguan (80-PRD §5.1). The sessions come from the masjid's kuliah slides, never the slide. */
export interface JadualKuliahFields {
  /** Default "Jadual Kuliah Mingguan", ≤ 40 */
  title?: string;
  /** 7_hari (today + 6, default) | minggu_ini (Isnin–Ahad of this week) */
  range?: "7_hari" | "minggu_ini";
  /** One-off kuliah whose date falls in the range; default true */
  includeOneOff?: boolean;
  /** 5–10, default 8 */
  maxRows?: number;
}

/**
 * Built-in "Makluman daripada Masjid View" slide (_specs/95-PRD-owner-panel.md §6.5): an owner
 * broadcast. Not a TemplateKey: masjids cannot create it (not in TEMPLATE_KEYS, so parseSlides rejects
 * it from the database); the TV makes it from bundle.broadcasts.
 */
export interface SistemFields {
  /** ≤ 60 */
  title: string;
  /** ≤ 280 */
  body: string;
  level: "info" | "penting";
}
export const SISTEM_KEY = "sistem" as const;

export interface TemplateFields {
  sistem: SistemFields;
  pengumuman: PengumumanFields;
  kuliah: KuliahFields & ActivityExtras;
  kematian: KematianFields;
  program: ProgramFields & ActivityExtras;
  infaq: InfaqFields;
  mesyuarat: MesyuaratFields & ActivityExtras;
  imam_bilal: ImamBilalFields;
  kewangan: KewanganFields;
  ayat: AyatFields;
  ucapan: UcapanFields;
  penangguhan: PenangguhanFields;
  hari_kebesaran: HariKebesaranFields;
  jadual_petugas: JadualPetugasFields;
  senarai_ajk: SenaraiAjkFields;
  jadual_kuliah: JadualKuliahFields;
}

/**
 * What goes in the poster/announcement area of the bottom and side layouts. `live` (contract rule 21)
 * is attached by the TV for the slide on screen, at that second.
 */
export type SlideView =
  /**
   * A poster, or a video slide (_specs/98): `imageUrl` is then the video's thumbnail (shown while it
   * loads, behind it and if it cannot play) and `videoStartMs` when this showing started, so a TV that
   * starts mid-slide joins the video at the same point, and each showing restarts it.
   */
  | { kind: "poster"; imageUrl: string; videoUrl?: string; videoStartMs?: number; videoOffsetS?: number }
  | { [K in keyof TemplateFields]: { kind: "template"; template: K; fields: TemplateFields[K]; live?: TemplateLive } }[keyof TemplateFields];