"use client";
// Senarai AJK editor (80-PRD §3.2): member rows (drag handle + ↑/↓, delete, "7/10"), Gelaran ▾ + Nama,
// Jawatan (suggestions, free text allowed), a collapsed "+ Maklumat hubungan" with Telefon, Emel and
// "Papar di TV", the PDPA consent box (saving is blocked until it is ticked while any contact exists),
// "Serlahkan ahli pertama" and the long-name warning. Rules: validateAjk (= the DB check valid_ajk).
import { useState, type DragEvent } from "react";
import { AJK_LIMITS, AJK_MAX_MEMBERS, AJK_MEMBER_TITLES, AJK_POSITIONS, ajkContactsCrowded, ajkHasContact, ajkNamesTooLong, memberHasContact, type AjkErrorCode, type AjkMember } from "@/core";
import type { Fields } from "@/templates/schema";
import { useT } from "../i18n";
import { ICON, Icon } from "../shell/icons";

const label = "text-[13px] font-bold text-[#3A4E45]";
const box = "min-w-0 rounded-xl border bg-white px-3 text-[16px] text-adm-ink focus-visible:outline-2 focus-visible:outline-adm-green";
const iconBtn = "flex h-11 w-11 flex-none items-center justify-center rounded-xl text-adm-muted hover:bg-adm-hair disabled:opacity-30";

