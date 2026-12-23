// Supabase Edge Function `ops-ingest` (Deno), _specs/90-PRD-maintenance.md §10. Receives reports from
// GitHub Actions (backup.yml, prayer-data.yml, …) so the service-role key never goes into GitHub.
//   POST {kind, ok, detail} with header x-ops-secret = secret OPS_INGEST_SECRET → rpc ops_ingest → {saved:true}
// Wrong or missing secret → 401 with an empty body. Deployed with --no-verify-jwt.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY come from the Edge runtime. Never logs the body or secrets.
import { createClient } from "npm:@supabase/supabase-js@2";
import { parseReport, sameSecret } from "./ingest.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const OPS_INGEST_SECRET = Deno.env.get("OPS_INGEST_SECRET") ?? "";
const MAX_BODY_BYTES = 8192;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  if (!sameSecret(req.headers.get("x-ops-secret"), OPS_INGEST_SECRET)) return new Response(null, { status: 401 });

  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return json(413, { error: "too_large" });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json(400, { error: "bad_json" });
  }
  const parsed = parseReport(body);
  if ("error" in parsed) return json(400, { error: parsed.error });

  const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await db.rpc("ops_ingest", { p_kind: parsed.report.kind, p_ok: parsed.report.ok, p_detail: parsed.report.detail });
  if (error) {
    console.error("ops_ingest failed", parsed.report.kind, error.code ?? "");
    return json(500, { error: "save_failed" });
  }
  return json(200, { saved: true });
});
