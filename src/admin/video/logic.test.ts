import { describe, expect, it } from "vitest";
import { canAddNew, codecOf, fileError, fmtDuration, parseQuota, probeError, quotaError, saveErrorKey, slideSeconds, type VideoQuota } from "./logic";
import { bucketOf } from "@/lib/media-bucket";

const q = (over: Partial<VideoQuota> = {}): VideoQuota => ({ enabled: true, count: 0, bytes: 0, maxCount: 3, maxBytes: 60e6, fileMaxBytes: 25e6, maxSeconds: 60, platformFull: false, ...over });

describe("fileError", () => {
  it("accepts MP4 up to 25 MB", () => {
    expect(fileError("video/mp4", "a.mp4", 25_000_000)).toBeNull();
    expect(fileError("", "klip.MP4", 1000)).toBeNull();
  });
  it("rejects other types, iPhone .mov, empty and too big", () => {
    expect(fileError("video/webm", "a.webm", 10)).toBe("video.err.type");
    expect(fileError("video/quicktime", "IMG_1.MOV", 10)).toBe("video.err.mov");
    expect(fileError("video/mp4", "a.mp4", 0)).toBe("video.err.empty");
    expect(fileError("video/mp4", "a.mp4", 25_000_001)).toBe("video.err.tooBig");
  });
});

describe("codec and probe", () => {
  it("maps sample entries", () => {
    expect(codecOf("avc1")).toBe("h264");
    expect(codecOf("avc3")).toBe("h264");
    expect(codecOf("hvc1")).toBe("hevc");
    expect(codecOf("hev1")).toBe("hevc");
    expect(codecOf("av01")).toBe("other");
    expect(codecOf(null)).toBe("unknown");
  });
  const ok = { codec: "h264" as const, durationS: 30, width: 1920, height: 1080 };
  it("accepts a 1080p H.264 clip of 2–60 s", () => {
    expect(probeError(ok)).toBeNull();
    expect(probeError({ ...ok, durationS: 60.4 })).toBeNull();
    expect(probeError({ ...ok, width: 1080, height: 1920 })).toBeNull();
  });
  it("explains what is wrong", () => {
    expect(probeError({ ...ok, codec: "hevc" })).toBe("video.err.hevc");
    expect(probeError({ ...ok, codec: "other" })).toBe("video.err.codec");
    expect(probeError({ ...ok, codec: "unknown" })).toBe("video.err.decode");
    expect(probeError({ ...ok, durationS: Number.NaN })).toBe("video.err.decode");
    expect(probeError({ ...ok, durationS: 1.5 })).toBe("video.err.tooShort");
    expect(probeError({ ...ok, durationS: 61 })).toBe("video.err.tooLong");
    expect(probeError({ ...ok, width: 3840, height: 2160 })).toBe("video.err.tooLarge");
  });
});

describe("slideSeconds", () => {
  it("rounds the stored length up, at least 5 s (the database trigger does the same)", () => {
    expect(slideSeconds(44.321)).toBe(45);
    expect(slideSeconds(45)).toBe(45);
    expect(slideSeconds(45.004)).toBe(45); // stored as 45.00
    expect(slideSeconds(2.5)).toBe(5);
    expect(slideSeconds(60.4)).toBe(61);
  });
});

describe("quota", () => {
  it("parses video_quota(), with fallbacks", () => {
    expect(parseQuota({ enabled: true, count: 2, bytes: "12000000", platformFull: false })).toEqual(q({ count: 2, bytes: 12e6 }));
    expect(parseQuota(null)).toBeNull();
  });
  it("3 videos and 60 MB per masjid; a replaced video does not count", () => {
    expect(quotaError(q({ count: 2, bytes: 40e6 }), 20e6, null)).toBeNull();
    expect(quotaError(q({ count: 3, bytes: 30e6 }), 1e6, null)).toBe("video.err.quotaCount");
    expect(quotaError(q({ count: 3, bytes: 30e6 }), 1e6, 10e6)).toBeNull();
    expect(quotaError(q({ count: 2, bytes: 50e6 }), 11e6, null)).toBe("video.err.quotaBytes");
    expect(quotaError(q({ count: 2, bytes: 50e6 }), 11e6, 20e6)).toBeNull();
  });
  it("switch off and platform full come first", () => {
    expect(quotaError(q({ enabled: false }), 1, null)).toBe("video.err.disabled");
    expect(quotaError(q({ platformFull: true }), 1, null)).toBe("video.err.platformFull");
  });
  it("canAddNew", () => {
    expect(canAddNew(q())).toBe(true);
    expect(canAddNew(q({ count: 3 }))).toBe(false);
    expect(canAddNew(q({ bytes: 60e6 }))).toBe(false);
    expect(canAddNew(q({ enabled: false }))).toBe(false);
    expect(canAddNew(null)).toBe(false);
  });
});

describe("helpers", () => {
  it("saveErrorKey maps the 0020 errors", () => {
    expect(saveErrorKey('new row ... "video_quota"')).toBe("video.err.video_quota");
    expect(saveErrorKey("video_disabled")).toBe("video.err.video_disabled");
    expect(saveErrorKey("new row violates row-level security policy")).toBe("video.err.rls");
    expect(saveErrorKey("boom")).toBeNull();
  });
  it("fmtDuration", () => {
    expect(fmtDuration(45)).toBe("0:45");
    expect(fmtDuration(59.6)).toBe("1:00");
  });
  it("bucketOf", () => {
    expect(bucketOf("org/a.mp4")).toBe("video");
    expect(bucketOf("org/a.webp")).toBe("media");
  });
});
