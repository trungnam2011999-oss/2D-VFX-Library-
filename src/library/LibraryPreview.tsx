import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Play, Repeat, RotateCcw } from 'lucide-react';
import { createSpineInstance, type LoadedSpineInstance } from '../engine/spineRuntime';
import { hexToRgbaTuple, measureAnimationBounds } from '../engine/batchRenderer';
import type { SpineAnimationInfo } from '../types/spine';
import { loadBundleForAsset } from './bundleLoader';
import { PreviewResizer, usePreviewHeight } from './PreviewResizer';
import type { LibraryItem } from './types';

const BACKGROUNDS = [
  { id: 'dark', label: 'Dark', color: '#0B0D11' },
  { id: 'slate', label: 'Slate', color: 'var(--c-1e293b)' },
  { id: 'light', label: 'Light', color: 'var(--c-e2e8f0)' },
  { id: 'green', label: 'Green', color: 'var(--c-00b140)' },
] as const;

const SPEEDS = [0.25, 0.5, 1, 1.5, 2];

interface Props {
  item: LibraryItem | null;
  isActive: boolean;
  /** Extra content under the info grid (tags + Import button), supplied by the library. */
  children?: React.ReactNode;
  onOpenJsonPreview?: () => void;
  /** Stage-only mode (Split screen): fills its parent, controlled from outside. */
  stage?: SpineStageControl;
}

export interface SpineStageControl {
  animName: string;
  skinName: string;
  playing: boolean;
  loop: boolean;
  speed: number;
  /** 'transparent' or a #hex colour. */
  bg: string;
  onMeta: (animations: SpineAnimationInfo[], skins: string[]) => void;
  /** 0..1 position in the current animation, about 10 times a second. */
  onProgress?: (p: number) => void;
}

/**
 * Plays the ORIGINAL spine files of the selected thumbnail at full resolution
 * (never the thumbnail WebM), with animation / skin pickers, zoom and pan.
 */
