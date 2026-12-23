import { describe, expect, it } from "vitest";
import { KINDS, parseReport, sameSecret } from "./ingest";

describe("ops-ingest sameSecret", () => {
  it("accepts only the exact secret", () => {
    expect(sameSecret("abc123", "abc123")).toBe(true);
    expect(sameSecret("abc124", "abc123")).toBe(false);
    expect(sameSecret("abc12", "abc123")).toBe(false);
    expect(sameSecret(null, "abc123")).toBe(false);
  });
  it("never accepts when no secret is configured", () => {
    expect(sameSecret("", "")).toBe(false);
    expect(sameSecret("x", "")).toBe(false);
  });
});

describe("ops-ingest parseReport", () => {
  it("accepts every allowed kind", () => {
    for (const kind of KINDS) expect(parseReport({ kind, ok: true, detail: { a: 1 } })).toEqual({ report: { kind, ok: true, detail: { a: 1 } } });
  });
  it("defaults a missing detail to {}", () => {
    expect(parseReport({ kind: "deploy", ok: false })).toEqual({ report: { kind: "deploy", ok: false, detail: {} } });
  });
  it("rejects unknown kinds and bad shapes", () => {
    expect(parseReport({ kind: "task_done", ok: true })).toEqual({ error: "bad_kind" });
    expect(parseReport({ kind: "deploy", ok: "true" })).toEqual({ error: "bad_ok" });
    expect(parseReport({ kind: "deploy", ok: true, detail: [1] })).toEqual({ error: "bad_detail" });
    expect(parseReport({ kind: "deploy", ok: true, detail: "x" })).toEqual({ error: "bad_detail" });
    expect(parseReport([])).toEqual({ error: "bad_body" });
    expect(parseReport(null)).toEqual({ error: "bad_body" });
  });
  it("rejects a detail near or over 4 KB", () => {
    expect(parseReport({ kind: "deploy", ok: true, detail: { s: "x".repeat(4000) } })).toEqual({ error: "detail_too_large" });
    expect("report" in parseReport({ kind: "deploy", ok: true, detail: { s: "x".repeat(3000) } })).toBe(true);
  });
});
