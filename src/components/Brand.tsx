import { useEffect, useRef, useState } from 'react';
import { Moon, SlidersHorizontal, Sun } from 'lucide-react';
import { useTheme } from '../theme';
import { THUMB_MODES, THUMB_MODE_LABEL, useThumbPreviewMode } from '../settings';

/** FXStack logo mark: three stacked frames, a sparkle and an orange spark. */
export function FxStackMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" style={{ flex: 'none' }}>
      <rect x="22" y="6" width="34" height="34" rx="9" fill="#BCD0FF" />
      <rect x="15" y="13" width="34" height="34" rx="9" fill="#6E98FF" />
      <rect x="8" y="20" width="36" height="36" rx="10" fill="#1557FF" />
      <path d="M26 27c1.1 4.6 2.6 6.1 7.2 7.2-4.6 1.1-6.1 2.6-7.2 7.2-1.1-4.6-2.6-6.1-7.2-7.2 4.6-1.1 6.1-2.6 7.2-7.2z" fill="#fff" />
      <circle cx="51" cy="51" r="4.2" fill="#FF8A3D" />
    </svg>
  );
}

/** Moon / sun button in the top bar: switches between the light and the dark theme. */
export function ThemeToggle() {
  const { theme, setPref } = useTheme();
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className="fx2-btn icon"
      title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
      aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      onClick={() => {
        const root = document.documentElement;
        root.classList.add('fx-theme-anim');
        setPref(next);
        window.setTimeout(() => root.classList.remove('fx-theme-anim'), 260);
      }}
    >
      {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
    </button>
  );
}

/** Settings button in the top bar: Appearance, Performance (thumbnail previews), and extra items. */
export function SettingsButton({ children }: { children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { pref, setPref } = useTheme();
  const [thumbs, setThumbs] = useThumbPreviewMode();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" className="fx2-btn icon" title="Settings" aria-label="Settings" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <SlidersHorizontal />
      </button>
      {open && (
        <div className="fx2-pop fx2" role="dialog" aria-label="Settings" style={{ right: 0, top: 'calc(100% + 8px)', width: 400 }}>
          <h5>Appearance</h5>
          <div className="fx2-themes">
            {(['light', 'dark', 'system'] as const).map((p) => (
              <button key={p} type="button" aria-pressed={pref === p} onClick={() => setPref(p)}>
                <i className={`fx2-theme-sw ${p}`} />
                <span>
                  {p === 'light' ? 'Light' : p === 'dark' ? 'Dark' : 'System'}
                  {p === 'system' && <small> (Windows)</small>}
                </span>
              </button>
            ))}
          </div>
          <div className="hint">System follows Windows. The moon button in the top bar switches light / dark quickly; the app remembers it.</div>
          <h5 style={{ marginTop: 16 }}>Performance</h5>
          <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 6 }}>Thumbnail previews</div>
          <div className="fx2-seg">
            {THUMB_MODES.map((m) => (
              <button key={m} type="button" aria-pressed={thumbs === m} onClick={() => setThumbs(m)}>
                {THUMB_MODE_LABEL[m]}
              </button>
            ))}
          </div>
          <div className="hint">For a slow PC pick On hover or Off. Off: no video plays in the grid; the large preview still plays.</div>
          {children && (
            <>
              <div className="fx2-sep" style={{ margin: '14px 0 8px' }} />
              <div onClick={() => setOpen(false)}>{children}</div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
