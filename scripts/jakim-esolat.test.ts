// JAKIM e-Solat reader: shape conversion and the same checks as the app (no network).
import { describe, expect, it, vi } from "vitest";
import { localToEpoch } from "@/core";
import { esolatToApiShape, fetchEsolatMonth } from "./jakim-esolat";

// as e-Solat writes them: Malay month names, "Ogos" with four letters
const MON = ["Jan", "Feb", "Mac", "Apr", "Mei", "Jun", "Jul", "Ogos", "Sep", "Okt", "Nov", "Dis"];
/** A JAKIM answer for a whole month (the real field names and formats). */
function esolatMonth(year: number, month: number, edit?: (row: Record<string, string>, day: number) => void) {
  const n = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    status: "OK!",
    zone: "SGR01",
    prayerTime: Array.from({ length: n }, (_, i) => {
      const row: Record<string, string> = {
        hijri: "1448-07-22", date: `${String(i + 1).padStart(2, "0")}-${MON[month - 1]}-${year}`, day: "Friday",
        imsak: "05:56:00", fajr: "06:06:00", syuruk: "07:18:00", dhuha: "07:43:00", dhuhr: "13:20:00", asr: "16:42:00", maghrib: "19:16:00", isha: "20:31:00",
      };
      edit?.(row, i + 1);
      return row;
    }),
  };
}
const answer = (body: unknown, status = 200) => async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

describe("e-Solat → app format", () => {
  it("parses a month with the app's own parser (clock strings → epoch ms, Hijri kept)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const m = await fetchEsolatMonth("sgr01", 2027, 1, answer(esolatMonth(2027, 1)) as never);
    expect(m.zone).toBe("SGR01");
    expect(m.days).toHaveLength(31);
    expect(m.days[0]).toMatchObject({ date: "2027-01-01", hijri: "1448-07-22" });
    expect(m.days[0].times.subuh).toBe(localToEpoch(2027, 1, 1, 6, 6));
    expect(m.days[30].times.isyak).toBe(localToEpoch(2027, 1, 31, 20, 31));
  });

  it("reads Malay month names (Mac, Mei, Ogos, Okt, Dis) and English ones", () => {
    for (const month of [3, 5, 8, 10, 12]) expect(esolatToApiShape(esolatMonth(2027, month), "SGR01", 2027, month).prayers.length).toBeGreaterThanOrEqual(30);
    const en = esolatMonth(2027, 3, (r) => (r.date = r.date.replace("Mac", "Mar")));
    expect(esolatToApiShape(en, "SGR01", 2027, 3).prayers).toHaveLength(31);
  });

  it("drops rows of another month, so a wrong date fails the month instead of shifting days", () => {
    const raw = esolatMonth(2027, 1, (r, d) => d === 5 && (r.date = "05-Feb-2027"));
    expect(esolatToApiShape(raw, "SGR01", 2027, 1).prayers).toHaveLength(30);
  });

  it("not published (HTML error page), HTTP errors and broken data are errors", async () => {
    await expect(fetchEsolatMonth("SGR01", 2028, 1, answer("<pre><div id=\"content\">error</div>") as never)).rejects.toThrow(/not published/);
    await expect(fetchEsolatMonth("SGR01", 2027, 1, answer("", 503) as never)).rejects.toThrow(/HTTP 503/);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = esolatMonth(2027, 5, (r, d) => d === 20 && (r.maghrib = "06:28:00"));
    await expect(fetchEsolatMonth("SGR01", 2027, 5, answer(broken) as never)).rejects.toThrow(/validation/);
  });

  it("Imsak = Subuh (as JAKIM publishes for PLS01 2027) is repaired like waktusolat data", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const raw = esolatMonth(2027, 1, (r) => (r.imsak = r.fajr));
    const m = await fetchEsolatMonth("PLS01", 2027, 1, answer({ ...raw, zone: "PLS01" }) as never);
    expect(m.days[0].times.imsak).toBe(localToEpoch(2027, 1, 1, 5, 56));
  });
});
