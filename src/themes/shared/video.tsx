"use client";
// Video slides (_specs/98 V2), shared by every theme's poster component. The theme draws the
// thumbnail exactly like a poster (blurred backdrop + contained picture); this layer plays the video
// on top of it, muted, contained, once per showing. While the video loads, and if it cannot play
// (not downloaded yet and offline, or a codec the TV box lacks), the thumbnail simply stays.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { SlideView } from "@/templates";

export interface PosterVideoProps {
  url: string;
  /** When this showing started (playlist time): a new showing restarts the video. */
  startMs: number;
  /** Seconds into the showing at this render: a TV that boots mid-slide joins at the same point. */
  offsetS: number;
}

/** The video part of a poster slide, or undefined for a plain poster / template. */
export function videoOf(slide: SlideView | undefined): PosterVideoProps | undefined {
  if (!slide || slide.kind !== "poster" || !slide.videoUrl) return undefined;
  return { url: slide.videoUrl, startMs: slide.videoStartMs ?? 0, offsetS: slide.videoOffsetS ?? 0 };
}

/** Where to start: only when joining late, and never past the end (a late join shows the last second). */
export function seekTarget(offsetS: number, durationS: number): number {
  if (!(offsetS > 0.5) || !Number.isFinite(durationS) || durationS <= 0) return 0;
  return Math.min(offsetS, Math.max(0, durationS - 0.25));
}

const FILL: CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" };

function Player({ url, offsetS }: { url: string; offsetS: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  // The offset as it was when this showing mounted, plus the time spent loading.
  const mount = useRef({ offsetS, at: typeof performance !== "undefined" ? performance.now() : 0 });
  useEffect(() => {
    const el = ref.current;
    return () => {
      // Free the decoder at once (old TV boxes have one or two).
      if (el) {
        el.pause();
        el.removeAttribute("src");
        el.load();
      }
    };
  }, []);
  if (failed) return null;
  return (
    <video
      ref={ref}
      src={url}
      muted
      autoPlay
      playsInline
      preload="auto"
      disablePictureInPicture
      disableRemotePlayback
      aria-hidden
      data-video-slide=""
      style={FILL}
      onLoadedMetadata={(e) => {
        const el = e.currentTarget;
        const waited = (performance.now() - mount.current.at) / 1000;
        const to = seekTarget(mount.current.offsetS + waited, el.duration);
        if (to > 0) el.currentTime = to;
        el.muted = true;
        el.play().catch(() => undefined);
      }}
      onError={() => setFailed(true)}
    />
  );
}

/** Keyed by the showing, so every pass through the playlist starts the video again. */
export function PosterVideo({ video }: { video: PosterVideoProps | undefined }) {
  if (!video) return null;
  return <Player key={`${video.url}@${video.startMs}`} url={video.url} offsetS={video.offsetS} />;
}
