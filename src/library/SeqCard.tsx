import { useEffect, useRef, useState } from 'react';
import type { VfxSequence } from '../vfxStudio/types/vfx';

interface Props {
  seq: VfxSequence;
  label?: string;
  selected: boolean;
  tabActive: boolean;
  /** Small card used in the Split drawer. */
  compact?: boolean;
  width?: number;
  onSelect: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onDragStart?: (e: React.DragEvent) => void;
}

const MAX_PLAY_FRAMES = 36;
const PLAY_FPS = 16;
const PLAY_FPS_NOMINAL = 25;

/** Image-sequence card: frames are loaded lazily when visible and auto-played in a loop. */
export function SeqCard({ seq, label, selected, tabActive, compact, width = 168, onSelect, onContextMenu, onDragStart }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [urls, setUrls] = useState<string[]>([]);
  const [idx, setIdx] = useState(0);
  const [failed, setFailed] = useState(false);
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
    if (!visible || urls.length > 0 || failed) return;
    let cancelled = false;
    const created: string[] = [];
    (async () => {
      try {
        const n = seq.frames.length;
        const step = Math.max(1, Math.ceil(n / MAX_PLAY_FRAMES));
        for (let i = 0; i < n; i += step) {
          const f = seq.frames[i];
          const file = f.file ?? (await f.fileHandle?.getFile());
          if (!file) continue;
          created.push(URL.createObjectURL(file));
          if (cancelled) return;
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

  useEffect(() => {
    if (urls.length < 2 || !visible || !tabActive) return;
    const t = window.setInterval(() => setIdx((i) => (i + 1) % urls.length), 1000 / PLAY_FPS);
    return () => window.clearInterval(t);
  }, [urls, visible, tabActive]);

  const mono = "'JetBrains Mono', monospace";
  const w = compact ? 132 : width;
  const dur = (seq.frames.length / PLAY_FPS_NOMINAL).toFixed(2);
  return (
    <div
      draggable={!!onDragStart}
      onDragStart={onDragStart}
      onContextMenu={onContextMenu}
      onClick={onSelect}
      title={`${label ?? seq.name}\n${isSingle ? 'Single image' : `${seq.frames.length} frames`}`}
      style={{
        flex: `0 0 ${w}px`,
        width: w,
        boxSizing: 'border-box',
        borderRadius: 12,
        overflow: 'hidden',
        background: '#11141B',
        cursor: 'pointer',
        border: `1px solid ${selected ? '#F97316' : 'rgba(255,255,255,.08)'}`,
        boxShadow: selected ? '0 0 0 1px rgba(249,115,22,.6), 0 8px 24px rgba(249,115,22,.18)' : 'none',
      }}
    >
      <div
        ref={boxRef}
        style={{
          position: 'relative',
          height: compact ? 84 : Math.round((w * 104) / 168),
          background: '#0B0D11',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {urls.length > 0 ? (
          <img src={urls[idx % urls.length]} alt="" draggable={false} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
        ) : (
          <span style={{ fontSize: 11, color: '#475569' }}>{failed ? 'Cannot read file' : '…'}</span>
        )}
        {!isSingle && (
          <span style={{ position: 'absolute', right: 6, top: 6, padding: '2px 6px', borderRadius: 5, background: 'rgba(249,115,22,.92)', color: '#0B0D11', fontFamily: mono, fontSize: 11, fontWeight: 600 }}>
            SEQ {seq.frames.length}f
          </span>
        )}
        {!isSingle && !compact && (
          <span style={{ position: 'absolute', right: 6, bottom: 6, padding: '1px 6px', borderRadius: 4, background: 'rgba(0,0,0,.6)', color: '#CBD5E1', fontFamily: mono, fontSize: 11 }}>
            {dur}s
          </span>
        )}
      </div>
      <div style={{ padding: '8px 10px 9px' }}>
        <div style={{ fontWeight: 600, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label ?? seq.name}</div>
        <div style={{ marginTop: 2, fontSize: 12, color: '#94A3B8', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {isSingle ? 'image' : `PNG seq · ${seq.frames.length} frame`}
        </div>
      </div>
    </div>
  );
}
