import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AlphaCleanupMode, SavedToolPreset, TintBlendMode, VfxSequence } from '../vfxStudio/types/vfx';
import type { SpineAnimationInfo, SpineBundleFiles } from '../types/spine';
import { GradientRemapControl } from '../vfxStudio/components/GradientRemapControl';
import { loadSavedPresets, savePresetsList } from '../vfxStudio/utils/qaAnalyzer';
import { BgBar, bgStyle, type BgValue } from '../components/BgBar';
import { LibraryPreview } from './LibraryPreview';
import { SeqCard } from './SeqCard';
import { loadBundleForAsset } from './bundleLoader';
import type { LibraryAsset, LibraryItem } from './types';
import {
  ExportCancelled,
  bakeBundle,
  bundlePages,
  defaultColor,
  defaultFx,
  exportVfx,
  fxActive,
  fxKey,
  fxToPreset,
  presetToFx,
  type VfxFx,
} from './vfxEffects';

type EditTab = 'color' | 'optimize' | 'size' | 'export';
type Filter = 'all' | 'seq' | 'single';

interface Props {
  item: LibraryItem;
  /** Every VFX in the folder that holds this VFX's folder ("Apply to all items in this folder"). */
  folderAssets: LibraryAsset[];
  kindLabel: string;
  isActive: boolean;
  images: VfxSequence[];
  onBack: () => void;
  /** Files changed on disk; `select` = skeleton file to select in the Library afterwards. */
  onChanged: (message: string, select?: { asset: LibraryAsset; skeletonFile: string; openLibrary: boolean }) => void;
  onReveal?: (rel: string[], file: string) => void;
  /** Click on an image of the Images folder strip: edit it with the PNG sequence tools. */
  onEditImage?: (seq: VfxSequence) => void;
}

const MONO = "'JetBrains Mono', monospace";

function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`fx2-switch${on ? ' on' : ''}`} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}

function Section({ title, on, onToggle, children, note, disabled, extra }: { title: string; on: boolean; onToggle?: (v: boolean) => void; children?: React.ReactNode; note?: string; disabled?: boolean; extra?: React.ReactNode }) {
  return (
    <section className="fx2-fxsec">
      <header>
        {onToggle && <Switch on={on} onChange={onToggle} label={`${title} on or off`} disabled={disabled} />}
        <b>{title}</b>
        {extra && <span style={{ marginLeft: 'auto' }} className={on && !disabled ? '' : 'fx2-fxoff'}>{extra}</span>}
      </header>
      {note && <p className="fx2-fxnote">{note}</p>}
      {children && <div className={on && !disabled ? '' : 'fx2-fxoff'} aria-disabled={!on || disabled}>{children}</div>}
    </section>
  );
}

const TINT_SWATCHES = ['#FFFFFF', '#EF4444', '#F97316', '#EAB308', '#4ADE80', '#38BDF8', '#8B5CF6', '#EC4899'];

