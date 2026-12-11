import { VfxFolderGroup, VfxFrame, VfxSequence } from '../types/vfx';
import { resolveFrameBlob } from './lruMediaCache';

export const IMAGE_EXTENSIONS = new Set(['.png', '.webp', '.jpg', '.jpeg']);

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

export function naturalSort(a: string, b: string): number {
  return naturalCollator.compare(a, b);
}

export function isSupportedImage(filename: string): boolean {
  const dot = filename.lastIndexOf('.');
  if (dot < 0) return false;
  return IMAGE_EXTENSIONS.has(filename.slice(dot).toLowerCase());
}

export interface ParsedSequenceFile {
  stem: string;
  separator: string;
  frameNumber: number | null;
  padding: number;
  tailSuffix: string;
  extension: string;
  groupKey: string;
  baseDisplayName: string;
}

/**
 * Splits a VFX image filename into its sequence identity (stem + tail suffix + extension)
 * and its numeric frame index.
 *
 * Examples:
 * - "fire_0001.png"        -> stem="fire", sep="_", num=1, pad=4, tail="", ext=".png"
 * - "spark-012.png"        -> stem="spark", sep="-", num=12, pad=3, tail="", ext=".png"
 * - "slash001.png"         -> stem="slash", sep="", num=1, pad=3, tail="", ext=".png"
 * - "hit (3).png"          -> stem="hit", sep=" ", num=3, pad=1, tail="", ext=".png"
 * - "fx_0001_alpha.png"    -> stem="fx", sep="_", num=1, pad=4, tail="_alpha", ext=".png"
 * - "0001.png"             -> stem=fallbackFolderName, sep="_", num=1, pad=4, tail="", ext=".png"
 * - "glow_static.png"      -> stem="glow_static", sep="_", num=null, pad=4, tail="", ext=".png"
 */
export function parseSequenceFilename(
  filename: string,
  fallbackFolderName = 'sequence'
): ParsedSequenceFile {
  const dotIdx = filename.lastIndexOf('.');
  const rawBase = dotIdx >= 0 ? filename.slice(0, dotIdx) : filename;
  const extension = dotIdx >= 0 ? filename.slice(dotIdx).toLowerCase() : '.png';

  const pureDigits = /^(\d+)$/.exec(rawBase);
  if (pureDigits) {
    const digits = pureDigits[1];
    const stem = fallbackFolderName || 'sequence';
    return {
      stem,
      separator: '_',
      frameNumber: parseInt(digits, 10),
      padding: digits.length,
      tailSuffix: '',
      extension,
      groupKey: `${stem.toLowerCase()}||${extension}`,
      baseDisplayName: stem,
    };
  }

  const parenMatch = /^(.*?)(\s*)\((\d+)\)(.*)$/.exec(rawBase);
  if (parenMatch && parenMatch[1].trim().length > 0) {
    const stem = parenMatch[1].trimEnd();
    const digits = parenMatch[3];
    const tailSuffix = parenMatch[4] || '';
    const baseDisplayName = `${stem}${tailSuffix}`;
    return {
      stem,
      separator: '_',
      frameNumber: parseInt(digits, 10),
      padding: digits.length,
      tailSuffix,
      extension,
      groupKey: `${stem.toLowerCase()}|${tailSuffix.toLowerCase()}|${extension}`,
      baseDisplayName,
    };
  }

  const sepDigitsMatch = /^(.*)([._\-\s]+)(\d+)$/.exec(rawBase);
  if (sepDigitsMatch && sepDigitsMatch[1].length > 0) {
    const stem = sepDigitsMatch[1];
    const separator = sepDigitsMatch[2];
    const digits = sepDigitsMatch[3];
    return {
      stem,
      separator,
      frameNumber: parseInt(digits, 10),
      padding: digits.length,
      tailSuffix: '',
      extension,
      groupKey: `${stem.toLowerCase()}||${extension}`,
      baseDisplayName: stem,
    };
  }

  const attachedDigitsMatch = /^(.*[^\d])(\d+)$/.exec(rawBase);
  if (attachedDigitsMatch && attachedDigitsMatch[1].length > 0) {
    const stem = attachedDigitsMatch[1];
    const digits = attachedDigitsMatch[2];
    return {
      stem,
      separator: '',
      frameNumber: parseInt(digits, 10),
      padding: digits.length,
      tailSuffix: '',
      extension,
      groupKey: `${stem.toLowerCase()}||${extension}`,
      baseDisplayName: stem,
    };
  }

  const embeddedMatch = /^(.*?)([._\-\s]+)(\d+)([._\-\s]+[a-zA-Z][a-zA-Z0-9._\-\s]*)$/.exec(rawBase);
  if (embeddedMatch && embeddedMatch[1].length > 0) {
    const stem = embeddedMatch[1];
    const separator = embeddedMatch[2];
    const digits = embeddedMatch[3];
    const tailSuffix = embeddedMatch[4];
    const baseDisplayName = `${stem}${tailSuffix}`;
    return {
      stem,
      separator,
      frameNumber: parseInt(digits, 10),
      padding: digits.length,
      tailSuffix,
      extension,
      groupKey: `${stem.toLowerCase()}|${tailSuffix.toLowerCase()}|${extension}`,
      baseDisplayName,
    };
  }

  return {
    stem: rawBase,
    separator: '_',
    frameNumber: null,
    padding: 4,
    tailSuffix: '',
    extension,
    groupKey: `${rawBase.toLowerCase()}||${extension}`,
    baseDisplayName: rawBase,
  };
}

