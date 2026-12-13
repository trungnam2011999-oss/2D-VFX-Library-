import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Copy,
  Move,
  RotateCcw,
  ScanSearch,
  Scissors,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { FrameEditOp, VfxSequence } from '../types/vfx';
import { thumbnailCache } from '../utils/lruMediaCache';
import { detectDuplicateFrames } from '../utils/spineVfxUtils';

interface FrameTimelineEditorProps {
  sequence: VfxSequence;
  frameOps: FrameEditOp[];
  currentFrameIndex: number;
  trimIn: number;
  trimOut: number;
  onSelectFrame: (idx: number) => void;
  onChangeFrameOps: (next: FrameEditOp[], label: string) => void;
  onChangeTrimRange: (trimIn: number, trimOut: number) => void;
}

export const FrameTimelineEditor: React.FC<FrameTimelineEditorProps> = ({
  sequence,
  frameOps,
  currentFrameIndex,
  trimIn,
  trimOut,
  onSelectFrame,
  onChangeFrameOps,
  onChangeTrimRange,
}) => {
  const [thumbs, setThumbs] = useState<Record<number, string>>({});
  const [dupSet, setDupSet] = useState<Set<number>>(new Set());
  const [emptySet, setEmptySet] = useState<Set<number>>(new Set());
  const [firstLastDiff, setFirstLastDiff] = useState<number | null>(null);
  const [isScanningDups, setIsScanningDups] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setThumbs({});
    setDupSet(new Set());
    setEmptySet(new Set());
    setFirstLastDiff(null);

    const loadAll = async () => {
      const limit = Math.min(sequence.frames.length, 96);
      for (let i = 0; i < limit; i++) {
        if (cancelled) return;
        const key = `${sequence.id}|tl|${i}|${sequence.frames[i].name}`;
        const url = await thumbnailCache.loadThumbnail(key, sequence.frames[i]);
        if (!cancelled && url) {
          setThumbs((prev) => ({ ...prev, [i]: url }));
        }
      }
    };
    void loadAll();
    return () => {
      cancelled = true;
    };
  }, [sequence.id, sequence.frames]);

  const effectiveOut = trimOut < 0 ? frameOps.length - 1 : Math.min(frameOps.length - 1, trimOut);
  const effectiveIn = Math.max(0, Math.min(trimIn, effectiveOut));
  const activeOp = frameOps[currentFrameIndex] || null;

  const handleScanDuplicates = async () => {
    setIsScanningDups(true);
    try {
      const res = await detectDuplicateFrames(sequence);
      setDupSet(new Set(res.duplicateIndices));
      setEmptySet(new Set(res.emptyIndices));
      setFirstLastDiff(res.firstLastDiff);
    } finally {
      setIsScanningDups(false);
    }
  };

  const handleStripDuplicates = () => {
    if (dupSet.size === 0 || frameOps.length <= 1) return;
    const filtered = frameOps.filter((op) => !dupSet.has(op.sourceIndex));
    if (filtered.length > 0 && filtered.length < frameOps.length) {
      onChangeFrameOps(filtered, `Remove ${frameOps.length - filtered.length} duplicate frames`);
      setDupSet(new Set());
    }
  };

  const handleDuplicateCurrent = () => {
    if (!activeOp) return;
    const clone: FrameEditOp = {
      ...activeOp,
      id: `fop_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    };
    const next = [...frameOps];
    next.splice(currentFrameIndex + 1, 0, clone);
    onChangeFrameOps(next, `Duplicate frame #${currentFrameIndex + 1}`);
  };

  const handleDeleteCurrent = () => {
    if (frameOps.length <= 1) return;
    const next = frameOps.filter((_, idx) => idx !== currentFrameIndex);
    onChangeFrameOps(next, `Delete frame #${currentFrameIndex + 1}`);
    onSelectFrame(Math.min(currentFrameIndex, next.length - 1));
  };

  const handleInterpolateNext = () => {
    if (currentFrameIndex >= frameOps.length - 1) return;
    const a = frameOps[currentFrameIndex];
    const b = frameOps[currentFrameIndex + 1];
    const blended: FrameEditOp = {
      id: `fop_interp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sourceIndex: a.sourceIndex,
      blendWithIndex: b.sourceIndex,
      offsetX: Math.round((a.offsetX + b.offsetX) / 2),
      offsetY: Math.round((a.offsetY + b.offsetY) / 2),
    };
    const next = [...frameOps];
    next.splice(currentFrameIndex + 1, 0, blended);
    onChangeFrameOps(next, `Interpolate frame between #${currentFrameIndex + 1} & #${currentFrameIndex + 2}`);
  };

  const handleReverseSelectedRange = () => {
    if (effectiveOut <= effectiveIn) return;
    const next = [...frameOps];
    const slice = next.slice(effectiveIn, effectiveOut + 1).reverse();
    next.splice(effectiveIn, slice.length, ...slice);
    onChangeFrameOps(next, `Reverse range #${effectiveIn + 1}–#${effectiveOut + 1}`);
  };

  const handleApplyTrimRange = () => {
    if (effectiveIn === 0 && effectiveOut === frameOps.length - 1) return;
    const sliced = frameOps.slice(effectiveIn, effectiveOut + 1);
    onChangeFrameOps(sliced, `Trim to range #${effectiveIn + 1}–#${effectiveOut + 1}`);
    onChangeTrimRange(0, -1);
    onSelectFrame(0);
  };

  const handleOffsetChange = (axis: 'offsetX' | 'offsetY', delta: number) => {
    if (!activeOp) return;
    const next = frameOps.map((op, i) =>
      i === currentFrameIndex ? { ...op, [axis]: op[axis] + delta } : op
    );
    onChangeFrameOps(next, `Nudge frame #${currentFrameIndex + 1} pivot`);
  };

  const handleDropReorder = (targetIdx: number) => {
    if (dragIdx === null || dragIdx === targetIdx) {
      setDragIdx(null);
      return;
    }
    const next = [...frameOps];
    const [moved] = next.splice(dragIdx, 1);
    next.splice(targetIdx, 0, moved);
    setDragIdx(null);
    onChangeFrameOps(next, `Reorder frame #${dragIdx + 1} → #${targetIdx + 1}`);
    onSelectFrame(targetIdx);
  };

  return (
    <div className="space-y-2.5 pt-2.5 border-t border-[var(--c-1d222c)]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-[var(--c-c8d0df)]">
          Frame Timeline Editor ({frameOps.length}f)
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void handleScanDuplicates()}
            disabled={isScanningDups}
            title="Scan for duplicate frames, empty frames, and loop seam continuity"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--c-161a22)] border border-[var(--c-252b37)] text-[10px] text-[var(--c-aeb6c6)] hover:text-[var(--ink-hi)] transition-colors"
          >
            <ScanSearch className="w-3 h-3" />
            {isScanningDups ? 'Scanning...' : 'Scan Dups'}
          </button>
          {dupSet.size > 0 && (
            <button
              type="button"
              onClick={handleStripDuplicates}
              className="px-2 py-0.5 rounded bg-[var(--c-f59e0b)]/20 border border-[var(--c-f59e0b)]/50 text-[10px] font-medium text-[var(--c-fcd34d)] hover:bg-[var(--c-f59e0b)]/30"
            >
              Strip {dupSet.size} Dups
            </button>
          )}
        </div>
      </div>

      {/* Scan Diagnostics Summary */}
      {(dupSet.size > 0 || emptySet.size > 0 || firstLastDiff !== null) && (
        <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-[var(--c-9ba3b4)] bg-[var(--c-14171f)] border border-[var(--c-232834)] rounded px-2 py-1">
          <span>Dups: <strong className={dupSet.size > 0 ? 'text-[var(--c-fcd34d)]' : 'text-[var(--c-34d399)]'}>{dupSet.size}</strong></span>
          <span>·</span>
          <span>Empty: <strong className={emptySet.size > 0 ? 'text-[var(--c-fb7185)]' : 'text-[var(--c-34d399)]'}>{emptySet.size}</strong></span>
          {firstLastDiff !== null && (
            <>
              <span>·</span>
              <span>
                Loop Seam:{' '}
                <strong className={firstLastDiff < 12 ? 'text-[var(--c-34d399)]' : 'text-[var(--c-fcd34d)]'}>
                  {firstLastDiff < 12 ? 'Smooth' : 'Hard Cut'}
                </strong>
              </span>
            </>
          )}
        </div>
      )}

      {/* Draggable Thumbnail Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1.5">
        {frameOps.map((op, idx) => {
          const isCurrent = idx === currentFrameIndex;
          const isInRange = idx >= effectiveIn && idx <= effectiveOut;
          const isDup = dupSet.has(op.sourceIndex);
          const isEmpty = emptySet.has(op.sourceIndex);
          const thumbUrl = thumbs[op.sourceIndex];

          return (
            <div
              key={op.id}
              data-timeline-frame="true"
              draggable
              onDragStart={() => setDragIdx(idx)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => handleDropReorder(idx)}
              onClick={() => onSelectFrame(idx)}
              title={`Frame #${idx + 1} (src #${op.sourceIndex + 1})${
                op.blendWithIndex !== undefined ? ' [Interpolated]' : ''
              }${isDup ? ' [Duplicate]' : ''}${isEmpty ? ' [Empty]' : ''} — Drag to reorder`}
              className={`relative w-11 h-12 shrink-0 rounded border overflow-hidden cursor-pointer transition-all select-none bg-checkerboard-thumb ${
                isCurrent
                  ? 'border-[var(--c-f97316)] ring-1 ring-[var(--c-f97316)]/60'
                  : isDup
                  ? 'border-[var(--c-f59e0b)]/70'
                  : isEmpty
                  ? 'border-[var(--c-f43f5e)]/70'
                  : 'border-[var(--c-252b37)] hover:border-[var(--c-4b5568)]'
              } ${!isInRange ? 'opacity-35' : ''}`}
            >
              {thumbUrl ? (
                <img
                  src={thumbUrl}
                  alt={`#${idx + 1}`}
                  draggable={false}
                  className="w-full h-full object-contain p-0.5 pointer-events-none"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[9px] font-mono text-[var(--c-5d6678)]">
                  {idx + 1}
                </div>
              )}
              <span className="absolute bottom-0 left-0 right-0 text-center bg-black/75 text-[9px] font-mono tabular-nums text-[var(--c-d0d7e3)] leading-tight">
                {idx + 1}
                {op.blendWithIndex !== undefined ? '~' : ''}
              </span>
              {isDup && (
                <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-[var(--c-fbbf24)]" />
              )}
              {isEmpty && (
                <span className="absolute top-0.5 left-0.5 w-1.5 h-1.5 rounded-full bg-[var(--c-f43f5e)]" />
              )}
            </div>
          );
        })}
      </div>

      {/* Per-Frame Quick Actions */}
      <div className="grid grid-cols-4 gap-1">
        <button
          type="button"
          onClick={handleDuplicateCurrent}
          title="Duplicate current frame"
          className="h-6 px-1.5 rounded bg-[var(--c-161a22)] border border-[var(--c-252b37)] hover:border-[var(--c-f97316)]/60 text-[10px] text-[var(--c-c8d0df)] flex items-center justify-center gap-1"
        >
          <Copy className="w-2.5 h-2.5" />
          Dup
        </button>
        <button
          type="button"
          onClick={handleInterpolateNext}
          disabled={currentFrameIndex >= frameOps.length - 1}
          title="Insert 50/50 blended frame between current and next frame"
          className="h-6 px-1.5 rounded bg-[var(--c-161a22)] border border-[var(--c-252b37)] hover:border-[var(--c-f97316)]/60 text-[10px] text-[var(--c-c8d0df)] disabled:opacity-40 flex items-center justify-center gap-1"
        >
          <Sparkles className="w-2.5 h-2.5" />
          Blend
        </button>
        <button
          type="button"
          onClick={handleReverseSelectedRange}
          title="Reverse frame order inside Trim In–Out range"
          className="h-6 px-1.5 rounded bg-[var(--c-161a22)] border border-[var(--c-252b37)] hover:border-[var(--c-f97316)]/60 text-[10px] text-[var(--c-c8d0df)] flex items-center justify-center gap-1"
        >
          <ArrowLeftRight className="w-2.5 h-2.5" />
          Rev Range
        </button>
        <button
          type="button"
          onClick={handleDeleteCurrent}
          disabled={frameOps.length <= 1}
          title="Delete current frame"
          className="h-6 px-1.5 rounded bg-[var(--c-161a22)] border border-[var(--c-252b37)] hover:border-[var(--c-f43f5e)]/60 hover:text-[var(--c-fda4af)] text-[10px] text-[var(--c-c8d0df)] disabled:opacity-40 flex items-center justify-center gap-1"
        >
          <Trash2 className="w-2.5 h-2.5" />
          Del
        </button>
      </div>

      {/* Trim In / Out Loop Range & Per-Frame Pivot Nudge */}
      <div className="grid grid-cols-2 gap-2 text-[10px]">
        <div className="bg-[var(--c-14171f)] border border-[var(--c-232834)] rounded px-2 py-1.5 space-y-1">
          <div className="flex items-center justify-between text-[var(--c-9ba3b4)]">
            <span>Loop Range</span>
            <button
              type="button"
              onClick={handleApplyTrimRange}
              disabled={effectiveIn === 0 && effectiveOut === frameOps.length - 1}
              title="Cut sequence down to selected In–Out range"
              className="inline-flex items-center gap-0.5 text-[var(--c-fb923c)] hover:text-[var(--ink-hi)] disabled:opacity-35"
            >
              <Scissors className="w-2.5 h-2.5" />
              Cut
            </button>
          </div>
          <div className="flex items-center gap-1">
            <span className="text-[var(--c-6f7889)]">In</span>
            <input
              type="number"
              min={1}
              max={effectiveOut + 1}
              value={effectiveIn + 1}
              onChange={(e) =>
                onChangeTrimRange(
                  Math.max(0, Math.min(effectiveOut, Number(e.target.value) - 1)),
                  trimOut
                )
              }
              className="w-11 h-5 px-1 rounded bg-[var(--c-0f1218)] border border-[var(--c-252b37)] font-mono text-[var(--c-e6eaf2)]"
            />
            <span className="text-[var(--c-6f7889)]">Out</span>
            <input
              type="number"
              min={effectiveIn + 1}
              max={frameOps.length}
              value={effectiveOut + 1}
              onChange={(e) => {
                const v = Math.max(effectiveIn, Math.min(frameOps.length - 1, Number(e.target.value) - 1));
                onChangeTrimRange(effectiveIn, v === frameOps.length - 1 ? -1 : v);
              }}
              className="w-11 h-5 px-1 rounded bg-[var(--c-0f1218)] border border-[var(--c-252b37)] font-mono text-[var(--c-e6eaf2)]"
            />
          </div>
        </div>

        {/* Per-Frame Pivot Offset */}
        <div className="bg-[var(--c-14171f)] border border-[var(--c-232834)] rounded px-2 py-1.5 space-y-1">
          <div className="flex items-center justify-between text-[var(--c-9ba3b4)]">
            <span className="inline-flex items-center gap-1">
              <Move className="w-2.5 h-2.5" />
              Frame Pivot
            </span>
            {activeOp && (activeOp.offsetX !== 0 || activeOp.offsetY !== 0) && (
              <button
                type="button"
                onClick={() => {
                  const next = frameOps.map((op, i) =>
                    i === currentFrameIndex ? { ...op, offsetX: 0, offsetY: 0 } : op
                  );
                  onChangeFrameOps(next, `Reset frame #${currentFrameIndex + 1} pivot`);
                }}
                title="Reset frame pivot offset"
                className="text-[var(--c-7e8799)] hover:text-[var(--ink-hi)]"
              >
                <RotateCcw className="w-2.5 h-2.5" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-1 font-mono text-[var(--c-d0d7e3)]">
            <button
              type="button"
              onClick={() => handleOffsetChange('offsetX', -2)}
              className="px-1 rounded bg-[var(--c-0f1218)] border border-[var(--c-252b37)] hover:text-[var(--ink-hi)]"
            >
              -X
            </button>
            <button
              type="button"
              onClick={() => handleOffsetChange('offsetX', 2)}
              className="px-1 rounded bg-[var(--c-0f1218)] border border-[var(--c-252b37)] hover:text-[var(--ink-hi)]"
            >
              +X
            </button>
            <button
              type="button"
              onClick={() => handleOffsetChange('offsetY', -2)}
              className="px-1 rounded bg-[var(--c-0f1218)] border border-[var(--c-252b37)] hover:text-[var(--ink-hi)]"
            >
              -Y
            </button>
            <button
              type="button"
              onClick={() => handleOffsetChange('offsetY', 2)}
              className="px-1 rounded bg-[var(--c-0f1218)] border border-[var(--c-252b37)] hover:text-[var(--ink-hi)]"
            >
              +Y
            </button>
            <span className="text-[9px] text-[var(--c-7e8799)] ml-auto">
              {activeOp ? `${activeOp.offsetX},${activeOp.offsetY}` : '0,0'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
