import { useEffect, useMemo, useRef, useState } from 'react';
import { getThumbFormat, setThumbFormat, type ThumbFormat } from '../library/thumbFormat';
import { readSkeletonInfo, preferredSkin, type SkeletonInfo } from '../library/skeletonInfo';
import { getBundleKey, makeMarkKey, type RenderMark } from '../library/types';
import type { ExportFormat, FramingMode, SpineBundleFiles, SpineVersionTag } from '../types/spine';

export type RenderTab = 'thumb' | 'seq';

/** One Seq render job: one ZIP for one skeleton file. */
export interface SeqJobSpec {
  bundleId: string;
  bundleName: string;
  skin: string;
  animations: string[];
  format: ExportFormat;
  fps: number;
  resolution: number;
  paddingPercent: number;
  framingMode: FramingMode;
  transparentBg: boolean;
  /** Frames to render, for the ETA. */
  frames: number;
  /** 'all': the ZIPs of this batch are merged into one ZIP when the last job ends. */
  output: 'per-file' | 'all';
  /** Jobs added together share a batch id. */
  batchId: string;
  /** Folder the ZIP is written to; none: the browser's Downloads folder. */
  outDir: FileSystemDirectoryHandle | null;
  outDirName: string;
}

interface Props {
  open: boolean;
  initialTab: RenderTab;
  onClose: () => void;
  bundles: SpineBundleFiles[];
  activeBundleId: string | null;
  /** Skin shown on the stage for the open skeleton. */
  activeSkin: string | null;
  versionPref: SpineVersionTag;
  /** Rendered / stale thumbnails of the open skeleton (status dots, "Missing & stale"). */
  activeThumbStatus: Record<string, 'done' | 'stale'>;
  onAddThumbJobs: (marks: RenderMark[], durations: Map<string, number>) => void;
  onAddSeqJobs: (jobs: SeqJobSpec[]) => void;
}

const THUMB_STD = { size: 384, fps: 20 };
const SEQ_FORMATS: Array<[ExportFormat, string, string]> = [
  ['png-zip', 'PNG Sequence (ZIP)', 'Transparent PNG frames per animation'],
  ['spritesheet-zip', 'Sprite Sheet (PNG + JSON)', 'Packed sheet with frame data'],
  ['gif-zip', 'Animated GIF (ZIP)', 'Looping GIF per animation'],
  ['webm-zip', 'WebM Video (VP9)', 'Video at the chosen frame rate'],
];
const THUMB_FORMATS: Array<[string, string, string, boolean]> = [
  ['webm', 'WebM loop', 'Short looping video, exactly what the grid plays.', true],
  ['webp', 'Animated WebP', 'Lighter for slow machines.', true],
  ['png', 'PNG still', 'One frame, the lightest.', true],
];

const selKey = (bundleId: string, anim: string) => `${bundleId}\u0000${anim}`;

