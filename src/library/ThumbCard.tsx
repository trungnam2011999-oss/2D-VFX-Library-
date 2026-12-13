import { isImageThumb } from './thumbFormat';
import { memo, useEffect, useRef, useState } from 'react';
import { CardCheck } from './CardCheck';
import { CardTitle } from './CardTitle';
import { getThumbFile } from './thumbFs';
import type { LibraryItem } from './types';
import type { ThumbPreviewMode } from '../settings';
import { Download, MoreHorizontal, Play } from 'lucide-react';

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
  /** Saved as new from VFX edit in this session. */
  isNew?: boolean;
  /** 0..1 while this thumbnail is being re-rendered. */
  renderPct?: number;
  onSelect: (id: string, e?: React.MouseEvent) => void;
  /** Multi-select tick (absent: no tick box). */
  checked?: boolean;
  onCheck?: (id: string, e: React.MouseEvent) => void;
  onContextMenu: (e: React.MouseEvent, id: string) => void;
  onDragStart: (e: React.DragEvent, id: string) => void;
  onStartRename: (id: string) => void;
  onCommitRename: (id: string, name: string) => string | null;
  onCancelRename: () => void;
  /** Thumbnail previews: play when visible, only under the mouse, or never (still card). */
  previewMode?: ThumbPreviewMode;
  /** Hover button "Import to Spine". */
  onImport?: (id: string) => void;
}

/**
 * Fixed-size card. The WebM keeps its own aspect ratio (object-contain, never stretched).
 * The video is loaded lazily and only plays while it is on screen.
 */
function ThumbCardImpl({ item, label, selected, tabActive, width = 168, editing, stale = false, isNew = false, renderPct, checked = false, onCheck, onSelect, onContextMenu, onDragStart, onStartRename, onCommitRename, onCancelRename, previewMode = 'live', onImport }: Props) {
  const [hover, setHover] = useState(false);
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
    if (!visible || url || failed || previewMode === 'off') return;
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
    if (visible && tabActive && (previewMode === 'live' || (previewMode === 'hover' && hover))) {
      void video.play().catch(() => undefined);
    } else {
      video.pause();
    }
  }, [visible, tabActive, url, previewMode, hover]);

  const skinLabel = item.entry.skin !== 'default' ? ` · ${item.entry.skin}` : '';
  const spineVer = useSpineVersion(item.asset, visible);

  const mono = "'JetBrains Mono', monospace";
  const playing = previewMode === 'live' || (previewMode === 'hover' && hover);
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  return (
    <div
      draggable
      data-card-id={item.id}
      className="lib-card fx2-card"
      data-selected={selected}
      data-checked={checked}
      onDragStart={(e) => onDragStart(e, item.id)}
      onContextMenu={(e) => onContextMenu(e, item.id)}
      onClick={(e) => onSelect(item.id, e)}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      title={`${label}${skinLabel}\n${item.entry.width}×${item.entry.height}px · ${item.entry.durationSec.toFixed(2)}s`}
      style={{ flex: `0 0 ${width}px`, width }}
    >
      <div ref={boxRef} className="fx2-tile">
        {previewMode === 'off' ? (
          <span className="fx2-thumb-off">Preview off</span>
        ) : url && isImageThumb(item.entry.file) ? (
          playing && visible && tabActive ? (
            <img src={url} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
          ) : (
            <StillFrame url={url} />
          )
        ) : url ? (
          <video
            ref={videoRef}
            src={url}
            loop
            muted
            playsInline
            autoPlay={playing}
            draggable={false}
            style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
          />
        ) : (
          <span style={{ fontSize: 11, color: 'rgba(255,255,255,.35)' }}>{failed ? 'Cannot read file' : '…'}</span>
        )}
        {onCheck && <CardCheck id={item.id} checked={checked} onCheck={onCheck} />}
        {stale && (
          <span title="The spine file changed after this thumbnail was rendered (right-click › Re-render thumbnail)" className="fx2-badge warn" style={{ left: onCheck ? 34 : 6 }}>
            Needs re-render
          </span>
        )}
        {renderPct !== undefined && (
          <div className="fx2-rendering">
            <span>Rendering {Math.round(renderPct * 100)}%</span>
            <i><b style={{ width: `${Math.round(renderPct * 100)}%` }} /></i>
          </div>
        )}
        {isNew && !stale && (
          <span title="Saved as new from VFX edit" className="fx2-badge new" style={{ left: onCheck ? 34 : 6 }}>NEW</span>
        )}
        <span className="fx2-dur" style={{ fontFamily: mono }}>{item.entry.durationSec.toFixed(2)}s</span>
        <div className="fx2-over" onClick={stop}>
          <button type="button" title="Preview" aria-label="Preview" onClick={(e) => { stop(e); onSelect(item.id); }}><Play /></button>
          {onImport && <button type="button" title="Import to Spine" aria-label="Import to Spine" onClick={(e) => { stop(e); onImport(item.id); }}><Download /></button>}
          <button type="button" title="More" aria-label="More" onClick={(e) => { stop(e); onContextMenu(e, item.id); }}><MoreHorizontal /></button>
        </div>
      </div>
      <div className="fx2-nm">
        <CardTitle value={label} editing={editing} onStart={() => onStartRename(item.id)} onCommit={(n) => onCommitRename(item.id, n)} onCancel={onCancelRename} />
      </div>
      <div className="fx2-mt">
        {item.entry.animation} · {item.entry.durationSec.toFixed(1)} s{item.entry.skin !== 'default' ? ` · ${item.entry.skin}` : ''}
        {spineVer ? ` · ${spineVer}` : ''}
      </div>
    </div>
  );
}

export const ThumbCard = memo(ThumbCardImpl);

/** First frame of an image thumbnail (an animated WebP cannot be paused, so it is drawn once on a canvas). */
function StillFrame({ url }: { url: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let off = false;
    void fetch(url)
      .then((r) => r.blob())
      .then((b) => createImageBitmap(b))
      .then((bmp) => {
        const c = ref.current;
        if (off || !c) return bmp.close();
        c.width = bmp.width;
        c.height = bmp.height;
        c.getContext('2d')?.drawImage(bmp, 0, 0);
        bmp.close();
      })
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [url]);
  return <canvas ref={ref} style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />;
}

/** Spine version of a skeleton file, as "3.8": read from the first bytes of the JSON, once per file. */
const spineVersionCache = new Map<string, Promise<string>>();
function useSpineVersion(asset: { dir: FileSystemDirectoryHandle; skeletonFile: string; assetId: string }, visible: boolean): string {
  const key = `${asset.assetId}|${asset.skeletonFile}`;
  const [ver, setVer] = useState('');
  useEffect(() => {
    if (!visible || !/\.json$/i.test(asset.skeletonFile)) return;
    let p = spineVersionCache.get(key);
    if (!p) {
      p = asset.dir
        .getFileHandle(asset.skeletonFile)
        .then((h) => h.getFile())
        .then((f) => f.slice(0, 2048).text())
        .then((t) => {
          const m = /"spine"\s*:\s*"(\d+)\.(\d+)/.exec(t);
          return m ? `${m[1]}.${m[2]}` : '';
        })
        .catch(() => '');
      spineVersionCache.set(key, p);
    }
    let off = false;
    void p.then((v) => !off && setVer(v));
    return () => {
      off = true;
    };
  }, [key, visible, asset]);
  return ver;
}
