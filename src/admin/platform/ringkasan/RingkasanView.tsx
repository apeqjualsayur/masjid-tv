"use client";
// Platform › Ringkasan (_specs/95-PRD-owner-panel.md §3): Kesihatan strip, Perlu tindakan, funnel,
// cost and Tugasan. Three RPCs, each on its own: platform_ops (0015), platform_overview (0017) and
// platform_usage (0008, through usage/model.ts). Refreshes every 2 minutes while visible.
import { useMemo, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { useT } from "../../i18n";
import { Dialog } from "../../shell/Dialog";
import { useToasts } from "../../shell/Toast";
import { model as usageModel } from "../../usage/model";
import type { UsageReport } from "../../usage/types";
import { card, h2, hint, pill, primaryBtn } from "../../usage/ui";
import type { TabState } from "../logic";
import { REASON_MAX, reasonError } from "../logic";
import { ACTIONS_MAX, actionItems, costSummary, funnelSteps, healthCards, taskPill, uncheckedNotes, type ActionItem, type HealthCard, type HealthKey, type OpsReport, type Overview, type UncheckedOrg } from "../model";
import { usePlatformData } from "../usePlatformData";

export const RING_REFRESH_MS = 2 * 60_000;
const btn = "h-11 min-w-[44px] rounded-xl border border-adm-line bg-white px-4 text-[14px] font-bold text-adm-ink hover:bg-adm-ground focus-visible:outline-2 focus-visible:outline-adm-green disabled:opacity-60";

export function RingkasanView({ onOpen }: { onOpen: (s: TabState) => void }) {
  const { t, locale, lang } = useT();
  const ops = usePlatformData<OpsReport>("platform_ops", undefined, { refreshMs: RING_REFRESH_MS });
  const ov = usePlatformData<Overview>("platform_overview", { p_days: 90 }, { refreshMs: RING_REFRESH_MS });
  const usage = usePlatformData<UsageReport>("platform_usage", undefined, { refreshMs: RING_REFRESH_MS });
  // 0019: missing before the migration → the section just stays hidden.
  const fresh = usePlatformData<UncheckedOrg[]>("platform_new_unchecked", undefined, { refreshMs: RING_REFRESH_MS });
  const [checking, setChecking] = useState<string | null>(null);
  const [suspending, setSuspending] = useState<UncheckedOrg | null>(null);
  const { toast, node: toasts } = useToasts();
  const [sheet, setSheet] = useState<HealthKey | null>(null);
  const [all, setAll] = useState(false);
  const [marking, setMarking] = useState<string | null>(null);

  const u = useMemo(() => (usage.data ? usageModel(usage.data) : null), [usage.data]);
  const now = ops.updatedAt ?? Date.now();
  const health = useMemo(() => (ops.data ? healthCards(ops.data, u, now) : []), [ops.data, u, now]);
  const actions = useMemo(() => (ops.data && ov.data ? actionItems(ops.data, ov.data, health, now) : []), [ops.data, ov.data, health, now]);

  const time = (ms: number) => new Date(ms).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kuala_Lumpur" });
  const day = (iso: string) => new Date(iso.length === 10 ? `${iso}T00:00:00+08:00` : iso).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kuala_Lumpur" });
  const rm = (v: number) => v.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const n = (v: number) => v.toLocaleString(locale);
  const reloadAll = () => Promise.all([ops.reload(), ov.reload(), usage.reload(), fresh.reload()]);

  const markChecked = async (o: UncheckedOrg) => {
    setChecking(o.org_id);
    const { error } = await getSupabase().rpc("platform_mark_checked", { p_org: o.org_id });
    setChecking(null);
    if (error) toast("error", t("platform.ring.new.error", { message: error.message }));
    else {
      toast("ok", t("platform.ring.new.checked", { name: o.name }));
      await fresh.reload();
    }
  };
  const loading = ops.loading || ov.loading || usage.loading;
  const updated = [ops.updatedAt, ov.updatedAt].filter((x): x is number => x != null);

  const markDone = async (key: string) => {
    setMarking(key);
    const { error } = await getSupabase().rpc("ops_mark_task", { p_key: key });
    setMarking(null);
    if (error) toast("error", t("platform.ring.tasks.error", { message: error.message }));
    else {
      toast("ok", t("platform.ring.tasks.done"));
      await ops.reload();
    }
  };

  const vars = (h: HealthCard["line"]) => {
    const v = { ...h.vars };
    if (typeof v.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.date)) v.date = day(v.date);
    return t(h.key, v);
  };

  const actionRow = (a: ActionItem) => {
    const open = () => {
      if (a.kind === "pending") onOpen({ tab: "masjid", filter: "pending" });
      else if (a.kind === "allOffline") setSheet("tv");
      else if (a.kind === "health") setSheet(a.ref as HealthKey);
      else if (a.kind === "tasks") document.getElementById("ring-tasks")?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    const label = a.kind === "health" ? t(`platform.ring.health.title.${a.vars.card}`) : undefined;
    const hasButton = a.kind !== "tickets" && a.kind !== "accounts"; // Sokongan arrives in P6
    return (
      <li key={a.id} className="flex items-center gap-3 border-b border-adm-hair py-3 last:border-0">
        <span className={`flex-none rounded-full px-2.5 py-1 text-[12px] font-extrabold ${pill[a.level]}`}>{t(`platform.ring.level.${a.level}`)}</span>
        <span className="min-w-0 flex-1 text-[14px] leading-[1.4]">{t(`platform.ring.action.${a.kind}`, { ...a.vars, card: label ?? "" })}</span>
        {hasButton && (
          <button type="button" onClick={open} className={`${btn} flex-none`}>
            {t(a.kind === "pending" ? "platform.ring.action.review" : "platform.ring.action.open")}
          </button>
        )}
      </li>
    );
  };

  const header = (
    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
      {updated.length > 0 && <span className="text-[13px] font-semibold text-adm-muted tabular-nums">{t("platform.ring.updated", { time: time(Math.min(...updated)) })}</span>}
      <button type="button" onClick={reloadAll} disabled={loading} className={btn}>{t("platform.refresh")}</button>
    </div>
  );

  const firstError = ops.error ?? ov.error;
  if (firstError && (!ops.data || !ov.data)) {
    return (
      <section role="alert" className={`${card} items-start`}>
        <p className="text-[15px] font-semibold text-adm-danger">
          {firstError.missing ? t("platform.ring.needsMigration") : t("platform.ring.loadError", { message: firstError.message })}
        </p>
        <button type="button" onClick={reloadAll} disabled={loading} className={primaryBtn}>{t("platform.ring.retry")}</button>
      </section>
    );
  }
  if (!ops.data || !ov.data) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <p className="sr-only" role="status">{t("app.loading")}</p>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-3 min-[1200px]:grid-cols-6">
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="h-[112px] animate-pulse rounded-[14px] bg-adm-hair motion-reduce:animate-none" />)}
        </div>
        <div className="h-[220px] animate-pulse rounded-[18px] bg-adm-hair motion-reduce:animate-none" />
      </div>
    );
  }

  const o = ops.data;
  const f = funnelSteps(ov.data.funnel);
  const cost = u ? costSummary(u, o.screens.online) : null;
  const shown = all ? actions : actions.slice(0, ACTIONS_MAX);
  const open = sheet ? health.find((h) => h.key === sheet) ?? null : null;

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      {header}

      {/* 1. Kesihatan */}
      <section aria-labelledby="ring-health">
        <h2 id="ring-health" className="sr-only">{t("platform.ring.health.heading")}</h2>
        <ul className="grid grid-cols-2 gap-2 lg:grid-cols-3 lg:gap-3 min-[1200px]:grid-cols-6">
          {health.map((h) => (
            <li key={h.key}>
              <button
                type="button"
                onClick={() => (h.key === "usage" ? onOpen({ tab: "usage", filter: "pending" }) : setSheet(h.key))}
                className="flex h-full min-h-[112px] w-full flex-col items-start gap-1.5 rounded-[14px] bg-white p-3 text-left shadow-[0_1px_3px_rgba(18,38,30,0.08)] hover:bg-adm-ground focus-visible:outline-2 focus-visible:outline-adm-green lg:p-4"
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="text-[12px] font-extrabold uppercase tracking-[0.06em] text-adm-muted">{t(`platform.ring.health.title.${h.key}`)}</span>
                </span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${pill[h.level]}`}>{t(`platform.ring.level.${h.level}`)}</span>
                <span className="text-[14px] font-bold leading-[1.3] tabular-nums">{vars(h.line)}</span>
                {h.sub && <span className="line-clamp-2 text-[12px] leading-[1.35] text-adm-muted">{vars(h.sub)}</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid grid-cols-1 items-start gap-4 lg:gap-5 min-[1100px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        {/* 2. Perlu tindakan */}
        <section aria-labelledby="ring-actions" className={card}>
          <h2 id="ring-actions" className={h2}>{t("platform.ring.action.heading")}</h2>
          {(fresh.data ?? []).length > 0 && (
            <div className="flex flex-col gap-1 rounded-xl bg-adm-ground p-3">
              <h3 className="text-[14px] font-extrabold">{t("platform.ring.new.heading", { n: fresh.data!.length })}</h3>
              <ul>
                {fresh.data!.map((x) => {
                  const notes = uncheckedNotes(x);
                  return (
                    <li key={x.org_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-adm-hair py-2.5 last:border-0">
                      <div className="flex min-w-0 flex-1 basis-[220px] flex-col gap-0.5">
                        <span className="text-[14px] font-bold">{x.full_name}</span>
                        <span className="text-[12px] text-adm-muted tabular-nums">{t("platform.ring.new.line", { zone: x.zone, date: day(x.created_at), n: x.screens })}</span>
                        {notes.map((nt) => (
                          <span key={nt.key} className="text-[12px] font-bold text-[#8A5300]">{t(nt.key, nt.vars)}</span>
                        ))}
                      </div>
                      <button type="button" onClick={() => markChecked(x)} disabled={checking === x.org_id} className={`${btn} flex-none`}>{t("platform.ring.new.ok")}</button>
                      <button type="button" onClick={() => setSuspending(x)} className={`${btn} flex-none text-adm-danger`}>{t("platform.ring.new.suspend")}</button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {actions.length === 0 ? (
            <p className={hint}>{t("platform.ring.action.none")}</p>
          ) : (
            <>
              <ul>{shown.map(actionRow)}</ul>
              {actions.length > ACTIONS_MAX && (
                <button type="button" onClick={() => setAll((v) => !v)} className="h-11 self-start text-[14px] font-bold text-adm-green">
                  {all ? t("platform.ring.action.less") : t("platform.ring.action.all", { n: actions.length })}
                </button>
              )}
            </>
          )}
        </section>

        <div className="flex flex-col gap-4 lg:gap-5">
          {/* 3. Funnel */}
          <section aria-labelledby="ring-funnel" className={card}>
            <div className="flex flex-col gap-1">
              <h2 id="ring-funnel" className={h2}>{t("platform.ring.funnel.heading")}</h2>
              <p className={hint}>{t("platform.ring.funnel.hint", { days: ov.data.funnel.days ?? 90 })}</p>
            </div>
            <ol className="grid grid-cols-2 gap-2 min-[520px]:grid-cols-4">
              {f.map((s) => (
                <li key={s.key} className="flex flex-col gap-0.5 rounded-xl bg-adm-ground p-3">
                  <span className="text-[12px] text-adm-muted">{t(`platform.ring.funnel.${s.key}`)}</span>
                  <span className="text-[22px] font-extrabold tabular-nums">{n(s.n)}</span>
                  <span className="text-[12px] text-adm-muted tabular-nums">{s.pct == null ? "\u00a0" : t("platform.ring.funnel.pct", { pct: s.pct })}</span>
                </li>
              ))}
            </ol>
          </section>

          {/* 4. Kos */}
          <section aria-labelledby="ring-cost" className={card}>
            <h2 id="ring-cost" className={h2}>{t("platform.ring.cost.heading")}</h2>
            {!cost ? (
              <p className={hint}>{usage.error ? t("platform.ring.cost.error") : t("app.loading")}</p>
            ) : (
              <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 text-[14px]">
                <dt className="text-adm-muted">{t("platform.ring.cost.month")}</dt>
                <dd className="text-right font-extrabold tabular-nums">{t("platform.ring.cost.rm", { rm: rm(cost.rmMonth) })}</dd>
                <dt className="text-adm-muted">{t("platform.ring.cost.perMasjid")}</dt>
                <dd className="text-right font-bold tabular-nums">{cost.perMasjid == null ? "–" : t("platform.ring.cost.rm", { rm: rm(cost.perMasjid) })}</dd>
                <dt className="text-adm-muted">{t("platform.ring.cost.perTv")}</dt>
                <dd className="text-right font-bold tabular-nums">{cost.perTv == null ? "–" : t("platform.ring.cost.rm", { rm: rm(cost.perTv) })}</dd>
                <dt className="text-adm-muted">{t("platform.ring.cost.first")}</dt>
                <dd className="text-right font-bold tabular-nums">
                  {cost.firstAt == null || !cost.firstKey ? t("platform.ring.cost.firstNone") : t("platform.ring.cost.firstAt", { n: n(cost.firstAt), name: t(`usage.metric.${cost.firstKey}`) })}
                </dd>
              </dl>
            )}
          </section>
        </div>
      </div>

      {/* 5. Tugasan */}
      <section id="ring-tasks" aria-labelledby="ring-tasks-h" className={`${card} scroll-mt-4`}>
        <div className="flex flex-col gap-1">
          <h2 id="ring-tasks-h" className={h2}>{t("platform.ring.tasks.heading")}</h2>
          <p className={hint}>{t("platform.ring.tasks.hint")}</p>
        </div>
        <ul>
          {o.tasks.map((task) => {
            const p = taskPill(task, o.today);
            return (
              <li key={task.key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-adm-hair py-3 last:border-0">
                <div className="flex min-w-0 flex-1 basis-[220px] flex-col gap-0.5">
                  <span className="text-[14px] font-bold">{lang === "en" ? task.label_en : task.label_ms}</span>
                  <span className="text-[12px] text-adm-muted">
                    {task.last_done_at
                      ? t("platform.ring.tasks.last", { date: day(task.last_done_at), due: task.due_on ? day(task.due_on) : "–" })
                      : t("platform.ring.tasks.every", { days: task.interval_days })}
                  </span>
                </div>
                <span className={`flex-none rounded-full px-2.5 py-1 text-[12px] font-extrabold ${pill[p.tone]}`}>{t(`platform.ring.tasks.pill.${p.key}`)}</span>
                <button type="button" onClick={() => markDone(task.key)} disabled={marking === task.key} className={`${btn} flex-none`}>
                  {t("platform.ring.tasks.mark")}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <Dialog open={open != null} onClose={() => setSheet(null)} title={open ? t(`platform.ring.health.title.${open.key}`) : ""}>
        {open && (
          <div className="flex flex-col gap-3">
            <span className={`self-start rounded-full px-2.5 py-1 text-[12px] font-extrabold ${pill[open.level]}`}>{t(`platform.ring.level.${open.level}`)}</span>
            <p className="text-[15px] font-bold">{vars(open.line)}</p>
            {open.sub && <p className="text-[14px] text-adm-muted">{vars(open.sub)}</p>}
            {open.key === "tv" && o.screens.offline_list.length > 0 && (
              <ul className="flex flex-col gap-1 text-[14px]">
                {o.screens.offline_list.slice(0, 20).map((x) => (
                  <li key={x.screen_id}>{t("platform.ring.sheet.offlineRow", { org: x.org, screen: x.screen, since: day(x.since) })}</li>
                ))}
              </ul>
            )}
            {open.key === "errors" && (o.sentry.value?.top ?? []).length > 0 && (
              <ul className="flex flex-col gap-1 text-[14px]">
                {(o.sentry.value?.top ?? []).map((x) => (
                  <li key={x.permalink || x.title}>
                    {/^https:\/\//.test(x.permalink) ? <a href={x.permalink} target="_blank" rel="noreferrer" className="font-bold text-adm-green underline">{x.title}</a> : x.title}
                    <span className="text-adm-muted"> · {n(x.count)}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="rounded-xl bg-adm-ground px-3.5 py-3 text-[13px] leading-[1.5] text-adm-muted">{t(`platform.ring.sheet.fix.${open.key}`)}</p>
          </div>
        )}
      </Dialog>
      {suspending && (
        <SuspendDialog
          org={suspending}
          onClose={() => setSuspending(null)}
          onDone={async () => {
            setSuspending(null);
            await Promise.all([fresh.reload(), ov.reload()]);
          }}
          toast={toast}
        />
      )}
      {toasts}
    </div>
  );
}

/** Gantung from "Baru didaftar — semak": the existing review_org suspend, with a reason. */
function SuspendDialog({ org, onClose, onDone, toast }: { org: UncheckedOrg; onClose: () => void; onDone: () => Promise<void>; toast: (kind: "ok" | "error", text: string) => void }) {
  const { t } = useT();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const err = reasonError("suspend", reason);
  const submit = async () => {
    setTried(true);
    if (err || busy) return;
    setBusy(true);
    const { error } = await getSupabase().rpc("review_org", { p_org: org.org_id, p_action: "suspend", p_reason: reason.trim() });
    setBusy(false);
    if (error) return toast("error", t("platform.ring.new.error", { message: error.message }));
    toast("ok", t("platform.done.suspend", { name: org.name }));
    await onDone();
  };
  return (
    <Dialog open onClose={onClose} title={t("platform.ring.new.suspendTitle", { name: org.name })}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <p className={hint}>{t("platform.ring.new.suspendHint")}</p>
        <label className="flex flex-col gap-1.5 text-[13px] font-bold text-[#3A4E45]">
          {t("platform.reason")}
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={REASON_MAX} rows={3} aria-invalid={tried && Boolean(err)} className="rounded-xl border border-adm-line bg-white px-3.5 py-2.5 text-[15px] font-normal text-adm-ink focus-visible:outline-2 focus-visible:outline-adm-green" />
          {tried && err && <span className="text-[13px] font-semibold text-adm-danger">{t(err)}</span>}
        </label>
        <button type="submit" disabled={busy} className="h-12 rounded-xl bg-adm-danger px-4 text-[15px] font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-adm-danger disabled:opacity-60">
          {t("platform.ring.new.suspendConfirm")}
        </button>
      </form>
    </Dialog>
  );
}
