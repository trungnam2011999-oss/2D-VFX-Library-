import React, {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertCircle,
  Box,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  LayoutGrid,
  List,
  PanelLeftClose,
  Pause,
  Pencil,
  Pin,
  Play,
  Search,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  BundleThumbnailInfo,
  SpineBundleFiles,
  WorkspaceFileItem,
  WorkspaceFolderNode,
} from '../types/spine';
import { extractFilesFromDataTransfer } from '../utils/spineFileLoader';
import {
  buildSpineTransferEntries,
  clearCrossWindowDrag,
  consumeCrossWindowDragFiles,
  getCurrentWindowId,
  getForeignCrossWindowDrag,
  getForeignTransferIdFromDrop,
  SPINESTAGE_XWIN_DRAG_MIME,
  startCrossWindowDrag,
} from '../utils/crossWindowTransfer';
import { StudioSlider } from './StudioSlider';
import {
  buildFrameFilename,
  naturalSort,
  parseSequenceFilename,
} from '../vfxStudio/utils/fileSystemStream';

export const SPINESTAGE_DRAG_NODE_MIME = 'application/x-spinestage-node';
export const SPINESTAGE_DRAG_BUNDLE_MIME = 'application/x-spinestage-bundle';

let activeLocalSpineDrag: { type: 'folder' | 'file'; path: string } | null = null;

const FOLDER_VISIBLE_CHUNK = 80;

interface FolderExplorerSidebarProps {
  tree: WorkspaceFolderNode;
  bundles?: SpineBundleFiles[];
  activeBundleId: string;
  thumbnails: Record<string, BundleThumbnailInfo>;
  isGeneratingThumbnails?: boolean;
  onEnsureThumbnails?: (bundleIds: string[]) => void;
  onSelectBundle: (bundleId: string) => void;
  onOpenFolder: () => void;
  onOpenFiles: () => void;
  onCollapse: () => void;
  onMoveNode: (
    sourceType: 'folder' | 'file',
    sourcePath: string,
    targetFolderPath: string
  ) => void;
  onRenameNode: (
    targetType: 'folder' | 'file',
    targetPath: string,
    newName: string
  ) => void;
  onRenameFilesBatch?: (renames: Array<{ path: string; newName: string }>) => void;
  onDeleteNode: (targetType: 'folder' | 'file', targetPath: string) => void;
  onCreateFolder: (parentFolderPath: string) => string;
  onDropExternalFilesIntoFolder: (files: File[], targetFolderPath: string) => void;
  onSidebarDragActivity?: () => void;
  defaultFolderName?: string | null;
  onChooseDefaultFolder?: () => void;
  onOpenDefaultFolder?: () => void;
  onClearDefaultFolder?: () => void;
}

type TreeFilterMode = 'all' | 'spine-only';
type ExplorerViewMode = 'list' | 'large-thumbnails';
type DrawerBackdropMode = 'checker' | 'black' | 'gray' | 'white' | 'green';

interface HoveredSpineState {
  file: WorkspaceFileItem;
  rect: { top: number; left: number; right: number; bottom: number };
}

interface ContextMenuState {
  x: number;
  y: number;
  targetType: 'folder' | 'file';
  targetPath: string;
  targetName: string;
  bundleId?: string;
}

// Module-level lazy URL cache so scrolling back/forth or switching views never re-resolves blobs
const resolvedImageUrlCache = new Map<string, string>();

async function resolveFileUrl(file: WorkspaceFileItem): Promise<string | undefined> {
  if (file.url) return file.url;
  const cached = resolvedImageUrlCache.get(file.id);
  if (cached) return cached;
  if (!file.getUrl) return undefined;
  try {
    const url = await file.getUrl();
    if (url) resolvedImageUrlCache.set(file.id, url);
    return url;
  } catch {
    return undefined;
  }
}

const LazyFileImage: React.FC<{
  file: WorkspaceFileItem;
  alt: string;
  className?: string;
  fallback?: React.ReactNode;
}> = memo(({ file, alt, className, fallback }) => {
  const hostRef = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState<string | undefined>(
    () => file.url || resolvedImageUrlCache.get(file.id)
  );

  useEffect(() => {
    const direct = file.url || resolvedImageUrlCache.get(file.id);
    if (direct) {
      setSrc(direct);
      return;
    }
    if (!file.getUrl) {
      setSrc(undefined);
      return;
    }
    const el = hostRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      let cancelled = false;
      void resolveFileUrl(file).then((u) => {
        if (!cancelled && u) setSrc(u);
      });
      return () => {
        cancelled = true;
      };
    }

    let cancelled = false;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          obs.disconnect();
          void resolveFileUrl(file).then((u) => {
            if (!cancelled && u) setSrc(u);
          });
        }
      },
      { rootMargin: '180px' }
    );
    obs.observe(el);
    return () => {
      cancelled = true;
      obs.disconnect();
    };
  }, [file]);

  if (!src) {
    return (
      <span ref={hostRef} className="w-full h-full flex items-center justify-center">
        {fallback || <ImageIcon className="w-3.5 h-3.5 text-sky-400/75" />}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      draggable={false}
      className={className}
    />
  );
});

function collectFolderPaths(node: WorkspaceFolderNode, out: string[] = []): string[] {
  if (node.path) out.push(node.path);
  for (const sub of node.folders) {
    collectFolderPaths(sub, out);
  }
  return out;
}

interface FavoriteFolderEntry {
  path: string;
  name: string;
  addedAt: number;
}

const FAVORITE_FOLDERS_STORAGE_KEY = 'spinestage_explorer_favorite_folders_v1';

function loadFavoriteFolders(): FavoriteFolderEntry[] {
  try {
    const raw = localStorage.getItem(FAVORITE_FOLDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is FavoriteFolderEntry =>
        Boolean(item && typeof item.path === 'string' && item.path.trim() && typeof item.name === 'string')
    );
  } catch {
    return [];
  }
}

