/**
 * Packs panel: the imported pack folders of the library, and the checklist shown when a picked folder holds
 * several packs (import them all at once).
 */
import { useState } from 'react';

export interface PackRow {
  handle: FileSystemDirectoryHandle;
  /** top-level folder name in the library ('' when the library is this one pack) */
  name: string;
  path: string | null;
  items: number;
  tagged: number;
  missing: boolean;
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
  background: '#171B24',
  border: '1px solid rgba(255,255,255,.16)',
  boxShadow: '0 24px 64px rgba(0,0,0,.6)',
  display: 'flex',
  flexDirection: 'column',
  gap: 14,
  fontSize: 13,
  color: '#F1F5F9',
};
const btn = (primary = false): React.CSSProperties => ({
  padding: '8px 14px',
  background: primary ? '#F97316' : 'transparent',
  border: primary ? 0 : '1px solid rgba(255,255,255,.14)',
  borderRadius: 8,
  color: primary ? '#0B0D11' : '#E2E8F0',
  fontSize: 13,
  fontWeight: primary ? 700 : 600,
});
const small: React.CSSProperties = {
  padding: '4px 9px',
  background: 'transparent',
  border: '1px solid rgba(255,255,255,.12)',
  borderRadius: 6,
  color: '#CBD5E1',
  fontSize: 12,
  fontWeight: 600,
};

const Icon = () => (
  <span style={{ flex: 'none', width: 40, height: 40, boxSizing: 'border-box', borderRadius: 10, background: 'rgba(249,115,22,.14)', border: '1px solid rgba(249,115,22,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FB923C" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 8 12 3 3 8l9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8" />
    </svg>
  </span>
);

export function PacksDialog(props: {
  rows: PackRow[];
  canExplore: boolean;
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
        style={{ ...card, outline: over ? '2px dashed #FB923C' : 'none', outlineOffset: -6 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Icon />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 600, fontSize: 18 }}>Packs</div>
            <div style={{ fontSize: 12, color: '#94A3B8' }}>
              {rows.length} pack{rows.length === 1 ? '' : 's'} · {total} items. Tags come back from each pack&apos;s _library/vfx-meta.json.
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, overflow: 'auto', minHeight: 0 }}>
          {rows.length === 0 && <div style={{ padding: 16, color: '#94A3B8', textAlign: 'center' }}>No packs yet.</div>}
          {rows.map((r) => (
            <div
              key={r.name || r.handle.name}
              style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 10px', borderRadius: 10, background: '#0B0D11', border: '1px solid rgba(255,255,255,.08)' }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                  <span style={{ fontWeight: 700 }}>{r.name || r.handle.name}</span>
                  {r.missing ? (
                    <span style={{ fontSize: 11, color: '#FCA5A5' }}>folder not found</span>
                  ) : (
                    <span style={{ fontFamily: mono, fontSize: 11, color: '#94A3B8' }}>
                      {r.items} items · {r.tagged} tagged
                    </span>
                  )}
                </div>
                <div title={r.path ?? ''} style={{ fontFamily: mono, fontSize: 11, color: '#64748B', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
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
              {confirm === r ? (
                <>
                  <button type="button" className="lib-btn" style={{ ...small, color: '#FCA5A5', borderColor: 'rgba(239,68,68,.45)' }} onClick={() => props.onRemove(r)}>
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
          <div style={{ fontSize: 12, color: '#94A3B8' }}>
            Removing <b style={{ color: '#E2E8F0' }}>{confirm.name || confirm.handle.name}</b> only takes it out of this library. Its folder, files and
            tags are kept: import it again to get it back.
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ flex: 1, fontSize: 12, color: '#64748B' }}>Tip: drop folders from Explorer here to import several at once.</span>
          <button type="button" className="lib-btn" style={btn()} onClick={props.onClose}>
            Close
          </button>
          <button type="button" className="lib-btn" style={btn(true)} onClick={props.onImport}>
            Import packs…
          </button>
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
            <div style={{ fontSize: 12, color: '#94A3B8' }}>Pick the packs to import. Each keeps its tags.</div>
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#CBD5E1' }}>
          <input type="checkbox" checked={all} onChange={() => setPicked(all ? new Set() : new Set(free.map((c) => c.handle)))} />
          Select all
        </label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, overflow: 'auto', minHeight: 0 }}>
          {packs.map((c) => (
            <label
              key={c.handle.name}
              style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 8, background: '#0B0D11', border: '1px solid rgba(255,255,255,.08)', opacity: c.note ? 0.55 : 1 }}
            >
              <input type="checkbox" disabled={!!c.note} checked={picked.has(c.handle)} onChange={() => toggle(c.handle)} />
              <span style={{ flex: 1, fontWeight: 600 }}>{c.handle.name}</span>
              {c.note && <span style={{ fontSize: 11, color: '#94A3B8' }}>{c.note}</span>}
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