export function AjkFields({ fields, onChange, errors }: { fields: Fields; onChange: (f: Fields) => void; errors: Record<string, AjkErrorCode> }) {
  const { t } = useT();
  const members: AjkMember[] = Array.isArray(fields.members) ? (fields.members as AjkMember[]) : [];
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const full = members.length >= AJK_MAX_MEMBERS;
  const contact = ajkHasContact(fields);
  const consent = Boolean(fields.contactConsent && typeof fields.contactConsent === "object");

  const setMembers = (next: AjkMember[]) => onChange({ ...fields, members: next });
  const update = (i: number, patch: Partial<AjkMember>) => {
    const m = { ...members[i], ...patch };
    for (const k of Object.keys(patch) as (keyof AjkMember)[]) if (patch[k] === "" || patch[k] === undefined) delete m[k];
    setMembers(members.map((x, j) => (j === i ? m : x)));
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= members.length || from === to) return;
    const next = [...members];
    const [m] = next.splice(from, 1);
    next.splice(to, 0, m);
    setMembers(next);
    // keep the open contact sections with their rows
    setOpen((o) => {
      const flags = members.map((_, j) => Boolean(o[j]));
      const [f] = flags.splice(from, 1);
      flags.splice(to, 0, f);
      return Object.fromEntries(flags.map((v, j) => [j, v]));
    });
  };
  const remove = (i: number) => {
    setMembers(members.filter((_, j) => j !== i));
    setOpen((o) => Object.fromEntries(Object.entries(o).filter(([k]) => Number(k) !== i).map(([k, v]) => [Number(k) > i ? Number(k) - 1 : Number(k), v])));
  };
  const add = () => !full && setMembers([...members, { name: "", position: "" }]);
  const setConsent = (on: boolean) => {
    const out = { ...fields };
    if (on) out.contactConsent = { at: new Date().toISOString() };
    else delete out.contactConsent;
    onChange(out);
  };

  const err = (path: string) => {
    const e = errors[path];
    return e ? <p role="alert" className="text-[13px] font-semibold text-adm-danger">{t(`editor.ajk.err.${e}`, { max: AJK_MAX_MEMBERS })}</p> : null;
  };
  const bd = (path: string) => (errors[path] ? "border-adm-danger" : "border-adm-line");
  const onDrop = (to: number) => (e: DragEvent) => {
    e.preventDefault();
    if (dragFrom !== null) move(dragFrom, to);
    setDragFrom(null);
  };

  return (
    <div data-ajk-editor className="flex flex-col gap-4">
      <label className="flex min-h-11 items-center gap-3 text-[15px]">
        <input type="checkbox" checked={fields.highlightFirst !== false} onChange={(e) => onChange({ ...fields, highlightFirst: e.target.checked })} className="h-5 w-5 flex-none accent-[#146C4A]" />
        <span>{t("editor.ajk.highlightFirst")}</span>
      </label>

      <div className="flex items-baseline justify-between gap-3">
        <h3 className={label}>{t("editor.ajk.members")}</h3>
        <span data-ajk-count className="text-[13px] font-bold text-adm-muted" aria-live="polite">{t("editor.ajk.count", { n: members.length, max: AJK_MAX_MEMBERS })}</span>
      </div>
      {err("members")}

      <datalist id="ajk-positions">
        {AJK_POSITIONS.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>

      <ol className="flex flex-col gap-3">
        {members.map((m, i) => {
          const p = `members.${i}`;
          const titles = m.title && !(AJK_MEMBER_TITLES as readonly string[]).includes(m.title) ? [m.title, ...AJK_MEMBER_TITLES] : AJK_MEMBER_TITLES;
          const showContactFields = open[i] || memberHasContact(m) || Boolean(errors[`${p}.phone`] || errors[`${p}.email`]);
          return (
            <li
              key={i}
              data-ajk-row={i}
              onDragOver={(e) => dragFrom !== null && e.preventDefault()}
              onDrop={onDrop(i)}
              className={`flex flex-col gap-3 rounded-[14px] border p-3 ${dragFrom === i ? "border-adm-green bg-adm-soft" : "border-adm-hair bg-white"}`}
            >
              <div className="flex items-center gap-1">
                <span
                  draggable
                  onDragStart={(e) => {
                    setDragFrom(i);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => setDragFrom(null)}
                  aria-hidden="true"
                  title={t("editor.ajk.drag")}
                  className="flex h-11 w-8 flex-none cursor-grab items-center justify-center text-adm-muted"
                >
                  <Icon d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" size={20} />
                </span>
                <span className="text-[14px] font-extrabold">{i + 1}.</span>
                <span className="min-w-0 flex-1 truncate text-[14px] text-adm-muted">{m.position || t("editor.ajk.newMember")}</span>
                <button type="button" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={t("editor.ajk.up", { n: i + 1 })} className={iconBtn}>
                  <Icon d="M12 19V5M6 11l6-6 6 6" size={20} />
                </button>
                <button type="button" onClick={() => move(i, i + 1)} disabled={i === members.length - 1} aria-label={t("editor.ajk.down", { n: i + 1 })} className={iconBtn}>
                  <Icon d="M12 5v14M6 13l6 6 6-6" size={20} />
                </button>
                <button type="button" onClick={() => remove(i)} disabled={members.length <= 1} aria-label={t("editor.ajk.remove", { n: i + 1 })} className={`${iconBtn} hover:text-adm-danger`}>
                  <Icon d={ICON.close} size={20} />
                </button>
              </div>

              <div className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)] gap-2">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={`ajk-${i}-title`} className={label}>{t("editor.ajk.title")}</label>
                  <select id={`ajk-${i}-title`} value={m.title ?? ""} onChange={(e) => update(i, { title: e.target.value })} className={`${box} ${bd(`${p}.title`)} h-12 w-full`}>
                    <option value="">{t("editor.ajk.noTitle")}</option>
                    {titles.map((x) => (
                      <option key={x} value={x}>{x}</option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={`ajk-${i}-name`} className={label}>{t("editor.ajk.name")}</label>
                  <input id={`ajk-${i}-name`} value={m.name ?? ""} maxLength={AJK_LIMITS.name} onChange={(e) => update(i, { name: e.target.value })} aria-invalid={Boolean(errors[`${p}.name`])} className={`${box} ${bd(`${p}.name`)} h-12 w-full`} />
                </div>
              </div>
              {err(`${p}.name`)}
              {err(`${p}.title`)}

              <div className="flex flex-col gap-1.5">
                <label htmlFor={`ajk-${i}-position`} className={label}>{t("editor.ajk.position")}</label>
                <input id={`ajk-${i}-position`} list="ajk-positions" value={m.position ?? ""} maxLength={AJK_LIMITS.position} placeholder={t("editor.ajk.positionPlaceholder")} onChange={(e) => update(i, { position: e.target.value })} aria-invalid={Boolean(errors[`${p}.position`])} className={`${box} ${bd(`${p}.position`)} h-12 w-full`} />
                {err(`${p}.position`)}
              </div>

              {!showContactFields ? (
                <button type="button" onClick={() => setOpen((o) => ({ ...o, [i]: true }))} aria-expanded="false" className="flex min-h-11 items-center self-start px-1 text-[14px] font-bold text-adm-green">
                  {t("editor.ajk.addContact")}
                </button>
              ) : (
                <fieldset className="flex flex-col gap-3 rounded-xl bg-adm-ground p-3">
                  <legend className="sr-only">{t("editor.ajk.contact")}</legend>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor={`ajk-${i}-phone`} className={label}>{t("editor.ajk.phone")}</label>
                      <input id={`ajk-${i}-phone`} type="tel" inputMode="tel" autoComplete="off" value={m.phone ?? ""} maxLength={20} placeholder="012-345 6789" onChange={(e) => update(i, { phone: e.target.value })} aria-invalid={Boolean(errors[`${p}.phone`])} className={`${box} ${bd(`${p}.phone`)} h-12 w-full`} />
                      {err(`${p}.phone`)}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor={`ajk-${i}-email`} className={label}>{t("editor.ajk.email")}</label>
                      <input id={`ajk-${i}-email`} type="email" inputMode="email" autoComplete="off" value={m.email ?? ""} maxLength={AJK_LIMITS.email} onChange={(e) => update(i, { email: e.target.value })} aria-invalid={Boolean(errors[`${p}.email`])} className={`${box} ${bd(`${p}.email`)} h-12 w-full`} />
                      {err(`${p}.email`)}
                    </div>
                  </div>
                  <label className="flex min-h-11 items-center justify-between gap-3 text-[15px]">
                    <span>{t("editor.ajk.showOnTv")}</span>
                    <input type="checkbox" role="switch" checked={m.showContact === true} onChange={(e) => update(i, { showContact: e.target.checked || undefined })} className="h-6 w-6 flex-none accent-[#146C4A]" />
                  </label>
                </fieldset>
              )}
            </li>
          );
        })}
      </ol>

      <button type="button" onClick={add} disabled={full} className="flex h-11 items-center justify-center gap-1.5 self-start rounded-xl border-[1.5px] border-adm-green bg-white px-4 text-[14px] font-bold text-adm-green disabled:opacity-40">
        <Icon d="M12 5v14M5 12h14" size={18} />
        {t("editor.ajk.add")}
      </button>
      {full && <p className="text-[13px] text-adm-muted">{t("editor.ajk.full", { max: AJK_MAX_MEMBERS })}</p>}

      {ajkNamesTooLong(fields) && <p data-ajk-overflow className="rounded-xl bg-[#FFF4DF] px-3.5 py-3 text-[13px] leading-[1.5] text-[#6B4A12]">{t("editor.ajk.overflow")}</p>}
      {ajkContactsCrowded(fields) && <p data-ajk-overflow-contacts className="rounded-xl bg-[#FFF4DF] px-3.5 py-3 text-[13px] leading-[1.5] text-[#6B4A12]">{t("editor.ajk.overflowContacts")}</p>}

      <p className="text-[13px] leading-[1.5] text-adm-muted">{t("editor.ajk.pdpa")}</p>
      {contact && (
        <div data-ajk-consent className={`flex flex-col gap-1.5 rounded-xl border-[1.5px] p-3 ${errors.contactConsent ? "border-adm-danger bg-[#FDECE8]" : "border-[#E5C88F] bg-[#FFF8EA]"}`}>
          <label className="flex min-h-11 items-start gap-3 text-[15px] leading-[1.45]">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} aria-invalid={Boolean(errors.contactConsent)} className="mt-0.5 h-5 w-5 flex-none accent-[#146C4A]" />
            <span>{t("editor.ajk.consent")}</span>
          </label>
          {!consent && <p className="text-[13px] font-semibold text-[#6B4A12]">{t("editor.ajk.consentNeeded")}</p>}
        </div>
      )}
    </div>
  );
}
