import { canvasToPng, canvasToWebpChunks, getThumbFormat, muxAnimatedWebp, type ThumbFormat } from './thumbFormat';
/**
 * Renders one (animation + skin) of a spine bundle to a looping WebM thumbnail.
 *
 * Framing (never stretches the VFX, aspect ratio is kept):
 *   1. Union the skeleton bounds over the sampled frames (a first, rough area).
 *   2. Measure the pixels that are really drawn inside that area over the animation (two passes, the second zoomed
 *      in): invisible attachments, empty slots and far-away bones no longer make the effect small or off-centre.
 *   3. The video is that box plus THUMB_PAD_PX on each side, longest side THUMB_MAX_SIDE (499px), even sizes.
 *
 * Background: fixed dark color. WebM alpha is not reliable through MediaRecorder and additive/screen
 * blended VFX turn the wrong color on a transparent background, so the dark background is baked in.
 */
import { createSpineInstance, type LoadedSpineInstance } from '../engine/spineRuntime';
import { measureAnimationBounds } from '../engine/batchRenderer';
import type { SpineBundleFiles, SpineVersionTag } from '../types/spine';

export const THUMB_FPS = 20;
export const THUMB_MAX_SIDE = 499;
export const THUMB_SCALE = 0.5;
/** Empty border around the drawn pixels, in video pixels. */
export const THUMB_PAD_PX = 24;
/** Small effects are enlarged at most this much (world unit -> video pixel), so they are not blown up into blur. */
const THUMB_MAX_UPSCALE = 2;
const MEASURE_SIDE = 512;
const MEASURE_SAMPLES = 40;
/** Sum of |R|+|G|+|B| differences from the background above which a pixel is visible. */
const VISIBLE_DIFF = 36;
const THUMB_BG: [number, number, number, number] = [11 / 255, 13 / 255, 17 / 255, 1];
const BG8 = [11, 13, 17];

export interface RenderedThumb {
  blob: Blob;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  format?: ThumbFormat;
}

/** Rounds DOWN to an even number so the 499px cap can never be pushed up to 500. */
function evenSize(value: number): number {
  return Math.max(16, Math.floor(value / 2) * 2);
}

/**
 * Pure size rule, exported so it can be tested without WebGL: the drawn box (world units) fills the video up to
 * THUMB_MAX_SIDE including THUMB_PAD_PX on each side; `scale` is video pixels per world unit.
 */
export function computeThumbSize(contentW: number, contentH: number): {
  width: number;
  height: number;
  scale: number;
} {
  const w = Math.max(1, contentW);
  const h = Math.max(1, contentH);
  const scale = Math.min(THUMB_MAX_UPSCALE, (THUMB_MAX_SIDE - THUMB_PAD_PX * 2) / Math.max(w, h));
  return {
    width: Math.min(THUMB_MAX_SIDE - 1, evenSize(w * scale + THUMB_PAD_PX * 2)),
    height: Math.min(THUMB_MAX_SIDE - 1, evenSize(h * scale + THUMB_PAD_PX * 2)),
    scale,
  };
}

type Box = { minX: number; minY: number; maxX: number; maxY: number };

/**
 * Box (world units) of the pixels that are visibly drawn inside `area` over the animation. Frames are drawn on the
 * thumbnail background; a pixel counts when it differs from it enough to be seen (a faint glow that nobody can see
 * on the dark background would otherwise make the effect small).
 * Returns null when nothing visible was drawn.
 */
