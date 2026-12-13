import { getThumbFormat, isImageThumb } from './thumbFormat';
const THUMB_FMT_LABEL = { webm: 'WebM loop', webp: 'Animated WebP', png: 'PNG still' } as const;
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SpineBundleFiles, SpineVersionTag } from '../types/spine';
import { renderThumbnailWebM } from './thumbRenderer';
import {
  THUMBS_DIR,
  ensurePermission,
  getSourceModified,
  readAssetThumbs,
  resolveFolderHandle,
  saveThumbnail,
} from './thumbFs';
import { getBundleKey, type RenderMark, type RenderStatus, type ThumbEntry } from './types';
import './library.css';

/** A Seq render job (one ZIP for one skeleton), run by App with the batch exporter. */
export interface SeqJob {
  id: string;
  bundleName: string;
  animations: string[];
  format: string;
  fps: number;
  resolution: number;
  frames: number;
  status: 'pending' | 'running' | 'done' | 'error' | 'cancelled';
  progress: number;
  message: string;
  fileName?: string;
  /** The finished ZIP (object URL) and its size, for "Download ZIP". */
  downloadUrl?: string;
  bytes?: number;
  downloadName?: string;
}

const SEQ_FMT_LABEL: Record<string, string> = { 'png-zip': 'PNG seq', 'spritesheet-zip': 'Sprite sheet', 'gif-zip': 'GIF', 'webm-zip': 'WebM' };

interface Props {
  marks: RenderMark[];
  bundles: SpineBundleFiles[];
  /** Folder opened with the File System Access picker; needed to write `_thumbs`. */
  rootHandle: FileSystemDirectoryHandle | null;
  versionPref: SpineVersionTag;
  onRemove: (key: string) => void;
  onClear: () => void;
  /** Collapsed to the header bar (board: "Hide"). */
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** Called after a thumbnail was written, so other views can refresh their status. */
  onRendered?: () => void;
  /** Animation length in seconds, when known, for the ETA. */
  estimateSec?: (mark: RenderMark) => number | undefined;
  /** "Render settings" button: open the settings dialog at this tab. */
  onOpenSettings?: (tab: 'thumb' | 'seq') => void;
  seqJobs?: SeqJob[];
  onRemoveSeqJob?: (id: string) => void;
  onStopSeqJob?: (id: string) => void;
  onRetrySeqJob?: (id: string) => void;
  onClearSeqDone?: () => void;
  /** Switch to this tab when n changes (after "Add to Render Queue"). */
  tabRequest?: { tab: 'thumb' | 'seq'; n: number } | null;
  /** Start rendering these thumbnail jobs when n changes. */
  autoStart?: { keys: string[]; n: number } | null;
}

interface StatusInfo {
  status: RenderStatus;
  message?: string;
  progress?: number;
  entry?: ThumbEntry;
}

const MONO = "'JetBrains Mono',monospace";
const X_ICON = (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);

function statusView(info: StatusInfo): { label: string; color: string; bar: string; width: number } {
  switch (info.status) {
    case 'done':
      return { label: 'Done', color: 'var(--d-green)', bar: 'var(--d-green)', width: 100 };
    case 'rendering': {
      const pct = Math.round((info.progress ?? 0) * 100);
      return { label: `Rendering ${pct}%`, color: 'var(--d-blue)', bar: 'var(--d-blue)', width: pct };
    }
    case 'stale':
      return { label: 'Needs re-render', color: 'var(--d-yellow)', bar: 'var(--d-yellow)', width: 100 };
    case 'error':
      return { label: 'Error', color: 'var(--d-red)', bar: 'var(--d-red)', width: 100 };
    case 'unavailable':
      return { label: 'File not loaded', color: 'var(--d-ink3)', bar: 'var(--d-ink3)', width: 0 };
    default:
      return { label: 'Queued', color: 'var(--d-ink2)', bar: 'var(--d-ink3)', width: 0 };
  }
}

