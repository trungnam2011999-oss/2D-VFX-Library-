import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Folder as FolderIcon,
  FolderOpen,
  Tag as TagIcon,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { LibraryPreview } from './LibraryPreview';
import { SeqCard } from './SeqCard';
import { SeqEditor } from './SeqEditor';
import { loadFolderSequences, scanImageSequences } from './seqScan';
import type { VfxSequence } from '../vfxStudio/types/vfx';
import { thumbnailCache } from '../vfxStudio/utils/lruMediaCache';
import { ThumbCard } from './ThumbCard';
import {
  canPickDirectory,
  clearLibraryRoot,
  loadLibraryRoot,
  pickLibraryRoot,
  saveLibraryRoot,
} from './rootStore';
import {
  ensurePermission,
  queryPermission,
  readLibraryData,
  scanLibraryRoot,
  writeLibraryData,
} from './thumbFs';
import { createSubfolder, deleteFolderPermanently, renameFolder } from './folderOps';
import { getAbsRoot, getNative, joinAbs, setAbsRoot } from './native';
import {
  TAG_COLORS,
  makeItemId,
  type LibraryAsset,
  type LibraryData,
  type AnyItem,
  type LibraryItem,
  type SeqItem,
  isSeqItem,
  type LibraryKind,
  type LibraryTag,
} from './types';

const DRAG_MIME = 'application/x-spinestage-library-item';
const EMPTY_DATA: LibraryData = { version: 1, tags: [], items: {} };

type Access = 'checking' | 'none' | 'needs-permission' | 'ready';

interface TreeNode {
  name: string;
  path: string;
  count: number;
  children: TreeNode[];
}

