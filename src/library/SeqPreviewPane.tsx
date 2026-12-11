import { useEffect, useRef, useState } from 'react';
import { Pause, Pencil, Play, Repeat, RotateCcw } from 'lucide-react';
import type { VfxSequence } from '../vfxStudio/types/vfx';

const BGS = [
  { id: 'dark', label: 'Dark', color: '#0B0D11' },
  { id: 'slate', label: 'Slate', color: '#1E293B' },
  { id: 'light', label: 'Light', color: '#E2E8F0' },
  { id: 'green', label: 'Green', color: '#00B140' },
] as const;
const SPEEDS = [0.5, 1, 1.5, 2];
const mono = "'JetBrains Mono', monospace";
const border = '1px solid rgba(255,255,255,.08)';

interface Props {
  seq: VfxSequence;
  isActive: boolean;
  editing: boolean;
  onToggleEdit: () => void;
  onOpenSplit?: () => void;
  children?: React.ReactNode;
}

/** Preview-only pane of a PNG sequence: big autoplay, transport, BG, info. The Edit button opens the tools in a new pane. */
export function SeqPreviewPane({ seq, isActive, editing, onToggleEdit, onOpenSplit, children }: Props) {
  const imgRef = useRef<HTMLImageElement>(null);
  const urlsRef = useRef<string[]>([]);
  const [ready, setReady] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [fps, setFps] = useState(24);
  const [frame, setFrame] = useState(0);
  const [bg, setBg] = useState<string>('transparent');
  const [size, setSize] = useState('');
  const live = useRef({ playing, loop, speed, fps, isActive });
  live.current = { playing, loop, speed, fps, isActive };
  const posRef = useRef(0);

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
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const { playing: p, loop: l, speed: sp, fps: fp, isActive: act } = live.current;
      const urls = urlsRef.current;
      const dt = now - last;
      last = now;
      if (!p || !act || urls.length < 2) return;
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

  const restart = () => {
    posRef.current = 0;
    setFrame(0);
    setPlaying(true);
    if (imgRef.current && urlsRef.current[0]) imgRef.current.src = urlsRef.current[0];
  };

  const checker = bg === 'transparent';
  const custom = bg.startsWith('#') && !BGS.some((b) => b.color === bg);
  const bgStyle: React.CSSProperties = checker
    ? { backgroundColor: '#1B1F28', backgroundImage: 'conic-gradient(#2B303B 25%,#1B1F28 0 50%,#2B303B 0 75%,#1B1F28 0)', backgroundSize: '20px 20px' }
    : { backgroundColor: bg };
  const ctl: React.CSSProperties = { display: 'flex', padding: 6, background: '#171B24', border: '1px solid rgba(255,255,255,.12)', borderRadius: 8, color: '#E2E8F0' };
  const lbl: React.CSSProperties = { fontSize: 11, color: '#94A3B8' };
  const val: React.CSSProperties = { fontFamily: mono, fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };
  const sw = (active: boolean, background: string, title: string, onClick: () => void) => (
    <button key={title} type="button" title={title} aria-label={title} onClick={onClick} className="lib-swatch" style={{ flex: 'none', width: 22, height: 22, padding: 0, borderRadius: 6, background, border: active ? '2px solid #F97316' : '1px solid rgba(255,255,255,.3)', boxShadow: active ? '0 0 0 2px rgba(249,115,22,.25)' : 'none' }} />
  );

  return (
    <aside style={{ width: '100%', boxSizing: 'border-box', background: '#11141B', display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, overflowY: 'auto' }}>
      <div style={{ minHeight: 60, flex: 'none', boxSizing: 'border-box', padding: '0 18px', display: 'flex', alignItems: 'center', gap: 10, borderBottom: border }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 600, fontSize: 16, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{seq.name}</span>
            <span style={{ flex: 'none', padding: '2px 6px', borderRadius: 5, background: 'rgba(249,115,22,.92)', color: '#0B0D11', fontFamily: mono, fontSize: 11, fontWeight: 600 }}>
              {seq.frames.length > 1 ? 'PNG SEQ' : 'IMAGE'}
            </span>
          </div>
          <div style={{ fontSize: 12, color: '#94A3B8', fontFamily: mono, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {seq.folderPath || '/'} · {seq.frames.length} frames
          </div>
        </div>
        <button
          type="button"
          onClick={onToggleEdit}
          className={editing ? 'lib-btn' : 'lib-btn lib-btn-primary'}
          style={editing
            ? { display: 'flex', alignItems: 'center', gap: 6, padding: '7px 12px', background: 'rgba(249,115,22,.18)', border: '1px solid #F97316', borderRadius: 8, color: '#FED7AA', fontSize: 12, fontWeight: 700 }
            : { display: 'flex', alignItems: 'center', gap: 6, padding: '7px 14px', background: '#F97316', border: 0, borderRadius: 8, color: '#0B0D11', fontSize: 12, fontWeight: 700 }}
        >
          <Pencil className="w-3.5 h-3.5" />
          {editing ? 'Editing' : 'Edit'}
        </button>
        {!editing && onOpenSplit && (
          <button type="button" onClick={onOpenSplit} className="lib-btn" style={{ padding: '7px 10px', background: '#171B24', border: '1px solid rgba(255,255,255,.12)', borderRadius: 8, color: '#E2E8F0', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
            Open in Split
          </button>
        )}
      </div>

      <div style={{ position: 'relative', flex: '1 0 220px', minHeight: 220, display: 'flex', alignItems: 'center', justifyContent: 'center', ...bgStyle }}>
        <img
          ref={imgRef}
          alt=""
          draggable={false}
          onLoad={(e) => setSize(`${e.currentTarget.naturalWidth}×${e.currentTarget.naturalHeight}`)}
          style={{ maxWidth: '90%', maxHeight: '90%', objectFit: 'contain', imageRendering: 'auto' }}
        />
        <span style={{ position: 'absolute', left: 12, top: 12, padding: '3px 8px', borderRadius: 5, background: 'rgba(0,0,0,.6)', color: '#CBD5E1', fontSize: 11, fontWeight: 600 }}>
          Sequence autoplay · {fps} fps{ready < seq.frames.length ? ` · loading ${ready}/${seq.frames.length}` : ''}
        </span>
        <span style={{ position: 'absolute', right: 12, bottom: 10, padding: '3px 8px', borderRadius: 5, background: 'rgba(0,0,0,.6)', color: '#CBD5E1', fontFamily: mono, fontSize: 11 }}>
          frame {Math.min(frame + 1, seq.frames.length)} / {seq.frames.length}
        </span>
      </div>

      <div style={{ flex: 'none', padding: '10px 18px', display: 'flex', flexDirection: 'column', gap: 8, borderBottom: border }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button type="button" aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying((p) => !p)} className="lib-btn" style={ctl}>
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>
          <button type="button" aria-label="Restart" onClick={restart} className="lib-btn" style={ctl}>
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button type="button" onClick={() => setLoop((l) => !l)} className="lib-btn" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 10px', borderRadius: 8, fontSize: 12, fontWeight: 600, background: loop ? 'rgba(249,115,22,.15)' : '#171B24', border: loop ? '1px solid rgba(249,115,22,.5)' : '1px solid rgba(255,255,255,.1)', color: loop ? '#FED7AA' : '#CBD5E1' }}>
            <Repeat className="w-3.5 h-3.5" />
            Loop
          </button>
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Speed" style={{ padding: '5px 8px', borderRadius: 8, background: '#171B24', border: '1px solid rgba(255,255,255,.1)', fontSize: 12, fontWeight: 600, color: '#CBD5E1' }}>
            {SPEEDS.map((s) => (
              <option key={s} value={s}>{s}x</option>
            ))}
          </select>
          <select value={fps} onChange={(e) => setFps(Number(e.target.value))} aria-label="FPS" style={{ padding: '5px 8px', borderRadius: 8, background: '#171B24', border: '1px solid rgba(255,255,255,.1)', fontSize: 12, fontWeight: 600, color: '#CBD5E1' }}>
            {[12, 15, 24, 30, 60].map((s) => (
              <option key={s} value={s}>{s} fps</option>
            ))}
          </select>
        </div>
        <input
          type="range"
          min={0}
          max={Math.max(0, seq.frames.length - 1)}
          value={Math.min(frame, Math.max(0, seq.frames.length - 1))}
          aria-label="Frame"
          onChange={(e) => {
            const n = Number(e.target.value);
            setPlaying(false);
            posRef.current = n;
            setFrame(n);
            if (imgRef.current && urlsRef.current[n]) imgRef.current.src = urlsRef.current[n];
          }}
          style={{ width: '100%', accentColor: '#F97316' }}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 8px', borderRadius: 10, background: 'rgba(17,20,27,.94)', border: '1px solid rgba(255,255,255,.12)' }}>
          <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', color: '#94A3B8', marginRight: 2 }}>BG</span>
          {BGS.map((b) => sw(bg === b.color, b.color, b.label, () => setBg(b.color)))}
          <span style={{ width: 1, height: 16, background: 'rgba(255,255,255,.14)', margin: '0 2px' }} />
          {sw(checker, 'repeating-conic-gradient(#3a4050 0 25%, #1e2430 0 50%) 50% / 8px 8px', 'Transparent', () => setBg('transparent'))}
          <label title="Custom colour" style={{ flex: 'none', width: 22, height: 22, borderRadius: 6, overflow: 'hidden', cursor: 'pointer', background: 'conic-gradient(#ef4444,#eab308,#22c55e,#38bdf8,#8b5cf6,#ef4444)', border: custom ? '2px solid #F97316' : '1px solid rgba(255,255,255,.3)' }}>
            <input type="color" value={custom ? bg : '#7c3aed'} onChange={(e) => setBg(e.target.value)} style={{ opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }} />
          </label>
          <span style={{ marginLeft: 'auto', padding: '2px 8px', background: '#0B0D11', border: '1px solid rgba(255,255,255,.14)', borderRadius: 6, fontFamily: mono, fontSize: 11, color: '#CBD5E1' }}>
            {checker ? 'Transparent' : bg.toUpperCase()}
          </span>
        </div>
      </div>

      {children}

      <div style={{ flex: 'none', padding: '10px 18px', display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: '10px 12px' }}>
        <div><div style={lbl}>Frames</div><div style={val}>{seq.frames.length}</div></div>
        <div><div style={lbl}>Size</div><div style={val}>{size || '—'}</div></div>
        <div style={{ gridColumn: 'span 2' }}><div style={lbl}>Folder</div><div style={val}>{seq.folderPath || '/'}</div></div>
      </div>
      {!editing && (
        <div style={{ margin: '4px 18px 18px', padding: '12px 14px', display: 'flex', gap: 12, alignItems: 'center', border: '1px dashed rgba(249,115,22,.45)', borderRadius: 10, background: 'rgba(249,115,22,.06)', color: '#E2E8F0', fontSize: 12, lineHeight: 1.5 }}>
          <Pencil className="w-5 h-5" style={{ flex: 'none', color: '#F97316' }} />
          <span>Edit tools (Color, Optimize, Size, Export) open in their own panel to the right. The preview stays here on the left.</span>
        </div>
      )}
    </aside>
  );
}
