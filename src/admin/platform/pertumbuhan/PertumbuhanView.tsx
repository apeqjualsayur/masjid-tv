"use client";
// Pertumbuhan (_specs/95-PRD-owner-panel.md §6.1): funnel with a period selector and medians, weekly SVG
// chart (registrations = bars, active masjids = line), Negeri bars (tap → Masjid tab for that state) and
// Ciri (feature use as masjids using / active masjids, rarely used < 10%).
import { useMemo, useState } from "react";
import { useT } from "../../i18n";
import { card, h2, hint, pill } from "../../usage/ui";
import { usePlatformData } from "../usePlatformData";
import { PERIODS, featureGroups, featureLabel, funnelRows, lineRuns, niceMax, stateBars, type Funnel, type Growth, type GrowthWeek, type Period } from "./model";

const chip = (on: boolean) =>
  `h-10 flex-none whitespace-nowrap rounded-[11px] px-3 text-[14px] font-bold focus-visible:outline-2 focus-visible:outline-adm-green ${on ? "bg-white text-adm-ink shadow-[0_1px_3px_rgba(18,38,30,0.12)]" : "text-adm-muted"}`;

export function PertumbuhanView({ onOpenState }: { onOpenState: (state: string) => void }) {
  const { t } = useT();
  const [period, setPeriod] = useState<Period>(90);
  const overview = usePlatformData<{ funnel: Funnel }>("platform_overview", { p_days: period });
  const growth = usePlatformData<Growth>("platform_growth", { p_weeks: 26 });
  const err = overview.error ?? growth.error;

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      {err && (
        <p role="alert" className="rounded-xl bg-[#FDECE8] px-3.5 py-3 text-[14px] text-adm-danger">
          {err.missing ? t("platform.ring.needsMigration") : t("platform.growth.loadError", { message: err.message })}
        </p>
      )}

      <section aria-labelledby="growth-funnel" className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="growth-funnel" className={h2}>{t("platform.growth.funnel")}</h2>
          <div role="group" aria-label={t("platform.growth.period")} className="flex rounded-[14px] bg-[#E3ECE7] p-1">
            {PERIODS.map((p) => (
              <button key={String(p)} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)} className={chip(period === p)}>
                {p === null ? t("platform.growth.periodAll") : t("platform.growth.periodDays", { n: p })}
              </button>
            ))}
          </div>
        </div>
        {overview.data?.funnel ? <FunnelBlock f={overview.data.funnel} /> : <p className={hint}>{t("app.loading")}</p>}
      </section>

      {growth.data ? (
        <>
          <section aria-labelledby="growth-weekly" className={card}>
            <h2 id="growth-weekly" className={h2}>{t("platform.growth.weekly", { n: growth.data.weeks })}</h2>
            <WeeklyChart weeks={growth.data.weekly} />
          </section>
          <div className="grid grid-cols-1 items-start gap-4 lg:gap-5 min-[1100px]:grid-cols-2">
            <NegeriBlock g={growth.data} onOpenState={onOpenState} />
            <CiriBlock g={growth.data} />
          </div>
        </>
      ) : (
        !growth.error && <p className={`${card} text-[14px] text-adm-muted`}>{t("app.loading")}</p>
      )}
    </div>
  );
}

