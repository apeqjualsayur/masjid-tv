"use client";
// Template editor (PRD Phase 2 §4.5, designs/admin/Editor = phone, D-Editor = computer).
// /admin/templat/?key=kuliah (new) or ?id=<slide> (edit). Form from the schema, live preview with
// the real theme, shared schedule, Simpan draf / Terbit, "Duplikasi untuk minggu depan".
import Link from "next/link";
import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { recurringKuliahEnabled } from "@/config/features";
import { getSupabase } from "@/lib/supabase";
import { localDateKey, validateAjk, type AjkErrorCode } from "@/core";
import {
  cleanPenangguhan, defaultRecurrenceForm, formFromFields, oneOffHasValues, penangguhanEndsAt, recurrenceJson, recurringEndsAt, resolveTemplateKey,
  supportsNotice, toOneOff, toRecurring, validateActivityExtras, validateRecurrenceForm, withoutExpiredNotice,
  type NoticeKind, type RecurrenceErrors, type RecurrenceForm, type SlideView, type TemplateKey,
} from "@/templates";
import { AYAT_VERIFIED, IMAGE_FIELD_KEYS, TEMPLATES, defaultAjkTitle, defaultFields, getPath, setPath, shiftWeek, validateFields, type FieldErrors, type Fields, type ImageField } from "@/templates/schema";
import { useClock } from "../home/useHomeData";
import { usePrayerToday } from "../home/usePrayerToday";
import { useT } from "../i18n";
import { compressImage } from "../poster/compress";
import type { Encoded } from "../poster/encode";
import { fileError } from "../poster/logic";
import type { SlideStatus } from "../poster/save";
import { NoticeButtons, NoticeSheet, useWithdrawNotice } from "../notice/NoticeSheet";
import type { NoticeRow } from "@/templates";
import { ROUTES } from "../routing";
import { ScheduleFields } from "../schedule/ScheduleFields";
import { defaultSchedule, endFromEpoch, scheduleFromRow, scheduleToRow, shiftSchedule, validateSchedule, type Schedule, type ScheduleErrors, type SlideScheduleRow } from "../schedule/logic";
import { useAdmin } from "../session";
import { Dialog } from "../shell/Dialog";
import { ICON, Icon } from "../shell/icons";
import { useToasts } from "../shell/Toast";
import { rowsToEvents, validateKebesaranEvents } from "../platform/takwim";
import { useTakwim } from "../platform/useTakwim";
import { ActivityExtrasFields } from "./ActivityExtras";
import { AjkFields } from "./AjkFields";
import { JadualKuliahFields } from "./JadualKuliahFields";
import { useKuliahSlides } from "./useKuliahSlides";
import { KebesaranFields } from "./KebesaranFields";
import { PetugasFields } from "./PetugasFields";
import { rowsToRoster } from "../petugas/logic";
import { usePetugasData } from "../petugas/usePetugasData";
import { saveTemplateSlide, supabaseTemplateBackend } from "./save";
import { PreviewStage } from "./PreviewStage";
import { RecurrenceFields, Segmented } from "./RecurrenceFields";
import { TemplateForm, type ImageState } from "./TemplateForm";
import { usePrayerLookup } from "./usePrayerLookup";
import { usePreviewSetup } from "./usePreviewSetup";

const card = "rounded-[18px] bg-adm-card shadow-[0_1px_3px_rgba(18,38,30,0.08)]";
const sectionTitle = "text-[13px] font-extrabold tracking-[0.06em] text-adm-muted uppercase";
const btnPrimary = "h-11 rounded-xl bg-adm-green px-5 text-[14px] font-bold text-white hover:bg-adm-green-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-adm-green disabled:opacity-50";
const btnSecondary = "h-11 rounded-xl border-[1.5px] border-adm-green bg-white px-4 text-[14px] font-bold text-adm-green disabled:opacity-50";

type Status = "new" | SlideStatus;

