"use client";
// The TV display (local mode): config + URL overrides, data + clock sync, DisplayState every second,
// rendered by the selected theme on the stage.
import {
  applySoundOverrides,
  buildDisplayState,
  computeSchedule,
  formatGregorian,
  formatSeconds,
  formatTime,
  getClockOffset,
  localDateKey,
  nowMs,
  playlistAt,
  slideBoosted,
  slideIsEmpty,
  setDebugTime,
  upcomingPrayer,
  type DisplayState,
  type ForcedModeInput,
  type LayoutKey,
  type PlaylistItem,
  type PrayerLookup,
  type TemplateContext,
} from "@/core";
import {
  broadcastPreviewSlide,
  createFallbackLoader,
  createPrayerData,
  idbMonthStore,
  loadPrayerLookup,
  loadSlides,
  parsePreviewHash,
  restoreClockOffset,
  startSync,
  UNAVAILABLE_MESSAGE,
  warmFallback,
  type DayResult,
  type PrayerData,
  type SyncStatus,
} from "@/data";
import { SAMPLE_KULIAH_SCHEDULE, SAMPLE_POSTER, SAMPLE_POSTER_LANDSCAPE, SAMPLE_ROSTER, sampleIslamicEvents, previewSlide, withLive, type SlideView } from "@/templates";
import { useTheme } from "@/themes";
import { ThemeView, UnavailableView } from "@/themes/ThemeView";
import { Fragment, useEffect, useRef, useState } from "react";
import { parseUrlOverrides, type ScreenConfig, type UrlOverrides } from "./config";
import { loadScreenConfig, type ConfigSource } from "./config-loader";
import { DebugView, MetaFooter, type DebugMeta } from "./debug-view";
import { loadDemo, tvMode } from "./demo";
import { DemoBadge } from "./demo-badge";
import { ErrorBoundary } from "./error-boundary";
import { useAutoLite, useDailyReload, useNow } from "./hooks";
import { ScreenHint } from "./ScreenHint";
import { setTvQuiet } from "./screen-mode";
import { SoundLayer } from "./sound";
import { Stage } from "./stage";
import { currentShell, tvAppVersion, useShellHeartbeat } from "./shell";
import { initMonitoring, setMonitoringContext } from "@/lib/monitoring";
import { shellTag } from "@/lib/monitoring-core";
import { useOnline, useServiceWorker } from "./status";
import { PairingFlow } from "./pairing/PairingFlow";
import { supabaseConfigured } from "@/lib/supabase";

/** Bundle details for the debug overlay (paired TVs only). */
export interface BundleMeta {
  version: number | null;
  lastSync: number | null;
  status: string;
  screenName: string | null;
  from: string | null;
  /** Wait before the next bundle sync (60 s / 120 s at night). */
  intervalMs?: number | null;
}

/** What the display shows: screen.json + sample slides (local mode) or the synced bundle (paired). */
export interface DisplaySource {
  config: ScreenConfig;
  configSource: ConfigSource | string;
  slides: PlaylistItem<SlideView>[];
  warnings: string[];
  bundle?: BundleMeta;
  /** Live demo (/tv?demo=1): shows the DEMO badge. */
  demo?: boolean;
  /** Takwim + roster for hari_kebesaran / jadual_petugas (§7.3): the bundle's, or samples in local / demo mode. */
  templateData?: Pick<TemplateContext, "islamicEvents" | "roster" | "kuliahSchedule">;
}

interface Boot {
  config: ScreenConfig;
  configSource: ConfigSource | string;
  overrides: UrlOverrides;
  warnings: string[];
  data: PrayerData;
  status: SyncStatus;
  slides: PlaylistItem<SlideView>[];
  bundle?: BundleMeta;
  demo?: boolean;
  templateData?: DisplaySource["templateData"];
}

