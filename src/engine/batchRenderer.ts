import JSZip from 'jszip';
import { GIFEncoder, applyPalette, prequantize, quantize } from 'gifenc';
import { createSpineInstance, type LoadedSpineInstance } from './spineRuntime';
import type {
  BatchExportConfig,
  ExportHistoryItem,
  ExportProgress,
  SpineBundleFiles,
  SpineVersionTag,
} from '../types/spine';

export function hexToRgbaTuple(hex: string, alpha = 1): [number, number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return [r, g, b, alpha];
}

function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/png'): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to export image from canvas.'));
      },
      type,
      1.0
    );
  });
}

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function measureAnimationBounds(
  instance: LoadedSpineInstance,
  animName: string,
  duration: number,
  sampleSteps = 24
): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const steps = Math.max(2, duration > 0 ? sampleSteps : 1);
  for (let i = 0; i < steps; i++) {
    const t = duration > 0 ? (i / Math.max(1, steps - 1)) * duration : 0;
    instance.seek(animName, t, false);
    const b = instance.getBounds();
    if (b.width > 0 && b.height > 0) {
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.width);
      maxY = Math.max(maxY, b.y + b.height);
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { minX: -150, minY: -20, maxX: 150, maxY: 280 };
  }
  return { minX, minY, maxX, maxY };
}

function fitCameraToBounds(
  instance: LoadedSpineInstance,
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
  viewportSize: number,
  paddingPercent: number
) {
  const bw = Math.max(10, bounds.maxX - bounds.minX);
  const bh = Math.max(10, bounds.maxY - bounds.minY);
  const cx = bounds.minX + bw / 2;
  const cy = bounds.minY + bh / 2;

  const padFactor = 1 + Math.max(0, paddingPercent) / 100;
  const maxDim = Math.max(bw, bh) * padFactor;
  // OrthoCamera zoom = worldUnits / viewportPixels
  const zoom = maxDim / viewportSize;

  instance.renderer.camera.position.x = cx;
  instance.renderer.camera.position.y = cy;
  instance.renderer.camera.zoom = zoom;
  instance.renderer.camera.viewportWidth = viewportSize;
  instance.renderer.camera.viewportHeight = viewportSize;
  instance.renderer.camera.update();
}

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}

async function recordAnimationWebM(
  glCanvas: HTMLCanvasElement,
  instance: LoadedSpineInstance,
  animName: string,
  duration: number,
  fps: number,
  bgRgba: [number, number, number, number]
): Promise<Blob> {
  // Use a 2D composite canvas so MediaRecorder captures clean opaque frames reliably across browsers
  const recCanvas = document.createElement('canvas');
  recCanvas.width = glCanvas.width;
  recCanvas.height = glCanvas.height;
  const ctx2d = recCanvas.getContext('2d')!;

  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
    ? 'video/webm;codecs=vp9'
    : MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
      ? 'video/webm;codecs=vp8'
      : 'video/webm';

  const stream = recCanvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 6_000_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const stopPromise = new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: mimeType }));
    };
  });

  const safeDur = Math.max(0.1, duration);
  const totalFrames = Math.max(2, Math.ceil(safeDur * fps));
  const frameIntervalMs = 1000 / fps;

  recorder.start();

  for (let f = 0; f < totalFrames; f++) {
    const t = Math.min(safeDur, f / fps);
    instance.seek(animName, t, false);
    instance.draw(bgRgba);
    ctx2d.clearRect(0, 0, recCanvas.width, recCanvas.height);
    ctx2d.drawImage(glCanvas, 0, 0);
    await new Promise((r) => setTimeout(r, frameIntervalMs));
  }

  recorder.stop();
  stream.getTracks().forEach((tr) => tr.stop());
  return stopPromise;
}

