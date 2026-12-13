import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronUp, Play, Repeat } from 'lucide-react';
import type { VfxSequence } from '../vfxStudio/types/vfx';
import type { ExternalPlayback } from '../vfxStudio/components/PreviewPanel';
import type { SpineAnimationInfo } from '../types/spine';
import { LibraryPreview } from './LibraryPreview';
import { SeqCard } from './SeqCard';
import { SeqEditor } from './SeqEditor';
import { ColorPopover } from './ColorPopover';
import { isSeqItem, type AnyItem } from './types';

const mono = "'JetBrains Mono', monospace";
const line = '1px solid rgba(255,255,255,.08)';
const BGS = [
  { label: 'Dark', color: 'var(--c-0b0d11)' },
  { label: 'Slate', color: 'var(--c-1e293b)' },
  { label: 'Light', color: 'var(--c-e2e8f0)' },
  { label: 'Green', color: 'var(--c-00b140)' },
];
const CHECKER: React.CSSProperties = {
  backgroundColor: '#1B1F28',
  backgroundImage: 'conic-gradient(#2B303B 25%,#1B1F28 0 50%,#2B303B 0 75%,#1B1F28 0)',
  backgroundSize: '20px 20px',
};
type Filter = 'all' | 'seq' | 'single';

interface Props {
  item: AnyItem;
  seqs: VfxSequence[];
  root: FileSystemDirectoryHandle;
  kindLabel: string;
  isActive: boolean;
  activeSeq: VfxSequence | null;
  onSelectSeq: (seq: VfxSequence | null) => void;
  onBack: () => void;
  onChanged: (message: string) => void;
}

