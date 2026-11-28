// Jadual Kuliah editor extras (80-PRD §5): the one-off switch, the list of kuliah the schedule uses,
// the empty-range note, ≥ 44 px tap targets, and the defaults of a new slide.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SAMPLE_KULIAH_SCHEDULE } from "@/templates";
import { TEMPLATES, defaultFields } from "@/templates/schema";
import { LangProvider } from "../i18n";
import ms from "../i18n/ms.json";
import { JadualKuliahFields } from "./JadualKuliahFields";

const render = (fields: Record<string, unknown>, entries = SAMPLE_KULIAH_SCHEDULE, error: string | null = null) =>
  renderToStaticMarkup(
    <LangProvider>
      <JadualKuliahFields fields={fields} onChange={() => {}} entries={entries} error={error} />
    </LangProvider>,
  );

describe("JadualKuliahFields", () => {
  it("a new slide: today + 6, one-off included, 8 rows, 20 s", () => {
    expect(defaultFields("jadual_kuliah")).toMatchObject({ title: "Jadual Kuliah Mingguan", range: "7_hari", includeOneOff: true, maxRows: 8 });
    expect(TEMPLATES.jadual_kuliah.durationS).toBe(20);
  });

  it("lists every published kuliah with its pattern or date; one-off greyed when excluded", () => {
    const on = render({ includeOneOff: true });
    expect(on.match(/<li /g)).toHaveLength(SAMPLE_KULIAH_SCHEDULE.length);
    expect(on).toContain("Setiap Isnin · selepas Maghrib");
    expect(on).toContain("Isnin pertama setiap bulan".replace("Isnin", "Sabtu"));
    expect(on).toContain("Rabu, 2 Disember 2026 · 8:45 malam");
    const off = render({ includeOneOff: false });
    expect(off.match(/opacity-50/g)).toHaveLength(1);
  });

  it("no kuliah yet, a load error, loading", () => {
    expect(render({}, [])).toContain(ms.editor.jadualKuliah.none);
    expect(render({}, [], "boom")).toContain("boom");
    expect(renderToStaticMarkup(<LangProvider><JadualKuliahFields fields={{}} onChange={() => {}} entries={null} error={null} /></LangProvider>)).toContain(ms.app.loading);
  });

  it("every control is at least 44 px tall", () => {
    const out = render({});
    for (const lbl of out.match(/<label class="[^"]*"/g) ?? []) expect(lbl).toMatch(/min-h-11/);
  });
});
