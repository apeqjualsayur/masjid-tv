"use client";
// Platform (PRD Phase 2 §4.3, designs/admin/Admin; computer = table with filters, §5.1).
// Data: platform_org_list() (migration 0003, platform owners only). Decisions: review_org().
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { useT } from "../i18n";
import { notify } from "../notify";
import { useAdmin } from "../session";
import { Dialog } from "../shell/Dialog";
import { OrgAvatar } from "../shell/OrgAvatar";
import { useToasts } from "../shell/Toast";
import { useIsDesktop } from "../shell/useIsDesktop";
import { UsageView } from "../usage/UsageView";
import { PlatformFeedback } from "../feedback/PlatformFeedback";
import { RingkasanView } from "./ringkasan/RingkasanView";
import { SkrinView } from "./skrin/SkrinView";
import { KawalanView } from "./kawalan/KawalanView";
import { SokonganView } from "./sokongan/SokonganView";
import { PertumbuhanView } from "./pertumbuhan/PertumbuhanView";
import { LogView } from "./log/LogView";
import { TakwimView } from "./TakwimView";
import { ContactButton, PendingContext, StalePill } from "./masjid/Extras";
import { JadualView } from "./masjid/JadualView";
import { MasjidDrawer } from "./masjid/MasjidDrawer";
import { DeleteOrgDialog } from "./masjid/DeleteOrgDialog";
import { filterOwnerOrgs, loadView, saveView, type MasjidView, type OwnerOrg } from "./masjid/model";
import { usePlatformData } from "./usePlatformData";
import { REASON_MAX, TABS, TOP_TABS, actionsFor, countByTab, filterOrgs, formatBytes, needsReason, reasonError, tabFromQuery, tabQuery, totals, type PlatformOrg, type PlatformTab, type ReviewAction, type TabState } from "./logic";

const card = "rounded-[18px] bg-adm-card shadow-[0_1px_3px_rgba(18,38,30,0.08)]";
const badge: Record<PlatformOrg["status"], string> = {
  pending: "bg-[#FFF1D6] text-[#8A5300]",
  rejected: "bg-[#FDECE8] text-adm-danger",
  suspended: "bg-[#FDECE8] text-adm-danger",
  active: "bg-adm-soft text-adm-green-dark",
};

