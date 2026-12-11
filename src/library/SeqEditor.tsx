import { useCallback, useState } from 'react';
import { OverwriteConfirmModal, TextInputModal } from '../vfxStudio/components/ActionDialogs';
import { PreviewPanel } from '../vfxStudio/components/PreviewPanel';
import type {
  OverwriteSummary,
  SavedToolPreset,
  SequenceMeta,
  VfxFrame,
  VfxSequence,
} from '../vfxStudio/types/vfx';
import {
  backupSequenceToVfxBackup,
  buildFrameFilename,
  deleteFilesFromLiveFolder,
  ensureDirectoryHandle,
  suggestUniqueSequenceName,
  writeBlobsToLiveFolder,
  type LiveDiskContext,
} from '../vfxStudio/utils/fileSystemStream';
import { thumbnailCache } from '../vfxStudio/utils/lruMediaCache';
import {
  DEFAULT_SEQUENCE_META,
  loadAllSequenceMeta,
  loadCollections,
  loadSavedPresets,
  saveAllSequenceMeta,
  savePresetsList,
} from '../vfxStudio/utils/qaAnalyzer';

type Rendered = { name: string; blob: Blob; frameNumber: number | null }[];

interface Props {
  seq: VfxSequence;
  root: FileSystemDirectoryHandle;
  isActive: boolean;
  /** Names of the sequences already in the same folder (for unique "Save as New" names). */
  existingNames: Set<string>;
  /** Called after files on disk changed so the library can rescan. */
  onChanged: (message: string) => void;
  onClose: () => void;
}

/**
 * The Edit panel of the library: the VFX Sequence tools (colour, optimize, size, export)
 * with Overwrite (auto-backup to .vfx_backup) and Save as New, writing next to the source files.
 */
export function SeqEditor({ seq, root, isActive, existingNames, onChanged, onClose }: Props) {
  const [cacheVersion, setCacheVersion] = useState(1);
  const [metaMap, setMetaMap] = useState<Record<string, SequenceMeta>>(() => loadAllSequenceMeta());
  const [presets, setPresets] = useState<SavedToolPreset[]>(() => loadSavedPresets());
  const [collections] = useState<string[]>(() => loadCollections());
  const [ctx] = useState<LiveDiskContext>(() => ({ rootHandle: root, dirHandles: new Map() }));
  const [overwrite, setOverwrite] = useState<{
    renderFrames: () => Promise<Rendered>;
    targetSize: { width: number; height: number };
    summary: OverwriteSummary;
  } | null>(null);
  const [createNew, setCreateNew] = useState<{
    renderFrames: () => Promise<Rendered>;
    targetSize: { width: number; height: number };
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const updateMeta = useCallback((id: string, patch: Partial<SequenceMeta>) => {
    setMetaMap((prev) => {
      const next = { ...prev, [id]: { ...(prev[id] || DEFAULT_SEQUENCE_META), ...patch } };
      saveAllSequenceMeta(next);
      return next;
    });
  }, []);

  const savePreset = useCallback((p: SavedToolPreset) => {
    setPresets((prev) => {
      const next = [p, ...prev.filter((x) => x.name !== p.name)];
      savePresetsList(next);
      return next;
    });
  }, []);

  const deletePreset = useCallback((id: string) => {
    setPresets((prev) => {
      const next = prev.filter((p) => p.id !== id);
      savePresetsList(next);
      return next;
    });
  }, []);

  const doOverwrite = async () => {
    if (!overwrite) return;
    const { renderFrames } = overwrite;
    setOverwrite(null);
    try {
      const rendered = await renderFrames();
      if (rendered.length === 0) return;
      await ensureDirectoryHandle(ctx, seq.folderPath);
      await backupSequenceToVfxBackup(ctx, seq);
      const kept = new Set(rendered.map((r) => r.name));
      const remove = seq.frames.filter((f: VfxFrame) => !kept.has(f.name)).map((f) => f.name);
      if (remove.length > 0) await deleteFilesFromLiveFolder(ctx, seq.folderPath, remove);
      await writeBlobsToLiveFolder(
        ctx,
        seq.folderPath,
        rendered.map((r) => ({ name: r.name, blob: r.blob }))
      );
      thumbnailCache.invalidatePrefix(`${seq.id}|`);
      setCacheVersion((v) => v + 1);
      onChanged(`Overwrote ${rendered.length} frames in "${seq.name}" (original backed up to .vfx_backup)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const doCreateNew = async (name: string) => {
    if (!createNew) return;
    const { renderFrames } = createNew;
    setCreateNew(null);
    try {
      const rendered = await renderFrames();
      if (rendered.length === 0) return;
      const files = rendered.map((r, idx) => ({
        name: buildFrameFilename(
          name,
          idx,
          r.frameNumber,
          seq.separator || '_',
          seq.padding || 4,
          '',
          '.png',
          rendered.length
        ),
        blob: r.blob,
      }));
      await writeBlobsToLiveFolder(ctx, seq.folderPath, files);
      onChanged(`Saved new sequence "${name}" (${files.length} frames)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col relative">
      <div className="flex items-center gap-2 px-4 shrink-0 border-b border-white/[0.08]" style={{ minHeight: 60 }}>
        <span className="text-white font-semibold" style={{ fontFamily: "'Outfit', sans-serif", fontSize: 16 }}>Edit</span>
        <span className="text-slate-400 text-xs truncate flex-1 font-mono" title={seq.relativePath}>
          {seq.name}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Edit"
          title="Close Edit"
          className="lib-btn p-1.5 rounded-lg border border-white/10 text-slate-300"
        >
          ×
        </button>
      </div>
      {error && (
        <div className="px-3 py-1.5 text-xs text-red-300 bg-red-500/10 flex gap-2">
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)}>
            ×
          </button>
        </div>
      )}
      <div className="flex-1 min-h-0">
        <PreviewPanel
          isActive={isActive}
          sequence={seq}
          cacheVersion={cacheVersion}
          thumbCache={thumbnailCache}
          hasLiveFsHandle
          sequenceMeta={metaMap[seq.id]}
          availableCollections={collections}
          savedPresets={presets}
          onUpdateMeta={updateMeta}
          onSavePreset={savePreset}
          onDeletePreset={deletePreset}
          onFocusFolder={() => {}}
          onRequestOverwrite={(_s, renderFrames, targetSize, summary) =>
            setOverwrite({ renderFrames, targetSize, summary })
          }
          onCreateNewFromSequence={(_s, renderFrames, targetSize) =>
            setCreateNew({ renderFrames, targetSize })
          }
        />
      </div>

      <OverwriteConfirmModal
        isOpen={overwrite !== null}
        summary={overwrite?.summary ?? null}
        onCancel={() => setOverwrite(null)}
        onConfirm={() => void doOverwrite()}
      />
      <TextInputModal
        isOpen={createNew !== null}
        title="Save as New"
        description={
          createNew
            ? `Create a new PNG sequence next to the original (${createNew.targetSize.width}×${createNew.targetSize.height}px)`
            : ''
        }
        label="New sequence name"
        initialValue={suggestUniqueSequenceName(`${seq.name}_edit`, existingNames)}
        confirmLabel="Save as New"
        icon="rename"
        validate={(val) =>
          Array.from(existingNames).some((n) => n.toLowerCase() === val.toLowerCase())
            ? `Name "${val}" already exists in this folder`
            : null
        }
        onCancel={() => setCreateNew(null)}
        onConfirm={(v) => void doCreateNew(v)}
      />
    </div>
  );
}
