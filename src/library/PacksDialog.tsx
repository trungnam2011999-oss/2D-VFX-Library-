/**
 * Packs panel: the imported pack folders of the library, and the checklist shown when a picked folder holds
 * several packs (import them all at once).
 */
import { useEffect, useState } from 'react';
import type { PackSource, SpinestageNative } from './native';

export interface PackRow {
  handle: FileSystemDirectoryHandle;
  /** top-level folder name in the library ('' when the library is this one pack) */
  name: string;
  path: string | null;
  items: number;
  tagged: number;
  missing: boolean;
  /** a folder of the Library folder (it leaves the library only when the folder is moved out) */
  inLibrary?: boolean;
}

export interface PackCandidate {
  handle: FileSystemDirectoryHandle;
  /** why it cannot be imported ('' when it can) */
  note: string;
  /** the picked folder itself, offered as one pack instead of its sub-packs */
  whole?: boolean;
}

const mono = "'JetBrains Mono', monospace";
const overlay: React.CSSProperties = { background: 'rgba(10,14,21,.45)' };
const card: React.CSSProperties = {
  width: 640,
  maxWidth: 'calc(100vw - 48px)',
  maxHeight: 'calc(100vh - 96px)',
  boxSizing: 'border-box',
  padding: 22,
  borderRadius: 12,
  background: 'var(--d-surface)',
  border: '1px solid var(--d-line)',
  boxShadow: 'var(--d-shadow)',
  fontFamily: "'Outfit', system-ui, sans-serif",
  animation: 'fx2-in .22s ease-out',
  display: 'flex',
  flexDirection: 'column',
  gap: 14,
  fontSize: 13,
  color: 'var(--d-ink)',
};
const btn = (primary = false): React.CSSProperties => ({
  height: 34,
  padding: '0 14px',
  background: primary ? 'var(--d-blue)' : 'var(--d-surface)',
  border: `1px solid ${primary ? 'var(--d-blue)' : 'var(--d-line)'}`,
  borderRadius: 6,
  color: primary ? '#fff' : 'var(--d-ink)',
  fontSize: 13,
  fontWeight: 500,
  cursor: 'pointer',
});
const small: React.CSSProperties = {
  height: 28,
  padding: '0 10px',
  background: 'var(--d-surface)',
  border: '1px solid var(--d-line)',
  borderRadius: 5,
  color: 'var(--d-ink)',
  fontSize: 12,
  fontWeight: 500,
  cursor: 'pointer',
};

