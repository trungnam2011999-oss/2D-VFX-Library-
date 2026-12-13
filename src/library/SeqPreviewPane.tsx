import { useEffect, useRef, useState } from 'react';
import { Pencil, Play } from 'lucide-react';
import { PreviewResizer, usePreviewHeight } from './PreviewResizer';
import { BgBar, bgStyle as bgCss, type BgValue } from '../components/BgBar';
import type { VfxSequence } from '../vfxStudio/types/vfx';
import type { ExternalPlayback } from '../vfxStudio/components/PreviewPanel';

const BGS = [
  { id: 'dark', label: 'Dark', color: '#0B0D11' },
  { id: 'slate', label: 'Slate', color: 'var(--c-1e293b)' },
  { id: 'light', label: 'Light', color: 'var(--c-e2e8f0)' },
  { id: 'green', label: 'Green', color: 'var(--c-00b140)' },
] as const;
const SPEEDS = [0.25, 0.5, 1, 1.5, 2];
const FPS_CHOICES = [12, 15, 24, 30, 60];
const mono = "'JetBrains Mono', monospace";
const border = '1px solid rgba(var(--ov),.08)';
const CHECKER: React.CSSProperties = {
  backgroundColor: '#1B1F28',
  backgroundImage: 'conic-gradient(#2B303B 25%,#1B1F28 0 50%,#2B303B 0 75%,#1B1F28 0)',
  backgroundSize: '20px 20px',
};

interface Props {
  seq: VfxSequence;
  isActive: boolean;
  editing: boolean;
  onToggleEdit: () => void;
  onOpenSplit?: () => void;
  /** While editing, the Edit panel portals its processed live stage into this element. */
  stageHostRef?: (el: HTMLDivElement | null) => void;
  /** Frame shown by the Edit panel's stage (while editing). */
  editFrame?: { frame: number; total: number } | null;
  /** Transport state, so the Edit panel stage plays in step with these controls. */
  onPlaybackChange?: (pb: ExternalPlayback) => void;
  children?: React.ReactNode;
}

