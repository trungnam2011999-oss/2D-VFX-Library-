import { useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface Props {
  /** Which pane this splitter resizes: 'left' grows when dragged right, 'right' grows when dragged left. */
  side: 'left' | 'right';
  width: number;
  min: number;
  max: number;
  collapsed: boolean;
  onResize: (w: number) => void;
  onDragging: (on: boolean) => void;
  onToggle: () => void;
  label: string;
}

/** Thin draggable handle between panes. Drag resizes, double-click or the chevron collapses/expands. */
export function Splitter({ side, width, min, max, collapsed, onResize, onDragging, onToggle, label }: Props) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const Icon = (side === 'left') === collapsed ? ChevronRight : ChevronLeft;
  return (
    <div
      className="lib-splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      onDoubleClick={onToggle}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button') || collapsed) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, w: width };
        onDragging(true);
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s) return;
        const dx = e.clientX - s.x;
        onResize(Math.max(min, Math.min(max, s.w + (side === 'left' ? dx : -dx))));
      }}
      onPointerUp={() => {
        start.current = null;
        onDragging(false);
      }}
      style={{ position: 'relative', flex: 'none', width: 6, cursor: collapsed ? 'default' : 'col-resize', touchAction: 'none', zIndex: 5 }}
    >
      <div className="lib-line" style={{ position: 'absolute', left: 2, top: 0, bottom: 0, width: 2, background: 'rgba(255,255,255,.04)' }} />
      <button
        type="button"
        className="lib-grip"
        aria-label={collapsed ? `Expand ${label}` : `Collapse ${label}`}
        title={collapsed ? `Expand ${label}` : `Collapse ${label} (double-click the edge)`}
        onClick={onToggle}
        style={{ position: 'absolute', left: -7, top: '50%', width: 20, height: 40, marginTop: -20, borderRadius: 8, background: '#171B24', border: '1px solid rgba(255,255,255,.18)', color: '#E2E8F0', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}
      >
        <Icon className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
