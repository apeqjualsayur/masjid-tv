"use client";
// Penggunaan additions (_specs/95 §6.2): Kos per masjid (from the usage model, no new SQL) and
// Sumbangan (platform_contributions / _save / _delete). Owner only; never shown to masjids.
import { useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { useT } from "../i18n";
import type { ToastKind } from "../shell/Toast";
import { usePlatformData } from "../platform/usePlatformData";
import { METHODS, NOTE_MAX, FROM_MAX, contributionErrors, contributionPayload, contributor, costPerMasjid, emptyContribution, monthsCovered, toContributionForm, type ContributionForm, type Contributions } from "./contributions";
import type { UsageModel } from "./model";
import { card, fieldLabel, h2, hint, input, primaryBtn } from "./ui";

const secondaryBtn =
  "h-[46px] rounded-xl border-[1.5px] border-adm-line bg-white px-4 text-[14px] font-bold text-adm-ink hover:bg-adm-ground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-adm-green disabled:opacity-50";

const todayMyt = () => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);

function useRm() {
  const { locale } = useT();
  return (v: number | null, digits = 2) => (v === null ? "–" : `RM ${v.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`);
}

export function CostCard({ u, tvsOnline }: { u: UsageModel; tvsOnline: number }) {
  const { t } = useT();
  const rm = useRm();
  const c = costPerMasjid(u, tvsOnline);
  return (
    <section aria-labelledby="usage-cost" className={card}>
      <h2 id="usage-cost" className={h2}>{t("usage.cost.title")}</h2>
      <p className={hint}>{t("usage.cost.hint", { rm: rm(c.rmMonth) })}</p>
      <dl className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-0.5 rounded-[14px] bg-adm-ground p-3">
          <dt className="text-[12px] text-adm-muted">{t("usage.cost.perMasjid", { n: u.orgsActive })}</dt>
          <dd className="text-[20px] font-extrabold tabular-nums">{rm(c.perMasjid)}</dd>
        </div>
        <div className="flex flex-col gap-0.5 rounded-[14px] bg-adm-ground p-3">
          <dt className="text-[12px] text-adm-muted">{t("usage.cost.perTv", { n: tvsOnline })}</dt>
          <dd className="text-[20px] font-extrabold tabular-nums">{rm(c.perTv)}</dd>
        </div>
      </dl>
      {c.next && (
        <p className="text-[13px] leading-[1.5]">
          {t("usage.cost.next", { n: c.next.n, rm: rm(c.next.rm), masjid: rm(c.next.perMasjid), tv: rm(c.next.perTv) })}
        </p>
      )}
    </section>
  );
}

