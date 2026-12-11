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
      title="Drag to resize · double-click to collapse"
      style={{ position: 'relative', flex: 'none', width: 8, background: '#0B0D11', cursor: collapsed ? 'default' : 'col-resize', touchAction: 'none', zIndex: 5 }}
    >
      <div className="lib-line" style={{ position: 'absolute', left: 3, top: 0, bottom: 0, width: 2, background: 'rgba(255,255,255,.1)' }} />
      <div className="lib-grip" style={{ position: 'absolute', left: 1, top: '50%', marginTop: -16, width: 6, height: 32, borderRadius: 3, background: '#3A4357' }} />
      <button
        type="button"
        className="lib-split-btn"
        aria-label={collapsed ? `Expand ${label}` : `Collapse ${label}`}
        title={collapsed ? `Expand ${label}` : `Collapse ${label} (double-click the edge)`}
        onClick={onToggle}
        style={{ position: 'absolute', left: -7, top: 14, width: 22, height: 22, padding: 0, borderRadius: 11, background: '#171B24', border: '1px solid rgba(255,255,255,.2)', color: '#CBD5E1', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3 }}
      >
        <Icon style={{ width: 12, height: 12 }} strokeWidth={2.5} />
      </button>
    </div>
  );
}
