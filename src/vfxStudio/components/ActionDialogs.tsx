import React, { useEffect, useState } from 'react';
import { AlertTriangle, FolderPlus, Pencil, ShieldCheck, Trash2, X } from 'lucide-react';
import { OverwriteSummary, PendingConflictItem } from '../types/vfx';
import { formatBytesCompact } from '../utils/spineVfxUtils';

interface ConflictRenameModalProps {
  isOpen: boolean;
  title: string;
  targetFolderName: string;
  existingNamesInTarget: Set<string>;
  items: PendingConflictItem[];
  onCancel: () => void;
  onConfirm: (resolved: PendingConflictItem[]) => void;
}

export const ConflictRenameModal: React.FC<ConflictRenameModalProps> = ({
  isOpen,
  title,
  targetFolderName,
  existingNamesInTarget,
  items,
  onCancel,
  onConfirm,
}) => {
  const [drafts, setDrafts] = useState<PendingConflictItem[]>(items);

  useEffect(() => {
    setDrafts(items);
  }, [items, isOpen]);

  if (!isOpen || drafts.length === 0) return null;

  const lowerExisting = new Set(Array.from(existingNamesInTarget).map((s) => s.toLowerCase()));

  const usedNames = new Map<string, number>();
  for (const item of drafts) {
    if (item.resolution === 'rename') {
      const k = item.proposedName.trim().toLowerCase();
      usedNames.set(k, (usedNames.get(k) || 0) + 1);
    }
  }

  const getItemError = (item: PendingConflictItem): string | null => {
    if (item.resolution !== 'rename') return null;
    const trimmed = item.proposedName.trim();
    if (!trimmed) return 'Name cannot be empty';
    if (/[\\/:*?"<>|]/.test(trimmed)) return 'Name contains invalid characters';
    if (lowerExisting.has(trimmed.toLowerCase())) {
      return `Name "${trimmed}" already exists in this folder`;
    }
    if ((usedNames.get(trimmed.toLowerCase()) || 0) > 1) {
      return 'Name conflicts with another item being imported';
    }
    return null;
  };

  const hasAnyError = drafts.some((item) => getItemError(item) !== null);

  const updateDraft = (id: string, patch: Partial<PendingConflictItem>) => {
    setDrafts((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-xl max-h-[82vh] flex flex-col rounded-xl bg-[var(--c-101217)] border border-[var(--c-232834)] overflow-hidden shadow-2xl">
        <div className="shrink-0 flex items-start justify-between gap-4 px-5 py-4 border-b border-[var(--c-1f242e)]">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-[var(--c-f59e0b)]/15 border border-[var(--c-f59e0b)]/30 flex items-center justify-center shrink-0 mt-0.5">
              <AlertTriangle className="w-4 h-4 text-[var(--c-fbbf24)]" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[var(--c-f3f6fc)]">{title}</h3>
              <p className="mt-0.5 text-xs text-[var(--c-7e8799)]">
                Target folder <span className="text-[var(--c-e6eaf2)] font-medium">{targetFolderName}</span> already has a sequence with the same name. Rename before importing or overwrite.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="p-1.5 rounded-md text-[var(--c-7e8799)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-1d222d)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {drafts.map((item) => {
            const err = getItemError(item);
            return (
              <div
                key={item.id}
                className="rounded-lg bg-[var(--c-14171f)] border border-[var(--c-232834)] p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-xs text-[var(--c-9ba3b4)]">
                    Conflict:{' '}
                    <span className="font-mono font-semibold text-[var(--c-f3f6fc)]">{item.originalName}</span>
                    <span className="text-[var(--c-6b7280)] font-mono ml-2">
                      {item.frameCount}f · {item.extension}
                    </span>
                  </div>

                  <div className="flex items-center p-0.5 rounded-md bg-[var(--c-0d0f13)] border border-[var(--c-232834)]">
                    {(
                      [
                        { id: 'rename', label: 'Rename' },
                        { id: 'overwrite', label: 'Overwrite' },
                        { id: 'skip', label: 'Skip' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateDraft(item.id, { resolution: opt.id })}
                        className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                          item.resolution === opt.id
                            ? 'bg-[var(--c-283041)] text-[var(--ink-hi)]'
                            : 'text-[var(--c-8b95a7)] hover:text-[var(--ink-hi)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {item.resolution === 'rename' && (
                  <div className="space-y-1">
                    <label className="block text-[11px] text-[var(--c-7e8799)]">
                      New sequence name (renames all {item.frameCount} frames automatically):
                    </label>
                    <input
                      type="text"
                      value={item.proposedName}
                      onChange={(e) => updateDraft(item.id, { proposedName: e.target.value })}
                      className={`w-full h-8 px-3 rounded-md bg-[var(--c-0d0f13)] border text-xs font-mono text-[var(--c-f3f6fc)] focus:outline-none ${
                        err ? 'border-[var(--c-f87171)]' : 'border-[var(--c-252b37)] focus:border-[var(--c-f97316)]'
                      }`}
                    />
                    {err && <p className="text-[11px] text-[var(--c-f87171)]">{err}</p>}
                  </div>
                )}

                {item.resolution === 'overwrite' && (
                  <p className="text-[11px] text-[var(--c-fcd34d)]">
                    All existing frames of "{item.originalName}" in the target folder will be replaced.
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <div className="shrink-0 flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--c-1f242e)] bg-[var(--c-0d0f13)]">
          <button
            type="button"
            onClick={onCancel}
            className="h-8 px-3.5 rounded-md bg-[var(--c-161a22)] border border-[var(--c-252b37)] text-xs font-medium text-[var(--c-d8dfec)] hover:bg-[var(--c-1d222d)] transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={hasAnyError}
            onClick={() => onConfirm(drafts)}
            className="h-8 px-4 rounded-md bg-[var(--c-f97316)] hover:bg-[var(--c-ea580c)] text-white text-xs font-semibold disabled:opacity-40 transition-colors"
          >
            Confirm &amp; Import
          </button>
        </div>
      </div>
    </div>
  );
};

interface TextInputModalProps {
  isOpen: boolean;
  title: string;
  description: string;
  label: string;
  initialValue: string;
  confirmLabel: string;
  icon?: 'folder' | 'rename';
  validate?: (val: string) => string | null;
  onCancel: () => void;
  onConfirm: (value: string) => void;
}

export const TextInputModal: React.FC<TextInputModalProps> = ({
  isOpen,
  title,
  description,
  label,
  initialValue,
  confirmLabel,
  icon = 'rename',
  validate,
  onCancel,
  onConfirm,
}) => {
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    setValue(initialValue);
  }, [initialValue, isOpen]);

  if (!isOpen) return null;

  const trimmed = value.trim();
  const error =
    !trimmed
      ? 'Please enter a name'
      : /[\\/:*?"<>|]/.test(trimmed)
      ? 'Name cannot contain special characters \\ / : * ? " < > |'
      : validate
      ? validate(trimmed)
      : null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!error) onConfirm(trimmed);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-xl bg-[var(--c-101217)] border border-[var(--c-232834)] overflow-hidden shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[var(--c-1f242e)]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[var(--c-1d3557)]/60 border border-[var(--c-f97316)]/40 flex items-center justify-center text-[var(--c-fb923c)]">
              {icon === 'folder' ? <FolderPlus className="w-4 h-4" /> : <Pencil className="w-4 h-4" />}
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[var(--c-f3f6fc)]">{title}</h3>
              <p className="text-xs text-[var(--c-7e8799)]">{description}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="p-1.5 rounded-md text-[var(--c-7e8799)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-1d222d)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-2">
          <label className="block text-xs font-medium text-[var(--c-d0d7e3)]">{label}</label>
          <input
            autoFocus
            type="text"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className={`w-full h-9 px-3 rounded-md bg-[var(--c-0d0f13)] border text-xs font-mono text-[var(--c-f3f6fc)] focus:outline-none ${
              error ? 'border-[var(--c-f87171)]' : 'border-[var(--c-252b37)] focus:border-[var(--c-f97316)]'
            }`}
          />
          {error && <p className="text-[11px] text-[var(--c-f87171)]">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--c-1f242e)] bg-[var(--c-0d0f13)]">
          <button
            type="button"
            onClick={onCancel}
            className="h-8 px-3.5 rounded-md bg-[var(--c-161a22)] border border-[var(--c-252b37)] text-xs font-medium text-[var(--c-d8dfec)] hover:bg-[var(--c-1d222d)] transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!!error}
            className="h-8 px-4 rounded-md bg-[var(--c-f97316)] hover:bg-[var(--c-ea580c)] text-white text-xs font-semibold disabled:opacity-40 transition-colors"
          >
            {confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
};

interface ConfirmModalProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  destructive?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  isOpen,
  title,
  message,
  confirmLabel,
  destructive = false,
  onCancel,
  onConfirm,
}) => {
  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-md rounded-xl bg-[var(--c-101217)] border border-[var(--c-232834)] overflow-hidden shadow-2xl">
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[var(--c-1f242e)]">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                destructive
                  ? 'bg-[var(--c-ef4444)]/15 border border-[var(--c-ef4444)]/30 text-[var(--c-f87171)]'
                  : 'bg-[var(--c-f59e0b)]/15 border border-[var(--c-f59e0b)]/30 text-[var(--c-fbbf24)]'
              }`}
            >
              {destructive ? <Trash2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
            </div>
            <h3 className="text-sm font-semibold text-[var(--c-f3f6fc)]">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="p-1.5 rounded-md text-[var(--c-7e8799)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-1d222d)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="p-5 text-xs text-[var(--c-9ba3b4)] leading-relaxed">{message}</p>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--c-1f242e)] bg-[var(--c-0d0f13)]">
          <button
            type="button"
            onClick={onCancel}
            className="h-8 px-3.5 rounded-md bg-[var(--c-161a22)] border border-[var(--c-252b37)] text-xs font-medium text-[var(--c-d8dfec)] hover:bg-[var(--c-1d222d)] transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`h-8 px-4 rounded-md text-xs font-semibold transition-colors ${
              destructive
                ? 'bg-[var(--c-dc2626)] text-white hover:bg-[var(--c-ef4444)]'
                : 'bg-[var(--c-f97316)] text-white hover:bg-[var(--c-ea580c)]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

interface OverwriteConfirmModalProps {
  isOpen: boolean;
  summary: OverwriteSummary | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export const OverwriteConfirmModal: React.FC<OverwriteConfirmModalProps> = ({
  isOpen,
  summary,
  onCancel,
  onConfirm,
}) => {
  if (!isOpen || !summary) return null;

  const vramDelta = summary.vramBeforeBytes - summary.vramAfterBytes;
  const vramPct =
    summary.vramBeforeBytes > 0
      ? Math.round((vramDelta / summary.vramBeforeBytes) * 100)
      : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-md rounded-xl border border-[var(--c-262c38)] bg-[var(--c-11141b)] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--c-1f242e)]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[var(--c-f97316)]/15 border border-[var(--c-f97316)]/35 flex items-center justify-center text-[var(--c-fb923c)]">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[var(--c-f3f6fc)]">Confirm Overwrite</h3>
              <p className="text-[11px] text-[var(--c-7e8799)] truncate max-w-[260px]">
                {summary.sequenceName} · {summary.folderName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="p-1.5 rounded-md text-[var(--c-7e8799)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-1d222d)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs">
          <div className="rounded-lg bg-[var(--c-151923)] border border-[var(--c-232a38)] p-3 space-y-2 font-mono tabular-nums">
            <div className="flex items-center justify-between">
              <span className="text-[var(--c-8a94a6)] font-sans">Frames</span>
              <span className="text-[var(--c-f3f6fc)]">
                {summary.frameCountBefore}f → {summary.frameCountAfter}f
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--c-8a94a6)] font-sans">Resolution</span>
              <span className="text-[var(--c-f3f6fc)]">
                {summary.oldWidth}×{summary.oldHeight} → {summary.newWidth}×{summary.newHeight}px
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--c-8a94a6)] font-sans">GPU VRAM Impact</span>
              <span
                className={
                  vramDelta > 0
                    ? 'text-[var(--c-34d399)] font-semibold'
                    : vramDelta < 0
                    ? 'text-[var(--c-fcd34d)]'
                    : 'text-[var(--c-9ba3b4)]'
                }
              >
                {vramDelta > 0
                  ? `Saves ${formatBytesCompact(vramDelta)} (-${vramPct}%)`
                  : vramDelta < 0
                  ? `+${formatBytesCompact(-vramDelta)}`
                  : 'Unchanged'}
              </span>
            </div>
          </div>

          {summary.actions.length > 0 && (
            <div className="text-[11px] text-[var(--c-9ba3b4)]">
              <span className="text-[var(--c-6f7889)]">Changes: </span>
              {summary.actions.join(' · ')}
            </div>
          )}

          <div
            className={`rounded-lg px-3 py-2 text-[11px] border ${
              summary.willBackupToDisk
                ? 'bg-[var(--c-10b981)]/10 border-[var(--c-10b981)]/30 text-[var(--c-6ee7b7)]'
                : 'bg-[var(--c-f59e0b)]/10 border-[var(--c-f59e0b)]/30 text-[var(--c-fcd34d)]'
            }`}
          >
            {summary.willBackupToDisk
              ? 'Safe backup active: Original frames will be copied into .vfx_backup/ automatically before writing.'
              : 'In-memory session: Overwrite updates the active workspace. Connect Live Disk to write directly to files.'}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--c-1f242e)] bg-[var(--c-0d0f13)]">
          <button
            type="button"
            onClick={onCancel}
            className="h-8 px-3.5 rounded-md bg-[var(--c-161a22)] border border-[var(--c-252b37)] text-xs font-medium text-[var(--c-d8dfec)] hover:bg-[var(--c-1d222d)] transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="h-8 px-4 rounded-md bg-[var(--c-f97316)] hover:bg-[var(--c-ea580c)] text-xs font-semibold text-white transition-colors"
          >
            Backup &amp; Overwrite
          </button>
        </div>
      </div>
    </div>
  );
};
