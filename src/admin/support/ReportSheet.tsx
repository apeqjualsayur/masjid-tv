"use client";
// Lapor masalah (_specs/95 §6.3): category, message, optional screen, contact checkbox, the context
// that goes with it (shown before sending), status page and WhatsApp links → support_submit → MV-ref.
// Works without a masjid too (pending registration): then there is no screen picker.
import Link from "next/link";
import { useEffect, useId, useMemo, useState } from "react";
import { statusUrl } from "@/lib/analytics";
import { getSupabase } from "@/lib/supabase";
import { useT } from "../i18n";
import { ROUTES } from "../routing";
import { screenStatus } from "../screens/logic";
import { useAdmin } from "../session";
import { Dialog } from "../shell/Dialog";
import { ICON, Icon } from "../shell/icons";
import { fieldLabel, hint, input, primaryBtn } from "../usage/ui";
import { CATEGORIES, CONTEXT_KEYS, MSG_MAX, browserLabel, buildContext, messageError, screenStatusText, submitErrorKey, supportWaUrl, type Category } from "./logic";

interface OwnScreen {
  id: string;
  name: string;
  last_seen_at: string | null;
  revoked_at: string | null;
  app_version: string | null;
}

const linkCls = "inline-flex min-h-11 items-center gap-2 text-[14px] font-bold text-adm-green underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-adm-green";

/** A button that opens the sheet. `screenId` preselects a screen (Skrin page). */
export function ReportButton({ className, screenId, onOpen, onSent }: { className: string; screenId?: string; onOpen?: () => void; onSent?: () => void }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          onOpen?.();
          setOpen(true);
        }}
        className={className}
      >
        <Icon d={ICON.help} size={20} />
        {t("support.report")}
      </button>
      {open && <ReportSheet screenId={screenId} onSent={onSent} onClose={() => setOpen(false)} />}
    </>
  );
}

