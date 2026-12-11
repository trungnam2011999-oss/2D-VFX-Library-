import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { createSpineInstance, type LoadedSpineInstance } from '../engine/spineRuntime';
import { hexToRgbaTuple, measureAnimationBounds } from '../engine/batchRenderer';
import type { SpineAnimationInfo } from '../types/spine';
import { loadBundleForAsset } from './bundleLoader';
import type { LibraryItem } from './types';

const BACKGROUNDS = [
  { id: 'dark', label: 'Dark', color: '#0b0d11' },
  { id: 'slate', label: 'Slate', color: '#1e293b' },
  { id: 'light', label: 'Light', color: '#e2e8f0' },
  { id: 'green', label: 'Green', color: '#00b140' },
] as const;

const SPEEDS = [0.25, 0.5, 1, 1.5, 2];

interface Props {
  item: LibraryItem | null;
  isActive: boolean;
}

/**
 * Plays the ORIGINAL spine files of the selected thumbnail at full resolution
 * (never the thumbnail WebM), with animation / skin pickers, zoom and pan.
 */
export function LibraryPreview({ item, isActive }: Props) {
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
    setAnimName(item.entry.animation);
    setSkinName(item.entry.skin);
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
    'bg-[#171B24] border border-white/10 rounded-md px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-orange-500/60 max-w-[10rem]';

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#0E1117]">
      <div className="px-4 py-2.5 border-b border-white/[0.08] shrink-0">
        {item ? (
          <>
            <p className="text-sm font-semibold text-white truncate">{item.label}</p>
            <p className="text-[11px] text-slate-500 truncate">
              {item.asset.skeletonFile} · thumbnail {item.entry.width}×{item.entry.height}px
            </p>
          </>
        ) : (
          <p className="text-sm text-slate-500">Preview</p>
        )}
      </div>

      <div ref={wrapRef} className="relative flex-1 min-h-0 overflow-hidden bg-[#0B0D11]"
        style={
          bgId === 'transparent' || bgId === 'custom'
            ? {
                backgroundImage:
                  'conic-gradient(#2a2f3a 25%, #3a4050 0 50%, #2a2f3a 0 75%, #3a4050 0)',
                backgroundSize: '16px 16px',
              }
            : undefined
        }>
        {item && (
          <canvas
            key={loadKey}
            ref={canvasRef}
            onWheel={onWheel}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onDoubleClick={resetView}
            className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing touch-none"
          />
        )}
        {!item && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-500 px-6 text-center">
            Select a thumbnail to view the original animation at full resolution.
          </div>
        )}
        {item && status === 'loading' && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-400 pointer-events-none">
            Loading spine file…
          </div>
        )}
        {item && status === 'error' && (
          <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-red-300">
            {error}
          </div>
        )}
      </div>

      <div className="px-4 py-2.5 border-t border-white/[0.08] shrink-0 flex flex-wrap items-center gap-x-3 gap-y-2">
        <button
          type="button"
          disabled={status !== 'ready'}
          onClick={() => setPlaying((p) => !p)}
          className="p-1.5 rounded-md bg-[#171B24] border border-white/10 text-slate-200 hover:border-orange-500/60 disabled:opacity-40"
          title={playing ? 'Pause' : 'Play'}
        >
          {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        </button>
        <button
          type="button"
          disabled={status !== 'ready'}
          onClick={applySelection}
          className="p-1.5 rounded-md bg-[#171B24] border border-white/10 text-slate-200 hover:border-orange-500/60 disabled:opacity-40"
          title="Restart"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
        <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={loop}
            onChange={(e) => setLoop(e.target.checked)}
            className="accent-orange-500"
          />
          Loop
        </label>
        <select
          value={speed}
          onChange={(e) => setSpeed(Number(e.target.value))}
          className={selectClass}
          title="Speed"
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}x
            </option>
          ))}
        </select>
        <select
          value={animName}
          onChange={(e) => setAnimName(e.target.value)}
          disabled={status !== 'ready'}
          className={selectClass}
          title="Animation"
        >
          {animations.map((a) => (
            <option key={a.name} value={a.name}>
              {a.name}
            </option>
          ))}
        </select>
        {skins.length > 0 && (
          <select
            value={skinName}
            onChange={(e) => setSkinName(e.target.value)}
            disabled={status !== 'ready'}
            className={selectClass}
            title="Skin"
          >
            {skins.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        )}
        <div className="flex items-center gap-1 ml-auto">
          {BACKGROUNDS.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => setBgId(b.id)}
              title={`${b.label} background`}
              style={{ backgroundColor: b.color }}
              className={`w-5 h-5 rounded border ${
                bgId === b.id ? 'border-orange-500 ring-1 ring-orange-500/60' : 'border-white/20'
              }`}
            />
          ))}
          <button
            type="button"
            onClick={() => setBgId('transparent')}
            title="Transparent background"
            style={{
              backgroundImage:
                'conic-gradient(#556 25%, #889 0 50%, #556 0 75%, #889 0)',
              backgroundSize: '8px 8px',
            }}
            className={`w-5 h-5 rounded border ${
              bgId === 'transparent' ? 'border-orange-500 ring-1 ring-orange-500/60' : 'border-white/20'
            }`}
          />
          <label
            title="Custom colour"
            className={`w-5 h-5 rounded border overflow-hidden cursor-pointer ${
              bgId === 'custom' ? 'border-orange-500 ring-1 ring-orange-500/60' : 'border-white/20'
            }`}
            style={{ background: customBg }}
          >
            <input
              type="color"
              value={customBg}
              onChange={(e) => {
                setCustomBg(e.target.value);
                setBgId('custom');
              }}
              className="opacity-0 w-full h-full cursor-pointer"
            />
          </label>
          {bgId === 'custom' && (
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={customAlpha}
              onChange={(e) => setCustomAlpha(Number(e.target.value))}
              title={`Opacity ${Math.round(customAlpha * 100)}%`}
              className="w-16 accent-orange-500"
            />
          )}
        </div>
        <p className="w-full text-[10px] text-slate-600">
          Scroll to zoom · drag to pan · double-click to reset
        </p>
      </div>
    </div>
  );
}