function saveFavoriteFolders(entries: FavoriteFolderEntry[]): void {
  try {
    localStorage.setItem(FAVORITE_FOLDERS_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // ignore storage errors
  }
}

function findFolderNodeByPath(
  node: WorkspaceFolderNode,
  targetPath: string
): WorkspaceFolderNode | null {
  if (!targetPath) return null;
  if (node.path === targetPath) return node;
  for (const sub of node.folders) {
    const found = findFolderNodeByPath(sub, targetPath);
    if (found) return found;
  }
  return null;
}

function getAncestorFolderPaths(folderPath: string): string[] {
  const parts = folderPath.split('/').filter(Boolean);
  const out: string[] = [];
  for (let i = 1; i <= parts.length; i += 1) {
    out.push(parts.slice(0, i).join('/'));
  }
  return out;
}

function collectSpineFiles(
  node: WorkspaceFolderNode,
  out: WorkspaceFileItem[] = []
): WorkspaceFileItem[] {
  for (const f of node.files) {
    if (f.bundleId) out.push(f);
  }
  for (const sub of node.folders) {
    collectSpineFiles(sub, out);
  }
  return out;
}

function findAncestorPathsForBundle(
  node: WorkspaceFolderNode,
  bundleId: string
): string[] | null {
  if (!bundleId) return null;
  if (node.files.some((f) => f.bundleId === bundleId)) {
    return node.path ? [node.path] : [];
  }
  for (const sub of node.folders) {
    const res = findAncestorPathsForBundle(sub, bundleId);
    if (res) {
      return node.path ? [node.path, ...res] : res;
    }
  }
  return null;
}

function filterNode(
  node: WorkspaceFolderNode,
  query: string,
  onlySpine: boolean
): WorkspaceFolderNode | null {
  if (onlySpine && node.skeletonCount === 0) {
    return null;
  }

  const folderNameMatches = query
    ? node.name.toLowerCase().includes(query)
    : false;

  const matchedFiles = node.files.filter((f) => {
    if (onlySpine && !f.bundleId) return false;
    if (!query) return true;
    return f.name.toLowerCase().includes(query) || f.path.toLowerCase().includes(query);
  });

  const matchedFolders: WorkspaceFolderNode[] = [];
  for (const sub of node.folders) {
    const subFiltered = filterNode(sub, folderNameMatches ? '' : query, onlySpine);
    if (subFiltered) {
      matchedFolders.push(subFiltered);
    }
  }

  if (matchedFiles.length === 0 && matchedFolders.length === 0 && !folderNameMatches) {
    return null;
  }

  if (onlySpine && matchedFiles.length === 0 && matchedFolders.length === 0) {
    return null;
  }

  return {
    ...node,
    folders: matchedFolders,
    files: matchedFiles,
  };
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface GroupedImageSequence {
  id: string;
  key: string;
  displayName: string;
  ext: string;
  folderPath: string;
  frames: WorkspaceFileItem[];
}

type LargeThumbEntry =
  | { type: 'file'; file: WorkspaceFileItem }
  | { type: 'sequence'; seq: GroupedImageSequence };

const groupedFilesWeakCache = new WeakMap<WorkspaceFileItem[], LargeThumbEntry[]>();

function groupFilesForLargeThumbnails(
  files: WorkspaceFileItem[],
  folderName: string
): LargeThumbEntry[] {
  const cached = groupedFilesWeakCache.get(files);
  if (cached) return cached;

  type BucketItem = {
    file: WorkspaceFileItem;
    frameNumber: number | null;
    displayName: string;
    ext: string;
  };
  const buckets = new Map<string, BucketItem[]>();

  for (const f of files) {
    if (f.kind !== 'image' || (!f.url && !f.getUrl)) continue;
    const parsed = parseSequenceFilename(f.name, folderName || 'sequence');
    const bucket = buckets.get(parsed.groupKey);
    const entry = {
      file: f,
      frameNumber: parsed.frameNumber,
      displayName: parsed.baseDisplayName,
      ext: parsed.extension,
    };
    if (bucket) bucket.push(entry);
    else buckets.set(parsed.groupKey, [entry]);
  }

  const seqGroups = new Map<string, GroupedImageSequence>();
  const seqFileIds = new Set<string>();

  for (const [key, items] of buckets.entries()) {
    if (items.length >= 2 && items.some((x) => x.frameNumber !== null)) {
      items.sort((a, b) => {
        if (
          a.frameNumber !== null &&
          b.frameNumber !== null &&
          a.frameNumber !== b.frameNumber
        ) {
          return a.frameNumber - b.frameNumber;
        }
        return naturalSort(a.file.name, b.file.name);
      });
      const first = items[0];
      seqGroups.set(key, {
        id: `seq-${first.file.folderPath}-${key}`,
        key,
        displayName: `${first.displayName}${first.ext}`,
        ext: first.ext,
        folderPath: first.file.folderPath,
        frames: items.map((x) => x.file),
      });
      for (const x of items) seqFileIds.add(x.file.id);
    }
  }

  const out: LargeThumbEntry[] = [];
  const emittedSeqKeys = new Set<string>();

  for (const f of files) {
    if (seqFileIds.has(f.id)) {
      const parsed = parseSequenceFilename(f.name, folderName || 'sequence');
      if (!emittedSeqKeys.has(parsed.groupKey)) {
        emittedSeqKeys.add(parsed.groupKey);
        const seq = seqGroups.get(parsed.groupKey);
        if (seq) out.push({ type: 'sequence', seq });
      }
      continue;
    }
    out.push({ type: 'file', file: f });
  }

  groupedFilesWeakCache.set(files, out);
  return out;
}

const GroupedSequenceTile: React.FC<{
  seq: GroupedImageSequence;
  isSelected: boolean;
  onSelect: (seq: GroupedImageSequence) => void;
  onHoverEnter: (seq: GroupedImageSequence, el: HTMLElement) => void;
  onHoverLeave: (seqId: string) => void;
  onRenameSequence?: (seq: GroupedImageSequence, newName: string) => void;
}> = memo(({ seq, isSelected, onSelect, onHoverEnter, onHoverLeave, onRenameSequence }) => {
  const [hovering, setHovering] = useState(false);
  const [frameIdx, setFrameIdx] = useState(0);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [activeUrl, setActiveUrl] = useState<string | undefined>(
    () => seq.frames[0]?.url || (seq.frames[0] ? resolvedImageUrlCache.get(seq.frames[0].id) : undefined)
  );

  useEffect(() => {
    if (!hovering || isRenaming || seq.frames.length <= 1) {
      setFrameIdx(0);
      return;
    }
    const id = window.setInterval(() => {
      setFrameIdx((prev) => (prev + 1) % seq.frames.length);
    }, 95);
    return () => window.clearInterval(id);
  }, [hovering, isRenaming, seq.frames.length]);

  const activeFrame = seq.frames[frameIdx] || seq.frames[0];

  useEffect(() => {
    if (!activeFrame) return;
    let cancelled = false;
    void resolveFileUrl(activeFrame).then((url) => {
      if (!cancelled && url) setActiveUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [activeFrame]);

  const commitSeqRename = () => {
    setIsRenaming(false);
    const trimmed = renameDraft.trim();
    if (trimmed && trimmed !== seq.displayName && onRenameSequence) {
      onRenameSequence(seq, trimmed);
    }
  };

  return (
    <div
      onClick={() => {
        if (!isRenaming) onSelect(seq);
      }}
      onMouseEnter={(e) => {
        if (isRenaming) return;
        setHovering(true);
        onHoverEnter(seq, e.currentTarget);
      }}
      onMouseLeave={() => {
        setHovering(false);
        onHoverLeave(seq.id);
      }}
      title={`${seq.displayName} (${seq.frames.length} frames)`}
      className={`group relative flex flex-col rounded-lg border p-1.5 text-left transition-all cursor-pointer ${
        isSelected
          ? 'bg-orange-500/15 border-orange-500/80 ring-1 ring-orange-500/40'
          : 'bg-[#171B24]/80 border-white/[0.08] hover:bg-[#1D222E] hover:border-white/25'
      }`}
    >
      <div className="relative aspect-square w-full rounded-md checkerboard-bg-sm border border-white/[0.06] overflow-hidden flex items-center justify-center">
        {activeUrl ? (
          <img
            src={activeUrl}
            alt={seq.displayName}
            loading="lazy"
            decoding="async"
            draggable={false}
            className="w-full h-full object-contain p-1.5"
          />
        ) : activeFrame ? (
          <LazyFileImage
            file={activeFrame}
            alt={seq.displayName}
            className="w-full h-full object-contain p-1.5"
            fallback={<Sparkles className="w-6 h-6 text-sky-400/60" />}
          />
        ) : (
          <Sparkles className="w-6 h-6 text-sky-400/60" />
        )}

        <span className="absolute top-1 left-1 px-1 py-0.5 text-[9px] font-mono leading-none rounded bg-[#0B0D11]/85 text-sky-300 border border-sky-400/25">
          SEQ
        </span>

        <span
          className={`absolute top-1 right-1 px-1 py-0.5 text-[9px] font-mono leading-none rounded border ${
            hovering || isSelected
              ? 'bg-orange-500/30 text-orange-100 border-orange-400/40'
              : 'bg-[#0B0D11]/80 text-slate-300 border-white/10'
          }`}
        >
          {hovering ? `${frameIdx + 1}/${seq.frames.length}` : `${seq.frames.length}f`}
        </span>
      </div>

      {isRenaming ? (
        <input
          type="text"
          autoFocus
          draggable={false}
          value={renameDraft}
          onChange={(e) => setRenameDraft(e.target.value)}
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={commitSeqRename}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') {
              commitSeqRename();
            } else if (e.key === 'Escape') {
              setIsRenaming(false);
            }
          }}
          className="mt-1.5 w-full min-w-0 px-1.5 py-0.5 text-xs bg-[#0B0D11] border border-orange-500 rounded text-white focus:outline-none select-text"
        />
      ) : (
        <span
          onDoubleClick={(e) => {
            if (!onRenameSequence) return;
            e.stopPropagation();
            onSelect(seq);
            setRenameDraft(seq.displayName);
            setIsRenaming(true);
          }}
          title={`${seq.displayName} (Double-click name to rename)`}
          className={`mt-1.5 w-full text-[11px] leading-tight font-medium text-center line-clamp-2 break-all px-0.5 cursor-text hover:underline decoration-dotted underline-offset-2 ${
            isSelected ? 'text-white' : 'text-slate-200'
          }`}
        >
          {seq.displayName}
        </span>
      )}
    </div>
  );
});

const HoveredSequenceCard: React.FC<{
  seq: GroupedImageSequence;
  rect: { top: number; left: number; right: number; bottom: number };
}> = ({ seq, rect }) => {
  const [frameIdx, setFrameIdx] = useState(0);
  const [activeUrl, setActiveUrl] = useState<string | undefined>(undefined);

  useEffect(() => {
    setFrameIdx(0);
    if (seq.frames.length <= 1) return;
    const id = window.setInterval(() => {
      setFrameIdx((prev) => (prev + 1) % seq.frames.length);
    }, 85);
    return () => window.clearInterval(id);
  }, [seq]);

  const activeFrame = seq.frames[frameIdx] || seq.frames[0];

  useEffect(() => {
    if (!activeFrame) return;
    let cancelled = false;
    void resolveFileUrl(activeFrame).then((url) => {
      if (!cancelled && url) setActiveUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [activeFrame]);

  return (
    <div
      style={{
        top: Math.max(
          12,
          Math.min(
            rect.top - 12,
            (typeof window !== 'undefined' ? window.innerHeight : 800) - 245
          )
        ),
        left: rect.right + 10,
      }}
      className="fixed z-50 w-52 rounded-xl border border-white/15 bg-[#11141B]/95 backdrop-blur-md shadow-2xl p-2.5 pointer-events-none"
    >
      <div className="relative aspect-square w-full rounded-lg checkerboard-bg-sm border border-white/[0.08] overflow-hidden flex items-center justify-center">
        {activeUrl && (
          <img
            src={activeUrl}
            alt={seq.displayName}
            className="w-full h-full object-contain p-2"
          />
        )}
        <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 text-[9px] font-mono bg-[#0B0D11]/85 text-orange-200 rounded border border-orange-500/30">
          {frameIdx + 1}/{seq.frames.length}
        </span>
      </div>
      <div className="mt-2 space-y-0.5">
        <p className="text-xs font-semibold text-white truncate">{seq.displayName}</p>
        <p className="text-[10px] font-mono text-slate-400 truncate">
          PNG Sequence · {seq.frames.length} frames
        </p>
      </div>
    </div>
  );
};

// Isolated Sequence Preview Drawer so 24fps ticks NEVER re-render the folder tree!
const QuickSequencePreviewDrawer: React.FC<{
  seq: GroupedImageSequence;
  drawerBackdrop: DrawerBackdropMode;
  onChangeBackdrop: (mode: DrawerBackdropMode) => void;
  onClose: () => void;
}> = memo(({ seq, drawerBackdrop, onChangeBackdrop, onClose }) => {
  const [seqFrameIdx, setSeqFrameIdx] = useState(0);
  const [seqPlaying, setSeqPlaying] = useState(true);
  const [seqFps, setSeqFps] = useState<12 | 24>(24);
  const [frameUrl, setFrameUrl] = useState<string | undefined>(undefined);
  const [previewImgMeta, setPreviewImgMeta] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    setSeqFrameIdx(0);
    setSeqPlaying(true);
    setPreviewImgMeta(null);
  }, [seq.id]);

  useEffect(() => {
    if (!seqPlaying || seq.frames.length <= 1) return;
    const id = window.setInterval(() => {
      setSeqFrameIdx((prev) => (prev + 1) % seq.frames.length);
    }, Math.round(1000 / seqFps));
    return () => window.clearInterval(id);
  }, [seq.frames.length, seqPlaying, seqFps]);

  const activeFrame = seq.frames[seqFrameIdx] || seq.frames[0];

  useEffect(() => {
    if (!activeFrame) return;
    let cancelled = false;
    void resolveFileUrl(activeFrame).then((url) => {
      if (!cancelled) setFrameUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [activeFrame]);

  return (
    <div
      onDragStart={(e) => e.preventDefault()}
      className="border-t border-white/[0.08] bg-[#0D1016] p-3 space-y-2 shrink-0 select-none"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex items-center gap-1.5">
          <span className="px-1 py-0.5 text-[9px] font-mono rounded bg-sky-500/20 text-sky-300 border border-sky-400/30 shrink-0">
            SEQ
          </span>
          <span
            className="text-[11px] font-medium text-slate-200 truncate"
            title={seq.displayName}
          >
            {seq.displayName}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {(
            [
              { id: 'checker', cls: 'bg-checkerboard-thumb', label: 'Checkerboard' },
              { id: 'black', cls: 'bg-[#07080B]', label: 'Black' },
              { id: 'gray', cls: 'bg-[#4B5563]', label: 'Gray' },
              { id: 'white', cls: 'bg-[#F3F4F6]', label: 'White' },
              { id: 'green', cls: 'bg-[#15803D]', label: 'Chroma Green' },
            ] as const
          ).map((bg) => (
            <button
              key={bg.id}
              type="button"
              onClick={() => onChangeBackdrop(bg.id)}
              title={`${bg.label} background`}
              className={`w-3.5 h-3.5 rounded-sm border ${bg.cls} ${
                drawerBackdrop === bg.id
                  ? 'border-orange-400 ring-1 ring-orange-400'
                  : 'border-white/20 hover:border-white/50'
              }`}
            />
          ))}
          <button
            type="button"
            onClick={onClose}
            className="p-0.5 text-slate-500 hover:text-slate-200 shrink-0 ml-0.5"
            aria-label="Close sequence preview"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div
        className={`relative rounded border border-white/[0.08] h-36 flex items-center justify-center overflow-hidden p-2 ${
          drawerBackdrop === 'black'
            ? 'bg-[#07080B]'
            : drawerBackdrop === 'gray'
              ? 'bg-[#4B5563]'
              : drawerBackdrop === 'white'
                ? 'bg-[#F3F4F6]'
                : drawerBackdrop === 'green'
                  ? 'bg-[#15803D]'
                  : 'checkerboard-bg-sm'
        }`}
      >
        {frameUrl && (
          <img
            src={frameUrl}
            alt={activeFrame?.name || seq.displayName}
            onLoad={(e) => {
              const img = e.currentTarget;
              setPreviewImgMeta({
                w: img.naturalWidth,
                h: img.naturalHeight,
              });
            }}
            className="max-w-full max-h-full object-contain"
          />
        )}
        <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 text-[9px] font-mono bg-[#0B0D11]/85 text-slate-200 rounded border border-white/10">
          {seqFrameIdx + 1}/{seq.frames.length}
        </span>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setSeqPlaying(false);
            setSeqFrameIdx(
              (i) => (i - 1 + seq.frames.length) % seq.frames.length
            );
          }}
          title="Previous frame"
          className="p-1 text-slate-300 hover:text-white hover:bg-white/10 rounded"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setSeqPlaying((p) => !p)}
          title={seqPlaying ? 'Pause' : 'Play'}
          className="p-1 bg-orange-500 hover:bg-orange-400 text-white rounded"
        >
          {seqPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
        </button>
        <button
          type="button"
          onClick={() => {
            setSeqPlaying(false);
            setSeqFrameIdx((i) => (i + 1) % seq.frames.length);
          }}
          title="Next frame"
          className="p-1 text-slate-300 hover:text-white hover:bg-white/10 rounded"
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
        <StudioSlider
          variant="spine"
          layout="inline"
          compact
          value={Math.min(seqFrameIdx, Math.max(0, seq.frames.length - 1)) + 1}
          min={1}
          max={Math.max(1, seq.frames.length)}
          inputWidthClass="w-9"
          ariaLabel="Sequence frame"
          onChange={(val) => {
            setSeqPlaying(false);
            setSeqFrameIdx(Math.max(0, Math.min(seq.frames.length - 1, val - 1)));
          }}
        />
        <button
          type="button"
          onClick={() => setSeqFps((f) => (f === 24 ? 12 : 24))}
          className="px-1.5 py-0.5 text-[10px] font-mono bg-[#171B24] border border-white/10 rounded text-slate-300 hover:text-white shrink-0"
        >
          {seqFps}fps
        </button>
      </div>

      <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
        <span className="truncate">{activeFrame?.name}</span>
        {previewImgMeta && (
          <span className="shrink-0">
            {previewImgMeta.w}×{previewImgMeta.h}px
          </span>
        )}
      </div>
    </div>
  );
});

const QuickFilePreviewDrawer: React.FC<{
  file: WorkspaceFileItem;
  drawerBackdrop: DrawerBackdropMode;
  onChangeBackdrop: (mode: DrawerBackdropMode) => void;
  onClose: () => void;
}> = memo(({ file, drawerBackdrop, onChangeBackdrop, onClose }) => {
  const [imgUrl, setImgUrl] = useState<string | undefined>(undefined);
  const [previewText, setPreviewText] = useState('');
  const [previewImgMeta, setPreviewImgMeta] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setPreviewImgMeta(null);
    setPreviewText('');
    setImgUrl(undefined);

    if (file.kind === 'image') {
      void resolveFileUrl(file).then((u) => {
        if (!cancelled) setImgUrl(u);
      });
    }
    if (file.getTextPreview) {
      void file
        .getTextPreview()
        .then((txt) => {
          if (!cancelled) setPreviewText(txt.slice(0, 4000));
        })
        .catch(() => {
          if (!cancelled) setPreviewText('Unable to read file contents.');
        });
    }
    return () => {
      cancelled = true;
    };
  }, [file]);

  return (
    <div
      onDragStart={(e) => e.preventDefault()}
      className="border-t border-white/[0.08] bg-[#0D1016] p-3 space-y-2 shrink-0 select-none"
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className="text-[11px] font-medium text-slate-200 truncate"
          title={file.path}
        >
          {file.name}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          {file.kind === 'image' &&
            (
              [
                { id: 'checker', cls: 'bg-checkerboard-thumb', label: 'Checkerboard' },
                { id: 'black', cls: 'bg-[#07080B]', label: 'Black' },
                { id: 'gray', cls: 'bg-[#4B5563]', label: 'Gray' },
                { id: 'white', cls: 'bg-[#F3F4F6]', label: 'White' },
                { id: 'green', cls: 'bg-[#15803D]', label: 'Chroma Green' },
              ] as const
            ).map((bg) => (
              <button
                key={bg.id}
                type="button"
                onClick={() => onChangeBackdrop(bg.id)}
                title={`${bg.label} background`}
                className={`w-3.5 h-3.5 rounded-sm border ${bg.cls} ${
                  drawerBackdrop === bg.id
                    ? 'border-orange-400 ring-1 ring-orange-400'
                    : 'border-white/20 hover:border-white/50'
                }`}
              />
            ))}
          <button
            type="button"
            onClick={onClose}
            className="p-0.5 text-slate-500 hover:text-slate-200 ml-0.5"
            aria-label="Close file preview"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {file.kind === 'image' && imgUrl && (
        <div className="space-y-1.5">
          <div
            className={`rounded border border-white/[0.08] h-32 flex items-center justify-center overflow-hidden p-1.5 ${
              drawerBackdrop === 'black'
                ? 'bg-[#07080B]'
                : drawerBackdrop === 'gray'
                  ? 'bg-[#4B5563]'
                  : drawerBackdrop === 'white'
                    ? 'bg-[#F3F4F6]'
                    : drawerBackdrop === 'green'
                      ? 'bg-[#15803D]'
                      : 'checkerboard-bg-sm'
            }`}
          >
            <img
              src={imgUrl}
              alt={file.name}
              onLoad={(e) => {
                const img = e.currentTarget;
                setPreviewImgMeta({
                  w: img.naturalWidth,
                  h: img.naturalHeight,
                });
              }}
              className="max-w-full max-h-full object-contain"
            />
          </div>
          {previewImgMeta && (
            <p className="text-[10px] font-mono text-slate-400">
              {previewImgMeta.w} × {previewImgMeta.h} px
            </p>
          )}
        </div>
      )}

      {previewText && (
        <pre className="text-[10px] font-mono text-slate-300 bg-[#080A0E] border border-white/[0.06] rounded p-2 max-h-36 overflow-auto whitespace-pre-wrap break-all leading-relaxed">
          {previewText}
        </pre>
      )}
    </div>
  );
});

export const FolderExplorerSidebar: React.FC<FolderExplorerSidebarProps> = ({
  tree,
  bundles = [],
  activeBundleId,
  thumbnails,
  isGeneratingThumbnails = false,
  onEnsureThumbnails,
  onSelectBundle,
  onOpenFolder,
  onOpenFiles,
  onCollapse,
  onMoveNode,
  onRenameNode,
  onRenameFilesBatch,
  onDeleteNode,
  onCreateFolder,
  onDropExternalFilesIntoFolder,
  onSidebarDragActivity,
  defaultFolderName = null,
  onChooseDefaultFolder,
  onOpenDefaultFolder,
  onClearDefaultFolder,
}) => {
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [filterMode, setFilterMode] = useState<TreeFilterMode>('all');
  const [viewMode, setViewMode] = useState<ExplorerViewMode>('list');
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [folderVisibleLimits, setFolderVisibleLimits] = useState<Record<string, number>>({});
  const [spineFlatLimit, setSpineFlatLimit] = useState<number>(FOLDER_VISIBLE_CHUNK);
  const [previewFile, setPreviewFile] = useState<WorkspaceFileItem | null>(null);
  const [previewSequence, setPreviewSequence] = useState<GroupedImageSequence | null>(null);
  const [drawerBackdrop, setDrawerBackdrop] = useState<DrawerBackdropMode>('checker');

  // Instant hover preview states
  const [hoveredSpine, setHoveredSpine] = useState<HoveredSpineState | null>(null);
  const [hoveredSequence, setHoveredSequence] = useState<{
    seq: GroupedImageSequence;
    rect: { top: number; left: number; right: number; bottom: number };
  } | null>(null);
  const [spineBtnAnchor, setSpineBtnAnchor] = useState<{
    top: number;
    right: number;
  } | null>(null);
  const spineBtnCloseTimerRef = useRef<number | null>(null);

  // Drag & Drop, Rename, Context Menu state
  const [dropTargetFolder, setDropTargetFolder] = useState<string | null>(null);
  const isDraggingRef = useRef(false);
  const activeTransferIdRef = useRef<string | null>(null);
  const [renamingTarget, setRenamingTarget] = useState<{
    type: 'folder' | 'file';
    path: string;
    originalName: string;
  } | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const prevTreeIdRef = useRef<string>('');

  // Persistent Favorite Folders
  const [favoriteFolders, setFavoriteFolders] = useState<FavoriteFolderEntry[]>(() =>
    loadFavoriteFolders()
  );
  const [favoritesSectionOpen, setFavoritesSectionOpen] = useState(true);
  const [focusedFolderPath, setFocusedFolderPath] = useState<string | null>(null);
  const folderRowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    saveFavoriteFolders(favoriteFolders);
  }, [favoriteFolders]);

  const favoritePathSet = useMemo(
    () => new Set(favoriteFolders.map((f) => f.path)),
    [favoriteFolders]
  );

  const toggleFavoriteFolder = useCallback((folderPath: string, folderName: string) => {
    if (!folderPath) return;
    setFavoriteFolders((prev) => {
      const exists = prev.some((f) => f.path === folderPath);
      if (exists) {
        return prev.filter((f) => f.path !== folderPath);
      }
      return [
        { path: folderPath, name: folderName, addedAt: Date.now() },
        ...prev,
      ];
    });
    setFavoritesSectionOpen(true);
  }, []);

  useEffect(() => {
    return () => {
      if (spineBtnCloseTimerRef.current) {
        window.clearTimeout(spineBtnCloseTimerRef.current);
      }
    };
  }, []);

  // Dismiss context menu on window click or escape
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  // Smart initial folder expansion: expand top-level folders ONLY for compact projects;
  // on massive multi-folder workspaces, expand only the active Spine's ancestor path so mount is instant!
  useEffect(() => {
    const isFreshTree = prevTreeIdRef.current !== tree.id;
    prevTreeIdRef.current = tree.id;
    if (isFreshTree) {
      const next: Record<string, boolean> = {};
      const isCompactTree = tree.folders.length <= 8 && tree.totalFileCount <= 250;
      if (isCompactTree) {
        for (const top of tree.folders) {
          next[top.path] = true;
        }
      }
      const ancestors = findAncestorPathsForBundle(tree, activeBundleId) || [];
      for (const p of ancestors) {
        next[p] = true;
      }
      setExpandedMap(next);
      setFolderVisibleLimits({});
      setSpineFlatLimit(FOLDER_VISIBLE_CHUNK);
      setPreviewFile(null);
      setPreviewSequence(null);
      setHoveredSpine(null);
      setHoveredSequence(null);
    }
  }, [tree, activeBundleId]);

  // Ensure active bundle folder stays expanded when switching bundles
  useEffect(() => {
    const ancestors = findAncestorPathsForBundle(tree, activeBundleId);
    if (!ancestors || ancestors.length === 0) return;
    setExpandedMap((prev) => {
      let changed = false;
      const copy = { ...prev };
      for (const p of ancestors) {
        if (!copy[p]) {
          copy[p] = true;
          changed = true;
        }
      }
      return changed ? copy : prev;
    });
  }, [tree, activeBundleId]);

  const query = deferredSearch.trim().toLowerCase();
  const onlySpine = filterMode === 'spine-only';

  const displayTree = useMemo(() => {
    if (!query && !onlySpine) return tree;
    return (
      filterNode(tree, query, onlySpine) || {
        ...tree,
        folders: [],
        files: [],
      }
    );
  }, [tree, query, onlySpine]);

  const allSpineFiles = useMemo(() => collectSpineFiles(tree), [tree]);
  const filteredSpineFiles = useMemo(
    () => (viewMode === 'large-thumbnails' && onlySpine ? collectSpineFiles(displayTree) : []),
    [viewMode, onlySpine, displayTree]
  );

  // Request on-demand thumbnails when viewing Large Thumbnails -> Spine Only
  useEffect(() => {
    if (!onEnsureThumbnails || viewMode !== 'large-thumbnails' || !onlySpine) return;
    const visibleSlice = filteredSpineFiles.slice(0, spineFlatLimit);
    const missing = visibleSlice
      .map((f) => f.bundleId)
      .filter((id): id is string => Boolean(id && !thumbnails[id]));
    if (missing.length > 0) {
      onEnsureThumbnails(missing.slice(0, 24));
    }
  }, [viewMode, onlySpine, filteredSpineFiles, spineFlatLimit, thumbnails, onEnsureThumbnails]);

  const handleJumpToFavoriteFolder = (fav: FavoriteFolderEntry) => {
    const matchedNode = findFolderNodeByPath(tree, fav.path);
    if (!matchedNode) return;

    if (onlySpine && matchedNode.skeletonCount === 0) {
      setFilterMode('all');
    }
    if (query) {
      const stillVisible = filterNode(matchedNode, query, false);
      if (!stillVisible) {
        setSearch('');
      }
    }

    const ancestors = getAncestorFolderPaths(fav.path);
    setExpandedMap((prev) => {
      const next = { ...prev };
      for (const p of ancestors) {
        next[p] = true;
      }
      return next;
    });
    setFocusedFolderPath(fav.path);

    window.setTimeout(() => {
      folderRowRefs.current[fav.path]?.scrollIntoView({
        block: 'nearest',
        behavior: 'smooth',
      });
    }, 40);
  };

  const readyThumbCount = useMemo(
    () =>
      allSpineFiles.filter(
        (f) => f.bundleId && thumbnails[f.bundleId]?.status === 'ready'
      ).length,
    [allSpineFiles, thumbnails]
  );

  const allPaths = useMemo(() => collectFolderPaths(tree), [tree]);
  const isAllExpanded =
    allPaths.length > 0 && allPaths.every((p) => Boolean(expandedMap[p]));

  const handleToggleAll = () => {
    if (isAllExpanded) {
      setExpandedMap({});
    } else {
      const next: Record<string, boolean> = {};
      for (const p of allPaths) next[p] = true;
      setExpandedMap(next);
    }
  };

  const startRename = useCallback(
    (type: 'folder' | 'file', path: string, currentName: string) => {
      setContextMenu(null);
      setHoveredSpine(null);
      setHoveredSequence(null);
      setRenamingTarget({ type, path, originalName: currentName });
      setRenameDraft(currentName);
    },
    []
  );

  const commitRename = useCallback(() => {
    if (!renamingTarget) return;
    const trimmed = renameDraft.trim();
    if (trimmed && trimmed !== renamingTarget.originalName) {
      if (renamingTarget.type === 'folder') {
        const oldPath = renamingTarget.path;
        const slashIdx = oldPath.lastIndexOf('/');
        const newPath = slashIdx >= 0 ? `${oldPath.slice(0, slashIdx)}/${trimmed}` : trimmed;
        setFavoriteFolders((prev) =>
          prev.map((fav) => {
            if (fav.path === oldPath) {
              return { ...fav, path: newPath, name: trimmed };
            }
            if (fav.path.startsWith(`${oldPath}/`)) {
              return {
                ...fav,
                path: `${newPath}${fav.path.slice(oldPath.length)}`,
              };
            }
            return fav;
          })
        );
      }
      onRenameNode(renamingTarget.type, renamingTarget.path, trimmed);
    }
    setRenamingTarget(null);
  }, [renamingTarget, renameDraft, onRenameNode]);

  const handleRenameGroupedSequence = useCallback(
    (seq: GroupedImageSequence, rawNewName: string) => {
      const cleanStem = rawNewName
        .trim()
        .replace(/[\\/]/g, '')
        .replace(/\.(png|webp|jpg|jpeg)$/i, '')
        .trim();
      if (!cleanStem) return;
      const renames: Array<{ path: string; newName: string }> = [];
      const updatedFrames: WorkspaceFileItem[] = [];
      seq.frames.forEach((frame, idx) => {
        const parsed = parseSequenceFilename(
          frame.name,
          seq.folderPath.split('/').pop() || 'sequence'
        );
        const nextFileName = buildFrameFilename(
          cleanStem,
          idx,
          parsed.frameNumber,
          parsed.separator,
          parsed.padding,
          parsed.tailSuffix,
          parsed.extension || seq.ext || '.png',
          seq.frames.length
        );
        renames.push({ path: frame.path, newName: nextFileName });
        const nextPath = frame.folderPath ? `${frame.folderPath}/${nextFileName}` : nextFileName;
        updatedFrames.push({ ...frame, name: nextFileName, path: nextPath });
      });
      if (onRenameFilesBatch) {
        onRenameFilesBatch(renames);
      } else if (renames.length === 1) {
        onRenameNode('file', renames[0].path, renames[0].newName);
      }
      setPreviewSequence((cur) =>
        cur?.id === seq.id
          ? {
              ...seq,
              displayName: `${cleanStem}${seq.ext}`,
              frames: updatedFrames,
            }
          : cur
      );
    },
    [onRenameFilesBatch, onRenameNode]
  );

  const handleCreateFolderAndRename = useCallback(
    (parentPath: string) => {
      setContextMenu(null);
      const createdPath = onCreateFolder(parentPath);
      if (createdPath) {
        if (parentPath) {
          setExpandedMap((prev) => ({ ...prev, [parentPath]: true }));
        }
        const createdName = createdPath.split('/').pop() || 'New Folder';
        setRenamingTarget({ type: 'folder', path: createdPath, originalName: createdName });
        setRenameDraft(createdName);
      }
    },
    [onCreateFolder]
  );

  const handleDragStartNode = useCallback(
    (e: React.DragEvent, type: 'folder' | 'file', path: string, bundleId?: string) => {
      e.stopPropagation();
      isDraggingRef.current = true;
      setHoveredSpine(null);
      setHoveredSequence(null);
      setSpineBtnAnchor(null);
      setContextMenu(null);

      activeLocalSpineDrag = { type, path };
      const windowId = getCurrentWindowId();
      e.dataTransfer.setData(
        SPINESTAGE_DRAG_NODE_MIME,
        JSON.stringify({ type, path, windowId })
      );
      if (bundleId) {
        e.dataTransfer.setData(SPINESTAGE_DRAG_BUNDLE_MIME, bundleId);
      }

      const label = path.split('/').pop() || path;
      const transferId = startCrossWindowDrag('spine-node', label, () =>
        buildSpineTransferEntries(tree, bundles, type, path)
      );
      activeTransferIdRef.current = transferId;
      e.dataTransfer.setData(SPINESTAGE_XWIN_DRAG_MIME, transferId);
      e.dataTransfer.effectAllowed = 'copyMove';
    },
    [tree, bundles]
  );

  const handleDragEndNode = useCallback(() => {
    isDraggingRef.current = false;
    activeLocalSpineDrag = null;
    setDropTargetFolder(null);
    const tid = activeTransferIdRef.current;
    activeTransferIdRef.current = null;
    window.setTimeout(() => clearCrossWindowDrag(tid || undefined), 200);
  }, []);

  const handleDragOverFolder = useCallback(
    (e: React.DragEvent, targetFolderPath: string) => {
      const types = Array.from(e.dataTransfer.types || []);
      const isLocalMove = Boolean(activeLocalSpineDrag);
      const foreignDrag = isLocalMove
        ? null
        : getForeignCrossWindowDrag(e.dataTransfer, 'spine-node');
      const isExternalFiles = !isLocalMove && !foreignDrag && types.includes('Files');
      if (!isLocalMove && !foreignDrag && !isExternalFiles) return;

      e.preventDefault();
      e.stopPropagation();
      isDraggingRef.current = true;
      onSidebarDragActivity?.();
      e.dataTransfer.dropEffect = isLocalMove ? 'move' : 'copy';
      setDropTargetFolder((cur) => (cur === targetFolderPath ? cur : targetFolderPath));
    },
    [onSidebarDragActivity]
  );

  const handleDropOnFolder = useCallback(
    async (e: React.DragEvent, targetFolderPath: string) => {
      const myWindowId = getCurrentWindowId();
      const rawInternal = e.dataTransfer.getData(SPINESTAGE_DRAG_NODE_MIME);
      let parsedInternal: { type: 'folder' | 'file'; path: string; windowId?: string } | null = null;
      if (rawInternal) {
        try {
          parsedInternal = JSON.parse(rawInternal) as {
            type: 'folder' | 'file';
            path: string;
            windowId?: string;
          };
        } catch {
          parsedInternal = null;
        }
      }

      const isLocalMove = Boolean(
        activeLocalSpineDrag || (parsedInternal && parsedInternal.windowId === myWindowId)
      );
      const foreignTransferId = isLocalMove
        ? null
        : getForeignTransferIdFromDrop(e.dataTransfer, 'spine-node');
      const hasFiles = e.dataTransfer.types.includes('Files');

      if (!isLocalMove && !foreignTransferId && !hasFiles) return;

      e.preventDefault();
      e.stopPropagation();
      isDraggingRef.current = false;
      setDropTargetFolder(null);

      if (isLocalMove) {
        const moveSource = activeLocalSpineDrag || parsedInternal;
        activeLocalSpineDrag = null;
        if (moveSource) {
          if (
            moveSource.type === 'folder' &&
            moveSource.path !== targetFolderPath &&
            !targetFolderPath.startsWith(`${moveSource.path}/`)
          ) {
            const folderName = moveSource.path.split('/').pop() || moveSource.path;
            const nextPath = targetFolderPath ? `${targetFolderPath}/${folderName}` : folderName;
            if (nextPath !== moveSource.path) {
              setFavoriteFolders((prev) =>
                prev.map((fav) => {
                  if (fav.path === moveSource.path) {
                    return { ...fav, path: nextPath };
                  }
                  if (fav.path.startsWith(`${moveSource.path}/`)) {
                    return {
                      ...fav,
                      path: `${nextPath}${fav.path.slice(moveSource.path.length)}`,
                    };
                  }
                  return fav;
                })
              );
            }
          }
          onMoveNode(moveSource.type, moveSource.path, targetFolderPath);
          if (targetFolderPath) {
            setExpandedMap((prev) => ({ ...prev, [targetFolderPath]: true }));
          }
        }
        return;
      }

      if (foreignTransferId) {
        const files = await consumeCrossWindowDragFiles(foreignTransferId);
        if (files.length > 0) {
          onDropExternalFilesIntoFolder(files, targetFolderPath);
          if (targetFolderPath) {
            setExpandedMap((prev) => ({ ...prev, [targetFolderPath]: true }));
          }
        }
        return;
      }

      if (hasFiles) {
        const files = await extractFilesFromDataTransfer(e.dataTransfer);
        if (files.length > 0) {
          onDropExternalFilesIntoFolder(files, targetFolderPath);
          if (targetFolderPath) {
            setExpandedMap((prev) => ({ ...prev, [targetFolderPath]: true }));
          }
        }
      }
    },
    [onMoveNode, onDropExternalFilesIntoFolder]
  );

  const handleSelectNonSpineFile = useCallback((file: WorkspaceFileItem) => {
    setPreviewSequence(null);
    setPreviewFile(file);
  }, []);

  const handleSelectGroupedSequence = useCallback((seq: GroupedImageSequence) => {
    setPreviewFile(null);
    setPreviewSequence(seq);
  }, []);

  const openSpineBtnPreview = (el: HTMLElement) => {
    if (spineBtnCloseTimerRef.current) {
      window.clearTimeout(spineBtnCloseTimerRef.current);
      spineBtnCloseTimerRef.current = null;
    }
    if (allSpineFiles.length === 0) return;
    const rect = el.getBoundingClientRect();
    setSpineBtnAnchor({ top: rect.top, right: rect.right });
    if (onEnsureThumbnails) {
      const missing = allSpineFiles
        .slice(0, 36)
        .map((f) => f.bundleId)
        .filter((id): id is string => Boolean(id && !thumbnails[id]));
      if (missing.length > 0) onEnsureThumbnails(missing);
    }
  };

  const scheduleCloseSpineBtnPreview = () => {
    if (spineBtnCloseTimerRef.current) {
      window.clearTimeout(spineBtnCloseTimerRef.current);
    }
    spineBtnCloseTimerRef.current = window.setTimeout(() => {
      setSpineBtnAnchor(null);
    }, 150);
  };

  const handleSpineHoverEnter = useCallback(
    (file: WorkspaceFileItem, el: HTMLElement) => {
      if (renamingTarget || isDraggingRef.current || activeLocalSpineDrag) return;
      const rect = el.getBoundingClientRect();
      setHoveredSpine({
        file,
        rect: {
          top: rect.top,
          left: rect.left,
          right: rect.right,
          bottom: rect.bottom,
        },
      });
      if (file.bundleId && !thumbnails[file.bundleId] && onEnsureThumbnails) {
        onEnsureThumbnails([file.bundleId]);
      }
    },
    [renamingTarget, thumbnails, onEnsureThumbnails]
  );

  const handleSpineHoverLeave = useCallback((fileId: string) => {
    setHoveredSpine((prev) => (prev?.file.id === fileId ? null : prev));
  }, []);

  const renderInlineRenameInput = () => (
    <input
      type="text"
      autoFocus
      draggable={false}
      onDragStart={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      value={renameDraft}
      onChange={(e) => setRenameDraft(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={commitRename}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          commitRename();
        } else if (e.key === 'Escape') {
          setRenamingTarget(null);
        }
      }}
      className="w-full min-w-0 px-1.5 py-0.5 text-xs bg-[#0B0D11] border border-orange-500 rounded text-white focus:outline-none select-text"
    />
  );

  const renderFileRow = (file: WorkspaceFileItem, depth: number) => {
    const isSpine = Boolean(file.bundleId);
    const isActive = isSpine && file.bundleId === activeBundleId;
    const isPreviewing = !isSpine && previewFile?.id === file.id;
    const isRenaming =
      renamingTarget?.type === 'file' && renamingTarget.path === file.path;
    const padLeft = 10 + depth * 14;

    if (isSpine) {
      const thumb = file.bundleId ? thumbnails[file.bundleId] : undefined;
      const verTag = file.detectedVersion
        ? file.detectedVersion.split('.').slice(0, 2).join('.')
        : file.kind === 'spine-binary'
          ? 'SKEL'
          : 'JSON';

      return (
        <div
          key={file.id}
          draggable={!isRenaming}
          onDragStart={(e) =>
            handleDragStartNode(e, 'file', file.path, file.bundleId)
          }
          onDragEnd={handleDragEndNode}
          onMouseEnter={(e) => handleSpineHoverEnter(file, e.currentTarget)}
          onMouseLeave={() => handleSpineHoverLeave(file.id)}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setContextMenu({
              x: e.clientX,
              y: e.clientY,
              targetType: 'file',
              targetPath: file.path,
              targetName: file.name,
              bundleId: file.bundleId,
            });
          }}
          style={{ paddingLeft: `${padLeft}px` }}
          className={`group w-full flex items-center justify-between gap-1.5 pr-2 py-1.5 text-left transition-colors cursor-pointer ${
            isActive
              ? 'bg-orange-500/15 text-white border-l-2 border-orange-500'
              : 'text-slate-200 hover:bg-white/[0.05] border-l-2 border-transparent'
          }`}
          onClick={() => {
            if (!isRenaming && file.bundleId) onSelectBundle(file.bundleId);
          }}
          title={file.path}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {thumb?.status === 'ready' && thumb.dataUrl ? (
              <div className="w-5 h-5 rounded checkerboard-bg-sm border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                <img
                  src={thumb.dataUrl}
                  alt={file.name}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-contain"
                />
              </div>
            ) : (
              <Box
                className={`w-3.5 h-3.5 shrink-0 ${
                  isActive ? 'text-orange-400' : 'text-orange-400/80'
                }`}
              />
            )}
            {isRenaming ? (
              renderInlineRenameInput()
            ) : (
              <span
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (file.bundleId) onSelectBundle(file.bundleId);
                  startRename('file', file.path, file.name);
                }}
                title={`${file.path} (Double-click name to rename)`}
                className="text-xs font-medium truncate cursor-text hover:underline decoration-dotted underline-offset-2"
              >
                {file.name}
              </span>
            )}
          </div>
          {!isRenaming && (
            <div className="flex items-center gap-1 shrink-0">
              <div className="hidden group-hover:flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    startRename('file', file.path, file.name);
                  }}
                  title="Rename"
                  className="p-0.5 text-slate-400 hover:text-white rounded"
                >
                  <Pencil className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteNode('file', file.path);
                  }}
                  title="Delete"
                  className="p-0.5 text-slate-400 hover:text-rose-400 rounded"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
              {file.hasMissingTextures && (
                <span title="Missing texture image">
                  <AlertCircle className="w-3 h-3 text-amber-400" />
                </span>
              )}
              <span
                className={`text-[10px] font-mono px-1 rounded group-hover:hidden ${
                  isActive
                    ? 'bg-orange-500/20 text-orange-200'
                    : 'text-slate-500'
                }`}
              >
                {verTag}
              </span>
            </div>
          )}
        </div>
      );
    }

    const icon =
      file.kind === 'image' ? (
        file.url || file.getUrl ? (
          <div className="w-4 h-4 rounded checkerboard-bg-sm border border-white/10 overflow-hidden shrink-0">
            <LazyFileImage
              file={file}
              alt=""
              className="w-full h-full object-contain"
              fallback={<ImageIcon className="w-3 h-3 text-sky-400/75" />}
            />
          </div>
        ) : (
          <ImageIcon className="w-3.5 h-3.5 text-sky-400/75 shrink-0" />
        )
      ) : file.kind === 'atlas' ? (
        <FileCode2 className="w-3.5 h-3.5 text-emerald-400/75 shrink-0" />
      ) : (
        <FileText className="w-3.5 h-3.5 text-slate-500 shrink-0" />
      );

    return (
      <div
        key={file.id}
        draggable={!isRenaming}
        onDragStart={(e) => handleDragStartNode(e, 'file', file.path)}
        onDragEnd={handleDragEndNode}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setContextMenu({
            x: e.clientX,
            y: e.clientY,
            targetType: 'file',
            targetPath: file.path,
            targetName: file.name,
          });
        }}
        onClick={() => {
          if (!isRenaming) handleSelectNonSpineFile(file);
        }}
        title={file.path}
        style={{ paddingLeft: `${padLeft}px` }}
        className={`group w-full flex items-center justify-between gap-1.5 pr-2 py-1 text-left transition-colors cursor-pointer ${
          isPreviewing
            ? 'bg-white/[0.08] text-slate-100'
            : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.03]'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {icon}
          {isRenaming ? (
            renderInlineRenameInput()
          ) : (
            <span
              onDoubleClick={(e) => {
                e.stopPropagation();
                handleSelectNonSpineFile(file);
                startRename('file', file.path, file.name);
              }}
              title={`${file.path} (Double-click name to rename)`}
              className="text-xs truncate cursor-text hover:underline decoration-dotted underline-offset-2"
            >
              {file.name}
            </span>
          )}
        </div>
        {!isRenaming && (
          <div className="flex items-center gap-0.5 shrink-0">
            <div className="hidden group-hover:flex items-center gap-0.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  startRename('file', file.path, file.name);
                }}
                title="Rename"
                className="p-0.5 text-slate-400 hover:text-white rounded"
              >
                <Pencil className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteNode('file', file.path);
                }}
                title="Delete"
                className="p-0.5 text-slate-400 hover:text-rose-400 rounded"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
            {file.size ? (
              <span className="text-[10px] font-mono text-slate-600 shrink-0 group-hover:hidden">
                {formatBytes(file.size)}
              </span>
            ) : null}
          </div>
        )}
      </div>
    );
  };

  const renderLargeThumbnailTile = (file: WorkspaceFileItem, showFolderHint = false) => {
    const isSpine = Boolean(file.bundleId);
    const isActive = isSpine && file.bundleId === activeBundleId;
    const isPreviewing = !isSpine && previewFile?.id === file.id;
    const isRenaming =
      renamingTarget?.type === 'file' && renamingTarget.path === file.path;

    if (isSpine) {
      const thumb = file.bundleId ? thumbnails[file.bundleId] : undefined;
      const verTag = file.detectedVersion
        ? file.detectedVersion.split('.').slice(0, 2).join('.')
        : file.kind === 'spine-binary'
          ? 'SKEL'
          : 'JSON';
      const kindTag = file.kind === 'spine-binary' ? 'SKEL' : 'JSON';

      return (
        <div
          key={file.id}
          draggable={!isRenaming}
          onDragStart={(e) =>
            handleDragStartNode(e, 'file', file.path, file.bundleId)
          }
          onDragEnd={handleDragEndNode}
          onClick={() => {
            if (!isRenaming && file.bundleId) onSelectBundle(file.bundleId);
          }}
          onMouseEnter={(e) => handleSpineHoverEnter(file, e.currentTarget)}
          onMouseLeave={() => handleSpineHoverLeave(file.id)}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setContextMenu({
              x: e.clientX,
              y: e.clientY,
              targetType: 'file',
              targetPath: file.path,
              targetName: file.name,
              bundleId: file.bundleId,
            });
          }}
          title={file.path}
          className={`group relative flex flex-col rounded-lg border p-1.5 text-left transition-all cursor-pointer ${
            isActive
              ? 'bg-orange-500/15 border-orange-500/80 ring-1 ring-orange-500/40'
              : 'bg-[#171B24]/80 border-white/[0.08] hover:bg-[#1D222E] hover:border-white/25'
          }`}
        >
          <div className="relative aspect-square w-full rounded-md checkerboard-bg-sm border border-white/[0.06] overflow-hidden flex items-center justify-center">
            {thumb?.status === 'ready' && thumb.dataUrl ? (
              <img
                src={thumb.dataUrl}
                alt={file.name}
                loading="lazy"
                decoding="async"
                className="w-full h-full object-contain p-1.5 transition-transform duration-150 group-hover:scale-105"
              />
            ) : thumb?.status === 'error' ? (
              <div className="flex flex-col items-center gap-1 text-slate-500">
                <Box className="w-6 h-6 text-orange-400/50" />
                <span className="text-[9px] font-mono">No Preview</span>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-1.5 text-slate-500">
                <Box className="w-6 h-6 text-orange-400/60 animate-pulse" />
                <span className="text-[9px] font-mono">Preview</span>
              </div>
            )}

            <span className="absolute top-1 left-1 px-1 py-0.5 text-[9px] font-mono leading-none rounded bg-[#0B0D11]/80 text-slate-300 border border-white/10">
              {kindTag}
            </span>

            <span
              className={`absolute top-1 right-1 px-1 py-0.5 text-[9px] font-mono leading-none rounded border ${
                isActive
                  ? 'bg-orange-500/30 text-orange-100 border-orange-400/40'
                  : 'bg-[#0B0D11]/80 text-slate-300 border-white/10'
              }`}
            >
              {verTag}
            </span>

            {/* Quick hover actions on tile */}
            <div className="opacity-0 group-hover:opacity-100 transition-opacity absolute bottom-1 left-1 flex items-center gap-0.5 bg-[#0B0D11]/85 border border-white/10 rounded px-1 py-0.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  startRename('file', file.path, file.name);
                }}
                title="Rename"
                className="p-0.5 text-slate-300 hover:text-white"
              >
                <Pencil className="w-2.5 h-2.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteNode('file', file.path);
                }}
                title="Delete"
                className="p-0.5 text-slate-300 hover:text-rose-400"
              >
                <Trash2 className="w-2.5 h-2.5" />
              </button>
            </div>

            {file.hasMissingTextures && (
              <span
                className="absolute bottom-1 right-1 p-0.5 rounded bg-amber-500/20 border border-amber-400/40"
                title="Missing texture image"
              >
                <AlertCircle className="w-3 h-3 text-amber-400" />
              </span>
            )}
          </div>

          {isRenaming ? (
            <div className="mt-1.5">{renderInlineRenameInput()}</div>
          ) : (
            <span
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (file.bundleId) onSelectBundle(file.bundleId);
                startRename('file', file.path, file.name);
              }}
              title={`${file.name} (Double-click name to rename)`}
              className={`mt-1.5 w-full text-[11px] leading-tight font-medium text-center line-clamp-2 break-all px-0.5 cursor-text hover:underline decoration-dotted underline-offset-2 ${
                isActive ? 'text-white' : 'text-slate-200'
              }`}
            >
              {file.name}
            </span>
          )}
          {showFolderHint && file.folderPath && !isRenaming && (
            <span className="mt-0.5 w-full text-[9px] font-mono text-slate-500 text-center truncate px-0.5">
              {file.folderPath}
            </span>
          )}
        </div>
      );
    }

    return (
      <div
        key={file.id}
        draggable={!isRenaming}
        onDragStart={(e) => handleDragStartNode(e, 'file', file.path)}
        onDragEnd={handleDragEndNode}
        onClick={() => {
          if (!isRenaming) handleSelectNonSpineFile(file);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setContextMenu({
            x: e.clientX,
            y: e.clientY,
            targetType: 'file',
            targetPath: file.path,
            targetName: file.name,
          });
        }}
        title={file.path}
        className={`group relative flex flex-col rounded-lg border p-1.5 text-left transition-all cursor-pointer ${
          isPreviewing
            ? 'bg-white/10 border-white/30'
            : 'bg-[#171B24]/50 border-white/[0.06] hover:bg-[#1C212C] hover:border-white/15'
        }`}
      >
        <div className="relative aspect-square w-full rounded-md bg-[#0E1118] border border-white/[0.05] overflow-hidden flex items-center justify-center">
          {file.kind === 'image' && (file.url || file.getUrl) ? (
            <div className="w-full h-full checkerboard-bg-sm flex items-center justify-center">
              <LazyFileImage
                file={file}
                alt={file.name}
                className="w-full h-full object-contain p-1.5"
                fallback={<ImageIcon className="w-6 h-6 text-sky-400/60" />}
              />
            </div>
          ) : file.kind === 'atlas' ? (
            <div className="flex flex-col items-center gap-1">
              <FileCode2 className="w-7 h-7 text-emerald-400/80" />
              <span className="text-[9px] font-mono text-emerald-300/70 uppercase">
                ATLAS
              </span>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1">
              <FileText className="w-7 h-7 text-slate-400/80" />
              <span className="text-[9px] font-mono text-slate-500 uppercase">
                {file.ext ? file.ext.replace('.', '') : 'FILE'}
              </span>
            </div>
          )}

          <div className="opacity-0 group-hover:opacity-100 transition-opacity absolute bottom-1 left-1 flex items-center gap-0.5 bg-[#0B0D11]/85 border border-white/10 rounded px-1 py-0.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                startRename('file', file.path, file.name);
              }}
              title="Rename"
              className="p-0.5 text-slate-300 hover:text-white"
            >
              <Pencil className="w-2.5 h-2.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDeleteNode('file', file.path);
              }}
              title="Delete"
              className="p-0.5 text-slate-300 hover:text-rose-400"
            >
              <Trash2 className="w-2.5 h-2.5" />
            </button>
          </div>
        </div>
        {isRenaming ? (
          <div className="mt-1.5">{renderInlineRenameInput()}</div>
        ) : (
          <span
            onDoubleClick={(e) => {
              e.stopPropagation();
              handleSelectNonSpineFile(file);
              startRename('file', file.path, file.name);
            }}
            title={`${file.name} (Double-click name to rename)`}
            className="mt-1.5 w-full text-[11px] leading-tight text-slate-300 text-center line-clamp-2 break-all px-0.5 cursor-text hover:underline decoration-dotted underline-offset-2"
          >
            {file.name}
          </span>
        )}
      </div>
    );
  };

  const renderFolderPagination = (folderKey: string, shown: number, total: number) => {
    const remaining = total - shown;
    if (remaining <= 0) return null;
    return (
      <div className="flex items-center gap-1.5 px-3 py-1.5 text-[10px]">
        <button
          type="button"
          onClick={() =>
            setFolderVisibleLimits((prev) => ({
              ...prev,
              [folderKey]: (prev[folderKey] || FOLDER_VISIBLE_CHUNK) + FOLDER_VISIBLE_CHUNK,
            }))
          }
          className="px-2 py-0.5 rounded bg-[#171B24] hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white font-medium"
        >
          Show {Math.min(FOLDER_VISIBLE_CHUNK, remaining)} more ({remaining} left)
        </button>
        <button
          type="button"
          onClick={() =>
            setFolderVisibleLimits((prev) => ({
              ...prev,
              [folderKey]: total,
            }))
          }
          className="px-2 py-0.5 rounded bg-[#171B24] hover:bg-white/10 border border-white/10 text-slate-400 hover:text-white"
        >
          All
        </button>
      </div>
    );
  };

  const renderFolderNode = (node: WorkspaceFolderNode, depth: number) => {
    const isExpanded = Boolean(query) || Boolean(expandedMap[node.path]);
    const padLeft = 8 + depth * 14;
    const hasSpines = node.skeletonCount > 0;
    const isDropOver = dropTargetFolder === node.path;
    const isRenaming =
      renamingTarget?.type === 'folder' && renamingTarget.path === node.path;
    const isFavorite = favoritePathSet.has(node.path);
    const isFocused = focusedFolderPath === node.path;
    const fileLimit = folderVisibleLimits[node.path] || FOLDER_VISIBLE_CHUNK;

    const groupedEntries =
      isExpanded && viewMode === 'large-thumbnails' && node.files.length > 0
        ? groupFilesForLargeThumbnails(node.files, node.name)
        : null;

    return (
      <div
        key={node.id}
        onDragEnter={(e) => {
          e.stopPropagation();
          onSidebarDragActivity?.();
        }}
        onDragOver={(e) => handleDragOverFolder(e, node.path)}
        onDragLeave={(e) => {
          e.stopPropagation();
          if (dropTargetFolder === node.path) setDropTargetFolder(null);
        }}
        onDrop={(e) => handleDropOnFolder(e, node.path)}
        className={isDropOver ? 'rounded-md bg-orange-500/10 ring-1 ring-orange-400/70' : ''}
      >
        <div
          ref={(el) => {
            folderRowRefs.current[node.path] = el;
          }}
          draggable={!isRenaming}
          onDragStart={(e) => handleDragStartNode(e, 'folder', node.path)}
          onDragEnd={handleDragEndNode}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setContextMenu({
              x: e.clientX,
              y: e.clientY,
              targetType: 'folder',
              targetPath: node.path,
              targetName: node.name,
            });
          }}
          onClick={() => {
            if (!isRenaming) {
              const nextExpanded = !isExpanded;
              setFocusedFolderPath(node.path);
              setExpandedMap((prev) => ({
                ...prev,
                [node.path]: nextExpanded,
              }));
              if (nextExpanded && onEnsureThumbnails && node.skeletonCount > 0) {
                const missing = node.files
                  .slice(0, fileLimit)
                  .map((f) => f.bundleId)
                  .filter((id): id is string => Boolean(id && !thumbnails[id]));
                if (missing.length > 0) {
                  onEnsureThumbnails(missing.slice(0, 16));
                }
              }
            }
          }}
          title={node.path}
          style={{ paddingLeft: `${padLeft}px` }}
          className={`group w-full flex items-center justify-between gap-1.5 pr-2 py-1.5 text-left transition-colors cursor-pointer ${
            isFocused
              ? 'bg-amber-500/10 text-amber-100'
              : 'text-slate-200 hover:bg-white/[0.04]'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            )}
            {isExpanded ? (
              <FolderOpen
                className={`w-3.5 h-3.5 shrink-0 ${
                  hasSpines ? 'text-amber-400' : 'text-slate-400'
                }`}
              />
            ) : (
              <Folder
                className={`w-3.5 h-3.5 shrink-0 ${
                  hasSpines ? 'text-amber-400/85' : 'text-slate-400'
                }`}
              />
            )}
            {isRenaming ? (
              renderInlineRenameInput()
            ) : (
              <span
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setFocusedFolderPath(node.path);
                  startRename('folder', node.path, node.name);
                }}
                title={`${node.path} (Double-click name to rename)`}
                className="text-xs font-medium truncate cursor-text hover:underline decoration-dotted underline-offset-2"
              >
                {node.name}
              </span>
            )}
          </div>

          {!isRenaming && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFavoriteFolder(node.path, node.name);
                }}
                title={isFavorite ? 'Remove from Favorites' : 'Save to Favorites'}
                className={`p-0.5 rounded transition-opacity ${
                  isFavorite
                    ? 'text-amber-400 hover:text-amber-300 opacity-100'
                    : 'hidden group-hover:inline-flex text-slate-400 hover:text-amber-300'
                }`}
              >
                <Star
                  className={`w-3 h-3 ${isFavorite ? 'fill-amber-400 text-amber-400' : ''}`}
                />
              </button>
              <div className="hidden group-hover:flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCreateFolderAndRename(node.path);
                  }}
                  title="New Subfolder"
                  className="p-0.5 text-slate-400 hover:text-orange-300 rounded"
                >
                  <FolderPlus className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    startRename('folder', node.path, node.name);
                  }}
                  title="Rename Folder"
                  className="p-0.5 text-slate-400 hover:text-white rounded"
                >
                  <Pencil className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setFavoriteFolders((prev) =>
                      prev.filter(
                        (f) => f.path !== node.path && !f.path.startsWith(`${node.path}/`)
                      )
                    );
                    onDeleteNode('folder', node.path);
                  }}
                  title="Delete Folder"
                  className="p-0.5 text-slate-400 hover:text-rose-400 rounded"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
              <span
                className={`text-[10px] font-mono shrink-0 group-hover:hidden ${
                  hasSpines ? 'text-orange-300/80' : 'text-slate-600'
                }`}
                title={
                  hasSpines
                    ? `${node.skeletonCount} Spine skeletons in folder`
                    : `${node.totalFileCount} files`
                }
              >
                {hasSpines ? node.skeletonCount : node.totalFileCount}
              </span>
            </div>
          )}
        </div>

        {isExpanded && (
          <div className="relative">
            {node.folders.map((sub) => renderFolderNode(sub, depth + 1))}
            {viewMode === 'large-thumbnails' ? (
              groupedEntries &&
              groupedEntries.length > 0 && (
                <>
                  <div className="grid grid-cols-2 gap-2 px-2.5 py-2">
                    {groupedEntries.slice(0, fileLimit).map((entry) =>
                      entry.type === 'sequence' ? (
                        <GroupedSequenceTile
                          key={entry.seq.id}
                          seq={entry.seq}
                          isSelected={previewSequence?.id === entry.seq.id}
                          onSelect={handleSelectGroupedSequence}
                          onHoverEnter={(seq, el) => {
                            const rect = el.getBoundingClientRect();
                            setHoveredSequence({
                              seq,
                              rect: {
                                top: rect.top,
                                left: rect.left,
                                right: rect.right,
                                bottom: rect.bottom,
                              },
                            });
                          }}
                          onHoverLeave={(seqId) =>
                            setHoveredSequence((prev) =>
                              prev?.seq.id === seqId ? null : prev
                            )
                          }
                          onRenameSequence={handleRenameGroupedSequence}
                        />
                      ) : (
                        renderLargeThumbnailTile(entry.file, false)
                      )
                    )}
                  </div>
                  {renderFolderPagination(node.path, fileLimit, groupedEntries.length)}
                </>
              )
            ) : (
              <>
                {node.files.slice(0, fileLimit).map((file) => renderFileRow(file, depth + 1))}
                {renderFolderPagination(node.path, fileLimit, node.files.length)}
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  const hoveredThumb =
    hoveredSpine?.file.bundleId ? thumbnails[hoveredSpine.file.bundleId] : undefined;

  const rootFileLimit = folderVisibleLimits['__root__'] || FOLDER_VISIBLE_CHUNK;
  const rootGroupedEntries =
    viewMode === 'large-thumbnails' && !onlySpine && displayTree.files.length > 0
      ? groupFilesForLargeThumbnails(displayTree.files, displayTree.name)
      : null;

  return (
    <aside
      data-folder-explorer="true"
      onDragEnter={(e) => {
        e.stopPropagation();
        isDraggingRef.current = true;
        setHoveredSpine(null);
        setHoveredSequence(null);
        onSidebarDragActivity?.();
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          isDraggingRef.current = false;
          setDropTargetFolder(null);
        }
      }}
      onDrop={() => {
        isDraggingRef.current = false;
      }}
      className={`${
        viewMode === 'large-thumbnails' ? 'w-72 xl:w-80' : 'w-60 xl:w-64'
      } transition-[width] duration-150 border-r border-white/[0.08] bg-[#11141B] flex flex-col shrink-0 min-h-0 relative`}
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="text-xs font-semibold text-slate-200 truncate">
            Project Explorer
          </h2>
          <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
            {tree.skeletonCount} Spine · {tree.totalFileCount} files
          </p>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => handleCreateFolderAndRename('')}
            title="New folder at root"
            className="p-1.5 text-slate-300 hover:text-orange-300 hover:bg-white/[0.06] rounded-md transition-colors"
          >
            <FolderPlus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onOpenFolder}
            title="Open root folder"
            className="p-1.5 text-slate-300 hover:text-orange-300 hover:bg-white/[0.06] rounded-md transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onOpenFiles}
            title="Open files / ZIP"
            className="p-1.5 text-slate-300 hover:text-white hover:bg-white/[0.06] rounded-md transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
          </button>
          {allPaths.length > 0 && (
            <button
              type="button"
              onClick={handleToggleAll}
              title={isAllExpanded ? 'Collapse all' : 'Expand all'}
              className="p-1.5 text-slate-400 hover:text-white hover:bg-white/[0.06] rounded-md transition-colors"
            >
              {isAllExpanded ? (
                <ChevronsDownUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronsUpDown className="w-3.5 h-3.5" />
              )}
            </button>
          )}
          <button
            type="button"
            onClick={onCollapse}
            title="Hide folder sidebar"
            className="p-1.5 text-slate-400 hover:text-white hover:bg-white/[0.06] rounded-md transition-colors"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Search & Mode Filter */}
      <div className="p-2.5 border-b border-white/[0.06] space-y-2 shrink-0">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter files, folders..."
            className="w-full pl-8 pr-7 py-1.5 text-xs bg-[#171B24] border border-white/10 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-orange-500/60"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200"
              aria-label="Clear filter"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#171B24] border border-white/[0.08] rounded-md">
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`py-1 text-[11px] rounded transition-colors ${
              filterMode === 'all'
                ? 'bg-white/15 text-white font-medium'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            All Files
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('spine-only')}
            onMouseEnter={(e) => openSpineBtnPreview(e.currentTarget)}
            onMouseLeave={scheduleCloseSpineBtnPreview}
            className={`py-1 text-[11px] rounded transition-colors ${
              filterMode === 'spine-only'
                ? 'bg-orange-500/20 text-orange-200 font-medium'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Spine Only ({tree.skeletonCount})
          </button>
        </div>
      </div>

      {/* Hierarchy Tree / Windows Large Thumbnails */}
      <div
        onDragOver={(e) => handleDragOverFolder(e, '')}
        onDragLeave={() => {
          if (dropTargetFolder === '') setDropTargetFolder(null);
        }}
        onDrop={(e) => handleDropOnFolder(e, '')}
        className={`flex-1 overflow-y-auto py-1.5 transition-colors ${
          dropTargetFolder === '' ? 'bg-orange-500/[0.06] ring-1 ring-inset ring-orange-500/50' : ''
        }`}
      >
        {/* Favorite Folders Quick Access */}
        <div className="mb-1.5 pb-1.5 border-b border-white/[0.06]">
          <button
            type="button"
            onClick={() => setFavoritesSectionOpen((o) => !o)}
            className="w-full px-3 py-1 flex items-center justify-between text-left hover:bg-white/[0.03] transition-colors"
          >
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
              <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
              Favorites
              <span className="text-[10px] font-mono text-slate-400">
                ({favoriteFolders.length})
              </span>
            </span>
            {favoritesSectionOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
            )}
          </button>

          {favoritesSectionOpen && (
            <div className="mt-0.5 space-y-0.5">
              {favoriteFolders.length === 0 ? (
                <p className="px-3 py-1 text-[10px] text-slate-500 leading-snug">
                  Click the star on any folder to pin it here.
                </p>
              ) : (
                favoriteFolders.map((fav) => {
                  const matchedNode = findFolderNodeByPath(tree, fav.path);
                  const isAvailable = Boolean(matchedNode);
                  const isFocused = focusedFolderPath === fav.path;
                  const parentLabel = fav.path.includes('/')
                    ? fav.path.slice(0, fav.path.lastIndexOf('/'))
                    : '';

                  return (
                    <div
                      key={fav.path}
                      onClick={() => {
                        if (isAvailable) handleJumpToFavoriteFolder(fav);
                      }}
                      title={
                        isAvailable
                          ? `${fav.path} — Click to jump to folder`
                          : `${fav.path} (open its root folder to jump)`
                      }
                      className={`group flex items-center justify-between gap-1.5 px-3 py-1 transition-colors ${
                        isAvailable
                          ? isFocused
                            ? 'bg-amber-500/15 text-amber-100 cursor-pointer'
                            : 'text-slate-200 hover:bg-white/[0.05] cursor-pointer'
                          : 'text-slate-500 opacity-70 cursor-default'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <Folder
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isAvailable ? 'text-amber-400' : 'text-slate-600'
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium truncate">{fav.name}</div>
                          {parentLabel && (
                            <div className="text-[10px] font-mono text-slate-500 truncate">
                              {parentLabel}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {matchedNode && (
                          <span className="text-[10px] font-mono text-slate-500 group-hover:hidden">
                            {matchedNode.skeletonCount > 0
                              ? matchedNode.skeletonCount
                              : matchedNode.totalFileCount}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setFavoriteFolders((prev) =>
                              prev.filter((item) => item.path !== fav.path)
                            );
                          }}
                          title="Remove from Favorites"
                          className="hidden group-hover:inline-flex p-0.5 text-slate-400 hover:text-rose-400 rounded"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {viewMode === 'large-thumbnails' && onlySpine ? (
          filteredSpineFiles.length > 0 && (
            <>
              <div className="grid grid-cols-2 gap-2 px-2.5 py-1.5">
                {filteredSpineFiles
                  .slice(0, spineFlatLimit)
                  .map((file) => renderLargeThumbnailTile(file, true))}
              </div>
              {filteredSpineFiles.length > spineFlatLimit && (
                <div className="flex items-center gap-1.5 px-3 py-1.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => setSpineFlatLimit((n) => n + FOLDER_VISIBLE_CHUNK)}
                    className="px-2 py-0.5 rounded bg-[#171B24] hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white font-medium"
                  >
                    Show {Math.min(FOLDER_VISIBLE_CHUNK, filteredSpineFiles.length - spineFlatLimit)} more (
                    {filteredSpineFiles.length - spineFlatLimit} left)
                  </button>
                </div>
              )}
            </>
          )
        ) : (
          <>
            {displayTree.folders.map((folder) => renderFolderNode(folder, 0))}
            {viewMode === 'large-thumbnails' ? (
              rootGroupedEntries &&
              rootGroupedEntries.length > 0 && (
                <>
                  <div className="grid grid-cols-2 gap-2 px-2.5 py-2">
                    {rootGroupedEntries.slice(0, rootFileLimit).map((entry) =>
                      entry.type === 'sequence' ? (
                        <GroupedSequenceTile
                          key={entry.seq.id}
                          seq={entry.seq}
                          isSelected={previewSequence?.id === entry.seq.id}
                          onSelect={handleSelectGroupedSequence}
                          onHoverEnter={(seq, el) => {
                            const rect = el.getBoundingClientRect();
                            setHoveredSequence({
                              seq,
                              rect: {
                                top: rect.top,
                                left: rect.left,
                                right: rect.right,
                                bottom: rect.bottom,
                              },
                            });
                          }}
                          onHoverLeave={(seqId) =>
                            setHoveredSequence((prev) =>
                              prev?.seq.id === seqId ? null : prev
                            )
                          }
                          onRenameSequence={handleRenameGroupedSequence}
                        />
                      ) : (
                        renderLargeThumbnailTile(entry.file, false)
                      )
                    )}
                  </div>
                  {renderFolderPagination('__root__', rootFileLimit, rootGroupedEntries.length)}
                </>
              )
            ) : (
              <>
                {displayTree.files.slice(0, rootFileLimit).map((file) => renderFileRow(file, 0))}
                {renderFolderPagination('__root__', rootFileLimit, displayTree.files.length)}
              </>
            )}
          </>
        )}

        {displayTree.folders.length === 0 && displayTree.files.length === 0 && (
          <div className="px-4 py-8 text-center space-y-2">
            <p className="text-xs text-slate-400">
              {query
                ? 'No matching files found.'
                : onlySpine
                  ? 'No Spine skeletons found in folder.'
                  : 'No folder loaded yet.'}
            </p>
            {!query && !onlySpine && (
              <button
                type="button"
                onClick={onOpenFolder}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-orange-500/15 hover:bg-orange-500/25 text-orange-200 border border-orange-500/30 rounded-md transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Open Root Folder
              </button>
            )}
          </div>
        )}
      </div>

      {/* Isolated Quick Grouped PNG Sequence Preview Player Drawer */}
      {previewSequence && (
        <QuickSequencePreviewDrawer
          seq={previewSequence}
          drawerBackdrop={drawerBackdrop}
          onChangeBackdrop={setDrawerBackdrop}
          onClose={() => setPreviewSequence(null)}
        />
      )}

      {/* Isolated Quick File Preview Drawer */}
      {previewFile && (
        <QuickFilePreviewDrawer
          file={previewFile}
          drawerBackdrop={drawerBackdrop}
          onChangeBackdrop={setDrawerBackdrop}
          onClose={() => setPreviewFile(null)}
        />
      )}

      {/* Footer Folder Switcher + Corner View Toggle directly above Open Root Folder */}
      <div className="px-3 pt-2 pb-2.5 border-t border-white/[0.06] bg-[#0E1117] shrink-0 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-mono text-slate-500 truncate">
            {isGeneratingThumbnails && allSpineFiles.length > 0
              ? `Thumbs ${readyThumbCount}/${allSpineFiles.length}`
              : viewMode === 'large-thumbnails'
                ? 'Large Thumbnails'
                : 'List View'}
          </span>

          <div
            className="inline-flex items-center p-0.5 rounded-md bg-[#171B24] border border-white/[0.08] shrink-0"
            role="group"
            aria-label="Explorer view mode"
          >
            <button
              type="button"
              onClick={() => setViewMode('list')}
              title="List View"
              className={`p-1 rounded transition-colors ${
                viewMode === 'list'
                  ? 'bg-orange-500/25 text-orange-200'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('large-thumbnails')}
              title="Large Thumbnails (Windows style)"
              className={`p-1 rounded transition-colors ${
                viewMode === 'large-thumbnails'
                  ? 'bg-orange-500/25 text-orange-200'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {onChooseDefaultFolder &&
          (defaultFolderName ? (
            <div className="flex items-center gap-1 rounded-md bg-amber-500/10 border border-amber-500/30 px-2 py-1">
              <button
                type="button"
                onClick={onOpenDefaultFolder}
                title={`Load default folder "${defaultFolderName}"`}
                className="flex-1 min-w-0 flex items-center gap-1.5 text-left text-[11px] font-medium text-amber-200 hover:text-white"
              >
                <Pin className="w-3 h-3 text-amber-400 shrink-0" />
                <span className="truncate">Default: {defaultFolderName}</span>
              </button>
              <button
                type="button"
                onClick={onChooseDefaultFolder}
                title="Change Default Folder"
                className="p-0.5 text-amber-300/80 hover:text-white rounded shrink-0"
              >
                <Pencil className="w-3 h-3" />
              </button>
              {onClearDefaultFolder && (
                <button
                  type="button"
                  onClick={onClearDefaultFolder}
                  title="Clear Default Folder"
                  className="p-0.5 text-amber-300/70 hover:text-rose-400 rounded shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={onChooseDefaultFolder}
              title="Choose a default folder path to auto-load on startup"
              className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#171B24] hover:bg-amber-500/15 text-amber-200 border border-amber-500/25 rounded-md transition-colors"
            >
              <Pin className="w-3.5 h-3.5 text-amber-400" />
              Set Default Folder
            </button>
          ))}

        <button
          type="button"
          onClick={onOpenFolder}
          className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#171B24] hover:bg-white/10 text-slate-200 border border-white/10 rounded-md transition-colors"
        >
          <FolderOpen className="w-3.5 h-3.5 text-orange-400" />
          Open Root Folder
        </button>
      </div>

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{
            top: Math.min(
              contextMenu.y,
              (typeof window !== 'undefined' ? window.innerHeight : 800) - 220
            ),
            left: Math.min(
              contextMenu.x,
              (typeof window !== 'undefined' ? window.innerWidth : 1200) - 190
            ),
          }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-44 rounded-lg border border-white/15 bg-[#151923] shadow-2xl py-1 text-xs"
        >
          {contextMenu.targetType === 'folder' && (
            <>
              <button
                type="button"
                onClick={() => {
                  toggleFavoriteFolder(contextMenu.targetPath, contextMenu.targetName);
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-amber-200 hover:bg-white/[0.08]"
              >
                <Star
                  className={`w-3.5 h-3.5 ${
                    favoritePathSet.has(contextMenu.targetPath)
                      ? 'fill-amber-400 text-amber-400'
                      : 'text-amber-400'
                  }`}
                />
                {favoritePathSet.has(contextMenu.targetPath)
                  ? 'Remove Favorite'
                  : 'Add to Favorites'}
              </button>
              <button
                type="button"
                onClick={() => handleCreateFolderAndRename(contextMenu.targetPath)}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-200 hover:bg-white/[0.08]"
              >
                <FolderPlus className="w-3.5 h-3.5 text-orange-400" />
                New Subfolder
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() =>
              startRename(
                contextMenu.targetType,
                contextMenu.targetPath,
                contextMenu.targetName
              )
            }
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-200 hover:bg-white/[0.08]"
          >
            <Pencil className="w-3.5 h-3.5 text-slate-400" />
            Rename
          </button>
          <button
            type="button"
            onClick={() => {
              const { targetType, targetPath } = contextMenu;
              setContextMenu(null);
              if (targetType === 'folder') {
                setFavoriteFolders((prev) =>
                  prev.filter(
                    (f) => f.path !== targetPath && !f.path.startsWith(`${targetPath}/`)
                  )
                );
              }
              onDeleteNode(targetType, targetPath);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-rose-300 hover:bg-rose-500/15"
          >
            <Trash2 className="w-3.5 h-3.5 text-rose-400" />
            Delete
          </button>
        </div>
      )}

      {/* Floating Instant Hover Preview for any Spine JSON / SKEL file */}
      {hoveredSpine && !contextMenu && (
        <div
          style={{
            top: Math.max(
              12,
              Math.min(
                hoveredSpine.rect.top - 12,
                (typeof window !== 'undefined' ? window.innerHeight : 800) - 245
              )
            ),
            left: hoveredSpine.rect.right + 10,
          }}
          className="fixed z-50 w-52 rounded-xl border border-white/15 bg-[#11141B]/95 backdrop-blur-md shadow-2xl p-2.5 pointer-events-none"
        >
          <div className="aspect-square w-full rounded-lg checkerboard-bg-sm border border-white/[0.08] overflow-hidden flex items-center justify-center">
            {hoveredThumb?.status === 'ready' && hoveredThumb.dataUrl ? (
              <img
                src={hoveredThumb.dataUrl}
                alt={hoveredSpine.file.name}
                className="w-full h-full object-contain p-2"
              />
            ) : hoveredThumb?.status === 'error' ? (
              <span className="text-[11px] text-slate-400">Preview unavailable</span>
            ) : (
              <div className="flex flex-col items-center gap-1.5 text-slate-400">
                <Box className="w-6 h-6 text-orange-400 animate-pulse" />
                <span className="text-[10px] font-mono">Generating thumbnail...</span>
              </div>
            )}
          </div>
          <div className="mt-2 space-y-0.5">
            <p className="text-xs font-semibold text-white truncate">
              {hoveredSpine.file.name}
            </p>
            <p className="text-[10px] font-mono text-slate-400 truncate">
              {hoveredThumb?.status === 'ready'
                ? `v${hoveredThumb.spineVersion || '?'} · ${hoveredThumb.animationsCount} anims · ${hoveredThumb.bonesCount} bones`
                : `Spine ${hoveredSpine.file.detectedVersion || 'auto'}`}
            </p>
          </div>
        </div>
      )}

      {/* Floating Animated Hover Preview for Grouped PNG Sequences */}
      {hoveredSequence && !hoveredSpine && !contextMenu && (
        <HoveredSequenceCard
          seq={hoveredSequence.seq}
          rect={hoveredSequence.rect}
        />
      )}

      {/* Floating Quick-Preview Gallery Popover when hovering the "Spine Only" button */}
      {spineBtnAnchor && allSpineFiles.length > 0 && (
        <div
          onMouseEnter={() => {
            if (spineBtnCloseTimerRef.current) {
              window.clearTimeout(spineBtnCloseTimerRef.current);
              spineBtnCloseTimerRef.current = null;
            }
          }}
          onMouseLeave={scheduleCloseSpineBtnPreview}
          style={{
            top: Math.max(
              12,
              Math.min(
                spineBtnAnchor.top - 8,
                (typeof window !== 'undefined' ? window.innerHeight : 800) - 360
              )
            ),
            left: spineBtnAnchor.right + 10,
          }}
          className="fixed z-50 w-72 max-h-[340px] flex flex-col rounded-xl border border-orange-500/35 bg-[#11141B]/95 backdrop-blur-md shadow-2xl overflow-hidden"
        >
          <div className="px-3 py-2 border-b border-white/[0.08] flex items-center justify-between bg-[#151923]">
            <span className="text-[11px] font-semibold text-orange-200">
              Spine Previews ({allSpineFiles.length})
            </span>
            <span className="text-[10px] font-mono text-slate-400">
              Click to open
            </span>
          </div>

          <div className="p-2.5 grid grid-cols-3 gap-2 overflow-y-auto">
            {allSpineFiles.slice(0, 60).map((file) => {
              const thumb = file.bundleId ? thumbnails[file.bundleId] : undefined;
              const isActive = file.bundleId === activeBundleId;
              return (
                <button
                  key={file.id}
                  type="button"
                  onClick={() => {
                    if (file.bundleId) {
                      onSelectBundle(file.bundleId);
                      setFilterMode('spine-only');
                      setSpineBtnAnchor(null);
                    }
                  }}
                  title={file.path}
                  className={`flex flex-col rounded-lg border p-1 transition-colors text-left ${
                    isActive
                      ? 'bg-orange-500/20 border-orange-500/70'
                      : 'bg-[#171B24] border-white/[0.08] hover:border-orange-400/50'
                  }`}
                >
                  <div className="aspect-square w-full rounded checkerboard-bg-sm overflow-hidden flex items-center justify-center">
                    {thumb?.status === 'ready' && thumb.dataUrl ? (
                      <img
                        src={thumb.dataUrl}
                        alt={file.name}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-contain p-1"
                      />
                    ) : (
                      <Box className="w-4 h-4 text-orange-400/60 animate-pulse" />
                    )}
                  </div>
                  <span className="mt-1 w-full text-[10px] text-slate-200 truncate text-center">
                    {file.name}
                  </span>
                </button>
              );
            })}
          </div>
          {allSpineFiles.length > 60 && (
            <div className="px-3 py-1.5 text-[10px] text-slate-400 border-t border-white/[0.06] bg-[#0D1016] text-center">
              Showing first 60 of {allSpineFiles.length} — use filter to narrow down
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
