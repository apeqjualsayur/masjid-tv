"use client";
// One owner-panel RPC per hook (_specs/95-PRD-owner-panel.md §2: data loads per tab). Keeps the last
// good answer on a failed refresh, and refreshes itself while the page is visible when asked to.
import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase";

export interface PlatformData<T> {
  data: T | null;
  /** The error of the last call (the last good data stays). */
  error: { message: string; missing: boolean } | null;
  loading: boolean;
  /** Epoch ms of the last good answer. */
  updatedAt: number | null;
  reload: () => Promise<void>;
}

export function usePlatformData<T>(rpc: string, args?: Record<string, unknown>, opts?: { refreshMs?: number }): PlatformData<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<PlatformData<T>["error"]>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const loadedAt = useRef(0);
  const key = JSON.stringify(args ?? {});

  const reload = useCallback(async () => {
    setLoading(true);
    const { data: d, error: e } = await getSupabase().rpc(rpc, JSON.parse(key));
    if (e) {
      const missing = e.code === "PGRST202" || (/not find|does not exist/i.test(e.message ?? "") && (e.message ?? "").includes(rpc));
      setError({ message: e.message ?? String(e), missing });
    } else {
      setError(null);
      setData(d as T);
      loadedAt.current = Date.now();
      setUpdatedAt(loadedAt.current);
    }
    setLoading(false);
  }, [rpc, key]);

  const refreshMs = opts?.refreshMs ?? 0;
  useEffect(() => {
    reload();
    if (!refreshMs) return;
    const tick = () => {
      if (document.visibilityState === "visible" && Date.now() - loadedAt.current >= refreshMs) reload();
    };
    const timer = setInterval(tick, 15_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [reload, refreshMs]);

  return { data, error, loading, updatedAt, reload };
}
