"use client";
import { useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { parseQuota } from "./logic";

/** True once video_quota() says video is on (false before migration 0020 or when switched off). */
export function useVideoOn(orgId: string | undefined): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!orgId) return;
    let live = true;
    getSupabase()
      .rpc("video_quota", { p_org: orgId })
      .then(({ data, error }) => live && setOn(!error && Boolean(parseQuota(data)?.enabled)));
    return () => {
      live = false;
    };
  }, [orgId]);
  return on;
}

