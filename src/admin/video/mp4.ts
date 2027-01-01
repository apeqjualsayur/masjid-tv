// Reads the video codec of an MP4 file in the browser without decoding it: the fourcc of the first
// sample entry (stsd) of the first video track (hdlr 'vide'). Only the box headers and the moov box
// are read, wherever moov sits (start or end of the file). Pure parsing on bytes + a small reader.

/** Reads `length` bytes at `offset` (File/Blob.slice in the browser, a Uint8Array in tests). */
export type ReadAt = (offset: number, length: number) => Promise<Uint8Array>;

const MAX_MOOV = 16 * 1024 * 1024;

function u32(b: Uint8Array, i: number): number {
  return ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
}
function type4(b: Uint8Array, i: number): string {
  return String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
}

interface Box {
  type: string;
  start: number;
  /** Payload start and end (exclusive), relative to the buffer. */
  body: number;
  end: number;
}

/** Child boxes of b[from, to). Stops at the first malformed header. */
export function boxes(b: Uint8Array, from: number, to: number): Box[] {
  const out: Box[] = [];
  let i = from;
  while (i + 8 <= to) {
    let size = u32(b, i);
    const type = type4(b, i + 4);
    let header = 8;
    if (size === 1) {
      if (i + 16 > to) break;
      size = u32(b, i + 8) * 2 ** 32 + u32(b, i + 12);
      header = 16;
    } else if (size === 0) size = to - i;
    if (size < header || i + size > to) break;
    out.push({ type, start: i, body: i + header, end: i + size });
    i += size;
  }
  return out;
}

const child = (b: Uint8Array, parent: Box, type: string) => boxes(b, parent.body, parent.end).find((x) => x.type === type);

/** The fourcc of the first video track's sample entry in a moov box's bytes, or null. */
export function videoFourccInMoov(moov: Uint8Array): string | null {
  const root = boxes(moov, 0, moov.length).find((x) => x.type === "moov");
  if (!root) return null;
  for (const trak of boxes(moov, root.body, root.end).filter((x) => x.type === "trak")) {
    const mdia = child(moov, trak, "mdia");
    if (!mdia) continue;
    const hdlr = child(moov, mdia, "hdlr");
    // hdlr: version/flags (4) + pre_defined (4) + handler_type (4)
    if (!hdlr || hdlr.body + 12 > hdlr.end || type4(moov, hdlr.body + 8) !== "vide") continue;
    const minf = child(moov, mdia, "minf");
    const stbl = minf && child(moov, minf, "stbl");
    const stsd = stbl && child(moov, stbl, "stsd");
    // stsd: version/flags (4) + entry_count (4), then sample entries (boxes)
    if (!stsd || stsd.body + 16 > stsd.end) continue;
    const first = boxes(moov, stsd.body + 8, stsd.end)[0];
    if (first) return first.type;
  }
  return null;
}

/** Walks the top-level boxes with small reads, then reads moov and returns the video fourcc. */
export async function readVideoFourcc(read: ReadAt, size: number): Promise<string | null> {
  let offset = 0;
  for (let guard = 0; guard < 64 && offset + 8 <= size; guard++) {
    const h = await read(offset, Math.min(16, size - offset));
    if (h.length < 8) return null;
    let boxSize = u32(h, 0);
    const type = type4(h, 4);
    if (boxSize === 1) {
      if (h.length < 16) return null;
      boxSize = u32(h, 8) * 2 ** 32 + u32(h, 12);
    } else if (boxSize === 0) boxSize = size - offset;
    if (boxSize < 8) return null;
    if (type === "moov") {
      if (boxSize > MAX_MOOV) return null;
      return videoFourccInMoov(await read(offset, boxSize));
    }
    offset += boxSize;
  }
  return null;
}

/** ReadAt over a File/Blob. */
export const blobReader =
  (blob: Blob): ReadAt =>
  async (offset, length) =>
    new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
