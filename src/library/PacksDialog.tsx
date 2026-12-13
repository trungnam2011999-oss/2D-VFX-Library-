/**
 * Packs panel: the imported pack folders of the library, and the checklist shown when a picked folder holds
 * several packs (import them all at once).
 */
import { useEffect, useState } from 'react';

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
const overlay: React.CSSProperties = { background: 'rgba(7,8,11,.72)' };
const card: React.CSSProperties = {
  width: 640,
  maxWidth: 'calc(100vw - 48px)',
  maxHeight: 'calc(100vh - 96px)',
  boxSizing: 'border-box',
  padding: 22,
  borderRadius: 16,
  background: 'var(--c-171b24)',
  border: '1px solid rgba(var(--ov),.16)',
  boxShadow: '0 24px 64px rgba(0,0,0,.6)',
  display: 'flex',
  flexDirection: 'column',
  gap: 14,
  fontSize: 13,
  color: 'var(--c-f1f5f9)',
};
const btn = (primary = false): React.CSSProperties => ({
  padding: '8px 14px',
  background: primary ? 'var(--c-f97316)' : 'transparent',
  border: primary ? 0 : '1px solid rgba(var(--ov),.14)',
  borderRadius: 8,
  color: primary ? 'var(--c-0b0d11)' : 'var(--c-e2e8f0)',
  fontSize: 13,
  fontWeight: primary ? 700 : 600,
});
const small: React.CSSProperties = {
  padding: '4px 9px',
  background: 'transparent',
  border: '1px solid rgba(var(--ov),.12)',
  borderRadius: 6,
  color: 'var(--c-cbd5e1)',
  fontSize: 12,
  fontWeight: 600,
};

