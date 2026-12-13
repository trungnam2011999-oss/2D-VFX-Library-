import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  Minimize2,
  Pencil,
  Plus,
  Search,
  Star,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AdvancedFilterState,
  ReviewStatus,
  VfxFolderGroup,
  WindowPaneId,
} from '../types/vfx';
import { ActiveDragPayload, getActiveDrag, hasExternalFiles } from '../utils/dragState';
import {
  getForeignCrossWindowDrag,
  getForeignTransferIdFromDrop,
} from '../../utils/crossWindowTransfer';

export type LibraryFilter =
  | { type: 'all' }
  | { type: 'favorites' }
  | { type: 'folder'; path: string };

interface SidebarPanelProps {
  paneId: WindowPaneId;
  groups: VfxFolderGroup[];
  totalSequences: number;
  favoritesCount: number;
  overBudgetCount: number;
  libraryFilter: LibraryFilter;
  activeFolderPath: string;
  advancedFilter: AdvancedFilterState;
  collections: string[];
  allTags: string[];
  onChangeAdvancedFilter: (patch: Partial<AdvancedFilterState>) => void;
  onCreateCollection: (name: string) => void;
  onSelectFilter: (filter: LibraryFilter) => void;
  onCreateFolder: () => void;
  onRenameFolder?: (folderPath: string, newName: string) => void;
  onDeleteFolder: (folder: VfxFolderGroup) => void;
  onOpenRootFolder: () => void;
  crossDragAction?: 'copy' | 'move';
  onDropInternalToFolder: (
    payload: ActiveDragPayload,
    targetPane: WindowPaneId,
    targetFolderPath: string
  ) => void;
  onDropCrossWindowToFolder?: (
    transferId: string,
    targetPane: WindowPaneId,
    targetFolderPath: string
  ) => void;
  onDropExternalToFolder: (dt: DataTransfer, targetFolderPath: string) => void;
}

interface TreeNode {
  key: string;
  label: string;
  depth: number;
  folder?: VfxFolderGroup;
  totalFx: number;
  children: TreeNode[];
}

interface FlatTreeRow {
  key: string;
  label: string;
  depth: number;
  folder?: VfxFolderGroup;
  totalFx: number;
  hasChildren: boolean;
  isCollapsed: boolean;
}

const ROW_HEIGHT = 30;
const OVERSCAN = 12;