export function TvRoot() {
  const [mode, setMode] = useState<"demo" | "local" | "paired" | null>(null);
  /** Bumped by the nightly soft restart: remounts the whole app without reloading the page. */
  const [generation, setGeneration] = useState(0);
  useEffect(() => setMode(tvMode(window.location.search, supabaseConfigured())), []);
  useDailyReload(() => setGeneration((g) => g + 1));
  // Inside the Android TV app: "still alive" every 30 s (no beat for 3 min → the app reloads the page).
  useShellHeartbeat();
  // Sentry (errors only; nothing without NEXT_PUBLIC_SENTRY_DSN). Screen/zone/theme tags follow below.
  useEffect(() => initMonitoring("tv", { shell: shellTag(currentShell()?.version) }), []);
  const screen = mode === "demo" ? <DemoApp /> : mode === "local" ? <TvApp /> : mode === "paired" ? <PairingFlow /> : <div className="h-full bg-black" />;
  return (
    <ErrorBoundary>
      <Stage>
        <Fragment key={generation}>{screen}</Fragment>
      </Stage>
      <ScreenHint />
    </ErrorBoundary>
  );
}

/** Live demo: public/config/demo.json, bundled prayer data, no pairing, no Supabase. */
function DemoApp() {
  const [source, setSource] = useState<DisplaySource | null>(null);
  const [bootError, setBootError] = useState<unknown>(null);
  useEffect(() => {
    let cancelled = false;
    loadDemo().then((s) => !cancelled && setSource({ ...s, templateData: sampleTemplateData() }), (e) => !cancelled && setBootError(e));
    return () => {
      cancelled = true;
    };
  }, []);
  if (bootError) throw bootError;
  if (!source) return <div className="h-full bg-black" />;
  return <DisplayHost source={source} />;
}

/** Local mode (Phase 1): public/config/screen.json + sample-slides.json. */
function TvApp() {
  const [source, setSource] = useState<DisplaySource | null>(null);
  const [bootError, setBootError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [{ config, warnings, source: configSource }, slides] = await Promise.all([loadScreenConfig(), loadSlides()]);
      // "Lihat di TV" from the owner panel (_specs/95 §6.5): #preview=… puts that broadcast first, with no
      // database read. The full layout has no slide area, so the preview uses the bottom layout.
      const preview = parsePreviewHash(window.location.hash);
      const items = preview ? [broadcastPreviewSlide(preview), ...slides.items] : slides.items;
      const shown = preview && config.layout === "full" ? { ...config, layout: "bottom" as const } : config;
      if (!cancelled) setSource({ config: shown, configSource, slides: items, warnings: [...warnings, ...slides.warnings], templateData: sampleTemplateData() });
    })().catch((e) => !cancelled && setBootError(e));
    return () => {
      cancelled = true;
    };
  }, []);

  if (bootError) throw bootError; // caught by the ErrorBoundary: reload in 30 s
  if (!source) return <div className="h-full bg-black" />;
  return <DisplayHost source={source} />;
}

/**
 * Runs the Phase 1 data layer (clock + prayer months) for the source's zone and renders the
 * display. A zone change (Tetapan) restarts the sync, so the new zone's months are fetched.
 */
