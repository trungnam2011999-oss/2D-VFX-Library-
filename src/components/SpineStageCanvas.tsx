import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  Bone,
  BoxSelect,
  Camera,
  Columns3,
  Crosshair,
  Eye,
  FlipHorizontal2,
  FlipVertical2,
  Grid,
  ImagePlus,
  Maximize2,
  Move,
  RotateCcw,
  Scan,
  Smartphone,
  Triangle,
  X,
  ZoomIn,
  ZoomOut,
  SlidersHorizontal,
} from 'lucide-react';
import {
  createSpineInstance,
  type LoadedSpineInstance,
} from '../engine/spineRuntime';
import { hexToRgbaTuple } from '../engine/batchRenderer';
import type {
  DebugOverlayOptions,
  RenderTransformOptions,
  SpineAnimationInfo,
  SpineBundleFiles,
  SpineVersionTag,
  StageCameraFrame,
} from '../types/spine';

export interface SpineStageHandle {
  fitToView: () => void;
  resetView: () => void;
  zoomBy: (factor: number) => void;
  seekTo: (time: number) => void;
  stepFrame: (dir: 1 | -1, fps?: number) => void;
  capturePngSnapshot: () => void;
  uploadBackgroundImage: () => void;
}

interface SpineStageCanvasProps {
  bundle: SpineBundleFiles;
  versionPref: SpineVersionTag;
  activeAnimation: string;
  activeSkin: string | null;
  isPlaying: boolean;
  loop: boolean;
  speed: number;
  mixDuration: number;
  debugOptions: DebugOverlayOptions;
  transformOptions: RenderTransformOptions;
  showGrid?: boolean;
  cameraFrame?: StageCameraFrame;
  setupPosePreview?: boolean;
  onChangeDebugOptions?: React.Dispatch<React.SetStateAction<DebugOverlayOptions>>;
  onChangeTransformOptions?: React.Dispatch<React.SetStateAction<RenderTransformOptions>>;
  onToggleGrid?: () => void;
  onCycleCameraFrame?: () => void;
  onToggleSetupPose?: () => void;
  onSkeletonLoaded: (meta: {
    animations: SpineAnimationInfo[];
    skins: string[];
    bonesCount: number;
    slotsCount: number;
    spineVersion: string;
    activeRuntimeVersion: string;
    defaultPma: boolean;
    fallbackNotice?: string;
  }) => void;
  onLoadError: (message: string) => void;
  onTimeUpdate: (currentTime: number, duration: number) => void;
  onAnimationCompleted?: () => void;
  /** JsonQueue board layout: floating breadcrumb + BG group, tools in a popover. */
  boardChrome?: boolean;
  breadcrumb?: React.ReactNode;
  onZoomChange?: (percent: number) => void;
  /** Rendered inside the viewport (e.g. a floating transport bar). */
  children?: React.ReactNode;
}

const BG_HEX: Record<string, string> = {
  dark: '#0B0D11',
  slate: '#1E293B',
  light: '#E2E8F0',
  green: '#00B140',
  checker: 'Alpha',
  split: 'Split',
  'custom-image': 'Image',
};

function swatchStyle(active: boolean, extra: React.CSSProperties): React.CSSProperties {
  return {
    flex: 'none',
    width: 22,
    height: 22,
    padding: 0,
    borderRadius: 6,
    boxSizing: 'border-box',
    border: active ? '2px solid var(--c-f97316)' : '1px solid rgba(var(--ov),.3)',
    boxShadow: active ? '0 0 0 2px rgba(var(--acc),.25)' : 'none',
    cursor: 'pointer',
    ...extra,
  };
}

