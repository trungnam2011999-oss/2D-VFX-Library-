import { useCallback, useEffect, useRef, useState } from 'react';

const KEY = 'spinestage_lib_previewH';
export const PREVIEW_H_DEFAULT = 420;
const PREVIEW_H_MIN = 200;
const EVENT = 'spinestage-preview-height';

function maxHeight() {
  // Leave room for the header bar, the pane header and the controls under the preview.
  return Math.max(PREVIEW_H_MIN, window.innerHeight - 300);
}

function clamp(h: number) {
  return Math.round(Math.max(PREVIEW_H_MIN, Math.min(maxHeight(), h)));
}

function read(): number {
  const v = Number(localStorage.getItem(KEY));
  return v > 0 ? v : PREVIEW_H_DEFAULT;
}

/** Height of the library preview stage, shared by the Spine and PNG sequence previews and remembered. */
export function usePreviewHeight(): [number, (h: number) => void] {
  const [h, setH] = useState(() => clamp(read()));
  useEffect(() => {
    const sync = () => setH(clamp(read()));
    window.addEventListener(EVENT, sync);
    window.addEventListener('resize', sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('resize', sync);
    };
  }, []);
  const set = useCallback((next: number) => {
    const v = clamp(next);
    localStorage.setItem(KEY, String(v));
    setH(v);
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [h, set];
}

/** Horizontal grip under the preview: drag to resize, double-click to reset, arrow keys to nudge. */
export function PreviewResizer({ height, onResize }: { height: number; onResize: (h: number) => void }) {
  const drag = useRef<{ y: number; h: number } | null>(null);
  const [active, setActive] = useState(false);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, h: height };
    setActive(true);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d) onResize(d.h + (e.clientY - d.y));
  };
  const end = () => {
    drag.current = null;
    setActive(false);
  };

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize preview"
      aria-valuenow={height}
      tabIndex={0}
      title="Drag to resize the preview · double-click to reset"
      className="lib-preview-resizer"
      data-active={active}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onResize(PREVIEW_H_DEFAULT)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          onResize(height - 20);
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          onResize(height + 20);
        }
      }}
      style={{ flex: 'none', height: 10, marginTop: -5, marginBottom: -5, position: 'relative', zIndex: 5, cursor: 'row-resize', touchAction: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', outline: 'none' }}
    >
      <span className="lib-preview-grip" style={{ width: 44, height: 4, borderRadius: 2 }} />
    </div>
  );
}
