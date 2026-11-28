"use client";
// The masjid's published kuliah, as the TV gets them in kuliahSchedule (80-PRD §5.2, bundle_kuliah):
// status published, ends_at empty or in the future, every screen, at most 30. For the Jadual Kuliah
// preview and its "kuliah yang disenaraikan" list.
import { useEffect, useState } from "react";
import { parseKuliahEntries, type KuliahEntry } from "@/core";
import { getSupabase } from "@/lib/supabase";

export function useKuliahSlides(orgId: string, enabled: boolean): { entries: KuliahEntry[] | null; error: string | null } {
  const [state, setState] = useState<{ entries: KuliahEntry[] | null; error: string | null }>({ entries: null, error: null });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    getSupabase()
      .from("slides")
      .select("id, fields, starts_at, ends_at")
      .eq("org_id", orgId)
      .eq("template_key", "kuliah")
      .eq("status", "published")
      .or(`ends_at.is.null,ends_at.gt.${new Date().toISOString()}`)
      .order("sort_order")
      .order("created_at")
      .limit(30)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) return setState({ entries: null, error: error.message });
        setState({ entries: parseKuliahEntries((data ?? []).map((r) => ({ id: r.id, fields: r.fields, startsAt: r.starts_at, endsAt: r.ends_at }))), error: null });
      });
    return () => {
      cancelled = true;
    };
  }, [orgId, enabled]);
  return state;
}