/** Common folder of the queued skeletons, shown as "…/<last>/_thumbs". */
function targetLabel(marks: RenderMark[]): string {
  if (marks.length === 0) return `${THUMBS_DIR}`;
  const parts = marks.map((m) => m.folderPath.split('/').filter(Boolean));
  const common: string[] = [];
  for (let i = 0; i < parts[0].length; i++) {
    const seg = parts[0][i];
    if (parts.every((p) => p[i] === seg)) common.push(seg);
    else break;
  }
  const allSame = parts.every((p) => p.length === common.length);
  const last = common[common.length - 1];
  const head = last ? `…/${last}` : '…';
  return allSame ? `${head}/${THUMBS_DIR}` : `${head}/*/${THUMBS_DIR}`;
}

function Thumb({ file }: { file: File | null }) {
  const url = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);
  return (
    <div style={{ width: 52, height: 30, flex: 'none', borderRadius: 6, background: 'var(--d-stage)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      {url && file && isImageThumb(file.name) && <img src={url} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />}
      {url && file && !isImageThumb(file.name) && <video src={url} muted loop autoPlay playsInline style={{ width: '100%', height: '100%', objectFit: 'contain' }} />}
    </div>
  );
}

export function RenderQueuePanel({
  marks,
  bundles,
  rootHandle,
  versionPref,
  onRemove,
  onClear,
  collapsed,
  onToggleCollapsed,
  onRendered,
  estimateSec,
  onOpenSettings,
  seqJobs = [],
  onRemoveSeqJob,
  onStopSeqJob,
  onRetrySeqJob,
  onClearSeqDone,
  tabRequest,
  autoStart,
}: Props) {
  const [tab, setTab] = useState<'thumb' | 'seq'>('thumb');
  useEffect(() => {
    if (tabRequest) setTab(tabRequest.tab);
  }, [tabRequest]);
  const [statuses, setStatuses] = useState<Record<string, StatusInfo>>({});
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** "Thumbnail render finished" for a few seconds after a run (spec 6.5). */
  const [finished, setFinished] = useState<string | null>(null);
  useEffect(() => {
    if (!finished) return;
    const t = window.setTimeout(() => setFinished(null), 5000);
    return () => window.clearTimeout(t);
  }, [finished]);
  const cancelRef = useRef(false);

  const bundleByKey = useMemo(() => {
    const map = new Map<string, SpineBundleFiles>();
    for (const b of bundles) map.set(getBundleKey(b), b);
    return map;
  }, [bundles]);

  const setStatus = useCallback((key: string, info: StatusInfo) => {
    setStatuses((prev) => ({ ...prev, [key]: info }));
  }, []);

  /** Reads the rendered thumbnail for a mark, for the row preview. */
  const loadThumb = useCallback(
    async (mark: RenderMark, entry: ThumbEntry | undefined) => {
      if (!entry || !rootHandle) return;
      try {
        const dir = await resolveFolderHandle(rootHandle, mark.folderPath);
        const thumbs = await dir.getDirectoryHandle(THUMBS_DIR);
        const file = await (await thumbs.getFileHandle(entry.file)).getFile();
        setFiles((prev) => (prev[mark.key] && prev[mark.key]!.lastModified === file.lastModified ? prev : { ...prev, [mark.key]: file }));
      } catch {
        // no preview
      }
    },
    [rootHandle]
  );

  /** Work out pending / done / stale for each mark by reading `_thumbs/meta.json`. */
  const refreshStatuses = useCallback(async () => {
    const next: Record<string, StatusInfo> = {};
    // One read of _thumbs/meta.json per skeleton, not per animation (a folder can queue thousands).
    const groups = new Map<string, RenderMark[]>();
    for (const mark of marks) {
      const g = groups.get(mark.bundleKey);
      if (g) g.push(mark);
      else groups.set(mark.bundleKey, [mark]);
    }
    for (const [bundleKey, group] of groups) {
      const first = group[0];
      if (!bundleByKey.get(bundleKey)) {
        for (const m of group) next[m.key] = { status: 'unavailable' };
        continue;
      }
      if (!rootHandle) {
        // Loaded without write access (drag & drop / file input): Render all explains how to fix it.
        for (const m of group) next[m.key] = { status: 'pending' };
        continue;
      }
      try {
        const dir = await resolveFolderHandle(rootHandle, first.folderPath);
        const asset = await readAssetThumbs(dir, first.skeletonFileName);
        const modified = asset ? await getSourceModified(dir, first.skeletonFileName) : 0;
        for (const mark of group) {
          const entry = asset?.thumbs.find((t) => t.animation === mark.animation && t.skin === mark.skin);
          if (!entry) {
            next[mark.key] = { status: 'pending' };
          } else {
            next[mark.key] = { status: modified > entry.sourceModified ? 'stale' : 'done', entry };
            void loadThumb(mark, entry);
          }
        }
      } catch {
        for (const m of group) next[m.key] = { status: 'unavailable' };
      }
    }
    setStatuses((prev) => {
      // Never overwrite an in-flight render with a stale disk reading.
      const merged = { ...next };
      for (const [k, v] of Object.entries(prev)) {
        if (v.status === 'rendering' && merged[k]) merged[k] = v;
      }
      return merged;
    });
  }, [marks, bundleByKey, rootHandle, loadThumb]);

  useEffect(() => {
    void refreshStatuses();
  }, [refreshStatuses]);

  const renderMarks = useCallback(
    async (targets: RenderMark[]) => {
      if (running || targets.length === 0) return;
      if (!rootHandle) {
        setNotice(
          'Open the folder with the Open Folder button (not drag & drop) so the app can write thumbnails into it.'
        );
        return;
      }
      // Runs inside the click handler, so the browser can show the permission prompt.
      const granted = await ensurePermission(rootHandle, 'readwrite');
      if (!granted) {
        setNotice('Write permission was not granted, thumbnails cannot be saved.');
        return;
      }

      setNotice(null);
      setRunning(true);
      cancelRef.current = false;
      setFinished(null);
      let nDone = 0;
      let nFail = 0;
      try {
        for (const mark of targets) {
          if (cancelRef.current) break;
          const bundle = bundleByKey.get(mark.bundleKey);
          if (!bundle) {
            setStatus(mark.key, { status: 'unavailable' });
            continue;
          }
          setStatus(mark.key, { status: 'rendering', progress: 0 });
          let lastPct = -1;
          try {
            const result = await renderThumbnailWebM(bundle, {
              animation: mark.animation,
              skin: mark.skin,
              versionPref,
              isCancelled: () => cancelRef.current,
              onProgress: (f) => {
                const pct = Math.floor(f * 100);
                if (pct === lastPct) return;
                lastPct = pct;
                setStatus(mark.key, { status: 'rendering', progress: f });
              },
            });
            const dir = await resolveFolderHandle(rootHandle, mark.folderPath);
            await saveThumbnail(dir, {
              skeletonFile: mark.skeletonFileName,
              animation: mark.animation,
              skin: mark.skin,
              blob: result.blob,
              width: result.width,
              height: result.height,
              fps: result.fps,
              durationSec: result.durationSec,
            });
            const asset = await readAssetThumbs(dir, mark.skeletonFileName);
            const entry = asset?.thumbs.find(
              (t) => t.animation === mark.animation && t.skin === mark.skin
            );
            setStatus(mark.key, { status: 'done', entry });
            nDone++;
            void loadThumb(mark, entry);
            onRendered?.();
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              setStatus(mark.key, { status: 'pending' });
              break;
            }
            setStatus(mark.key, {
              status: 'error',
              message: err instanceof Error ? err.message : String(err),
            });
            nFail++;
          }
        }
        if (!cancelRef.current && nDone + nFail > 0) setFinished(`Thumbnail render finished · ${nDone} done${nFail ? ` · ${nFail} failed` : ''}`);
      } finally {
        setRunning(false);
      }
    },
    [bundleByKey, rootHandle, running, setStatus, versionPref, loadThumb, onRendered]
  );

  const startRef = useRef<{ run: typeof renderMarks; marks: RenderMark[]; statuses: Record<string, StatusInfo>; running: boolean }>(null!);
  startRef.current = { run: renderMarks, marks, statuses, running };
  useEffect(() => {
    if (!autoStart) return;
    // Wait a moment so the _thumbs status of the new jobs is read first (done ones are skipped).
    const t = window.setTimeout(() => {
      const { run, marks: all, statuses: st, running: busy } = startRef.current;
      if (busy) return;
      const want = new Set(autoStart.keys);
      const list = all.filter((m) => want.has(m.key) && ['pending', 'stale', 'error', undefined].includes(st[m.key]?.status));
      if (list.length) void run(list);
    }, 700);
    return () => window.clearTimeout(t);
  }, [autoStart]);


  const toRender = marks.filter((m) => {
    const s = statuses[m.key]?.status ?? 'pending';
    return s === 'pending' || s === 'stale' || s === 'error';
  });

  // Rendering is real time (one frame per frame interval) plus ~0.4 s to load the skeleton.
  const etaSec = useMemo(() => {
    const left = marks.filter((m) => {
      const s = statuses[m.key]?.status ?? 'pending';
      return running ? s === 'pending' || s === 'rendering' : s === 'pending' || s === 'stale' || s === 'error';
    });
    if (left.length === 0) return null;
    let total = 0;
    for (const m of left) {
      const dur = Math.max(0.5, estimateSec?.(m) ?? 1);
      const info = statuses[m.key];
      const done = info?.status === 'rendering' ? info.progress ?? 0 : 0;
      total += dur * (1 - done) + (done > 0 ? 0 : 0.4);
    }
    return total;
  }, [marks, statuses, running, estimateSec]);

  const doneKeys = marks.filter((m) => statuses[m.key]?.status === 'done').map((m) => m.key);
  const header = (
    <div className="fx2" style={{ height: 46, flex: 'none', boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px', borderBottom: collapsed ? 0 : '1px solid var(--d-line)' }}>
      <button type="button" className="fx2-btn" aria-label={collapsed ? 'Show Render panel' : 'Hide Render panel'} onClick={onToggleCollapsed}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={collapsed ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} />
        </svg>
        {collapsed ? 'Show' : 'Hide'}
      </button>
      <span style={{ fontWeight: 600, fontSize: 15 }}>Render</span>
      <div className="fx2-seg sm" style={{ padding: 2 }}>
        <button type="button" aria-pressed={tab === 'thumb'} onClick={() => setTab('thumb')}>
          Thumbnail render <span className="fx2-cnt" style={{ marginLeft: 4 }}>{toRender.length}</span>
        </button>
        <button type="button" aria-pressed={tab === 'seq'} onClick={() => setTab('seq')}>
          Seq render <span className="fx2-cnt" style={{ marginLeft: 4 }}>{seqJobs.filter((j) => j.status === 'pending' || j.status === 'running').length}</span>
        </button>
      </div>
      {tab === 'thumb' && finished && !notice && (
        <span role="status" style={{ fontSize: 12, color: 'var(--d-green)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: '0 1 auto' }}>
          ✓ {finished}
        </span>
      )}
      {tab === 'thumb' && notice && (
        <span title={notice} style={{ fontSize: 11, color: 'var(--d-yellow)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: '0 1 auto' }}>
          {notice}
        </span>
      )}
      <span style={{ marginLeft: 'auto', fontSize: 12.5, color: 'var(--d-ink2)', whiteSpace: 'nowrap' }} title={tab === 'thumb' ? targetLabel(marks) : undefined}>
        {tab === 'thumb' && <>ETA <b className="mono" style={{ color: 'var(--d-ink)', fontWeight: 500 }}>{etaSec == null ? '–' : `${etaSec.toFixed(1)} s`}</b></>}
      </span>
      {tab === 'thumb' && doneKeys.length > 0 && !running && (
        <button type="button" className="fx2-btn" onClick={() => doneKeys.forEach((k) => onRemove(k))} title="Remove the finished jobs from the list">
          Clear done
        </button>
      )}
      {tab === 'thumb' && (
        <button type="button" className="fx2-btn" disabled={running || marks.length === 0} onClick={onClear} title="Remove every job">
          Clear
        </button>
      )}
      {tab === 'seq' && onClearSeqDone && seqJobs.some((j) => j.status !== 'pending' && j.status !== 'running') && (
        <button type="button" className="fx2-btn" onClick={onClearSeqDone}>Clear done</button>
      )}
      {onOpenSettings && tab === 'seq' && (
        <button type="button" className="fx2-btn" onClick={() => onOpenSettings(tab)}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2.2" /><circle cx="9" cy="17" r="2.2" /></svg>
          Render settings
        </button>
      )}
      {tab === 'thumb' &&
        (running ? (
          <button type="button" className="fx2-btn" onClick={() => { cancelRef.current = true; }} style={{ color: 'var(--d-red)' }}>
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5" /></svg>
            Stop
          </button>
        ) : (
          <button type="button" className="fx2-btn primary" disabled={toRender.length === 0} onClick={() => void renderMarks(toRender)}>
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l13-8z" /></svg>
            Start ({toRender.length})
          </button>
        ))}
    </div>
  );

  return (
    <div
      style={{ height: collapsed ? 46 : 236, transition: 'height .3s ease', flex: 'none', display: 'flex', flexDirection: 'column', background: 'var(--d-surface)', borderTop: '1px solid var(--d-line)', boxShadow: '0 -8px 24px rgba(0,0,0,.08)', lineHeight: 'normal', fontSize: 13, color: 'var(--c-f1f5f9)' }}
    >
      {header}
      {!collapsed && tab === 'seq' && seqJobs.length === 0 && (
        <div className="fx2" style={{ flex: 1, minHeight: 0, display: 'grid', placeItems: 'center', padding: 16, textAlign: 'center', color: 'var(--d-ink2)', fontSize: 13 }}>
          <div>
            No sequence jobs yet. Open Render settings, pick the animations, then export them as PNG sequence, sprite sheet, GIF or WebM.
            {onOpenSettings && (
              <div style={{ marginTop: 10 }}>
                <button type="button" className="fx2-btn" onClick={() => onOpenSettings('seq')}>Render settings</button>
              </div>
            )}
          </div>
        </div>
      )}
      {!collapsed && tab === 'seq' && seqJobs.length > 0 && (
        <div className="fx2" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '10px 16px' }}>
          {seqJobs.map((j) => {
            const color = j.status === 'done' ? 'var(--d-green)' : j.status === 'error' ? 'var(--d-red)' : j.status === 'running' ? 'var(--d-blue)' : 'var(--d-ink3)';
            const label = j.status === 'done' ? 'Done' : j.status === 'error' ? 'Failed' : j.status === 'running' ? `${Math.round(j.progress * 100)}%` : j.status === 'cancelled' ? 'Stopped' : 'Waiting';
            return (
              <div key={j.id} style={{ height: 46, boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 14, padding: '0 14px', borderRadius: 8, background: 'var(--d-bg)', border: '1px solid var(--d-line)', marginBottom: 6 }}>
                <div style={{ width: 220, flex: 'none', minWidth: 0 }}>
                  <div style={{ fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{j.bundleName}</div>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--d-ink3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {SEQ_FMT_LABEL[j.format] ?? j.format} · {j.animations.length} anim · {j.fps} fps · {j.resolution}px · {j.frames}f
                  </div>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ height: 6, borderRadius: 3, background: 'var(--d-line)', overflow: 'hidden' }}>
                    <div style={{ width: `${Math.round((j.status === 'done' ? 1 : j.progress) * 100)}%`, height: 6, background: color, transition: 'width .15s linear' }} />
                  </div>
                  {j.message && (
                    <div title={j.message} style={{ fontSize: 11, color: j.status === 'error' ? 'var(--d-red)' : 'var(--d-ink3)', marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{j.message}</div>
                  )}
                </div>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, width: 80, fontSize: 12, color: 'var(--d-ink2)' }}>
                  <span style={{ width: 7, height: 7, borderRadius: '50%', background: color }} />
                  {label}
                </span>
                {(j.status === 'running' || j.status === 'pending') && onStopSeqJob && (
                  <button type="button" className="fx2-btn" onClick={() => onStopSeqJob(j.id)}>Stop</button>
                )}
                {(j.status === 'error' || j.status === 'cancelled') && onRetrySeqJob && (
                  <button type="button" className="fx2-btn" onClick={() => onRetrySeqJob(j.id)}>Retry</button>
                )}
                {j.status === 'done' && j.downloadUrl && (
                  <a className="fx2-btn" href={j.downloadUrl} download={j.downloadName ?? j.fileName} title={j.bytes ? `${(j.bytes / 1048576).toFixed(1)} MB` : undefined} style={{ textDecoration: 'none' }}>
                    Download ZIP{j.bytes ? <span className="n">{(j.bytes / 1048576).toFixed(1)} MB</span> : null}
                  </a>
                )}
                {j.status !== 'running' && onRemoveSeqJob && (
                  <button type="button" className="fx2-btn icon" aria-label="Remove job" onClick={() => onRemoveSeqJob(j.id)}>{X_ICON}</button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!collapsed && tab === 'thumb' && (
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '10px 16px' }}>
          {marks.length === 0 && (
            <p className="fx2" style={{ fontSize: 13, color: 'var(--d-ink2)', textAlign: 'center', padding: '28px 12px' }}>
              No thumbnail jobs yet. Tick animations in the list on the left (or right-click a folder › Queue all animations), then press Start.
            </p>
          )}
          {marks.map((m) => {
            const info = statuses[m.key] ?? { status: 'pending' as RenderStatus };
            const v = statusView(info);
            const canRender = !running && (info.status === 'pending' || info.status === 'stale' || info.status === 'error');
            const size = info.status === 'done' && info.entry ? `${Math.max(1, Math.round(info.entry.bytes / 1024))} KB` : '–';
            return (
              <div
                key={m.key}
                className="rq-row"
                title={info.message ?? `${m.bundleName} · ${m.animation}`}
                style={{ height: 46, boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 14, padding: '0 14px', borderRadius: 8, background: 'var(--d-surface)', border: '1px solid var(--d-line)', marginBottom: 6, fontFamily: "'Outfit', sans-serif", color: 'var(--d-ink)' }}
              >
                <Thumb file={files[m.key] ?? null} />
                <div style={{ width: 220, flex: 'none', minWidth: 0 }}>
                  <div style={{ fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {m.bundleName.replace(/\.(json|skel(\.bytes)?)$/i, '')} · {m.animation}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--d-ink3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    Thumbnail · {THUMB_FMT_LABEL[getThumbFormat()]}
                    {m.skin !== 'default' ? ` · skin ${m.skin}` : ''}
                  </div>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ height: 6, borderRadius: 3, background: 'var(--d-line)', overflow: 'hidden' }}>
                    <div style={{ width: `${v.width}%`, height: 6, background: v.bar, transition: 'width .15s linear' }} />
                  </div>
                </div>
                <span style={{ width: 140, flex: 'none', display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: v.color, whiteSpace: 'nowrap' }}>
                  <span style={{ width: 7, height: 7, borderRadius: '50%', background: v.color, flex: 'none' }} />
                  {v.label}
                </span>
                <span style={{ width: 70, flex: 'none', textAlign: 'right', fontFamily: MONO, fontSize: 11, color: 'var(--d-ink2)' }}>{size}</span>
                <button
                  type="button"
                  aria-label="Render this item"
                  title="Render this item"
                  disabled={!canRender}
                  onClick={() => void renderMarks([m])}
                  className="rq-hover"
                  style={{ display: 'flex', padding: 5, background: 'transparent', border: 0, borderRadius: 6, color: 'var(--d-blue)', cursor: 'pointer', visibility: canRender ? undefined : 'hidden' }}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 4v16l13-8z" /></svg>
                </button>
                <button
                  type="button"
                  aria-label="Remove from queue"
                  title="Remove from queue"
                  disabled={running}
                  onClick={() => onRemove(m.key)}
                  style={{ display: 'flex', padding: 5, background: 'transparent', border: 0, borderRadius: 6, color: 'var(--d-ink2)', cursor: 'pointer', opacity: running ? 0.4 : 1 }}
                >
                  {X_ICON}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
