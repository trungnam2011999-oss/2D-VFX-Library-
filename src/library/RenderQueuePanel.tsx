import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Trash2, X } from 'lucide-react';
import type { SpineBundleFiles, SpineVersionTag } from '../types/spine';
import { renderThumbnailWebM } from './thumbRenderer';
import {
  ensurePermission,
  getSourceModified,
  readAssetThumbs,
  resolveFolderHandle,
  saveThumbnail,
} from './thumbFs';
import { getBundleKey, type RenderMark, type RenderStatus } from './types';

interface Props {
  marks: RenderMark[];
  bundles: SpineBundleFiles[];
  /** Folder opened with the File System Access picker; needed to write `_thumbs`. */
  rootHandle: FileSystemDirectoryHandle | null;
  versionPref: SpineVersionTag;
  onRemove: (key: string) => void;
  onClear: () => void;
}

interface StatusInfo {
  status: RenderStatus;
  message?: string;
}

const STATUS_LABEL: Record<RenderStatus, string> = {
  pending: 'Not rendered',
  rendering: 'Rendering…',
  done: 'Rendered',
  stale: 'Needs re-render',
  error: 'Error',
  unavailable: 'File not loaded',
};

const STATUS_CLASS: Record<RenderStatus, string> = {
  pending: 'text-slate-400 bg-white/[0.05]',
  rendering: 'text-orange-200 bg-orange-500/20',
  done: 'text-emerald-300 bg-emerald-500/15',
  stale: 'text-amber-300 bg-amber-500/15',
  error: 'text-red-300 bg-red-500/15',
  unavailable: 'text-slate-500 bg-white/[0.04]',
};