function fmtBytes(n: number) {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function RenderSettingsDialog({
  open,
  initialTab,
  onClose,
  bundles,
  activeBundleId,
  activeSkin,
  versionPref,
  activeThumbStatus,
  onAddThumbJobs,
  onAddSeqJobs,
}: Props) {
  const [tab, setTab] = useState<RenderTab>(initialTab);
  const [thumbFmt, setThumbFmt] = useState<ThumbFormat>(() => getThumbFormat());
  const [fileIds, setFileIds] = useState<string[]>([]);
  const [infos, setInfos] = useState<Record<string, SkeletonInfo | 'error'>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  // Each tab keeps its own selection.
  const [selThumb, setSelThumb] = useState<Set<string>>(new Set());
  const [selSeq, setSelSeq] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const addRef = useRef<HTMLDivElement>(null);
  // Seq settings
  const [format, setFormat] = useState<ExportFormat>('png-zip');
  const [fpsSel, setFpsSel] = useState<'match' | number>('match');
  const [resSel, setResSel] = useState<'match' | number>('match');
  const [framing, setFraming] = useState<FramingMode>('uniform');
  const [padding, setPadding] = useState(12);
  const [transparent, setTransparent] = useState(true);
  const [outMode, setOutMode] = useState<'per-file' | 'all'>('per-file');
  const [outDir, setOutDir] = useState<FileSystemDirectoryHandle | null>(null);
  const pickOutDir = async () => {
    const picker = (window as unknown as { showDirectoryPicker?: (o: { mode: string }) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
    if (!picker) return;
    try {
      setOutDir(await picker({ mode: 'readwrite' }));
    } catch {
      /* closed */
    }
  };

  // Opening: start from the open skeleton (expanded), keep files added earlier in this session.
  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setFileIds((cur) => {
      const alive = cur.filter((id) => bundles.some((b) => b.id === id));
      if (activeBundleId && !alive.includes(activeBundleId)) alive.unshift(activeBundleId);
      return alive;
    });
    if (activeBundleId) setExpanded((e) => ({ ...e, [activeBundleId]: true }));
  }, [open, initialTab, activeBundleId, bundles]);

  // Read animations / fps / size of every listed file.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    for (const id of fileIds) {
      if (infos[id]) continue;
      const b = bundles.find((x) => x.id === id);
      if (!b) continue;
      readSkeletonInfo(b, versionPref).then(
        (info) => !cancelled && setInfos((m) => ({ ...m, [id]: info })),
        () => !cancelled && setInfos((m) => ({ ...m, [id]: 'error' }))
      );
    }
    return () => {
      cancelled = true;
    };
  }, [open, fileIds, bundles, versionPref, infos]);

  useEffect(() => {
    if (!addOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!addRef.current?.contains(e.target as Node)) setAddOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [addOpen]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const sel = tab === 'thumb' ? selThumb : selSeq;
  const setSel = tab === 'thumb' ? setSelThumb : setSelSeq;

  const files = useMemo(
    () =>
      fileIds
        .map((id) => bundles.find((b) => b.id === id))
        .filter((b): b is SpineBundleFiles => Boolean(b)),
    [fileIds, bundles]
  );
  const q = filter.trim().toLowerCase();
  const animsOf = (id: string) => {
    const info = infos[id];
    return info && info !== 'error' ? info.animations : [];
  };
  const visibleAnims = (b: SpineBundleFiles) => {
    const list = animsOf(b.id);
    if (!q || b.skeletonFileName.toLowerCase().includes(q) || b.name.toLowerCase().includes(q)) return list;
    return list.filter((a) => a.name.toLowerCase().includes(q));
  };
  const fileFps = (id: string) => {
    const info = infos[id];
    return info && info !== 'error' ? info.fps : undefined;
  };
  const fileSize = (id: string) => {
    const info = infos[id];
    return info && info !== 'error' && info.width && info.height ? { w: Math.round(info.width), h: Math.round(info.height) } : undefined;
  };
  const statusOf = (bundleId: string, anim: string): 'done' | 'stale' | 'none' | undefined =>
    bundleId === activeBundleId ? activeThumbStatus[anim] ?? 'none' : undefined;

  const totalAnims = files.reduce((n, b) => n + animsOf(b.id).length, 0);
  const selCount = (s: Set<string>) => files.reduce((n, b) => n + animsOf(b.id).filter((a) => s.has(selKey(b.id, a.name))).length, 0);
  const nSel = selCount(sel);
  const nFilesSel = files.filter((b) => animsOf(b.id).some((a) => sel.has(selKey(b.id, a.name)))).length;

  const seqFps = (id: string) => (fpsSel === 'match' ? Math.round(fileFps(id) ?? 30) : fpsSel);
  const seqRes = (id: string) => {
    if (resSel !== 'match') return resSel;
    const s = fileSize(id);
    return s ? Math.min(2048, Math.max(64, Math.max(s.w, s.h))) : 512;
  };
  let estFrames = 0;
  let estBytes = 0;
  for (const b of files) {
    for (const a of animsOf(b.id)) {
      if (!sel.has(selKey(b.id, a.name))) continue;
      const fps = tab === 'thumb' ? THUMB_STD.fps : seqFps(b.id);
      const frames = Math.max(1, Math.ceil((a.duration || 1) * fps));
      estFrames += frames;
      const side = tab === 'thumb' ? THUMB_STD.size : seqRes(b.id);
      estBytes += tab === 'thumb' ? frames * 2500 : frames * side * side * 0.12;
    }
  }

  const toggleAnim = (id: string, anim: string) =>
    setSel((cur) => {
      const next = new Set(cur);
      const k = selKey(id, anim);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  const toggleFile = (b: SpineBundleFiles) =>
    setSel((cur) => {
      const list = visibleAnims(b);
      const all = list.length > 0 && list.every((a) => cur.has(selKey(b.id, a.name)));
      const next = new Set(cur);
      for (const a of list) {
        if (all) next.delete(selKey(b.id, a.name));
        else next.add(selKey(b.id, a.name));
      }
      return next;
    });
  const selectAll = () =>
    setSel(() => {
      const next = new Set<string>();
      for (const b of files) for (const a of visibleAnims(b)) next.add(selKey(b.id, a.name));
      return next;
    });
  const selectMissing = () =>
    setSel(() => {
      const next = new Set<string>();
      for (const b of files)
        for (const a of visibleAnims(b)) if (statusOf(b.id, a.name) !== 'done') next.add(selKey(b.id, a.name));
      return next;
    });

  const skinFor = (b: SpineBundleFiles) => {
    if (b.id === activeBundleId && activeSkin) return activeSkin;
    const info = infos[b.id];
    return info && info !== 'error' ? preferredSkin(info.skins) : 'default';
  };

  const addToQueue = () => {
    if (nSel === 0) return;
    if (tab === 'thumb') {
      const marks: RenderMark[] = [];
      const durations = new Map<string, number>();
      for (const b of files) {
        const skin = skinFor(b);
        const bundleKey = getBundleKey(b);
        for (const a of animsOf(b.id)) {
          if (!selThumb.has(selKey(b.id, a.name))) continue;
          const key = makeMarkKey(bundleKey, skin, a.name);
          if (a.duration) durations.set(key, a.duration);
          marks.push({ key, bundleKey, bundleName: b.name, folderPath: b.folderPath ?? '', skeletonFileName: b.skeletonFileName, animation: a.name, skin });
        }
      }
      setThumbFormat(thumbFmt);
      onAddThumbJobs(marks, durations);
      // Queued animations are unticked (spec 7.4).
      setSelThumb(new Set());
    } else {
      const jobs: SeqJobSpec[] = [];
      const batchId = `b${Date.now()}`;
      for (const b of files) {
        const anims = animsOf(b.id).filter((a) => selSeq.has(selKey(b.id, a.name)));
        if (anims.length === 0) continue;
        const fps = seqFps(b.id);
        jobs.push({
          bundleId: b.id,
          bundleName: b.name,
          skin: skinFor(b),
          animations: anims.map((a) => a.name),
          format,
          fps,
          resolution: seqRes(b.id),
          paddingPercent: padding,
          framingMode: framing,
          transparentBg: format === 'webm-zip' ? false : transparent,
          frames: anims.reduce((n, a) => n + Math.max(1, Math.ceil((a.duration || 1) * fps)), 0),
          output: outMode,
          batchId,
          outDir,
          outDirName: outDir?.name ?? '',
        });
      }
      onAddSeqJobs(jobs);
    }
    onClose();
  };

  if (!open) return null;

  const notListed = bundles.filter((b) => !fileIds.includes(b.id));
  const selFiles = files.filter((b) => animsOf(b.id).some((a) => selSeq.has(selKey(b.id, a.name))));
  const subtitle =
    tab === 'thumb'
      ? 'Thumbnails for the Library cards, written to _thumbs next to each skeleton.'
      : 'PNG sequence, sprite sheet, GIF or WebM of the picked animations.';

  return (
    <div className="fx2 fx2-modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="fx2-modal" role="dialog" aria-label="Render settings" style={{ width: 1120 }}>
        <div className="fx2-modal-hd">
          <div style={{ minWidth: 0 }}>
            <h2>Render settings</h2>
            <p>
              {subtitle} <span className="mono">{nFilesSel} file{nFilesSel === 1 ? '' : 's'} · {nSel} animation{nSel === 1 ? '' : 's'}</span>
            </p>
          </div>
          <button type="button" className="fx2-btn icon" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <div style={{ padding: '0 22px' }}>
          <div className="fx2-seg" style={{ marginBottom: 14 }}>
            <button type="button" aria-pressed={tab === 'thumb'} onClick={() => setTab('thumb')}>
              Thumbnail render <span className="fx2-cnt" style={{ marginLeft: 6 }}>{selCount(selThumb)}</span>
            </button>
            <button type="button" aria-pressed={tab === 'seq'} onClick={() => setTab('seq')}>
              Seq render <span className="fx2-cnt" style={{ marginLeft: 6 }}>{selCount(selSeq)}</span>
            </button>
          </div>
        </div>
        <div className="fx2-modal-body">
          {/* Left: files and animations */}
          <div className="fx2-rs-left">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <b style={{ fontWeight: 600 }}>Animations</b>
              <span className="mono" style={{ color: 'var(--d-ink2)', fontSize: 12 }}>{nSel}/{totalAnims}</span>
              <span style={{ flex: 1 }} />
              {tab === 'thumb' && (
                <button type="button" className="fx2-link" onClick={selectMissing} title="Animations of the open skeleton without an up-to-date thumbnail; every animation of the other files">
                  Missing &amp; stale
                </button>
              )}
              <button type="button" className="fx2-link" onClick={selectAll}>Select all</button>
              <button type="button" className="fx2-link" onClick={() => setSel(new Set())}>Clear</button>
            </div>
            <div style={{ display: 'flex', gap: 6, marginBottom: 8, position: 'relative' }} ref={addRef}>
              <input className="fx2-input" style={{ flex: 1 }} placeholder="Filter files or animations" value={filter} onChange={(e) => setFilter(e.target.value)} />
              <button type="button" className="fx2-btn" onClick={() => setAddOpen((o) => !o)} disabled={notListed.length === 0} title="Add skeleton files of the opened folder">
                + JSON files
              </button>
              {addOpen && (
                <div className="fx2-pop" style={{ right: 0, top: 'calc(100% + 4px)', width: 300, maxHeight: 320, overflowY: 'auto' }}>
                  <button
                    type="button"
                    className="fx2-menuitem"
                    onClick={() => {
                      setFileIds((cur) => [...cur, ...notListed.map((b) => b.id)]);
                      setAddOpen(false);
                    }}
                  >
                    Add all ({notListed.length})
                  </button>
                  <div className="fx2-sep" style={{ margin: '4px 0' }} />
                  {notListed.map((b) => (
                    <button key={b.id} type="button" className="fx2-menuitem" title={b.sourcePath || b.name} onClick={() => setFileIds((cur) => [...cur, b.id])}>
                      <span className="fx2-ftk json">JSON</span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.skeletonFileName}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="fx2-rs-list">
              {files.length === 0 && <p style={{ color: 'var(--d-ink2)', textAlign: 'center', padding: 20 }}>Open a skeleton, or add JSON files.</p>}
              {files.map((b) => {
                const info = infos[b.id];
                const list = visibleAnims(b);
                if (q && list.length === 0) return null;
                const n = list.filter((a) => sel.has(selKey(b.id, a.name))).length;
                const isOpen = expanded[b.id] ?? false;
                const fps = fileFps(b.id);
                const size = fileSize(b.id);
                const ver = info && info !== 'error' && info.version ? info.version.split('.').slice(0, 2).join('.') : b.detectedVersion?.split('.').slice(0, 2).join('.');
                return (
                  <div key={b.id} className="fx2-rs-file">
                    <div className="fx2-rs-fhd">
                      <button type="button" className="fx2-tbtn" style={{ width: 22, height: 22 }} aria-label={isOpen ? 'Collapse' : 'Expand'} onClick={() => setExpanded((e) => ({ ...e, [b.id]: !isOpen }))}>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" style={{ transform: isOpen ? 'rotate(90deg)' : undefined }}><path d="m9 6 6 6-6 6" /></svg>
                      </button>
                      <input
                        type="checkbox"
                        checked={n > 0 && n === list.length}
                        ref={(el) => {
                          if (el) el.indeterminate = n > 0 && n < list.length;
                        }}
                        onChange={() => toggleFile(b)}
                        aria-label={`Select every animation of ${b.skeletonFileName}`}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={b.sourcePath || b.name}>{b.skeletonFileName}</div>
                        <div className="mono" style={{ fontSize: 11, color: 'var(--d-ink3)' }}>
                          {info === 'error' ? (
                            <span style={{ color: 'var(--d-red)' }}>Could not read</span>
                          ) : !info ? (
                            'Reading…'
                          ) : (
                            <>
                              Spine {ver || '?'} · {fps ? `${Math.round(fps)} fps` : <span style={{ color: 'var(--d-yellow)' }}>no fps → 30</span>}
                              {size ? ` · ${size.w}×${size.h}` : ''}
                            </>
                          )}
                        </div>
                      </div>
                      <span className="mono" style={{ fontSize: 12, color: 'var(--d-ink2)' }}>{n}/{list.length}</span>
                    </div>
                    {isOpen &&
                      list.map((a) => {
                        const st = tab === 'thumb' ? statusOf(b.id, a.name) : undefined;
                        const f = Math.max(1, Math.ceil((a.duration || 1) * (tab === 'thumb' ? THUMB_STD.fps : seqFps(b.id))));
                        return (
                          <label key={a.name} className="fx2-rs-anim">
                            <input type="checkbox" checked={sel.has(selKey(b.id, a.name))} onChange={() => toggleAnim(b.id, a.name)} />
                            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</span>
                            <span className="mono" style={{ fontSize: 11, color: 'var(--d-ink3)' }}>{(a.duration ?? 0).toFixed(2)}s · {f}f</span>
                            {st && (
                              <span
                                title={st === 'done' ? 'Rendered' : st === 'stale' ? 'Stale' : 'None'}
                                style={{ width: 7, height: 7, borderRadius: '50%', flex: 'none', background: st === 'done' ? 'var(--d-green)' : st === 'stale' ? 'var(--d-yellow)' : 'var(--d-ink3)' }}
                              />
                            )}
                          </label>
                        );
                      })}
                  </div>
                );
              })}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 10, borderTop: '1px solid var(--d-line)', fontSize: 12.5, color: 'var(--d-ink2)' }}>
              Estimated total frames
              <span style={{ flex: 1 }} />
              <b className="mono" style={{ color: 'var(--d-ink)', fontWeight: 500 }}>{estFrames}</b>
              <span className="mono">~{fmtBytes(estBytes)}</span>
            </div>
          </div>

          {/* Right: settings */}
          <div className="fx2-rs-right">
            {tab === 'thumb' ? (
              <>
                <div className="fx2-label">Format</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                  {THUMB_FORMATS.map(([id, label, desc, ok]) => (
                    <button key={id} type="button" className={`fx2-fmt${id === thumbFmt ? ' on' : ''}`} disabled={!ok} aria-pressed={id === thumbFmt} onClick={() => setThumbFmt(id as ThumbFormat)}>
                      <b>{label}</b>
                      <span>{desc}</span>
                    </button>
                  ))}
                </div>
                <p style={{ fontSize: 12.5, color: 'var(--d-ink2)', marginTop: 12 }}>
                  Size and frame rate follow the FXStack thumbnail standard, so every card in the Library looks the same. Only the format is yours to pick.
                </p>
                <div style={{ display: 'flex', gap: 14, fontSize: 12, color: 'var(--d-ink2)', marginTop: 8 }}>
                  <span><i className="fx2-dotc" style={{ background: 'var(--d-green)' }} />Rendered</span>
                  <span><i className="fx2-dotc" style={{ background: 'var(--d-yellow)' }} />Stale</span>
                  <span><i className="fx2-dotc" style={{ background: 'var(--d-ink3)' }} />None</span>
                </div>
              </>
            ) : (
              <>
                <div className="fx2-label">Export Format</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10 }}>
                  {SEQ_FORMATS.map(([id, label, desc]) => (
                    <button key={id} type="button" className={`fx2-fmt${format === id ? ' on' : ''}`} onClick={() => setFormat(id)}>
                      <b>{label}</b>
                      <span>{desc}</span>
                    </button>
                  ))}
                </div>
                <div className="fx2-label" style={{ marginTop: 16 }}>Frame Rate (FPS)</div>
                <div className="fx2-seg sm">
                  {(['match', 15, 24, 30, 60] as const).map((v) => (
                    <button key={v} type="button" aria-pressed={fpsSel === v} onClick={() => setFpsSel(v)}>{v === 'match' ? 'Match source' : v}</button>
                  ))}
                </div>
                <div className="fx2-label" style={{ marginTop: 14 }}>Resolution (px)</div>
                <div className="fx2-seg sm">
                  {(['match', 512, 768, 1024, 2048] as const).map((v) => (
                    <button key={v} type="button" aria-pressed={resSel === v} onClick={() => setResSel(v)}>{v === 'match' ? 'Match source' : v}</button>
                  ))}
                </div>
                {(fpsSel === 'match' || resSel === 'match') && selFiles.length > 0 && (
                  <table className="fx2-rs-table">
                    <thead>
                      <tr><th>File</th><th>FPS</th><th>Size</th></tr>
                    </thead>
                    <tbody>
                      {selFiles.slice(0, 6).map((b) => (
                        <tr key={b.id}>
                          <td title={b.skeletonFileName}>{b.skeletonFileName}</td>
                          <td className="mono" style={fileFps(b.id) ? undefined : { color: 'var(--d-yellow)' }}>{seqFps(b.id)}{fileFps(b.id) || fpsSel !== 'match' ? '' : '*'}</td>
                          <td className="mono">{seqRes(b.id)} px</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                <div className="fx2-label" style={{ marginTop: 14 }}>Camera Framing</div>
                <div className="fx2-seg sm">
                  <button type="button" aria-pressed={framing === 'uniform'} onClick={() => setFraming('uniform')}>Uniform Bounds</button>
                  <button type="button" aria-pressed={framing === 'per-animation'} onClick={() => setFraming('per-animation')}>Per Animation</button>
                </div>
                <div className="fx2-label" style={{ marginTop: 14 }}>Margin Padding</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <input type="range" min={0} max={40} value={padding} onChange={(e) => setPadding(Number(e.target.value))} style={{ flex: 1 }} />
                  <span className="mono" style={{ minWidth: 52, textAlign: "center", padding: "4px 8px", border: "1px solid var(--d-line)", borderRadius: 6, fontSize: 12 }}>{padding} %</span>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, opacity: format === 'webm-zip' ? 0.5 : 1 }}>
                  <input type="checkbox" checked={transparent && format !== 'webm-zip'} disabled={format === 'webm-zip'} onChange={(e) => setTransparent(e.target.checked)} />
                  Transparent Background (Alpha)
                </label>
                <div className="fx2-label" style={{ marginTop: 14 }}>Output</div>
                <div className="fx2-seg sm">
                  <button type="button" aria-pressed={outMode === 'per-file'} onClick={() => setOutMode('per-file')}>One ZIP per file</button>
                  <button type="button" aria-pressed={outMode === 'all'} onClick={() => setOutMode('all')}>One ZIP for all</button>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
                  <span className="mono" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12, padding: '6px 10px', border: '1px solid var(--d-line)', borderRadius: 6, color: outDir ? 'var(--d-ink)' : 'var(--d-ink3)' }} title={outDir?.name}>
                    {outDir ? outDir.name : 'Downloads (default)'}
                  </span>
                  {outDir && <button type="button" className="fx2-btn" onClick={() => setOutDir(null)}>Reset</button>}
                  <button type="button" className="fx2-btn" onClick={() => void pickOutDir()}>Choose folder…</button>
                </div>
                <p style={{ fontSize: 12, color: 'var(--d-ink2)', marginTop: 8 }}>
                  {outMode === 'all' ? 'All files of this batch go into one ZIP, saved when the last job finishes.' : 'Each ZIP is saved when its job finishes.'}{' '}
                  {outDir ? `Saved to the folder ${outDir.name}.` : 'Saved to your Downloads folder.'}
                </p>
              </>
            )}
          </div>
        </div>
        <div className="fx2-modal-ft">
          <span style={{ fontSize: 12.5, color: 'var(--d-ink2)' }}>Processed locally — your files never leave your device.</span>
          <span style={{ flex: 1 }} />
          <button type="button" className="fx2-btn" onClick={onClose}>Close</button>
          <button type="button" className="fx2-btn primary" disabled={nSel === 0} onClick={addToQueue}>
            Add to Render Queue ({tab === 'thumb' ? nSel : nFilesSel})
          </button>
        </div>
      </div>
    </div>
  );
}
