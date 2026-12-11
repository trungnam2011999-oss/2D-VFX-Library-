import { VfxFrame } from '../types/vfx';
import {
  deleteDiskCachedThumbPrefix,
  getDiskCachedThumb,
  putDiskCachedThumb,
} from './thumbDiskCache';

/**
 * Two-Tier Bounded LRU Thumbnail Cache (L1 RAM ObjectURLs + L2 IndexedDB).
 * Downscales thumbnails to max 240x150 on an offscreen canvas so 3,000+ VFX sequences
 * never hold full-resolution PNG bitmaps in RAM and reopen instantly from IndexedDB.
 */
class ThumbnailLruCache {
  private map = new Map<string, string>();
  private maxEntries: number;
  private inflight = new Map<string, Promise<string | null>>();

  constructor(maxEntries = 220) {
    this.maxEntries = maxEntries;
  }

  get(key: string): string | undefined {
    const val = this.map.get(key);
    if (val !== undefined) {
      this.map.delete(key);
      this.map.set(key, val);
    }
    return val;
  }

  private set(key: string, url: string) {
    if (this.map.has(key)) {
      const prev = this.map.get(key)!;
      if (prev !== url && prev.startsWith('blob:')) {
        URL.revokeObjectURL(prev);
      }
      this.map.delete(key);
    }
    this.map.set(key, url);
    while (this.map.size > this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestUrl = this.map.get(oldestKey);
      this.map.delete(oldestKey);
      if (oldestUrl && oldestUrl.startsWith('blob:')) {
        URL.revokeObjectURL(oldestUrl);
      }
    }
  }

  invalidatePrefix(prefix: string) {
    for (const [k, url] of Array.from(this.map.entries())) {
      if (k.startsWith(prefix)) {
        this.map.delete(k);
        if (url.startsWith('blob:')) {
          URL.revokeObjectURL(url);
        }
      }
    }
    void deleteDiskCachedThumbPrefix(prefix);
  }

  clear() {
    for (const url of this.map.values()) {
      if (url.startsWith('blob:')) {
        URL.revokeObjectURL(url);
      }
    }
    this.map.clear();
    this.inflight.clear();
  }

  async loadThumbnail(key: string, frame: VfxFrame): Promise<string | null> {
    const cached = this.get(key);
    if (cached) return cached;

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const promise = (async (): Promise<string | null> => {
      try {
        if (frame.url && frame.url.startsWith('data:')) {
          this.set(key, frame.url);
          return frame.url;
        }

        // L2 IndexedDB disk cache hit
        const diskKey = `${key}|${frame.name}|${frame.sizeBytes ?? 0}`;
        const diskBlob = await getDiskCachedThumb(diskKey);
        if (diskBlob) {
          const url = URL.createObjectURL(diskBlob);
          this.set(key, url);
          return url;
        }

        const blob = await resolveFrameBlob(frame);
        if (!blob) return null;

        const thumbBlob = await downscaleBlobToThumbBlob(blob, 240, 150);
        const thumbUrl = URL.createObjectURL(thumbBlob);
        this.set(key, thumbUrl);
        void putDiskCachedThumb(diskKey, thumbBlob);
        return thumbUrl;
      } catch {
        return null;
      } finally {
        this.inflight.delete(key);
      }
    })();

    this.inflight.set(key, promise);
    return promise;
  }
}

export const thumbnailCache = new ThumbnailLruCache(220);

export async function resolveFrameBlob(frame: VfxFrame): Promise<Blob | null> {
  if (frame.file) return frame.file;
  if (frame.fileHandle) {
    try {
      return await frame.fileHandle.getFile();
    } catch {
      return null;
    }
  }
  if (frame.url) {
    const resp = await fetch(frame.url);
    return await resp.blob();
  }
  return null;
}

/**
 * Downscales any PNG/image Blob to a compact WebP/PNG thumbnail Blob (max 240x150).
 */
export async function downscaleBlobToThumbBlob(
  blob: Blob,
  maxW = 240,
  maxH = 150
): Promise<Blob> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      const scale = Math.min(maxW / bitmap.width, maxH / bitmap.height, 1);
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, w, h);
      }
      const outBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/webp', 0.84)
      );
      if (outBlob) return outBlob;
      const pngFallback = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );
      if (pngFallback) return pngFallback;
    } finally {
      bitmap.close();
    }
  }
  return blob;
}

export async function downscaleBlobToThumbUrl(
  blob: Blob,
  maxW = 240,
  maxH = 150
): Promise<string> {
  const thumbBlob = await downscaleBlobToThumbBlob(blob, maxW, maxH);
  return URL.createObjectURL(thumbBlob);
}

/**
 * Bounded LRU Frame Cache strictly for the SINGLE currently selected sequence in PreviewPanel.
 * Automatically disposes ImageBitmap / ObjectURL when switching sequences or exceeding maxFramesInRam.
 */
export interface DecodedFrameEntry {
  bitmap: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  error?: string;
}

export class ActiveSequenceFramePool {
  private map = new Map<number, DecodedFrameEntry>();
  private inflight = new Map<number, Promise<DecodedFrameEntry | null>>();
  private maxFramesInRam: number;
  private generation = 0;

  constructor(maxFramesInRam = 72) {
    this.maxFramesInRam = maxFramesInRam;
  }

  reset() {
    this.generation++;
    for (const entry of this.map.values()) {
      this.disposeEntry(entry);
    }
    this.map.clear();
    this.inflight.clear();
  }

  private disposeEntry(entry: DecodedFrameEntry) {
    if ('close' in entry.bitmap && typeof entry.bitmap.close === 'function') {
      try {
        entry.bitmap.close();
      } catch {
        // Already closed
      }
    }
  }

  get(index: number): DecodedFrameEntry | undefined {
    const val = this.map.get(index);
    if (val) {
      this.map.delete(index);
      this.map.set(index, val);
    }
    return val;
  }

  async load(index: number, frame: VfxFrame): Promise<DecodedFrameEntry | null> {
    const existing = this.get(index);
    if (existing) return existing;

    const pending = this.inflight.get(index);
    if (pending) return pending;

    const gen = this.generation;
    const promise = (async (): Promise<DecodedFrameEntry | null> => {
      try {
        let entry: DecodedFrameEntry | null = null;
        const blob = await resolveFrameBlob(frame);
        if (!blob) return null;

        if (typeof createImageBitmap === 'function') {
          const bmp = await createImageBitmap(blob);
          entry = { bitmap: bmp, width: bmp.width, height: bmp.height };
        } else {
          const tempUrl = URL.createObjectURL(blob);
          try {
            const img = await new Promise<HTMLImageElement>((resolve, reject) => {
              const el = new Image();
              el.onload = () => resolve(el);
              el.onerror = reject;
              el.src = tempUrl;
            });
            entry = { bitmap: img, width: img.naturalWidth, height: img.naturalHeight };
          } finally {
            URL.revokeObjectURL(tempUrl);
          }
        }

        if (gen !== this.generation) {
          if (entry) this.disposeEntry(entry);
          return null;
        }

        if (entry) {
          this.map.set(index, entry);
          while (this.map.size > this.maxFramesInRam) {
            const oldestKey = this.map.keys().next().value;
            if (oldestKey === undefined) break;
            const oldest = this.map.get(oldestKey);
            this.map.delete(oldestKey);
            if (oldest) this.disposeEntry(oldest);
          }
        }
        return entry;
      } catch {
        return null;
      } finally {
        if (gen === this.generation) {
          this.inflight.delete(index);
        }
      }
    })();

    this.inflight.set(index, promise);
    return promise;
  }
}
