"use client";
// Log (_specs/95 §6.4): platform_audit_list newest first with infinite scroll (p_before = last id),
// filters by group (p_prefixes), masjid (p_org) and a date range (applied to the loaded pages, and
// loading on until the range's start is reached).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { useT } from "../../i18n";
import { card, fieldLabel, hint, input } from "../../usage/ui";
import type { OwnerOrg } from "../masjid/model";
import { LOG_GROUP_KEYS, actionLabel, appendPage, detailText, inRange, logArgs, needsMore, nextBefore, type AuditRow, type LogGroup } from "./model";

export function LogView({ orgs, onOpenOrg }: { orgs: OwnerOrg[]; onOpenOrg: (id: string) => void }) {
  const { t, locale } = useT();
  const [group, setGroup] = useState<LogGroup>("all");
  const [org, setOrg] = useState<string>("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; missing: boolean } | null>(null);
  const gen = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);

  const load = useCallback(
    async (reset: boolean, have: AuditRow[]) => {
      const my = reset ? ++gen.current : gen.current;
      setLoading(true);
      const { data, error: e } = await getSupabase().rpc("platform_audit_list", logArgs(group, org || null, reset ? null : nextBefore(have)));
      if (my !== gen.current) return; // a newer filter started
      setLoading(false);
      if (e) {
        setError({ message: e.message, missing: e.code === "PGRST202" });
        return;
      }
      setError(null);
      const page = (data ?? []) as AuditRow[];
      const next = appendPage(reset ? [] : have, page);
      setRows(next.rows);
      setDone(next.done);
    },
    [group, org],
  );

  useEffect(() => {
    setRows([]);
    setDone(false);
    load(true, []);
  }, [load]);

  const more = useCallback(() => {
    if (!loading && !done && !error) load(false, rows);
  }, [loading, done, error, load, rows]);

  // Infinite scroll: load the next page when the end of the list comes into view.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((es) => es.some((x) => x.isIntersecting) && more(), { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [more]);

  // A date range older than what is loaded: keep paging until its start is reached.
  useEffect(() => {
    if (!loading && needsMore(rows, from, done)) more();
  }, [rows, from, done, loading, more]);

  const shown = useMemo(() => inRange(rows, from, to), [rows, from, to]);
  const sortedOrgs = useMemo(() => [...orgs].sort((a, b) => a.short_name.localeCompare(b.short_name)), [orgs]);
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label={t("platform.log.groups")} className="-mx-4 flex gap-1 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:self-start lg:rounded-[14px] lg:bg-[#E3ECE7] lg:p-1">
        {LOG_GROUP_KEYS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={group === k}
            onClick={() => setGroup(k)}
            className={`h-11 flex-none whitespace-nowrap rounded-[11px] px-3 text-[14px] font-bold focus-visible:outline-2 focus-visible:outline-adm-green ${group === k ? "bg-white text-adm-ink shadow-[0_1px_3px_rgba(18,38,30,0.12)]" : "bg-[#E3ECE7] text-adm-muted lg:bg-transparent"}`}
          >
            {t(`platform.log.group.${k}`)}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:flex lg:flex-wrap lg:items-end">
        <label className={`${fieldLabel} col-span-2 lg:w-[260px]`}>
          {t("platform.log.masjid")}
          <select value={org} onChange={(e) => setOrg(e.target.value)} className={input}>
            <option value="">{t("platform.log.allMasjid")}</option>
            {sortedOrgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.short_name}
              </option>
            ))}
          </select>
        </label>
        <label className={`${fieldLabel} lg:w-[170px]`}>
          {t("platform.log.from")}
          <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={input} />
        </label>
        <label className={`${fieldLabel} lg:w-[170px]`}>
          {t("platform.log.to")}
          <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={input} />
        </label>
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-[#FDECE8] px-3.5 py-3 text-[14px] text-adm-danger">
          {error.missing ? t("platform.ring.needsMigration") : t("platform.log.loadError", { message: error.message })}
        </p>
      )}

      {shown.length === 0 && !loading && !error ? (
        <p className={`${card} text-[14px] text-adm-muted`}>{t("platform.log.empty")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-adm-hair rounded-[18px] bg-adm-card shadow-[0_1px_3px_rgba(18,38,30,0.08)]">
          {shown.map((r) => {
            const detail = detailText(r.detail);
            return (
              <li key={r.id} className="grid grid-cols-1 gap-1 px-4 py-3 text-[13px] lg:grid-cols-[150px_200px_minmax(0,1fr)] lg:gap-4">
                <span className="text-adm-muted tabular-nums">{when(r.at)}</span>
                <span className="truncate font-semibold">{r.actor_email ?? t("platform.log.system")}</span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-x-2">
                    <span className="font-extrabold">{actionLabel(t, r.action)}</span>
                    {r.org_id && r.org ? (
                      <button type="button" onClick={() => onOpenOrg(r.org_id!)} className="font-bold text-adm-green underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-adm-green">
                        {r.org}
                      </button>
                    ) : r.org ? (
                      <span>{r.org}</span>
                    ) : null}
                    {r.target && r.target !== r.org && <span className="break-all text-adm-muted">{r.target}</span>}
                  </span>
                  {detail.length > 0 && <span className="break-words text-[12px] text-adm-muted">{detail.join(" · ")}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <div ref={sentinel} aria-hidden="true" />
      {loading ? (
        <p role="status" className={hint}>{t("app.loading")}</p>
      ) : !done && !error && rows.length > 0 ? (
        <button type="button" onClick={more} className="h-11 self-center rounded-xl px-4 text-[14px] font-bold text-adm-green hover:bg-adm-soft">
          {t("platform.log.more")}
        </button>
      ) : done && rows.length > 0 ? (
        <p className={`${hint} text-center`}>{t("platform.log.end")}</p>
      ) : null}
    </div>
  );
}
