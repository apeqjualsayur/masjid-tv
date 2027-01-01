"use client";
// Paired TV: content bundle sync (src/data/bundle.ts) → the Phase 1 display (PRD Phase 2 §7).
// Boots from the stored bundle at once; network errors never blank the screen.
import { useEffect, useMemo, useRef, useState } from "react";
import { nowMs } from "@/core";
import { broadcastSlides, bundleIntervalAt, bundleSlides, createCommandGate, setTvFlags, createFallbackLoader, createPrayerData, idbBundleStore, idbMonthStore, referencedMedia, startBundleSync, type BundleState } from "@/data";
import { setMonitoringContext } from "@/lib/monitoring";
import { getTvSupabase } from "@/lib/supabase";
import { bundleToScreenConfig } from "../bundle-config";
import { tvAppVersion } from "../shell";
import { viewMode } from "../screen-mode";
import { DisplayHost, type DisplaySource } from "../tv-app";
import { PairedView, SuspendedView } from "./frame";

/** Ask the service worker to keep exactly these media files (logo + posters), and fetch missing ones. */
export function postMediaSync(urls: string[]) {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.ready.then((reg) => reg.active?.postMessage({ type: "media-sync", urls })).catch(() => undefined);
}

export function BundleDisplay({ secret, onRevoked }: { secret: string; onRevoked: () => void }) {
  const [st, setSt] = useState<BundleState | null>(null);
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  /** The masjid's zone from the latest bundle, for the night-time sync interval. */
  const zone = useRef<string | null>(null);

  useEffect(() => {
    const sb = getTvSupabase();
    // Prayer times read like the display does (IndexedDB → bundled file): works offline.
    const prayer = createPrayerData({ store: idbMonthStore(), loadYear: createFallbackLoader() });
    // Full-screen status goes with each call (migration 0010). Until that has run, the server only
    // knows the 3-argument function: then the TV keeps calling without it.
    let withViewMode = true;
    const sync = startBundleSync({
      call: async (since) => {
        // "<web>+apk<x.y.z>" inside the Android TV app, so the admin can show "App TV x.y.z" (§8.3).
        const args = { p_secret: secret, p_since: since, p_app_version: tvAppVersion() };
        let res = await sb.rpc("screen_bundle", withViewMode ? { ...args, p_view_mode: viewMode() } : args);
        if (withViewMode && res.error && (res.error.code === "PGRST202" || /p_view_mode/.test(res.error.message))) {
          withViewMode = false;
          res = await sb.rpc("screen_bundle", args);
        }
        const { data, error } = res;
        return { data, error: error ? { message: error.message } : null };
      },
      store: idbBundleStore(),
      // Owner commands (_specs/95 §7.5): each id runs once, remembered across reloads.
      claimCommand: createCommandGate(() => {
        try {
          return window.localStorage;
        } catch {
          return undefined;
        }
      }),
      reload: () => window.location.reload(),
      onState: (s) => {
        zone.current = s.bundle?.org.zone ?? zone.current;
        if (s.bundle) setTvFlags(s.bundle.flags ?? []);
        if (s.bundle) setMonitoringContext({ screen_id: s.bundle.screen.id, zone: s.bundle.org.zone });
        setSt(s);
      },
      // 60 s by day, 120 s from Isyak + 30 min to Subuh − 30 min. nowMs() follows ?sim= on debug TVs.
      intervalMs: () => bundleIntervalAt(prayer, zone.current, nowMs()),
    });
    return () => sync.stop();
  }, [secret]);

  const revoked = st?.status === "revoked";
  useEffect(() => {
    if (revoked) onRevoked();
  }, [revoked, onRevoked]);

  const bundle = st?.bundle ?? null;
  const mapped = useMemo(() => {
    if (!bundle) return null;
    const c = bundleToScreenConfig(bundle, supabaseUrl);
    const s = bundleSlides(bundle, supabaseUrl);
    // Owner broadcasts (_specs/95 §6.5) go in front of the masjid's slides; the playlist applies their window.
    return { config: c.config, slides: [...broadcastSlides(bundle.broadcasts ?? []), ...s.items], warnings: [...c.warnings, ...s.warnings] };
  }, [bundle, supabaseUrl]);

  useEffect(() => {
    if (bundle) postMediaSync(referencedMedia(bundle, supabaseUrl));
  }, [bundle, supabaseUrl]);

  if (!st || revoked) return <div className="h-full bg-black" />;
  if (!bundle || !mapped) {
    const note = st.status === "offline" ? "Tiada sambungan internet. Mencuba semula…" : "Memuatkan kandungan…";
    return <PairedView name={null} masjid={null} note={note} />;
  }
  if (st.suspended) return <SuspendedView masjid={bundle.org.fullName} clock24h={mapped.config.clock24h} />;

  const source: DisplaySource = {
    config: mapped.config,
    configSource: st.from === "live" ? "bundle" : "bundle (simpanan)",
    slides: mapped.slides,
    warnings: mapped.warnings,
    bundle: { version: bundle.version, lastSync: st.lastSync, status: st.status, screenName: bundle.screen.name, from: st.from, intervalMs: st.intervalMs ?? null },
    templateData: { islamicEvents: bundle.islamicEvents, roster: bundle.roster, kuliahSchedule: bundle.kuliahSchedule ?? [] },
  };
  return <DisplayHost source={source} />;
}