export function ReportSheet({ screenId, onSent, onClose }: { screenId?: string; onSent?: () => void; onClose: () => void }) {
  const a = useAdmin();
  const { t, lang } = useT();
  const id = useId();
  const orgId = a.current?.orgId ?? null;
  const orgName = a.current?.shortName ?? a.orgs[0]?.shortName ?? "";
  const [category, setCategory] = useState<Category | "">("");
  const [message, setMessage] = useState("");
  const [screen, setScreen] = useState<string>(screenId ?? "");
  const [contact, setContact] = useState(false);
  const [screens, setScreens] = useState<OwnScreen[]>([]);
  const [err, setErr] = useState<{ field: "category" | "message" | "form"; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    if (!orgId) return;
    let live = true;
    getSupabase()
      .from("screens")
      .select("id, name, last_seen_at, revoked_at, app_version")
      .eq("org_id", orgId)
      .is("revoked_at", null)
      .order("name")
      .then(({ data }) => {
        if (live) setScreens((data ?? []) as OwnScreen[]);
      });
    return () => {
      live = false;
    };
  }, [orgId]);

  const chosen = screens.find((s) => s.id === screen) ?? null;
  const context = useMemo(
    () =>
      buildContext({
        page: typeof window === "undefined" ? "" : window.location.pathname,
        webVersion: process.env.NEXT_PUBLIC_APP_VERSION ?? "dev",
        browser: typeof navigator === "undefined" ? "?" : browserLabel(navigator.userAgent),
        lang,
        screen: chosen ? { appVersion: chosen.app_version, status: screenStatusText(screenStatus(chosen, now)) } : null,
      }),
    [lang, chosen, now],
  );
  const status = statusUrl();
  const wa = supportWaUrl(process.env.NEXT_PUBLIC_SUPPORT_WA, t("support.waText", { name: orgName || t("app.name") }));

  const submit = async () => {
    if (busy) return;
    if (!category) return setErr({ field: "category", key: "support.err.category" });
    const bad = messageError(message);
    if (bad) return setErr({ field: "message", key: bad });
    setErr(null);
    setBusy(true);
    const { data, error } = await getSupabase().rpc("support_submit", {
      p_category: category,
      p_message: message.trim(),
      p_context: context,
      p_screen: chosen?.id ?? null,
      p_contact_ok: contact,
    });
    setBusy(false);
    const key = submitErrorKey(error);
    if (key) return setErr({ field: "form", key });
    setDone((data as { ref?: string } | null)?.ref ?? "");
    onSent?.();
  };

  const length = [...message].length;

  return (
    <Dialog open onClose={onClose} title={t("support.report")}>
      {done !== null ? (
        <div className="flex flex-col gap-4">
          <p role="status" className="rounded-xl bg-adm-soft px-4 py-3 text-[15px] leading-[1.5] text-adm-green-dark">
            {t("support.sent", { ref: done })}
          </p>
          <p className={hint}>{t("support.sentHint")}</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={onClose} className="h-[46px] rounded-xl border-[1.5px] border-adm-line bg-white text-[14px] font-bold focus-visible:outline-2 focus-visible:outline-adm-green">
              {t("support.close")}
            </button>
            <Link href={ROUTES.tickets} onClick={onClose} className={`${primaryBtn} flex items-center justify-center`}>
              {t("support.myTickets")}
            </Link>
          </div>
        </div>
      ) : (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="flex flex-col gap-4"
        >
          <p className={hint}>{t("support.intro")}</p>
          <label className={fieldLabel}>
            {t("support.category")}
            <select
              value={category}
              aria-invalid={err?.field === "category"}
              onChange={(e) => {
                setCategory(e.target.value as Category);
                if (err?.field === "category") setErr(null);
              }}
              className={input}
            >
              <option value="" disabled>
                {t("support.categoryPick")}
              </option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(`support.cat.${c}`)}
                </option>
              ))}
            </select>
          </label>
          {err?.field === "category" && <p role="alert" className="-mt-2 text-[13px] font-semibold text-adm-danger">{t(err.key)}</p>}

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-msg`} className="text-[13px] font-bold text-[#3A4E45]">
              {t("support.message")}
            </label>
            <textarea
              id={`${id}-msg`}
              value={message}
              rows={5}
              maxLength={MSG_MAX}
              onChange={(e) => {
                setMessage(e.target.value);
                if (err?.field === "message") setErr(null);
              }}
              placeholder={t("support.messagePlaceholder")}
              aria-invalid={err?.field === "message"}
              aria-describedby={`${id}-msg-help`}
              className={`w-full resize-y rounded-xl border bg-white px-3.5 py-3 text-[16px] leading-[1.5] text-adm-ink focus-visible:outline-2 focus-visible:outline-adm-green ${err?.field === "message" ? "border-adm-danger" : "border-adm-line"}`}
            />
            <div id={`${id}-msg-help`} className="flex items-start justify-between gap-3 text-[12px]">
              {err?.field === "message" ? (
                <p role="alert" className="text-[13px] font-semibold text-adm-danger">
                  {t(err.key)}
                </p>
              ) : (
                <span className="text-adm-muted">{t("support.messageHint")}</span>
              )}
              <span className="flex-none text-adm-muted">{t("support.count", { n: length, max: MSG_MAX })}</span>
            </div>
          </div>

          {screens.length > 0 && (
            <label className={fieldLabel}>
              {t("support.screen")}
              <select value={screen} onChange={(e) => setScreen(e.target.value)} className={input}>
                <option value="">{t("support.screenNone")}</option>
                {screens.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="flex min-h-11 items-start gap-3 text-[14px] leading-[1.45]">
            <input type="checkbox" checked={contact} onChange={(e) => setContact(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none accent-adm-green" />
            {t("support.contactOk")}
          </label>

          <details className="rounded-xl bg-adm-ground px-3.5 py-3 text-[13px]">
            <summary className="min-h-6 cursor-pointer font-bold text-[#3A4E45]">{t("support.contextTitle")}</summary>
            <p className="mt-2 text-adm-muted">{t("support.contextHint")}</p>
            <dl className="mt-2 grid grid-cols-[120px_minmax(0,1fr)] gap-y-1">
              {CONTEXT_KEYS.filter((k) => context[k]).map((k) => (
                <div key={k} className="contents">
                  <dt className="text-adm-muted">{t(`support.ctx.${k}`)}</dt>
                  <dd className="font-semibold break-words">{context[k]}</dd>
                </div>
              ))}
            </dl>
          </details>

          {err?.field === "form" && (
            <p role="alert" className="rounded-xl bg-[#FDECE8] px-3.5 py-3 text-[14px] text-adm-danger">
              {t(err.key)}
            </p>
          )}
          <button type="submit" disabled={busy} className={`${primaryBtn} h-[52px]`}>
            {busy ? t("support.sending") : t("support.send")}
          </button>

          {(status || wa) && (
            <div className="flex flex-col gap-1 border-t border-adm-hair pt-3">
              {status && (
                <a href={status} target="_blank" rel="noopener" className={linkCls}>
                  <Icon d={ICON.status} size={18} />
                  {t("nav.status")}
                  <span className="sr-only"> {t("nav.newTab")}</span>
                </a>
              )}
              {wa && (
                <a href={wa} target="_blank" rel="noopener" className={linkCls}>
                  <Icon d={ICON.feedback} size={18} />
                  {t("support.whatsapp")}
                  <span className="sr-only"> {t("nav.newTab")}</span>
                </a>
              )}
            </div>
          )}
        </form>
      )}
    </Dialog>
  );
}
