import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import JSZip from 'jszip';
import {
  AlertTriangle,
  Archive,
  Bookmark,
  BoxSelect,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Columns3,
  Crosshair,
  Eye,
  Film,
  FlipHorizontal2,
  FlipVertical2,
  FolderOpen,
  Grid,
  History,
  ImagePlus,
  Layers,
  Lock,
  Maximize2,
  Minus,
  Pause,
  Play,
  Plus,
  Redo2,
  Repeat,
  RotateCcw,
  Save,
  Scissors,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Star,
  Tag,
  Trash2,
  Undo2,
  Unlock,
  Wrench,
} from 'lucide-react';
import {
  AlphaCleanupMode,
  BackdropMode,
  ChannelMode,
  ColorAdjustments,
  DeviceFrameOverlay,
  FrameEditOp,
  LoopMode,
  OverwriteSummary,
  PivotGuideMode,
  PreviewBlendMode,
  ResampleFilter,
  ReviewStatus,
  SavedToolPreset,
  SequenceMeta,
  SizeAdjustments,
  SpineTransformOptions,
  TintBlendMode,
  VfxSequence,
} from '../types/vfx';
import {
  applyPixelPostProcessing,
  createDefaultGradientMap,
  rgbToHex,
} from '../utils/gradientMap';
import {
  ActiveSequenceFramePool,
  DecodedFrameEntry,
  thumbnailCache,
} from '../utils/lruMediaCache';
import { DEFAULT_SEQUENCE_META } from '../utils/qaAnalyzer';
import {
  buildEngineAtlasJson,
  buildGodotSpriteFramesTres,
  buildSpineAtlasText,
  buildSpriteSheetPng,
  computeSequenceTrimBounds,
  computeSingleFrameAlphaBox,
  computeVramBytes,
  exportSequencePreviewVideo,
  formatBytesCompact,
  formatVramEstimate,
  snapToMultipleOf4,
  snapToPow2,
} from '../utils/spineVfxUtils';
import { FrameTimelineEditor } from './FrameTimelineEditor';
import { GradientRemapControl } from './GradientRemapControl';
import { StudioSlider } from '../../components/StudioSlider';

interface PreviewPanelProps {
  isActive?: boolean;
  sequence: VfxSequence | null;
  cacheVersion: number;
  thumbCache?: typeof thumbnailCache;
  hasLiveFsHandle: boolean;
  sequenceMeta?: SequenceMeta;
  availableCollections: string[];
  savedPresets: SavedToolPreset[];
  onUpdateMeta: (seqId: string, patch: Partial<SequenceMeta>) => void;
  onSavePreset: (preset: SavedToolPreset) => void;
  onDeletePreset: (id: string) => void;
  onFocusFolder: (folderPath: string) => void;
  onRequestOverwrite: (
    seq: VfxSequence,
    renderFrames: () => Promise<{ name: string; blob: Blob; frameNumber: number | null }[]>,
    targetSize: { width: number; height: number },
    summary: OverwriteSummary
  ) => void;
  onCreateNewFromSequence: (
    sourceSeq: VfxSequence,
    renderFrames: () => Promise<{ name: string; blob: Blob; frameNumber: number | null }[]>,
    targetSize: { width: number; height: number }
  ) => void;
  onRenameSequenceInline?: (seq: VfxSequence, newName: string) => void;
  /** Library Edit panel mode: only the tools of `toolTab` are shown; the live stage is portaled into `stageHost`. */
  toolsOnly?: boolean;
  toolTab?: EditToolTab;
  stageHost?: HTMLElement | null;
  /** Transport owned by the preview pane (play, fps, loop, background colour or 'transparent', seek). */
  externalPlayback?: ExternalPlayback;
  onEditedChange?: (edited: boolean) => void;
  onFrameInfo?: (frame: number, total: number) => void;
  /** Filled every render with undo / redo / reset so a host header can offer them. */
  actionsRef?: React.MutableRefObject<EditActions | null>;
  onHistoryState?: (canUndo: boolean, canRedo: boolean) => void;
  /** Split-screen look of the Edit panel (Split board): roomier body, icon buttons, backup line. */
  splitLayout?: boolean;
}

export interface EditActions {
  undo: () => void;
  redo: () => void;
  reset: () => void;
  toggleHistory: () => void;
}

export type EditToolTab = 'color' | 'optimize' | 'size' | 'export';
export interface ExternalPlayback {
  playing: boolean;
  fps: number;
  loop: boolean;
  bg: string;
  seek?: { frame: number; nonce: number };
  /** Compare (spec 10): split position in % (left = original, right = edited); null/undefined = off. */
  compare?: number | null;
}

// Board (SeqEdit) styles for the Edit panel tools.
const B_MONO = "'JetBrains Mono', monospace";
const bSection: React.CSSProperties = { borderTop: '1px solid rgba(var(--ov),.08)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 10 };
const bTitle: React.CSSProperties = { fontWeight: 700, fontSize: 13, color: 'var(--c-f1f5f9)' };
const bAccordion: React.CSSProperties = { width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 38, boxSizing: 'border-box', padding: '0 12px', borderRadius: 10, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.08)', fontSize: 12, fontWeight: 600, color: 'var(--c-cbd5e1)' };
const bSegWrap: React.CSSProperties = { display: 'flex', padding: 3, background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.1)', borderRadius: 8 };
const bSeg = (on: boolean): React.CSSProperties => ({ padding: '4px 10px', borderRadius: 6, border: 0, background: on ? 'rgba(var(--acc),.2)' : 'transparent', color: on ? 'var(--c-fed7aa)' : 'var(--c-94a3b8)', fontSize: 12, fontWeight: on ? 700 : 600, textTransform: 'capitalize' });
const bBtn = (on = false): React.CSSProperties => ({ height: 32, padding: '0 10px', borderRadius: 8, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, background: on ? 'rgba(var(--acc),.18)' : 'var(--c-171b24)', border: `1px solid ${on ? 'var(--c-f97316)' : 'rgba(var(--ov),.12)'}`, color: on ? 'var(--c-fed7aa)' : 'var(--c-e2e8f0)', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' });
const bField: React.CSSProperties = { height: 32, boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 6, padding: '0 10px', borderRadius: 8, background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.12)', color: 'var(--c-f1f5f9)', fontSize: 12 };
const bLabel: React.CSSProperties = { fontSize: 12, color: 'var(--c-94a3b8)' };
const warnChip: React.CSSProperties = { padding: '3px 9px', borderRadius: 12, background: 'rgba(245,158,11,.15)', border: '1px solid rgba(245,158,11,.45)', color: 'var(--c-fcd34d)', fontSize: 12, fontWeight: 600 };
const ALPHA_LABELS: Record<AlphaCleanupMode, [string, string]> = {
  none: ['None', 'None (Straight Alpha)'],
  'defringe-white': ['De-fringe White', 'De-fringe White Halo'],
  'defringe-black': ['De-fringe Black', 'De-fringe Black Halo'],
  premultiply: ['Premultiply (PMA)', 'Premultiply Alpha (Spine PMA)'],
};
const fmtDim = (w: number, h: number) => (w > 0 && w === h ? `${w}²` : `${w}×${h}`);
type FrameScanResult = { dupes: number[]; empty: number[]; first: number; last: number };

interface EditorSnapshot {
  label: string;
  color: ColorAdjustments;
  size: SizeAdjustments;
  spine: SpineTransformOptions;
  frameOps: FrameEditOp[];
}

const DEFAULT_COLOR = (): ColorAdjustments => ({
  hue: 0,
  saturation: 100,
  brightness: 100,
  contrast: 100,
  tintColor: '#F97316',
  tintOpacity: 0,
  tintBlendMode: 'tint',
  curves: { shadows: 0, midtones: 0, highlights: 0 },
  gradientMap: createDefaultGradientMap(),
});

const DEFAULT_SPINE = (): SpineTransformOptions => ({
  flipH: false,
  flipV: false,
  reverse: false,
  decimateStep: 1,
  trimBounds: null,
  keepPivotCentered: true,
  alphaCleanup: 'none',
  trimIn: 0,
  trimOut: -1,
});

/** On/off switch at the head of an effect section (spec 9). */
function FxSwitch({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={`${label} on or off`} className={`fx2-switch${on ? ' on' : ''}`} onClick={onToggle}>
      <i />
    </button>
  );
}
type FxSection = 'color' | 'gradient' | 'clean' | 'alpha' | 'size' | 'resample';

const TINT_SWATCHES = ['#EF4444', '#F97316', '#EAB308', '#4ADE80', '#38BDF8', '#8B5CF6', '#EC4899'];

function makeDefaultFrameOps(count: number): FrameEditOp[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `fop_init_${idx}`,
    sourceIndex: idx,
    offsetX: 0,
    offsetY: 0,
  }));
}

function buildCssFilter(c: ColorAdjustments): string {
  const parts: string[] = [];
  if (c.hue !== 0) parts.push(`hue-rotate(${c.hue}deg)`);
  if (c.saturation !== 100) parts.push(`saturate(${c.saturation}%)`);
  if (c.brightness !== 100) parts.push(`brightness(${c.brightness}%)`);
  if (c.contrast !== 100) parts.push(`contrast(${c.contrast}%)`);
  return parts.length > 0 ? parts.join(' ') : 'none';
}

