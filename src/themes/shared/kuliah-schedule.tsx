"use client";
// The jadual_kuliah slide body (80-PRD §5.3, contract rule 28), shared by every theme: the theme passes
// its colours, a today fill, the stamp tone and the heading font. Rows are grouped under a day label;
// `bottom` 12:5 / `poster` 16:9 = Masa | Kuliah | Penceramah, `side` 5:4 = Masa | Kuliah with the
// penceramah as a muted second line. Today's rows: fill and weight; a finished session is muted. Tags
// use the NoticeStamp palettes. All text in em from one base: it shrinks until the smallest line would go
// under 18 px; if the list still does not fit, the last sessions fold into "+ N sesi lagi". Never scrolls.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { ScheduleRow, ScheduleTag } from "@/core";
import type { TemplateLive } from "@/templates";
import { STAMP_COLORS, type StampTone } from "./notice-stamp";
import { FitText } from "./roster";

export interface KuliahScheduleStyle {
  ink: string;
  muted: string;
  /** Today's marker bar and the "Hari ini" chip */
  accent: string;
  accentInk: string;
  line: string;
  /** Today's row background (on the theme's card) */
  todayFill: string;
  /** The card's tone, for the tag colours */
  tone: StampTone;
  titleFont?: string;
}

export const KULIAH_SCHEDULE_EYEBROW = "Kuliah";
const TAG_TEXT: Record<ScheduleTag, string> = { ditangguhkan: "Ditangguhkan", dibatalkan: "Dibatalkan", tarikh_baru: "Tarikh baru" };
/** The smallest text (≈ time, tags) in em; it never goes under MIN_PX. */
const SMALL_EM = 0.72;
const MIN_PX = 18;

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
const oneLine: CSSProperties = { display: "block", minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };

/** Base font size (px) before shrinking. */
export const scheduleBasePx = (area: "wide" | "tall") => (area === "wide" ? 32 : 30);

function Tag({ tag, s }: { tag: ScheduleTag; s: KuliahScheduleStyle }) {
  const c = tag === "dibatalkan" ? STAMP_COLORS.batal[s.tone] : tag === "ditangguhkan" ? STAMP_COLORS.tangguh[s.tone] : null;
  return (
    <span
      data-schedule-tag={tag}
      style={{
        flex: "none",
        fontSize: `${SMALL_EM}em`,
        fontWeight: 800,
        letterSpacing: "0.04em",
        textTransform: "uppercase",
        padding: "0.1em 0.5em",
        borderRadius: 999,
        lineHeight: 1.3,
        whiteSpace: "nowrap",
        ...(c ? { background: c.badge, color: c.badgeInk } : { border: `2px solid ${s.accent}`, color: s.ink }),
      }}
    >
      {TAG_TEXT[tag]}
    </span>
  );
}

/** The day label: "Hari ini" chip for today, else "Isnin, 30 Nov". */
function DayLabel({ label, today, s }: { label: string; today: boolean; s: KuliahScheduleStyle }) {
  return today ? (
    <span style={{ alignSelf: "flex-start", background: s.accent, color: s.accentInk, borderRadius: 999, padding: "0.05em 0.55em", letterSpacing: "0.04em", whiteSpace: "nowrap" }}>Hari ini</span>
  ) : (
    <span style={{ ...oneLine }}>{label}</span>
  );
}

/**
 * One session. 12:5: one line per row, the day label in its own first column (on the day's first row
 * only) and "≈ 7:42 malam" after the time. 5:4: Masa (time over ≈) | Kuliah (topic over penceramah).
 */
function Row({ r, s, today, wide, day, dayStart }: { r: ScheduleRow; s: KuliahScheduleStyle; today: boolean; wide: boolean; day?: { label: string }; dayStart: boolean }) {
  const color = r.finished ? s.muted : s.ink;
  const cell: CSSProperties = {
    display: "flex",
    flexDirection: wide ? "row" : "column",
    alignItems: wide ? "baseline" : undefined,
    justifyContent: "center",
    minWidth: 0,
    padding: wide ? "0.16em 0.45em" : "0.22em 0.45em",
    borderTop: wide && !dayStart ? `1px solid ${s.line}` : `1.5px solid ${s.line}`,
    background: today ? s.todayFill : "transparent",
    fontWeight: today ? 700 : 500,
    color,
    lineHeight: 1.15,
  };
  if (wide) cell.justifyContent = "flex-start";
  const topic = (
    <span style={{ display: "flex", alignItems: "center", gap: "0.4em", minWidth: 0 }}>
      <span data-schedule-topic style={{ ...oneLine, fontWeight: today ? 800 : 600, textDecoration: r.tag === "dibatalkan" ? "line-through" : undefined }}>{r.topic}</span>
      {r.tag && <Tag tag={r.tag} s={s} />}
    </span>
  );
  const approx = r.approx && (
    <span data-approx style={{ fontSize: `${SMALL_EM}em`, fontWeight: 600, color: s.muted, whiteSpace: "nowrap", ...(wide ? { marginLeft: "0.5em", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 } : {}) }}>{r.approx}</span>
  );
  const bar = today ? { boxShadow: `inset 0.2em 0 0 ${s.accent}` } : {};
  return (
    <div role="row" data-schedule-row={r.finished ? "finished" : ""} data-today={today ? "" : undefined} style={{ display: "contents" }}>
      {wide && (
        <div role="cell" data-schedule-day={dayStart ? "" : undefined} style={{ ...cell, ...bar, fontSize: "0.8em", fontWeight: 800, color: today ? s.ink : s.muted, alignItems: "center" }}>
          {dayStart && day && <DayLabel label={day.label} today={today} s={s} />}
        </div>
      )}
      <div role="cell" style={{ ...cell, ...(wide ? {} : bar) }}>
        <span style={{ fontVariantNumeric: "tabular-nums", ...(wide ? { whiteSpace: "nowrap", flex: "none" } : { overflowWrap: "anywhere" }) }}>{r.time}</span>
        {approx}
      </div>
      <div role="cell" style={cell}>
        {topic}
        {!wide && r.speaker && <span data-schedule-speaker style={{ ...oneLine, fontSize: "0.8em", color: s.muted, fontWeight: 500 }}>{r.speaker}</span>}
      </div>
      {wide && (
        <div role="cell" style={cell}>
          <span data-schedule-speaker style={oneLine}>{r.speaker}</span>
        </div>
      )}
    </div>
  );
}

