"use client";
// Sokongan (_specs/95-PRD-owner-panel.md §6.3): tickets from platform_tickets(status) with status chips
// and a category filter; ticket panel with Status, Balasan (the user sees it and gets an e-mail through
// notify 'ticket_reply'), Nota peribadi, GitHub issue number and "Salin untuk GitHub".
// tukar_akaun shows the Tukar akaun form inline; hapus_akaun the deletion checklist (§8.6).
import { useMemo, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { logError } from "../../log";
import { useT } from "../../i18n";
import { Dialog } from "../../shell/Dialog";
import type { ToastKind } from "../../shell/Toast";
import { card, fieldLabel, h2, hint, input, note, pill, primaryBtn } from "../../usage/ui";
import { screenStatus } from "../../screens/logic";
import { TransferForm } from "../masjid/MasjidDrawer";
import { DeleteOrgDialog } from "../masjid/DeleteOrgDialog";
import type { OwnerOrg } from "../masjid/model";
import { usePlatformData } from "../usePlatformData";
import {
  CATEGORIES,
  CONTEXT_KEYS,
  REPLY_MAX,
  STATUSES,
  STATUS_TONE,
  TICKET_FILTERS,
  byCategory,
  filterArg,
  githubMarkdown,
  screenStatusText,
  ticketFormErrors,
  ticketPatch,
  toTicketForm,
  type Category,
  type OwnerTicket,
  type TicketFilter,
  type TicketForm,
} from "../../support/logic";

type Toast = (k: ToastKind, s: string) => void;

const secondaryBtn =
  "h-[46px] rounded-xl border-[1.5px] border-adm-line bg-white px-4 text-[14px] font-bold text-adm-ink hover:bg-adm-ground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-adm-green disabled:opacity-50";
const section = "flex flex-col gap-2 border-t border-adm-hair pt-4";

export function SokonganView({ orgById, onOpenOrg, onOrgChanged, toast }: { orgById: (id: string) => OwnerOrg | undefined; onOpenOrg: (id: string) => void; onOrgChanged: () => Promise<void>; toast: Toast }) {
  const { t, locale } = useT();
  const [filter, setFilter] = useState<TicketFilter>("open");
  const [cat, setCat] = useState<Category | "all">("all");
  const [openId, setOpenId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<{ org: OwnerOrg; ticketId: number } | null>(null);
  const q = usePlatformData<OwnerTicket[]>("platform_tickets", { p_status: filterArg(filter) }, { refreshMs: 120_000 });
  const list = useMemo(() => byCategory(q.data ?? [], cat), [q.data, cat]);
  const open = openId === null ? undefined : (q.data ?? []).find((x) => x.id === openId);
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div role="tablist" aria-label={t("platform.sokongan.filters")} className="-mx-4 flex gap-1 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:flex-none lg:rounded-[14px] lg:bg-[#E3ECE7] lg:p-1">
          {TICKET_FILTERS.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={filter === k}
              onClick={() => setFilter(k)}
              className={`h-11 flex-none whitespace-nowrap rounded-[11px] px-3 text-[14px] font-bold focus-visible:outline-2 focus-visible:outline-adm-green ${filter === k ? "bg-white text-adm-ink shadow-[0_1px_3px_rgba(18,38,30,0.12)]" : "bg-[#E3ECE7] text-adm-muted lg:bg-transparent"}`}
            >
              {t(`platform.sokongan.filter.${k}`)}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-[13px] font-bold text-[#3A4E45]">
          {t("platform.sokongan.category")}
          <select value={cat} onChange={(e) => setCat(e.target.value as Category | "all")} className={`${input} h-11 lg:w-[240px]`}>
            <option value="all">{t("platform.sokongan.allCategories")}</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(`support.cat.${c}`)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={q.reload} disabled={q.loading} className="h-11 self-start rounded-xl px-3 text-[14px] font-bold text-adm-green hover:bg-adm-soft disabled:opacity-60 lg:ml-auto lg:self-auto">
          {t("platform.refresh")}
        </button>
      </div>

      {q.error && (
        <p role="alert" className="rounded-xl bg-[#FDECE8] px-3.5 py-3 text-[14px] text-adm-danger">
          {q.error.missing ? t("platform.ring.needsMigration") : t("platform.sokongan.loadError", { message: q.error.message })}
        </p>
      )}

      {!q.data ? (
        !q.error && <p className={`${card} text-[14px] text-adm-muted`}>{t("app.loading")}</p>
      ) : list.length === 0 ? (
        <p className={`${card} text-[14px] text-adm-muted`}>{t("platform.sokongan.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {list.map((x) => (
            <li key={x.id}>
              <button
                type="button"
                onClick={() => setOpenId(x.id)}
                className={`${card} w-full gap-2 text-left hover:bg-[#FBFDFC] focus-visible:outline-2 focus-visible:outline-adm-green`}
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-[14px] font-extrabold tabular-nums">{x.ref}</span>
                  <span className={`rounded-full px-2.5 py-1 text-[12px] font-extrabold ${pill[STATUS_TONE[x.status]]}`}>{t(`support.status.${x.status}`)}</span>
                  <span className="text-[13px] font-bold">{t(`support.cat.${x.category}`)}</span>
                  <span className="text-[13px] text-adm-muted">{x.org ?? t("platform.sokongan.noOrg")}</span>
                  {x.github_issue && <span className={`rounded-full px-2 py-0.5 text-[12px] font-bold ${pill.grey}`}>#{x.github_issue}</span>}
                  <span className="ml-auto text-[12px] font-bold text-adm-muted">{when(x.created_at)}</span>
                </span>
                <span className="line-clamp-2 text-[14px] leading-[1.45] break-words text-[#3A4E45]">{x.message}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {open && (
        <TicketPanel
          key={`${open.id}-${open.updated_at}`}
          ticket={open}
          org={open.org_id ? orgById(open.org_id) : undefined}
          onClose={() => setOpenId(null)}
          onSaved={q.reload}
          onOpenOrg={(id) => {
            setOpenId(null);
            onOpenOrg(id);
          }}
          onOrgChanged={onOrgChanged}
          onDelete={(org, ticketId) => {
            setOpenId(null);
            setDeleting({ org, ticketId });
          }}
          toast={toast}
        />
      )}
      {deleting && (
        <DeleteOrgDialog
          key={deleting.org.id}
          org={deleting.org}
          ticketId={deleting.ticketId}
          onClose={() => setDeleting(null)}
          onDone={async () => {
            setDeleting(null);
            await Promise.all([q.reload(), onOrgChanged()]);
          }}
          toast={toast}
        />
      )}
    </div>
  );
}

function TicketPanel({
  ticket: x,
  org,
  onClose,
  onSaved,
  onOpenOrg,
  onOrgChanged,
  onDelete,
  toast,
}: {
  onDelete: (org: OwnerOrg, ticketId: number) => void;
  ticket: OwnerTicket;
  org: OwnerOrg | undefined;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onOpenOrg: (id: string) => void;
  onOrgChanged: () => Promise<void>;
  toast: Toast;
}) {
  const { t, locale } = useT();
  const [form, setForm] = useState<TicketForm>(() => toTicketForm(x));
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => Date.now());
  const errs = ticketFormErrors(form);
  const patch = ticketPatch(x, form);
  const dirty = Object.keys(patch).length > 0;
  const set = (k: keyof TicketForm, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
  const screenText = x.screen_id ? screenStatusText(screenStatus({ last_seen_at: x.screen_last_seen, revoked_at: null }, now)) : null;

  const save = async () => {
    if (busy || !dirty || Object.keys(errs).length) return;
    setBusy(true);
    const { data, error } = await getSupabase().rpc("platform_ticket_update", { p_id: x.id, p: patch });
    if (error) {
      setBusy(false);
      return toast("error", t("platform.sokongan.saveError", { message: error.message }));
    }
    const r = data as { reply_changed?: boolean } | null;
    if (r?.reply_changed) {
      const { error: e } = await getSupabase().functions.invoke("notify", { body: { type: "ticket_reply", ticket_id: x.id } });
      if (e) {
        logError({ where: "notify", kind: "email" }, e);
        toast("warn", t("platform.sokongan.savedNoMail", { ref: x.ref }));
      } else toast("ok", t("platform.sokongan.savedMailed", { ref: x.ref }));
    } else toast("ok", t("platform.sokongan.saved", { ref: x.ref }));
    setBusy(false);
    await onSaved();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(githubMarkdown(x, org?.zone ?? null, now));
      toast("ok", t("platform.sokongan.copied"));
    } catch {
      toast("error", t("platform.sokongan.copyFailed"));
    }
  };

  const isAdmin = Boolean(org && x.user_email && org.admins.some((m) => m.email.toLowerCase() === x.user_email!.toLowerCase()));

  return (
    <Dialog open onClose={onClose} title={`${x.ref} · ${t(`support.cat.${x.category}`)}`} side>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-2.5 py-1 text-[12px] font-extrabold ${pill[STATUS_TONE[x.status]]}`}>{t(`support.status.${x.status}`)}</span>
          <span className="text-[13px] text-adm-muted">{when(x.created_at)}</span>
        </div>
        <p className="rounded-xl bg-adm-ground px-3.5 py-3 text-[15px] leading-[1.5] break-words whitespace-pre-wrap">{x.message}</p>

        <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-y-1.5 text-[13px]">
          <dt className="text-adm-muted">{t("platform.sokongan.masjid")}</dt>
          <dd className="font-semibold">
            {x.org_id && org ? (
              <button type="button" onClick={() => onOpenOrg(x.org_id!)} className="text-left font-bold text-adm-green underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-adm-green">
                {org.full_name}
              </button>
            ) : (
              (x.org ?? t("platform.sokongan.noOrg"))
            )}
            {org && <span className="text-adm-muted"> · {org.zone}</span>}
          </dd>
          <dt className="text-adm-muted">{t("platform.sokongan.sender")}</dt>
          <dd className="font-semibold break-all">{x.user_email ?? t("platform.unknown")}</dd>
          <dt className="text-adm-muted">{t("platform.sokongan.contact")}</dt>
          <dd className="font-semibold">{x.contact_ok ? t("platform.sokongan.contactYes") : t("platform.sokongan.contactNo")}</dd>
          {x.screen_id && (
            <>
              <dt className="text-adm-muted">{t("platform.sokongan.screen")}</dt>
              <dd className="font-semibold">
                {x.screen ?? "?"} · {screenText}
              </dd>
            </>
          )}
          {CONTEXT_KEYS.filter((k) => x.context?.[k]).map((k) => (
            <div key={k} className="contents">
              <dt className="text-adm-muted">{t(`support.ctx.${k}`)}</dt>
              <dd className="font-semibold break-words">{x.context[k]}</dd>
            </div>
          ))}
          {x.resolved_at && (
            <>
              <dt className="text-adm-muted">{t("platform.sokongan.resolved")}</dt>
              <dd className="font-semibold">{when(x.resolved_at)}</dd>
            </>
          )}
        </dl>

        {x.category === "tukar_akaun" && (
          <section className={section}>
            <h3 className={h2}>{t("platform.masjid.transfer")}</h3>
            {org ? <TransferForm org={org} toast={toast} onDone={onOrgChanged} /> : <p className={hint}>{t("platform.sokongan.noOrgAction")}</p>}
          </section>
        )}
        {x.category === "hapus_akaun" && (
          <section className={section}>
            <h3 className={h2}>{t("platform.sokongan.deleteTitle")}</h3>
            <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-[14px] leading-[1.5]">
              <li>
                {t("platform.sokongan.delete1")}{" "}
                {org && x.user_email && <span className={`rounded-full px-2 py-0.5 text-[12px] font-extrabold ${isAdmin ? pill.ok : pill.crit}`}>{isAdmin ? t("platform.sokongan.isAdmin") : t("platform.sokongan.notAdmin")}</span>}
              </li>
              <li>{t("platform.sokongan.delete2")}</li>
              <li>{t("platform.sokongan.delete3")}</li>
            </ol>
            <button type="button" disabled={!org} onClick={() => org && onDelete(org, x.id)} className={`${secondaryBtn} self-start text-adm-danger`}>
              {t("platform.masjid.delete")}
            </button>
            <button
              type="button"
              onClick={() => setForm((f) => ({ ...f, status: "selesai", reply: t("platform.sokongan.deletedReply", { date: new Date().toLocaleDateString(locale, { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "long", year: "numeric" }) }) }))}
              className={`${secondaryBtn} self-start`}
            >
              {t("platform.sokongan.fillDeleted")}
            </button>
          </section>
        )}

        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          className={section}
        >
          <label className={fieldLabel}>
            {t("platform.sokongan.status")}
            <select value={form.status} onChange={(e) => set("status", e.target.value)} className={input}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`support.status.${s}`)}
                </option>
              ))}
            </select>
          </label>
          <label className={fieldLabel}>
            {t("platform.sokongan.reply")}
            <textarea rows={5} maxLength={REPLY_MAX} value={form.reply} aria-invalid={Boolean(errs.reply)} onChange={(e) => set("reply", e.target.value)} className={`${input} h-auto py-3 leading-[1.5]`} />
          </label>
          <p className={hint}>{errs.reply ? t(errs.reply) : t("platform.sokongan.replyHint")}</p>
          <label className={fieldLabel}>
            {t("platform.sokongan.note")}
            <textarea rows={3} maxLength={REPLY_MAX} value={form.note} aria-invalid={Boolean(errs.note)} onChange={(e) => set("note", e.target.value)} className={`${input} h-auto py-3 leading-[1.5]`} />
          </label>
          <p className={hint}>{errs.note ? t(errs.note) : t("platform.sokongan.noteHint")}</p>
          <label className={fieldLabel}>
            {t("platform.sokongan.github")}
            <input inputMode="numeric" value={form.github} aria-invalid={Boolean(errs.github)} onChange={(e) => set("github", e.target.value)} className={`${input} max-w-[180px]`} />
          </label>
          {errs.github && <p role="alert" className="text-[13px] font-semibold text-adm-danger">{t(errs.github)}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="submit" disabled={busy || !dirty || Object.keys(errs).length > 0} className={primaryBtn}>
              {busy ? t("platform.sokongan.saving") : t("platform.sokongan.save")}
            </button>
            <button type="button" onClick={copy} className={secondaryBtn}>
              {t("platform.sokongan.copyGithub")}
            </button>
          </div>
          <p className={note}>{t("platform.sokongan.copyHint")}</p>
        </form>
      </div>
    </Dialog>
  );
}