const Icon = () => (
  <span style={{ flex: 'none', width: 40, height: 40, boxSizing: 'border-box', borderRadius: 10, background: 'rgba(var(--acc),.14)', border: '1px solid rgba(var(--acc),.45)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--c-fb923c)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
        style={{ ...card, outline: over ? '2px dashed var(--c-fb923c)' : 'none', outlineOffset: -6 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Icon />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 600, fontSize: 18 }}>Packs</div>
            <div style={{ fontSize: 12, color: 'var(--c-94a3b8)' }}>
              {rows.length} pack{rows.length === 1 ? '' : 's'} · {total} items. Tags come back from each pack&apos;s _library/vfx-meta.json.
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderRadius: 10, background: 'rgba(var(--acc),.07)', border: '1px solid rgba(var(--acc),.25)' }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--c-fdba74)' }}>Library folder</div>
            <div title={props.home?.path} style={{ fontFamily: mono, fontSize: 12, color: props.home ? 'var(--c-e2e8f0)' : 'var(--c-94a3b8)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {props.home ? props.home.path || props.home.name : 'Not set: every folder in it becomes a pack, and the tags are kept in it.'}
            </div>
          </div>
          <button type="button" className="lib-btn" style={small} onClick={props.onChooseHome}>
            {props.home ? 'Change…' : 'Choose…'}
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, overflow: 'auto', minHeight: 0 }}>
          {rows.length === 0 && <div style={{ padding: 16, color: 'var(--c-94a3b8)', textAlign: 'center' }}>No packs yet.</div>}
          {rows.map((r) => (
            <div
              key={r.name || r.handle.name}
              style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 10px', borderRadius: 10, background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.08)' }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                  <span style={{ fontWeight: 700 }}>{r.name || r.handle.name}</span>
                  {r.inLibrary ? (
                    <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 5, background: 'rgba(var(--acc),.14)', color: 'var(--c-fdba74)' }}>LIBRARY</span>
                  ) : (
                    <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 5, background: 'rgba(148,163,184,.14)', color: 'var(--c-cbd5e1)' }}>IMPORTED</span>
                  )}
                  {r.missing ? (
                    <span style={{ fontSize: 11, color: 'var(--c-fca5a5)' }}>folder not found</span>
                  ) : (
                    <span style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-94a3b8)' }}>
                      {r.items} items · {r.tagged} tagged
                    </span>
                  )}
                </div>
                <div title={r.path ?? ''} style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-64748b)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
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
                  <button type="button" className="lib-btn" style={{ ...small, color: 'var(--c-fca5a5)', borderColor: 'rgba(239,68,68,.45)' }} onClick={() => props.onRemove(r)}>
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
          <div style={{ fontSize: 12, color: 'var(--c-94a3b8)' }}>
            Removing <b style={{ color: 'var(--c-e2e8f0)' }}>{confirm.name || confirm.handle.name}</b> only takes it out of this library. Its folder, files and
            tags are kept: import it again to get it back.
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ flex: 1, fontSize: 12, color: 'var(--c-64748b)' }}>Drop folders here to import them where they are.</span>
          <button type="button" className="lib-btn" style={btn()} onClick={props.onClose}>
            Close
          </button>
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
            <div style={{ fontSize: 12, color: 'var(--c-94a3b8)' }}>Pick the packs to import. Each keeps its tags.</div>
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--c-cbd5e1)' }}>
          <input type="checkbox" checked={all} onChange={() => setPicked(all ? new Set() : new Set(free.map((c) => c.handle)))} />
          Select all
        </label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, overflow: 'auto', minHeight: 0 }}>
          {packs.map((c) => (
            <label
              key={c.handle.name}
              style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 8, background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.08)', opacity: c.note ? 0.55 : 1 }}
            >
              <input type="checkbox" disabled={!!c.note} checked={picked.has(c.handle)} onChange={() => toggle(c.handle)} />
              <span style={{ flex: 1, fontWeight: 600 }}>{c.handle.name}</span>
              {c.note && <span style={{ fontSize: 11, color: 'var(--c-94a3b8)' }}>{c.note}</span>}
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

/** Add pack: a folder of VFX is copied (or moved) into the Library folder as Pack_NN with its meta. */
export function AddPackDialog(props: {
  native: {
    nextPackName?(): Promise<string | null>;
    pickPackSource?(): Promise<{ path: string; name: string; skeletons: number; missing: number; files: number; bytes: number } | null>;
    addPack?(o: { source: string; name?: string; move?: boolean }): Promise<{ ok: boolean; error?: string; name?: string; path?: string; skeletons?: number; missingThumbs?: number }>;
    onAddPackProgress?(cb: (p: { done: number; total: number }) => void): () => void;
  };
  homePath: string;
  onClose(): void;
  onAdded(name: string): void;
  onOpenJsonPreview?: () => void;
}) {
  const { native } = props;
  const [src, setSrc] = useState<{ path: string; name: string; skeletons: number; missing: number; files: number; bytes: number } | null>(null);
  const [name, setName] = useState('');
  const [move, setMove] = useState(false);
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
    if (r) setSrc(r);
  };
  const run = async () => {
    if (!src || !native.addPack) return;
    setPhase('busy');
    setProg({ done: 0, total: src.files });
    const r = await native.addPack({ source: src.path, name: name.trim() || undefined, move });
    setRes(r);
    setPhase(r.ok ? 'done' : 'error');
    if (r.ok && r.name) props.onAdded(r.name);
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
            <div style={{ fontSize: 12, color: 'var(--c-94a3b8)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={props.homePath}>
              Into <span style={{ fontFamily: mono }}>{props.homePath}</span>
            </div>
          </div>
        </div>
        {phase === 'form' && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 10, background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.08)' }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={src?.path}>
                  {src ? src.path : 'No folder chosen'}
                </div>
                <div style={{ fontSize: 12, color: 'var(--c-94a3b8)', fontFamily: src ? mono : undefined }}>
                  {src
                    ? `${src.skeletons} spine skeletons (${src.missing} without thumbnails) · ${src.files} files · ${mb(src.bytes)}`
                    : 'Pick the folder of VFX to add.'}
                </div>
              </div>
              <button type="button" className="lib-btn" style={btn()} onClick={() => void pick()}>
                {src ? 'Change…' : 'Choose…'}
              </button>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ width: 90, color: 'var(--c-cbd5e1)' }}>Pack name</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                style={{ flex: 1, padding: '7px 10px', background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.14)', borderRadius: 8, color: 'var(--c-f1f5f9)', fontSize: 13, outline: 'none' }}
              />
            </label>
            <div style={{ display: 'flex', gap: 10 }}>
              {([
                [false, 'Copy', 'The folder stays where it is.'],
                [true, 'Move', 'The folder is moved into the Library (on another drive: copied, checked, then the old one goes to the Recycle Bin).'],
              ] as const).map(([v, t, d]) => (
                <button
                  key={t}
                  type="button"
                  className="lib-choice"
                  aria-pressed={move === v}
                  onClick={() => setMove(v)}
                  style={{ flex: 1, textAlign: 'left', padding: 10, borderRadius: 10, background: move === v ? 'rgba(var(--acc),.10)' : 'var(--c-0b0d11)', border: `1px solid ${move === v ? 'rgba(var(--acc),.6)' : 'rgba(var(--ov),.08)'}`, color: 'var(--c-f1f5f9)' }}
                >
                  <div style={{ fontWeight: 700 }}>{t}</div>
                  <div style={{ fontSize: 12, color: 'var(--c-94a3b8)', lineHeight: 1.4 }}>{d}</div>
                </button>
              ))}
            </div>
          </>
        )}
        {busy && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 12, color: 'var(--c-94a3b8)' }}>
              {move ? 'Moving' : 'Copying'} {prog.done}/{prog.total} files…
            </div>
            <div style={{ height: 8, borderRadius: 4, background: 'var(--c-0b0d11)', overflow: 'hidden' }}>
              <div style={{ width: `${pct}%`, height: '100%', background: 'var(--c-f97316)', transition: 'width .2s ease' }} />
            </div>
          </div>
        )}
        {phase === 'done' && (
          <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--c-0b0d11)', border: '1px solid rgba(74,222,128,.35)', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ color: 'var(--c-86efac)', fontWeight: 700 }}>
              {res.name} added: {res.skeletons} spine skeletons.
            </span>
            {res.missingThumbs ? (
              <span style={{ fontSize: 12, color: 'var(--c-cbd5e1)', lineHeight: 1.5 }}>
                {res.missingThumbs} of them have no thumbnails yet, so they do not show in the library. Open them in JSON Preview, right-click the folder →{' '}
                <b>Queue all animations</b>, then <b>Render all</b>. PNG sequences show right away.
              </span>
            ) : (
              <span style={{ fontSize: 12, color: 'var(--c-cbd5e1)' }}>Every skeleton already has thumbnails.</span>
            )}
          </div>
        )}
        {phase === 'error' && (
          <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--c-0b0d11)', border: '1px solid rgba(239,68,68,.4)', color: 'var(--c-fca5a5)', fontSize: 12, whiteSpace: 'pre-wrap' }}>{res.error}</div>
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
            <button type="button" className="lib-btn" style={{ ...btn(true), opacity: src ? 1 : 0.45 }} disabled={!src} onClick={() => void run()}>
              {move ? 'Move into Library' : 'Copy into Library'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
