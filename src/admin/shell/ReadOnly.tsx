"use client";
// "Lihat sebagai" (_specs/95 §8.5): one read-only boundary for every masjid page, and the amber bar.
// A disabled <fieldset> disables every button, input, select and textarea inside it (dialogs opened
// from the page included), so create/edit/delete/pair/invite controls stay visible but do nothing.
// Links keep working for moving between pages. The Supabase client refuses writes as well.
import type { ReactNode } from "react";
import { useT } from "../i18n";
import { ROUTES } from "../routing";
import { useAdmin } from "../session";

export function ReadOnlyBoundary({ readOnly, children }: { readOnly: boolean; children: ReactNode }) {
  const { t } = useT();
  return (
    <fieldset disabled={readOnly} aria-disabled={readOnly || undefined} title={readOnly ? t("viewAs.tooltip") : undefined} className="contents">
      {children}
    </fieldset>
  );
}

/** True while an owner is viewing a masjid read-only. */
export const useReadOnly = () => useAdmin().readOnly;

export function ViewAsBar() {
  const a = useAdmin();
  const { t } = useT();
  if (!a.viewAs) return null;
  return (
    <div role="status" className="fixed inset-x-0 top-0 z-[60] flex h-11 items-center justify-center gap-3 bg-[#F2B84B] px-4 text-[14px] font-bold text-[#3D2A00] shadow-[0_1px_3px_rgba(18,38,30,0.2)]">
      <span className="truncate">{t("viewAs.bar", { name: a.viewAs.shortName })}</span>
      <span aria-hidden="true">·</span>
      <button
        type="button"
        onClick={() => {
          // A full load: the URL still has ?lihat= until we leave, which would re-enter the mode.
          a.exitViewAs();
          window.location.assign(`${ROUTES.platform}?tab=masjid`);
        }}
        className="h-9 flex-none rounded-lg bg-[#3D2A00] px-3 text-[13px] font-extrabold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3D2A00]"
      >
        {t("viewAs.exit")}
      </button>
    </div>
  );
}