export function buildFrameFilename(
  seqName: string,
  frameIndex: number,
  frameNumber: number | null,
  separator: string,
  padding: number,
  tailSuffix: string,
  extension: string,
  totalFrames: number
): string {
  const cleanName = seqName.trim() || 'sequence';
  const ext = extension.startsWith('.') ? extension : `.${extension}`;
  if (totalFrames === 1 && frameNumber === null) {
    return `${cleanName}${ext}`;
  }
  const num = frameNumber !== null ? frameNumber : frameIndex + 1;
  const pad = Math.max(2, padding || 4);
  const sep = separator || '_';
  const endsWithTail =
    tailSuffix.length > 0 && cleanName.toLowerCase().endsWith(tailSuffix.toLowerCase());
  const stemPart = endsWithTail
    ? cleanName.slice(0, cleanName.length - tailSuffix.length)
    : cleanName;
  const effectiveSuffix = endsWithTail ? tailSuffix : tailSuffix;

  return `${stemPart}${sep}${String(num).padStart(pad, '0')}${effectiveSuffix}${ext}`;
}

export interface RawImageFile {
  name: string;
  file?: File;
  fileHandle?: FileSystemFileHandle;
  url?: string;
  sizeBytes?: number;
}

/**
 * Splits all image files inside a SINGLE folder into distinct VfxSequence objects
 * grouped by sequence name (stem + tail suffix) and file extension.
 * ZERO eager ObjectURL allocation or image decoding — handles 1,000+ files instantly!
 */
export function splitFolderFilesIntoSequences(
  folderPath: string,
  folderDisplayName: string,
  rawFiles: RawImageFile[]
): VfxSequence[] {
  const validFiles = rawFiles.filter((item) => isSupportedImage(item.name));
  if (validFiles.length === 0) return [];

  const buckets = new Map<
    string,
    {
      parsed: ParsedSequenceFile;
      items: { raw: RawImageFile; parsed: ParsedSequenceFile }[];
    }
  >();

  for (const raw of validFiles) {
    const parsed = parseSequenceFilename(raw.name, folderDisplayName);
    const existing = buckets.get(parsed.groupKey);
    if (existing) {
      existing.items.push({ raw, parsed });
    } else {
      buckets.set(parsed.groupKey, { parsed, items: [{ raw, parsed }] });
    }
  }

  const displayNameCounts = new Map<string, number>();
  for (const bucket of buckets.values()) {
    const key = bucket.parsed.baseDisplayName.toLowerCase();
    displayNameCounts.set(key, (displayNameCounts.get(key) || 0) + 1);
  }

  const sequences: VfxSequence[] = [];

  for (const bucket of buckets.values()) {
    bucket.items.sort((a, b) => {
      if (a.parsed.frameNumber !== null && b.parsed.frameNumber !== null) {
        if (a.parsed.frameNumber !== b.parsed.frameNumber) {
          return a.parsed.frameNumber - b.parsed.frameNumber;
        }
      }
      return naturalSort(a.raw.name, b.raw.name);
    });

    const frames: VfxFrame[] = bucket.items.map(({ raw, parsed }) => ({
      name: raw.name,
      url: raw.url,
      sizeBytes: raw.sizeBytes ?? raw.file?.size,
      frameNumber: parsed.frameNumber,
      file: raw.file,
      fileHandle: raw.fileHandle,
    }));

    const hasDupExt =
      (displayNameCounts.get(bucket.parsed.baseDisplayName.toLowerCase()) || 0) > 1;
    const seqName = hasDupExt
      ? `${bucket.parsed.baseDisplayName}${bucket.parsed.extension}`
      : bucket.parsed.baseDisplayName;

    const maxPad = bucket.items.reduce((max, it) => Math.max(max, it.parsed.padding), 0);

    const id = `${folderPath}::${seqName.toLowerCase()}::${bucket.parsed.extension}`;
    sequences.push({
      id,
      name: seqName,
      stem: bucket.parsed.stem,
      separator: bucket.parsed.separator,
      padding: maxPad || 4,
      tailSuffix: bucket.parsed.tailSuffix,
      extension: bucket.parsed.extension,
      folderPath,
      groupName: folderDisplayName,
      relativePath: folderPath ? `${folderPath}/${seqName}` : seqName,
      frames,
    });
  }

  sequences.sort((a, b) => naturalSort(a.name, b.name));
  return sequences;
}

