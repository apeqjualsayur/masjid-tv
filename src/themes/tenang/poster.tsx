"use client";
import type { DisplayState } from "@/core";
import { PosterVideo, type PosterVideoProps } from "../shared/video";
import { tokensOf } from "./parts";

/** Poster shown uncropped (contain) over a blurred copy of itself (PRD section 6). Lite: plain card colour, no blur. */
export function TenangPoster({ s, imageUrl, video }: { s: DisplayState; imageUrl: string; video?: PosterVideoProps }) {
  const t = tokensOf(s);
  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden", background: t.card }}>
      {!s.lite && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl}
          alt=""
          aria-hidden
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", filter: "blur(40px) brightness(0.85)", transform: "scale(1.15)" }}
        />
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={imageUrl} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" }} />
      <PosterVideo video={video} />
    </div>
  );
}