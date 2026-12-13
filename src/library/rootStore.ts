/**
 * Remembers the source folder (FileSystemDirectoryHandle) of each library tab in IndexedDB,
 * so the library reopens on the same folder next time. Tags live in `<root>/_library/library.json`.
 */
import type { LibraryKind } from './types';

const DB_NAME = 'spinestage_library_roots_v1';
const STORE = 'roots';

interface RootRecord {
  kind: LibraryKind;
  /** the one folder saved by older builds (kept as the first pack) */
  handle?: FileSystemDirectoryHandle;
  /** imported pack folders outside the Library folder, in the order they were added */
  packs?: FileSystemDirectoryHandle[];
  /** the Library folder: every folder in it is a pack */
  home?: FileSystemDirectoryHandle;
}

async function getRecord(kind: LibraryKind): Promise<RootRecord | undefined> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(kind);
      req.onsuccess = () => resolve(req.result as RootRecord | undefined);
      req.onerror = () => resolve(undefined);
    });
  } catch {
    return undefined;
  }
}

async function putRecord(r: RootRecord): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      if (r.home || r.packs?.length || r.handle) tx.objectStore(STORE).put(r);
      else tx.objectStore(STORE).delete(r.kind);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // best effort
  }
}

export async function loadLibraryHome(kind: LibraryKind): Promise<FileSystemDirectoryHandle | null> {
  return (await getRecord(kind))?.home ?? null;
}

export async function saveLibraryHome(kind: LibraryKind, home: FileSystemDirectoryHandle | null): Promise<void> {
  const r = (await getRecord(kind)) ?? { kind };
  await putRecord({ kind, packs: r.packs ?? (r.handle ? [r.handle] : []), home: home ?? undefined });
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
      req.onsuccess = () => {
        const r = req.result as RootRecord | undefined;
        resolve(r?.packs?.[0] ?? r?.handle ?? null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

/** Every imported pack folder (an older single saved folder counts as one pack). */
export async function loadLibraryPacks(kind: LibraryKind): Promise<FileSystemDirectoryHandle[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(kind);
      req.onsuccess = () => {
        const r = req.result as RootRecord | undefined;
        resolve(r?.packs ?? (r?.handle ? [r.handle] : []));
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function saveLibraryPacks(kind: LibraryKind, packs: FileSystemDirectoryHandle[]): Promise<void> {
  const r = await getRecord(kind);
  await putRecord({ kind, packs, home: r?.home });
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
