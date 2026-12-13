import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import './library.css';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Folder as FolderIcon,
  Download,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  Tag as TagIcon,
  Pencil,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Trash2,
  X,
  Eye,
  EyeOff,
  ArrowUpDown,
  Home,
  Layers,
  Film,
  Wand2,
} from 'lucide-react';
import { THUMB_MODES, THUMB_MODE_LABEL, useThumbPreviewMode } from '../settings';
import { LibraryPreview } from './LibraryPreview';
import { SeqCard } from './SeqCard';
import { SeqEditor } from './SeqEditor';
import { CardTitle } from './CardTitle';
import { loadBundleForAsset } from './bundleLoader';
import { renderThumbnailWebM } from './thumbRenderer';
import { getBackend, SharedLibrary } from './sharedLibrary';
import type { ExternalPlayback } from '../vfxStudio/components/PreviewPanel';
import { SeqPreviewPane } from './SeqPreviewPane';
import { Splitter } from './Splitter';
import { loadFolderSequences, scanImageSequences } from './seqScan';
import { VfxEditScreen } from './VfxEditScreen';
import type { VfxSequence } from '../vfxStudio/types/vfx';
import { thumbnailCache } from '../vfxStudio/utils/lruMediaCache';
import { ThumbCard } from './ThumbCard';
import { canPickDirectory, loadLibraryHome, loadLibraryPacks, pickLibraryRoot, saveLibraryHome, saveLibraryPacks } from './rootStore';
import { MultiRoot, isMultiRoot, isReachable, nameMembers, relationTo, rootOf } from './packSet';
import { resetBackend } from './sharedLibrary';
import { SpineImportDialog } from './SpineImportDialog';
import { AddPackDialog, PackPickDialog, PacksDialog, type PackCandidate, type PackRow } from './PacksDialog';
import {
  ensurePermission,
  getSourceModified,
  queryPermission,
  readLibraryData,
  saveThumbnail,
  scanLibraryRoot,
  writeLibraryData,
} from './thumbFs';
import { createSubfolder, deleteFolderPermanently, listFileNames, moveFilesInto, moveFolderInto, renameFolder, safeFolderName } from './folderOps';
import { isSupportedImage, splitFolderFilesIntoSequences } from '../vfxStudio/utils/fileSystemStream';
import { absHistory, getAbsRoot, getNative, joinAbs, rememberAbs, setAbsRoot } from './native';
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
  type LibraryTagGroup,
} from './types';

const DRAG_MIME = 'application/x-spinestage-library-item';
/** A tag row dragged in the Tag column (to move it into or out of a folder). */
const TAG_MIME = 'application/x-spinestage-tag';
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
  /** Element in the app header where Packs and Rescan are rendered (only for the visible library). */
  headerSlot?: HTMLElement | null;
  /** The libraries the breadcrumb menu can switch between (VFX / Animation). */
  kinds?: Array<{ kind: LibraryKind; label: string; count: number }>;
  onSwitchKind?: (k: LibraryKind) => void;
  onCount?: (n: number) => void;
  /** Changes when the boot screen asks for a new Library workspace (setup screen). */
  setupRequest?: number;
  onOpenJsonPreview?: () => void;
  /** Queue and render the thumbnails of these skeleton folders (relative to the pack folder) in JSON Preview. */
  onRenderMissing?: (pack: FileSystemDirectoryHandle, dirs: string[]) => void;
}

