import React, { useState } from 'react';
import { Loader2, Play, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import { AlphaCleanupMode, ReviewStatus, VfxSequence } from '../types/vfx';
import { stopsToCssGradient, VFX_GRADIENT_PRESETS } from '../utils/gradientMap';

export interface BatchJobConfig {
  autoTrim: boolean;
  keepPivotCentered: boolean;
  resizeMode: 'none' | 'scale' | 'mod4' | 'pow2';
  scalePercent: number;
  gradientPresetId: string;
  gradientStrength: number;
  alphaCleanup: AlphaCleanupMode;
  normalizeNaming: boolean;
  zeroPadding: 3 | 4;
  addTag: string;
  setStatus: ReviewStatus | '';
  addToCollection: string;
}

interface BatchModalProps {
  isOpen: boolean;
  sequences: VfxSequence[];
  hasLiveFsHandle: boolean;
  collections: string[];
  isRunning: boolean;
  progress: { current: number; total: number; label: string } | null;
  onRunBatch: (config: BatchJobConfig) => void;
  onClose: () => void;
}

export const BatchModal: React.FC<BatchModalProps> = ({
  isOpen,
  sequences,
  hasLiveFsHandle,
  collections,
  isRunning,
  progress,
  onRunBatch,
  onClose,
}) => {
  const [cfg, setCfg] = useState<BatchJobConfig>({
    autoTrim: false,
    keepPivotCentered: true,
    resizeMode: 'none',
    scalePercent: 50,
    gradientPresetId: '',
    gradientStrength: 100,
    alphaCleanup: 'none',
    normalizeNaming: false,
    zeroPadding: 4,
    addTag: '',
    setStatus: '',
    addToCollection: '',
  });

  if (!isOpen) return null;

  const hasAnyAction =
    cfg.autoTrim ||
    cfg.resizeMode !== 'none' ||
    cfg.gradientPresetId !== '' ||
    cfg.alphaCleanup !== 'none' ||
    cfg.normalizeNaming ||
    cfg.addTag.trim() !== '' ||
    cfg.setStatus !== '' ||
    cfg.addToCollection !== '';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-xl rounded-xl border border-[var(--c-262c38)] bg-[var(--c-10131a)] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="shrink-0 flex items-center justify-between px-5 py-3.5 border-b border-[var(--c-1f242e)]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[var(--c-3b82f6)]/15 border border-[var(--c-3b82f6)]/35 flex items-center justify-center text-[var(--c-60a5fa)]">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[var(--c-f3f6fc)]">
                Batch Process {sequences.length} FX Sequences
              </h2>
              <p className="text-[11px] text-[var(--c-7e8799)]">
                Applies transforms, naming rules, or tags across all selected sequences.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isRunning}
            onClick={onClose}
            className="p-1.5 rounded text-[var(--c-7e8799)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-1d222d)] disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Auto-Trim */}
          <div className="rounded-lg bg-[var(--c-141821)] border border-[var(--c-222836)] p-3 space-y-2">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="font-medium text-[var(--c-e6eaf2)]">Auto-Trim Transparent Alpha</span>
              <input
                type="checkbox"
                checked={cfg.autoTrim}
                onChange={(e) => setCfg((p) => ({ ...p, autoTrim: e.target.checked }))}
                className="accent-[#3B82F6]"
              />
            </label>
            {cfg.autoTrim && (
              <label className="flex items-center gap-2 text-[11px] text-[var(--c-9ba3b4)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={cfg.keepPivotCentered}
                  onChange={(e) => setCfg((p) => ({ ...p, keepPivotCentered: e.target.checked }))}
                  className="accent-[#3B82F6]"
                />
                Lock Spine Center Pivot (symmetric trim)
              </label>
            )}
          </div>

          {/* Resize / GPU Snap */}
          <div className="rounded-lg bg-[var(--c-141821)] border border-[var(--c-222836)] p-3 space-y-2">
            <div className="font-medium text-[var(--c-e6eaf2)]">Resize / GPU Dimension Snap</div>
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  { id: 'none', label: 'Keep Size' },
                  { id: 'scale', label: 'Scale %' },
                  { id: 'mod4', label: 'Snap ÷4' },
                  { id: 'pow2', label: 'Snap PoT' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setCfg((p) => ({ ...p, resizeMode: m.id }))}
                  className={`h-7 rounded text-[11px] font-medium border ${
                    cfg.resizeMode === m.id
                      ? 'bg-[var(--c-3b82f6)] border-[var(--c-60a5fa)] text-white'
                      : 'bg-[var(--c-0f1218)] border-[var(--c-252b37)] text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            {cfg.resizeMode === 'scale' && (
              <div className="flex items-center gap-2 pt-1">
                <span className="text-[11px] text-[var(--c-8a94a6)]">Scale:</span>
                {[25, 50, 75, 150, 200].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => setCfg((p) => ({ ...p, scalePercent: pct }))}
                    className={`px-2 py-0.5 rounded font-mono text-[11px] ${
                      cfg.scalePercent === pct
                        ? 'bg-[var(--c-252b37)] text-[var(--ink-hi)]'
                        : 'bg-[var(--c-0f1218)] text-[var(--c-7e8799)] hover:text-[var(--ink-hi)]'
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Gradient Remap Preset */}
          <div className="rounded-lg bg-[var(--c-141821)] border border-[var(--c-222836)] p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-[var(--c-e6eaf2)]">Elemental Gradient Remap</span>
              {cfg.gradientPresetId && (
                <button
                  type="button"
                  onClick={() => setCfg((p) => ({ ...p, gradientPresetId: '' }))}
                  className="text-[10px] text-[var(--c-7e8799)] hover:text-[var(--ink-hi)]"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {VFX_GRADIENT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() =>
                    setCfg((p) => ({
                      ...p,
                      gradientPresetId: p.gradientPresetId === preset.id ? '' : preset.id,
                    }))
                  }
                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded text-[11px] border ${
                    cfg.gradientPresetId === preset.id
                      ? 'bg-[var(--c-1d3557)] border-[var(--c-3b82f6)] text-[var(--ink-hi)]'
                      : 'bg-[var(--c-0f1218)] border-[var(--c-252b37)] text-[var(--c-aeb6c6)] hover:text-[var(--ink-hi)]'
                  }`}
                >
                  <span
                    className="w-4 h-2 rounded-[2px] border border-[rgba(var(--ov),0.15)]"
                    style={{ background: stopsToCssGradient(preset.stops) }}
                  />
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Alpha Cleanup & Naming Normalization */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-lg bg-[var(--c-141821)] border border-[var(--c-222836)] p-3 space-y-2">
              <div className="font-medium text-[var(--c-e6eaf2)]">Alpha Cleanup</div>
              <select
                value={cfg.alphaCleanup}
                onChange={(e) =>
                  setCfg((p) => ({ ...p, alphaCleanup: e.target.value as AlphaCleanupMode }))
                }
                className="w-full h-8 px-2 rounded bg-[var(--c-0f1218)] border border-[var(--c-252b37)] text-xs text-[var(--c-e6eaf2)]"
              >
                <option value="none">None</option>
                <option value="defringe-white">De-fringe White Halo</option>
                <option value="defringe-black">De-fringe Black Halo</option>
                <option value="premultiply">Premultiply Alpha (Spine PMA)</option>
              </select>
            </div>

            <div className="rounded-lg bg-[var(--c-141821)] border border-[var(--c-222836)] p-3 space-y-2">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="font-medium text-[var(--c-e6eaf2)]">Normalize Naming</span>
                <input
                  type="checkbox"
                  checked={cfg.normalizeNaming}
                  onChange={(e) => setCfg((p) => ({ ...p, normalizeNaming: e.target.checked }))}
                  className="accent-[#3B82F6]"
                />
              </label>
              <div className="text-[10px] text-[var(--c-7e8799)] font-mono">
                Format: name_{cfg.zeroPadding === 4 ? '0001' : '001'}.png
              </div>
              {cfg.normalizeNaming && (
                <div className="flex items-center gap-1.5">
                  {([3, 4] as const).map((pad) => (
                    <button
                      key={pad}
                      type="button"
                      onClick={() => setCfg((p) => ({ ...p, zeroPadding: pad }))}
                      className={`px-2 py-0.5 rounded font-mono text-[10px] ${
                        cfg.zeroPadding === pad
                          ? 'bg-[var(--c-3b82f6)] text-white'
                          : 'bg-[var(--c-0f1218)] text-[var(--c-8a94a6)]'
                      }`}
                    >
                      {pad} digits
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Bulk Tags / Status / Board */}
          <div className="rounded-lg bg-[var(--c-141821)] border border-[var(--c-222836)] p-3 space-y-2.5">
            <div className="font-medium text-[var(--c-e6eaf2)]">Bulk Organize (Tags / Status / Board)</div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                value={cfg.addTag}
                onChange={(e) => setCfg((p) => ({ ...p, addTag: e.target.value }))}
                placeholder="Add tag (e.g. slash)"
                className="h-7 px-2 rounded bg-[var(--c-0f1218)] border border-[var(--c-252b37)] text-[11px] text-[var(--c-e6eaf2)]"
              />
              <select
                value={cfg.setStatus}
                onChange={(e) =>
                  setCfg((p) => ({ ...p, setStatus: e.target.value as ReviewStatus | '' }))
                }
                className="h-7 px-2 rounded bg-[var(--c-0f1218)] border border-[var(--c-252b37)] text-[11px] text-[var(--c-e6eaf2)]"
              >
                <option value="">Keep status</option>
                <option value="wip">WIP</option>
                <option value="review">In Review</option>
                <option value="approved">Approved</option>
                <option value="none">Clear status</option>
              </select>
              <select
                value={cfg.addToCollection}
                onChange={(e) => setCfg((p) => ({ ...p, addToCollection: e.target.value }))}
                className="h-7 px-2 rounded bg-[var(--c-0f1218)] border border-[var(--c-252b37)] text-[11px] text-[var(--c-e6eaf2)]"
              >
                <option value="">No board change</option>
                {collections.map((c) => (
                  <option key={c} value={c}>
                    + {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-lg px-3 py-2 bg-[var(--c-10b981)]/10 border border-[var(--c-10b981)]/30 text-[11px] text-[var(--c-6ee7b7)]">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>
              {hasLiveFsHandle
                ? 'Live Disk Safety: Originals are backed up to .vfx_backup/ automatically before each sequence is overwritten.'
                : 'Workspace Mode: Changes apply safely in memory (connect Live Folder to write to disk).'}
            </span>
          </div>

          {progress && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-mono text-[var(--c-93c5fd)]">
                <span className="truncate">{progress.label}</span>
                <span>
                  {progress.current}/{progress.total}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[var(--c-1c2230)] overflow-hidden">
                <div
                  className="h-full bg-[var(--c-3b82f6)] transition-all"
                  style={{
                    width: `${Math.round((progress.current / Math.max(1, progress.total)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}
        </div>

        <div className="shrink-0 flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--c-1f242e)] bg-[var(--c-0d0f13)]">
          <button
            type="button"
            disabled={isRunning}
            onClick={onClose}
            className="h-8 px-3.5 rounded-md bg-[var(--c-161a22)] border border-[var(--c-252b37)] text-xs font-medium text-[var(--c-d8dfec)] hover:bg-[var(--c-1d222d)] disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isRunning || !hasAnyAction}
            onClick={() => onRunBatch(cfg)}
            className="inline-flex items-center gap-1.5 h-8 px-4 rounded-md bg-[var(--c-3b82f6)] hover:bg-[var(--c-2563eb)] disabled:opacity-40 text-xs font-semibold text-white"
          >
            {isRunning ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Processing...
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" />
                Run Batch on {sequences.length} FX
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
