// Supabase Edge Function `health` (Deno), _specs/90-PRD-maintenance.md §5. Polled by UptimeRobot.
//   GET → a tiny query through the service role → {"ok":true,"db_ms":N}; any error → 503 {"ok":false}.
// Exposes nothing else. Deployed with --no-verify-jwt.
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

Deno.serve(async (req) => {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const started = performance.now();
  try {
    // Equivalent of `select 1`: a head-only read (no rows returned) of one primary-key row, with a timeout.
    const { error } = await db.from("organisations").select("id", { head: true }).limit(1).abortSignal(AbortSignal.timeout(5000));
    if (error) throw error;
    return reply(200, { ok: true, db_ms: Math.round(performance.now() - started) });
  } catch {
    return reply(503, { ok: false });
  }
});
