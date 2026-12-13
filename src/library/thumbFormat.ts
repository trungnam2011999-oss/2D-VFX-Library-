/**
 * Thumbnail file format (Render settings > Thumbnail render > Format, spec 7.2).
 * WebM loop is the default; the choice is remembered and used by every thumbnail render.
 */
export type ThumbFormat = 'webm' | 'webp' | 'png';

const KEY = 'fxstack_thumb_format';

export function getThumbFormat(): ThumbFormat {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'webp' || v === 'png' || v === 'webm') return v;
  } catch {
    /* no storage */
  }
  return 'webm';
}

export function setThumbFormat(f: ThumbFormat): void {
  try {
    localStorage.setItem(KEY, f);
  } catch {
    /* no storage */
  }
}

/** Thumbnails stored as an image (animated WebP / PNG) instead of a video. */
export function isImageThumb(file: string): boolean {
  return /\.(webp|png)$/i.test(file);
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(`The browser cannot encode ${type}.`))), type, quality)
  );
}

export function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return canvasBlob(canvas, 'image/png');
}

/** Encodes one frame as a still WebP and returns its RIFF chunks (VP8 / VP8L, plus ALPH), without the VP8X header. */
export async function canvasToWebpChunks(canvas: HTMLCanvasElement, quality = 0.8): Promise<Uint8Array> {
  const blob = await canvasBlob(canvas, 'image/webp', quality);
  if (blob.type !== 'image/webp') throw new Error('This browser cannot encode WebP.');
  const buf = new Uint8Array(await blob.arrayBuffer());
  const tag = (o: number) => String.fromCharCode(buf[o], buf[o + 1], buf[o + 2], buf[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP') throw new Error('Unexpected WebP data.');
  const parts: Uint8Array[] = [];
  let o = 12;
  while (o + 8 <= buf.length) {
    const id = tag(o);
    const size = buf[o + 4] | (buf[o + 5] << 8) | (buf[o + 6] << 16) | (buf[o + 7] << 24);
    const end = o + 8 + size + (size & 1);
    // Only image data may sit inside an animation frame (no VP8X / ICCP / EXIF).
    if (id === 'ALPH' || id === 'VP8 ' || id === 'VP8L') parts.push(buf.subarray(o, Math.min(end, buf.length)));
    o = end;
  }
  return concat(parts);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function u24(v: number): number[] {
  return [v & 255, (v >> 8) & 255, (v >> 16) & 255];
}
function u32(v: number): number[] {
  return [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
}
function chunk(id: string, data: Uint8Array): Uint8Array {
  const head = new Uint8Array(8);
  for (let i = 0; i < 4; i++) head[i] = id.charCodeAt(i);
  head.set(u32(data.length), 4);
  return concat(data.length & 1 ? [head, data, new Uint8Array(1)] : [head, data]);
}

/** Builds a looping animated WebP from frames made by canvasToWebpChunks (all the same size). */
export function muxAnimatedWebp(frames: Uint8Array[], width: number, height: number, frameMs: number): Blob {
  const hasAlpha = frames.some((f) => String.fromCharCode(f[0], f[1], f[2], f[3]) === 'ALPH');
  const vp8x = new Uint8Array([hasAlpha ? 0x12 : 0x02, 0, 0, 0, ...u24(width - 1), ...u24(height - 1)]);
  const anim = new Uint8Array([0, 0, 0, 0, 0, 0]); // background colour, loop forever
  const dur = Math.max(1, Math.round(frameMs));
  const anmf = frames.map((f) =>
    chunk('ANMF', concat([new Uint8Array([...u24(0), ...u24(0), ...u24(width - 1), ...u24(height - 1), ...u24(dur), 0x02]), f]))
  );
  const body = concat([new Uint8Array([0x57, 0x45, 0x42, 0x50]), chunk('VP8X', vp8x), chunk('ANIM', anim), ...anmf]);
  const riff = concat([new Uint8Array([0x52, 0x49, 0x46, 0x46, ...u32(body.length)]), body]);
  return new Blob([riff.buffer as ArrayBuffer], { type: 'image/webp' });
}
