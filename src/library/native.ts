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
