import { useCallback, useState } from 'react';
import { OverwriteConfirmModal, TextInputModal } from '../vfxStudio/components/ActionDialogs';
import { X } from 'lucide-react';
import { PreviewPanel, type EditToolTab, type ExternalPlayback } from '../vfxStudio/components/PreviewPanel';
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
  /** Element in the preview pane that shows the processed live stage. */
  stageHost?: HTMLElement | null;
  playback?: ExternalPlayback;
  onFrameInfo?: (frame: number, total: number) => void;
}

const TABS: { id: EditToolTab; label: string }[] = [
  { id: 'color', label: 'Color' },
  { id: 'optimize', label: 'Optimize' },
  { id: 'size', label: 'Size' },
  { id: 'export', label: 'Export' },
];

/**
 * The Edit panel of the library: the VFX Sequence tools (colour, optimize, size, export)
 * with Overwrite (auto-backup to .vfx_backup) and Save as New, writing next to the source files.
 */
export function SeqEditor({ seq, root, isActive, existingNames, onChanged, onClose, stageHost, playback, onFrameInfo }: Props) {
  const [tab, setTab] = useState<EditToolTab>('color');
  const [edited, setEdited] = useState(false);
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
    <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative', background: '#11141B', color: '#F1F5F9' }}>
      <div style={{ height: 60, flex: 'none', boxSizing: 'border-box', padding: '0 18px', display: 'flex', alignItems: 'center', gap: 10, borderBottom: '1px solid rgba(255,255,255,.08)' }}>
        <span style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 600, fontSize: 16 }}>Edit</span>
        <span title={seq.relativePath} style={{ flex: 1, minWidth: 0, fontFamily: "'JetBrains Mono', monospace", fontSize: 12, color: '#94A3B8', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {seq.name}
        </span>
        {edited && (
          <span title="This sequence has unsaved edits" style={{ padding: '2px 8px', borderRadius: 6, background: 'rgba(245,158,11,.18)', border: '1px solid rgba(245,158,11,.45)', color: '#FCD34D', fontSize: 11, fontWeight: 700 }}>
            Edited
          </span>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Edit"
          title="Close Edit (preview goes back to full width)"
          className="lib-btn"
          style={{ display: 'flex', padding: 6, background: '#171B24', border: '1px solid rgba(255,255,255,.12)', borderRadius: 8, color: '#E2E8F0' }}
        >
          <X style={{ width: 14, height: 14 }} />
        </button>
      </div>
      <div role="tablist" style={{ flex: 'none', display: 'flex', alignItems: 'center', padding: '0 10px', borderBottom: '1px solid rgba(255,255,255,.08)' }}>
        {TABS.map((t) => {
          const on = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => setTab(t.id)}
              className="lib-tab"
              style={{ flex: 1, textAlign: 'center', padding: '10px 0', fontSize: 13, fontWeight: on ? 700 : 600, color: on ? '#fff' : '#94A3B8', background: 'transparent', border: 0, borderBottom: `2px solid ${on ? '#F97316' : 'transparent'}` }}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      {error && (
        <div className="px-3 py-1.5 text-xs text-red-300 bg-red-500/10 flex gap-2">
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)}>
            ×
          </button>
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0 }}>
        <PreviewPanel
          toolsOnly
          toolTab={tab}
          stageHost={stageHost}
          externalPlayback={playback}
          onEditedChange={setEdited}
          onFrameInfo={onFrameInfo}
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
