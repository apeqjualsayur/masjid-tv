"use client";
// Padam masjid (_specs/95 §8.6, PDPA requests): explains what is deleted, optional "Padam juga akaun admin",
// typed short name, red confirm → Edge Function platform-delete-org. Opened from a hapus_akaun ticket, it
// then closes the ticket with the standard reply (and e-mails it while the account still exists).
import { useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { useT } from "../../i18n";
import { logError } from "../../log";
import { Dialog } from "../../shell/Dialog";
import type { ToastKind } from "../../shell/Toast";
import { fieldLabel, hint, input } from "../../usage/ui";
import { confirmMatches, deleteErrorKey } from "./model";

export interface DeleteTarget {
  id: string;
  short_name: string;
  full_name: string;
  screens_total?: number;
  admins?: { email: string }[];
}

export function DeleteOrgDialog({ org, ticketId, onClose, onDone, toast }: { org: DeleteTarget; ticketId?: number; onClose: () => void; onDone: () => Promise<void>; toast: (k: ToastKind, s: string) => void }) {
  const { t, locale } = useT();
  const [typed, setTyped] = useState("");
  const [accounts, setAccounts] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ok = confirmMatches(typed, org.short_name);

  const run = async () => {
    if (!ok || busy) return;
    setBusy(true);
    setErr(null);
    const sb = getSupabase();
    const { data, error } = await sb.functions.invoke("platform-delete-org", { body: { org_id: org.id, confirm: typed.trim(), delete_accounts: accounts } });
    if (error || !(data as { deleted?: boolean } | null)?.deleted) {
      let body: { error?: string; step?: string } = {};
      try {
        body = await (error as { context?: Response } | null)?.context?.json();
      } catch {}
      logError({ where: "platform-delete-org", step: body?.step ?? "?" }, error ?? body?.error);
      setBusy(false);
      return setErr(t(deleteErrorKey(body?.error), { step: body?.step ?? "-" }));
    }
    const r = data as { accounts?: { deleted: number; kept: number; failed: number } };
    toast("ok", t("platform.masjid.del.done", { name: org.short_name }));
    if (r.accounts?.failed) toast("warn", t("platform.masjid.del.accountsFailed", { n: r.accounts.failed }));
    if (ticketId) {
      const date = new Date().toLocaleDateString(locale, { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "long", year: "numeric" });
      const { data: up, error: ue } = await sb.rpc("platform_ticket_update", { p_id: ticketId, p: { status: "ditutup", owner_reply: t("platform.sokongan.deletedReply", { date }) } });
      if (ue) toast("warn", t("platform.masjid.del.ticketFailed", { message: ue.message }));
      else if ((up as { reply_changed?: boolean } | null)?.reply_changed) {
        // The account may be gone (Padam juga akaun admin): notify then sends nothing, which is fine.
        sb.functions.invoke("notify", { body: { type: "ticket_reply", ticket_id: ticketId } }).then(() => undefined, () => undefined);
      }
    }
    setBusy(false);
    await onDone();
  };

  return (
    <Dialog open onClose={busy ? () => undefined : onClose} title={t("platform.masjid.del.title", { name: org.short_name })}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
        className="flex flex-col gap-3.5"
      >
        <p className="text-[14px] leading-[1.5]">{t("platform.masjid.del.intro", { name: org.full_name })}</p>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-[14px] leading-[1.45]">
          <li>{t("platform.masjid.del.what1")}</li>
          <li>{t("platform.masjid.del.what2")}</li>
          <li>{t("platform.masjid.del.what3")}</li>
          <li>{t("platform.masjid.del.what4")}</li>
        </ul>
        <p className={hint}>{t("platform.masjid.del.kept")}</p>
        <label className="flex min-h-11 items-start gap-3 text-[14px] leading-[1.45]">
          <input type="checkbox" checked={accounts} onChange={(e) => setAccounts(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none accent-adm-danger" />
          <span>
            {t("platform.masjid.del.accounts")}
            <span className="block text-[13px] text-adm-muted">{t("platform.masjid.del.accountsHint", { n: org.admins?.length ?? 0 })}</span>
          </span>
        </label>
        <label className={fieldLabel}>
          {t("platform.masjid.del.type", { name: org.short_name })}
          <input value={typed} autoComplete="off" spellCheck={false} onChange={(e) => setTyped(e.target.value)} className={input} />
        </label>
        {err && (
          <p role="alert" className="rounded-xl bg-[#FDECE8] px-3.5 py-3 text-[14px] text-adm-danger">
            {err}
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={busy} onClick={onClose} className="h-[46px] rounded-xl border-[1.5px] border-adm-line bg-white text-[14px] font-bold focus-visible:outline-2 focus-visible:outline-adm-green disabled:opacity-50">
            {t("platform.cancel")}
          </button>
          <button type="submit" disabled={!ok || busy} className="h-[46px] rounded-xl bg-adm-danger text-[14px] font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-adm-green disabled:opacity-50">
            {busy ? t("platform.masjid.del.deleting") : t("platform.masjid.del.confirm")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
