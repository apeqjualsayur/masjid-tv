// TV content sync (PRD Phase 2 §7): every 60 s (120 s at night, PRD usage §7) screen_bundle(secret, lastVersion, appVersion).
// 'ok' → validate, store in IndexedDB, apply; 'unchanged' → nothing; 'revoked' → wipe;
// 'suspended' → calm screen. Boot starts from the stored bundle, so a network error never blanks
// the screen. Pure parts are exported for tests; I/O is injected.
import {
  DEFAULT_SOUND, FALLBACK_LAYOUT, FALLBACK_THEME_ID, PRAYER_KEYS, isDateKey, isIslamicEventKey, isLayoutKey, isSoundKind, isThemeId, parseKuliahEntries,
  type IslamicEvent, type KuliahEntry, type LayoutKey, type Petugas, type PlaylistItem, type PrayerKey, type Roster, type RosterRole, type RosterSlot, type SoundSettings, type ThemeId,
} from "@/core";
import type { SlideView } from "@/templates";
import { IMAGE_FIELD_KEYS } from "@/templates/schema";
import { parseSlides, type RawSlide } from "./slides";
import { parseBroadcasts, parseFlags, type BundleBroadcast } from "./broadcasts";
import { parseTvCommand, type TvCommand } from "./tv-command";

export interface BundleScreen {
  id: string;
  name: string;
  theme: ThemeId;
  layout: LayoutKey;
  /** Sound cues (migration 0011, _specs/50-PRD-sound.md D8). Always set: missing → off. */
  sound: SoundSettings;
  /** Values from the server this app did not know and replaced (for the debug warnings). */
  replaced?: { theme?: string; layout?: string };
}

/** Unknown theme (e.g. an id newer than this app) → tenang; never crash or blank (PRD round 2 D7). */
export const bundleTheme = (v: unknown): ThemeId => (isThemeId(v) ? v : FALLBACK_THEME_ID);
/** Unknown layout → full (D7). */
export const bundleLayout = (v: unknown): LayoutKey => (isLayoutKey(v) ? v : FALLBACK_LAYOUT);

/**
 * screen.sound from the server (D8). Not an object (missing: a server before migration 0011, or a
 * bundle stored by an older app) → the defaults, i.e. off. Otherwise field by field: enabled only when
 * true; volume clamped to 0–100 (not a number → 70); an unknown sound → "off" (never a sound the
 * masjid did not choose).
 */
export function bundleSound(v: unknown): SoundSettings {
  if (!isObj(v)) return { ...DEFAULT_SOUND };
  const vol = typeof v.volume === "number" && Number.isFinite(v.volume) ? Math.round(Math.min(100, Math.max(0, v.volume))) : DEFAULT_SOUND.volume;
  return {
    enabled: v.enabled === true,
    volume: vol,
    azan: isSoundKind(v.azan) ? v.azan : "off",
    iqamah: isSoundKind(v.iqamah) ? v.iqamah : "off",
  };
}
export interface BundleOrg {
  fullName: string;
  shortName: string;
  kind: string;
  zone: string;
  accentColor: string | null;
  logoPath: string | null;
}
export interface BundleSettings {
  iqamahMin: Record<string, unknown>;
  durations: Record<string, unknown>;
  clock24h: boolean;
  showArabic: boolean;
  ticker: string[];
}
export interface BundleSlide {
  id: string;
  type: string;
  templateKey: string | null;
  fields: Record<string, unknown>;
  startsAt: string | null;
  endsAt: string | null;
  durationS: number | null;
  /** Database weekdays: 1 = Isnin … 7 = Ahad; null = every day. */
  daysOfWeek: number[] | null;
  priority: boolean;
  sortOrder: number;
  /** kind / durationS / thumbPath: migration 0020 (absent before it). */
  media: { path: string; width: number; height: number; kind?: string; durationS?: number; thumbPath?: string } | null;
}
export interface Bundle {
  version: number;
  screen: BundleScreen;
  org: BundleOrg;
  settings: BundleSettings;
  slides: BundleSlide[];
  /** Platform takwim (migration 0012, PRD enhancements §7.3). Invalid entries dropped. */
  islamicEvents: IslamicEvent[];
  /** Active petugas + their slots (§7.3). Invalid entries dropped. */
  roster: Roster;
  /** Every published kuliah of the masjid, whatever its screen targeting (80-PRD §5.2, D9). Missing = []. */
  kuliahSchedule: KuliahEntry[];
  /** Owner broadcasts for TVs (migration 0017, _specs/95 §7.5). Missing = []. */
  broadcasts: BundleBroadcast[];
  /** Feature flags on for this masjid (0017). Missing = []. */
  flags: string[];
  /**
   * The answer had no islamicEvents/roster/kuliahSchedule keys: a bundle stored by an older app (or a
   * server before 0012/0013). The sync asks once with since = 0 so it does not wait for the next
   * content change.
   */
  lacksEnhancements?: true;
}