function FunnelBlock({ f }: { f: Funnel }) {
  const { t, locale } = useT();
  const rows = funnelRows(f);
  const num = (n: number) => n.toLocaleString(locale);
  const days = (d: number | null) => (d === null ? "–" : t("platform.growth.days", { n: d.toLocaleString(locale, { maximumFractionDigits: 1 }) }));
  return (
    <>
      <ol className="grid grid-cols-2 gap-2 lg:grid-cols-4 lg:gap-3">
        {rows.map((r) => (
          <li key={r.step} className="flex flex-col gap-1 rounded-[14px] bg-adm-ground p-3 lg:p-4">
            <span className="text-[12px] font-bold text-adm-muted">{t(`platform.growth.step.${r.step}`)}</span>
            <span className="text-[24px] font-extrabold tabular-nums">{num(r.n)}</span>
            <span className="text-[12px] text-adm-muted tabular-nums">
              {r.ofPrev === null ? (r.step === "registered" ? t("platform.growth.base") : "–") : t("platform.growth.ofPrev", { pct: r.ofPrev })}
            </span>
            <div aria-hidden="true" className="h-1.5 rounded-full bg-[#DCE7E1]">
              <div className="h-full rounded-full bg-adm-green" style={{ width: `${r.ofTotal ?? 0}%` }} />
            </div>
          </li>
        ))}
      </ol>
      <dl className="flex flex-wrap gap-x-6 gap-y-1 text-[13px]">
        <div className="flex gap-1.5">
          <dt className="text-adm-muted">{t("platform.growth.medianApprove")}</dt>
          <dd className="font-bold">{days(f.median_days_to_approve)}</dd>
        </div>
        <div className="flex gap-1.5">
          <dt className="text-adm-muted">{t("platform.growth.medianFirstTv")}</dt>
          <dd className="font-bold">{days(f.median_days_to_first_tv)}</dd>
        </div>
      </dl>
    </>
  );
}

const W = 640;
const H = 200;
const PAD = { l: 30, r: 8, t: 10, b: 24 };

function WeeklyChart({ weeks }: { weeks: GrowthWeek[] }) {
  const { t, locale } = useT();
  const n = weeks.length;
  const max = niceMax(Math.max(0, ...weeks.map((w) => Math.max(w.registered, w.active ?? 0))));
  const plotW = W - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;
  const step = n ? plotW / n : plotW;
  const x = (i: number) => PAD.l + step * i + step / 2;
  const y = (v: number) => PAD.t + plotH - (v / max) * plotH;
  const runs = lineRuns(weeks.map((w) => w.active));
  const hasLine = runs.length > 0;
  const label = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(locale, { day: "numeric", month: "short" });
  const totalReg = weeks.reduce((s, w) => s + w.registered, 0);
  const lastActive = [...weeks].reverse().find((w) => w.active !== null)?.active ?? null;
  const ticks = [0, Math.round(n / 2), n - 1].filter((v, i, a) => v >= 0 && a.indexOf(v) === i);

  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("platform.growth.chartLabel", { weeks: n, reg: totalReg, active: lastActive ?? "–" })} className="h-auto w-full">
        {[0, max / 2, max].map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="#DCE6E1" strokeDasharray={v ? "3 3" : undefined} />
            <text x={PAD.l - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="#51655C">
              {Number.isInteger(v) ? v : v.toFixed(1)}
            </text>
          </g>
        ))}
        {weeks.map((w, i) => {
          const h = (w.registered / max) * plotH;
          return (
            <rect key={w.week} x={x(i) - Math.max(2, step * 0.32)} width={Math.max(4, step * 0.64)} y={PAD.t + plotH - h} height={h} rx="2" fill="#9CCDB5">
              <title>{`${label(w.week)}: ${t("platform.growth.legendReg")} ${w.registered}${w.active !== null ? `, ${t("platform.growth.legendActive")} ${w.active}` : ""}`}</title>
            </rect>
          );
        })}
        {runs.map((run) =>
          run.length === 1 ? (
            <circle key={run[0].i} cx={x(run[0].i)} cy={y(run[0].v)} r="3" fill="#146C4A" />
          ) : (
            <polyline key={run[0].i} points={run.map((p) => `${x(p.i)},${y(p.v)}`).join(" ")} fill="none" stroke="#146C4A" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
          ),
        )}
        {ticks.map((i) => (
          <text key={i} x={x(i)} y={H - 6} textAnchor="middle" fontSize="11" fill="#51655C">
            {weeks[i] ? label(weeks[i].week) : ""}
          </text>
        ))}
      </svg>
      <div className="flex flex-wrap gap-4 text-[12px] text-adm-muted">
        <span className="flex items-center gap-1.5">
          <i aria-hidden="true" className="inline-block h-2.5 w-3 rounded-sm bg-[#9CCDB5]" />
          {t("platform.growth.legendReg")}
        </span>
        {hasLine && (
          <span className="flex items-center gap-1.5">
            <i aria-hidden="true" className="inline-block h-0.5 w-[18px] bg-adm-green" />
            {t("platform.growth.legendActive")}
          </span>
        )}
        {!hasLine && <span>{t("platform.growth.noActive")}</span>}
      </div>
    </>
  );
}