function buildTree(
  entries: { relPath: string[]; n: number }[],
  rootName: string
): TreeNode {
  const rootNode: TreeNode = { name: rootName, path: '', count: 0, children: [] };
  for (const asset of entries) {
    const n = asset.n;
    let cur = rootNode;
    cur.count += n;
    let path = '';
    for (const seg of asset.relPath) {
      path = path ? `${path}/${seg}` : seg;
      let child = cur.children.find((c) => c.name === seg);
      if (!child) {
        child = { name: seg, path, count: 0, children: [] };
        cur.children.push(child);
      }
      child.count += n;
      cur = child;
    }
  }
  const sortRec = (node: TreeNode) => {
    node.children.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    node.children.forEach(sortRec);
  };
  sortRec(rootNode);
  return rootNode;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface Props {
  kind: LibraryKind;
  /** True only while this sub-tab and the Animation Library tab are visible. */
  isActive: boolean;
}

export function LibraryView({ kind, isActive }: Props) {
  const kindLabel = kind === 'vfx' ? 'VFX' : 'Animation';

  const [access, setAccess] = useState<Access>('checking');
  const [root, setRoot] = useState<FileSystemDirectoryHandle | null>(null);
  const [assets, setAssets] = useState<LibraryAsset[]>([]);
  const [data, setData] = useState<LibraryData>(EMPTY_DATA);
  const [scanning, setScanning] = useState(false);
  const [scanMsg, setScanMsg] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [folder, setFolder] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newTagOpen, setNewTagOpen] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<{ x: number; y: number; itemId: string } | null>(null);
  const [leftMode, setLeftMode] = useState<'folders' | 'tags'>('folders');
  const [tagFilter, setTagFilter] = useState<Set<string>>(new Set());
  const [tagView, setTagView] = useState<'all' | 'selected'>('all');
  const [tagSearch, setTagSearch] = useState('');
  const [colorFor, setColorFor] = useState<string | null>(null);
  const [folderMenu, setFolderMenu] = useState<{ x: number; y: number; path: string } | null>(null);
  const [renamingFolder, setRenamingFolder] = useState<{ path: string; draft: string } | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<string | null>(null);
  const [absRoot, setAbsRootState] = useState(() => getAbsRoot(kind));
  const [seqItems, setSeqItems] = useState<SeqItem[]>([]);
  const [editSeq, setEditSeq] = useState<VfxSequence | null>(null);
  const [split, setSplit] = useState<{ item: LibraryItem; seqs: VfxSequence[] } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [splitFilter, setSplitFilter] = useState<'all' | 'seq' | 'single'>('all');
  const [toast, setToast] = useState<string | null>(null);
  const native = getNative();

  const scanToken = useRef(0);
  const dataRef = useRef(data);
  dataRef.current = data;
  const saveTimer = useRef<number | undefined>(undefined);

  // ---------- Loading ----------
  const scan = useCallback(async (handle: FileSystemDirectoryHandle) => {
    const token = ++scanToken.current;
    setScanning(true);
    setError(null);
    setScanMsg('Scanning…');
    try {
      const [found, lib, seqFound] = await Promise.all([
        scanLibraryRoot(handle, {
          onProgress: (n) => {
            if (token === scanToken.current) setScanMsg(`Scanned ${n} folders…`);
          },
          isCancelled: () => token !== scanToken.current,
        }),
        readLibraryData(handle),
        kind === 'vfx'
          ? scanImageSequences(handle, () => token !== scanToken.current).catch(() => [] as SeqItem[])
          : Promise.resolve([] as SeqItem[]),
      ]);
      if (token !== scanToken.current) return;
      found.sort(
        (a, b) =>
          a.relPath.join('/').localeCompare(b.relPath.join('/'), undefined, { numeric: true }) ||
          a.skeletonFile.localeCompare(b.skeletonFile)
      );
      setAssets(found);
      setSeqItems(seqFound);
      setData(lib);
    } catch (err) {
      if (token === scanToken.current) setError(`Could not scan the folder: ${errorText(err)}`);
    } finally {
      if (token === scanToken.current) {
        setScanning(false);
        setScanMsg('');
      }
    }
  }, [kind]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const saved = await loadLibraryRoot(kind);
      if (cancelled) return;
      if (!saved) {
        setAccess('none');
        return;
      }
      setRoot(saved);
      const perm = await queryPermission(saved, 'readwrite');
      if (cancelled) return;
      if (perm === 'granted') {
        setAccess('ready');
        void scan(saved);
      } else {
        setAccess('needs-permission');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kind, scan]);

  const chooseFolder = useCallback(async () => {
    try {
      const handle = await pickLibraryRoot();
      await saveLibraryRoot(kind, handle);
      setRoot(handle);
      setAccess('ready');
      setFolder('');
      setSelectedId(null);
      setAssets([]);
      await scan(handle);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(errorText(err));
    }
  }, [kind, scan]);

  const reconnect = useCallback(async () => {
    if (!root) return;
    if (await ensurePermission(root, 'readwrite')) {
      setAccess('ready');
      await scan(root);
    } else {
      setError('Read/write permission to the folder was not granted.');
    }
  }, [root, scan]);

  const forgetFolder = useCallback(async () => {
    scanToken.current++;
    await clearLibraryRoot(kind);
    setRoot(null);
    setAssets([]);
    setData(EMPTY_DATA);
    setSelectedId(null);
    setAccess('none');
  }, [kind]);

  // ---------- Tags (saved to <root>/_library/library.json) ----------
  const commitData = useCallback(
    (next: LibraryData) => {
      setData(next);
      dataRef.current = next;
      if (!root) return;
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        writeLibraryData(root, dataRef.current).catch((err) =>
          setError(`Could not save tags: ${errorText(err)}`)
        );
      }, 300);
    },
    [root]
  );

  const addTag = useCallback(
    (name: string): boolean => {
      const n = name.trim();
      if (!n) return false;
      const cur = dataRef.current;
      if (cur.tags.some((t) => t.name.toLowerCase() === n.toLowerCase())) {
        setError(`Tag "${n}" already exists.`);
        return false;
      }
      setError(null);
      commitData({ ...cur, tags: [...cur.tags, { id: crypto.randomUUID(), name: n, color: TAG_COLORS[cur.tags.length % TAG_COLORS.length] }] });
      return true;
    },
    [commitData]
  );

  const renameTag = useCallback(
    (id: string, name: string) => {
      const n = name.trim();
      const cur = dataRef.current;
      if (!n) return;
      if (cur.tags.some((t) => t.id !== id && t.name.toLowerCase() === n.toLowerCase())) {
        setError(`Tag "${n}" đã tồn tại.`);
        return;
      }
      setError(null);
      commitData({ ...cur, tags: cur.tags.map((t) => (t.id === id ? { ...t, name: n } : t)) });
    },
    [commitData]
  );

  /** Only removes the label from items; no file is deleted. */
  const deleteTag = useCallback(
    (id: string) => {
      const cur = dataRef.current;
      const items: Record<string, string[]> = {};
      for (const [itemId, tagIds] of Object.entries(cur.items)) {
        const rest = tagIds.filter((t) => t !== id);
        if (rest.length > 0) items[itemId] = rest;
      }
      commitData({ ...cur, tags: cur.tags.filter((t) => t.id !== id), items });
    },
    [commitData]
  );

  const setItemTag = useCallback(
    (itemId: string, tagId: string, on: boolean) => {
      const cur = dataRef.current;
      const existing = cur.items[itemId] ?? [];
      const has = existing.includes(tagId);
      if (on === has) return;
      const nextTags = on ? [...existing, tagId] : existing.filter((t) => t !== tagId);
      const items = { ...cur.items };
      if (nextTags.length > 0) items[itemId] = nextTags;
      else delete items[itemId];
      commitData({ ...cur, items });
    },
    [commitData]
  );

  const clearItemTags = useCallback(
    (itemId: string) => {
      const cur = dataRef.current;
      if (!cur.items[itemId]) return;
      const items = { ...cur.items };
      delete items[itemId];
      commitData({ ...cur, items });
    },
    [commitData]
  );

  const setTagColor = useCallback(
    (id: string, color: string) => {
      const cur = dataRef.current;
      commitData({ ...cur, tags: cur.tags.map((t) => (t.id === id ? { ...t, color } : t)) });
    },
    [commitData]
  );

  const toggleTagFilter = (id: string) =>
    setTagFilter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 4000);
  };

  // ---------- Explorer / folder operations ----------
  const linkExplorerPath = async () => {
    const p = await native?.pickFolderPath();
    if (p) {
      setAbsRoot(kind, p);
      setAbsRootState(p);
      showToast('Explorer path linked.');
    }
  };

  const absOf = (rel: string[]): string | null => (absRoot ? joinAbs(absRoot, rel) : null);

  const revealInExplorer = async (rel: string[], file?: string) => {
    if (!native) return showToast('Open in Explorer is only available in the desktop app.');
    if (!absRoot) {
      await linkExplorerPath();
      return;
    }
    const p = absOf(file ? [...rel, file] : rel)!;
    const ok = file ? await native.showItemInFolder(p) : await native.openPath(p);
    if (!ok) showToast('Path not found. Re-link the Explorer path if the folder moved.');
  };

  const importToSpine = async (item: LibraryItem) => {
    const p = absOf([...item.asset.relPath, item.asset.skeletonFile]);
    if (!native || !p) {
      showToast('Link the Explorer path first (desktop app) to use Import to Spine.');
      if (native) await linkExplorerPath();
      return;
    }
    try {
      await navigator.clipboard.writeText(p);
    } catch {
      /* clipboard may be blocked */
    }
    await native.showItemInFolder(p);
    showToast('Path copied and file revealed. Drag it into Spine (File → Import Data) to create a skeleton.');
  };

  const doRenameFolder = async () => {
    if (!root || !renamingFolder) return;
    const { path, draft } = renamingFolder;
    setRenamingFolder(null);
    try {
      const np = await renameFolder(root, path, draft);
      if (folder === path || folder.startsWith(`${path}/`)) setFolder(np + folder.slice(path.length));
      await scan(root);
    } catch (err) {
      setError(`Rename failed: ${errorText(err)}`);
    }
  };

  const doDeleteFolder = async (path: string) => {
    if (!root) return;
    setDeletingFolder(null);
    try {
      const rel = path.split('/').filter(Boolean);
      const abs = absOf(rel);
      let trashed = false;
      if (native && abs) trashed = await native.trashItem(abs);
      if (!trashed) await deleteFolderPermanently(root, path);
      if (folder === path || folder.startsWith(`${path}/`)) setFolder('');
      showToast(trashed ? 'Moved to Recycle Bin.' : 'Folder deleted permanently.');
      await scan(root);
    } catch (err) {
      setError(`Delete failed: ${errorText(err)}`);
    }
  };

  const doNewSubfolder = async (parent: string) => {
    if (!root) return;
    const name = window.prompt('New subfolder name');
    if (!name) return;
    try {
      await createSubfolder(root, parent, name);
      await scan(root);
    } catch (err) {
      setError(`Could not create folder: ${errorText(err)}`);
    }
  };

  const openSplit = async (item: LibraryItem, silent = false) => {
    if (!root) return;
    const rel = item.asset.relPath;
    try {
      let seqs: VfxSequence[] = [];
      try {
        seqs = await loadFolderSequences(root, [...rel, 'images']);
      } catch {
        seqs = [];
      }
      if (seqs.length === 0) seqs = await loadFolderSequences(root, rel);
      setSplit({ item, seqs });
      setDrawerOpen(true);
      setSelectedId(item.id);
      setEditSeq(null);
      if (!silent && seqs.length === 0) showToast('No images found in this asset folder.');
    } catch (err) {
      setError(`Split failed: ${errorText(err)}`);
    }
  };

  // ---------- Derived data ----------
  const rootName = root?.name ?? '';
  const tree = useMemo(
    () =>
      buildTree(
        [
          ...assets.map((a) => ({ relPath: a.relPath, n: a.thumbs.length })),
          ...seqItems.map((q) => ({ relPath: q.relPath, n: 1 })),
        ],
        rootName
      ),
    [assets, seqItems, rootName]
  );

  const allItems = useMemo<LibraryItem[]>(() => {
    const perFolder = new Map<string, number>();
    for (const a of assets) {
      const k = a.relPath.join('/');
      perFolder.set(k, (perFolder.get(k) ?? 0) + 1);
    }
    const out: LibraryItem[] = [];
    for (const asset of assets) {
      const folderName = asset.relPath[asset.relPath.length - 1] ?? rootName;
      const shared = (perFolder.get(asset.relPath.join('/')) ?? 0) > 1;
      const label = shared
        ? `${folderName}/${asset.skeletonFile.replace(/\.[^.]+$/, '')}`
        : folderName;
      for (const entry of asset.thumbs) {
        out.push({
          id: makeItemId(asset.assetId, entry.skin, entry.animation),
          asset,
          entry,
          label,
        });
      }
    }
    return out;
  }, [assets, rootName]);

  const everyItem = useMemo<AnyItem[]>(() => [...allItems, ...seqItems], [allItems, seqItems]);

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return everyItem.filter((it) => {
      if (folder) {
        const p = (isSeqItem(it) ? it.relPath : it.asset.relPath).join('/');
        if (p !== folder && !p.startsWith(`${folder}/`)) return false;
      }
      if (tagView === 'selected' && tagFilter.size > 0) {
        const ids = data.items[it.id] ?? [];
        if (!ids.some((t) => tagFilter.has(t))) return false;
      }
      if (!q) return true;
      if (isSeqItem(it)) return it.label.toLowerCase().includes(q);
      return (
        it.label.toLowerCase().includes(q) ||
        it.entry.animation.toLowerCase().includes(q) ||
        it.entry.skin.toLowerCase().includes(q)
      );
    });
  }, [everyItem, folder, search, tagView, tagFilter, data.items]);

  const rows = useMemo(() => {
    const onlySel = tagView === 'selected' && tagFilter.size > 0;
    const tagged = data.tags
      .filter((tag) => !onlySel || tagFilter.has(tag.id))
      .map((tag) => ({
        tag,
        items: visibleItems.filter((it) => data.items[it.id]?.includes(tag.id)),
      }));
    const untagged = onlySel ? [] : visibleItems.filter((it) => !data.items[it.id]?.length);
    return { tagged, untagged };
  }, [data, visibleItems, tagView, tagFilter]);

  const selectedItem = useMemo(
    () => allItems.find((it) => it.id === selectedId) ?? null,
    [allItems, selectedId]
  );

  // ---------- Context menu ----------
  useEffect(() => {
    if (!menu && !folderMenu) return;
    const close = () => {
      setMenu(null);
      setFolderMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu, folderMenu]);

  const toggleRow = (id: string) =>
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const selectItem = (item: AnyItem) => {
    setSelectedId(item.id);
    setEditSeq(isSeqItem(item) ? item.seq : null);
  };

  const renderCard = (item: AnyItem) =>
    isSeqItem(item) ? (
      <SeqCard
        key={item.id}
        seq={item.seq}
        selected={item.id === selectedId}
        tabActive={isActive}
        onSelect={() => selectItem(item)}
        onContextMenu={(e) => {
          e.preventDefault();
          setFolderMenu(null);
          setMenu({ x: e.clientX, y: e.clientY, itemId: item.id });
        }}
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG_MIME, item.id);
          e.dataTransfer.effectAllowed = 'copy';
        }}
      />
    ) : (
    <ThumbCard
      key={item.id}
      item={item}
      selected={item.id === selectedId}
      tabActive={isActive}
      onSelect={() => selectItem(item)}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY, itemId: item.id });
      }}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_MIME, item.id);
        e.dataTransfer.effectAllowed = 'copy';
      }}
    />
  );

  // ---------- Empty / connect states ----------
  if (access !== 'ready') {
    return (
      <div className="flex-1 flex items-center justify-center px-6">
        <div className="max-w-md text-center space-y-4">
          <FolderOpen className="w-10 h-10 text-orange-400 mx-auto" />
          {access === 'checking' && <p className="text-sm text-slate-400">Checking the saved folder…</p>}
          {access === 'none' && (
            <>
              <h2 className="text-lg font-semibold text-white">Choose the {kindLabel} source folder</h2>
              <p className="text-sm text-slate-400">
                Choose the folder that holds your rendered spine files. Tags are stored inside this
                folder (<code className="text-slate-300">_library/library.json</code>) so they
                survive app updates.
              </p>
              {canPickDirectory() ? (
                <button
                  type="button"
                  onClick={() => void chooseFolder()}
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-orange-500 hover:bg-orange-400 text-white"
                >
                  Choose folder
                </button>
              ) : (
                <p className="text-sm text-amber-300">
                  This browser can't pick a writable folder. Use the Electron app or Chrome/Edge.
                </p>
              )}
            </>
          )}
          {access === 'needs-permission' && (
            <>
              <h2 className="text-lg font-semibold text-white">Reconnect folder</h2>
              <p className="text-sm text-slate-400">
                The folder <span className="text-slate-200">{root?.name}</span> needs read/write
                permission again after restarting the app.
              </p>
              <div className="flex justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void reconnect()}
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-orange-500 hover:bg-orange-400 text-white"
                >
                  Reconnect
                </button>
                <button
                  type="button"
                  onClick={() => void chooseFolder()}
                  className="px-4 py-2 text-sm rounded-lg border border-white/10 text-slate-200 hover:border-white/30"
                >
                  Choose another folder
                </button>
              </div>
            </>
          )}
          {error && <p className="text-sm text-red-300">{error}</p>}
        </div>
      </div>
    );
  }

  // ---------- Main 3-pane layout ----------
  const renderTree = (node: TreeNode, depth: number): React.ReactNode => {
    const isCollapsed = collapsed.has(node.path);
    const hasChildren = node.children.length > 0;
    const isRenaming = renamingFolder?.path === node.path && depth > 0;
    return (
      <div key={node.path || '__root'}>
        <div
          className={`flex items-center gap-1 pr-2 py-1 rounded-md cursor-pointer text-xs ${
            folder === node.path
              ? 'bg-orange-500/15 text-white'
              : 'text-slate-300 hover:bg-white/[0.05]'
          }`}
          style={{ paddingLeft: 6 + depth * 12 }}
          onClick={() => setFolder(node.path)}
          onDoubleClick={() => depth > 0 && setRenamingFolder({ path: node.path, draft: node.name })}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu(null);
            setFolderMenu({ x: e.clientX, y: e.clientY, path: node.path });
          }}
        >
          <button
            type="button"
            className={`w-4 h-4 shrink-0 text-slate-500 ${hasChildren ? '' : 'invisible'}`}
            onClick={(e) => {
              e.stopPropagation();
              setCollapsed((prev) => {
                const next = new Set(prev);
                if (next.has(node.path)) next.delete(node.path);
                else next.add(node.path);
                return next;
              });
            }}
          >
            {isCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          {isRenaming ? (
            <input
              autoFocus
              value={renamingFolder.draft}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setRenamingFolder({ path: node.path, draft: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void doRenameFolder();
                if (e.key === 'Escape') setRenamingFolder(null);
              }}
              onBlur={() => void doRenameFolder()}
              className="flex-1 min-w-0 px-1 py-0.5 text-xs bg-[#171B24] border border-orange-500/60 rounded text-white focus:outline-none"
            />
          ) : (
            <span className="truncate flex-1" title={node.path || node.name}>
              {depth === 0 ? `${node.name} (all)` : node.name}
            </span>
          )}
          <span className="text-[10px] text-slate-500 shrink-0">{node.count}</span>
        </div>
        {hasChildren && !isCollapsed && node.children.map((c) => renderTree(c, depth + 1))}
      </div>
    );
  };

  const menuItem = menu ? everyItem.find((it) => it.id === menu.itemId) : null;

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0">
    <div className="flex-1 flex min-w-0 min-h-0">
      {/* Pane 1: Folders | Tags (one column, switchable) */}
      <aside className="w-60 shrink-0 border-r border-white/[0.08] bg-[#11141B] flex flex-col min-h-0">
        <div className="p-3 border-b border-white/[0.06] space-y-2">
          <p className="text-[11px] uppercase tracking-wide text-slate-500">{kindLabel} source</p>
          <p className="text-sm text-white truncate" title={rootName}>
            {rootName}
          </p>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => root && void scan(root)}
              disabled={scanning}
              className="flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs rounded-md bg-[#171B24] border border-white/10 text-slate-200 hover:border-orange-500/60 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
              Rescan
            </button>
            <button
              type="button"
              onClick={() => void chooseFolder()}
              className="px-2 py-1.5 text-xs rounded-md bg-[#171B24] border border-white/10 text-slate-200 hover:border-orange-500/60"
              title="Choose another source folder"
            >
              Change
            </button>
            <button
              type="button"
              onClick={() => void forgetFolder()}
              className="px-2 py-1.5 text-xs rounded-md bg-[#171B24] border border-white/10 text-slate-400 hover:border-red-400/50"
              title="Disconnect folder (files are kept)"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {scanMsg && <p className="text-[11px] text-slate-500">{scanMsg}</p>}
          {native && (
            <button
              type="button"
              onClick={() => void linkExplorerPath()}
              className="w-full text-left text-[11px] text-slate-500 hover:text-slate-300 truncate"
              title={absRoot || 'Link the real path of this folder so Explorer actions work'}
            >
              {absRoot ? `Explorer: ${absRoot}` : 'Link Explorer path…'}
            </button>
          )}
        </div>

        <div className="p-2 border-b border-white/[0.06]">
          <div className="flex rounded-lg bg-[#0E1117] p-0.5 text-xs">
            {(['folders', 'tags'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setLeftMode(m)}
                className={`flex-1 flex items-center justify-center gap-1.5 py-1 rounded-md ${
                  leftMode === m ? 'bg-[#232938] text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {m === 'folders' ? <FolderIcon className="w-3.5 h-3.5" /> : <TagIcon className="w-3.5 h-3.5" />}
                {m === 'folders' ? 'Folders' : `Tags ${data.tags.length}`}
              </button>
            ))}
          </div>
        </div>

        {leftMode === 'folders' ? (
          <div className="flex-1 overflow-y-auto p-2">{renderTree(tree, 0)}</div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="p-2 space-y-1.5">
              <input
                value={tagSearch}
                onChange={(e) => setTagSearch(e.target.value)}
                placeholder="Search tags…"
                className="w-full px-2 py-1 text-xs bg-[#171B24] border border-white/10 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-orange-500/60"
              />
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>{tagFilter.size} selected</span>
                <button
                  type="button"
                  onClick={() => setTagFilter(new Set())}
                  className="hover:text-slate-200"
                >
                  Clear
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto px-2 pb-2 space-y-0.5">
              {data.tags.length === 0 && (
                <p className="text-xs text-slate-600 px-1 py-2">No tags yet. Use “+ Tag”.</p>
              )}
              {data.tags
                .filter((t) => t.name.toLowerCase().includes(tagSearch.trim().toLowerCase()))
                .map((t) => {
                  const count = everyItem.filter((it) => data.items[it.id]?.includes(t.id)).length;
                  const color = t.color ?? '#94a3b8';
                  return (
                    <div key={t.id} className="relative">
                      <div className="flex items-center gap-2 px-1.5 py-1 rounded-md hover:bg-white/[0.05] text-xs text-slate-200">
                        <input
                          type="checkbox"
                          checked={tagFilter.has(t.id)}
                          onChange={() => toggleTagFilter(t.id)}
                          className="accent-orange-500"
                        />
                        <button
                          type="button"
                          title="Change colour"
                          onClick={() => setColorFor(colorFor === t.id ? null : t.id)}
                          className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/20"
                          style={{ background: color }}
                        />
                        <span className="truncate flex-1">{t.name}</span>
                        <span className="text-[10px] text-slate-500">{count}</span>
                      </div>
                      {colorFor === t.id && (
                        <div className="absolute left-6 top-7 z-30 p-2 rounded-lg border border-white/10 bg-[#171B24] shadow-xl flex flex-wrap gap-1.5 w-40">
                          {TAG_COLORS.map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => {
                                setTagColor(t.id, c);
                                setColorFor(null);
                              }}
                              className="w-5 h-5 rounded-full border border-white/20"
                              style={{ background: c }}
                            />
                          ))}
                          <input
                            type="color"
                            value={color}
                            onChange={(e) => setTagColor(t.id, e.target.value)}
                            className="w-5 h-5 p-0 bg-transparent border-0"
                            title="Custom colour"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          </div>
        )}
      </aside>

      {/* Pane 2: thumbnail library grouped by tag */}
      <section className="flex-1 min-w-0 flex flex-col min-h-0">
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-white/[0.08] bg-[#0E1117] shrink-0">
          <div className="relative w-64 max-w-full">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, animation, skin…"
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#171B24] border border-white/10 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-orange-500/60"
            />
          </div>
          {newTagOpen ? (
            <form
              className="flex items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                if (addTag(newTagName)) {
                  setNewTagName('');
                  setNewTagOpen(false);
                }
              }}
            >
              <input
                autoFocus
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setNewTagOpen(false);
                    setNewTagName('');
                  }
                }}
                placeholder="New tag name"
                className="w-40 px-2 py-1.5 text-xs bg-[#171B24] border border-orange-500/60 rounded-lg text-slate-100 focus:outline-none"
              />
              <button type="submit" className="p-1.5 rounded-md text-emerald-300 hover:bg-white/10" title="Add tag">
                <Check className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewTagOpen(false);
                  setNewTagName('');
                }}
                className="p-1.5 rounded-md text-slate-400 hover:bg-white/10"
                title="Cancel"
              >
                <X className="w-4 h-4" />
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setNewTagOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#171B24] border border-white/10 text-slate-200 hover:border-orange-500/60"
            >
              <Plus className="w-3.5 h-3.5" />
              Tag
            </button>
          )}
          <span className="ml-auto text-xs text-slate-500">
            {visibleItems.length} / {everyItem.length} items
          </span>
        </div>

        {data.tags.length > 0 && (
          <div className="flex items-center gap-2 px-4 py-1.5 border-b border-white/[0.06] bg-[#0E1117] shrink-0 overflow-hidden whitespace-nowrap">
            <span className="text-[10px] uppercase tracking-wide text-slate-500 shrink-0">Tag</span>
            <div className="flex rounded-md bg-[#171B24] p-0.5 text-[11px] shrink-0">
              {(['all', 'selected'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setTagView(v)}
                  className={`px-2 py-0.5 rounded ${tagView === v ? 'bg-[#232938] text-white' : 'text-slate-400'}`}
                >
                  {v === 'all' ? 'All' : `Selected ${tagFilter.size}`}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5 overflow-hidden min-w-0">
              {data.tags.map((t) => {
                const on = tagFilter.has(t.id);
                const color = t.color ?? '#94a3b8';
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggleTagFilter(t.id)}
                    className={`flex-none flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border ${
                      on ? 'text-white' : 'text-slate-400 border-white/10 hover:text-slate-200'
                    }`}
                    style={on ? { borderColor: color, background: `${color}33` } : undefined}
                  >
                    <span className="w-2 h-2 rounded-full" style={{ background: color }} />
                    {t.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {error && (
          <div className="px-4 py-2 text-xs text-red-300 bg-red-500/10 border-b border-red-500/20 flex items-center gap-2">
            <span className="flex-1">{error}</span>
            <button type="button" onClick={() => setError(null)} className="text-red-300/70 hover:text-red-200">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-6">
          {everyItem.length === 0 && !scanning && (
            <div className="max-w-lg mx-auto text-center py-16 space-y-2">
              <p className="text-sm text-slate-300">No thumbnails in this folder yet.</p>
              <p className="text-xs text-slate-500">
                Open a file in JSON Preview, tick the checkbox next to the animations you want, then
                open the Render Queue and press Render. Thumbnails are written to a{' '}
                <code>_thumbs</code> folder next to the spine file; press Rescan here afterwards.
              </p>
            </div>
          )}

          {rows.tagged.map(({ tag, items }) => (
            <TagRow
              key={tag.id}
              title={tag.name}
              color={tag.color}
              items={items}
              expanded={expandedRows.has(tag.id)}
              onToggleExpanded={() => toggleRow(tag.id)}
              onRename={(name) => renameTag(tag.id, name)}
              onDelete={() => deleteTag(tag.id)}
              onDropItem={(itemId) => setItemTag(itemId, tag.id, true)}
              renderCard={renderCard}
            />
          ))}

          {(rows.untagged.length > 0 || data.tags.length === 0) && everyItem.length > 0 && (
            <TagRow
              title="Untagged"
              items={rows.untagged}
              expanded={expandedRows.has('__untagged')}
              onToggleExpanded={() => toggleRow('__untagged')}
              renderCard={renderCard}
            />
          )}
        </div>
      </section>

      {/* Pane 3: preview of the original spine files */}
      <div className="w-[26rem] xl:w-[34rem] shrink-0 border-l border-white/[0.08] flex min-h-0">
        {editSeq && root ? (
          <SeqEditor
            key={editSeq.id}
            seq={editSeq}
            root={root}
            isActive={isActive}
            existingNames={
              new Set(
                (split?.seqs ?? seqItems.map((q) => q.seq))
                  .filter((q) => q.folderPath === editSeq.folderPath)
                  .map((q) => q.name)
              )
            }
            onChanged={(msg) => {
              thumbnailCache.invalidatePrefix(`${editSeq.id}|`);
              showToast(msg);
              void scan(root).then(() => split && void openSplit(split.item, true));
            }}
            onClose={() => setEditSeq(null)}
          />
        ) : (
          <LibraryPreview item={selectedItem} isActive={isActive} />
        )}
      </div>

      {folderMenu && (
        <div
          className="fixed z-50 min-w-[12rem] rounded-lg border border-white/10 bg-[#171B24] shadow-xl py-1 text-xs"
          style={{ left: Math.min(folderMenu.x, window.innerWidth - 220), top: Math.min(folderMenu.y, window.innerHeight - 220) }}
          onClick={(e) => e.stopPropagation()}
        >
          {[
            ['Reveal in Explorer', () => void revealInExplorer(folderMenu.path.split('/').filter(Boolean))],
            ['New subfolder…', () => void doNewSubfolder(folderMenu.path)],
            ['Rescan this folder', () => root && void scan(root)],
          ].map(([label, fn]) => (
            <button
              key={label as string}
              type="button"
              onClick={() => {
                (fn as () => void)();
                setFolderMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-slate-200 hover:bg-white/10"
            >
              {label as string}
            </button>
          ))}
          {folderMenu.path && (
            <>
              <button
                type="button"
                onClick={() => {
                  setRenamingFolder({ path: folderMenu.path, draft: folderMenu.path.split('/').pop() ?? '' });
                  setFolderMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left text-slate-200 hover:bg-white/10"
              >
                Rename
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeletingFolder(folderMenu.path);
                  setFolderMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left text-red-300 hover:bg-white/10 border-t border-white/[0.06] mt-1"
              >
                Delete…
              </button>
            </>
          )}
        </div>
      )}

      {deletingFolder && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center" onClick={() => setDeletingFolder(null)}>
          <div className="w-96 rounded-xl border border-white/10 bg-[#171B24] p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-sm font-semibold text-white">Delete folder “{deletingFolder.split('/').pop()}”?</h3>
            <p className="text-xs text-slate-400">
              {native && absRoot
                ? 'The folder and everything inside it moves to the Recycle Bin.'
                : 'The folder and everything inside it is deleted permanently (link the Explorer path in the desktop app to use the Recycle Bin).'}
            </p>
            <div className="flex justify-end gap-2 text-xs">
              <button type="button" onClick={() => setDeletingFolder(null)} className="px-3 py-1.5 rounded-md border border-white/10 text-slate-200 hover:bg-white/10">
                Cancel
              </button>
              <button type="button" onClick={() => void doDeleteFolder(deletingFolder)} className="px-3 py-1.5 rounded-md bg-red-500/80 text-white hover:bg-red-500">
                {native && absRoot ? 'Move to Recycle Bin' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-[#232938] border border-white/10 text-xs text-slate-100 shadow-xl">
          {toast}
        </div>
      )}
    </div>

    {split && (
      <div className="shrink-0 border-t border-white/[0.08] bg-[#0E1117] flex flex-col" style={{ maxHeight: drawerOpen ? '17rem' : undefined }}>
        <div className="flex items-center gap-2 px-3 py-1.5 text-xs">
          <button type="button" onClick={() => setDrawerOpen((o) => !o)} className="flex items-center gap-1 text-slate-200 hover:text-white">
            {drawerOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            Images · {split.item.label}
          </button>
          <span className="text-slate-500">
            {split.seqs.filter((q) => q.frames.length > 1).length} seq · {split.seqs.filter((q) => q.frames.length === 1).length} single
          </span>
          <div className="flex rounded-md bg-[#171B24] p-0.5 ml-2">
            {(['all', 'seq', 'single'] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setSplitFilter(v)}
                className={`px-2 py-0.5 rounded ${splitFilter === v ? 'bg-[#232938] text-white' : 'text-slate-400'}`}
              >
                {v === 'all' ? 'All' : v === 'seq' ? 'Sequences' : 'Singles'}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setSplit(null)} className="ml-auto p-1 text-slate-400 hover:text-white" title="Close Split">
            <X className="w-4 h-4" />
          </button>
        </div>
        {drawerOpen && (
          <div className="flex gap-3 overflow-x-auto px-3 pb-3 pt-1">
            {split.seqs.length === 0 && <p className="text-xs text-slate-600 py-4">No images found.</p>}
            {split.seqs
              .filter((q) => splitFilter === 'all' || (splitFilter === 'seq') === q.frames.length > 1)
              .sort((a, b) => Number(a.frames.length === 1) - Number(b.frames.length === 1))
              .map((q) => (
                <SeqCard
                  key={q.id}
                  seq={q}
                  compact
                  selected={editSeq?.id === q.id}
                  tabActive={isActive}
                  onSelect={() => {
                    setEditSeq(q);
                  }}
                />
              ))}
          </div>
        )}
      </div>
    )}

      {menu && menuItem && (
        <div
          className="fixed z-50 min-w-[11rem] max-h-72 overflow-y-auto rounded-lg border border-white/10 bg-[#171B24] shadow-xl py-1 text-xs"
          style={{
            left: Math.min(menu.x, window.innerWidth - 200),
            top: Math.min(menu.y, window.innerHeight - 300),
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {!isSeqItem(menuItem) && (
            <>
              <button
                type="button"
                onClick={() => void openSplit(menuItem)}
                className="w-full px-3 py-1.5 text-left text-slate-200 hover:bg-white/10"
              >
                Split images
              </button>
              <button
                type="button"
                onClick={() => void importToSpine(menuItem)}
                className="w-full px-3 py-1.5 text-left text-slate-200 hover:bg-white/10"
              >
                Import to Spine
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() =>
              isSeqItem(menuItem)
                ? void revealInExplorer(menuItem.relPath, menuItem.seq.frames[0]?.name)
                : void revealInExplorer(menuItem.asset.relPath, menuItem.asset.skeletonFile)
            }
            className="w-full px-3 py-1.5 text-left text-slate-200 hover:bg-white/10"
          >
            Open in Explorer
          </button>
          <div className="border-t border-white/[0.06] my-1" />
          <p className="px-3 py-1 text-[10px] uppercase tracking-wide text-slate-500">Assign tag</p>
          {data.tags.length === 0 && (
            <p className="px-3 py-1.5 text-slate-500">No tags yet. Press “+ Tag” to create one.</p>
          )}
          {data.tags.map((tag: LibraryTag) => {
            const on = data.items[menuItem.id]?.includes(tag.id) ?? false;
            return (
              <button
                key={tag.id}
                type="button"
                onClick={() => setItemTag(menuItem.id, tag.id, !on)}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-200 hover:bg-white/10"
              >
                <span className="w-3.5 shrink-0">{on && <Check className="w-3.5 h-3.5 text-orange-400" />}</span>
                <span className="truncate">{tag.name}</span>
              </button>
            );
          })}
          {(data.items[menuItem.id]?.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => {
                clearItemTags(menuItem.id);
                setMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-slate-400 hover:bg-white/10 border-t border-white/[0.06] mt-1"
            >
              Remove all tags
            </button>
          )}
        </div>
      )}
    </div>
  );
}

interface TagRowProps {
  title: string;
  color?: string;
  items: AnyItem[];
  expanded: boolean;
  onToggleExpanded: () => void;
  /** Present only for real tags (not the "untagged" row). */
  onRename?: (name: string) => void;
  onDelete?: () => void;
  onDropItem?: (itemId: string) => void;
  renderCard: (item: AnyItem) => React.ReactNode;
}

function TagRow({
  title,
  color,
  items,
  expanded,
  onToggleExpanded,
  onRename,
  onDelete,
  onDropItem,
  renderCard,
}: TagRowProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const finishRename = () => {
    if (draft.trim() && draft.trim() !== title) onRename?.(draft);
    setEditing(false);
  };

  return (
    <div
      onDragOver={(e) => {
        if (onDropItem && e.dataTransfer.types.includes(DRAG_MIME)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        setDragOver(false);
        const id = e.dataTransfer.getData(DRAG_MIME);
        if (id && onDropItem) {
          e.preventDefault();
          onDropItem(id);
        }
      }}
      className={`rounded-xl border p-3 transition-colors ${
        dragOver ? 'border-orange-500 bg-orange-500/10' : 'border-white/[0.06] bg-white/[0.015]'
      }`}
    >
      <div className="flex items-center gap-2 mb-2.5 min-h-[1.75rem]">
        {editing ? (
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              finishRename();
            }}
          >
            <input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setEditing(false);
              }}
              onBlur={finishRename}
              className="w-44 px-2 py-1 text-sm bg-[#171B24] border border-orange-500/60 rounded-md text-white focus:outline-none"
            />
          </form>
        ) : (
          <h3 className="text-sm font-semibold text-white truncate flex items-center gap-2">
            {color && <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: color }} />}
            {title}
          </h3>
        )}
        <span className="text-xs text-slate-500">{items.length}</span>

        {onRename && !editing && !confirmingDelete && (
          <button
            type="button"
            onClick={() => {
              setDraft(title);
              setEditing(true);
            }}
            className="p-1 rounded text-slate-500 hover:text-slate-200 hover:bg-white/10"
            title="Rename tag"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}
        {onDelete && !editing && !confirmingDelete && (
          <button
            type="button"
            onClick={() => setConfirmingDelete(true)}
            className="p-1 rounded text-slate-500 hover:text-red-300 hover:bg-white/10"
            title="Delete tag (files are kept)"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
        {confirmingDelete && (
          <span className="flex items-center gap-1.5 text-xs text-slate-300">
            Delete this tag? Files are kept.
            <button
              type="button"
              onClick={() => {
                setConfirmingDelete(false);
                onDelete?.();
              }}
              className="px-2 py-0.5 rounded bg-red-500/20 text-red-200 hover:bg-red-500/30"
            >
              Delete
            </button>
            <button
              type="button"
              onClick={() => setConfirmingDelete(false)}
              className="px-2 py-0.5 rounded border border-white/10 hover:bg-white/10"
            >
              Cancel
            </button>
          </span>
        )}

        {items.length > 0 && (
          <button
            type="button"
            onClick={onToggleExpanded}
            className="ml-auto text-xs text-slate-400 hover:text-white"
          >
            {expanded ? 'Collapse' : 'Show all'}
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-slate-600 py-3">
          {onDropItem ? 'Drag thumbnails here, or right-click a thumbnail to assign this tag.' : 'Empty.'}
        </p>
      ) : (
        <div className={expanded ? 'flex flex-wrap gap-3' : 'flex gap-3 overflow-x-auto pb-2'}>
          {items.map(renderCard)}
        </div>
      )}
    </div>
  );
}
