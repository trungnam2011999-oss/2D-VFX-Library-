import { WindowPaneId } from '../types/vfx';

export const INTERNAL_DRAG_MIME = 'application/x-vfx-sequence-id';

export interface ActiveDragPayload {
  type?: 'sequence';
  sourcePane: WindowPaneId;
  sequenceId: string;
  sequenceName?: string;
  sourceFolderPath: string;
  frameCount?: number;
}

/**
 * Lightweight zero-re-render drag state so dragstart / dragover across 1,000+ cards
 * never triggers React tree re-renders.
 */
let currentDrag: ActiveDragPayload | null = null;

export function setActiveDragPayload(payload: ActiveDragPayload | null): void {
  currentDrag = payload;
}

export function getActiveDragPayload(): ActiveDragPayload | null {
  return currentDrag;
}

export function setActiveDrag(payload: ActiveDragPayload): void {
  currentDrag = payload;
}

export function getActiveDrag(): ActiveDragPayload | null {
  return currentDrag;
}

export function clearActiveDrag(): void {
  currentDrag = null;
}

export function hasExternalFiles(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  return Array.from(dt.types || []).includes('Files');
}

export function serializeDragPayload(payload: ActiveDragPayload): string {
  return JSON.stringify(payload);
}

export function parseDragPayload(raw: string): ActiveDragPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ActiveDragPayload>;
    if (parsed && typeof parsed.sequenceId === 'string') {
      return {
        sourcePane: parsed.sourcePane === 'B' ? 'B' : 'A',
        sequenceId: parsed.sequenceId,
        sequenceName: parsed.sequenceName || '',
        sourceFolderPath: parsed.sourceFolderPath || '',
        frameCount: parsed.frameCount || 0,
      };
    }
  } catch {
    // Fallback for plain sequenceId string
    return {
      sourcePane: 'A',
      sequenceId: raw,
      sequenceName: '',
      sourceFolderPath: '',
      frameCount: 0,
    };
  }
  return null;
}

/**
 * Renders a tiny crisp drag ghost badge so the browser doesn't rasterize a full high-DPI
 * checkerboard card on every mouse move.
 */
export function attachLightweightDragGhost(
  e: React.DragEvent,
  title: string,
  frameCount: number
): void {
  const ghost = document.createElement('div');
  ghost.style.position = 'fixed';
  ghost.style.top = '-999px';
  ghost.style.left = '-999px';
  ghost.style.padding = '6px 10px';
  ghost.style.borderRadius = '6px';
  ghost.style.background = '#1D3557';
  ghost.style.border = '1px solid #3B82F6';
  ghost.style.color = '#F8FAFC';
  ghost.style.fontFamily = '"Plus Jakarta Sans", system-ui, sans-serif';
  ghost.style.fontSize = '12px';
  ghost.style.fontWeight = '600';
  ghost.style.whiteSpace = 'nowrap';
  ghost.style.pointerEvents = 'none';
  ghost.textContent = `${title} · ${frameCount}f`;
  document.body.appendChild(ghost);
  e.dataTransfer.setDragImage(ghost, 14, 14);
  requestAnimationFrame(() => {
    if (ghost.parentNode) ghost.parentNode.removeChild(ghost);
  });
}
