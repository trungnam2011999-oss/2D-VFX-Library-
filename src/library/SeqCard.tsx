import { memo, useEffect, useRef, useState } from 'react';
import type { VfxSequence } from '../vfxStudio/types/vfx';
import { CardCheck } from './CardCheck';
import { CardTitle } from './CardTitle';
import type { ThumbPreviewMode } from '../settings';

interface Props {
  id: string;
  seq: VfxSequence;
  label?: string;
  selected: boolean;
  tabActive: boolean;
  /** Small card used in the Split drawer. */
  compact?: boolean;
  width?: number;
  editing?: boolean;
  onSelect: (id: string, e?: React.MouseEvent) => void;
  /** Multi-select tick (absent: no tick box). */
  checked?: boolean;
  onCheck?: (id: string, e: React.MouseEvent) => void;
  onContextMenu?: (e: React.MouseEvent, id: string) => void;
  onDragStart?: (e: React.DragEvent, id: string) => void;
  onStartRename?: (id: string) => void;
  onCommitRename?: (id: string, name: string) => string | null;
  onCancelRename?: () => void;
  /** Thumbnail previews: play when visible, only under the mouse, or never (still card). */
  previewMode?: ThumbPreviewMode;
}

const MAX_PLAY_FRAMES = 18;
const PLAY_FPS = 12;
const PLAY_FPS_NOMINAL = 25;

// One shared timer drives every visible card instead of one interval per card.
const subscribers = new Set<() => void>();
let timer: number | undefined;
function subscribe(fn: () => void): () => void {
  subscribers.add(fn);
  if (timer === undefined) {
    timer = window.setInterval(() => subscribers.forEach((f) => f()), 1000 / PLAY_FPS);
  }
  return () => {
    subscribers.delete(fn);
    if (subscribers.size === 0 && timer !== undefined) {
      window.clearInterval(timer);
      timer = undefined;
    }
  };
}