export async function runBatchAnimationExport(params: {
  bundle: SpineBundleFiles;
  skinName: string | null;
  versionPref: SpineVersionTag;
  config: BatchExportConfig;
  onProgress: (progress: ExportProgress) => void;
  onPreviewFrame?: (dataUrl: string) => void;
  signal?: AbortSignal;
}): Promise<ExportHistoryItem> {
  const { bundle, skinName, versionPref, config, onProgress, onPreviewFrame, signal } = params;

  const offscreenCanvas = document.createElement('canvas');
  offscreenCanvas.width = config.resolution;
  offscreenCanvas.height = config.resolution;

  let instance: LoadedSpineInstance | null = null;
  try {
    onProgress({
      active: true,
      currentAnimation: '',
      animationIndex: 0,
      totalAnimations: config.animations.length,
      currentFrame: 0,
      totalFrames: 0,
      phase: 'preparing',
      message: 'Initializing WebGL renderer...',
    });

    instance = await createSpineInstance(offscreenCanvas, bundle, {
      versionPref,
      pmaMode: config.pmaMode,
      preserveDrawingBuffer: true,
    });

    if (skinName) {
      instance.setSkin(skinName);
    }

    instance.skeleton.scaleX = config.flipX ? -1 : 1;
    instance.skeleton.scaleY = config.flipY ? -1 : 1;

    const animMap = new Map(instance.animations.map((a) => [a.name, a.duration]));
    const targetAnimations = config.animations.filter((name) => animMap.has(name));

    if (targetAnimations.length === 0) {
      throw new Error('No animations selected for export.');
    }

    // Measure bounds
    const perAnimBounds = new Map<
      string,
      { minX: number; minY: number; maxX: number; maxY: number }
    >();
    let globalBounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };

    for (const animName of targetAnimations) {
      const dur = animMap.get(animName) ?? 0;
      const b = measureAnimationBounds(instance, animName, dur);
      perAnimBounds.set(animName, b);
      globalBounds = {
        minX: Math.min(globalBounds.minX, b.minX),
        minY: Math.min(globalBounds.minY, b.minY),
        maxX: Math.max(globalBounds.maxX, b.maxX),
        maxY: Math.max(globalBounds.maxY, b.maxY),
      };
    }

    const zip = new JSZip();
    const bgRgba: [number, number, number, number] | null = config.transparentBg
      ? config.format === 'webm-zip'
        ? hexToRgbaTuple(config.bgColor, 1)
        : null
      : hexToRgbaTuple(config.bgColor, 1);

    const manifest: {
      skeleton: string;
      spineVersion: string;
      skin: string;
      fps: number;
      resolution: number;
      format: string;
      animations: Array<{ name: string; duration: number; frameCount: number }>;
    } = {
      skeleton: bundle.name,
      spineVersion: instance.spineVersion,
      skin: skinName || 'default',
      fps: config.fps,
      resolution: config.resolution,
      format: config.format,
      animations: [],
    };

    let firstPreviewUrl: string | undefined;

    // Helper 2D canvas for GIF pixel extraction & sprite sheet compositing
    const scratch2d = document.createElement('canvas');
    scratch2d.width = config.resolution;
    scratch2d.height = config.resolution;
    const scratchCtx = scratch2d.getContext('2d', { willReadFrequently: true })!;

    for (let aIdx = 0; aIdx < targetAnimations.length; aIdx++) {
      if (signal?.aborted) throw new Error('Render cancelled.');

      const animName = targetAnimations[aIdx];
      const safeAnim = sanitizeFileName(animName);
      const dur = animMap.get(animName) ?? 0;
      const totalFrames = Math.max(1, dur > 0 ? Math.ceil(dur * config.fps) : 1);
      const activeBounds =
        config.framingMode === 'uniform' ? globalBounds : perAnimBounds.get(animName)!;

      fitCameraToBounds(instance, activeBounds, config.resolution, config.paddingPercent);

      manifest.animations.push({
        name: animName,
        duration: dur,
        frameCount: totalFrames,
      });

      if (config.format === 'png-zip') {
        const folder = zip.folder(safeAnim)!;
        for (let f = 0; f < totalFrames; f++) {
          if (signal?.aborted) throw new Error('Render cancelled.');
          const t = dur > 0 ? Math.min(dur, f / config.fps) : 0;
          instance.seek(animName, t, false);
          instance.draw(bgRgba);

          const blob = await canvasToBlob(offscreenCanvas, 'image/png');
          const frameName = `frame_${String(f + 1).padStart(4, '0')}.png`;
          folder.file(frameName, blob);

          if (!firstPreviewUrl || f % 4 === 0) {
            const url = offscreenCanvas.toDataURL('image/png');
            if (!firstPreviewUrl) firstPreviewUrl = url;
            onPreviewFrame?.(url);
          }

          onProgress({
            active: true,
            currentAnimation: animName,
            animationIndex: aIdx + 1,
            totalAnimations: targetAnimations.length,
            currentFrame: f + 1,
            totalFrames,
            phase: 'rendering',
            message: `Exporting PNG: ${animName} (${f + 1}/${totalFrames})`,
          });

          if (f % 3 === 0) await yieldFrame();
        }
      } else if (config.format === 'spritesheet-zip') {
        const cols = Math.ceil(Math.sqrt(totalFrames));
        const rows = Math.ceil(totalFrames / cols);
        const maxAtlasDim = 4096;
        const cellSize = Math.min(
          config.resolution,
          Math.floor(maxAtlasDim / Math.max(cols, rows))
        );

        const sheetCanvas = document.createElement('canvas');
        sheetCanvas.width = cols * cellSize;
        sheetCanvas.height = rows * cellSize;
        const sheetCtx = sheetCanvas.getContext('2d')!;
        sheetCtx.clearRect(0, 0, sheetCanvas.width, sheetCanvas.height);

        const framesMeta: Array<{
          index: number;
          time: number;
          x: number;
          y: number;
          w: number;
          h: number;
        }> = [];

        for (let f = 0; f < totalFrames; f++) {
          if (signal?.aborted) throw new Error('Render cancelled.');
          const t = dur > 0 ? Math.min(dur, f / config.fps) : 0;
          instance.seek(animName, t, false);
          instance.draw(bgRgba);

          const col = f % cols;
          const row = Math.floor(f / cols);
          const dx = col * cellSize;
          const dy = row * cellSize;
          sheetCtx.drawImage(offscreenCanvas, dx, dy, cellSize, cellSize);

          framesMeta.push({
            index: f,
            time: Number(t.toFixed(4)),
            x: dx,
            y: dy,
            w: cellSize,
            h: cellSize,
          });

          if (!firstPreviewUrl || f % 4 === 0) {
            const url = offscreenCanvas.toDataURL('image/png');
            if (!firstPreviewUrl) firstPreviewUrl = url;
            onPreviewFrame?.(url);
          }

          onProgress({
            active: true,
            currentAnimation: animName,
            animationIndex: aIdx + 1,
            totalAnimations: targetAnimations.length,
            currentFrame: f + 1,
            totalFrames,
            phase: 'rendering',
            message: `Building Sprite Sheet: ${animName} (${f + 1}/${totalFrames})`,
          });

          if (f % 3 === 0) await yieldFrame();
        }

        const sheetBlob = await canvasToBlob(sheetCanvas, 'image/png');
        zip.file(`${safeAnim}_sheet.png`, sheetBlob);
        zip.file(
          `${safeAnim}_sheet.json`,
          JSON.stringify(
            {
              animation: animName,
              fps: config.fps,
              cellWidth: cellSize,
              cellHeight: cellSize,
              columns: cols,
              rows,
              totalFrames,
              frames: framesMeta,
            },
            null,
            2
          )
        );
      } else if (config.format === 'gif-zip') {
        const gif = GIFEncoder();
        const delayMs = Math.max(16, Math.round(1000 / config.fps));

        for (let f = 0; f < totalFrames; f++) {
          if (signal?.aborted) throw new Error('Render cancelled.');
          const t = dur > 0 ? Math.min(dur, f / config.fps) : 0;
          instance.seek(animName, t, false);
          instance.draw(bgRgba);

          scratchCtx.clearRect(0, 0, config.resolution, config.resolution);
          scratchCtx.drawImage(offscreenCanvas, 0, 0);
          const imgData = scratchCtx.getImageData(
            0,
            0,
            config.resolution,
            config.resolution
          );
          const rgba = imgData.data;

          if (config.transparentBg) {
            prequantize(rgba, { roundRGB: 4, roundAlpha: 16, oneBitAlpha: 64 });
            const palette = quantize(rgba, 256, {
              format: 'rgba4444',
              oneBitAlpha: 64,
            });
            const index = applyPalette(rgba, palette, 'rgba4444');
            const transparentIndex = palette.findIndex(
              (c) => c.length >= 4 && (c[3] ?? 255) === 0
            );
            gif.writeFrame(index, config.resolution, config.resolution, {
              palette,
              delay: delayMs,
              transparent: transparentIndex >= 0,
              transparentIndex: transparentIndex >= 0 ? transparentIndex : 0,
              dispose: transparentIndex >= 0 ? 2 : 0,
              repeat: 0,
            });
          } else {
            const palette = quantize(rgba, 256, { format: 'rgb565' });
            const index = applyPalette(rgba, palette, 'rgb565');
            gif.writeFrame(index, config.resolution, config.resolution, {
              palette,
              delay: delayMs,
              repeat: 0,
            });
          }

          if (!firstPreviewUrl || f % 4 === 0) {
            const url = offscreenCanvas.toDataURL('image/png');
            if (!firstPreviewUrl) firstPreviewUrl = url;
            onPreviewFrame?.(url);
          }

          onProgress({
            active: true,
            currentAnimation: animName,
            animationIndex: aIdx + 1,
            totalAnimations: targetAnimations.length,
            currentFrame: f + 1,
            totalFrames,
            phase: 'encoding',
            message: `Encoding GIF: ${animName} (${f + 1}/${totalFrames})`,
          });

          await yieldFrame();
        }

        gif.finish();
        const gifBytes = gif.bytes();
        zip.file(`${safeAnim}.gif`, gifBytes);
      } else if (config.format === 'webm-zip') {
        onProgress({
          active: true,
          currentAnimation: animName,
          animationIndex: aIdx + 1,
          totalAnimations: targetAnimations.length,
          currentFrame: 0,
          totalFrames,
          phase: 'encoding',
          message: `Recording WebM video: ${animName}...`,
        });

        instance.seek(animName, 0, false);
        instance.draw(bgRgba || hexToRgbaTuple('#0b0d11', 1));
        const preview = offscreenCanvas.toDataURL('image/png');
        if (!firstPreviewUrl) firstPreviewUrl = preview;
        onPreviewFrame?.(preview);

        const webmBlob = await recordAnimationWebM(
          offscreenCanvas,
          instance,
          animName,
          dur,
          config.fps,
          bgRgba || hexToRgbaTuple('#0b0d11', 1)
        );
        zip.file(`${safeAnim}.webm`, webmBlob);
      }
    }

    zip.file('manifest.json', JSON.stringify(manifest, null, 2));

    onProgress({
      active: true,
      currentAnimation: '',
      animationIndex: targetAnimations.length,
      totalAnimations: targetAnimations.length,
      currentFrame: 1,
      totalFrames: 1,
      phase: 'packaging',
      message: 'Packaging ZIP archive...',
    });

    const zipBlob = await zip.generateAsync({
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });

    const formatSuffix: Record<BatchExportConfig['format'], string> = {
      'png-zip': 'png_sequence',
      'spritesheet-zip': 'spritesheets',
      'gif-zip': 'gifs',
      'webm-zip': 'videos_webm',
    };

    const fileName = `${sanitizeFileName(bundle.name)}_${formatSuffix[config.format]}.zip`;
    const downloadUrl = URL.createObjectURL(zipBlob);

    onProgress({
      active: false,
      currentAnimation: '',
      animationIndex: targetAnimations.length,
      totalAnimations: targetAnimations.length,
      currentFrame: 1,
      totalFrames: 1,
      phase: 'done',
      message: `Completed export for ${targetAnimations.length} animations!`,
    });

    return {
      id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
      bundleName: bundle.name,
      format: config.format,
      animationCount: targetAnimations.length,
      fps: config.fps,
      resolution: config.resolution,
      fileName,
      fileSizeBytes: zipBlob.size,
      downloadUrl,
      previewDataUrl: firstPreviewUrl,
    };
  } finally {
    instance?.dispose();
  }
}
