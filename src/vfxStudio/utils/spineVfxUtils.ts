import { TrimBounds, VfxSequence } from '../types/vfx';
import { resolveFrameBlob } from './lruMediaCache';

/**
 * Computes raw uncompressed RGBA8888 GPU VRAM bytes for a sequence.
 */
export function computeVramBytes(frameCount: number, width: number, height: number): number {
  if (frameCount <= 0 || width <= 0 || height <= 0) return 0;
  return frameCount * width * height * 4;
}

export function formatBytesCompact(bytes: number): string {
  const abs = Math.abs(bytes);
  if (abs < 1024) return `${Math.round(bytes)} B`;
  if (abs < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatVramEstimate(frameCount: number, width: number, height: number): string {
  if (frameCount <= 0 || width <= 0 || height <= 0) return '0 KB VRAM';
  const bytes = computeVramBytes(frameCount, width, height);
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB VRAM`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB VRAM`;
}

export function snapToMultipleOf4(n: number): number {
  return Math.max(4, Math.round(n / 4) * 4);
}

export function snapToPow2(n: number): number {
  const clamped = Math.max(16, Math.min(4096, n));
  const lower = Math.pow(2, Math.floor(Math.log2(clamped)));
  const upper = lower * 2;
  return clamped - lower < upper - clamped ? lower : Math.min(4096, upper);
}

/**
 * Computes tight alpha bounding box of a single decoded ImageBitmap / HTMLImageElement
 * for real-time Alpha Box overlay & "Fit to Content" zoom.
 */
export function computeSingleFrameAlphaBox(
  source: ImageBitmap | HTMLImageElement,
  width: number,
  height: number
): { x: number; y: number; width: number; height: number } | null {
  if (width <= 0 || height <= 0) return null;
  const sampleScale = Math.min(1, 256 / Math.max(width, height));
  const sw = Math.max(1, Math.round(width * sampleScale));
  const sh = Math.max(1, Math.round(height * sampleScale));

  const c = document.createElement('canvas');
  c.width = sw;
  c.height = sh;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(source, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;

  let minX = sw;
  let minY = sh;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < sh; y++) {
    const row = y * sw * 4;
    for (let x = 0; x < sw; x++) {
      if (data[row + x * 4 + 3] > 6) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;
  const inv = 1 / sampleScale;
  const bx = Math.max(0, Math.floor(minX * inv));
  const by = Math.max(0, Math.floor(minY * inv));
  const bw = Math.min(width - bx, Math.ceil((maxX - minX + 1) * inv));
  const bh = Math.min(height - by, Math.ceil((maxY - minY + 1) * inv));
  return { x: bx, y: by, width: Math.max(1, bw), height: Math.max(1, bh) };
}

/**
 * Computes the unified tight non-transparent bounding box across ALL frames of the
 * selected sequence so Spine attachments trim wasted alpha without any frame jitter.
 */
export async function computeSequenceTrimBounds(
  sequence: VfxSequence,
  keepPivotCentered: boolean,
  marginPx: number = 2
): Promise<TrimBounds | null> {
  if (!sequence || sequence.frames.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -1;
  let maxY = -1;
  let origW = 0;
  let origH = 0;

  const workCanvas = document.createElement('canvas');
  let ctx: CanvasRenderingContext2D | null = null;

  for (const frame of sequence.frames) {
    const blob = await resolveFrameBlob(frame);
    if (!blob) continue;

    let bmp: ImageBitmap | null = null;
    try {
      bmp = await createImageBitmap(blob);
      if (origW === 0) {
        origW = bmp.width;
        origH = bmp.height;
        workCanvas.width = origW;
        workCanvas.height = origH;
        ctx = workCanvas.getContext('2d', { willReadFrequently: true });
      }
      if (!ctx) continue;

      ctx.clearRect(0, 0, origW, origH);
      ctx.drawImage(bmp, 0, 0, origW, origH);
      const data = ctx.getImageData(0, 0, origW, origH).data;

      for (let y = 0; y < origH; y++) {
        const rowOffset = y * origW * 4;
        for (let x = 0; x < origW; x++) {
          const alpha = data[rowOffset + x * 4 + 3];
          if (alpha > 4) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
    } finally {
      if (bmp) bmp.close();
    }
  }

  if (origW === 0 || origH === 0 || maxX < minX || maxY < minY) {
    return null;
  }

  let cropX = Math.max(0, minX - marginPx);
  let cropY = Math.max(0, minY - marginPx);
  let cropRight = Math.min(origW - 1, maxX + marginPx);
  let cropBottom = Math.min(origH - 1, maxY + marginPx);

  if (keepPivotCentered) {
    const cx = origW / 2;
    const cy = origH / 2;
    const halfW = Math.ceil(Math.max(cx - cropX, cropRight + 1 - cx));
    const halfH = Math.ceil(Math.max(cy - cropY, cropBottom + 1 - cy));
    cropX = Math.max(0, Math.floor(cx - halfW));
    cropY = Math.max(0, Math.floor(cy - halfH));
    cropRight = Math.min(origW - 1, Math.ceil(cx + halfW) - 1);
    cropBottom = Math.min(origH - 1, Math.ceil(cy + halfH) - 1);
  }

  let cropW = Math.max(4, cropRight - cropX + 1);
  let cropH = Math.max(4, cropBottom - cropY + 1);
  if (cropW % 2 === 1 && cropW < origW) cropW++;
  if (cropH % 2 === 1 && cropH < origH) cropH++;
  if (cropX + cropW > origW) cropX = Math.max(0, origW - cropW);
  if (cropY + cropH > origH) cropY = Math.max(0, origH - cropH);

  const origArea = origW * origH;
  const newArea = cropW * cropH;
  const savedPercent = Math.max(0, Math.round((1 - newArea / origArea) * 100));

  return {
    x: cropX,
    y: cropY,
    width: cropW,
    height: cropH,
    origWidth: origW,
    origHeight: origH,
    savedPercent,
  };
}

/**
 * Scans consecutive frames at 48x48 perceptual resolution to find near-identical
 * duplicate frames and blank/empty frames.
 */
export async function detectDuplicateFrames(
  sequence: VfxSequence,
  diffThreshold = 2.2
): Promise<{ duplicateIndices: number[]; emptyIndices: number[]; firstLastDiff: number }> {
  const S = 48;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx || sequence.frames.length === 0) {
    return { duplicateIndices: [], emptyIndices: [], firstLastDiff: 0 };
  }

  const samples: Uint8ClampedArray[] = [];
  const duplicateIndices: number[] = [];
  const emptyIndices: number[] = [];

  for (let i = 0; i < sequence.frames.length; i++) {
    const blob = await resolveFrameBlob(sequence.frames[i]);
    if (!blob) {
      samples.push(new Uint8ClampedArray(S * S * 4));
      continue;
    }
    let bmp: ImageBitmap | null = null;
    try {
      bmp = await createImageBitmap(blob);
      ctx.clearRect(0, 0, S, S);
      ctx.drawImage(bmp, 0, 0, S, S);
      const data = new Uint8ClampedArray(ctx.getImageData(0, 0, S, S).data);

      let maxAlpha = 0;
      for (let p = 3; p < data.length; p += 4) {
        if (data[p] > maxAlpha) maxAlpha = data[p];
      }
      if (maxAlpha <= 4) {
        emptyIndices.push(i);
      }

      if (i > 0) {
        const prev = samples[i - 1];
        let totalDiff = 0;
        for (let p = 0; p < data.length; p += 4) {
          totalDiff +=
            Math.abs(data[p] - prev[p]) +
            Math.abs(data[p + 1] - prev[p + 1]) +
            Math.abs(data[p + 2] - prev[p + 2]) +
            Math.abs(data[p + 3] - prev[p + 3]);
        }
        const meanDiff = totalDiff / (S * S * 4);
        if (meanDiff <= diffThreshold) {
          duplicateIndices.push(i);
        }
      }
      samples.push(data);
    } catch {
      samples.push(new Uint8ClampedArray(S * S * 4));
    } finally {
      if (bmp) bmp.close();
    }
  }

  let firstLastDiff = 0;
  if (samples.length >= 2) {
    const first = samples[0];
    const last = samples[samples.length - 1];
    let diff = 0;
    for (let p = 0; p < first.length; p += 4) {
      diff +=
        Math.abs(first[p] - last[p]) +
        Math.abs(first[p + 1] - last[p + 1]) +
        Math.abs(first[p + 2] - last[p + 2]) +
        Math.abs(first[p + 3] - last[p + 3]);
    }
    firstLastDiff = diff / (S * S * 4);
  }

  return { duplicateIndices, emptyIndices, firstLastDiff };
}

/**
 * Generates a transparent PNG sprite sheet (contact sheet / flipbook) from rendered frame blobs.
 */
export async function buildSpriteSheetPng(
  renderedFrames: { blob: Blob; name?: string }[],
  cellW: number,
  cellH: number,
  maxCols?: number
): Promise<{ blob: Blob; cols: number; rows: number; width: number; height: number } | null> {
  const count = renderedFrames.length;
  if (count === 0) return null;

  const cols = maxCols && maxCols > 0 ? Math.min(count, maxCols) : Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  const sheetW = cols * cellW;
  const sheetH = rows * cellH;

  const canvas = document.createElement('canvas');
  canvas.width = sheetW;
  canvas.height = sheetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  for (let i = 0; i < count; i++) {
    const bmp = await createImageBitmap(renderedFrames[i].blob);
    try {
      const col = i % cols;
      const row = Math.floor(i / cols);
      ctx.drawImage(bmp, col * cellW, row * cellH, cellW, cellH);
    } finally {
      bmp.close();
    }
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (!blob) return null;

  return { blob, cols, rows, width: sheetW, height: sheetH };
}

/**
 * Builds a Spine 4.x compatible `.atlas` file for a sprite sheet.
 */
export function buildSpineAtlasText(
  sheetFilename: string,
  seqName: string,
  frameNames: string[],
  cols: number,
  cellW: number,
  cellH: number,
  sheetW: number,
  sheetH: number
): string {
  const lines: string[] = [
    sheetFilename,
    `size:${sheetW},${sheetH}`,
    'format:RGBA8888',
    'filter:Linear,Linear',
    'repeat:none',
  ];
  frameNames.forEach((rawName, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const regionName = rawName.replace(/\.[^.]+$/, '') || `${seqName}_${String(idx + 1).padStart(4, '0')}`;
    lines.push(regionName);
    lines.push(`  bounds:${col * cellW},${row * cellH},${cellW},${cellH}`);
    lines.push(`  offsets:0,0,${cellW},${cellH}`);
  });
  return lines.join('\n') + '\n';
}

/**
 * Builds a TexturePacker / Unity / Cocos / Pixi compatible JSON atlas descriptor.
 */
export function buildEngineAtlasJson(
  sheetFilename: string,
  seqName: string,
  frameNames: string[],
  cols: number,
  cellW: number,
  cellH: number,
  sheetW: number,
  sheetH: number,
  fps: number
): string {
  const frames: Record<string, unknown> = {};
  frameNames.forEach((rawName, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const key = rawName || `${seqName}_${String(idx + 1).padStart(4, '0')}.png`;
    frames[key] = {
      frame: { x: col * cellW, y: row * cellH, w: cellW, h: cellH },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: cellW, h: cellH },
      sourceSize: { w: cellW, h: cellH },
      pivot: { x: 0.5, y: 0.5 },
    };
  });
  return JSON.stringify(
    {
      frames,
      meta: {
        app: 'SeqDeck VFX Studio',
        version: '2.0',
        image: sheetFilename,
        format: 'RGBA8888',
        size: { w: sheetW, h: sheetH },
        scale: '1',
        fps,
        frameCount: frameNames.length,
      },
    },
    null,
    2
  );
}

/**
 * Builds a Godot 4 `.tres` SpriteFrames resource referencing the sprite sheet.
 */
export function buildGodotSpriteFramesTres(
  sheetFilename: string,
  seqName: string,
  frameCount: number,
  cols: number,
  cellW: number,
  cellH: number,
  fps: number
): string {
  const lines: string[] = [
    `[gd_resource type="SpriteFrames" load_steps=${frameCount + 2} format=3]`,
    '',
    `[ext_resource type="Texture2D" path="res://${sheetFilename}" id="1_sheet"]`,
    '',
  ];
  const subRefs: string[] = [];
  for (let i = 0; i < frameCount; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const subId = `AtlasTexture_${i + 1}`;
    subRefs.push(`{"duration": 1.0, "texture": SubResource("${subId}")}`);
    lines.push(`[sub_resource type="AtlasTexture" id="${subId}"]`);
    lines.push('atlas = ExtResource("1_sheet")');
    lines.push(`region = Rect2(${col * cellW}, ${row * cellH}, ${cellW}, ${cellH})`);
    lines.push('');
  }
  lines.push('[resource]');
  lines.push('animations = [{');
  lines.push(`"frames": [${subRefs.join(', ')}],`);
  lines.push('"loop": true,');
  lines.push(`"name": &"${seqName}",`);
  lines.push(`"speed": ${fps.toFixed(1)}`);
  lines.push('}]');
  return lines.join('\n') + '\n';
}

/**
 * Exports a black-background MP4/WebM preview video using MediaRecorder (2 loops for smooth review).
 */
export async function exportSequencePreviewVideo(
  renderedFrames: { blob: Blob }[],
  width: number,
  height: number,
  fps: number,
  loops = 2
): Promise<{ blob: Blob; extension: string } | null> {
  if (renderedFrames.length === 0 || typeof MediaRecorder === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(64, width % 2 === 0 ? width : width + 1);
  canvas.height = Math.max(64, height % 2 === 0 ? height : height + 1);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const mimeCandidates = [
    { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
    { mime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ];
  const chosen = mimeCandidates.find((c) => MediaRecorder.isTypeSupported(c.mime));
  if (!chosen) return null;

  const bitmaps: ImageBitmap[] = [];
  for (const rf of renderedFrames) {
    bitmaps.push(await createImageBitmap(rf.blob));
  }

  try {
    const stream = canvas.captureStream(Math.max(12, Math.min(60, fps)));
    const recorder = new MediaRecorder(stream, {
      mimeType: chosen.mime,
      videoBitsPerSecond: 4_500_000,
    });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const donePromise = new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: chosen.mime }));
    });

    recorder.start();
    const frameMs = Math.max(16, Math.round(1000 / Math.max(1, fps)));
    const totalSteps = bitmaps.length * Math.max(1, loops);

    for (let step = 0; step < totalSteps; step++) {
      const bmp = bitmaps[step % bitmaps.length];
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const dx = Math.floor((canvas.width - width) / 2);
      const dy = Math.floor((canvas.height - height) / 2);
      ctx.drawImage(bmp, dx, dy, width, height);
      await new Promise((r) => setTimeout(r, frameMs));
    }

    recorder.stop();
    const blob = await donePromise;
    return { blob, extension: chosen.ext };
  } finally {
    bitmaps.forEach((b) => b.close());
  }
}

/**
 * Extracts a dropped MP4/WebM video file into a PNG sequence at target FPS (capped at maxFrames).
 */
export async function extractVideoToPngFrames(
  videoFile: File,
  targetFps = 24,
  maxFrames = 120
): Promise<{ baseName: string; frames: { name: string; blob: Blob }[] }> {
  const url = URL.createObjectURL(videoFile);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error(`Unable to decode video "${videoFile.name}"`));
    });

    const duration = Math.min(video.duration || 1, maxFrames / targetFps);
    const totalFrames = Math.max(1, Math.min(maxFrames, Math.floor(duration * targetFps)));
    const w = video.videoWidth || 512;
    const h = video.videoHeight || 512;

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');

    const baseName = videoFile.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'video_fx';
    const frames: { name: string; blob: Blob }[] = [];

    for (let i = 0; i < totalFrames; i++) {
      const t = Math.min(video.duration - 0.005, i / targetFps);
      await new Promise<void>((resolve) => {
        const onSeeked = () => {
          video.removeEventListener('seeked', onSeeked);
          resolve();
        };
        video.addEventListener('seeked', onSeeked);
        video.currentTime = Math.max(0, t);
      });

      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(video, 0, 0, w, h);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );
      if (blob) {
        frames.push({
          name: `${baseName}_${String(i + 1).padStart(4, '0')}.png`,
          blob,
        });
      }
    }

    return { baseName, frames };
  } finally {
    URL.revokeObjectURL(url);
  }
}