/** A broken half-typed value must never take the editor down: the preview just pauses. */
class PreviewBoundary extends Component<{ children: ReactNode; resetKey: string }, { failed: boolean; key: string }> {
  state = { failed: false, key: this.props.resetKey };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  static getDerivedStateFromProps(p: { resetKey: string }, s: { failed: boolean; key: string }) {
    return p.resetKey !== s.key ? { failed: false, key: p.resetKey } : null;
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** Values the theme can render while the form is still half filled (numbers as 0). */
function previewFields(key: TemplateKey, f: Fields): Fields {
  let out = { ...f };
  for (const d of TEMPLATES[key].fields) {
    if ((d.type === "money" || (d.type === "number" && d.required)) && typeof getPath(out, d.key) !== "number") out = setPath(out, d.key, 0);
    if (d.type === "number" && !d.required && typeof getPath(out, d.key) !== "number") out = setPath(out, d.key, undefined);
    if (d.type === "table") {
      const rows = getPath(out, d.key);
      if (Array.isArray(rows)) out = setPath(out, d.key, rows.map((r: Fields) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, d.columns.find((c) => c.key === k)?.type === "money" && typeof v !== "number" ? 0 : v]))));
    }
  }
  return out;
}

/**
 * On an old imam_bilal slide (hidden from the picker since E15): it still shows on the TV and stays
 * editable; this points to the roster-based template. The old slide is not deleted. A full page load
 * (not a client navigation) so the editor starts fresh for the new slide.
 */
export function LegacyImamBilalNotice() {
  const { t } = useT();
  return (
    <div data-legacy-notice className="flex flex-col gap-2 rounded-xl bg-[#FFF4DF] px-3.5 py-3 text-[13px] leading-[1.5] text-[#6B4A12]">
      <p>{t("editor.legacyImamBilal")}</p>
      <a href={`${ROUTES.template}?key=jadual_petugas`} className="flex h-11 items-center self-start rounded-xl bg-adm-green px-4 text-[14px] font-bold text-white hover:bg-adm-green-dark">
        {t("editor.legacyImamBilalCta")}
      </a>
    </div>
  );
}

/** Shown for a ?key= that is not one of the 10 templates. */
export function UnknownTemplate() {
  const { t } = useT();
  return (
    <div className="flex flex-col gap-3">
      <p role="alert" className="rounded-xl bg-[#FDECE8] px-4 py-3 text-[14px] text-adm-danger">{t("editor.unknownTemplate")}</p>
      <Link href={ROUTES.picker} className="font-bold text-adm-green">{t("picker.title")}</Link>
    </div>
  );
}

/**
 * The page reads ?key= / ?id= with useSearchParams (inside Suspense) and passes them in. Reading
 * window.location here was wrong on a client-side navigation from the picker: on the first render
 * the address bar still showed /admin/baru/, so every card opened "Unknown template".
 */
