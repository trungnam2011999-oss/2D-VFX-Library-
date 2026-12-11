import { createSpineInstance, type LoadedSpineInstance } from './spineRuntime';
import type { BundleThumbnailInfo, SpineBundleFiles, SpineVersionTag } from '../types/spine';

const THUMB_SIZE = 192;

function yieldToIdle(): Promise<void> {
  return new Promise((resolve) => {
    const win = typeof window !== 'undefined' ? window : undefined;
    const ric = (
      win as (Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void }) | undefined
    )?.requestIdleCallback;
    if (typeof ric === 'function') {
      ric(() => resolve(), { timeout: 140 });
    } else {
      setTimeout(resolve, 48);
    }
  });
}

export async function renderBundleThumbnail(
  bundle: SpineBundleFiles,
  options: {
    versionPref?: SpineVersionTag;
    isCancelled?: () => boolean;
  } = {}
): Promise<BundleThumbnailInfo> {
  const canvas = document.createElement('canvas');
  canvas.width = THUMB_SIZE;
  canvas.height = THUMB_SIZE;

  let instance: LoadedSpineInstance | null = null;
  let glContext: WebGLRenderingContext | null = null;

  try {
    instance = await createSpineInstance(canvas, bundle, {
      versionPref: options.versionPref || 'auto',
      pmaMode: 'auto',
      preserveDrawingBuffer: true,
      isCancelled: options.isCancelled,
    });

    glContext = instance.gl;

    if (options.isCancelled?.()) {
      throw new DOMException('Cancelled', 'AbortError');
    }

    if (instance.skins.length > 0) {
      const preferredSkin =
        instance.skins.find((s) => s !== 'default') || instance.skins[0];
      instance.setSkin(preferredSkin);
    }

    const firstAnim = instance.animations[0];
    let drawTime = 0;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    if (firstAnim) {
      const dur = firstAnim.duration || 0;
      const sampleTimes = dur > 0 ? [0, dur * 0.25, dur * 0.5] : [0];
      let firstValidTime: number | null = null;

      for (const t of sampleTimes) {
        instance.seek(firstAnim.name, t, false);
        const b = instance.getBounds();
        if (b.width > 1 && b.height > 1) {
          if (firstValidTime === null) firstValidTime = t;
          minX = Math.min(minX, b.x);
          minY = Math.min(minY, b.y);
          maxX = Math.max(maxX, b.x + b.width);
          maxY = Math.max(maxY, b.y + b.height);
        }
      }

      drawTime = firstValidTime ?? 0;
      instance.seek(firstAnim.name, drawTime, false);
    } else {
      instance.applySetupPose();
      const b = instance.getBounds();
      if (b.width > 1 && b.height > 1) {
        minX = b.x;
        minY = b.y;
        maxX = b.x + b.width;
        maxY = b.y + b.height;
      }
    }

    if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
      minX = -150;
      minY = -20;
      maxX = 150;
      maxY = 280;
    }

    const bw = Math.max(16, maxX - minX);
    const bh = Math.max(16, maxY - minY);
    const cx = minX + bw / 2;
    const cy = minY + bh / 2;
    const zoom = (Math.max(bw, bh) * 1.18) / THUMB_SIZE;

    instance.renderer.camera.position.x = cx;
    instance.renderer.camera.position.y = cy;
    instance.renderer.camera.zoom = zoom;
    instance.renderer.camera.viewportWidth = THUMB_SIZE;
    instance.renderer.camera.viewportHeight = THUMB_SIZE;
    instance.renderer.camera.update();

    instance.draw(null);

    const dataUrl = canvas.toDataURL('image/png');

    return {
      bundleId: bundle.id,
      dataUrl,
      spineVersion: instance.spineVersion || bundle.detectedVersion || '',
      animationsCount: instance.animations.length,
      bonesCount: instance.bonesCount,
      firstAnimation: firstAnim?.name || '',
      status: 'ready',
    };
  } finally {
    if (instance) {
      try {
        instance.dispose();
      } catch {
        // ignore
      }
    }
    try {
      glContext?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // ignore
    }
  }
}

export async function generateThumbnailsSequentially(
  bundles: SpineBundleFiles[],
  options: {
    priorityBundleId?: string;
    existingIds?: Set<string>;
    maxAutoCount?: number;
    isCancelled: () => boolean;
    onThumbnail?: (info: BundleThumbnailInfo) => void;
    onThumbnailsBatch?: (items: BundleThumbnailInfo[]) => void;
  }
): Promise<void> {
  const ordered = [...bundles];
  if (options.priorityBundleId) {
    ordered.sort((a, b) => {
      if (a.id === options.priorityBundleId) return -1;
      if (b.id === options.priorityBundleId) return 1;
      return 0;
    });
  }

  const maxAuto = options.maxAutoCount ?? 24;
  let generatedCount = 0;
  let pendingBatch: BundleThumbnailInfo[] = [];

  const flushBatch = () => {
    if (pendingBatch.length === 0) return;
    if (options.onThumbnailsBatch) {
      options.onThumbnailsBatch(pendingBatch);
    } else if (options.onThumbnail) {
      for (const item of pendingBatch) options.onThumbnail(item);
    }
    pendingBatch = [];
  };

  for (const bundle of ordered) {
    if (options.isCancelled()) return;
    if (options.existingIds?.has(bundle.id)) continue;
    if (generatedCount >= maxAuto) break;

    try {
      const info = await renderBundleThumbnail(bundle, {
        isCancelled: options.isCancelled,
      });
      if (options.isCancelled()) return;
      pendingBatch.push(info);
      generatedCount += 1;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (options.isCancelled()) return;
      pendingBatch.push({
        bundleId: bundle.id,
        dataUrl: '',
        spineVersion: bundle.detectedVersion || '',
        animationsCount: 0,
        bonesCount: 0,
        firstAnimation: '',
        status: 'error',
      });
      generatedCount += 1;
    }

    if (pendingBatch.length >= 4) {
      flushBatch();
    }

    await yieldToIdle();
  }

  flushBatch();
}
