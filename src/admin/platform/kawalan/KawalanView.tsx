"use client";
// Kawalan (_specs/95 §6.5): Makluman (broadcasts), Ciri (feature flags), Segar semula (refresh-all)
// and Tetapan operasi (ops_settings).
import { useMemo, useState } from "react";
import { previewHash } from "@/data/broadcasts";
import { getSupabase } from "@/lib/supabase";
import { useT } from "../../i18n";
import { Dialog } from "../../shell/Dialog";
import type { ToastKind } from "../../shell/Toast";
import { card, fieldLabel, h2, hint, input, pill, primaryBtn } from "../../usage/ui";
import type { OwnerOrg } from "../masjid/model";
import { usePlatformData } from "../usePlatformData";
import {
  BODY_MAX, CONFIRM_WORD, FLAG_DESC_MAX, STATES, TITLE_MAX, changedSettings, confirmed, draftErrors, draftFromRow, draftPayload, flagErrors, newDraft,
  hasAutoApprove, hasVideo, settingsErrors, sortBroadcasts, toForm, type BroadcastDraft, type BroadcastRow, type FlagRow, type OpsSettings, type SettingsForm,
} from "./model";

type Toast = (k: ToastKind, s: string) => void;
const secondaryBtn =
  "h-[46px] rounded-xl border-[1.5px] border-adm-line bg-white px-4 text-[14px] font-bold text-adm-ink hover:bg-adm-ground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-adm-green disabled:opacity-50";
const smallBtn = "h-9 rounded-lg border-[1.5px] border-adm-line bg-white px-2.5 text-[12px] font-bold hover:bg-adm-ground focus-visible:outline-2 focus-visible:outline-adm-green disabled:opacity-50";
const errText = "text-[12px] font-semibold text-adm-danger";
const stateTone = { active: pill.ok, scheduled: pill.info, ended: pill.grey, cancelled: pill.grey } as const;

export function KawalanView({ toast }: { toast: Toast }) {
  const orgs = usePlatformData<OwnerOrg[]>("platform_orgs", { p_status: "active" });
  const active = useMemo(() => [...(orgs.data ?? [])].sort((a, b) => a.short_name.localeCompare(b.short_name, "ms")), [orgs.data]);
  return (
    <div className="grid gap-4 lg:grid-cols-2 lg:items-start lg:gap-5">
      <BroadcastsSection orgs={active} toast={toast} />
      <FlagsSection orgs={active} toast={toast} />
      <RefreshSection toast={toast} />
      <OpsSettingsSection toast={toast} />
    </div>
  );
}

// ---------------------------------------------------------------------------- shared

