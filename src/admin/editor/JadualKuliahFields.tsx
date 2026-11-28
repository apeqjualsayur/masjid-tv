"use client";
// Jadual Kuliah editor extras (80-PRD §5): "Termasuk kuliah sekali" and the kuliah the schedule is built
// from (published kuliah slides of the masjid, every screen). The sessions are never typed here.
import { kuliahScheduleIsEmpty, recurrenceLabel, recurrenceOf, type KuliahEntry, type ModeConfig } from "@/core";
import type { Fields } from "@/templates/schema";
import { useT } from "../i18n";

/** Emptiness does not depend on the prayer times (a session without a known start lasts its whole day). */
const NO_DURATIONS: ModeConfig = { durations: { preAzanMin: 0, azanMin: 0, solatMin: 0, khutbahMin: 0, jumaatSolatMin: 0, showFridayInfo: false }, iqamahMin: { subuh: 0, zohor: 0, asar: 0, maghrib: 0, isyak: 0 } };

export function JadualKuliahFields({ fields, onChange, entries, error }: { fields: Fields; onChange: (f: Fields) => void; entries: KuliahEntry[] | null; error: string | null }) {
  const { t } = useT();
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return (
    <div className="flex flex-col gap-4">
      <label className="flex min-h-11 items-center gap-3 text-[15px]">
        <input type="checkbox" checked={fields.includeOneOff !== false} onChange={(e) => onChange({ ...fields, includeOneOff: e.target.checked })} className="h-5 w-5 flex-none accent-[#146C4A]" />
        <span>{t("editor.jadualKuliah.includeOneOff")}</span>
      </label>
      <section aria-labelledby="jk-list" className="flex flex-col gap-2 rounded-[14px] border border-adm-hair bg-[#F7FAF8] p-3.5">
        <h3 id="jk-list" className="text-[13px] font-extrabold tracking-[0.06em] text-adm-muted uppercase">{t("editor.jadualKuliah.listTitle")}</h3>
        {error ? (
          <p role="alert" className="text-[13px] text-adm-danger">{t("editor.jadualKuliah.loadError", { message: error })}</p>
        ) : !entries ? (
          <p className="text-[13px] text-adm-muted">{t("app.loading")}</p>
        ) : entries.length === 0 ? (
          <p className="rounded-xl bg-[#FFF4DF] px-3 py-2.5 text-[13px] leading-[1.45] text-[#6B4A12]">{t("editor.jadualKuliah.none")}</p>
        ) : (
          <ul data-jk-list className="flex flex-col">
            {entries.map((e) => {
              const rec = recurrenceOf(e.fields);
              const oneOff = !rec;
              const off = oneOff && fields.includeOneOff === false;
              return (
                <li key={e.id} className={`flex flex-col border-t border-adm-hair py-2 text-[14px] first:border-0 ${off ? "opacity-50" : ""}`}>
                  <span className="font-semibold">{str(e.fields.topic) || str(e.fields.series)}</span>
                  <span className="text-[13px] text-adm-muted">
                    {[str(e.fields.speaker), rec ? recurrenceLabel(rec) : [str(e.fields.date), str(e.fields.time)].filter(Boolean).join(" · ") || t("editor.jadualKuliah.noDate")].filter(Boolean).join(" · ")}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {entries && entries.length > 0 && kuliahScheduleIsEmpty(fields, entries, Date.now(), () => null, NO_DURATIONS) && (
          <p data-jk-empty className="rounded-xl bg-[#FFF4DF] px-3 py-2.5 text-[13px] leading-[1.45] text-[#6B4A12]">{t("editor.jadualKuliah.emptyRange")}</p>
        )}
        <p className="text-[12px] leading-[1.45] text-adm-muted">{t("editor.jadualKuliah.source")}</p>
      </section>
    </div>
  );
}