function NegeriBlock({ g, onOpenState }: { g: Growth; onOpenState: (state: string) => void }) {
  const { t } = useT();
  const bars = useMemo(() => stateBars(g.by_state), [g.by_state]);
  return (
    <section aria-labelledby="growth-negeri" className={card}>
      <h2 id="growth-negeri" className={h2}>{t("platform.growth.negeri")}</h2>
      <p className={hint}>{t("platform.growth.negeriHint")}</p>
      {bars.length === 0 ? (
        <p className={hint}>{t("platform.growth.none")}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {bars.map((b) => (
            <li key={b.state}>
              <button
                type="button"
                onClick={() => onOpenState(b.state)}
                className="grid min-h-11 w-full grid-cols-[110px_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-1 text-left text-[13px] hover:bg-adm-ground focus-visible:outline-2 focus-visible:outline-adm-green"
              >
                <span className="truncate font-bold">{b.state}</span>
                <span aria-hidden="true" className="flex h-3 overflow-hidden rounded-full bg-adm-hair">
                  <span className="h-full bg-adm-green" style={{ width: `${b.activePct}%` }} />
                  <span className="h-full bg-[#B9C6C0]" style={{ width: `${b.pendingPct}%` }} />
                </span>
                <span className="whitespace-nowrap tabular-nums">
                  <span className="font-bold">{b.active}</span>
                  {b.pending > 0 && <span className="text-adm-muted"> · {t("platform.growth.pending", { n: b.pending })}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CiriBlock({ g }: { g: Growth }) {
  const { t } = useT();
  const groups = useMemo(() => featureGroups(g.features, g.active_orgs), [g.features, g.active_orgs]);
  return (
    <section aria-labelledby="growth-ciri" className={card}>
      <h2 id="growth-ciri" className={h2}>{t("platform.growth.ciri")}</h2>
      <p className={hint}>{t("platform.growth.ciriHint", { n: g.active_orgs })}</p>
      {groups.length === 0 ? (
        <p className={hint}>{t("platform.growth.none")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-adm-hair text-[12px] text-adm-muted">
                <th scope="col" className="py-2 pr-3 font-bold">{t("platform.growth.colItem")}</th>
                <th scope="col" className="py-2 pr-3 text-right font-bold">{t("platform.growth.colOrgs")}</th>
                <th scope="col" className="py-2 text-right font-bold">{t("platform.growth.colCount")}</th>
              </tr>
            </thead>
            {groups.map((grp) => (
              <tbody key={grp.group}>
                <tr>
                  <th scope="rowgroup" colSpan={3} className="pt-3 pb-1 text-[12px] font-extrabold tracking-[0.3px] text-[#3A4E45] uppercase">
                    {t(`platform.growth.group.${grp.group}`)}
                  </th>
                </tr>
                {grp.rows.map((r) => (
                  <tr key={`${r.group}-${r.key}`} className="border-b border-adm-hair last:border-0">
                    <th scope="row" className="py-2 pr-3 font-semibold">
                      <span className="flex flex-wrap items-center gap-2">
                        {featureLabel(t, r.group, r.key)}
                        {r.rare && <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${pill.warn}`}>{t("platform.growth.rare")}</span>}
                      </span>
                    </th>
                    <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                      {t("platform.growth.orgsOf", { n: r.orgs, total: g.active_orgs })}
                      {r.share !== null && <span className="text-adm-muted"> ({r.share}%)</span>}
                    </td>
                    <td className="py-2 text-right tabular-nums">{r.count ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}
    </section>
  );
}
