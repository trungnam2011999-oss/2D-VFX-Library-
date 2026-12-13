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
  /** Looks like a plain 1px pane border (Main boards); grip and button show on hover. */
  subtle?: boolean;
}

/** Thin draggable handle between panes. Drag resizes, double-click or the chevron collapses/expands. */
export function Splitter({ side, width, min, max, collapsed, onResize, onDragging, onToggle, label, subtle = false }: Props) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const Icon = (side === 'left') === collapsed ? ChevronRight : ChevronLeft;
  return (
    <div
      className={subtle ? 'lib-splitter lib-splitter-subtle' : 'lib-splitter'}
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
      style={
        subtle
          ? { position: 'relative', flex: 'none', width: 1, background: 'rgba(var(--ov),.08)', cursor: collapsed ? 'default' : 'col-resize', touchAction: 'none', zIndex: 5 }
          : { position: 'relative', flex: 'none', width: 8, background: 'var(--c-0b0d11)', cursor: collapsed ? 'default' : 'col-resize', touchAction: 'none', zIndex: 5 }
      }
    >
      {subtle && <div style={{ position: 'absolute', left: -4, right: -4, top: 0, bottom: 0 }} />}
      <div className="lib-line" style={{ position: 'absolute', left: subtle ? 0 : 3, top: 0, bottom: 0, width: subtle ? 1 : 2, background: subtle ? 'transparent' : 'rgba(var(--ov),.1)' }} />
      <div className="lib-grip" style={{ position: 'absolute', left: subtle ? -2.5 : 1, top: '50%', marginTop: -16, width: 6, height: 32, borderRadius: 3, background: 'var(--c-3a4357)' }} />
      <button
        type="button"
        className="lib-split-btn"
        aria-label={collapsed ? `Expand ${label}` : `Collapse ${label}`}
        title={collapsed ? `Expand ${label}` : `Collapse ${label} (double-click the edge)`}
        onClick={onToggle}
        style={{ position: 'absolute', left: subtle ? -10.5 : -7, top: 14, width: 22, height: 22, padding: 0, borderRadius: 11, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.2)', color: 'var(--c-cbd5e1)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3 }}
      >
        <Icon style={{ width: 12, height: 12 }} strokeWidth={2.5} />
      </button>
    </div>
  );
}
