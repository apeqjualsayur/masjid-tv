"use client";
// The built-in "sistem" slide: a broadcast from Masjid View to masjids (_specs/95-PRD-owner-panel.md
// §6.5), shared by every theme. The theme passes its colours and its own eyebrow label. No prayer logic,
// no animation (lite needs nothing different), no decoration of its own.
import type { CSSProperties, ReactNode } from "react";
import type { SistemFields } from "@/templates";

export interface SistemStyle {
  ink: string;
  muted: string;
  /** The "Penting" pill and the rule beside the message */
  accent: string;
  line: string;
  titleFont?: string;
  center?: boolean;
}

export const SISTEM_EYEBROW = "Makluman daripada Masjid View";

/** area "wide" = the 12:5 bottom card; "tall" = the 5:4 side card (also scaled up for the poster layout). */
export function SistemBody({ fields, s, area, eyebrow }: { fields: SistemFields; s: SistemStyle; area: "wide" | "tall"; eyebrow: ReactNode }) {
  const wide = area === "wide";
  const penting = fields.level === "penting";
  const col: CSSProperties = {
    display: "flex", flexDirection: "column", height: "100%", minHeight: 0, color: s.ink, gap: wide ? 26 : 30,
    alignItems: s.center ? "center" : "stretch", textAlign: s.center ? "center" : "left",
  };
  const titlePx = wide ? (fields.title.length > 40 ? 64 : 80) : fields.title.length > 40 ? 60 : 72;
  const bodyPx = wide ? (fields.body.length > 180 ? 32 : 38) : fields.body.length > 180 ? 32 : 36;
  return (
    <div data-sistem={fields.level} style={col}>
      <div style={{ display: "flex", alignItems: "center", gap: 18, flexWrap: "wrap", justifyContent: s.center ? "center" : "flex-start" }}>
        {eyebrow}
        {penting && (
          <span style={{ display: "inline-block", padding: "4px 16px", borderRadius: 999, background: s.accent, color: "#FFFFFF", fontSize: 22, fontWeight: 800, letterSpacing: "0.06em", lineHeight: 1.3 }}>
            PENTING
          </span>
        )}
      </div>
      <div style={{ fontFamily: s.titleFont, fontSize: titlePx, fontWeight: 700, lineHeight: 1.08, letterSpacing: -titlePx / 40, overflowWrap: "anywhere" }}>{fields.title}</div>
      <div
        style={{
          fontSize: bodyPx, fontWeight: 500, lineHeight: 1.45, color: s.muted, maxWidth: 1400, overflowWrap: "anywhere", whiteSpace: "pre-line",
          ...(s.center ? {} : { borderLeft: `6px solid ${penting ? s.accent : s.line}`, paddingLeft: 28 }),
        }}
      >
        {fields.body}
      </div>
    </div>
  );
}