/** Full Split screen (Split / SplitCollapsed boards): animations | preview | Edit, images folder strip at the bottom. */
export function SplitScreen({ item, seqs, root, kindLabel, isActive, activeSeq, onSelectSeq, onBack, onChanged }: Props) {
  const spineItem = isSeqItem(item) ? null : item;
  const [stripOpen, setStripOpen] = useState(true);
  const [filter, setFilter] = useState<Filter>('all');
  const [center, setCenter] = useState<'seq' | 'anim'>(activeSeq || !spineItem ? 'seq' : 'anim');
  const [bg, setBg] = useState('transparent');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [anims, setAnims] = useState<SpineAnimationInfo[]>([]);
  const [skins, setSkins] = useState<string[]>([]);
  const [animName, setAnimName] = useState(spineItem?.entry.animation ?? '');
  const [skinName, setSkinName] = useState(spineItem?.entry.skin ?? 'default');
  const [stageHost, setStageHost] = useState<HTMLDivElement | null>(null);
  const [frameInfo, setFrameInfo] = useState<{ frame: number; total: number } | null>(null);
  const [seek, setSeek] = useState<{ frame: number; nonce: number } | undefined>(undefined);
  const progRef = useRef<HTMLDivElement>(null);
  const progText = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const showSeq = center === 'seq' && !!activeSeq;
  const onMeta = useCallback((a: SpineAnimationInfo[], s: string[]) => {
    setAnims(a);
    setSkins(s);
  }, []);
  const animDur = anims.find((a) => a.name === animName)?.duration ?? 0;
  const onProgress = useCallback(
    (p: number) => {
      if (progRef.current) progRef.current.style.width = `${p * 100}%`;
      if (progText.current) progText.current.textContent = `${(p * animDur).toFixed(2)}s / ${animDur.toFixed(2)}s`;
    },
    [animDur]
  );
  const onFrameInfo = useCallback((frame: number, total: number) => setFrameInfo({ frame, total }), []);
  const playback = useMemo<ExternalPlayback>(() => ({ playing, fps: 24, loop, bg, seek }), [playing, loop, bg, seek]);

  // Pick the first sequence when the screen opens on a folder with images and nothing is selected yet.
  useEffect(() => {
    if (!activeSeq && seqs.length > 0 && !spineItem) onSelectSeq(seqs.find((q) => q.frames.length > 1) ?? seqs[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seqs]);

  const counts = useMemo(() => {
    const seqN = seqs.filter((q) => q.frames.length > 1).length;
    return { all: seqs.length, seq: seqN, single: seqs.length - seqN };
  }, [seqs]);
  const shown = useMemo(
    () =>
      seqs
        .filter((q) => filter === 'all' || (filter === 'seq') === q.frames.length > 1)
        .sort((a, b) => Number(a.frames.length === 1) - Number(b.frames.length === 1)),
    [seqs, filter]
  );

  const relParts = isSeqItem(item) ? item.relPath : item.asset.relPath;
  const fileName = isSeqItem(item) ? item.seq.name : item.asset.skeletonFile.split('/').pop() ?? item.asset.skeletonFile;
  const imgFolder = seqs[0]?.folderPath ? seqs[0].folderPath.split('/').filter(Boolean) : relParts;
  const folderHint = `…/${imgFolder.slice(-2).join('/')} · ${seqs.length} items`;
  const existingNames = useMemo(
    () => new Set(seqs.filter((q) => q.folderPath === activeSeq?.folderPath).map((q) => q.name)),
    [seqs, activeSeq]
  );

  const total = showSeq ? Math.max(1, frameInfo?.total ?? activeSeq!.frames.length) : 0;
  const frame = showSeq ? frameInfo?.frame ?? 0 : 0;
  const seekFromPointer = (clientX: number) => {
    const el = barRef.current;
    if (!el || !showSeq) return;
    const r = el.getBoundingClientRect();
    const f = Math.round(Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width))) * Math.max(0, total - 1));
    setSeek({ frame: f, nonce: Date.now() });
  };

  const custom = bg !== 'transparent' && !BGS.some((b) => b.color === bg);
  const swatch = (active: boolean, style: React.CSSProperties, title: string, onClick: () => void) => (
    <button key={title} type="button" title={title} aria-label={`Background ${title}`} onClick={onClick} className="lib-swatch" style={{ flex: 'none', width: 22, height: 22, padding: 0, borderRadius: 6, ...style, border: active ? '2px solid #F97316' : '1px solid rgba(255,255,255,.3)', boxShadow: active ? '0 0 0 2px rgba(249,115,22,.25)' : 'none' }} />
  );
  const chip = (on: boolean): React.CSSProperties => ({ padding: '3px 10px', borderRadius: 14, background: on ? 'rgba(var(--ov),.1)' : 'transparent', border: `1px solid ${on ? 'rgba(var(--ov),.3)' : 'rgba(var(--ov),.14)'}`, color: on ? 'var(--c-f1f5f9)' : 'var(--c-cbd5e1)', fontSize: 12, fontWeight: 600 });
  const ctl = (on = false): React.CSSProperties => ({ display: 'flex', padding: 7, background: on ? 'rgba(var(--acc),.15)' : 'var(--c-171b24)', border: `1px solid ${on ? 'rgba(var(--acc),.5)' : 'rgba(var(--ov),.12)'}`, borderRadius: 8, color: on ? 'var(--c-fed7aa)' : 'var(--c-e2e8f0)' });

  return (
    <div style={{ position: 'fixed', left: 0, right: 0, top: 57, bottom: 0, zIndex: 30, display: isActive ? 'flex' : 'none', flexDirection: 'column', background: 'var(--c-0b0d11)', color: 'var(--c-f1f5f9)', fontSize: 13, lineHeight: 'normal' }}>
      {/* Breadcrumb bar */}
      <div style={{ height: 48, boxSizing: 'content-box', flex: 'none', display: 'flex', alignItems: 'center', gap: 10, padding: '0 24px', background: 'var(--c-0e1117)', borderBottom: line }}>
        <button type="button" onClick={onBack} className="lib-btn" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.12)', borderRadius: 8, color: 'var(--c-e2e8f0)', fontSize: 12, fontWeight: 600 }}>
          <ChevronLeft style={{ width: 14, height: 14 }} />
          Back to library
        </button>
        <span style={{ color: 'var(--c-94a3b8)' }}>{kindLabel}</span>
        <span style={{ color: 'var(--c-475569)' }}>/</span>
        {relParts.length > 0 && (
          <>
            <span style={{ color: 'var(--c-94a3b8)' }}>{relParts.join(' / ')}</span>
            <span style={{ color: 'var(--c-475569)' }}>/</span>
          </>
        )}
        <span style={{ fontWeight: 700 }}>{fileName}</span>
        <span style={{ padding: '3px 9px', borderRadius: 6, background: 'rgba(var(--acc),.15)', border: '1px solid rgba(var(--acc),.5)', color: 'var(--c-fed7aa)', fontSize: 12, fontWeight: 700 }}>Split</span>
        <span style={{ marginLeft: 'auto', fontFamily: mono, fontSize: 12, color: 'var(--c-94a3b8)', whiteSpace: 'nowrap' }}>{folderHint}</span>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
            {/* Left column: animations (spine) or the images of the folder */}
            <aside style={{ width: 220, flex: 'none', boxSizing: 'border-box', background: 'var(--c-11141b)', borderRight: line, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
              <div style={{ padding: '12px 14px', fontWeight: 700, borderBottom: line }}>
                {spineItem ? 'Animations' : 'Images'} <span style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-94a3b8)' }}>({spineItem ? anims.length : seqs.length})</span>
              </div>
              <div style={{ padding: 8, flex: 1, minHeight: 0, overflowY: 'auto' }}>
                {spineItem
                  ? anims.map((a) => {
                      const on = center === 'anim' && a.name === animName;
                      return (
                        <button
                          key={a.name}
                          type="button"
                          onClick={() => {
                            setAnimName(a.name);
                            setCenter('anim');
                          }}
                          className="lib-row"
                          data-active={on}
                          style={{ width: '100%', display: 'flex', alignItems: 'center', height: 36, boxSizing: 'border-box', padding: '0 10px', borderRadius: 8, marginBottom: 2, background: on ? 'rgba(var(--acc),.12)' : 'transparent', color: on ? 'var(--c-ffffff)' : 'var(--c-cbd5e1)', fontWeight: on ? 700 : 500, border: 0, textAlign: 'left', fontSize: 13 }}
                        >
                          <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.name}</span>
                          <span style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-94a3b8)' }}>{a.duration.toFixed(2)}s</span>
                        </button>
                      );
                    })
                  : seqs.map((q) => {
                      const on = activeSeq?.id === q.id;
                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => {
                            onSelectSeq(q);
                            setCenter('seq');
                          }}
                          className="lib-row"
                          data-active={on}
                          style={{ width: '100%', display: 'flex', alignItems: 'center', height: 36, boxSizing: 'border-box', padding: '0 10px', borderRadius: 8, marginBottom: 2, background: on ? 'rgba(var(--acc),.12)' : 'transparent', color: on ? 'var(--c-ffffff)' : 'var(--c-cbd5e1)', fontWeight: on ? 700 : 500, border: 0, textAlign: 'left', fontSize: 13 }}
                        >
                          <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{q.name}</span>
                          <span style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-94a3b8)' }}>{q.frames.length > 1 ? `${q.frames.length}f` : 'img'}</span>
                        </button>
                      );
                    })}
              </div>
              {spineItem && (
                <div style={{ padding: '10px 14px', borderTop: line, marginTop: 'auto' }}>
                  <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.08em', color: 'var(--c-94a3b8)', marginBottom: 8 }}>SKINS</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {(skins.length ? skins : ['default']).map((sk) => {
                      const on = sk === skinName;
                      return (
                        <button key={sk} type="button" onClick={() => { setSkinName(sk); setCenter('anim'); }} className="lib-btn" style={{ padding: '5px 12px', borderRadius: 8, background: on ? 'rgba(var(--acc),.15)' : 'var(--c-171b24)', border: `1px solid ${on ? 'rgba(var(--acc),.5)' : 'rgba(var(--ov),.1)'}`, color: on ? 'var(--c-fed7aa)' : 'var(--c-cbd5e1)', fontWeight: 600, fontSize: 12 }}>
                          {sk}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </aside>

            {/* Center preview */}
            <section style={{ flex: 1, minWidth: 0, position: 'relative', overflow: 'hidden', ...(bg === 'transparent' ? CHECKER : { backgroundColor: bg }) }}>
              {spineItem && !showSeq && (
                <LibraryPreview
                  item={spineItem}
                  isActive={isActive}
                  stage={{ animName, skinName, playing, loop, speed: 1, bg, onMeta, onProgress }}
                />
              )}
              {showSeq && <div ref={setStageHost} style={{ position: 'absolute', inset: 0 }} />}
              {!spineItem && !activeSeq && (
                <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--c-64748b)', fontSize: 13 }}>
                  {seqs.length === 0 ? 'No images found in this folder.' : 'Pick an image or a sequence below.'}
                </div>
              )}
              <span style={{ position: 'absolute', left: 14, top: 14, padding: '3px 8px', borderRadius: 5, background: 'rgba(0,0,0,.6)', color: '#CBD5E1', fontSize: 11, fontWeight: 600, pointerEvents: 'none' }}>
                Same preview as JSON Preview · sequences autoplay
              </span>

              <div style={{ position: 'absolute', right: 14, top: 14, display: 'flex', alignItems: 'center', gap: 6, padding: '5px 8px', borderRadius: 10, background: 'rgba(17,20,27,.94)', border: '1px solid rgba(var(--ov),.12)' }}>
                <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', color: 'var(--c-94a3b8)', marginRight: 2 }}>BG</span>
                {BGS.map((b) => swatch(bg === b.color, { background: b.color }, b.label, () => setBg(b.color)))}
                <span style={{ width: 1, height: 16, background: 'rgba(var(--ov),.14)', margin: '0 2px' }} />
                {swatch(bg === 'transparent', { backgroundColor: '#1B1F28', backgroundImage: 'conic-gradient(#3A4150 25%,#1B1F28 0 50%,#3A4150 0 75%,#1B1F28 0)', backgroundSize: '8px 8px' }, 'Transparent', () => setBg('transparent'))}
                {swatch(custom || pickerOpen, { background: 'conic-gradient(#ef4444,#eab308,#22c55e,#06b6d4,#6366f1,#ec4899,#ef4444)' }, 'Pick custom background color', () => setPickerOpen((o) => !o))}
                <span style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-e2e8f0)', padding: '3px 7px', background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.14)', borderRadius: 6 }}>
                  {bg === 'transparent' ? 'Transparent' : bg.slice(0, 7).toUpperCase()}
                </span>
              </div>
              {pickerOpen && (
                <ColorPopover
                  value={custom ? bg : '#7C3AED'}
                  style={{ position: 'absolute', right: 14, top: 58 }}
                  onApply={(hex) => {
                    setBg(hex);
                    setPickerOpen(false);
                  }}
                  onReset={() => {
                    setBg('transparent');
                    setPickerOpen(false);
                  }}
                  onClose={() => setPickerOpen(false)}
                />
              )}

              {(showSeq || spineItem) && (
                <div style={{ position: 'absolute', left: '50%', bottom: 14, transform: 'translateX(-50%)', display: 'flex', alignItems: 'center', gap: 6, padding: 6, borderRadius: 12, background: 'rgba(17,20,27,.92)', border: '1px solid rgba(var(--ov),.1)' }}>
                  <button type="button" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause' : 'Play'} onClick={() => setPlaying((p) => !p)} className="lib-btn" style={ctl()}>
                    {playing ? (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M8 5v14M16 5v14" /></svg>
                    ) : (
                      <Play style={{ width: 14, height: 14 }} />
                    )}
                  </button>
                  <button type="button" aria-label="Loop" title="Loop" onClick={() => setLoop((l) => !l)} className="lib-btn" style={ctl(loop)}>
                    <Repeat style={{ width: 14, height: 14 }} />
                  </button>
                  <div
                    ref={barRef}
                    onPointerDown={(e) => {
                      if (!showSeq) return;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setPlaying(false);
                      seekFromPointer(e.clientX);
                    }}
                    onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && seekFromPointer(e.clientX)}
                    style={{ width: 200, height: 14, margin: '0 8px', display: 'flex', alignItems: 'center', cursor: showSeq ? 'pointer' : 'default' }}
                  >
                    <div style={{ width: '100%', height: 4, borderRadius: 2, background: 'var(--c-2a3040)', position: 'relative' }}>
                      <div ref={showSeq ? undefined : progRef} style={{ position: 'absolute', left: 0, top: 0, width: showSeq ? `${total > 1 ? (frame / (total - 1)) * 100 : 0}%` : '0%', height: 4, borderRadius: 2, background: 'var(--c-fb923c)' }} />
                    </div>
                  </div>
                  <span ref={showSeq ? undefined : progText} style={{ fontFamily: mono, fontSize: 11, color: 'var(--c-94a3b8)', padding: '0 6px', whiteSpace: 'nowrap' }}>
                    {showSeq ? `frame ${Math.min(frame + 1, total)} / ${total}` : ''}
                  </span>
                </div>
              )}
            </section>
          </div>

          {/* Images folder strip */}
          {stripOpen ? (
            <div style={{ height: 218, flex: 'none', display: 'flex', flexDirection: 'column', background: 'var(--c-0e1117)', borderTop: '1px solid rgba(var(--ov),.14)', boxShadow: '0 -8px 24px rgba(0,0,0,.35)' }}>
              <div style={{ height: 44, flex: 'none', boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 12, padding: '0 20px', borderBottom: line }}>
                <button type="button" aria-label="Hide image panel" onClick={() => setStripOpen(false)} className="lib-btn" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 10px', background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.14)', borderRadius: 8, color: 'var(--c-e2e8f0)', fontSize: 12, fontWeight: 600 }}>
                  <ChevronDown style={{ width: 14, height: 14 }} />
                  Hide
                </button>
                <span style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 600, fontSize: 15 }}>Images folder</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  {(['all', 'seq', 'single'] as const).map((v) => (
                    <button key={v} type="button" onClick={() => setFilter(v)} className="lib-pill" style={chip(filter === v)}>
                      {v === 'all' ? 'All' : v === 'seq' ? 'Sequence' : 'Singles'} {counts[v]}
                    </button>
                  ))}
                </div>
                <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--c-94a3b8)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  Consecutively numbered files are grouped into a sequence and autoplay
                </span>
              </div>
              <div style={{ flex: 1, minHeight: 0, overflowX: 'auto', overflowY: 'hidden', padding: '12px 20px', display: 'flex', gap: 10 }}>
                {shown.length === 0 && <p style={{ fontSize: 12, color: 'var(--c-64748b)', padding: '16px 0' }}>No images found.</p>}
                {shown.map((q) => (
                  <SeqCard
                    key={q.id}
                    id={q.id}
                    seq={q}
                    compact
                    selected={activeSeq?.id === q.id}
                    tabActive={isActive}
                    onSelect={() => {
                      onSelectSeq(q);
                      setCenter('seq');
                    }}
                  />
                ))}
              </div>
            </div>
          ) : (
            <div
              role="button"
              tabIndex={0}
              onClick={() => setStripOpen(true)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setStripOpen(true)}
              onPointerDown={(e) => {
                const y0 = e.clientY;
                const up = (ev: PointerEvent) => {
                  window.removeEventListener('pointerup', up);
                  if (y0 - ev.clientY > 12) setStripOpen(true);
                };
                window.addEventListener('pointerup', up);
              }}
              title="Drag up or click to reopen"
              style={{ height: 44, flex: 'none', boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 12, padding: '0 20px', background: 'var(--c-0e1117)', borderTop: '1px solid rgba(var(--ov),.14)', cursor: 'pointer' }}
            >
              <span aria-label="Show image panel" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 10px', background: 'rgba(var(--acc),.15)', border: '1px solid rgba(var(--acc),.5)', borderRadius: 8, color: 'var(--c-fed7aa)', fontSize: 12, fontWeight: 700 }}>
                <ChevronUp style={{ width: 14, height: 14 }} />
                Images folder
              </span>
              <span style={{ fontSize: 12, color: 'var(--c-94a3b8)' }}>
                {counts.all} items · <span style={{ color: 'var(--c-fed7aa)' }}>{counts.seq} sequence</span> · {counts.single} singles
              </span>
              <span style={{ display: 'flex', gap: 6, marginLeft: 12 }}>
                {shown.slice(0, 8).map((q) => (
                  <MiniThumb key={q.id} seq={q} selected={activeSeq?.id === q.id} />
                ))}
              </span>
              <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--c-94a3b8)' }}>Drag up or click to reopen</span>
            </div>
          )}
        </div>

        {/* Edit panel */}
        <aside style={{ width: 400, flex: 'none', boxSizing: 'border-box', background: 'var(--c-11141b)', borderLeft: '1px solid rgba(var(--ov),.1)', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          {activeSeq ? (
            <SeqEditor
              key={activeSeq.id}
              variant="split"
              seq={activeSeq}
              root={root}
              isActive={isActive}
              existingNames={existingNames}
              onChanged={onChanged}
              onClose={onBack}
              stageHost={showSeq ? stageHost : null}
              playback={playback}
              onFrameInfo={onFrameInfo}
            />
          ) : (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 24, textAlign: 'center', color: 'var(--c-94a3b8)', fontSize: 12 }}>
              <span style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 600, fontSize: 15, color: 'var(--c-f1f5f9)' }}>Edit</span>
              Pick an image or a sequence in the Images folder to edit it (Color, Optimize, Size, Export).
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

/** 28px first-frame thumbnail used in the collapsed Images folder bar. */
function MiniThumb({ seq, selected }: { seq: VfxSequence; selected: boolean }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let u = '';
    let cancelled = false;
    const f = seq.frames[0];
    void (async () => {
      const file = f?.file ?? (await f?.fileHandle?.getFile());
      if (!file || cancelled) return;
      u = URL.createObjectURL(file);
      setUrl(u);
    })();
    return () => {
      cancelled = true;
      if (u) URL.revokeObjectURL(u);
    };
  }, [seq]);
  return (
    <span style={{ width: 28, height: 28, boxSizing: 'border-box', borderRadius: 6, background: 'var(--c-0b0d11)', border: `1px solid ${selected ? 'var(--c-f97316)' : 'rgba(var(--ov),.08)'}`, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      {url && <img src={url} alt="" style={{ maxWidth: '80%', maxHeight: '80%', objectFit: 'contain' }} />}
    </span>
  );
}