const ISLAMIC_STATUS = new Set(["jangkaan", "rasmi"]);

/** islamicEvents (§7.3): known keys, real dates, Hijri year 1440–1600, status jangkaan|rasmi. Never throws. */
export function bundleIslamicEvents(v: unknown): IslamicEvent[] {
  if (!Array.isArray(v)) return [];
  const out: IslamicEvent[] = [];
  for (const x of v) {
    if (!isObj(x) || !isIslamicEventKey(x.key) || !isDateKey(x.date) || typeof x.status !== "string" || !ISLAMIC_STATUS.has(x.status)) continue;
    if (typeof x.hijriYear !== "number" || !Number.isInteger(x.hijriYear) || x.hijriYear < 1440 || x.hijriYear > 1600) continue;
    out.push({ key: x.key, hijriYear: x.hijriYear, date: x.date, status: x.status as IslamicEvent["status"] });
  }
  return out;
}

const isRole = (v: unknown): v is RosterRole => v === "imam" || v === "bilal";

/**
 * roster (§7.3): petugas with id, name, optional title and roles ⊆ {imam, bilal}; slots with day 1–7,
 * waktu null or one of the 5 prayers, a role, and a petugasId that exists and has that role.
 * Duplicates (same day, waktu, role) keep the first. Never throws.
 */
export function bundleRoster(v: unknown): Roster {
  if (!isObj(v)) return { petugas: [], slots: [] };
  const petugas: Petugas[] = [];
  const ids = new Set<string>();
  for (const p of Array.isArray(v.petugas) ? v.petugas : []) {
    if (!isObj(p) || !s(p.id) || ids.has(p.id as string)) continue;
    const name = typeof p.name === "string" ? p.name.trim() : "";
    const roles = Array.isArray(p.roles) ? ([...new Set(p.roles.filter(isRole))] as RosterRole[]) : [];
    if (!name || roles.length === 0) continue;
    const title = typeof p.title === "string" && p.title.trim() ? p.title.trim() : null;
    ids.add(p.id as string);
    petugas.push({ id: p.id as string, name, title, roles });
  }
  const slots: RosterSlot[] = [];
  const seen = new Set<string>();
  for (const x of Array.isArray(v.slots) ? v.slots : []) {
    if (!isObj(x) || typeof x.day !== "number" || !Number.isInteger(x.day) || x.day < 1 || x.day > 7) continue;
    const waktu = x.waktu ?? null;
    if (waktu !== null && !(PRAYER_KEYS as readonly unknown[]).includes(waktu)) continue;
    if (!isRole(x.role) || !s(x.petugasId)) continue;
    const p = petugas.find((q) => q.id === x.petugasId);
    if (!p || !p.roles.includes(x.role)) continue;
    const k = `${x.day}|${waktu ?? "*"}|${x.role}`;
    if (seen.has(k)) continue;
    seen.add(k);
    slots.push({ day: x.day, waktu: waktu as PrayerKey | null, role: x.role, petugasId: p.id });
  }
  return { petugas, slots };
}

export type BundleAnswer =
  | { kind: "ok"; bundle: Bundle; cmd?: TvCommand }
  | { kind: "unchanged"; version: number; cmd?: TvCommand }
  | { kind: "revoked" }
  | { kind: "suspended" }
  | { kind: "invalid"; reason: string };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const s = (v: unknown) => (typeof v === "string" ? v : null);

