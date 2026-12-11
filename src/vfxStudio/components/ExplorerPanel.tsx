import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  Columns2,
  FolderOpen,
  Layers,
  Pencil,
  SlidersHorizontal,
  Square,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AdvancedFilterState,
  BudgetConfig,
  SequenceMeta,
  ThumbFrameMode,
  VfxFolderGroup,
  VfxSequence,
  WindowPaneId,
} from '../types/vfx';
import {
  ActiveDragPayload,
  attachLightweightDragGhost,
  clearActiveDrag,
  getActiveDrag,
  hasExternalFiles,
  setActiveDrag,
} from '../utils/dragState';
import { resolveFrameBlob, thumbnailCache } from '../utils/lruMediaCache';
import { evaluateSequenceQa } from '../utils/qaAnalyzer';
import {
  buildVfxTransferEntries,
  clearCrossWindowDrag,
  getForeignCrossWindowDrag,
  getForeignTransferIdFromDrop,
  SPINESTAGE_XWIN_DRAG_MIME,
  startCrossWindowDrag,
} from '../../utils/crossWindowTransfer';

interface ExplorerPanelProps {
  paneId: WindowPaneId;
  rootName: string;
  groups: VfxFolderGroup[];
  activeFolderPath: string;
  onSetActiveFolder: (path: string) => void;
  selectedSequenceId: string | null;
  multiSelectedIds: Set<string>;
  onChangeMultiSelectedIds: (next: Set<string>) => void;
  onOpenBatchModal: (ids: string[]) => void;
  onOpenMultiCompare: (ids: string[]) => void;
  favoriteIds: Set<string>;
  onToggleFavorite: (seqId: string) => void;
  metaMap: Record<string, SequenceMeta>;
  budgetConfig: BudgetConfig;
  advancedFilter: AdvancedFilterState;
  searchQuery: string;
  columns: 2 | 3 | 4;
  thumbFrameMode: ThumbFrameMode;
  hoverPreviewEnabled: boolean;
  cacheVersion: number;
  crossDragAction?: 'copy' | 'move';
  onSelectSequence: (seq: VfxSequence) => void;
  onAddFilesToFolder: (folderPath: string) => void;
  onRenameSequence: (seq: VfxSequence) => void;
  onRenameSequenceInline?: (seq: VfxSequence, newName: string) => void;
  onRenameFolder?: (folderPath: string, newName: string) => void;
  onDeleteSequence: (seq: VfxSequence) => void;
  onDropSequenceToFolder: (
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
  isFavoritesView: boolean;
  onChangeColumns?: (col: 2 | 3 | 4) => void;
  onChangeThumbFrameMode?: (mode: ThumbFrameMode) => void;
}

const STATUS_DOT: Record<string, string> = {
  wip: 'bg-amber-400',
  review: 'bg-sky-400',
  approved: 'bg-emerald-400',
};

interface SequenceCardProps {
  paneId: WindowPaneId;
  sequence: VfxSequence;
  isSelected: boolean;
  isMultiSelected: boolean;
  isFavorite: boolean;
  meta?: SequenceMeta;
  isOverBudget: boolean;
  budgetHint: string;
  thumbFrameMode: ThumbFrameMode;
  hoverPreviewEnabled: boolean;
  cacheVersion: number;
  onCardClick: (e: React.MouseEvent, seq: VfxSequence) => void;
  onToggleMultiCheck: (seqId: string) => void;
  onToggleFavorite: (seqId: string) => void;
  onRename: (seq: VfxSequence) => void;
  onInlineRename?: (seq: VfxSequence, newName: string) => void;
  onDelete: (seq: VfxSequence) => void;
}

const SequenceCard: React.FC<SequenceCardProps> = React.memo(
  ({
    paneId,
    sequence,
    isSelected,
    isMultiSelected,
    isFavorite,
    meta,
    isOverBudget,
    budgetHint,
    thumbFrameMode,
    hoverPreviewEnabled,
    cacheVersion,
    onCardClick,
    onToggleMultiCheck,
    onToggleFavorite,
    onRename,
    onInlineRename,
    onDelete,
  }) => {
    const cardRef = useRef<HTMLDivElement>(null);
    const [isVisible, setIsVisible] = useState(false);
    const [thumbUrl, setThumbUrl] = useState<string | null>(null);
    const [isHovering, setIsHovering] = useState(false);
    const [hoverFrameUrl, setHoverFrameUrl] = useState<string | null>(null);
    const [hoverIndex, setHoverIndex] = useState(0);
    const [isDragging, setIsDragging] = useState(false);
    const activeTransferIdRef = useRef<string | null>(null);
    const [isEditingName, setIsEditingName] = useState(false);
    const [nameDraft, setNameDraft] = useState(sequence.name);

    useEffect(() => {
      if (!isEditingName) setNameDraft(sequence.name);
    }, [sequence.name, isEditingName]);

    const frameCount = sequence.frames.length;
    const baseFrameIdx =
      thumbFrameMode === 'middle' && frameCount > 1 ? Math.floor(frameCount / 2) : 0;
    const baseFrame = sequence.frames[baseFrameIdx] ?? sequence.frames[0];

    useEffect(() => {
      const el = cardRef.current;
      if (!el) return;
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries[0]?.isIntersecting) {
            setIsVisible(true);
            observer.disconnect();
          }
        },
        { rootMargin: '220px' }
      );
      observer.observe(el);
      return () => observer.disconnect();
    }, []);

    useEffect(() => {
      if (!isVisible || !baseFrame) return;
      let cancelled = false;
      const key = `${sequence.id}|${thumbFrameMode}|${cacheVersion}`;
      const cached = thumbnailCache.get(key);
      if (cached) {
        setThumbUrl(cached);
        return;
      }
      thumbnailCache.loadThumbnail(key, baseFrame).then((url) => {
        if (!cancelled && url) setThumbUrl(url);
      });
      return () => {
        cancelled = true;
      };
    }, [isVisible, sequence.id, baseFrame, thumbFrameMode, cacheVersion]);

    useEffect(() => {
      if (!isHovering || !hoverPreviewEnabled || frameCount <= 1) {
        setHoverFrameUrl(null);
        setHoverIndex(0);
        return;
      }

      let cancelled = false;
      const tempUrls: string[] = [];
      let timerId: number | null = null;
      const startDelay = window.setTimeout(async () => {
        const sampleCount = Math.min(frameCount, 8);
        const step = frameCount / sampleCount;
        const urls: string[] = [];

        for (let i = 0; i < sampleCount; i++) {
          if (cancelled) return;
          const idx = Math.min(frameCount - 1, Math.floor(i * step));
          const f = sequence.frames[idx];
          if (!f) continue;

          if (f.url && f.url.startsWith('data:')) {
            urls.push(f.url);
            continue;
          }
          try {
            const blob = await resolveFrameBlob(f);
            if (!blob || cancelled) continue;
            if (typeof createImageBitmap === 'function') {
              const bmp = await createImageBitmap(blob);
              try {
                const scale = Math.min(200 / bmp.width, 130 / bmp.height, 1);
                const c = document.createElement('canvas');
                c.width = Math.max(1, Math.round(bmp.width * scale));
                c.height = Math.max(1, Math.round(bmp.height * scale));
                const ctx = c.getContext('2d');
                if (ctx) ctx.drawImage(bmp, 0, 0, c.width, c.height);
                const tinyBlob = await new Promise<Blob | null>((r) =>
                  c.toBlob((b) => r(b), 'image/webp', 0.8)
                );
                if (tinyBlob && !cancelled) {
                  const u = URL.createObjectURL(tinyBlob);
                  tempUrls.push(u);
                  urls.push(u);
                }
              } finally {
                bmp.close();
              }
            }
          } catch {
            // Skip frame
          }
        }

        if (cancelled || urls.length === 0) return;
        let cur = 0;
        setHoverFrameUrl(urls[0]);
        setHoverIndex(1);

        timerId = window.setInterval(() => {
          cur = (cur + 1) % urls.length;
          setHoverFrameUrl(urls[cur]);
          setHoverIndex(cur + 1);
        }, 115);
      }, 220);

      return () => {
        cancelled = true;
        window.clearTimeout(startDelay);
        if (timerId !== null) window.clearInterval(timerId);
        for (const u of tempUrls) URL.revokeObjectURL(u);
      };
    }, [isHovering, hoverPreviewEnabled, frameCount, sequence.frames]);

    const displayImg = hoverFrameUrl || thumbUrl;
    const dimText =
      sequence.width && sequence.height
        ? `${sequence.width}×${sequence.height}`
        : sequence.extension.replace('.', '').toUpperCase();

    const commitInlineRename = () => {
      const trimmed = nameDraft.trim();
      setIsEditingName(false);
      if (onInlineRename && trimmed && trimmed !== sequence.name) {
        onInlineRename(sequence, trimmed);
      }
    };

    return (
      <div
        ref={cardRef}
        draggable={!isEditingName}
        onDragStart={(e) => {
          if (isEditingName) {
            e.preventDefault();
            return;
          }
          setIsHovering(false);
          setIsDragging(true);
          setActiveDrag({
            type: 'sequence',
            sourcePane: paneId,
            sequenceId: sequence.id,
            sequenceName: sequence.name,
            sourceFolderPath: sequence.folderPath,
            frameCount: sequence.frames.length,
          });
          const transferId = startCrossWindowDrag('vfx-sequence', sequence.name, () =>
            buildVfxTransferEntries(sequence)
          );
          activeTransferIdRef.current = transferId;
          e.dataTransfer.effectAllowed = 'copyMove';
          e.dataTransfer.setData('text/plain', sequence.id);
          e.dataTransfer.setData(SPINESTAGE_XWIN_DRAG_MIME, transferId);
          attachLightweightDragGhost(e, sequence.name, sequence.frames.length);
        }}
        onDragEnd={() => {
          setIsDragging(false);
          clearActiveDrag();
          const tid = activeTransferIdRef.current;
          activeTransferIdRef.current = null;
          window.setTimeout(() => clearCrossWindowDrag(tid || undefined), 200);
        }}
        onMouseEnter={() => {
          if (!isEditingName && hoverPreviewEnabled && !getActiveDrag()) setIsHovering(true);
        }}
        onMouseLeave={() => setIsHovering(false)}
        onClick={(e) => {
          if (!isEditingName) onCardClick(e, sequence);
        }}
        className={`group relative rounded-xl overflow-hidden cursor-pointer select-none border transition-colors ${
          isDragging ? 'opacity-45 border-dashed border-[#3B82F6]' : ''
        } ${
          isMultiSelected
            ? 'bg-[#172133] border-[#60A5FA] ring-1 ring-[#60A5FA]/50'
            : isSelected
            ? 'bg-[#151923] border-[#3B82F6] ring-1 ring-[#3B82F6]/35'
            : isOverBudget
            ? 'bg-[#151218] border-rose-500/60 hover:border-rose-400'
            : 'bg-[#12151C] border-[#1F242E] hover:border-[#323A4B]'
        }`}
      >
        {/* Top-Left Multi-Select Checkbox + Over-Budget Warning */}
        <div className="absolute top-2 left-2 z-10 flex items-center gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleMultiCheck(sequence.id);
            }}
            title="Toggle multi-selection for Batch or Compare (or Ctrl+Click)"
            className={`p-1 rounded bg-[#0D0F13]/85 text-[#9BA3B4] hover:text-white transition-opacity ${
              isMultiSelected ? 'opacity-100 text-[#60A5FA]' : 'opacity-0 group-hover:opacity-100'
            }`}
          >
            {isMultiSelected ? (
              <CheckSquare className="w-3.5 h-3.5" />
            ) : (
              <Square className="w-3.5 h-3.5" />
            )}
          </button>

          {isOverBudget && (
            <span
              title={budgetHint}
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-600/90 text-[9px] font-semibold text-white"
            >
              <AlertTriangle className="w-2.5 h-2.5" />
              BUDGET
            </span>
          )}
        </div>

        {/* Thumbnail Canvas */}
        <div className="relative aspect-[16/10] w-full bg-checkerboard-thumb overflow-hidden flex items-center justify-center">
          {displayImg ? (
            <img
              src={displayImg}
              alt={sequence.name}
              loading="lazy"
              decoding="async"
              draggable={false}
              className="w-full h-full object-contain p-2 pointer-events-none"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-[#3A4150]">
              <Layers className="w-6 h-6" />
            </div>
          )}

          {/* Hover-only quick actions */}
          <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavorite(sequence.id);
              }}
              title={isFavorite ? 'Remove favorite' : 'Favorite'}
              className={`p-1 rounded bg-[#0D0F13]/85 hover:bg-[#1B2230] ${
                isFavorite ? 'text-amber-400' : 'text-[#9BA3B4] hover:text-white'
              }`}
            >
              <Star className={`w-3 h-3 ${isFavorite ? 'fill-amber-400' : ''}`} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRename(sequence);
              }}
              title="Rename sequence"
              className="p-1 rounded bg-[#0D0F13]/85 hover:bg-[#1B2230] text-[#9BA3B4] hover:text-white"
            >
              <Pencil className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(sequence);
              }}
              title="Delete sequence"
              className="p-1 rounded bg-[#0D0F13]/85 hover:bg-rose-500/20 text-[#9BA3B4] hover:text-rose-400"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>

          {hoverFrameUrl && (
            <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono tabular-nums text-[#60A5FA]">
              {hoverIndex}/{Math.min(frameCount, 8)}
            </div>
          )}
        </div>

        {/* Clean Card Footer */}
        <div className="px-3 py-2 bg-[#131720] border-t border-[#1D222C]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              {meta?.status && meta.status !== 'none' && (
                <span
                  title={`Status: ${meta.status}`}
                  className={`w-2 h-2 rounded-full shrink-0 ${STATUS_DOT[meta.status] || ''}`}
                />
              )}
              {isEditingName ? (
                <input
                  type="text"
                  autoFocus
                  draggable={false}
                  onDragStart={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={commitInlineRename}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') {
                      commitInlineRename();
                    } else if (e.key === 'Escape') {
                      setIsEditingName(false);
                    }
                  }}
                  className="w-full min-w-0 h-5 px-1.5 rounded bg-[#0B0E14] border border-[#3B82F6] text-xs font-semibold text-[#F3F6FC] focus:outline-none select-text"
                />
              ) : (
                <span
                  onDoubleClick={(e) => {
                    if (!onInlineRename || e.ctrlKey || e.metaKey || e.shiftKey) return;
                    e.stopPropagation();
                    onCardClick(e, sequence);
                    setNameDraft(sequence.name);
                    setIsEditingName(true);
                  }}
                  className={`text-xs font-semibold text-[#E6EAF2] truncate ${
                    onInlineRename ? 'cursor-text hover:underline decoration-dotted underline-offset-2' : ''
                  }`}
                  title={onInlineRename ? `${sequence.name} (Double-click name to rename)` : sequence.name}
                >
                  {sequence.name}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {meta && meta.rating > 0 && (
                <span className="text-[10px] font-mono text-amber-400">{'★'.repeat(meta.rating)}</span>
              )}
              {isFavorite && <Star className="w-3 h-3 text-amber-400 fill-amber-400" />}
            </div>
          </div>

          <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#7C8598]">
            <span>
              {frameCount}f <span className="mx-1 text-[#434B5C]">·</span> {dimText}
            </span>
            {meta && meta.tags.length > 0 && (
              <span className="truncate max-w-[110px] font-sans text-[10px] text-[#60A5FA]">
                #{meta.tags[0]}
                {meta.tags.length > 1 ? ` +${meta.tags.length - 1}` : ''}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }
);
SequenceCard.displayName = 'SequenceCard';

const GROUP_CHUNK_SIZE = 20;

export const ExplorerPanel: React.FC<ExplorerPanelProps> = ({
  paneId,
  rootName,
  groups,
  activeFolderPath,
  onSetActiveFolder,
  selectedSequenceId,
  multiSelectedIds,
  onChangeMultiSelectedIds,
  onOpenBatchModal,
  onOpenMultiCompare,
  favoriteIds,
  onToggleFavorite,
  metaMap,
  budgetConfig,
  advancedFilter,
  searchQuery,
  columns,
  thumbFrameMode,
  hoverPreviewEnabled,
  cacheVersion,
  crossDragAction = 'copy',
  onSelectSequence,
  onAddFilesToFolder,
  onRenameSequence,
  onRenameSequenceInline,
  onRenameFolder,
  onDeleteSequence,
  onDropSequenceToFolder,
  onDropCrossWindowToFolder,
  onDropExternalToFolder,
  isFavoritesView,
  onChangeColumns,
  onChangeThumbFrameMode,
}) => {
  const [dragOverFolderPath, setDragOverFolderPath] = useState<string | null>(null);
  const [visibleGroupLimit, setVisibleGroupLimit] = useState(GROUP_CHUNK_SIZE);
  const [renamingFolderPath, setRenamingFolderPath] = useState<string | null>(null);
  const [folderDraft, setFolderDraft] = useState('');
  const lastClickedSeqIdRef = useRef<string | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);

  const query = searchQuery.trim().toLowerCase();

  const filteredGroups = useMemo(() => {
    return groups
      .map((g) => {
        const seqs = g.sequences.filter((seq) => {
          if (isFavoritesView && !favoriteIds.has(seq.id)) return false;
          if (query) {
            const meta = metaMap[seq.id];
            const tagHit = meta?.tags.some((t) => t.toLowerCase().includes(query)) ?? false;
            const noteHit = meta?.notes?.toLowerCase().includes(query) ?? false;
            if (
              !seq.name.toLowerCase().includes(query) &&
              !g.name.toLowerCase().includes(query) &&
              !tagHit &&
              !noteHit
            ) {
              return false;
            }
          }
          const meta = metaMap[seq.id];
          if (advancedFilter.tag && !(meta?.tags.includes(advancedFilter.tag))) return false;
          if (advancedFilter.status !== 'all' && (meta?.status || 'none') !== advancedFilter.status) {
            return false;
          }
          if (
            advancedFilter.collection &&
            !(meta?.collections.includes(advancedFilter.collection))
          ) {
            return false;
          }
          if (advancedFilter.minFrames > 0 && seq.frames.length < advancedFilter.minFrames) {
            return false;
          }
          if (advancedFilter.maxFrames > 0 && seq.frames.length > advancedFilter.maxFrames) {
            return false;
          }
          if (advancedFilter.overBudgetOnly) {
            const rep = evaluateSequenceQa(seq, budgetConfig);
            if (!rep.isOverBudget) return false;
          }
          return true;
        });
        return { ...g, sequences: seqs };
      })
      .filter((g) => {
        if (
          query ||
          isFavoritesView ||
          advancedFilter.tag ||
          advancedFilter.status !== 'all' ||
          advancedFilter.overBudgetOnly ||
          advancedFilter.collection
        ) {
          return g.sequences.length > 0;
        }
        return true;
      });
  }, [groups, query, isFavoritesView, favoriteIds, metaMap, advancedFilter, budgetConfig]);

  // Reset progressive render window when filter/search changes
  useEffect(() => {
    setVisibleGroupLimit(GROUP_CHUNK_SIZE);
  }, [query, isFavoritesView, advancedFilter, groups.length]);

  // Auto-load next 20 folder sections as user scrolls down (keeps DOM tiny on 1,260 folders)
  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || visibleGroupLimit >= filteredGroups.length) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleGroupLimit((n) => Math.min(filteredGroups.length, n + GROUP_CHUNK_SIZE));
        }
      },
      { rootMargin: '400px' }
    );
    obs.observe(sentinel);
    return () => obs.disconnect();
  }, [visibleGroupLimit, filteredGroups.length]);

  const renderedGroups = useMemo(
    () => filteredGroups.slice(0, visibleGroupLimit),
    [filteredGroups, visibleGroupLimit]
  );

  const flatVisibleSeqIds = useMemo(() => {
    const ids: string[] = [];
    for (const g of renderedGroups) {
      for (const s of g.sequences) ids.push(s.id);
    }
    return ids;
  }, [renderedGroups]);

  const handleCardClick = (e: React.MouseEvent, seq: VfxSequence) => {
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(multiSelectedIds);
      if (next.has(seq.id)) next.delete(seq.id);
      else next.add(seq.id);
      onChangeMultiSelectedIds(next);
      lastClickedSeqIdRef.current = seq.id;
      return;
    }
    if (e.shiftKey && lastClickedSeqIdRef.current) {
      const a = flatVisibleSeqIds.indexOf(lastClickedSeqIdRef.current);
      const b = flatVisibleSeqIds.indexOf(seq.id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        const next = new Set(multiSelectedIds);
        for (let i = lo; i <= hi; i++) next.add(flatVisibleSeqIds[i]);
        onChangeMultiSelectedIds(next);
        return;
      }
    }
    lastClickedSeqIdRef.current = seq.id;
    onSelectSequence(seq);
  };

  const handleToggleMultiCheck = (seqId: string) => {
    const next = new Set(multiSelectedIds);
    if (next.has(seqId)) next.delete(seqId);
    else next.add(seqId);
    onChangeMultiSelectedIds(next);
    lastClickedSeqIdRef.current = seqId;
  };

  const gridClass =
    columns === 4
      ? 'grid-cols-2 md:grid-cols-3 xl:grid-cols-4'
      : columns === 3
      ? 'grid-cols-2 lg:grid-cols-3'
      : 'grid-cols-1 sm:grid-cols-2';

  const handleFolderDragOver = (e: React.DragEvent, folderPath: string) => {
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
    if (dragOverFolderPath !== folderPath) {
      setDragOverFolderPath(folderPath);
    }
  };

  const handleFolderDrop = (e: React.DragEvent, folderPath: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverFolderPath(null);

    const internal = getActiveDrag();
    if (internal) {
      if (internal.sourcePane !== paneId || internal.sourceFolderPath !== folderPath) {
        onDropSequenceToFolder(internal, paneId, folderPath);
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

  const selectedArray = useMemo(() => Array.from(multiSelectedIds), [multiSelectedIds]);

  return (
    <section
      onDragOver={(e) => {
        const internal = getActiveDrag();
        const foreign = internal
          ? null
          : getForeignCrossWindowDrag(e.dataTransfer, 'vfx-sequence');
        if (!internal && !foreign && !hasExternalFiles(e.dataTransfer)) return;
        e.preventDefault();
        const isCopy =
          !internal || (internal.sourcePane !== paneId && crossDragAction === 'copy');
        e.dataTransfer.dropEffect = isCopy ? 'copy' : 'move';
      }}
      onDrop={(e) => {
        if (e.defaultPrevented) return;
        e.preventDefault();
        setDragOverFolderPath(null);
        const targetPath = activeFolderPath || groups[0]?.path || '';
        const internal = getActiveDrag();
        if (internal) {
          if (internal.sourcePane !== paneId || internal.sourceFolderPath !== targetPath) {
            onDropSequenceToFolder(internal, paneId, targetPath);
          }
          return;
        }
        const foreignTransferId = getForeignTransferIdFromDrop(e.dataTransfer, 'vfx-sequence');
        if (foreignTransferId && onDropCrossWindowToFolder) {
          onDropCrossWindowToFolder(foreignTransferId, paneId, targetPath);
          return;
        }
        if (hasExternalFiles(e.dataTransfer)) {
          onDropExternalToFolder(e.dataTransfer, targetPath);
        }
      }}
      className="relative flex-1 min-w-0 h-full bg-[#0D0F13] flex flex-col overflow-hidden"
    >
      {/* Explorer Top View Controls Bar (Frame 1 | Mid Frame & 2 | 3 | 4 Columns) */}
      {(onChangeThumbFrameMode || onChangeColumns) && (
        <div className="shrink-0 px-5 py-2 border-b border-[#1A1F29] bg-[#101218] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[#9BA3B4] min-w-0">
            <span className="font-medium text-[#E6EAF2] truncate">{rootName}</span>
            <span className="text-[#555D6E]">·</span>
            <span className="font-mono text-[11px] text-[#7E8799] tabular-nums shrink-0">
              {filteredGroups.reduce((sum, g) => sum + g.sequences.length, 0)} fx
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onChangeThumbFrameMode && (
              <div className="flex items-center p-0.5 rounded-md bg-[#14171F] border border-[#232834] shrink-0">
                {(
                  [
                    { id: 'first', label: 'Frame 1' },
                    { id: 'middle', label: 'Mid Frame' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeThumbFrameMode(opt.id)}
                    className={`px-2.5 py-0.5 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      thumbFrameMode === opt.id
                        ? 'bg-[#252B37] text-[#F3F6FC]'
                        : 'text-[#7E8799] hover:text-[#D0D7E3]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            {onChangeColumns && (
              <div className="flex items-center p-0.5 rounded-md bg-[#14171F] border border-[#232834] shrink-0">
                {([2, 3, 4] as const).map((col) => (
                  <button
                    key={col}
                    type="button"
                    onClick={() => onChangeColumns(col)}
                    title={`Show ${col} columns`}
                    className={`w-7 py-0.5 rounded text-xs font-mono tabular-nums transition-colors ${
                      columns === col
                        ? 'bg-[#252B37] text-[#F3F6FC] font-semibold'
                        : 'text-[#7E8799] hover:text-[#D0D7E3]'
                    }`}
                  >
                    {col}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Floating Multi-Select Batch & Compare Action Bar */}
      {selectedArray.length > 0 && (
        <div className="shrink-0 px-4 py-2 bg-[#132036] border-b border-[#3B82F6]/50 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-[#DBEAFE] font-medium">
            <CheckSquare className="w-4 h-4 text-[#60A5FA]" />
            <span className="font-mono tabular-nums">{selectedArray.length} selected</span>
            <button
              type="button"
              onClick={() => onChangeMultiSelectedIds(new Set(flatVisibleSeqIds))}
              className="text-[11px] text-[#93C5FD] hover:text-white underline"
            >
              Select Visible ({flatVisibleSeqIds.length})
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onOpenMultiCompare(selectedArray.slice(0, 4))}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded bg-[#1D3557] border border-[#3B82F6]/60 text-white hover:bg-[#254570] font-medium"
            >
              <Columns2 className="w-3.5 h-3.5" />
              Compare ({Math.min(4, selectedArray.length)})
            </button>
            <button
              type="button"
              onClick={() => onOpenBatchModal(selectedArray)}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-white font-semibold"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Batch Tools...
            </button>
            <button
              type="button"
              onClick={() => onChangeMultiSelectedIds(new Set())}
              title="Clear selection"
              className="p-1 rounded text-[#93C5FD] hover:text-white hover:bg-white/10"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
        {renderedGroups.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-16 text-[#6F7889]">
            <FolderOpen className="w-9 h-9 mb-3 text-[#3C4454]" />
            <p className="text-sm font-medium text-[#C8D0DF]">
              {isFavoritesView
                ? 'No favorite VFX sequences yet'
                : query
                ? `No VFX found matching "${searchQuery}"`
                : groups.length === 0
                ? 'No VFX folder connected yet'
                : 'No sequences match the active filters'}
            </p>
            <p className="text-xs mt-1 text-[#6F7889]">
              {groups.length === 0
                ? 'Click "Connect / Import Root" in the sidebar or drag PNG sequences / MP4 videos here.'
                : 'Drag PNG sequences or MP4/WebM videos directly into any folder to import.'}
            </p>
          </div>
        ) : (
          <div className="space-y-6 pb-8">
            {renderedGroups.map((group) => {
              const isDropTarget = dragOverFolderPath === group.path;
              const isActive = activeFolderPath === group.path;

              return (
                <section
                  key={group.path || '__root__'}
                  onClick={() => onSetActiveFolder(group.path)}
                  onDragOver={(e) => handleFolderDragOver(e, group.path)}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                      setDragOverFolderPath(null);
                    }
                  }}
                  onDrop={(e) => handleFolderDrop(e, group.path)}
                  className={`rounded-xl transition-colors ${
                    isDropTarget
                      ? 'ring-2 ring-[#3B82F6] bg-[#131C2D]/60 p-3 -m-3'
                      : ''
                  }`}
                >
                  {/* Group Heading */}
                  <div className="flex items-center justify-between gap-3 pb-2.5 mb-3 border-b border-[#191D26]">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      {(() => {
                        const canRenameGroup = Boolean(group.path !== '' && onRenameFolder);
                        const slashIdx = group.path.lastIndexOf('/');
                        const parentPrefix =
                          slashIdx >= 0
                            ? `${group.path.slice(0, slashIdx).replace(/\//g, ' / ')} / `
                            : '';
                        const leafName = slashIdx >= 0 ? group.path.slice(slashIdx + 1) : group.path;
                        const isRenamingGroup = canRenameGroup && renamingFolderPath === group.path;

                        const commitGroupRename = () => {
                          const trimmed = folderDraft.trim();
                          setRenamingFolderPath(null);
                          if (onRenameFolder && trimmed && trimmed !== leafName) {
                            onRenameFolder(group.path, trimmed);
                          }
                        };

                        if (isRenamingGroup) {
                          return (
                            <div className="flex items-center gap-1 min-w-0 flex-1 max-w-sm">
                              {parentPrefix && (
                                <span className="text-sm font-semibold text-[#7E8799] shrink-0">
                                  {parentPrefix}
                                </span>
                              )}
                              <input
                                type="text"
                                autoFocus
                                draggable={false}
                                onDragStart={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                }}
                                value={folderDraft}
                                onChange={(e) => setFolderDraft(e.target.value)}
                                onClick={(e) => e.stopPropagation()}
                                onMouseDown={(e) => e.stopPropagation()}
                                onFocus={(e) => e.currentTarget.select()}
                                onBlur={commitGroupRename}
                                onKeyDown={(e) => {
                                  e.stopPropagation();
                                  if (e.key === 'Enter') {
                                    commitGroupRename();
                                  } else if (e.key === 'Escape') {
                                    setRenamingFolderPath(null);
                                  }
                                }}
                                className="flex-1 min-w-0 h-6 px-2 rounded bg-[#0B0E14] border border-[#3B82F6] text-sm font-semibold text-[#F3F6FC] focus:outline-none select-text"
                              />
                            </div>
                          );
                        }

                        return (
                          <h2
                            onDoubleClick={(e) => {
                              if (!canRenameGroup) return;
                              e.stopPropagation();
                              onSetActiveFolder(group.path);
                              setFolderDraft(leafName);
                              setRenamingFolderPath(group.path);
                            }}
                            title={
                              canRenameGroup
                                ? `${group.name.replace(/\//g, ' / ')} (Double-click name to rename)`
                                : undefined
                            }
                            className={`text-sm font-semibold truncate ${
                              isActive ? 'text-[#F3F6FC]' : 'text-[#D7DFEC]'
                            } ${
                              canRenameGroup
                                ? 'cursor-text hover:underline decoration-dotted underline-offset-2'
                                : ''
                            }`}
                          >
                            {group.path === '' ? rootName : group.name.replace(/\//g, ' / ')}
                          </h2>
                        );
                      })()}
                      {isDropTarget && (
                        <span className="text-[11px] text-[#60A5FA] font-medium">
                          Drop to add here
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAddFilesToFolder(group.path);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7E8799] hover:text-[#60A5FA] transition-colors"
                      >
                        <Upload className="w-3 h-3" />
                        Add Files
                      </button>
                      <span className="text-[11px] font-mono tabular-nums text-[#677082]">
                        {group.sequences.length} fx
                      </span>
                    </div>
                  </div>

                  {/* Sequence Grid */}
                  {group.sequences.length === 0 ? (
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddFilesToFolder(group.path);
                      }}
                      className="rounded-xl border border-dashed border-[#232936] bg-[#10131A] hover:border-[#3B82F6]/60 py-7 px-4 text-center cursor-pointer transition-colors"
                    >
                      <p className="text-xs text-[#8A94A6]">
                        Empty folder — Drag PNG sequence or MP4/WebM here, or click to import
                      </p>
                    </div>
                  ) : (
                    <div className={`grid ${gridClass} gap-3.5`}>
                      {group.sequences.map((seq) => {
                        const qa = evaluateSequenceQa(seq, budgetConfig);
                        return (
                          <SequenceCard
                            key={seq.id}
                            paneId={paneId}
                            sequence={seq}
                            isSelected={seq.id === selectedSequenceId}
                            isMultiSelected={multiSelectedIds.has(seq.id)}
                            isFavorite={favoriteIds.has(seq.id)}
                            meta={metaMap[seq.id]}
                            isOverBudget={qa.isOverBudget}
                            budgetHint={qa.issues.map((i) => i.message).join(' | ')}
                            thumbFrameMode={thumbFrameMode}
                            hoverPreviewEnabled={hoverPreviewEnabled}
                            cacheVersion={cacheVersion}
                            onCardClick={handleCardClick}
                            onToggleMultiCheck={handleToggleMultiCheck}
                            onToggleFavorite={onToggleFavorite}
                            onRename={onRenameSequence}
                            onInlineRename={onRenameSequenceInline}
                            onDelete={onDeleteSequence}
                          />
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}

            {/* Progressive Chunk Loader Sentinel */}
            {visibleGroupLimit < filteredGroups.length && (
              <div
                ref={loadMoreSentinelRef}
                className="flex items-center justify-center py-4 gap-3"
              >
                <span className="text-xs font-mono text-[#7E8799]">
                  Showing {renderedGroups.length} of {filteredGroups.length} folders
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setVisibleGroupLimit((n) => Math.min(filteredGroups.length, n + 40))
                  }
                  className="px-3 py-1 rounded bg-[#181D28] border border-[#283042] text-xs text-[#C8D0DF] hover:text-white"
                >
                  Load More Folders
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
