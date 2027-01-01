"use client";
// Skrin: TV fleet board (_specs/95 §5). platform_screens() refreshed every 2 minutes; row commands
// through platform_command('screen', id, kind); outage history through platform_screen_outages.
import { useMemo, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { useT } from "../../i18n";
import { useLatestApk } from "../../screens/InstallAppCard";
import { Dialog } from "../../shell/Dialog";
import type { ToastKind } from "../../shell/Toast";
import { useIsDesktop } from "../../shell/useIsDesktop";
import { card, hint, input, pill } from "../../usage/ui";
import { age } from "../model";
import { usePlatformData } from "../usePlatformData";
import {
  FLEET_FILTERS, commandNote, filterFleet, fleetStates, fleetSummary, inBrowser, matchesFilter, nextFleetSort, oldApp, sortFleet, versionSummary,
  type FleetFilter, type FleetScreen, type FleetSort, type FleetSortKey,
} from "./model";

const tone = { online: pill.ok, quiet: pill.info, offline: pill.crit, never: pill.grey } as const;
const COLS: FleetSortKey[] = ["status", "org", "since", "version", "theme", "outages"];
const smallBtn =
  "h-9 whitespace-nowrap rounded-lg border-[1.5px] border-adm-line bg-white px-2.5 text-[12px] font-bold text-adm-ink hover:bg-adm-ground focus-visible:outline-2 focus-visible:outline-adm-green disabled:opacity-50";

interface Outage {
  opened_at: string;
  closed_at: string | null;
  close_reason: string | null;
  minutes: number;
}

export function SkrinView({ onOpenOrg, toast }: { onOpenOrg: (orgId: string) => void; toast: (k: ToastKind, s: string) => void }) {
  const { t, locale } = useT();
  const desktop = useIsDesktop();
  const fleet = usePlatformData<FleetScreen[]>("platform_screens", undefined, { refreshMs: 120_000 });
  const { latest } = useLatestApk();
  const [filter, setFilter] = useState<FleetFilter>("all");
  const [state, setState] = useState("");
  const [search, setSearch] = useState("");
  const [showRevoked, setShowRevoked] = useState(false);
  const [sort, setSort] = useState<FleetSort>({ key: "status", dir: "asc" });
  const [busy, setBusy] = useState<string | null>(null);
  const [history, setHistory] = useState<FleetScreen | null>(null);

  const all = useMemo(() => fleet.data ?? [], [fleet.data]);
  const now = fleet.updatedAt ?? Date.now();
  const rows = useMemo(() => sortFleet(filterFleet(all, { filter, state, search, showRevoked }, latest), sort), [all, filter, state, search, showRevoked, latest, sort]);
  const sum = useMemo(() => fleetSummary(all, latest), [all, latest]);
  const versions = useMemo(() => versionSummary(all, now), [all, now]);
  const states = useMemo(() => fleetStates(all), [all]);
  const counts = useMemo(() => {
    const live = all.filter((s) => showRevoked || !s.revoked_at);
    return Object.fromEntries(FLEET_FILTERS.map((f) => [f, live.filter((s) => matchesFilter(s, f, latest)).length])) as Record<FleetFilter, number>;
  }, [all, showRevoked, latest]);

  const time = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kuala_Lumpur" });
  const ago = (iso: string | null) => {
    const a = age(iso, now);
    return t(`platform.skrin.ago.${a.unit}`, { n: a.n });
  };

  const send = async (s: FleetScreen, kind: "reload" | "resync") => {
    setBusy(`${s.id}:${kind}`);
    const { error } = await getSupabase().rpc("platform_command", { p_scope: "screen", p_id: s.id, p_kind: kind });
    setBusy(null);
    if (error) return toast("error", t("platform.skrin.cmdError", { message: error.message }));
    toast("ok", t(`platform.skrin.cmdSent.${kind}`, { name: s.name }));
    await fleet.reload();
  };
  const copyId = async (s: FleetScreen) => {
    try {
      await navigator.clipboard.writeText(s.id);
      toast("ok", t("platform.skrin.copied"));
    } catch {
      toast("error", t("platform.skrin.copyFailed", { id: s.id }));
    }
  };

  const since = (s: FleetScreen) =>
    s.status === "never" ? t("platform.skrin.neverSeen") : s.status === "offline" && s.offline_since ? t("platform.skrin.offlineSince", { ago: ago(s.offline_since) }) : ago(s.last_seen_at);
  const version = (s: FleetScreen) => (
    <span className="flex flex-col gap-1">
      <span>{s.apk_version ? t("platform.skrin.app", { version: s.apk_version }) : inBrowser(s) ? t("platform.skrin.browser") : "–"}</span>
      {s.web_version && <span className="text-[11px] text-adm-muted">{s.web_version}</span>}
      {oldApp(s, latest) && latest && <span className={`self-start rounded-full px-2 py-0.5 text-[11px] font-extrabold ${pill.warn}`}>{t("platform.skrin.updateAvailable", { version: latest.versionName })}</span>}
    </span>
  );
  const cmdLine = (s: FleetScreen) => {
    const c = commandNote(s, now);
    if (!c) return null;
    return (
      <span className={`text-[12px] font-bold ${c.state === "received" ? "text-adm-green-dark" : "text-[#8A5300]"}`}>
        {t(`platform.skrin.cmd.${c.state}`, { time: time(c.at), kind: t(`platform.skrin.kind.${c.kind}`) })}
      </span>
    );
  };
  const actions = (s: FleetScreen) =>
    s.revoked_at ? (
      <span className="text-[12px] text-adm-muted">{t("platform.skrin.revoked")}</span>
    ) : (
      <div className="flex flex-wrap gap-1.5">
        <button type="button" disabled={busy !== null} onClick={() => send(s, "reload")} className={smallBtn}>{t("platform.skrin.reload")}</button>
        <button type="button" disabled={busy !== null} onClick={() => send(s, "resync")} className={smallBtn}>{t("platform.skrin.resync")}</button>
        <button type="button" onClick={() => setHistory(s)} className={smallBtn}>{t("platform.skrin.history")}</button>
        <button type="button" onClick={() => copyId(s)} className={smallBtn}>{t("platform.skrin.copyId")}</button>
      </div>
    );
  const who = (s: FleetScreen) => (
    <span className="flex min-w-0 flex-col">
      <button type="button" onClick={() => onOpenOrg(s.org_id)} className="text-left font-bold underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-adm-green">
        {s.org}
      </button>
      <span className="text-[12px] text-adm-muted break-words">{s.name} · {s.state}</span>
    </span>
  );

  const maxApk = Math.max(1, ...versions.apk.map((v) => v.n));
  const maxWeb = Math.max(1, ...versions.web.map((v) => v.n));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[15px] font-bold" role="status">
          {fleet.data ? t("platform.skrin.summary", { online: sum.online, offline: sum.offline, old: sum.oldApp }) : t("app.loading")}
        </p>
        <span className="flex items-center gap-2 text-[12px] text-adm-muted">
          {fleet.updatedAt && t("platform.skrin.updated", { time: time(new Date(fleet.updatedAt).toISOString()) })}
          <button type="button" onClick={fleet.reload} disabled={fleet.loading} className="h-9 rounded-lg px-2.5 text-[13px] font-bold text-adm-green hover:bg-adm-soft disabled:opacity-60">
            {t("platform.refresh")}
          </button>
        </span>
      </div>

      {fleet.error && (
        <p role="alert" className="rounded-xl bg-[#FDECE8] px-3.5 py-3 text-[14px] text-adm-danger">
          {fleet.error.missing ? t("platform.ring.needsMigration") : t("platform.skrin.loadError", { message: fleet.error.message })}
        </p>
      )}

      {fleet.data && (versions.apk.length > 0 || versions.web.length > 0) && (
        <div className={`${card} lg:flex-row lg:gap-8`}>
          {(
            [
              ["apk", versions.apk.map((v) => ({ label: v.version ? t("platform.skrin.app", { version: v.version }) : t("platform.skrin.browser"), n: v.n })), maxApk],
              ["web", versions.web.slice(0, 5).map((v) => ({ label: v.version, n: v.n })), maxWeb],
            ] as const
          ).map(([k, bars, max]) => (
            <div key={k} className="flex min-w-0 flex-1 flex-col gap-2">
              <h3 className="text-[13px] font-extrabold">{t(`platform.skrin.versions.${k}`)}</h3>
              <ul className="flex flex-col gap-1.5">
                {bars.map((b) => (
                  <li key={b.label} className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_2rem] items-center gap-2 text-[12px]">
                    <span className="truncate">{b.label}</span>
                    <span className="h-2.5 rounded-full bg-adm-hair" aria-hidden="true">
                      <span className="block h-full rounded-full bg-adm-green" style={{ width: `${Math.max(4, (b.n / max) * 100)}%` }} />
                    </span>
                    <span className="text-right font-bold tabular-nums">{b.n}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <p className={`${hint} lg:max-w-[14rem]`}>{t("platform.skrin.versions.hint")}</p>
        </div>
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center">
        <div role="group" aria-label={t("platform.skrin.filters")} className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:px-0">
          {FLEET_FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={`h-10 flex-none whitespace-nowrap rounded-full px-3.5 text-[13px] font-bold focus-visible:outline-2 focus-visible:outline-adm-green ${filter === f ? "bg-adm-ink text-white" : "bg-white text-adm-muted shadow-[0_1px_2px_rgba(18,38,30,0.08)]"}`}
            >
              {t("platform.tabCount", { label: t(`platform.skrin.filter.${f}`), n: counts[f] ?? 0 })}
            </button>
          ))}
        </div>
        <select value={state} onChange={(e) => setState(e.target.value)} aria-label={t("platform.skrin.state")} className={`${input} lg:w-52`}>
          <option value="">{t("platform.skrin.allStates")}</option>
          {states.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("platform.skrin.search")} aria-label={t("platform.skrin.search")} className={`${input} lg:w-64`} />
        <label className="flex min-h-10 items-center gap-2 text-[13px] font-bold text-[#3A4E45]">
          <input type="checkbox" checked={showRevoked} onChange={(e) => setShowRevoked(e.target.checked)} className="h-5 w-5 accent-adm-green" />
          {t("platform.skrin.showRevoked")}
        </label>
      </div>

      {fleet.data && rows.length === 0 ? (
        <p className={`${card} text-[14px] text-adm-muted`}>{t("platform.skrin.empty")}</p>
      ) : !fleet.data ? null : desktop ? (
        <div className="overflow-x-auto rounded-[18px] bg-adm-card shadow-[0_1px_3px_rgba(18,38,30,0.08)]">
          <table className="w-full min-w-[1040px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-adm-hair text-[12px] text-adm-muted">
                {COLS.map((c) => {
                  const on = sort.key === c;
                  return (
                    <th key={c} scope="col" aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} className="px-2 py-1.5 font-bold">
                      <button type="button" onClick={() => setSort(nextFleetSort(sort, c))} className={`flex h-9 items-center gap-1 rounded-lg px-1.5 focus-visible:outline-2 focus-visible:outline-adm-green ${on ? "text-adm-ink" : ""}`}>
                        {t(`platform.skrin.col.${c}`)}
                        <span aria-hidden="true" className="text-[10px]">{on ? (sort.dir === "asc" ? "▲" : "▼") : ""}</span>
                      </button>
                    </th>
                  );
                })}
                <th scope="col" className="px-3 py-1.5 font-bold">{t("platform.skrin.col.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id} className={`border-b border-adm-hair align-top last:border-0 ${s.revoked_at ? "opacity-60" : ""}`}>
                  <td className="px-3 py-2.5">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold whitespace-nowrap ${tone[s.status]}`}>{t(`platform.skrin.status.${s.status}`)}</span>
                  </td>
                  <td className="max-w-[260px] px-3 py-2.5">{who(s)}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{since(s)}</td>
                  <td className="px-3 py-2.5">{version(s)}</td>
                  <td className="px-3 py-2.5">
                    {s.theme}
                    <div className="text-[12px] text-adm-muted">{s.layout}</div>
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">{s.outages_7d}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-col gap-1.5">
                      {actions(s)}
                      {cmdLine(s)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((s) => (
            <li key={s.id} className={`${card} ${s.revoked_at ? "opacity-60" : ""}`}>
              <div className="flex items-start justify-between gap-3">
                {who(s)}
                <span className={`flex-none rounded-full px-2.5 py-1 text-[12px] font-extrabold ${tone[s.status]}`}>{t(`platform.skrin.status.${s.status}`)}</span>
              </div>
              <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-y-1.5 text-[13px]">
                <dt className="text-adm-muted">{t("platform.skrin.col.since")}</dt>
                <dd className="font-semibold">{since(s)}</dd>
                <dt className="text-adm-muted">{t("platform.skrin.col.version")}</dt>
                <dd className="font-semibold">{version(s)}</dd>
                <dt className="text-adm-muted">{t("platform.skrin.col.theme")}</dt>
                <dd className="font-semibold">{s.theme} · {s.layout}</dd>
                <dt className="text-adm-muted">{t("platform.skrin.col.outages")}</dt>
                <dd className="font-semibold">{s.outages_7d}</dd>
              </dl>
              {actions(s)}
              {cmdLine(s)}
            </li>
          ))}
        </ul>
      )}

      <p className={hint}>{t("platform.skrin.tip")}</p>

      {history && <OutageSheet screen={history} onClose={() => setHistory(null)} />}
    </div>
  );
}

function OutageSheet({ screen, onClose }: { screen: FleetScreen; onClose: () => void }) {
  const { t, locale } = useT();
  const res = usePlatformData<Outage[]>("platform_screen_outages", { p_screen: screen.id, p_limit: 20 });
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kuala_Lumpur" });
  const mins = (m: number) => (m < 60 ? t("platform.skrin.dur.min", { n: Math.round(m) }) : t("platform.skrin.dur.hour", { h: Math.floor(m / 60), m: Math.round(m % 60) }));
  return (
    <Dialog open onClose={onClose} title={t("platform.skrin.historyTitle", { name: screen.name, org: screen.org })}>
      {!res.data && !res.error ? (
        <p className={hint}>{t("app.loading")}</p>
      ) : res.error ? (
        <p role="alert" className="text-[13px] text-adm-danger">{t("platform.skrin.loadError", { message: res.error.message })}</p>
      ) : res.data!.length === 0 ? (
        <p className={hint}>{t("platform.skrin.noOutages")}</p>
      ) : (
        <ol className="flex flex-col gap-2 text-[13px]">
          {res.data!.map((o) => (
            <li key={o.opened_at} className="flex items-start justify-between gap-3 border-b border-adm-hair pb-2 last:border-0">
              <span className="flex flex-col">
                <span className="font-bold">{when(o.opened_at)}{o.closed_at ? ` – ${when(o.closed_at)}` : ""}</span>
                <span className="text-adm-muted">{o.closed_at ? t(`platform.skrin.closed.${o.close_reason && ["revoked", "deleted", "org_inactive"].includes(o.close_reason) ? o.close_reason : "online"}`) : t("platform.skrin.stillOffline")}</span>
              </span>
              <span className={`flex-none rounded-full px-2 py-0.5 text-[11px] font-extrabold ${o.closed_at ? pill.grey : pill.crit}`}>{mins(Number(o.minutes) || 0)}</span>
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  );
}
