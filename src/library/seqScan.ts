import {
  isSupportedImage,
  splitFolderFilesIntoSequences,
  type RawImageFile,
} from '../vfxStudio/utils/fileSystemStream';
import type { VfxSequence } from '../vfxStudio/types/vfx';
import type { SeqItem } from './types';

const SKIP = new Set(['node_modules', '__MACOSX', '_thumbs', '_library']);

async function listDir(dir: FileSystemDirectoryHandle): Promise<FileSystemHandle[]> {
  const out: FileSystemHandle[] = [];
  const it = (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values();
  for await (const h of it) out.push(h);
  return out;
}

async function rawImages(entries: FileSystemHandle[]): Promise<RawImageFile[]> {
  const raws: RawImageFile[] = [];
  for (const e of entries) {
    if (e.kind === 'file' && isSupportedImage(e.name)) {
      raws.push({ name: e.name, fileHandle: e as FileSystemFileHandle });
    }
  }
  return raws;
}

/** Texture page files named in the folder's `.atlas` files (they belong to the spine skeleton, not to the library). */
async function atlasPages(entries: FileSystemHandle[]): Promise<Set<string>> {
  const pages = new Set<string>();
  for (const e of entries) {
    if (e.kind !== 'file' || !e.name.toLowerCase().endsWith('.atlas')) continue;
    pages.add(e.name.replace(/\.atlas$/i, '.png').toLowerCase());
    try {
      const text = await (await (e as FileSystemFileHandle).getFile()).text();
      for (const line of text.split(/\r?\n/)) {
        const t = line.trim();
        if (!t.includes(':') && /\.(png|jpe?g|webp)$/i.test(t)) pages.add(t.toLowerCase());
      }
    } catch {
      /* unreadable atlas: the same-name page is still skipped */
    }
  }
  return pages;
}

/**
 * Image sequences and single images in every folder of the library (spine `images` folders included). The library
 * shows them all with "Show all seq", and only the tagged ones otherwise. Spine texture parts
 * (`images` folders of spine exports, atlas pages) are left out.
 * Folders are walked 8 at a time and results are reported as they arrive, so the UI never waits for the whole tree.
 */
export async function scanImageSequences(
  root: FileSystemDirectoryHandle,
  isCancelled: () => boolean,
  onProgress?: (found: SeqItem[], foldersScanned: number) => void
): Promise<SeqItem[]> {
  const out: SeqItem[] = [];
  const queue: Array<{ dir: FileSystemDirectoryHandle; rel: string[]; parentIsSpine: boolean }> = [
    { dir: root, rel: [], parentIsSpine: false },
  ];
  let scanned = 0;
  let lastReport = 0;
  while (queue.length > 0) {
    if (isCancelled()) return out;
    const batch = queue.splice(0, 8);
    await Promise.all(
      batch.map(async ({ dir, rel, parentIsSpine }) => {
        let entries: FileSystemHandle[];
        try {
          entries = await listDir(dir);
        } catch {
          return;
        }
        const isSpine = entries.some(
          (e) => (e.kind === 'directory' && e.name === '_thumbs') || (e.kind === 'file' && /\.(atlas|skel)$/i.test(e.name))
        );
        // Spine texture parts (the `images` folder of a spine export) are not effects: skip them.
        const skipImages = parentIsSpine && rel[rel.length - 1]?.toLowerCase() === 'images';
        if (!skipImages) {
          const pages = await atlasPages(entries);
          const raws = (await rawImages(entries)).filter((r) => !pages.has(r.name.toLowerCase()));
          if (raws.length > 0) {
            const folderPath = rel.join('/');
            const seqs = splitFolderFilesIntoSequences(folderPath, rel[rel.length - 1] ?? root.name, raws);
            for (const seq of seqs) {
              out.push({ kind: 'seq', id: `seq::${seq.id}`, seq, relPath: rel, label: seq.name });
            }
          }
        }
        for (const e of entries) {
          if (e.kind === 'directory' && !e.name.startsWith('.') && !SKIP.has(e.name)) {
            queue.push({ dir: e as FileSystemDirectoryHandle, rel: [...rel, e.name], parentIsSpine: isSpine });
          }
        }
      })
    );
    scanned += batch.length;
    if (onProgress && Date.now() - lastReport > 400) {
      lastReport = Date.now();
      onProgress(out.slice(), scanned);
    }
  }
  return out;
}

/** All images of one folder split into sequences and single images (used by the Split drawer). */
export async function loadFolderSequences(
  root: FileSystemDirectoryHandle,
  rel: string[]
): Promise<VfxSequence[]> {
  let dir = root;
  for (const s of rel) dir = await dir.getDirectoryHandle(s);
  const raws = await rawImages(await listDir(dir));
  return splitFolderFilesIntoSequences(rel.join('/'), rel[rel.length - 1] ?? root.name, raws);
}
