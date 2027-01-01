"use client";
// Feature flags on admin pages (_specs/95-PRD-owner-panel.md §6.5): my_flags() once per session (page
// load; the admin is a single-page app), then hasFlag(key) anywhere. Typical use: a new feature on for
// the pilot masjid first, then for everyone, then the flag is removed from the code.
import { useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase";

let flags = new Set<string>();
let loading: Promise<Set<string>> | null = null;

/** Keys only; anything else dropped. */
export function parseFlagList(v: unknown): Set<string> {
  return new Set(Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : []);
}

/** Is this feature on for the signed-in user's masjid? False until loaded, and for unknown keys. */
export const hasFlag = (key: string): boolean => flags.has(key);

/** Loads once (a failed load, e.g. before migration 0017, counts as "no flags" and is retried next session). */
export function loadFlags(): Promise<Set<string>> {
  loading ??= Promise.resolve(getSupabase().rpc("my_flags"))
    .then(({ data, error }) => (flags = error ? new Set() : parseFlagList(data)))
    .catch(() => (flags = new Set()));
  return loading;
}

/** For tests and sign-out. */
export function resetFlags(): void {
  flags = new Set();
  loading = null;
}

/**
 * Loads the flags and re-renders once they are in. Also exposes hasFlag on window so the owner can check
 * a flag from the browser console (read-only; flags are not secret: they only switch features on).
 */
export function useFlags(): { ready: boolean; hasFlag: (key: string) => boolean } {
  const [ready, setReady] = useState(loading !== null && flags.size > 0);
  useEffect(() => {
    let live = true;
    (window as unknown as { hasFlag?: typeof hasFlag }).hasFlag = hasFlag;
    loadFlags().then(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, []);
  return { ready, hasFlag };
}
