import { useEffect, useState } from 'react';

// App-wide settings kept in localStorage, shared by every window of the app.

/** Thumbnail previews in grids and lists: every visible one plays, only the hovered one, or none (slow PCs). */
export type ThumbPreviewMode = 'live' | 'hover' | 'off';
export const THUMB_MODES: ThumbPreviewMode[] = ['live', 'hover', 'off'];
export const THUMB_MODE_LABEL: Record<ThumbPreviewMode, string> = { live: 'Live', hover: 'On hover', off: 'Off' };

const KEY = 'fxstack-thumb-preview';
const EVENT = 'fxstack-thumb-preview';

export function thumbPreviewMode(): ThumbPreviewMode {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'hover' || v === 'off' ? v : 'live';
  } catch {
    return 'live';
  }
}

export function setThumbPreviewMode(mode: ThumbPreviewMode) {
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    /* storage off: lasts until the window closes */
  }
  window.dispatchEvent(new Event(EVENT));
}

export function useThumbPreviewMode(): [ThumbPreviewMode, (m: ThumbPreviewMode) => void] {
  const [mode, setMode] = useState<ThumbPreviewMode>(thumbPreviewMode);
  useEffect(() => {
    const sync = () => setMode(thumbPreviewMode());
    const onStorage = (e: StorageEvent) => { if (e.key === KEY) sync(); };
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  return [mode, setThumbPreviewMode];
}