export function DisplayHost({ source }: { source: DisplaySource }) {
  const [url] = useState(() => parseUrlOverrides(window.location.search, window.location.hostname));
  const [storedClock] = useState(() => {
    const stored = restoreClockOffset();
    const o = url.overrides;
    const debugTime = o.simStartMs !== undefined || o.speed !== undefined;
    setDebugTime(debugTime ? { simStartMs: o.simStartMs, speed: o.speed } : null);
    return stored;
  });
  const [dataVersion, setDataVersion] = useState(0);
  const [sync, setSync] = useState<{ data: PrayerData; status: SyncStatus } | null>(null);
  const zone = source.config.zone;

  useEffect(() => {
    const store = idbMonthStore();
    const s = startSync({ zone, store, initialClockSync: storedClock?.syncedAt, onMonths: () => setDataVersion((v) => v + 1) });
    setSync({ data: createPrayerData({ store, loadYear: createFallbackLoader(), liveKeys: s.status.liveKeys }), status: s.status });
    // This zone's bundled year file(s), kept by the service worker for offline use (it no longer
    // precaches every zone). Once per boot; the TV app remounts daily.
    void warmFallback(zone, nowMs());
    return () => s.stop();
  }, [zone, storedClock]);

  if (!sync) return <div className="h-full bg-black" />;
  const boot: Boot = {
    config: source.config,
    configSource: source.configSource,
    overrides: url.overrides,
    warnings: [...url.warnings, ...source.warnings],
    data: sync.data,
    status: sync.status,
    slides: source.slides,
    bundle: source.bundle,
    demo: source.demo,
    templateData: source.templateData,
  };
  return <Display boot={boot} dataVersion={dataVersion} />;
}

/** Local / demo mode: SAMPLE takwim dated around today and the SAMPLE roster (src/templates/samples.ts). */
function sampleTemplateData(): DisplaySource["templateData"] {
  return { islamicEvents: sampleIslamicEvents(nowMs()), roster: SAMPLE_ROSTER, kuliahSchedule: SAMPLE_KULIAH_SCHEDULE };
}

interface SlidePick {
  layout: LayoutKey;
  slide?: SlideView;
  slideKey?: string;
  counter?: { position: number; total: number };
}

/**
 * What goes in the poster area: the ?slide= preview, else the playlist slide for this moment.
 * With no eligible slide the bottom/side layouts fall back to full rather than show an empty card.
 * A `poster` screen never falls back to prayer times: it keeps its own (empty-state) layout (rule 17).
 */
function pickSlide(layout: LayoutKey, preview: UrlOverrides["slide"], slides: PlaylistItem<SlideView>[], at: number, clock24h: boolean, ctx: TemplateContext): SlidePick {
  if (layout === "full") return { layout };
  if (preview === "poster") return { layout, slide: SAMPLE_POSTER, slideKey: "preview-poster" };
  if (preview === "poster-landscape") return { layout, slide: SAMPLE_POSTER_LANDSCAPE, slideKey: "preview-poster-landscape" };
  if (preview) return { layout, slide: withLive(previewSlide(preview), at, clock24h, ctx), slideKey: `preview-${preview}` };
  // Slides with nothing to show right now (hari_kebesaran out of range, empty roster, a recurring kuliah
  // with no session in its window) are skipped (§7.2); an occurrence notice makes a kuliah priority (80-PRD §4.5).
  const fieldsOf = (p: SlideView & { kind: "template" }) => p.fields as unknown as Record<string, unknown>;
  const now = playlistAt(
    slides,
    at,
    (x, t) => x.payload.kind === "template" && slideIsEmpty(x.payload.template, fieldsOf(x.payload), ctx, t),
    (x, t) => x.payload.kind === "template" && slideBoosted(x.payload.template, fieldsOf(x.payload), t),
  );
  if (!now) return { layout: layout === "poster" ? "poster" : "full" };
  // Video slides (_specs/98): when this showing started, so the video joins at the right point and
  // restarts on every pass (also when it is the only slide and the key never changes).
  const p = now.item.payload;
  const payload = p.kind === "poster" && p.videoUrl ? { ...p, videoStartMs: now.startMs, videoOffsetS: (at - now.startMs) / 1000 } : p;
  return { layout, slide: withLive(payload, at, clock24h, ctx), slideKey: now.item.id, counter: { position: now.position, total: now.total } };
}
// withLive: countdown / notice for the slide on screen only (contract rule 21), from this second's
// time. A countdown therefore ticks only while its slide is shown; no timer of its own runs (this
// render already happens once a second).

const NO_PRAYER: PrayerLookup = () => null;

