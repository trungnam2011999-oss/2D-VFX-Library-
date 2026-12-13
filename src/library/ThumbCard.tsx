import { memo, useEffect, useRef, useState } from 'react';
import { CardCheck } from './CardCheck';
import { CardTitle } from './CardTitle';
import { getThumbFile } from './thumbFs';
import type { LibraryItem } from './types';

interface Props {
  item: LibraryItem;
  label: string;
  selected: boolean;
  /** False while the Animation Library tab is hidden, so videos stop decoding. */
  tabActive: boolean;
  width?: number;
  editing: boolean;
  /** The skeleton file changed after this thumbnail was rendered. */
  stale?: boolean;
  onSelect: (id: string, e?: React.MouseEvent) => void;
  /** Multi-select tick (absent: no tick box). */
  checked?: boolean;
  onCheck?: (id: string, e: React.MouseEvent) => void;
  onContextMenu: (e: React.MouseEvent, id: string) => void;
  onDragStart: (e: React.DragEvent, id: string) => void;
  onStartRename: (id: string) => void;
  onCommitRename: (id: string, name: string) => string | null;
  onCancelRename: () => void;
}

/**
 * Fixed-size card. The WebM keeps its own aspect ratio (object-contain, never stretched).
 * The video is loaded lazily and only plays while it is on screen.
 */
function ThumbCardImpl({ item, label, selected, tabActive, width = 168, editing, stale = false, checked = false, onCheck, onSelect, onContextMenu, onDragStart, onStartRename, onCommitRename, onCancelRename }: Props) {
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

  // A re-rendered thumbnail (new file / render time) is loaded again instead of keeping the old video.
  const fileKey = `${item.entry.file}|${item.entry.renderedAt ?? ''}`;
  const lastKey = useRef(fileKey);
  useEffect(() => {
    if (lastKey.current === fileKey) return;
    lastKey.current = fileKey;
    setUrl(null);
    setFailed(false);
  }, [fileKey]);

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

  const mono = "'JetBrains Mono', monospace";
  return (
    <div
      draggable
      className="lib-card"
      data-selected={selected}
      data-checked={checked}
      onDragStart={(e) => onDragStart(e, item.id)}
      onContextMenu={(e) => onContextMenu(e, item.id)}
      onClick={(e) => onSelect(item.id, e)}
      title={`${label}${skinLabel}\n${item.entry.width}×${item.entry.height}px · ${item.entry.durationSec.toFixed(2)}s`}
      style={{
        flex: `0 0 ${width}px`,
        width,
        boxSizing: 'border-box',
        borderRadius: 12,
        overflow: 'hidden',
        background: 'var(--c-11141b)',
        cursor: 'pointer',
        border: `1px solid ${selected ? 'var(--c-f97316)' : 'rgba(var(--ov),.08)'}`,
        boxShadow: selected ? '0 0 0 1px rgba(var(--acc),.6), 0 8px 24px rgba(var(--acc),.18)' : 'none',
      }}
    >
      <div ref={boxRef} style={{ position: 'relative', height: Math.round((width * 104) / 168), background: 'var(--stage)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {url ? (
          <video
            ref={videoRef}
            src={url}
            loop
            muted
            playsInline
            autoPlay
            draggable={false}
            style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
          />
        ) : (
          <span style={{ fontSize: 11, color: 'var(--c-475569)' }}>{failed ? 'Cannot read file' : '…'}</span>
        )}
        {onCheck && <CardCheck id={item.id} checked={checked} onCheck={onCheck} />}
        {stale && (
          <span title="The spine file changed after this thumbnail was rendered (right-click › Re-render thumbnail)" style={{ position: 'absolute', left: onCheck ? 36 : 6, top: 6, padding: '2px 7px', borderRadius: 5, background: 'rgba(245,158,11,.2)', border: '1px solid rgba(245,158,11,.45)', color: 'var(--c-fcd34d)', fontSize: 11, fontWeight: 600 }}>
            Needs re-render
          </span>
        )}
        <span style={{ position: 'absolute', right: 6, bottom: 6, padding: '1px 6px', borderRadius: 4, background: 'rgba(0,0,0,.6)', color: '#CBD5E1', fontFamily: mono, fontSize: 11 }}>
          {item.entry.durationSec.toFixed(2)}s
        </span>
      </div>
      <div style={{ padding: '8px 10px 9px' }}>
        <CardTitle value={label} editing={editing} onStart={() => onStartRename(item.id)} onCommit={(n) => onCommitRename(item.id, n)} onCancel={onCancelRename} />
        <div style={{ marginTop: 2, fontSize: 12, color: 'var(--c-94a3b8)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {item.entry.animation} · {item.entry.skin}
        </div>
      </div>
    </div>
  );
}

export const ThumbCard = memo(ThumbCardImpl);
