/**
 * Persistent IndexedDB L2 thumbnail cache so reopening a 3,000+ FX library
 * loads thumbnails instantaneously without decoding full-resolution PNGs again.
 */

const DB_NAME = 'seqdeck_thumb_cache_v1';
const STORE_NAME = 'thumbs';
const MAX_STORED_ENTRIES = 4500;

interface ThumbRecord {
  key: string;
  blob: Blob;
  ts: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openThumbDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex('ts', 'ts', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open thumb cache DB'));
  });
  return dbPromise;
}

export async function getDiskCachedThumb(key: string): Promise<Blob | null> {
  try {
    const db = await openThumbDb();
    return await new Promise<Blob | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => {
        const rec = req.result as ThumbRecord | undefined;
        resolve(rec?.blob ?? null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

let writeCounter = 0;

export async function putDiskCachedThumb(key: string, blob: Blob): Promise<void> {
  try {
    const db = await openThumbDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({ key, blob, ts: Date.now() } satisfies ThumbRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    writeCounter++;
    if (writeCounter % 150 === 0) {
      void pruneDiskThumbCache(MAX_STORED_ENTRIES);
    }
  } catch {
    // Best effort cache
  }
}

export async function deleteDiskCachedThumbPrefix(prefix: string): Promise<void> {
  try {
    const db = await openThumbDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const k = String(cursor.key);
        if (k.startsWith(prefix)) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function clearDiskThumbCache(): Promise<void> {
  try {
    const db = await openThumbDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

async function pruneDiskThumbCache(limit: number): Promise<void> {
  try {
    const db = await openThumbDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const countReq = store.count();
      countReq.onsuccess = () => {
        const total = countReq.result;
        if (total <= limit) return;
        const toDelete = total - Math.floor(limit * 0.85);
        let deleted = 0;
        const idx = store.index('ts');
        const curReq = idx.openCursor();
        curReq.onsuccess = () => {
          const cursor = curReq.result;
          if (!cursor || deleted >= toDelete) return;
          cursor.delete();
          deleted++;
          cursor.continue();
        };
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}
