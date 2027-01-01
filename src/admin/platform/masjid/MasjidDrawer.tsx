"use client";
// Masjid drawer (_specs/95 §4): details, admins, screens, last 10 audit rows, owner note + tags,
// actions. Sheet on phone, side panel on computer.
import { useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { useT } from "../../i18n";
import { Dialog } from "../../shell/Dialog";
import type { ToastKind } from "../../shell/Toast";
import { fieldLabel, h2, hint, input, pill, primaryBtn } from "../../usage/ui";
import { actionsFor, type PlatformOrg, type ReviewAction } from "../logic";
import { ROUTES, withViewAs } from "../../routing";
import { usePlatformData } from "../usePlatformData";
import { ContactButton, PendingContext, StalePill } from "./Extras";
import type { FleetScreen as ScreenRow } from "../skrin/model";
import { NOTE_MAX, looksLikeEmail, parseTags, transferError, type OwnerOrg } from "./model";

interface AuditRow {
  id: number;
  at: string;
  actor_email: string | null;
  action: string;
  target: string | null;
}

const section = "flex flex-col gap-2 border-t border-adm-hair pt-4";
const screenTone = { online: pill.ok, quiet: pill.info, offline: pill.crit, never: pill.grey } as const;
const secondaryBtn =
  "h-[46px] rounded-xl border-[1.5px] border-adm-line bg-white px-4 text-[14px] font-bold text-adm-ink hover:bg-adm-ground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-adm-green disabled:opacity-50";

export function MasjidDrawer({
  org,
  base,
  now,
  onClose,
  onChanged,
  onAction,
  onOpenOrg,
  onDelete,
  toast,
}: {
  /** Padam masjid: the page closes the drawer and opens the delete dialog. */
  onDelete: (org: OwnerOrg) => void;
  org: OwnerOrg;
  /** The platform_org_list row (address, registrant e-mail) when loaded. */
  base: PlatformOrg | undefined;
  now: number;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
  onAction: (org: PlatformOrg, action: ReviewAction) => void;
  onOpenOrg: (id: string) => void;
  toast: (kind: ToastKind, text: string) => void;
}) {
  const { t, locale } = useT();
  const screens = usePlatformData<ScreenRow[]>("platform_screens");
  const audit = usePlatformData<AuditRow[]>("platform_audit_list", { p_org: org.id, p_limit: 10 });
  const [confirm, setConfirm] = useState<"bump" | "reload" | null>(null);
  const [busy, setBusy] = useState(false);
  const when = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(locale, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kuala_Lumpur" }) : t("platform.masjid.never");
  const mine = (screens.data ?? []).filter((s) => s.org_id === org.id && !s.revoked_at);

  const after = async () => {
    await Promise.all([onChanged(), audit.reload(), screens.reload()]);
  };

  const run = async (what: "bump" | "reload") => {
    setBusy(true);
    const { data, error } =
      what === "bump" ? await getSupabase().rpc("platform_bump", { p_org: org.id }) : await getSupabase().rpc("platform_command", { p_scope: "org", p_id: org.id, p_kind: "reload" });
    setBusy(false);
    setConfirm(null);
    if (error) return toast("error", t("platform.masjid.actionError", { message: error.message }));
    toast("ok", t(`platform.masjid.${what}Done`, { n: Number(data) || 0 }));
    await after();
  };

  return (
    <Dialog open side onClose={onClose} title={org.full_name}>
      <div className="flex flex-col gap-4">
        {/* Details */}
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2.5 py-1 text-[12px] font-extrabold ${org.status === "active" ? pill.ok : org.status === "pending" ? pill.warn : pill.crit}`}>{t(`pending.badge.${org.status}`)}</span>
            <StalePill o={org} />
            {org.tags.map((g) => (
              <span key={g} className={`rounded-full px-2.5 py-1 text-[12px] font-bold ${pill.info}`}>{g}</span>
            ))}
          </div>
          <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-y-1.5 text-[13px]">
            <dt className="text-adm-muted">{t("platform.masjid.d.kind")}</dt>
            <dd className="font-semibold">{t(`register.${org.kind}`)}</dd>
            <dt className="text-adm-muted">{t("platform.masjid.d.area")}</dt>
            <dd className="font-semibold">{org.district}, {org.state} · {org.zone}</dd>
            {base?.address && (
              <>
                <dt className="text-adm-muted">{t("platform.address")}</dt>
                <dd className="font-semibold break-words">{base.address}</dd>
              </>
            )}
            <dt className="text-adm-muted">{t("platform.phone")}</dt>
            <dd className="font-semibold">
              {org.contact_phone ? (
                <a href={`tel:${org.contact_phone.replace(/[^\d+]/g, "")}`} className="text-adm-green">{org.contact_phone}</a>
              ) : (
                t("platform.unknown")
              )}
            </dd>
            <dt className="text-adm-muted">{t("platform.registeredBy")}</dt>
            <dd className="font-semibold break-all">{base?.registrant_email ?? t("platform.unknown")}</dd>
            <dt className="text-adm-muted">{t("platform.date")}</dt>
            <dd className="font-semibold">{when(org.created_at)}</dd>
            {org.status_reason && org.status !== "active" && (
              <>
                <dt className="text-adm-muted">{t("platform.reason")}</dt>
                <dd className="font-semibold break-words">{org.status_reason}</dd>
              </>
            )}
          </dl>
          <PendingContext o={org} now={now} onOpenOrg={onOpenOrg} />
          <div className="flex flex-wrap gap-2">
            <ContactButton o={org} />
          </div>
        </div>

        {/* Admins */}
        <div className={section}>
          <h3 className={h2}>{t("platform.masjid.d.admins", { n: org.admins.length })}</h3>
          {org.admins.length === 0 ? (
            <p className={hint}>{t("platform.masjid.d.noAdmins")}</p>
          ) : (
            <ul className="flex flex-col gap-1.5 text-[13px]">
              {org.admins.map((m) => (
                <li key={m.email} className="flex flex-col">
                  <span className="font-bold break-all">{m.email}</span>
                  <span className="text-adm-muted">{t("platform.masjid.d.lastSignIn", { when: when(m.last_sign_in_at) })}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Screens */}
        <div className={section}>
          <h3 className={h2}>{t("platform.masjid.d.screens", { n: mine.length })}</h3>
          {!screens.data && !screens.error ? (
            <p className={hint}>{t("app.loading")}</p>
          ) : screens.error ? (
            <p role="alert" className="text-[13px] text-adm-danger">{t("platform.masjid.loadError", { message: screens.error.message })}</p>
          ) : mine.length === 0 ? (
            <p className={hint}>{t("platform.masjid.d.noScreens")}</p>
          ) : (
            <ul className="flex flex-col gap-2 text-[13px]">
              {mine.map((s) => (
                <li key={s.id} className="flex items-start gap-2">
                  <span className={`flex-none rounded-full px-2 py-0.5 text-[11px] font-extrabold ${screenTone[s.status]}`}>{t(`platform.masjid.screen.${s.status}`)}</span>
                  <span className="flex min-w-0 flex-col">
                    <span className="font-bold break-words">{s.name}</span>
                    <span className="text-adm-muted">{s.theme} · {t("platform.masjid.d.lastSeen", { when: when(s.last_seen_at) })}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Audit */}
        <div className={section}>
          <h3 className={h2}>{t("platform.masjid.d.audit")}</h3>
          {!audit.data && !audit.error ? (
            <p className={hint}>{t("app.loading")}</p>
          ) : audit.error ? (
            <p role="alert" className="text-[13px] text-adm-danger">{t("platform.masjid.loadError", { message: audit.error.message })}</p>
          ) : audit.data!.length === 0 ? (
            <p className={hint}>{t("platform.masjid.d.noAudit")}</p>
          ) : (
            <ol className="flex flex-col gap-1.5 text-[13px]">
              {audit.data!.map((r) => (
                <li key={r.id} className="flex flex-col">
                  <span>
                    <code className="rounded bg-adm-ground px-1.5 py-0.5 text-[12px] font-bold">{r.action}</code>
                    {r.target && <span className="text-adm-muted"> {r.target}</span>}
                  </span>
                  <span className="text-[12px] text-adm-muted">
                    {when(r.at)} · {r.actor_email ?? t("platform.masjid.d.system")}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>

        <NoteForm key={org.id} org={org} toast={toast} onSaved={after} />

        {/* Actions */}
        <div className={section}>
          <h3 className={h2}>{t("platform.masjid.d.actions")}</h3>
          <div className="flex flex-col gap-2">
            {/* A full page load (not client navigation): ?lihat= is in the URL before any page guard runs. */}
            <a href={`${ROUTES.home}${withViewAs("", org.id)}`} className={`${secondaryBtn} flex items-center justify-center`}>
              {t("platform.masjid.viewAs")}
            </a>
            <p className={hint}>{t("platform.masjid.viewAsHint")}</p>

            {confirm ? (
              <div role="group" aria-label={t(`platform.masjid.${confirm}`)} className="flex flex-col gap-2 rounded-xl bg-adm-ground p-3">
                <p className="text-[13px] leading-[1.5]">{t(`platform.masjid.${confirm}Confirm`, { name: org.short_name, n: mine.length })}</p>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setConfirm(null)} className={secondaryBtn}>{t("platform.cancel")}</button>
                  <button type="button" disabled={busy} onClick={() => run(confirm)} className={primaryBtn}>{t(`platform.masjid.${confirm}`)}</button>
                </div>
              </div>
            ) : (
              <>
                <button type="button" disabled={org.status !== "active"} onClick={() => setConfirm("bump")} className={secondaryBtn}>{t("platform.masjid.bump")}</button>
                <button type="button" disabled={mine.length === 0} onClick={() => setConfirm("reload")} className={secondaryBtn}>{t("platform.masjid.reload")}</button>
              </>
            )}

            <TransferForm key={org.id} org={org} toast={toast} onDone={after} />

            {base && (
              <div className="grid grid-cols-2 gap-2">
                {actionsFor(base.status).map((act) => (
                  <button
                    key={act}
                    type="button"
                    onClick={() => onAction(base, act)}
                    className={act === "approve" || act === "reactivate" ? primaryBtn : `${secondaryBtn} text-adm-danger`}
                  >
                    {t(`platform.action.${act}`)}
                  </button>
                ))}
              </div>
            )}

            <button type="button" onClick={() => onDelete(org)} className={`${secondaryBtn} text-adm-danger`}>{t("platform.masjid.delete")}</button>
            <p className={hint}>{t("platform.masjid.deleteHint")}</p>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

function NoteForm({ org, toast, onSaved }: { org: OwnerOrg; toast: (k: ToastKind, s: string) => void; onSaved: () => Promise<void> }) {
  const { t } = useT();
  const [note, setNote] = useState(org.note ?? "");
  const [tags, setTags] = useState(org.tags.join(", "));
  const [saving, setSaving] = useState(false);
  const dirty = note !== (org.note ?? "") || parseTags(tags).join(",") !== org.tags.join(",");
  const save = async () => {
    setSaving(true);
    const { error } = await getSupabase().rpc("platform_org_note_save", { p_org: org.id, p_note: note.slice(0, NOTE_MAX), p_tags: parseTags(tags) });
    setSaving(false);
    if (error) return toast("error", t("platform.masjid.actionError", { message: error.message }));
    toast("ok", t("platform.masjid.noteSaved"));
    await onSaved();
  };
  return (
    <form
      className={section}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <h3 className={h2}>{t("platform.masjid.note")}</h3>
      <label className={fieldLabel}>
        {t("platform.masjid.noteLabel")}
        <textarea rows={3} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} className={`${input} h-auto resize-y py-2.5`} />
      </label>
      <label className={fieldLabel}>
        {t("platform.masjid.tagsLabel")}
        <input value={tags} onChange={(e) => setTags(e.target.value)} className={input} />
      </label>
      <p className={hint}>{t("platform.masjid.noteHint")}</p>
      <button type="submit" disabled={saving || !dirty} className={`${primaryBtn} self-start`}>{t("platform.masjid.noteSave")}</button>
    </form>
  );
}

/** Tukar akaun (transfer_org, migration 0006): add an account, or replace one admin with it. */
export function TransferForm({ org, toast, onDone }: { org: OwnerOrg; toast: (k: ToastKind, s: string) => void; onDone: () => Promise<void> }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [replace, setReplace] = useState<string>(org.admins.length >= 2 ? org.admins[0].email : "");
  const [err, setErr] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className={secondaryBtn}>
        {t("platform.masjid.transfer")}
      </button>
    );
  const submit = async () => {
    if (!looksLikeEmail(email)) return setErr(t("platform.masjid.transferErr.email"));
    if (!sure) return setSure(true);
    setBusy(true);
    const { error } = await getSupabase().rpc("transfer_org", { p_org: org.id, p_email: email.trim(), p_replace_email: replace || null });
    setBusy(false);
    setSure(false);
    if (error) return setErr(t(`platform.masjid.transferErr.${transferError(error.message ?? "")}`, { message: error.message ?? "" }));
    toast("ok", t("platform.masjid.transferDone", { email: email.trim() }));
    setOpen(false);
    setEmail("");
    await onDone();
  };
  return (
    <form
      className="flex flex-col gap-2 rounded-xl bg-adm-ground p-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label className={fieldLabel}>
        {t("platform.masjid.transferEmail")}
        <input
          type="email"
          autoComplete="off"
          value={email}
          aria-invalid={Boolean(err)}
          onChange={(e) => {
            setEmail(e.target.value);
            setErr(null);
            setSure(false);
          }}
          className={input}
        />
      </label>
      <label className={fieldLabel}>
        {t("platform.masjid.transferMode")}
        <select
          value={replace}
          onChange={(e) => {
            setReplace(e.target.value);
            setSure(false);
          }}
          className={input}
        >
          {org.admins.length < 2 && <option value="">{t("platform.masjid.transferAdd")}</option>}
          {org.admins.map((m) => (
            <option key={m.email} value={m.email}>
              {t("platform.masjid.transferReplace", { email: m.email })}
            </option>
          ))}
        </select>
      </label>
      <p className={hint}>{t("platform.masjid.transferHint")}</p>
      {err && <p role="alert" className="text-[13px] font-semibold text-adm-danger">{err}</p>}
      {sure && (
        <p role="status" className="text-[13px] font-semibold">
          {replace ? t("platform.masjid.transferSureReplace", { email: email.trim(), old: replace, name: org.short_name }) : t("platform.masjid.transferSureAdd", { email: email.trim(), name: org.short_name })}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setOpen(false)} className={secondaryBtn}>{t("platform.cancel")}</button>
        <button type="submit" disabled={busy} className={primaryBtn}>{t(sure ? "platform.masjid.transferConfirm" : "platform.masjid.transferNext")}</button>
      </div>
    </form>
  );
}