export function suggestUniqueSequenceName(
  desiredName: string,
  existingNames: Set<string>
): string {
  const lowerExisting = new Set(Array.from(existingNames).map((n) => n.toLowerCase()));
  if (!lowerExisting.has(desiredName.toLowerCase())) return desiredName;
  let counter = 2;
  while (lowerExisting.has(`${desiredName}_${counter}`.toLowerCase())) {
    counter++;
  }
  return `${desiredName}_${counter}`;
}

export function buildRenamedSequence(
  seq: VfxSequence,
  newName: string,
  targetFolderPath: string,
  targetGroupName: string
): VfxSequence {
  const clean = newName.trim() || seq.name;
  const total = seq.frames.length;
  const frames: VfxFrame[] = seq.frames.map((frame, idx) => {
    const newFrameName = buildFrameFilename(
      clean,
      idx,
      frame.frameNumber,
      seq.separator || '_',
      seq.padding || 4,
      seq.tailSuffix || '',
      seq.extension || '.png',
      total
    );
    const updatedFile = frame.file
      ? new File([frame.file], newFrameName, { type: frame.file.type || 'image/png' })
      : undefined;
    return {
      ...frame,
      name: newFrameName,
      file: updatedFile,
    };
  });

  const nextId = `${targetFolderPath}::${clean.toLowerCase()}::${seq.extension}`;
  return {
    ...seq,
    id: nextId,
    name: clean,
    stem: clean,
    tailSuffix: '',
    folderPath: targetFolderPath,
    groupName: targetGroupName,
    relativePath: targetFolderPath ? `${targetFolderPath}/${clean}` : clean,
    frames,
  };
}

// =============================================================================
// LIVE FILE SYSTEM ACCESS API (Lazy handle-only scanning for 1,000+ files)
// =============================================================================

export interface LiveDiskContext {
  rootHandle: FileSystemDirectoryHandle;
  dirHandles: Map<string, FileSystemDirectoryHandle>;
}

export function supportsFileSystemAccess(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'
  );
}

export async function pickLiveRootDirectory(): Promise<FileSystemDirectoryHandle | null> {
  const picker = (
    window as Window & {
      showDirectoryPicker?: (opts?: {
        mode?: 'read' | 'readwrite';
      }) => Promise<FileSystemDirectoryHandle>;
    }
  ).showDirectoryPicker;
  if (!picker) return null;
  return await picker({ mode: 'readwrite' });
}

/**
 * Ultra-fast lazy directory scan: stores ONLY FileSystemFileHandle metadata (never reads file bytes
 * until a thumbnail scrolls into view or a sequence is selected).
 */
