import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../theme';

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
      className="fx-iconbtn"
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