function usePlatformOrgs() {
  const [orgs, setOrgs] = useState<PlatformOrg[] | null>(null);
  const [error, setError] = useState<{ key: string; message?: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    const { data, error: e } = await getSupabase().rpc("platform_org_list");
    if (e) {
      const missing = e.code === "PGRST202" || /platform_org_list/.test(e.message ?? "") && /not find|does not exist/i.test(e.message ?? "");
      setError(missing ? { key: "platform.needsMigration" } : { key: "platform.loadError", message: e.message });
    } else {
      setError(null);
      setOrgs((data ?? []) as PlatformOrg[]);
    }
    setLoading(false);
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  return { orgs, error, loading, reload: load };
}

/** `tabParam` = ?tab= (ringkasan | pending | active | suspended | penggunaan | …), see logic.tabFromQuery. */
export function PlatformView({ tabParam }: { tabParam: string | null }) {
  const a = useAdmin();
  const { t, locale } = useT();
  const desktop = useIsDesktop();
  const { orgs, error, loading, reload: reloadList } = usePlatformOrgs();
  // Owner-only extras per masjid (admins, stale, duplicates, note, tags), migration 0017.
  const owner = usePlatformData<OwnerOrg[]>("platform_orgs");
  const reloadOwner = owner.reload;
  const reload = useCallback(async () => {
    await Promise.all([reloadList(), reloadOwner()]);
  }, [reloadList, reloadOwner]);
  const ownerById = useMemo(() => new Map((owner.data ?? []).map((o) => [o.id, o])), [owner.data]);
  const baseById = useMemo(() => new Map((orgs ?? []).map((o) => [o.id, o])), [orgs]);
  const now = useMemo(() => owner.updatedAt ?? Date.now(), [owner.updatedAt]);
  const { toast, node: toasts } = useToasts();
  const [view, setView] = useState<MasjidView>("kad");
  useEffect(() => setView(loadView(typeof window === "undefined" ? undefined : window.localStorage)), []);
  const pickView = (v: MasjidView) => {
    setView(v);
    saveView(window.localStorage, v);
  };
  const [staleOnly, setStaleOnly] = useState(false);
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<OwnerOrg | null>(null);
  const drawerOrg = drawerId ? ownerById.get(drawerId) : undefined;
  const [state, setState] = useState<TabState>(() => tabFromQuery(tabParam));
  useEffect(() => setState(tabFromQuery(tabParam)), [tabParam]);
  const top = state.tab;
  const tab: PlatformTab = state.filter;
  const go = (s: TabState) => {
    setState(s);
    // Keep the tab in the URL so it can be bookmarked; the usage-digest email links ?tab=penggunaan.
    window.history.replaceState(null, "", `?tab=${tabQuery(s)}`);
  };
  const chips = useRef<HTMLDivElement>(null);
  useEffect(() => {
    chips.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [top]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [asking, setAsking] = useState<{ org: PlatformOrg; action: ReviewAction } | null>(null);

  const list = useMemo(
    () => filterOrgs(orgs ?? [], tab, query).filter((o) => !staleOnly || ownerById.get(o.id)?.stale),
    [orgs, tab, query, staleOnly, ownerById],
  );
  const table = useMemo(() => filterOwnerOrgs(owner.data ?? [], tab, staleOnly, query), [owner.data, tab, staleOnly, query]);
  const staleCount = useMemo(() => (owner.data ?? []).filter((o) => o.stale).length, [owner.data]);
  const sum = useMemo(() => totals(orgs ?? []), [orgs]);
  const counts = useMemo(() => countByTab(orgs ?? []), [orgs]);
  const date = (iso: string) => new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kuala_Lumpur" });

  const review = async (org: PlatformOrg, action: ReviewAction, reason?: string) => {
    setBusy(org.id);
    setNotice(null);
    const { error: e } = await getSupabase().rpc("review_org", { p_org: org.id, p_action: action, p_reason: reason?.trim() || null });
    setBusy(null);
    if (e) {
      setNotice({ ok: false, text: t("platform.actionError", { message: e.message }) });
      return false;
    }
    setNotice({ ok: true, text: t(`platform.done.${action}`, { name: org.short_name }) });
    if (action === "approve" || action === "reject") notify("reviewed", org.id);
    await reload();
    if (a.orgs.some((o) => o.orgId === org.id)) await a.refresh();
    return true;
  };
  const start = (org: PlatformOrg, action: ReviewAction) => (needsReason(action) ? setAsking({ org, action }) : review(org, action));
  const fromDrawer = (org: PlatformOrg, action: ReviewAction) => {
    if (needsReason(action)) setDrawerId(null); // the reason dialog replaces the drawer
    start(org, action);
  };
  const extras = (id: string) => {
    const x = ownerById.get(id);
    if (!x) return null;
    return (
      <div className="flex flex-col items-start gap-2">
        {x.stale && (
          <div className="flex flex-wrap items-center gap-2">
            <StalePill o={x} />
            <ContactButton o={x} compact />
          </div>
        )}
        <PendingContext o={x} now={now} onOpenOrg={setDrawerId} />
      </div>
    );
  };
  const nameButton = (o: PlatformOrg, cls: string) =>
    ownerById.has(o.id) ? (
      <button type="button" onClick={() => setDrawerId(o.id)} className={`${cls} text-left underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-adm-green`}>
        {o.full_name}
      </button>
    ) : (
      <span className={cls}>{o.full_name}</span>
    );

  const actionButtons = (o: PlatformOrg, compact = false) =>
    actionsFor(o.status).map((act) => {
      const primary = act === "approve" || act === "reactivate";
      return (
        <button
          key={act}
          type="button"
          disabled={busy === o.id}
          onClick={() => start(o, act)}
          className={`${compact ? "h-10 px-3.5 text-[13px]" : "h-[46px] text-[14px]"} rounded-xl font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-adm-green disabled:opacity-60 ${
            primary ? "bg-adm-green text-white hover:bg-adm-green-dark" : "border-[1.5px] border-adm-line bg-white text-adm-danger hover:bg-[#FDF3F0]"
          }`}
        >
          {t(`platform.action.${act}`)}
        </button>
      );
    });

  const stats = [
    { key: "active", value: String(sum.active), tone: "plain" },
    { key: "pending", value: String(sum.pending), tone: "warn" },
    { key: "screens", value: `${sum.screensOnline}/${sum.screensTotal}`, tone: "plain" },
    { key: "storage", value: formatBytes(sum.storageBytes, locale), tone: "plain" },
  ] as const;

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5 lg:hidden">
          <span className="text-[13px] font-bold text-adm-muted">{t("app.name")}</span>
          <h1 className="text-[24px] font-extrabold tracking-[-0.3px]">{t("platform.title")}</h1>
        </div>
        <span className="rounded-full bg-adm-ink px-2.5 py-1.5 text-[12px] font-extrabold text-adm-gold-soft lg:hidden">{t("platform.owner")}</span>
      </div>

      <div
        ref={chips}
        role="tablist"
        aria-label={t("platform.tabs")}
        className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] lg:mx-0 lg:gap-0 lg:self-start lg:overflow-visible lg:rounded-[14px] lg:bg-[#E3ECE7] lg:p-1"
      >
        {TOP_TABS.map((k) => {
          const on = top === k;
          const badge = k === "masjid" && orgs ? sum.pending : 0;
          return (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => go({ tab: k, filter: state.filter })}
              className={`flex h-11 flex-none items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-[14px] font-bold focus-visible:outline-2 focus-visible:outline-adm-green lg:rounded-[11px] ${
                on ? "bg-adm-ink text-white lg:bg-white lg:text-adm-ink lg:shadow-[0_1px_3px_rgba(18,38,30,0.12)]" : "bg-white text-adm-muted shadow-[0_1px_2px_rgba(18,38,30,0.08)] lg:bg-transparent lg:shadow-none"
              }`}
            >
              {t(`platform.top.${k}`)}
              {badge > 0 && (
                <span className="rounded-full bg-[#FFF1D6] px-1.5 text-[12px] font-extrabold text-[#8A5300] tabular-nums" aria-label={t("platform.top.badgePending", { n: badge })}>
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {top === "masjid" && (
        <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4 lg:gap-3">
          {stats.map((s) => (
            <div key={s.key} className={`flex flex-col-reverse gap-1 rounded-[14px] p-3 lg:p-4 ${s.tone === "warn" ? "bg-[#FFF4DF]" : "bg-white shadow-[0_1px_3px_rgba(18,38,30,0.08)]"}`}>
              <dt className={`text-[12px] ${s.tone === "warn" ? "text-[#6B4A12]" : "text-adm-muted"}`}>{t(`platform.stat.${s.key}`)}</dt>
              <dd className={`text-[22px] font-extrabold ${s.tone === "warn" ? "text-[#8A5300]" : ""}`}>{orgs ? s.value : "–"}</dd>
            </div>
          ))}
        </dl>
      )}

      {top === "masjid" && (
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div role="tablist" aria-label={t("platform.statusTabs")} className="-mx-4 flex gap-1 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:flex-none lg:rounded-[14px] lg:bg-[#E3ECE7] lg:p-1">
          {TABS.map((k) => {
            const on = tab === k;
            return (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => go({ tab: "masjid", filter: k })}
                className={`h-11 flex-none whitespace-nowrap rounded-[11px] px-3 text-[14px] font-bold focus-visible:outline-2 focus-visible:outline-adm-green ${on ? "bg-white text-adm-ink shadow-[0_1px_3px_rgba(18,38,30,0.12)]" : "bg-[#E3ECE7] text-adm-muted lg:bg-transparent"}`}
              >
                {t("platform.tabCount", { label: t(`platform.tab.${k}`), n: counts[k] })}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={staleOnly}
            onClick={() => setStaleOnly((v) => !v)}
            className={`h-11 whitespace-nowrap rounded-full px-4 text-[14px] font-bold focus-visible:outline-2 focus-visible:outline-adm-green ${staleOnly ? "bg-[#8A5300] text-white" : "bg-[#FFF1D6] text-[#8A5300]"}`}
          >
            {t("platform.masjid.staleChip", { n: staleCount })}
          </button>
          <div role="group" aria-label={t("platform.masjid.view")} className="flex rounded-[14px] bg-[#E3ECE7] p-1">
            {(["kad", "jadual"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => pickView(v)}
                className={`h-9 rounded-[11px] px-3 text-[13px] font-bold focus-visible:outline-2 focus-visible:outline-adm-green ${view === v ? "bg-white text-adm-ink shadow-[0_1px_3px_rgba(18,38,30,0.12)]" : "text-adm-muted"}`}
              >
                {t(`platform.masjid.views.${v}`)}
              </button>
            ))}
          </div>
        </div>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("platform.search")}
          aria-label={t("platform.search")}
          className="h-11 w-full rounded-xl border border-adm-line bg-white px-4 text-[15px] focus-visible:outline-2 focus-visible:outline-adm-green lg:max-w-[360px]"
        />
        <button type="button" onClick={reload} disabled={loading} className="hidden h-11 rounded-xl px-3 text-[14px] font-bold text-adm-green hover:bg-adm-soft disabled:opacity-60 lg:ml-auto lg:block">
          {t("platform.refresh")}
        </button>
      </div>
      )}

      {top === "ringkasan" ? (
        <RingkasanView onOpen={go} />
      ) : top === "skrin" ? (
        <SkrinView onOpenOrg={setDrawerId} toast={toast} />
      ) : top === "pertumbuhan" ? (
        <PertumbuhanView
          onOpenState={(st) => {
            setQuery(st);
            go({ tab: "masjid", filter: "all" });
          }}
        />
      ) : top === "sokongan" ? (
        <SokonganView orgById={(id) => ownerById.get(id)} onOpenOrg={setDrawerId} onOrgChanged={reload} toast={toast} />
      ) : top === "log" ? (
        <LogView orgs={owner.data ?? []} onOpenOrg={setDrawerId} />
      ) : top === "kawalan" ? (
        <KawalanView toast={toast} />
      ) : top === "usage" ? (
        <UsageView orgs={owner.data ?? undefined} />
      ) : top === "feedback" ? (
        <PlatformFeedback />
      ) : top === "takwim" ? (
        <TakwimView />
      ) : (
      <>
      {notice && (
        <p role={notice.ok ? "status" : "alert"} className={`rounded-xl px-3.5 py-3 text-[14px] ${notice.ok ? "bg-adm-soft text-adm-green-dark" : "bg-[#FDECE8] text-adm-danger"}`}>
          {notice.text}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl bg-[#FDECE8] px-3.5 py-3 text-[14px] text-adm-danger">
          {t(error.key, { message: error.message ?? "" })}
        </p>
      )}

      {owner.error && !owner.error.missing && (
        <p role="alert" className="rounded-xl bg-[#FDECE8] px-3.5 py-3 text-[14px] text-adm-danger">
          {t("platform.masjid.loadError", { message: owner.error.message })}
        </p>
      )}

      {view === "jadual" ? (
        !owner.data ? (
          <p className={`${card} p-5 text-[14px] text-adm-muted`}>{owner.error?.missing ? t("platform.ring.needsMigration") : t("app.loading")}</p>
        ) : table.length === 0 ? (
          <p className={`${card} p-5 text-[14px] text-adm-muted`}>{query.trim() ? t("platform.noMatch") : staleOnly ? t("platform.masjid.emptyStale") : t(`platform.empty.${tab}`)}</p>
        ) : (
          <JadualView list={table} now={now} onOpen={setDrawerId} />
        )
      ) : !orgs && !error ? (
        <p className={`${card} p-5 text-[14px] text-adm-muted`}>{t("app.loading")}</p>
      ) : orgs && list.length === 0 ? (
        <p className={`${card} p-5 text-[14px] text-adm-muted`}>{query.trim() ? t("platform.noMatch") : staleOnly ? t("platform.masjid.emptyStale") : t(`platform.empty.${tab}`)}</p>
      ) : desktop ? (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full min-w-[960px] border-collapse text-left text-[14px]">
            <thead>
              <tr className="border-b border-adm-hair text-[12px] font-bold text-adm-muted">
                {(["masjid", "area", "registrant", "date", "screens", "storage", "actions"] as const).map((c) => (
                  <th key={c} scope="col" className={`px-4 py-3 font-bold ${c === "actions" ? "text-right" : ""}`}>{t(`platform.col.${c}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.map((o) => (
                <tr key={o.id} className="border-b border-adm-hair align-top last:border-0">
                  <td className="px-4 py-3.5">
                    <div className="flex items-center gap-3">
                      <OrgAvatar org={{ shortName: o.short_name, logoPath: o.logo_path, accentColor: o.accent_color }} size={36} />
                      <div className="flex min-w-0 flex-col gap-0.5">
                        {nameButton(o, "font-bold")}
                        <span className="flex items-center gap-2 text-[12px] text-adm-muted">
                          {t(`register.${o.kind}`)}
                          {o.status !== tab && <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${badge[o.status]}`}>{t(`pending.badge.${o.status}`)}</span>}
                        </span>
                        {o.status_reason && o.status !== "active" && (
                          <span className="text-[12px] text-adm-muted">{t("pending.reason", { reason: o.status_reason })}</span>
                        )}
                        {extras(o.id)}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3.5">
                    {o.district}, {o.state}
                    <div className="text-[12px] font-bold text-adm-muted">{o.zone}</div>
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="break-all">{o.registrant_email ?? t("platform.unknown")}</div>
                    {o.contact_phone && (
                      <a href={`tel:${o.contact_phone.replace(/[^\d+]/g, "")}`} className="text-[12px] font-bold text-adm-green">
                        {o.contact_phone}
                      </a>
                    )}
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">{date(o.created_at)}</td>
                  <td className="px-4 py-3.5 whitespace-nowrap">{o.screens_online}/{o.screens_total}</td>
                  <td className="px-4 py-3.5 whitespace-nowrap">{formatBytes(o.storage_bytes, locale)}</td>
                  <td className="px-4 py-3.5">
                    <div className="flex justify-end gap-2">{actionButtons(o, true)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {list.map((o) => (
            <li key={o.id} className={`${card} flex flex-col gap-3 p-4`}>
              <div className="flex items-center gap-3">
                <OrgAvatar org={{ shortName: o.short_name, logoPath: o.logo_path, accentColor: o.accent_color }} size={48} />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  {nameButton(o, "text-[16px] font-extrabold break-words")}
                  <span className="text-[13px] text-adm-muted">
                    {o.district}, {o.state} · {o.zone}
                  </span>
                </div>
                {o.status !== tab && <span className={`flex-none rounded-full px-2.5 py-1 text-[12px] font-extrabold ${badge[o.status]}`}>{t(`pending.badge.${o.status}`)}</span>}
              </div>
              {extras(o.id)}
              <dl className="grid grid-cols-[100px_minmax(0,1fr)] gap-y-1.5 text-[13px]">
                <dt className="text-adm-muted">{t("platform.registeredBy")}</dt>
                <dd className="font-semibold break-all">{o.registrant_email ?? t("platform.unknown")}</dd>
                <dt className="text-adm-muted">{t("platform.phone")}</dt>
                <dd className="font-semibold">
                  {o.contact_phone ? (
                    <a href={`tel:${o.contact_phone.replace(/[^\d+]/g, "")}`} className="text-adm-green">
                      {o.contact_phone}
                    </a>
                  ) : (
                    t("platform.unknown")
                  )}
                </dd>
                <dt className="text-adm-muted">{t("platform.date")}</dt>
                <dd className="font-semibold">{date(o.created_at)}</dd>
                {o.address && (
                  <>
                    <dt className="text-adm-muted">{t("platform.address")}</dt>
                    <dd className="font-semibold break-words">{o.address}</dd>
                  </>
                )}
                {o.status !== "pending" && (
                  <>
                    <dt className="text-adm-muted">{t("platform.screens")}</dt>
                    <dd className="font-semibold">{t("platform.screensValue", { online: o.screens_online, total: o.screens_total })}</dd>
                    <dt className="text-adm-muted">{t("platform.storage")}</dt>
                    <dd className="font-semibold">{formatBytes(o.storage_bytes, locale)}</dd>
                  </>
                )}
                {o.status_reason && o.status !== "active" && (
                  <>
                    <dt className="text-adm-muted">{t("platform.reason")}</dt>
                    <dd className="font-semibold break-words">{o.status_reason}</dd>
                  </>
                )}
              </dl>
              <div className={`grid gap-2 ${actionsFor(o.status).length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>{actionButtons(o)}</div>
            </li>
          ))}
        </ul>
      )}

      <p className="text-[12px] leading-[1.5] text-adm-muted">{t("platform.tip")}</p>
      </>
      )}

      {drawerOrg && (
        <MasjidDrawer
          key={drawerOrg.id}
          org={drawerOrg}
          base={baseById.get(drawerOrg.id)}
          now={now}
          onClose={() => setDrawerId(null)}
          onChanged={reload}
          onAction={fromDrawer}
          onOpenOrg={setDrawerId}
          onDelete={(o) => {
            setDrawerId(null);
            setDeleting(o);
          }}
          toast={toast}
        />
      )}
      {deleting && (
        <DeleteOrgDialog
          key={deleting.id}
          org={deleting}
          onClose={() => setDeleting(null)}
          onDone={async () => {
            setDeleting(null);
            await reload();
          }}
          toast={toast}
        />
      )}
      {toasts}
      {asking && <ReasonDialog key={`${asking.org.id}-${asking.action}`} org={asking.org} action={asking.action} onClose={() => setAsking(null)} onSubmit={(r) => review(asking.org, asking.action, r)} />}
    </div>
  );
}

function ReasonDialog({ org, action, onClose, onSubmit }: { org: PlatformOrg; action: ReviewAction; onClose: () => void; onSubmit: (reason: string) => Promise<boolean> }) {
  const { t } = useT();
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const send = async () => {
    const e = reasonError(action, reason);
    setErr(e);
    if (e) return;
    setSending(true);
    const ok = await onSubmit(reason);
    setSending(false);
    if (ok) onClose();
  };
  return (
    <Dialog open onClose={onClose} title={t(`platform.reasonTitle.${action}`, { name: org.short_name })}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
        className="flex flex-col gap-3"
      >
        <label htmlFor="platform-reason" className="text-[13px] font-bold text-[#3A4E45]">{t("platform.reasonLabel")}</label>
        <textarea
          id="platform-reason"
          autoFocus
          rows={4}
          maxLength={REASON_MAX}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            if (err) setErr(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send();
          }}
          placeholder={t("platform.reasonPlaceholder")}
          aria-invalid={Boolean(err)}
          aria-describedby="platform-reason-help"
          className={`w-full resize-none rounded-[14px] border bg-white px-4 py-3 text-[16px] focus-visible:outline-2 focus-visible:outline-adm-green ${err ? "border-adm-danger" : "border-adm-line"}`}
        />
        <p id="platform-reason-help" className={`text-[12px] ${err ? "font-semibold text-adm-danger" : "text-adm-muted"}`}>{err ? t(err) : t("platform.reasonHint")}</p>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} className="h-[46px] rounded-xl border-[1.5px] border-adm-line bg-white text-[14px] font-bold focus-visible:outline-2 focus-visible:outline-adm-green">
            {t("platform.cancel")}
          </button>
          <button type="submit" disabled={sending} className="h-[46px] rounded-xl bg-adm-danger text-[14px] font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-adm-green disabled:opacity-60">
            {t(`platform.action.${action}`)}
          </button>
        </div>
      </form>
    </Dialog>
  );
}