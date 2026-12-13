import { useEffect, useRef } from 'react';
import { ImagePlus } from 'lucide-react';

/** Preview background: a colour, transparent (checker), or an uploaded image (cover, centred). */
export type BgValue = { kind: 'color'; color: string } | { kind: 'transparent' } | { kind: 'image'; url: string; name: string };

export const BG_PRESETS = ['#0B0F17', '#334155', '#E2E8F0', '#16A34A'];
export const BG_DEFAULT: BgValue = { kind: 'color', color: BG_PRESETS[0] };

/** CSS for the stage element behind the canvas / frames. */
export function bgStyle(bg: BgValue): React.CSSProperties {
  if (bg.kind === 'color') return { backgroundColor: bg.color, backgroundImage: 'none' };
  if (bg.kind === 'image') return { backgroundColor: '#0B0F17', backgroundImage: `url("${bg.url}")`, backgroundSize: 'cover', backgroundPosition: 'center', backgroundRepeat: 'no-repeat' };
  return { backgroundColor: 'var(--d-checkB)', backgroundImage: 'repeating-conic-gradient(var(--d-checkA) 0 25%, var(--d-checkB) 0 50%)', backgroundSize: '16px 16px' };
}

/** Clear colour for a WebGL canvas drawn over bgStyle: the colour itself, else fully transparent. */
export function bgClearHex(bg: BgValue): string | null {
  return bg.kind === 'color' ? bg.color : null;
}

/**
 * "BG" bar of the preview panes: 4 preset colours, transparent, any colour, and an image upload.
 * iconOnly: the Image button shows only its icon (narrow panes).
 */
export function BgBar({ value, onChange, iconOnly = false, onImageSet }: { value: BgValue; onChange: (v: BgValue) => void; iconOnly?: boolean; onImageSet?: (name: string) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  // free the object URL of an image background when it is replaced
  const urlRef = useRef<string | null>(null);
  useEffect(() => {
    const cur = value.kind === 'image' ? value.url : null;
    if (urlRef.current && urlRef.current !== cur) URL.revokeObjectURL(urlRef.current);
    urlRef.current = cur;
  }, [value]);
  const isPreset = value.kind === 'color' && BG_PRESETS.includes(value.color.toUpperCase());
  const label = value.kind === 'color' ? value.color.toUpperCase() : value.kind === 'transparent' ? 'Transparent' : value.name;
  return (
    <div className="fx2-bgbar fx2">
      <span className="lbl">BG</span>
      {BG_PRESETS.map((c) => (
        <button
          key={c}
          type="button"
          className={`fx2-swc${value.kind === 'color' && value.color.toUpperCase() === c ? ' on' : ''}`}
          style={{ background: c }}
          title={c}
          aria-label={`Background ${c}`}
          onClick={() => onChange({ kind: 'color', color: c })}
        />
      ))}
      <span className="vsep" />
      <button type="button" className={`fx2-swc checker${value.kind === 'transparent' ? ' on' : ''}`} title="Transparent" aria-label="Transparent background" onClick={() => onChange({ kind: 'transparent' })} />
      <label className={`fx2-swc rainbow${value.kind === 'color' && !isPreset ? ' on' : ''}`} title="Pick any colour">
        <input type="color" value={value.kind === 'color' ? value.color : '#3B82F6'} onChange={(e) => onChange({ kind: 'color', color: e.target.value.toUpperCase() })} aria-label="Custom background colour" />
      </label>
      <button type="button" className={`fx2-bgup${value.kind === 'image' ? ' on' : ''}`} title="Use an image as the background" aria-label="Background image" onClick={() => fileRef.current?.click()}>
        <ImagePlus />
        {!iconOnly && <span>Image</span>}
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          onChange({ kind: 'image', url: URL.createObjectURL(f), name: f.name });
          onImageSet?.(f.name);
        }}
      />
      <span className="fx2-hex" title={label}>{label}</span>
    </div>
  );
}
