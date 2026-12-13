/**
 * File System Access helpers for the Animation Library.
 *
 * Layout written next to the user's spine files:
 *   <spine folder>/_thumbs/meta.json
 *   <spine folder>/_thumbs/<skeleton>__<animation>__<skin>.webm
 *   <library root>/_library/library.json
 */
import type {
  LibraryAsset,
  LibraryData,
  ThumbAssetMeta,
  ThumbEntry,
  ThumbMeta,
} from './types';

export const THUMBS_DIR = '_thumbs';
export const LIBRARY_DIR = '_library';
export const LIBRARY_FILE = 'library.json';
const META_FILE = 'meta.json';

const SKIP_DIRS = new Set(['node_modules', '__MACOSX', THUMBS_DIR, LIBRARY_DIR]);

type PermissionState = 'granted' | 'prompt' | 'denied';

type HandleEx = FileSystemDirectoryHandle & {
  queryPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  values?: () => AsyncIterable<FileSystemHandle>;
};

export async function queryPermission(
  handle: FileSystemDirectoryHandle,
  mode: 'read' | 'readwrite'
): Promise<PermissionState> {
  const h = handle as HandleEx;
  if (typeof h.queryPermission !== 'function') return 'granted';
  try {
    return await h.queryPermission({ mode });
  } catch {
    return 'prompt';
  }
}

/** Must be called from a user gesture when the permission is not yet granted. */
export async function ensurePermission(
  handle: FileSystemDirectoryHandle,
  mode: 'read' | 'readwrite'
): Promise<boolean> {
  const h = handle as HandleEx;
  try {
    if (typeof h.queryPermission === 'function') {
      if ((await h.queryPermission({ mode })) === 'granted') return true;
    }
    if (typeof h.requestPermission === 'function') {
      return (await h.requestPermission({ mode })) === 'granted';
    }
    return true;
  } catch {
    return false;
  }
}

async function* iterate(dir: FileSystemDirectoryHandle): AsyncGenerator<FileSystemHandle> {
  const h = dir as HandleEx;
  if (typeof h.values !== 'function') return;
  for await (const entry of h.values()) yield entry;
}

/** Walks `folderPath` ("Root/sub/dir", as produced by the JSON Preview loader) down from the root handle. */
export async function resolveFolderHandle(
  root: FileSystemDirectoryHandle,
  folderPath: string
): Promise<FileSystemDirectoryHandle> {
  const parts = folderPath.split('/').filter(Boolean);
  if (parts.length > 0 && parts[0] === root.name) parts.shift();
  let cur = root;
  for (const seg of parts) {
    cur = await cur.getDirectoryHandle(seg);
  }
  return cur;
}

function sanitize(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_');
}

function shortHash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0').slice(0, 6);
}

export function thumbFileName(skeletonFile: string, animation: string, skin: string, ext = 'webm'): string {
  const base = skeletonFile.replace(/\.[^.]+$/, '');
  const raw = `${base}__${animation}__${skin}`;
  const safe = sanitize(raw);
  // Add a hash only when sanitizing changed the name, so different names can never collide.
  return safe === raw ? `${safe}.${ext}` : `${safe}-${shortHash(raw)}.${ext}`;
}

export async function readJson<T>(dir: FileSystemDirectoryHandle, fileName: string): Promise<T | null> {
  try {
    const fh = await dir.getFileHandle(fileName);
    const file = await fh.getFile();
    return JSON.parse(await file.text()) as T;
  } catch {
    return null;
  }
}

export async function writeBlob(
  dir: FileSystemDirectoryHandle,
  fileName: string,
  data: Blob | string
): Promise<void> {
  const fh = await dir.getFileHandle(fileName, { create: true });
  const writable = await fh.createWritable();
  try {
    await writable.write(data);
  } finally {
    // close() commits the swap file atomically; a crash before this leaves the old file intact.
    await writable.close();
  }
}

function isThumbMeta(value: unknown): value is ThumbMeta {
  const v = value as ThumbMeta | null;
  return !!v && v.version === 1 && Array.isArray(v.assets);
}

async function readThumbMeta(spineDir: FileSystemDirectoryHandle): Promise<ThumbMeta | null> {
  let thumbsDir: FileSystemDirectoryHandle;
  try {
    thumbsDir = await spineDir.getDirectoryHandle(THUMBS_DIR);
  } catch {
    return null;
  }
  const meta = await readJson<ThumbMeta>(thumbsDir, META_FILE);
  return isThumbMeta(meta) ? meta : null;
}

export async function getSourceModified(
  spineDir: FileSystemDirectoryHandle,
  skeletonFile: string
): Promise<number> {
  try {
    const fh = await spineDir.getFileHandle(skeletonFile);
    return (await fh.getFile()).lastModified;
  } catch {
    return 0;
  }
}

/** Looks up already-rendered thumbnails for one skeleton (used for render-queue status). */
export async function readAssetThumbs(
  spineDir: FileSystemDirectoryHandle,
  skeletonFile: string
): Promise<ThumbAssetMeta | null> {
  const meta = await readThumbMeta(spineDir);
  return meta?.assets.find((a) => a.skeletonFile === skeletonFile) ?? null;
}

export interface SaveThumbInput {
  skeletonFile: string;
  animation: string;
  skin: string;
  blob: Blob;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
}

