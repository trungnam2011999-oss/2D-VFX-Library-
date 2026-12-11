/**
 * Persistent IndexedDB store for recently opened local folders (FileSystemDirectoryHandle)
 * and the user's pinned Default Folder so they don't have to browse again on launch.
 */

export interface RecentFolderRecord {
  id: string;
  name: string;
  handle: FileSystemDirectoryHandle;
  lastOpenedAt: number;
  isDefault: boolean;
  totalSequences?: number;
}

const DB_NAME = 'vfx_sequence_studio_folders_v1';
const STORE_NAME = 'recent_folders';
const DB_VERSION = 1;
const MAX_RECENT = 8;

function openFolderDb(): Promise<IDBDatabase> {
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

export async function listRecentFolders(): Promise<RecentFolderRecord[]> {
  try {
    const db = await openFolderDb();
    return await new Promise<RecentFolderRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const items = (req.result as RecentFolderRecord[]) || [];
        items.sort((a, b) => {
          if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
          return b.lastOpenedAt - a.lastOpenedAt;
        });
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveRecentFolder(
  handle: FileSystemDirectoryHandle,
  totalSequences?: number,
  markAsDefault?: boolean
): Promise<RecentFolderRecord[]> {
  try {
    const existing = await listRecentFolders();
    let matched: RecentFolderRecord | null = null;
    for (const item of existing) {
      try {
        if (await item.handle.isSameEntry(handle)) {
          matched = item;
          break;
        }
      } catch {
        if (item.name === handle.name) {
          matched = item;
          break;
        }
      }
    }

    const now = Date.now();
    const nextRecord: RecentFolderRecord = {
      id: matched ? matched.id : `dir_${now}_${Math.random().toString(36).slice(2, 8)}`,
      name: handle.name,
      handle,
      lastOpenedAt: now,
      isDefault: markAsDefault !== undefined ? markAsDefault : matched ? matched.isDefault : false,
      totalSequences: totalSequences ?? matched?.totalSequences,
    };

    const db = await openFolderDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      if (markAsDefault) {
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

    // Enforce MAX_RECENT cap (never evict the pinned default folder)
    const updated = await listRecentFolders();
    if (updated.length > MAX_RECENT) {
      const nonDefault = updated.filter((r) => !r.isDefault);
      const excess = nonDefault.slice(MAX_RECENT - (updated.some((r) => r.isDefault) ? 1 : 0));
      if (excess.length > 0) {
        const db2 = await openFolderDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db2.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          for (const rem of excess) store.delete(rem.id);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      }
    }

    return await listRecentFolders();
  } catch {
    return [];
  }
}

export async function setDefaultRecentFolder(id: string | null): Promise<RecentFolderRecord[]> {
  try {
    const existing = await listRecentFolders();
    const db = await openFolderDb();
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
    return await listRecentFolders();
  } catch {
    return [];
  }
}

export async function removeRecentFolder(id: string): Promise<RecentFolderRecord[]> {
  try {
    const db = await openFolderDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return await listRecentFolders();
  } catch {
    return [];
  }
}

export async function clearRecentFolders(): Promise<RecentFolderRecord[]> {
  try {
    const db = await openFolderDb();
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

export async function queryDirectoryPermission(
  handle: FileSystemDirectoryHandle,
  mode: 'read' | 'readwrite' = 'readwrite'
): Promise<'granted' | 'prompt' | 'denied'> {
  const anyHandle = handle as FileSystemDirectoryHandle & {
    queryPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'prompt' | 'denied'>;
  };
  if (typeof anyHandle.queryPermission === 'function') {
    try {
      return await anyHandle.queryPermission({ mode });
    } catch {
      return 'prompt';
    }
  }
  return 'prompt';
}

export async function requestDirectoryPermission(
  handle: FileSystemDirectoryHandle,
  mode: 'read' | 'readwrite' = 'readwrite'
): Promise<boolean> {
  const anyHandle = handle as FileSystemDirectoryHandle & {
    queryPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'prompt' | 'denied'>;
    requestPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'prompt' | 'denied'>;
  };
  try {
    if (typeof anyHandle.queryPermission === 'function') {
      const status = await anyHandle.queryPermission({ mode });
      if (status === 'granted') return true;
    }
    if (typeof anyHandle.requestPermission === 'function') {
      const status = await anyHandle.requestPermission({ mode });
      return status === 'granted';
    }
    return true;
  } catch {
    return false;
  }
}