/**
 * Prayer times for the month `ym` ("2026-11") and the next two, from the same data as the clock
 * (IndexedDB → bundled year file): works offline. Reloads when the month or the stored data changes.
 */
function usePrayerLookupTv(data: PrayerData, zone: string, ym: string, dataVersion: number): PrayerLookup {
  const [lookup, setLookup] = useState<PrayerLookup>(() => NO_PRAYER);
  useEffect(() => {
    let cancelled = false;
    loadPrayerLookup(data, zone, `${ym}-01`, 3).then((l) => !cancelled && setLookup(() => l));
    return () => {
      cancelled = true;
    };
  }, [data, zone, ym, dataVersion]);
  return lookup;
}

/** With ?debug=1 the F key toggles a forced Friday (same as &day=fri), for quick checks. */
function useFridayKey(debug: boolean, initial: boolean): boolean {
  const [on, setOn] = useState(initial);
  useEffect(() => {
    if (!debug) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.key.toLowerCase() !== "f") return;
      setOn((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [debug]);
  return on;
}

function Display({ boot, dataVersion }: { boot: Boot; dataVersion: number }) {
  const { config, overrides } = boot;
  const at = useNow(overrides.speed ?? 1);
  const dateKey = localDateKey(at);

  const [day, setDay] = useState<DayResult | null>(null);
  useEffect(() => {
    let cancelled = false;
    boot.data.getDay(config.zone, dateKey).then((r) => !cancelled && setDay(r));
    return () => {
      cancelled = true;
    };
  }, [boot.data, config.zone, dateKey, dataVersion]);

  const autoLite = useAutoLite(overrides.lite === undefined);
  const sw = useServiceWorker();
  const online = useOnline();
  const lite = overrides.lite ?? autoLite;
  const forced = useRef<ForcedModeInput | null>(null);
  const forceFriday = useFridayKey(overrides.debug, overrides.forceFriday);
  // Pre-azan to solat, and khutbah: no hints on screen (ScreenHint). Set after render, from this render's mode.
  const quiet = useRef(false);
  useEffect(() => setTvQuiet(quiet.current));

  const { theme, warning: themeWarning } = useTheme(overrides.theme ?? config.theme);
  const configuredLayout = overrides.layout ?? config.layout;
  // Recurring kuliah "selepas {waktu}": prayer times for this month and the next two (80-PRD §4.2, D6).
  const prayerForDate = usePrayerLookupTv(boot.data, config.zone, dateKey.slice(0, 7), dataVersion);
  const modeSettings = { durations: config.durations, iqamahMin: config.iqamahMin };
  // Today's Maghrib for the hari_kebesaran "Malam ini" state; the takwim / roster from the source.
  const templateCtx: TemplateContext = { ...boot.templateData, maghribTodayMs: day?.status === "ok" ? day.today.times.maghrib : null, prayerForDate, modeSettings };
  const pick = pickSlide(configuredLayout, overrides.slide, boot.slides, at, config.clock24h, templateCtx);
  const layout = pick.layout;
  const masjid = { fullName: config.masjid.fullName, shortName: config.masjid.shortName, logoUrl: config.masjid.logo };
  useEffect(() => setMonitoringContext({ theme: theme.id, layout, zone: config.zone }), [theme.id, layout, config.zone]);

  const meta: DebugMeta = {
    zone: config.zone,
    theme: theme.id,
    layout,
    source: day?.status === "ok" ? day.source : day ? "tiada" : "memuat…",
    configSource: boot.configSource,
    clockOffsetMs: getClockOffset(),
    lastClockSync: boot.status.lastClockSync,
    // This session's last sync, else when the cached month was fetched (earlier session).
    lastDataSync: boot.status.lastDataSync ?? (day?.status === "ok" && day.source !== "fallback" ? (day.fetchedAt ?? null) : null),
    sim: overrides.simStartMs !== undefined || overrides.speed ? `${overrides.simStartMs !== undefined ? "dari sim" : "masa sebenar"} × ${overrides.speed ?? 1}` : null,
    liteReason: overrides.lite !== undefined ? `${lite ? "on" : "off"} (?lite=)` : `${lite ? "on" : "off"} (auto)`,
    appVersion: tvAppVersion(),
    swState: sw.state,
    swVersion: sw.version,
    online,
    bundle: boot.bundle,
    warnings: [
      ...(themeWarning ? [themeWarning] : []),
      ...(layout !== configuredLayout ? [`no slides to show; ${configuredLayout} layout shown as full`] : []),
      ...boot.warnings,
      ...(forceFriday ? ["Jumaat dipaksa (day=fri / kekunci F)"] : []),
    ],
  };
  const overlay = overrides.debug && !overrides.debugState ? <DebugOverlay meta={meta} /> : null;

  if (!day) return <div className="h-full bg-black" />;
  if (day.status === "unavailable") {
    const u = { clock: formatTime(at, config.clock24h), seconds: formatSeconds(at), gregorian: formatGregorian(at), message: UNAVAILABLE_MESSAGE, masjid, lite };
    return (
      <>
        <UnavailableView theme={theme} u={u} />
        {boot.demo && <DemoBadge watch={theme.id} />}
        {overlay}
      </>
    );
  }

  // While a new day is loading just after midnight, yesterday's data still gives the right
  // current/next (everything passed, next = tomorrow's Subuh), so it is safe to keep showing.
  if (overrides.mode && !forced.current) {
    const sched = computeSchedule(
      { today: day.today, tomorrowImsak: day.tomorrowImsak ?? NaN, tomorrowSubuh: day.tomorrowSubuh ?? NaN, forceFriday: forceFriday || undefined },
      at,
    );
    forced.current = { mode: overrides.mode, target: upcomingPrayer(sched), sinceMs: at };
  }

  const s: DisplayState = buildDisplayState({
    at,
    today: day.today,
    tomorrowImsak: day.tomorrowImsak,
    tomorrowSubuh: day.tomorrowSubuh,
    forceFriday: forceFriday || undefined,
    clock24h: config.clock24h,
    showArabic: config.showArabic,
    ticker: config.ticker,
    lite,
    masjid,
    modeConfig: { durations: config.durations, iqamahMin: config.iqamahMin },
    forced: forced.current ?? undefined,
    // The screen's own layout: a poster screen never shows prayer modes, even with ?mode= (D2).
    layout: configuredLayout,
  });

  quiet.current = s.mode !== "normal";
  if (overrides.debugState) return <DebugView s={s} meta={meta} />;
  return (
    <>
      <ThemeView theme={theme} s={s} layout={layout} slide={pick.slide} slideKey={pick.slideKey} counter={pick.counter} />
      {/* The live demo never plays sound (D10). The screen's own layout decides (poster: never). */}
      {!boot.demo && (
        <SoundLayer s={s} at={at} layout={configuredLayout} sound={applySoundOverrides(config.sound, overrides.sound)} speed={overrides.speed ?? 1} forced={Boolean(forced.current)} />
      )}
      {boot.demo && <DemoBadge watch={`${theme.id}|${s.phase}|${s.mode}`} />}
      {overlay}
    </>
  );
}

function DebugOverlay({ meta }: { meta: DebugMeta }) {
  // localhost only: throws a test error for Sentry (M4 check; needs NEXT_PUBLIC_SENTRY_DEV=1).
  const local = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
  return (
    <div className="absolute inset-x-0 bottom-0 bg-black/80 px-8 py-4 font-jakarta text-white">
      {local && (
        <button
          type="button"
          onClick={() => {
            throw new Error(`Uji ralat Sentry (${new Date().toISOString()})`);
          }}
          className="mb-3 rounded-xl bg-red-600 px-5 py-2 text-[20px] font-bold"
        >
          Uji ralat
        </button>
      )}
      <MetaFooter meta={meta} />
    </div>
  );
}