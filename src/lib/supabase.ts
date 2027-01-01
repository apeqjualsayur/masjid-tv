"use client";
// The single Supabase browser client (PRD Phase 2 §7). Public URL + publishable/anon key only:
// Row Level Security protects the data. The service-role key never appears in app code.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

// ---------------------------------------------------------------------------- read-only guard
// "Lihat sebagai" (_specs/95 §8.5): while an owner views a masjid, the browser client refuses every
// write before it leaves the page. The database blocks most of them too, but not all (a platform owner
// may update organisations), so this is the safety net behind the disabled controls.

let readOnly = false;
/** Turned on/off by the admin session while "Lihat sebagai" is active. */
export function setReadOnlyGuard(on: boolean): void {
  readOnly = on;
}
export const readOnlyGuardOn = () => readOnly;

/** RPCs that only read (or only write the view-as audit row): allowed in read-only mode. */
export const READ_ONLY_RPCS = new Set(["org_members", "my_broadcasts", "my_flags", "my_tickets", "platform_log_view_as", "screen_bundle"]);

/** True when a request would change data: REST/Storage writes, write RPCs, Edge Functions. Auth is left alone. */
export function isWriteRequest(url: string, method: string): boolean {
  const m = method.toUpperCase();
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    path = url;
  }
  if (path.startsWith("/auth/")) return false;
  if (path.startsWith("/functions/")) return true;
  if (m === "GET" || m === "HEAD" || m === "OPTIONS") return false;
  const rpc = path.match(/^\/rest\/v1\/rpc\/([A-Za-z0-9_]+)/);
  if (rpc) return !READ_ONLY_RPCS.has(rpc[1]);
  // Storage: listing and signing are POSTs that only read.
  if (/^\/storage\/v1\/object\/(list|sign)\//.test(path)) return false;
  return true;
}

const guardedFetch: typeof fetch = (input, init) => {
  if (readOnly) {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET");
    if (isWriteRequest(url, method)) {
      return Promise.resolve(
        new Response(JSON.stringify({ code: "42501", message: "read_only: Mod lihat sahaja", details: null, hint: null }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
  }
  return fetch(input, init);
};

/** True when the public Supabase settings were provided at build time. */
export function supabaseConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

/**
 * Created lazily in the browser (never during the static build), so a missing env var shows a
 * message in the admin app instead of breaking the whole build.
 */
export function getSupabase(): SupabaseClient {
  if (client) return client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase is not configured (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY).");
  client = createClient(url, key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "pkce" },
    global: { fetch: guardedFetch },
  });
  return client;
}

let tvClient: SupabaseClient | null = null;

/**
 * The TV has no user account: it only calls pair_start / pair_status / screen_bundle with its
 * device secret (PRD §7). No session is stored or refreshed, so it never touches the admin login.
 */
export function getTvSupabase(): SupabaseClient {
  if (tvClient) return tvClient;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase is not configured (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY).");
  tvClient = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "masjid-view-tv" },
  });
  return tvClient;
}