export function LibraryView({ kind, isActive, headerSlot, kinds, onSwitchKind, onCount, onOpenJsonPreview, onRenderMissing, setupRequest }: Props) {
  // Boot screen "New workspace": show the setup screen even when a library is open.
  const [forceSetup, setForceSetup] = useState(false);
  useEffect(() => {
    if (setupRequest) setForceSetup(true);
  }, [setupRequest]);
  const [thumbMode, setThumbMode] = useThumbPreviewMode();
  /** Sidebar "PNG sequences" row: the grid shows only PNG sequences (every one, tagged or not). */
  const [seqOnly, setSeqOnly] = useState(false);
  const [sortMode, setSortModeState] = useState<'date' | 'name'>(() => (localStorage.getItem(`spinestage_lib_sort_${kind}`) === 'name' ? 'name' : 'date'));
  const setSortMode = (m: 'date' | 'name') => {
    setSortModeState(m);
    localStorage.setItem(`spinestage_lib_sort_${kind}`, m);
  };
  const [libMenuOpen, setLibMenuOpen] = useState(false);
  const [gridMenuOpen, setGridMenuOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isActive]);
  const kindLabel = kind === 'vfx' ? 'VFX' : 'Animation';

  const [access, setAccess] = useState<Access>('checking');
  const [root, setRoot] = useState<FileSystemDirectoryHandle | null>(null);
  /** Imported pack folders; the library root is the pack itself when there is one, a MultiRoot otherwise. */
  const [packs, setPacks] = useState<FileSystemDirectoryHandle[]>([]);
  const packsRef = useRef<FileSystemDirectoryHandle[]>([]);
  /** The Library folder (every folder in it is a pack) and the packs imported from elsewhere. */
  const [home, setHome] = useState<FileSystemDirectoryHandle | null>(null);
  const homeRef = useRef<FileSystemDirectoryHandle | null>(null);
  const extrasRef = useRef<FileSystemDirectoryHandle[]>([]);
  const homeKidsRef = useRef<Set<FileSystemDirectoryHandle>>(new Set());
  const [addPackOpen, setAddPackOpen] = useState(false);
  /** The Library folder's path on disk (desktop app). */
  const [homeAbs, setHomeAbs] = useState('');
  useEffect(() => {
    const n = getNative();
    if (!home || !n?.libraryHome) return setHomeAbs('');
    void n.libraryHome().then((p) => setHomeAbs(p || ''));
  }, [home, root]);
  const [packsOpen, setPacksOpen] = useState(false);
  const [packCandidates, setPackCandidates] = useState<{ from: string; list: PackCandidate[] } | null>(null);
  const [missingPacks, setMissingPacks] = useState<Set<FileSystemDirectoryHandle>>(new Set());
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
  const [menu, setMenu] = useState<{ x: number; y: number; itemId: string; tagId?: string } | null>(null);
  const [menuSub, setMenuSub] = useState(false);
  const [groupMode, setGroupMode] = useState<'tag' | 'grid'>('tag');
  // Show all: every PNG sequence and single image of the folders. Off: only the tagged ones (always shown with the
  // spine thumbnails). Remembered.
  const [showAllSeq, setShowAllSeq] = useState(() => localStorage.getItem('spinestage_lib_showAllSeq') === '1');
  useEffect(() => {
    localStorage.setItem('spinestage_lib_showAllSeq', showAllSeq ? '1' : '0');
  }, [showAllSeq]);
  const [cardSize, setCardSize] = useState(168);
  // Columns of the thumbnail grid: 0 = Auto (as many as fit at the card size), else 1..5. Max 5 either way.
  const [cols, setCols] = useState<number>(() => {
    const v = Number(localStorage.getItem('spinestage_lib_cols'));
    return v >= 1 && v <= 5 ? v : 0;
  });
  useEffect(() => {
    localStorage.setItem('spinestage_lib_cols', String(cols));
  }, [cols]);
  // Width available to the cards, so they are sized to fill the columns and are never cut off.
  const [gridW, setGridW] = useState(0);
  const gridObsRef = useRef<ResizeObserver | null>(null);
  const gridBoxRef = useCallback((el: HTMLDivElement | null) => {
    gridObsRef.current?.disconnect();
    gridObsRef.current = null;
    if (!el) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      setGridW(Math.max(0, el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    gridObsRef.current = ro;
  }, []);
  const GRID_GAP = 12;
  const colCount = cols || Math.min(5, Math.max(1, Math.floor((gridW + GRID_GAP) / (cardSize + GRID_GAP))));
  // A fixed column count fills the width; Auto keeps the chosen card size (only shrinks when one card does not fit).
  const fillW = gridW > 0 ? Math.max(60, Math.floor((gridW - GRID_GAP * (colCount - 1)) / colCount)) : cardSize;
  const cardW = cols ? fillW : Math.min(cardSize, fillW);
  const [colorPop, setColorPop] = useState<{ id: string; x: number; y: number } | null>(null);
  const [hexDraft, setHexDraft] = useState('');
  const [lastSaved, setLastSaved] = useState<string>('');
  const [leftMode, setLeftMode] = useState<'folders' | 'tags'>('folders');
  const [tagFilter, setTagFilter] = useState<Set<string>>(new Set());
  const [tagView, setTagView] = useState<'all' | 'selected'>('all');
  const [tagSearch, setTagSearch] = useState('');
  const [colorFor, setColorFor] = useState<string | null>(null);
  const [folderMenu, setFolderMenu] = useState<{ x: number; y: number; path: string } | null>(null);
  const [renamingFolder, setRenamingFolder] = useState<{ path: string; draft: string } | null>(null);
  /** Inline "new folder" row shown inside the tree (Electron has no window.prompt). */
  const [newFolder, setNewFolder] = useState<{ parent: string; draft: string } | null>(null);
  const [folderSearch, setFolderSearch] = useState('');
  /** Explorer sync: items that appeared in the last automatic rescan (window focus). */
  const [syncNew, setSyncNew] = useState(0);
  const [deletingFolder, setDeletingFolder] = useState<string | null>(null);
  const [absRoot, setAbsRootState] = useState(() => getAbsRoot(kind));
  const [seqItems, setSeqItems] = useState<SeqItem[]>([]);
  const [activeSeq, setActiveSeq] = useState<VfxSequence | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  /** VFX edit screen (replaces Split for a Spine VFX). */
  const [vfxEdit, setVfxEdit] = useState<{ item: LibraryItem; images: VfxSequence[] } | null>(null);
  /** After a VFX export with "Open in Library": `relPath/skeletonFile` to select once the rescan lists it. */
  const [pendingSelect, setPendingSelect] = useState<string | null>(null);
  /**
   * Skeletons saved as new from VFX edit ("relPath/skeletonFile"): their cards get a NEW badge until the card is
   * clicked once. Kept in localStorage so the badge survives a restart.
   */
  const newKey = `fxstack_new_${kind}`;
  const [newSkeletons, setNewSkeletons] = useState<Set<string>>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(newKey) ?? '[]');
      return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
    } catch {
      return new Set();
    }
  });
  useEffect(() => {
    try {
      if (newSkeletons.size) localStorage.setItem(newKey, JSON.stringify([...newSkeletons]));
      else localStorage.removeItem(newKey);
    } catch {
      /* no storage */
    }
  }, [newSkeletons, newKey]);
  const [renamingItem, setRenamingItem] = useState<string | null>(null);
  const [renamingTag, setRenamingTag] = useState<string | null>(null);
  /** Multi-select: ticked cards (independent of the single card open in the preview). */
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const checkAnchor = useRef<string | null>(null);
  const [bulkTagOpen, setBulkTagOpen] = useState(false);
  const [removeTagOpen, setRemoveTagOpen] = useState(false);
  const [moveAsk, setMoveAsk] = useState<string[] | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  /** Right-click menu of a tag in the left Tag list. */
  const [tagMenu, setTagMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [deletingTag, setDeletingTag] = useState<string | null>(null);
  /** Tag folders that are open in the Tag column. */
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set());
  const [renamingGroup, setRenamingGroup] = useState<string | null>(null);
  const [groupMenu, setGroupMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [deletingGroup, setDeletingGroup] = useState<string | null>(null);
  /** Folder the "New tag" input creates into (null = top level). */
  const [newTagGroup, setNewTagGroup] = useState<string | null>(null);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  /** Folder (or '' = top level) a tag is being dragged onto. */
  const [dropGroup, setDropGroup] = useState<string | null>(null);
  /** Tag row of the left list a thumbnail is dragged over. */
  const [dropTag, setDropTag] = useState<string | null>(null);
  const readW = (k: string, d: number) => {
    try {
      const v = Number(localStorage.getItem(`spinestage_lib_${k}`));
      return v > 0 ? v : d;
    } catch {
      return d;
    }
  };
  const [leftW, setLeftW] = useState(() => readW('leftW', 280));
  const [rightW, setRightW] = useState(() => readW('rightW', 360));
  // The PNG sequence preview pane is a little wider in the boards (460 vs 440).
  const [seqW, setSeqW] = useState(() => readW('seqW', 460));
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dSearch = useDeferredValue(search);
  const [split, setSplit] = useState<{ item: AnyItem; seqs: VfxSequence[] } | null>(null);
  // "Split images" shows the thumbnail's folder images in a drawer under the library (no separate screen).
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [splitFilter, setSplitFilter] = useState<'all' | 'seq' | 'single'>('all');
  // Edit panel <-> preview pane: the processed stage is portaled into the preview, transport is shared.
  const [stageHost, setStageHost] = useState<HTMLDivElement | null>(null);
  const [editW, setEditW] = useState(420);
  const [playback, setPlayback] = useState<ExternalPlayback | undefined>(undefined);
  const [editFrame, setEditFrame] = useState<{ frame: number; total: number } | null>(null);
  const onEditFrame = useCallback((frame: number, total: number) => setEditFrame({ frame, total }), []);
  const [toast, setToast] = useState<string | null>(null);
  const native = getNative();

  const scanToken = useRef(0);
  const dataRef = useRef(data);
  dataRef.current = data;
  const saveTimer = useRef<number | undefined>(undefined);
  const relinkRef = useRef<((all: SeqItem[]) => void) | null>(null);
  // The shared library (library-data/library.json + pack metas), or null when only the root's own file is used.
  const sharedRef = useRef<SharedLibrary | null>(null);
  const [savedWhere, setSavedWhere] = useState('_library/library.json');
  const assetsRef = useRef<LibraryAsset[]>([]);
  assetsRef.current = assets;
  const persist = useCallback(async (handle: FileSystemDirectoryHandle, next: LibraryData) => {
    const shared = sharedRef.current;
    if (!shared) return writeLibraryData(handle, next);
    const folders = new Map(assetsRef.current.map((a) => [a.assetId, a.relPath.join('/')]));
    await shared.save(next, { folderOf: (id) => folders.get(id.split('::')[0]) ?? null });
  }, []);
  const loadData = useCallback(
    async (handle: FileSystemDirectoryHandle): Promise<LibraryData> => {
      const backend = await getBackend();
      if (!backend) {
        sharedRef.current = null;
        setSavedWhere('_library/library.json');
        return readLibraryData(handle);
      }
      const { lib, data } = await SharedLibrary.open(backend, kind, handle);
      sharedRef.current = lib;
      setSavedWhere(lib.where);
      return data;
    },
    [kind]
  );

  // ---------- Loading ----------
  const scan = useCallback(async (handle: FileSystemDirectoryHandle) => {
    const token = ++scanToken.current;
    setScanning(true);
    setError(null);
    setScanMsg('Scanning…');
    try {
      const [found, lib] = await Promise.all([
        scanLibraryRoot(handle, {
          onProgress: (n) => {
            if (token === scanToken.current) setScanMsg(`Scanned ${n} folders…`);
          },
          isCancelled: () => token !== scanToken.current,
        }),
        loadData(handle),
      ]);
      if (token !== scanToken.current) return;
      found.sort(
        (a, b) =>
          a.relPath.join('/').localeCompare(b.relPath.join('/'), undefined, { numeric: true }) ||
          a.skeletonFile.localeCompare(b.skeletonFile)
      );
      setAssets(found);
      assetsRef.current = found;
      setData(lib);
      // Image sequences are scanned in the background so the library is usable right away.
      if (kind === 'vfx') {
        setSeqItems([]);
        void scanImageSequences(
          handle,
          () => token !== scanToken.current,
          (partial, n) => {
            if (token !== scanToken.current) return;
            setSeqItems(partial);
            setScanMsg(`Scanning sequences… ${n} folders`);
          }
        )
          .then((all) => {
            if (token !== scanToken.current) return;
            setSeqItems(all);
            relinkRef.current?.(all);
          })
          .catch(() => undefined)
          .finally(() => {
            if (token === scanToken.current) setScanMsg('');
          });
      } else {
        setSeqItems([]);
      }
    } catch (err) {
      if (token === scanToken.current) setError(`Could not scan the folder: ${errorText(err)}`);
    } finally {
      if (token === scanToken.current) {
        setScanning(false);
        setScanMsg('');
      }
    }
  }, [kind, loadData]);

  /** Folders in the Library folder (each is a pack), by name. */
  const listHome = async (h: FileSystemDirectoryHandle): Promise<FileSystemDirectoryHandle[]> => {
    const out: FileSystemDirectoryHandle[] = [];
    for await (const e of (h as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
      if (e.kind === 'directory' && !e.name.startsWith('_') && !e.name.startsWith('.')) out.push(e as FileSystemDirectoryHandle);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  };

  /**
   * Opens the library: every folder of the Library folder plus the packs imported from elsewhere (saved for next
   * time), then scans it. keepView keeps the open folder and selection (Rescan).
   */
  const openLibrary = useCallback(
    async (h: FileSystemDirectoryHandle | null, extras: FileSystemDirectoryHandle[], rescan = true, keepView = false) => {
      const kids = h ? await listHome(h).catch(() => []) : [];
      const ex: FileSystemDirectoryHandle[] = [];
      for (const e of extras) {
        // a pack that is inside the Library folder is listed with it already
        if (h && (await relationTo(e, [h]))?.kind) continue;
        ex.push(e);
      }
      homeRef.current = h;
      extrasRef.current = ex;
      homeKidsRef.current = new Set(kids);
      setHome(h);
      const all = [...kids, ...ex];
      packsRef.current = all;
      setPacks(all);
      await saveLibraryPacks(kind, ex);
      await saveLibraryHome(kind, h);
      const r = h ? (new MultiRoot('Library', nameMembers(all)) as unknown as FileSystemDirectoryHandle) : rootOf(ex);
      scanToken.current++;
      setRoot(r);
      if (!keepView) {
        setFolder('');
        setSelectedId(null);
        setAssets([]);
      }
      if (!r) {
        setData(EMPTY_DATA);
        setAccess('none');
        return;
      }
      setAccess('ready');
      if (rescan) await scan(r);
    },
    [kind, scan]
  );
  const openPacks = useCallback((list: FileSystemDirectoryHandle[], rescan = true) => openLibrary(homeRef.current, list, rescan), [openLibrary]);
  /** Rescan: with a Library folder its folder list is read again (packs added in Explorer show up). */
  const rescanLibrary = useCallback(() => {
    if (homeRef.current) return openLibrary(homeRef.current, extrasRef.current, true, true);
    if (root) return scan(root);
  }, [openLibrary, root, scan]);

  /** The Library folder's path on disk (Electron), found from its handle: tags are kept in <Library>/_library. */
  const linkHomeOnDisk = async (h: FileSystemDirectoryHandle, ask: boolean): Promise<boolean> => {
    const n = getNative();
    if (!n?.setLibraryHome) return true;
    let abs: string | null = null;
    if (n.locateFolder) {
      const sample: string[] = [];
      try {
        for await (const name of (h as unknown as { keys(): AsyncIterable<string> }).keys()) {
          sample.push(name);
          if (sample.length >= 12) break;
        }
      } catch {
        /* no access */
      }
      abs = await n.locateFolder(h.name, sample, [getAbsRoot(kind), ...absHistory()].filter(Boolean)).catch(() => null);
    }
    if (!abs && !ask) return false;
    const res = await n.setLibraryHome(abs ?? undefined);
    if (!res) return false;
    resetBackend();
    rememberAbs(res.home);
    if (res.copiedFrom) {
      const msg = `Tags copied into ${res.file} (the old file is kept).`;
      setToast(msg);
      window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 7000);
    }
    return true;
  };

  /** Choose the Library folder: every folder in it becomes a pack. */
  const chooseHome = useCallback(async () => {
    try {
      const h = await pickLibraryRoot();
      if (!(await linkHomeOnDisk(h, true))) return;
      await openLibrary(h, extrasRef.current);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(errorText(err));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openLibrary]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [h, saved] = await Promise.all([loadLibraryHome(kind), loadLibraryPacks(kind)]);
      if (cancelled) return;
      if (!h && saved.length === 0) {
        setAccess('none');
        return;
      }
      homeRef.current = h;
      extrasRef.current = saved;
      setHome(h);
      const probe = h ?? rootOf(saved)!;
      setRoot(h ? null : probe);
      packsRef.current = saved;
      setPacks(saved);
      const perm = await queryPermission(probe, 'readwrite');
      if (cancelled) return;
      if (perm === 'granted') {
        // the app keeps the Library folder's path for the shared file: set it again if it is missing
        const n = getNative();
        if (h && n?.libraryHome && !(await n.libraryHome())) await linkHomeOnDisk(h, false);
        await openLibrary(h, saved);
      } else {
        if (h) setRoot(h);
        setAccess('needs-permission');
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, openLibrary]);

  // Packs whose folder was moved or deleted outside the app.
  useEffect(() => {
    let cancelled = false;
    void Promise.all(packs.map((h) => isReachable(h))).then((ok) => {
      if (!cancelled) setMissingPacks(new Set(packs.filter((_, i) => !ok[i])));
    });
    return () => {
      cancelled = true;
    };
  }, [packs, assets]);

  /** Pack folders inside a folder: its children with _library/vfx-meta.json. */
  const childPacks = async (dir: FileSystemDirectoryHandle): Promise<FileSystemDirectoryHandle[]> => {
    const out: FileSystemDirectoryHandle[] = [];
    for await (const h of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
      if (h.kind !== 'directory' || h.name.startsWith('.') || h.name.startsWith('_')) continue;
      const d = h as FileSystemDirectoryHandle;
      const has = await d
        .getDirectoryHandle('_library')
        .then((l) => l.getFileHandle('vfx-meta.json'))
        .then(() => true, () => false);
      if (has) out.push(d);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  };
  const hasOwnMeta = (dir: FileSystemDirectoryHandle) =>
    dir
      .getDirectoryHandle('_library')
      .then((l) => l.getFileHandle('vfx-meta.json'))
      .then(() => true, () => false);

  /** Adds folders as packs; folders already in the library (or inside a pack) are skipped and reported. */
  const addPacks = useCallback(
    async (dirs: FileSystemDirectoryHandle[]) => {
      const list = [...extrasRef.current];
      const added: string[] = [];
      const skipped: string[] = [];
      for (const d of dirs) {
        const inHome = homeRef.current ? await relationTo(d, [homeRef.current]) : null;
        if (inHome?.kind === 'same' || inHome?.kind === 'inside') {
          skipped.push(`${d.name} (already in the Library folder)`);
          continue;
        }
        if (inHome?.kind === 'contains') {
          skipped.push(`${d.name} (holds the Library folder)`);
          continue;
        }
        const rel = await relationTo(d, list);
        if (rel?.kind === 'same') skipped.push(`${d.name} (already imported)`);
        else if (rel?.kind === 'inside') skipped.push(`${d.name} (inside ${rel.pack.name})`);
        else if (rel?.kind === 'contains') skipped.push(`${d.name} (holds ${rel.pack.name}: remove that pack first)`);
        else {
          list.push(d);
          added.push(d.name);
        }
      }
      if (added.length) await openPacks(list);
      const msg = [added.length ? `Imported ${added.length} pack${added.length > 1 ? 's' : ''}` : 'Nothing imported', skipped.length ? `skipped ${skipped.join(', ')}` : '']
        .filter(Boolean)
        .join('; ');
      setToast(msg + '.');
      window.setTimeout(() => setToast((t) => (t === msg + '.' ? null : t)), 6000);
    },
    [openPacks]
  );

  /**
   * Import packs: pick a folder. A folder that holds packs (sub-folders with _library/vfx-meta.json) and is not a
   * pack itself offers them all at once; any other folder is imported as one pack.
   */
  const importPacks = useCallback(async () => {
    try {
      const handle = await pickLibraryRoot();
      const inner = (await hasOwnMeta(handle)) ? [] : await childPacks(handle);
      if (inner.length > 0) {
        const cur = packsRef.current;
        const list: PackCandidate[] = [];
        for (const h of inner) {
          const rel = await relationTo(h, cur);
          list.push({ handle: h, note: rel?.kind === 'same' ? 'already imported' : rel ? `inside ${rel.pack.name}` : '' });
        }
        setPackCandidates({ from: handle.name, list: [...list, { handle, note: '', whole: true }] });
        return;
      }
      await addPacks([handle]);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(errorText(err));
    }
  }, [addPacks]);

  const removePack = useCallback(
    async (h: FileSystemDirectoryHandle) => {
      await openPacks(extrasRef.current.filter((x) => x !== h));
    },
    [openPacks]
  );

  /** Folders dropped on the library from Explorer are imported as packs. */
  const dropPacks = async (e: React.DragEvent) => {
    const items = [...e.dataTransfer.items].filter((i) => i.kind === 'file');
    type WithHandle = DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> };
    if (!items.length || !(items[0] as WithHandle).getAsFileSystemHandle) return;
    e.preventDefault();
    const handles = await Promise.all(items.map((i) => (i as WithHandle).getAsFileSystemHandle!().catch(() => null)));
    const dirs = handles.filter((h): h is FileSystemDirectoryHandle => h?.kind === 'directory');
    if (!dirs.length) return showToast('Drop folders to import them as packs.');
    for (const d of dirs) {
      const p = await (d as unknown as { requestPermission?(o: { mode: 'readwrite' }): Promise<string> }).requestPermission?.({ mode: 'readwrite' });
      if (p && p !== 'granted') return showToast(`Write permission for ${d.name} was not granted.`);
    }
    await addPacks(dirs);
  };

  const chooseFolder = importPacks;

  const reconnect = useCallback(async () => {
    const targets = [...(homeRef.current ? [homeRef.current] : []), ...extrasRef.current];
    if (targets.length === 0) return;
    for (const t of targets) {
      if (!(await ensurePermission(t, 'readwrite'))) return setError(`Read/write permission to ${t.name} was not granted.`);
    }
    await openLibrary(homeRef.current, extrasRef.current);
  }, [openLibrary]);

  const forgetFolder = useCallback(async () => {
    await openLibrary(null, []);
  }, [openLibrary]);

  // ---------- Tags (saved to <root>/_library/library.json) ----------
  const commitData = useCallback(
    (next: LibraryData) => {
      setData(next);
      dataRef.current = next;
      if (!root) return;
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        persist(root, dataRef.current)
          .then(() => setLastSaved(new Date().toTimeString().slice(0, 5)))
          .catch((err) =>
          setError(`Could not save tags: ${errorText(err)}`)
        );
      }, 300);
    },
    [root, persist]
  );

  /**
   * PNG sequence ids hold their folder path, so a sequence moved in Explorer comes back with a new id and no tags.
   * After a full sequence scan: a tagged id that no longer exists moves to the one untagged sequence with the same
   * name, extension and frame count (only when that match is unique on both sides). Frame counts of tagged
   * sequences are kept in seqFrames for this.
   */
  relinkRef.current = (all: SeqItem[]) => {
    const cur = dataRef.current;
    const present = new Map(all.map((q) => [q.id, q]));
    const frames = { ...(cur.seqFrames ?? {}) };
    let changed = false;
    for (const q of all) {
      if (cur.items[q.id]?.length && frames[q.id] !== q.seq.frames.length) {
        frames[q.id] = q.seq.frames.length;
        changed = true;
      }
    }
    const nameOf = (id: string) => id.split('::').slice(2).join('::').toLowerCase();
    const known = (id: string) => id.startsWith('seq::') && !id.startsWith('seq::@');
    const lost = [...new Set([...Object.keys(cur.items), ...Object.keys(cur.labels ?? {})])].filter(
      (id) => known(id) && !present.has(id) && (cur.items[id]?.length || cur.labels?.[id])
    );
    const free = all.filter((q) => !cur.items[q.id]?.length && !cur.labels?.[q.id]);
    const sig = (name: string, n: number | undefined) => `${name}|${n ?? '?'}`;
    const freeBy = new Map<string, SeqItem[]>();
    for (const q of free) {
      for (const k of [sig(nameOf(q.id), q.seq.frames.length), sig(nameOf(q.id), undefined)]) {
        freeBy.set(k, [...(freeBy.get(k) ?? []), q]);
      }
    }
    const lostBy = new Map<string, string[]>();
    for (const id of lost) {
      const k = sig(nameOf(id), frames[id]);
      lostBy.set(k, [...(lostBy.get(k) ?? []), id]);
    }
    const items = { ...cur.items };
    const labels = { ...(cur.labels ?? {}) };
    let moved = 0;
    const taken = new Set<string>();
    for (const [k, ids] of lostBy) {
      if (ids.length !== 1) continue;
      const from = ids[0];
      let cands = (freeBy.get(k) ?? []).filter((q) => !taken.has(q.id));
      if (cands.length > 1) {
        // same name elsewhere too: keep the ones closest to where it was (most leading folders in common)
        const was = from.split('::')[1].split('/');
        const near = (q: SeqItem) => {
          const now = q.id.split('::')[1].split('/');
          let n = 0;
          while (n < was.length && n < now.length && was[n] === now[n]) n++;
          return n;
        };
        const best = Math.max(...cands.map(near));
        cands = cands.filter((q) => near(q) === best);
      }
      if (cands.length !== 1) continue;
      const to = cands[0].id;
      taken.add(to);
      if (items[from]) items[to] = items[from];
      if (labels[from]) labels[to] = labels[from];
      delete items[from];
      delete labels[from];
      frames[to] = cands[0].seq.frames.length;
      delete frames[from];
      moved++;
    }
    for (const id of Object.keys(frames)) if (known(id) && !present.has(id) && !items[id]) delete frames[id];
    if (!moved && !changed) return;
    commitData({ ...cur, items, labels, seqFrames: frames });
    if (moved) showToast(`${moved} moved sequence${moved > 1 ? 's' : ''} found again: tags kept.`);
  };

  const addTag = useCallback(
    (name: string, group?: string | null): boolean => {
      const n = name.trim();
      if (!n) return false;
      const cur = dataRef.current;
      if (cur.tags.some((t) => t.name.toLowerCase() === n.toLowerCase())) {
        setError(`Tag "${n}" already exists.`);
        return false;
      }
      setError(null);
      const g = group ? (cur.tagGroups ?? []).find((x) => x.id === group) : undefined;
      const tag: LibraryTag = { id: crypto.randomUUID(), name: n, color: g?.color ?? TAG_COLORS[cur.tags.length % TAG_COLORS.length] };
      if (g) tag.group = g.id;
      commitData({ ...cur, tags: [...cur.tags, tag] });
      return true;
    },
    [commitData]
  );

  // ---------- Tag folders (only group tags in the Tag column; items are never tagged with a folder) ----------
  const addGroup = useCallback(
    (name: string): string | null => {
      const n = name.trim();
      if (!n) return null;
      const cur = dataRef.current;
      const groups = cur.tagGroups ?? [];
      if (groups.some((g) => g.name.toLowerCase() === n.toLowerCase())) {
        setError(`Folder "${n}" already exists.`);
        return null;
      }
      setError(null);
      const g: LibraryTagGroup = { id: crypto.randomUUID(), name: n, color: TAG_COLORS[groups.length % TAG_COLORS.length] };
      commitData({ ...cur, tagGroups: [...groups, g] });
      return g.id;
    },
    [commitData]
  );

  const renameGroup = useCallback(
    (id: string, name: string): string | null => {
      const n = name.trim();
      const cur = dataRef.current;
      const groups = cur.tagGroups ?? [];
      if (!n) return "Name can't be empty";
      if (groups.some((g) => g.id !== id && g.name.toLowerCase() === n.toLowerCase())) return 'Name already exists';
      commitData({ ...cur, tagGroups: groups.map((g) => (g.id === id ? { ...g, name: n } : g)) });
      return null;
    },
    [commitData]
  );

  /** withTags: also delete the tags inside (items lose them); otherwise the tags move to the top level. */
  const deleteGroup = useCallback(
    (id: string, withTags: boolean) => {
      const cur = dataRef.current;
      const inside = new Set(cur.tags.filter((t) => t.group === id).map((t) => t.id));
      let items = cur.items;
      if (withTags) {
        items = {};
        for (const [itemId, tagIds] of Object.entries(cur.items)) {
          const rest = tagIds.filter((t) => !inside.has(t));
          if (rest.length > 0) items[itemId] = rest;
        }
      }
      const tags = withTags
        ? cur.tags.filter((t) => !inside.has(t.id))
        : cur.tags.map((t) => {
            if (t.group !== id) return t;
            const { group: _g, ...rest } = t;
            return rest;
          });
      commitData({ ...cur, tags, items, tagGroups: (cur.tagGroups ?? []).filter((g) => g.id !== id) });
    },
    [commitData]
  );

  /** Moves a tag into a folder (null = top level); the tag keeps its items. */
  const moveTag = useCallback(
    (tagId: string, group: string | null) => {
      const cur = dataRef.current;
      commitData({
        ...cur,
        tags: cur.tags.map((t) => {
          if (t.id !== tagId) return t;
          const { group: _g, ...rest } = t;
          return group ? { ...rest, group } : rest;
        }),
      });
    },
    [commitData]
  );

  const setGroupColor = useCallback(
    (id: string, color: string) => {
      const cur = dataRef.current;
      commitData({ ...cur, tagGroups: (cur.tagGroups ?? []).map((g) => (g.id === id ? { ...g, color } : g)) });
    },
    [commitData]
  );

  const renameTag = useCallback(
    (id: string, name: string): string | null => {
      const n = name.trim();
      const cur = dataRef.current;
      if (!n) return "Name can't be empty";
      if (cur.tags.some((t) => t.id !== id && t.name.toLowerCase() === n.toLowerCase())) return 'Name already exists';
      commitData({ ...cur, tags: cur.tags.map((t) => (t.id === id ? { ...t, name: n } : t)) });
      return null;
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

  const setTagColorReal = useCallback(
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
  const applyAbsRoot = (p: string) => {
    setAbsRoot(kind, p);
    setAbsRootState(p);
    if (p) rememberAbs(p);
  };
  const linkExplorerPath = async () => {
    const p = await native?.pickFolderPath();
    if (p) {
      applyAbsRoot(p);
      showToast('Explorer path linked.');
    }
  };

  // The opened folder's handle has no absolute path: find it on disk from its name and a few entries,
  // so Explorer and Spine actions work without asking (and a path left from an earlier folder is replaced).
  // With several packs, each pack (top-level folder) is found on its own.
  const absPacksRef = useRef<Record<string, string>>({});
  const [absPacks, setAbsPacks] = useState<Record<string, string>>({});
  const resolveRef = useRef<Promise<string> | null>(null);
  const resolveAbsRoot = useCallback(
    (handle: FileSystemDirectoryHandle): Promise<string> => {
      const n = getNative();
      if (!n?.locateFolder) return Promise.resolve(getAbsRoot(kind));
      const sampleOf = async (h: FileSystemDirectoryHandle) => {
        const sample: string[] = [];
        try {
          for await (const name of (h as unknown as { keys(): AsyncIterable<string> }).keys()) {
            sample.push(name);
            if (sample.length >= 12) break;
          }
        } catch {
          /* no access yet */
        }
        return sample;
      };
      const job = (async () => {
        if (isMultiRoot(handle)) {
          const map: Record<string, string> = {};
          const homeAbs = homeRef.current ? ((await n.libraryHome?.().catch(() => '')) ?? '') : '';
          for (const m of handle.members) {
            if (homeAbs && homeKidsRef.current.has(m.handle)) {
              map[m.name] = joinAbs(homeAbs, [m.handle.name]);
              continue;
            }
            const hints = [absPacksRef.current[m.name] ?? '', ...Object.values(map), ...absHistory()].filter(Boolean);
            const found = await n.locateFolder!(m.handle.name, await sampleOf(m.handle), hints).catch(() => null);
            if (found) {
              map[m.name] = found;
              rememberAbs(found);
            }
          }
          absPacksRef.current = map;
          setAbsPacks(map);
          return Object.keys(map).length ? 'packs' : '';
        }
        const hints = [getAbsRoot(kind), ...absHistory()].filter(Boolean);
        const found = await n.locateFolder!(handle.name, await sampleOf(handle), hints).catch(() => null);
        if (found) {
          setAbsRoot(kind, found);
          setAbsRootState(found);
          rememberAbs(found);
          return found;
        }
        // The stored path belongs to another folder: forget it rather than act on the wrong files.
        const cur = getAbsRoot(kind);
        if (cur && cur.replace(/[\\/]+$/, '').split(/[\\/]/).pop()?.toLowerCase() !== handle.name.toLowerCase()) {
          setAbsRoot(kind, '');
          setAbsRootState('');
          return '';
        }
        return cur;
      })();
      resolveRef.current = job;
      return job;
    },
    [kind]
  );
  useEffect(() => {
    if (root && access === 'ready') void resolveAbsRoot(root);
  }, [root, access, resolveAbsRoot]);

  /** Absolute path of a folder or file below the root (null while unknown). */
  const absOf = (rel: string[]): string | null => {
    if (isMultiRoot(root)) {
      const base = absPacksRef.current[rel[0] ?? ''];
      return base ? joinAbs(base, rel.slice(1)) : null;
    }
    const base = getAbsRoot(kind);
    return base ? joinAbs(base, rel) : null;
  };
  /** The absolute path, waiting for (or starting) the lookup. Never opens a folder picker. */
  const needAbs = async (rel: string[]): Promise<string | null> => {
    let p = absOf(rel);
    if (!p && root) {
      await (resolveRef.current ?? resolveAbsRoot(root));
      p = absOf(rel);
    }
    if (!p) showToast(isMultiRoot(root) ? 'Could not find this pack on disk.' : 'Could not find this folder on disk. Use "Link Explorer path" in the header to set it.');
    return p;
  };

  const revealInExplorer = async (rel: string[], file?: string) => {
    if (!native) return showToast('Open in Explorer is only available in the desktop app.');
    const p = await needAbs(file ? [...rel, file] : rel);
    if (!p) return;
    const ok = file ? await native.showItemInFolder(p) : await native.openPath(p);
    if (!ok) showToast('Path not found. Re-link the Explorer path if the folder moved.');
  };

  /** Open in Explorer for a thumbnail: a new Explorer window with the thumbnail's folder selected. */
  const revealItemFolder = async (rel: string[]) => {
    if (!native) return showToast('Open in Explorer is only available in the desktop app.');
    // The root itself has no parent folder to select it in: open it instead.
    if (rel.length === 0) return void revealInExplorer(rel);
    const p = await needAbs(rel);
    if (!p) return;
    const ok = native.revealInNewWindow ? await native.revealInNewWindow(p) : await native.showItemInFolder(p);
    if (!ok) showToast('Path not found. Re-link the Explorer path if the folder moved.');
  };

  const importToSpine = async (item: LibraryItem) => {
    if (!native) return showToast('Import to Spine is only available in the desktop app.');
    const p = await needAbs([...item.asset.relPath, item.asset.skeletonFile]);
    if (!p) return;
    if (!native.spineImport) {
      // older desktop build: reveal the file to drag into Spine
      await native.showItemInFolder(p);
      return showToast('File revealed. Drag it into Spine (File → Import Data).');
    }
    const name = item.asset.skeletonFile.replace(/\.[^.]+$/, '');
    setSpineImport({ source: p, fxName: labelsRef.current[item.id] ?? (name || item.label) });
  };
  const [spineImport, setSpineImport] = useState<{ source: string; fxName: string } | null>(null);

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

  const [deleteRemoveTags, setDeleteRemoveTags] = useState(true);
  const itemsUnder = (path: string) =>
    everyRef.current.filter((it) => {
      const p = (isSeqItem(it) ? it.relPath : it.asset.relPath).join('/');
      return p === path || p.startsWith(`${path}/`);
    });
  const doDeleteFolder = async (path: string) => {
    if (!root) return;
    setDeletingFolder(null);
    if (isMultiRoot(root) && !path.includes('/')) {
      setPacksOpen(true);
      return showToast(`"${path}" is an imported pack: remove it from the library in Packs.`);
    }
    const doomed = itemsUnder(path).map((it) => it.id);
    try {
      const rel = path.split('/').filter(Boolean);
      const abs = absOf(rel);
      let trashed = false;
      if (native && abs) trashed = await native.trashItem(abs);
      if (!trashed) await deleteFolderPermanently(root, path);
      if (folder === path || folder.startsWith(`${path}/`)) setFolder('');
      if (deleteRemoveTags && doomed.length > 0) {
        const cur = dataRef.current;
        const items = { ...cur.items };
        const labels = { ...(cur.labels ?? {}) };
        for (const id of doomed) {
          delete items[id];
          delete labels[id];
        }
        commitData({ ...cur, items, labels });
      }
      showToast(trashed ? 'Moved to Recycle Bin.' : 'Folder deleted permanently.');
      await scan(root);
    } catch (err) {
      setError(`Delete failed: ${errorText(err)}`);
    }
  };

  const doNewSubfolder = (parent: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.delete(parent);
      return next;
    });
    setRenamingFolder(null);
    setNewFolder({ parent, draft: 'New folder' });
  };
  const commitNewFolder = async () => {
    if (!root || !newFolder) return;
    const { parent, draft } = newFolder;
    setNewFolder(null);
    const name = draft.trim();
    if (!name) return;
    try {
      await createSubfolder(root, parent, name);
      await scan(root);
    } catch (err) {
      setError(`Could not create folder: ${errorText(err)}`);
    }
  };

  const openVfxEdit = async (item: LibraryItem) => {
    if (!root) return;
    setMenu(null);
    let images: VfxSequence[] = [];
    try {
      images = await loadFolderSequences(root, [...item.asset.relPath, 'images']);
    } catch {
      images = [];
    }
    if (images.length === 0) {
      try {
        images = await loadFolderSequences(root, item.asset.relPath);
      } catch {
        images = [];
      }
    }
    setSelectedId(item.id);
    setVfxEdit({ item, images });
  };

  const openSplit = async (item: AnyItem, silent = false) => {
    if (!root) return;
    setMenu(null);
    // A spine asset splits its folder (or its images/ subfolder); a PNG sequence splits the folder it lives in.
    const rel = isSeqItem(item) ? item.relPath : item.asset.relPath;
    try {
      let seqs: VfxSequence[] = [];
      try {
        seqs = await loadFolderSequences(root, [...rel, 'images']);
      } catch {
        seqs = [];
      }
      if (seqs.length === 0) seqs = await loadFolderSequences(root, rel);
      setSplit({ item, seqs });
      setSelectedId(item.id);
      if (!silent) setDrawerOpen(true);
      // Keep a PNG sequence that is already open in the preview; a spine asset starts with no image picked.
      if (!isSeqItem(item)) {
        setActiveSeq(null);
        setEditOpen(false);
      }
      if (!silent && seqs.length === 0) showToast('No images found in this asset folder.');
    } catch (err) {
      setError(`Split failed: ${errorText(err)}`);
    }
  };

  // ---------- Derived data ----------
  const rootName = isMultiRoot(root) ? `${packs.length} packs` : root?.name ?? '';
  // Picking "Untagged" on the left shows the untagged sequences too (they are hidden otherwise).
  const wantUntagged = tagFilter.has('__untagged');
  const shownSeqItems = useMemo(
    () => (showAllSeq || wantUntagged ? seqItems : seqItems.filter((q) => (data.items[q.id]?.length ?? 0) > 0)),
    [showAllSeq, wantUntagged, seqItems, data.items]
  );
  const hiddenSeqCount = seqItems.length - shownSeqItems.length;
  const tree = useMemo(
    () =>
      buildTree(
        [
          ...assets.map((a) => ({ relPath: a.relPath, n: a.thumbs.length })),
          ...shownSeqItems.map((q) => ({ relPath: q.relPath, n: 1 })),
        ],
        rootName
      ),
    [assets, shownSeqItems, rootName]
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

  useEffect(() => {
    if (!pendingSelect) return;
    const hit = allItems.find((it) => [...it.asset.relPath, it.asset.skeletonFile].join('/') === pendingSelect);
    if (!hit) return;
    setPendingSelect(null);
    setSelectedId(hit.id);
    requestAnimationFrame(() =>
      document.querySelector(`[data-card-id="${CSS.escape(hit.id)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    );
  }, [pendingSelect, allItems]);

  const everyItem = useMemo<AnyItem[]>(() => [...allItems, ...seqItems], [allItems, seqItems]);

  /** One row per imported pack for the Packs panel. */
  const packRows = useMemo<PackRow[]>(() => {
    const multi = isMultiRoot(root);
    const members = multi ? root.members : packs.map((handle) => ({ name: '', handle }));
    const count = new Map<string, { items: number; tagged: number }>();
    for (const it of everyItem) {
      const key = multi ? (isSeqItem(it) ? it.relPath : it.asset.relPath)[0] ?? '' : '';
      const c = count.get(key) ?? { items: 0, tagged: 0 };
      c.items++;
      if (data.items[it.id]?.length) c.tagged++;
      count.set(key, c);
    }
    return members.map((m) => ({
      handle: m.handle,
      name: m.name,
      path: multi ? absPacks[m.name] ?? null : absRoot || null,
      items: count.get(m.name)?.items ?? 0,
      tagged: count.get(m.name)?.tagged ?? 0,
      missing: missingPacks.has(m.handle),
      inLibrary: homeKidsRef.current.has(m.handle),
    }));
  }, [root, packs, everyItem, data.items, absPacks, absRoot, missingPacks]);
  /** What the grid shows: spine thumbnails + sequences/images (all with Show all, else only tagged ones). */
  const shownItems = useMemo<AnyItem[]>(() => [...allItems, ...shownSeqItems], [allItems, shownSeqItems]);

  // Explorer sync: rescan when the window gets focus again (files may have changed in Explorer meanwhile)
  // and count the items that were not there before.
  const syncSnapshot = useRef<Set<string> | null>(null);
  const everyIdsRef = useRef<string[]>([]);
  everyIdsRef.current = everyItem.map((it) => it.id);
  // The library scans once when a folder is opened and again only when the user presses Rescan
  // (no automatic rescan on window focus or on a timer).
  useEffect(() => {
    const snap = syncSnapshot.current;
    if (snap) setSyncNew(everyItem.filter((it) => !snap.has(it.id)).length);
  }, [everyItem]);

  // Stale thumbnails: the skeleton file is newer than when the thumbnail was rendered.
  const [staleIds, setStaleIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next = new Set<string>();
      for (const asset of assets) {
        const modified = await getSourceModified(asset.dir, asset.skeletonFile);
        if (cancelled) return;
        if (!modified) continue;
        for (const entry of asset.thumbs) {
          if (entry.sourceModified && modified > entry.sourceModified) next.add(makeItemId(asset.assetId, entry.skin, entry.animation));
        }
      }
      if (!cancelled) setStaleIds(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [assets]);

  const [rerendering, setRerendering] = useState<string | null>(null);
  /** Progress (0..1) of the thumbnail being re-rendered, shown as a bar on its card (spec 5.4). */
  const [renderPct, setRenderPct] = useState(0);
  const lastPct = useRef(0);
  const onRenderProgress = (f: number) => {
    // a few updates per render are enough for the bar
    if (f < 1 && f - lastPct.current < 0.05) return;
    lastPct.current = f;
    setRenderPct(f);
  };
  const rerenderThumbnail = async (item: LibraryItem) => {
    if (!root || rerendering) return;
    setMenu(null);
    try {
      if (!(await ensurePermission(root, 'readwrite'))) return showToast('Write permission was not granted, the thumbnail cannot be saved.');
      setRerendering(item.id);
      showToast(`Re-rendering ${item.label} · ${item.entry.animation}…`);
      const bundle = await loadBundleForAsset(item.asset);
      if (!bundle) throw new Error('Original spine file not found in the folder.');
      lastPct.current = 0;
      setRenderPct(0);
      const result = await renderThumbnailWebM(bundle, { animation: item.entry.animation, skin: item.entry.skin, onProgress: onRenderProgress });
      await saveThumbnail(item.asset.dir, {
        skeletonFile: item.asset.skeletonFile,
        animation: item.entry.animation,
        skin: item.entry.skin,
        blob: result.blob,
        width: result.width,
        height: result.height,
        fps: result.fps,
        durationSec: result.durationSec,
      });
      showToast(`Thumbnail re-rendered: ${item.label} · ${item.entry.animation}`);
      await scan(root);
    } catch (err) {
      setError(`Re-render failed: ${errorText(err)}`);
    } finally {
      setRerendering(null);
    }
  };

  const visibleItems = useMemo(() => {
    const q = dSearch.trim().toLowerCase();
    const tagName = new Map(data.tags.map((t) => [t.id, `${t.name} ${t.group ? (data.tagGroups ?? []).find((g) => g.id === t.group)?.name ?? '' : ''}`.toLowerCase()]));
    const list = (seqOnly ? seqItems : shownItems).filter((it) => {
      if (folder && !seqOnly) {
        const p = (isSeqItem(it) ? it.relPath : it.asset.relPath).join('/');
        if (p !== folder && !p.startsWith(`${folder}/`)) return false;
      }
      if (tagView === 'selected' && tagFilter.size > 0) {
        const ids = data.items[it.id] ?? [];
        // "Untagged" in the filter keeps the items that have no tag
        if (!ids.some((t) => tagFilter.has(t)) && !(ids.length === 0 && tagFilter.has('__untagged'))) return false;
      }
      if (!q) return true;
      const lb = (data.labels?.[it.id] ?? it.label).toLowerCase();
      if ((data.items[it.id] ?? []).some((t) => tagName.get(t)?.includes(q))) return true;
      if (isSeqItem(it)) return lb.includes(q);
      return (
        lb.includes(q) ||
        it.entry.animation.toLowerCase().includes(q) ||
        it.entry.skin.toLowerCase().includes(q)
      );
    });
    const nameOf = (it: AnyItem) => (data.labels?.[it.id] ?? it.label).toLowerCase();
    const dateOf = (it: AnyItem) => (isSeqItem(it) ? 0 : it.entry.renderedAt || 0);
    return sortMode === 'name'
      ? [...list].sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
      : [...list].sort((a, b) => dateOf(b) - dateOf(a));
  }, [shownItems, seqItems, seqOnly, sortMode, folder, dSearch, tagView, tagFilter, data.items, data.labels, data.tags, data.tagGroups]);

  /** Tags in display order: folder by folder (folder order), then the tags outside any folder. */
  const tagGroups = useMemo(() => data.tagGroups ?? [], [data.tagGroups]);
  const groupById = useMemo(() => new Map(tagGroups.map((g) => [g.id, g])), [tagGroups]);
  const orderedTags = useMemo(() => {
    const out: LibraryTag[] = [];
    for (const g of tagGroups) out.push(...data.tags.filter((t) => t.group === g.id));
    out.push(...data.tags.filter((t) => !t.group || !groupById.has(t.group)));
    return out;
  }, [data.tags, tagGroups, groupById]);

  const rows = useMemo(() => {
    const onlySel = tagView === 'selected' && tagFilter.size > 0;
    const tagged = orderedTags
      .filter((tag) => !onlySel || tagFilter.has(tag.id))
      .map((tag) => ({
        tag,
        items: visibleItems.filter((it) => data.items[it.id]?.includes(tag.id)),
      }));
    const untagged = onlySel ? [] : visibleItems.filter((it) => !data.items[it.id]?.length);
    return { tagged, untagged };
  }, [data, orderedTags, visibleItems, tagView, tagFilter]);

  const selectedItem = useMemo(
    () => everyItem.find((it) => it.id === selectedId) ?? null,
    [everyItem, selectedId]
  );

  useEffect(() => {
    try {
      localStorage.setItem('spinestage_lib_leftW', String(leftW));
      localStorage.setItem('spinestage_lib_rightW', String(rightW));
      localStorage.setItem('spinestage_lib_seqW', String(seqW));
    } catch {
      /* ignore */
    }
  }, [leftW, rightW, seqW]);

  // ---------- Context menu ----------
  useEffect(() => {
    if (!menu && !folderMenu && !tagMenu && !groupMenu) return;
    const close = () => {
      setMenu(null);
      setFolderMenu(null);
      setTagMenu(null);
      setGroupMenu(null);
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
  }, [menu, folderMenu, tagMenu, groupMenu]);

  const toggleRow = (id: string) =>
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const everyRef = useRef<AnyItem[]>([]);
  everyRef.current = everyItem;
  const labelsRef = useRef<Record<string, string>>({});
  labelsRef.current = data.labels ?? {};
  const selectById = useCallback((id: string) => {
    const item = everyRef.current.find((it) => it.id === id);
    if (!item) return;
    setSelectedId(id);
    setRenamingItem(null);
    if (!isSeqItem(item)) {
      const nk = [...item.asset.relPath, item.asset.skeletonFile].join('/');
      setNewSkeletons((cur) => {
        if (!cur.has(nk)) return cur;
        const next = new Set(cur);
        next.delete(nk);
        return next;
      });
    }
    if (isSeqItem(item)) setActiveSeq(item.seq);
    else {
      setActiveSeq(null);
      setEditOpen(false);
    }
  }, []);
  const tagIdFromEvent = (e: React.SyntheticEvent) =>
    (e.currentTarget as HTMLElement).closest('[data-tag-id]')?.getAttribute('data-tag-id') ?? undefined;
  // ---------- Multi-select (tick boxes) ----------
  const orderedIdsRef = useRef<string[]>([]);
  const toggleChecked = useCallback((id: string, e?: React.MouseEvent) => {
    const anchor = checkAnchor.current;
    setChecked((cur) => {
      const next = new Set(cur);
      if (e?.shiftKey && anchor) {
        // Shift: tick the whole range between the last ticked card and this one (in the order shown).
        const ids = orderedIdsRef.current;
        const a = ids.indexOf(anchor);
        const b = ids.indexOf(id);
        if (a >= 0 && b >= 0) {
          for (let i = Math.min(a, b); i <= Math.max(a, b); i++) next.add(ids[i]);
          return next;
        }
      }
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    checkAnchor.current = id;
  }, []);
  /** Card click: Ctrl/Shift tick cards, a plain click opens the card in the preview. */
  const onCardClick = useCallback(
    (id: string, e?: React.MouseEvent) => {
      if (e && (e.ctrlKey || e.metaKey || e.shiftKey)) {
        e.preventDefault();
        toggleChecked(id, e);
        return;
      }
      selectById(id);
    },
    [toggleChecked, selectById]
  );
  const clearChecked = useCallback(() => {
    setChecked(new Set());
    setBulkTagOpen(false);
    checkAnchor.current = null;
  }, []);
  // Ticks of cards that no longer exist (moved, deleted, hidden) are dropped.
  useEffect(() => {
    setChecked((cur) => {
      if (cur.size === 0) return cur;
      const alive = new Set(everyItem.map((it) => it.id));
      const next = new Set([...cur].filter((id) => alive.has(id)));
      return next.size === cur.size ? cur : next;
    });
  }, [everyItem]);
  // Ctrl+A ticks every card shown, Esc clears the ticks.
  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest('input,textarea,select,[contenteditable="true"]')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setChecked(new Set(orderedIdsRef.current));
      } else if (e.key === 'Escape' && !menu && !tagMenu && !groupMenu && !moveAsk && !deletingTag && !deletingGroup) {
        clearChecked();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isActive, menu, tagMenu, groupMenu, moveAsk, deletingTag, deletingGroup, clearChecked]);

  const bulkSetTag = (tagId: string) => {
    const ids = [...checked];
    const all = ids.every((id) => dataRef.current.items[id]?.includes(tagId));
    for (const id of ids) setItemTag(id, tagId, !all);
    showToast(all ? `Tag removed from ${ids.length} items.` : `Tag added to ${ids.length} items.`);
  };

  /** Removes one tag from every checked item that has it (items without the tag are left alone). */
  const bulkRemoveTag = (tagId: string) => {
    const ids = [...checked].filter((id) => dataRef.current.items[id]?.includes(tagId));
    for (const id of ids) setItemTag(id, tagId, false);
    const name = dataRef.current.tags.find((t) => t.id === tagId)?.name ?? 'tag';
    showToast(`Removed ${ids.length} item${ids.length === 1 ? '' : 's'} from ${name}.`);
    setRemoveTagOpen(false);
    // the removed items usually leave the view: start a fresh selection
    clearChecked();
  };

  /** Removes every checked item from the given tags (the tags picked on the left), then clears the selection. */
  const removeCheckedFrom = (tagIds: string[]) => {
    let n = 0;
    for (const id of checked) {
      const cur = dataRef.current.items[id] ?? [];
      let hit = false;
      for (const t of tagIds) if (cur.includes(t)) { setItemTag(id, t, false); hit = true; }
      if (hit) n++;
    }
    const names = tagIds.map((t) => dataRef.current.tags.find((x) => x.id === t)?.name ?? 'tag').join(', ');
    showToast(`Removed ${n} item${n === 1 ? '' : 's'} from ${names}.`);
    setRemoveTagOpen(false);
    clearChecked();
  };

  /**
   * A VFX saved as new from VFX edit has no thumbnails yet, so no card. Render the same
   * skin/animations the source has, next to it, and mark it NEW for this session.
   */
  const renderNewSkeleton = async (src: LibraryAsset, file: string) => {
    const key = [...src.relPath, file].join('/');
    setNewSkeletons((cur) => new Set(cur).add(key));
    const fake: LibraryAsset = { ...src, skeletonFile: file, thumbs: [] };
    try {
      const bundle = await loadBundleForAsset(fake);
      if (!bundle || bundle.skeletonFileName !== file) throw new Error('The new spine file was not found.');
      const jobs = src.thumbs.length ? src.thumbs.map((t) => ({ animation: t.animation, skin: t.skin })) : [];
      for (let i = 0; i < jobs.length; i++) {
        setMoving(`Rendering thumbnails of ${file} ${i + 1}/${jobs.length}: ${jobs[i].animation}`);
        const r = await renderThumbnailWebM(bundle, jobs[i]);
        await saveThumbnail(src.dir, {
          skeletonFile: file,
          animation: jobs[i].animation,
          skin: jobs[i].skin,
          blob: r.blob,
          width: r.width,
          height: r.height,
          fps: r.fps,
          durationSec: r.durationSec,
        });
      }
    } catch (err) {
      setError(`Thumbnails of ${file} could not be rendered: ${errorText(err)}`);
    } finally {
      setMoving(null);
    }
  };

  /** Re-renders the thumbnails of several spine items one after the other (one rescan at the end). */
  const rerenderMany = async (items: LibraryItem[]) => {
    if (!root || rerendering || items.length === 0) return;
    if (!(await ensurePermission(root, 'readwrite'))) return showToast('Write permission was not granted, the thumbnails cannot be saved.');
    const bundles = new Map<string, Awaited<ReturnType<typeof loadBundleForAsset>>>();
    const fails: string[] = [];
    let ok = 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      setRerendering(item.id);
      setMoving(`Re-rendering ${i + 1}/${items.length}: ${item.label} · ${item.entry.animation}`);
      try {
        if (!bundles.has(item.asset.assetId)) bundles.set(item.asset.assetId, await loadBundleForAsset(item.asset));
        const bundle = bundles.get(item.asset.assetId);
        if (!bundle) throw new Error('Original spine file not found in the folder.');
        lastPct.current = 0;
        setRenderPct(0);
        const result = await renderThumbnailWebM(bundle, { animation: item.entry.animation, skin: item.entry.skin, onProgress: onRenderProgress });
        await saveThumbnail(item.asset.dir, {
          skeletonFile: item.asset.skeletonFile,
          animation: item.entry.animation,
          skin: item.entry.skin,
          blob: result.blob,
          width: result.width,
          height: result.height,
          fps: result.fps,
          durationSec: result.durationSec,
        });
        ok++;
      } catch (err) {
        fails.push(`${item.label} · ${item.entry.animation}: ${errorText(err)}`);
      }
    }
    setRerendering(null);
    setMoving(null);
    showToast(`Re-rendered ${ok}/${items.length} thumbnails.`);
    if (fails.length) setError(`Re-render failed for ${fails.length}: ${fails.slice(0, 3).join(' · ')}`);
    await scan(root);
  };

  // ---------- Move to Library ----------
  /** Sorted items go to <root>/Library/<first tag>/ (Untagged when there is none). */
  const LIBRARY_DIR = 'Library';
  const tagFolderOf = (id: string): string => {
    const cur = dataRef.current;
    const t = (cur.items[id] ?? []).map((tid) => cur.tags.find((x) => x.id === tid)).find(Boolean);
    return t ? safeFolderName(t.name) : 'Untagged';
  };
  type MovePlan = {
    folders: Array<{ rel: string[]; dst: string[]; label: string; extra: number }>;
    seqs: Array<{ item: SeqItem; dst: string[] }>;
    skipped: string[];
  };
  const planMove = (ids: string[]): MovePlan => {
    const plan: MovePlan = { folders: [], seqs: [], skipped: [] };
    const idSet = new Set(ids);
    const seen = new Set<string>();
    for (const id of ids) {
      const it = everyRef.current.find((x) => x.id === id);
      if (!it) continue;
      // With several packs the Library folder is made inside the item's own pack.
      const itemRel = isSeqItem(it) ? it.relPath : it.asset.relPath;
      const base = isMultiRoot(root) ? itemRel.slice(0, 1) : [];
      const tagDir = [...base, LIBRARY_DIR, tagFolderOf(id)];
      const tagKey = tagDir.join('/');
      const libKey = [...base, LIBRARY_DIR].join('/');
      const label = labelsRef.current[id] ?? it.label;
      if (isSeqItem(it)) {
        // A sequence gets its own folder (Library/<tag>/<name>/); a single image goes straight into the tag folder.
        const multi = it.seq.frames.length > 1;
        const cur = it.relPath.join('/');
        const inPlace = multi ? it.relPath.length === tagDir.length + 1 && cur.startsWith(`${tagKey}/`) : cur === tagKey;
        if (inPlace) {
          plan.skipped.push(`${label} (already in ${tagKey})`);
          continue;
        }
        plan.seqs.push({ item: it, dst: multi ? [...tagDir, safeFolderName(it.seq.name, 'Sequence')] : tagDir });
      } else {
        // A spine thumbnail moves its whole skeleton folder (with every animation and its _thumbs).
        const rel = it.asset.relPath;
        const key = rel.join('/');
        if (seen.has(key)) continue;
        seen.add(key);
        if (rel.length === base.length) {
          plan.skipped.push(`${label} (the library root itself cannot be moved)`);
          continue;
        }
        if (rel.slice(0, -1).join('/') === tagKey) {
          plan.skipped.push(`${label} (already in ${tagKey})`);
          continue;
        }
        if (key === libKey || tagKey.startsWith(`${key}/`)) {
          plan.skipped.push(`${label} (its folder contains the Library folder)`);
          continue;
        }
        const extra = everyRef.current.filter((x) => {
          if (isSeqItem(x) || idSet.has(x.id)) return false;
          const p = x.asset.relPath.join('/');
          return p === key || p.startsWith(`${key}/`);
        }).length;
        plan.folders.push({ rel, dst: tagDir, label, extra });
      }
    }
    // A folder inside another folder that moves goes along with it.
    const keys = plan.folders.map((f) => f.rel.join('/'));
    plan.folders = plan.folders.filter((f) => !keys.some((k) => f.rel.join('/').startsWith(`${k}/`)));
    return plan;
  };
  const doMove = async (ids: string[]) => {
    if (!root) return;
    setMoveAsk(null);
    if (!(await ensurePermission(root, 'readwrite'))) return showToast('Write permission was not granted, nothing was moved.');
    const plan = planMove(ids);
    const total = plan.seqs.length + plan.folders.length;
    if (total === 0) return showToast('Nothing to move: the selected items are already sorted.');
    const exact = new Map<string, string>();
    const prefixes: Array<[string, string]> = [];
    const fails: string[] = [];
    let n = 0;
    // Sequences first: one inside a skeleton folder that also moves leaves it before the folder goes.
    for (const { item, dst } of plan.seqs) {
      setMoving(`Moving ${++n}/${total}: ${item.label}`);
      try {
        const names = item.seq.frames.map((f) => f.name);
        const renamed = await moveFilesInto(root, item.relPath, names, dst);
        // The new tag id comes from the same grouping the scan uses, on the destination folder.
        const files = (await listFileNames(root, dst)).filter((f) => isSupportedImage(f));
        const seqs = splitFolderFilesIntoSequences(dst.join('/'), dst[dst.length - 1], files.map((name) => ({ name })));
        const first = renamed.get(names[0]);
        const hit = seqs.find((q) => q.frames.some((f) => f.name === first));
        if (hit) exact.set(item.id, `seq::${hit.id}`);
      } catch (err) {
        fails.push(`${item.label}: ${errorText(err)}`);
      }
    }
    for (const f of plan.folders) {
      setMoving(`Moving ${++n}/${total}: ${f.label}`);
      try {
        const to = await moveFolderInto(root, f.rel, f.dst);
        prefixes.push([f.rel.join('/'), to.join('/')]);
      } catch (err) {
        fails.push(`${f.label}: ${errorText(err)}`);
      }
    }
    // Tags and names follow the moved items. Spine ids are stored in _thumbs/meta.json and move with the folder;
    // sequence ids contain their folder path.
    const mapId = (id: string): string => {
      const direct = exact.get(id);
      if (direct) return direct;
      if (!id.startsWith('seq::')) return id;
      const parts = id.split('::');
      const folderPath = parts[1] ?? '';
      for (const [from, to] of prefixes) {
        if (folderPath === from || folderPath.startsWith(`${from}/`)) {
          parts[1] = to + folderPath.slice(from.length);
          return parts.join('::');
        }
      }
      return id;
    };
    const cur = dataRef.current;
    const items: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(cur.items)) items[mapId(k)] = v;
    const labels: Record<string, string> = {};
    for (const [k, v] of Object.entries(cur.labels ?? {})) labels[mapId(k)] = v;
    const next: LibraryData = { ...cur, items, labels };
    window.clearTimeout(saveTimer.current);
    setData(next);
    dataRef.current = next;
    try {
      await persist(root, next);
    } catch (err) {
      fails.push(`library.json: ${errorText(err)}`);
    }
    setMoving(null);
    clearChecked();
    setSelectedId(null);
    setActiveSeq(null);
    setEditOpen(false);
    setSplit(null);
    showToast(`Moved ${total - fails.length}/${total} to ${LIBRARY_DIR}.`);
    if (fails.length) setError(`Move failed for ${fails.length}: ${fails.slice(0, 3).join(' · ')}`);
    await scan(root);
  };

  const openMenuFor = useCallback((e: React.MouseEvent, id: string) => {
    e.preventDefault();
    const tagId = tagIdFromEvent(e);
    setFolderMenu(null);
    setMenuSub(false);
    setMenu({ x: e.clientX, y: e.clientY, itemId: id, tagId });
  }, []);
  const checkedRef = useRef(checked);
  checkedRef.current = checked;
  const dragItem = useCallback((e: React.DragEvent, id: string) => {
    e.dataTransfer.setData(DRAG_MIME, id);
    e.dataTransfer.effectAllowed = 'copy';
    const n = checkedRef.current.has(id) ? checkedRef.current.size : 1;
    if (n > 1) {
      const ghost = document.createElement('div');
      ghost.textContent = `${n} items`;
      ghost.style.cssText = 'position:fixed;top:-100px;left:0;padding:6px 12px;border-radius:8px;background:var(--c-f97316);color:var(--c-0b0d11);font:700 13px Plus Jakarta Sans,sans-serif';
      document.body.appendChild(ghost);
      e.dataTransfer.setDragImage(ghost, 10, 10);
      window.setTimeout(() => ghost.remove(), 0);
    }
  }, []);
  /** Dropping a thumbnail on a tag adds the tag; a ticked card brings every ticked card along. */
  const dropOnTag = useCallback(
    (tagId: string, draggedId: string) => {
      const ids = checkedRef.current.has(draggedId) ? [...checkedRef.current] : [draggedId];
      for (const id of ids) setItemTag(id, tagId, true);
      const name = dataRef.current.tags.find((t) => t.id === tagId)?.name ?? '';
      showToast(ids.length > 1 ? `Tag “${name}” added to ${ids.length} items.` : `Tag “${name}” added.`);
    },
    // showToast only sets state
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setItemTag]
  );
  const startRenameItem = useCallback((id: string) => setRenamingItem(id), []);
  const cancelRenameItem = useCallback(() => setRenamingItem(null), []);
  /** Label-only rename: the files on disk are never touched. */
  const commitRenameItem = useCallback(
    (id: string, name: string): string | null => {
      const n = name.trim();
      if (!n) return "Name can't be empty";
      const cur = dataRef.current;
      const labels = cur.labels ?? {};
      const dup = everyRef.current.some((it) => it.id !== id && (labels[it.id] ?? it.label).toLowerCase() === n.toLowerCase() && sameFolder(it, id));
      if (dup) {
        const me = everyRef.current.find((it) => it.id === id);
        const rel = me ? (isSeqItem(me) ? me.relPath : me.asset.relPath) : [];
        return `This name is already used in ${rel[0] || rootName || 'this folder'}.`;
      }
      const base = everyRef.current.find((it) => it.id === id)?.label;
      const next = { ...labels };
      if (n === base) delete next[id];
      else next[id] = n;
      commitData({ ...cur, labels: next });
      setRenamingItem(null);
      return null;
    },
    [commitData, rootName]
  );
  const sameFolder = (it: AnyItem, id: string) => {
    const other = everyRef.current.find((x) => x.id === id);
    if (!other) return true;
    const pa = (isSeqItem(it) ? it.relPath : it.asset.relPath).join('/');
    const pb = (isSeqItem(other) ? other.relPath : other.asset.relPath).join('/');
    return pa === pb;
  };

  const tagOf = (id: string) => data.tags.find((t) => t.id === id);
  const UNTAGGED = '__untagged';
  const tagCount = (id: string) =>
    id === UNTAGGED
      ? shownItems.filter((it) => !data.items[it.id]?.length).length
      : shownItems.filter((it) => data.items[it.id]?.includes(id)).length;

  const importRef = useRef<(it: LibraryItem) => Promise<void>>(async () => undefined);
  importRef.current = (item: LibraryItem) => importToSpine(item);
  const onCardImport = useCallback((id: string) => {
    const it = everyRef.current.find((x) => x.id === id);
    if (it && !isSeqItem(it)) void importRef.current(it);
  }, []);
  const renderCard = (item: AnyItem, tagId?: string) => {
    const label = labelsRef.current[item.id] ?? item.label;
    return isSeqItem(item) ? (
      <SeqCard
        key={`${tagId ?? ''}${item.id}`}
        id={item.id}
        seq={item.seq}
        label={label}
        selected={item.id === selectedId}
        tabActive={isActive}
        width={cardW}
        editing={renamingItem === item.id}
        checked={checked.has(item.id)}
        onCheck={toggleChecked}
        onSelect={onCardClick}
        onContextMenu={openMenuFor}
        onDragStart={dragItem}
        onStartRename={startRenameItem}
        onCommitRename={commitRenameItem}
        onCancelRename={cancelRenameItem}
        previewMode={thumbMode}
      />
    ) : (
      <ThumbCard
        key={`${tagId ?? ''}${item.id}`}
        item={item}
        stale={staleIds.has(item.id)}
        isNew={newSkeletons.has([...item.asset.relPath, item.asset.skeletonFile].join('/'))}
        renderPct={rerendering === item.id ? renderPct : undefined}
        label={label}
        selected={item.id === selectedId}
        tabActive={isActive}
        width={cardW}
        editing={renamingItem === item.id}
        checked={checked.has(item.id)}
        onCheck={toggleChecked}
        onSelect={onCardClick}
        onContextMenu={openMenuFor}
        onDragStart={dragItem}
        onStartRename={startRenameItem}
        onCommitRename={commitRenameItem}
        onCancelRename={cancelRenameItem}
        previewMode={thumbMode}
        onImport={onCardImport}
      />
    );
  };

  // F2 renames the selected thumbnail (when no text field has focus)
  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key !== 'F2' || !selectedId || el?.closest('input,textarea,select')) return;
      e.preventDefault();
      setRenamingItem(selectedId);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isActive, selectedId]);

  const sel = tagView === 'selected' && tagFilter.size > 0;
  const folderCount = useMemo(() => {
    let n = 0;
    const walk = (t: TreeNode) => {
      for (const c of t.children) {
        n++;
        walk(c);
      }
    };
    walk(tree);
    return n;
  }, [tree]);

  // Sections shown in the library (Group by tag)
  const sections = useMemo(() => {
    const out: Array<{ id: string; name: string; color: string; items: AnyItem[]; real: boolean; group?: string }> = [];
    for (const { tag, items } of rows.tagged) {
      out.push({ id: tag.id, name: tag.name, color: tag.color ?? 'var(--c-94a3b8)', items, real: true, group: tag.group ? groupById.get(tag.group)?.name : undefined });
    }
    const showUntagged = sel ? tagFilter.has(UNTAGGED) : true;
    if (showUntagged) {
      const items = visibleItems.filter((it) => !data.items[it.id]?.length);
      if (items.length > 0 || (!sel && data.tags.length === 0)) {
        out.push({ id: UNTAGGED, name: 'Untagged', color: 'var(--c-64748b)', items, real: false });
      }
    }
    return out;
  }, [rows, sel, tagFilter, visibleItems, data, groupById]);

  /** Card order on screen (for Shift-click ranges and Ctrl+A). */
  const orderedIds = useMemo(
    () => (groupMode === 'grid' || seqOnly ? visibleItems.map((it) => it.id) : [...new Set(sections.flatMap((sec) => sec.items.map((it) => it.id)))]),
    [groupMode, seqOnly, visibleItems, sections]
  );
  orderedIdsRef.current = orderedIds;

  useEffect(() => {
    onCount?.(shownItems.length);
  }, [shownItems.length, onCount]);


  // ---------- Empty / connect states (Empty board) ----------
  // Keep the library column at least MIN_MID wide: the side panes may not push it under that.
  const MIN_MID = 300;
  const [winW, setWinW] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWinW(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const rightUsed = rightCollapsed ? 0 : activeSeq ? (editOpen ? 400 + editW : seqW) : rightW;
  const leftUsed = leftCollapsed || editOpen ? 56 : leftW;
  const maxLeft = Math.max(200, Math.min(460, winW - rightUsed - MIN_MID));
  const maxRight = Math.max(320, Math.min(720, winW - leftUsed - MIN_MID));
  useEffect(() => {
    if (!(leftCollapsed || editOpen) && leftW > maxLeft) setLeftW(maxLeft);
    if (!rightCollapsed && !activeSeq && rightW > maxRight) setRightW(maxRight);
    if (!rightCollapsed && activeSeq && !editOpen && seqW > maxRight) setSeqW(maxRight);
  }, [leftCollapsed, leftW, maxLeft, rightCollapsed, activeSeq, editOpen, rightW, seqW, maxRight]);

  if (access !== 'ready' || forceSetup) {
    const reconnectName = home ? home.name : isMultiRoot(root) ? `${packs.length} packs` : absRoot || root?.name || '';
    return (
      <div
        className="lib-root fx2-empty"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) e.preventDefault();
        }}
        onDrop={(e) => void dropPacks(e)}
        style={{ minHeight: 0, overflow: 'auto' }}
      >
        <div className="fx2-empty-card">
          <div className="fx2-empty-ic" style={{ width: 120, height: 120, borderRadius: '50%', background: 'var(--d-hover)' }}>
            {/* folder with documents and a plus, as in the prototype */}
            <svg viewBox="0 0 64 64" style={{ width: 64, height: 64 }} aria-hidden="true">
              <rect x="18" y="8" width="16" height="20" rx="2" fill="#fff" stroke="#1B2230" strokeWidth="2" transform="rotate(-8 26 18)" />
              <rect x="24" y="10" width="16" height="20" rx="2" fill="#fff" stroke="#1B2230" strokeWidth="2" />
              <path d="M28 16h8M28 20h6" stroke="#1B2230" strokeWidth="2" strokeLinecap="round" />
              <path d="M8 22a3 3 0 0 1 3-3h12l3 3h27a3 3 0 0 1 3 3v24a3 3 0 0 1-3 3H11a3 3 0 0 1-3-3z" fill="#FFD866" stroke="#1B2230" strokeWidth="2" />
              <path d="M8 28h48" stroke="#1B2230" strokeWidth="2" />
              <circle cx="46" cy="43" r="7" fill="var(--d-blue)" />
              <path d="M46 39v8M42 43h8" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </div>
          {access === 'checking' ? (
            <p>Checking the saved folder…</p>
          ) : (
            <>
              <h2>Set up your {kindLabel} library</h2>
              <p>
                {access === 'needs-permission' ? <>The saved folder needs read/write permission again after restarting the app. </> : null}
                Choose the Library folder, or drag pack folders here.
                <br />
                Every folder inside becomes a pack.
              </p>
              {canPickDirectory() ? (
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <button type="button" className="fx2-btn primary" style={{ height: 36, padding: '0 16px' }} onClick={() => void chooseHome().then(() => setForceSetup(false))}>
                    Choose Library folder…
                  </button>
                  <button type="button" className="fx2-btn" style={{ height: 36, padding: '0 16px' }} onClick={() => void chooseFolder().then(() => setForceSetup(false))}>
                    Import packs…
                  </button>
                  {forceSetup && access === 'ready' && (
                    <button type="button" className="fx2-btn" style={{ height: 36, padding: '0 16px' }} onClick={() => setForceSetup(false)}>
                      Back to current library
                    </button>
                  )}
                  {access === 'needs-permission' && root && (
                    <button type="button" className="fx2-btn" style={{ height: 36, padding: '0 16px' }} onClick={() => void reconnect()}>
                      Reconnect {reconnectName}
                    </button>
                  )}
                </div>
              ) : (
                <p style={{ color: 'var(--d-red)' }}>This browser can't pick a writable folder. Use the desktop app or Chrome/Edge.</p>
              )}
              <small>
                Thumbnails go to <span className="mono">_thumbs</span> next to the source files, tags to <span className="mono">{savedWhere}</span>.
              </small>
            </>
          )}
          {error && <p style={{ margin: '14px 0 0', color: 'var(--d-red)' }}>{error}</p>}
        </div>
      </div>
    );
  }

  // ---------- Main layout (matches the Animation Library design) ----------
  const mono = "'JetBrains Mono', monospace";
  const border = '1px solid rgba(var(--ov),.08)';
  const panelStyle: React.CSSProperties = {
    boxSizing: 'border-box',
    padding: 6,
    borderRadius: 12,
    background: 'var(--c-171b24)',
    border: '1px solid rgba(var(--ov),.16)',
    boxShadow: '0 12px 32px rgba(0,0,0,.5)',
  };
  const menuRow = (hl = false, danger = false): React.CSSProperties => ({
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    height: 32,
    width: '100%',
    boxSizing: 'border-box',
    padding: '0 10px',
    borderRadius: 8,
    border: 0,
    background: hl ? 'rgba(var(--acc),.15)' : 'transparent',
    color: danger ? 'var(--c-fca5a5)' : hl ? 'var(--c-ffffff)' : 'var(--c-e2e8f0)',
    fontWeight: 600,
    fontSize: 13,
    textAlign: 'left',
  });

  const folderIcon = (color: string) => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  );
  /** Board style inline editor row (new folder and rename). */
  const editRow = (depth: number, value: string, label: string, onChange: (v: string) => void, onCommit: () => void, onCancel: () => void) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, height: 32, boxSizing: 'border-box', padding: `0 6px 0 ${8 + depth * 16}px`, borderRadius: 6, background: 'var(--c-0b0d11)', border: '1px solid var(--c-f97316)' }}>
      <span style={{ width: 14, flex: 'none' }} />
      {folderIcon('#FB923C')}
      <input
        autoFocus
        value={value}
        aria-label={label}
        onFocus={(e) => e.currentTarget.select()}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') onCommit();
          if (e.key === 'Escape') onCancel();
        }}
        onBlur={(e) => {
          if (!e.currentTarget.parentElement?.contains(e.relatedTarget as Node | null)) onCommit();
        }}
        style={{ flex: 1, minWidth: 0, height: 22, boxSizing: 'border-box', padding: '0 6px', background: 'transparent', border: 0, color: 'var(--c-f1f5f9)', fontSize: 13, fontWeight: 600, outline: 'none' }}
      />
      <button type="button" aria-label="Confirm" onMouseDown={(e) => e.preventDefault()} onClick={onCommit} style={{ display: 'flex', padding: 3, border: 0, background: 'rgba(74,222,128,.15)', borderRadius: 5, color: 'var(--c-4ade80)' }}>
        <Check className="w-[13px] h-[13px]" strokeWidth={2.5} />
      </button>
      <button type="button" aria-label="Cancel" onMouseDown={(e) => e.preventDefault()} onClick={onCancel} style={{ display: 'flex', padding: 3, border: 0, background: 'transparent', borderRadius: 5, color: 'var(--c-94a3b8)' }}>
        <X className="w-[13px] h-[13px]" />
      </button>
    </div>
  );
  const folderQuery = folderSearch.trim().toLowerCase();
  const nodeMatches = (node: TreeNode): boolean =>
    !folderQuery || node.name.toLowerCase().includes(folderQuery) || node.children.some(nodeMatches);

  const renderTree = (node: TreeNode, depth: number): React.ReactNode => {
    if (depth > 0 && !nodeMatches(node)) return null;
    const isCollapsed = collapsed.has(node.path) && !folderQuery;
    const hasChildren = node.children.length > 0 || newFolder?.parent === node.path;
    const isRenaming = renamingFolder?.path === node.path && depth > 0;
    const active = folder === node.path && !seqOnly;
    const menuOpen = folderMenu?.path === node.path;
    return (
      <div key={node.path || '__root'}>
        {isRenaming ? (
          editRow(
            depth,
            renamingFolder.draft,
            'Folder name',
            (v) => setRenamingFolder({ path: node.path, draft: v }),
            () => void doRenameFolder(),
            () => setRenamingFolder(null)
          )
        ) : (
          <div
            className="lib-folder-row"
            data-active={active}
            data-menu={menuOpen}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              height: 34,
              flex: 'none',
              boxSizing: 'border-box',
              padding: `0 8px 0 ${4 + depth * 18}px`,
              borderRadius: 5,
              cursor: 'pointer',
              fontSize: 14,
              background: active || menuOpen ? 'var(--d-hover)' : 'transparent',
              color: active || menuOpen ? 'var(--d-ink)' : 'var(--d-ink2)',
              fontWeight: active ? 500 : 400,
            }}
            onClick={() => {
              setFolder(node.path);
              setSeqOnly(false);
            }}
            onDoubleClick={() => depth > 0 && setRenamingFolder({ path: node.path, draft: node.name })}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu(null);
              setFolderMenu({ x: e.clientX, y: e.clientY, path: node.path });
            }}
          >
            <span
              role={hasChildren ? 'button' : undefined}
              aria-label={hasChildren ? (isCollapsed ? 'Expand' : 'Collapse') : undefined}
              style={{ width: 14, flex: 'none', display: 'flex', color: 'var(--d-ink3)' }}
              onClick={(e) => {
                if (!hasChildren) return;
                e.stopPropagation();
                setCollapsed((prev) => {
                  const next = new Set(prev);
                  if (next.has(node.path)) next.delete(node.path);
                  else next.add(node.path);
                  return next;
                });
              }}
            >
              {hasChildren && (isCollapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}
            </span>
            <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" style={{ flex: 'none' }}>
              <path d="M3 7.5a2 2 0 0 1 2-2h4.2l2 2.2H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="#FFC22E" />
              <path d="M3 9.5h18V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="#FFB020" />
            </svg>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={node.path || node.name}>
              {depth === 0 ? node.name || rootName || 'All' : node.name}
            </span>
            <span className="fx2-cnt">{node.count.toLocaleString('en-US')}</span>
          </div>
        )}
        {!isCollapsed && newFolder?.parent === node.path &&
          editRow(
            depth + 1,
            newFolder.draft,
            'New folder name',
            (v) => setNewFolder({ parent: node.path, draft: v }),
            () => void commitNewFolder(),
            () => setNewFolder(null)
          )}
        {node.children.length > 0 && !isCollapsed && node.children.map((c) => renderTree(c, depth + 1))}
      </div>
    );
  };

  const copyFolderPath = async (path: string) => {
    const rel = path.split('/').filter(Boolean);
    const text = absOf(rel) ?? [rootName, ...rel].join('/');
    try {
      await navigator.clipboard.writeText(text);
      showToast(`Copied: ${text}`);
    } catch {
      showToast('Could not copy to the clipboard.');
    }
  };
  const onTreeKey = (e: React.KeyboardEvent) => {
    if (!folder || renamingFolder || newFolder) return;
    if (e.key === 'F2') {
      e.preventDefault();
      setRenamingFolder({ path: folder, draft: folder.split('/').pop() ?? '' });
    } else if (e.key === 'Delete') {
      e.preventDefault();
      setDeletingFolder(folder);
    }
  };

  const menuItem = menu ? everyItem.find((it) => it.id === menu.itemId) : null;
  const statusBar =
    headerSlot &&
    createPortal(
      <>
        <button type="button" className="fx2-btn" onClick={() => setPacksOpen(true)} title="Imported packs: import more, show one, or remove">
          <Layers />
          Packs <span className="n">{packs.length}</span>
        </button>
        <button type="button" className="fx2-btn icon" onClick={() => void rescanLibrary()} disabled={scanning} title="Rescan" aria-label="Rescan">
          <RefreshCw className={scanning ? 'animate-spin' : ''} />
        </button>
      </>,
      headerSlot
    );

  const selBtn = (): React.CSSProperties => ({
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    height: 30,
    padding: '0 10px',
    borderRadius: 8,
    background: 'var(--c-171b24)',
    border: '1px solid rgba(var(--ov),.14)',
    color: 'var(--c-e2e8f0)',
    fontSize: 12,
    fontWeight: 600,
    whiteSpace: 'nowrap',
    cursor: 'pointer',
  });
  const openTagMenu = (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu(null);
    setFolderMenu(null);
    setGroupMenu(null);
    setTagMenu({ x: Math.min(e.clientX, window.innerWidth - 250), y: Math.max(8, Math.min(e.clientY, window.innerHeight - 330)), id });
  };
  const pill = (active: boolean): React.CSSProperties => ({
    padding: '4px 9px',
    borderRadius: 6,
    border: 0,
    background: active ? 'rgba(var(--acc),.2)' : 'transparent',
    color: active ? 'var(--c-fed7aa)' : 'var(--c-94a3b8)',
    fontSize: 12,
    fontWeight: active ? 700 : 600,
    whiteSpace: 'nowrap',
  });

  const openColor = (e: React.MouseEvent, id: string, color: string) => {
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setHexDraft(color);
    setColorPop({ id, x: Math.min(r.left, window.innerWidth - 260), y: Math.min(r.bottom + 6, window.innerHeight - 220) });
  };

  const leftRail = leftCollapsed || editOpen;
  // Main boards draw plain 1px pane edges; the PNG sequence preview / edit boards show the splitter grips.
  const plainEdges = !activeSeq;
  const currentItemTags = selectedItem ? data.items[selectedItem.id] ?? [] : [];

  const tagsBlock = (withImport: boolean) => (
    <>
      {selectedItem && (
        <div className="fx2" style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 'none', ...(withImport ? {} : { padding: '10px 18px' }) }}>
          <div className="fx2-label">{isSeqItem(selectedItem) ? "THIS PNG SEQ'S TAGS" : "THIS THUMBNAIL'S TAGS"}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {currentItemTags.map((tid) => {
              const t = tagOf(tid);
              if (!t) return null;
              return (
                <span key={tid} className="fx2-tchip">
                  <span className="fx2-dot" style={{ background: t.color ?? 'var(--d-ink3)' }} />
                  {t.name}
                  <button type="button" onClick={() => setItemTag(selectedItem.id, tid, false)} aria-label={`Remove ${t.name}`}>
                    ×
                  </button>
                </span>
              );
            })}
            <button
              type="button"
              className="fx2-tchip add"
              onClick={(e) => {
                setMenuSub(true);
                setMenu({ x: e.clientX, y: e.clientY, itemId: selectedItem.id });
                e.stopPropagation();
              }}
            >
              + Add tag
            </button>
          </div>
          {withImport && !isSeqItem(selectedItem) && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: 8, marginTop: 8 }}>
                <button type="button" className="fx2-btn" style={{ height: 40, padding: '0 16px' }} onClick={() => void (isSeqItem(selectedItem) ? openSplit(selectedItem) : openVfxEdit(selectedItem))} title="Edit this VFX">
                  <Wand2 />
                  Edit VFX
                </button>
                <button type="button" className="fx2-btn primary" style={{ height: 40 }} onClick={() => void importToSpine(selectedItem)}>
                  <Download />
                  Import to Spine
                </button>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--d-ink3)', lineHeight: 1.45, textAlign: 'center' }}>
                Copies the path and reveals the skeleton file so you can drop it into the Spine Editor
              </div>
            </>
          )}
        </div>
      )}
    </>
  );

  return (
    <div className="lib-root" style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, background: 'var(--c-0b0d11)', color: 'var(--c-f1f5f9)', fontSize: 13, fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif" }}>
      {statusBar}
      <div
        className={dragging ? 'lib-dragging' : undefined}
        style={{ flex: 1, display: 'flex', minWidth: 0, minHeight: 0 }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files') && !e.dataTransfer.types.includes(DRAG_MIME)) e.preventDefault();
        }}
        onDrop={(e) => {
          if (e.dataTransfer.types.includes('Files') && !e.dataTransfer.types.includes(DRAG_MIME)) void dropPacks(e);
        }}
      >
        {/* Pane 1: Folders | Tag */}
        {leftRail ? (
          <aside className="lib-pane lib-fade-in" style={{ width: 56, flex: 'none', boxSizing: 'border-box', background: 'var(--c-11141b)', display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '12px 0', gap: 8, minHeight: 0 }}>
            <button type="button" className="lib-btn" title="Expand sidebar" aria-label="Expand sidebar" onClick={() => { setLeftCollapsed(false); setEditOpen(false); }} style={{ width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.12)', borderRadius: 8, color: 'var(--c-e2e8f0)' }}>
              <ChevronRight className="w-4 h-4" />
            </button>
            <button type="button" className="lib-btn" title="Folders" aria-label="Folders" onClick={() => { setLeftMode('folders'); setLeftCollapsed(false); setEditOpen(false); }} style={{ width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', background: leftMode === 'folders' ? 'rgba(var(--acc),.18)' : 'transparent', border: 0, borderRadius: 8, color: leftMode === 'folders' ? 'var(--c-fed7aa)' : 'var(--c-94a3b8)' }}>
              <FolderIcon className="w-4 h-4" />
            </button>
            <button type="button" className="lib-btn" title="Tags" aria-label="Tags" onClick={() => { setLeftMode('tags'); setLeftCollapsed(false); setEditOpen(false); }} style={{ position: 'relative', width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', background: leftMode === 'tags' ? 'rgba(var(--acc),.18)' : 'transparent', border: 0, borderRadius: 8, color: leftMode === 'tags' ? 'var(--c-fed7aa)' : 'var(--c-94a3b8)' }}>
              <TagIcon className="w-4 h-4" />
              {tagFilter.size > 0 && <span style={{ position: 'absolute', top: 2, right: 2, minWidth: 14, height: 14, borderRadius: 7, background: 'var(--c-f97316)', color: '#FFFFFF', fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{tagFilter.size}</span>}
            </button>
            {[...tagFilter].slice(0, 8).map((id) => (
              <span key={id} title={tagOf(id)?.name ?? 'Untagged'} style={{ width: 14, height: 14, borderRadius: 4, background: tagOf(id)?.color ?? 'var(--c-64748b)', border: '1px solid rgba(var(--ov),.3)' }} />
            ))}
          </aside>
        ) : (
        <aside className="lib-pane fx2-side fx2" style={{ width: plainEdges ? leftW - 1 : leftW, flex: 'none', boxSizing: 'border-box' }}>
          <div className="fx2-seg" style={{ marginBottom: 10 }}>
            {(['folders', 'tags'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={leftMode === m}
                onClick={() => setLeftMode(m)}
                onDragOver={(e) => {
                  if (m === 'tags' && e.dataTransfer.types.includes(DRAG_MIME) && leftMode !== 'tags') setLeftMode('tags');
                }}
                title={m === 'tags' ? 'Tags (drag a thumbnail here to open the list, then drop it on a tag)' : undefined}
              >
                {m === 'folders' ? 'Folders' : 'Tags'}
              </button>
            ))}
          </div>

          {leftMode === 'folders' ? (
            <>
              <div tabIndex={0} onKeyDown={onTreeKey} style={{ flex: 1, minHeight: 0, overflowY: 'auto', outline: 'none', display: 'flex', flexDirection: 'column', gap: 2 }}>
                {renderTree(tree, 0)}
                {seqItems.length > 0 && (
                  <div
                    className={`fx2-row${seqOnly ? ' on' : ''}`}
                    role="button"
                    aria-pressed={seqOnly}
                    title="Show only PNG sequences in the grid (works with the search). Click a folder to go back."
                    onClick={() => setSeqOnly((v) => !v)}
                  >
                    <Film className="w-4 h-4" style={{ flex: 'none' }} />
                    <span>PNG sequences</span>
                    <span className="n">{seqItems.length}</span>
                  </div>
                )}
              </div>
              {(() => {
                const total = allItems.length;
                const stale = allItems.filter((it) => staleIds.has(it.id));
                const pct = total ? Math.round(((total - stale.length) / total) * 100) : 100;
                return (
                  <div className="fx2-foot">
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 500, fontSize: 14 }}>
                      <span>Thumbnails</span>
                      <span className="mono" style={{ fontSize: 12, color: 'var(--d-ink2)' }}>{pct}%</span>
                    </div>
                    <div className="fx2-meter"><i style={{ width: `${pct}%` }} /></div>
                    <p style={{ fontSize: 11, color: 'var(--d-ink3)', margin: '6px 0 0' }}>
                      {scanning ? (
                        scanMsg || 'Scanning…'
                      ) : stale.length > 0 ? (
                        <>
                          {stale.length} FX need re-render ·{' '}
                          <button type="button" className="fx2-link" disabled={!!rerendering} onClick={() => void rerenderMany(stale)}>
                            Render
                          </button>
                        </>
                      ) : (
                        `${total} thumbnails, all up to date`
                      )}
                    </p>
                  </div>
                );
              })()}
            </>
          ) : (
            <>
              <div style={{ position: 'relative' }}>
                <Search className="w-3.5 h-3.5" style={{ position: 'absolute', left: 10, top: 8, color: 'var(--c-94a3b8)' }} />
                <input
                  value={tagSearch}
                  onChange={(e) => setTagSearch(e.target.value)}
                  placeholder="Search tags…"
                  style={{ width: '100%', boxSizing: 'border-box', height: 30, padding: '0 10px 0 30px', background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.1)', borderRadius: 8, color: 'var(--c-f1f5f9)', fontSize: 12 }}
                />
              </div>
              <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
                {(() => {
                  const q = tagSearch.trim().toLowerCase();
                  const match = (n: string) => n.toLowerCase().includes(q);
                  const newTagInput = (group: string | null, depth: number) =>
                    newTagOpen && newTagGroup === group ? (
                      <form
                        key={`new-${group ?? 'top'}`}
                        style={{ display: 'flex', padding: `2px 8px 4px ${8 + depth * 22}px` }}
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (addTag(newTagName, group)) {
                            setNewTagName('');
                            setNewTagOpen(false);
                          }
                        }}
                      >
                        <input
                          autoFocus
                          value={newTagName}
                          onChange={(e) => setNewTagName(e.target.value)}
                          onKeyDown={(e) => e.key === 'Escape' && (setNewTagOpen(false), setNewTagName(''))}
                          onBlur={() => !newTagName.trim() && setNewTagOpen(false)}
                          placeholder={group ? `New tag in ${groupById.get(group)?.name ?? 'folder'}` : 'New tag name'}
                          style={{ flex: 1, minWidth: 0, height: 32, padding: '0 8px', background: 'var(--c-0b0d11)', border: '1px solid var(--c-f97316)', borderRadius: 8, color: 'var(--c-f1f5f9)', fontSize: 12 }}
                        />
                      </form>
                    ) : null;
                  const tagRow = (t: { id: string; name: string; color: string; real: boolean; group?: string }, depth: number) => {
                    const on = tagFilter.has(t.id);
                    return (
                      <div
                        key={t.id}
                        data-tag-row={t.id}
                        data-drop={dropTag === t.id || undefined}
                        draggable={t.real && renamingTag !== t.id}
                        onDragStart={(e) => {
                          e.dataTransfer.setData(TAG_MIME, t.id);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onClick={() => toggleTagFilter(t.id)}
                        onContextMenu={(e) => openTagMenu(e, t.id)}
                        onDragOver={(e) => {
                          if (!t.real) return;
                          if (e.dataTransfer.types.includes(TAG_MIME)) {
                            // dropping a tag on a tag puts it in the same folder
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            if (dropGroup !== (t.group ?? '')) setDropGroup(t.group ?? '');
                            return;
                          }
                          if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'copy';
                          if (dropTag !== t.id) setDropTag(t.id);
                        }}
                        onDragLeave={() => setDropTag((cur) => (cur === t.id ? null : cur))}
                        onDrop={(e) => {
                          const tagId = e.dataTransfer.getData(TAG_MIME);
                          if (tagId) {
                            e.preventDefault();
                            setDropGroup(null);
                            if (tagId !== t.id) moveTag(tagId, t.group ?? null);
                            return;
                          }
                          const id = e.dataTransfer.getData(DRAG_MIME);
                          setDropTag(null);
                          if (!t.real || !id) return;
                          e.preventDefault();
                          dropOnTag(t.id, id);
                        }}
                        onDragEnd={() => setDropGroup(null)}
                        title={t.real ? 'Click to filter · drop thumbnails here to tag them · drag onto a folder to move · right-click for more' : undefined}
                        style={{ display: 'flex', alignItems: 'center', gap: 10, height: 36, boxSizing: 'border-box', padding: `0 8px 0 ${8 + depth * 22}px`, borderRadius: 8, marginBottom: 2, cursor: 'pointer', background: dropTag === t.id ? 'rgba(var(--acc),.18)' : on ? 'rgba(var(--ov),.07)' : 'transparent', outline: dropTag === t.id ? `2px dashed ${t.color}` : 'none', outlineOffset: -2, color: on ? 'var(--c-ffffff)' : 'var(--c-cbd5e1)', fontWeight: on ? 700 : 500 }}
                      >
                        <span style={{ flex: 'none', width: 16, height: 16, borderRadius: 4, boxSizing: 'border-box', border: `1.5px solid ${on ? 'var(--c-f97316)' : 'var(--c-64748b)'}`, background: on ? 'var(--c-f97316)' : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          {on && <Check className="w-3 h-3" color="var(--c-0b0d11)" strokeWidth={4} />}
                        </span>
                        <button
                          type="button"
                          aria-label={`Change tag color ${t.name}`}
                          onClick={(e) => (t.real ? openColor(e, t.id, t.color) : e.stopPropagation())}
                          style={{ flex: 'none', width: 14, height: 14, padding: 0, borderRadius: 4, border: '1px solid rgba(var(--ov),.35)', background: t.color }}
                        />
                        {t.real ? (
                          <CardTitle
                            value={t.name}
                            editing={renamingTag === t.id}
                            onStart={() => setRenamingTag(t.id)}
                            onCommit={(n) => {
                              const err = n.trim() === t.name ? null : renameTag(t.id, n);
                              if (!err) setRenamingTag(null);
                              return err;
                            }}
                            onCancel={() => setRenamingTag(null)}
                            height={26}
                            floatingError
                            fontWeight={on || renamingTag === t.id ? 700 : 500}
                            textStyle={{ flex: 1, minWidth: 0 }}
                            as="span"
                          />
                        ) : (
                          <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</span>
                        )}
                        <span style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-94a3b8)' }}>{tagCount(t.id)}</span>
                      </div>
                    );
                  };
                  const out: React.ReactNode[] = [];
                  for (const g of tagGroups) {
                    const inside = data.tags.filter((t) => t.group === g.id);
                    const gMatch = !q || match(g.name);
                    const shown = gMatch ? inside : inside.filter((t) => match(t.name));
                    if (!gMatch && shown.length === 0) continue;
                    const open = openGroups.has(g.id) || (!!q && !gMatch);
                    const ids = inside.map((t) => t.id);
                    const nOn = ids.filter((id) => tagFilter.has(id)).length;
                    const all = ids.length > 0 && nOn === ids.length;
                    const insideSet = new Set(ids);
                    const count = shownItems.filter((it) => data.items[it.id]?.some((id) => insideSet.has(id))).length;
                    const color = g.color ?? 'var(--c-94a3b8)';
                    const toggleOpen = () =>
                      setOpenGroups((cur) => {
                        const next = new Set(cur);
                        if (next.has(g.id)) next.delete(g.id);
                        else next.add(g.id);
                        return next;
                      });
                    out.push(
                      <div
                        key={`g-${g.id}`}
                        data-tag-group={g.id}
                        className="lib-tag-group"
                        onClick={() => {
                          // clicking the folder filters by every tag inside it (again: clears them)
                          setTagFilter((cur) => {
                            const next = new Set(cur);
                            for (const id of ids) {
                              if (all) next.delete(id);
                              else next.add(id);
                            }
                            return next;
                          });
                          if (!all && ids.length) setTagView('selected');
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setTagMenu(null);
                          setGroupMenu({ x: Math.min(e.clientX, window.innerWidth - 250), y: Math.max(8, Math.min(e.clientY, window.innerHeight - 340)), id: g.id });
                        }}
                        onDragOver={(e) => {
                          if (!e.dataTransfer.types.includes(TAG_MIME)) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dropGroup !== g.id) setDropGroup(g.id);
                        }}
                        onDragLeave={() => setDropGroup((cur) => (cur === g.id ? null : cur))}
                        onDrop={(e) => {
                          const tagId = e.dataTransfer.getData(TAG_MIME);
                          setDropGroup(null);
                          if (!tagId) return;
                          e.preventDefault();
                          moveTag(tagId, g.id);
                          setOpenGroups((cur) => new Set(cur).add(g.id));
                        }}
                        title="Click to show every tag in this folder · arrow opens it · drop a tag here to move it in · right-click for more"
                        style={{ display: 'flex', alignItems: 'center', gap: 6, height: 38, boxSizing: 'border-box', padding: '0 6px 0 0', borderRadius: 8, marginBottom: 2, cursor: 'pointer', background: dropGroup === g.id ? 'rgba(var(--acc),.18)' : all ? 'rgba(var(--ov),.07)' : 'transparent', outline: dropGroup === g.id ? `2px dashed ${color}` : 'none', outlineOffset: -2, color: 'var(--c-f1f5f9)', fontWeight: 600 }}
                      >
                        <button
                          type="button"
                          aria-label={open ? `Close folder ${g.name}` : `Open folder ${g.name}`}
                          aria-expanded={open}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleOpen();
                          }}
                          style={{ flex: 'none', width: 22, height: 26, padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', border: 0, color: 'var(--c-94a3b8)' }}
                        >
                          {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                        </button>
                        <span style={{ flex: 'none', width: 16, height: 16, borderRadius: 4, boxSizing: 'border-box', border: `1.5px solid ${nOn ? 'var(--c-f97316)' : 'var(--c-64748b)'}`, background: all ? 'var(--c-f97316)' : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          {all ? <Check className="w-3 h-3" color="var(--c-0b0d11)" strokeWidth={4} /> : nOn > 0 ? <span style={{ width: 8, height: 2, background: 'var(--c-f97316)' }} /> : null}
                        </span>
                        <button
                          type="button"
                          aria-label={`Change folder color ${g.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            openColor(e, `group:${g.id}`, color);
                          }}
                          style={{ flex: 'none', display: 'flex', padding: 0, background: 'transparent', border: 0 }}
                        >
                          {open ? <FolderOpen className="w-4 h-4" color={color} /> : <FolderIcon className="w-4 h-4" color={color} fill={color} fillOpacity={0.25} />}
                        </button>
                        <CardTitle
                          value={g.name}
                          editing={renamingGroup === g.id}
                          onStart={() => setRenamingGroup(g.id)}
                          onCommit={(n) => {
                            const err = n.trim() === g.name ? null : renameGroup(g.id, n);
                            if (!err) setRenamingGroup(null);
                            return err;
                          }}
                          onCancel={() => setRenamingGroup(null)}
                          height={26}
                          floatingError
                          fontWeight={700}
                          textStyle={{ flex: 1, minWidth: 0 }}
                          as="span"
                        />
                        <button
                          type="button"
                          className="lib-tag-group-add"
                          aria-label={`New tag in ${g.name}`}
                          title={`New tag in ${g.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenGroups((cur) => new Set(cur).add(g.id));
                            setNewTagGroup(g.id);
                            setNewTagName('');
                            setNewTagOpen(true);
                          }}
                          style={{ flex: 'none', width: 22, height: 22, padding: 0, alignItems: 'center', justifyContent: 'center', background: 'transparent', border: 0, borderRadius: 6, color: 'var(--c-94a3b8)' }}
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                        <span style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-94a3b8)', fontWeight: 500 }}>{count}</span>
                      </div>
                    );
                    if (open) {
                      for (const t of shown) out.push(tagRow({ id: t.id, name: t.name, color: t.color ?? color, real: true, group: g.id }, 1));
                      if (open && shown.length === 0 && !(newTagOpen && newTagGroup === g.id)) {
                        out.push(
                          <div key={`empty-${g.id}`} style={{ padding: '4px 8px 8px 52px', fontSize: 11, color: 'var(--c-64748b)' }}>
                            No tags yet. Use + or drop a tag here.
                          </div>
                        );
                      }
                      out.push(newTagInput(g.id, 1));
                    }
                  }
                  const loose = data.tags.filter((t) => !t.group || !groupById.has(t.group));
                  if (tagGroups.length > 0 && (loose.length > 0 || dropGroup !== null)) {
                    out.push(
                      <div
                        key="loose-head"
                        onDragOver={(e) => {
                          if (!e.dataTransfer.types.includes(TAG_MIME)) return;
                          e.preventDefault();
                          if (dropGroup !== '') setDropGroup('');
                        }}
                        onDrop={(e) => {
                          const tagId = e.dataTransfer.getData(TAG_MIME);
                          setDropGroup(null);
                          if (!tagId) return;
                          e.preventDefault();
                          moveTag(tagId, null);
                        }}
                        style={{ margin: '10px 0 4px', padding: '6px 8px', borderRadius: 8, fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--c-64748b)', outline: dropGroup === '' ? '2px dashed var(--c-64748b)' : 'none', outlineOffset: -2 }}
                      >
                        {dropGroup !== null ? 'Drop here: no folder' : 'Other tags'}
                      </div>
                    );
                  }
                  for (const t of loose) if (match(t.name)) out.push(tagRow({ id: t.id, name: t.name, color: t.color ?? 'var(--c-94a3b8)', real: true }, 0));
                  out.push(newTagInput(null, 0));
                  if (match('Untagged')) out.push(tagRow({ id: UNTAGGED, name: 'Untagged', color: 'var(--c-64748b)', real: false }, 0));
                  return out;
                })()}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {newGroupOpen ? (
                  <form
                    style={{ flex: 1, display: 'flex', gap: 6 }}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const id = addGroup(newGroupName);
                      if (id) {
                        setOpenGroups((cur) => new Set(cur).add(id));
                        setNewGroupName('');
                        setNewGroupOpen(false);
                      }
                    }}
                  >
                    <input
                      autoFocus
                      value={newGroupName}
                      onChange={(e) => setNewGroupName(e.target.value)}
                      onKeyDown={(e) => e.key === 'Escape' && (setNewGroupOpen(false), setNewGroupName(''))}
                      onBlur={() => !newGroupName.trim() && setNewGroupOpen(false)}
                      placeholder="New folder name"
                      style={{ flex: 1, minWidth: 0, height: 34, padding: '0 8px', background: 'var(--c-0b0d11)', border: '1px solid var(--c-f97316)', borderRadius: 8, color: 'var(--c-f1f5f9)', fontSize: 12 }}
                    />
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setNewTagGroup(null);
                        setNewTagName('');
                        setNewTagOpen(true);
                      }}
                      title="New tag outside any folder (use + on a folder to create one inside it)"
                      style={{ flex: '1 1 40%', height: 34, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, background: 'var(--c-171b24)', border: '1px dashed rgba(var(--ov),.25)', borderRadius: 8, color: 'var(--c-e2e8f0)', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      New tag
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewGroupOpen(true)}
                      title="New folder of tags"
                      style={{ flex: '1 1 40%', height: 34, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, background: 'var(--c-171b24)', border: '1px dashed rgba(var(--ov),.25)', borderRadius: 8, color: 'var(--c-e2e8f0)', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                      New folder
                    </button>
                  </>
                )}
                <button
                  type="button"
                  title={tagSearch.trim() ? 'Tick every tag that matches the search' : 'Tick every tag (Untagged included)'}
                  onClick={() => {
                    const q = tagSearch.trim().toLowerCase();
                    const all = [...data.tags.map((t) => ({ id: t.id, name: t.name })), { id: UNTAGGED, name: 'Untagged' }].filter((t) => t.name.toLowerCase().includes(q));
                    setTagFilter((cur) => new Set([...cur, ...all.map((t) => t.id)]));
                  }}
                  style={{ flex: '1 1 40%', height: 34, padding: '0 10px', background: 'transparent', border: '1px solid rgba(var(--ov),.14)', borderRadius: 8, color: 'var(--c-cbd5e1)', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={() => setTagFilter(new Set())}
                  style={{ flex: '1 1 40%', height: 34, padding: '0 10px', background: 'transparent', border: '1px solid rgba(var(--ov),.14)', borderRadius: 8, color: 'var(--c-cbd5e1)', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}
                >
                  Clear all
                </button>
              </div>
              <div style={{ fontSize: 11, lineHeight: 1.5, color: 'var(--c-94a3b8)' }}>
                Folders group tags: click a folder to show all its tags, the arrow opens it. Drag a thumbnail onto a tag to assign it, drag a tag onto a folder to move it. Double-click a name to rename.
              </div>
            </>
          )}
        </aside>
        )}
        <Splitter
          side="left"
          label="sidebar"
          subtle={plainEdges}
          width={leftW}
          min={200}
          max={maxLeft}
          collapsed={leftRail}
          onResize={setLeftW}
          onDragging={setDragging}
          onToggle={() => {
            if (editOpen) setEditOpen(false);
            setLeftCollapsed((c) => (editOpen ? false : !c));
          }}
        />

        {/* Pane 2: library */}
        <section style={{ position: 'relative', flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', background: 'var(--c-0e1117)' }}>
          <div className="fx2-crumbs fx2" style={{ position: 'relative' }}>
            <Home className="w-[15px] h-[15px]" style={{ flex: 'none' }} />
            <span>/</span>
            <button type="button" className="crumb" aria-expanded={libMenuOpen} onClick={() => { setLibMenuOpen((o) => !o); setGridMenuOpen(false); }} title="Library: switch library, folder path, Explorer link">
              {kind === 'vfx' ? 'Library' : 'Animation library'}
              <ChevronDown className="w-3 h-3" />
            </button>
            <span>/</span>
            <b style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 220 }}>{seqOnly ? 'PNG sequences' : folder ? folder.split('/').pop() : rootName || 'All'}</b>
            <span className="sp" />
            <div className="fx2-seg sm">
              {(['tag', 'grid'] as const).map((g) => (
                <button key={g} type="button" aria-pressed={groupMode === g} onClick={() => setGroupMode(g)}>
                  {g === 'tag' ? 'Group by tag' : 'Grid'}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="fx2-btn"
              title={`Thumbnail previews: ${THUMB_MODES.map((m) => THUMB_MODE_LABEL[m]).join(' → ')}`}
              onClick={() => setThumbMode(THUMB_MODES[(THUMB_MODES.indexOf(thumbMode) + 1) % THUMB_MODES.length])}
            >
              {thumbMode === 'off' ? <EyeOff /> : <Eye />}
              <span>{THUMB_MODE_LABEL[thumbMode]}</span>
            </button>
            <button type="button" className="fx2-btn" title="Sort: Date added ↔ Name" onClick={() => setSortMode(sortMode === 'date' ? 'name' : 'date')}>
              {sortMode === 'date' ? 'Date added' : 'Name'}
              <ArrowUpDown />
            </button>
            <button type="button" className="fx2-btn icon" aria-label="Grid options" aria-expanded={gridMenuOpen} title="Columns, card size, sequences" onClick={() => { setGridMenuOpen((o) => !o); setLibMenuOpen(false); }}>
              <LayoutGrid />
            </button>
            {libMenuOpen && (
              <div className="fx2-pop" style={{ left: 40, top: 'calc(100% + 6px)', width: 340 }} onMouseLeave={() => setLibMenuOpen(false)}>
                {kinds && kinds.length > 1 && (
                  <>
                    <h5>Library</h5>
                    {kinds.map((k) => (
                      <button key={k.kind} type="button" className="fx2-menuitem" onClick={() => { setLibMenuOpen(false); onSwitchKind?.(k.kind); }}>
                        <span style={{ width: 15, flex: 'none' }}>{k.kind === kind ? <Check className="w-[15px] h-[15px]" /> : null}</span>
                        {k.label === 'VFX' ? 'VFX library' : 'Animation library'}
                        <span className="fx2-cnt">{k.count}</span>
                      </button>
                    ))}
                    <div className="fx2-sep" style={{ margin: '8px 0' }} />
                  </>
                )}
                <h5>Folder</h5>
                <div className="mono" style={{ fontSize: 12, color: 'var(--d-ink2)', wordBreak: 'break-all', padding: '0 2px 8px', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--d-green)', flex: 'none' }} title="Connected" />
                  {home ? `${homeAbs || home.name} · ${packs.length} packs` : isMultiRoot(root) ? rootName : absRoot || rootName || 'Library root'}
                </div>
                {native && !isMultiRoot(root) && (
                  <button type="button" className="fx2-menuitem" onClick={() => { setLibMenuOpen(false); void linkExplorerPath(); }} title="Link the real path of this folder so Explorer actions work">
                    <FolderOpen />
                    {absRoot ? 'Explorer linked (change…)' : 'Link Explorer path'}
                  </button>
                )}
                <button type="button" className="fx2-menuitem" onClick={() => { setLibMenuOpen(false); setPacksOpen(true); }}>
                  <Layers />
                  Packs…
                </button>
                <button type="button" className="fx2-menuitem" style={{ color: 'var(--d-red)' }} onClick={() => { setLibMenuOpen(false); void forgetFolder(); }} title="Remove every pack from the library (files are kept)">
                  <X />
                  Remove every pack from the library
                </button>
              </div>
            )}
            {gridMenuOpen && (
              <div className="fx2-pop" style={{ right: 16, top: 'calc(100% + 6px)', width: 300 }} onMouseLeave={() => setGridMenuOpen(false)}>
                <h5>Columns</h5>
                <div className="fx2-seg">
                  {[0, 1, 2, 3, 4, 5, 6].map((n) => (
                    <button key={n} type="button" aria-pressed={cols === n} onClick={() => setCols(n)} title={n === 0 ? `Auto (${colCount} now)` : `${n} column${n > 1 ? 's' : ''}`}>
                      {n === 0 ? 'Auto' : n}
                    </button>
                  ))}
                </div>
                {cols === 0 && (
                  <>
                    <h5 style={{ marginTop: 14 }}>Card size</h5>
                    <input
                      type="range"
                      min={120}
                      max={240}
                      value={cardSize}
                      onChange={(e) => setCardSize(Number(e.target.value))}
                      className="board-range"
                      style={{ width: '100%', ['--pct' as string]: `${((cardSize - 120) / 120) * 100}%` } as React.CSSProperties}
                      aria-label="Card size"
                    />
                  </>
                )}
                {seqItems.length > 0 && (
                  <>
                    <h5 style={{ marginTop: 14 }}>PNG sequences</h5>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                      <input type="checkbox" checked={showAllSeq} onChange={() => setShowAllSeq((v) => !v)} />
                      Show untagged sequences too ({hiddenSeqCount} hidden)
                    </label>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Tag bar: shows only the tags picked in the Tag list on the left (kept in sync), so many tags take no room. */}
          {tagFilter.size > 0 && (
          <div style={{ minHeight: 48, boxSizing: 'content-box', flex: 'none', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, padding: '0 16px', whiteSpace: 'nowrap', borderBottom: '1px solid var(--d-line)', background: 'var(--d-surface)' }}>
            <span style={{ flex: 'none', fontSize: 11, fontWeight: 700, letterSpacing: '.06em', color: 'var(--c-94a3b8)', marginRight: 2 }}>TAG</span>
            <div data-tag-bar style={{ flex: '1 1 160px', minWidth: 0, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, padding: '8px 0' }}>
            {tagFilter.size === 0 ? (
              <button
                type="button"
                onClick={() => {
                  setLeftCollapsed(false);
                  setLeftMode('tags');
                }}
                title="Tick tags in the Tag list on the left: they show up here"
                style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 6, height: 28, padding: '0 10px', borderRadius: 14, background: 'transparent', border: '1px dashed rgba(var(--ov),.22)', color: 'var(--c-94a3b8)', fontSize: 12, fontWeight: 600 }}
              >
                <TagIcon className="w-3.5 h-3.5" />
                Pick tags on the left ({data.tags.length})
              </button>
            ) : (
              [...data.tags.map((t) => ({ id: t.id, name: t.name, color: t.color ?? 'var(--c-94a3b8)' })), { id: UNTAGGED, name: 'Untagged', color: 'var(--c-64748b)' }]
                .filter((t) => tagFilter.has(t.id))
                .map((t) => (
                  <span
                    key={t.id}
                    title={t.name}
                    onContextMenu={(e) => openTagMenu(e, t.id)}
                    style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 6, height: 28, padding: '0 4px 0 9px', borderRadius: 14, background: 'rgba(var(--ov),.1)', border: `1px solid ${t.color}`, color: 'var(--c-ffffff)', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}
                  >
                    <span style={{ width: 9, height: 9, borderRadius: 3, background: t.color }} />
                    {t.name}
                    <span style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-94a3b8)' }}>{tagCount(t.id)}</span>
                    <button
                      type="button"
                      aria-label={`Hide ${t.name}`}
                      title="Untick (also in the Tag list)"
                      onClick={() => toggleTagFilter(t.id)}
                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, padding: 0, border: 0, borderRadius: 10, background: 'transparent', color: 'var(--c-94a3b8)', cursor: 'pointer' }}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))
            )}
            {tagFilter.size > 0 && (
              <button type="button" onClick={() => setTagFilter(new Set())} style={{ flex: 'none', height: 28, padding: '0 8px', border: 0, background: 'transparent', color: 'var(--c-94a3b8)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                Clear
              </button>
            )}
            <button
              type="button"
              aria-label="New tag"
              onClick={() => {
                setLeftCollapsed(false);
                setLeftMode('tags');
                setNewTagOpen(true);
              }}
              style={{ flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, borderRadius: 14, background: 'transparent', border: '1px dashed rgba(var(--ov),.25)', color: 'var(--c-cbd5e1)' }}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            </div>
            <button
              type="button"
              onClick={() => setChecked(new Set(orderedIds))}
              disabled={orderedIds.length === 0}
              title="Tick every card shown (Ctrl+A). Ctrl-click or the tick box: one card. Shift-click: a range."
              style={{ flex: 'none', marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, height: 30, padding: '0 10px', borderRadius: 8, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.1)', color: 'var(--c-cbd5e1)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
            >
              <Check className="w-3.5 h-3.5" />
              Select all
            </button>
            <div style={{ flex: 'none', display: 'flex', padding: 3, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.1)', borderRadius: 8 }}>
              <button type="button" title="Show all tags" onClick={() => setTagView('all')} style={pill(tagView === 'all')}>
                All
              </button>
              <button type="button" title="Show selected tags only" onClick={() => setTagView('selected')} style={pill(tagView === 'selected')}>
                Selected {tagFilter.size}
              </button>
            </div>
          </div>
          )}


          {checked.size > 0 && (() => {
            const pickedSpine = everyItem.filter((it): it is LibraryItem => checked.has(it.id) && !isSeqItem(it));
            return (
              <div data-selection-bar style={{ flex: 'none', position: 'relative', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 16px', background: 'rgba(var(--acc),.08)', borderBottom: '1px solid rgba(var(--acc),.35)' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13, fontWeight: 700, color: 'var(--c-fdba74)' }}>
                  <span style={{ width: 18, height: 18, borderRadius: 5, background: 'var(--c-f97316)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Check className="w-3 h-3" color="var(--c-0b0d11)" strokeWidth={4} />
                  </span>
                  {checked.size} selected
                </span>
                <button type="button" onClick={() => setChecked(new Set(orderedIds))} style={selBtn()}>
                  Select all ({orderedIds.length})
                </button>
                <button type="button" onClick={clearChecked} style={selBtn()}>
                  Clear
                </button>
                <span style={{ width: 1, height: 20, background: 'rgba(var(--ov),.14)' }} />
                <button type="button" onClick={() => { setBulkTagOpen((v) => !v); setRemoveTagOpen(false); }} aria-expanded={bulkTagOpen} style={selBtn()}>
                  <TagIcon className="w-3.5 h-3.5" />
                  Assign tag
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
                {(() => {
                  // "This tag" = the tags picked on the left. With none picked the button lists the tags instead.
                  const picked = [...tagFilter].filter((id) => data.tags.some((t) => t.id === id));
                  const names = picked.map((id) => data.tags.find((t) => t.id === id)!.name).join(', ');
                  return picked.length > 0 ? (
                    <button type="button" onClick={() => removeCheckedFrom(picked)} style={selBtn()} title={`Remove the ${checked.size} selected item${checked.size === 1 ? '' : 's'} from ${names}`}>
                      <X className="w-3.5 h-3.5" />
                      Remove from this tag
                    </button>
                  ) : (
                    <button type="button" onClick={() => { setRemoveTagOpen((v) => !v); setBulkTagOpen(false); }} aria-expanded={removeTagOpen} style={selBtn()} title="Pick a tag on the left, or choose the tag here">
                      <X className="w-3.5 h-3.5" />
                      Remove from this tag
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                  );
                })()}
                {pickedSpine.length > 0 && (
                  <button type="button" disabled={!!rerendering} onClick={() => void rerenderMany(pickedSpine)} style={selBtn()} title="Render the thumbnails again with the current framing">
                    <RefreshCw className="w-3.5 h-3.5" />
                    Re-render ({pickedSpine.length})
                  </button>
                )}
                <button type="button" onClick={() => setMoveAsk([...checked])} style={{ ...selBtn(), marginLeft: 'auto', background: 'var(--c-f97316)', border: '1px solid var(--c-f97316)', color: '#FFFFFF' }}>
                  <FolderOpen className="w-3.5 h-3.5" />
                  Move to Library
                </button>
                {bulkTagOpen && (() => {
                  // Grouped by folder; only tags can be assigned (a folder is not a tag).
                  const tagBtn = (t: LibraryTag, indent: boolean) => {
                    const n = [...checked].filter((id) => data.items[id]?.includes(t.id)).length;
                    return (
                      <button key={t.id} type="button" style={{ ...menuRow(), paddingLeft: indent ? 30 : undefined }} onClick={() => bulkSetTag(t.id)} title={n === checked.size ? 'Click to remove from all selected' : 'Click to add to all selected'}>
                        <span style={{ width: 12, flex: 'none' }}>{n === checked.size ? <Check className="w-3.5 h-3.5" color="var(--c-fb923c)" /> : n > 0 ? <span style={{ display: 'block', width: 8, height: 2, background: 'var(--c-fb923c)' }} /> : null}</span>
                        <span style={{ width: 9, height: 9, borderRadius: 3, background: t.color ?? 'var(--c-94a3b8)', flex: 'none' }} />
                        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</span>
                        <span style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-94a3b8)' }}>{n}/{checked.size}</span>
                      </button>
                    );
                  };
                  const loose = data.tags.filter((t) => !t.group || !groupById.has(t.group));
                  return (
                    <div style={{ ...panelStyle, position: 'absolute', zIndex: 30, left: 150, top: 44, width: 300, maxHeight: 420, overflowY: 'auto' }}>
                      {data.tags.length === 0 && <p style={{ padding: '6px 10px', fontSize: 12, color: 'var(--c-94a3b8)' }}>No tags yet.</p>}
                      {tagGroups.map((g) => {
                        const inside = data.tags.filter((t) => t.group === g.id);
                        if (inside.length === 0) return null;
                        return (
                          <div key={g.id}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px 4px', fontSize: 12, fontWeight: 700, color: 'var(--c-e2e8f0)' }}>
                              <FolderIcon className="w-3.5 h-3.5" color={g.color ?? 'var(--c-94a3b8)'} />
                              {g.name}
                            </div>
                            {inside.map((t) => tagBtn(t, true))}
                          </div>
                        );
                      })}
                      {loose.length > 0 && tagGroups.length > 0 && <div style={{ padding: '8px 10px 4px', fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--c-64748b)' }}>Other tags</div>}
                      {loose.map((t) => tagBtn(t, false))}
                    </div>
                  );
                })()}
                {removeTagOpen && (() => {
                  const present = orderedTags
                    .map((t) => ({ t, n: [...checked].filter((id) => data.items[id]?.includes(t.id)).length }))
                    .filter((x) => x.n > 0);
                  return (
                    <div style={{ ...panelStyle, position: 'absolute', zIndex: 30, left: 415, top: 44, width: 300, maxHeight: 420, overflowY: 'auto' }}>
                      {present.length === 0 && <p style={{ padding: '6px 10px', fontSize: 12, color: 'var(--c-94a3b8)' }}>The selected items have no tags.</p>}
                      {present.map(({ t, n }) => (
                        <button key={t.id} type="button" style={menuRow()} onClick={() => bulkRemoveTag(t.id)} title={`Remove ${n} selected item${n === 1 ? '' : 's'} from ${t.name}`}>
                          <X className="w-3.5 h-3.5" color="var(--c-f87171)" />
                          <span style={{ width: 9, height: 9, borderRadius: 3, background: t.color ?? 'var(--c-94a3b8)', flex: 'none' }} />
                          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {t.group && groupById.get(t.group) && <span style={{ color: 'var(--c-64748b)' }}>{groupById.get(t.group)!.name} / </span>}
                            {t.name}
                          </span>
                          <span style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-94a3b8)' }}>{n}/{checked.size}</span>
                        </button>
                      ))}
                    </div>
                  );
                })()}
              </div>
            );
          })()}
          {error && (
            <div className="px-4 py-2 text-xs text-[var(--c-fca5a5)] bg-[var(--c-ef4444)]/10 border-b border-[var(--c-ef4444)]/20 flex items-center gap-2">
              <span className="flex-1">{error}</span>
              <button type="button" onClick={() => setError(null)} className="text-[var(--c-fca5a5)]/70 hover:text-[var(--c-fecaca)]">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div ref={gridBoxRef} className={`fx2-content${checked.size > 0 ? ' lib-selecting' : ''}`} style={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', scrollbarGutter: 'stable', padding: '20px 22px 80px', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <label className="fx2-lsearch fx2">
              <Search className="w-4 h-4" style={{ flex: 'none' }} />
              <input ref={searchRef} type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search FX, animation or tag" aria-label="Search thumbnails" />
              <span className="fx2-kbd">Ctrl + F</span>
            </label>
            {dSearch.trim() && visibleItems.length === 0 && (
              <div className="fx2-nomatch fx2">
                <span className="fx2-nomatch-ic" aria-hidden="true">
                  <Search />
                </span>
                <h3>No FX match “{dSearch.trim()}”</h3>
                <p>
                  Try fewer words
                  {tagFilter.size > 0 ? `, or clear the tag filters (${tagFilter.size} on)` : folder || seqOnly ? ', or search every pack' : ''}.
                </p>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
                  {tagFilter.size > 0 || seqOnly ? (
                    <button type="button" className="fx2-btn" onClick={() => { setTagFilter(new Set()); setSeqOnly(false); }}>
                      Clear filters
                    </button>
                  ) : (
                    <button type="button" className="fx2-btn" onClick={() => setSearch('')}>
                      Clear search
                    </button>
                  )}
                  {folder !== '' && (
                    <button type="button" className="fx2-btn" onClick={() => setFolder('')}>
                      Search all packs
                    </button>
                  )}
                </div>
              </div>
            )}
            {shownItems.length === 0 && scanning && (
              <div className="lib-fade-in" role="status" aria-live="polite" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--c-cbd5e1)', fontSize: 13 }}>
                  <span className="lib-spinner" aria-hidden="true" />
                  <span>{scanMsg || 'Scanning the library…'}</span>
                  {packs.length > 1 && <span style={{ color: 'var(--c-64748b)' }}>· {packs.length} packs</span>}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.max(1, colCount)}, ${cardW}px)`, gap: GRID_GAP }}>
                  {Array.from({ length: Math.max(1, colCount) * 2 }, (_, i) => (
                    <div key={i} style={{ borderRadius: 12, overflow: 'hidden', border: '1px solid rgba(var(--ov),.06)', background: 'var(--c-11141b)', animationDelay: `${i * 60}ms` }}>
                      <div className="lib-shimmer" style={{ aspectRatio: '4 / 3' }} />
                      <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div className="lib-shimmer" style={{ height: 10, width: '62%', borderRadius: 4 }} />
                        <div className="lib-shimmer" style={{ height: 8, width: '40%', borderRadius: 4 }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {shownItems.length === 0 && !scanning && (
              <div className="max-w-lg mx-auto text-center py-16 space-y-2">
                <p className="text-sm text-[var(--c-cbd5e1)]">No thumbnails in this folder yet.</p>
                <p className="text-xs text-[var(--c-64748b)]">
                  Open a file in JSON Preview, tick the checkbox next to the animations you want, then open the Render Queue and press
                  Render. Thumbnails are written to a <code>_thumbs</code> folder next to the spine file; press Rescan afterwards.
                </p>
              </div>
            )}

            {groupMode === 'grid' || seqOnly ? (
              <div style={{ display: 'grid', gridTemplateColumns: `repeat(${colCount}, ${cardW}px)`, gap: GRID_GAP }}>{visibleItems.map((it) => renderCard(it))}</div>
            ) : (
              sections.filter((sec) => sec.items.length > 0 || (!dSearch.trim() && tagFilter.has(sec.id))).map((sec) => (
                <Section
                  key={sec.id}
                  id={sec.id}
                  title={sec.name}
                  group={sec.group}
                  color={sec.color}
                  items={sec.items}
                  real={sec.real}
                  expanded={expandedRows.has(sec.id)}
                  cols={colCount}
                  cardW={cardW}
                  onToggleExpanded={() => toggleRow(sec.id)}
                  onRename={(name) => renameTag(sec.id, name)}
                  onDelete={() => setDeletingTag(sec.id)}
                  onDropItem={sec.real ? (itemId) => dropOnTag(sec.id, itemId) : undefined}
                  renderCard={(it) =>
                    sec.real ? (
                      <div key={`${sec.id}${it.id}`} data-tag-id={sec.id} style={{ display: 'contents' }}>
                        {renderCard(it, sec.id)}
                      </div>
                    ) : (
                      renderCard(it)
                    )
                  }
                />
              ))
            )}
          </div>
        </section>

        {/* Pane 3: preview / edit */}
        {activeSeq && root ? (
          <>
            <Splitter side="right" label="preview" width={seqW} min={320} max={maxRight} collapsed={rightCollapsed} onResize={setSeqW} onDragging={setDragging} onToggle={() => setRightCollapsed((c) => !c)} />
            <div className="lib-pane lib-fade-in" style={{ width: rightCollapsed ? 0 : editOpen ? 400 : seqW, flex: 'none', display: 'flex', minHeight: 0, overflow: 'hidden' }}>
              <SeqPreviewPane
                key={activeSeq.id}
                seq={activeSeq}
                isActive={isActive && !rightCollapsed}
                editing={editOpen}
                onToggleEdit={() => setEditOpen((v) => !v)}
                onOpenSplit={selectedItem ? () => void openSplit(selectedItem) : undefined}
                stageHostRef={setStageHost}
                editFrame={editFrame}
                onPlaybackChange={setPlayback}
              >
                {selectedItem && isSeqItem(selectedItem) ? tagsBlock(false) : null}
              </SeqPreviewPane>
            </div>
            {editOpen && (
              <Splitter side="right" label="Edit" width={editW} min={360} max={600} collapsed={false} onResize={setEditW} onDragging={setDragging} onToggle={() => setEditOpen(false)} />
            )}
            {editOpen && (
              <div className="lib-pane lib-fade-in" style={{ width: editW, flex: 'none', display: 'flex', minHeight: 0, background: 'var(--c-11141b)' }}>
                <SeqEditor
                  key={activeSeq.id}
                  seq={activeSeq}
                  root={root}
                  isActive={isActive}
                  existingNames={
                    new Set(
                      seqItems
                        .map((q) => q.seq)
                        .filter((q) => q.folderPath === activeSeq.folderPath)
                        .map((q) => q.name)
                    )
                  }
                  onChanged={(msg) => {
                    thumbnailCache.invalidatePrefix(`${activeSeq.id}|`);
                    showToast(msg);
                    void scan(root).then(() => split && void openSplit(split.item, true));
                  }}
                  onClose={() => setEditOpen(false)}
                  stageHost={stageHost}
                  playback={playback}
                  onFrameInfo={onEditFrame}
                />
              </div>
            )}
          </>
        ) : (
          <>
            <Splitter side="right" label="preview" subtle width={rightW} min={320} max={maxRight} collapsed={rightCollapsed} onResize={setRightW} onDragging={setDragging} onToggle={() => setRightCollapsed((c) => !c)} />
            <div className="lib-pane" style={{ width: rightCollapsed ? 0 : rightW - 1, flex: 'none', display: 'flex', minHeight: 0, overflow: 'hidden' }}>
              <LibraryPreview item={selectedItem && !isSeqItem(selectedItem) ? selectedItem : null} isActive={isActive && !rightCollapsed} onOpenJsonPreview={onOpenJsonPreview}>
                {selectedItem && !isSeqItem(selectedItem) ? tagsBlock(true) : null}
              </LibraryPreview>
            </div>
          </>
        )}
      </div>

      {/* Split images: the selected thumbnail's folder images, in a drawer that takes its own space (covers nothing). */}
      {split && (() => {
        const counts = {
          all: split.seqs.length,
          seq: split.seqs.filter((q) => q.frames.length > 1).length,
          single: split.seqs.filter((q) => q.frames.length === 1).length,
        };
        const shown = split.seqs
          .filter((q) => splitFilter === 'all' || (splitFilter === 'seq') === q.frames.length > 1)
          .sort((a, b) => Number(a.frames.length === 1) - Number(b.frames.length === 1));
        const label = isSeqItem(split.item) ? split.item.label : split.item.asset.skeletonFile.replace(/\.(json|skel)$/i, '');
        const folder = (isSeqItem(split.item) ? split.item.relPath : split.item.asset.relPath).join(' / ');
        return (
          <div data-split-drawer style={{ flex: 'none', display: 'flex', flexDirection: 'column', background: 'var(--c-0e1117)', borderTop: '1px solid rgba(var(--ov),.14)', boxShadow: '0 -8px 24px rgba(0,0,0,.3)' }}>
            <div style={{ height: 44, flex: 'none', display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px', fontSize: 12, minWidth: 0 }}>
              <button type="button" className="lib-btn" onClick={() => setDrawerOpen((o) => !o)} aria-expanded={drawerOpen} style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 6, height: 30, padding: '0 10px', background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.14)', borderRadius: 8, color: 'var(--c-e2e8f0)', fontWeight: 600 }}>
                {drawerOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" style={{ transform: 'rotate(-90deg)' }} />}
                {drawerOpen ? 'Hide' : 'Show'}
              </button>
              <span style={{ flex: 'none', fontFamily: "'Outfit', sans-serif", fontWeight: 600, fontSize: 15 }}>Images folder</span>
              <span title={folder} style={{ minWidth: 0, flex: '0 1 auto', fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: 'var(--c-cbd5e1)', padding: '3px 8px', background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.08)', borderRadius: 6, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {label} · {folder || '/'}
              </span>
              {(['all', 'seq', 'single'] as const).map((v) => (
                <button key={v} type="button" onClick={() => setSplitFilter(v)} style={{ flex: 'none', height: 26, padding: '0 10px', borderRadius: 13, fontSize: 12, fontWeight: 600, background: splitFilter === v ? 'rgba(var(--ov),.1)' : 'transparent', border: `1px solid ${splitFilter === v ? 'var(--c-cbd5e1)' : 'rgba(var(--ov),.14)'}`, color: splitFilter === v ? 'var(--ink-hi)' : 'var(--c-cbd5e1)' }}>
                  {v === 'all' ? 'All' : v === 'seq' ? 'Sequence' : 'Singles'} {counts[v]}
                </button>
              ))}
              <span style={{ marginLeft: 'auto', color: 'var(--c-94a3b8)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
                Click an image to preview it · numbered files play as a sequence
              </span>
              <button type="button" onClick={() => setSplit(null)} title="Close" aria-label="Close images folder" style={{ flex: 'none', display: 'flex', padding: 5, background: 'transparent', border: 0, borderRadius: 6, color: 'var(--c-94a3b8)', cursor: 'pointer' }}>
                <X className="w-4 h-4" />
              </button>
            </div>
            {drawerOpen && (
              <div style={{ display: 'flex', gap: 12, overflowX: 'auto', overflowY: 'hidden', padding: '2px 16px 14px', scrollbarGutter: 'stable' }}>
                {shown.length === 0 && <p style={{ fontSize: 12, color: 'var(--c-64748b)', padding: '16px 0' }}>No images found in this folder.</p>}
                {shown.map((q) => (
                  <SeqCard
                    key={q.id}
                    id={q.id}
                    seq={q}
                    compact
                    selected={activeSeq?.id === q.id}
                    tabActive={isActive}
                    onSelect={() => {
                      setActiveSeq(q);
                      setEditOpen(false);
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })()}


      {/* Tag colour popover */}
      {colorPop && (() => {
        // A folder's colour uses the same popover (id "group:<id>").
        const gid = colorPop.id.startsWith('group:') ? colorPop.id.slice(6) : null;
        const g = gid ? groupById.get(gid) : undefined;
        const t = g ? { id: colorPop.id, name: g.name, color: g.color } : tagOf(colorPop.id);
        if (!t) return null;
        const setTagColor = (id: string, c: string) => (gid ? setGroupColor(gid, c) : setTagColorReal(id, c));
        return (
          <div
            style={{ ...panelStyle, position: 'fixed', left: colorPop.x, top: colorPop.y, width: 236, padding: 12, zIndex: 60 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <span style={{ width: 10, height: 10, borderRadius: 3, background: t.color ?? 'var(--c-94a3b8)' }} />
              <span style={{ fontWeight: 700 }}>{gid ? 'Folder' : 'Tag'} color · {t.name}</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6,1fr)', gap: 8 }}>
              {TAG_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Pick color ${c}`}
                  onClick={() => {
                    setHexDraft(c);
                    setTagColor(t.id, c);
                  }}
                  style={{ width: 28, height: 28, borderRadius: 8, background: c, padding: 0, border: (t.color ?? '').toLowerCase() === c.toLowerCase() ? '2px solid var(--c-ffffff)' : '1px solid rgba(var(--ov),.2)' }}
                />
              ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
              <span style={{ fontSize: 12, color: 'var(--c-94a3b8)' }}>HEX</span>
              <input
                value={hexDraft}
                onChange={(e) => setHexDraft(e.target.value)}
                style={{ flex: 1, minWidth: 0, height: 28, boxSizing: 'border-box', padding: '0 8px', background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.14)', borderRadius: 6, color: 'var(--c-f1f5f9)', fontFamily: mono, fontSize: 12 }}
              />
              <button
                type="button"
                onClick={() => {
                  if (/^#[0-9a-fA-F]{6}$/.test(hexDraft.trim())) setTagColor(t.id, hexDraft.trim());
                  setColorPop(null);
                }}
                style={{ height: 28, padding: '0 12px', background: 'var(--c-f97316)', border: 0, borderRadius: 6, color: '#FFFFFF', fontSize: 12, fontWeight: 700 }}
              >
                Save
              </button>
            </div>
          </div>
        );
      })()}

      {/* Thumbnail context menu */}
      {menu && menuItem && (
        <div
          style={{ ...panelStyle, position: 'fixed', zIndex: 60, width: 232, left: Math.min(menu.x, window.innerWidth - 480), top: Math.min(menu.y, window.innerHeight - 280) }}
          onClick={(e) => e.stopPropagation()}
        >
          {!isSeqItem(menuItem) && (
            <>
              <button type="button" style={menuRow(true)} onClick={() => { setMenu(null); void openVfxEdit(menuItem); }}>
                <Wand2 className="w-4 h-4" color="var(--d-blue)" />
                <span style={{ flex: 1 }}>Edit VFX</span>
              </button>
              <button type="button" style={menuRow()} onClick={() => { setMenu(null); void importToSpine(menuItem); }}>
                <Download className="w-4 h-4" color="var(--c-94a3b8)" />
                <span style={{ flex: 1 }}>Import to Spine</span>
              </button>
            </>
          )}
          <button
            type="button"
            style={menuRow()}
            onClick={() =>
              void revealItemFolder(isSeqItem(menuItem) ? menuItem.relPath : menuItem.asset.relPath)
            }
          >
            <FolderOpen className="w-4 h-4" color="var(--c-94a3b8)" />
            <span style={{ flex: 1 }}>Open in Explorer</span>
          </button>
          <button type="button" style={{ ...menuRow(menuSub), marginTop: 6 }} onClick={() => setMenuSub((v) => !v)}>
            <TagIcon className="w-4 h-4" color="var(--c-94a3b8)" />
            <span style={{ flex: 1 }}>Assign tag</span>
            <span style={{ fontSize: 11, color: 'var(--c-94a3b8)' }}>▸</span>
          </button>
          {!isSeqItem(menuItem) && (
            <button type="button" style={menuRow()} disabled={!!rerendering} onClick={() => void rerenderThumbnail(menuItem)}>
              <RotateCw className="w-4 h-4" color="var(--c-94a3b8)" />
              <span style={{ flex: 1 }}>Re-render thumbnail</span>
              {staleIds.has(menuItem.id) && <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--c-fcd34d)' }} />}
            </button>
          )}
          {menu.tagId && (
            <button
              type="button"
              style={{ ...menuRow(false, true), marginTop: 6 }}
              onClick={() => {
                setItemTag(menuItem.id, menu.tagId!, false);
                setMenu(null);
                clearChecked();
              }}
            >
              <X className="w-4 h-4" />
              <span style={{ flex: 1 }}>Remove from this tag</span>
            </button>
          )}
          {(data.items[menuItem.id]?.length ?? 0) > 0 && !menu.tagId && (
            <button
              type="button"
              style={{ ...menuRow(false, true), marginTop: 6 }}
              onClick={() => {
                clearItemTags(menuItem.id);
                setMenu(null);
              }}
            >
              <X className="w-4 h-4" />
              <span style={{ flex: 1 }}>Remove all tags</span>
            </button>
          )}
          {menuSub && (
            <div style={{ ...panelStyle, position: 'absolute', left: 238, top: 0, width: 200, maxHeight: 260, overflowY: 'auto' }}>
              {data.tags.length === 0 && <p style={{ padding: '6px 10px', fontSize: 12, color: 'var(--c-94a3b8)' }}>No tags yet.</p>}
              {data.tags.map((t) => {
                const on = data.items[menuItem.id]?.includes(t.id) ?? false;
                return (
                  <button key={t.id} type="button" style={menuRow()} onClick={() => setItemTag(menuItem.id, t.id, !on)}>
                    <span style={{ width: 12, flex: 'none' }}>{on && <Check className="w-3.5 h-3.5" color="var(--c-fb923c)" />}</span>
                    <span style={{ width: 9, height: 9, borderRadius: 3, background: t.color ?? 'var(--c-94a3b8)', flex: 'none' }} />
                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {folderMenu && (
        <div
          style={{ ...panelStyle, position: 'fixed', zIndex: 60, width: 226, left: Math.min(folderMenu.x, window.innerWidth - 240), top: Math.min(folderMenu.y, window.innerHeight - 240) }}
          onClick={(e) => e.stopPropagation()}
        >
          {(
            [
              ['Reveal in Explorer', <path key="a" d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 11v5M9.5 13.5 12 11l2.5 2.5" />, '', () => void revealInExplorer(folderMenu.path.split('/').filter(Boolean)), true],
              ['Rename', <path key="b" d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />, 'F2', () => setRenamingFolder({ path: folderMenu.path, draft: folderMenu.path.split('/').pop() ?? '' }), !!folderMenu.path],
              ['New subfolder', <path key="c" d="M12 5v14M5 12h14" />, '', () => doNewSubfolder(folderMenu.path), true],
              ['Copy path', <g key="d"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></g>, '', () => void copyFolderPath(folderMenu.path), true],
              ['Rescan this folder', <path key="e" d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5" />, '', () => root && void scan(root), true],
            ] as Array<[string, React.ReactNode, string, () => void, boolean]>
          )
            .filter(([, , , , show]) => show)
            .map(([lbl, icon, key, fn]) => (
              <button key={lbl} type="button" style={menuRow()} onClick={() => { fn(); setFolderMenu(null); }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--c-94a3b8)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}>{icon}</svg>
                <span style={{ flex: 1 }}>{lbl}</span>
                <span style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-94a3b8)', fontWeight: 400 }}>{key}</span>
              </button>
            ))}
          {folderMenu.path && (
            <button
              type="button"
              style={{ ...menuRow(false, true), marginTop: 6 }}
              onClick={() => {
                setDeletingFolder(folderMenu.path);
                setFolderMenu(null);
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--c-fca5a5)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}><path d="M3 6h18M8 6V4h8v2m-10 0 1 14h10l1-14" /></svg>
              <span style={{ flex: 1 }}>Delete…</span>
              <span style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-94a3b8)', fontWeight: 400 }}>Del</span>
            </button>
          )}
        </div>
      )}

      {spineImport && native && (
        <SpineImportDialog
          native={native}
          source={spineImport.source}
          fxName={spineImport.fxName}
          onClose={() => setSpineImport(null)}
          onRevealFile={(p) => void native.showItemInFolder(p)}
          onOpenFile={(p) => void native.openPath(p).then((ok) => !ok && showToast('Could not open the file. Is Spine installed?'))}
        />
      )}
      {packsOpen && (
        <PacksDialog
          rows={packRows}
          canExplore={!!native}
          home={home ? { name: home.name, path: homeAbs } : null}
          onChooseHome={() => void chooseHome()}
          onAddPack={home && native?.addPack && homeAbs ? () => setAddPackOpen(true) : undefined}
          renderCount={allItems.filter((it) => staleIds.has(it.id)).length}
          onRenderAll={() => {
            setPacksOpen(false);
            void rerenderMany(allItems.filter((it) => staleIds.has(it.id)));
          }}
          onClose={() => setPacksOpen(false)}
          onImport={() => void importPacks()}
          onDrop={(e) => void dropPacks(e)}
          onShow={(r) => {
            setFolder(r.name);
            setPacksOpen(false);
          }}
          onExplore={(r) => void revealInExplorer(r.name ? [r.name] : [])}
          onRemove={(r) => void removePack(r.handle)}
        />
      )}
      {addPackOpen && native && (
        <AddPackDialog
          native={native}
          homePath={homeAbs}
          onClose={() => setAddPackOpen(false)}
          onAdded={() => void rescanLibrary()}
          onUseInPlace={(h, dirs) => {
            setPacksOpen(false);
            if (!h) return void importPacks();
            void (async () => {
              const p = await (h as unknown as { requestPermission?(o: { mode: 'readwrite' }): Promise<string> }).requestPermission?.({ mode: 'readwrite' });
              if (p && p !== 'granted') return showToast(`Write permission for ${h.name} was not granted.`);
              await addPacks([h]);
              if (dirs?.length && onRenderMissing) onRenderMissing(h, dirs);
            })();
          }}
          onRenderMissing={
            onRenderMissing
              ? (name, dirs) => {
                  setPacksOpen(false);
                  void (async () => {
                    const h = homeRef.current ? await homeRef.current.getDirectoryHandle(name).catch(() => null) : null;
                    if (h) onRenderMissing(h, dirs);
                    else showToast(`Could not open ${name} to render its thumbnails.`);
                  })();
                }
              : undefined
          }
          onOpenJsonPreview={
            onOpenJsonPreview
              ? () => {
                  setAddPackOpen(false);
                  setPacksOpen(false);
                  onOpenJsonPreview();
                }
              : undefined
          }
        />
      )}
      {packCandidates && (
        <PackPickDialog
          from={packCandidates.from}
          list={packCandidates.list}
          onCancel={() => setPackCandidates(null)}
          onImport={(dirs) => {
            setPackCandidates(null);
            void addPacks(dirs);
          }}
        />
      )}

      {deletingFolder &&
        (() => {
          const rel = deletingFolder.split('/').filter(Boolean);
          const name = rel[rel.length - 1] ?? deletingFolder;
          const items = itemsUnder(deletingFolder);
          const spineItems = items.filter((it) => !isSeqItem(it)) as LibraryItem[];
          const spineFiles = new Set(spineItems.map((it) => `${it.asset.relPath.join('/')}/${it.asset.skeletonFile}`)).size;
          const seqCount = items.length - spineItems.length;
          let subfolders = 0;
          const findNode = (n: TreeNode): TreeNode | null => (n.path === deletingFolder ? n : n.children.map(findNode).find(Boolean) ?? null);
          const countDesc = (n: TreeNode) => n.children.forEach((c) => { subfolders++; countDesc(c); });
          const node = findNode(tree);
          if (node) countDesc(node);
          const recycle = !!(native && absOf(rel));
          const stat = (label: string, value: string) => (
            <div style={{ padding: '8px 10px', borderRadius: 8, background: 'var(--d-bg)', border: '1px solid var(--d-line)' }}>
              <div style={{ fontSize: 11, color: 'var(--d-ink2)' }}>{label}</div>
              <div style={{ fontFamily: mono, fontSize: 13 }}>{value}</div>
            </div>
          );
          return (
            <div className="fixed inset-0 z-50 flex items-center justify-center" style={{ background: 'rgba(10,14,21,.45)' }} onClick={() => setDeletingFolder(null)}>
              <div
                role="dialog"
                aria-label={`Delete folder ${name}`}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.key === 'Escape' && setDeletingFolder(null)}
                style={{ width: 540, maxWidth: 'calc(100vw - 48px)', boxSizing: 'border-box', borderRadius: 12, overflow: 'hidden', background: 'var(--d-surface)', border: '1px solid var(--d-line)', boxShadow: 'var(--d-shadow)', display: 'flex', flexDirection: 'column', fontFamily: "'Outfit', system-ui, sans-serif", fontSize: 13, color: 'var(--d-ink)', animation: 'fx2-in .22s ease-out' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '20px 22px', borderBottom: '1px solid var(--d-line)' }}>
                  <span style={{ flex: 'none', width: 40, height: 40, borderRadius: 10, background: 'color-mix(in srgb, var(--d-red) 14%, transparent)', color: 'var(--d-red)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m-10 0 1 14h10l1-14" /></svg>
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: 18, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Delete folder “{name}”?</div>
                    <div style={{ fontSize: 12, color: 'var(--d-ink2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={absOf(rel) ?? [rootName, ...rel].join('/')}>
                      {spineItems.length.toLocaleString()} FX · <span style={{ fontFamily: mono }}>{absOf(rel) ?? [rootName, ...rel].join('/')}</span>
                    </div>
                  </div>
                  <button type="button" className="fx2-btn icon" aria-label="Close" style={{ border: 0 }} onClick={() => setDeletingFolder(null)}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
                  </button>
                </div>
                <div style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div style={{ lineHeight: 1.55, color: 'var(--d-ink2)' }}>
                    {recycle ? (
                      <>
                        The folder and its files go to the <b style={{ color: 'var(--d-ink)' }}>Recycle Bin</b>, so you can bring them back from there.
                        {deleteRemoveTags ? ' Their tags are removed from the library.' : ' Their tags stay in the library file and come back with them.'}
                      </>
                    ) : (
                      <>
                        The folder and everything inside it is <b style={{ color: 'var(--d-ink)' }}>deleted permanently</b>.
                      </>
                    )}
                  </div>
                  {!recycle && (
                    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '10px 12px', borderRadius: 8, background: 'color-mix(in srgb, var(--d-yellow) 16%, transparent)', fontSize: 12, lineHeight: 1.45 }}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--d-orange)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none', marginTop: 1 }} aria-hidden="true"><path d="M12 3 2 21h20zM12 10v5M12 18v.5" /></svg>
                      <span>This folder has no Explorer path, so it cannot go to the Recycle Bin. Open the library in the desktop app to delete it safely.</span>
                    </div>
                  )}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8 }}>
                    {stat('Thumbnail', String(spineItems.length))}
                    {stat('Spine files / PNG seq', `${spineFiles} / ${seqCount}`)}
                    {stat('Subfolders', String(subfolders))}
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--d-ink2)', cursor: 'pointer' }}>
                    <input type="checkbox" checked={deleteRemoveTags} onChange={(e) => setDeleteRemoveTags(e.target.checked)} style={{ position: 'absolute', opacity: 0, width: 0, height: 0 }} />
                    <span style={{ flex: 'none', width: 16, height: 16, boxSizing: 'border-box', borderRadius: 4, background: deleteRemoveTags ? 'var(--d-blue)' : 'transparent', border: deleteRemoveTags ? 0 : '1.5px solid var(--d-ink3)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      {deleteRemoveTags && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7" /></svg>}
                    </span>
                    {items.length === 1 ? 'Remove tags assigned to this item from the library' : `Remove tags assigned to these ${items.length} items from the library`}
                  </label>
                </div>
                <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', padding: '14px 22px', background: 'var(--d-bg)', borderTop: '1px solid var(--d-line)' }}>
                  <button type="button" className="fx2-btn" style={{ height: 36, padding: '0 16px' }} onClick={() => setDeletingFolder(null)}>
                    Cancel
                  </button>
                  <button type="button" className="fx2-btn" autoFocus onClick={() => void doDeleteFolder(deletingFolder)} style={{ height: 36, padding: '0 16px', background: 'var(--d-red)', borderColor: 'var(--d-red)', color: '#fff', gap: 7 }}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m-10 0 1 14h10l1-14" /></svg>
                    {recycle ? 'Move to Recycle Bin' : 'Delete permanently'}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {tagMenu && (() => {
        const t = data.tags.find((x) => x.id === tagMenu.id);
        const real = !!t;
        const name = t?.name ?? 'Untagged';
        const ids = shownItems.filter((it) => (real ? data.items[it.id]?.includes(tagMenu.id) : !data.items[it.id]?.length)).map((it) => it.id);
        const row = (label: string, icon: React.ReactNode, onClick: (e: React.MouseEvent) => void, opts: { danger?: boolean; disabled?: boolean; hint?: string } = {}) => (
          <button type="button" disabled={opts.disabled} style={{ ...menuRow(false, opts.danger), opacity: opts.disabled ? 0.45 : 1 }} onClick={onClick}>
            {icon}
            <span style={{ flex: 1 }}>{label}</span>
            {opts.hint && <span style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-64748b)' }}>{opts.hint}</span>}
          </button>
        );
        return (
          <div role="menu" aria-label={`Tag ${name}`} onClick={(e) => e.stopPropagation()} style={{ ...panelStyle, position: 'fixed', zIndex: 60, width: 236, left: tagMenu.x, top: tagMenu.y, maxHeight: `calc(100vh - ${tagMenu.y + 8}px)`, overflowY: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 10px 8px', fontSize: 12, color: 'var(--c-94a3b8)', borderBottom: '1px solid rgba(var(--ov),.08)', marginBottom: 4 }}>
              <span style={{ width: 9, height: 9, borderRadius: 3, background: t?.color ?? 'var(--c-64748b)' }} />
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 700, color: 'var(--c-e2e8f0)' }}>{name}</span>
              <span style={{ fontFamily: mono }}>{ids.length}</span>
            </div>
            {real && row('Rename', <Pencil className="w-4 h-4" color="var(--c-94a3b8)" />, () => { setTagMenu(null); setLeftCollapsed(false); setLeftMode('tags'); setRenamingTag(tagMenu.id); }, { hint: 'dbl-click' })}
            {real && row('Change color', <span style={{ width: 16, height: 16, borderRadius: 5, background: t!.color ?? 'var(--c-94a3b8)', border: '1px solid rgba(var(--ov),.35)', flex: 'none' }} />, (e) => { setTagMenu(null); openColor(e, tagMenu.id, t!.color ?? 'var(--c-94a3b8)'); })}
            {row('Show only this tag', <TagIcon className="w-4 h-4" color="var(--c-94a3b8)" />, () => { setTagMenu(null); setTagFilter(new Set([tagMenu.id])); setTagView('selected'); })}
            {row(`Select its items`, <Check className="w-4 h-4" color="var(--c-94a3b8)" />, () => { setTagMenu(null); setChecked(new Set(ids)); }, { disabled: ids.length === 0, hint: String(ids.length) })}
            {row('Move its items to Library', <FolderOpen className="w-4 h-4" color="var(--c-94a3b8)" />, () => { setTagMenu(null); setMoveAsk(ids); }, { disabled: ids.length === 0 })}
            {real && (tagGroups.length > 0) && (
              <>
                <div style={{ height: 1, background: 'rgba(var(--ov),.08)', margin: '4px 0' }} />
                <div style={{ padding: '4px 10px 2px', fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--c-64748b)' }}>Move to folder</div>
                <div>
                  {[...tagGroups.map((g) => ({ id: g.id as string | null, name: g.name, color: g.color ?? 'var(--c-94a3b8)' })), { id: null, name: 'No folder', color: 'var(--c-64748b)' }].map((g) => {
                    const here = (t!.group ?? null) === g.id;
                    return (
                      <button key={g.id ?? 'none'} type="button" disabled={here} style={{ ...menuRow(), opacity: here ? 0.5 : 1 }} onClick={() => { setTagMenu(null); moveTag(t!.id, g.id); if (g.id) setOpenGroups((cur) => new Set(cur).add(g.id!)); showToast(`Tag “${t!.name}” moved to ${g.id ? g.name : 'no folder'}.`); }}>
                        {g.id ? <FolderIcon className="w-4 h-4" color={g.color} /> : <X className="w-4 h-4" color="var(--c-64748b)" />}
                        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.name}</span>
                        {here && <Check className="w-3.5 h-3.5" color="var(--c-94a3b8)" />}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            {real && <div style={{ height: 1, background: 'rgba(var(--ov),.08)', margin: '4px 0' }} />}
            {real && row('Delete tag', <Trash2 className="w-4 h-4" color="var(--c-fca5a5)" />, () => { setTagMenu(null); setDeletingTag(tagMenu.id); }, { danger: true })}
          </div>
        );
      })()}

      {groupMenu && (() => {
        const g = groupById.get(groupMenu.id);
        if (!g) return null;
        const inside = data.tags.filter((t) => t.group === g.id);
        const insideSet = new Set(inside.map((t) => t.id));
        const ids = shownItems.filter((it) => data.items[it.id]?.some((id) => insideSet.has(id))).map((it) => it.id);
        const idx = tagGroups.findIndex((x) => x.id === g.id);
        const moveGroup = (d: number) => {
          const cur = dataRef.current;
          const list = [...(cur.tagGroups ?? [])];
          const a = list.findIndex((x) => x.id === g.id);
          const b = a + d;
          if (a < 0 || b < 0 || b >= list.length) return;
          [list[a], list[b]] = [list[b], list[a]];
          commitData({ ...cur, tagGroups: list });
        };
        const row = (label: string, icon: React.ReactNode, onClick: (e: React.MouseEvent) => void, opts: { danger?: boolean; disabled?: boolean; hint?: string } = {}) => (
          <button type="button" disabled={opts.disabled} style={{ ...menuRow(false, opts.danger), opacity: opts.disabled ? 0.45 : 1 }} onClick={onClick}>
            {icon}
            <span style={{ flex: 1 }}>{label}</span>
            {opts.hint && <span style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-64748b)' }}>{opts.hint}</span>}
          </button>
        );
        return (
          <div role="menu" aria-label={`Folder ${g.name}`} onClick={(e) => e.stopPropagation()} style={{ ...panelStyle, position: 'fixed', zIndex: 60, width: 236, left: groupMenu.x, top: groupMenu.y, maxHeight: `calc(100vh - ${groupMenu.y + 8}px)`, overflowY: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 10px 8px', fontSize: 12, color: 'var(--c-94a3b8)', borderBottom: '1px solid rgba(var(--ov),.08)', marginBottom: 4 }}>
              <FolderIcon className="w-3.5 h-3.5" color={g.color ?? 'var(--c-94a3b8)'} />
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 700, color: 'var(--c-e2e8f0)' }}>{g.name}</span>
              <span style={{ fontFamily: mono }}>{inside.length} tags</span>
            </div>
            {row('New tag in this folder', <Plus className="w-4 h-4" color="var(--c-94a3b8)" />, () => { setGroupMenu(null); setLeftCollapsed(false); setLeftMode('tags'); setOpenGroups((cur) => new Set(cur).add(g.id)); setNewTagGroup(g.id); setNewTagName(''); setNewTagOpen(true); })}
            {row('Rename', <Pencil className="w-4 h-4" color="var(--c-94a3b8)" />, () => { setGroupMenu(null); setLeftCollapsed(false); setLeftMode('tags'); setRenamingGroup(g.id); }, { hint: 'dbl-click' })}
            {row('Change color', <span style={{ width: 16, height: 16, borderRadius: 5, background: g.color ?? 'var(--c-94a3b8)', border: '1px solid rgba(var(--ov),.35)', flex: 'none' }} />, (e) => { setGroupMenu(null); openColor(e, `group:${g.id}`, g.color ?? 'var(--c-94a3b8)'); })}
            {row('Move up', <ChevronDown className="w-4 h-4" color="var(--c-94a3b8)" style={{ transform: 'rotate(180deg)' }} />, () => moveGroup(-1), { disabled: idx <= 0 })}
            {row('Move down', <ChevronDown className="w-4 h-4" color="var(--c-94a3b8)" />, () => moveGroup(1), { disabled: idx < 0 || idx >= tagGroups.length - 1 })}
            {row('Show only this folder', <TagIcon className="w-4 h-4" color="var(--c-94a3b8)" />, () => { setGroupMenu(null); setTagFilter(new Set(inside.map((t) => t.id))); setTagView('selected'); }, { disabled: inside.length === 0 })}
            {row('Select its items', <Check className="w-4 h-4" color="var(--c-94a3b8)" />, () => { setGroupMenu(null); setChecked(new Set(ids)); }, { disabled: ids.length === 0, hint: String(ids.length) })}
            <div style={{ height: 1, background: 'rgba(var(--ov),.08)', margin: '4px 0' }} />
            {row('Delete folder', <Trash2 className="w-4 h-4" color="var(--c-fca5a5)" />, () => { setGroupMenu(null); setDeletingGroup(g.id); }, { danger: true })}
          </div>
        );
      })()}

      {deletingGroup && (() => {
        const g = groupById.get(deletingGroup);
        if (!g) return null;
        const inside = data.tags.filter((t) => t.group === g.id);
        const insideSet = new Set(inside.map((t) => t.id));
        const n = Object.values(data.items).filter((v) => v.some((id) => insideSet.has(id))).length;
        const btn: React.CSSProperties = { height: 34, padding: '0 14px', borderRadius: 8, fontSize: 13, fontWeight: 600 };
        const done = (withTags: boolean) => {
          deleteGroup(g.id, withTags);
          if (withTags) setTagFilter((cur) => new Set([...cur].filter((id) => !insideSet.has(id))));
          setDeletingGroup(null);
          showToast(withTags ? `Folder “${g.name}” and its ${inside.length} tags deleted.` : `Folder “${g.name}” deleted; its tags moved out.`);
        };
        return (
          <div onClick={() => setDeletingGroup(null)} style={{ position: 'fixed', inset: 0, zIndex: 70, background: 'rgba(0,0,0,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <div role="dialog" aria-label="Delete folder" onClick={(e) => e.stopPropagation()} style={{ ...panelStyle, width: 440, padding: 20 }}>
              <div style={{ fontFamily: "'Outfit', sans-serif", fontSize: 17, fontWeight: 600, marginBottom: 8 }}>Delete folder “{g.name}”?</div>
              <p style={{ fontSize: 13, color: 'var(--c-cbd5e1)', lineHeight: 1.5 }}>
                It holds {inside.length} tag{inside.length === 1 ? '' : 's'} used by {n} item{n === 1 ? '' : 's'}. Keep the tags (they move out of the folder) or delete them too. No file is deleted.
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
                <button type="button" onClick={() => setDeletingGroup(null)} style={{ ...btn, background: 'transparent', border: '1px solid rgba(var(--ov),.2)', color: 'var(--c-e2e8f0)' }}>
                  Cancel
                </button>
                <button type="button" autoFocus onClick={() => done(false)} style={{ ...btn, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.2)', color: 'var(--c-f1f5f9)' }}>
                  Keep tags
                </button>
                <button type="button" onClick={() => done(true)} style={{ ...btn, background: 'var(--c-dc2626)', border: 0, color: '#fff', fontWeight: 700 }}>
                  Delete tags too
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {deletingTag && (() => {
        const t = data.tags.find((x) => x.id === deletingTag);
        if (!t) return null;
        const n = Object.values(data.items).filter((v) => v.includes(t.id)).length;
        return (
          <div onClick={() => setDeletingTag(null)} style={{ position: 'fixed', inset: 0, zIndex: 70, background: 'rgba(0,0,0,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <div role="dialog" aria-label="Delete tag" onClick={(e) => e.stopPropagation()} style={{ ...panelStyle, width: 400, padding: 20 }}>
              <div style={{ fontFamily: "'Outfit', sans-serif", fontSize: 17, fontWeight: 600, marginBottom: 8 }}>Delete tag “{t.name}”?</div>
              <p style={{ fontSize: 13, color: 'var(--c-cbd5e1)', lineHeight: 1.5 }}>
                {n === 0 ? 'No item uses this tag.' : `${n} item${n > 1 ? 's' : ''} lose${n > 1 ? '' : 's'} this tag.`} No file is deleted.
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
                <button type="button" onClick={() => setDeletingTag(null)} style={{ height: 34, padding: '0 16px', background: 'transparent', border: '1px solid rgba(var(--ov),.2)', borderRadius: 8, color: 'var(--c-e2e8f0)', fontSize: 13, fontWeight: 600 }}>
                  Cancel
                </button>
                <button
                  type="button"
                  autoFocus
                  onClick={() => {
                    deleteTag(t.id);
                    setTagFilter((cur) => {
                      const next = new Set(cur);
                      next.delete(t.id);
                      return next;
                    });
                    setDeletingTag(null);
                    showToast(`Tag “${t.name}” deleted.`);
                  }}
                  style={{ height: 34, padding: '0 16px', background: 'var(--c-dc2626)', border: 0, borderRadius: 8, color: '#fff', fontSize: 13, fontWeight: 700 }}
                >
                  Delete tag
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {moveAsk && (() => {
        const plan = planMove(moveAsk);
        const byDest = new Map<string, number>();
        for (const f of plan.folders) byDest.set(f.dst.join('/'), (byDest.get(f.dst.join('/')) ?? 0) + 1);
        for (const q of plan.seqs) {
          const k = (q.item.seq.frames.length > 1 ? q.dst.slice(0, -1) : q.dst).join('/');
          byDest.set(k, (byDest.get(k) ?? 0) + 1);
        }
        const extra = plan.folders.reduce((a, f) => a + f.extra, 0);
        const total = plan.folders.length + plan.seqs.length;
        return (
          <div onClick={() => setMoveAsk(null)} style={{ position: 'fixed', inset: 0, zIndex: 70, background: 'rgba(0,0,0,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <div role="dialog" aria-label="Move to Library" onClick={(e) => e.stopPropagation()} style={{ ...panelStyle, width: 460, padding: 20 }}>
              <div style={{ fontFamily: "'Outfit', sans-serif", fontSize: 17, fontWeight: 600, marginBottom: 6 }}>Move to Library</div>
              <p style={{ fontSize: 13, color: 'var(--c-cbd5e1)', lineHeight: 1.5, marginBottom: 10 }}>
                {total === 0
                  ? 'Nothing to move: the selected items are already sorted.'
                  : <>Moves the files on disk into <code>{rootName}/Library/&lt;tag&gt;/</code> (first tag of each item). Tags and names are kept.</>}
              </p>
              {total > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 180, overflowY: 'auto', padding: 10, background: 'var(--c-0e1117)', border: '1px solid rgba(var(--ov),.08)', borderRadius: 8, fontSize: 12 }}>
                  {[...byDest.entries()].map(([k, n]) => (
                    <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                      <span style={{ fontFamily: mono, color: 'var(--c-e2e8f0)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k}/</span>
                      <span style={{ color: 'var(--c-94a3b8)', flex: 'none' }}>{n} item{n > 1 ? 's' : ''}</span>
                    </div>
                  ))}
                </div>
              )}
              <ul style={{ margin: '10px 0 0', paddingLeft: 18, fontSize: 12, color: 'var(--c-94a3b8)', lineHeight: 1.6 }}>
                {plan.folders.length > 0 && <li>{plan.folders.length} skeleton folder{plan.folders.length > 1 ? 's move' : ' moves'} whole (all animations and <code>_thumbs</code>){extra > 0 ? `: ${extra} other animation${extra > 1 ? 's come' : ' comes'} along` : ''}.</li>}
                {plan.seqs.some((q) => q.item.seq.frames.length > 1) && <li>Each sequence gets its own folder named after it.</li>}
                {plan.skipped.length > 0 && <li title={plan.skipped.join('\n')}>{plan.skipped.length} skipped (already sorted or not movable).</li>}
              </ul>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
                <button type="button" onClick={() => setMoveAsk(null)} style={{ height: 34, padding: '0 16px', background: 'transparent', border: '1px solid rgba(var(--ov),.2)', borderRadius: 8, color: 'var(--c-e2e8f0)', fontSize: 13, fontWeight: 600 }}>
                  Cancel
                </button>
                <button type="button" autoFocus disabled={total === 0} onClick={() => void doMove(moveAsk)} style={{ height: 34, padding: '0 16px', background: total === 0 ? 'var(--c-475569)' : 'var(--c-f97316)', border: 0, borderRadius: 8, color: 'var(--c-0b0d11)', fontSize: 13, fontWeight: 700 }}>
                  Move {total} to Library
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {moving && (
        <div role="status" style={{ ...panelStyle, position: 'fixed', bottom: 44, right: 24, zIndex: 65, padding: '10px 14px', fontSize: 12, display: 'flex', alignItems: 'center', gap: 10, maxWidth: 420 }}>
          <RefreshCw className="w-3.5 h-3.5 animate-spin" color="var(--c-fb923c)" />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{moving}</span>
        </div>
      )}

      {vfxEdit && root && (
        <VfxEditScreen
          key={vfxEdit.item.asset.assetId + vfxEdit.item.asset.skeletonFile}
          item={vfxEdit.item}
          images={vfxEdit.images}
          kindLabel={rootName || kindLabel}
          isActive={isActive}
          folderAssets={(() => {
            const parent = vfxEdit.item.asset.relPath.slice(0, -1).join('/');
            const n = vfxEdit.item.asset.relPath.length;
            return assets.filter((a) => a.relPath.length === n && a.relPath.slice(0, -1).join('/') === parent);
          })()}
          onBack={() => setVfxEdit(null)}
          onReveal={(rel, file) => void revealInExplorer(rel, file)}
          onEditImage={(seq) => {
            const it = vfxEdit.item;
            setVfxEdit(null);
            void openSplit(it).then(() => {
              setActiveSeq(seq);
              setEditOpen(true);
            });
          }}
          onChanged={(msg, select) => {
            showToast(msg);
            if (select?.openLibrary) setVfxEdit(null);
            const src = vfxEdit.item.asset;
            const isNewFile = !!select && select.skeletonFile !== src.skeletonFile;
            const work = isNewFile ? renderNewSkeleton(src, select!.skeletonFile) : Promise.resolve();
            void work.then(() => scan(root)).then(() => {
              if (!select?.openLibrary) return;
              const want = [...select.asset.relPath, select.skeletonFile].join('/');
              setPendingSelect(want);
            });
          }}
        />
      )}

      {toast && (
        <div style={{ ...panelStyle, position: 'fixed', bottom: 44, left: '50%', transform: 'translateX(-50%)', zIndex: 60, padding: '8px 16px', fontSize: 12 }}>{toast}</div>
      )}

    </div>
  );
}

interface SectionProps {
  id: string;
  title: string;
  /** Name of the tag folder the tag sits in. */
  group?: string;
  color: string;
  items: AnyItem[];
  real: boolean;
  expanded: boolean;
  onToggleExpanded: () => void;
  onRename: (name: string) => string | null;
  onDelete: () => void;
  onDropItem?: (itemId: string) => void;
  renderCard: (item: AnyItem) => React.ReactNode;
  cols: number;
  cardW: number;
}

function Section({ title, group, color, items, real, expanded, onToggleExpanded, onRename, onDelete, onDropItem, renderCard, cols, cardW }: SectionProps) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const iconBtn: React.CSSProperties = { display: 'flex', padding: 5, background: 'transparent', border: 0, borderRadius: 6, color: 'var(--c-94a3b8)' };

  return (
    <div
      onDragOver={(e) => {
        if (onDropItem && e.dataTransfer.types.includes(DRAG_MIME)) {
          e.preventDefault();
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
      className="fx2-section"
      style={{ borderRadius: 12, outline: dragOver ? '2px dashed var(--d-blue)' : 'none', outlineOffset: 4 }}
    >
      <div className="fx2-sec" style={{ height: 30, marginBottom: 10, gap: 8 }}>
        <span className="fx2-dot" style={{ background: color }} />
        {group && <span style={{ fontFamily: "'Outfit', sans-serif", fontSize: 15, fontWeight: 400, color: 'var(--d-ink2)', whiteSpace: 'nowrap' }}>{group} /</span>}
        {real ? (
          <CardTitle
            value={title}
            editing={editing}
            onStart={() => setEditing(true)}
            onCommit={(n) => {
              const err = n.trim() === title ? null : onRename(n);
              if (!err) setEditing(false);
              return err;
            }}
            onCancel={() => setEditing(false)}
            fontFamily="'Outfit', sans-serif"
            fontSize={15}
            fontWeight={500}
            height={26}
            width={editing ? 160 : undefined}
            floatingError
            as="h3"
          />
        ) : (
          <h3 style={{ margin: 0, fontFamily: "'Outfit', sans-serif", fontWeight: 500, fontSize: 15 }}>{title}</h3>
        )}
        <small>{items.length}</small>
        {real && !editing && !confirming && (
          <span className="fx2-sec-tools" style={{ display: 'flex' }}>
            <button type="button" aria-label="Rename tag" style={iconBtn} onClick={() => setEditing(true)}>
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button type="button" aria-label="Delete tag" style={iconBtn} onClick={() => setConfirming(true)}>
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </span>
        )}
        {confirming && (
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--c-cbd5e1)' }}>
            Delete this tag? Files are kept.
            <button type="button" onClick={() => { setConfirming(false); onDelete(); }} style={{ padding: '2px 8px', borderRadius: 6, background: 'rgba(239,68,68,.2)', color: 'var(--c-fca5a5)', border: 0 }}>Delete</button>
            <button type="button" onClick={() => setConfirming(false)} style={{ padding: '2px 8px', borderRadius: 6, border: '1px solid rgba(var(--ov),.14)', background: 'transparent', color: 'var(--c-cbd5e1)' }}>Cancel</button>
          </span>
        )}
        {items.length > cols && (
          <button type="button" onClick={onToggleExpanded} style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 4, padding: '4px 8px', background: 'transparent', border: 0, borderRadius: 6, color: 'var(--d-blue)', fontSize: 12.5, fontWeight: 500 }}>
            {expanded ? 'Collapse' : `View all (${items.length})`}
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p style={{ fontSize: 12, color: 'var(--c-64748b)', padding: '8px 0' }}>{real ? 'Drag thumbnails here, or right-click a thumbnail to assign this tag.' : 'Empty.'}</p>
      ) : (
        // One full row when collapsed, every item when expanded; cards are sized to the columns so none is cut off.
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, ${cardW}px)`, gap: 12 }}>
          {(expanded ? items : items.slice(0, cols)).map((it) => renderCard(it))}
        </div>
      )}
    </div>
  );
}
