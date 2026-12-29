// Pure request checks for the `ops-ingest` Edge Function (_specs/90-PRD-maintenance.md §10).
// No Deno APIs here, so Vitest can test it.

export const KINDS = ["backup_db", "backup_media", "prayer_data", "e2e_prod", "deploy"] as const;
export type Kind = (typeof KINDS)[number];
export const MAX_DETAIL_BYTES = 4096;

export interface IngestReport {
  kind: Kind;
  ok: boolean;
  detail: Record<string, unknown>;
}

/** Constant-time comparison of the x-ops-secret header with the configured secret. */
export function sameSecret(given: string | null, expected: string): boolean {
  if (!given || !expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

/** Validates a parsed JSON body. Returns the report, or an error code for a 400 response. */
export function parseReport(body: unknown): { report: IngestReport } | { error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "bad_body" };
  const b = body as Record<string, unknown>;
  if (typeof b.kind !== "string" || !(KINDS as readonly string[]).includes(b.kind)) return { error: "bad_kind" };
  if (typeof b.ok !== "boolean") return { error: "bad_ok" };
  const detail = b.detail ?? {};
  if (!detail || typeof detail !== "object" || Array.isArray(detail)) return { error: "bad_detail" };
  // Same measure as the table's check (octet_length(detail::text) <= 4096), with a small margin
  // because Postgres re-serialises jsonb with spaces after ':' and ','.
  if (new TextEncoder().encode(JSON.stringify(detail)).length > MAX_DETAIL_BYTES - 512) return { error: "detail_too_large" };
  return { report: { kind: b.kind as Kind, ok: b.ok, detail: detail as Record<string, unknown> } };
}