export function KuliahScheduleBody({ live, s, area, eyebrow }: { live?: TemplateLive["kuliahSchedule"]; s: KuliahScheduleStyle; area: "wide" | "tall"; eyebrow: ReactNode }) {
  const wide = area === "wide";
  const col: CSSProperties = { display: "flex", flexDirection: "column", height: "100%", minHeight: 0, color: s.ink, gap: wide ? 14 : 18 };
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const base = scheduleBasePx(area);
  const all = live ? live.days.reduce((n, d) => n + d.rows.length, 0) : 0;
  const sig = `${JSON.stringify(live)}|${area}`;
  const [k, setK] = useState(1);
  // How many session rows fit; the rest fold into "+ N sesi lagi".
  const [capFor, setCapFor] = useState<{ sig: string; cap: number }>({ sig, cap: all });
  const cap = capFor.sig === sig ? capFor.cap : all;

  useIsoLayoutEffect(() => {
    const b = box.current;
    const el = inner.current;
    if (!b || !el) return;
    const kMin = Math.min(1, MIN_PX / (base * SMALL_EM));
    const fit = () => {
      const tall = () => el.scrollHeight > b.clientHeight + 1;
      let f = 1;
      el.style.fontSize = `${base}px`;
      while (f > kMin && tall()) {
        f = Math.max(kMin, f - 0.02);
        el.style.fontSize = `${base * f}px`;
      }
      if (tall() && cap > 1) return setCapFor({ sig, cap: cap - 1 });
      setK(f);
    };
    fit();
    document.fonts?.ready.then(fit).catch(() => undefined);
  }, [sig, base, cap]);

  if (!live) return <div style={col}>{eyebrow}</div>;
  const days: typeof live.days = [];
  let left = cap;
  for (const d of live.days) {
    if (left <= 0) break;
    const rows = d.rows.slice(0, left);
    left -= rows.length;
    days.push({ ...d, rows });
  }
  const more = live.more + (all - Math.min(all, cap));
  const head: CSSProperties = { fontSize: `${SMALL_EM}em`, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: s.muted, padding: "0 0.6em 0.3em" };
  const span: CSSProperties = { gridColumn: "1 / -1" };

  return (
    <div data-kuliah-schedule={all} style={col}>
      {eyebrow}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: 24, rowGap: 2, flex: "none", minWidth: 0 }}>
        <div style={{ minWidth: 0, maxWidth: "100%" }}>
          <FitText text={live.title} max={wide ? 50 : 46} min={30} style={{ fontFamily: s.titleFont, fontWeight: 700, lineHeight: 1.1, letterSpacing: -1 }} />
        </div>
        <div style={{ fontSize: wide ? 28 : 26, fontWeight: 700, color: s.muted, whiteSpace: "nowrap" }}>{live.range}</div>
      </div>
      <div ref={box} style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
        <div
          ref={inner}
          role="table"
          style={{
            fontSize: base * k,
            display: "grid",
            gridTemplateColumns: wide ? "minmax(0, 6.6em) minmax(0, 12.5em) minmax(0, 1.5fr) minmax(0, 1fr)" : "minmax(0, 8.6em) minmax(0, 1fr)",
            alignContent: "start",
          }}
        >
          {wide && <div role="columnheader" style={head}>Hari</div>}
          <div role="columnheader" style={head}>Masa</div>
          <div role="columnheader" style={head}>Kuliah</div>
          {wide && <div role="columnheader" style={head}>Penceramah</div>}
          {days.map((d) => (
            <div key={d.date} role="rowgroup" data-schedule-date={d.date} style={{ display: "contents" }}>
              {!wide && (
                <div role="row" data-schedule-day="" style={{ ...span, display: "flex", alignItems: "center", gap: "0.5em", padding: "0.35em 0.45em 0.15em", fontSize: "0.8em", fontWeight: 800, color: d.today ? s.ink : s.muted }}>
                  <DayLabel label={d.label} today={d.today} s={s} />
                  {d.today && <span>{d.label}</span>}
                </div>
              )}
              {d.rows.map((r, i) => (
                <Row key={r.key} r={r} s={s} today={d.today} wide={wide} day={d} dayStart={i === 0} />
              ))}
            </div>
          ))}
          {more > 0 && (
            <div data-schedule-more style={{ ...span, padding: "0.3em 0.45em", borderTop: `1.5px solid ${s.line}`, fontSize: "0.8em", fontWeight: 700, color: s.muted }}>
              + {more} sesi lagi
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
