import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Film,
  Grid,
  Image as ImageIcon,
  Layers,
  Video,
  X,
} from 'lucide-react';
import { runBatchAnimationExport } from '../engine/batchRenderer';
import { StudioSlider } from './StudioSlider';
import type {
  BatchExportConfig,
  ExportFormat,
  ExportHistoryItem,
  ExportProgress,
  FramingMode,
  PmaMode,
  SpineAnimationInfo,
  SpineBundleFiles,
  SpineVersionTag,
} from '../types/spine';

interface BatchExportModalProps {
  open: boolean;
  onClose: () => void;
  bundle: SpineBundleFiles;
  animations: SpineAnimationInfo[];
  initialSelected?: string[];
  activeSkin: string | null;
  versionPref: SpineVersionTag;
  pmaMode: PmaMode;
  flipX: boolean;
  flipY: boolean;
  onExportCompleted: (item: ExportHistoryItem) => void;
}

const FORMAT_OPTIONS: Array<{
  id: ExportFormat;
  label: string;
  desc: string;
  icon: React.FC<{ className?: string }>;
}> = [
  {
    id: 'png-zip',
    label: 'PNG Sequence (ZIP)',
    desc: 'Transparent RGBA PNG frame sequence per animation',
    icon: Layers,
  },
  {
    id: 'spritesheet-zip',
    label: 'Sprite Sheet (PNG + JSON)',
    desc: 'Packed sprite sheet atlas with JSON frame metadata',
    icon: Grid,
  },
  {
    id: 'gif-zip',
    label: 'Animated GIF (ZIP)',
    desc: 'Looping GIF files with transparent or solid background',
    icon: ImageIcon,
  },
  {
    id: 'webm-zip',
    label: 'WebM Video (VP9)',
    desc: 'High-bitrate WebM video at the selected frame rate',
    icon: Video,
  },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const BatchExportModal: React.FC<BatchExportModalProps> = ({
  open,
  onClose,
  bundle,
  animations,
  initialSelected,
  activeSkin,
  versionPref,
  pmaMode,
  flipX,
  flipY,
  onExportCompleted,
}) => {
  const [selectedAnims, setSelectedAnims] = useState<string[]>([]);
  const [format, setFormat] = useState<ExportFormat>('png-zip');
  const [fps, setFps] = useState<number>(30);
  const [resolution, setResolution] = useState<number>(512);
  const [paddingPercent, setPaddingPercent] = useState<number>(12);
  const [framingMode, setFramingMode] = useState<FramingMode>('uniform');
  const [transparentBg, setTransparentBg] = useState<boolean>(true);
  const [bgColor, setBgColor] = useState<string>('#0B0D11');

  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [resultItem, setResultItem] = useState<ExportHistoryItem | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedAnims(
        initialSelected && initialSelected.length > 0
          ? initialSelected
          : animations.map((a) => a.name)
      );
      setResultItem(null);
      setErrorMsg(null);
      setProgress(null);
      setPreviewUrl(null);
    }
  }, [open, bundle.id, initialSelected, animations]);

  if (!open) return null;

  const isRunning = Boolean(progress?.active);

  const totalEstimatedFrames = animations
    .filter((a) => selectedAnims.includes(a.name))
    .reduce((acc, a) => acc + Math.max(1, a.duration > 0 ? Math.ceil(a.duration * fps) : 1), 0);

  const toggleAnim = (name: string) => {
    setSelectedAnims((prev) =>
      prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]
    );
  };

  const handleStart = async () => {
    if (selectedAnims.length === 0 || isRunning) return;
    setErrorMsg(null);
    setResultItem(null);

    const controller = new AbortController();
    abortRef.current = controller;

    const config: BatchExportConfig = {
      animations: selectedAnims,
      format,
      fps,
      resolution,
      paddingPercent,
      framingMode,
      transparentBg: format === 'webm-zip' ? false : transparentBg,
      bgColor,
      pmaMode,
      flipX,
      flipY,
    };

    try {
      const item = await runBatchAnimationExport({
        bundle,
        skinName: activeSkin,
        versionPref,
        config,
        onProgress: setProgress,
        onPreviewFrame: setPreviewUrl,
        signal: controller.signal,
      });
      setResultItem(item);
      onExportCompleted(item);

      // Trigger automatic download
      const a = document.createElement('a');
      a.href = item.downloadUrl;
      a.download = item.fileName;
      a.click();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error during export.';
      setErrorMsg(msg);
      setProgress(null);
    } finally {
      abortRef.current = null;
    }
  };

  const handleAbort = () => {
    abortRef.current?.abort();
  };

  const animProgressRatio =
    progress && progress.totalAnimations > 0
      ? ((progress.animationIndex - 1 + progress.currentFrame / Math.max(1, progress.totalFrames)) /
          progress.totalAnimations) *
        100
      : 0;

  return (
    <div
      onDragStart={(e) => e.preventDefault()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 select-none"
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col bg-[#11141B] border border-white/10 rounded-xl shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-white/[0.08]">
          <div>
            <h2 className="text-lg font-semibold text-white">
              Batch Render Animations
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {bundle.name} · Skin: {activeSkin || 'default'} · Spine {bundle.detectedVersion || '4.3'}
            </p>
          </div>
          <button
            type="button"
            disabled={isRunning}
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white hover:bg-white/10 disabled:opacity-30 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08]">
          {/* Left: Animation Selection */}
          <div className="lg:col-span-5 flex flex-col min-h-[260px] max-h-[540px]">
            <div className="flex items-center justify-between px-5 py-3 border-b border-white/[0.06]">
              <span className="text-xs font-semibold text-slate-300">
                Animations ({selectedAnims.length}/{animations.length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => setSelectedAnims(animations.map((a) => a.name))}
                  className="text-xs text-orange-400 hover:text-orange-300 disabled:opacity-40"
                >
                  Select All
                </button>
                <span className="text-slate-600">·</span>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => setSelectedAnims([])}
                  className="text-xs text-slate-400 hover:text-slate-200 disabled:opacity-40"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-white/[0.04]">
              {animations.map((anim) => {
                const checked = selectedAnims.includes(anim.name);
                const frames = Math.max(
                  1,
                  anim.duration > 0 ? Math.ceil(anim.duration * fps) : 1
                );
                return (
                  <label
                    key={anim.name}
                    className={`flex items-center justify-between gap-3 px-5 py-2.5 cursor-pointer hover:bg-white/[0.03] transition-colors ${
                      checked ? 'text-slate-100' : 'text-slate-500'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        disabled={isRunning}
                        checked={checked}
                        onChange={() => toggleAnim(anim.name)}
                        className="w-4 h-4 accent-orange-500 shrink-0"
                      />
                      <span className="text-sm truncate">{anim.name}</span>
                    </div>
                    <span className="text-xs font-mono text-slate-400 shrink-0">
                      {anim.duration.toFixed(2)}s · {frames}f
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="px-5 py-3 border-t border-white/[0.06] bg-[#0B0D11]/50 flex items-center justify-between text-xs text-slate-400">
              <span>Estimated total frames</span>
              <span className="font-mono text-slate-200 font-medium">
                {totalEstimatedFrames} frames
              </span>
            </div>
          </div>

          {/* Right: Export Configuration & Live Progress */}
          <div className="lg:col-span-7 p-5 space-y-5">
            {/* Format Picker */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-2">
                Export Format
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {FORMAT_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = format === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={isRunning}
                      onClick={() => setFormat(opt.id)}
                      className={`flex items-start gap-3 p-3 text-left rounded-lg border transition-colors ${
                        active
                          ? 'bg-orange-500/10 border-orange-500 text-white'
                          : 'bg-[#171B24] border-white/[0.08] text-slate-300 hover:border-white/20'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 mt-0.5 shrink-0 ${
                          active ? 'text-orange-400' : 'text-slate-400'
                        }`}
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold">{opt.label}</p>
                        <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                          {opt.desc}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* FPS + Resolution */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-2">
                  Frame Rate (FPS)
                </label>
                <div className="grid grid-cols-4 gap-1 p-1 bg-[#171B24] border border-white/[0.08] rounded-lg">
                  {[15, 24, 30, 60].map((val) => (
                    <button
                      key={val}
                      type="button"
                      disabled={isRunning}
                      onClick={() => setFps(val)}
                      className={`py-1.5 text-xs font-mono rounded-md transition-colors ${
                        fps === val
                          ? 'bg-orange-500 text-white font-semibold'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {val}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-2">
                  Resolution (px)
                </label>
                <div className="grid grid-cols-4 gap-1 p-1 bg-[#171B24] border border-white/[0.08] rounded-lg">
                  {[512, 768, 1024, 2048].map((val) => (
                    <button
                      key={val}
                      type="button"
                      disabled={isRunning}
                      onClick={() => setResolution(val)}
                      className={`py-1.5 text-xs font-mono rounded-md transition-colors ${
                        resolution === val
                          ? 'bg-orange-500 text-white font-semibold'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {val}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Framing & Padding */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-2">
                  Camera Framing
                </label>
                <div className="grid grid-cols-2 gap-1 p-1 bg-[#171B24] border border-white/[0.08] rounded-lg">
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => setFramingMode('uniform')}
                    className={`py-1.5 px-2 text-xs rounded-md transition-colors truncate ${
                      framingMode === 'uniform'
                        ? 'bg-white/15 text-white font-medium'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Uniform Bounds
                  </button>
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => setFramingMode('per-animation')}
                    className={`py-1.5 px-2 text-xs rounded-md transition-colors truncate ${
                      framingMode === 'per-animation'
                        ? 'bg-white/15 text-white font-medium'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Per Animation
                  </button>
                </div>
              </div>

              <div>
                <StudioSlider
                  variant="spine"
                  label={<span className="font-semibold text-slate-300">Margin Padding</span>}
                  value={paddingPercent}
                  min={0}
                  max={40}
                  step={1}
                  unit="%"
                  disabled={isRunning}
                  onChange={setPaddingPercent}
                />
              </div>
            </div>

            {/* Background Mode */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={isRunning || format === 'webm-zip'}
                    checked={format === 'webm-zip' ? false : transparentBg}
                    onChange={(e) => setTransparentBg(e.target.checked)}
                    className="w-4 h-4 accent-orange-500"
                  />
                  <span>Transparent Background (Alpha)</span>
                </label>
                {format === 'webm-zip' && (
                  <span className="text-[11px] text-slate-400">
                    (WebM uses a solid background)
                  </span>
                )}
              </div>

              {(!transparentBg || format === 'webm-zip') && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400">Background:</span>
                  <input
                    type="color"
                    disabled={isRunning}
                    value={bgColor}
                    onChange={(e) => setBgColor(e.target.value)}
                    className="w-7 h-7 rounded border border-white/10 bg-transparent cursor-pointer"
                  />
                  <span className="text-xs font-mono text-slate-300">{bgColor}</span>
                </div>
              )}
            </div>

            {/* Live Render Progress or Result */}
            {(progress || resultItem || errorMsg) && (
              <div className="p-4 rounded-lg bg-[#0B0D11] border border-white/[0.08] space-y-3">
                {errorMsg ? (
                  <p className="text-xs text-red-400">{errorMsg}</p>
                ) : resultItem ? (
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white truncate">
                          {resultItem.fileName}
                        </p>
                        <p className="text-xs font-mono text-slate-400">
                          {resultItem.animationCount} animations · {formatBytes(resultItem.fileSizeBytes)}
                        </p>
                      </div>
                    </div>
                    <a
                      href={resultItem.downloadUrl}
                      download={resultItem.fileName}
                      className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download ZIP
                    </a>
                  </div>
                ) : (
                  progress && (
                    <div className="flex items-center gap-4">
                      {previewUrl && (
                        <div className="w-16 h-16 rounded-lg checkerboard-bg-sm border border-white/10 overflow-hidden shrink-0">
                          <img
                            src={previewUrl}
                            alt="Rendering frame preview"
                            className="w-full h-full object-contain"
                          />
                        </div>
                      )}
                      <div className="flex-1 min-w-0 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="text-slate-200 truncate">{progress.message}</span>
                          <span className="font-mono text-slate-400 shrink-0">
                            {Math.min(100, Math.round(animProgressRatio))}%
                          </span>
                        </div>
                        <div className="w-full h-2 bg-white/10 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-orange-500 transition-all duration-150"
                            style={{ width: `${Math.min(100, animProgressRatio)}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  )
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-t border-white/[0.08] bg-[#0B0D11]/60">
          <p className="text-xs text-slate-400">
            Processed locally — your files never leave your device.
          </p>
          <div className="flex items-center gap-2.5">
            {isRunning ? (
              <button
                type="button"
                onClick={handleAbort}
                className="px-4 py-2 text-xs font-semibold bg-red-500/20 hover:bg-red-500/30 text-red-300 border border-red-500/30 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Cancel Render
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.06] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={selectedAnims.length === 0}
                  onClick={handleStart}
                  className="flex items-center gap-2 px-5 py-2 text-xs font-semibold bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Film className="w-4 h-4" />
                  Start Export ({selectedAnims.length})
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