/** Shape check of one screen_bundle answer. Field values are checked again when mapped. */
export function parseBundleAnswer(raw: unknown): BundleAnswer {
  if (!isObj(raw)) return { kind: "invalid", reason: "not an object" };
  if (raw.status === "revoked") return { kind: "revoked" };
  if (raw.status === "suspended") return { kind: "suspended" };
  // An owner command (§7.5) rides on 'ok' and 'unchanged'; it is never stored with the bundle.
  const cmd = parseTvCommand(raw.cmd);
  const withCmd = cmd ? { cmd } : {};
  if (raw.status === "unchanged") {
    return typeof raw.version === "number" ? { kind: "unchanged", version: raw.version, ...withCmd } : { kind: "invalid", reason: "unchanged without version" };
  }
  if (raw.status !== "ok") return { kind: "invalid", reason: `unknown status ${String(raw.status)}` };
  const { version, screen, org, settings, slides } = raw;
  if (typeof version !== "number" || !Number.isFinite(version)) return { kind: "invalid", reason: "version" };
  if (!isObj(screen) || !s(screen.id) || !s(screen.name)) return { kind: "invalid", reason: "screen" };
  if (!isObj(org) || !s(org.fullName) || !s(org.shortName) || !s(org.zone)) return { kind: "invalid", reason: "org" };
  if (!isObj(settings)) return { kind: "invalid", reason: "settings" };
  if (!Array.isArray(slides)) return { kind: "invalid", reason: "slides" };
  return {
    kind: "ok",
    bundle: {
      version,
      screen: {
        id: s(screen.id)!,
        name: s(screen.name)!,
        theme: bundleTheme(screen.theme),
        layout: bundleLayout(screen.layout),
        sound: bundleSound(screen.sound),
        ...(isThemeId(screen.theme) && isLayoutKey(screen.layout)
          ? {}
          : {
              replaced: {
                ...(isThemeId(screen.theme) ? {} : { theme: String(screen.theme ?? "") }),
                ...(isLayoutKey(screen.layout) ? {} : { layout: String(screen.layout ?? "") }),
              },
            }),
      },
      org: {
        fullName: s(org.fullName)!,
        shortName: s(org.shortName)!,
        kind: s(org.kind) ?? "masjid",
        zone: s(org.zone)!,
        accentColor: s(org.accentColor),
        logoPath: s(org.logoPath),
      },
      settings: {
        iqamahMin: isObj(settings.iqamahMin) ? settings.iqamahMin : {},
        durations: isObj(settings.durations) ? settings.durations : {},
        clock24h: settings.clock24h === true,
        showArabic: settings.showArabic !== false,
        ticker: Array.isArray(settings.ticker) ? settings.ticker.filter((t): t is string => typeof t === "string") : [],
      },
      slides: slides.filter(isObj).map((x) => ({
        id: s(x.id) ?? "",
        type: s(x.type) ?? "",
        templateKey: s(x.templateKey),
        fields: isObj(x.fields) ? x.fields : {},
        startsAt: s(x.startsAt),
        endsAt: s(x.endsAt),
        durationS: typeof x.durationS === "number" ? x.durationS : null,
        daysOfWeek: Array.isArray(x.daysOfWeek) ? x.daysOfWeek.filter((d): d is number => typeof d === "number") : null,
        priority: x.priority === true,
        sortOrder: typeof x.sortOrder === "number" ? x.sortOrder : 0,
        media: isObj(x.media) && s(x.media.path) ? bundleMedia(x.media) : null,
      })),
      islamicEvents: bundleIslamicEvents(raw.islamicEvents),
      roster: bundleRoster(raw.roster),
      kuliahSchedule: parseKuliahEntries(raw.kuliahSchedule),
      broadcasts: parseBroadcasts(raw.broadcasts),
      flags: parseFlags(raw.flags),
      ...("islamicEvents" in raw && "roster" in raw && "kuliahSchedule" in raw ? {} : { lacksEnhancements: true as const }),
    },
    ...withCmd,
  };
}

