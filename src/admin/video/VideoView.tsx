"use client";
// Video upload / edit (_specs/98 V1), modelled on PosterView.
// Step 1: pick an MP4 → checks in the browser (type, size, H.264, length, size in px, quota) →
// preview + thumbnail. Step 2: schedule (length fixed to the video) → upload → media row → slide.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { useT } from "../i18n";
import { formatBytes } from "../platform/logic";
import { ROUTES } from "../routing";
import { ScheduleFields } from "../schedule/ScheduleFields";
import { defaultSchedule, scheduleFromRow, scheduleToRow, validateSchedule, type Schedule, type ScheduleErrors, type SlideScheduleRow } from "../schedule/logic";
import { useAdmin } from "../session";
import { ICON, Icon } from "../shell/icons";
import { useToasts } from "../shell/Toast";
import { supabasePosterBackend, type SlideStatus } from "../poster/save";
import { fileError, fmtDuration, parseQuota, probeError, quotaError, saveErrorKey, slideSeconds, type VideoQuota } from "./logic";
import { probeVideo } from "./probe";
import { saveVideo, type NewVideo } from "./save";

const card = "rounded-[18px] bg-adm-card shadow-[0_1px_3px_rgba(18,38,30,0.08)]";
const primary = "h-[52px] rounded-[14px] bg-adm-green px-5 text-[15px] font-bold text-white hover:bg-adm-green-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-adm-green disabled:opacity-50";
const UPLOAD_ICON = "M12 16V4 M7 9l5-5 5 5 M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3";

interface Clip {
  /** Object URL of the new file, or the public URL of the current video. */
  url: string;
  name: string;
  width: number;
  height: number;
  durationS: number;
  bytes: number;
  /** New video to upload; null for the current video of an existing slide. */
  upload: NewVideo | null;
}

interface Existing {
  slideId: string;
  path: string;
  thumbPath: string | null;
  bytes: number;
  schedule: SlideScheduleRow;
  status: SlideStatus;
}

type MediaSel = { path: string; width: number; height: number; bytes: number; duration_s: number | string | null; thumb_path: string | null };