export function EditorView({ templateKey, slideIdParam }: { templateKey: string | null; slideIdParam: string | null }) {
  const a = useAdmin();
  const { t, lang } = useT();
  const { toast, clear: clearToasts, node: toasts } = useToasts();
  const org = a.current!;
  const now = useClock(30_000);
  // URL values as they were when the editor opened (later replaceState calls are the editor's own).
  const [openedId] = useState(slideIdParam);
  const [key, setKey] = useState<TemplateKey | null>(() => resolveTemplateKey(templateKey));
  const [slideId, setSlideId] = useState<string | null>(openedId);
  const [status, setStatus] = useState<Status>("new");
  const [fields, setFields] = useState<Fields>(() => {
    if (!key) return {};
    const f = defaultFields(key);
    return key === "senarai_ajk" ? { ...f, title: defaultAjkTitle(org.shortName, org.kind) } : f;
  });
  const [original, setOriginal] = useState<Fields | null>(null);
  const [pending, setPending] = useState<Record<string, { encoded: Encoded; kind: ImageField["imageKind"]; url: string }>>({});
  const [busyImage, setBusyImage] = useState<string | null>(null);
  const [schedule, setSchedule] = useState<Schedule>(() => {
    const s = defaultSchedule(Date.now(), key ? TEMPLATES[key].schedule : undefined);
    return key && TEMPLATES[key].durationS ? { ...s, durationS: TEMPLATES[key].durationS! } : s;
  });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  /** Senarai AJK: member rows and the PDPA consent (validateAjk = the DB check valid_ajk). */
  const [ajkErrors, setAjkErrors] = useState<Record<string, AjkErrorCode>>({});
  const [schedErrors, setSchedErrors] = useState<ScheduleErrors>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(!openedId);
  const [saving, setSaving] = useState<SlideStatus | null>(null);
  const { screens, ctx, targets } = usePreviewSetup(org);
  const [targetKey, setTargetKey] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  /** "Pratonton pada…" (§4.3): the moment the preview's countdown shows; null = now. */
  const [previewAt, setPreviewAt] = useState<number | null>(null);
  const [noticeKind, setNoticeKind] = useState<NoticeKind | null>(null);
  const [slideStatus, setSlideStatus] = useState<string>("draft");
  const { day, loading: dayLoading } = usePrayerToday(org.zone, now);
  // Hari Kebesaran: the real platform takwim for the preview and the list of loaded dates.
  const takwim = useTakwim();
  // Jadual Imam & Bilal: the masjid's real roster (active petugas, as in the TV bundle).
  const petugas = usePetugasData(org.orgId);
  const roster = useMemo(() => (petugas.list && petugas.slots ? rowsToRoster(petugas.list, petugas.slots) : null), [petugas.list, petugas.slots]);
  const templateData = useMemo(() => ({ islamicEvents: rowsToEvents(takwim.rows ?? []), roster: roster ?? undefined }), [takwim.rows, roster]);
  // Kuliah berulang (80-PRD §4.6): the Berulang form, its errors, the "Tukar ke Berulang?" confirm.
  const [recForm, setRecForm] = useState<RecurrenceForm>(() => defaultRecurrenceForm(localDateKey(Date.now())));
  const [recErrors, setRecErrors] = useState<RecurrenceErrors>({});
  const [confirmRecurring, setConfirmRecurring] = useState(false);
  // The Sekali | Berulang control is behind a switch until the TV side ships (features.ts). A slide
  // that already recurs always shows its section, so it stays editable.
  const [recurringOn, setRecurringOn] = useState(false);
  useEffect(() => setRecurringOn(recurringKuliahEnabled()), []);
  const recurring = key === "kuliah" && fields.recurrence != null;
  const prayerLookup = usePrayerLookup(key === "kuliah" || key === "jadual_kuliah" ? org.zone : null);
  // Jadual Kuliah: the masjid's published kuliah (as the TV's kuliahSchedule) for the preview and the list.
  const kuliahSlides = useKuliahSlides(org.orgId, key === "jadual_kuliah");
  const modeSettings = useMemo(() => (ctx ? { iqamahMin: ctx.iqamahMin, durations: ctx.durations } : null), [ctx]);

  // (edit) the slide.
  useEffect(() => {
    const id = openedId;
    if (!id) return;
    const sb = getSupabase();
    sb.from("slides").select("id, type, template_key, fields, status, starts_at, ends_at, duration_s, days_of_week, priority, screen_ids").eq("id", id).eq("org_id", org.orgId).maybeSingle().then(({ data, error }) => {
      if (error) return setLoadError(error.message);
      const k = data?.type === "template" ? resolveTemplateKey(data.template_key) : null;
      if (!data || !k) return setLoadError(t("editor.notFound"));
      let f = (data.fields as Fields) ?? {};
      // An expired "Sesi ini sahaja" notice is removed (§4.5 stale cleanup; the TV already ignores it).
      const cleaned = withoutExpiredNotice(f, Date.now());
      if (cleaned) {
        f = cleaned as Fields;
        void sb.from("slides").update({ fields: cleaned }).eq("id", id).eq("org_id", org.orgId);
      }
      const rf = formFromFields(f, localDateKey(Date.now()));
      if (rf) setRecForm(rf);
      setKey(k);
      setFields(f);
      setOriginal(f);
      setSchedule(scheduleFromRow(data as unknown as SlideScheduleRow, Date.now()));
      setStatus(data.status === "published" ? "published" : "draft");
      setSlideStatus(String(data.status));
      setLoaded(true);
    });
  }, [org.orgId, openedId, t]);

  const meta = key ? TEMPLATES[key] : null;
  const target = targets.find((x) => x.key === targetKey) ?? targets[0];

  const images: Record<string, ImageState> = {};
  for (const k of IMAGE_FIELD_KEYS) {
    const path = fields[k];
    images[k] = {
      busy: busyImage === k,
      url: pending[k]?.url ?? (typeof path === "string" && path ? getSupabase().storage.from("media").getPublicUrl(path).data.publicUrl : null),
    };
  }

  const debounced = useDebounced(fields, 150);
  const slide = useMemo<SlideView | null>(() => {
    if (!key) return null;
    let f = previewFields(key, debounced);
    for (const k of IMAGE_FIELD_KEYS) f = setPath(f, k, images[k]?.url ?? undefined);
    return { kind: "template", template: key, fields: f } as unknown as SlideView;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, debounced, pending, original]);

  const pickImage = useCallback(
    async (k: string, file: File) => {
      if (!meta) return;
      const d = meta.fields.find((x) => x.key === k);
      if (!d || d.type !== "image") return;
      const bad = fileError(file.type, file.size);
      if (bad) return toast("error", t(bad));
      setBusyImage(k);
      const r = await compressImage(file, d.maxPx);
      setBusyImage(null);
      if (!r.ok) return toast("error", t(r.error === "tooBig" ? "poster.err.tooBigOut" : "poster.err.decode"));
      setPending((p) => {
        if (p[k]) URL.revokeObjectURL(p[k].url);
        return { ...p, [k]: { encoded: r.result, kind: d.imageKind, url: URL.createObjectURL(r.result.blob) } };
      });
    },
    [meta, t, toast],
  );
  const removeImage = (k: string) => {
    setPending((p) => {
      const n = { ...p };
      if (n[k]) URL.revokeObjectURL(n[k].url);
      delete n[k];
      return n;
    });
    setFields((f) => setPath(f, k, undefined));
  };

  // New Penangguhan: the end follows the notice rule (§3.3, §3.5) until the admin changes it.
  const autoEnd = useRef<string | null>(null);
  useEffect(() => {
    if (key !== "penangguhan" || slideId) return;
    const e = endFromEpoch(penangguhanEndsAt(fields, Date.now()));
    const sig = e.hasEnd ? `${e.endDate}|${e.endTime}` : "";
    setSchedule((s) => {
      const cur = s.hasEnd ? `${s.endDate}|${s.endTime}` : "";
      if (autoEnd.current !== null && cur !== autoEnd.current) return s; // changed by hand: leave it
      autoEnd.current = sig;
      return cur === sig ? s : { ...s, ...e };
    });
  }, [key, slideId, fields]);

  /** A notice was set, updated or withdrawn (saved already): mirror it in the form. */
  const noticeApplied = (r: NoticeRow) => {
    const merge = (f: Fields | null) => {
      if (!f) return f;
      const out = { ...f };
      if (r.fields.notice) out.notice = r.fields.notice;
      else delete out.notice;
      return out;
    };
    setFields((f) => merge(f)!);
    setOriginal((f) => merge(f));
    setSchedule((s) => ({ ...s, priority: r.priority, ...endFromEpoch(r.endsAt) }));
  };
  const withdraw = useWithdrawNotice(toast, noticeApplied);

  const save = async (next: SlideStatus) => {
    if (!key || !meta) return;
    const fe = {
      ...validateFields(key, fields),
      ...(supportsNotice(key) ? validateActivityExtras(fields) : {}),
      ...(key === "hari_kebesaran" ? validateKebesaranEvents(fields) : {}),
    };
    const se = validateSchedule(schedule, meta.schedule);
    const re = recurring ? validateRecurrenceForm(recForm) : {};
    const ae = key === "senarai_ajk" ? validateAjk(fields) : {};
    setFieldErrors(fe);
    setSchedErrors(se);
    setRecErrors(re);
    setAjkErrors(ae);
    if (Object.keys(fe).length || Object.keys(se).length || Object.keys(re).length || Object.keys(ae).length) {
      toast("error", t("editor.fixErrors"));
      document.querySelector("[aria-invalid=true]")?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    setSaving(next);
    try {
      const r = await saveTemplateSlide(
        supabaseTemplateBackend(getSupabase(), a.session!.user.id, org.orgId),
        { orgId: org.orgId, templateKey: key, fields: key === "penangguhan" ? cleanPenangguhan(fields) : fields, pending: Object.fromEntries(Object.entries(pending).map(([k, v]) => [k, { encoded: v.encoded, kind: v.kind }])), original, imageKeys: IMAGE_FIELD_KEYS, schedule: recurring ? { ...scheduleToRow(schedule), days_of_week: null } : scheduleToRow(schedule), status: next, slideId },
        () => crypto.randomUUID(),
      );
      // Fields as saved: new image paths come back through a reload of the row.
      const { data } = await getSupabase().from("slides").select("fields").eq("id", r.slideId).single();
      const saved = (data?.fields as Fields) ?? fields;
      Object.values(pending).forEach((p) => URL.revokeObjectURL(p.url));
      setPending({});
      setFields(saved);
      setOriginal(saved);
      setSlideId(r.slideId);
      setStatus(next);
      setSlideStatus(next);
      window.history.replaceState(null, "", `${ROUTES.template}?id=${r.slideId}`);
      clearToasts();
      toast(r.oldRemoved ? "ok" : "warn", !r.oldRemoved ? t("editor.oldKept") : slideId ? t("editor.updated") : next === "published" ? t("editor.published") : t("editor.savedDraft"));
    } catch (e) {
      toast("error", t("editor.saveError", { message: (e as { message?: string })?.message ?? String(e) }));
    } finally {
      setSaving(null);
    }
  };

  // Once errors are shown, each one disappears as soon as its field is fixed.
  useEffect(() => {
    if (!key) return;
    setFieldErrors((prev) => {
      if (!Object.keys(prev).length) return prev;
      const now = validateFields(key, fields);
      return Object.fromEntries(Object.entries(now).filter(([k]) => k in prev));
    });
  }, [fields, key]);
  useEffect(() => {
    if (key !== "senarai_ajk") return;
    setAjkErrors((prev) => {
      if (!Object.keys(prev).length) return prev;
      const now = validateAjk(fields);
      return Object.fromEntries(Object.entries(now).filter(([k]) => k in prev));
    });
  }, [fields, key]);
  useEffect(() => {
    setSchedErrors((prev) => {
      if (!Object.keys(prev).length) return prev;
      const now = validateSchedule(schedule, meta?.schedule);
      return Object.fromEntries(Object.entries(now).filter(([k]) => k in prev));
    });
  }, [schedule, meta]);

  const duplicate = () => {
    if (!key) return;
    setFields(shiftWeek(key, fields));
    setSchedule(shiftSchedule(schedule, 7));
    setOriginal(null); // shared pictures stay with the original slide
    setSlideId(null);
    setStatus("new");
    window.history.replaceState(null, "", `${ROUTES.template}?key=${key}`);
    toast("ok", t("editor.duplicated"));
    window.scrollTo?.(0, 0);
    document.querySelector("[data-admin-scroll]")?.scrollTo?.(0, 0);
  };

  // Berulang: every change goes into fields.recurrence; the end date sets ends_at (23:59 KL) (§4.1).
  const changeRec = (f: RecurrenceForm) => {
    const endChanged = f.endDate !== recForm.endDate;
    setRecForm(f);
    setFields((x) => ({ ...x, recurrence: recurrenceJson(f) }));
    if (endChanged) setSchedule((s) => ({ ...s, ...endFromEpoch(recurringEndsAt(f.endDate)) }));
    setRecErrors((prev) => (Object.keys(prev).length ? validateRecurrenceForm(f) : prev));
  };
  const goRecurring = () => {
    setConfirmRecurring(false);
    setFields((f) => toRecurring(f, recForm));
    setSchedule((s) => ({ ...s, days: [], ...endFromEpoch(recurringEndsAt(recForm.endDate)) }));
    setPreviewAt(null);
  };
  const setTimingMode = (m: "sekali" | "berulang") => {
    if (m === (recurring ? "berulang" : "sekali")) return;
    if (m === "sekali") {
      setFields((f) => toOneOff(f));
      setRecErrors({});
      return;
    }
    if (oneOffHasValues(fields, schedule.days)) setConfirmRecurring(true);
    else goRecurring();
  };

  if (loadError) return <p role="alert" className="rounded-xl bg-[#FDECE8] px-4 py-3 text-[14px] text-adm-danger">{t("editor.loadError", { message: loadError })}</p>;
  if (!loaded) return <p className={`${card} p-5 text-[14px] text-adm-muted`}>{t("app.loading")}</p>;
  if (!key || !meta) return <UnknownTemplate />;

  const statusBadge = (
    <span className={`flex-none rounded-full px-2.5 py-1 text-[12px] font-extrabold ${status === "published" ? "bg-adm-soft text-adm-green-dark" : "bg-[#E3ECE7] text-[#3A4E45]"}`}>
      {t(status === "new" ? "editor.statusNew" : status === "draft" ? "editor.statusDraft" : "editor.statusPublished")}
    </span>
  );
  const buttons = (
    <>
      <button type="button" disabled={Boolean(saving)} onClick={() => save("draft")} className={btnSecondary}>
        {saving === "draft" ? t("editor.saving") : t("editor.saveDraft")}
      </button>
      <button type="button" disabled={Boolean(saving)} onClick={() => save("published")} className={btnPrimary}>
        {saving === "published" ? t("editor.saving") : t("editor.publish")}
      </button>
    </>
  );
  // Tangguhkan… / Batalkan… (or Kemas kini / Tarik balik): only on a saved kuliah / program / mesyuarat.
  const noticeButtons = supportsNotice(key) && slideId && <NoticeButtons fields={fields} onOpen={setNoticeKind} onWithdraw={() => withdraw(slideId)} />;
  const dupButton = meta.weekly && slideId && !recurring && (
    <button type="button" onClick={duplicate} className="flex h-11 items-center gap-1.5 rounded-xl px-3 text-[14px] font-bold text-adm-green hover:bg-adm-soft">
      <Icon d="M8 8h11v11H8z M5 16V5h11" size={18} />
      {t("editor.duplicate")}
    </button>
  );

  const preview = !ctx || dayLoading ? (
    <p className="rounded-xl bg-adm-ground px-4 py-6 text-center text-[13px] text-adm-muted">{t("editor.loadingPreview")}</p>
  ) : day && day.status === "ok" && slide && target ? (
    <PreviewBoundary resetKey={JSON.stringify(debounced).length + target.key}>
      <PreviewStage slide={slide} target={target} day={day} now={now} ctx={ctx} label={t("editor.preview")} liveAt={previewAt ?? undefined} templateData={{ ...templateData, prayerForDate: prayerLookup, kuliahSchedule: kuliahSlides.entries ?? [] }} />
    </PreviewBoundary>
  ) : (
    <p className="rounded-xl bg-[#FFF4DF] px-4 py-3 text-[13px] text-[#6B4A12]">{t("editor.noTimes")}</p>
  );

  const notes = (
    <>
      {key === "kematian" && <p className="rounded-xl bg-[#F1F1F1] px-3.5 py-3 text-[13px] leading-[1.5] text-[#3A3A3A]">{t("editor.kematianNote")}</p>}
      {key === "imam_bilal" && <LegacyImamBilalNotice />}
      {key === "ayat" && !AYAT_VERIFIED && <p className="rounded-xl bg-[#FFF4DF] px-3.5 py-3 text-[13px] leading-[1.5] text-[#6B4A12]">{t("editor.ayatNote")}</p>}
    </>
  );
  const form = (
    <>
      <section aria-labelledby="ed-details" className="flex flex-col gap-4">
        <h2 id="ed-details" className={sectionTitle}>{t("editor.details")}</h2>
        {notes}
        {key === "kuliah" && (recurringOn || recurring) && (
          <div className="flex flex-col gap-2">
            <span id="ed-timing" className="text-[13px] font-bold text-[#3A4E45]">{t("recurrence.mode")}</span>
            <Segmented labelledBy="ed-timing" value={recurring ? "berulang" : "sekali"} onChange={setTimingMode} options={[{ value: "sekali", label: t("recurrence.once") }, { value: "berulang", label: t("recurrence.recurring") }]} />
          </div>
        )}
        <TemplateForm templateKey={key} fields={fields} onChange={setFields} errors={fieldErrors} images={images} onPickImage={pickImage} onRemoveImage={removeImage} />
        {recurring && (
          <fieldset className="flex flex-col gap-3 rounded-[14px] border border-adm-hair p-3.5">
            <legend className="px-1 text-[15px] font-extrabold">{t("recurrence.legend")}</legend>
            <RecurrenceFields form={recForm} onChange={changeRec} errors={recErrors} fields={fields} now={now} prayerForDate={prayerLookup} settings={modeSettings} clock24h={Boolean(ctx?.clock24h)} />
          </fieldset>
        )}
        {supportsNotice(key) && <ActivityExtrasFields fields={fields} onChange={setFields} errors={fieldErrors} previewAt={previewAt} onPreviewAt={setPreviewAt} recurring={recurring} />}
        {key === "jadual_petugas" && <PetugasFields fields={fields} roster={roster} error={petugas.error} />}
        {key === "senarai_ajk" && <AjkFields fields={fields} onChange={setFields} errors={ajkErrors} />}
        {key === "jadual_kuliah" && <JadualKuliahFields fields={fields} onChange={setFields} entries={kuliahSlides.entries} error={kuliahSlides.error} />}
        {key === "hari_kebesaran" && <KebesaranFields fields={fields} onChange={setFields} errors={fieldErrors} takwim={takwim.rows} takwimError={takwim.error} />}
      </section>
      <div className="h-px bg-adm-hair" />
      <section aria-labelledby="ed-sched" className="flex flex-col gap-4">
        <h2 id="ed-sched" className={sectionTitle}>{t("schedule.title")}</h2>
        <ScheduleFields value={schedule} onChange={setSchedule} errors={schedErrors} screens={screens} rules={meta.schedule} recurring={recurring} />
      </section>
    </>
  );

  return (
    <div className="lg:-mx-10 lg:-my-8">
      {/* Top bar: phone = back + title + status; computer = sticky with the actions. */}
      <div className="flex items-center gap-2 lg:sticky lg:top-0 lg:z-20 lg:h-[76px] lg:border-b lg:border-[#DCE6E1] lg:bg-white lg:px-8">
        <Link href={slideId ? ROUTES.home : ROUTES.picker} aria-label={t("editor.back")} className="-ml-2 flex h-11 w-11 flex-none items-center justify-center rounded-full hover:bg-adm-hair">
          <Icon d={ICON.chevronLeft} size={22} />
        </Link>
        <h1 className="min-w-0 truncate text-[20px] font-extrabold">{meta.name[lang]}</h1>
        {statusBadge}
        <div className="ml-auto hidden items-center gap-2.5 lg:flex">
          {noticeButtons}
          {dupButton}
          {buttons}
        </div>
      </div>
      {noticeButtons && <div className="mt-2 flex flex-wrap gap-2 lg:hidden">{noticeButtons}</div>}

      <div className="mt-4 grid grid-cols-1 lg:mt-0 lg:grid-cols-[440px_minmax(0,1fr)]">
        {/* Phone: preview first */}
        <div className="flex flex-col gap-2 lg:hidden">
          {preview}
          <div className="flex items-center justify-between gap-3 text-[13px] text-adm-muted">
            <span className="min-w-0 truncate">{target && t("editor.previewOf", { screen: target.label })}</span>
            <button type="button" onClick={() => setChoosing(true)} className="min-h-11 flex-none font-extrabold text-adm-green">
              {t("editor.change")}
            </button>
          </div>
        </div>

        <div className={`${card} mt-4 flex flex-col gap-5 p-4 lg:mt-0 lg:rounded-none lg:border-r lg:border-[#DCE6E1] lg:px-7 lg:py-6 lg:shadow-none`}>
          {form}
          {dupButton && <div className="lg:hidden">{dupButton}</div>}
        </div>

        <div className="hidden lg:block">
          <div className="sticky top-[76px] flex flex-col gap-4 px-8 py-6">
            <div className="flex items-center gap-3">
              <span className={sectionTitle}>{t("editor.livePreview")}</span>
              <label htmlFor="ed-target" className="sr-only">{t("editor.previewTitle")}</label>
              <select id="ed-target" value={target?.key ?? ""} onChange={(e) => setTargetKey(e.target.value)} className="ml-auto h-10 max-w-[360px] rounded-[10px] border border-adm-line bg-white px-2.5 text-[14px]">
                {targets.map((x) => (
                  <option key={x.key} value={x.key}>{x.label}</option>
                ))}
              </select>
            </div>
            {preview}
            <p className="max-w-[720px] text-[13px] leading-[1.5] text-adm-muted">{t("editor.previewNote", { zone: org.zone })}</p>
          </div>
        </div>
      </div>

      <div className="sticky bottom-[86px] z-10 mt-3 grid grid-cols-2 gap-2 bg-adm-ground py-2 lg:hidden">{buttons}</div>

      <Dialog open={choosing} onClose={() => setChoosing(false)} title={t("editor.previewTitle")}>
        <div role="radiogroup" className="flex flex-col gap-1.5">
          {targets.map((x) => (
            <button
              key={x.key}
              type="button"
              role="radio"
              aria-checked={x.key === target?.key}
              onClick={() => {
                setTargetKey(x.key);
                setChoosing(false);
              }}
              className={`min-h-11 rounded-xl px-3 py-2 text-left text-[15px] ${x.key === target?.key ? "bg-adm-soft font-bold" : "hover:bg-adm-ground"}`}
            >
              {x.label}
            </button>
          ))}
        </div>
      </Dialog>
      <Dialog open={confirmRecurring} onClose={() => setConfirmRecurring(false)} title={t("recurrence.confirmTitle")}>
        <div className="flex flex-col gap-4">
          <p className="text-[14px] leading-[1.5]">{t("recurrence.confirmBody")}</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setConfirmRecurring(false)} className={btnSecondary}>{t("recurrence.confirmNo")}</button>
            <button type="button" onClick={goRecurring} className={btnPrimary}>{t("recurrence.confirmYes")}</button>
          </div>
        </div>
      </Dialog>
      {slideId && noticeKind && (
        <NoticeSheet kind={noticeKind} slideId={slideId} templateKey={key} fields={fields} status={slideStatus} onClose={() => setNoticeKind(null)} onApplied={noticeApplied} toast={toast} />
      )}
      {toasts}
    </div>
  );
}