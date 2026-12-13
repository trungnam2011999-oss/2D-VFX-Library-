/**
 * Persistent IndexedDB store for JSON Preview's Default Folder.
 * Stores both FileSystemDirectoryHandle (for live disk reads when supported/granted)
 * and a cached file snapshot fallback (so startup auto-load works reliably even if
 * browser resets permission or runs inside an embedded preview iframe).
 */

export interface SnapshotFileEntry {
  relativePath: string;
  name: string;
  type: string;
  lastModified: number;
  blob: Blob;
}

export interface DefaultFolderRecord {
  id: 'spine_default';
  folderName: string;
  savedAt: number;
  handle?: FileSystemDirectoryHandle;
  snapshotFiles?: SnapshotFileEntry[];
  snapshotSkippedReason?: 'too-large';
}

const DB_NAME = 'spinestage_default_folder_v1';
const STORE_NAME = 'default_folder';
const RECORD_ID = 'spine_default' as const;
const DB_VERSION = 1;
const MAX_SNAPSHOT_BYTES = 40 * 1024 * 1024; // 40 MB safety cap for fast IndexedDB snapshot
const MAX_SNAPSHOT_FILES = 800; // Skip snapshot serialization on massive multi-folder projects

const SKIP_DIRS = new Set(['__MACOSX', '.git', '.svn', 'node_modules', '.idea', '.vscode']);

type DirHandleWithExtras = FileSystemDirectoryHandle & {
  values?: () => AsyncIterable<FileSystemHandle>;
  entries?: () => AsyncIterable<[string, FileSystemHandle]>;
  queryPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'prompt' | 'denied'>;
  requestPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'prompt' | 'denied'>;
};

type WindowWithDirPicker = Window & {
  showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
};

export function supportsDirectoryPicker(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as WindowWithDirPicker).showDirectoryPicker === 'function'
  );
}

export async function pickDirectoryHandle(): Promise<FileSystemDirectoryHandle> {
  const picker = (window as WindowWithDirPicker).showDirectoryPicker;
  if (!picker) {
    throw new Error('Directory picker unavailable');
  }
  return picker({ mode: 'read' });
}

export async function queryHandleReadPermission(
  handle: FileSystemDirectoryHandle
): Promise<'granted' | 'prompt' | 'denied'> {
  const ext = handle as DirHandleWithExtras;
  if (typeof ext.queryPermission === 'function') {
    try {
      return await ext.queryPermission({ mode: 'read' });
    } catch {
      return 'prompt';
    }
  }
  return 'prompt';
}

export async function requestHandleReadPermission(
  handle: FileSystemDirectoryHandle
): Promise<boolean> {
  const ext = handle as DirHandleWithExtras;
  try {
    if (typeof ext.queryPermission === 'function') {
      const current = await ext.queryPermission({ mode: 'read' });
      if (current === 'granted') return true;
    }
    if (typeof ext.requestPermission === 'function') {
      const next = await ext.requestPermission({ mode: 'read' });
      return next === 'granted';
    }
    return true;
  } catch {
    return false;
  }
}

function attachRelativePath(file: File, relPath: string): File {
  try {
    Object.defineProperty(file, 'webkitRelativePath', {
      value: relPath,
      configurable: true,
    });
  } catch {
    // ignore if non-configurable
  }
  return file;
}

function yieldTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export async function scanDirectoryHandleToFiles(
  rootHandle: FileSystemDirectoryHandle,
  onProgress?: (scannedFiles: number) => void,
  shouldStop?: () => boolean
): Promise<File[]> {
  const collected: File[] = [];
  const fileHandles: Array<{ handle: FileSystemFileHandle; path: string }> = [];
  const dirQueue: Array<{ handle: FileSystemDirectoryHandle; prefix: string }> = [
    { handle: rootHandle, prefix: rootHandle.name },
  ];

  // Phase 1: Walk directory tree concurrently (bounded queue of 8 dirs at a time)
  while (dirQueue.length > 0) {
    if (shouldStop?.()) break;
    const batch = dirQueue.splice(0, 8);
    await Promise.all(
      batch.map(async ({ handle, prefix }) => {
        const ext = handle as DirHandleWithExtras;
        const iter = typeof ext.values === 'function' ? ext.values() : null;
        if (!iter) return;

        for await (const entry of iter) {
          const name = entry.name;
          if (!name || name.startsWith('._')) continue;
          if (entry.kind === 'directory') {
            if (SKIP_DIRS.has(name)) continue;
            dirQueue.push({
              handle: entry as FileSystemDirectoryHandle,
              prefix: prefix ? `${prefix}/${name}` : name,
            });
          } else if (entry.kind === 'file') {
            if (name === '.DS_Store' || name === 'Thumbs.db') continue;
            fileHandles.push({
              handle: entry as FileSystemFileHandle,
              path: prefix ? `${prefix}/${name}` : name,
            });
          }
        }
      })
    );
    if (fileHandles.length > 0 && fileHandles.length % 400 < 40) {
      onProgress?.(fileHandles.length);
      await yieldTick();
    }
  }

  // Phase 2: Resolve File objects concurrently in chunks of 24
  const CHUNK_SIZE = 24;
  for (let i = 0; i < fileHandles.length; i += CHUNK_SIZE) {
    if (shouldStop?.()) break;
    const slice = fileHandles.slice(i, i + CHUNK_SIZE);
    const resolved = await Promise.all(
      slice.map(async (item) => {
        try {
          const file = await item.handle.getFile();
          return attachRelativePath(file, item.path);
        } catch {
          return null;
        }
      })
    );
    for (const f of resolved) {
      if (f) collected.push(f);
    }
    if (i % (CHUNK_SIZE * 8) === 0) {
      onProgress?.(collected.length);
      await yieldTick();
    }
  }

  onProgress?.(collected.length);
  return collected;
}

export function buildSnapshotEntries(
  files: File[],
  rootNameFallback: string
): {
  entries?: SnapshotFileEntry[];
  tooLarge?: boolean;
} {
  if (files.length > MAX_SNAPSHOT_FILES) {
    return { tooLarge: true };
  }
  let totalBytes = 0;
  for (const f of files) {
    totalBytes += f.size;
    if (totalBytes > MAX_SNAPSHOT_BYTES) {
      return { tooLarge: true };
    }
  }

  const entries: SnapshotFileEntry[] = files.map((f) => {
    const rawRel =
      (f as File & { webkitRelativePath?: string }).webkitRelativePath ||
      `${rootNameFallback}/${f.name}`;
    return {
      relativePath: rawRel.replace(/\\/g, '/').replace(/^\/+/, ''),
      name: f.name,
      type: f.type,
      lastModified: f.lastModified,
      blob: f,
    };
  });

  return { entries };
}

export function filesFromSnapshot(entries: SnapshotFileEntry[]): File[] {
  return entries.map((entry) => {
    const file = new File([entry.blob], entry.name, {
      type: entry.type || undefined,
      lastModified: entry.lastModified,
    });
    return attachRelativePath(file, entry.relativePath);
  });
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function putRecord(record: DefaultFolderRecord): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveDefaultFolderFromHandle(
  handle: FileSystemDirectoryHandle,
  files: File[]
): Promise<DefaultFolderRecord> {
  const snap = buildSnapshotEntries(files, handle.name);
  const record: DefaultFolderRecord = {
    id: RECORD_ID,
    folderName: handle.name,
    savedAt: Date.now(),
    handle,
    snapshotFiles: snap.entries,
    snapshotSkippedReason: snap.tooLarge ? 'too-large' : undefined,
  };
  try {
    await putRecord(record);
  } catch {
    const handleOnly: DefaultFolderRecord = {
      id: RECORD_ID,
      folderName: handle.name,
      savedAt: Date.now(),
      handle,
      snapshotSkippedReason: 'too-large',
    };
    try {
      await putRecord(handleOnly);
    } catch {
      // ignore
    }
    return handleOnly;
  }
  return record;
}

export async function saveDefaultFolderSnapshot(
  folderName: string,
  files: File[]
): Promise<DefaultFolderRecord> {
  const snap = buildSnapshotEntries(files, folderName);
  const record: DefaultFolderRecord = {
    id: RECORD_ID,
    folderName,
    savedAt: Date.now(),
    snapshotFiles: snap.entries,
    snapshotSkippedReason: snap.tooLarge ? 'too-large' : undefined,
  };
  try {
    await putRecord(record);
  } catch {
    // ignore storage errors
  }
  return record;
}

export async function loadDefaultFolderRecord(): Promise<DefaultFolderRecord | null> {
  try {
    const db = await openDb();
    return await new Promise<DefaultFolderRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(RECORD_ID);
      req.onsuccess = () => resolve((req.result as DefaultFolderRecord) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function clearDefaultFolderRecord(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(RECORD_ID);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}
