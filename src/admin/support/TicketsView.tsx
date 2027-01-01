"use client";
// Tiket saya (_specs/95 §6.3): this account's tickets (my_tickets, last 50) with status and the owner's
// reply, plus "Lapor masalah". Also for accounts whose masjid is still pending.
import { useCallback, useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { useT } from "../i18n";
import { pill, primaryBtn } from "../usage/ui";
import { STATUS_TONE, type MyTicket } from "./logic";
import { ReportButton } from "./ReportSheet";

const card = "rounded-[18px] bg-adm-card shadow-[0_1px_3px_rgba(18,38,30,0.08)]";

export function TicketsView() {
  const { t, locale } = useT();
  const [list, setList] = useState<MyTicket[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error: e } = await getSupabase().rpc("my_tickets");
    if (e) setError(e.message);
    else {
      setError(null);
      setList((data ?? []) as MyTicket[]);
    }
  }, []);
  useEffect(() => {
    load();
    // The owner's reply shows up without a reload.
    const again = () => {
      if (document.visibilityState === "visible") load();
    };
    const timer = setInterval(again, 60_000);
    document.addEventListener("visibilitychange", again);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, [load]);

  const fmt = (iso: string) => new Date(iso).toLocaleString(locale, { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

  return (
    <div className="flex flex-col gap-4 lg:max-w-[720px]">
      <p className="text-[14px] leading-[1.55] text-adm-muted">{t("support.ticketsIntro")}</p>
      <ReportButton className={`${primaryBtn} flex items-center justify-center gap-2 self-start`} onSent={load} />
      {error ? (
        <p role="alert" className="rounded-xl bg-[#FDECE8] px-4 py-3 text-[14px] text-adm-danger">
          {t("support.loadError", { message: error })}
        </p>
      ) : !list ? (
        <p className={`${card} p-4 text-[14px] text-adm-muted`}>{t("app.loading")}</p>
      ) : list.length === 0 ? (
        <p className={`${card} p-4 text-[14px] text-adm-muted`}>{t("support.none")}</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {list.map((x) => (
            <li key={x.id} className={`${card} flex flex-col gap-2 p-4`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[14px] font-extrabold tabular-nums">{x.ref}</span>
                <span className={`rounded-full px-2.5 py-1 text-[12px] font-extrabold ${pill[STATUS_TONE[x.status]]}`}>{t(`support.status.${x.status}`)}</span>
                <span className="text-[13px] text-adm-muted">{t(`support.cat.${x.category}`)}</span>
                <span className="ml-auto text-[12px] font-bold text-adm-muted">{fmt(x.created_at)}</span>
              </div>
              <p className="text-[15px] leading-[1.5] break-words whitespace-pre-wrap">{x.message}</p>
              {x.owner_reply && (
                <div className="flex flex-col gap-1 rounded-xl bg-adm-soft px-3.5 py-3">
                  <span className="text-[12px] font-extrabold text-adm-green-dark">
                    {t("support.reply")}
                    {x.replied_at ? ` · ${fmt(x.replied_at)}` : ""}
                  </span>
                  <p className="text-[14px] leading-[1.5] break-words whitespace-pre-wrap">{x.owner_reply}</p>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
