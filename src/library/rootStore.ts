/**
 * Remembers the source folder (FileSystemDirectoryHandle) of each library tab in IndexedDB,
 * so the library reopens on the same folder next time. Tags live in `<root>/_library/library.json`.
 */
import type { LibraryKind } from './types';

const DB_NAME = 'spinestage_library_roots_v1';
const STORE = 'roots';

interface RootRecord {
  kind: LibraryKind;
  handle: FileSystemDirectoryHandle;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE, { keyPath: 'kind' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadLibraryRoot(kind: LibraryKind): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(kind);
      req.onsuccess = () => resolve((req.result as RootRecord | undefined)?.handle ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function saveLibraryRoot(
  kind: LibraryKind,
  handle: FileSystemDirectoryHandle
): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ kind, handle } satisfies RootRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // best effort
  }
}

export async function clearLibraryRoot(kind: LibraryKind): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(kind);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // best effort
  }
}

type WindowWithPicker = Window & {
  showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
};

export function canPickDirectory(): boolean {
  return typeof (window as WindowWithPicker).showDirectoryPicker === 'function';
}

/** The library needs write access (thumbnails and tags are saved into the folder). */
export async function pickLibraryRoot(): Promise<FileSystemDirectoryHandle> {
  const picker = (window as WindowWithPicker).showDirectoryPicker;
  if (!picker) throw new Error('Directory picker unavailable');
  return picker({ mode: 'readwrite' });
}