export const SpineStageCanvas = React.forwardRef<SpineStageHandle, SpineStageCanvasProps>(
  function SpineStageCanvas(
    {
      bundle,
      versionPref,
      activeAnimation,
      activeSkin,
      isPlaying,
      loop,
      speed,
      mixDuration,
      debugOptions,
      transformOptions,
      showGrid = false,
      cameraFrame = 'off',
      setupPosePreview = false,
      onChangeDebugOptions,
      onChangeTransformOptions,
      onToggleGrid,
      onCycleCameraFrame,
      onToggleSetupPose,
      onSkeletonLoaded,
      onLoadError,
      onTimeUpdate,
      onAnimationCompleted,
      boardChrome = false,
      breadcrumb,
      onZoomChange,
      children,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const canvasHostRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const instanceRef = useRef<LoadedSpineInstance | null>(null);
    const bgFileInputRef = useRef<HTMLInputElement>(null);
    const ownedBgBlobUrlRef = useRef<string | null>(null);

    const [loading, setLoading] = useState(true);
    const [zoomDisplay, setZoomDisplay] = useState(100);
    const [toolsOpen, setToolsOpen] = useState(false);
    const onZoomChangeRef = useRef(onZoomChange);
    onZoomChangeRef.current = onZoomChange;
    useEffect(() => {
      onZoomChangeRef.current?.(zoomDisplay);
    }, [zoomDisplay]);

    // Refs for mutable animation loop state without re-creating WebGL context
    const stateRef = useRef({
      activeAnimation,
      isPlaying,
      loop,
      speed,
      mixDuration,
      debugOptions,
      transformOptions,
      setupPosePreview,
      onTimeUpdate,
      onAnimationCompleted,
    });
    stateRef.current = {
      activeAnimation,
      isPlaying,
      loop,
      speed,
      mixDuration,
      debugOptions,
      transformOptions,
      setupPosePreview,
      onTimeUpdate,
      onAnimationCompleted,
    };

    const cameraRef = useRef({
      x: 0,
      y: 120,
      zoom: 1, // world units per pixel (lower = zoomed in)
    });

    const dragRef = useRef<{
      dragging: boolean;
      startX: number;
      startY: number;
      camStartX: number;
      camStartY: number;
    }>({
      dragging: false,
      startX: 0,
      startY: 0,
      camStartX: 0,
      camStartY: 0,
    });

    useEffect(() => {
      return () => {
        if (ownedBgBlobUrlRef.current) {
          URL.revokeObjectURL(ownedBgBlobUrlRef.current);
          ownedBgBlobUrlRef.current = null;
        }
      };
    }, []);

    // After loading, the first pass of the animation keeps the view fitted to the union of the poses seen so
    // far (VFX often fly far from the setup pose). Any pan / zoom by the user stops it.
    const autoFitRef = useRef<{ pending: boolean; played: number; box: { x: number; y: number; width: number; height: number } | null }>({ pending: false, played: 0, box: null });
    const stopAutoFit = () => {
      autoFitRef.current.pending = false;
    };
    const fitCamera = (box?: { x: number; y: number; width: number; height: number }) => {
      const inst = instanceRef.current;
      const canvas = canvasRef.current;
      if (!inst || !canvas) return;
      const b = box ?? inst.getBounds();
      const pad = 1.35;
      const w = Math.max(40, b.width);
      const h = Math.max(40, b.height);
      const zoomX = (w * pad) / Math.max(1, canvas.width);
      const zoomY = (h * pad) / Math.max(1, canvas.height);
      const zoom = Math.max(zoomX, zoomY);
      cameraRef.current = {
        x: b.x + w / 2,
        y: b.y + h / 2,
        zoom: Number.isFinite(zoom) && zoom > 0 ? zoom : 1,
      };
      setZoomDisplay(Math.round((1 / cameraRef.current.zoom) * 100));
    };

    const captureSnapshot = (withBackground: boolean) => {
      const inst = instanceRef.current;
      const canvas = canvasRef.current;
      if (!inst || !canvas) return;
      inst.renderer.camera.position.x = cameraRef.current.x;
      inst.renderer.camera.position.y = cameraRef.current.y;
      inst.renderer.camera.zoom = cameraRef.current.zoom;
      inst.draw(null, undefined, false);

      if (!withBackground || transformOptions.backgroundMode === 'checker') {
        const url = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = url;
        a.download = `${bundle.name}_${stateRef.current.activeAnimation || 'pose'}.png`;
        a.click();
        return;
      }

      const out = document.createElement('canvas');
      out.width = canvas.width;
      out.height = canvas.height;
      const ctx = out.getContext('2d');
      if (!ctx) return;

      const mode = transformOptions.backgroundMode;
      const finishSave = () => {
        ctx.drawImage(canvas, 0, 0);
        const url = out.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = url;
        a.download = `${bundle.name}_${stateRef.current.activeAnimation || 'pose'}_bg.png`;
        a.click();
      };

      if (mode === 'dark') {
        ctx.fillStyle = '#0B0D11';
        ctx.fillRect(0, 0, out.width, out.height);
        finishSave();
      } else if (mode === 'slate') {
        ctx.fillStyle = '#2B303B';
        ctx.fillRect(0, 0, out.width, out.height);
        finishSave();
      } else if (mode === 'light') {
        ctx.fillStyle = '#F1F5F9';
        ctx.fillRect(0, 0, out.width, out.height);
        finishSave();
      } else if (mode === 'green') {
        ctx.fillStyle = '#15803D';
        ctx.fillRect(0, 0, out.width, out.height);
        finishSave();
      } else if (mode === 'custom') {
        ctx.fillStyle = transformOptions.customBgColor || '#1e293b';
        ctx.fillRect(0, 0, out.width, out.height);
        finishSave();
      } else if (mode === 'split') {
        const third = out.width / 3;
        ctx.fillStyle = '#07080B';
        ctx.fillRect(0, 0, third, out.height);
        ctx.fillStyle = '#E5E7EB';
        ctx.fillRect(third, 0, third, out.height);
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(third * 2, 0, third, out.height);
        finishSave();
      } else if (mode === 'custom-image' && transformOptions.customBgImageUrl) {
        ctx.fillStyle = '#0B0D11';
        ctx.fillRect(0, 0, out.width, out.height);
        const img = new Image();
        img.onload = () => {
          const fit = transformOptions.customBgImageFit || 'cover';
          const scale =
            fit === 'contain'
              ? Math.min(out.width / img.naturalWidth, out.height / img.naturalHeight)
              : Math.max(out.width / img.naturalWidth, out.height / img.naturalHeight);
          const dw = img.naturalWidth * scale;
          const dh = img.naturalHeight * scale;
          ctx.drawImage(img, (out.width - dw) / 2, (out.height - dh) / 2, dw, dh);
          finishSave();
        };
        img.onerror = finishSave;
        img.src = transformOptions.customBgImageUrl;
      } else {
        finishSave();
      }
    };

    useImperativeHandle(ref, () => ({
      fitToView: () => { stopAutoFit(); fitCamera(); },
      resetView: () => {
        cameraRef.current = { x: 0, y: 120, zoom: 1 };
        setZoomDisplay(100);
      },
      zoomBy: (factor: number) => {
        const next = Math.min(12, Math.max(0.05, cameraRef.current.zoom / factor));
        cameraRef.current.zoom = next;
        setZoomDisplay(Math.round((1 / next) * 100));
      },
      seekTo: (time: number) => {
        const inst = instanceRef.current;
        if (!inst || !stateRef.current.activeAnimation) return;
        inst.seek(stateRef.current.activeAnimation, time, stateRef.current.loop);
        const track = inst.getCurrentTrack();
        const dur = track?.animation?.duration || 0;
        stateRef.current.onTimeUpdate(time, dur);
      },
      stepFrame: (dir: 1 | -1, fps = 30) => {
        const inst = instanceRef.current;
        if (!inst || !stateRef.current.activeAnimation) return;
        const track = inst.getCurrentTrack();
        const dur = track?.animation?.duration || 0;
        if (dur <= 0) return;
        const curr = (track?.trackTime || 0) % dur;
        let next = curr + dir * (1 / fps);
        if (next < 0) next = dur + next;
        if (next > dur) next = next % dur;
        inst.seek(stateRef.current.activeAnimation, next, stateRef.current.loop);
        stateRef.current.onTimeUpdate(next, dur);
      },
      capturePngSnapshot: () => captureSnapshot(false),
      uploadBackgroundImage: () => bgFileInputRef.current?.click(),
    }));

    // Load Spine skeleton when bundle, versionPref, or pmaMode changes
    useEffect(() => {
      const container = containerRef.current;
      const canvasHost = canvasHostRef.current;
      if (!container || !canvasHost) return;

      instanceRef.current?.dispose();
      instanceRef.current = null;

      const canvas = document.createElement('canvas');
      canvas.className = 'w-full h-full block pointer-events-none';
      canvasHost.replaceChildren(canvas);
      canvasRef.current = canvas;

      let cancelled = false;
      let rafId = 0;

      const resizeCanvas = () => {
        const rect = container.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(100, Math.floor(rect.width * dpr));
        const h = Math.max(100, Math.floor(rect.height * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
      };

      resizeCanvas();
      const observer = new ResizeObserver(resizeCanvas);
      observer.observe(container);

      setLoading(true);

      createSpineInstance(canvas, bundle, {
        versionPref,
        pmaMode: transformOptions.pmaMode,
        preserveDrawingBuffer: true,
        isCancelled: () => cancelled,
      })
        .then((inst) => {
          if (cancelled) {
            inst.dispose();
            return;
          }
          instanceRef.current?.dispose();
          instanceRef.current = inst;

          if (activeSkin && inst.skins.includes(activeSkin)) {
            inst.setSkin(activeSkin);
          } else if (inst.skins.length > 0) {
            const preferred = inst.skins.find((s) => s !== 'default') || inst.skins[0];
            inst.setSkin(preferred);
          }

          const initAnim =
            activeAnimation && inst.animations.some((a) => a.name === activeAnimation)
              ? activeAnimation
              : inst.animations[0]?.name || '';
          if (initAnim) {
            inst.setAnimation(initAnim, stateRef.current.loop, 0);
          }

          inst.skeleton.scaleX =
            (transformOptions.flipX ? -1 : 1) * transformOptions.scale;
          inst.skeleton.scaleY =
            (transformOptions.flipY ? -1 : 1) * transformOptions.scale;
          inst.update(0);

          onSkeletonLoaded({
            animations: inst.animations,
            skins: inst.skins,
            bonesCount: inst.bonesCount,
            slotsCount: inst.slotsCount,
            spineVersion: inst.spineVersion,
            activeRuntimeVersion: inst.activeRuntimeVersion,
            defaultPma: inst.defaultPma,
            fallbackNotice: inst.fallbackNotice,
          });

          fitCamera();
          autoFitRef.current = { pending: true, played: 0, box: null };
          setLoading(false);

          let lastTime = performance.now();
          let uiSyncAccum = 0;

          const renderLoop = (now: number) => {
            if (cancelled) return;
            const rawDelta = Math.min(0.1, (now - lastTime) / 1000);
            lastTime = now;

            const s = stateRef.current;
            inst.skeleton.scaleX =
              (s.transformOptions.flipX ? -1 : 1) * s.transformOptions.scale;
            inst.skeleton.scaleY =
              (s.transformOptions.flipY ? -1 : 1) * s.transformOptions.scale;

            if (s.setupPosePreview) {
              inst.applySetupPose();
            } else if (s.isPlaying) {
              inst.update(rawDelta * s.speed);
            } else {
              inst.update(0);
            }

            const af = autoFitRef.current;
            if (af.pending && s.isPlaying && !s.setupPosePreview) {
              af.played += rawDelta * s.speed;
              const b = inst.getBounds();
              if (Number.isFinite(b.width) && b.width > 0 && Number.isFinite(b.x)) {
                if (!af.box) af.box = { ...b };
                else {
                  const x1 = Math.min(af.box.x, b.x);
                  const y1 = Math.min(af.box.y, b.y);
                  const x2 = Math.max(af.box.x + af.box.width, b.x + b.width);
                  const y2 = Math.max(af.box.y + af.box.height, b.y + b.height);
                  af.box = { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
                }
                fitCamera(af.box);
              }
              const dur = inst.animations.find((a) => a.name === s.activeAnimation)?.duration ?? 1;
              if (af.played >= Math.min(1.5, Math.max(0.3, dur))) af.pending = false;
            }

            inst.renderer.camera.position.x = cameraRef.current.x;
            inst.renderer.camera.position.y = cameraRef.current.y;
            inst.renderer.camera.zoom = cameraRef.current.zoom;

            let bgRgba: [number, number, number, number] | null = null;
            if (s.transformOptions.backgroundMode === 'dark') {
              bgRgba = [0.043, 0.051, 0.067, 1];
            } else if (s.transformOptions.backgroundMode === 'slate') {
              bgRgba = [0.169, 0.188, 0.231, 1];
            } else if (s.transformOptions.backgroundMode === 'light') {
              bgRgba = [0.945, 0.961, 0.976, 1];
            } else if (s.transformOptions.backgroundMode === 'green') {
              bgRgba = [0.082, 0.502, 0.239, 1];
            } else if (s.transformOptions.backgroundMode === 'custom') {
              bgRgba = hexToRgbaTuple(s.transformOptions.customBgColor, 1);
            }

            inst.draw(bgRgba, s.debugOptions, s.debugOptions.origin);

            uiSyncAccum += rawDelta;
            if (uiSyncAccum >= 0.032 && !s.setupPosePreview) {
              uiSyncAccum = 0;
              const entry = inst.getCurrentTrack();
              if (entry && entry.animation) {
                const dur = entry.animation.duration || 0;
                const t =
                  dur > 0
                    ? s.loop
                      ? entry.trackTime % dur
                      : Math.min(dur, entry.trackTime)
                    : 0;
                s.onTimeUpdate(t, dur);
                if (!s.loop && dur > 0 && entry.trackTime >= dur && s.isPlaying) {
                  s.onAnimationCompleted?.();
                }
              }
            }

            rafId = requestAnimationFrame(renderLoop);
          };

          rafId = requestAnimationFrame(renderLoop);
        })
        .catch((err) => {
          if (cancelled) return;
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setLoading(false);
          onLoadError(
            err instanceof Error ? err.message : 'Failed to parse Spine 2D skeleton data.'
          );
        });

      return () => {
        cancelled = true;
        cancelAnimationFrame(rafId);
        observer.disconnect();
        instanceRef.current?.dispose();
        instanceRef.current = null;
        if (canvasRef.current === canvas) {
          canvasRef.current = null;
        }
        canvas.remove();
      };
    }, [bundle, versionPref, transformOptions.pmaMode]);

    // Update active animation without reloading textures
    useEffect(() => {
      const inst = instanceRef.current;
      if (!inst || !activeAnimation) return;
      if (!inst.animations.some((a) => a.name === activeAnimation)) return;
      inst.setAnimation(activeAnimation, loop, mixDuration);
      const entry = inst.getCurrentTrack();
      onTimeUpdate(0, entry?.animation?.duration || 0);
    }, [activeAnimation, loop]);

    // Update active skin without reloading textures
    useEffect(() => {
      const inst = instanceRef.current;
      if (!inst) return;
      if (activeSkin && inst.skins.includes(activeSkin)) {
        inst.setSkin(activeSkin);
      } else if (!activeSkin) {
        inst.setSkin(null);
      }
    }, [activeSkin]);

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.button !== 1) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = {
        dragging: true,
        startX: e.clientX,
        startY: e.clientY,
        camStartX: cameraRef.current.x,
        camStartY: cameraRef.current.y,
      };
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragRef.current.dragging) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const dx = (e.clientX - dragRef.current.startX) * dpr;
      const dy = (e.clientY - dragRef.current.startY) * dpr;
      stopAutoFit();
      cameraRef.current.x = dragRef.current.camStartX - dx * cameraRef.current.zoom;
      cameraRef.current.y = dragRef.current.camStartY + dy * cameraRef.current.zoom;
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (dragRef.current.dragging) {
        dragRef.current.dragging = false;
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
    };

    const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const nextZoom = Math.min(12, Math.max(0.05, cameraRef.current.zoom / factor));
      stopAutoFit();
      cameraRef.current.zoom = nextZoom;
      setZoomDisplay(Math.round((1 / nextZoom) * 100));
    };

    const handleBgImagePick = (file: File) => {
      if (!onChangeTransformOptions) return;
      if (ownedBgBlobUrlRef.current) {
        URL.revokeObjectURL(ownedBgBlobUrlRef.current);
      }
      const nextUrl = URL.createObjectURL(file);
      ownedBgBlobUrlRef.current = nextUrl;
      onChangeTransformOptions((prev) => ({
        ...prev,
        backgroundMode: 'custom-image',
        customBgImageUrl: nextUrl,
      }));
    };

    const bgMode = transformOptions.backgroundMode;
    const BOARD_BG_CLASS: Record<string, string> = {
      dark: 'bg-[#0B0D11]',
      slate: 'bg-[#1E293B]',
      light: 'bg-[#E2E8F0]',
      green: 'bg-[#00B140]',
    };
    const bgClass = boardChrome && BOARD_BG_CLASS[bgMode]
      ? BOARD_BG_CLASS[bgMode]
      : bgMode === 'checker'
        ? 'checkerboard-bg'
        : bgMode === 'light'
          ? 'bg-[#F1F5F9]'
          : bgMode === 'slate'
            ? 'bg-[#2B303B]'
            : bgMode === 'green'
              ? 'bg-[#15803D]'
              : 'bg-[#0B0D11]';

    const bgImageFit = transformOptions.customBgImageFit || 'cover';

    return (
      <div
        onDragStart={(e) => e.preventDefault()}
        className="relative flex flex-col w-full h-full overflow-hidden select-none"
      >
        <input
          ref={bgFileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleBgImagePick(f);
            e.target.value = '';
          }}
        />

        {/* Quick Stage Preview Bar: Backdrop Swatches + Overlays + Camera Controls */}
        {(!boardChrome || toolsOpen) && (
        <div
          className={
            boardChrome
              ? 'absolute right-[14px] top-[52px] z-40 max-w-[calc(100%-28px)] px-2.5 py-2 rounded-[10px] bg-[var(--d-surface)] border border-[rgba(var(--ov),0.12)] shadow-[0_12px_32px_rgba(0,0,0,0.45)] flex flex-wrap items-center justify-end gap-2'
              : 'shrink-0 px-3 py-1.5 bg-[var(--c-0e1117)] border-b border-[rgba(var(--ov),0.08)] flex flex-wrap items-center justify-between gap-2'
          }
        >
          {/* Left: Background Swatches, Split, Custom Color, BG Image */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] text-[var(--c-94a3b8)] mr-0.5 hidden sm:inline">BG:</span>
            {(
              [
                { id: 'checker', cls: 'bg-checkerboard-thumb', label: 'Transparent Checkerboard' },
                { id: 'dark', cls: 'bg-[#0B0D11]', label: 'Dark Backdrop' },
                { id: 'slate', cls: 'bg-[#2B303B]', label: 'Neutral Slate Backdrop' },
                { id: 'light', cls: 'bg-[#F1F5F9]', label: 'Light Backdrop' },
                { id: 'green', cls: 'bg-[#15803D]', label: 'Chroma Green Backdrop' },
              ] as const
            ).map((b) => (
              <button
                key={b.id}
                type="button"
                disabled={!onChangeTransformOptions}
                onClick={() =>
                  onChangeTransformOptions?.((prev) => ({
                    ...prev,
                    backgroundMode: b.id,
                  }))
                }
                title={b.label}
                aria-label={b.label}
                className={`w-5 h-5 rounded border transition-all shrink-0 ${b.cls} ${
                  bgMode === b.id
                    ? 'border-[var(--c-fb923c)] ring-1 ring-[var(--c-fb923c)]'
                    : 'border-[rgba(var(--ov),0.15)] hover:border-[rgba(var(--ov),0.4)]'
                }`}
              />
            ))}

            <button
              type="button"
              disabled={!onChangeTransformOptions}
              onClick={() =>
                onChangeTransformOptions?.((prev) => ({
                  ...prev,
                  backgroundMode: prev.backgroundMode === 'split' ? 'checker' : 'split',
                }))
              }
              title="3-Column Split View: Dark | Light | Slate or BG Image"
              className={`h-6 px-1.5 rounded border text-[11px] inline-flex items-center gap-1 transition-colors shrink-0 ${
                bgMode === 'split'
                  ? 'bg-[var(--c-f97316)]/20 border-[var(--c-f97316)] text-[var(--c-fed7aa)] font-medium'
                  : 'bg-[var(--c-171b24)] border-[rgba(var(--ov),0.1)] text-[var(--c-cbd5e1)] hover:text-[var(--ink-hi)]'
              }`}
            >
              <Columns3 className="w-3 h-3" />
              Split
            </button>

            <label
              title={`Custom Solid Background Color (${transformOptions.customBgColor})`}
              className={`h-6 px-1.5 rounded border inline-flex items-center gap-1 cursor-pointer transition-colors shrink-0 ${
                bgMode === 'custom'
                  ? 'bg-[var(--c-f97316)]/20 border-[var(--c-f97316)] text-[var(--c-fed7aa)]'
                  : 'bg-[var(--c-171b24)] border-[rgba(var(--ov),0.1)] text-[var(--c-cbd5e1)] hover:border-[rgba(var(--ov),0.25)]'
              }`}
            >
              <input
                type="color"
                value={transformOptions.customBgColor}
                onChange={(e) =>
                  onChangeTransformOptions?.((prev) => ({
                    ...prev,
                    backgroundMode: 'custom',
                    customBgColor: e.target.value,
                  }))
                }
                className="w-3.5 h-3.5 bg-transparent border-0 p-0 cursor-pointer"
              />
              <span className="text-[10px] font-mono hidden xl:inline">
                {transformOptions.customBgColor}
              </span>
            </label>

            <button
              type="button"
              onClick={() => {
                if (transformOptions.customBgImageUrl && bgMode !== 'custom-image') {
                  onChangeTransformOptions?.((prev) => ({
                    ...prev,
                    backgroundMode: 'custom-image',
                  }));
                } else {
                  bgFileInputRef.current?.click();
                }
              }}
              title="Upload or switch to custom game background image"
              className={`h-6 px-1.5 rounded border text-[11px] inline-flex items-center gap-1 transition-colors shrink-0 ${
                bgMode === 'custom-image'
                  ? 'bg-[var(--c-f97316)]/20 border-[var(--c-f97316)] text-[var(--c-fed7aa)] font-medium'
                  : 'bg-[var(--c-171b24)] border-[rgba(var(--ov),0.1)] text-[var(--c-cbd5e1)] hover:text-[var(--ink-hi)]'
              }`}
            >
              <ImagePlus className="w-3 h-3" />
              BG Image
            </button>

            {transformOptions.customBgImageUrl && (
              <>
                <button
                  type="button"
                  onClick={() => bgFileInputRef.current?.click()}
                  title="Replace background image"
                  className="h-6 px-1.5 rounded border bg-[var(--c-171b24)] border-[rgba(var(--ov),0.1)] text-[10px] text-[var(--c-cbd5e1)] hover:text-[var(--ink-hi)] shrink-0"
                >
                  Replace
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeTransformOptions?.((prev) => ({
                      ...prev,
                      backgroundMode: 'custom-image',
                      customBgImageFit: prev.customBgImageFit === 'contain' ? 'cover' : 'contain',
                    }))
                  }
                  title="Toggle background image sizing (Cover vs Contain)"
                  className="h-6 px-1.5 rounded border bg-[var(--c-171b24)] border-[rgba(var(--ov),0.1)] text-[10px] font-mono text-[var(--c-cbd5e1)] hover:text-[var(--ink-hi)] shrink-0"
                >
                  {bgImageFit === 'contain' ? 'Fit' : 'Cover'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (ownedBgBlobUrlRef.current) {
                      URL.revokeObjectURL(ownedBgBlobUrlRef.current);
                      ownedBgBlobUrlRef.current = null;
                    }
                    onChangeTransformOptions?.((prev) => ({
                      ...prev,
                      backgroundMode: prev.backgroundMode === 'custom-image' ? 'checker' : prev.backgroundMode,
                      customBgImageUrl: null,
                    }));
                  }}
                  title="Clear custom background image"
                  className="h-6 w-6 rounded border bg-[var(--c-171b24)] border-[rgba(var(--ov),0.1)] text-[var(--c-94a3b8)] hover:text-[var(--c-fda4af)] flex items-center justify-center shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </>
            )}
          </div>

          {/* Middle: Debug Overlays, Stage Grid, Camera Frame, Flip, Setup Pose */}
          <div className="flex items-center gap-1 flex-wrap">
            {onChangeDebugOptions && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    onChangeDebugOptions((d) => ({ ...d, bones: !d.bones }))
                  }
                  title="Toggle Bones & Paths [B]"
                  className={`h-6 w-6 rounded border flex items-center justify-center transition-colors ${
                    debugOptions.bones
                      ? 'bg-[var(--c-f97316)]/20 border-[var(--c-f97316)] text-[var(--c-fdba74)]'
                      : 'bg-[var(--c-171b24)] border-[rgba(var(--ov),0.1)] text-[var(--c-94a3b8)] hover:text-[var(--ink-hi)]'
                  }`}
                >
                  <Bone className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeDebugOptions((d) => ({ ...d, regions: !d.regions }))
                  }
                  title="Toggle Region Bounds"
                  className={`h-6 w-6 rounded border flex items-center justify-center transition-colors ${
                    debugOptions.regions
                      ? 'bg-[var(--c-f97316)]/20 border-[var(--c-f97316)] text-[var(--c-fdba74)]'
                      : 'bg-[var(--c-171b24)] border-[rgba(var(--ov),0.1)] text-[var(--c-94a3b8)] hover:text-[var(--ink-hi)]'
                  }`}
                >
                  <BoxSelect className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeDebugOptions((d) => ({ ...d, meshes: !d.meshes }))
                  }
                  title="Toggle Mesh Triangles & Hull"
                  className={`h-6 w-6 rounded border flex items-center justify-center transition-colors ${
                    debugOptions.meshes
                      ? 'bg-[var(--c-f97316)]/20 border-[var(--c-f97316)] text-[var(--c-fdba74)]'
                      : 'bg-[var(--c-171b24)] border-[rgba(var(--ov),0.1)] text-[var(--c-94a3b8)] hover:text-[var(--ink-hi)]'
                  }`}
                >
                  <Triangle className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeDebugOptions((d) => ({ ...d, bounds: !d.bounds }))
                  }
                  title="Toggle Bounding Boxes"
                  className={`h-6 w-6 rounded border flex items-center justify-center transition-colors ${
                    debugOptions.bounds
                      ? 'bg-[var(--c-f97316)]/20 border-[var(--c-f97316)] text-[var(--c-fdba74)]'
                      : 'bg-[var(--c-171b24)] border-[rgba(var(--ov),0.1)] text-[var(--c-94a3b8)] hover:text-[var(--ink-hi)]'
                  }`}
                >
                  <Scan className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeDebugOptions((d) => ({ ...d, origin: !d.origin }))
                  }
                  title="Toggle Origin Crosshair (0, 0)"
                  className={`h-6 w-6 rounded border flex items-center justify-center transition-colors ${
                    debugOptions.origin
                      ? 'bg-[var(--c-f97316)]/20 border-[var(--c-f97316)] text-[var(--c-fdba74)]'
                      : 'bg-[var(--c-171b24)] border-[rgba(var(--ov),0.1)] text-[var(--c-94a3b8)] hover:text-[var(--ink-hi)]'
                  }`}
                >
                  <Crosshair className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            {onToggleGrid && (
              <button
                type="button"
                onClick={onToggleGrid}
                title="Toggle Stage Reference Grid [G]"
                className={`h-6 w-6 rounded border flex items-center justify-center transition-colors ${
                  showGrid
                    ? 'bg-[var(--c-f97316)]/20 border-[var(--c-f97316)] text-[var(--c-fdba74)]'
                    : 'bg-[var(--c-171b24)] border-[rgba(var(--ov),0.1)] text-[var(--c-94a3b8)] hover:text-[var(--ink-hi)]'
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
              </button>
            )}

            {onCycleCameraFrame && (
              <button
                type="button"
                onClick={onCycleCameraFrame}
                title={`Camera Safe Frame Overlay (Current: ${cameraFrame})`}
                className={`h-6 px-1.5 rounded border text-[10px] font-mono inline-flex items-center gap-1 transition-colors ${
                  cameraFrame !== 'off'
                    ? 'bg-[var(--c-f59e0b)]/20 border-[var(--c-fbbf24)] text-[var(--c-fcd34d)] font-semibold'
                    : 'bg-[var(--c-171b24)] border-[rgba(var(--ov),0.1)] text-[var(--c-94a3b8)] hover:text-[var(--ink-hi)]'
                }`}
              >
                <Smartphone className="w-3 h-3" />
                {cameraFrame === 'off' ? 'Cam' : cameraFrame}
              </button>
            )}

            {onChangeTransformOptions && (
              <>
                <div className="w-px h-4 bg-[rgba(var(--ov),0.1)] mx-0.5" />
                <button
                  type="button"
                  onClick={() =>
                    onChangeTransformOptions((p) => ({ ...p, flipX: !p.flipX }))
                  }
                  title="Flip Skeleton Horizontally (Flip X)"
                  className={`h-6 w-6 rounded border flex items-center justify-center transition-colors ${
                    transformOptions.flipX
                      ? 'bg-[var(--c-f97316)]/20 border-[var(--c-f97316)] text-[var(--c-fdba74)]'
                      : 'bg-[var(--c-171b24)] border-[rgba(var(--ov),0.1)] text-[var(--c-94a3b8)] hover:text-[var(--ink-hi)]'
                  }`}
                >
                  <FlipHorizontal2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeTransformOptions((p) => ({ ...p, flipY: !p.flipY }))
                  }
                  title="Flip Skeleton Vertically (Flip Y)"
                  className={`h-6 w-6 rounded border flex items-center justify-center transition-colors ${
                    transformOptions.flipY
                      ? 'bg-[var(--c-f97316)]/20 border-[var(--c-f97316)] text-[var(--c-fdba74)]'
                      : 'bg-[var(--c-171b24)] border-[rgba(var(--ov),0.1)] text-[var(--c-94a3b8)] hover:text-[var(--ink-hi)]'
                  }`}
                >
                  <FlipVertical2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            {onToggleSetupPose && (
              <button
                type="button"
                onClick={onToggleSetupPose}
                title="Toggle Setup / Bind Pose preview"
                className={`h-6 px-1.5 rounded border text-[11px] inline-flex items-center gap-1 transition-colors ${
                  setupPosePreview
                    ? 'bg-[var(--c-f59e0b)]/20 border-[var(--c-fbbf24)] text-[var(--c-fde68a)] font-medium'
                    : 'bg-[var(--c-171b24)] border-[rgba(var(--ov),0.1)] text-[var(--c-cbd5e1)] hover:text-[var(--ink-hi)]'
                }`}
              >
                <Eye className="w-3 h-3" />
                Setup Pose
              </button>
            )}
          </div>

          {/* Right: Camera Zoom, Fit View, Reset, Snapshot */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                const next = Math.max(0.05, cameraRef.current.zoom * 1.2);
                stopAutoFit();
                cameraRef.current.zoom = next;
                setZoomDisplay(Math.round((1 / next) * 100));
              }}
              title="Zoom out"
              className="p-1 text-[var(--c-cbd5e1)] hover:text-[var(--ink-hi)] hover:bg-[rgba(var(--ov),0.1)] rounded transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                stopAutoFit();
                cameraRef.current.zoom = 1;
                setZoomDisplay(100);
              }}
              title="Reset zoom to 100%"
              className="px-1.5 text-[11px] font-mono text-[var(--c-cbd5e1)] hover:text-[var(--ink-hi)] min-w-[44px] text-center"
            >
              {zoomDisplay}%
            </button>
            <button
              type="button"
              onClick={() => {
                const next = Math.min(12, cameraRef.current.zoom / 1.2);
                stopAutoFit();
                cameraRef.current.zoom = next;
                setZoomDisplay(Math.round((1 / next) * 100));
              }}
              title="Zoom in"
              className="p-1 text-[var(--c-cbd5e1)] hover:text-[var(--ink-hi)] hover:bg-[rgba(var(--ov),0.1)] rounded transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <div className="w-px h-4 bg-[rgba(var(--ov),0.1)] mx-0.5" />
            <button
              type="button"
              onClick={() => { stopAutoFit(); fitCamera(); }}
              title="Fit to viewport [F]"
              className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[var(--c-e2e8f0)] hover:text-[var(--ink-hi)] hover:bg-[rgba(var(--ov),0.1)] rounded transition-colors whitespace-nowrap shrink-0"
            >
              <Maximize2 className="w-3 h-3" />
              Fit
            </button>
            <button
              type="button"
              onClick={() => {
                stopAutoFit();
                cameraRef.current = { x: 0, y: 120, zoom: 1 };
                setZoomDisplay(100);
              }}
              title="Reset camera [R]"
              className="p-1 text-[var(--c-cbd5e1)] hover:text-[var(--ink-hi)] hover:bg-[rgba(var(--ov),0.1)] rounded transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <div className="w-px h-4 bg-[rgba(var(--ov),0.1)] mx-0.5" />
            <button
              type="button"
              onClick={() => captureSnapshot(false)}
              title="Capture transparent PNG frame"
              className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[var(--c-fdba74)] hover:text-[var(--c-fed7aa)] hover:bg-[var(--c-f97316)]/15 rounded transition-colors whitespace-nowrap shrink-0"
            >
              <Camera className="w-3.5 h-3.5" />
              Snapshot
            </button>
            {bgMode !== 'checker' && (
              <button
                type="button"
                onClick={() => captureSnapshot(true)}
                title="Capture PNG frame composited onto current background"
                className="px-1.5 py-1 text-[10px] font-mono text-[var(--c-cbd5e1)] hover:text-[var(--ink-hi)] hover:bg-[rgba(var(--ov),0.1)] rounded border border-[rgba(var(--ov),0.1)] transition-colors whitespace-nowrap shrink-0"
              >
                +BG
              </button>
            )}
          </div>
        </div>
        )}

        {/* Main WebGL Viewport Container */}
        <div
          ref={containerRef}
          className={`relative flex-1 min-h-0 w-full overflow-hidden ${bgClass}`}
          style={
            boardChrome && bgMode === 'dark'
              ? {
                  backgroundImage:
                    'linear-gradient(rgba(255,255,255,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.035) 1px,transparent 1px)',
                  backgroundSize: '28px 28px',
                }
              : undefined
          }
        >
          {/* Custom Image Backdrop */}
          {bgMode === 'custom-image' && transformOptions.customBgImageUrl && (
            <img
              src={transformOptions.customBgImageUrl}
              alt=""
              draggable={false}
              className={`pointer-events-none absolute inset-0 w-full h-full ${
                bgImageFit === 'contain' ? 'object-contain' : 'object-cover'
              }`}
            />
          )}

          {/* 3-Column Split Backdrop (Dark | Light | Custom Image or Neutral Slate) */}
          {bgMode === 'split' && (
            <div className="pointer-events-none absolute inset-0 grid grid-cols-3">
              <div className="bg-[#07080B] border-r border-[rgba(var(--ov),0.2)]" />
              <div className="bg-[var(--c-e5e7eb)] border-r border-[rgba(var(--ov),0.2)]" />
              <div className="relative bg-[#1E293B] overflow-hidden">
                {transformOptions.customBgImageUrl && (
                  <img
                    src={transformOptions.customBgImageUrl}
                    alt=""
                    draggable={false}
                    className={`w-full h-full ${
                      bgImageFit === 'contain' ? 'object-contain' : 'object-cover'
                    }`}
                  />
                )}
              </div>
            </div>
          )}

          {/* Stage Reference Grid Overlay */}
          {showGrid && (
            <div
              className="pointer-events-none absolute inset-0 opacity-30"
              style={{
                backgroundImage:
                  'linear-gradient(to right, rgba(148, 163, 184, 0.35) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, 0.35) 1px, transparent 1px)',
                backgroundSize: '40px 40px',
              }}
            />
          )}

          {/* WebGL Canvas Host */}
          <div
            ref={canvasHostRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onWheel={handleWheel}
            title={boardChrome ? 'Drag to pan · Scroll to zoom · F Fit · Space Play' : undefined}
            className="relative z-10 w-full h-full block cursor-grab active:cursor-grabbing touch-none"
          />

          {boardChrome && breadcrumb && (
            <div
              className="absolute z-30 flex items-center"
              style={{ left: 14, top: 14, gap: 6, padding: '5px 10px', borderRadius: 8, background: 'var(--d-surface)', boxShadow: 'var(--d-shadow-s)', border: '1px solid rgba(var(--ov),.1)', fontSize: 12, lineHeight: 'normal', maxWidth: 'calc(100% - 420px)', overflow: 'hidden', whiteSpace: 'nowrap' }}
            >
              {breadcrumb}
            </div>
          )}

          {boardChrome && (
            <div
              className="absolute z-30 flex items-center"
              style={{ right: 14, top: 14, gap: 6, padding: '5px 8px', borderRadius: 10, background: 'var(--d-surface)', boxShadow: 'var(--d-shadow-s)', border: '1px solid rgba(var(--ov),.12)', lineHeight: 'normal' }}
            >
              <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', color: 'var(--c-94a3b8)', marginRight: 2 }}>BG</span>
              {(
                [
                  { id: 'dark', label: 'Dark', bg: '#0B0D11' },
                  { id: 'slate', label: 'Slate', bg: '#1E293B' },
                  { id: 'light', label: 'Light', bg: '#E2E8F0' },
                  { id: 'green', label: 'Green', bg: '#00B140' },
                ] as const
              ).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  aria-label={`Background ${b.label}`}
                  title={b.label}
                  onClick={() => onChangeTransformOptions?.((prev) => ({ ...prev, backgroundMode: b.id }))}
                  style={swatchStyle(bgMode === b.id, { background: b.bg })}
                />
              ))}
              <span style={{ width: 1, height: 16, background: 'rgba(var(--ov),.14)', margin: '0 2px' }} />
              <button
                type="button"
                aria-label="Background Transparent"
                title="Transparent"
                onClick={() => onChangeTransformOptions?.((prev) => ({ ...prev, backgroundMode: 'checker' }))}
                style={swatchStyle(bgMode === 'checker', {
                  backgroundColor: 'var(--c-1b1f28)',
                  backgroundImage: 'conic-gradient(#3A4150 25%,#1B1F28 0 50%,#3A4150 0 75%,#1B1F28 0)',
                  backgroundSize: '8px 8px',
                })}
              />
              <label
                aria-label="Pick custom background color"
                title="Custom colour"
                style={{
                  ...swatchStyle(bgMode === 'custom', {
                    background: 'conic-gradient(var(--c-ef4444),var(--c-eab308),var(--c-22c55e),var(--c-06b6d4),var(--c-6366f1),var(--c-ec4899),var(--c-ef4444))',
                  }),
                  position: 'relative',
                  overflow: 'hidden',
                  cursor: 'pointer',
                  display: 'block',
                }}
              >
                <input
                  type="color"
                  value={transformOptions.customBgColor}
                  onChange={(e) =>
                    onChangeTransformOptions?.((prev) => ({
                      ...prev,
                      backgroundMode: 'custom',
                      customBgColor: e.target.value,
                    }))
                  }
                  style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
                />
              </label>
              <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 11, color: 'var(--c-e2e8f0)', padding: '3px 7px', background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.14)', borderRadius: 6 }}>
                {BG_HEX[bgMode] ?? transformOptions.customBgColor.toUpperCase()}
              </span>
              <button
                type="button"
                aria-label="Stage tools"
                aria-expanded={toolsOpen}
                title="Stage tools: split, BG image, debug overlays, camera frame, flip, setup pose, zoom, snapshot"
                onClick={() => setToolsOpen((v) => !v)}
                style={{ flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, padding: 0, borderRadius: 6, background: toolsOpen ? 'rgba(var(--acc),.2)' : 'transparent', border: 0, color: toolsOpen ? 'var(--c-fed7aa)' : 'var(--c-94a3b8)', cursor: 'pointer' }}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {children}

          {/* Camera Safe Frame Overlay (9:16 mobile / 16:9 desktop) */}
          {cameraFrame !== 'off' && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-4">
              <div
                style={{
                  aspectRatio: cameraFrame === '9:16' ? '9 / 16' : '16 / 9',
                }}
                className="max-w-full max-h-full h-full w-auto border-2 border-dashed border-[var(--c-fbbf24)]/80 rounded-sm relative shadow-[0_0_0_9999px_rgba(0,0,0,0.22)]"
              >
                <span className="absolute top-1.5 left-2 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-mono text-[var(--c-fcd34d)]">
                  CAM {cameraFrame}
                </span>
              </div>
            </div>
          )}

          {/* Setup Pose Active Indicator */}
          {setupPosePreview && (
            <div style={boardChrome ? { top: 52, left: 14 } : undefined} className="pointer-events-none absolute top-3 left-3 z-20 px-2.5 py-1 rounded bg-[var(--c-f59e0b)]/90 text-[11px] font-semibold text-[var(--c-020617)]">
              SETUP / BIND POSE
            </div>
          )}

          {/* Pan hint */}
          {!boardChrome && <div className="pointer-events-none absolute bottom-3 left-3 z-20 flex items-center gap-1.5 text-[11px] text-[var(--c-cbd5e1)] bg-[var(--c-11141b)]/80 px-2.5 py-1 rounded border border-[rgba(var(--ov),0.1)]">
            <Move className="w-3 h-3" />
            <span>Drag to pan · Scroll to zoom · F Fit · Space Play</span>
          </div>}

          {loading && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-[var(--c-0b0d11)]/80 backdrop-blur-sm">
              <div className="flex flex-col items-center gap-3">
                <div className="w-7 h-7 border-2 border-[var(--c-f97316)] border-t-transparent rounded-full animate-spin" />
                <p className="text-sm text-[var(--c-cbd5e1)]">Decoding & loading skeleton...</p>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
);