export async function scanLiveDirectory(rootHandle: FileSystemDirectoryHandle): Promise<{
  rootName: string;
  groups: VfxFolderGroup[];
  totalSequences: number;
  totalFrames: number;
  dirHandles: Map<string, FileSystemDirectoryHandle>;
}> {
  const dirHandles = new Map<string, FileSystemDirectoryHandle>();
  const groups: VfxFolderGroup[] = [];

  dirHandles.set('', rootHandle);

  async function walk(dir: FileSystemDirectoryHandle, relPath: string) {
    const rawFiles: RawImageFile[] = [];
    const subdirs: { name: string; handle: FileSystemDirectoryHandle }[] = [];

    for await (const [entryName, handle] of dir.entries() as AsyncIterable<
      [string, FileSystemHandle]
    >) {
      if (handle.kind === 'file') {
        if (isSupportedImage(entryName)) {
          rawFiles.push({
            name: entryName,
            fileHandle: handle as FileSystemFileHandle,
          });
        }
      } else if (handle.kind === 'directory') {
        if (
          entryName === '.vfx_backup' ||
          entryName === '.thumbs' ||
          entryName === '.git' ||
          entryName === 'node_modules'
        ) {
          continue;
        }
        subdirs.push({ name: entryName, handle: handle as FileSystemDirectoryHandle });
      }
    }

    subdirs.sort((a, b) => naturalSort(a.name, b.name));

    const folderDisplayName = relPath || rootHandle.name;
    const sequences = splitFolderFilesIntoSequences(relPath, folderDisplayName, rawFiles);

    if (relPath !== '' || sequences.length > 0 || subdirs.length === 0) {
      dirHandles.set(relPath, dir);
      groups.push({
        path: relPath,
        name: folderDisplayName,
        sequences,
      });
    }

    for (const sub of subdirs) {
      const subPath = relPath ? `${relPath}/${sub.name}` : sub.name;
      dirHandles.set(subPath, sub.handle);
      await walk(sub.handle, subPath);
    }
  }

  await walk(rootHandle, '');

  groups.sort((a, b) => {
    if (a.path === '') return -1;
    if (b.path === '') return 1;
    return naturalSort(a.path, b.path);
  });

  const totalSequences = groups.reduce((acc, g) => acc + g.sequences.length, 0);
  const totalFrames = groups.reduce(
    (acc, g) => acc + g.sequences.reduce((sAcc, s) => sAcc + s.frames.length, 0),
    0
  );

  return {
    rootName: rootHandle.name,
    groups,
    totalSequences,
    totalFrames,
    dirHandles,
  };
}

export async function ensureDirectoryHandle(
  ctx: LiveDiskContext,
  folderPath: string
): Promise<FileSystemDirectoryHandle> {
  const existing = ctx.dirHandles.get(folderPath);
  if (existing) return existing;

  const segments = folderPath.split('/').filter(Boolean);
  let curr = ctx.rootHandle;
  let built = '';
  for (const seg of segments) {
    built = built ? `${built}/${seg}` : seg;
    curr = await curr.getDirectoryHandle(seg, { create: true });
    ctx.dirHandles.set(built, curr);
  }
  return curr;
}

