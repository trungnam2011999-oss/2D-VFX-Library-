import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { LibraryPreview } from './LibraryPreview';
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
import {
  makeItemId,
  type LibraryAsset,
  type LibraryData,
  type LibraryItem,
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

function buildTree(assets: LibraryAsset[], rootName: string): TreeNode {
  const rootNode: TreeNode = { name: rootName, path: '', count: 0, children: [] };
  for (const asset of assets) {
    const n = asset.thumbs.length;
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

  const scanToken = useRef(0);
  const dataRef = useRef(data);
  dataRef.current = data;
  const saveTimer = useRef<number | undefined>(undefined);

  // ---------- Loading ----------
  const scan = useCallback(async (handle: FileSystemDirectoryHandle) => {
    const token = ++scanToken.current;
    setScanning(true);
    setError(null);
    setScanMsg('Đang quét…');
    try {
      const [found, lib] = await Promise.all([
        scanLibraryRoot(handle, {
          onProgress: (n) => {
            if (token === scanToken.current) setScanMsg(`Đã quét ${n} thư mục…`);
          },
          isCancelled: () => token !== scanToken.current,
        }),
        readLibraryData(handle),
      ]);
      if (token !== scanToken.current) return;
      found.sort(
        (a, b) =>
          a.relPath.join('/').localeCompare(b.relPath.join('/'), undefined, { numeric: true }) ||
          a.skeletonFile.localeCompare(b.skeletonFile)
      );
      setAssets(found);
      setData(lib);
    } catch (err) {
      if (token === scanToken.current) setError(`Không quét được thư mục: ${errorText(err)}`);
    } finally {
      if (token === scanToken.current) {
        setScanning(false);
        setScanMsg('');
      }
    }
  }, []);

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
      setError('Chưa được cấp quyền đọc/ghi thư mục.');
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
          setError(`Không lưu được tag: ${errorText(err)}`)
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
        setError(`Tag "${n}" đã tồn tại.`);
        return false;
      }
      setError(null);
      commitData({ ...cur, tags: [...cur.tags, { id: crypto.randomUUID(), name: n }] });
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

  // ---------- Derived data ----------
  const rootName = root?.name ?? '';
  const tree = useMemo(() => buildTree(assets, rootName), [assets, rootName]);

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

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allItems.filter((it) => {
      if (folder) {
        const p = it.asset.relPath.join('/');
        if (p !== folder && !p.startsWith(`${folder}/`)) return false;
      }
      if (!q) return true;
      return (
        it.label.toLowerCase().includes(q) ||
        it.entry.animation.toLowerCase().includes(q) ||
        it.entry.skin.toLowerCase().includes(q)
      );
    });
  }, [allItems, folder, search]);

  const rows = useMemo(() => {
    const tagged = data.tags.map((tag) => ({
      tag,
      items: visibleItems.filter((it) => data.items[it.id]?.includes(tag.id)),
    }));
    const untagged = visibleItems.filter((it) => !data.items[it.id]?.length);
    return { tagged, untagged };
  }, [data, visibleItems]);

  const selectedItem = useMemo(
    () => allItems.find((it) => it.id === selectedId) ?? null,
    [allItems, selectedId]
  );

  // ---------- Context menu ----------
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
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
  }, [menu]);

  const toggleRow = (id: string) =>
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const renderCard = (item: LibraryItem) => (
    <ThumbCard
      key={item.id}
      item={item}
      selected={item.id === selectedId}
      tabActive={isActive}
      onSelect={() => setSelectedId(item.id)}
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
          {access === 'checking' && <p className="text-sm text-slate-400">Đang kiểm tra thư mục đã lưu…</p>}
          {access === 'none' && (
            <>
              <h2 className="text-lg font-semibold text-white">Chọn thư mục nguồn {kindLabel}</h2>
              <p className="text-sm text-slate-400">
                Chọn thư mục chứa các file spine đã render thumbnail. Tag được lưu ngay trong thư
                mục này (<code className="text-slate-300">_library/library.json</code>) nên không
                bị mất khi cập nhật app.
              </p>
              {canPickDirectory() ? (
                <button
                  type="button"
                  onClick={() => void chooseFolder()}
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-orange-500 hover:bg-orange-400 text-white"
                >
                  Chọn thư mục
                </button>
              ) : (
                <p className="text-sm text-amber-300">
                  Trình duyệt này không hỗ trợ chọn thư mục để ghi. Hãy dùng bản app Electron hoặc
                  Chrome/Edge.
                </p>
              )}
            </>
          )}
          {access === 'needs-permission' && (
            <>
              <h2 className="text-lg font-semibold text-white">Kết nối lại thư mục</h2>
              <p className="text-sm text-slate-400">
                Thư mục <span className="text-slate-200">{root?.name}</span> cần được cấp lại quyền
                đọc/ghi sau khi mở lại app.
              </p>
              <div className="flex justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void reconnect()}
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-orange-500 hover:bg-orange-400 text-white"
                >
                  Kết nối lại
                </button>
                <button
                  type="button"
                  onClick={() => void chooseFolder()}
                  className="px-4 py-2 text-sm rounded-lg border border-white/10 text-slate-200 hover:border-white/30"
                >
                  Chọn thư mục khác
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
          <span className="truncate flex-1" title={node.path || node.name}>
            {depth === 0 ? `${node.name} (tất cả)` : node.name}
          </span>
          <span className="text-[10px] text-slate-500 shrink-0">{node.count}</span>
        </div>
        {hasChildren && !isCollapsed && node.children.map((c) => renderTree(c, depth + 1))}
      </div>
    );
  };

  const menuItem = menu ? allItems.find((it) => it.id === menu.itemId) : null;

  return (
    <div className="flex-1 flex min-w-0 min-h-0">
      {/* Pane 1: source folder tree */}
      <aside className="w-60 shrink-0 border-r border-white/[0.08] bg-[#11141B] flex flex-col min-h-0">
        <div className="p-3 border-b border-white/[0.06] space-y-2">
          <p className="text-[11px] uppercase tracking-wide text-slate-500">Nguồn {kindLabel}</p>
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
              Quét lại
            </button>
            <button
              type="button"
              onClick={() => void chooseFolder()}
              className="px-2 py-1.5 text-xs rounded-md bg-[#171B24] border border-white/10 text-slate-200 hover:border-orange-500/60"
              title="Chọn thư mục nguồn khác"
            >
              Đổi
            </button>
            <button
              type="button"
              onClick={() => void forgetFolder()}
              className="px-2 py-1.5 text-xs rounded-md bg-[#171B24] border border-white/10 text-slate-400 hover:border-red-400/50"
              title="Ngắt kết nối thư mục (không xóa file)"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {scanMsg && <p className="text-[11px] text-slate-500">{scanMsg}</p>}
        </div>
        <div className="flex-1 overflow-y-auto p-2">{renderTree(tree, 0)}</div>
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
              placeholder="Tìm theo tên, animation, skin…"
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
                placeholder="Tên tag mới"
                className="w-40 px-2 py-1.5 text-xs bg-[#171B24] border border-orange-500/60 rounded-lg text-slate-100 focus:outline-none"
              />
              <button type="submit" className="p-1.5 rounded-md text-emerald-300 hover:bg-white/10" title="Thêm tag">
                <Check className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewTagOpen(false);
                  setNewTagName('');
                }}
                className="p-1.5 rounded-md text-slate-400 hover:bg-white/10"
                title="Hủy"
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
            {visibleItems.length} / {allItems.length} thumbnail
          </span>
        </div>

        {error && (
          <div className="px-4 py-2 text-xs text-red-300 bg-red-500/10 border-b border-red-500/20 flex items-center gap-2">
            <span className="flex-1">{error}</span>
            <button type="button" onClick={() => setError(null)} className="text-red-300/70 hover:text-red-200">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-6">
          {allItems.length === 0 && !scanning && (
            <div className="max-w-lg mx-auto text-center py-16 space-y-2">
              <p className="text-sm text-slate-300">Chưa có thumbnail nào trong thư mục này.</p>
              <p className="text-xs text-slate-500">
                Mở file ở tab JSON Preview, tick ô vuông cạnh animation cần dùng, vào tab Render
                Queue rồi bấm Render. Thumbnail được ghi vào thư mục <code>_thumbs</code> cạnh
                file spine, sau đó bấm "Quét lại" ở đây.
              </p>
            </div>
          )}

          {rows.tagged.map(({ tag, items }) => (
            <TagRow
              key={tag.id}
              title={tag.name}
              items={items}
              expanded={expandedRows.has(tag.id)}
              onToggleExpanded={() => toggleRow(tag.id)}
              onRename={(name) => renameTag(tag.id, name)}
              onDelete={() => deleteTag(tag.id)}
              onDropItem={(itemId) => setItemTag(itemId, tag.id, true)}
              renderCard={renderCard}
            />
          ))}

          {(rows.untagged.length > 0 || data.tags.length === 0) && allItems.length > 0 && (
            <TagRow
              title="Chưa gắn tag"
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
        <LibraryPreview item={selectedItem} isActive={isActive} />
      </div>

      {menu && menuItem && (
        <div
          className="fixed z-50 min-w-[11rem] max-h-72 overflow-y-auto rounded-lg border border-white/10 bg-[#171B24] shadow-xl py-1 text-xs"
          style={{
            left: Math.min(menu.x, window.innerWidth - 200),
            top: Math.min(menu.y, window.innerHeight - 300),
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <p className="px-3 py-1 text-[10px] uppercase tracking-wide text-slate-500">Gắn tag</p>
          {data.tags.length === 0 && (
            <p className="px-3 py-1.5 text-slate-500">Chưa có tag. Bấm “+ Tag” để tạo.</p>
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
              Bỏ hết tag
            </button>
          )}
        </div>
      )}
    </div>
  );
}

interface TagRowProps {
  title: string;
  items: LibraryItem[];
  expanded: boolean;
  onToggleExpanded: () => void;
  /** Present only for real tags (not the "untagged" row). */
  onRename?: (name: string) => void;
  onDelete?: () => void;
  onDropItem?: (itemId: string) => void;
  renderCard: (item: LibraryItem) => React.ReactNode;
}

function TagRow({
  title,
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
          <h3 className="text-sm font-semibold text-white truncate">{title}</h3>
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
            title="Đổi tên tag"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}
        {onDelete && !editing && !confirmingDelete && (
          <button
            type="button"
            onClick={() => setConfirmingDelete(true)}
            className="p-1 rounded text-slate-500 hover:text-red-300 hover:bg-white/10"
            title="Xóa tag (không xóa file)"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
        {confirmingDelete && (
          <span className="flex items-center gap-1.5 text-xs text-slate-300">
            Xóa tag này? File không bị xóa.
            <button
              type="button"
              onClick={() => {
                setConfirmingDelete(false);
                onDelete?.();
              }}
              className="px-2 py-0.5 rounded bg-red-500/20 text-red-200 hover:bg-red-500/30"
            >
              Xóa
            </button>
            <button
              type="button"
              onClick={() => setConfirmingDelete(false)}
              className="px-2 py-0.5 rounded border border-white/10 hover:bg-white/10"
            >
              Hủy
            </button>
          </span>
        )}

        {items.length > 0 && (
          <button
            type="button"
            onClick={onToggleExpanded}
            className="ml-auto text-xs text-slate-400 hover:text-white"
          >
            {expanded ? 'Thu gọn' : 'Xem tất cả'}
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-slate-600 py-3">
          {onDropItem ? 'Kéo thumbnail vào đây, hoặc chuột phải thumbnail để gắn tag.' : 'Trống.'}
        </p>
      ) : (
        <div className={expanded ? 'flex flex-wrap gap-3' : 'flex gap-3 overflow-x-auto pb-2'}>
          {items.map(renderCard)}
        </div>
      )}
    </div>
  );
}