/** Preview-only pane of a PNG sequence: big autoplay, transport, BG, info. The Edit button opens the tools in a new pane. */
export function SeqPreviewPane({ seq, isActive, editing, onToggleEdit, onOpenSplit, stageHostRef, editFrame, onPlaybackChange, children }: Props) {
  const [previewH, setPreviewH] = usePreviewHeight();
  const imgRef = useRef<HTMLImageElement>(null);
  const urlsRef = useRef<string[]>([]);
  const barRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [fps, setFps] = useState(24);
  const [frame, setFrame] = useState(0);
  const [bgv, setBgv] = useState<BgValue>({ kind: 'transparent' });
  const bg = bgv.kind === 'color' ? bgv.color : 'transparent';
  const [compare, setCompare] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState('');
  const [seek, setSeek] = useState<{ frame: number; nonce: number } | undefined>(undefined);
  const live = useRef({ playing, loop, speed, fps, isActive, editing });
  live.current = { playing, loop, speed, fps, isActive, editing };
  const posRef = useRef(0);

  useEffect(() => {
    onPlaybackChange?.({ playing, fps: fps * speed, loop, bg, seek, compare: editing ? compare : null });
  }, [playing, fps, speed, loop, bg, seek, onPlaybackChange, compare, editing]);

  // Load every frame as a blob URL, one at a time, never blocking the UI for long.
  useEffect(() => {
    let cancelled = false;
    urlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    urlsRef.current = [];
    setReady(0);
    setSize('');
    posRef.current = 0;
    (async () => {
      for (let i = 0; i < seq.frames.length; i++) {
        if (cancelled) return;
        const f = seq.frames[i];
        try {
          const file = f.file ?? (await f.fileHandle?.getFile());
          if (!file) continue;
          urlsRef.current.push(URL.createObjectURL(file));
          if (urlsRef.current.length === 1 && imgRef.current) imgRef.current.src = urlsRef.current[0];
          if (i % 6 === 0) setReady(urlsRef.current.length);
        } catch {
          /* skip unreadable frame */
        }
        if (i % 8 === 7) await new Promise((r) => setTimeout(r, 0));
      }
      if (!cancelled) setReady(urlsRef.current.length);
    })();
    return () => {
      cancelled = true;
      urlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      urlsRef.current = [];
    };
  }, [seq]);

  // Playback: requestAnimationFrame with a time accumulator; the <img> is updated directly.
  // While editing, the Edit panel's stage plays instead, so this loop idles.
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const { playing: p, loop: l, speed: sp, fps: fp, isActive: act, editing: ed } = live.current;
      const urls = urlsRef.current;
      const dt = now - last;
      last = now;
      if (!p || !act || ed || urls.length < 2) return;
      acc += dt * sp;
      const step = 1000 / fp;
      if (acc < step) return;
      const adv = Math.floor(acc / step);
      acc -= adv * step;
      let next = posRef.current + adv;
      if (next >= urls.length) {
        if (l) next %= urls.length;
        else {
          next = urls.length - 1;
          setPlaying(false);
        }
      }
      posRef.current = next;
      if (imgRef.current) imgRef.current.src = urls[next];
      setFrame(next);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const total = editing && editFrame ? Math.max(1, editFrame.total) : seq.frames.length;
  const shown = editing && editFrame ? editFrame.frame : frame;

  const seekTo = (n: number) => {
    const max = Math.max(0, total - 1);
    const f = Math.max(0, Math.min(max, n));
    if (editing) {
      setSeek({ frame: f, nonce: Date.now() });
      return;
    }
    posRef.current = f;
    setFrame(f);
    if (imgRef.current && urlsRef.current[f]) imgRef.current.src = urlsRef.current[f];
  };
  const seekFromPointer = (clientX: number) => {
    const el = barRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    seekTo(Math.round(((clientX - r.left) / Math.max(1, r.width)) * Math.max(0, total - 1)));
  };

  const dragCompare = (clientX: number) => {
    const r = stageRef.current?.getBoundingClientRect();
    if (r) setCompare(Math.max(2, Math.min(98, ((clientX - r.left) / Math.max(1, r.width)) * 100)));
  };
  const pct = total > 1 ? (shown / (total - 1)) * 100 : 0;
  const folder = (seq.folderPath || '/').split('/').filter(Boolean).join(' / ') || '/';

  return (
    <aside className="fx2-prev fx2" style={{ width: '100%', boxSizing: 'border-box', minHeight: 0, minWidth: 0, overflowY: 'auto' }}>
      <div style={{ flex: 'none', display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 0 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{seq.name}</span>
            <span className={`fx2-ftk ${seq.frames.length > 1 ? 'seq' : 'img'}`}>{seq.frames.length > 1 ? `SEQ ${seq.frames.length}f` : 'IMG'}</span>
          </h3>
          <div className="fx2-ppath" title={seq.folderPath}>{folder} · {seq.frames.length} frame{seq.frames.length === 1 ? '' : 's'}</div>
        </div>
        {!editing && onOpenSplit && (
          <button type="button" className="fx2-btn" onClick={onOpenSplit} title="Show the images of this folder in the drawer below">Folder images</button>
        )}
      </div>

      <div ref={stageRef} style={{ position: 'relative', height: previewH, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: 8, ...bgCss(bgv) }}>
        <img
          ref={imgRef}
          alt=""
          draggable={false}
          onLoad={(e) => setSize(`${e.currentTarget.naturalWidth}×${e.currentTarget.naturalHeight}`)}
          style={{ maxWidth: '90%', maxHeight: '90%', objectFit: 'contain', imageRendering: 'auto', visibility: editing ? 'hidden' : 'visible' }}
        />
        {editing && <div ref={stageHostRef} style={{ position: 'absolute', inset: 0 }} />}
        {editing && compare != null && (
          <>
            <div
              className="fx2-cmp"
              style={{ left: `${compare}%` }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                dragCompare(e.clientX);
              }}
              onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && dragCompare(e.clientX)}
            >
              <span className="fx2-cmp-h">‹›</span>
            </div>
            <span className="fx2-cmp-l" style={{ left: 12, top: 44 }}>BEFORE</span>
            <span className="fx2-cmp-l" style={{ right: 12, top: 44 }}>AFTER</span>
          </>
        )}
        <span className="fx2-chip" style={{ left: 12, top: 12 }}>
          Sequence autoplay · {fps} fps{ready < seq.frames.length ? ` · loading ${ready}/${seq.frames.length}` : ''}
        </span>
        <span className="fx2-chip mono" style={{ right: 12, bottom: 10 }}>
          frame {Math.min(shown + 1, total)} / {total}
        </span>
        {toast && <div className="fx2-toast">{toast}</div>}
      </div>
      <PreviewResizer height={previewH} onResize={setPreviewH} />

      <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <button type="button" className="fx2-btn icon" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause' : 'Play'} onClick={() => setPlaying((p) => !p)}>
          {playing ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M8 5v14M16 5v14" /></svg>
          ) : (
            <Play />
          )}
        </button>
        <button type="button" className="fx2-btn" aria-pressed={loop} onClick={() => setLoop((l) => !l)} title="Loop playback">Loop</button>
        <button type="button" className="fx2-btn" title="Playback speed" onClick={() => setSpeed((v) => SPEEDS[(SPEEDS.indexOf(v) + 1) % SPEEDS.length])}>{speed}×</button>
        <div
          ref={barRef}
          role="slider"
          aria-label="Frame"
          aria-valuemin={1}
          aria-valuemax={total}
          aria-valuenow={shown + 1}
          tabIndex={0}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setPlaying(false);
            seekFromPointer(e.clientX);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) seekFromPointer(e.clientX);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') seekTo(shown + 1);
            else if (e.key === 'ArrowLeft') seekTo(shown - 1);
            else return;
            e.preventDefault();
            setPlaying(false);
          }}
          style={{ flex: 1, minWidth: 80, height: 14, display: 'flex', alignItems: 'center', cursor: 'pointer' }}
        >
          <div style={{ width: '100%', height: 4, borderRadius: 2, background: 'var(--d-line)', position: 'relative' }}>
            <div style={{ position: 'absolute', left: 0, top: 0, width: `${pct}%`, height: 4, borderRadius: 2, background: 'var(--d-blue)' }} />
          </div>
        </div>
        {editing && (
          <button type="button" className="fx2-btn" aria-pressed={compare != null} onClick={() => setCompare((c) => (c == null ? 50 : null))} title="Before / after">
            Compare
          </button>
        )}
      </div>
      <BgBar
        value={bgv}
        onChange={setBgv}
        onImageSet={() => {
          setToast('Background image set');
          window.setTimeout(() => setToast(null), 2600);
        }}
      />

      {children}

      <div className="fx2-kv" style={{ gridTemplateColumns: editing ? 'repeat(2,minmax(0,1fr))' : 'repeat(4,minmax(0,1fr))' }}>
        <div><span>Frames</span><b>{seq.frames.length}</b></div>
        <div><span>Size</span><b>{size || '—'}</b></div>
        <div>
          <span>FPS</span>
          <label title="Preview frame rate" style={{ position: 'relative', cursor: 'pointer', display: 'block' }}>
            <b>{fps} ▾</b>
            <select value={fps} onChange={(e) => setFps(Number(e.target.value))} aria-label="FPS" style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}>
              {FPS_CHOICES.map((v) => (
                <option key={v} value={v}>{v} fps</option>
              ))}
            </select>
          </label>
        </div>
        <div><span>Folder</span><b title={seq.folderPath}>{folder}</b></div>
      </div>
      {!editing && (
        <button type="button" className="fx2-btn primary" style={{ height: 40, justifyContent: 'center' }} onClick={onToggleEdit} title="Open the Edit panel (Color, Optimize, Size, Export)">
          <Pencil />
          Edit
        </button>
      )}
    </aside>
  );
}
