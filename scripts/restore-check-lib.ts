// Restore drill check (_specs/93-runbook.md §Restore): the row counts saved INSIDE the backup at dump
// time (counts.json, written by .github/workflows/backup.yml) against the restored copy. Pure.

export type Counts = Record<string, number>;

export interface CountRow {
  table: string;
  backup: number | null;
  restored: number | null;
  ok: boolean;
  /** Must match for the drill to pass (every public table, auth.users, storage.objects); else shown only. */
  strict: boolean;
}

/** These must exist and match (90-PRD §16.1). */
export const KEY_TABLES = ["public.organisations", "public.screens", "public.slides", "public.media", "auth.users", "storage.objects"] as const;

/**
 * Strict: every public table (our data) and the key tables. Other auth / storage tables are Supabase's
 * own bookkeeping (migration history, sign-in sessions …): a new project has its own, so they are shown
 * but do not fail the drill.
 */
const isStrict = (table: string) => table.startsWith("public.") || (KEY_TABLES as readonly string[]).includes(table);

export function compareCounts(backup: Counts, restored: Counts): { rows: CountRow[]; ok: boolean } {
  const tables = [...new Set([...Object.keys(backup), ...Object.keys(restored), ...KEY_TABLES])].sort();
  const rows = tables.map((table) => {
    const b = table in backup ? Number(backup[table]) : null;
    const r = table in restored ? Number(restored[table]) : null;
    return { table, backup: b, restored: r, ok: b !== null && r !== null && b === r, strict: isStrict(table) };
  });
  return { rows, ok: rows.every((r) => r.ok || !r.strict) };
}

export function countsTable(rows: CountRow[]): string {
  const w = Math.max(5, ...rows.map((r) => r.table.length));
  const line = (a: string, b: string, c: string, d: string) => `${a.padEnd(w)}  ${b.padStart(9)}  ${c.padStart(9)}  ${d}`;
  return [
    line("Table", "Backup", "Restored", ""),
    ...rows.map((r) => line(r.table, r.backup === null ? "–" : String(r.backup), r.restored === null ? "–" : String(r.restored), r.ok ? "OK" : r.strict ? "DIFFERENT" : "differs (Supabase's own, not checked)")),
  ].join("\n");
}