/** Label and value on one line, the range under it (prototype layout). */
function SliderV({ label, value, min, max, unit = '', onChange, neutral }: { label: string; value: number; min: number; max: number; unit?: string; onChange: (v: number) => void; neutral: number }) {
  return (
    <label className="fx2-sliderv" onDoubleClick={() => onChange(neutral)} title="Double-click to reset">
      <span>
        {label}
        <i className="mono">{value}{unit}</i>
      </span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function Slider({ label, value, min, max, unit = '', onChange, neutral }: { label: string; value: number; min: number; max: number; unit?: string; onChange: (v: number) => void; neutral: number }) {
  return (
    <label className="fx2-slider" onDoubleClick={() => onChange(neutral)} title="Double-click to reset">
      <span>{label}</span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="mono">{value}{unit}</span>
    </label>
  );
}

export function VfxEditScreen({ item, folderAssets, kindLabel, isActive, images, onBack, onChanged, onReveal, onEditImage }: Props) {
  const asset = item.asset;
  const [fx, setFx] = useState<VfxFx>(defaultFx);
  const [tab, setTab] = useState<EditTab>('color');
  const [anims, setAnims] = useState<SpineAnimationInfo[]>([]);
  const [skins, setSkins] = useState<string[]>([]);
  const [animName, setAnimName] = useState(item.entry.animation);
  const [skinName, setSkinName] = useState(item.entry.skin);
  const [playing, setPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [bg, setBg] = useState<BgValue>({ kind: 'transparent' });
  const [compare, setCompare] = useState(false);
  const [split, setSplit] = useState(50);
  const [restart, setRestart] = useState(0);
  const [stripOpen, setStripOpen] = useState(true);
  const [filter, setFilter] = useState<Filter>('all');
  const [presets, setPresets] = useState<SavedToolPreset[]>(() => loadSavedPresets());
  const [presetOpen, setPresetOpen] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [applyOpen, setApplyOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [bundle, setBundle] = useState<SpineBundleFiles | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const progRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const stageRef = useRef<HTMLElement>(null);

  useEffect(() => {
    void loadBundleForAsset(asset).then(setBundle, () => setBundle(null));
  }, [asset]);

  const showToast = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast((t) => (t === m ? null : t)), 3000);
  }, []);

  // Rebake the textures shortly after the last change.
  const [bakedKey, setBakedKey] = useState(() => fxKey(fx));
  useEffect(() => {
    const t = window.setTimeout(() => setBakedKey(fxKey(fx)), 350);
    return () => window.clearTimeout(t);
  }, [fx]);
  const fxRef = useRef(fx);
  fxRef.current = fx;
  const bakedUrls = useRef<string[]>([]);
  const transformBundle = useCallback(async (b: SpineBundleFiles) => {
    bakedUrls.current.forEach((u) => URL.revokeObjectURL(u));
    const { bundle: out, urls } = await bakeBundle(b, JSON.parse(bakedKey) as VfxFx);
    bakedUrls.current = urls;
    return out;
  }, [bakedKey]);
  useEffect(() => () => bakedUrls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const animDur = anims.find((a) => a.name === animName)?.duration ?? 0;
  const onMeta = useCallback((a: SpineAnimationInfo[], s: string[]) => {
    setAnims(a);
    setSkins(s);
    setRestart((n) => n + 1);
  }, []);
  const onMetaOrig = useCallback(() => setRestart((n) => n + 1), []);
  const noop = useCallback(() => {}, []);
  const onProgress = useCallback(
    (p: number) => {
      if (progRef.current) progRef.current.style.width = `${p * 100}%`;
      if (timeRef.current) timeRef.current.textContent = `${(p * animDur).toFixed(2)} / ${animDur.toFixed(2)} s`;
    },
    [animDur]
  );

  const edited = fxActive(fx);
  const fileName = asset.skeletonFile;
  const baseName = fileName.replace(/\.(json|skel|skel\.bytes|bytes)$/i, '');
  const parentRel = asset.relPath.slice(0, -1);
  const folderName = parentRel[parentRel.length - 1] || kindLabel;

  const counts = useMemo(() => {
    const s = images.filter((q) => q.frames.length > 1).length;
    return { all: images.length, seq: s, single: images.length - s };
  }, [images]);
  const shown = images.filter((q) => filter === 'all' || (filter === 'seq') === q.frames.length > 1);

  const setColor = (patch: Partial<VfxFx['color']>) => setFx((f) => ({ ...f, color: { ...f.color, ...patch } }));
  const c = fx.color;

  const dragSplit = (e: React.PointerEvent) => {
    const el = stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setSplit(Math.max(2, Math.min(98, ((e.clientX - r.left) / r.width) * 100)));
  };

  const stageCommon = { animName, skinName, playing, loop, speed: 1, bg: 'transparent', restartKey: restart };
  const pageUrl = bundle ? bundlePages(bundle)[0]?.url : undefined;

  return (
    <div className="fx2" style={{ position: 'fixed', left: 0, right: 0, top: 56, bottom: 0, zIndex: 30, display: isActive ? 'flex' : 'none', flexDirection: 'column', background: 'var(--d-bg)', color: 'var(--d-ink)', fontSize: 13 }}>
      {/* Path bar */}
      <div style={{ height: 50, flex: 'none', display: 'flex', alignItems: 'center', gap: 10, padding: '0 18px', background: 'var(--d-surface)', borderBottom: '1px solid var(--d-line)' }}>
        <button type="button" className="fx2-btn" onClick={onBack}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg>
          Back to library
        </button>
        <span style={{ color: 'var(--d-ink2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
          {[kindLabel, ...asset.relPath].join(' / ')} /
        </span>
        <b style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{fileName}</b>
        <span style={{ padding: '3px 9px', borderRadius: 999, background: 'var(--d-blue50)', color: 'var(--d-blue)', fontSize: 12, fontWeight: 500, whiteSpace: 'nowrap' }}>VFX edit</span>
        <span style={{ flex: 1 }} />
        {skins.length > 1 && (
          <>
            <span style={{ color: 'var(--d-ink2)' }}>Skin</span>
            <select className="fx2-select" value={skinName} onChange={(e) => setSkinName(e.target.value)} aria-label="Skin">
              {skins.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </>
        )}
        <span style={{ color: 'var(--d-ink2)' }}>Animation</span>
        <select
          className="fx2-select"
          value={animName}
          aria-label="Animation"
          onChange={(e) => {
            setAnimName(e.target.value);
            setRestart((n) => n + 1);
          }}
        >
          {(anims.length ? anims : [{ name: animName, duration: 0 }]).map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}
        </select>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          {/* Stage */}
          <section ref={stageRef} style={{ flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden', ...bgStyle(bg) }}>
            <div style={{ position: 'absolute', inset: 0, clipPath: compare ? `inset(0 0 0 ${split}%)` : undefined }}>
              <LibraryPreview item={item} isActive={isActive} stage={{ ...stageCommon, onMeta, onProgress, transformBundle, reloadKey: bakedKey }} />
            </div>
            {compare && (
              <>
                <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 ${100 - split}% 0 0)` }}>
                  <LibraryPreview item={item} isActive={isActive} stage={{ ...stageCommon, onMeta: onMetaOrig, onProgress: noop }} />
                </div>
                <div
                  className="fx2-cmp"
                  style={{ left: `${split}%` }}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    dragSplit(e);
                  }}
                  onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && dragSplit(e)}
                >
                  <span className="fx2-cmp-h">‹›</span>
                </div>
                <span className="fx2-cmp-l" style={{ left: 14 }}>BEFORE</span>
                <span className="fx2-cmp-l" style={{ right: 14 }}>AFTER</span>
              </>
            )}
            <span style={{ position: 'absolute', left: 14, top: 14, padding: '3px 8px', borderRadius: 5, background: 'rgba(10,14,21,.72)', color: '#fff', fontSize: 11, fontWeight: 500, pointerEvents: 'none', display: compare ? 'none' : undefined }}>
              VFX edit · preview autoplays
            </span>
            <div style={{ position: 'absolute', right: 14, top: 14 }}>
              <BgBar value={bg} onChange={setBg} onImageSet={() => showToast('Background image set')} />
            </div>
            <div className="fx2-playbar">
              <button type="button" className="fx2-btn icon" aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying((p) => !p)}>
                {playing ? (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M8 5v14M16 5v14" /></svg>
                ) : (
                  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l13-8z" /></svg>
                )}
              </button>
              <button type="button" className="fx2-btn" aria-pressed={loop} onClick={() => setLoop((l) => !l)}>Loop</button>
              <button type="button" className="fx2-btn" aria-pressed={compare} onClick={() => setCompare((v) => !v)} title="Before / after">Compare</button>
              <div style={{ width: 220, height: 4, borderRadius: 2, background: 'var(--d-line)', position: 'relative', margin: '0 6px' }}>
                <div ref={progRef} style={{ position: 'absolute', left: 0, top: 0, height: 4, borderRadius: 2, background: 'var(--d-blue)', width: '0%' }} />
              </div>
              <span ref={timeRef} className="mono" style={{ fontSize: 11.5, color: 'var(--d-ink2)', minWidth: 96 }} />
            </div>
            {toast && <div className="fx2-toast">{toast}</div>}
          </section>

          {/* Images folder strip */}
          {stripOpen ? (
            <div style={{ height: 196, flex: 'none', display: 'flex', flexDirection: 'column', background: 'var(--d-surface)', borderTop: '1px solid var(--d-line)' }}>
              <div style={{ height: 46, flex: 'none', display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px', borderBottom: '1px solid var(--d-line)' }}>
                <button type="button" className="fx2-btn" onClick={() => setStripOpen(false)}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                  Hide
                </button>
                <b style={{ fontWeight: 600, fontSize: 15 }}>Images folder</b>
                <div className="fx2-seg sm">
                  {(['all', 'seq', 'single'] as const).map((v) => (
                    <button key={v} type="button" aria-pressed={filter === v} onClick={() => setFilter(v)}>
                      {v === 'all' ? 'All' : v === 'seq' ? 'Sequence' : 'Singles'} <span className="fx2-cnt" style={{ marginLeft: 4 }}>{counts[v]}</span>
                    </button>
                  ))}
                </div>
                <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--d-ink2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  Click an image to edit it with the PNG sequence tools
                </span>
              </div>
              <div style={{ flex: 1, minHeight: 0, overflowX: 'auto', overflowY: 'hidden', padding: '12px 16px', display: 'flex', gap: 10 }}>
                {shown.length === 0 && <p style={{ fontSize: 12, color: 'var(--d-ink3)', padding: '16px 0' }}>No images found.</p>}
                {shown.map((q) => (
                  <SeqCard key={q.id} id={q.id} seq={q} compact selected={false} tabActive={isActive} onSelect={() => onEditImage?.(q)} />
                ))}
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setStripOpen(true)} style={{ height: 46, flex: 'none', display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px', background: 'var(--d-surface)', border: 0, borderTop: '1px solid var(--d-line)', color: 'var(--d-ink)', cursor: 'pointer', font: 'inherit' }}>
              <span className="fx2-btn" style={{ pointerEvents: 'none' }}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg>
                Images folder
              </span>
              <span style={{ fontSize: 12, color: 'var(--d-ink2)' }}>{counts.all} items · {counts.seq} sequence · {counts.single} singles</span>
            </button>
          )}
        </div>

        {/* Edit panel */}
        <aside style={{ width: 400, flex: 'none', boxSizing: 'border-box', background: 'var(--d-surface)', borderLeft: '1px solid var(--d-line)', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 16px 10px' }}>
            <b style={{ fontWeight: 600, fontSize: 16 }}>VFX edit</b>
            <span style={{ color: 'var(--d-ink2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{fileName}</span>
            {edited && <span style={{ padding: '2px 8px', borderRadius: 999, background: 'color-mix(in srgb, var(--d-orange) 16%, transparent)', color: 'var(--d-orange)', fontSize: 11.5, fontWeight: 500 }}>Edited</span>}
            <span style={{ flex: 1 }} />
            <button type="button" className="fx2-btn icon" aria-label="Close" onClick={onBack}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </div>
          <div style={{ margin: '0 16px', display: 'flex', gap: 10, alignItems: 'center', padding: 10, border: '1px solid var(--d-line)', borderRadius: 8 }}>
            <span style={{ width: 44, height: 44, flex: 'none', borderRadius: 6, background: 'var(--d-stage)', display: 'grid', placeItems: 'center', overflow: 'hidden' }}>
              {pageUrl && <img src={pageUrl} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />}
            </span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{baseName}</div>
              <div className="mono" style={{ fontSize: 11.5, color: 'var(--d-ink2)' }}>
                Spine {bundle?.detectedVersion || '?'} · {anims.length} animation{anims.length === 1 ? '' : 's'}
              </div>
            </div>
          </div>

          {/* Presets */}
          <div style={{ display: 'flex', gap: 8, padding: '12px 16px 0', position: 'relative' }}>
            <button type="button" className="fx2-btn" style={{ flex: 1, justifyContent: 'space-between' }} aria-expanded={presetOpen} onClick={() => setPresetOpen((o) => !o)}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>Saved presets <span className="fx2-cnt">{presets.length}</span></span>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
            </button>
            <button type="button" className="fx2-btn" onClick={() => setSaving(`My preset ${presets.length + 1}`)}>Save preset</button>
            {presetOpen && (
              <div className="fx2-pop" style={{ left: 16, right: 16, top: 'calc(100% + 4px)', maxHeight: 300, overflowY: 'auto', padding: 6 }}>
                {presets.length === 0 && <p style={{ margin: 8, color: 'var(--d-ink2)' }}>No presets yet. Save one with "Save preset".</p>}
                {presets.map((p) => (
                  <div key={p.id} style={{ display: 'flex', alignItems: 'center' }}>
                    <button
                      type="button"
                      className="fx2-menuitem"
                      onClick={() => {
                        setFx(presetToFx(p));
                        setTab('color');
                        setPresetOpen(false);
                        showToast(`Preset "${p.name}" applied`);
                      }}
                    >
                      {p.name}
                    </button>
                    <button
                      type="button"
                      className="fx2-btn icon"
                      aria-label={`Delete preset ${p.name}`}
                      onClick={() =>
                        setPresets((list) => {
                          const next = list.filter((x) => x.id !== p.id);
                          savePresetsList(next);
                          return next;
                        })
                      }
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          {saving !== null && (
            <form
              style={{ display: 'flex', gap: 6, padding: '8px 16px 0' }}
              onSubmit={(e) => {
                e.preventDefault();
                const name = saving.trim() || `My preset ${presets.length + 1}`;
                const p = fxToPreset(fx, name);
                setPresets((list) => {
                  const next = [p, ...list.filter((x) => x.name !== name)];
                  savePresetsList(next);
                  return next;
                });
                setSaving(null);
                showToast(`Preset "${name}" saved`);
              }}
            >
              <input className="fx2-input" style={{ flex: 1 }} autoFocus value={saving} onChange={(e) => setSaving(e.target.value)} aria-label="Preset name" />
              <button type="button" className="fx2-btn" onClick={() => setSaving(null)}>Cancel</button>
              <button type="submit" className="fx2-btn primary">Save preset</button>
            </form>
          )}
          <button type="button" className="fx2-applyrow" onClick={() => setApplyOpen(true)} disabled={folderAssets.length === 0}>
            <b>Apply to all items in this folder</b>
            <span className="mono">{folderName} · {folderAssets.length}</span>
          </button>

          <div style={{ padding: '0 16px' }}>
            <div className="fx2-seg" style={{ display: 'flex' }}>
              {(['color', 'optimize', 'size', 'export'] as const).map((t) => (
                <button key={t} type="button" style={{ flex: 1 }} aria-pressed={tab === t} onClick={() => setTab(t)}>
                  {t[0].toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>
          </div>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '6px 16px 16px' }}>
            {tab === 'color' && (
              <>
                <Section
                  title="Change Color"
                  on={fx.colorOn}
                  onToggle={(v) => setFx((f) => ({ ...f, colorOn: v }))}
                  extra={
                    <div className="fx2-seg sm">
                      {(['tint', 'multiply', 'screen'] as TintBlendMode[]).map((m) => (
                        <button key={m} type="button" aria-pressed={c.tintBlendMode === m} onClick={() => setColor({ tintBlendMode: m })}>{m[0].toUpperCase() + m.slice(1)}</button>
                      ))}
                    </div>
                  }
                >
                  <div className="fx2-swatches">
                    {TINT_SWATCHES.map((hex) => (
                      <button key={hex} type="button" aria-label={`Tint ${hex}`} aria-pressed={c.tintColor.toUpperCase() === hex} style={{ background: hex }} onClick={() => setColor({ tintColor: hex, tintOpacity: c.tintOpacity || 60 })} />
                    ))}
                    <label className="fx2-hex mono" title="Pick any colour">
                      <input type="color" value={c.tintColor} onChange={(e) => setColor({ tintColor: e.target.value.toUpperCase() })} aria-label="Tint colour" />
                      {c.tintColor.toUpperCase()}
                    </label>
                  </div>
                  <SliderV label="Tint Intensity" value={c.tintOpacity} min={0} max={100} unit="%" neutral={0} onChange={(v) => setColor({ tintOpacity: v })} />
                  <SliderV label="Hue Shift" value={c.hue} min={-180} max={180} unit="°" neutral={0} onChange={(v) => setColor({ hue: v })} />
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
                    <SliderV label="Sat" value={c.saturation} min={0} max={200} unit="%" neutral={100} onChange={(v) => setColor({ saturation: v })} />
                    <SliderV label="Bright" value={c.brightness} min={0} max={200} unit="%" neutral={100} onChange={(v) => setColor({ brightness: v })} />
                    <SliderV label="Contrast" value={c.contrast} min={0} max={200} unit="%" neutral={100} onChange={(v) => setColor({ contrast: v })} />
                  </div>
                  <details className="fx2-details">
                    <summary>Tone curves · Shadows, Midtones, Highlights</summary>
                    <Slider label="Shadows" value={c.curves.shadows} min={-50} max={50} neutral={0} onChange={(v) => setColor({ curves: { ...c.curves, shadows: v } })} />
                    <Slider label="Midtones" value={c.curves.midtones} min={-50} max={50} neutral={0} onChange={(v) => setColor({ curves: { ...c.curves, midtones: v } })} />
                    <Slider label="Highlights" value={c.curves.highlights} min={-50} max={50} neutral={0} onChange={(v) => setColor({ curves: { ...c.curves, highlights: v } })} />
                  </details>
                  <button type="button" className="fx2-link" style={{ marginTop: 6 }} onClick={() => setFx((f) => ({ ...f, color: { ...defaultColor(), gradientMap: f.color.gradientMap } }))}>Reset colour</button>
                </Section>
                <Section title="Gradient Remap" on={fx.gradientOn} onToggle={(v) => setFx((f) => ({ ...f, gradientOn: v }))}>
                  <GradientRemapControl embedded value={c.gradientMap} onChange={(gm) => setColor({ gradientMap: gm })} />
                </Section>
              </>
            )}
            {tab === 'optimize' && (
              <>
                <Section title="Alpha Edge" on={fx.alphaOn} onToggle={(v) => setFx((f) => ({ ...f, alphaOn: v }))}>
                  <div className="fx2-seg sm" style={{ flexWrap: 'wrap' }}>
                    {([
                      ['none', 'None'],
                      ['defringe-black', 'Defringe black'],
                      ['defringe-white', 'Defringe white'],
                      ['premultiply', 'Premultiply'],
                    ] as Array<[AlphaCleanupMode, string]>).map(([m, l]) => (
                      <button key={m} type="button" aria-pressed={fx.alphaCleanup === m} onClick={() => setFx((f) => ({ ...f, alphaCleanup: m }))}>{l}</button>
                    ))}
                  </div>
                  <p className="fx2-fxnote">Removes dark or light halos at soft edges of the atlas images.</p>
                </Section>
                <Section title="Clean frames" on={false} disabled note="For PNG sequences only: a Spine VFX has no frames to clean." />
              </>
            )}
            {tab === 'size' && (
              <>
                <Section title="Change Size" on={false} disabled note="Not available for Spine VFX yet: resizing the atlas images also needs the atlas and skeleton to be rescaled." />
                <Section title="Resample" on={false} disabled note="Not available for Spine VFX yet." />
              </>
            )}
            {tab === 'export' && (
              <div style={{ paddingTop: 10, color: 'var(--d-ink2)', lineHeight: 1.5 }}>
                <p style={{ marginTop: 0 }}>Bakes the effects that are on into the atlas images of this VFX. Overwrite it (originals backed up to .vfx_backup/) or save a copy under a new name.</p>
                <button type="button" className="fx2-btn primary" onClick={() => setExportOpen(true)}>Export VFX…</button>
              </div>
            )}
          </div>
          <div style={{ padding: '12px 16px', borderTop: '1px solid var(--d-line)' }}>
            <button type="button" className="fx2-btn primary" style={{ width: '100%', justifyContent: 'center', height: 38 }} onClick={() => setExportOpen(true)}>Export VFX…</button>
            <div className="mono" style={{ fontSize: 11, color: 'var(--d-ink3)', marginTop: 6, textAlign: 'center' }}>Backup: .vfx_backup/ · Auto ON</div>
          </div>
        </aside>
      </div>

      {exportOpen && bundle && (
        <ExportDialog
          asset={asset}
          bundle={bundle}
          fx={fx}
          kindLabel={kindLabel}
          onClose={() => setExportOpen(false)}
          onReveal={onReveal}
          onDone={(file, openLibrary) => {
            setExportOpen(false);
            onChanged(`Exported ${file}`, { asset, skeletonFile: file, openLibrary });
          }}
        />
      )}
      {applyOpen && (
        <ApplyDialog
          assets={folderAssets}
          folderName={folderName}
          fx={fx}
          onClose={() => setApplyOpen(false)}
          onDone={(msg) => {
            setApplyOpen(false);
            onChanged(msg);
          }}
        />
      )}
    </div>
  );
}

function ExportDialog({ asset, bundle, fx, kindLabel, onClose, onDone, onReveal }: {
  asset: LibraryAsset;
  bundle: SpineBundleFiles;
  fx: VfxFx;
  kindLabel: string;
  onClose: () => void;
  onDone: (file: string, openLibrary: boolean) => void;
  onReveal?: (rel: string[], file: string) => void;
}) {
  const ext = asset.skeletonFile.match(/\.(json|skel|skel\.bytes|bytes)$/i)?.[0] ?? '.json';
  const base = asset.skeletonFile.slice(0, asset.skeletonFile.length - ext.length);
  const [mode, setMode] = useState<'overwrite' | 'new'>('new');
  const [name, setName] = useState(`${base}_edit`);
  const [run, setRun] = useState<{ step: string; pct: number } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef({ cancelled: false });
  const clean = name.trim().replace(/[\\/:*?"<>|]/g, '_');
  const target = mode === 'overwrite' ? asset.skeletonFile : `${clean}${ext}`;
  const nameTaken = mode === 'new' && (clean === base || !clean);

  const start = async () => {
    if (run || nameTaken) return;
    setError(null);
    cancelRef.current = { cancelled: false };
    setRun({ step: 'Reading skeleton', pct: 0 });
    try {
      const file = await exportVfx({ asset, bundle, fx, newName: mode === 'new' ? clean : undefined, onProgress: setRun, signal: cancelRef.current });
      setDone(file);
    } catch (err) {
      if (err instanceof ExportCancelled) setRun(null);
      else setError(err instanceof Error ? err.message : String(err));
      setRun(null);
    }
  };

  return (
    <div className="fx2-modal-back" onMouseDown={(e) => e.target === e.currentTarget && !run && onClose()}>
      <div className="fx2-modal" role="dialog" aria-label="VFX export settings" style={{ width: 560 }}>
        <div className="fx2-modal-hd">
          <div>
            <h2>VFX export settings</h2>
            <p>{fxActive(fx) ? 'Bakes the effects that are on into the atlas images.' : 'No effect is on: the images are copied unchanged.'}</p>
          </div>
        </div>
        <div style={{ padding: '4px 22px 16px', borderTop: '1px solid var(--d-line)' }}>
          {done ? (
            <div style={{ padding: '18px 0 6px', textAlign: 'center' }}>
              <div style={{ width: 44, height: 44, borderRadius: '50%', background: 'color-mix(in srgb, var(--d-green) 16%, transparent)', color: 'var(--d-green)', display: 'grid', placeItems: 'center', margin: '0 auto 10px' }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>
              </div>
              <b style={{ fontSize: 15 }}>Exported {done}</b>
              <div style={{ height: 6, borderRadius: 3, background: 'var(--d-green)', margin: '14px 0 4px' }} />
            </div>
          ) : (
            <fieldset disabled={!!run} style={{ border: 0, padding: 0, margin: '12px 0 0' }}>
              <label className={`fx2-radio${mode === 'overwrite' ? ' on' : ''}`}>
                <input type="radio" checked={mode === 'overwrite'} onChange={() => setMode('overwrite')} />
                <div>
                  <b>Overwrite this VFX</b>
                  <span>{asset.skeletonFile} is replaced. The old file goes to .vfx_backup/</span>
                </div>
              </label>
              <label className={`fx2-radio${mode === 'new' ? ' on' : ''}`}>
                <input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} />
                <div style={{ flex: 1 }}>
                  <b>Save as a new VFX</b>
                  <span>Copies skeleton, atlas and images under a new name</span>
                  {mode === 'new' && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
                      <input className="fx2-input" style={{ flex: 1 }} value={name} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void start()} aria-label="New VFX name" />
                      <span className="mono" style={{ color: 'var(--d-ink2)' }}>{ext}</span>
                    </div>
                  )}
                </div>
              </label>
              <p style={{ fontSize: 12.5, color: 'var(--d-ink2)', margin: '10px 0 2px' }}>The exported VFX is saved automatically in the same folder as the original VFX.</p>
              <div className="mono" style={{ fontSize: 11.5, color: nameTaken ? 'var(--d-red)' : 'var(--d-ink)', wordBreak: 'break-all' }}>
                {nameTaken ? 'Pick a name different from the original.' : [kindLabel, ...asset.relPath, target].join(' / ')}
              </div>
            </fieldset>
          )}
          {run && !done && (
            <div style={{ marginTop: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: 'var(--d-ink2)', marginBottom: 6 }}>
                <span>{run.step}…</span>
                <span className="mono">{run.pct}%</span>
              </div>
              <div style={{ height: 6, borderRadius: 3, background: 'var(--d-line)', overflow: 'hidden' }}>
                <div style={{ width: `${run.pct}%`, height: 6, background: 'var(--d-blue)', transition: 'width .2s' }} />
              </div>
            </div>
          )}
          {error && <p style={{ color: 'var(--d-red)', fontSize: 12.5 }}>{error}</p>}
        </div>
        <div className="fx2-modal-ft">
          <span style={{ flex: 1 }} />
          {done ? (
            <>
              {onReveal && <button type="button" className="fx2-btn" onClick={() => onReveal(asset.relPath, done)}>Open in Explorer</button>}
              <button type="button" className="fx2-btn primary" onClick={() => onDone(done, true)}>Open in Library</button>
              <button type="button" className="fx2-btn" onClick={() => onDone(done, false)}>Close</button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="fx2-btn"
                onClick={() => {
                  if (run) cancelRef.current.cancelled = true;
                  else onClose();
                }}
              >
                Cancel
              </button>
              <button type="button" className="fx2-btn primary" disabled={!!run || nameTaken} onClick={() => void start()}>
                {run ? 'Exporting…' : 'Export'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function ApplyDialog({ assets, folderName, fx, onClose, onDone }: { assets: LibraryAsset[]; folderName: string; fx: VfxFx; onClose: () => void; onDone: (msg: string) => void }) {
  const [backup, setBackup] = useState(true);
  const [run, setRun] = useState<{ i: number; name: string } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const cancelRef = useRef({ cancelled: false });
  const start = async () => {
    cancelRef.current = { cancelled: false };
    const errs: string[] = [];
    let ok = 0;
    for (let i = 0; i < assets.length; i++) {
      if (cancelRef.current.cancelled) break;
      const a = assets[i];
      setRun({ i, name: a.skeletonFile });
      try {
        const b = await loadBundleForAsset(a);
        if (!b) throw new Error('not found');
        await exportVfx({ asset: a, bundle: b, fx, backup, signal: cancelRef.current });
        ok++;
      } catch (err) {
        if (err instanceof ExportCancelled) break;
        errs.push(`${a.skeletonFile}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setErrors(errs);
    setRun(null);
    if (errs.length === 0) onDone(`Applied to ${ok} item${ok === 1 ? '' : 's'} in ${folderName}`);
  };
  return (
    <div className="fx2-modal-back" onMouseDown={(e) => e.target === e.currentTarget && !run && onClose()}>
      <div className="fx2-modal" role="dialog" aria-label="Apply to all items in this folder" style={{ width: 520 }}>
        <div className="fx2-modal-hd">
          <div>
            <h2>Apply to all items in this folder</h2>
            <p>
              The current settings are applied to every VFX in <b>{folderName}</b> ({assets.length}). Effects that are off are skipped.
            </p>
          </div>
        </div>
        <div style={{ padding: '14px 22px', borderTop: '1px solid var(--d-line)' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input type="checkbox" checked={backup} disabled={!!run} onChange={(e) => setBackup(e.target.checked)} />
            Back up originals to .vfx_backup/
          </label>
          {!fxActive(fx) && <p style={{ color: 'var(--d-yellow)', fontSize: 12.5 }}>No effect is on: nothing would change.</p>}
          {run && (
            <div style={{ marginTop: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: 'var(--d-ink2)', marginBottom: 6 }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{run.name}</span>
                <span className="mono">{run.i + 1} / {assets.length}</span>
              </div>
              <div style={{ height: 6, borderRadius: 3, background: 'var(--d-line)', overflow: 'hidden' }}>
                <div style={{ width: `${((run.i + 1) / assets.length) * 100}%`, height: 6, background: 'var(--d-blue)' }} />
              </div>
            </div>
          )}
          {errors.length > 0 && (
            <div style={{ marginTop: 10, color: 'var(--d-red)', fontSize: 12, maxHeight: 120, overflowY: 'auto', fontFamily: MONO }}>
              {errors.map((e) => <div key={e}>{e}</div>)}
            </div>
          )}
        </div>
        <div className="fx2-modal-ft">
          <span style={{ flex: 1 }} />
          <button type="button" className="fx2-btn" onClick={() => (run ? (cancelRef.current.cancelled = true) : errors.length ? onDone('Applied with errors') : onClose())}>
            {run ? 'Stop' : errors.length ? 'Close' : 'Cancel'}
          </button>
          {!run && errors.length === 0 && (
            <button type="button" className="fx2-btn primary" disabled={!fxActive(fx)} onClick={() => void start()}>
              Apply to {assets.length} items
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

