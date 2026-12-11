import { VfxFolderGroup } from '../types/vfx';
import {
  isSupportedImage,
  naturalSort,
  RawImageFile,
  splitFolderFilesIntoSequences,
} from './fileSystemStream';

export interface ImportedLibrary {
  rootName: string;
  groups: VfxFolderGroup[];
  totalSequences: number;
  totalFrames: number;
}

interface RawFileEntry {
  relativePath: string;
  file: File;
}

/**
 * Organizes imported root folder entries into Folder Groups -> Multiple Sequences split by filename & suffix.
 * Zero eager ObjectURL allocation: thumbnails & frames are decoded lazily on-demand.
 */
export function buildLibraryFromEntries(
  entries: RawFileEntry[],
  fallbackRootName = 'Imported_VFX'
): ImportedLibrary {
  const folderMap = new Map<string, RawImageFile[]>();
  let detectedRoot = fallbackRootName;

  for (const entry of entries) {
    const normalized = entry.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = normalized.split('/').filter(Boolean);
    if (parts.length === 0) continue;

    const fileName = parts[parts.length - 1];
    if (!isSupportedImage(fileName)) continue;

    if (parts.length >= 2 && detectedRoot === fallbackRootName) {
      detectedRoot = parts[0];
    }

    let folderPath = '';
    if (parts.length >= 3) {
      folderPath = parts.slice(1, -1).join('/');
    } else if (parts.length === 2) {
      folderPath = '';
    }

    if (!folderMap.has(folderPath)) {
      folderMap.set(folderPath, []);
    }
    folderMap.get(folderPath)!.push({
      name: fileName,
      file: entry.file,
      sizeBytes: entry.file.size,
    });
  }

  const groups: VfxFolderGroup[] = [];

  const sortedPaths = Array.from(folderMap.keys()).sort((a, b) => {
    if (a === '') return -1;
    if (b === '') return 1;
    return naturalSort(a, b);
  });

  for (const folderPath of sortedPaths) {
    const rawFiles = folderMap.get(folderPath)!;
    const displayName = folderPath || detectedRoot;
    const sequences = splitFolderFilesIntoSequences(folderPath, displayName, rawFiles);
    if (sequences.length === 0) continue;
    groups.push({
      path: folderPath,
      name: displayName,
      sequences,
    });
  }

  const totalSequences = groups.reduce((acc, g) => acc + g.sequences.length, 0);
  const totalFrames = groups.reduce(
    (acc, g) => acc + g.sequences.reduce((s, seq) => s + seq.frames.length, 0),
    0
  );

  return {
    rootName: detectedRoot,
    groups,
    totalSequences,
    totalFrames,
  };
}

export function importFromFileList(fileList: FileList): ImportedLibrary {
  const entries: RawFileEntry[] = [];
  for (let i = 0; i < fileList.length; i++) {
    const file = fileList[i];
    const relPath =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    entries.push({ relativePath: relPath, file });
  }
  return buildLibraryFromEntries(entries);
}

interface WebkitEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (success: (entries: WebkitEntry[]) => void, error?: (err: unknown) => void) => void;
  };
}

async function readAllDirectoryEntries(
  reader: NonNullable<WebkitEntry['createReader']> extends () => infer R ? R : never
): Promise<WebkitEntry[]> {
  const all: WebkitEntry[] = [];
  while (true) {
    const batch = await new Promise<WebkitEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    all.push(...batch);
  }
  return all;
}

async function traverseEntry(
  entry: WebkitEntry,
  prefix: string,
  out: RawFileEntry[]
): Promise<void> {
  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((resolve, reject) => {
      entry.file!(resolve, reject);
    });
    out.push({
      relativePath: prefix ? `${prefix}/${entry.name}` : entry.name,
      file,
    });
  } else if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const children = await readAllDirectoryEntries(reader);
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    for (const child of children) {
      await traverseEntry(child, nextPrefix, out);
    }
  }
}

/**
 * Extracts all dropped image files (whether user dragged loose PNGs or dragged a folder of PNGs)
 * as a flat list of RawImageFile ready to be imported DIRECTLY into the target open folder.
 */
export async function extractDroppedImageFiles(
  dataTransfer: DataTransfer
): Promise<RawImageFile[]> {
  const items = dataTransfer.items;
  const entries: RawFileEntry[] = [];

  if (items && items.length > 0) {
    const rootEntries: WebkitEntry[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i] as DataTransferItem & {
        webkitGetAsEntry?: () => WebkitEntry | null;
      };
      const entry = item.webkitGetAsEntry?.();
      if (entry) {
        rootEntries.push(entry);
      }
    }

    if (rootEntries.length > 0) {
      for (const rootEntry of rootEntries) {
        await traverseEntry(rootEntry, '', entries);
      }
      return entries
        .filter((e) => isSupportedImage(e.file.name))
        .map((e) => ({
          name: e.file.name,
          file: e.file,
          sizeBytes: e.file.size,
        }));
    }
  }

  const out: RawImageFile[] = [];
  if (dataTransfer.files && dataTransfer.files.length > 0) {
    for (let i = 0; i < dataTransfer.files.length; i++) {
      const file = dataTransfer.files[i];
      if (isSupportedImage(file.name)) {
        out.push({ name: file.name, file, sizeBytes: file.size });
      }
    }
  }
  return out;
}
