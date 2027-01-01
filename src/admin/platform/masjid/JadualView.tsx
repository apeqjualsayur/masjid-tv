"use client";
// Jadual: sortable table of platform_orgs() (_specs/95 §4). Rows open the masjid drawer.
import { useMemo, useState } from "react";
import { useT } from "../../i18n";
import { pill } from "../../usage/ui";
import { ContactButton, PendingContext, StalePill } from "./Extras";
import { csvName, nextSort, sortOrgs, toCsv, type OwnerOrg, type Sort, type SortKey } from "./model";

const COLS: SortKey[] = ["name", "kind", "state", "zone", "status", "created", "admins", "screens", "slides", "updated", "theme"];
const statusTone = { pending: pill.warn, active: pill.ok, suspended: pill.crit, rejected: pill.crit } as const;

export function JadualView({ list, now, onOpen }: { list: OwnerOrg[]; now: number; onOpen: (id: string) => void }) {
  const { t, locale } = useT();
  const [sort, setSort] = useState<Sort>({ key: "created", dir: "desc" });
  const [withEmails, setWithEmails] = useState(false);
  const rows = useMemo(() => sortOrgs(list, sort), [list, sort]);
  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short", year: "2-digit", timeZone: "Asia/Kuala_Lumpur" }) : "–");

  const exportCsv = () => {
    const blob = new Blob([toCsv(rows, withEmails)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = csvName(Date.now());
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={exportCsv} disabled={rows.length === 0} className="h-10 rounded-xl border-[1.5px] border-adm-line bg-white px-3.5 text-[13px] font-bold text-adm-green hover:bg-adm-soft focus-visible:outline-2 focus-visible:outline-adm-green disabled:opacity-50">
          {t("platform.masjid.csv", { n: rows.length })}
        </button>
        <label className="flex min-h-10 items-center gap-2 text-[13px] font-bold text-[#3A4E45]">
          <input type="checkbox" checked={withEmails} onChange={(e) => setWithEmails(e.target.checked)} className="h-5 w-5 accent-adm-green" />
          {t("platform.masjid.csvEmails")}
        </label>
      </div>

      <div className="overflow-x-auto rounded-[18px] bg-adm-card shadow-[0_1px_3px_rgba(18,38,30,0.08)]">
        <table className="w-full min-w-[1180px] border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-adm-hair text-[12px] text-adm-muted">
              {COLS.map((c) => {
                const on = sort.key === c;
                return (
                  <th key={c} scope="col" aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} className="px-2 py-1.5 font-bold">
                    <button type="button" onClick={() => setSort(nextSort(sort, c))} className={`flex h-9 items-center gap-1 rounded-lg px-1.5 focus-visible:outline-2 focus-visible:outline-adm-green ${on ? "text-adm-ink" : ""}`}>
                      {t(`platform.masjid.col.${c}`)}
                      <span aria-hidden="true" className="text-[10px]">{on ? (sort.dir === "asc" ? "▲" : "▼") : ""}</span>
                    </button>
                  </th>
                );
              })}
              <th scope="col" className="px-3 py-1.5 font-bold">{t("platform.masjid.col.tags")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.id} className="border-b border-adm-hair align-top last:border-0 hover:bg-adm-ground">
                <td className="max-w-[260px] px-3 py-2.5">
                  <button type="button" onClick={() => onOpen(o.id)} className="text-left font-bold text-adm-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-adm-green">
                    {o.full_name}
                  </button>
                  <div className="mt-1.5 flex flex-col items-start gap-1.5">
                    <StalePill o={o} />
                    {o.stale && <ContactButton o={o} compact />}
                    <PendingContext o={o} now={now} onOpenOrg={onOpen} />
                  </div>
                </td>
                <td className="px-3 py-2.5">{t(`register.${o.kind}`)}</td>
                <td className="px-3 py-2.5">
                  {o.state}
                  <div className="text-[12px] text-adm-muted">{o.district}</div>
                </td>
                <td className="px-3 py-2.5 font-bold">{o.zone}</td>
                <td className="px-3 py-2.5">
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${statusTone[o.status]}`}>{t(`pending.badge.${o.status}`)}</span>
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">{date(o.created_at)}</td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  {o.admins.length}
                  <div className="text-[12px] text-adm-muted">{date(o.last_admin_sign_in)}</div>
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">{o.screens_online}/{o.screens_total}</td>
                <td className="px-3 py-2.5 tabular-nums">{o.slides_running}</td>
                <td className="px-3 py-2.5 whitespace-nowrap">{date(o.slides_updated_at)}</td>
                <td className="px-3 py-2.5">{o.themes.length ? o.themes.join(", ") : "–"}</td>
                <td className="px-3 py-2.5">
                  <div className="flex flex-wrap gap-1">
                    {o.tags.map((g) => (
                      <span key={g} className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${pill.info}`}>{g}</span>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
