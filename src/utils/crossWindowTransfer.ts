import type { SpineBundleFiles, WorkspaceFileItem, WorkspaceFolderNode } from '../types/spine';
import type { VfxSequence } from '../vfxStudio/types/vfx';
import { fetchFrameBlob } from '../vfxStudio/utils/fileSystemStream';
import { findFileItemByPath, findFolderNodeByPath } from './workspaceTreeOps';

export const SPINESTAGE_XWIN_DRAG_MIME = 'application/x-spinestage-xwin';

const ACTIVE_DRAG_STORAGE_KEY = 'spinestage_xwin_active_drag_v1';
const CHANNEL_NAME = 'spinestage_xwin_channel_v1';
const DB_NAME = 'spinestage_xwin_blobs_db_v1';
const STORE_NAME = 'transfers';
const DRAG_MAX_AGE_MS = 45_000;
const DB_MAX_AGE_MS = 5 * 60_000;

export type CrossWindowDragKind = 'spine-node' | 'vfx-sequence';

export interface CrossWindowDragMeta {
  transferId: string;
  sourceWindowId: string;
  kind: CrossWindowDragKind;
  label: string;
  createdAt: number;
}

export interface CrossWindowFileEntry {
  relativePath: string;
  name: string;
  type: string;
  buffer: ArrayBuffer;
}

interface StoredTransferRecord {
  transferId: string;
  createdAt: number;
  entries: CrossWindowFileEntry[];
}

let cachedWindowId: string | null = null;
const readyTransferIds = new Set<string>();
const pendingChannelWaiters = new Map<string, Array<() => void>>();

let sharedChannel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!sharedChannel) {
    try {
      sharedChannel = new BroadcastChannel(CHANNEL_NAME);
      sharedChannel.onmessage = (ev) => {
        const data = ev.data as { type?: string; transferId?: string } | undefined;
        if (data?.type === 'ready' && data.transferId) {
          readyTransferIds.add(data.transferId);
          const waiters = pendingChannelWaiters.get(data.transferId);
          if (waiters) {
            pendingChannelWaiters.delete(data.transferId);
            for (const fn of waiters) fn();
          }
        }
      };
    } catch {
      sharedChannel = null;
    }
  }
  return sharedChannel;
}

export function getCurrentWindowId(): string {
  if (cachedWindowId) return cachedWindowId;
  try {
    const existing = sessionStorage.getItem('spinestage_window_id_v1');
    if (existing) {
      cachedWindowId = existing;
      return existing;
    }
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `win-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    sessionStorage.setItem('spinestage_window_id_v1', created);
    cachedWindowId = created;
    return created;
  } catch {
    cachedWindowId = `win-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    return cachedWindowId;
  }
}

function openBlobDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'transferId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open transfer DB'));
  });
}

async function putTransferRecord(record: StoredTransferRecord): Promise<void> {
  const db = await openBlobDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to store transfer record'));
  });
}

async function getTransferRecord(transferId: string): Promise<StoredTransferRecord | null> {
  const db = await openBlobDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(transferId);
    req.onsuccess = () => resolve((req.result as StoredTransferRecord | undefined) || null);
    req.onerror = () => reject(req.error || new Error('Failed to read transfer record'));
  });
}

