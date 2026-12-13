import { useEffect, useState } from 'react';

// Light / dark theme. 'system' follows Windows (or the browser). The choice is kept in localStorage;
// index.html applies it before the first paint with the same rule.
export type ThemePref = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

const KEY = 'fxstack-theme';
const EVENT = 'fxstack-theme';
const lightQuery = () => (typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: light)') : null);

export function themePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function resolveTheme(pref: ThemePref): Theme {
  if (pref !== 'system') return pref;
  return lightQuery()?.matches ? 'light' : 'dark';
}

function apply(pref: ThemePref) {
  document.documentElement.setAttribute('data-theme', resolveTheme(pref));
}

export function setThemePref(pref: ThemePref) {
  try {
    if (pref === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    /* storage off: the choice lasts until the window closes */
  }
  apply(pref);
  window.dispatchEvent(new Event(EVENT));
}

/** Current theme, kept in step with the user's choice, Windows, and other windows of the app. */
export function useTheme(): { theme: Theme; pref: ThemePref; setPref: (p: ThemePref) => void } {
  const [pref, setPref] = useState<ThemePref>(themePref);
  const [theme, setTheme] = useState<Theme>(() => resolveTheme(themePref()));
  useEffect(() => {
    const sync = () => {
      const p = themePref();
      apply(p);
      setPref(p);
      setTheme(resolveTheme(p));
    };
    const q = lightQuery();
    q?.addEventListener('change', sync);
    window.addEventListener(EVENT, sync);
    const onStorage = (e: StorageEvent) => { if (e.key === KEY) sync(); };
    window.addEventListener('storage', onStorage);
    return () => {
      q?.removeEventListener('change', sync);
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  return { theme, pref, setPref: setThemePref };
}
