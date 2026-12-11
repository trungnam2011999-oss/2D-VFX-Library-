/**
 * Renders one (animation + skin) of a spine bundle to a looping WebM thumbnail.
 *
 * Size rule (never stretches the VFX, aspect ratio is kept):
 *   1. Union the skeleton bounds over every sampled frame of the animation.
 *   2. scale = min(0.5, 499 / longestSide) -> 50% of the source size, longest side < 500px.
 *   3. Width/height are rounded to even numbers (video codec requirement).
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
const THUMB_PADDING = 0.03;
const THUMB_BG: [number, number, number, number] = [11 / 255, 13 / 255, 17 / 255, 1];

export interface RenderedThumb {
  blob: Blob;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
}

/** Rounds DOWN to an even number so the 499px cap can never be pushed up to 500. */
function evenSize(value: number): number {
  return Math.max(16, Math.floor(value / 2) * 2);
}

/** Pure size rule, exported so it can be tested without WebGL. */
export function computeThumbSize(boundsW: number, boundsH: number): {
  width: number;
  height: number;
  scale: number;
} {
  const w = Math.max(1, boundsW);
  const h = Math.max(1, boundsH);
  const scale = Math.min(THUMB_SCALE, THUMB_MAX_SIDE / Math.max(w, h));
  return { width: evenSize(w * scale), height: evenSize(h * scale), scale };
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
  }
): Promise<RenderedThumb> {
  if (typeof MediaRecorder === 'undefined') {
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

    // 1. Union of the bounds of the frames that will actually be recorded (not the json width/height,
    //    VFX often leave the setup frame). Capped so very long animations stay quick to measure.
    const b = measureRecordedBounds(instance, animInfo.name, fps, totalFrames);
    const boundsW = b.maxX - b.minX;
    const boundsH = b.maxY - b.minY;

    // 2. Pixel size from the 50% / <500px rule.
    const padW = boundsW * (1 + THUMB_PADDING * 2);
    const padH = boundsH * (1 + THUMB_PADDING * 2);
    const size = computeThumbSize(padW, padH);

    glCanvas.width = size.width;
    glCanvas.height = size.height;

    const cam = instance.renderer.camera;
    cam.position.x = b.minX + boundsW / 2;
    cam.position.y = b.minY + boundsH / 2;
    // zoom = world units per pixel; max() guarantees nothing is cropped after the even rounding.
    cam.zoom = Math.max(padW / size.width, padH / size.height);
    cam.viewportWidth = size.width;
    cam.viewportHeight = size.height;
    cam.update();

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
    return { blob, width: size.width, height: size.height, fps, durationSec };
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
