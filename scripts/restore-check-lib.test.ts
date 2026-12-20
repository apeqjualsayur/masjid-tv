import { describe, expect, it } from "vitest";
import { compareCounts, countsTable } from "./restore-check-lib";

const backup = { "public.organisations": 31, "public.screens": 40, "public.slides": 120, "public.media": 55, "auth.users": 47, "storage.objects": 55, "public.usage_daily": 900 };

describe("compareCounts", () => {
  it("a complete restore matches every table", () => {
    const r = compareCounts(backup, { ...backup });
    expect(r.ok).toBe(true);
    expect(r.rows).toHaveLength(7);
  });

  it("a different count, a missing table and a missing key table fail", () => {
    const restored: Record<string, number> = { ...backup, "public.slides": 119 };
    delete restored["public.usage_daily"];
    const r = compareCounts(backup, restored);
    expect(r.ok).toBe(false);
    expect(r.rows.find((x) => x.table === "public.slides")).toMatchObject({ backup: 120, restored: 119, ok: false });
    expect(r.rows.find((x) => x.table === "public.usage_daily")).toMatchObject({ restored: null, ok: false });
    const noUsers = { ...backup } as Record<string, number>;
    delete noUsers["auth.users"];
    expect(compareCounts(noUsers, noUsers).rows.find((x) => x.table === "auth.users")?.ok).toBe(false); // must exist
  });

  it("Supabase's own auth / storage bookkeeping may differ in a new project; our data may not", () => {
    const b = { ...backup, "auth.schema_migrations": 85, "storage.migrations": 84, "storage.objects": 108 };
    const fresh = { ...b, "auth.schema_migrations": 86, "auth.sessions": 0, "storage.migrations": 85 };
    expect(compareCounts(b, fresh).ok).toBe(true);
    expect(compareCounts(b, { ...fresh, "storage.objects": 0 }).ok).toBe(false);
    expect(countsTable(compareCounts(b, fresh).rows)).toMatch(/auth\.schema_migrations\s+85\s+86\s+differs \(Supabase's own, not checked\)/);
  });

  it("prints a readable table", () => {
    const t = countsTable(compareCounts(backup, { ...backup, "public.media": 54 }).rows);
    expect(t).toMatch(/public\.media\s+55\s+54\s+DIFFERENT/);
    expect(t).toMatch(/public\.screens\s+40\s+40\s+OK/);
  });
});