export const SidebarPanel: React.FC<SidebarPanelProps> = ({
  paneId,
  groups,
  totalSequences,
  favoritesCount,
  overBudgetCount,
  libraryFilter,
  activeFolderPath,
  advancedFilter,
  collections,
  allTags,
  onChangeAdvancedFilter,
  onCreateCollection,
  onSelectFilter,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onOpenRootFolder,
  crossDragAction = 'copy',
  onDropInternalToFolder,
  onDropCrossWindowToFolder,
  onDropExternalToFolder,
}) => {
  const [dragOverPath, setDragOverPath] = useState<string | null>(null);
  const [folderQuery, setFolderQuery] = useState('');
  const [hideEmptyFolders, setHideEmptyFolders] = useState(false);
  const [collapseImagesSub, setCollapseImagesSub] = useState(true);
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(() => new Set());
  const [showFiltersPanel, setShowFiltersPanel] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [renamingFolderKey, setRenamingFolderKey] = useState<string | null>(null);
  const [folderRenameDraft, setFolderRenameDraft] = useState('');

  // Virtual scroll state for 1,260+ folders
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(420);

  const visibleRows: FlatTreeRow[] = useMemo(() => {
    const q = folderQuery.trim().toLowerCase();

    let filtered = groups.filter((g) => {
      if (hideEmptyFolders && g.sequences.length === 0) return false;
      if (q && !g.name.toLowerCase().includes(q) && !g.path.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    // Smart collapse intermediate "<parent>/images" subfolder when parent itself has 0 direct FX
    const collapsedPathMap = new Map<string, string>();
    if (collapseImagesSub) {
      const byPath = new Map(filtered.map((g) => [g.path, g]));
      const skipPaths = new Set<string>();
      for (const g of filtered) {
        if (g.path && g.sequences.length === 0) {
          const imgChild = byPath.get(`${g.path}/images`);
          if (imgChild && imgChild.sequences.length > 0) {
            skipPaths.add(g.path);
            collapsedPathMap.set(imgChild.path, `${g.name} / images`);
          }
        }
      }
      if (skipPaths.size > 0) {
        filtered = filtered.filter((g) => !skipPaths.has(g.path));
      }
    }

    // Build collapsible tree when not searching
    if (q) {
      return filtered.map((g) => ({
        key: g.path || '__root__',
        label: collapsedPathMap.get(g.path) || g.name,
        depth: 0,
        folder: g,
        totalFx: g.sequences.length,
        hasChildren: false,
        isCollapsed: false,
      }));
    }

    const rootNodes: TreeNode[] = [];
    const nodeMap = new Map<string, TreeNode>();

    for (const g of filtered) {
      if (g.path === '') {
        const node: TreeNode = {
          key: '__root__',
          label: g.name,
          depth: 0,
          folder: g,
          totalFx: g.sequences.length,
          children: [],
        };
        rootNodes.push(node);
        continue;
      }

      const displayOverride = collapsedPathMap.get(g.path);
      if (displayOverride) {
        const parts = g.path.split('/');
        const parentKey = parts.slice(0, -2).join('/');
        const node: TreeNode = {
          key: g.path,
          label: `${parts[parts.length - 2]} / images`,
          depth: Math.max(0, parts.length - 2),
          folder: g,
          totalFx: g.sequences.length,
          children: [],
        };
        nodeMap.set(g.path, node);
        if (parentKey && nodeMap.has(parentKey)) {
          nodeMap.get(parentKey)!.children.push(node);
        } else {
          rootNodes.push(node);
        }
        continue;
      }

      const segments = g.path.split('/').filter(Boolean);
      let curPath = '';
      let parentNode: TreeNode | null = null;
      for (let i = 0; i < segments.length; i++) {
        curPath = curPath ? `${curPath}/${segments[i]}` : segments[i];
        let node = nodeMap.get(curPath);
        if (!node) {
          node = {
            key: curPath,
            label: segments[i],
            depth: i,
            folder: i === segments.length - 1 ? g : undefined,
            totalFx: 0,
            children: [],
          };
          nodeMap.set(curPath, node);
          if (parentNode) {
            parentNode.children.push(node);
          } else {
            rootNodes.push(node);
          }
        } else if (i === segments.length - 1) {
          node.folder = g;
        }
        parentNode = node;
      }
    }

    const sumFx = (node: TreeNode): number => {
      const own = node.folder?.sequences.length ?? 0;
      const childSum = node.children.reduce((acc, c) => acc + sumFx(c), 0);
      node.totalFx = own + childSum;
      return node.totalFx;
    };
    rootNodes.forEach(sumFx);

    const flat: FlatTreeRow[] = [];
    const walk = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        const hasChildren = n.children.length > 0;
        const isCollapsed = collapsedKeys.has(n.key);
        flat.push({
          key: n.key,
          label: n.label,
          depth: n.depth,
          folder: n.folder,
          totalFx: n.folder ? n.folder.sequences.length : n.totalFx,
          hasChildren,
          isCollapsed,
        });
        if (hasChildren && !isCollapsed) {
          walk(n.children);
        }
      }
    };
    walk(rootNodes);
    return flat;
  }, [groups, folderQuery, hideEmptyFolders, collapseImagesSub, collapsedKeys]);

  const toggleCollapseNode = (key: string) => {
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleDragOver = (e: React.DragEvent, folderPath: string) => {
    const internal = getActiveDrag();
    const foreign = internal
      ? null
      : getForeignCrossWindowDrag(e.dataTransfer, 'vfx-sequence');
    if (!internal && !foreign && !hasExternalFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    const isCopy =
      !internal || (internal.sourcePane !== paneId && crossDragAction === 'copy');
    e.dataTransfer.dropEffect = isCopy ? 'copy' : 'move';
    if (dragOverPath !== folderPath) setDragOverPath(folderPath);
  };

  const handleDrop = (e: React.DragEvent, folderPath: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverPath(null);
    const internal = getActiveDrag();
    if (internal) {
      if (internal.sourcePane !== paneId || internal.sourceFolderPath !== folderPath) {
        onDropInternalToFolder(internal, paneId, folderPath);
      }
      return;
    }
    const foreignTransferId = getForeignTransferIdFromDrop(e.dataTransfer, 'vfx-sequence');
    if (foreignTransferId && onDropCrossWindowToFolder) {
      onDropCrossWindowToFolder(foreignTransferId, paneId, folderPath);
      return;
    }
    if (hasExternalFiles(e.dataTransfer)) {
      onDropExternalToFolder(e.dataTransfer, folderPath);
    }
  };

  const totalListHeight = visibleRows.length * ROW_HEIGHT;
  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIdx = Math.min(
    visibleRows.length,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN
  );
  const slicedRows = visibleRows.slice(startIdx, endIdx);

  const hasActiveAdvFilter =
    Boolean(advancedFilter.tag) ||
    advancedFilter.status !== 'all' ||
    advancedFilter.overBudgetOnly ||
    Boolean(advancedFilter.collection) ||
    advancedFilter.minFrames > 0;

  return (
    <aside className="w-[244px] shrink-0 h-full bg-[var(--c-0e1015)] border-r border-[var(--c-1f242e)] flex flex-col select-none">
      {/* Library Section */}
      <div className="px-3 pt-3 pb-2 space-y-0.5 shrink-0">
        <div className="px-2 pb-1 text-[11px] font-medium text-[var(--c-6b7280)] tracking-wide flex items-center justify-between">
          <span>Library</span>
          <button
            type="button"
            onClick={() => setShowFiltersPanel((v) => !v)}
            className={`text-[10px] font-medium px-1.5 py-0.5 rounded transition-colors ${
              showFiltersPanel || hasActiveAdvFilter
                ? 'bg-[var(--c-1d3557)] text-[var(--c-93c5fd)]'
                : 'text-[var(--c-6f7889)] hover:text-[var(--ink-hi)]'
            }`}
          >
            {hasActiveAdvFilter ? 'Filters ●' : 'Filters'}
          </button>
        </div>

        <button
          type="button"
          onClick={() => onSelectFilter({ type: 'all' })}
          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
            libraryFilter.type === 'all' && !advancedFilter.overBudgetOnly
              ? 'bg-[var(--c-19202d)] text-[var(--c-f3f6fc)]'
              : 'text-[var(--c-9ba3b4)] hover:bg-[var(--c-151821)] hover:text-[var(--c-e6eaf2)]'
          }`}
        >
          <span className="flex items-center gap-2 min-w-0">
            <LayoutGrid className="w-3.5 h-3.5 text-[var(--c-7e8799)] shrink-0" />
            <span className="truncate">All Sequences</span>
          </span>
          <span className="text-[11px] font-mono tabular-nums text-[var(--c-7e8799)]">
            {totalSequences}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelectFilter({ type: 'favorites' })}
          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
            libraryFilter.type === 'favorites'
              ? 'bg-[var(--c-19202d)] text-[var(--c-f3f6fc)]'
              : 'text-[var(--c-9ba3b4)] hover:bg-[var(--c-151821)] hover:text-[var(--c-e6eaf2)]'
          }`}
        >
          <span className="flex items-center gap-2 min-w-0">
            <Star className="w-3.5 h-3.5 text-[var(--c-7e8799)] shrink-0" />
            <span className="truncate">Favorites</span>
          </span>
          <span className="text-[11px] font-mono tabular-nums text-[var(--c-7e8799)]">
            {favoritesCount}
          </span>
        </button>

        {overBudgetCount > 0 && (
          <button
            type="button"
            onClick={() =>
              onChangeAdvancedFilter({ overBudgetOnly: !advancedFilter.overBudgetOnly })
            }
            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
              advancedFilter.overBudgetOnly
                ? 'bg-[var(--c-f43f5e)]/20 text-[var(--c-fda4af)] border border-[var(--c-f43f5e)]/40'
                : 'text-[var(--c-fb7185)]/90 hover:bg-[var(--c-f43f5e)]/10'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Over Budget</span>
            </span>
            <span className="text-[11px] font-mono tabular-nums">{overBudgetCount}</span>
          </button>
        )}
      </div>

      {/* Collapsible Advanced Filters & Boards */}
      {showFiltersPanel && (
        <div className="mx-3 mb-2 p-2 rounded-md bg-[var(--c-12151d)] border border-[var(--c-222836)] space-y-2 text-[11px] shrink-0">
          {/* Status */}
          <div>
            <div className="text-[10px] text-[var(--c-7e8799)] mb-1">Review Status</div>
            <div className="grid grid-cols-4 gap-1">
              {(['all', 'wip', 'review', 'approved'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => onChangeAdvancedFilter({ status: st as ReviewStatus | 'all' })}
                  className={`py-0.5 rounded text-[10px] capitalize transition-colors ${
                    advancedFilter.status === st
                      ? 'bg-[var(--c-3b82f6)] text-white font-semibold'
                      : 'bg-[var(--c-181c26)] text-[var(--c-8a94a6)] hover:text-[var(--ink-hi)]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {/* Tags */}
          {allTags.length > 0 && (
            <div>
              <div className="flex items-center gap-1 text-[10px] text-[var(--c-7e8799)] mb-1">
                <Tag className="w-2.5 h-2.5" />
                Tags
              </div>
              <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto">
                {allTags.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() =>
                      onChangeAdvancedFilter({ tag: advancedFilter.tag === t ? '' : t })
                    }
                    className={`px-1.5 py-0.5 rounded text-[10px] transition-colors ${
                      advancedFilter.tag === t
                        ? 'bg-[var(--c-3b82f6)] text-white'
                        : 'bg-[var(--c-181c26)] text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)]'
                    }`}
                  >
                    #{t}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Collections / Boards */}
          <div>
            <div className="flex items-center gap-1 text-[10px] text-[var(--c-7e8799)] mb-1">
              <Bookmark className="w-2.5 h-2.5" />
              Project Boards
            </div>
            <div className="flex flex-wrap gap-1 mb-1">
              {collections.map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() =>
                    onChangeAdvancedFilter({
                      collection: advancedFilter.collection === col ? '' : col,
                    })
                  }
                  className={`px-1.5 py-0.5 rounded text-[10px] transition-colors ${
                    advancedFilter.collection === col
                      ? 'bg-[var(--c-059669)] text-white'
                      : 'bg-[var(--c-181c26)] text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)]'
                  }`}
                >
                  {col}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={newCollectionName}
                onChange={(e) => setNewCollectionName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newCollectionName.trim()) {
                    onCreateCollection(newCollectionName.trim());
                    setNewCollectionName('');
                  }
                }}
                placeholder="New board..."
                className="flex-1 min-w-0 h-6 px-1.5 rounded bg-[var(--c-0d0f13)] border border-[var(--c-252b37)] text-[10px] text-[var(--c-e6eaf2)] focus:outline-none focus:border-[var(--c-3b82f6)]"
              />
              <button
                type="button"
                onClick={() => {
                  if (newCollectionName.trim()) {
                    onCreateCollection(newCollectionName.trim());
                    setNewCollectionName('');
                  }
                }}
                className="h-6 px-1.5 rounded bg-[var(--c-1e2430)] text-[var(--c-c8d0df)] hover:text-[var(--ink-hi)]"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>

          {hasActiveAdvFilter && (
            <button
              type="button"
              onClick={() =>
                onChangeAdvancedFilter({
                  tag: '',
                  status: 'all',
                  minFrames: 0,
                  maxFrames: 0,
                  overBudgetOnly: false,
                  collection: '',
                })
              }
              className="w-full py-1 rounded bg-[var(--c-1a202d)] text-[10px] text-[var(--c-93c5fd)] hover:text-[var(--ink-hi)]"
            >
              Clear All Filters
            </button>
          )}
        </div>
      )}

      {/* Folders Header + Search + Tree Controls */}
      <div className="px-3 pt-2 pb-1.5 border-t border-[var(--c-181c24)] space-y-1.5 shrink-0">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--c-6b7280)]">
            <span>Folders</span>
            <span className="font-mono tabular-nums text-[var(--c-555d6e)]">{groups.length}</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCollapseImagesSub((v) => !v)}
              title="Auto-collapse intermediate '/images' folders"
              className={`p-1 rounded transition-colors ${
                collapseImagesSub ? 'text-[var(--c-60a5fa)] bg-[var(--c-192336)]' : 'text-[var(--c-6f7889)] hover:text-[var(--ink-hi)]'
              }`}
            >
              <Minimize2 className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setHideEmptyFolders((v) => !v)}
              title={hideEmptyFolders ? 'Showing non-empty folders only' : 'Hide empty folders'}
              className={`p-1 rounded transition-colors ${
                hideEmptyFolders ? 'text-[var(--c-60a5fa)] bg-[var(--c-192336)]' : 'text-[var(--c-6f7889)] hover:text-[var(--ink-hi)]'
              }`}
            >
              {hideEmptyFolders ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
            </button>
            <button
              type="button"
              onClick={onCreateFolder}
              title="Create new VFX folder"
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] text-[var(--c-7e8799)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-19202d)] transition-colors"
            >
              <Plus className="w-3 h-3" />
              New
            </button>
          </div>
        </div>

        {/* Fast Folder Filter */}
        <div className="relative">
          <Search className="w-3 h-3 text-[var(--c-5d6678)] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={folderQuery}
            onChange={(e) => setFolderQuery(e.target.value)}
            placeholder="Find folder..."
            className="w-full h-6 pl-6 pr-2 rounded bg-[var(--c-12151d)] border border-[var(--c-212632)] text-[11px] text-[var(--c-e6eaf2)] placeholder-[var(--c-555d6e)] focus:outline-none focus:border-[var(--c-3b82f6)]"
          />
        </div>
      </div>

      {/* Virtualized Collapsible Folder Tree (smooth at 1,260+ folders) */}
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          setScrollTop(el.scrollTop);
          if (el.clientHeight !== viewportHeight) {
            setViewportHeight(el.clientHeight);
          }
        }}
        className="flex-1 min-h-0 overflow-y-auto px-2 pb-2"
      >
        <div style={{ height: `${totalListHeight}px`, position: 'relative' }}>
          {slicedRows.map((row, idx) => {
            const actualIndex = startIdx + idx;
            const folder = row.folder;
            const targetPath = folder?.path ?? row.key;
            const isSelected =
              folder && libraryFilter.type === 'folder' && libraryFilter.path === folder.path;
            const isActiveTarget = folder && activeFolderPath === folder.path;
            const isDragOver = folder && dragOverPath === folder.path;
            const canRename = Boolean(folder && folder.path !== '' && onRenameFolder);
            const isRenaming = canRename && renamingFolderKey === row.key;
            const leafName = folder?.path ? folder.path.split('/').pop() || folder.name : row.label;

            const startFolderRename = (e: React.MouseEvent) => {
              if (!canRename || !folder) return;
              e.stopPropagation();
              onSelectFilter({ type: 'folder', path: folder.path });
              setRenamingFolderKey(row.key);
              setFolderRenameDraft(leafName);
            };

            const commitFolderRename = () => {
              const trimmed = folderRenameDraft.trim();
              setRenamingFolderKey(null);
              if (folder && onRenameFolder && trimmed && trimmed !== leafName) {
                onRenameFolder(folder.path, trimmed);
              }
            };

            return (
              <div
                key={row.key}
                style={{
                  position: 'absolute',
                  top: `${actualIndex * ROW_HEIGHT}px`,
                  left: 0,
                  right: 0,
                  height: `${ROW_HEIGHT}px`,
                  paddingLeft: `${Math.min(row.depth, 5) * 12 + 4}px`,
                }}
                onDragOver={folder ? (e) => handleDragOver(e, folder.path) : undefined}
                onDragLeave={folder ? () => setDragOverPath(null) : undefined}
                onDrop={folder ? (e) => handleDrop(e, folder.path) : undefined}
                className={`group flex items-center justify-between pr-1.5 rounded-md text-xs transition-colors cursor-pointer ${
                  isDragOver
                    ? 'bg-[var(--c-1d3557)] text-[var(--ink-hi)] ring-1 ring-[var(--c-3b82f6)]'
                    : isSelected
                    ? 'bg-[var(--c-19202d)] text-[var(--c-f3f6fc)] font-medium'
                    : isActiveTarget
                    ? 'bg-[var(--c-141923)] text-[var(--c-d7dfec)]'
                    : 'text-[var(--c-8f98aa)] hover:bg-[var(--c-141720)] hover:text-[var(--c-e6eaf2)]'
                }`}
                onClick={() => {
                  if (isRenaming) return;
                  if (folder) {
                    onSelectFilter({ type: 'folder', path: folder.path });
                  } else if (row.hasChildren) {
                    toggleCollapseNode(row.key);
                  }
                }}
              >
                <div className="flex items-center gap-1 min-w-0 flex-1">
                  {row.hasChildren ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleCollapseNode(row.key);
                      }}
                      className="p-0.5 text-[var(--c-646e82)] hover:text-[var(--ink-hi)] shrink-0"
                    >
                      {row.isCollapsed ? (
                        <ChevronRight className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
                      )}
                    </button>
                  ) : (
                    <span className="w-3 shrink-0" />
                  )}

                  {isSelected || isDragOver ? (
                    <FolderOpen className="w-3.5 h-3.5 text-[var(--c-60a5fa)] shrink-0" />
                  ) : (
                    <Folder className="w-3.5 h-3.5 text-[var(--c-5d6678)] shrink-0" />
                  )}

                  {isRenaming ? (
                    <input
                      type="text"
                      autoFocus
                      draggable={false}
                      onDragStart={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      value={folderRenameDraft}
                      onChange={(e) => setFolderRenameDraft(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      onMouseDown={(e) => e.stopPropagation()}
                      onFocus={(e) => e.currentTarget.select()}
                      onBlur={commitFolderRename}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') {
                          commitFolderRename();
                        } else if (e.key === 'Escape') {
                          setRenamingFolderKey(null);
                        }
                      }}
                      className="w-full min-w-0 h-5 px-1.5 rounded bg-[var(--c-0b0e14)] border border-[var(--c-3b82f6)] text-xs text-[var(--ink-hi)] focus:outline-none select-text"
                    />
                  ) : canRename ? (
                    <span
                      onDoubleClick={startFolderRename}
                      className="truncate cursor-text hover:underline decoration-dotted underline-offset-2"
                      title={`${targetPath || row.label} (Double-click name to rename)`}
                    >
                      {row.label}
                    </span>
                  ) : (
                    <span className="truncate" title={targetPath || row.label}>
                      {row.label}
                    </span>
                  )}
                </div>

                {!isRenaming && (
                  <div className="flex items-center gap-0.5 shrink-0 ml-1">
                    <span className="text-[11px] font-mono tabular-nums text-[var(--c-677082)] mr-0.5">
                      {row.totalFx}
                    </span>
                    {canRename && (
                      <button
                        type="button"
                        onClick={startFolderRename}
                        title={`Rename folder ${leafName}`}
                        className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-[var(--c-6f7889)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-1e2430)] transition-all"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    )}
                    {folder && folder.path !== '' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteFolder(folder);
                        }}
                        title={`Delete folder ${folder.name}`}
                        className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-[var(--c-6f7889)] hover:text-[var(--c-fb7185)] hover:bg-[var(--c-f43f5e)]/10 transition-all"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom Sticky Actions */}
      <div className="p-3 border-t border-[var(--c-181c24)] space-y-2 shrink-0">
        <button
          type="button"
          onClick={onOpenRootFolder}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[var(--c-3b82f6)] hover:bg-[var(--c-2563eb)] text-xs font-semibold text-white border border-[var(--c-60a5fa)]/50 shadow-md shadow-[var(--c-3b82f6)]/20 transition-all"
        >
          <Upload className="w-3.5 h-3.5 text-[var(--ink-hi)] shrink-0" />
          Connect / Import Root
        </button>

        <div className="flex items-center gap-1.5 px-1 pt-0.5 text-[10px] text-[var(--c-555d6e)]">
          <FolderPlus className="w-3 h-3 shrink-0" />
          <span className="truncate">Drag PNG / MP4 onto any folder</span>
        </div>
      </div>
    </aside>
  );
};
