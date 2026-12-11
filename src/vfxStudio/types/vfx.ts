export interface VfxFrame {
  name: string;
  url?: string;
  sizeBytes?: number;
  frameNumber: number | null;
  file?: File;
  fileHandle?: FileSystemFileHandle;
}

export interface VfxSequence {
  id: string;
  name: string;
  stem: string;
  separator: string;
  padding: number;
  tailSuffix: string;
  extension: string;
  folderPath: string;
  groupName: string;
  relativePath: string;
  frames: VfxFrame[];
  width?: number;
  height?: number;
  isDemo?: boolean;
}

export interface VfxFolderGroup {
  path: string;
  name: string;
  sequences: VfxSequence[];
}

export type BackdropMode = 'checker' | 'white' | 'black' | 'gray' | 'green' | 'custom' | 'split';
export type ChannelMode = 'rgb' | 'alpha';
export type LoopMode = 'loop' | 'pingpong' | 'once';
export type ThumbFrameMode = 'first' | 'middle';
export type TintBlendMode = 'tint' | 'multiply' | 'screen';
export type PivotGuideMode = 'off' | 'center' | 'bottom';
export type PreviewBlendMode = 'normal' | 'additive' | 'screen';
export type WindowPaneId = 'A' | 'B';
export type GradientChannel = 'luminance' | 'alpha' | 'r' | 'g' | 'b';
export type ResampleFilter = 'lanczos' | 'nearest';
export type AlphaCleanupMode = 'none' | 'defringe-white' | 'defringe-black' | 'premultiply';
export type ReviewStatus = 'none' | 'wip' | 'review' | 'approved';
export type DeviceFrameOverlay = 'off' | '9:16' | '16:9';

export interface TrimBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  origWidth: number;
  origHeight: number;
  savedPercent: number;
}

export interface FrameEditOp {
  id: string;
  sourceIndex: number;
  blendWithIndex?: number;
  offsetX: number;
  offsetY: number;
}

export interface SpineTransformOptions {
  flipH: boolean;
  flipV: boolean;
  reverse: boolean;
  decimateStep: 1 | 2;
  trimBounds: TrimBounds | null;
  keepPivotCentered: boolean;
  alphaCleanup: AlphaCleanupMode;
  trimIn: number;
  trimOut: number; // -1 means last frame
}

export interface GradientStop {
  id: string;
  position: number; // 0..100
  color: string; // #RRGGBB
}

export interface GradientMapSettings {
  enabled: boolean;
  strength: number; // 0..100
  channel: GradientChannel;
  stops: GradientStop[];
}

export interface CurvesSettings {
  shadows: number; // -50..50
  midtones: number; // -50..50
  highlights: number; // -50..50
}

export interface ColorAdjustments {
  hue: number;
  saturation: number;
  brightness: number;
  contrast: number;
  tintColor: string;
  tintOpacity: number;
  tintBlendMode: TintBlendMode;
  curves: CurvesSettings;
  gradientMap: GradientMapSettings;
}

export interface SizeAdjustments {
  width: number;
  height: number;
  scalePercent: number;
  lockAspect: boolean;
  pixelated: boolean;
  resampleFilter: ResampleFilter;
  canvasWidth: number;
  canvasHeight: number;
  useCustomCanvas: boolean;
}

export interface SavedToolPreset {
  id: string;
  name: string;
  createdAt: number;
  color: ColorAdjustments;
  scalePercent: number;
  alphaCleanup: AlphaCleanupMode;
  resampleFilter: ResampleFilter;
}

export interface SequenceMeta {
  tags: string[];
  rating: number; // 0..5
  status: ReviewStatus;
  notes: string;
  collections: string[];
}

export interface BudgetConfig {
  enabled?: boolean;
  maxWidth: number;
  maxHeight: number;
  maxFrames: number;
  maxVramMb: number;
}

export interface AdvancedFilterState {
  tag: string;
  status: ReviewStatus | 'all';
  minFrames: number;
  maxFrames: number;
  overBudgetOnly: boolean;
  collection: string;
}

export interface OperationLogEntry {
  id: string;
  timestamp: number;
  action: 'overwrite' | 'save-new' | 'delete' | 'rename' | 'import' | 'batch' | 'backup' | 'export';
  target: string;
  detail: string;
}

export interface OverwriteSummary {
  sequenceName: string;
  folderName: string;
  frameCountBefore: number;
  frameCountAfter: number;
  oldWidth: number;
  oldHeight: number;
  newWidth: number;
  newHeight: number;
  vramBeforeBytes: number;
  vramAfterBytes: number;
  actions: string[];
  willBackupToDisk: boolean;
}

export interface ExeBuildConfig {
  appName: string;
  bundleMode: 'onefile' | 'onedir';
  hideConsole: boolean;
  defaultFps: number;
  defaultColumns: 2 | 3 | 4;
  defaultBackdrop: 'checker' | 'black' | 'gray' | 'white';
}

export interface PendingConflictItem {
  id: string;
  originalName: string;
  proposedName: string;
  resolution: 'rename' | 'overwrite' | 'skip';
  frameCount: number;
  extension: string;
  sequence: VfxSequence;
}
