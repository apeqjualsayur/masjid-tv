import { describe, expect, it } from "vitest";
import { readVideoFourcc, videoFourccInMoov, type ReadAt } from "./mp4";

const enc = (s: string) => [...s].map((c) => c.charCodeAt(0));
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
function box(type: string, ...body: number[][]): number[] {
  const payload = body.flat();
  return [...u32(8 + payload.length), ...enc(type), ...payload];
}
const hdlr = (h: string) => box("hdlr", [0, 0, 0, 0], [0, 0, 0, 0], enc(h), new Array(12).fill(0), [0]);
const stsd = (fourcc: string) => box("stsd", [0, 0, 0, 0], u32(1), box(fourcc, new Array(70).fill(0)));
const trak = (handler: string, fourcc: string) => box("trak", box("tkhd", new Array(20).fill(0)), box("mdia", box("mdhd", new Array(24).fill(0)), hdlr(handler), box("minf", box("stbl", stsd(fourcc)))));
const moov = (...traks: number[][]) => box("moov", box("mvhd", new Array(100).fill(0)), ...traks);
const ftyp = box("ftyp", enc("isom"), u32(512), enc("isomavc1"));
const mdat = box("mdat", new Array(4000).fill(7));

const reader = (bytes: Uint8Array): ReadAt => async (o, l) => bytes.slice(o, o + l);

describe("MP4 codec", () => {
  it("finds the video track's sample entry, skipping the audio track", () => {
    expect(videoFourccInMoov(new Uint8Array(moov(trak("soun", "mp4a"), trak("vide", "avc1"))))).toBe("avc1");
    expect(videoFourccInMoov(new Uint8Array(moov(trak("vide", "hvc1"))))).toBe("hvc1");
    expect(videoFourccInMoov(new Uint8Array(moov(trak("soun", "mp4a"))))).toBeNull();
  });

  it("reads moov at the start (fast start) or after mdat (phone recordings)", async () => {
    const start = new Uint8Array([...ftyp, ...moov(trak("vide", "avc1")), ...mdat]);
    const end = new Uint8Array([...ftyp, ...mdat, ...moov(trak("vide", "hev1"))]);
    expect(await readVideoFourcc(reader(start), start.length)).toBe("avc1");
    expect(await readVideoFourcc(reader(end), end.length)).toBe("hev1");
  });

  it("handles 64-bit box sizes", async () => {
    const big = [...u32(1), ...enc("mdat"), ...u32(0), ...u32(16 + 100), ...new Array(100).fill(0)];
    const f = new Uint8Array([...ftyp, ...big, ...moov(trak("vide", "avc1"))]);
    expect(await readVideoFourcc(reader(f), f.length)).toBe("avc1");
  });

  it("gives up on files that are not MP4", async () => {
    const junk = new Uint8Array(enc("not a video at all, just text"));
    expect(await readVideoFourcc(reader(junk), junk.length)).toBeNull();
    expect(await readVideoFourcc(reader(new Uint8Array(0)), 0)).toBeNull();
  });
});