/** Writes the WebM and updates `_thumbs/meta.json`. Requires readwrite permission on the root. */
export async function saveThumbnail(
  spineDir: FileSystemDirectoryHandle,
  input: SaveThumbInput
): Promise<ThumbEntry> {
  const thumbsDir = await spineDir.getDirectoryHandle(THUMBS_DIR, { create: true });
  const existing = await readJson<unknown>(thumbsDir, META_FILE);
  // A corrupt or unknown-version meta.json is replaced rather than crashing the render.
  const meta: ThumbMeta = isThumbMeta(existing) ? existing : { version: 1, assets: [] };

  let asset = meta.assets.find((a) => a.skeletonFile === input.skeletonFile);
  if (!asset) {
    asset = { assetId: crypto.randomUUID(), skeletonFile: input.skeletonFile, thumbs: [] };
    meta.assets.push(asset);
  }

  // Re-render overwrites the thumbnail's existing file (the one meta.json points to), so no second copy is left behind.
  const previous = asset.thumbs.find((t) => t.animation === input.animation && t.skin === input.skin);
  const ext = input.blob.type === 'image/png' ? 'png' : input.blob.type === 'image/webp' ? 'webp' : 'webm';
  // Same format as before: the existing file is reused. Another format: a new file, the old one is removed below.
  const keep = previous && new RegExp(`^[^\\\\/:*?"<>|]+\\.${ext}$`, 'i').test(previous.file) ? previous.file : null;
  const file = keep ?? thumbFileName(input.skeletonFile, input.animation, input.skin, ext);
  await writeBlob(thumbsDir, file, input.blob);
  if (previous && previous.file !== file) {
    try {
      await thumbsDir.removeEntry(previous.file);
    } catch {
      /* already gone */
    }
  }

  const entry: ThumbEntry = {
    animation: input.animation,
    skin: input.skin,
    file,
    width: input.width,
    height: input.height,
    fps: input.fps,
    durationSec: input.durationSec,
    bytes: input.blob.size,
    renderedAt: Date.now(),
    sourceModified: await getSourceModified(spineDir, input.skeletonFile),
  };

  asset.thumbs = asset.thumbs.filter(
    (t) => !(t.animation === input.animation && t.skin === input.skin)
  );
  asset.thumbs.push(entry);

  await writeBlob(thumbsDir, META_FILE, JSON.stringify(meta, null, 2));
  await removeUnusedThumbs(thumbsDir, meta);
  return entry;
}

/** Deletes the .webm files of a `_thumbs` folder that meta.json does not use (left over by older renders). */
async function removeUnusedThumbs(thumbsDir: FileSystemDirectoryHandle, meta: ThumbMeta): Promise<number> {
  const used = new Set(meta.assets.flatMap((a) => a.thumbs.map((t) => t.file.toLowerCase())));
  const unused: string[] = [];
  for await (const entry of iterate(thumbsDir)) {
    const n = entry.name.toLowerCase();
    // .webm as before; .webp / .png only when they carry the thumbnail name pattern (<skeleton>__<anim>__<skin>).
    const ours = n.endsWith('.webm') || ((n.endsWith('.webp') || n.endsWith('.png')) && n.includes('__'));
    if (entry.kind === 'file' && ours && !used.has(n)) unused.push(entry.name);
  }
  for (const name of unused) {
    try {
      await thumbsDir.removeEntry(name);
    } catch {
      /* in use or already gone */
    }
  }
  return unused.length;
}

/**
 * Finds every folder under `root` that has `_thumbs/meta.json`.
 * Folders are walked a few at a time so very large libraries do not freeze the UI.
 */
export async function scanLibraryRoot(
  root: FileSystemDirectoryHandle,
  options: { onProgress?: (foldersScanned: number) => void; isCancelled?: () => boolean } = {}
): Promise<LibraryAsset[]> {
  const assets: LibraryAsset[] = [];
  const queue: Array<{ dir: FileSystemDirectoryHandle; relPath: string[] }> = [
    { dir: root, relPath: [] },
  ];
  let scanned = 0;

  while (queue.length > 0) {
    if (options.isCancelled?.()) return assets;
    const batch = queue.splice(0, 8);
    await Promise.all(
      batch.map(async ({ dir, relPath }) => {
        const children: FileSystemDirectoryHandle[] = [];
        let hasThumbs = false;
        try {
          for await (const entry of iterate(dir)) {
            if (entry.kind !== 'directory') continue;
            if (entry.name === THUMBS_DIR) {
              hasThumbs = true;
            } else if (!entry.name.startsWith('.') && !SKIP_DIRS.has(entry.name)) {
              children.push(entry as FileSystemDirectoryHandle);
            }
          }
        } catch {
          return;
        }

        for (const child of children) {
          queue.push({ dir: child, relPath: [...relPath, child.name] });
        }

        if (hasThumbs) {
          const meta = await readThumbMeta(dir);
          for (const a of meta?.assets ?? []) {
            if (a.thumbs.length === 0) continue;
            assets.push({ ...a, relPath, dir });
          }
        }
      })
    );
    scanned += batch.length;
    options.onProgress?.(scanned);
  }

  return assets;
}

export async function getThumbFile(asset: LibraryAsset, entry: ThumbEntry): Promise<File> {
  const thumbsDir = await asset.dir.getDirectoryHandle(THUMBS_DIR);
  const fh = await thumbsDir.getFileHandle(entry.file);
  return fh.getFile();
}

export async function readLibraryData(root: FileSystemDirectoryHandle): Promise<LibraryData> {
  const empty: LibraryData = { version: 1, tags: [], items: {} };
  try {
    const dir = await root.getDirectoryHandle(LIBRARY_DIR);
    const data = await readJson<LibraryData>(dir, LIBRARY_FILE);
    if (data && data.version === 1 && Array.isArray(data.tags) && data.items) return data;
  } catch {
    // no library data yet
  }
  return empty;
}

export async function writeLibraryData(
  root: FileSystemDirectoryHandle,
  data: LibraryData
): Promise<void> {
  const dir = await root.getDirectoryHandle(LIBRARY_DIR, { create: true });
  await writeBlob(dir, LIBRARY_FILE, JSON.stringify(data, null, 2));
}