export async function writeBlobsToLiveFolder(
  ctx: LiveDiskContext,
  folderPath: string,
  files: { name: string; blob: Blob }[]
): Promise<FileSystemFileHandle[]> {
  const dirHandle = await ensureDirectoryHandle(ctx, folderPath);
  const writtenHandles: FileSystemFileHandle[] = [];
  for (const item of files) {
    const fileHandle = await dirHandle.getFileHandle(item.name, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(item.blob);
    await writable.close();
    writtenHandles.push(fileHandle);
  }
  return writtenHandles;
}

export async function deleteFilesFromLiveFolder(
  ctx: LiveDiskContext,
  folderPath: string,
  fileNames: string[]
): Promise<void> {
  const dirHandle = ctx.dirHandles.get(folderPath);
  if (!dirHandle) return;
  for (const fname of fileNames) {
    try {
      await dirHandle.removeEntry(fname);
    } catch {
      // Ignore already-deleted entry
    }
  }
}

export async function deleteSubfolderFromLiveDisk(
  ctx: LiveDiskContext,
  folderPath: string
): Promise<void> {
  const segments = folderPath.split('/').filter(Boolean);
  if (segments.length === 0) return;
  const folderName = segments[segments.length - 1];
  const parentPath = segments.slice(0, -1).join('/');
  const parentHandle = ctx.dirHandles.get(parentPath) || ctx.rootHandle;
  await parentHandle.removeEntry(folderName, { recursive: true });
  for (const key of Array.from(ctx.dirHandles.keys())) {
    if (key === folderPath || key.startsWith(`${folderPath}/`)) {
      ctx.dirHandles.delete(key);
    }
  }
}

export async function renameSubfolderInLiveDisk(
  ctx: LiveDiskContext,
  oldFolderPath: string,
  newLeafName: string
): Promise<{
  newFolderPath: string;
  fileHandlesByFolder: Map<string, Map<string, FileSystemFileHandle>>;
}> {
  const segments = oldFolderPath.split('/').filter(Boolean);
  if (segments.length === 0) {
    throw new Error('Cannot rename root folder.');
  }
  const oldLeafName = segments[segments.length - 1];
  const parentPath = segments.slice(0, -1).join('/');
  const newFolderPath = parentPath ? `${parentPath}/${newLeafName}` : newLeafName;

  if (oldFolderPath === newFolderPath) {
    return { newFolderPath, fileHandlesByFolder: new Map() };
  }

  const parentHandle = ctx.dirHandles.get(parentPath) || ctx.rootHandle;
  const oldDirHandle =
    ctx.dirHandles.get(oldFolderPath) ||
    (await parentHandle.getDirectoryHandle(oldLeafName, { create: false }));
  const newDirHandle = await parentHandle.getDirectoryHandle(newLeafName, { create: true });

  const fileHandlesByFolder = new Map<string, Map<string, FileSystemFileHandle>>();

  async function copyDirContents(
    srcDir: FileSystemDirectoryHandle,
    dstDir: FileSystemDirectoryHandle,
    dstRelPath: string
  ) {
    ctx.dirHandles.set(dstRelPath, dstDir);
    const filesMap = new Map<string, FileSystemFileHandle>();
    fileHandlesByFolder.set(dstRelPath, filesMap);

    for await (const [entryName, handle] of srcDir.entries() as AsyncIterable<
      [string, FileSystemHandle]
    >) {
      if (handle.kind === 'file') {
        const srcFile = await (handle as FileSystemFileHandle).getFile();
        const dstFileHandle = await dstDir.getFileHandle(entryName, { create: true });
        const writable = await dstFileHandle.createWritable();
        await writable.write(srcFile);
        await writable.close();
        filesMap.set(entryName, dstFileHandle);
      } else if (handle.kind === 'directory') {
        const childDstDir = await dstDir.getDirectoryHandle(entryName, { create: true });
        await copyDirContents(
          handle as FileSystemDirectoryHandle,
          childDstDir,
          `${dstRelPath}/${entryName}`
        );
      }
    }
  }

  await copyDirContents(oldDirHandle, newDirHandle, newFolderPath);
  await parentHandle.removeEntry(oldLeafName, { recursive: true });

  for (const key of Array.from(ctx.dirHandles.keys())) {
    if (key === oldFolderPath || key.startsWith(`${oldFolderPath}/`)) {
      ctx.dirHandles.delete(key);
    }
  }

  return { newFolderPath, fileHandlesByFolder };
}

export async function fetchFrameBlob(frame: VfxFrame): Promise<Blob> {
  const blob = await resolveFrameBlob(frame);
  if (!blob) throw new Error(`Unable to read frame data: ${frame.name}`);
  return blob;
}

/**
 * Copies the original frames of a sequence into `<root>/.vfx_backup/<folder>/<seq>_<timestamp>/`
 * prior to overwriting or deleting so artists never lose source files.
 */
export async function backupSequenceToVfxBackup(
  ctx: LiveDiskContext,
  seq: VfxSequence
): Promise<string | null> {
  try {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(
      now.getHours()
    )}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const safeName = seq.name.replace(/[\\/:*?"<>|]/g, '_');
    const relFolder = seq.folderPath ? `${seq.folderPath}/` : '';
    const backupRelPath = `.vfx_backup/${relFolder}${safeName}_${stamp}`;

    const blobs: { name: string; blob: Blob }[] = [];
    for (const frame of seq.frames) {
      const blob = await resolveFrameBlob(frame);
      if (blob) {
        blobs.push({ name: frame.name, blob });
      }
    }
    if (blobs.length === 0) return null;
    await writeBlobsToLiveFolder(ctx, backupRelPath, blobs);
    return backupRelPath;
  } catch {
    return null;
  }
}
