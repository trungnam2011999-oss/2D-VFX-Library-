import { useEffect, useRef, useState } from 'react';
import type { VfxSequence } from '../vfxStudio/types/vfx';

interface Props {
  seq: VfxSequence;
  label?: string;
  selected: boolean;
  tabActive: boolean;
  /** Small card used in the Split drawer. */
  compact?: boolean;
  onSelect: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onDragStart?: (e: React.DragEvent) => void;
}

const MAX_PLAY_FRAMES = 36;
const PLAY_FPS = 16;

/** Image-sequence card: frames are loaded lazily when visible and auto-played in a loop. */
export function SeqCard({ seq, label, selected, tabActive, compact, onSelect, onContextMenu, onDragStart }: Props) {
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

  return (
    <div
      draggable={!!onDragStart}
      onDragStart={onDragStart}
      onContextMenu={onContextMenu}
      onClick={onSelect}
      title={`${label ?? seq.name}\n${isSingle ? 'Single image' : `${seq.frames.length} frames`}`}
      className={`shrink-0 ${compact ? 'w-32' : 'w-52'} cursor-pointer rounded-xl border overflow-hidden bg-[#0B0D11] ${
        selected ? 'border-orange-500 ring-1 ring-orange-500/60' : 'border-white/[0.08] hover:border-white/25'
      }`}
    >
      <div ref={boxRef} className={`${compact ? 'h-24' : 'h-36'} flex items-center justify-center bg-[#0B0D11] relative`}>
        {urls.length > 0 ? (
          <img src={urls[idx % urls.length]} alt="" draggable={false} className="max-w-full max-h-full object-contain" />
        ) : (
          <span className="text-[11px] text-slate-600">{failed ? 'Cannot read file' : '…'}</span>
        )}
        <span className="absolute top-1 left-1 px-1.5 rounded bg-black/60 text-[9px] font-semibold text-sky-300">
          {isSingle ? 'IMG' : 'SEQ'}
        </span>
      </div>
      <div className="px-2 py-1 bg-[#11141B] border-t border-white/[0.06]">
        <p className="text-xs text-slate-200 truncate">{label ?? seq.name}</p>
        <p className="text-[10px] text-slate-500">{isSingle ? 'image' : `${seq.frames.length}f`}</p>
      </div>
    </div>
  );
}
