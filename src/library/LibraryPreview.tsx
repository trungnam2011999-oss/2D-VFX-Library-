import { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Repeat, RotateCcw } from 'lucide-react';
import { BgBar, BG_DEFAULT, bgClearHex, bgStyle, type BgValue } from '../components/BgBar';
import { createSpineInstance, type LoadedSpineInstance } from '../engine/spineRuntime';
import { hexToRgbaTuple, measureAnimationBounds } from '../engine/batchRenderer';
import type { SpineAnimationInfo, SpineBundleFiles } from '../types/spine';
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
  /** Changes the loaded files before the renderer is made (VFX edit: baked textures). */
  transformBundle?: (bundle: SpineBundleFiles) => Promise<SpineBundleFiles>;
  /** Reloads the renderer (with transformBundle) when it changes. */
  reloadKey?: string;
  /** Restarts the current animation from 0 when it changes (keeps two stages in step). */
  restartKey?: number;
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
  const [bg, setBg] = useState<BgValue>(BG_DEFAULT);
  /** Opacity of a colour background (Split screen stage only). */
  const [bgAlpha, setBgAlpha] = useState(1);

  // Values read by the animation frame loop without re-creating it.
  const live = useRef({ playing, speed, bg, bgAlpha, isActive });
  live.current = { playing, speed, bg, bgAlpha, isActive };
  const view = useRef({
    bounds: { minX: -150, minY: -20, maxX: 150, maxY: 280 },
    panX: 0,
    panY: 0,
    zoomMul: 1,
    unitsPerPx: 1,
  });

  const assetKey = item ? `${item.asset.assetId}::${item.asset.skeletonFile}::${stage?.reloadKey ?? ''}` : '';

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
    if (sBg === 'transparent') setBg({ kind: 'transparent' });
    else {
      setBg({ kind: 'color', color: sBg.slice(0, 7) });
      setBgAlpha(sBg.length === 9 ? parseInt(sBg.slice(7), 16) / 255 : 1);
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
        const loaded = await loadBundleForAsset(item.asset);
        if (cancelled) return;
        if (!loaded) throw new Error('Original spine file not found in the folder.');
        const tf = stageRef.current?.transformBundle;
        const bundle = tf ? await tf(loaded) : loaded;
        if (cancelled) return;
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
  const restartKey = stage?.restartKey;
  useEffect(() => {
    const inst = instRef.current;
    if (restartKey === undefined || status !== 'ready' || !inst || !animName) return;
    inst.setAnimation(animName, loopRef.current, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restartKey]);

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
      const hex = bgClearHex(cur.bg);
      if (!hex) {
        inst.draw(hexToRgbaTuple('#000000', 0));
      } else {
        const [cr, cg, cb] = hexToRgbaTuple(hex, 1);
        const al = cur.bgAlpha;
        inst.draw([cr * al, cg * al, cb * al, al]);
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

  const speeds = [0.5, 1, 1.5, 2];
  return (
    <aside className="fx2-prev fx2" style={{ width: '100%', flex: 'none', boxSizing: 'border-box' }}>
      <div style={{ flex: 'none', minWidth: 0 }}>
        <h3>{item ? item.label : 'Preview'}</h3>
        {item && <div className="fx2-ppath" title={[...item.asset.relPath, item.asset.skeletonFile].join(' / ')}>{[...item.asset.relPath, item.asset.skeletonFile].join(' / ')}</div>}
      </div>

      <div
        ref={wrapRef}
        style={{ position: 'relative', flex: '1 1 auto', minHeight: Math.min(previewH, 240), borderRadius: 8, overflow: 'hidden', ...(item ? bgStyle(bg) : { background: 'radial-gradient(70% 70% at 50% 45%, var(--d-stage2), var(--d-stage))' }) }}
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
          <div className="absolute inset-0 flex items-center justify-center px-6 text-center" style={{ fontSize: 13, color: 'rgba(255,255,255,.45)' }}>
            Select a thumbnail to view the original animation at full resolution.
          </div>
        )}
        {item && status === 'loading' && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none" style={{ fontSize: 13, color: 'rgba(255,255,255,.6)' }}>Loading spine file…</div>
        )}
        {item && status === 'error' && (
          <div className="absolute inset-0 flex items-center justify-center px-6 text-center" style={{ fontSize: 13, color: 'var(--d-red)' }}>{error}</div>
        )}
        {item && (
          <>
            <span className="fx2-chip" style={{ left: 12, top: 12 }}>Playing original · full res</span>
            <span className="fx2-chip mono" style={{ right: 12, bottom: 12 }}>{Math.round(view.current.zoomMul * 100)}%</span>
          </>
        )}
      </div>

      {item && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 'none' }}>
            <button type="button" className="fx2-btn icon" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause' : 'Play'} disabled={status !== 'ready'} onClick={() => setPlaying((p) => !p)}>
              {playing ? (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M8.5 5.5v13M15.5 5.5v13" /></svg>
              ) : (
                <Play />
              )}
            </button>
            <button type="button" className="fx2-btn icon" aria-label="Restart" title="Restart" disabled={status !== 'ready'} onClick={applySelection}>
              <RotateCcw />
            </button>
            <button type="button" className="fx2-btn" aria-pressed={loop} onClick={() => setLoop((l) => !l)}>
              <Repeat />
              Loop
            </button>
            <button type="button" className="fx2-btn" title="Playback speed (click to change)" onClick={() => setSpeed(speeds[(speeds.indexOf(speed) + 1) % speeds.length] ?? 1)}>
              {speed}×
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>
            </button>
          </div>

          <BgBar value={bg} onChange={(v) => { setBg(v); setBgAlpha(1); }} iconOnly />

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, flex: 'none' }}>
            <label className="fx2-select">
              <span>Animation</span>
              <select value={animName} aria-label="Animation" onChange={(e) => setAnimName(e.target.value)} disabled={status !== 'ready'}>
                {animations.map((a) => (
                  <option key={a.name} value={a.name}>{a.name}</option>
                ))}
              </select>
            </label>
            <label className="fx2-select">
              <span>Skin</span>
              <select value={skinName} aria-label="Skin" onChange={(e) => setSkinName(e.target.value)} disabled={skins.length === 0}>
                {(skins.length ? skins : ['default']).map((sk) => (
                  <option key={sk} value={sk}>{sk}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="fx2-sep" />
          <div className="fx2-kv" style={{ flex: 'none' }}>
            <div><span>Spine</span><b>{version || '—'}</b></div>
            <div><span>Thumbnail</span><b>{item.entry.width}×{item.entry.height} px</b></div>
            <div><span>Duration</span><b>{item.entry.durationSec.toFixed(2)} s · {item.entry.fps} fps</b></div>
            <div><span>File size</span><b>{fmtKb(item.entry.bytes)}</b></div>
          </div>
          <div className="fx2-sep" />
        </>
      )}

      {children}
    </aside>
  );
}
