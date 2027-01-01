// Video slide rules (_specs/98-PRD-video-slides.md). Pure: no React, no Supabase.
// The database keeps a harder guard (4 files / 85 MB per masjid, migration 0020); these are the
// limits admins see.

export const ACCEPT = ["video/mp4"] as const;
export const MAX_BYTES = 25_000_000; // bucket 'video' file_size_limit
export const MAX_SECONDS = 60;
export const MIN_SECONDS = 2;
export const MAX_EDGE = 1920;
export const ORG_MAX_COUNT = 3;
export const ORG_MAX_BYTES = 60_000_000;
/** Shortest slide the database allows (slides.duration_s ≥ 5). */
export const MIN_SLIDE_SECONDS = 5;

/** i18n key when the picked file cannot be used (before reading it), else null. */
export function fileError(type: string, name: string, bytes: number): string | null {
  const mp4 = (ACCEPT as readonly string[]).includes(type) || (!type && /\.mp4$/i.test(name));
  if (!mp4) return /\.(mov|hevc|heic)$/i.test(name) || type === "video/quicktime" ? "video.err.mov" : "video.err.type";
  if (bytes <= 0) return "video.err.empty";
  if (bytes > MAX_BYTES) return "video.err.tooBig";
  return null;
}

export type Codec = "h264" | "hevc" | "other" | "unknown";

/** Sample entry fourcc (MP4 stsd) → codec family. */
export function codecOf(fourcc: string | null): Codec {
  if (!fourcc) return "unknown";
  if (fourcc === "avc1" || fourcc === "avc3") return "h264";
  if (fourcc === "hvc1" || fourcc === "hev1" || fourcc === "dvh1" || fourcc === "dvhe") return "hevc";
  return "other";
}

export interface Probe {
  codec: Codec;
  durationS: number;
  width: number;
  height: number;
}

/** i18n key when the video itself cannot be used, else null. */
export function probeError(p: Probe): string | null {
  if (p.codec === "hevc") return "video.err.hevc";
  if (p.codec === "other") return "video.err.codec";
  if (p.codec === "unknown") return "video.err.decode";
  if (!Number.isFinite(p.durationS) || p.durationS <= 0 || p.width <= 0 || p.height <= 0) return "video.err.decode";
  if (p.durationS < MIN_SECONDS) return "video.err.tooShort";
  if (p.durationS > MAX_SECONDS + 0.5) return "video.err.tooLong";
  if (Math.max(p.width, p.height) > MAX_EDGE) return "video.err.tooLarge";
  return null;
}

/** Length as stored (media.duration_s numeric(6,2)). */
export const storedSeconds = (durationS: number) => Math.round(durationS * 100) / 100;

/** Slide length on the TV: the stored length rounded up, at least 5 (the database trigger does the same). */
export function slideSeconds(durationS: number): number {
  return Math.max(MIN_SLIDE_SECONDS, Math.ceil(storedSeconds(durationS)));
}

export interface VideoQuota {
  enabled: boolean;
  count: number;
  bytes: number;
  maxCount: number;
  maxBytes: number;
  fileMaxBytes: number;
  maxSeconds: number;
  platformFull: boolean;
}

/** video_quota() → typed, with the admin limits as fallbacks. */
export function parseQuota(raw: unknown): VideoQuota | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const n = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    enabled: r.enabled === true,
    count: n(r.count, 0),
    bytes: n(r.bytes, 0),
    maxCount: n(r.maxCount, ORG_MAX_COUNT),
    maxBytes: n(r.maxBytes, ORG_MAX_BYTES),
    fileMaxBytes: n(r.fileMaxBytes, MAX_BYTES),
    maxSeconds: n(r.maxSeconds, MAX_SECONDS),
    platformFull: r.platformFull === true,
  };
}

/**
 * i18n key when this masjid cannot add the new file, else null. `replacingBytes`: size of the video
 * being replaced (edit mode), which is freed afterwards and so does not count.
 */
export function quotaError(q: VideoQuota, newBytes: number, replacingBytes: number | null): string | null {
  if (!q.enabled) return "video.err.disabled";
  if (q.platformFull) return "video.err.platformFull";
  const replacing = replacingBytes !== null;
  const count = q.count - (replacing ? 1 : 0);
  const bytes = q.bytes - (replacingBytes ?? 0);
  if (count >= q.maxCount) return "video.err.quotaCount";
  if (bytes + newBytes > q.maxBytes) return "video.err.quotaBytes";
  return null;
}

/** Can "Video baharu" be offered at all (no file picked yet)? */
export function canAddNew(q: VideoQuota | null): boolean {
  return Boolean(q && q.enabled && !q.platformFull && q.count < q.maxCount && q.bytes < q.maxBytes);
}

/** Database error → i18n key (migration 0020 raises these). */
export function saveErrorKey(message: string): string | null {
  for (const k of ["video_disabled", "video_quota", "video_missing", "video_media_kind"]) if (message.includes(k)) return `video.err.${k}`;
  if (/row-level security|violates row-level/i.test(message)) return "video.err.rls";
  return null;
}

/** "0:45", "1:00". */
export function fmtDuration(s: number): string {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}
