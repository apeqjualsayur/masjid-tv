import { describe, expect, it, vi } from "vitest";
import type { Encoded } from "../poster/encode";
import type { PosterBackend } from "../poster/save";
import type { SlideScheduleRow } from "../schedule/logic";
import { saveVideo, type NewVideo } from "./save";

const schedule: SlideScheduleRow = { starts_at: "2027-01-02T00:00:00.000Z", ends_at: null, duration_s: 15, days_of_week: null, priority: false, screen_ids: null };
const thumb: Encoded = { blob: new Blob([new Uint8Array(50)], { type: "image/webp" }), width: 1920, height: 1080, ext: "webp", originalWidth: 1920, originalHeight: 1080 };
const video: NewVideo = { file: new Blob([new Uint8Array(900)], { type: "video/mp4" }), width: 1920, height: 1080, durationS: 44.321, thumb };

function backend(over: Partial<PosterBackend> = {}) {
  const calls: string[] = [];
  const b: PosterBackend = {
    uploadObject: vi.fn(async (p: string, _b: Blob, ct: string) => void calls.push(`upload ${p} ${ct}`)),
    insertMedia: vi.fn(async (r) => (calls.push(`media ${r.path} ${r.kind} ${r.bytes} ${r.duration_s} ${r.thumb_path}`), "media-new")),
    insertSlide: vi.fn(async (r) => (calls.push(`slide insert ${r.type} ${r.media_id} ${r.duration_s} ${r.status}`), "slide-1")),
    updateSlide: vi.fn(async (id: string, p: Record<string, unknown>) => void calls.push(`slide update ${id} ${p.media_id ?? "-"} ${p.duration_s ?? "-"} ${p.status}`)),
    deleteMedia: vi.fn(async (p: string) => void calls.push(`delete media ${p}`)),
    removeObject: vi.fn(async (p: string) => void calls.push(`remove ${p}`)),
    ...over,
  };
  return { b, calls };
}

describe("saveVideo", () => {
  it("new video: thumbnail → video → media row (kind video) → slide (type video, length of the video)", async () => {
    const { b, calls } = backend();
    expect(await saveVideo(b, { orgId: "org", video, schedule, status: "published" }, () => "v1")).toEqual({ slideId: "slide-1", oldRemoved: true });
    expect(calls).toEqual([
      "upload org/v1.webp image/webp",
      "upload org/v1.mp4 video/mp4",
      "media org/v1.mp4 video 900 44.32 org/v1.webp",
      "slide insert video media-new 45 published",
    ]);
  });

  it("a failed video upload removes the thumbnail", async () => {
    const { b, calls } = backend({ uploadObject: vi.fn(async (p: string) => (p.endsWith(".mp4") ? Promise.reject(new Error("413")) : void calls.push(`upload ${p}`))) });
    await expect(saveVideo(b, { orgId: "org", video, schedule, status: "published" }, () => "v1")).rejects.toThrow("413");
    expect(calls).toEqual(["upload org/v1.webp", "remove org/v1.webp"]);
  });

  it("a refused media row (quota) removes both files", async () => {
    const { b, calls } = backend({ insertMedia: vi.fn(async () => Promise.reject({ message: "video_quota" })) });
    await expect(saveVideo(b, { orgId: "org", video, schedule, status: "published" }, () => "v1")).rejects.toMatchObject({ message: "video_quota" });
    expect(calls.slice(2)).toEqual(["remove org/v1.mp4", "remove org/v1.webp"]);
  });

  it("a failed slide insert removes the row and both files", async () => {
    const { b, calls } = backend({ insertSlide: vi.fn(async () => Promise.reject(new Error("rls"))) });
    await expect(saveVideo(b, { orgId: "org", video, schedule, status: "draft" }, () => "v1")).rejects.toThrow("rls");
    expect(calls.slice(3)).toEqual(["delete media org/v1.mp4", "remove org/v1.mp4", "remove org/v1.webp"]);
  });

  it("edit with a new video: slide first, then the old video, thumbnail and row", async () => {
    const { b, calls } = backend();
    const r = await saveVideo(b, { orgId: "org", video, schedule, status: "published", existing: { slideId: "s9", path: "org/old.mp4", thumbPath: "org/old.webp" } }, () => "v2");
    expect(r).toEqual({ slideId: "s9", oldRemoved: true });
    expect(calls.slice(3)).toEqual(["slide update s9 media-new 45 published", "delete media org/old.mp4", "remove org/old.mp4", "remove org/old.webp"]);
  });

  it("edit: an old file that cannot be deleted is reported, not thrown", async () => {
    const { b } = backend({ removeObject: vi.fn(async (p: string) => (p.startsWith("org/old") ? Promise.reject(new Error("x")) : undefined)) });
    const r = await saveVideo(b, { orgId: "org", video, schedule, status: "published", existing: { slideId: "s9", path: "org/old.mp4", thumbPath: "org/old.webp" } }, () => "v2");
    expect(r.oldRemoved).toBe(false);
  });

  it("schedule-only edit: one update, the slide length is left alone", async () => {
    const { b, calls } = backend();
    await saveVideo(b, { orgId: "org", video: null, schedule, status: "draft", existing: { slideId: "s9", path: "org/old.mp4", thumbPath: "org/old.webp" } }, () => "x");
    expect(calls).toEqual(["slide update s9 - - draft"]);
  });

  it("no video and nothing to edit is a bug", async () => {
    const { b } = backend();
    await expect(saveVideo(b, { orgId: "org", video: null, schedule, status: "draft" }, () => "x")).rejects.toThrow("no_video");
  });
});
