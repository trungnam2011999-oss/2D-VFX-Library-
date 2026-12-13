/** Thin wrapper over the Electron preload bridge (absent in a plain browser). */
export interface SpinestageNative {
  pickFolderPath(): Promise<string | null>;
  showItemInFolder(p: string): Promise<boolean>;
  /** New Explorer window with the item selected (older preload builds may not have it). */
  revealInNewWindow?(p: string): Promise<boolean>;
  openPath(p: string): Promise<boolean>;
  trashItem(p: string): Promise<boolean>;
  startDrag(p: string): void;
  exists(p: string): Promise<boolean>;
  /** Absolute path of an opened folder, found from its name and a few entry names (older builds lack it). */
  locateFolder?(name: string, sample: string[], hints: string[]): Promise<string | null>;
  /** The shared library file (library-data/library.json), one section per library kind. */
  libraryRead?(kind: string): Promise<string | null>;
  libraryWrite?(kind: string, text: string): Promise<boolean>;
  libraryPath?(): Promise<string>;
  /** The Library folder ('' until chosen) and choosing it: the shared file moves into it. */
  libraryHome?(): Promise<string>;
  setLibraryHome?(p?: string): Promise<{ file: string; home: string; copiedFrom: string | null } | null>;
  nextPackName?(): Promise<string | null>;
  pickPackSource?(): Promise<PackSource | null>;
  addPack?(o: { source: string; name?: string; move?: boolean }): Promise<AddPackResult>;
  /** A folder dropped on Add pack: its absolute path, then its summary (newer preload builds only). */
  pathForFile?(f: File): string;
  inspectPackSource?(p: string): Promise<PackSource | null>;
  onAddPackProgress?(cb: (p: { done: number; total: number }) => void): () => void;
  /** Import to Spine (desktop app with Python 3 and Spine installed). */
  spineEnv?(spineExe?: string): Promise<SpineEnv>;
  spineInfo?(file: string, spineExe?: string): Promise<SpineResult>;
  spineImport?(opts: SpineImportOptions, spineExe?: string): Promise<SpineResult>;
  spineCancel?(): Promise<boolean>;
  /** Converts the FX and exports the project ahead of time (cached); pass the manifest to spineImport. */
  spinePrepare?(opts: { source: string; target: string; version: string; targetSkeletons?: string[] }, spineExe?: string): Promise<SpineResult>;
  /** The project open in the Spine editor (read from its window title and recent list). */
  spineOpenProject?(): Promise<SpineOpenProject>;
  /** Opens a project in Spine (handed to the running Spine window when there is one). */
  openInSpine?(file: string, spineExe?: string): Promise<boolean>;
  pickSpineFile?(kind: 'project' | 'exe'): Promise<string | null>;
  onSpineLog?(cb: (line: string) => void): () => void;
}

export interface SpineEnv {
  python: string | null;
  script: string | null;
  spine: string | null;
}

export interface SpineResult {
  ok?: boolean;
  error?: string;
  version?: string;
  skeletons?: string[];
  output?: string;
  skeleton?: string;
  images?: number;
  /** in place: the project file was rewritten; the previous one is kept here */
  inPlace?: boolean;
  backup?: string;
  /** Spine was asked to open the project again */
  reloaded?: boolean;
  /** spinePrepare: the prepared data, and whether it came from the cache */
  manifest?: string;
  cached?: boolean;
}

export interface SpineOpenProject {
  supported?: boolean;
  running: boolean;
  /** project name from the window title; null when Spine shows no project */
  name?: string | null;
  /** unsaved changes in Spine */
  dirty?: boolean;
  /** full path (null when it is not in Spine's recent list) */
  path?: string | null;
  mtime?: number;
  title?: string;
}

export interface SpineImportOptions {
  source: string;
  target: string;
  output: string;
  /** write into target itself (the project open in Spine); output is ignored */
  inPlace?: boolean;
  /** skeleton: the FX becomes a new skeleton (A). merge: merged into targetSkeleton (B). */
  mode: 'skeleton' | 'merge';
  version?: string;
  targetSkeleton?: string;
  wrapBone?: string;
  mergeAnims?: boolean;
  skeletonName?: string;
  /** merge: put the FX into targetSkeleton itself (the project is rebuilt) instead of adding <skeleton>_<fx> */
  replace?: boolean;
  /** from spinePrepare */
  prepared?: string;
  /** the project's skeletons (already read by the dialog) */
  targetSkeletons?: string[];
}

export function getNative(): SpinestageNative | null {
  const n = (window as unknown as { spinestageNative?: SpinestageNative }).spinestageNative;
  return n ?? null;
}

const key = (kind: string) => `spinestage_library_abs_root_${kind}`;

/** File System Access handles carry no absolute path, so the user links it once (Electron only). */
export function getAbsRoot(kind: string): string {
  try {
    return localStorage.getItem(key(kind)) ?? '';
  } catch {
    return '';
  }
}

export function setAbsRoot(kind: string, p: string): void {
  try {
    if (p) localStorage.setItem(key(kind), p);
    else localStorage.removeItem(key(kind));
  } catch {
    /* ignore */
  }
}

const histKey = 'spinestage_library_abs_history';

/** Absolute folder paths linked or found before: hints for locating the next opened folder. */
export function absHistory(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(histKey) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberAbs(p: string): void {
  try {
    const list = [p, ...absHistory().filter((x) => x.toLowerCase() !== p.toLowerCase())].slice(0, 20);
    localStorage.setItem(histKey, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

export function joinAbs(root: string, rel: string[]): string {
  const sep = root.includes('\\') ? '\\' : '/';
  return [root.replace(/[\\/]+$/, ''), ...rel].join(sep);
}

export interface PackSource {
  path: string;
  name: string;
  skeletons: number;
  missing: number;
  files: number;
  bytes: number;
  /** Skeleton folders without thumbnails, relative to the picked folder ('/' separated). */
  missingDirs?: string[];
}

export interface AddPackResult {
  ok: boolean;
  error?: string;
  name?: string;
  path?: string;
  skeletons?: number;
  missingThumbs?: number;
  files?: number;
}