const Icon = () => (
  <span style={{ flex: 'none', width: 40, height: 40, boxSizing: 'border-box', borderRadius: 10, background: 'var(--d-blue50)', border: '1px solid var(--d-blue)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--d-blue)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 8 12 3 3 8l9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8" />
    </svg>
  </span>
);

export function PacksDialog(props: {
  rows: PackRow[];
  canExplore: boolean;
  /** the Library folder (name and path on disk) or null */
  home: { name: string; path: string } | null;
  onChooseHome(): void;
  /** Add pack (desktop app with a Library folder) */
  onAddPack?: () => void;
  /** Renders the thumbnails that are missing or stale (count shown on the button). */
  onRenderAll?: () => void;
  renderCount?: number;
  onClose(): void;
  onImport(): void;
  onDrop(e: React.DragEvent): void;
  onShow(row: PackRow): void;
  onExplore(row: PackRow): void;
  onRemove(row: PackRow): void;
}) {
  const { rows } = props;
  const [over, setOver] = useState(false);
  const [confirm, setConfirm] = useState<PackRow | null>(null);
  const total = rows.reduce((n, r) => n + r.items, 0);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" style={overlay} onClick={props.onClose}>
      <div
        role="dialog"
        aria-label="Packs"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && props.onClose()}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false);
          props.onDrop(e);
        }}
        style={{ ...card, outline: over ? '2px dashed var(--d-blue)' : 'none', outlineOffset: -6 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Icon />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 600, fontSize: 18 }}>Packs</div>
            <div style={{ fontSize: 12, color: 'var(--d-ink2)' }}>
              {rows.length} pack{rows.length === 1 ? '' : 's'} · {total} items. Tags come back from each pack&apos;s _library/vfx-meta.json.
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderRadius: 10, background: 'var(--d-blue50)', border: '1px solid var(--d-blue)' }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--d-blue)' }}>Library folder</div>
            <div title={props.home?.path} style={{ fontFamily: mono, fontSize: 12, color: props.home ? 'var(--d-ink)' : 'var(--d-ink2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {props.home ? props.home.path || props.home.name : 'Not set: every folder in it becomes a pack, and the tags are kept in it.'}
            </div>
          </div>
          <button type="button" className="lib-btn" style={small} onClick={props.onChooseHome}>
            {props.home ? 'Change…' : 'Choose…'}
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, overflow: 'auto', minHeight: 0 }}>
          {rows.length === 0 && <div style={{ padding: 16, color: 'var(--d-ink2)', textAlign: 'center' }}>No packs yet.</div>}
          {rows.map((r) => (
            <div
              key={r.name || r.handle.name}
              style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 10px', borderRadius: 8, background: 'var(--d-bg)', border: `1px solid ${r.missing ? 'var(--d-red)' : 'var(--d-line)'}` }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                  <span style={{ fontWeight: 700 }}>{r.name || r.handle.name}</span>
                  {r.inLibrary ? (
                    <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 5, background: 'var(--d-blue50)', color: 'var(--d-blue)' }}>LIBRARY</span>
                  ) : (
                    <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 5, background: 'var(--d-hover)', color: 'var(--d-ink)' }}>IMPORTED</span>
                  )}
                  {r.missing ? (
                    <span style={{ fontSize: 11, color: 'var(--d-red)' }}>folder not found</span>
                  ) : (
                    <span style={{ fontFamily: mono, fontSize: 11, color: 'var(--d-ink2)' }}>
                      {r.items} items · {r.tagged} tagged
                    </span>
                  )}
                </div>
                <div title={r.path ?? ''} style={{ fontFamily: mono, fontSize: 11, color: 'var(--d-ink3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {r.path ?? r.handle.name}
                </div>
              </div>
              {!r.missing && (
                <button type="button" className="lib-btn" style={small} onClick={() => props.onShow(r)}>
                  Show
                </button>
              )}
              {props.canExplore && !r.missing && (
                <button type="button" className="lib-btn" style={small} onClick={() => props.onExplore(r)}>
                  Explorer
                </button>
              )}
              {r.inLibrary ? null : confirm === r ? (
                <>
                  <button type="button" className="lib-btn" style={{ ...small, color: 'var(--d-red)', borderColor: 'var(--d-red)' }} onClick={() => props.onRemove(r)}>
                    Remove
                  </button>
                  <button type="button" className="lib-btn" style={small} onClick={() => setConfirm(null)}>
                    Keep
                  </button>
                </>
              ) : (
                <button type="button" className="lib-btn" title="Remove from the library (the folder and its files are kept)" style={small} onClick={() => setConfirm(r)}>
                  Remove…
                </button>
              )}
            </div>
          ))}
        </div>
        {confirm && (
          <div style={{ fontSize: 12, color: 'var(--d-ink2)' }}>
            Removing <b style={{ color: 'var(--d-ink)' }}>{confirm.name || confirm.handle.name}</b> only takes it out of this library. Its folder, files and
            tags are kept: import it again to get it back.
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ flex: 1, fontSize: 12, color: 'var(--d-ink3)' }}>Drop folders here to import them where they are.</span>
          <button type="button" className="lib-btn" style={btn()} onClick={props.onClose}>
            Close
          </button>
          {props.onRenderAll && (
            <button type="button" className="lib-btn" style={btn()} disabled={!props.renderCount} onClick={props.onRenderAll} title="Render the thumbnails that need a re-render">
              Render all{props.renderCount ? ` (${props.renderCount})` : ''}
            </button>
          )}
          <button type="button" className="lib-btn" style={btn()} onClick={props.onImport} title="Use packs where they are (outside the Library folder)">
            Import packs…
          </button>
          {props.onAddPack && (
            <button type="button" className="lib-btn" style={btn(true)} onClick={props.onAddPack} title="Copy or move a folder of VFX into the Library folder as a new pack">
              Add pack…
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Checklist of the packs found in a picked folder. */
export function PackPickDialog(props: { from: string; list: PackCandidate[]; onCancel(): void; onImport(dirs: FileSystemDirectoryHandle[]): void }) {
  const packs = props.list.filter((c) => !c.whole);
  const whole = props.list.find((c) => c.whole);
  const [picked, setPicked] = useState<Set<FileSystemDirectoryHandle>>(() => new Set(packs.filter((c) => !c.note).map((c) => c.handle)));
  const free = packs.filter((c) => !c.note);
  const all = free.length > 0 && free.every((c) => picked.has(c.handle));
  const toggle = (h: FileSystemDirectoryHandle) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(h)) next.delete(h);
      else next.add(h);
      return next;
    });
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" style={overlay} onClick={props.onCancel}>
      <div role="dialog" aria-label={`Import packs from ${props.from}`} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && props.onCancel()} style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Icon />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 600, fontSize: 18 }}>
              {packs.length} pack{packs.length === 1 ? '' : 's'} found in {props.from}
            </div>
            <div style={{ fontSize: 12, color: 'var(--d-ink2)' }}>Pick the packs to import. Each keeps its tags.</div>
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--d-ink)' }}>
          <input type="checkbox" checked={all} onChange={() => setPicked(all ? new Set() : new Set(free.map((c) => c.handle)))} />
          Select all
        </label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, overflow: 'auto', minHeight: 0 }}>
          {packs.map((c) => (
            <label
              key={c.handle.name}
              style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 8, background: 'var(--d-bg)', border: '1px solid var(--d-line)', opacity: c.note ? 0.55 : 1 }}
            >
              <input type="checkbox" disabled={!!c.note} checked={picked.has(c.handle)} onChange={() => toggle(c.handle)} />
              <span style={{ flex: 1, fontWeight: 600 }}>{c.handle.name}</span>
              {c.note && <span style={{ fontSize: 11, color: 'var(--d-ink2)' }}>{c.note}</span>}
            </label>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {whole ? (
            <button type="button" className="lib-btn" style={{ ...small, flex: 'none' }} onClick={() => props.onImport([whole.handle])} title="Import the picked folder itself as one pack">
              Import {props.from} as one pack
            </button>
          ) : null}
          <span style={{ flex: 1 }} />
          <button type="button" className="lib-btn" style={btn()} onClick={props.onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="lib-btn"
            style={{ ...btn(true), opacity: picked.size ? 1 : 0.5 }}
            disabled={!picked.size}
            onClick={() => props.onImport(packs.filter((c) => picked.has(c.handle)).map((c) => c.handle))}
          >
            Import {picked.size} pack{picked.size === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Add pack: a folder of VFX is moved or copied into the Library folder as Pack_NN, or used where it is. */
export function AddPackDialog(props: {
  native: Pick<SpinestageNative, 'nextPackName' | 'pickPackSource' | 'addPack' | 'onAddPackProgress' | 'pathForFile' | 'inspectPackSource'>;
  homePath: string;
  onClose(): void;
  onAdded(name: string): void;
  onOpenJsonPreview?: () => void;
  /** "Use it where it is": import the folder as a pack (a dropped folder's handle, or null to pick it). */
  onUseInPlace?(handle: FileSystemDirectoryHandle | null, renderDirs: string[] | null): void;
  /** "Render missing thumbnails after adding": called with the new pack and its skeleton folders without thumbnails. */
  onRenderMissing?(packName: string, dirs: string[]): void;
}) {
  const { native } = props;
  const [src, setSrc] = useState<PackSource | null>(null);
  const [dropHandle, setDropHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'move' | 'copy' | 'here'>('copy');
  const [renderAfter, setRenderAfter] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const [dropNote, setDropNote] = useState('');
  const move = mode === 'move';
  const [phase, setPhase] = useState<'form' | 'busy' | 'done' | 'error'>('form');
  const [prog, setProg] = useState({ done: 0, total: 0 });
  const [res, setRes] = useState<{ error?: string; name?: string; skeletons?: number; missingThumbs?: number }>({});
  useEffect(() => {
    void native.nextPackName?.().then((n) => n && setName((cur) => cur || n));
  }, [native]);
  useEffect(() => {
    if (phase !== 'busy') return;
    return native.onAddPackProgress?.(setProg);
  }, [native, phase]);
  const pick = async () => {
    const r = await native.pickPackSource?.();
    if (r) {
      setSrc(r);
      setDropHandle(null);
      setDropNote('');
    }
  };
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const item = [...e.dataTransfer.items].find((i) => i.kind === 'file');
    const file = e.dataTransfer.files[0];
    type WithHandle = DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> };
    const h = item ? await (item as WithHandle).getAsFileSystemHandle?.().catch(() => null) : null;
    const abs = file ? native.pathForFile?.(file) || '' : '';
    const info = abs ? await native.inspectPackSource?.(abs) : null;
    if (!info) return setDropNote('Drop one folder (not a file).');
    setSrc(info);
    setDropHandle(h && h.kind === 'directory' ? (h as FileSystemDirectoryHandle) : null);
    setDropNote('');
  };
  const missing = src?.missing ?? 0;
  const run = async () => {
    if (mode === 'here') {
      props.onUseInPlace?.(dropHandle, renderAfter && missing && dropHandle ? src?.missingDirs ?? [] : null);
      props.onClose();
      return;
    }
    if (!src || !native.addPack) return;
    setPhase('busy');
    setProg({ done: 0, total: src.files });
    const r = await native.addPack({ source: src.path, name: name.trim() || undefined, move });
    setRes(r);
    setPhase(r.ok ? 'done' : 'error');
    if (r.ok && r.name) {
      props.onAdded(r.name);
      if (renderAfter && r.missingThumbs && props.onRenderMissing && src.missingDirs?.length) {
        props.onRenderMissing(r.name, src.missingDirs);
        props.onClose();
      }
    }
  };
  const mb = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
  const pct = prog.total ? Math.round((prog.done / prog.total) * 100) : 0;
  const busy = phase === 'busy';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" style={overlay} onClick={() => !busy && props.onClose()}>
      <div role="dialog" aria-label="Add pack" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && !busy && props.onClose()} style={{ ...card, width: 560 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Icon />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 600, fontSize: 18 }}>Add pack</div>
            <div style={{ fontSize: 12, color: 'var(--d-ink2)' }}>Pick the folder of VFX to add.</div>
          </div>
          {!busy && (
            <button type="button" className="fx2-btn icon" aria-label="Close" style={{ marginLeft: 'auto', border: 0 }} onClick={props.onClose}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          )}
        </div>
        {phase === 'form' && (
          <>
            <div
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('Files')) {
                  e.preventDefault();
                  setDragOver(true);
                }
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => void onDrop(e)}
              style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '18px 20px', borderRadius: 10, border: `1px dashed ${dragOver ? 'var(--d-blue)' : 'var(--d-line2, var(--d-line))'}`, background: dragOver ? 'var(--d-blue50)' : 'var(--d-bg)' }}
            >
              <FolderGlyph size={38} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>Drop a folder here</div>
                <div style={{ fontSize: 12, color: 'var(--d-ink2)' }}>
                  or{' '}
                  <button type="button" onClick={() => void pick()} style={{ padding: 0, border: 0, background: 'none', color: 'var(--d-blue)', font: 'inherit', fontWeight: 600, cursor: 'pointer' }}>
                    Choose…
                  </button>{' '}
                  · every skeleton and PNG sequence inside is found
                </div>
                {dropNote && <div style={{ fontSize: 12, color: 'var(--d-red)', marginTop: 2 }}>{dropNote}</div>}
              </div>
            </div>
            {src && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderRadius: 10, border: '1px solid var(--d-line)' }}>
                <FolderGlyph size={22} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontFamily: mono, fontSize: 12.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={src.path}>
                    {src.path}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--d-ink2)' }}>
                    {src.skeletons} skeletons · {src.files.toLocaleString()} files · {mb(src.bytes)} · {src.missing} without thumbnails
                  </div>
                </div>
                <button type="button" onClick={() => void pick()} style={{ padding: 0, border: 0, background: 'none', color: 'var(--d-blue)', font: 'inherit', fontWeight: 600, cursor: 'pointer' }}>
                  Change…
                </button>
              </div>
            )}
            {mode !== 'here' && (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={{ fontSize: 12, color: 'var(--d-ink2)' }}>Pack name</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  style={{ height: 34, padding: '0 10px', background: 'var(--d-surface)', border: '1px solid var(--d-line)', borderRadius: 6, color: 'var(--d-ink)', fontSize: 13, outline: 'none' }}
                />
              </label>
            )}
            <div role="radiogroup" aria-label="How to add the folder" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {([
                ['move', 'Move into Library', `The folder moves into ${props.homePath || 'the Library folder'}. Tags come with it.`],
                ['copy', 'Copy into Library', 'The original folder stays as it is.'],
                ...(props.onUseInPlace ? ([['here', 'Use it where it is', 'The folder stays where it is.']] as const) : []),
              ] as const).map(([v, t, d]) => {
                const on = mode === v;
                return (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className="lib-choice"
                    onClick={() => setMode(v)}
                    style={{ display: 'flex', alignItems: 'flex-start', gap: 12, textAlign: 'left', padding: '11px 14px', borderRadius: 8, background: on ? 'var(--d-blue50)' : 'var(--d-surface)', border: `1px solid ${on ? 'var(--d-blue)' : 'var(--d-line)'}`, color: 'var(--d-ink)', font: 'inherit', cursor: 'pointer' }}
                  >
                    <span style={{ width: 16, height: 16, flex: 'none', marginTop: 1, boxSizing: 'border-box', borderRadius: '50%', border: on ? '5px solid var(--d-blue)' : '1.5px solid var(--d-ink3)', background: 'var(--d-surface)' }} />
                    <span>
                      <span style={{ display: 'block', fontWeight: 600 }}>{t}</span>
                      <span style={{ display: 'block', fontSize: 12, color: 'var(--d-ink2)', lineHeight: 1.4 }}>{d}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {(mode !== 'here' || dropHandle) && props.onRenderMissing && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <div>Render missing thumbnails after adding</div>
                  <div style={{ fontSize: 12, color: 'var(--d-ink2)' }}>
                    {!src ? 'Skeletons without thumbnails are queued in JSON Preview and rendered.' : missing ? `${missing} skeleton${missing === 1 ? '' : 's'}, queued in JSON Preview` : 'Every skeleton already has thumbnails.'}
                  </div>
                </div>
                <button type="button" className={`fx2-switch${renderAfter ? ' on' : ''}`} role="switch" aria-checked={renderAfter} aria-label="Render missing thumbnails after adding" onClick={() => setRenderAfter((v) => !v)}>
                  <i />
                </button>
              </div>
            )}
            {mode === 'here' && !dropHandle && (
              <div style={{ fontSize: 12, color: 'var(--d-ink2)' }}>Add pack asks for the folder once more so the app can read it where it is.</div>
            )}
          </>
        )}
        {busy && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 12, color: 'var(--d-ink2)' }}>
              {move ? 'Moving' : 'Copying'} {prog.done}/{prog.total} files…
            </div>
            <div style={{ height: 8, borderRadius: 4, background: 'var(--d-bg)', overflow: 'hidden' }}>
              <div style={{ width: `${pct}%`, height: '100%', background: 'var(--d-blue)', transition: 'width .2s ease' }} />
            </div>
          </div>
        )}
        {phase === 'done' && (
          <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--d-bg)', border: '1px solid var(--d-green)', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ color: 'var(--d-green)', fontWeight: 700 }}>
              {res.name} added: {res.skeletons} spine skeletons.
            </span>
            {res.missingThumbs ? (
              <span style={{ fontSize: 12, color: 'var(--d-ink)', lineHeight: 1.5 }}>
                {res.missingThumbs} of them have no thumbnails yet, so they do not show in the library. Open them in JSON Preview, right-click the folder →{' '}
                <b>Queue all animations</b>, then <b>Render all</b>. PNG sequences show right away.
              </span>
            ) : (
              <span style={{ fontSize: 12, color: 'var(--d-ink)' }}>Every skeleton already has thumbnails.</span>
            )}
          </div>
        )}
        {phase === 'error' && (
          <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--d-bg)', border: '1px solid var(--d-red)', color: 'var(--d-red)', fontSize: 12, whiteSpace: 'pre-wrap' }}>{res.error}</div>
        )}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          {phase === 'done' && !!res.missingThumbs && props.onOpenJsonPreview && (
            <button type="button" className="lib-btn" style={btn()} onClick={props.onOpenJsonPreview}>
              Open JSON Preview
            </button>
          )}
          {phase === 'error' && (
            <button type="button" className="lib-btn" style={btn()} onClick={() => setPhase('form')}>
              Back
            </button>
          )}
          {!busy && (
            <button type="button" className="lib-btn" style={btn(phase === 'done')} onClick={props.onClose}>
              {phase === 'form' ? 'Cancel' : 'Close'}
            </button>
          )}
          {phase === 'form' && (
            <button type="button" className="lib-btn" style={{ ...btn(true), opacity: src || mode === 'here' ? 1 : 0.45 }} disabled={!src && mode !== 'here'} onClick={() => void run()}>
              Add pack
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Yellow folder used in Add pack (prototype). */
function FolderGlyph({ size }: { size: number }) {
  return (
    <svg width={size} height={size * 0.8} viewBox="0 0 40 32" aria-hidden="true" style={{ flex: 'none' }}>
      <path d="M2 5a3 3 0 0 1 3-3h10l3 3.5h17a3 3 0 0 1 3 3V27a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z" fill="#F5B82E" />
      <path d="M2 11h36v16a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z" fill="#FFCC4D" />
    </svg>
  );
}