export function VideoView({ editIdParam }: { editIdParam: string | null }) {
  const a = useAdmin();
  const { t, locale } = useT();
  const { toast, node: toasts } = useToasts();
  const orgId = a.current!.orgId;
  const [editId] = useState(editIdParam);
  const [quota, setQuota] = useState<VideoQuota | null | "missing">(null);
  const [screens, setScreens] = useState<{ id: string; name: string; layout: string }[]>([]);
  const [existing, setExisting] = useState<Existing | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [clip, setClip] = useState<Clip | null>(null);
  const [busy, setBusy] = useState(false);
  const [clipError, setClipError] = useState<string | null>(null);
  const [step, setStep] = useState<"video" | "schedule" | "done">("video");
  const [schedule, setSchedule] = useState<Schedule>(() => defaultSchedule(Date.now()));
  const [schedErrors, setSchedErrors] = useState<ScheduleErrors>({});
  const [saving, setSaving] = useState<SlideStatus | null>(null);
  const [doneText, setDoneText] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const sb = getSupabase();
    sb.rpc("video_quota", { p_org: orgId }).then(({ data, error }) => setQuota(error ? "missing" : parseQuota(data) ?? "missing"));
    sb.from("screens").select("id, name, layout").eq("org_id", orgId).is("revoked_at", null).order("name").then(({ data, error }) => {
      if (error) setLoadError(error.message);
      else setScreens((data ?? []) as { id: string; name: string; layout: string }[]);
    });
    if (!editId) return;
    sb.from("slides")
      .select("id, type, status, starts_at, ends_at, duration_s, days_of_week, priority, screen_ids, media:media_id(path, width, height, bytes, duration_s, thumb_path)")
      .eq("id", editId)
      .eq("org_id", orgId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) return setLoadError(error.message);
        const m = (data as { media?: MediaSel | null } | null)?.media;
        if (!data || data.type !== "video" || !m) return setLoadError(t("video.notFound"));
        const row = data as unknown as SlideScheduleRow & { id: string; status: string };
        setExisting({ slideId: row.id, path: m.path, thumbPath: m.thumb_path, bytes: m.bytes, schedule: row, status: row.status === "draft" ? "draft" : "published" });
        setSchedule(scheduleFromRow(row, Date.now()));
        setClip({ url: sb.storage.from("video").getPublicUrl(m.path).data.publicUrl, name: t("video.current"), width: m.width, height: m.height, durationS: Number(m.duration_s) || row.duration_s, bytes: m.bytes, upload: null });
      });
  }, [orgId, editId, t]);

  const pick = useCallback(
    async (file: File | null | undefined) => {
      if (!file) return;
      setClipError(null);
      const bad = fileError(file.type, file.name, file.size);
      if (bad) return setClipError(bad);
      const q = quota && quota !== "missing" ? quota : null;
      const qErr = q ? quotaError(q, file.size, existing ? existing.bytes : null) : "video.err.disabled";
      if (qErr) return setClipError(qErr);
      setBusy(true);
      const p = await probeVideo(file).catch(() => null);
      setBusy(false);
      if (!p) return setClipError("video.err.decode");
      const pErr = probeError(p) ?? (p.thumb ? null : "video.err.decode");
      if (pErr) return setClipError(pErr);
      setClip((old) => {
        if (old?.upload) URL.revokeObjectURL(old.url);
        return { url: URL.createObjectURL(file), name: file.name || "video.mp4", width: p.width, height: p.height, durationS: p.durationS, bytes: file.size, upload: { file, width: p.width, height: p.height, durationS: p.durationS, thumb: p.thumb! } };
      });
    },
    [quota, existing],
  );

  const save = async (status: SlideStatus) => {
    const e = validateSchedule(schedule);
    delete e.duration; // the video decides the length
    setSchedErrors(e);
    if (Object.keys(e).length || !clip) return;
    setSaving(status);
    try {
      const r = await saveVideo(
        supabasePosterBackend(getSupabase(), a.session!.user.id),
        { orgId, video: clip.upload, schedule: scheduleToRow(schedule), status, existing: existing ? { slideId: existing.slideId, path: existing.path, thumbPath: existing.thumbPath } : null },
        () => crypto.randomUUID(),
      );
      if (!r.oldRemoved) toast("warn", t("video.oldKept"));
      setDoneText(existing ? t("video.updated") : status === "draft" ? t("video.doneDraft") : t("video.done"));
      setStep("done");
    } catch (err) {
      const message = (err as { message?: string })?.message ?? String(err);
      const key = saveErrorKey(message);
      toast("error", key ? t(key) : t("video.saveError", { message }));
    } finally {
      setSaving(null);
    }
  };

  if (loadError) return <p role="alert" className="rounded-xl bg-[#FDECE8] px-4 py-3 text-[14px] text-adm-danger">{t("video.loadError", { message: loadError })}</p>;

  const header = (
    <div className="flex items-center gap-2">
      {step === "schedule" ? (
        <button type="button" onClick={() => setStep("video")} aria-label={t("video.backToVideo")} className="-ml-2 flex h-11 w-11 items-center justify-center rounded-full hover:bg-adm-hair">
          <Icon d={ICON.chevronLeft} size={22} />
        </button>
      ) : (
        <Link href={ROUTES.content} aria-label={t("video.back")} className="-ml-2 flex h-11 w-11 items-center justify-center rounded-full hover:bg-adm-hair">
          <Icon d={ICON.chevronLeft} size={22} />
        </Link>
      )}
      <h1 className="flex-1 text-[22px] font-extrabold lg:text-[26px]">{existing ? t("video.editTitle") : t("video.title")}</h1>
      {step === "video" && quota !== null && (existing || editId || (quota !== "missing" && quota.enabled)) && (
        <button type="button" disabled={!clip || busy} onClick={() => setStep("schedule")} className={`${primary} hidden h-11 lg:block`}>
          {t("video.next")}
        </button>
      )}
    </div>
  );

  if (quota === null) return <>{header}<p className="text-[14px] text-adm-muted">{t("app.loading")}</p></>;
  // Before migration 0020, or switched off by the platform owner (editing an existing video still works).
  if (!existing && !editId && (quota === "missing" || !quota.enabled)) {
    return (
      <>
        {header}
        <p role="status" className={`${card} p-5 text-[14px] leading-[1.5]`}>{t("video.off")}</p>
      </>
    );
  }

  if (step === "done") {
    return (
      <>
        {header}
        <div className={`${card} flex flex-col items-center gap-4 p-8 text-center`}>
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-adm-soft text-adm-green">
            <Icon d={ICON.check} size={32} strokeWidth={2.5} />
          </span>
          <p role="status" className="text-[17px] font-bold">{doneText}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Link href={ROUTES.content} className={`${primary} flex items-center`}>
              {t("video.toContent")}
            </Link>
          </div>
        </div>
        {toasts}
      </>
    );
  }

  const seconds = clip ? slideSeconds(clip.durationS) : null;

  if (step === "schedule") {
    return (
      <>
        {header}
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[460px_minmax(0,1fr)] lg:gap-8">
          <section className={`${card} p-4 lg:p-5`} aria-label={t("schedule.title")}>
            <h2 className="mb-4 text-[17px] font-extrabold">{t("schedule.title")}</h2>
            <ScheduleFields value={schedule} onChange={setSchedule} errors={schedErrors} screens={screens} fixedDurationS={seconds} />
          </section>
          {clip && (
            <div className="relative hidden aspect-video w-full overflow-hidden rounded-[18px] bg-black lg:block">
              <video src={clip.url} controls muted playsInline preload="metadata" className="absolute inset-0 h-full w-full object-contain" />
            </div>
          )}
        </div>
        <div className="sticky bottom-[86px] z-10 grid grid-cols-2 gap-2 bg-adm-ground py-2 lg:static lg:flex lg:justify-end">
          <button type="button" disabled={Boolean(saving)} onClick={() => save("draft")} className="h-[52px] rounded-[14px] border border-adm-line bg-white px-5 text-[15px] font-bold disabled:opacity-50">
            {saving === "draft" ? t("video.saving") : t("video.saveDraft")}
          </button>
          <button type="button" disabled={Boolean(saving)} onClick={() => save("published")} className={primary}>
            {saving === "published" ? t("video.saving") : t("video.publish")}
          </button>
        </div>
        {toasts}
      </>
    );
  }

  const q = quota !== "missing" ? quota : null;
  return (
    <>
      {header}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[460px_minmax(0,1fr)] lg:gap-8">
        <div className="flex flex-col gap-4">
          <section className={`${card} flex flex-col gap-2 p-4`} aria-labelledby="video-rules">
            <h2 id="video-rules" className="text-[15px] font-extrabold">{t("video.rulesTitle")}</h2>
            <ul className="flex list-disc flex-col gap-1 pl-5 text-[13px] leading-[1.5] text-[#3A4E45]">
              <li>{t("video.rule1")}</li>
              <li>{t("video.rule2")}</li>
              <li>{t("video.rule3")}</li>
            </ul>
            {q && <p className="text-[12px] font-semibold text-adm-muted">{t("video.usage", { n: q.count, max: q.maxCount, used: formatBytes(q.bytes, locale), limit: formatBytes(q.maxBytes, locale) })}</p>}
          </section>

          <input ref={fileRef} type="file" accept="video/mp4" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
            className={`${card} flex flex-col items-center gap-2 border-[1.5px] border-dashed border-[#A9C2B5] px-4 py-6 text-center disabled:opacity-60`}
          >
            <Icon d={UPLOAD_ICON} size={30} className="text-adm-green" />
            <span className="text-[16px] font-extrabold">{busy ? t("video.checking") : clip ? t("video.change") : t("video.pick")}</span>
            <span className="text-[12px] text-adm-muted">{t("video.pickHint")}</span>
          </button>
          {clipError && <p role="alert" className="rounded-xl bg-[#FDECE8] px-3.5 py-3 text-[14px] leading-[1.5] text-adm-danger">{t(clipError)}</p>}
        </div>

        {clip && (
          <section aria-label={clip.name} className={`${card} flex flex-col gap-3 p-3.5`}>
            <div className="relative aspect-video w-full overflow-hidden rounded-[10px] bg-black">
              <video src={clip.url} controls muted playsInline preload="metadata" className="absolute inset-0 h-full w-full object-contain" />
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="truncate text-[14px] font-bold">{clip.name}</span>
              <span className="text-[12px] text-adm-muted">{t("video.meta", { len: fmtDuration(clip.durationS), w: clip.width, h: clip.height, size: formatBytes(clip.bytes, locale) })}</span>
            </div>
            <p className="flex items-start gap-2 rounded-xl bg-adm-soft px-3 py-2.5 text-[13px] leading-[1.45] text-adm-green-dark">
              <Icon d="M11 5 6 9H2v6h4l5 4V5Z M23 9l-6 6 M17 9l6 6" size={18} strokeWidth={2} className="mt-px flex-none" />
              <span>{t("video.muted", { n: seconds ?? 0 })}</span>
            </p>
          </section>
        )}
      </div>
      <div className="sticky bottom-[86px] z-10 bg-adm-ground py-2 lg:hidden">
        <button type="button" disabled={!clip || busy} onClick={() => setStep("schedule")} className={`${primary} w-full`}>
          {t("video.next")}
        </button>
      </div>
      {toasts}
    </>
  );
}