/** Database weekdays are 1 = Isnin … 7 = Ahad; the playlist uses 0 = Ahad … 6 = Sabtu. */
export function dbDaysToPlaylist(days: number[] | null): number[] | undefined {
  if (!days || days.length === 0) return undefined;
  return days.map((d) => d % 7);
}

function bundleMedia(m: Record<string, unknown>): NonNullable<BundleSlide["media"]> {
  const out: NonNullable<BundleSlide["media"]> = { path: String(m.path), width: Number(m.width) || 0, height: Number(m.height) || 0 };
  if (typeof m.kind === "string") out.kind = m.kind;
  const d = Number(m.durationS);
  if (m.durationS !== null && m.durationS !== undefined && Number.isFinite(d) && d > 0) out.durationS = d;
  if (typeof m.thumbPath === "string" && m.thumbPath) out.thumbPath = m.thumbPath;
  return out;
}

/** Public URL of a file in the 'media' bucket. */
export function mediaUrl(supabaseUrl: string, path: string): string {
  return bucketUrl(supabaseUrl, "media", path);
}

/** Public URL of a file in the 'video' bucket (migration 0020). */
export function videoUrl(supabaseUrl: string, path: string): string {
  return bucketUrl(supabaseUrl, "video", path);
}

function bucketUrl(supabaseUrl: string, bucket: "media" | "video", path: string): string {
  return `${supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/** Postgres timestamptz in JSON ("2026-10-22T10:00:00.123456+00:00") → ISO the playlist parses. */
export function isoForPlaylist(v: string | null): string | undefined {
  if (!v) return undefined;
  return v.trim().replace(" ", "T").replace(/\.(\d{3})\d+/, ".$1");
}

/** Template image fields (QR, speaker photo) hold a bucket path; anything else is left as is. */
const isPath = (v: unknown): v is string => typeof v === "string" && v.length > 0 && !v.includes("://") && !v.startsWith("/");

function withImageUrls(fields: Record<string, unknown>, supabaseUrl: string): Record<string, unknown> {
  const out = { ...fields };
  for (const k of IMAGE_FIELD_KEYS) if (isPath(out[k])) out[k] = mediaUrl(supabaseUrl, out[k] as string);
  return out;
}

/** A video slide (migration 0020): its file lives in bucket 'video', its thumbnail in 'media'. */
const isVideo = (x: Bundle["slides"][number]) => x.type === "video";

/** Bundle slides → playlist items, through the same validation as Phase 1 slides. */
export function bundleSlides(b: Bundle, supabaseUrl: string): { items: PlaylistItem<SlideView>[]; warnings: string[] } {
  const raw: RawSlide[] = b.slides.map((x) => ({
    id: x.id,
    type: x.type as RawSlide["type"],
    template_key: (x.templateKey ?? undefined) as RawSlide["template_key"],
    fields: withImageUrls(x.fields, supabaseUrl),
    image_url: !x.media ? undefined : isVideo(x) ? (x.media.thumbPath ? mediaUrl(supabaseUrl, x.media.thumbPath) : undefined) : mediaUrl(supabaseUrl, x.media.path),
    video_url: isVideo(x) && x.media ? videoUrl(supabaseUrl, x.media.path) : undefined,
    starts_at: isoForPlaylist(x.startsAt),
    ends_at: isoForPlaylist(x.endsAt),
    duration_s: x.durationS ?? undefined,
    days_of_week: dbDaysToPlaylist(x.daysOfWeek),
    priority: x.priority,
    sort_order: x.sortOrder,
    status: "active",
  }));
  const r = parseSlides(raw);
  return { items: r.items, warnings: r.warnings.map((w) => w.replace("sample-slides.json", "bundle")) };
}

/** Every file the current bundle needs offline: the logo, posters, videos + thumbnails, template images. */
export function referencedMedia(b: Bundle, supabaseUrl: string): string[] {
  const urls = new Set<string>();
  if (b.org.logoPath) urls.add(mediaUrl(supabaseUrl, b.org.logoPath));
  for (const x of b.slides) {
    if (x.media && isVideo(x)) {
      urls.add(videoUrl(supabaseUrl, x.media.path));
      if (x.media.thumbPath) urls.add(mediaUrl(supabaseUrl, x.media.thumbPath));
    } else if (x.media) urls.add(mediaUrl(supabaseUrl, x.media.path));
    for (const k of IMAGE_FIELD_KEYS) if (isPath(x.fields[k])) urls.add(mediaUrl(supabaseUrl, x.fields[k] as string));
  }
  return [...urls];
}

// ------------------------------------------------------------------ storage

export interface StoredBundle {
  bundle: Bundle;
  savedAt: number;
  suspended: boolean;
}
export interface BundleStore {
  get(): Promise<StoredBundle | null>;
  put(v: StoredBundle): Promise<void>;
  clear(): Promise<void>;
}

const DB = "masjid-view-bundle";
const STORE = "kv";
const KEY = "current";

function openDb(idb: IDBFactory): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = idb.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** The last good bundle in IndexedDB (survives reboots; read first on every boot). */
export function idbBundleStore(idb: IDBFactory | undefined = globalThis.indexedDB): BundleStore {
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | void): Promise<T | undefined> => {
    if (!idb) return undefined;
    const db = await openDb(idb);
    if (!db) return undefined;
    return new Promise<T | undefined>((resolve) => {
      try {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req ? (req.result as T) : undefined);
        tx.onerror = () => resolve(undefined);
        tx.onabort = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    }).finally(() => db.close());
  };
  return {
    async get() {
      const v = await run<StoredBundle>("readonly", (s) => s.get(KEY));
      if (!v || !isObj(v) || !isObj((v as StoredBundle).bundle)) return null;
      // Re-check the stored copy: a corrupted entry must not break the boot.
      const again = parseBundleAnswer({ status: "ok", ...(v as StoredBundle).bundle });
      return again.kind === "ok" ? { bundle: again.bundle, savedAt: Number(v.savedAt) || 0, suspended: v.suspended === true } : null;
    },
    async put(v) {
      await run("readwrite", (s) => s.put(v, KEY));
    },
    async clear() {
      await run("readwrite", (s) => s.delete(KEY));
    },
  };
}

// ------------------------------------------------------------------ sync loop

export type BundleStatus = "starting" | "ok" | "unchanged" | "offline" | "invalid" | "suspended" | "revoked";

export interface BundleState {
  bundle: Bundle | null;
  /** Where the bundle on screen came from. */
  from: "cache" | "live" | null;
  status: BundleStatus;
  /** Masjid suspended: only a later 'ok' / 'unchanged' answer clears it (never a network error). */
  suspended: boolean;
  /** Last answer from the server (any status), epoch ms. */
  lastSync: number | null;
  error: string | null;
  /** Wait before the next sync (60 s by day, 120 s at night), shown in the debug overlay. */
  intervalMs?: number;
}

export interface BundleSyncDeps {
  /** screen_bundle(secret, since, appVersion) */
  call: (since: number) => Promise<{ data: unknown; error: { message: string } | null }>;
  store: BundleStore;
  onState: (s: BundleState) => void;
  now?: () => number;
  /** Fixed ms, or asked before every wait (bundleIntervalAt: 120 s at night). Errors or nonsense → 60 s. */
  intervalMs?: number | (() => number | Promise<number>);
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  /** Owner commands (§7.5): true when this id should run now (createCommandGate). Missing → ignored. */
  claimCommand?: (cmd: TvCommand) => boolean;
  /** 'reload' command: reload the page (location.reload on the TV). */
  reload?: () => void;
  /** A command ran (debug overlay / monitoring). */
  onCommand?: (cmd: TvCommand) => void;
}

export const BUNDLE_INTERVAL_MS = 60_000;

export function startBundleSync(d: BundleSyncDeps): { ready: Promise<void>; syncNow: () => Promise<void>; stop: () => void } {
  const now = d.now ?? Date.now;
  const setTimer = d.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = d.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const nextInterval = async (): Promise<number> => {
    try {
      const v = typeof d.intervalMs === "function" ? await d.intervalMs() : (d.intervalMs ?? BUNDLE_INTERVAL_MS);
      return Number.isFinite(v) && v > 0 ? v : BUNDLE_INTERVAL_MS;
    } catch {
      return BUNDLE_INTERVAL_MS;
    }
  };
  let state: BundleState = { bundle: null, from: null, status: "starting", suspended: false, lastSync: null, error: null };
  let stopped = false;
  let timer: unknown = null;
  let busy = false;
  /** A bundle without islamicEvents/roster was re-asked in full once this run (see Bundle.lacksEnhancements). */
  let refetchedFull = false;
  /** A 'resync' command: calls ask with since = 0 until a full bundle has arrived. */
  let forceFull = false;

  const emit = (patch: Partial<BundleState>) => {
    state = { ...state, ...patch };
    if (!stopped) d.onState(state);
  };
  const finished = () => stopped || state.status === "revoked";
  const schedule = async () => {
    if (finished()) return;
    const ms = await nextInterval();
    if (finished()) return; // stopped or revoked while asking
    if (ms !== state.intervalMs) emit({ intervalMs: ms });
    timer = setTimer(() => {
      timer = null;
      void tick().then(schedule);
    }, ms);
  };

  async function tick() {
    if (stopped || busy || state.status === "revoked") return;
    busy = true;
    let again = false;
    try {
      let res: { data: unknown; error: { message: string } | null };
      try {
        // An older stored bundle lacks the 0012 keys; 'unchanged' would keep it until the next content
        // change, so ask for the full bundle once.
        let since = state.bundle?.version ?? 0;
        // (also a bundle stored before kuliahSchedule existed: it was parsed by an older app)
        const stale = state.bundle && (state.bundle.lacksEnhancements || !Array.isArray(state.bundle.kuliahSchedule));
        if (stale && !refetchedFull) since = 0;
        if (forceFull) since = 0;
        if (since === 0) refetchedFull = true;
        res = await d.call(since);
      } catch (e) {
        res = { data: null, error: { message: (e as Error)?.message ?? String(e) } };
      }
      if (stopped) return;
      if (res.error) return emit({ status: "offline", error: res.error.message });
      const a = parseBundleAnswer(res.data);
      const t = now();
      if (a.kind === "ok") {
        forceFull = false;
        await d.store.put({ bundle: a.bundle, savedAt: t, suspended: false });
        emit({ bundle: a.bundle, from: "live", status: "ok", suspended: false, lastSync: t, error: null });
      } else if (a.kind === "unchanged") {
        if (state.suspended && state.bundle) await d.store.put({ bundle: state.bundle, savedAt: t, suspended: false });
        emit({ status: "unchanged", suspended: false, lastSync: t, error: null });
      } else if (a.kind === "suspended") {
        if (state.bundle) await d.store.put({ bundle: state.bundle, savedAt: t, suspended: true });
        emit({ status: "suspended", suspended: true, lastSync: t, error: null });
      } else if (a.kind === "revoked") {
        await d.store.clear();
        emit({ bundle: null, from: null, status: "revoked", suspended: false, lastSync: t, error: null });
      } else {
        emit({ status: "invalid", lastSync: t, error: a.reason });
      }
      if ((a.kind === "ok" || a.kind === "unchanged") && a.cmd && d.claimCommand?.(a.cmd)) {
        d.onCommand?.(a.cmd);
        if (a.cmd.kind === "reload") {
          d.reload?.();
        } else {
          // Ask for a full bundle now. It replaces the stored copy when it arrives; the stored copy is
          // not deleted first, so a TV that is offline (or reboots) meanwhile never goes blank.
          forceFull = true;
          again = true;
        }
      }
    } finally {
      busy = false;
    }
    if (again && !stopped) await tick();
  }

  const ready = (async () => {
    const cached = await d.store.get().catch(() => null);
    if (stopped) return;
    if (cached) emit({ bundle: cached.bundle, from: "cache", status: "starting", suspended: cached.suspended });
    await tick();
    await schedule();
  })();

  return {
    ready,
    syncNow: tick,
    stop() {
      stopped = true;
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
  };
}