// Browser side of a picked video: codec from the MP4 boxes, then length, size and a thumbnail frame
// from a muted <video>. No decoding of the whole file, no upload.
import { encodeScaled, type Encoded } from "../poster/encode";
import { codecOf, type Probe } from "./logic";
import { blobReader, readVideoFourcc } from "./mp4";

export interface Probed extends Probe {
  /** First frame worth showing (~1 s in), WebP/JPEG ≤ 1920 px. Null if the browser could not draw it. */
  thumb: Encoded | null;
}

const once = (el: HTMLVideoElement, ok: string, ms: number) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => done(new Error("timeout")), ms);
    const onOk = () => done(null);
    const onErr = () => done(new Error("decode"));
    function done(e: Error | null) {
      clearTimeout(timer);
      el.removeEventListener(ok, onOk);
      el.removeEventListener("error", onErr);
      if (e) reject(e);
      else resolve();
    }
    el.addEventListener(ok, onOk);
    el.addEventListener("error", onErr);
  });

async function frame(el: HTMLVideoElement): Promise<Encoded | null> {
  const w = el.videoWidth;
  const h = el.videoHeight;
  return encodeScaled(w, h, (ow, oh) => {
    const canvas = document.createElement("canvas");
    canvas.width = ow;
    canvas.height = oh;
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(el, 0, 0, ow, oh);
    return (type, quality) => new Promise((r) => canvas.toBlob(r, type, quality));
  });
}

/** Codec is read first: an HEVC file is reported as such even when this browser could play it. */
export async function probeVideo(file: File): Promise<Probed> {
  const fourcc = await readVideoFourcc(blobReader(file), file.size).catch(() => null);
  const codec = codecOf(fourcc);
  const empty: Probed = { codec, durationS: 0, width: 0, height: 0, thumb: null };
  if (codec !== "h264") return empty;
  const url = URL.createObjectURL(file);
  const el = document.createElement("video");
  el.muted = true;
  el.playsInline = true;
  el.preload = "auto";
  el.src = url;
  try {
    await once(el, "loadedmetadata", 20_000);
    const base = { codec, durationS: el.duration, width: el.videoWidth, height: el.videoHeight };
    let thumb: Encoded | null = null;
    try {
      el.currentTime = Math.min(1, el.duration / 2);
      await once(el, "seeked", 10_000);
      thumb = await frame(el);
    } catch {
      thumb = null;
    }
    return { ...base, thumb };
  } catch {
    return { ...empty, codec: "unknown" };
  } finally {
    el.removeAttribute("src");
    el.load();
    URL.revokeObjectURL(url);
  }
}
