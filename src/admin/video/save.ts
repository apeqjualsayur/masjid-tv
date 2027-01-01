// Saving a video slide (_specs/98 V1): upload the video to video/{org}/{uuid}.mp4 and its thumbnail
// to media/{org}/{uuid}.webp → media row (kind video) → slide (type video). Edit with a new video:
// the slide points at the new one first, then the old video, its thumbnail and row go (best effort).
// Schedule-only edits update the slide. The database sets the slide length from the video.
// Order is unit-tested (save.test.ts).
import type { Encoded } from "../poster/encode";
import type { PosterBackend, SlideStatus } from "../poster/save";
import type { SlideScheduleRow } from "../schedule/logic";
import { slideSeconds, storedSeconds } from "./logic";

export interface NewVideo {
  file: Blob;
  width: number;
  height: number;
  durationS: number;
  thumb: Encoded;
}

export interface VideoSaveInput {
  orgId: string;
  video: NewVideo | null;
  schedule: SlideScheduleRow;
  status: SlideStatus;
  existing?: { slideId: string; path: string; thumbPath: string | null } | null;
}

const thumbType = (ext: Encoded["ext"]) => (ext === "webp" ? "image/webp" : "image/jpeg");

async function dropVideo(b: PosterBackend, path: string, thumbPath: string | null): Promise<boolean> {
  const row = await b.deleteMedia(path).then(() => true, () => false);
  const file = await b.removeObject(path).then(() => true, () => false);
  const thumb = thumbPath ? await b.removeObject(thumbPath).then(() => true, () => false) : true;
  return row && file && thumb;
}

export async function saveVideo(b: PosterBackend, input: VideoSaveInput, newId: () => string): Promise<{ slideId: string; oldRemoved: boolean }> {
  const { orgId, video, schedule, status, existing } = input;
  if (!video) {
    if (!existing) throw new Error("no_video");
    // duration_s stays the video's (the database trigger sets it again anyway)
    const rest: Partial<SlideScheduleRow> = { ...schedule };
    delete rest.duration_s;
    await b.updateSlide(existing.slideId, { ...rest, status });
    return { slideId: existing.slideId, oldRemoved: true };
  }
  const id = newId();
  const path = `${orgId}/${id}.mp4`;
  const thumbPath = `${orgId}/${id}.${video.thumb.ext}`;
  await b.uploadObject(thumbPath, video.thumb.blob, thumbType(video.thumb.ext));
  try {
    await b.uploadObject(path, video.file, "video/mp4");
  } catch (e) {
    await b.removeObject(thumbPath).catch(() => undefined);
    throw e;
  }
  let slideId: string;
  let rowMade = false;
  try {
    const mediaId = await b.insertMedia({
      org_id: orgId,
      path,
      kind: "video",
      width: video.width,
      height: video.height,
      bytes: video.file.size,
      duration_s: storedSeconds(video.durationS),
      thumb_path: thumbPath,
    });
    rowMade = true;
    const row = { ...schedule, duration_s: slideSeconds(video.durationS), status };
    if (existing) {
      await b.updateSlide(existing.slideId, { media_id: mediaId, ...row });
      slideId = existing.slideId;
    } else {
      slideId = await b.insertSlide({ org_id: orgId, type: "video", media_id: mediaId, template_key: null, fields: {}, ...row });
    }
  } catch (e) {
    if (rowMade) await dropVideo(b, path, thumbPath);
    else {
      await b.removeObject(path).catch(() => undefined);
      await b.removeObject(thumbPath).catch(() => undefined);
    }
    throw e;
  }
  const oldRemoved = existing && existing.path !== path ? await dropVideo(b, existing.path, existing.thumbPath) : true;
  return { slideId, oldRemoved };
}
