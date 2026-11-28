"use client";
// The senarai_ajk slide body (80-PRD §3.3, contract rule 27), shared by every theme: the theme passes its
// colours, an accent surface for the first entry, eyebrow and heading font. 1–5 members = 1 column, 6–10
// = 2 columns (left column first, top to bottom); `highlightFirst` puts the first entry full width above
// the columns on the accent surface (fill and weight, never colour alone). All text is sized in em from
// one base: when the list does not fit (or a name is cut), the base shrinks until the smallest line would
// go under 18 px; past that, names end in "…". No shadow, blur or animation, so `lite` needs nothing else.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { TemplateLive } from "@/templates";
import { FitText } from "./roster";

export interface AjkStyle {
  ink: string;
  muted: string;
  line: string;
  /** The first entry's surface and its text colours */
  accentFill: string;
  accentInk: string;
  accentMuted: string;
  titleFont?: string;
  radius?: number;
}

export const AJK_EYEBROW = "Jawatankuasa";
/** The smallest line (position, contact) is this many em; it never goes under MIN_PX. */
const SMALL_EM = 0.6;
const MIN_PX = 18;

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Base font size (px) before shrinking: 5:4 and two columns are smaller (rule 27). */
export function ajkBasePx(area: "wide" | "tall", count: number): number {
  const two = count > 5;
  if (area === "wide") return two ? 36 : 40;
  return two ? 32 : 36;
}

const oneLine: CSSProperties = { display: "block", minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };

/**
 * One member. `stack` = position above the name (the default); `inline` = position in a narrow column
 * beside the name (one line per member), used when the stacked list does not fit at 18 px (12:5).
 */
function Entry({ m, s, lead, inline, compact, posEm }: { m: NonNullable<TemplateLive["ajk"]>["members"][number]; s: AjkStyle; lead?: boolean; inline: boolean; compact?: boolean; posEm: number }) {
  const muted = lead ? s.accentMuted : s.muted;
  const small = `${lead ? 0.64 : SMALL_EM}em`;
  const frame: CSSProperties = lead
    ? { background: s.accentFill, color: s.accentInk, borderRadius: s.radius ?? 18, padding: inline ? "0.18em 0.6em" : "0.4em 0.65em" }
    : { borderTop: `1.5px solid ${s.line}`, padding: inline ? "0.14em 0.1em" : "0.32em 0.1em 0.28em" };
  const position = (
    <span style={{ ...(inline ? { display: "block", lineHeight: 1.1, overflowWrap: "anywhere" } : oneLine), fontSize: small, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: muted }}>
      {m.position}
    </span>
  );
  const name = <span data-ajk-name style={{ ...oneLine, fontSize: lead ? (inline ? "1.2em" : "1.3em") : "1em", fontWeight: lead ? 800 : 600 }}>{m.name}</span>;
  const contact = m.contact && (
    <span data-ajk-contact style={{ ...oneLine, fontSize: small, fontWeight: 600, color: muted, fontVariantNumeric: "tabular-nums" }}>
      {m.contact}
    </span>
  );
  if (inline) {
    return (
      <div data-ajk-entry={lead ? "lead" : ""} data-ajk-inline="" style={{ display: "grid", gridTemplateColumns: `${posEm}em minmax(0, 1fr)`, columnGap: "0.6em", alignItems: "center", minWidth: 0, lineHeight: 1.15, ...frame }}>
        {position}
        {/* compact (last resort): the contact on the name's line; the name keeps its width, the contact
            (phone first) gives way and ends in "…". */}
        <div style={compact ? { display: "flex", alignItems: "baseline", columnGap: "0.6em", minWidth: 0 } : { display: "flex", flexDirection: "column", minWidth: 0 }}>
          {compact ? <span style={{ flex: "0 1 auto", minWidth: "40%", display: "flex" }}>{name}</span> : name}
          {contact && (compact ? <span style={{ flex: "1 1 0", minWidth: 0, display: "flex" }}>{contact}</span> : contact)}
        </div>
      </div>
    );
  }
  return (
    <div data-ajk-entry={lead ? "lead" : ""} style={{ display: "flex", flexDirection: "column", gap: "0.12em", minWidth: 0, lineHeight: 1.15, ...frame }}>
      {position}
      {name}
      {contact}
    </div>
  );
}

