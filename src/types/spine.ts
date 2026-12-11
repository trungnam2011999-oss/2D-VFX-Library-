export type SpineVersionTag = 'auto' | '4.3' | '4.2' | '4.1' | '4.0' | '3.8' | '3.7';

export type BackgroundMode =
  | 'checker'
  | 'dark'
  | 'slate'
  | 'light'
  | 'green'
  | 'custom'
  | 'custom-image'
  | 'split';

export type StageCameraFrame = 'off' | '9:16' | '16:9';

export type PmaMode = 'auto' | 'on' | 'off';

export type ExportFormat = 'png-zip' | 'spritesheet-zip' | 'gif-zip' | 'webm-zip';

export type FramingMode = 'per-animation' | 'uniform';

export interface SpineAnimationInfo {
  name: string;
  duration: number;
}

export interface SpineSkinInfo {
  name: string;
}

export interface SpineBundleFiles {
  id: string;
  name: string;
  skeletonFileName: string;
  sourcePath?: string;
  folderPath?: string;
  isBinary: boolean;
  skeletonData: string | ArrayBuffer;
  atlasFileName: string;
  atlasText: string;
  /** Map of normalized/original filename -> HTMLImageElement or Blob URL */
  textures: Record<string, { url: string; fileName: string; width?: number; height?: number }>;
  requiredPages: string[];
  missingPages: string[];
  detectedVersion: string;
  isDemo?: boolean;
}

export type WorkspaceFileKind = 'spine-json' | 'spine-binary' | 'atlas' | 'image' | 'other';

export interface WorkspaceFileItem {
  id: string;
  name: string;
  path: string;
  folderPath: string;
  ext: string;
  kind: WorkspaceFileKind;
  size?: number;
  bundleId?: string;
  detectedVersion?: string;
  hasMissingTextures?: boolean;
  url?: string;
  getUrl?: () => Promise<string>;
  getBlob?: () => Promise<Blob>;
  getTextPreview?: () => Promise<string>;
}

export interface WorkspaceFolderNode {
  id: string;
  name: string;
  path: string;
  folders: WorkspaceFolderNode[];
  files: WorkspaceFileItem[];
  skeletonCount: number;
  totalFileCount: number;
}

export interface BundleThumbnailInfo {
  bundleId: string;
  dataUrl: string;
  spineVersion: string;
  animationsCount: number;
  bonesCount: number;
  firstAnimation: string;
  status: 'ready' | 'error';
}

export interface DebugOverlayOptions {
  bones: boolean;
  regions: boolean;
  meshes: boolean;
  bounds: boolean;
  origin: boolean;
}

export interface RenderTransformOptions {
  pmaMode: PmaMode;
  flipX: boolean;
  flipY: boolean;
  scale: number;
  backgroundMode: BackgroundMode;
  customBgColor: string;
  customBgImageUrl?: string | null;
  customBgImageFit?: 'cover' | 'contain';
}

export interface BatchExportConfig {
  animations: string[];
  format: ExportFormat;
  fps: number;
  resolution: number; // width/height max square size e.g. 512, 1024, 2048
  paddingPercent: number;
  framingMode: FramingMode;
  transparentBg: boolean;
  bgColor: string;
  pmaMode: PmaMode;
  flipX: boolean;
  flipY: boolean;
}

export interface ExportProgress {
  active: boolean;
  currentAnimation: string;
  animationIndex: number;
  totalAnimations: number;
  currentFrame: number;
  totalFrames: number;
  phase: 'preparing' | 'rendering' | 'encoding' | 'packaging' | 'done' | 'error';
  message: string;
}

export interface ExportHistoryItem {
  id: string;
  createdAt: number;
  bundleName: string;
  format: ExportFormat;
  animationCount: number;
  fps: number;
  resolution: number;
  fileName: string;
  fileSizeBytes: number;
  downloadUrl: string;
  previewDataUrl?: string;
}