function formatSizeBytes(bytes: number): string {
  if (bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export const PreviewPanel: React.FC<PreviewPanelProps> = ({
  isActive = true,
  sequence,
  cacheVersion,
  hasLiveFsHandle,
  sequenceMeta,
  availableCollections,
  savedPresets,
  onUpdateMeta,
  onSavePreset,
  onDeletePreset,
  onFocusFolder,
  onRequestOverwrite,
  onCreateNewFromSequence,
  onRenameSequenceInline,
  toolsOnly = false,
  toolTab = 'color',
  stageHost = null,
  externalPlayback,
  onEditedChange,
  onFrameInfo,
  actionsRef,
  onHistoryState,
  splitLayout = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageContainerRef = useRef<HTMLDivElement>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const bgFileInputRef = useRef<HTMLInputElement>(null);
  const framePoolRef = useRef<ActiveSequenceFramePool>(new ActiveSequenceFramePool(72));

  // Playback state
  const [isPlaying, setIsPlaying] = useState(true);
  const [playDirection, setPlayDirection] = useState<1 | -1>(1);
  const [fps, setFps] = useState(24);
  const [lowEndSim15, setLowEndSim15] = useState(false);
  const [loopMode, setLoopMode] = useState<LoopMode>('loop');
  const [currentFrame, setCurrentFrame] = useState(0);
  const [decodedEntry, setDecodedEntry] = useState<DecodedFrameEntry | null>(null);
  const [prevDecodedEntry, setPrevDecodedEntry] = useState<DecodedFrameEntry | null>(null);
  const [nextDecodedEntry, setNextDecodedEntry] = useState<DecodedFrameEntry | null>(null);
  const [blendPartnerEntry, setBlendPartnerEntry] = useState<DecodedFrameEntry | null>(null);
  const [frameDecodeError, setFrameDecodeError] = useState<string | null>(null);

  // Viewport inspection state
  const [backdrop, setBackdrop] = useState<BackdropMode>('checker');
  const [customBgImg, setCustomBgImg] = useState<HTMLImageElement | null>(null);
  const [channelMode, setChannelMode] = useState<ChannelMode>('rgb');
  const [blendMode, setBlendMode] = useState<PreviewBlendMode>('normal');
  const [pivotMode, setPivotMode] = useState<PivotGuideMode>('off');
  const [onionSkin, setOnionSkin] = useState(false);
  const [showAlphaBox, setShowAlphaBox] = useState(false);
  const [showPixelGrid, setShowPixelGrid] = useState(false);
  const [deviceFrame, setDeviceFrame] = useState<DeviceFrameOverlay>('off');
  const [showBeforeOriginal, setShowBeforeOriginal] = useState(false);
  const [overbrightWarn, setOverbrightWarn] = useState(false);

  // Zoom & Pan
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isSpaceDown, setIsSpaceDown] = useState(false);
  const dragPanRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );

  // Eyedropper
  const [eyedropperActive, setEyedropperActive] = useState(false);
  const [pickedHex, setPickedHex] = useState<{ hex: string; nonce: number } | null>(null);

  // Collapsible tools & sub-tabs
  const [isToolsOpen, setIsToolsOpen] = useState(false);
  const [showHistoryPopover, setShowHistoryPopover] = useState(false);
  const [showMetaSection, setShowMetaSection] = useState(false);
  const [showTimelineEditor, setShowTimelineEditor] = useState(false);
  const [showCurves, setShowCurves] = useState(false);
  const [showPresets, setShowPresets] = useState(false);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [isTrimComputing, setIsTrimComputing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [isRenamingHeader, setIsRenamingHeader] = useState(false);
  const [headerRenameDraft, setHeaderRenameDraft] = useState('');

  // Editor state + Undo/Redo History
  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 });
  const [color, setColor] = useState<ColorAdjustments>(DEFAULT_COLOR);
  const [spine, setSpine] = useState<SpineTransformOptions>(DEFAULT_SPINE);
  const [size, setSize] = useState<SizeAdjustments>({
    width: 0,
    height: 0,
    scalePercent: 100,
    lockAspect: true,
    pixelated: false,
    resampleFilter: 'lanczos',
    canvasWidth: 0,
    canvasHeight: 0,
    useCustomCanvas: false,
  });
  const [frameOps, setFrameOps] = useState<FrameEditOp[]>([]);
  // Effect switches: turning a section off stashes its values and puts it back to neutral,
  // so it is neither applied, exported nor saved in a preset; turning it on restores them.
  const [fxStash, setFxStash] = useState<Partial<Record<FxSection, unknown>>>({});
  const fxOn = (k: FxSection) => !(k in fxStash);
  /** Size tab: scale the trimmed (or natural) size by a percentage, as the preset buttons always did. */
  const applyScalePct = (pct: number, snapshot: boolean) => {
    const baseW = spine.trimBounds?.width || naturalSize.width || 256;
    const baseH = spine.trimBounds?.height || naturalSize.height || 256;
    const next = { ...size, width: Math.max(8, Math.round((baseW * pct) / 100)), height: Math.max(8, Math.round((baseH * pct) / 100)), scalePercent: pct };
    setSize(next);
    if (snapshot) pushSnapshot(`Scale ${pct}%`, color, next, spine, frameOps);
  };
  const toggleFx = (k: FxSection) => {
    if (k in fxStash) {
      const v = fxStash[k] as never;
      if (k === 'color') setColor((c) => ({ ...c, ...(v as Partial<ColorAdjustments>) }));
      else if (k === 'gradient') setColor((c) => ({ ...c, gradientMap: v }));
      else if (k === 'alpha') setSpine((sp) => ({ ...sp, alphaCleanup: v }));
      else if (k === 'size' || k === 'resample') setSize((sz) => ({ ...sz, ...(v as Partial<SizeAdjustments>) }));
      else if (k === 'clean') setFrameOps(v);
      setFxStash(({ [k]: _drop, ...rest }) => rest);
      return;
    }
    let stash: unknown;
    if (k === 'color') {
      const { gradientMap: _g, ...rest } = color;
      stash = rest;
      const { gradientMap: _n, ...neutral } = DEFAULT_COLOR();
      setColor((c) => ({ ...c, ...neutral }));
    } else if (k === 'gradient') {
      stash = color.gradientMap;
      setColor((c) => ({ ...c, gradientMap: { ...c.gradientMap, enabled: false } }));
    } else if (k === 'alpha') {
      stash = spine.alphaCleanup;
      setSpine((sp) => ({ ...sp, alphaCleanup: 'none' }));
    } else if (k === 'size') {
      stash = { width: size.width, height: size.height, scalePercent: size.scalePercent, useCustomCanvas: size.useCustomCanvas, canvasWidth: size.canvasWidth, canvasHeight: size.canvasHeight };
      setSize((sz) => ({ ...sz, width: spine.trimBounds?.width || naturalSize.width || sz.width, height: spine.trimBounds?.height || naturalSize.height || sz.height, scalePercent: 100, useCustomCanvas: false }));
    } else if (k === 'resample') {
      stash = { resampleFilter: size.resampleFilter, pixelated: size.pixelated };
      setSize((sz) => ({ ...sz, resampleFilter: 'lanczos', pixelated: false }));
    } else {
      stash = frameOps;
      setFrameOps(makeDefaultFrameOps(sequence?.frames.length ?? 0));
    }
    setFxStash((m) => ({ ...m, [k]: stash }));
  };
  const offCls = (k: FxSection) => (fxOn(k) ? undefined : 'fx2-fxoff');

  const [history, setHistory] = useState<EditorSnapshot[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);

  const pushSnapshot = useCallback(
    (
      label: string,
      nextColor: ColorAdjustments,
      nextSize: SizeAdjustments,
      nextSpine: SpineTransformOptions,
      nextOps: FrameEditOp[]
    ) => {
      const snap: EditorSnapshot = {
        label,
        color: JSON.parse(JSON.stringify(nextColor)),
        size: { ...nextSize },
        spine: JSON.parse(JSON.stringify(nextSpine)),
        frameOps: nextOps.map((o) => ({ ...o })),
      };
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIdx + 1);
        const merged = [...sliced, snap].slice(-30);
        setHistoryIdx(merged.length - 1);
        return merged;
      });
    },
    [historyIdx]
  );

  const handleUndo = useCallback(() => {
    if (historyIdx <= 0) return;
    const nextIdx = historyIdx - 1;
    const snap = history[nextIdx];
    if (!snap) return;
    setHistoryIdx(nextIdx);
    setColor(snap.color);
    setSize(snap.size);
    setSpine(snap.spine);
    setFrameOps(snap.frameOps);
  }, [history, historyIdx]);

  const handleRedo = useCallback(() => {
    if (historyIdx >= history.length - 1) return;
    const nextIdx = historyIdx + 1;
    const snap = history[nextIdx];
    if (!snap) return;
    setHistoryIdx(nextIdx);
    setColor(snap.color);
    setSize(snap.size);
    setSpine(snap.spine);
    setFrameOps(snap.frameOps);
  }, [history, historyIdx]);

  // Reset pool & state when selected sequence changes
  useEffect(() => {
    framePoolRef.current.reset();
    setCurrentFrame(0);
    setDecodedEntry(null);
    setPrevDecodedEntry(null);
    setNextDecodedEntry(null);
    setBlendPartnerEntry(null);
    setFrameDecodeError(null);
    setIsPlaying(true);
    setPlayDirection(1);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setShowBeforeOriginal(false);
    setEyedropperActive(false);
    setIsRenamingHeader(false);

    const initColor = DEFAULT_COLOR();
    const initSpine = DEFAULT_SPINE();
    const initW = sequence?.width ?? 0;
    const initH = sequence?.height ?? 0;
    const initSize: SizeAdjustments = {
      width: initW,
      height: initH,
      scalePercent: 100,
      lockAspect: true,
      pixelated: false,
      resampleFilter: 'lanczos',
      canvasWidth: initW,
      canvasHeight: initH,
      useCustomCanvas: false,
    };
    const initOps = makeDefaultFrameOps(sequence?.frames.length ?? 0);

    setColor(initColor);
    setSpine(initSpine);
    setSize(initSize);
    setNaturalSize({ width: initW, height: initH });
    setFrameOps(initOps);
    setHistory([{ label: 'Initial', color: initColor, size: initSize, spine: initSpine, frameOps: initOps }]);
    setHistoryIdx(0);
  }, [sequence?.id, cacheVersion]);

  // Cleanup on unmount
  useEffect(() => {
    const pool = framePoolRef.current;
    return () => pool.reset();
  }, []);

  // Build effective playback frame ops (applying decimation & reverse)
  const playbackOps = useMemo(() => {
    let list = frameOps;
    if (spine.decimateStep === 2 && list.length > 1) {
      list = list.filter((_, i) => i % 2 === 0);
    }
    if (spine.reverse) {
      list = [...list].reverse();
    }
    return list;
  }, [frameOps, spine.decimateStep, spine.reverse]);

  const totalPlayFrames = playbackOps.length;
  const effectiveIn = Math.max(0, Math.min(spine.trimIn, Math.max(0, totalPlayFrames - 1)));
  const effectiveOut =
    spine.trimOut < 0
      ? Math.max(0, totalPlayFrames - 1)
      : Math.max(effectiveIn, Math.min(totalPlayFrames - 1, spine.trimOut));

  useEffect(() => {
    setCurrentFrame((prev) => {
      if (totalPlayFrames === 0) return 0;
      if (prev < effectiveIn) return effectiveIn;
      if (prev > effectiveOut) return effectiveOut;
      return prev;
    });
  }, [totalPlayFrames, effectiveIn, effectiveOut]);

  // Decode current frame + prev/next (for Onion Skin) + blend partner
  useEffect(() => {
    if (!sequence || totalPlayFrames === 0) return;
    let cancelled = false;
    const safeIdx = Math.max(0, Math.min(currentFrame, totalPlayFrames - 1));
    const activeOp = playbackOps[safeIdx];
    if (!activeOp) return;

    const srcFrame = sequence.frames[activeOp.sourceIndex];
    if (!srcFrame) return;

    const pool = framePoolRef.current;

    pool.load(activeOp.sourceIndex, srcFrame).then((entry) => {
      if (cancelled) return;
      if (!entry) {
        setFrameDecodeError(`Corrupted or unreadable image: ${srcFrame.name}`);
        return;
      }
      setFrameDecodeError(null);
      setDecodedEntry(entry);
      if (naturalSize.width === 0 || naturalSize.height === 0) {
        setNaturalSize({ width: entry.width, height: entry.height });
        setSize((prev) =>
          prev.width === 0
            ? {
                ...prev,
                width: entry.width,
                height: entry.height,
                canvasWidth: entry.width,
                canvasHeight: entry.height,
              }
            : prev
        );
      }
    });

    // Blend partner if interpolated frame
    if (activeOp.blendWithIndex !== undefined && sequence.frames[activeOp.blendWithIndex]) {
      pool.load(activeOp.blendWithIndex, sequence.frames[activeOp.blendWithIndex]).then((bEntry) => {
        if (!cancelled) setBlendPartnerEntry(bEntry);
      });
    } else {
      setBlendPartnerEntry(null);
    }

    // Onion skin neighbors + prefetch next 2 frames
    const prevIdx = safeIdx > effectiveIn ? safeIdx - 1 : effectiveOut;
    const nextIdx = safeIdx < effectiveOut ? safeIdx + 1 : effectiveIn;
    const prevOp = playbackOps[prevIdx];
    const nextOp = playbackOps[nextIdx];

    if (onionSkin && prevOp && sequence.frames[prevOp.sourceIndex]) {
      pool.load(prevOp.sourceIndex, sequence.frames[prevOp.sourceIndex]).then((e) => {
        if (!cancelled) setPrevDecodedEntry(e);
      });
    } else {
      setPrevDecodedEntry(null);
    }

    if (nextOp && sequence.frames[nextOp.sourceIndex]) {
      pool.load(nextOp.sourceIndex, sequence.frames[nextOp.sourceIndex]).then((e) => {
        if (!cancelled && onionSkin) setNextDecodedEntry(e);
      });
    } else {
      setNextDecodedEntry(null);
    }

    return () => {
      cancelled = true;
    };
  }, [
    sequence,
    currentFrame,
    playbackOps,
    totalPlayFrames,
    effectiveIn,
    effectiveOut,
    onionSkin,
    naturalSize.width,
    naturalSize.height,
  ]);

  // Playback timer
  const effectiveFps = lowEndSim15 ? 15 : fps;
  useEffect(() => {
    if (!isActive || !isPlaying || totalPlayFrames <= 1) return;
    const intervalMs = Math.max(16, Math.round(1000 / Math.max(1, effectiveFps)));
    const id = window.setInterval(() => {
      setCurrentFrame((prev) => {
        const next = prev + playDirection;
        if (next > effectiveOut) {
          if (loopMode === 'pingpong') {
            setPlayDirection(-1);
            return Math.max(effectiveIn, effectiveOut - 1);
          }
          if (loopMode === 'once') {
            setIsPlaying(false);
            return effectiveOut;
          }
          return effectiveIn;
        }
        if (next < effectiveIn) {
          if (loopMode === 'pingpong') {
            setPlayDirection(1);
            return Math.min(effectiveOut, effectiveIn + 1);
          }
          if (loopMode === 'once') {
            setIsPlaying(false);
            return effectiveIn;
          }
          return effectiveOut;
        }
        return next;
      });
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [isActive, isPlaying, effectiveFps, totalPlayFrames, effectiveIn, effectiveOut, playDirection, loopMode]);

  // Fit to Content (auto zoom to real alpha bounds of current frame)
  const handleFitToContent = useCallback(() => {
    if (!decodedEntry) return;
    const box = computeSingleFrameAlphaBox(
      decodedEntry.bitmap,
      decodedEntry.width,
      decodedEntry.height
    );
    if (!box) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const targetZoom = Math.max(
      1,
      Math.min(8, Math.min(decodedEntry.width / box.width, decodedEntry.height / box.height) * 0.85)
    );
    setZoom(Number(targetZoom.toFixed(2)));
    setPan({ x: 0, y: 0 });
  }, [decodedEntry]);

  // Keyboard shortcuts (Space, Arrows, ,/., J/K/L, Home/End, O/B/P/R, \, Ctrl+Z/Y)
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (e.key === ' ') {
        e.preventDefault();
        setIsSpaceDown(true);
        if (!e.repeat) setIsPlaying((p) => !p);
      } else if (e.key === 'ArrowRight' || e.key === '.') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentFrame((f) => (f >= effectiveOut ? effectiveIn : f + 1));
      } else if (e.key === 'ArrowLeft' || e.key === ',') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentFrame((f) => (f <= effectiveIn ? effectiveOut : f - 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentFrame(effectiveIn);
      } else if (e.key === 'End') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentFrame(effectiveOut);
      } else if (e.key.toLowerCase() === 'j') {
        setPlayDirection(-1);
        setIsPlaying(true);
      } else if (e.key.toLowerCase() === 'k') {
        setIsPlaying(false);
      } else if (e.key.toLowerCase() === 'l') {
        setPlayDirection(1);
        setIsPlaying(true);
      } else if (e.key.toLowerCase() === 'o') {
        setOnionSkin((v) => !v);
      } else if (e.key.toLowerCase() === 'b') {
        setShowAlphaBox((v) => !v);
      } else if (e.key.toLowerCase() === 'p') {
        setShowPixelGrid((v) => !v);
      } else if (e.key.toLowerCase() === 'r') {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      } else if (e.key === '\\') {
        setShowBeforeOriginal(true);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') setIsSpaceDown(false);
      if (e.key === '\\') setShowBeforeOriginal(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [isActive, effectiveIn, effectiveOut, handleUndo, handleRedo]);

  // Core frame renderer (used both by live preview and export/overwrite)
  const renderEntryToOffscreen = useCallback(
    (
      entry: DecodedFrameEntry,
      partner: DecodedFrameEntry | null,
      offsetX: number,
      offsetY: number,
      bypassEdits: boolean
    ): { canvas: HTMLCanvasElement; overbrightRatio: number } => {
      let off = offscreenRef.current;
      if (!off) {
        off = document.createElement('canvas');
        offscreenRef.current = off;
      }

      const tb = !bypassEdits ? spine.trimBounds : null;
      const sx = tb ? tb.x : 0;
      const sy = tb ? tb.y : 0;
      const sw = tb ? tb.width : entry.width;
      const sh = tb ? tb.height : entry.height;

      const drawW = !bypassEdits && size.width > 0 ? size.width : sw;
      const drawH = !bypassEdits && size.height > 0 ? size.height : sh;
      const outW = !bypassEdits && size.useCustomCanvas && size.canvasWidth > 0 ? size.canvasWidth : drawW;
      const outH =
        !bypassEdits && size.useCustomCanvas && size.canvasHeight > 0 ? size.canvasHeight : drawH;

      off.width = Math.max(1, outW);
      off.height = Math.max(1, outH);
      const ctx = off.getContext('2d', { willReadFrequently: true });
      if (!ctx) return { canvas: off, overbrightRatio: 0 };

      ctx.clearRect(0, 0, outW, outH);
      const useNearest = !bypassEdits && (size.pixelated || size.resampleFilter === 'nearest');
      ctx.imageSmoothingEnabled = !useNearest;
      if (!useNearest) ctx.imageSmoothingQuality = 'high';

      ctx.save();
      if (!bypassEdits) {
        ctx.filter = buildCssFilter(color);
      }

      const dx = Math.round((outW - drawW) / 2) + (bypassEdits ? 0 : offsetX);
      const dy = Math.round((outH - drawH) / 2) + (bypassEdits ? 0 : offsetY);

      ctx.translate(outW / 2, outH / 2);
      if (!bypassEdits) {
        ctx.scale(spine.flipH ? -1 : 1, spine.flipV ? -1 : 1);
      }
      ctx.translate(-outW / 2, -outH / 2);

      ctx.drawImage(entry.bitmap, sx, sy, sw, sh, dx, dy, drawW, drawH);

      if (!bypassEdits && partner) {
        ctx.globalAlpha = 0.5;
        ctx.drawImage(partner.bitmap, sx, sy, sw, sh, dx, dy, drawW, drawH);
        ctx.globalAlpha = 1;
      }

      ctx.filter = 'none';
      ctx.restore();

      // Tint overlay
      if (!bypassEdits && color.tintOpacity > 0) {
        const temp = document.createElement('canvas');
        temp.width = outW;
        temp.height = outH;
        const tctx = temp.getContext('2d');
        if (tctx) {
          tctx.drawImage(off, 0, 0);
          tctx.globalCompositeOperation = 'source-atop';
          tctx.fillStyle = color.tintColor;
          tctx.fillRect(0, 0, outW, outH);

          ctx.save();
          ctx.globalAlpha = color.tintOpacity / 100;
          if (color.tintBlendMode === 'multiply') ctx.globalCompositeOperation = 'multiply';
          else if (color.tintBlendMode === 'screen') ctx.globalCompositeOperation = 'screen';
          else ctx.globalCompositeOperation = 'source-atop';
          ctx.drawImage(temp, 0, 0);
          ctx.restore();
        }
      }

      let overbrightRatio = 0;
      if (!bypassEdits) {
        const res = applyPixelPostProcessing(ctx, outW, outH, {
          curves: color.curves,
          gradientMap: color.gradientMap,
          alphaCleanup: spine.alphaCleanup,
        });
        overbrightRatio = res.overbrightRatio;
      }

      // Alpha channel inspection view
      if (channelMode === 'alpha') {
        const img = ctx.getImageData(0, 0, outW, outH);
        const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          const a = d[i + 3];
          d[i] = a;
          d[i + 1] = a;
          d[i + 2] = a;
          d[i + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
      }

      return { canvas: off, overbrightRatio };
    },
    [color, size, spine, channelMode]
  );

  // Main live Canvas render loop
  const bgOverride = toolsOnly && externalPlayback?.bg.startsWith('#') ? externalPlayback.bg : null;
  const cmpPos = toolsOnly ? externalPlayback?.compare ?? null : null;
  const cmpCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [stageTick, setStageTick] = useState(0);
  useEffect(() => {
    const el = stageContainerRef.current;
    if (!toolsOnly || !stageHost || !el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setStageTick((t) => t + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, [toolsOnly, stageHost]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = stageContainerRef.current;
    if (!canvas || !container) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = container.getBoundingClientRect();
    const cssW = Math.max(240, Math.floor(rect.width));
    const cssH = Math.max(200, Math.floor(rect.height));

    if (canvas.width !== Math.floor(cssW * dpr) || canvas.height !== Math.floor(cssH * dpr)) {
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // 1. Draw Backdrop
    if (bgOverride) {
      ctx.fillStyle = bgOverride;
      ctx.fillRect(0, 0, cssW, cssH);
    } else if (backdrop === 'black') {
      ctx.fillStyle = '#07080B';
      ctx.fillRect(0, 0, cssW, cssH);
    } else if (backdrop === 'white') {
      ctx.fillStyle = '#F3F4F6';
      ctx.fillRect(0, 0, cssW, cssH);
    } else if (backdrop === 'gray') {
      ctx.fillStyle = '#4B5563';
      ctx.fillRect(0, 0, cssW, cssH);
    } else if (backdrop === 'green') {
      ctx.fillStyle = '#15803D';
      ctx.fillRect(0, 0, cssW, cssH);
    } else if (backdrop === 'custom' && customBgImg) {
      const s = Math.max(cssW / customBgImg.naturalWidth, cssH / customBgImg.naturalHeight);
      const bw = customBgImg.naturalWidth * s;
      const bh = customBgImg.naturalHeight * s;
      ctx.drawImage(customBgImg, (cssW - bw) / 2, (cssH - bh) / 2, bw, bh);
    } else if (backdrop === 'split') {
      const third = cssW / 3;
      ctx.fillStyle = '#07080B';
      ctx.fillRect(0, 0, third, cssH);
      ctx.fillStyle = '#E5E7EB';
      ctx.fillRect(third, 0, third, cssH);
      if (customBgImg) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(third * 2, 0, third, cssH);
        ctx.clip();
        const s = Math.max(cssW / customBgImg.naturalWidth, cssH / customBgImg.naturalHeight);
        ctx.drawImage(
          customBgImg,
          (cssW - customBgImg.naturalWidth * s) / 2,
          (cssH - customBgImg.naturalHeight * s) / 2,
          customBgImg.naturalWidth * s,
          customBgImg.naturalHeight * s
        );
        ctx.restore();
      } else {
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(third * 2, 0, third, cssH);
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(third, 0);
      ctx.lineTo(third, cssH);
      ctx.moveTo(third * 2, 0);
      ctx.lineTo(third * 2, cssH);
      ctx.stroke();
    }

    if (!decodedEntry) return;

    const activeOp = playbackOps[Math.max(0, Math.min(currentFrame, playbackOps.length - 1))];
    const { canvas: processed, overbrightRatio } = renderEntryToOffscreen(
      decodedEntry,
      blendPartnerEntry,
      activeOp?.offsetX ?? 0,
      activeOp?.offsetY ?? 0,
      showBeforeOriginal
    );

    setOverbrightWarn(blendMode === 'additive' && overbrightRatio > 0.22);

    const pad = 26;
    const baseScale = Math.min(
      (cssW - pad * 2) / Math.max(1, processed.width),
      (cssH - pad * 2) / Math.max(1, processed.height)
    );
    const finalScale = baseScale * zoom;
    const drawW = processed.width * finalScale;
    const drawH = processed.height * finalScale;
    const drawX = (cssW - drawW) / 2 + pan.x;
    const drawY = (cssH - drawH) / 2 + pan.y;

    ctx.imageSmoothingEnabled = !(size.pixelated || size.resampleFilter === 'nearest' || zoom >= 3.5);

    // 2. Onion Skin (prev = cyan, next = magenta)
    if (onionSkin && !showBeforeOriginal) {
      if (prevDecodedEntry) {
        ctx.save();
        ctx.globalAlpha = 0.25;
        ctx.filter = 'sepia(1) hue-rotate(155deg) saturate(3)';
        ctx.drawImage(prevDecodedEntry.bitmap, drawX, drawY, drawW, drawH);
        ctx.restore();
      }
      if (nextDecodedEntry) {
        ctx.save();
        ctx.globalAlpha = 0.25;
        ctx.filter = 'sepia(1) hue-rotate(285deg) saturate(3)';
        ctx.drawImage(nextDecodedEntry.bitmap, drawX, drawY, drawW, drawH);
        ctx.restore();
      }
    }

    // 3. Draw FX Frame (respecting Blend Mode)
    ctx.save();
    if (blendMode === 'additive') ctx.globalCompositeOperation = 'lighter';
    else if (blendMode === 'screen') ctx.globalCompositeOperation = 'screen';
    if (cmpPos != null && !showBeforeOriginal) {
      // Keep the edited frame before the shared offscreen canvas is reused for the original.
      const copy = cmpCanvasRef.current ?? (cmpCanvasRef.current = document.createElement('canvas'));
      copy.width = processed.width;
      copy.height = processed.height;
      copy.getContext('2d')!.drawImage(processed, 0, 0);
      const { canvas: orig } = renderEntryToOffscreen(decodedEntry, null, 0, 0, true);
      const os = Math.min((cssW - pad * 2) / Math.max(1, orig.width), (cssH - pad * 2) / Math.max(1, orig.height)) * zoom;
      const ow = orig.width * os;
      const oh = orig.height * os;
      const cut = (cssW * cmpPos) / 100;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, cut, cssH);
      ctx.clip();
      ctx.drawImage(orig, (cssW - ow) / 2 + pan.x, (cssH - oh) / 2 + pan.y, ow, oh);
      ctx.restore();
      ctx.beginPath();
      ctx.rect(cut, 0, cssW - cut, cssH);
      ctx.clip();
      ctx.drawImage(copy, drawX, drawY, drawW, drawH);
    } else {
      ctx.drawImage(processed, drawX, drawY, drawW, drawH);
    }
    ctx.restore();

    // 4. Pixel Grid when zoomed >= 4x or toggled
    if (showPixelGrid && finalScale >= 4) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 0.75;
      for (let x = 0; x <= processed.width; x++) {
        const px = drawX + x * finalScale;
        if (px >= 0 && px <= cssW) {
          ctx.beginPath();
          ctx.moveTo(px, Math.max(0, drawY));
          ctx.lineTo(px, Math.min(cssH, drawY + drawH));
          ctx.stroke();
        }
      }
      for (let y = 0; y <= processed.height; y++) {
        const py = drawY + y * finalScale;
        if (py >= 0 && py <= cssH) {
          ctx.beginPath();
          ctx.moveTo(Math.max(0, drawX), py);
          ctx.lineTo(Math.min(cssW, drawX + drawW), py);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 5. Alpha Bounding Box Overlay
    if (showAlphaBox) {
      const alphaBox = computeSingleFrameAlphaBox(
        decodedEntry.bitmap,
        decodedEntry.width,
        decodedEntry.height
      );
      ctx.save();
      // Full canvas outer border
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(drawX, drawY, drawW, drawH);

      if (alphaBox) {
        const ax = drawX + (alphaBox.x / decodedEntry.width) * drawW;
        const ay = drawY + (alphaBox.y / decodedEntry.height) * drawH;
        const aw = (alphaBox.width / decodedEntry.width) * drawW;
        const ah = (alphaBox.height / decodedEntry.height) * drawH;
        ctx.setLineDash([]);
        ctx.strokeStyle = '#38BDF8';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(ax, ay, aw, ah);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
        ctx.fillRect(ax, Math.max(2, ay - 16), 116, 15);
        ctx.fillStyle = '#7DD3FC';
        ctx.font = '10px monospace';
        ctx.fillText(`Alpha ${alphaBox.width}×${alphaBox.height}`, ax + 4, Math.max(12, ay - 5));
      }
      ctx.restore();
    }

    // 6. Spine Pivot Crosshair
    if (pivotMode !== 'off') {
      const cx = drawX + drawW / 2;
      const cy = pivotMode === 'bottom' ? drawY + drawH : drawY + drawH / 2;
      ctx.save();
      ctx.strokeStyle = 'rgba(249,115,22, 0.7)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(cx, 0);
      ctx.lineTo(cx, cssH);
      ctx.moveTo(0, cy);
      ctx.lineTo(cssW, cy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#F97316';
      ctx.beginPath();
      ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 7. Device Camera Safe Frame Overlay (9:16 mobile / 16:9 desktop)
    if (deviceFrame !== 'off') {
      const aspect = deviceFrame === '9:16' ? 9 / 16 : 16 / 9;
      let fw = cssW - 24;
      let fh = fw / aspect;
      if (fh > cssH - 24) {
        fh = cssH - 24;
        fw = fh * aspect;
      }
      const fx = (cssW - fw) / 2;
      const fy = (cssH - fh) / 2;
      ctx.save();
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.7)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(fx, fy, fw, fh);
      ctx.fillStyle = 'rgba(250, 204, 21, 0.85)';
      ctx.font = '10px monospace';
      ctx.fillText(`CAM ${deviceFrame}`, fx + 6, fy + 13);
      ctx.restore();
    }
  }, [
    decodedEntry,
    prevDecodedEntry,
    nextDecodedEntry,
    blendPartnerEntry,
    playbackOps,
    currentFrame,
    backdrop,
    customBgImg,
    blendMode,
    onionSkin,
    showAlphaBox,
    showPixelGrid,
    pivotMode,
    deviceFrame,
    zoom,
    pan,
    size.pixelated,
    size.resampleFilter,
    showBeforeOriginal,
    renderEntryToOffscreen,
    bgOverride,
    stageTick,
    stageHost,
    cmpPos,
  ]);

  // Canvas interactions: Wheel Zoom, Space/Middle Pan, Eyedropper sample
  const handleStageWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setZoom((z) => Math.max(0.25, Math.min(16, Number((z * factor).toFixed(2)))));
  };

  const handleStageMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (eyedropperActive && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const dpr = canvasRef.current.width / Math.max(1, rect.width);
      const px = Math.floor((e.clientX - rect.left) * dpr);
      const py = Math.floor((e.clientY - rect.top) * dpr);
      const ctx = canvasRef.current.getContext('2d');
      if (ctx) {
        const pixel = ctx.getImageData(px, py, 1, 1).data;
        setPickedHex({ hex: rgbToHex(pixel[0], pixel[1], pixel[2]), nonce: Date.now() });
        setEyedropperActive(false);
      }
      return;
    }

    if (e.button === 1 || isSpaceDown || zoom > 1) {
      dragPanRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        origX: pan.x,
        origY: pan.y,
      };
    }
  };

  const handleStageMouseMove = (e: React.MouseEvent) => {
    if (!dragPanRef.current) return;
    setPan({
      x: dragPanRef.current.origX + (e.clientX - dragPanRef.current.startX),
      y: dragPanRef.current.origY + (e.clientY - dragPanRef.current.startY),
    });
  };

  const handleStageMouseUp = () => {
    dragPanRef.current = null;
  };

  const handleBgUpload = (file: File) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setCustomBgImg(img);
      setBackdrop('custom');
    };
    img.src = url;
  };

  // Render all output frames for Overwrite / Save as New / Exports
  const renderAllProcessedFrames = useCallback(async () => {
    if (!sequence || playbackOps.length === 0) return [];
    const results: { name: string; blob: Blob; frameNumber: number | null }[] = [];
    const pool = framePoolRef.current;

    for (let i = 0; i < playbackOps.length; i++) {
      const op = playbackOps[i];
      const srcFrame = sequence.frames[op.sourceIndex];
      if (!srcFrame) continue;
      const entry = await pool.load(op.sourceIndex, srcFrame);
      if (!entry) continue;
      let partner: DecodedFrameEntry | null = null;
      if (op.blendWithIndex !== undefined && sequence.frames[op.blendWithIndex]) {
        partner = await pool.load(op.blendWithIndex, sequence.frames[op.blendWithIndex]);
      }

      const { canvas: off } = renderEntryToOffscreen(entry, partner, op.offsetX, op.offsetY, false);
      const blob = await new Promise<Blob | null>((resolve) =>
        off.toBlob((b) => resolve(b), 'image/png')
      );
      if (blob) {
        const num = i + 1;
        const pad = Math.max(sequence.padding || 4, String(playbackOps.length).length);
        const name =
          playbackOps.length === 1
            ? `${sequence.stem}.png`
            : `${sequence.stem}${sequence.separator || '_'}${String(num).padStart(pad, '0')}${
                sequence.tailSuffix || ''
              }.png`;
        results.push({ name, blob, frameNumber: num });
      }
    }
    return results;
  }, [sequence, playbackOps, renderEntryToOffscreen]);

  const finalOutW = size.useCustomCanvas && size.canvasWidth > 0 ? size.canvasWidth : size.width || naturalSize.width;
  const finalOutH = size.useCustomCanvas && size.canvasHeight > 0 ? size.canvasHeight : size.height || naturalSize.height;

  const hasEdits = useMemo(() => {
    const colorChanged =
      color.hue !== 0 ||
      color.saturation !== 100 ||
      color.brightness !== 100 ||
      color.contrast !== 100 ||
      color.tintOpacity > 0 ||
      color.curves.shadows !== 0 ||
      color.curves.midtones !== 0 ||
      color.curves.highlights !== 0 ||
      (color.gradientMap.enabled && color.gradientMap.strength > 0);
    const sizeChanged =
      (naturalSize.width > 0 && finalOutW !== naturalSize.width) ||
      (naturalSize.height > 0 && finalOutH !== naturalSize.height);
    const spineChanged =
      spine.flipH ||
      spine.flipV ||
      spine.reverse ||
      spine.decimateStep !== 1 ||
      spine.trimBounds !== null ||
      spine.alphaCleanup !== 'none' ||
      (sequence ? frameOps.length !== sequence.frames.length : false) ||
      frameOps.some((o, idx) => o.sourceIndex !== idx || o.blendWithIndex !== undefined || o.offsetX !== 0 || o.offsetY !== 0);
    return colorChanged || sizeChanged || spineChanged;
  }, [color, naturalSize, finalOutW, finalOutH, spine, frameOps, sequence]);

  useEffect(() => {
    onEditedChange?.(hasEdits);
  }, [hasEdits, onEditedChange]);
  const extPlaying = externalPlayback?.playing;
  const extFps = externalPlayback?.fps;
  const extLoop = externalPlayback?.loop;
  useEffect(() => {
    if (extPlaying === undefined) return;
    setIsPlaying(extPlaying);
    setFps(Math.max(1, Math.round(extFps ?? 24)));
    setLoopMode(extLoop ? 'loop' : 'once');
  }, [extPlaying, extFps, extLoop]);
  const seekNonce = externalPlayback?.seek?.nonce;
  useEffect(() => {
    const sk = externalPlayback?.seek;
    if (!sk) return;
    setCurrentFrame(Math.max(0, Math.min(sk.frame, Math.max(0, totalPlayFrames - 1))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seekNonce]);
  useEffect(() => {
    onFrameInfo?.(currentFrame, totalPlayFrames);
  }, [currentFrame, totalPlayFrames, onFrameInfo]);
  const showTab = (t: EditToolTab) => !toolsOnly || toolTab === t;
  const [frameScan, setFrameScan] = useState<FrameScanResult | 'scanning' | null>(null);
  // Library sequences often have no sizeBytes: read the real file sizes once (for "Result vs original").
  const [diskBytes, setDiskBytes] = useState(0);
  useEffect(() => {
    setDiskBytes(0);
    if (!toolsOnly || !sequence || sequence.frames.some((f) => (f.sizeBytes ?? 0) > 0)) return;
    let cancelled = false;
    void (async () => {
      let sum = 0;
      for (const f of sequence.frames) {
        try {
          const file = f.file ?? (await f.fileHandle?.getFile());
          sum += file?.size ?? 0;
        } catch {
          /* unreadable frame */
        }
        if (cancelled) return;
      }
      if (!cancelled) setDiskBytes(sum);
    })();
    return () => {
      cancelled = true;
    };
  }, [sequence, toolsOnly, cacheVersion]);
  useEffect(() => {
    onHistoryState?.(historyIdx > 0, historyIdx < history.length - 1);
  }, [historyIdx, history.length, onHistoryState]);
  useEffect(() => setFrameScan(null), [sequence?.id, cacheVersion]);

  const handleResetAllTools = () => {
    const nextColor = DEFAULT_COLOR();
    const nextSpine = DEFAULT_SPINE();
    const nextSize: SizeAdjustments = {
      width: naturalSize.width,
      height: naturalSize.height,
      scalePercent: 100,
      lockAspect: true,
      pixelated: false,
      resampleFilter: 'lanczos',
      canvasWidth: naturalSize.width,
      canvasHeight: naturalSize.height,
      useCustomCanvas: false,
    };
    const nextOps = makeDefaultFrameOps(sequence?.frames.length ?? 0);
    setColor(nextColor);
    setSpine(nextSpine);
    setSize(nextSize);
    setFrameOps(nextOps);
    pushSnapshot('Reset All Tools', nextColor, nextSize, nextSpine, nextOps);
  };

  const handleAutoTrim = async () => {
    if (!sequence) return;
    setIsTrimComputing(true);
    try {
      const tb = await computeSequenceTrimBounds(sequence, spine.keepPivotCentered, 2);
      if (!tb) return;
      const nextSpine = { ...spine, trimBounds: tb };
      const nextSize: SizeAdjustments = {
        ...size,
        width: tb.width,
        height: tb.height,
        scalePercent: 100,
        canvasWidth: tb.width,
        canvasHeight: tb.height,
      };
      setSpine(nextSpine);
      setSize(nextSize);
      pushSnapshot(`Auto-Trim (${tb.width}×${tb.height})`, color, nextSize, nextSpine, frameOps);
    } finally {
      setIsTrimComputing(false);
    }
  };

  const handleTriggerOverwrite = () => {
    if (!sequence) return;
    const actions: string[] = [];
    if (spine.trimBounds) actions.push(`Auto-Trim (-${spine.trimBounds.savedPercent}%)`);
    if (finalOutW !== naturalSize.width || finalOutH !== naturalSize.height) {
      actions.push(`Resize ${finalOutW}×${finalOutH}`);
    }
    if (color.gradientMap.enabled && color.gradientMap.strength > 0) actions.push('Gradient Remap');
    if (color.tintOpacity > 0 || color.hue !== 0 || color.saturation !== 100) actions.push('Color Grade');
    if (spine.alphaCleanup !== 'none') actions.push(`Alpha: ${spine.alphaCleanup}`);
    if (spine.flipH) actions.push('Flip H');
    if (spine.flipV) actions.push('Flip V');
    if (spine.reverse) actions.push('Reverse');
    if (spine.decimateStep === 2) actions.push('Halve FPS');

    const summary: OverwriteSummary = {
      sequenceName: sequence.name,
      folderName: sequence.groupName,
      frameCountBefore: sequence.frames.length,
      frameCountAfter: playbackOps.length,
      oldWidth: naturalSize.width || sequence.width || finalOutW,
      oldHeight: naturalSize.height || sequence.height || finalOutH,
      newWidth: finalOutW,
      newHeight: finalOutH,
      vramBeforeBytes: computeVramBytes(
        sequence.frames.length,
        naturalSize.width || sequence.width || 0,
        naturalSize.height || sequence.height || 0
      ),
      vramAfterBytes: computeVramBytes(playbackOps.length, finalOutW, finalOutH),
      actions: actions.length > 0 ? actions : ['Re-encode PNG sequence'],
      willBackupToDisk: hasLiveFsHandle,
    };

    onRequestOverwrite(
      sequence,
      renderAllProcessedFrames,
      { width: finalOutW, height: finalOutH },
      summary
    );
  };

  const handleExportEngineAtlasPack = async () => {
    if (!sequence) return;
    setIsExporting(true);
    setExportNote('Packing Spine / Unity / Godot Atlas...');
    try {
      const frames = await renderAllProcessedFrames();
      const sheet = await buildSpriteSheetPng(frames, finalOutW, finalOutH);
      if (!sheet) return;

      const sheetName = `${sequence.name}_sheet.png`;
      const frameNames = frames.map((f) => f.name);
      const spineAtlas = buildSpineAtlasText(
        sheetName,
        sequence.name,
        frameNames,
        sheet.cols,
        finalOutW,
        finalOutH,
        sheet.width,
        sheet.height
      );
      const engineJson = buildEngineAtlasJson(
        sheetName,
        sequence.name,
        frameNames,
        sheet.cols,
        finalOutW,
        finalOutH,
        sheet.width,
        sheet.height,
        fps
      );
      const godotTres = buildGodotSpriteFramesTres(
        sheetName,
        sequence.name,
        frames.length,
        sheet.cols,
        finalOutW,
        finalOutH,
        fps
      );

      const zip = new JSZip();
      zip.file(sheetName, sheet.blob);
      zip.file(`${sequence.name}.atlas`, spineAtlas);
      zip.file(`${sequence.name}_atlas.json`, engineJson);
      zip.file(`${sequence.name}_godot.tres`, godotTres);

      const zipBlob = await zip.generateAsync({ type: 'blob' });
      triggerDownload(zipBlob, `${sequence.name}_engine_atlas.zip`);
      setExportNote(`Exported ${sheet.cols}×${sheet.rows} atlas pack!`);
      window.setTimeout(() => setExportNote(null), 2600);
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportVideo = async () => {
    if (!sequence) return;
    setIsExporting(true);
    setExportNote('Recording black-BG preview video...');
    try {
      const frames = await renderAllProcessedFrames();
      const vid = await exportSequencePreviewVideo(frames, finalOutW, finalOutH, fps, 2);
      if (!vid) {
        setExportNote('Video recording unsupported in this browser.');
        return;
      }
      triggerDownload(vid.blob, `${sequence.name}_preview.${vid.extension}`);
      setExportNote(`Saved ${sequence.name}_preview.${vid.extension}`);
      window.setTimeout(() => setExportNote(null), 2600);
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadFramesZip = async () => {
    if (!sequence) return;
    setIsExporting(true);
    setExportNote('Zipping PNG frames...');
    try {
      const frames = await renderAllProcessedFrames();
      const zip = new JSZip();
      for (const f of frames) zip.file(f.name, f.blob);
      const blob = await zip.generateAsync({ type: 'blob' });
      triggerDownload(blob, `${sequence.name}_${frames.length}f.zip`);
      setExportNote(`Downloaded ${frames.length} PNG frames`);
      window.setTimeout(() => setExportNote(null), 2400);
    } finally {
      setIsExporting(false);
    }
  };

  if (!sequence) {
    return (
      <aside className="w-full h-full bg-[var(--c-0f1218)] border-l border-[var(--c-1f242e)] flex items-center justify-center p-6 text-center text-[var(--c-6f7889)]">
        <div>
          <Layers className="w-9 h-9 mx-auto mb-2.5 text-[var(--c-363e4f)]" />
          <p className="text-xs font-medium text-[var(--c-c8d0df)]">Select a VFX sequence to inspect</p>
        </div>
      </aside>
    );
  }

  const meta = sequenceMeta || DEFAULT_SEQUENCE_META;
  const totalBytes = sequence.frames.reduce((acc, f) => acc + (f.sizeBytes ?? 0), 0) || diskBytes;
  const currentOp = playbackOps[Math.max(0, Math.min(currentFrame, playbackOps.length - 1))];
  const currentFileName =
    (currentOp && sequence.frames[currentOp.sourceIndex]?.name) || sequence.frames[0]?.name || '';
  const origVram = computeVramBytes(
    sequence.frames.length,
    naturalSize.width || sequence.width || 0,
    naturalSize.height || sequence.height || 0
  );
  const newVram = computeVramBytes(playbackOps.length, finalOutW, finalOutH);
  const savedVram = origVram - newVram;

  const commitHeaderRename = () => {
    setIsRenamingHeader(false);
    if (!sequence || !onRenameSequenceInline) return;
    const trimmed = headerRenameDraft.trim();
    if (trimmed && trimmed !== sequence.name) {
      onRenameSequenceInline(sequence, trimmed);
    }
  };

  const estBytes =
    totalBytes *
    ((finalOutW * finalOutH * Math.max(1, playbackOps.length)) /
      Math.max(1, (naturalSize.width || sequence.width || 1) * (naturalSize.height || sequence.height || 1) * sequence.frames.length));

  /** Finds frames identical to the previous one and fully transparent frames (downsampled to 128px). */
  const handleScanFrames = async () => {
    const seq = sequence;
    setFrameScan('scanning');
    try {
      const cv = document.createElement('canvas');
      const ctx2 = cv.getContext('2d', { willReadFrequently: true });
      if (!ctx2) throw new Error('no 2d context');
      const dupes: number[] = [];
      const empty: number[] = [];
      let prevHash = '';
      for (let i = 0; i < seq.frames.length; i++) {
        const f = seq.frames[i];
        const file = f.file ?? (await f.fileHandle?.getFile());
        if (!file) continue;
        const bmp = await createImageBitmap(file);
        const k = Math.min(1, 128 / Math.max(bmp.width, bmp.height));
        cv.width = Math.max(1, Math.round(bmp.width * k));
        cv.height = Math.max(1, Math.round(bmp.height * k));
        ctx2.clearRect(0, 0, cv.width, cv.height);
        ctx2.drawImage(bmp, 0, 0, cv.width, cv.height);
        bmp.close();
        const px = ctx2.getImageData(0, 0, cv.width, cv.height).data;
        let h1 = 2166136261;
        let h2 = 5381;
        let alpha = 0;
        for (let j = 0; j < px.length; j++) {
          h1 = Math.imul(h1 ^ px[j], 16777619);
          h2 = (Math.imul(h2, 33) + px[j]) | 0;
          if ((j & 3) === 3) alpha += px[j];
        }
        const hash = `${cv.width}x${cv.height}:${h1 >>> 0}:${h2 >>> 0}`;
        if (alpha === 0) empty.push(i);
        else if (hash === prevHash) dupes.push(i);
        prevHash = hash;
        if (i % 8 === 7) await new Promise((r) => setTimeout(r, 0));
      }
      const emptySet = new Set(empty);
      let first = -1;
      let last = -1;
      for (let i = 0; i < seq.frames.length; i++) {
        if (!emptySet.has(i)) {
          if (first < 0) first = i;
          last = i;
        }
      }
      setFrameScan({ dupes, empty, first, last });
    } catch (err) {
      setFrameScan(null);
      setExportNote(`Scan failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  /** Drops source frames from the timeline (undoable, nothing is deleted on disk until Overwrite). */
  const removeSourceFrames = (indices: number[], label: string) => {
    const drop = new Set(indices);
    const next = frameOps.filter((o) => !drop.has(o.sourceIndex));
    if (next.length === 0 || next.length === frameOps.length) return;
    setFrameOps(next);
    pushSnapshot(label, color, size, spine, next);
    setFrameScan(null);
  };

  if (actionsRef) {
    actionsRef.current = {
      undo: handleUndo,
      redo: handleRedo,
      reset: handleResetAllTools,
      toggleHistory: () => setShowHistoryPopover((v) => !v),
    };
  }

  const portalStage = (node: React.ReactElement) =>
    toolsOnly ? (stageHost ? createPortal(node, stageHost) : null) : node;

  return (
    <aside
      onDragStart={(e) => {
        if (!(e.target as HTMLElement)?.closest('[data-timeline-frame="true"]')) {
          e.preventDefault();
        }
      }}
      className={
        toolsOnly
          ? 'w-full h-full flex flex-col overflow-hidden select-none'
          : 'w-full h-full bg-[var(--c-0f1218)] border-l border-[var(--c-1f242e)] flex flex-col overflow-hidden select-none'
      }
      style={toolsOnly ? { background: 'var(--c-11141b)', color: 'var(--c-f1f5f9)', fontSize: 13 } : undefined}
    >
      {/* Hidden Custom Game Background File Input */}
      <input
        ref={bgFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleBgUpload(f);
          e.target.value = '';
        }}
      />

      <div style={toolsOnly ? { display: 'none' } : { display: 'contents' }}>
      {/* Top Inspector Header */}
      <div className="shrink-0 px-3.5 py-2.5 border-b border-[var(--c-1d222c)] space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            {isRenamingHeader ? (
              <input
                type="text"
                autoFocus
                value={headerRenameDraft}
                onChange={(e) => setHeaderRenameDraft(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
                onBlur={commitHeaderRename}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') {
                    commitHeaderRename();
                  } else if (e.key === 'Escape') {
                    setIsRenamingHeader(false);
                  }
                }}
                className="w-full h-6 px-2 rounded bg-[var(--c-0b0e14)] border border-[var(--c-f97316)] text-sm font-semibold text-[var(--c-f3f6fc)] focus:outline-none select-text"
              />
            ) : (
              <h2
                onDoubleClick={() => {
                  if (!onRenameSequenceInline) return;
                  setHeaderRenameDraft(sequence.name);
                  setIsRenamingHeader(true);
                }}
                className={`text-sm font-semibold text-[var(--c-f3f6fc)] truncate ${
                  onRenameSequenceInline ? 'cursor-text hover:underline decoration-dotted underline-offset-2' : ''
                }`}
                title={onRenameSequenceInline ? `${sequence.name} (Double-click to rename)` : sequence.name}
              >
                {sequence.name}
              </h2>
            )}
            <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[var(--c-7e8799)] truncate">
              {sequence.groupName} · {playbackOps.length}f · {finalOutW || '—'}×{finalOutH || '—'} ·{' '}
              {formatSizeBytes(totalBytes)} · {formatVramEstimate(playbackOps.length, finalOutW, finalOutH)}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onFocusFolder(sequence.folderPath)}
              title="Open this sequence's folder in Explorer"
              className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-[var(--c-161a22)] border border-[var(--c-252b37)] hover:border-[var(--c-f97316)]/60 text-[11px] text-[var(--c-c8d0df)] hover:text-[var(--ink-hi)]"
            >
              <FolderOpen className="w-3 h-3 text-[var(--c-7e8799)]" />
              Folder
            </button>

            <button
              type="button"
              onMouseDown={() => setShowBeforeOriginal(true)}
              onMouseUp={() => setShowBeforeOriginal(false)}
              onMouseLeave={() => setShowBeforeOriginal(false)}
              title="Hold (or hold Backslash \) to compare original unedited frame"
              className={`h-7 px-2 rounded-md border text-[11px] font-medium transition-colors ${
                showBeforeOriginal
                  ? 'bg-[var(--c-f59e0b)]/25 border-[var(--c-fbbf24)] text-[var(--c-fde68a)]'
                  : 'bg-[var(--c-161a22)] border-[var(--c-252b37)] text-[var(--c-aeb6c6)] hover:text-[var(--ink-hi)]'
              }`}
            >
              {showBeforeOriginal ? 'Original' : 'Before'}
            </button>
          </div>
        </div>

        {/* Clear, Well-Tooltipped Preview Control Bar */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          {/* Backdrops + Split + Custom Game BG */}
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'checker', cls: 'bg-checkerboard-thumb', label: 'Checkerboard Matte' },
                { id: 'black', cls: 'bg-[#07080B]', label: 'Pure Black Backdrop' },
                { id: 'white', cls: 'bg-[#F3F4F6]', label: 'White Backdrop' },
                { id: 'gray', cls: 'bg-[#4B5563]', label: 'Neutral Gray Backdrop' },
                { id: 'green', cls: 'bg-[#15803D]', label: 'Chroma Green Backdrop' },
              ] as const
            ).map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setBackdrop(b.id)}
                title={b.label}
                aria-label={b.label}
                className={`w-5 h-5 rounded border transition-all preserve-true-color ${b.cls} ${
                  backdrop === b.id
                    ? 'border-[var(--c-f97316)] ring-1 ring-[var(--c-f97316)]'
                    : 'border-[var(--c-2d3444)] hover:border-[var(--c-556078)]'
                }`}
              />
            ))}

            <button
              type="button"
              onClick={() => setBackdrop((b) => (b === 'split' ? 'checker' : 'split'))}
              title="3-Column Split Test: Dark | Light | Game BG simultaneously"
              className={`h-5 px-1.5 rounded border text-[10px] inline-flex items-center gap-1 ${
                backdrop === 'split'
                  ? 'bg-[var(--c-1d3557)] border-[var(--c-f97316)] text-[var(--ink-hi)]'
                  : 'bg-[var(--c-141821)] border-[var(--c-262d3b)] text-[var(--c-8a94a6)] hover:text-[var(--ink-hi)]'
              }`}
            >
              <Columns3 className="w-3 h-3" />
              Split
            </button>

            <button
              type="button"
              onClick={() => bgFileInputRef.current?.click()}
              title="Load real game screenshot as preview background (or drag an image onto the canvas)"
              className={`h-5 px-1.5 rounded border text-[10px] inline-flex items-center gap-1 ${
                backdrop === 'custom'
                  ? 'bg-[var(--c-1d3557)] border-[var(--c-f97316)] text-[var(--ink-hi)]'
                  : 'bg-[var(--c-141821)] border-[var(--c-262d3b)] text-[var(--c-8a94a6)] hover:text-[var(--ink-hi)]'
              }`}
            >
              <ImagePlus className="w-3 h-3" />
              BG
            </button>
          </div>

          {/* Inspection Overlay Toggles (every icon clearly tooltipped) */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setChannelMode((c) => (c === 'rgb' ? 'alpha' : 'rgb'))}
              title="Toggle Alpha Channel Mask View (White = Opaque, Black = Transparent)"
              className={`h-6 px-1.5 rounded border text-[10px] font-mono ${
                channelMode === 'alpha'
                  ? 'bg-[var(--c-f97316)] border-[var(--c-fb923c)] text-white'
                  : 'bg-[var(--c-141821)] border-[var(--c-262d3b)] text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)]'
              }`}
            >
              α
            </button>

            <button
              type="button"
              onClick={() =>
                setPivotMode((p) => (p === 'off' ? 'center' : p === 'center' ? 'bottom' : 'off'))
              }
              title={`Spine Pivot Crosshair Guide (Current: ${pivotMode})`}
              className={`h-6 w-6 rounded border flex items-center justify-center ${
                pivotMode !== 'off'
                  ? 'bg-[var(--c-1d3557)] border-[var(--c-f97316)] text-[var(--c-93c5fd)]'
                  : 'bg-[var(--c-141821)] border-[var(--c-262d3b)] text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)]'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setOnionSkin((v) => !v)}
              title="Toggle Onion Skin — Ghost Previous (Cyan) & Next (Magenta) Frames [O]"
              className={`h-6 w-6 rounded border flex items-center justify-center ${
                onionSkin
                  ? 'bg-[var(--c-1d3557)] border-[var(--c-f97316)] text-[var(--c-93c5fd)]'
                  : 'bg-[var(--c-141821)] border-[var(--c-262d3b)] text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)]'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setShowAlphaBox((v) => !v)}
              title="Show Alpha Content Bounding Box to inspect trimmable empty padding [B]"
              className={`h-6 w-6 rounded border flex items-center justify-center ${
                showAlphaBox
                  ? 'bg-[var(--c-1d3557)] border-[var(--c-f97316)] text-[var(--c-93c5fd)]'
                  : 'bg-[var(--c-141821)] border-[var(--c-262d3b)] text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)]'
              }`}
            >
              <BoxSelect className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setShowPixelGrid((v) => !v)}
              title="Toggle Pixel Grid overlay (visible at >= 400% zoom) [P]"
              className={`h-6 w-6 rounded border flex items-center justify-center ${
                showPixelGrid
                  ? 'bg-[var(--c-1d3557)] border-[var(--c-f97316)] text-[var(--c-93c5fd)]'
                  : 'bg-[var(--c-141821)] border-[var(--c-262d3b)] text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)]'
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() =>
                setDeviceFrame((d) => (d === 'off' ? '9:16' : d === '9:16' ? '16:9' : 'off'))
              }
              title={`Mobile/Desktop Camera Frame Overlay (Current: ${deviceFrame})`}
              className={`h-6 w-6 rounded border flex items-center justify-center ${
                deviceFrame !== 'off'
                  ? 'bg-[var(--c-f59e0b)]/20 border-[var(--c-fbbf24)] text-[var(--c-fcd34d)]'
                  : 'bg-[var(--c-141821)] border-[var(--c-262d3b)] text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)]'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={handleFitToContent}
              title="Fit to Content — Auto-zoom onto tight non-transparent alpha bounds"
              className="h-6 w-6 rounded border bg-[var(--c-141821)] border-[var(--c-262d3b)] text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)] flex items-center justify-center"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      </div>

      {/* Main Live Preview Stage (expands generously when Tools are collapsed). In toolsOnly mode it lives in the preview pane. */}
      {portalStage(
      <div
        ref={stageContainerRef}
        onWheel={handleStageWheel}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
          }
        }}
        onDrop={(e) => {
          const f = e.dataTransfer.files?.[0];
          if (f && f.type.startsWith('image/')) {
            e.preventDefault();
            e.stopPropagation();
            handleBgUpload(f);
          }
        }}
        className={
          toolsOnly
            ? 'absolute inset-0 overflow-hidden'
            : `relative w-full bg-checkerboard-dark overflow-hidden transition-all ${
                isToolsOpen ? 'h-[300px] shrink-0' : 'flex-1 min-h-[300px]'
              }`
        }
        style={
          toolsOnly
            ? { backgroundColor: '#1B1F28', backgroundImage: 'conic-gradient(#2B303B 25%,#1B1F28 0 50%,#2B303B 0 75%,#1B1F28 0)', backgroundSize: '20px 20px' }
            : undefined
        }
      >
        <canvas
          ref={canvasRef}
          onMouseDown={handleStageMouseDown}
          onMouseMove={handleStageMouseMove}
          onMouseUp={handleStageMouseUp}
          onMouseLeave={handleStageMouseUp}
          className={`w-full h-full block ${
            eyedropperActive
              ? 'cursor-crosshair'
              : isSpaceDown || zoom > 1
              ? 'cursor-grab active:cursor-grabbing'
              : 'cursor-default'
          }`}
        />

        {/* Top-Left Blend Mode + Additive Overbright Warning */}
        <div className={toolsOnly ? 'absolute top-11 left-3 flex items-center gap-1.5' : 'absolute top-2 left-2 flex items-center gap-1.5'}>
          <div className="flex items-center p-0.5 rounded bg-black/70 border border-[rgba(var(--ov),0.1)] text-[10px]" style={toolsOnly ? { display: 'none' } : undefined}>
            {(['normal', 'additive', 'screen'] as const).map((bm) => (
              <button
                key={bm}
                type="button"
                onClick={() => setBlendMode(bm)}
                title={`Preview Blend Mode: ${bm}`}
                className={`px-1.5 py-0.5 rounded capitalize transition-colors ${
                  blendMode === bm ? 'bg-[var(--c-f97316)] text-white font-semibold' : 'text-[var(--c-aeb6c6)] hover:text-[var(--ink-hi)]'
                }`}
              >
                {bm === 'additive' ? 'Add' : bm}
              </button>
            ))}
          </div>

          {overbrightWarn && (
            <span
              title="High white saturation detected in Additive mode — may clip/wash out in game engine"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--c-f59e0b)]/85 text-[10px] font-semibold text-black"
            >
              <AlertTriangle className="w-3 h-3" />
              Hot Add
            </span>
          )}

          {showBeforeOriginal && (
            <span className="px-2 py-0.5 rounded bg-[var(--c-f59e0b)]/90 text-[10px] font-semibold text-black">
              BEFORE (ORIGINAL)
            </span>
          )}

          {eyedropperActive && (
            <span className="px-2 py-0.5 rounded bg-[var(--c-f97316)] text-[10px] font-semibold text-white">
              Click canvas to sample color
            </span>
          )}
        </div>

        {/* Top-Right Zoom Badge */}
        {(zoom !== 1 || pan.x !== 0 || pan.y !== 0) && (
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            title="Click to reset zoom & pan [R]"
            className="absolute top-2 right-2 px-2 py-0.5 rounded bg-black/75 border border-[rgba(var(--ov),0.15)] text-[10px] font-mono tabular-nums text-[var(--c-e6eaf2)] hover:bg-black"
          >
            {Math.round(zoom * 100)}% · Reset
          </button>
        )}

        {/* Corrupt PNG Warning */}
        {frameDecodeError && (
          <div className="absolute inset-x-3 top-10 px-3 py-2 rounded-lg bg-[var(--c-4c0519)]/90 border border-[var(--c-f43f5e)]/50 text-xs text-[var(--c-fecdd3)] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="truncate">{frameDecodeError}</span>
          </div>
        )}

        {/* Bottom HUD: Filename & Frame Counter */}
        <div className="pointer-events-none absolute inset-x-2.5 bottom-2 flex items-center justify-between gap-2" style={toolsOnly ? { display: 'none' } : undefined}>
          <span className="px-2 py-0.5 rounded bg-black/75 text-[11px] font-mono text-[var(--c-d0d7e3)] truncate max-w-[68%]">
            {currentFileName}
          </span>
          <span className="px-2 py-0.5 rounded bg-black/75 text-[11px] font-mono tabular-nums text-[var(--c-f3f6fc)]">
            {String(Math.min(currentFrame + 1, Math.max(1, totalPlayFrames))).padStart(2, '0')} /{' '}
            {String(Math.max(1, totalPlayFrames)).padStart(2, '0')}
          </span>
        </div>
      </div>
      )}

      <div style={toolsOnly ? { display: 'none' } : { display: 'contents' }}>
      {/* Transport & Scrubber Bar (Fixed clipped FPS button bug!) */}
      <div className="shrink-0 px-3.5 py-2.5 border-t border-[var(--c-1d222c)] bg-[var(--c-10131a)] space-y-2">
        <div className="flex items-center gap-2">
          <StudioSlider
            layout="inline"
            value={Math.max(effectiveIn, Math.min(currentFrame, effectiveOut)) + 1}
            min={effectiveIn + 1}
            max={Math.max(effectiveIn + 1, effectiveOut + 1)}
            inputWidthClass="w-10"
            suffixLabel={
              <span className="font-mono text-[10px] text-[var(--c-7e8799)] select-none">
                /{Math.max(1, totalPlayFrames)}f
              </span>
            }
            ariaLabel="Current frame"
            onChange={(val) => {
              setIsPlaying(false);
              setCurrentFrame(Math.max(effectiveIn, Math.min(effectiveOut, val - 1)));
            }}
          />
          <button
            type="button"
            onClick={() => setShowTimelineEditor((v) => !v)}
            className={`text-[11px] font-medium inline-flex items-center gap-0.5 shrink-0 transition-colors ${
              showTimelineEditor ? 'text-[var(--c-fb923c)]' : 'text-[var(--c-8a94a6)] hover:text-[var(--ink-hi)]'
            }`}
          >
            Frames
            {showTimelineEditor ? (
              <ChevronUp className="w-3 h-3" />
            ) : (
              <ChevronDown className="w-3 h-3" />
            )}
          </button>
        </div>

        {/* Transport Controls + Unclipped FPS Buttons */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setCurrentFrame((f) => (f <= effectiveIn ? effectiveOut : f - 1));
              }}
              title="Previous Frame [←]"
              className="w-7 h-7 rounded-md bg-[var(--c-161a22)] border border-[var(--c-252b37)] hover:text-[var(--ink-hi)] text-[var(--c-c8d0df)] flex items-center justify-center"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              title="Play / Pause [Space]"
              className="w-8 h-7 rounded-md bg-[var(--c-f97316)] hover:bg-[var(--c-ea580c)] text-white flex items-center justify-center"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setCurrentFrame((f) => (f >= effectiveOut ? effectiveIn : f + 1));
              }}
              title="Next Frame [→]"
              className="w-7 h-7 rounded-md bg-[var(--c-161a22)] border border-[var(--c-252b37)] hover:text-[var(--ink-hi)] text-[var(--c-c8d0df)] flex items-center justify-center"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() =>
                setLoopMode((m) => (m === 'loop' ? 'pingpong' : m === 'pingpong' ? 'once' : 'loop'))
              }
              title={`Playback Loop Mode: ${loopMode}`}
              className="h-7 px-2 rounded-md bg-[var(--c-161a22)] border border-[var(--c-252b37)] text-[11px] text-[var(--c-c8d0df)] hover:text-[var(--ink-hi)] inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Repeat className="w-3 h-3 text-[var(--c-7e8799)]" />
              {loopMode === 'loop' ? 'Loop' : loopMode === 'pingpong' ? 'PingPong' : 'Once'}
            </button>
          </div>

          {/* FPS Presets — min-w-[28px] px-2 whitespace-nowrap prevents 30/60 clipping! */}
          <div className="flex items-center gap-1 flex-wrap">
            <div className="flex items-center p-0.5 rounded-md bg-[var(--c-14171f)] border border-[var(--c-232834)]">
              {[12, 24, 30, 60].map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => {
                    setLowEndSim15(false);
                    setFps(val);
                  }}
                  className={`min-w-[28px] px-2 h-6 rounded text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 transition-colors ${
                    !lowEndSim15 && fps === val
                      ? 'bg-[var(--c-252b37)] text-[var(--ink-hi)] font-semibold'
                      : 'text-[var(--c-8a94a6)] hover:text-[var(--ink-hi)]'
                  }`}
                >
                  {val}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setLowEndSim15((v) => !v)}
              title="Simulate low-end mobile device frame drops at 15fps"
              className={`h-7 px-1.5 rounded-md border text-[10px] font-mono whitespace-nowrap shrink-0 ${
                lowEndSim15
                  ? 'bg-[var(--c-f59e0b)]/20 border-[var(--c-fbbf24)] text-[var(--c-fcd34d)] font-semibold'
                  : 'bg-[var(--c-161a22)] border-[var(--c-252b37)] text-[var(--c-8a94a6)] hover:text-[var(--ink-hi)]'
              }`}
            >
              15fps
            </button>

            <div className="flex items-center h-7 rounded-md bg-[var(--c-14171f)] border border-[var(--c-232834)] px-1 gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setFps((f) => Math.max(1, f - 1))}
                aria-label="Decrease FPS"
                className="text-[var(--c-8a94a6)] hover:text-[var(--ink-hi)] p-0.5"
              >
                <Minus className="w-3 h-3" />
              </button>
              <span className="text-[11px] font-mono tabular-nums text-[var(--c-e6eaf2)] min-w-[38px] text-center whitespace-nowrap">
                {effectiveFps} fps
              </span>
              <button
                type="button"
                onClick={() => setFps((f) => Math.min(120, f + 1))}
                aria-label="Increase FPS"
                className="text-[var(--c-8a94a6)] hover:text-[var(--ink-hi)] p-0.5"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>

        {/* Inline Expandable Frame Timeline Editor */}
        {showTimelineEditor && (
          <FrameTimelineEditor
            sequence={sequence}
            frameOps={frameOps}
            currentFrameIndex={currentFrame}
            trimIn={spine.trimIn}
            trimOut={spine.trimOut}
            onSelectFrame={(idx) => {
              setIsPlaying(false);
              setCurrentFrame(idx);
            }}
            onChangeFrameOps={(nextOps, label) => {
              setFrameOps(nextOps);
              pushSnapshot(label, color, size, spine, nextOps);
            }}
            onChangeTrimRange={(trimIn, trimOut) => {
              setSpine((prev) => ({ ...prev, trimIn, trimOut }));
            }}
          />
        )}
      </div>

      {/* Collapsible Tools Toggle Header + Undo/Redo + History */}
      <div className="shrink-0 px-3.5 py-2 border-t border-[var(--c-1d222c)] bg-[var(--c-12161f)] flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setIsToolsOpen((v) => !v)}
          className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--c-f3f6fc)] hover:text-[var(--c-fb923c)] transition-colors"
        >
          <Wrench className="w-3.5 h-3.5 text-[var(--c-fb923c)]" />
          <span>Tools &amp; VFX Optimization</span>
          {hasEdits && (
            <span className="text-[10px] font-mono text-[var(--c-fcd34d)]">(Modified)</span>
          )}
          {isToolsOpen ? (
            <ChevronDown className="w-3.5 h-3.5 text-[var(--c-7e8799)]" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[var(--c-7e8799)]" />
          )}
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleUndo}
            disabled={historyIdx <= 0}
            title="Undo [Ctrl+Z]"
            className="p-1 rounded text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-1e2433)] disabled:opacity-30"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={historyIdx >= history.length - 1}
            title="Redo [Ctrl+Y]"
            className="p-1 rounded text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-1e2433)] disabled:opacity-30"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowHistoryPopover((v) => !v)}
            title="Toggle Edit History Panel"
            className={`p-1 rounded transition-colors ${
              showHistoryPopover
                ? 'bg-[var(--c-1d3557)] text-[var(--c-93c5fd)]'
                : 'text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-1e2433)]'
            }`}
          >
            <History className="w-3.5 h-3.5" />
          </button>
          {hasEdits && (
            <button
              type="button"
              onClick={handleResetAllTools}
              title="Reset all color, trim, resize, and timeline adjustments"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-1e2433)]"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Inline Undo History Strip */}
      {showHistoryPopover && (
        <div className="shrink-0 max-h-28 overflow-y-auto px-3.5 py-2 bg-[var(--c-0d1017)] border-t border-[var(--c-1d222c)] space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--c-6f7889)]">
            Edit History ({history.length} steps)
          </div>
          {history.map((snap, i) => (
            <button
              key={`${snap.label}_${i}`}
              type="button"
              onClick={() => {
                setHistoryIdx(i);
                setColor(snap.color);
                setSize(snap.size);
                setSpine(snap.spine);
                setFrameOps(snap.frameOps);
              }}
              className={`w-full text-left px-2 py-0.5 rounded text-[11px] flex items-center justify-between ${
                i === historyIdx
                  ? 'bg-[var(--c-1d3557)] text-[var(--ink-hi)] font-medium'
                  : i > historyIdx
                  ? 'text-[var(--c-555d6e)] hover:text-[var(--c-9ba3b4)]'
                  : 'text-[var(--c-9ba3b4)] hover:bg-[var(--c-161b26)]'
              }`}
            >
              <span className="truncate">
                {i + 1}. {snap.label}
              </span>
              {i === historyIdx && <Check className="w-3 h-3 text-[var(--c-fb923c)] shrink-0" />}
            </button>
          ))}
        </div>
      )}

      </div>

      {/* Scrollable Tools Body (with clear visible scrollbar!) */}
      {(isToolsOpen || toolsOnly) && (
        <div
          className={toolsOnly ? 'flex-1 min-h-0 overflow-y-auto' : 'flex-1 min-h-0 overflow-y-auto px-3.5 py-3 space-y-3.5 bg-[var(--c-0f1218)]'}
          style={toolsOnly ? { padding: splitLayout ? '14px 18px' : '12px 18px', display: 'flex', flexDirection: 'column', gap: 10 } : undefined}
        >
          {toolsOnly && showHistoryPopover && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, padding: 8, borderRadius: 10, background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.1)', maxHeight: 160, overflowY: 'auto' }}>
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', color: 'var(--c-94a3b8)', padding: '0 4px 4px' }}>EDIT HISTORY · {history.length}</div>
              {history.map((snap, i) => (
                <button
                  key={`${snap.label}_${i}`}
                  type="button"
                  onClick={() => {
                    setHistoryIdx(i);
                    setColor(snap.color);
                    setSize(snap.size);
                    setSpine(snap.spine);
                    setFrameOps(snap.frameOps);
                  }}
                  style={{ textAlign: 'left', padding: '4px 6px', borderRadius: 6, fontSize: 12, background: i === historyIdx ? 'rgba(var(--acc),.18)' : 'transparent', color: i === historyIdx ? 'var(--c-fed7aa)' : i > historyIdx ? 'var(--c-64748b)' : 'var(--c-cbd5e1)', border: 0 }}
                >
                  {i + 1}. {snap.label}
                </button>
              ))}
            </div>
          )}
          {showTab('color') && (
            <>
              {/* Saved Presets Accordion */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <button type="button" onClick={() => setShowPresets((v) => !v)} className="lib-btn" style={bAccordion}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Star className="w-3.5 h-3.5" color="var(--c-fb923c)" />
                    Saved Presets ({savedPresets.length})
                  </span>
                  <span style={{ display: 'flex', color: 'var(--c-94a3b8)' }}>
                    {showPresets ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </span>
                </button>

                {showPresets && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '2px 2px 4px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="text"
                        value={presetNameDraft}
                        onChange={(e) => setPresetNameDraft(e.target.value)}
                        placeholder="Preset name (e.g. Fire Slash 50%)..."
                        style={{ ...bField, flex: 1, minWidth: 0, outline: 'none' }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const clean = presetNameDraft.trim();
                          if (!clean) return;
                          onSavePreset({
                            id: `preset_${Date.now()}`,
                            name: clean,
                            createdAt: Date.now(),
                            color: JSON.parse(JSON.stringify(color)),
                            scalePercent: size.scalePercent,
                            alphaCleanup: spine.alphaCleanup,
                            resampleFilter: size.resampleFilter,
                          });
                          setPresetNameDraft('');
                        }}
                        className="lib-btn lib-btn-primary"
                        style={{ height: 32, padding: '0 12px', borderRadius: 8, background: 'var(--c-f97316)', border: 0, color: '#FFFFFF', fontSize: 12, fontWeight: 700 }}
                      >
                        Save
                      </button>
                    </div>

                    {savedPresets.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {savedPresets.map((p) => (
                          <div
                            key={p.id}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 26, padding: '0 4px 0 9px', borderRadius: 7, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.12)', fontSize: 12, fontWeight: 600, color: 'var(--c-e2e8f0)' }}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                const nextColor: ColorAdjustments = JSON.parse(JSON.stringify(p.color));
                                const nextSpine = { ...spine, alphaCleanup: p.alphaCleanup };
                                const w = Math.max(
                                  16,
                                  Math.round(((spine.trimBounds?.width || naturalSize.width) * p.scalePercent) / 100)
                                );
                                const h = Math.max(
                                  16,
                                  Math.round(((spine.trimBounds?.height || naturalSize.height) * p.scalePercent) / 100)
                                );
                                const nextSize = {
                                  ...size,
                                  width: w,
                                  height: h,
                                  scalePercent: p.scalePercent,
                                  resampleFilter: p.resampleFilter,
                                };
                                setColor(nextColor);
                                setSpine(nextSpine);
                                setSize(nextSize);
                                pushSnapshot(`Preset: ${p.name}`, nextColor, nextSize, nextSpine, frameOps);
                              }}
                              className="hover:text-[var(--c-fb923c)]"
                            >
                              {p.name}
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete preset ${p.name}`}
                              onClick={() => onDeletePreset(p.id)}
                              className="hover:text-[var(--c-fb7185)]"
                              style={{ display: 'flex', padding: 3, color: 'var(--c-94a3b8)' }}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Change Color */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <FxSwitch on={fxOn('color')} onToggle={() => toggleFx('color')} label="Change Color" />
                  <span style={bTitle}>Change Color</span>
                </span>
                <div style={bSegWrap}>
                  {(['tint', 'multiply', 'screen'] as TintBlendMode[]).map((m) => (
                    <button key={m} type="button" onClick={() => setColor((c) => ({ ...c, tintBlendMode: m }))} style={bSeg(color.tintBlendMode === m)}>
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div className={offCls('color')} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {/* Swatches + Hex */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  onClick={() => setColor((c) => ({ ...c, tintOpacity: 0 }))}
                  title="Clear Tint"
                  aria-label="Clear Tint"
                  className="lib-swatch"
                  style={{ flex: 'none', width: 22, height: 22, padding: 0, borderRadius: 6, background: 'var(--c-171b24)', border: color.tintOpacity === 0 ? '2px solid #fff' : '1px solid rgba(var(--ov),.25)' }}
                />
                {TINT_SWATCHES.map((hex) => {
                  const on = color.tintColor.toUpperCase() === hex && color.tintOpacity > 0;
                  return (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Tint ${hex}`}
                      onClick={() =>
                        setColor((c) => ({
                          ...c,
                          tintColor: hex,
                          tintOpacity: c.tintOpacity === 0 ? 60 : c.tintOpacity,
                        }))
                      }
                      className="lib-swatch preserve-true-color"
                      style={{ flex: 'none', width: 22, height: 22, padding: 0, borderRadius: 6, background: hex, border: on ? '2px solid #fff' : '1px solid rgba(var(--ov),.2)' }}
                    />
                  );
                })}
                <label
                  title="Custom tint colour"
                  style={{ marginLeft: 'auto', position: 'relative', fontFamily: B_MONO, fontSize: 12, padding: '3px 8px', background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.12)', borderRadius: 6, color: 'var(--c-f1f5f9)', cursor: 'pointer' }}
                >
                  <input
                    type="color"
                    value={color.tintColor}
                    onChange={(e) =>
                      setColor((c) => ({
                        ...c,
                        tintColor: e.target.value.toUpperCase(),
                        tintOpacity: c.tintOpacity === 0 ? 60 : c.tintOpacity,
                      }))
                    }
                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }}
                  />
                  {color.tintColor.toUpperCase()}
                </label>
              </div>

              {/* Sliders: Tint, Hue, Sat, Bright, Contrast */}
              <StudioSlider
                variant="board"
                label="Tint Intensity"
                value={color.tintOpacity}
                min={0}
                max={100}
                unit="%"
                onChange={(val) => setColor((c) => ({ ...c, tintOpacity: val }))}
                onCommit={(val) => pushSnapshot('Tint', { ...color, tintOpacity: val }, size, spine, frameOps)}
              />
              <StudioSlider
                variant="board"
                label="Hue Shift"
                value={color.hue}
                min={-180}
                max={180}
                unit="°"
                onChange={(val) => setColor((c) => ({ ...c, hue: val }))}
                onCommit={(val) => pushSnapshot('Hue Shift', { ...color, hue: val }, size, spine, frameOps)}
              />
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 12 }}>
                <StudioSlider
                  variant="board"
                  label="Sat"
                  value={color.saturation}
                  min={0}
                  max={250}
                  unit="%"
                  onChange={(val) => setColor((c) => ({ ...c, saturation: val }))}
                  onCommit={(val) => pushSnapshot('Saturation', { ...color, saturation: val }, size, spine, frameOps)}
                />
                <StudioSlider
                  variant="board"
                  label="Bright"
                  value={color.brightness}
                  min={20}
                  max={220}
                  unit="%"
                  onChange={(val) => setColor((c) => ({ ...c, brightness: val }))}
                  onCommit={(val) => pushSnapshot('Brightness', { ...color, brightness: val }, size, spine, frameOps)}
                />
                <StudioSlider
                  variant="board"
                  label="Contrast"
                  value={color.contrast}
                  min={20}
                  max={220}
                  unit="%"
                  onChange={(val) => setColor((c) => ({ ...c, contrast: val }))}
                  onCommit={(val) => pushSnapshot('Contrast', { ...color, contrast: val }, size, spine, frameOps)}
                />
              </div>

              {/* 3-Band Tone Curves */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <button type="button" onClick={() => setShowCurves((v) => !v)} className="lib-btn" style={bAccordion}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <SlidersHorizontal className="w-3.5 h-3.5" color="var(--c-fb923c)" />
                    Tone Curves (Shadows / Mids / Highs)
                  </span>
                  <span style={{ display: 'flex', color: 'var(--c-94a3b8)' }}>
                    {showCurves ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </span>
                </button>
                {showCurves && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 12, padding: '0 2px' }}>
                    {(
                      [
                        { key: 'shadows', label: 'Shadows' },
                        { key: 'midtones', label: 'Midtones' },
                        { key: 'highlights', label: 'Highlights' },
                      ] as const
                    ).map((band) => (
                      <StudioSlider
                        key={band.key}
                        variant="board"
                        label={band.label}
                        value={color.curves[band.key]}
                        min={-50}
                        max={50}
                        onChange={(val) =>
                          setColor((c) => ({
                            ...c,
                            curves: { ...c.curves, [band.key]: val },
                          }))
                        }
                        onCommit={(val) =>
                          pushSnapshot(
                            'Tone Curves',
                            { ...color, curves: { ...color.curves, [band.key]: val } },
                            size,
                            spine,
                            frameOps
                          )
                        }
                      />
                    ))}
                  </div>
                )}
              </div>

              </div>

              {/* Channel-Aware Gradient Remap + Eyedropper */}
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
                <FxSwitch on={fxOn('gradient')} onToggle={() => toggleFx('gradient')} label="Gradient Remap" />
                <span style={bTitle}>Gradient Remap</span>
              </span>
              <div className={offCls('gradient')}>
              <GradientRemapControl
                value={color.gradientMap}
                onChange={(nextGm) => setColor((c) => ({ ...c, gradientMap: nextGm }))}
                eyedropperActive={eyedropperActive}
                onToggleEyedropper={() => setEyedropperActive((v) => !v)}
                pickedHexFromCanvas={pickedHex}
                embedded
              />
              </div>
            </>
          )}

          {showTab('optimize') && (
            <div style={toolsOnly ? { display: 'flex', flexDirection: 'column', gap: 10 } : bSection}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={bTitle}>Spine &amp; Game Optimization</span>
                {savedVram > 0 && (
                  <span style={{ fontFamily: B_MONO, fontSize: 11, color: 'var(--c-4ade80)', whiteSpace: 'nowrap' }}>Saves {formatBytesCompact(savedVram)} VRAM</span>
                )}
              </div>

              {/* Auto-Trim Alpha + Lock Center Pivot */}
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => void handleAutoTrim()}
                  disabled={isTrimComputing}
                  className="lib-btn"
                  style={{
                    flex: 1,
                    height: 34,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 7,
                    borderRadius: 8,
                    border: spine.trimBounds ? '1px solid rgba(var(--acc),.5)' : '1px solid rgba(var(--ov),.12)',
                    background: spine.trimBounds ? 'rgba(var(--acc),.12)' : 'var(--c-171b24)',
                    color: spine.trimBounds ? 'var(--c-fed7aa)' : 'var(--c-e2e8f0)',
                    fontSize: 12,
                    fontWeight: 700,
                  }}
                >
                  <Scissors className="w-3.5 h-3.5" />
                  {isTrimComputing
                    ? 'Scanning Alpha...'
                    : spine.trimBounds
                    ? `Trimmed ${spine.trimBounds.width}×${spine.trimBounds.height} (-${spine.trimBounds.savedPercent}%)`
                    : 'Auto-Trim Alpha'}
                </button>
                <label
                  title="Keep Spine center bone origin (0,0) locked with symmetric crop"
                  className="lib-btn"
                  style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 10px', borderRadius: 8, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.12)', fontSize: 12, color: 'var(--c-cbd5e1)', cursor: 'pointer' }}
                >
                  <input
                    type="checkbox"
                    checked={spine.keepPivotCentered}
                    onChange={(e) => setSpine((s) => ({ ...s, keepPivotCentered: e.target.checked }))}
                    style={{ position: 'absolute', opacity: 0, width: 0, height: 0 }}
                  />
                  <span style={{ width: 15, height: 15, boxSizing: 'border-box', borderRadius: 4, background: spine.keepPivotCentered ? 'var(--c-f97316)' : 'transparent', border: spine.keepPivotCentered ? 0 : '1.5px solid var(--c-64748b)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {spine.keepPivotCentered && <Check className="w-2.5 h-2.5" color="var(--c-0b0d11)" strokeWidth={3.5} />}
                  </span>
                  Center Pivot
                </label>
              </div>

              {/* Flip H, Flip V, Reverse, Halve FPS */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 8 }}>
                {(
                  [
                    { k: 'flipH', label: 'Flip H', on: spine.flipH, next: { ...spine, flipH: !spine.flipH }, snap: 'Flip H' },
                    { k: 'flipV', label: 'Flip V', on: spine.flipV, next: { ...spine, flipV: !spine.flipV }, snap: 'Flip V' },
                    { k: 'rev', label: 'Reverse', on: spine.reverse, next: { ...spine, reverse: !spine.reverse }, snap: 'Reverse Frames' },
                    { k: 'half', label: '÷2 Frames', on: spine.decimateStep === 2, next: { ...spine, decimateStep: spine.decimateStep === 1 ? 2 : 1 }, snap: 'Halve Frames ÷2' },
                  ] as { k: string; label: string; on: boolean; next: SpineTransformOptions; snap: string }[]
                ).map((b) => (
                  <button
                    key={b.k}
                    type="button"
                    title={b.k === 'half' ? 'Drop every 2nd frame to cut VRAM in half' : undefined}
                    onClick={() => {
                      setSpine(b.next);
                      pushSnapshot(b.snap, color, size, b.next, frameOps);
                    }}
                    className="lib-btn"
                    style={{ height: 32, borderRadius: 8, border: b.on ? '1px solid var(--c-f97316)' : '1px solid rgba(var(--ov),.12)', background: b.on ? 'rgba(var(--acc),.15)' : 'var(--c-171b24)', color: b.on ? 'var(--c-fed7aa)' : 'var(--c-cbd5e1)', fontSize: 12, fontWeight: 600, fontFamily: b.k === 'half' ? B_MONO : undefined }}
                  >
                    {b.label}
                  </button>
                ))}
              </div>

              {/* Alpha Halo / PMA Cleanup */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <FxSwitch on={fxOn('alpha')} onToggle={() => toggleFx('alpha')} label="Alpha Edge" />
                  <span style={bTitle}>Alpha Edge</span>
                </span>
                <span className={offCls('alpha')}>
                <label
                  title={ALPHA_LABELS[spine.alphaCleanup][1]}
                  className="lib-btn"
                  style={{ position: 'relative', height: 32, boxSizing: 'border-box', display: 'flex', alignItems: 'center', padding: '0 12px', borderRadius: 8, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.12)', fontSize: 12, color: 'var(--c-e2e8f0)', cursor: 'pointer' }}
                >
                  {ALPHA_LABELS[spine.alphaCleanup][0]} ▾
                  <select
                    value={spine.alphaCleanup}
                    aria-label="Alpha Edge"
                    onChange={(e) => {
                      const next = { ...spine, alphaCleanup: e.target.value as AlphaCleanupMode };
                      setSpine(next);
                      pushSnapshot(`Alpha: ${next.alphaCleanup}`, color, size, next, frameOps);
                    }}
                    style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
                  >
                    {(Object.keys(ALPHA_LABELS) as AlphaCleanupMode[]).map((m) => (
                      <option key={m} value={m}>{ALPHA_LABELS[m][1]}</option>
                    ))}
                  </select>
                </label>
                </span>
              </div>

              {/* Clean frames: duplicate / empty frame scan */}
              <div style={bSection}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <FxSwitch on={fxOn('clean')} onToggle={() => toggleFx('clean')} label="Clean frames" />
                    <span style={bTitle}>Clean frames</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleScanFrames()}
                    disabled={frameScan === 'scanning' || !fxOn('clean')}
                    className="lib-btn"
                    style={{ height: 28, padding: '0 10px', borderRadius: 7, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.14)', color: 'var(--c-e2e8f0)', fontSize: 12, fontWeight: 600 }}
                  >
                    {frameScan === 'scanning' ? 'Scanning…' : 'Scan dupes / empty'}
                  </button>
                </div>
                {fxOn('clean') && frameScan && frameScan !== 'scanning' && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {frameScan.dupes.length === 0 && frameScan.empty.length === 0 && (
                      <span style={{ fontSize: 12, color: 'var(--c-86efac)' }}>No duplicate or empty frames.</span>
                    )}
                    {frameScan.dupes.length > 0 && (
                      <button type="button" title="Remove the duplicate frames from the timeline" onClick={() => removeSourceFrames(frameScan.dupes, 'Remove duplicate frames')} className="lib-btn" style={warnChip}>
                        {frameScan.dupes.length} duplicate frame{frameScan.dupes.length > 1 ? 's' : ''}
                      </button>
                    )}
                    {frameScan.empty.length > 0 && (
                      <button type="button" title="Remove the empty (fully transparent) frames" onClick={() => removeSourceFrames(frameScan.empty, 'Remove empty frames')} className="lib-btn" style={warnChip}>
                        {frameScan.empty.length} empty frame{frameScan.empty.length > 1 ? 's' : ''}
                      </button>
                    )}
                    {frameScan.first >= 0 && (frameScan.first > 0 || frameScan.last < sequence.frames.length - 1) && (
                      <button
                        type="button"
                        title="Cut the empty frames at the start and the end"
                        onClick={() => {
                          const cut: number[] = [];
                          for (let i = 0; i < sequence.frames.length; i++) if (i < frameScan.first || i > frameScan.last) cut.push(i);
                          removeSourceFrames(cut, 'Trim empty ends');
                        }}
                        className="lib-btn"
                        style={{ ...warnChip, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.12)', color: 'var(--c-cbd5e1)' }}
                      >
                        Trim {String(frameScan.first + 1).padStart(2, '0')} – {String(frameScan.last + 1).padStart(2, '0')}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Result vs original */}
              <div style={bSection}>
                <span style={bTitle}>Result vs original</span>
                {(() => {
                  const useFile = totalBytes > 0;
                  const o = useFile ? totalBytes : origVram;
                  const r = useFile ? estBytes : newVram;
                  if (!o) return null;
                  const pct = Math.round(((r - o) / o) * 100);
                  const bar = (label: string, v: number, res: boolean) => (
                    <div style={{ display: 'grid', gridTemplateColumns: '64px 1fr 72px', alignItems: 'center', gap: 10 }}>
                      <span style={bLabel}>{label}</span>
                      <span style={{ height: 6, borderRadius: 3, background: 'var(--d-hover)', overflow: 'hidden' }}>
                        <span style={{ display: 'block', height: '100%', width: `${Math.min(100, Math.max(2, (v / Math.max(o, r)) * 100))}%`, borderRadius: 3, background: res ? (r <= o ? 'var(--d-green)' : 'var(--d-orange)') : 'var(--d-ink3)' }} />
                      </span>
                      <span style={{ fontFamily: B_MONO, fontSize: 12, textAlign: 'right', color: res && r < o ? 'var(--d-green)' : 'var(--d-ink2)' }}>{useFile && res ? '≈' : ''}{formatBytesCompact(v)}</span>
                    </div>
                  );
                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {bar('Original', o, false)}
                      {bar('Result', r, true)}
                      <span style={{ fontSize: 12, color: 'var(--d-ink2)' }}>
                        {sequence.frames.length} → {playbackOps.length} frames · {useFile ? 'file size' : 'VRAM'} {pct > 0 ? '+' : pct < 0 ? '−' : '±'}{Math.abs(pct)}%
                      </span>
                    </div>
                  );
                })()}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {(
                    [
                      ['Dimensions', `${fmtDim(naturalSize.width || sequence.width || 0, naturalSize.height || sequence.height || 0)} → ${fmtDim(finalOutW, finalOutH)}`, finalOutW * finalOutH < (naturalSize.width || 1) * (naturalSize.height || 1)],
                      ['Frame', `${sequence.frames.length} → ${playbackOps.length}`, playbackOps.length < sequence.frames.length],
                      ['File size', totalBytes > 0 ? `${formatBytesCompact(totalBytes)} → ≈${formatBytesCompact(estBytes)}` : '—', estBytes < totalBytes],
                      ['VRAM', `${formatBytesCompact(origVram)} → ${formatBytesCompact(newVram)}`, newVram < origVram],
                    ] as [string, string, boolean][]
                  ).map(([k, v, better]) => (
                    <div key={k} style={{ padding: '8px 10px', borderRadius: 8, background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.08)', minWidth: 0 }}>
                      <div style={{ fontSize: 11, color: 'var(--c-94a3b8)' }}>{k}</div>
                      <div style={{ fontFamily: B_MONO, fontSize: 12, color: better ? 'var(--c-4ade80)' : 'var(--c-e2e8f0)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{v}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {showTab('size') && (
            <div style={toolsOnly ? { display: 'flex', flexDirection: 'column', gap: 10 } : bSection}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <FxSwitch on={fxOn('size')} onToggle={() => toggleFx('size')} label="Change Size" />
                  <span style={bTitle}>Change Size</span>
                </span>
              </div>

              <div className={offCls('size')} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 5, flex: 1, minWidth: 0 }}>
                  <span style={bLabel}>Canvas width</span>
                  <span style={{ ...bField, height: 34, boxSizing: 'border-box', minWidth: 0 }}>
                  <input
                    type="number"
                    min={8}
                    max={4096}
                    value={size.width}
                    onChange={(e) => {
                      const w = Math.max(8, Number(e.target.value) || 8);
                      const aspect =
                        (spine.trimBounds?.height || naturalSize.height || 1) /
                        Math.max(1, spine.trimBounds?.width || naturalSize.width || 1);
                      setSize((s) => ({
                        ...s,
                        width: w,
                        height: s.lockAspect ? Math.max(8, Math.round(w * aspect)) : s.height,
                      }));
                    }}
                    style={{ width: '100%', minWidth: 0, background: 'transparent', border: 0, outline: 'none', color: 'var(--c-f1f5f9)', fontFamily: B_MONO, fontSize: 12 }}
                  />
                  <span style={{ color: 'var(--c-64748b)', fontFamily: B_MONO, fontSize: 11 }}>px</span>
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => setSize((s) => ({ ...s, lockAspect: !s.lockAspect }))}
                  title="Lock aspect ratio"
                  aria-label="Lock aspect ratio"
                  className="lib-btn"
                  style={{ ...bBtn(size.lockAspect), width: 34, height: 34, padding: 0, flex: 'none', alignSelf: 'flex-end' }}
                >
                  {size.lockAspect ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                </button>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 5, flex: 1, minWidth: 0 }}>
                  <span style={bLabel}>Canvas height</span>
                  <span style={{ ...bField, height: 34, boxSizing: 'border-box', minWidth: 0 }}>
                  <input
                    type="number"
                    min={8}
                    max={4096}
                    value={size.height}
                    onChange={(e) => {
                      const h = Math.max(8, Number(e.target.value) || 8);
                      const aspect =
                        (spine.trimBounds?.width || naturalSize.width || 1) /
                        Math.max(1, spine.trimBounds?.height || naturalSize.height || 1);
                      setSize((s) => ({
                        ...s,
                        height: h,
                        width: s.lockAspect ? Math.max(8, Math.round(h * aspect)) : s.width,
                      }));
                    }}
                    style={{ width: '100%', minWidth: 0, background: 'transparent', border: 0, outline: 'none', color: 'var(--c-f1f5f9)', fontFamily: B_MONO, fontSize: 12 }}
                  />
                  <span style={{ color: 'var(--c-64748b)', fontFamily: B_MONO, fontSize: 11 }}>px</span>
                  </span>
                </label>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={bLabel}>Scale</span>
                <span style={{ fontFamily: B_MONO, fontSize: 11, padding: '1px 6px', borderRadius: 4, background: 'var(--d-hover)', color: 'var(--d-ink)' }}>{size.scalePercent ?? 100}%</span>
              </div>
              <input
                type="range"
                min={10}
                max={200}
                step={5}
                value={size.scalePercent ?? 100}
                aria-label="Scale"
                onChange={(e) => applyScalePct(Number(e.target.value), false)}
                onPointerUp={() => pushSnapshot(`Scale ${size.scalePercent ?? 100}%`, color, size, spine, frameOps)}
                style={{ width: '100%' }}
              />
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {[25, 50, 75, 100, 200].map((pct) => (
                  <button key={pct} type="button" className="lib-btn" onClick={() => applyScalePct(pct, true)} style={{ ...bBtn(size.scalePercent === pct), fontFamily: B_MONO, padding: '0 10px' }}>
                    {pct}%
                  </button>
                ))}
              </div>

              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <FxSwitch on={fxOn('resample')} onToggle={() => toggleFx('resample')} label="Resample" />
                  <span style={bTitle}>Resample</span>
                </span>
                <div style={bSegWrap} className={offCls('resample')}>
                  {(['lanczos', 'nearest'] as ResampleFilter[]).map((rf) => (
                    <button
                      key={rf}
                      type="button"
                      title={rf === 'lanczos' ? 'Smooth (Lanczos)' : 'Crisp pixel art (Nearest)'}
                      onClick={() => setSize((s) => ({ ...s, resampleFilter: rf, pixelated: rf === 'nearest' }))}
                      style={bSeg(size.resampleFilter === rf)}
                    >
                      {rf === 'lanczos' ? 'Smooth' : 'Nearest'}
                    </button>
                  ))}
                </div>
              </div>

              <div className={offCls('size')} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ ...bLabel, marginRight: 'auto' }}>Snap for GPU</span>
                <button
                  type="button"
                  onClick={() => {
                    const next = {
                      ...size,
                      width: snapToMultipleOf4(size.width || naturalSize.width),
                      height: snapToMultipleOf4(size.height || naturalSize.height),
                    };
                    setSize(next);
                    pushSnapshot('Snap ÷4', color, next, spine, frameOps);
                  }}
                  title="Snap width & height to nearest multiple of 4 (ETC2/ASTC friendly)"
                  className="lib-btn"
                  style={{ ...bBtn(), fontFamily: B_MONO }}
                >
                  ÷4
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = {
                      ...size,
                      width: snapToPow2(size.width || naturalSize.width),
                      height: snapToPow2(size.height || naturalSize.height),
                    };
                    setSize(next);
                    pushSnapshot('Snap Power-of-2', color, next, spine, frameOps);
                  }}
                  title="Snap to nearest Power of 2 (128, 256, 512, 1024)"
                  className="lib-btn"
                  style={{ ...bBtn(), fontFamily: B_MONO }}
                >
                  PoT
                </button>
              </div>

              {/* Separate Canvas Size (pad/crop without stretching FX) */}
              <div style={{ ...bSection, gap: 8 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 600, color: 'var(--c-e2e8f0)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={size.useCustomCanvas}
                    onChange={(e) =>
                      setSize((s) => ({
                        ...s,
                        useCustomCanvas: e.target.checked,
                        canvasWidth: s.canvasWidth || s.width,
                        canvasHeight: s.canvasHeight || s.height,
                      }))
                    }
                    className="accent-[#F97316]"
                  />
                  Separate Canvas Size
                  <span style={{ fontWeight: 500, color: 'var(--c-94a3b8)' }}>(pad / crop, no stretch)</span>
                </label>
                {size.useCustomCanvas && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="number"
                      min={8}
                      max={4096}
                      value={size.canvasWidth}
                      aria-label="Canvas width"
                      onChange={(e) => setSize((s) => ({ ...s, canvasWidth: Math.max(8, Number(e.target.value) || 8) }))}
                      style={{ ...bField, flex: 1, minWidth: 0, fontFamily: B_MONO, outline: 'none' }}
                    />
                    <span style={{ color: 'var(--c-94a3b8)' }}>×</span>
                    <input
                      type="number"
                      min={8}
                      max={4096}
                      value={size.canvasHeight}
                      aria-label="Canvas height"
                      onChange={(e) => setSize((s) => ({ ...s, canvasHeight: Math.max(8, Number(e.target.value) || 8) }))}
                      style={{ ...bField, flex: 1, minWidth: 0, fontFamily: B_MONO, outline: 'none' }}
                    />
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--c-94a3b8)' }}>
                  <span>Output</span>
                  <span style={{ fontFamily: B_MONO, color: 'var(--c-f1f5f9)' }}>
                    {finalOutW}×{finalOutH}
                  </span>
                </div>
              </div>
              </div>
            </div>
          )}

          {/* Organization: Tags, Rating, Review Status, Boards, Notes (VFX Studio only; the library has its own tags) */}
          {!toolsOnly && (
          <div className="rounded-lg bg-[var(--c-131720)] border border-[var(--c-202634)] px-2.5 py-2 space-y-2">
            <button
              type="button"
              onClick={() => setShowMetaSection((v) => !v)}
              className="w-full flex items-center justify-between text-[11px] font-medium text-[var(--c-c8d0df)]"
            >
              <span className="inline-flex items-center gap-1.5">
                <Tag className="w-3 h-3 text-[var(--c-fb923c)]" />
                Tags, Review Status &amp; Notes
              </span>
              {showMetaSection ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>

            {showMetaSection && (
              <div className="space-y-2.5 pt-1.5 border-t border-[var(--c-1e2432)] text-[11px]">
                {/* Status + Star Rating */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    {(['none', 'wip', 'review', 'approved'] as ReviewStatus[]).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => onUpdateMeta(sequence.id, { status: st })}
                        className={`px-2 py-0.5 rounded text-[10px] capitalize ${
                          meta.status === st
                            ? 'bg-[var(--c-f97316)] text-white font-semibold'
                            : 'bg-[var(--c-0d0f13)] text-[var(--c-8a94a6)] hover:text-[var(--ink-hi)]'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-0.5">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() =>
                          onUpdateMeta(sequence.id, {
                            rating: meta.rating === star ? 0 : star,
                          })
                        }
                        className={`text-sm leading-none ${
                          star <= meta.rating ? 'text-[var(--c-fbbf24)]' : 'text-[var(--c-3b4254)] hover:text-[var(--c-fde68a)]'
                        }`}
                      >
                        ★
                      </button>
                    ))}
                  </div>
                </div>

                {/* Tags */}
                <div className="space-y-1">
                  <div className="flex flex-wrap gap-1">
                    {meta.tags.map((t) => (
                      <span
                        key={t}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--c-1b2335)] text-[10px] text-[var(--c-93c5fd)]"
                      >
                        #{t}
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateMeta(sequence.id, {
                              tags: meta.tags.filter((x) => x !== t),
                            })
                          }
                          className="hover:text-[var(--c-fb7185)]"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={tagInput}
                      onChange={(e) => setTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && tagInput.trim()) {
                          const clean = tagInput.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
                          if (clean && !meta.tags.includes(clean)) {
                            onUpdateMeta(sequence.id, { tags: [...meta.tags, clean] });
                          }
                          setTagInput('');
                        }
                      }}
                      placeholder="Add tag (slash, hit, aura) + Enter..."
                      className="flex-1 h-6 px-2 rounded bg-[var(--c-0d0f13)] border border-[var(--c-252b37)] text-[10px] text-[var(--c-e6eaf2)]"
                    />
                  </div>
                </div>

                {/* Project Boards */}
                {availableCollections.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <Bookmark className="w-3 h-3 text-[var(--c-7e8799)] mr-0.5" />
                    {availableCollections.map((col) => {
                      const active = meta.collections.includes(col);
                      return (
                        <button
                          key={col}
                          type="button"
                          onClick={() =>
                            onUpdateMeta(sequence.id, {
                              collections: active
                                ? meta.collections.filter((c) => c !== col)
                                : [...meta.collections, col],
                            })
                          }
                          className={`px-1.5 py-0.5 rounded text-[10px] ${
                            active
                              ? 'bg-[var(--c-059669)] text-white'
                              : 'bg-[var(--c-0d0f13)] text-[var(--c-8a94a6)] hover:text-[var(--ink-hi)]'
                          }`}
                        >
                          {col}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Notes */}
                <textarea
                  rows={2}
                  value={meta.notes}
                  onChange={(e) => onUpdateMeta(sequence.id, { notes: e.target.value })}
                  placeholder="Artist notes, Spine slot name, or review feedback..."
                  className="w-full p-2 rounded bg-[var(--c-0d0f13)] border border-[var(--c-252b37)] text-[11px] text-[var(--c-e6eaf2)] resize-none focus:outline-none focus:border-[var(--c-f97316)]"
                />
              </div>
            )}
          </div>
          )}

          {showTab('export') && (
            <div style={toolsOnly ? { display: 'flex', flexDirection: 'column', gap: 10 } : bSection}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={bTitle}>Export for Engine &amp; Review</span>
                {exportNote && <span style={{ fontSize: 11, color: 'var(--c-fb923c)' }}>{exportNote}</span>}
              </div>
              {(
                [
                  { key: 'atlas', icon: <Archive className="w-4 h-4" color="var(--c-fb923c)" />, title: 'Atlas Pack', hint: 'Sprite sheet PNG + Spine .atlas + Unity/Cocos .json + Godot .tres (ZIP)', run: handleExportEngineAtlasPack },
                  { key: 'video', icon: <Film className="w-4 h-4" color="var(--c-4ade80)" />, title: 'Black Video', hint: 'MP4/WebM preview on black for team review', run: handleExportVideo },
                  { key: 'zip', icon: <Eye className="w-4 h-4" color="var(--c-fcd34d)" />, title: 'PNG Zip', hint: 'All processed PNG frames in a ZIP', run: handleDownloadFramesZip },
                ] as const
              ).map((x) => (
                <button
                  key={x.key}
                  type="button"
                  disabled={isExporting}
                  onClick={() => void x.run()}
                  title={x.hint}
                  className="lib-btn"
                  style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px', borderRadius: 10, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.08)', textAlign: 'left', opacity: isExporting ? 0.6 : 1 }}
                >
                  <span style={{ flex: 'none', width: 32, height: 32, borderRadius: 8, background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.1)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{x.icon}</span>
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 13, fontWeight: 700, color: 'var(--c-f1f5f9)' }}>{x.title}</span>
                    <span style={{ display: 'block', fontSize: 12, color: 'var(--c-94a3b8)', whiteSpace: 'normal' }}>{x.hint}</span>
                  </span>
                </button>
              ))}
              <div style={{ fontSize: 11, color: 'var(--c-94a3b8)', lineHeight: 1.5 }}>
                Exports use the current Color, Optimize and Size settings. Overwrite and Save as New below write PNGs next to the source.
              </div>
            </div>
          )}
        </div>
      )}

      {/* STICKY BOTTOM SAVE & FILE ACTION FOOTER — Never cut off! */}
      <div style={{ flex: 'none', padding: splitLayout ? '12px 18px' : '10px 18px', borderTop: '1px solid rgba(var(--ov),.1)', background: 'var(--c-0e1117)', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button
            type="button"
            onClick={handleTriggerOverwrite}
            title={hasLiveFsHandle ? 'Backs up the original frames into .vfx_backup/ before overwriting' : 'Overwrite the frames'}
            className="lib-btn lib-btn-primary"
            style={{ height: splitLayout ? 36 : 34, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, background: 'var(--c-f97316)', border: 0, borderRadius: 8, color: '#FFFFFF', fontSize: 13, fontWeight: 700 }}
          >
            <Save className="w-4 h-4" />
            Overwrite
          </button>
          <button
            type="button"
            onClick={() =>
              onCreateNewFromSequence(sequence, renderAllProcessedFrames, {
                width: finalOutW,
                height: finalOutH,
              })
            }
            className="lib-btn"
            style={{ height: splitLayout ? 36 : 34, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.16)', borderRadius: 8, color: 'var(--c-f1f5f9)', fontSize: 13, fontWeight: 700 }}
          >
            <Plus className="w-4 h-4" />
            Save as New
          </button>
        </div>
        {splitLayout && (
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--c-94a3b8)' }}>
            <span>
              Backup: <span style={{ fontFamily: B_MONO }}>.vfx_backup/</span>
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: hasLiveFsHandle ? 'var(--c-4ade80)' : 'var(--c-64748b)' }} />
              Auto {hasLiveFsHandle ? 'ON' : 'OFF'}
            </span>
          </div>
        )}
      </div>
    </aside>
  );
};