export function LibraryPreview({ item, isActive, children, onOpenJsonPreview, stage }: Props) {
  const [previewH, setPreviewH] = usePreviewHeight();
  const [version, setVersion] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const instRef = useRef<LoadedSpineInstance | null>(null);

  const [loadKey, setLoadKey] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [error, setError] = useState('');
  const [animations, setAnimations] = useState<SpineAnimationInfo[]>([]);
  const [skins, setSkins] = useState<string[]>([]);
  const [animName, setAnimName] = useState('');
  const [skinName, setSkinName] = useState('default');
  const [playing, setPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [bgId, setBgId] = useState<(typeof BACKGROUNDS)[number]['id'] | 'transparent' | 'custom'>('dark');
  const [customBg, setCustomBg] = useState('#3b82f6');
  const [customAlpha, setCustomAlpha] = useState(1);

  // Values read by the animation frame loop without re-creating it.
  const live = useRef({ playing, speed, bgId, isActive, customBg, customAlpha });
  live.current = { playing, speed, bgId, isActive, customBg, customAlpha };
  const view = useRef({
    bounds: { minX: -150, minY: -20, maxX: 150, maxY: 280 },
    panX: 0,
    panY: 0,
    zoomMul: 1,
    unitsPerPx: 1,
  });

  const assetKey = item ? `${item.asset.assetId}::${item.asset.skeletonFile}` : '';

  // Stage mode: the Split screen owns the controls.
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const sAnim = stage?.animName;
  const sSkin = stage?.skinName;
  const sPlaying = stage?.playing;
  const sLoop = stage?.loop;
  const sSpeed = stage?.speed;
  const sBg = stage?.bg;
  useEffect(() => {
    if (sAnim) setAnimName(sAnim);
  }, [sAnim]);
  useEffect(() => {
    if (sSkin) setSkinName(sSkin);
  }, [sSkin]);
  useEffect(() => {
    if (sPlaying !== undefined) setPlaying(sPlaying);
  }, [sPlaying]);
  useEffect(() => {
    if (sLoop !== undefined) setLoop(sLoop);
  }, [sLoop]);
  useEffect(() => {
    if (sSpeed !== undefined) setSpeed(sSpeed);
  }, [sSpeed]);
  useEffect(() => {
    if (!sBg) return;
    if (sBg === 'transparent') setBgId('transparent');
    else {
      setCustomBg(sBg.slice(0, 7));
      setCustomAlpha(sBg.length === 9 ? parseInt(sBg.slice(7), 16) / 255 : 1);
      setBgId('custom');
    }
  }, [sBg]);
  useEffect(() => {
    if (status === 'ready') stageRef.current?.onMeta(animations, skins);
  }, [status, animations, skins]);

  // 1. Load the original files and create the renderer whenever the asset changes.
  useEffect(() => {
    if (!item) {
      setStatus('idle');
      return;
    }
    let cancelled = false;
    setStatus('loading');
    setError('');
    setLoadKey(assetKey); // remounts the <canvas>, a canvas cannot be given a second GL context

    (async () => {
      try {
        const bundle = await loadBundleForAsset(item.asset);
        if (cancelled) return;
        if (!bundle) throw new Error('Original spine file not found in the folder.');
        // Wait one frame so the freshly keyed canvas is mounted.
        await new Promise((r) => requestAnimationFrame(r));
        const canvas = canvasRef.current;
        if (cancelled || !canvas) return;
        const inst = await createSpineInstance(canvas, bundle, {
          versionPref: 'auto',
          pmaMode: 'auto',
          isCancelled: () => cancelled,
        });
        if (cancelled) {
          inst.dispose();
          return;
        }
        instRef.current = inst;
        setAnimations(inst.animations);
        setSkins(inst.skins);
        setVersion(bundle.detectedVersion || '');
        setStatus('ready');
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) return;
        setError(err instanceof Error ? err.message : String(err));
        setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
      const inst = instRef.current;
      instRef.current = null;
      if (inst) {
        try {
          inst.dispose();
          inst.gl.getExtension('WEBGL_lose_context')?.loseContext();
        } catch {
          // ignore
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assetKey]);

  // 2. Selecting another thumbnail of the same asset only switches animation / skin.
  useEffect(() => {
    if (!item) return;
    setAnimName(stageRef.current?.animName || item.entry.animation);
    setSkinName(stageRef.current?.skinName || item.entry.skin);
    setPlaying(true);
  }, [item]);

  const loopRef = useRef(loop);
  loopRef.current = loop;

  /** Applies skin + animation, re-measures the framing and restarts playback. */
  const applySelection = useCallback(() => {
    const inst = instRef.current;
    if (!inst || !animName) return;
    if (inst.skins.includes(skinName)) inst.setSkin(skinName);
    const info = inst.animations.find((a) => a.name === animName);
    if (!info) return;
    const b = measureAnimationBounds(inst, info.name, info.duration, 24);
    view.current.bounds = b;
    view.current.panX = 0;
    view.current.panY = 0;
    view.current.zoomMul = 1;
    inst.setAnimation(info.name, loopRef.current, 0);
  }, [animName, skinName]);

  useEffect(() => {
    if (status === 'ready') applySelection();
  }, [status, applySelection]);

  // Toggling Loop restarts the animation but keeps the current zoom / pan.
  useEffect(() => {
    const inst = instRef.current;
    if (status !== 'ready' || !inst || !animName) return;
    inst.setAnimation(animName, loop, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loop]);

  // 3. Frame loop.
  useEffect(() => {
    if (status !== 'ready') return;
    let raf = 0;
    let last = performance.now();
    let lastProgress = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const inst = instRef.current;
      const canvas = canvasRef.current;
      const wrap = wrapRef.current;
      if (!inst || !canvas || !wrap) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!live.current.isActive) return;

      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.floor(wrap.clientWidth * dpr));
      const h = Math.max(1, Math.floor(wrap.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      if (live.current.playing) inst.update(dt * live.current.speed);
      const st = stageRef.current;
      if (st?.onProgress && now - lastProgress > 100) {
        lastProgress = now;
        const tr = inst.getCurrentTrack();
        const end = tr?.animationEnd || tr?.animation?.duration || 0;
        st.onProgress(end > 0 ? ((tr.trackTime % end) + end) % end / end : 0);
      }

      const v = view.current;
      const bw = Math.max(10, v.bounds.maxX - v.bounds.minX);
      const bh = Math.max(10, v.bounds.maxY - v.bounds.minY);
      const base = Math.max(bw / w, bh / h) * 1.2;
      v.unitsPerPx = base / v.zoomMul;
      const cam = inst.renderer.camera;
      cam.position.x = v.bounds.minX + bw / 2 + v.panX;
      cam.position.y = v.bounds.minY + bh / 2 + v.panY;
      cam.zoom = v.unitsPerPx;
      cam.viewportWidth = w;
      cam.viewportHeight = h;
      cam.update();

      const cur = live.current;
      if (cur.bgId === 'transparent') {
        inst.draw(hexToRgbaTuple('#000000', 0));
      } else if (cur.bgId === 'custom') {
        {
          const [cr, cg, cb] = hexToRgbaTuple(cur.customBg, 1);
          inst.draw([cr * cur.customAlpha, cg * cur.customAlpha, cb * cur.customAlpha, cur.customAlpha]);
        }
      } else {
        const bg = BACKGROUNDS.find((b) => b.id === cur.bgId) ?? BACKGROUNDS[0];
        inst.draw(hexToRgbaTuple(bg.color, 1));
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [status]);

  // Pan / zoom
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const onWheel = (e: React.WheelEvent) => {
    const v = view.current;
    v.zoomMul = Math.min(30, Math.max(0.1, v.zoomMul * Math.exp(-e.deltaY * 0.0015)));
  };
  const onPointerDown = (e: React.PointerEvent) => {
    dragRef.current = { x: e.clientX, y: e.clientY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dpr = window.devicePixelRatio || 1;
    const v = view.current;
    v.panX -= (e.clientX - d.x) * dpr * v.unitsPerPx;
    v.panY += (e.clientY - d.y) * dpr * v.unitsPerPx;
    dragRef.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = () => {
    dragRef.current = null;
  };
  const resetView = () => {
    view.current.panX = 0;
    view.current.panY = 0;
    view.current.zoomMul = 1;
  };

  const selectClass =
    'bg-[var(--c-171b24)] border border-[rgba(var(--ov),0.1)] rounded-md px-2 py-1 text-xs text-[var(--c-e2e8f0)] focus:outline-none focus:border-[var(--c-f97316)]/60 max-w-[10rem]';

  const fmtKb = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
  const isCheckerBg = bgId === 'transparent' || bgId === 'custom';
  const mono = "'JetBrains Mono', monospace";
  const swatchBtn = (active: boolean, bg: string, title: string, onClick: () => void, extra?: React.CSSProperties) => (
    <button
      key={title}
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      style={{
        flex: 'none',
        width: 22,
        height: 22,
        padding: 0,
        borderRadius: 6,
        background: bg,
        border: active ? '2px solid var(--c-f97316)' : '1px solid rgba(var(--ov),.3)',
        boxShadow: active ? '0 0 0 2px rgba(var(--acc),.25)' : 'none',
        ...extra,
      }}
    />
  );
  const ctl: React.CSSProperties = {
    display: 'flex',
    padding: 7,
    background: 'var(--c-171b24)',
    border: '1px solid rgba(var(--ov),.12)',
    borderRadius: 8,
    color: 'var(--c-e2e8f0)',
  };
  const label: React.CSSProperties = { fontSize: 11, color: 'var(--c-94a3b8)' };
  const monoVal: React.CSSProperties = { fontFamily: mono, fontSize: 12 };
  const border = '1px solid rgba(var(--ov),.08)';

  if (stage) {
    return (
      <div ref={wrapRef} style={{ position: 'absolute', inset: 0 }}>
        {item && (
          <canvas
            key={loadKey}
            ref={canvasRef}
            onWheel={onWheel}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onDoubleClick={resetView}
            title="Scroll to zoom · drag to pan · double-click to reset"
            className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing touch-none"
          />
        )}
        {item && status === 'loading' && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-[var(--c-94a3b8)] pointer-events-none">Loading spine file…</div>
        )}
        {item && status === 'error' && <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-[var(--c-fca5a5)]">{error}</div>}
      </div>
    );
  }

  return (
    <aside style={{ width: '100%', flex: 'none', boxSizing: 'border-box', background: 'var(--c-11141b)', borderLeft: border, display: 'flex', flexDirection: 'column', minHeight: 0, overflowY: 'auto' }}>
      <div style={{ padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 10, borderBottom: border, flex: 'none' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 600, fontSize: 16 }} className="truncate">
            {item ? item.label : 'Preview'}
          </div>
          {item && (
            <div style={{ fontSize: 12, color: 'var(--c-94a3b8)', fontFamily: mono }} className="truncate">
              {[...item.asset.relPath, item.asset.skeletonFile].join(' / ')}
            </div>
          )}
        </div>
        {item && onOpenJsonPreview && (
          <button
            type="button"
            onClick={onOpenJsonPreview}
            style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 10px', background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.12)', borderRadius: 8, color: 'var(--c-e2e8f0)', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Open JSON Preview
          </button>
        )}
      </div>

      <div
        ref={wrapRef}
        style={{
          position: 'relative',
          height: previewH,
          flex: 'none',
          backgroundColor: 'var(--stage)',
          ...(isCheckerBg
            ? { backgroundImage: 'conic-gradient(#2a2f3a 25%, #3a4050 0 50%, #2a2f3a 0 75%, #3a4050 0)', backgroundSize: '16px 16px' }
            : { backgroundImage: 'linear-gradient(rgba(255,255,255,.04) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.04) 1px,transparent 1px)', backgroundSize: '24px 24px' }),
        }}
      >
        {item && (
          <canvas
            key={loadKey}
            ref={canvasRef}
            onWheel={onWheel}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onDoubleClick={resetView}
            title="Scroll to zoom · drag to pan · double-click to reset"
            className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing touch-none"
          />
        )}
        {!item && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-[var(--c-64748b)] px-6 text-center">
            Select a thumbnail to view the original animation at full resolution.
          </div>
        )}
        {item && status === 'loading' && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-[var(--c-94a3b8)] pointer-events-none">Loading spine file…</div>
        )}
        {item && status === 'error' && (
          <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-[var(--c-fca5a5)]">{error}</div>
        )}
        {item && (
          <>
            <span style={{ position: 'absolute', left: 12, top: 12, padding: '3px 8px', borderRadius: 5, background: 'rgba(0,0,0,.6)', color: '#CBD5E1', fontSize: 11, fontWeight: 600 }}>
              Playing original · full res
            </span>
            <span style={{ position: 'absolute', right: 12, bottom: 12, padding: '3px 8px', borderRadius: 5, background: 'rgba(0,0,0,.6)', color: '#CBD5E1', fontFamily: mono, fontSize: 11 }}>
              {Math.round(view.current.zoomMul * 100)}%
            </span>
          </>
        )}
      </div>
      <PreviewResizer height={previewH} onResize={setPreviewH} />

      {item && (
        <>
          <div style={{ padding: '12px 18px', borderBottom: border, display: 'flex', flexDirection: 'column', gap: 10, flex: 'none' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button type="button" aria-label={playing ? 'Pause' : 'Play'} disabled={status !== 'ready'} onClick={() => setPlaying((p) => !p)} style={ctl}>
                {playing ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M8 5v14M16 5v14" /></svg>
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
              </button>
              <button type="button" aria-label="Restart" disabled={status !== 'ready'} onClick={applySelection} style={ctl}>
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setLoop((l) => !l)}
                style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', borderRadius: 8, fontSize: 12, fontWeight: 600, background: loop ? 'rgba(var(--acc),.15)' : 'var(--c-171b24)', border: loop ? '1px solid rgba(var(--acc),.5)' : '1px solid rgba(var(--ov),.1)', color: loop ? 'var(--c-fed7aa)' : 'var(--c-cbd5e1)' }}
              >
                <Repeat className="w-3.5 h-3.5" />
                Loop
              </button>
              <label title="Playback speed" className="lib-btn" style={{ position: 'relative', padding: '6px 10px', borderRadius: 8, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.1)', fontSize: 12, fontWeight: 600, color: 'var(--c-cbd5e1)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                {speed}x ▾
                <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Speed" style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}>
                  {SPEEDS.map((sp) => (
                    <option key={sp} value={sp}>{sp}x</option>
                  ))}
                </select>
              </label>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 8px', borderRadius: 10, background: 'rgba(17,20,27,.94)', border: '1px solid rgba(var(--ov),.12)' }}>
              <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', color: 'var(--c-94a3b8)', marginRight: 2 }}>BG</span>
              {BACKGROUNDS.map((b) => swatchBtn(bgId === b.id, b.color, b.label, () => setBgId(b.id)))}
              <span style={{ width: 1, height: 16, background: 'rgba(var(--ov),.14)', margin: '0 2px' }} />
              {swatchBtn(bgId === 'transparent', '#1B1F28', 'Transparent', () => setBgId('transparent'), { backgroundImage: 'conic-gradient(#3A4150 25%,#1B1F28 0 50%,#3A4150 0 75%,#1B1F28 0)', backgroundSize: '8px 8px' })}
              <label
                title="Custom colour"
                style={{ flex: 'none', width: 22, height: 22, borderRadius: 6, overflow: 'hidden', cursor: 'pointer', background: 'conic-gradient(var(--c-ef4444),var(--c-eab308),var(--c-22c55e),var(--c-38bdf8),var(--c-8b5cf6),var(--c-ef4444))', border: bgId === 'custom' ? '2px solid var(--c-f97316)' : '1px solid rgba(var(--ov),.3)' }}
              >
                <input
                  type="color"
                  value={customBg}
                  onChange={(e) => {
                    setCustomBg(e.target.value);
                    setBgId('custom');
                  }}
                  style={{ opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }}
                />
              </label>
              <span style={{ padding: '3px 7px', background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.14)', borderRadius: 6, fontFamily: mono, fontSize: 11, color: 'var(--c-e2e8f0)' }}>
                {bgId === 'transparent' ? 'Transparent' : bgId === 'custom' ? customBg.toUpperCase() : (BACKGROUNDS.find((b) => b.id === bgId)?.color ?? '').toUpperCase()}
              </span>
              {bgId === 'custom' && (
                <input type="range" min={0} max={1} step={0.05} value={customAlpha} onChange={(e) => setCustomAlpha(Number(e.target.value))} title={`Opacity ${Math.round(customAlpha * 100)}%`} className="w-14 accent-orange-500" />
              )}
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <div style={{ flex: 1, padding: '7px 10px', borderRadius: 8, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.1)' }}>
                <div style={label}>Animation</div>
                <label style={{ position: 'relative', display: 'block', color: 'var(--c-f1f5f9)', fontSize: 13, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {animName || '—'} ▾
                  <select value={animName} aria-label="Animation" onChange={(e) => setAnimName(e.target.value)} disabled={status !== 'ready'} style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}>
                    {animations.map((a) => (
                      <option key={a.name} value={a.name} style={{ background: 'var(--c-171b24)' }}>{a.name}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div style={{ flex: 1, padding: '7px 10px', borderRadius: 8, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.1)' }}>
                <div style={label}>Skin</div>
                <label style={{ position: 'relative', display: 'block', color: 'var(--c-f1f5f9)', fontSize: 13, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {skinName} ▾
                  <select value={skinName} aria-label="Skin" onChange={(e) => setSkinName(e.target.value)} disabled={skins.length === 0} style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}>
                    {(skins.length ? skins : ['default']).map((sk) => (
                      <option key={sk} value={sk} style={{ background: 'var(--c-171b24)' }}>{sk}</option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          </div>

          <div style={{ padding: '12px 18px', display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: '12px 14px', borderBottom: border, flex: 'none' }}>
            <div><div style={label}>Spine</div><div style={monoVal}>{version || '—'}</div></div>
            <div><div style={label}>Thumbnail</div><div style={monoVal}>{item.entry.width}×{item.entry.height} px</div></div>
            <div><div style={label}>Duration</div><div style={monoVal}>{item.entry.durationSec.toFixed(2)} s · {item.entry.fps} fps</div></div>
            <div><div style={label}>File size</div><div style={monoVal}>{fmtKb(item.entry.bytes)}</div></div>
          </div>
        </>
      )}

      {children}
    </aside>
  );
}