export function ContributionsCard({ rmPerMonth, orgs, toast }: { rmPerMonth: number; orgs: { id: string; short_name: string }[]; toast: (k: ToastKind, s: string) => void }) {
  const { t, locale } = useT();
  const rm = useRm();
  const q = usePlatformData<Contributions>("platform_contributions");
  const [form, setForm] = useState<ContributionForm | null>(null);
  const [confirmDel, setConfirmDel] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const num = (v: number | string | undefined) => Number(v ?? 0);
  const total12 = num(q.data?.total_12m);
  const months = monthsCovered(total12, rmPerMonth);
  const date = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });

  const remove = async (id: number) => {
    setBusy(true);
    const { error } = await getSupabase().rpc("platform_contribution_delete", { p_id: id });
    setBusy(false);
    setConfirmDel(null);
    if (error) return toast("error", t("usage.contrib.error", { message: error.message }));
    toast("ok", t("usage.contrib.deleted"));
    await q.reload();
  };

  return (
    <section aria-labelledby="usage-contrib" className={card}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="usage-contrib" className={h2}>{t("usage.contrib.title")}</h2>
        {!form && (
          <button type="button" onClick={() => setForm(emptyContribution(todayMyt()))} className={secondaryBtn}>
            {t("usage.contrib.add")}
          </button>
        )}
      </div>
      <p className={hint}>{t("usage.contrib.hint")}</p>
      {q.error && (
        <p role="alert" className="text-[13px] font-semibold text-adm-danger">
          {q.error.missing ? t("platform.ring.needsMigration") : t("usage.contrib.loadError", { message: q.error.message })}
        </p>
      )}
      {q.data && (
        <dl className="grid grid-cols-2 gap-2 lg:grid-cols-3">
          <div className="flex flex-col gap-0.5 rounded-[14px] bg-adm-ground p-3">
            <dt className="text-[12px] text-adm-muted">{t("usage.contrib.year")}</dt>
            <dd className="text-[18px] font-extrabold tabular-nums">{rm(num(q.data.total_year))}</dd>
          </div>
          <div className="flex flex-col gap-0.5 rounded-[14px] bg-adm-ground p-3">
            <dt className="text-[12px] text-adm-muted">{t("usage.contrib.last12")}</dt>
            <dd className="text-[18px] font-extrabold tabular-nums">{rm(total12)}</dd>
          </div>
          <div className="col-span-2 flex flex-col gap-0.5 rounded-[14px] bg-adm-soft p-3 lg:col-span-1">
            <dt className="text-[12px] text-adm-green-dark">{t("usage.contrib.covers")}</dt>
            <dd className="text-[18px] font-extrabold text-adm-green-dark tabular-nums">{months === null ? t("usage.contrib.noCost") : t("usage.contrib.months", { n: months })}</dd>
          </div>
        </dl>
      )}

      {form && (
        <ContributionEditor
          key={form.id ?? "new"}
          initial={form}
          orgs={orgs}
          onCancel={() => setForm(null)}
          onSaved={async () => {
            setForm(null);
            await q.reload();
          }}
          toast={toast}
        />
      )}

      {q.data && q.data.items.length === 0 && !form && <p className={hint}>{t("usage.contrib.none")}</p>}
      {q.data && q.data.items.length > 0 && (
        <ul className="flex flex-col divide-y divide-adm-hair">
          {q.data.items.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-[14px]">
              <span className="w-[96px] flex-none text-[13px] text-adm-muted">{date(c.received_on)}</span>
              <span className="font-extrabold tabular-nums">{rm(num(c.amount_rm))}</span>
              <span className="min-w-0 flex-1 truncate">
                {contributor(c) ?? t("usage.contrib.anon")}
                {c.method && <span className="text-adm-muted"> · {t(`usage.contrib.method.${c.method}`)}</span>}
                {c.note && <span className="text-adm-muted"> · {c.note}</span>}
              </span>
              {confirmDel === c.id ? (
                <span className="flex gap-2">
                  <button type="button" onClick={() => setConfirmDel(null)} className="h-10 rounded-lg px-3 text-[13px] font-bold text-adm-muted">{t("platform.cancel")}</button>
                  <button type="button" disabled={busy} onClick={() => remove(c.id)} className="h-10 rounded-lg bg-adm-danger px-3 text-[13px] font-bold text-white disabled:opacity-60">{t("usage.contrib.deleteConfirm")}</button>
                </span>
              ) : (
                <span className="flex gap-1">
                  <button type="button" onClick={() => setForm(toContributionForm(c))} className="h-10 rounded-lg px-3 text-[13px] font-bold text-adm-green hover:bg-adm-soft">{t("usage.contrib.edit")}</button>
                  <button type="button" onClick={() => setConfirmDel(c.id)} className="h-10 rounded-lg px-3 text-[13px] font-bold text-adm-danger hover:bg-[#FDF3F0]">{t("usage.contrib.delete")}</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ContributionEditor({ initial, orgs, onCancel, onSaved, toast }: { initial: ContributionForm; orgs: { id: string; short_name: string }[]; onCancel: () => void; onSaved: () => Promise<void>; toast: (k: ToastKind, s: string) => void }) {
  const { t } = useT();
  const [f, setF] = useState(initial);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const today = todayMyt();
  const errs = contributionErrors(f, today);
  const set = <K extends keyof ContributionForm>(k: K, v: ContributionForm[K]) => setF((x) => ({ ...x, [k]: v }));
  const err = (k: keyof ContributionForm) => (shown && errs[k] ? t(errs[k]!) : null);
  const sorted = [...orgs].sort((a, b) => a.short_name.localeCompare(b.short_name));

  const save = async () => {
    setShown(true);
    if (busy || Object.keys(errs).length) return;
    setBusy(true);
    const { error } = await getSupabase().rpc("platform_contribution_save", { p: contributionPayload(f) });
    setBusy(false);
    if (error) return toast("error", t("usage.contrib.error", { message: error.message }));
    toast("ok", t("usage.contrib.saved"));
    await onSaved();
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="flex flex-col gap-3 rounded-xl bg-adm-ground p-3"
    >
      <div className="grid grid-cols-2 gap-3">
        <label className={fieldLabel}>
          {t("usage.contrib.date")}
          <input type="date" max={today} value={f.received_on} aria-invalid={Boolean(err("received_on"))} onChange={(e) => set("received_on", e.target.value)} className={input} />
        </label>
        <label className={fieldLabel}>
          {t("usage.contrib.amount")}
          <input inputMode="decimal" value={f.amount} aria-invalid={Boolean(err("amount"))} onChange={(e) => set("amount", e.target.value)} className={input} />
        </label>
      </div>
      {(err("received_on") || err("amount")) && <p role="alert" className="text-[13px] font-semibold text-adm-danger">{err("received_on") ?? err("amount")}</p>}
      <label className={fieldLabel}>
        {t("usage.contrib.fromOrg")}
        <select value={f.org_id} onChange={(e) => set("org_id", e.target.value)} className={input}>
          <option value="">{t("usage.contrib.noOrg")}</option>
          {sorted.map((o) => (
            <option key={o.id} value={o.id}>
              {o.short_name}
            </option>
          ))}
        </select>
      </label>
      <label className={fieldLabel}>
        {t("usage.contrib.fromName")}
        <input value={f.from_name} maxLength={FROM_MAX} aria-invalid={Boolean(err("from_name"))} onChange={(e) => set("from_name", e.target.value)} className={input} />
      </label>
      <label className={fieldLabel}>
        {t("usage.contrib.methodLabel")}
        <select value={f.method} onChange={(e) => set("method", e.target.value as ContributionForm["method"])} className={input}>
          <option value="">{t("usage.contrib.methodNone")}</option>
          {METHODS.map((m) => (
            <option key={m} value={m}>
              {t(`usage.contrib.method.${m}`)}
            </option>
          ))}
        </select>
      </label>
      <label className={fieldLabel}>
        {t("usage.contrib.note")}
        <input value={f.note} maxLength={NOTE_MAX} aria-invalid={Boolean(err("note"))} onChange={(e) => set("note", e.target.value)} className={input} />
      </label>
      {(err("from_name") || err("note")) && <p role="alert" className="text-[13px] font-semibold text-adm-danger">{err("from_name") ?? err("note")}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className={secondaryBtn}>{t("platform.cancel")}</button>
        <button type="submit" disabled={busy} className={primaryBtn}>{t("usage.contrib.save")}</button>
      </div>
    </form>
  );
}