function measureDrawnBox(
  instance: LoadedSpineInstance,
  canvas: HTMLCanvasElement,
  animName: string,
  fps: number,
  totalFrames: number,
  area: Box
): { box: Box; unit: number } | null {
  const aw = Math.max(1e-3, area.maxX - area.minX);
  const ah = Math.max(1e-3, area.maxY - area.minY);
  const unit = Math.max(aw, ah) / MEASURE_SIDE; // world units per measuring pixel
  const w = Math.max(8, Math.ceil(aw / unit));
  const h = Math.max(8, Math.ceil(ah / unit));
  canvas.width = w;
  canvas.height = h;
  const cam = instance.renderer.camera;
  cam.position.x = area.minX + aw / 2;
  cam.position.y = area.minY + ah / 2;
  cam.zoom = unit;
  cam.viewportWidth = w;
  cam.viewportHeight = h;
  cam.update();
  const gl = instance.gl;
  const px = new Uint8Array(w * h * 4);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const samples = Math.min(totalFrames, MEASURE_SAMPLES);
  for (let i = 0; i < samples; i++) {
    const frame = samples === totalFrames ? i : Math.round((i / Math.max(1, samples - 1)) * (totalFrames - 1));
    instance.seek(animName, frame / fps, false);
    instance.draw(THUMB_BG);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    for (let y = 0; y < h; y++) {
      let row = y * w * 4;
      for (let x = 0; x < w; x++, row += 4) {
        if (Math.abs(px[row] - BG8[0]) + Math.abs(px[row + 1] - BG8[1]) + Math.abs(px[row + 2] - BG8[2]) > VISIBLE_DIFF) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
  }
  if (!Number.isFinite(x0)) return null;
  // readPixels rows start at the bottom, like world y.
  const left = cam.position.x - (w * unit) / 2;
  const bottom = cam.position.y - (h * unit) / 2;
  return {
    box: { minX: left + x0 * unit, maxX: left + (x1 + 1) * unit, minY: bottom + y0 * unit, maxY: bottom + (y1 + 1) * unit },
    unit,
  };
}

/** Skeleton bounds, then the drawn pixels in two passes (the second zoomed in on the first result). */
function measureContentBox(
  instance: LoadedSpineInstance,
  canvas: HTMLCanvasElement,
  animName: string,
  fps: number,
  totalFrames: number
): Box {
  const b = measureRecordedBounds(instance, animName, fps, totalFrames);
  const mw = (b.maxX - b.minX) * 0.05;
  const mh = (b.maxY - b.minY) * 0.05;
  const first = measureDrawnBox(instance, canvas, animName, fps, totalFrames, {
    minX: b.minX - mw,
    minY: b.minY - mh,
    maxX: b.maxX + mw,
    maxY: b.maxY + mh,
  });
  if (!first) return b;
  const g = first.unit * 2; // the first pass can be off by its pixel size: look a bit wider
  const second = measureDrawnBox(instance, canvas, animName, fps, totalFrames, {
    minX: first.box.minX - g,
    minY: first.box.minY - g,
    maxX: first.box.maxX + g,
    maxY: first.box.maxY + g,
  });
  return (second ?? first).box;
}

const MAX_BOUNDS_SAMPLES = 120;

/** Union of the skeleton bounds over the frames that will be recorded (evenly thinned above the cap). */
function measureRecordedBounds(
  instance: LoadedSpineInstance,
  animName: string,
  fps: number,
  totalFrames: number
): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const samples = Math.min(totalFrames, MAX_BOUNDS_SAMPLES);
  for (let i = 0; i < samples; i++) {
    const frame = samples === totalFrames ? i : Math.round((i / (samples - 1)) * (totalFrames - 1));
    instance.seek(animName, frame / fps, false);
    const b = instance.getBounds();
    if (!(b.width > 0 && b.height > 0)) continue;
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    // Nothing measurable: fall back to the shared measurement so we still get a sane frame.
    return measureAnimationBounds(instance, animName, totalFrames / fps, 24);
  }
  return { minX, minY, maxX, maxY };
}

function pickMimeType(): string {
  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm';
}

export async function renderThumbnailWebM(
  bundle: SpineBundleFiles,
  options: {
    animation: string;
    skin: string;
    versionPref?: SpineVersionTag;
    fps?: number;
    isCancelled?: () => boolean;
    /** 0..1 while frames are recorded. */
    onProgress?: (fraction: number) => void;
    /** File format; default: the one picked in Render settings. */
    format?: ThumbFormat;
  }
): Promise<RenderedThumb> {
  const format = options.format ?? getThumbFormat();
  if (format === 'webm' && typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder is not available in this environment.');
  }
  const fps = options.fps ?? THUMB_FPS;
  const glCanvas = document.createElement('canvas');
  glCanvas.width = 256;
  glCanvas.height = 256;

  const instance = await createSpineInstance(glCanvas, bundle, {
    versionPref: options.versionPref ?? 'auto',
    pmaMode: 'auto',
    preserveDrawingBuffer: true,
    isCancelled: options.isCancelled,
  });

  try {
    const animInfo = instance.animations.find((a) => a.name === options.animation);
    if (!animInfo) throw new Error(`Animation "${options.animation}" not found.`);

    if (instance.skins.includes(options.skin)) {
      instance.setSkin(options.skin);
    }

    const durationSec = Math.max(0.5, animInfo.duration);
    // Last frame is strictly before `duration` so the loop restarts without a duplicated frame.
    const totalFrames = Math.max(2, Math.round(durationSec * fps));

    // 1-2. Box of the pixels really drawn over the animation (see the header comment).
    const b = measureContentBox(instance, glCanvas, animInfo.name, fps, totalFrames);
    const boundsW = Math.max(1e-3, b.maxX - b.minX);
    const boundsH = Math.max(1e-3, b.maxY - b.minY);

    // 3. Video size: the box + THUMB_PAD_PX each side, longest side < 500px.
    const size = computeThumbSize(boundsW, boundsH);

    glCanvas.width = size.width;
    glCanvas.height = size.height;

    const cam = instance.renderer.camera;
    cam.position.x = b.minX + boundsW / 2;
    cam.position.y = b.minY + boundsH / 2;
    // zoom = world units per pixel; the box always fits inside the padding after the even rounding.
    cam.zoom = Math.max(boundsW / Math.max(1, size.width - THUMB_PAD_PX * 2), boundsH / Math.max(1, size.height - THUMB_PAD_PX * 2));
    cam.viewportWidth = size.width;
    cam.viewportHeight = size.height;
    cam.update();

    // PNG still: one frame (40% into the animation). Animated WebP: every frame, muxed here.
    if (format !== 'webm') {
      const out = document.createElement('canvas');
      out.width = size.width;
      out.height = size.height;
      const octx = out.getContext('2d');
      if (!octx) throw new Error('2D canvas unavailable.');
      const drawAt = (f: number) => {
        instance.seek(animInfo.name, f / fps, false);
        instance.draw(THUMB_BG);
        octx.clearRect(0, 0, out.width, out.height);
        octx.drawImage(glCanvas, 0, 0);
      };
      if (format === 'png') {
        drawAt(Math.floor(totalFrames * 0.4));
        options.onProgress?.(1);
        return { blob: await canvasToPng(out), width: size.width, height: size.height, fps, durationSec, format };
      }
      const frames: Uint8Array[] = [];
      for (let f = 0; f < totalFrames; f++) {
        if (options.isCancelled?.()) throw new DOMException('Cancelled', 'AbortError');
        drawAt(f);
        frames.push(await canvasToWebpChunks(out));
        options.onProgress?.((f + 1) / totalFrames);
      }
      return { blob: muxAnimatedWebp(frames, size.width, size.height, 1000 / fps), width: size.width, height: size.height, fps, durationSec, format };
    }

    // 3. Record. A separate 2D canvas gives MediaRecorder clean opaque frames.
    const recCanvas = document.createElement('canvas');
    recCanvas.width = size.width;
    recCanvas.height = size.height;
    const ctx = recCanvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable.');

    // ~0.15 bit per pixel: small files, good enough for a 500px preview.
    const bitrate = Math.round(Math.min(2_500_000, Math.max(250_000, size.width * size.height * fps * 0.15)));
    const frameMs = 1000 / fps;

    let diag = '';
    const record = async (mimeType: string): Promise<Blob> => {
      // captureStream(0) + requestFrame(): every drawn frame is pushed to the encoder explicitly. With an automatic
      // frame rate a busy or throttled page sometimes delivers no frame at all (the file is just a ~110 byte header).
      const stream = recCanvas.captureStream(0);
      const track = stream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bitrate });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      let recError = '';
      recorder.onerror = (e) => {
        recError = String((e as unknown as { error?: { message?: string } }).error?.message ?? 'recorder error');
      };
      const stopped = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
      });
      // The first recording of a page can start its encoder later than a short clip lasts, and every frame is
      // dropped: wait for the recorder to really start (and give the encoder a moment) before drawing.
      const started = new Promise<void>((resolve) => {
        recorder.onstart = () => resolve();
        setTimeout(resolve, 1500);
      });
      recorder.start(250);
      await started;
      const startedAt = performance.now();
      try {
        for (let f = 0; f < totalFrames; f++) {
          if (options.isCancelled?.()) throw new DOMException('Cancelled', 'AbortError');
          instance.seek(animInfo.name, f / fps, false);
          instance.draw(THUMB_BG);
          ctx.drawImage(glCanvas, 0, 0);
          track.requestFrame?.();
          options.onProgress?.((f + 1) / totalFrames);
          // Drift-compensated pacing: MediaRecorder timestamps frames in real time.
          const wait = startedAt + (f + 1) * frameMs - performance.now();
          await new Promise((r) => setTimeout(r, Math.max(0, wait)));
        }
      } finally {
        if (recorder.state !== 'inactive') recorder.stop();
      }
      // Stop the tracks only after the recorder has flushed: stopping them right after stop() drops the
      // frames (the file is just a ~110 byte header).
      try {
        const blob = await stopped;
        let tainted = '';
        try {
          recCanvas.getContext('2d')?.getImageData(0, 0, 1, 1);
        } catch {
          tainted = ', canvas tainted';
        }
        diag = `${mimeType.split('=')[1] ?? mimeType} ${recCanvas.width}x${recCanvas.height}, ${totalFrames} frames in ${Math.round(performance.now() - startedAt)} ms, ${chunks.length} chunks, state ${recorder.state}, track ${track?.readyState ?? 'none'}${tainted}${recError ? `, ${recError}` : ''}`;
        return blob;
      } finally {
        stream.getTracks().forEach((t) => t.stop());
      }
    };

    // An empty result (no frame reached the encoder) is retried: first with VP8, which starts faster, then once more.
    const first = pickMimeType();
    const vp8 = 'video/webm;codecs=vp8';
    const attempts = MediaRecorder.isTypeSupported(vp8) ? [first, vp8, vp8] : [first, first];
    let blob = new Blob();
    for (const mime of attempts) {
      if (options.isCancelled?.()) throw new DOMException('Cancelled', 'AbortError');
      blob = await record(mime);
      if (blob.size >= 1024) break;
    }
    if (blob.size < 1024) throw new Error(`Recorded video is empty (${blob.size} bytes; ${diag}).`);
    return { blob, width: size.width, height: size.height, fps, durationSec, format: 'webm' };
  } finally {
    try {
      instance.dispose();
    } catch {
      // ignore
    }
    try {
      instance.gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // ignore
    }
  }
}
