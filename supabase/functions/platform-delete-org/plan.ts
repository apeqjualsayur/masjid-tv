// Pure parts of the `platform-delete-org` Edge Function (_specs/95-PRD-owner-panel.md §8.6). No Deno, no
// network, so they are unit-tested with Vitest (plan.test.ts).

export interface DeleteBody {
  org_id: string;
  confirm: string;
  delete_accounts: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The request body, or null when it is not {org_id: uuid, confirm: text, delete_accounts?: boolean}. */
export function parseBody(b: unknown): DeleteBody | null {
  if (!b || typeof b !== "object") return null;
  const o = b as Record<string, unknown>;
  if (typeof o.org_id !== "string" || !UUID.test(o.org_id)) return null;
  if (typeof o.confirm !== "string" || !o.confirm.trim() || o.confirm.length > 200) return null;
  if (o.delete_accounts !== undefined && typeof o.delete_accounts !== "boolean") return null;
  return { org_id: o.org_id.toLowerCase(), confirm: o.confirm, delete_accounts: o.delete_accounts === true };
}

/** Storage removes at most 100 paths per call. */
export function chunks<T>(list: T[], size = 100): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * Paths to remove: those the database knows (media rows, logo) that belong to this masjid's folder, plus
 * whatever is still listed under "<org_id>/". A path outside the folder is never removed.
 */
export function pathsToRemove(orgId: string, known: unknown[], listed: string[]): string[] {
  const prefix = `${orgId}/`;
  const all = [...known.filter((p): p is string => typeof p === "string"), ...listed];
  return [...new Set(all.map((p) => p.replace(/^\/+/, "")).filter((p) => p.startsWith(prefix) && !p.includes("..")))];
}

export type Bucket = "media" | "video";
export const BUCKETS: Bucket[] = ["media", "video"];
/** Same rule as src/lib/media-bucket.ts: videos (.mp4) live in bucket 'video', everything else in 'media'. */
export const bucketOf = (path: string): Bucket => (/\.mp4$/i.test(path) ? "video" : "media");

/** The known paths that belong in one bucket (the list of each bucket's folder is added separately). */
export const knownIn = (bucket: Bucket, known: unknown[]): string[] => known.filter((p): p is string => typeof p === "string" && bucketOf(p) === bucket);

/**
 * Admin accounts that may be deleted: only when asked, never a platform owner, and only when the account
 * is no longer a member of any masjid (memberships counted after the masjid is gone).
 */
export function accountsToDelete(
  admins: { user_id: string }[],
  memberships: Record<string, number>,
  ownerIds: string[],
  asked: boolean,
): { remove: string[]; kept: number } {
  if (!asked) return { remove: [], kept: 0 };
  const remove: string[] = [];
  let kept = 0;
  for (const a of admins) {
    if (ownerIds.includes(a.user_id) || (memberships[a.user_id] ?? 0) > 0) kept++;
    else remove.push(a.user_id);
  }
  return { remove, kept };
}

export type Step = "auth" | "prepare" | "storage" | "finish" | "accounts";

/** Prepare errors → HTTP status + code the app shows. */
export function prepareError(message: string): { status: number; error: string } {
  if (message.includes("confirm_mismatch")) return { status: 400, error: "confirm_mismatch" };
  if (message.includes("org_not_found")) return { status: 404, error: "org_not_found" };
  if (message.includes("not_allowed")) return { status: 403, error: "not_allowed" };
  return { status: 500, error: "prepare_failed" };
}