// Frames are fetched a few at a time so opening a big folder never blocks the UI thread.
let active = 0;
const waiting: Array<() => void> = [];
async function limited<T>(job: () => Promise<T>): Promise<T> {
  if (active >= 4) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await job();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

/** Image-sequence card: frames are loaded lazily when visible and auto-played in a loop. */
function SeqCardImpl({
  id, seq, label, selected, tabActive, compact, width = 168, editing = false,
  checked = false, onCheck, onSelect, onContextMenu, onDragStart, onStartRename, onCommitRename, onCancelRename, previewMode = 'live',
}: Props) {
  const [hover, setHover] = useState(false);
  const playing = previewMode === 'live' || (previewMode === 'hover' && hover);
  const boxRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [visible, setVisible] = useState(false);
  const [urls, setUrls] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const idx = useRef(0);
  const [dim, setDim] = useState<{ w: number; h: number } | null>(null);
  const isSingle = seq.frames.length === 1;

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const obs = new IntersectionObserver((e) => setVisible(e.some((x) => x.isIntersecting)), {
      rootMargin: '120px',
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || urls.length > 0 || failed || previewMode === 'off') return;
    let cancelled = false;
    const created: string[] = [];
    (async () => {
      try {
        const n = seq.frames.length;
        const step = Math.max(1, Math.ceil(n / MAX_PLAY_FRAMES));
        const picks: number[] = [];
        for (let i = 0; i < n; i += step) picks.push(i);
        for (const i of picks) {
          if (cancelled) return;
          const f = seq.frames[i];
          const file = await limited(async () => f.file ?? (await f.fileHandle?.getFile()));
          if (!file) continue;
          created.push(URL.createObjectURL(file));
          if (created.length === 1) setUrls(created.slice()); // first frame shows right away
        }
        if (!cancelled) setUrls(created.slice());
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visible, urls.length, failed, seq]);

  useEffect(
    () => () => {
      urls.forEach((u) => URL.revokeObjectURL(u));
    },
    [urls]
  );

  // Frame swap is done on the <img> directly: no React re-render per frame.
  useEffect(() => {
    if (urls.length < 2 || !visible || !tabActive || !playing) return;
    return subscribe(() => {
      idx.current = (idx.current + 1) % urls.length;
      if (imgRef.current) imgRef.current.src = urls[idx.current];
    });
  }, [urls, visible, tabActive, playing]);

  const mono = "'JetBrains Mono', monospace";
  const w = compact ? 132 : width;
  const dur = (seq.frames.length / PLAY_FPS_NOMINAL).toFixed(2);
  const name = label ?? seq.name;
  return (
    <div
      className={compact ? 'lib-card' : 'lib-card fx2-card'}
      data-selected={selected}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      data-checked={checked}
      draggable={!!onDragStart && !editing}
      onDragStart={(e) => onDragStart?.(e, id)}
      onContextMenu={(e) => onContextMenu?.(e, id)}
      onClick={(e) => onSelect(id, e)}
      title={`${name}\n${isSingle ? 'Single image' : `${seq.frames.length} frames`}`}
      style={compact ? {
        flex: `0 0 ${w}px`,
        width: w,
        boxSizing: 'border-box',
        borderRadius: 12,
        overflow: 'hidden',
        background: 'var(--c-11141b)',
        cursor: 'pointer',
        border: `1px solid ${selected ? 'var(--c-f97316)' : 'rgba(var(--ov),.08)'}`,
        boxShadow: selected && !compact ? '0 0 0 1px rgba(var(--acc),.6), 0 8px 24px rgba(var(--acc),.18)' : 'none',
        alignSelf: compact ? 'flex-start' : undefined,
        position: 'relative',
      } : { flex: `0 0 ${w}px`, width: w, position: 'relative' }}
    >
      <div
        ref={boxRef}
        className={compact ? (urls.length === 0 && !failed && previewMode !== 'off' ? 'lib-shimmer' : undefined) : `fx2-tile${urls.length === 0 && !failed && previewMode !== 'off' ? ' lib-shimmer' : ''}`}
        style={compact ? {
          position: 'relative',
          height: compact ? 84 : Math.round((w * 104) / 168),
          backgroundColor: 'var(--stage)',
          ...(compact
            ? { backgroundImage: 'conic-gradient(rgba(255,255,255,.05) 25%, transparent 0 50%, rgba(255,255,255,.05) 0 75%, transparent 0)', backgroundSize: '16px 16px' }
            : null),
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        } : undefined}
      >
        {previewMode === 'off' ? (
          <span className="fx2-thumb-off">Preview off</span>
        ) : urls.length > 0 ? (
          <img ref={imgRef} src={urls[0]} alt="" draggable={false} onLoad={(e) => !dim && setDim({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} style={compact ? { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' } : { width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
        ) : failed ? (
          <span style={{ fontSize: 11, color: 'var(--c-475569)' }}>Cannot read file</span>
        ) : null}
        {onCheck && <CardCheck id={id} checked={checked} onCheck={onCheck} />}
        {!isSingle && (compact ? (
          <span style={{ position: 'absolute', left: 6, top: 6, padding: '2px 6px', borderRadius: 5, background: 'var(--d-green)', color: '#fff', fontFamily: mono, fontSize: 10, fontWeight: 700 }}>
            SEQ {seq.frames.length}f
          </span>
        ) : (
          <span className="fx2-badge seq">SEQ {seq.frames.length}f</span>
        ))}
        {!isSingle && compact && (
          <span style={{ position: 'absolute', right: 6, bottom: 6, display: 'flex', alignItems: 'center', gap: 4, padding: '1px 6px', borderRadius: 4, background: 'rgba(0,0,0,.65)', color: '#CBD5E1', fontSize: 11 }}>
            <svg width="8" height="8" viewBox="0 0 24 24" fill="var(--c-4ade80)" aria-hidden="true"><path d="M6 4l14 8-14 8z" /></svg>
            loop
          </span>
        )}
        {!isSingle && !compact && (
          <span className="fx2-dur" style={{ fontFamily: mono }}>
            {dur}s
          </span>
        )}
      </div>
      {compact ? (
        <div style={{ padding: '6px 9px 7px' }}>
          <div style={{ fontWeight: 600, fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</div>
          <div style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-94a3b8)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {isSingle
              ? dim ? `${dim.w}×${dim.h}` : 'image'
              : `${seq.frames.length} f${dim ? ` · ${dim.w === dim.h ? `${dim.w}²` : `${dim.w}×${dim.h}`}` : ''}`}
          </div>
        </div>
      ) : (
      <>
      <div className="fx2-nm">
        {onStartRename && onCommitRename && onCancelRename ? (
          <CardTitle
            value={name}
            editing={editing}
            onStart={() => onStartRename(id)}
            onCommit={(n) => onCommitRename(id, n)}
            onCancel={onCancelRename}
          />
        ) : (
          <div style={{ fontWeight: 600, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</div>
        )}
      </div>
      <div className="fx2-mt">{isSingle ? `Image${dim ? ` · ${dim.w}×${dim.h}` : ''}` : `PNG seq · ${seq.frames.length} frames`}</div>
      </>
      )}
    </div>
  );
}

export const SeqCard = memo(SeqCardImpl);