export function RenderQueuePanel({
  marks,
  bundles,
  rootHandle,
  versionPref,
  onRemove,
  onClear,
}: Props) {
  const [statuses, setStatuses] = useState<Record<string, StatusInfo>>({});
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const cancelRef = useRef(false);

  const bundleByKey = useMemo(() => {
    const map = new Map<string, SpineBundleFiles>();
    for (const b of bundles) map.set(getBundleKey(b), b);
    return map;
  }, [bundles]);

  const setStatus = useCallback((key: string, info: StatusInfo) => {
    setStatuses((prev) => ({ ...prev, [key]: info }));
  }, []);

  /** Work out pending / done / stale for each mark by reading `_thumbs/meta.json`. */
  const refreshStatuses = useCallback(async () => {
    const next: Record<string, StatusInfo> = {};
    for (const mark of marks) {
      const bundle = bundleByKey.get(mark.bundleKey);
      if (!bundle || !rootHandle) {
        next[mark.key] = { status: 'unavailable' };
        continue;
      }
      try {
        const dir = await resolveFolderHandle(rootHandle, mark.folderPath);
        const asset = await readAssetThumbs(dir, mark.skeletonFileName);
        const entry = asset?.thumbs.find(
          (t) => t.animation === mark.animation && t.skin === mark.skin
        );
        if (!entry) {
          next[mark.key] = { status: 'pending' };
        } else {
          const modified = await getSourceModified(dir, mark.skeletonFileName);
          next[mark.key] = { status: modified > entry.sourceModified ? 'stale' : 'done' };
        }
      } catch {
        next[mark.key] = { status: 'unavailable' };
      }
    }
    setStatuses((prev) => {
      // Never overwrite an in-flight render with a stale disk reading.
      const merged = { ...next };
      for (const [k, v] of Object.entries(prev)) {
        if (v.status === 'rendering' && merged[k]) merged[k] = v;
      }
      return merged;
    });
  }, [marks, bundleByKey, rootHandle]);

  useEffect(() => {
    void refreshStatuses();
  }, [refreshStatuses]);

  const renderMarks = useCallback(
    async (targets: RenderMark[]) => {
      if (running || targets.length === 0) return;
      if (!rootHandle) {
        setNotice(
          'Open the folder with the Open Folder button (not drag & drop) so the app can write thumbnails into it.'
        );
        return;
      }
      // Runs inside the click handler, so the browser can show the permission prompt.
      const granted = await ensurePermission(rootHandle, 'readwrite');
      if (!granted) {
        setNotice('Write permission was not granted, thumbnails cannot be saved.');
        return;
      }

      setNotice(null);
      setRunning(true);
      cancelRef.current = false;
      try {
        for (const mark of targets) {
          if (cancelRef.current) break;
          const bundle = bundleByKey.get(mark.bundleKey);
          if (!bundle) {
            setStatus(mark.key, { status: 'unavailable' });
            continue;
          }
          setStatus(mark.key, { status: 'rendering' });
          try {
            const result = await renderThumbnailWebM(bundle, {
              animation: mark.animation,
              skin: mark.skin,
              versionPref,
              isCancelled: () => cancelRef.current,
            });
            const dir = await resolveFolderHandle(rootHandle, mark.folderPath);
            await saveThumbnail(dir, {
              skeletonFile: mark.skeletonFileName,
              animation: mark.animation,
              skin: mark.skin,
              blob: result.blob,
              width: result.width,
              height: result.height,
              fps: result.fps,
              durationSec: result.durationSec,
            });
            setStatus(mark.key, { status: 'done' });
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              setStatus(mark.key, { status: 'pending' });
              break;
            }
            setStatus(mark.key, {
              status: 'error',
              message: err instanceof Error ? err.message : String(err),
            });
          }
        }
      } finally {
        setRunning(false);
      }
    },
    [bundleByKey, rootHandle, running, setStatus, versionPref]
  );

  const grouped = useMemo(() => {
    const map = new Map<string, { name: string; marks: RenderMark[] }>();
    for (const m of marks) {
      const g = map.get(m.bundleKey) ?? { name: m.bundleName, marks: [] };
      g.marks.push(m);
      map.set(m.bundleKey, g);
    }
    return [...map.entries()];
  }, [marks]);

  const toRender = marks.filter((m) => {
    const s = statuses[m.key]?.status ?? 'pending';
    return s === 'pending' || s === 'stale' || s === 'error';
  });

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex-1 overflow-y-auto px-2 pb-2 space-y-3">
        {grouped.length === 0 && (
          <p className="text-xs text-slate-500 text-center py-8 px-3">
            No animation is marked yet. Tick the checkbox next to an animation in the
            Animations tab to add it to the queue.
          </p>
        )}

        {grouped.map(([bundleKey, group]) => (
          <div key={bundleKey} className="space-y-0.5">
            <p className="px-2 text-[11px] font-semibold text-slate-400 truncate" title={bundleKey}>
              {group.name}
            </p>
            {group.marks.map((m) => {
              const info = statuses[m.key] ?? { status: 'pending' as RenderStatus };
              return (
                <div
                  key={m.key}
                  className="flex items-center gap-1.5 px-2 py-1.5 rounded-md hover:bg-white/[0.04]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-slate-200 truncate">{m.animation}</p>
                    <p className="text-[10px] text-slate-500 truncate">skin: {m.skin}</p>
                    {info.message && (
                      <p className="text-[10px] text-red-300/80 truncate" title={info.message}>
                        {info.message}
                      </p>
                    )}
                  </div>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded whitespace-nowrap ${STATUS_CLASS[info.status]}`}
                  >
                    {info.status === 'rendering' && (
                      <Loader2 className="w-3 h-3 inline mr-1 animate-spin" />
                    )}
                    {STATUS_LABEL[info.status]}
                  </span>
                  <button
                    type="button"
                    disabled={running || info.status === 'unavailable'}
                    onClick={() => void renderMarks([m])}
                    className="text-[10px] px-1.5 py-0.5 rounded border border-white/10 text-slate-300 hover:border-orange-500/60 disabled:opacity-40"
                    title="Render this item"
                  >
                    Render
                  </button>
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => onRemove(m.key)}
                    className="text-slate-500 hover:text-red-300 disabled:opacity-40"
                    title="Unmark"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div className="p-3 border-t border-white/[0.06] space-y-2">
        {notice && <p className="text-[11px] text-amber-300 leading-snug">{notice}</p>}
        {running ? (
          <button
            type="button"
            onClick={() => {
              cancelRef.current = true;
            }}
            className="w-full py-2 text-xs font-semibold rounded-lg border border-red-400/40 text-red-200 hover:bg-red-500/10"
          >
            Stop
          </button>
        ) : (
          <div className="flex gap-2">
            <button
              type="button"
              disabled={toRender.length === 0}
              onClick={() => void renderMarks(toRender)}
              className="flex-1 py-2 text-xs font-semibold rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-white"
            >
              Render all ({toRender.length})
            </button>
            <button
              type="button"
              disabled={marks.length === 0}
              onClick={onClear}
              title="Unmark all"
              className="px-3 rounded-lg border border-white/10 text-slate-300 hover:border-red-400/50 disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
