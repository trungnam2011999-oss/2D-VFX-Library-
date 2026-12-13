import { useCallback, useEffect, useRef, useState } from 'react';
import { OverwriteConfirmModal, TextInputModal } from '../vfxStudio/components/ActionDialogs';
import { History, RotateCcw, RotateCw, X } from 'lucide-react';
import { PreviewPanel, type EditActions, type EditToolTab, type ExternalPlayback } from '../vfxStudio/components/PreviewPanel';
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
  /** 'split' = the Split screen look (48px header with undo/redo/reset, sequence card, backup line). */
  variant?: 'pane' | 'split';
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
export function SeqEditor({ seq, root, isActive, existingNames, onChanged, onClose, stageHost, playback, onFrameInfo, variant = 'pane' }: Props) {
  const split = variant === 'split';
  const actionsRef = useRef<EditActions | null>(null);
  const [hist, setHist] = useState({ undo: false, redo: false });
  const onHistoryState = useCallback((u: boolean, r: boolean) => setHist({ undo: u, redo: r }), []);
  const [thumb, setThumb] = useState<{ url: string; w: number; h: number } | null>(null);
  useEffect(() => {
    if (!split) return;
    let url = '';
    let cancelled = false;
    const f = seq.frames[0];
    void (async () => {
      const file = f?.file ?? (await f?.fileHandle?.getFile());
      if (!file || cancelled) return;
      url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => !cancelled && setThumb({ url, w: img.naturalWidth, h: img.naturalHeight });
      img.src = url;
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [seq, split]);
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
    <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative', background: 'var(--c-11141b)', color: 'var(--c-f1f5f9)' }}>
      {split ? (
        <>
          <div style={{ height: 48, flex: 'none', boxSizing: 'content-box', display: 'flex', alignItems: 'center', gap: 4, padding: '0 14px 0 18px', borderBottom: '1px solid rgba(var(--ov),.08)' }}>
            <span style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 600, fontSize: 15 }}>Edit</span>
            <span title="Tools & VFX Optimization" style={{ fontSize: 11, color: 'var(--c-94a3b8)', marginLeft: 6 }}>Tools</span>
            {edited && (
              <span title="Edited" style={{ fontSize: 11, fontWeight: 600, color: 'var(--c-fcd34d)', marginLeft: 6, padding: '1px 6px', borderRadius: 5, background: 'rgba(245,158,11,.15)', border: '1px solid rgba(245,158,11,.4)' }}>Edited</span>
            )}
            <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 2 }}>
              {(
                [
                  ['Undo [Ctrl+Z]', RotateCcw, () => actionsRef.current?.undo(), !hist.undo],
                  ['Redo [Ctrl+Y]', RotateCw, () => actionsRef.current?.redo(), !hist.redo],
                  ['Edit history', History, () => actionsRef.current?.toggleHistory(), false],
                ] as const
              ).map(([title, Icon, run, disabled]) => (
                <button key={title} type="button" title={title} aria-label={title} disabled={disabled} onClick={run} className="lib-btn" style={{ display: 'flex', padding: 6, background: 'transparent', border: 0, borderRadius: 6, color: 'var(--c-94a3b8)', opacity: disabled ? 0.45 : 1 }}>
                  <Icon style={{ width: 15, height: 15 }} />
                </button>
              ))}
              <button type="button" title="Reset all colour, trim, size and timeline edits" onClick={() => actionsRef.current?.reset()} className="lib-btn" style={{ marginLeft: 4, padding: '5px 9px', background: 'transparent', border: '1px solid rgba(var(--ov),.14)', borderRadius: 6, color: 'var(--c-cbd5e1)', fontSize: 12, fontWeight: 600 }}>
                Reset
              </button>
            </span>
          </div>
          <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 10, margin: '12px 18px 0', padding: 8, borderRadius: 10, background: 'var(--c-171b24)', border: '1px solid rgba(var(--acc),.5)' }}>
            <div style={{ width: 48, height: 36, flex: 'none', borderRadius: 6, background: 'var(--c-0b0d11)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
              {thumb && <img src={thumb.url} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />}
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{seq.name}</div>
              <div style={{ fontSize: 11, color: 'var(--c-94a3b8)', fontFamily: "'JetBrains Mono', monospace", whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {seq.frames.length > 1 ? 'Sequence' : 'Image'} · {seq.frames.length} frame{seq.frames.length > 1 ? 's' : ''}
                {thumb ? ` · ${thumb.w}×${thumb.h}` : ''}
              </div>
            </div>
          </div>
        </>
      ) : (
      <div style={{ height: 60, flex: 'none', boxSizing: 'border-box', padding: '0 18px', display: 'flex', alignItems: 'center', gap: 10, borderBottom: '1px solid rgba(var(--ov),.08)' }}>
        <span style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 600, fontSize: 16 }}>Edit</span>
        <span title={seq.relativePath} style={{ flex: 1, minWidth: 0, fontFamily: "'JetBrains Mono', monospace", fontSize: 12, color: 'var(--c-94a3b8)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {seq.name}
        </span>
        {edited && (
          <span title="This sequence has unsaved edits" style={{ padding: '2px 8px', borderRadius: 6, background: 'rgba(245,158,11,.18)', border: '1px solid rgba(245,158,11,.45)', color: 'var(--c-fcd34d)', fontSize: 11, fontWeight: 700 }}>
            Edited
          </span>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Edit"
          title="Close Edit (preview goes back to full width)"
          className="lib-btn"
          style={{ display: 'flex', padding: 6, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.12)', borderRadius: 8, color: 'var(--c-e2e8f0)' }}
        >
          <X style={{ width: 14, height: 14 }} />
        </button>
      </div>
      )}
      <div role="tablist" style={{ flex: 'none', display: 'flex', alignItems: 'center', padding: '0 10px', marginTop: split ? 10 : 0, borderBottom: '1px solid rgba(var(--ov),.08)' }}>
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
              style={{ flex: 1, textAlign: 'center', padding: split ? '11px 0' : '10px 0', fontSize: 13, fontWeight: on ? 700 : 600, color: on ? 'var(--ink-hi)' : 'var(--c-94a3b8)', background: 'transparent', border: 0, borderBottom: `2px solid ${on ? 'var(--c-f97316)' : 'transparent'}` }}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      {error && (
        <div className="px-3 py-1.5 text-xs text-[var(--c-fca5a5)] bg-[var(--c-ef4444)]/10 flex gap-2">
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
          actionsRef={actionsRef}
          onHistoryState={onHistoryState}
          splitLayout={split}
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
