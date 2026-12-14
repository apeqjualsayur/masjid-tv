// The TV keeps its own zone's bundled year file(s) for offline use (the service worker no longer
// precaches every zone): this year, and from November also next year.
import { describe, expect, it } from "vitest";
import { parseLocalDateTime } from "@/core";
import { fallbackYears, warmFallback } from "./fallback";

const at = (s: string) => parseLocalDateTime(s)!;

describe("fallbackYears", () => {
  it("this year; from 1 November (Malaysia time) also next year", () => {
    expect(fallbackYears(at("2026-10-31T23:59"))).toEqual([2026]);
    expect(fallbackYears(at("2026-11-01T00:00"))).toEqual([2026, 2027]);
    expect(fallbackYears(at("2026-12-31T23:59"))).toEqual([2026, 2027]);
    expect(fallbackYears(at("2027-01-01T00:00"))).toEqual([2027]);
  });
});

describe("warmFallback", () => {
  it("fetches the zone's files and reports which exist; a 404 or no network is not an error", async () => {
    const urls: string[] = [];
    const fake = async (url: string) => {
      urls.push(url);
      if (url.includes("2027")) return new Response("", { status: 404 });
      return new Response("{}", { status: 200 });
    };
    expect(await warmFallback("sbh01", at("2026-12-14T10:00"), fake as never)).toEqual([2026]);
    expect(urls).toEqual(["/data/SBH01-2026.json", "/data/SBH01-2027.json"]);
    const offline = async () => {
      throw new TypeError("Failed to fetch");
    };
    expect(await warmFallback("SBH01", at("2026-06-01T10:00"), offline as never)).toEqual([]);
  });
});
