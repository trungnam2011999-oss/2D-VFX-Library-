import { useEffect, useRef, useState } from 'react';
import { Pencil, Play } from 'lucide-react';
import { PreviewResizer, usePreviewHeight } from './PreviewResizer';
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
  const [bg, setBg] = useState<string>('transparent');
  const [size, setSize] = useState('');
  const [seek, setSeek] = useState<{ frame: number; nonce: number } | undefined>(undefined);
  const live = useRef({ playing, loop, speed, fps, isActive, editing });
  live.current = { playing, loop, speed, fps, isActive, editing };
  const posRef = useRef(0);

  useEffect(() => {
    onPlaybackChange?.({ playing, fps: fps * speed, loop, bg, seek });
  }, [playing, fps, speed, loop, bg, seek, onPlaybackChange]);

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

  const checker = bg === 'transparent';
  const custom = bg.startsWith('#') && !BGS.some((b) => b.color === bg);
  const bgStyle: React.CSSProperties = checker ? CHECKER : { backgroundColor: bg };
  const ctl: React.CSSProperties = { display: 'flex', padding: 6, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.12)', borderRadius: 8, color: 'var(--c-e2e8f0)' };
  const lbl: React.CSSProperties = { fontSize: 11, color: 'var(--c-94a3b8)' };
  const val: React.CSSProperties = { fontFamily: mono, fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };
  const sw = (active: boolean, background: React.CSSProperties, title: string, onClick: () => void) => (
    <button key={title} type="button" title={title} aria-label={`Background ${title}`} onClick={onClick} className="lib-swatch" style={{ flex: 'none', width: 22, height: 22, padding: 0, borderRadius: 6, ...background, border: active ? '2px solid #F97316' : '1px solid rgba(255,255,255,.3)', boxShadow: active ? '0 0 0 2px rgba(249,115,22,.25)' : 'none' }} />
  );
  const pct = total > 1 ? (shown / (total - 1)) * 100 : 0;
  const folder = (seq.folderPath || '/').split('/').filter(Boolean).join(' / ') || '/';

  return (
    <aside style={{ width: '100%', boxSizing: 'border-box', background: 'var(--c-11141b)', display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, overflowY: 'auto' }}>
      <div style={{ height: 60, flex: 'none', boxSizing: 'border-box', padding: '0 18px', display: 'flex', alignItems: 'center', gap: 10, borderBottom: border }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 600, fontSize: 16, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{seq.name}</span>
            <span style={{ flex: 'none', padding: '2px 6px', borderRadius: 5, background: 'rgba(var(--acc),.92)', color: '#FFFFFF', fontFamily: mono, fontSize: 11, fontWeight: 600 }}>
              {seq.frames.length > 1 ? 'PNG SEQ' : 'IMAGE'}
            </span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--c-94a3b8)', fontFamily: mono, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {folder} · {seq.frames.length} frames
          </div>
        </div>
        {!editing && onOpenSplit && (
          <button type="button" onClick={onOpenSplit} title="Show the images of this folder in the drawer below" className="lib-btn" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 10px', background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.12)', borderRadius: 8, color: 'var(--c-e2e8f0)', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
            Folder images
          </button>
        )}
      </div>

      <div style={{ position: 'relative', height: previewH, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', ...bgStyle }}>
        <img
          ref={imgRef}
          alt=""
          draggable={false}
          onLoad={(e) => setSize(`${e.currentTarget.naturalWidth}×${e.currentTarget.naturalHeight}`)}
          style={{ maxWidth: '90%', maxHeight: '90%', objectFit: 'contain', imageRendering: 'auto', visibility: editing ? 'hidden' : 'visible' }}
        />
        {editing && <div ref={stageHostRef} style={{ position: 'absolute', inset: 0 }} />}
        <span style={{ position: 'absolute', left: 12, top: 12, padding: '3px 8px', borderRadius: 5, background: 'rgba(0,0,0,.6)', color: '#CBD5E1', fontSize: 11, fontWeight: 600, pointerEvents: 'none' }}>
          Sequence autoplay · {fps} fps{ready < seq.frames.length ? ` · loading ${ready}/${seq.frames.length}` : ''}
        </span>
        <span style={{ position: 'absolute', right: 12, bottom: 10, padding: '3px 8px', borderRadius: 5, background: 'rgba(0,0,0,.6)', color: '#CBD5E1', fontFamily: mono, fontSize: 11, pointerEvents: 'none' }}>
          frame {Math.min(shown + 1, total)} / {total}
        </span>
      </div>
      <PreviewResizer height={previewH} onResize={setPreviewH} />

      <div style={{ flex: 'none', padding: '10px 18px', display: 'flex', flexDirection: 'column', gap: 8, borderBottom: border }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button type="button" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause' : 'Play'} onClick={() => setPlaying((p) => !p)} className="lib-btn" style={ctl}>
            {playing ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 5v14M16 5v14" /></svg>
            ) : (
              <Play style={{ width: 14, height: 14 }} />
            )}
          </button>
          <button type="button" onClick={() => setLoop((l) => !l)} title="Loop playback" className="lib-btn" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 10px', borderRadius: 8, fontSize: 12, fontWeight: 600, background: loop ? 'rgba(var(--acc),.15)' : 'var(--c-171b24)', border: loop ? '1px solid rgba(var(--acc),.5)' : '1px solid rgba(var(--ov),.1)', color: loop ? 'var(--c-fed7aa)' : 'var(--c-cbd5e1)' }}>
            Loop
          </button>
          <label title="Playback speed" className="lib-btn" style={{ position: 'relative', padding: '5px 10px', borderRadius: 8, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.1)', fontSize: 12, fontWeight: 600, color: 'var(--c-cbd5e1)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
            {speed}x ▾
            <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Speed" style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}>
              {SPEEDS.map((s) => (
                <option key={s} value={s}>{s}x</option>
              ))}
            </select>
          </label>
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
            style={{ flex: 1, height: 14, display: 'flex', alignItems: 'center', cursor: 'pointer' }}
          >
            <div style={{ width: '100%', height: 4, borderRadius: 2, background: 'var(--c-2a3040)', position: 'relative' }}>
              <div style={{ position: 'absolute', left: 0, top: 0, width: `${pct}%`, height: 4, borderRadius: 2, background: 'var(--c-fb923c)' }} />
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 8px', borderRadius: 10, background: 'rgba(17,20,27,.94)', border: '1px solid rgba(var(--ov),.12)' }}>
          <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', color: 'var(--c-94a3b8)', marginRight: 2 }}>BG</span>
          {BGS.map((b) => sw(bg === b.color, { background: b.color }, b.label, () => setBg(b.color)))}
          <span style={{ width: 1, height: 16, background: 'rgba(var(--ov),.14)', margin: '0 2px' }} />
          {sw(checker, { backgroundColor: 'var(--c-1b1f28)', backgroundImage: 'conic-gradient(var(--c-3a4150) 25%,var(--c-1b1f28) 0 50%,var(--c-3a4150) 0 75%,var(--c-1b1f28) 0)', backgroundSize: '8px 8px' }, 'Transparent', () => setBg('transparent'))}
          <label title="Pick custom background color" style={{ position: 'relative', flex: 'none', width: 22, height: 22, boxSizing: 'border-box', borderRadius: 6, overflow: 'hidden', cursor: 'pointer', background: 'conic-gradient(var(--c-ef4444),var(--c-eab308),var(--c-22c55e),var(--c-06b6d4),var(--c-6366f1),var(--c-ec4899),var(--c-ef4444))', border: custom ? '2px solid var(--c-f97316)' : '1px solid rgba(var(--ov),.3)' }}>
            <input type="color" aria-label="Pick custom background color" value={custom ? bg : '#7c3aed'} onChange={(e) => setBg(e.target.value)} style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }} />
          </label>
          <span style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-e2e8f0)', padding: '3px 7px', background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.14)', borderRadius: 6 }}>
            {checker ? 'Transparent' : bg.toUpperCase()}
          </span>
        </div>
      </div>

      {children}

      <div style={{ flex: 'none', padding: '10px 18px', display: 'grid', gridTemplateColumns: editing ? 'repeat(2,minmax(0,1fr))' : 'repeat(4,minmax(0,1fr))', gap: '10px 12px', borderBottom: border }}>
        <div style={{ minWidth: 0 }}><div style={lbl}>Frames</div><div style={val}>{seq.frames.length}</div></div>
        <div style={{ minWidth: 0 }}><div style={lbl}>Size</div><div style={val}>{size || '—'}</div></div>
        <div style={{ minWidth: 0 }}>
          <div style={lbl}>FPS</div>
          <label title="Preview frame rate" style={{ ...val, display: 'block', position: 'relative', cursor: 'pointer' }}>
            {fps}
            <select value={fps} onChange={(e) => setFps(Number(e.target.value))} aria-label="FPS" style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}>
              {FPS_CHOICES.map((s) => (
                <option key={s} value={s}>{s} fps</option>
              ))}
            </select>
          </label>
        </div>
        <div style={{ minWidth: 0 }}><div style={lbl}>Folder</div><div style={val} title={seq.folderPath}>{folder}</div></div>
      </div>
      {!editing && (
        <button
          type="button"
          onClick={onToggleEdit}
          title="Open the Edit panel (Color, Optimize, Size, Export)"
          className="lib-edit-cta"
          style={{ flex: 'none', margin: '12px 18px', padding: '12px 14px', display: 'flex', gap: 12, alignItems: 'center', textAlign: 'left', border: '1px solid rgba(var(--acc),.55)', borderRadius: 10, background: 'rgba(var(--acc),.08)', color: 'var(--c-e2e8f0)', fontSize: 12, lineHeight: 1.45, cursor: 'pointer', fontFamily: 'inherit' }}
        >
          <span style={{ flex: 'none', width: 34, height: 34, borderRadius: 8, background: 'var(--c-f97316)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Pencil style={{ width: 16, height: 16, color: '#FFFFFF' }} />
          </span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontSize: 13, fontWeight: 700, color: 'var(--c-fed7aa)' }}>Edit tools</span>
            <span style={{ display: 'block', color: 'var(--c-94a3b8)' }}>Color, Optimize, Size, Export · opens in its own panel, the preview stays here</span>
          </span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--c-fb923c)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}><path d="m9 6 6 6-6 6" /></svg>
        </button>
      )}
    </aside>
  );
}
