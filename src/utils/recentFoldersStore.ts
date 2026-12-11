/**
 * Persistent IndexedDB store for JSON Preview recently opened folders
 * (FileSystemDirectoryHandle + lightweight snapshot fallback when needed)
 * and pinned Default Startup Folder.
 */
import type { SnapshotFileEntry } from './defaultFolderStore';

export interface SpineRecentFolderRecord {
  id: string;
  name: string;
  lastOpenedAt: number;
  isDefault: boolean;
  handle?: FileSystemDirectoryHandle;
  snapshotFiles?: SnapshotFileEntry[];
  totalSkeletons?: number;
  totalFiles?: number;
}

const DB_NAME = 'spinestage_recent_folders_v1';
const STORE_NAME = 'recent_folders';
const DB_VERSION = 1;
const MAX_RECENT = 8;

function openRecentDb(): Promise<IDBDatabase> {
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

function sortRecentRecords(items: SpineRecentFolderRecord[]): SpineRecentFolderRecord[] {
  return [...items].sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return b.lastOpenedAt - a.lastOpenedAt;
  });
}

export async function listSpineRecentFolders(): Promise<SpineRecentFolderRecord[]> {
  try {
    const db = await openRecentDb();
    return await new Promise<SpineRecentFolderRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const items = (req.result as SpineRecentFolderRecord[]) || [];
        resolve(sortRecentRecords(items));
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

async function trimExcessRecent(records: SpineRecentFolderRecord[]): Promise<void> {
  if (records.length <= MAX_RECENT) return;
  const nonDefault = records.filter((r) => !r.isDefault);
  const keepCount = MAX_RECENT - (records.some((r) => r.isDefault) ? 1 : 0);
  const excess = nonDefault.slice(Math.max(0, keepCount));
  if (excess.length === 0) return;

  const db = await openRecentDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    for (const rem of excess) store.delete(rem.id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveSpineRecentFolder(params: {
  name: string;
  handle?: FileSystemDirectoryHandle;
  snapshotFiles?: SnapshotFileEntry[];
  totalSkeletons?: number;
  totalFiles?: number;
  markAsDefault?: boolean;
}): Promise<SpineRecentFolderRecord[]> {
  try {
    const existing = await listSpineRecentFolders();
    let matched: SpineRecentFolderRecord | null = null;

    for (const item of existing) {
      if (params.handle && item.handle) {
        try {
          if (await item.handle.isSameEntry(params.handle)) {
            matched = item;
            break;
          }
        } catch {
          // ignore
        }
      }
      if (!matched && item.name === params.name) {
        if (!params.handle || !item.handle) {
          matched = item;
          break;
        }
      }
    }

    const now = Date.now();
    const nextRecord: SpineRecentFolderRecord = {
      id: matched ? matched.id : `spine_dir_${now}_${Math.random().toString(36).slice(2, 8)}`,
      name: params.name,
      lastOpenedAt: now,
      isDefault:
        params.markAsDefault !== undefined
          ? params.markAsDefault
          : matched
            ? matched.isDefault
            : false,
      handle: params.handle ?? matched?.handle,
      snapshotFiles: params.snapshotFiles ?? matched?.snapshotFiles,
      totalSkeletons: params.totalSkeletons ?? matched?.totalSkeletons,
      totalFiles: params.totalFiles ?? matched?.totalFiles,
    };

    const db = await openRecentDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      if (params.markAsDefault) {
        for (const item of existing) {
          if (item.id !== nextRecord.id && item.isDefault) {
            store.put({ ...item, isDefault: false });
          }
        }
      }
      store.put(nextRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    const updated = await listSpineRecentFolders();
    await trimExcessRecent(updated);
    return await listSpineRecentFolders();
  } catch {
    return [];
  }
}

export async function setSpineDefaultRecentFolder(
  id: string | null
): Promise<SpineRecentFolderRecord[]> {
  try {
    const existing = await listSpineRecentFolders();
    const db = await openRecentDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const item of existing) {
        const shouldBeDefault = id !== null && item.id === id;
        if (item.isDefault !== shouldBeDefault) {
          store.put({ ...item, isDefault: shouldBeDefault });
        }
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return await listSpineRecentFolders();
  } catch {
    return [];
  }
}

export async function removeSpineRecentFolder(
  id: string
): Promise<SpineRecentFolderRecord[]> {
  try {
    const db = await openRecentDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return await listSpineRecentFolders();
  } catch {
    return [];
  }
}

export async function clearSpineRecentFolders(): Promise<SpineRecentFolderRecord[]> {
  try {
    const db = await openRecentDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return [];
  } catch {
    return [];
  }
}
