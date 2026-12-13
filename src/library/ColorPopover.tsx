import { useEffect, useRef, useState } from 'react';

const mono = "'JetBrains Mono', monospace";
const RECENT_KEY = 'spinestage_recent_bg_colors';

function hsvToHex(h: number, s: number, v: number): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  const to = (x: number) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${to(f(5))}${to(f(3))}${to(f(1))}`.toUpperCase();
}
function hexToHsv(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})/i.exec(hex);
  if (!m) return [262, 0.75, 0.93];
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, max ? d / max : 0, max];
}
export function readRecentColors(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 5) : [];
  } catch {
    return [];
  }
}
function pushRecent(hex: string) {
  const next = [hex, ...readRecentColors().filter((c) => c !== hex)].slice(0, 5);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* storage full or blocked */
  }
}

interface Props {
  /** '#RRGGBB' or '#RRGGBBAA' */
  value: string;
  onApply: (hex: string) => void;
  onReset: () => void;
  onClose: () => void;
  style?: React.CSSProperties;
}

/** "Custom background color" popover of the Split board: SV square, hue bar, HEX, opacity, recent colours. */
export function ColorPopover({ value, onApply, onReset, onClose, style }: Props) {
  const [hsv, setHsv] = useState<[number, number, number]>(() => hexToHsv(value));
  const [alpha, setAlpha] = useState(() => (value.length === 9 ? parseInt(value.slice(7), 16) / 255 : 1));
  const [hexDraft, setHexDraft] = useState(() => value.slice(0, 7).toUpperCase());
  const [recent] = useState(readRecentColors);
  const boxRef = useRef<HTMLDivElement>(null);
  const hex = hsvToHex(...hsv);

  useEffect(() => setHexDraft(hex), [hex]);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', down);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('keydown', key);
    };
  }, [onClose]);

  const drag = (el: HTMLElement, e: React.PointerEvent, fn: (x: number, y: number) => void) => {
    el.setPointerCapture(e.pointerId);
    const apply = (cx: number, cy: number) => {
      const r = el.getBoundingClientRect();
      fn(Math.max(0, Math.min(1, (cx - r.left) / r.width)), Math.max(0, Math.min(1, (cy - r.top) / r.height)));
    };
    apply(e.clientX, e.clientY);
    const move = (ev: PointerEvent) => apply(ev.clientX, ev.clientY);
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };
  const result = alpha >= 0.999 ? hex : `${hex}${Math.round(alpha * 255).toString(16).padStart(2, '0').toUpperCase()}`;

  return (
    <div
      ref={boxRef}
      role="dialog"
      aria-label="Custom background color"
      style={{ width: 244, boxSizing: 'border-box', padding: 12, borderRadius: 12, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.18)', boxShadow: '0 12px 32px rgba(0,0,0,.55)', display: 'flex', flexDirection: 'column', gap: 10, zIndex: 8, ...style }}
    >
      <div style={{ fontWeight: 700, fontSize: 13 }}>Custom background color</div>
      <div
        onPointerDown={(e) => drag(e.currentTarget, e, (x, y) => setHsv(([h]) => [h, x, 1 - y]))}
        style={{ position: 'relative', height: 112, borderRadius: 8, background: `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,hsl(${hsv[0]},100%,50%))`, border: '1px solid rgba(var(--ov),.2)', cursor: 'crosshair', touchAction: 'none' }}
      >
        <span style={{ position: 'absolute', left: `${hsv[1] * 100}%`, top: `${(1 - hsv[2]) * 100}%`, width: 14, height: 14, margin: '-7px 0 0 -7px', borderRadius: '50%', border: '2px solid #fff', boxShadow: '0 0 0 1px rgba(0,0,0,.5)', boxSizing: 'border-box', pointerEvents: 'none' }} />
      </div>
      <div
        onPointerDown={(e) => drag(e.currentTarget, e, (x) => setHsv(([, s, v]) => [x * 359.9, s, v]))}
        style={{ position: 'relative', height: 12, borderRadius: 6, background: 'linear-gradient(90deg,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)', cursor: 'pointer', touchAction: 'none' }}
      >
        <span style={{ position: 'absolute', left: `${(hsv[0] / 360) * 100}%`, top: -2, width: 16, height: 16, marginLeft: -8, borderRadius: '50%', border: '2px solid #fff', background: hex, boxSizing: 'border-box', pointerEvents: 'none' }} />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ width: 28, height: 28, boxSizing: 'border-box', borderRadius: 6, background: hex, border: '1px solid rgba(var(--ov),.3)' }} />
        <span style={{ fontSize: 12, color: 'var(--c-94a3b8)' }}>HEX</span>
        <input
          type="text"
          value={hexDraft}
          aria-label="Background color code"
          onChange={(e) => {
            const v = e.target.value.trim();
            setHexDraft(v);
            const full = v.startsWith('#') ? v : `#${v}`;
            if (/^#[0-9a-f]{6}$/i.test(full)) setHsv(hexToHsv(full));
          }}
          style={{ flex: 1, minWidth: 0, height: 28, boxSizing: 'border-box', padding: '0 8px', background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.14)', borderRadius: 6, color: 'var(--c-f1f5f9)', fontFamily: mono, fontSize: 12, outline: 'none' }}
        />
      </div>
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--c-94a3b8)', marginBottom: 6 }}>
          <span>Opacity</span>
          <span style={{ fontFamily: mono, color: 'var(--c-e2e8f0)' }}>{Math.round(alpha * 100)}%</span>
        </div>
        <div
          onPointerDown={(e) => drag(e.currentTarget, e, (x) => setAlpha(Math.round(x * 100) / 100))}
          style={{ height: 6, borderRadius: 3, backgroundColor: 'var(--c-1b1f28)', backgroundImage: 'conic-gradient(var(--c-3a4150) 25%,var(--c-1b1f28) 0 50%,var(--c-3a4150) 0 75%,var(--c-1b1f28) 0)', backgroundSize: '8px 8px', position: 'relative', cursor: 'pointer', touchAction: 'none' }}
        >
          <div style={{ position: 'absolute', inset: 0, borderRadius: 3, background: `linear-gradient(90deg,${hex}00,${hex})` }} />
          <span style={{ position: 'absolute', left: `calc(${alpha * 100}% - 8px)`, top: -5, width: 16, height: 16, boxSizing: 'border-box', borderRadius: '50%', border: '2px solid #fff', background: hex, pointerEvents: 'none' }} />
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ fontSize: 11, color: 'var(--c-94a3b8)', marginRight: 4 }}>Recent</span>
        {recent.length === 0 && <span style={{ fontSize: 11, color: 'var(--c-64748b)' }}>none yet</span>}
        {recent.map((c) => (
          <button key={c} type="button" title={c} aria-label={`Recent colour ${c}`} onClick={() => setHsv(hexToHsv(c))} className="lib-swatch" style={{ width: 20, height: 20, padding: 0, borderRadius: 5, background: c, border: '1px solid rgba(255,255,255,.25)' }} />
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          type="button"
          onClick={() => {
            pushRecent(hex);
            onApply(result);
          }}
          className="lib-btn lib-btn-primary"
          style={{ flex: 1, height: 30, background: 'var(--c-f97316)', border: 0, borderRadius: 7, color: '#FFFFFF', fontSize: 12, fontWeight: 700 }}
        >
          Apply
        </button>
        <button type="button" onClick={onReset} className="lib-btn" style={{ height: 30, padding: '0 12px', background: 'transparent', border: '1px solid rgba(var(--ov),.18)', borderRadius: 7, color: 'var(--c-cbd5e1)', fontSize: 12, fontWeight: 600 }}>
          Reset
        </button>
      </div>
    </div>
  );
}