async function deleteTransferRecord(transferId: string): Promise<void> {
  try {
    const db = await openBlobDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(transferId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore cleanup error
  }
}

async function pruneOldTransferRecords(): Promise<void> {
  try {
    const db = await openBlobDb();
    const now = Date.now();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const val = cursor.value as StoredTransferRecord | undefined;
        if (!val || now - val.createdAt > DB_MAX_AGE_MS) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

function readRawActiveDragMeta(): CrossWindowDragMeta | null {
  try {
    const raw = localStorage.getItem(ACTIVE_DRAG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CrossWindowDragMeta;
    if (!parsed || !parsed.transferId || !parsed.sourceWindowId) return null;
    if (Date.now() - parsed.createdAt > DRAG_MAX_AGE_MS) {
      localStorage.removeItem(ACTIVE_DRAG_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function startCrossWindowDrag(
  kind: CrossWindowDragKind,
  label: string,
  buildEntries: () => Promise<CrossWindowFileEntry[]>
): string {
  getChannel();
  const windowId = getCurrentWindowId();
  const transferId = `${windowId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const meta: CrossWindowDragMeta = {
    transferId,
    sourceWindowId: windowId,
    kind,
    label,
    createdAt: Date.now(),
  };

  try {
    localStorage.setItem(ACTIVE_DRAG_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // ignore storage quota errors
  }

  void (async () => {
    try {
      await pruneOldTransferRecords();
      const entries = await buildEntries();
      await putTransferRecord({
        transferId,
        createdAt: Date.now(),
        entries,
      });
      readyTransferIds.add(transferId);
      getChannel()?.postMessage({ type: 'ready', transferId });
    } catch {
      // ignore background serialization error
    }
  })();

  return transferId;
}

export function clearCrossWindowDrag(transferId?: string): void {
  try {
    const current = readRawActiveDragMeta();
    if (!current) return;
    if (current.sourceWindowId !== getCurrentWindowId()) return;
    if (transferId && current.transferId !== transferId) return;
    localStorage.removeItem(ACTIVE_DRAG_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/**
 * Returns active cross-window drag metadata ONLY when the drag originated in a DIFFERENT window.
 * Same-window drags ALWAYS return null so folder-to-folder move never conflicts.
 */
export function getForeignCrossWindowDrag(
  dt: DataTransfer | null | undefined,
  expectedKind?: CrossWindowDragKind
): CrossWindowDragMeta | null {
  const myWindowId = getCurrentWindowId();
  const meta = readRawActiveDragMeta();

  if (meta) {
    if (meta.sourceWindowId === myWindowId) return null;
    if (expectedKind && meta.kind !== expectedKind) return null;
    return meta;
  }

  if (dt) {
    try {
      const types = Array.from(dt.types || []);
      if (types.includes(SPINESTAGE_XWIN_DRAG_MIME)) {
        const directId = dt.getData(SPINESTAGE_XWIN_DRAG_MIME);
        if (directId && !directId.startsWith(`${myWindowId}-`)) {
          return {
            transferId: directId,
            sourceWindowId: 'foreign',
            kind: expectedKind || 'spine-node',
            label: 'Cross-window item',
            createdAt: Date.now(),
          };
        }
      }
    } catch {
      // ignore protected dataTransfer reads
    }
  }

  return null;
}

export function getForeignTransferIdFromDrop(
  dt: DataTransfer | null | undefined,
  expectedKind?: CrossWindowDragKind
): string | null {
  const myWindowId = getCurrentWindowId();
  if (dt) {
    try {
      const directId = dt.getData(SPINESTAGE_XWIN_DRAG_MIME);
      if (directId) {
        if (directId.startsWith(`${myWindowId}-`)) return null;
        const meta = readRawActiveDragMeta();
        if (meta && meta.transferId === directId && expectedKind && meta.kind !== expectedKind) {
          return null;
        }
        return directId;
      }
    } catch {
      // ignore
    }
  }
  const meta = getForeignCrossWindowDrag(dt, expectedKind);
  return meta ? meta.transferId : null;
}

export async function consumeCrossWindowDragFiles(transferId: string): Promise<File[]> {
  getChannel();
  let record = await getTransferRecord(transferId);

  if (!record) {
    const deadline = Date.now() + 2600;
    while (!record && Date.now() < deadline) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 120);
        const list = pendingChannelWaiters.get(transferId) || [];
        list.push(() => {
          window.clearTimeout(timer);
          resolve();
        });
        pendingChannelWaiters.set(transferId, list);
      });
      record = await getTransferRecord(transferId);
    }
  }

  if (!record || record.entries.length === 0) return [];

  void deleteTransferRecord(transferId);

  return record.entries.map((entry) => {
    const file = new File([entry.buffer], entry.name, {
      type: entry.type || 'application/octet-stream',
    });
    Object.defineProperty(file, 'webkitRelativePath', {
      value: entry.relativePath || entry.name,
      configurable: true,
    });
    return file;
  });
}

async function readWorkspaceFileBuffer(item: WorkspaceFileItem): Promise<ArrayBuffer | null> {
  try {
    if (item.getBlob) {
      const blob = await item.getBlob();
      return await blob.arrayBuffer();
    }
    if (item.getTextPreview) {
      const text = await item.getTextPreview();
      return new TextEncoder().encode(text).buffer;
    }
    const url = item.url || (item.getUrl ? await item.getUrl() : undefined);
    if (url) {
      const res = await fetch(url);
      if (res.ok) return await res.arrayBuffer();
    }
  } catch {
    // ignore unreadable file
  }
  return null;
}

async function collectFolderFilesRecursive(
  node: WorkspaceFolderNode,
  relPrefix: string,
  out: Array<{ item: WorkspaceFileItem; relativePath: string }>
): Promise<void> {
  for (const f of node.files) {
    out.push({
      item: f,
      relativePath: relPrefix ? `${relPrefix}/${f.name}` : f.name,
    });
  }
  for (const sub of node.folders) {
    await collectFolderFilesRecursive(
      sub,
      relPrefix ? `${relPrefix}/${sub.name}` : sub.name,
      out
    );
  }
}

export async function buildSpineTransferEntries(
  tree: WorkspaceFolderNode,
  bundles: SpineBundleFiles[],
  type: 'folder' | 'file',
  path: string
): Promise<CrossWindowFileEntry[]> {
  const entries: CrossWindowFileEntry[] = [];
  const seenPaths = new Set<string>();

  const pushBufferEntry = (relativePath: string, name: string, mime: string, buffer: ArrayBuffer) => {
    const key = relativePath.toLowerCase();
    if (seenPaths.has(key)) return;
    seenPaths.add(key);
    entries.push({ relativePath, name, type: mime, buffer });
  };

  if (type === 'folder') {
    const folder = findFolderNodeByPath(tree, path);
    if (!folder) return entries;
    const collected: Array<{ item: WorkspaceFileItem; relativePath: string }> = [];
    await collectFolderFilesRecursive(folder, folder.name, collected);
    for (const { item, relativePath } of collected) {
      const buffer = await readWorkspaceFileBuffer(item);
      if (buffer) {
        pushBufferEntry(relativePath, item.name, '', buffer);
      }
    }
    return entries;
  }

  const fileItem = findFileItemByPath(tree, path);
  if (fileItem) {
    const buf = await readWorkspaceFileBuffer(fileItem);
    if (buf) {
      pushBufferEntry(fileItem.name, fileItem.name, '', buf);
    }
  }

  // If dragging a Spine skeleton file, also carry its companion .atlas and textures so it loads complete in Window 2
  const matchedBundle = bundles.find(
    (b) => (fileItem?.bundleId && b.id === fileItem.bundleId) || b.sourcePath === path
  );
  if (matchedBundle) {
    if (!fileItem) {
      const skelBuf =
        typeof matchedBundle.skeletonData === 'string'
          ? new TextEncoder().encode(matchedBundle.skeletonData).buffer
          : matchedBundle.skeletonData.slice(0);
      pushBufferEntry(matchedBundle.skeletonFileName, matchedBundle.skeletonFileName, '', skelBuf);
    }
    if (matchedBundle.atlasFileName && matchedBundle.atlasText) {
      const atlasBuf = new TextEncoder().encode(matchedBundle.atlasText).buffer;
      pushBufferEntry(matchedBundle.atlasFileName, matchedBundle.atlasFileName, 'text/plain', atlasBuf);
    }
    for (const tex of Object.values(matchedBundle.textures)) {
      if (!tex.url || !tex.fileName) continue;
      try {
        const res = await fetch(tex.url);
        if (res.ok) {
          const buf = await res.arrayBuffer();
          pushBufferEntry(tex.fileName, tex.fileName, 'image/png', buf);
        }
      } catch {
        // ignore missing texture fetch
      }
    }
  }

  return entries;
}

export async function buildVfxTransferEntries(sequence: VfxSequence): Promise<CrossWindowFileEntry[]> {
  const entries: CrossWindowFileEntry[] = [];
  for (const frame of sequence.frames) {
    try {
      const blob = await fetchFrameBlob(frame);
      const buffer = await blob.arrayBuffer();
      entries.push({
        relativePath: frame.name,
        name: frame.name,
        type: blob.type || 'image/png',
        buffer,
      });
    } catch {
      // skip unreadable frame
    }
  }
  return entries;
}