function OrgPicker({ orgs, selected, onChange }: { orgs: OwnerOrg[]; selected: string[]; onChange: (ids: string[]) => void }) {
  const { t } = useT();
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = orgs.filter((o) => words.every((w) => `${o.full_name} ${o.short_name} ${o.zone} ${o.state}`.toLowerCase().includes(w)));
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  return (
    <div className="flex flex-col gap-2">
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("platform.kawalan.orgSearch")} aria-label={t("platform.kawalan.orgSearch")} className={input} />
      <p className={hint}>{t("platform.kawalan.orgSelected", { n: selected.length })}</p>
      <ul className="flex max-h-56 flex-col overflow-y-auto rounded-xl border border-adm-line bg-white">
        {shown.map((o) => (
          <li key={o.id}>
            <label className="flex min-h-11 items-center gap-2.5 px-3 text-[14px] hover:bg-adm-ground">
              <input type="checkbox" checked={selected.includes(o.id)} onChange={() => toggle(o.id)} className="h-5 w-5 accent-adm-green" />
              <span className="min-w-0 flex-1 truncate">{o.full_name}</span>
              <span className="text-[12px] text-adm-muted">{o.zone}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StatePicker({ selected, onChange }: { selected: string[]; onChange: (s: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {STATES.map((s) => {
        const on = selected.includes(s);
        return (
          <button
            key={s}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? selected.filter((x) => x !== s) : [...selected, s])}
            className={`min-h-9 rounded-full px-3 text-[13px] font-bold focus-visible:outline-2 focus-visible:outline-adm-green ${on ? "bg-adm-ink text-white" : "bg-adm-ground text-adm-muted"}`}
          >
            {s}
          </button>
        );
      })}
    </div>
  );
}

function LoadState({ error, loading }: { error: { message: string; missing: boolean } | null; loading: boolean }) {
  const { t } = useT();
  if (error) return <p role="alert" className="text-[13px] text-adm-danger">{error.missing ? t("platform.ring.needsMigration") : t("platform.kawalan.loadError", { message: error.message })}</p>;
  return loading ? <p className={hint}>{t("app.loading")}</p> : null;
}

// ---------------------------------------------------------------------------- Makluman

function BroadcastsSection({ orgs, toast }: { orgs: OwnerOrg[]; toast: Toast }) {
  const { t, locale } = useT();
  const res = usePlatformData<BroadcastRow[]>("platform_broadcasts");
  const [editing, setEditing] = useState<BroadcastDraft | null>(null);
  const [cancelling, setCancelling] = useState<BroadcastRow | null>(null);
  const list = useMemo(() => sortBroadcasts(res.data ?? []), [res.data]);
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kuala_Lumpur" });
  const orgName = (id: string) => orgs.find((o) => o.id === id)?.short_name ?? "?";
  const target = (b: BroadcastRow) =>
    b.org_ids?.length ? t("platform.kawalan.targetOrgs", { names: b.org_ids.slice(0, 3).map(orgName).join(", "), n: b.org_ids.length }) : b.states?.length ? b.states.join(", ") : t("platform.kawalan.targetAll");

  const cancel = async (b: BroadcastRow) => {
    const { error } = await getSupabase().rpc("platform_broadcast_cancel", { p_id: b.id });
    setCancelling(null);
    if (error) return toast("error", t("platform.kawalan.actionError", { message: error.message }));
    toast("ok", t("platform.kawalan.cancelled"));
    await res.reload();
  };

  return (
    <section className={card} aria-labelledby="kw-broadcasts">
      <div className="flex items-center justify-between gap-3">
        <h2 id="kw-broadcasts" className={h2}>{t("platform.kawalan.broadcasts")}</h2>
        <button type="button" onClick={() => setEditing(newDraft(Date.now()))} className={`${primaryBtn} h-10 px-4`}>{t("platform.kawalan.newBroadcast")}</button>
      </div>
      <p className={hint}>{t("platform.kawalan.broadcastsHint")}</p>
      <LoadState error={res.error} loading={!res.data && res.loading} />
      {res.data && list.length === 0 && <p className={hint}>{t("platform.kawalan.noBroadcasts")}</p>}
      <ul className="flex flex-col gap-2.5">
        {list.map((b) => (
          <li key={b.id} className={`flex flex-col gap-1.5 rounded-xl border border-adm-hair p-3 ${b.state === "ended" || b.state === "cancelled" ? "opacity-70" : ""}`}>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${stateTone[b.state]}`}>{t(`platform.kawalan.state.${b.state}`)}</span>
              {b.level === "penting" && <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${pill.warn}`}>{t("platform.kawalan.level.penting")}</span>}
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${pill.grey}`}>{t(`platform.kawalan.audience.${b.audience}`)}</span>
            </div>
            <span className="text-[14px] font-extrabold break-words">{b.title}</span>
            <span className="text-[13px] text-adm-muted break-words">{b.body}</span>
            <span className="text-[12px] text-adm-muted">
              {when(b.starts_at)} – {when(b.ends_at)} · {target(b)}
            </span>
            {(b.state === "active" || b.state === "scheduled") && (
              <div className="flex flex-wrap gap-1.5">
                <button type="button" onClick={() => setEditing(draftFromRow(b))} className={smallBtn}>{t("platform.kawalan.edit")}</button>
                <button type="button" onClick={() => setCancelling(b)} className={`${smallBtn} text-adm-danger`}>{t("platform.kawalan.cancel")}</button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {editing && (
        <BroadcastForm
          key={editing.id ?? "new"}
          initial={editing}
          orgs={orgs}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            toast("ok", t("platform.kawalan.saved"));
            await res.reload();
          }}
          toast={toast}
        />
      )}
      {cancelling && (
        <Dialog open onClose={() => setCancelling(null)} title={t("platform.kawalan.cancelTitle")}>
          <p className="mb-4 text-[14px] leading-[1.5]">{t("platform.kawalan.cancelBody", { title: cancelling.title })}</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setCancelling(null)} className={secondaryBtn}>{t("platform.cancel")}</button>
            <button type="button" onClick={() => cancel(cancelling)} className={`${primaryBtn} bg-adm-danger hover:bg-adm-danger`}>{t("platform.kawalan.cancel")}</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}

function BroadcastForm({ initial, orgs, onClose, onSaved, toast }: { initial: BroadcastDraft; orgs: OwnerOrg[]; onClose: () => void; onSaved: () => Promise<void>; toast: Toast }) {
  const { t } = useT();
  const [d, setD] = useState(initial);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const errs = draftErrors(d, Date.now());
  const err = (k: keyof typeof errs) => (tried && errs[k] ? t(`platform.kawalan.err.${errs[k]}`, { max: k === "title" ? TITLE_MAX : BODY_MAX }) : null);
  const set = <K extends keyof BroadcastDraft>(k: K, v: BroadcastDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const save = async () => {
    setTried(true);
    if (Object.keys(errs).length) return;
    setSaving(true);
    const { error } = await getSupabase().rpc("platform_broadcast_save", { p: draftPayload(d) });
    setSaving(false);
    if (error) return toast("error", t("platform.kawalan.actionError", { message: error.message }));
    await onSaved();
  };
  const preview = () => window.open(`/tv/?local=1${previewHash({ title: d.title.trim() || t("platform.kawalan.previewTitle"), body: d.body.trim() || t("platform.kawalan.previewBody"), level: d.level })}`, "_blank", "noopener");

  return (
    <Dialog open side onClose={onClose} title={t(d.id ? "platform.kawalan.editBroadcast" : "platform.kawalan.newBroadcast")}>
      <form
        className="flex flex-col gap-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-[13px] font-bold text-[#3A4E45]">{t("platform.kawalan.audienceLabel")}</legend>
          <div className="grid grid-cols-3 gap-1.5">
            {(["admin", "tv", "both"] as const).map((a) => (
              <button key={a} type="button" aria-pressed={d.audience === a} onClick={() => set("audience", a)} className={`min-h-11 rounded-xl px-2 text-[13px] font-bold ${d.audience === a ? "bg-adm-ink text-white" : "bg-adm-ground text-adm-muted"}`}>
                {t(`platform.kawalan.audience.${a}`)}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-[13px] font-bold text-[#3A4E45]">{t("platform.kawalan.levelLabel")}</legend>
          <div className="grid grid-cols-2 gap-1.5">
            {(["info", "penting"] as const).map((l) => (
              <button key={l} type="button" aria-pressed={d.level === l} onClick={() => set("level", l)} className={`min-h-11 rounded-xl px-2 text-[13px] font-bold ${d.level === l ? (l === "penting" ? "bg-[#8A5300] text-white" : "bg-adm-ink text-white") : "bg-adm-ground text-adm-muted"}`}>
                {t(`platform.kawalan.level.${l}`)}
              </button>
            ))}
          </div>
          <p className={hint}>{t("platform.kawalan.levelHint")}</p>
        </fieldset>
        <label className={fieldLabel}>
          {t("platform.kawalan.titleLabel", { n: d.title.trim().length, max: TITLE_MAX })}
          <input value={d.title} maxLength={TITLE_MAX + 20} onChange={(e) => set("title", e.target.value)} aria-invalid={Boolean(err("title"))} className={input} />
          {err("title") && <span className={errText}>{err("title")}</span>}
        </label>
        <label className={fieldLabel}>
          {t("platform.kawalan.bodyLabel", { n: d.body.trim().length, max: BODY_MAX })}
          <textarea rows={4} value={d.body} maxLength={BODY_MAX + 40} onChange={(e) => set("body", e.target.value)} aria-invalid={Boolean(err("body"))} className={`${input} h-auto resize-y py-2.5`} />
          {err("body") && <span className={errText}>{err("body")}</span>}
        </label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className={fieldLabel}>
            {t("platform.kawalan.starts")}
            <input type="datetime-local" value={d.starts} onChange={(e) => set("starts", e.target.value)} aria-invalid={Boolean(err("starts"))} className={input} />
            {err("starts") && <span className={errText}>{err("starts")}</span>}
          </label>
          <label className={fieldLabel}>
            {t("platform.kawalan.ends")}
            <input type="datetime-local" value={d.ends} onChange={(e) => set("ends", e.target.value)} aria-invalid={Boolean(err("ends"))} className={input} />
            {err("ends") && <span className={errText}>{err("ends")}</span>}
          </label>
        </div>
        <p className={hint}>{t("platform.kawalan.timeHint")}</p>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-[13px] font-bold text-[#3A4E45]">{t("platform.kawalan.targetLabel")}</legend>
          <div className="grid grid-cols-3 gap-1.5">
            {(["all", "states", "orgs"] as const).map((k) => (
              <button key={k} type="button" aria-pressed={d.target === k} onClick={() => set("target", k)} className={`min-h-11 rounded-xl px-2 text-[13px] font-bold ${d.target === k ? "bg-adm-ink text-white" : "bg-adm-ground text-adm-muted"}`}>
                {t(`platform.kawalan.target.${k}`)}
              </button>
            ))}
          </div>
          {d.target === "states" && <StatePicker selected={d.states} onChange={(v) => set("states", v)} />}
          {d.target === "orgs" && <OrgPicker orgs={orgs} selected={d.orgIds} onChange={(v) => set("orgIds", v)} />}
          {err("target") && <span className={errText}>{err("target")}</span>}
        </fieldset>
        <div className="flex flex-wrap gap-2">
          {d.audience !== "admin" && (
            <button type="button" onClick={preview} className={secondaryBtn}>{t("platform.kawalan.preview")}</button>
          )}
          <button type="submit" disabled={saving} className={`${primaryBtn} ml-auto`}>{t("platform.kawalan.save")}</button>
        </div>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------- Ciri

function FlagsSection({ orgs, toast }: { orgs: OwnerOrg[]; toast: Toast }) {
  const { t } = useT();
  const res = usePlatformData<FlagRow[]>("platform_flags");
  const [editing, setEditing] = useState<{ row: FlagRow | null } | null>(null);
  return (
    <section className={card} aria-labelledby="kw-flags">
      <div className="flex items-center justify-between gap-3">
        <h2 id="kw-flags" className={h2}>{t("platform.kawalan.flags")}</h2>
        <button type="button" onClick={() => setEditing({ row: null })} className={`${primaryBtn} h-10 px-4`}>{t("platform.kawalan.newFlag")}</button>
      </div>
      <p className={hint}>{t("platform.kawalan.flagsHint")}</p>
      <LoadState error={res.error} loading={!res.data && res.loading} />
      {res.data && res.data.length === 0 && <p className={hint}>{t("platform.kawalan.noFlags")}</p>}
      <ul className="flex flex-col gap-2">
        {(res.data ?? []).map((f) => (
          <li key={f.key} className="flex items-start justify-between gap-3 rounded-xl border border-adm-hair p-3">
            <span className="flex min-w-0 flex-col gap-1">
              <code className="text-[13px] font-extrabold">{f.key}</code>
              {f.description && <span className="text-[13px] text-adm-muted break-words">{f.description}</span>}
              <span className={`self-start rounded-full px-2 py-0.5 text-[11px] font-extrabold ${f.enabled_all ? pill.ok : f.org_ids.length ? pill.info : pill.grey}`}>
                {f.enabled_all ? t("platform.kawalan.flagAll") : f.org_ids.length ? t("platform.kawalan.flagOrgs", { n: f.org_ids.length }) : t("platform.kawalan.flagOff")}
              </span>
            </span>
            <button type="button" onClick={() => setEditing({ row: f })} className={smallBtn}>{t("platform.kawalan.edit")}</button>
          </li>
        ))}
      </ul>
      {editing && (
        <FlagForm
          row={editing.row}
          orgs={orgs}
          onClose={() => setEditing(null)}
          toast={toast}
          onSaved={async (msg) => {
            setEditing(null);
            toast("ok", msg);
            await res.reload();
          }}
        />
      )}
    </section>
  );
}

function FlagForm({ row, orgs, onClose, onSaved, toast }: { row: FlagRow | null; orgs: OwnerOrg[]; onClose: () => void; onSaved: (msg: string) => Promise<void>; toast: Toast }) {
  const { t } = useT();
  const [key, setKey] = useState(row?.key ?? "");
  const [desc, setDesc] = useState(row?.description ?? "");
  const [all, setAll] = useState(row?.enabled_all ?? false);
  const [ids, setIds] = useState<string[]>(row?.org_ids ?? []);
  const [tried, setTried] = useState(false);
  const [sureDelete, setSureDelete] = useState(false);
  const errs = flagErrors(key, desc);
  const save = async () => {
    setTried(true);
    if (errs.key || errs.description) return;
    const { error } = await getSupabase().rpc("platform_flag_save", { p_key: key, p_description: desc.trim() || null, p_enabled_all: all, p_org_ids: ids });
    if (error) return toast("error", t("platform.kawalan.actionError", { message: error.message }));
    await onSaved(t("platform.kawalan.flagSaved", { key }));
  };
  const remove = async () => {
    if (!sureDelete) return setSureDelete(true);
    const { error } = await getSupabase().rpc("platform_flag_delete", { p_key: key });
    if (error) return toast("error", t("platform.kawalan.actionError", { message: error.message }));
    await onSaved(t("platform.kawalan.flagDeleted", { key }));
  };
  return (
    <Dialog open side onClose={onClose} title={row ? row.key : t("platform.kawalan.newFlag")}>
      <form
        className="flex flex-col gap-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {!row && (
          <label className={fieldLabel}>
            {t("platform.kawalan.flagKey")}
            <input value={key} onChange={(e) => setKey(e.target.value.toLowerCase())} autoCapitalize="off" spellCheck={false} aria-invalid={tried && Boolean(errs.key)} className={`${input} font-mono`} />
            {tried && errs.key && <span className={errText}>{t(`platform.kawalan.err.${errs.key}`)}</span>}
          </label>
        )}
        <label className={fieldLabel}>
          {t("platform.kawalan.flagDesc")}
          <input value={desc} maxLength={FLAG_DESC_MAX} onChange={(e) => setDesc(e.target.value)} className={input} />
        </label>
        <label className="flex min-h-11 items-center gap-2.5 text-[14px] font-bold">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} className="h-5 w-5 accent-adm-green" />
          {t("platform.kawalan.flagAllLabel")}
        </label>
        {!all && <OrgPicker orgs={orgs} selected={ids} onChange={setIds} />}
        <p className={hint}>{t("platform.kawalan.flagUse", { key: key || "kunci" })}</p>
        <div className="flex flex-wrap gap-2">
          {row && (
            <button type="button" onClick={remove} className={`${secondaryBtn} text-adm-danger`}>
              {t(sureDelete ? "platform.kawalan.flagDeleteSure" : "platform.kawalan.flagDelete")}
            </button>
          )}
          <button type="submit" className={`${primaryBtn} ml-auto`}>{t("platform.kawalan.save")}</button>
        </div>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------- Segar semula

function RefreshSection({ toast }: { toast: Toast }) {
  const { t } = useT();
  const [asking, setAsking] = useState<"bump" | "reload" | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!asking || !confirmed(typed)) return;
    setBusy(true);
    const { data, error } =
      asking === "bump" ? await getSupabase().rpc("platform_bump", { p_org: null }) : await getSupabase().rpc("platform_command", { p_scope: "all", p_id: null, p_kind: "reload" });
    setBusy(false);
    const what = asking;
    setAsking(null);
    setTyped("");
    if (error) return toast("error", t("platform.kawalan.actionError", { message: error.message }));
    toast("ok", t(`platform.kawalan.${what}AllDone`, { n: Number(data) || 0 }));
  };
  return (
    <section className={card} aria-labelledby="kw-refresh">
      <h2 id="kw-refresh" className={h2}>{t("platform.kawalan.refresh")}</h2>
      <p className={hint}>{t("platform.kawalan.refreshHint")}</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" onClick={() => setAsking("bump")} className={secondaryBtn}>{t("platform.kawalan.bumpAll")}</button>
        <button type="button" onClick={() => setAsking("reload")} className={secondaryBtn}>{t("platform.kawalan.reloadAll")}</button>
      </div>
      {asking && (
        <Dialog open onClose={() => setAsking(null)} title={t(`platform.kawalan.${asking}All`)}>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              run();
            }}
          >
            <p className="text-[14px] leading-[1.5]">{t(`platform.kawalan.${asking}AllBody`)}</p>
            <label className={fieldLabel}>
              {t("platform.kawalan.typeConfirm", { word: CONFIRM_WORD })}
              <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" className={`${input} font-mono`} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setAsking(null)} className={secondaryBtn}>{t("platform.cancel")}</button>
              <button type="submit" disabled={!confirmed(typed) || busy} className={`${primaryBtn} bg-adm-danger hover:bg-adm-danger`}>{t("platform.kawalan.go")}</button>
            </div>
          </form>
        </Dialog>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------- Tetapan operasi

function OpsSettingsSection({ toast }: { toast: Toast }) {
  const { t } = useT();
  const res = usePlatformData<{ settings: OpsSettings }>("platform_ops");
  const settings = res.data?.settings;
  return (
    <section className={card} aria-labelledby="kw-ops">
      <h2 id="kw-ops" className={h2}>{t("platform.kawalan.ops")}</h2>
      <p className={hint}>{t("platform.kawalan.opsHint")}</p>
      <LoadState error={res.error} loading={!settings && res.loading} />
      {settings && <OpsForm key={res.updatedAt ?? 0} orig={settings} toast={toast} onSaved={res.reload} />}
    </section>
  );
}

function OpsForm({ orig, toast, onSaved }: { orig: OpsSettings; toast: Toast; onSaved: () => Promise<void> }) {
  const { t } = useT();
  const [f, setF] = useState<SettingsForm>(() => toForm(orig));
  const [saving, setSaving] = useState(false);
  const errs = settingsErrors(f);
  const changes = changedSettings(orig, f);
  const dirty = Object.keys(changes).length > 0;
  const set = <K extends keyof SettingsForm>(k: K, v: SettingsForm[K]) => setF((x) => ({ ...x, [k]: v }));
  const err = (k: keyof SettingsForm) => (errs[k] ? <span className={errText}>{t(`platform.kawalan.err.${errs[k]}`)}</span> : null);
  const save = async () => {
    if (Object.keys(errs).length || !dirty) return;
    setSaving(true);
    const { error } = await getSupabase().rpc("ops_update_settings", { p: changes });
    setSaving(false);
    if (error) return toast("error", t("platform.kawalan.actionError", { message: error.message }));
    toast("ok", t("platform.kawalan.opsSaved", { n: Object.keys(changes).length }));
    await onSaved();
  };
  const row = (k: "telegram_chat_id" | "offline_after_min" | "digest_hour" | "burst_orgs" | "auto_approve_daily_max", inputMode: "numeric" | "text" = "numeric") => (
    <label className={fieldLabel}>
      {t(`platform.kawalan.f.${k}`)}
      <input value={f[k]} inputMode={inputMode} onChange={(e) => set(k, e.target.value)} aria-invalid={Boolean(errs[k])} className={input} />
      {err(k)}
    </label>
  );
  return (
    <form
      className="flex flex-col gap-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {hasAutoApprove(orig) && (
        <fieldset className="flex flex-col gap-2.5 rounded-xl border border-adm-hair p-3.5">
          <legend className="px-1 text-[13px] font-bold text-[#3A4E45]">{t("platform.kawalan.f.auto_title")}</legend>
          <label className="flex min-h-11 items-center gap-3 text-[14px] font-semibold">
            <input type="checkbox" checked={f.auto_approve} onChange={(e) => set("auto_approve", e.target.checked)} className="h-5 w-5 accent-adm-green" />
            {t("platform.kawalan.f.auto_approve")}
          </label>
          <p className="text-[13px] leading-[1.45] text-adm-muted">{t("platform.kawalan.f.auto_hint")}</p>
          {f.auto_approve && row("auto_approve_daily_max")}
        </fieldset>
      )}
      {hasVideo(orig) && (
        <fieldset className="flex flex-col gap-2.5 rounded-xl border border-adm-hair p-3.5">
          <legend className="px-1 text-[13px] font-bold text-[#3A4E45]">{t("platform.kawalan.f.video_title")}</legend>
          <label className="flex min-h-11 items-center gap-3 text-[14px] font-semibold">
            <input type="checkbox" checked={f.video_enabled} onChange={(e) => set("video_enabled", e.target.checked)} className="h-5 w-5 accent-adm-green" />
            {t("platform.kawalan.f.video_enabled")}
          </label>
          <p className="text-[13px] leading-[1.45] text-adm-muted">{t("platform.kawalan.f.video_hint")}</p>
        </fieldset>
      )}
      {row("telegram_chat_id", "text")}
      <label className={fieldLabel}>
        {t("platform.kawalan.f.alert_mode")}
        <select value={f.alert_mode} onChange={(e) => set("alert_mode", e.target.value as SettingsForm["alert_mode"])} className={input}>
          <option value="instant">{t("platform.kawalan.f.instant")}</option>
          <option value="digest">{t("platform.kawalan.f.digest")}</option>
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        {row("offline_after_min")}
        {row("burst_orgs")}
        <label className={fieldLabel}>
          {t("platform.kawalan.f.quiet_from")}
          <input type="time" value={f.quiet_from} onChange={(e) => set("quiet_from", e.target.value)} className={input} />
          {err("quiet_from")}
        </label>
        <label className={fieldLabel}>
          {t("platform.kawalan.f.quiet_to")}
          <input type="time" value={f.quiet_to} onChange={(e) => set("quiet_to", e.target.value)} className={input} />
          {err("quiet_to")}
        </label>
        {row("digest_hour")}
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-[13px] font-bold text-[#3A4E45]">{t("platform.kawalan.f.dates")}</legend>
        {f.dates.map((r, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,10rem)_auto] items-center gap-2">
            <input
              value={r.key}
              onChange={(e) => set("dates", f.dates.map((x, j) => (j === i ? { ...x, key: e.target.value.toLowerCase() } : x)))}
              aria-label={t("platform.kawalan.f.dateKey")}
              placeholder={t("platform.kawalan.f.dateKeyExample")}
              className={`${input} font-mono text-[13px]`}
            />
            <input type="date" value={r.date} onChange={(e) => set("dates", f.dates.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} aria-label={t("platform.kawalan.f.date")} className={input} />
            <button type="button" onClick={() => set("dates", f.dates.filter((_, j) => j !== i))} aria-label={t("platform.kawalan.f.removeDate")} className={`${smallBtn} h-11`}>
              ×
            </button>
          </div>
        ))}
        <button type="button" onClick={() => set("dates", [...f.dates, { key: "", date: "" }])} className={`${smallBtn} self-start`}>{t("platform.kawalan.f.addDate")}</button>
        {err("dates")}
      </fieldset>
      <label className={fieldLabel}>
        {t("platform.kawalan.f.notes")}
        <textarea rows={3} value={f.notes} maxLength={4000} onChange={(e) => set("notes", e.target.value)} className={`${input} h-auto resize-y py-2.5`} />
      </label>
      <button type="submit" disabled={saving || !dirty || Object.keys(errs).length > 0} className={`${primaryBtn} self-start`}>
        {t("platform.kawalan.opsSave")}
      </button>
    </form>
  );
}
