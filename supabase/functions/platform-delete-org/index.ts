// Supabase Edge Function `platform-delete-org` (Deno), _specs/95-PRD-owner-panel.md §8.6 (PDPA deletion).
//   POST { "org_id": "<uuid>", "confirm": "<short name>", "delete_accounts": false }
//   1. platform_delete_org_prepare(org, confirm) AS THE CALLER (their JWT): proves they are a platform owner,
//      checks the typed short name, returns the media paths, admins and counts.
//   2. Service role: removes those paths and anything still under "<org_id>/" from buckets media and video
//      (videos, migration 0020), 100 at a time.
//   3. Service role: platform_delete_org_finish(org, actor) writes org.purge and deletes the masjid (cascade).
//   4. If delete_accounts: deletes each former admin's auth user, only if they are no longer in any masjid
//      and are not a platform owner.
// If anything fails before step 3, nothing is deleted from the database; the answer says which step failed.
// Storage files removed in step 2 cannot be restored (the backups keep them for 90 days).
// Deployed with --no-verify-jwt so the browser's CORS preflight works; the caller's JWT is checked here.
// Never logs e-mails or tokens.
import { createClient } from "npm:@supabase/supabase-js@2";
import { BUCKETS, accountsToDelete, chunks, knownIn, parseBody, pathsToRemove, prepareError, type Bucket, type Step } from "./plan.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const fail = (status: number, step: Step, error: string) => json(status, { deleted: false, step, error });

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };

/** Every object path under a folder (Storage list is one level; folders come back without an id). */
async function listAll(admin: ReturnType<typeof createClient>, bucket: Bucket, folder: string, depth = 0): Promise<string[]> {
  if (depth > 4) return [];
  const out: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.storage.from(bucket).list(folder, { limit: 1000, offset });
    if (error) throw new Error(`list: ${error.message}`);
    for (const e of data ?? []) {
      const path = `${folder}/${e.name}`;
      if (e.id === null) out.push(...(await listAll(admin, bucket, path, depth + 1)));
      else out.push(path);
    }
    if (!data || data.length < 1000) break;
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return fail(401, "auth", "not_signed_in");
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, opts);
  const { data: who, error: authError } = await admin.auth.getUser(token);
  if (authError || !who.user) return fail(401, "auth", "not_signed_in");

  let body;
  try {
    body = parseBody(await req.json());
  } catch {
    body = null;
  }
  if (!body) return fail(400, "auth", "bad_request");

  // 1. Prepare as the caller: their JWT, so require_platform_admin() checks them, not the service role.
  const asCaller = createClient(SUPABASE_URL, ANON_KEY, { ...opts, global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data: plan, error: prepErr } = await asCaller.rpc("platform_delete_org_prepare", { p_org: body.org_id, p_confirm: body.confirm });
  if (prepErr || !plan) {
    const e = prepareError(prepErr?.message ?? "");
    console.error("prepare", e.error);
    return fail(e.status, "prepare", e.error);
  }
  const p = plan as { org_id: string; actor: string; paths: unknown[]; admins: { user_id: string }[]; counts: Record<string, number> };

  // 2. Storage files (database rows stay until step 3, so a failure here can simply be retried).
  let removed = 0;
  try {
    for (const bucket of BUCKETS) {
      // A bucket that does not exist yet (video, before 0020) lists as an error: nothing to remove there.
      const listed = await listAll(admin, bucket, body.org_id).catch((e) => (bucket === "video" ? [] : Promise.reject(e)));
      const paths = pathsToRemove(body.org_id, knownIn(bucket, p.paths ?? []), listed);
      for (const batch of chunks(paths, 100)) {
        const { error } = await admin.storage.from(bucket).remove(batch);
        if (error) throw new Error(`remove ${bucket}: ${error.message}`);
        removed += batch.length;
      }
    }
  } catch (e) {
    console.error("storage", (e as Error).message);
    return fail(502, "storage", "storage_failed");
  }

  // 3. The database: org.purge audit row, then the masjid and everything that cascades from it.
  const { data: counts, error: finErr } = await admin.rpc("platform_delete_org_finish", { p_org: body.org_id, p_actor: who.user.id });
  if (finErr) {
    console.error("finish", finErr.code);
    return fail(500, "finish", "finish_failed");
  }

  // 4. Admin accounts, only when asked and only those left without any masjid (never a platform owner).
  let accountsDeleted = 0;
  let accountsKept = 0;
  let accountsFailed = 0;
  if (body.delete_accounts && p.admins?.length) {
    const ids = p.admins.map((a) => a.user_id);
    const [{ data: rows }, { data: owners }] = await Promise.all([
      admin.from("members").select("user_id").in("user_id", ids),
      admin.from("platform_admins").select("user_id"),
    ]);
    const memberships: Record<string, number> = {};
    for (const r of rows ?? []) memberships[r.user_id as string] = (memberships[r.user_id as string] ?? 0) + 1;
    const plan4 = accountsToDelete(p.admins, memberships, (owners ?? []).map((o) => o.user_id as string), true);
    accountsKept = plan4.kept;
    for (const id of plan4.remove) {
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) {
        accountsFailed++;
        console.error("delete user", error.status ?? "");
      } else accountsDeleted++;
    }
  }

  return json(200, { deleted: true, counts: { ...(counts as Record<string, number>), files: removed }, accounts: { deleted: accountsDeleted, kept: accountsKept, failed: accountsFailed } });
});
