"use client";
// "Makluman daripada Masjid View" at the top of every admin page while a broadcast is active
// (_specs/95 §6.5). Loaded on open and every 10 minutes. Info: dismissible (per browser); Penting:
// amber, not dismissible until it ends.
import { useCallback, useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { useT } from "../i18n";
import { ICON, Icon } from "../shell/icons";
import { DISMISSED_KEY, addDismissed, parseMyBroadcasts, readDismissed, visibleBroadcasts, type MyBroadcast } from "./logic";

const REFRESH_MS = 10 * 60_000;

export function useBroadcasts(): MyBroadcast[] {
  const [list, setList] = useState<MyBroadcast[]>([]);
  const load = useCallback(async () => {
    // Before migration 0017 the function is missing: show nothing, never an error.
    const { data, error } = await getSupabase().rpc("my_broadcasts");
    if (!error) setList(parseMyBroadcasts(data));
  }, []);
  useEffect(() => {
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);
  return list;
}

export function BroadcastBanner() {
  const { t } = useT();
  const list = useBroadcasts();
  const [dismissed, setDismissed] = useState<string[]>([]);
  useEffect(() => {
    try {
      setDismissed(readDismissed(localStorage.getItem(DISMISSED_KEY)));
    } catch {}
  }, []);
  const shown = visibleBroadcasts(list, dismissed, Date.now());
  if (!shown.length) return null;
  const dismiss = (id: string) => {
    const next = addDismissed(dismissed, id);
    setDismissed(next);
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
    } catch {}
  };
  return (
    <div className="flex flex-col gap-2.5">
      {shown.map((b) => {
        const penting = b.level === "penting";
        return (
          <section
            key={b.id}
            role={penting ? "alert" : "status"}
            aria-labelledby={`bc-${b.id}`}
            data-broadcast={b.level}
            className={`flex gap-3 rounded-[16px] border px-4 py-3.5 text-[14px] leading-[1.5] ${penting ? "border-[#E8B44C] bg-[#FFF1D6] text-[#4A3A12]" : "border-[#C9D9EE] bg-[#EEF3FA] text-[#22364F]"}`}
          >
            <Icon d="M3 11l18-7v16L3 13v-2Z M11 14v5a2 2 0 0 1-4 0v-6" size={22} className={`mt-0.5 flex-none ${penting ? "text-[#9A6A00]" : "text-[#3E5C8A]"}`} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-[12px] font-bold uppercase tracking-[0.04em] opacity-80">
                {t(penting ? "broadcast.eyebrowPenting" : "broadcast.eyebrow")}
              </span>
              <h2 id={`bc-${b.id}`} className="text-[15px] font-extrabold break-words">{b.title}</h2>
              <p className="whitespace-pre-line break-words">{b.body}</p>
            </div>
            {!penting && (
              <button type="button" onClick={() => dismiss(b.id)} aria-label={t("broadcast.dismiss")} className="-mt-1.5 -mr-2 flex h-11 w-11 flex-none items-center justify-center rounded-full hover:bg-white/60 focus-visible:outline-2 focus-visible:outline-[#3E5C8A]">
                <Icon d={ICON.close} size={18} />
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}