export function AjkBody({ live, s, area, eyebrow }: { live?: TemplateLive["ajk"]; s: AjkStyle; area: "wide" | "tall"; eyebrow: ReactNode }) {
  const wide = area === "wide";
  const col: CSSProperties = { display: "flex", flexDirection: "column", height: "100%", minHeight: 0, color: s.ink, gap: wide ? 14 : 18 };
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const n = live?.members.length ?? 0;
  const base = ajkBasePx(area, n);
  const [k, setK] = useState(1);
  const sig = `${JSON.stringify(live)}|${area}`;
  // 0 = stacked; 1 = inline (position beside the name) when stacked does not fit at 18 px; 2 = compact
  // (also the contact on the name's line) when even that does not fit. Never clipped in practice.
  const [layoutFor, setLayoutFor] = useState<{ sig: string; level: 0 | 1 | 2 }>({ sig, level: 0 });
  const level = layoutFor.sig === sig ? layoutFor.level : 0;
  const inlineMode = level >= 1;

  useIsoLayoutEffect(() => {
    const b = box.current;
    const el = inner.current;
    if (!b || !el) return;
    const kMin = Math.min(1, MIN_PX / (base * SMALL_EM));
    const fit = () => {
      const tall = () => el.scrollHeight > b.clientHeight + 1;
      const tooBig = () => tall() || [...el.querySelectorAll<HTMLElement>("[data-ajk-name]")].some((x) => x.scrollWidth > x.clientWidth + 1);
      let f = 1;
      el.style.fontSize = `${base}px`;
      while (f > kMin && tooBig()) {
        f = Math.max(kMin, f - 0.02);
        el.style.fontSize = `${base * f}px`;
      }
      if (tall() && level < 2) return setLayoutFor({ sig, level: (level + 1) as 1 | 2 }); // refits one level tighter
      setK(f);
    };
    fit();
    document.fonts?.ready.then(fit).catch(() => undefined);
  }, [sig, base, level]);

  if (!live) return <div style={col}>{eyebrow}</div>;
  const lead = live.highlightFirst ? live.members[0] : null;
  const rest = lead ? live.members.slice(1) : live.members;
  const cols = n > 5 ? 2 : 1;
  const rows = Math.max(1, Math.ceil(rest.length / cols));
  // Inline layout: the position column (em of the list); positions longer than it wrap to 2 lines.
  const posEm = cols === 2 ? 6.4 : 8.6;

  return (
    <div data-ajk={n} data-ajk-cols={cols} style={col}>
      {eyebrow}
      {/* Title and sesi share a line when they fit (as the roster's title and subtitle). */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: 24, rowGap: 2, flex: "none", minWidth: 0 }}>
        <div style={{ minWidth: 0, maxWidth: "100%" }}>
          <FitText text={live.title} max={wide ? 50 : 46} min={30} style={{ fontFamily: s.titleFont, fontWeight: 700, lineHeight: 1.1, letterSpacing: -1 }} />
        </div>
        {live.sesi && <div style={{ fontSize: wide ? 28 : 26, fontWeight: 700, color: s.muted, whiteSpace: "nowrap" }}>{live.sesi}</div>}
      </div>
      <div ref={box} style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
        <div ref={inner} data-ajk-layout={["stack", "inline", "compact"][level]} style={{ fontSize: base * k, display: "flex", flexDirection: "column", gap: inlineMode ? "0.25em" : "0.4em" }}>
          {lead && <Entry m={lead} s={s} lead inline={inlineMode} compact={level === 2} posEm={posEm} />}
          {rest.length > 0 && (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                gridTemplateRows: `repeat(${rows}, auto)`,
                gridAutoFlow: "column",
                columnGap: "1.1em",
              }}
            >
              {rest.map((m, i) => (
                <Entry key={i} m={m} s={s} inline={inlineMode} compact={level === 2} posEm={posEm} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
