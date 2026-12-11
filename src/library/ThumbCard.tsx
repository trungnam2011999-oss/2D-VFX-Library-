import { useEffect, useRef, useState } from 'react';
import { getThumbFile } from './thumbFs';
import type { LibraryItem } from './types';

interface Props {
  item: LibraryItem;
  selected: boolean;
  /** False while the Animation Library tab is hidden, so videos stop decoding. */
  tabActive: boolean;
  onSelect: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onDragStart: (e: React.DragEvent) => void;
}

/**
 * Fixed-size card. The WebM keeps its own aspect ratio (object-contain, never stretched).
 * The video is loaded lazily and only plays while it is on screen.
 */
export function ThumbCard({ item, selected, tabActive, onSelect, onContextMenu, onDragStart }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries.some((e) => e.isIntersecting)),
      { rootMargin: '120px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Create the blob URL the first time the card is seen.
  useEffect(() => {
    if (!visible || url || failed) return;
    let cancelled = false;
    getThumbFile(item.asset, item.entry)
      .then((file) => {
        if (cancelled) return;
        setUrl(URL.createObjectURL(file));
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, url, failed, item]);

  useEffect(() => {
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [url]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !url) return;
    if (visible && tabActive) {
      void video.play().catch(() => undefined);
    } else {
      video.pause();
    }
  }, [visible, tabActive, url]);

  const skinLabel = item.entry.skin !== 'default' ? ` · ${item.entry.skin}` : '';

  return (
    <div
      draggable
      onDragStart={onDragStart}
      onContextMenu={onContextMenu}
      onClick={onSelect}
      title={`${item.label}${skinLabel}\n${item.entry.width}×${item.entry.height}px · ${item.entry.durationSec.toFixed(2)}s`}
      className={`shrink-0 w-52 cursor-pointer rounded-xl border overflow-hidden bg-[#0B0D11] transition-colors ${
        selected
          ? 'border-orange-500 ring-1 ring-orange-500/60'
          : 'border-white/[0.08] hover:border-white/25'
      }`}
    >
      <div ref={boxRef} className="h-36 flex items-center justify-center bg-[#0B0D11]">
        {url ? (
          <video
            ref={videoRef}
            src={url}
            loop
            muted
            playsInline
            autoPlay
            draggable={false}
            className="max-w-full max-h-full object-contain"
          />
        ) : (
          <span className="text-[11px] text-slate-600">{failed ? 'Không đọc được file' : '…'}</span>
        )}
      </div>
      <div className="px-2.5 py-1.5 bg-[#11141B] border-t border-white/[0.06]">
        <p className="text-xs text-slate-200 truncate">{item.label}</p>
        <p className="text-[10px] text-slate-500 truncate">
          {item.entry.animation}
          {skinLabel}
        </p>
      </div>
    </div>
  );
}
