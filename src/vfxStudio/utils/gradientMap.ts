import {
  AlphaCleanupMode,
  CurvesSettings,
  GradientChannel,
  GradientMapSettings,
  GradientStop,
} from '../types/vfx';

export interface GradientPreset {
  id: string;
  label: string;
  stops: { position: number; color: string }[];
}

export const VFX_GRADIENT_PRESETS: GradientPreset[] = [
  {
    id: 'fire',
    label: 'Fire',
    stops: [
      { position: 0, color: '#140402' },
      { position: 32, color: '#B91C1C' },
      { position: 66, color: '#F97316' },
      { position: 92, color: '#FEF08A' },
      { position: 100, color: '#FFFFFF' },
    ],
  },
  {
    id: 'ice',
    label: 'Ice',
    stops: [
      { position: 0, color: '#040B1C' },
      { position: 34, color: '#1D4ED8' },
      { position: 68, color: '#38BDF8' },
      { position: 94, color: '#E0F2FE' },
      { position: 100, color: '#FFFFFF' },
    ],
  },
  {
    id: 'electric',
    label: 'Lightning',
    stops: [
      { position: 0, color: '#030A18' },
      { position: 36, color: '#0284C7' },
      { position: 72, color: '#22D3EE' },
      { position: 100, color: '#FFFFFF' },
    ],
  },
  {
    id: 'poison',
    label: 'Poison',
    stops: [
      { position: 0, color: '#051408' },
      { position: 36, color: '#15803D' },
      { position: 72, color: '#84CC16' },
      { position: 100, color: '#ECFCCB' },
    ],
  },
  {
    id: 'arcane',
    label: 'Arcane',
    stops: [
      { position: 0, color: '#120524' },
      { position: 36, color: '#7C3AED' },
      { position: 74, color: '#E879F9' },
      { position: 100, color: '#FFF1F2' },
    ],
  },
  {
    id: 'holy',
    label: 'Holy',
    stops: [
      { position: 0, color: '#211202' },
      { position: 38, color: '#D97706' },
      { position: 76, color: '#FDE047' },
      { position: 100, color: '#FFFFFF' },
    ],
  },
  {
    id: 'void',
    label: 'Void',
    stops: [
      { position: 0, color: '#05050A' },
      { position: 40, color: '#312E81' },
      { position: 78, color: '#818CF8' },
      { position: 100, color: '#E0E7FF' },
    ],
  },
  {
    id: 'crimson',
    label: 'Crimson',
    stops: [
      { position: 0, color: '#1A0208' },
      { position: 38, color: '#9F1239' },
      { position: 76, color: '#FB7185' },
      { position: 100, color: '#FFE4E6' },
    ],
  },
];

let stopSeqCounter = 1;

export function createGradientStops(raw: { position: number; color: string }[]): GradientStop[] {
  return raw.map((s) => ({
    id: `gs_${stopSeqCounter++}`,
    position: Math.max(0, Math.min(100, Math.round(s.position))),
    color: s.color.toUpperCase(),
  }));
}

export function createDefaultGradientMap(): GradientMapSettings {
  return {
    enabled: false,
    strength: 100,
    channel: 'luminance',
    stops: createGradientStops(VFX_GRADIENT_PRESETS[0].stops),
  };
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) || 0;
    const g = parseInt(clean[1] + clean[1], 16) || 0;
    const b = parseInt(clean[2] + clean[2], 16) || 0;
    return [r, g, b];
  }
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return [r, g, b];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

export function sortStops(stops: GradientStop[]): GradientStop[] {
  return [...stops].sort((a, b) => a.position - b.position);
}

export function sampleGradientHexAt(stops: GradientStop[], positionPct: number): string {
  const sorted = sortStops(stops);
  if (sorted.length === 0) return '#FFFFFF';
  if (sorted.length === 1 || positionPct <= sorted[0].position) return sorted[0].color;
  const last = sorted[sorted.length - 1];
  if (positionPct >= last.position) return last.color;

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (positionPct >= a.position && positionPct <= b.position) {
      const span = Math.max(0.0001, b.position - a.position);
      const t = (positionPct - a.position) / span;
      const [ar, ag, ab] = hexToRgb(a.color);
      const [br, bg, bb] = hexToRgb(b.color);
      return rgbToHex(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t);
    }
  }
  return last.color;
}

export function stopsToCssGradient(stops: { position: number; color: string }[]): string {
  const sorted = [...stops].sort((a, b) => a.position - b.position);
  if (sorted.length === 0) return 'linear-gradient(to right, #000000 0%, #FFFFFF 100%)';
  if (sorted.length === 1) return sorted[0].color;
  const parts = sorted.map((s) => `${s.color} ${s.position}%`);
  return `linear-gradient(to right, ${parts.join(', ')})`;
}

/**
 * Builds a 256-entry RGB Look-Up Table (768 bytes) mapping scalar 0..255 to gradient RGB.
 */
export function buildGradientLut(stops: GradientStop[]): Uint8Array {
  const lut = new Uint8Array(256 * 3);
  const sorted = sortStops(stops);
  if (sorted.length === 0) {
    for (let i = 0; i < 256; i++) {
      lut[i * 3] = i;
      lut[i * 3 + 1] = i;
      lut[i * 3 + 2] = i;
    }
    return lut;
  }

  const parsed = sorted.map((s) => {
    const [r, g, b] = hexToRgb(s.color);
    return { t: s.position / 100, r, g, b };
  });

  let segIdx = 0;
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    while (segIdx < parsed.length - 2 && t > parsed[segIdx + 1].t) {
      segIdx++;
    }
    const left = parsed[segIdx];
    const right = parsed[Math.min(segIdx + 1, parsed.length - 1)];

    let r: number;
    let g: number;
    let b: number;
    if (t <= left.t || right.t <= left.t) {
      r = left.r;
      g = left.g;
      b = left.b;
    } else if (t >= right.t) {
      r = right.r;
      g = right.g;
      b = right.b;
    } else {
      const k = (t - left.t) / (right.t - left.t);
      r = left.r + (right.r - left.r) * k;
      g = left.g + (right.g - left.g) * k;
      b = left.b + (right.b - left.b) * k;
    }

    lut[i * 3] = Math.round(r);
    lut[i * 3 + 1] = Math.round(g);
    lut[i * 3 + 2] = Math.round(b);
  }

  return lut;
}

/**
 * Builds a 256-entry Tone Curve LUT from 3-band Shadows / Midtones / Highlights adjustments (-50..50).
 */
export function buildCurvesLut(curves: CurvesSettings): Uint8Array {
  const lut = new Uint8Array(256);
  const sh = curves.shadows / 100;
  const md = curves.midtones / 100;
  const hi = curves.highlights / 100;

  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    const wShadow = Math.pow(1 - x, 2) * (1 - x * 0.5);
    const wMid = 4 * x * (1 - x);
    const wHigh = Math.pow(x, 2) * (0.5 + x * 0.5);
    const delta = sh * wShadow * 0.85 + md * wMid * 0.55 + hi * wHigh * 0.85;
    const y = Math.max(0, Math.min(1, x + delta));
    lut[i] = Math.round(y * 255);
  }
  return lut;
}

/**
 * Single-pass pixel post-processor:
 * 1) 3-band Tone Curves
 * 2) Channel-aware Gradient Remap (Luminance / Alpha / R / G / B)
 * 3) Alpha fringe cleanup (De-fringe White / De-fringe Black / Premultiply Alpha)
 */
export function applyPixelPostProcessing(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: {
    curves: CurvesSettings;
    gradientMap: GradientMapSettings;
    alphaCleanup: AlphaCleanupMode;
  }
): { overbrightRatio: number } {
  const hasCurves =
    options.curves.shadows !== 0 ||
    options.curves.midtones !== 0 ||
    options.curves.highlights !== 0;
  const hasGrad =
    options.gradientMap.enabled &&
    options.gradientMap.strength > 0 &&
    options.gradientMap.stops.length >= 2;
  const hasAlphaClean = options.alphaCleanup !== 'none';

  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  const curveLut = hasCurves ? buildCurvesLut(options.curves) : null;
  const gradLut = hasGrad ? buildGradientLut(options.gradientMap.stops) : null;
  const mix = hasGrad ? Math.max(0, Math.min(1, options.gradientMap.strength / 100)) : 0;
  const invMix = 1 - mix;
  const channel: GradientChannel = options.gradientMap.channel || 'luminance';

  let visiblePixels = 0;
  let hotPixels = 0;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0) continue;

    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    if (curveLut) {
      r = curveLut[r];
      g = curveLut[g];
      b = curveLut[b];
    }

    if (gradLut) {
      let idx = 0;
      if (channel === 'alpha') idx = a;
      else if (channel === 'r') idx = r;
      else if (channel === 'g') idx = g;
      else if (channel === 'b') idx = b;
      else idx = Math.min(255, Math.max(0, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)));

      const lutOffset = idx * 3;
      if (mix >= 0.999) {
        r = gradLut[lutOffset];
        g = gradLut[lutOffset + 1];
        b = gradLut[lutOffset + 2];
      } else {
        r = Math.round(r * invMix + gradLut[lutOffset] * mix);
        g = Math.round(g * invMix + gradLut[lutOffset + 1] * mix);
        b = Math.round(b * invMix + gradLut[lutOffset + 2] * mix);
      }
    }

    if (hasAlphaClean) {
      const af = a / 255;
      if (options.alphaCleanup === 'defringe-white' && af > 0.02 && af < 0.98) {
        r = Math.max(0, Math.min(255, Math.round((r - (1 - af) * 255) / af)));
        g = Math.max(0, Math.min(255, Math.round((g - (1 - af) * 255) / af)));
        b = Math.max(0, Math.min(255, Math.round((b - (1 - af) * 255) / af)));
      } else if (options.alphaCleanup === 'defringe-black' && af > 0.02 && af < 0.98) {
        r = Math.max(0, Math.min(255, Math.round(r / af)));
        g = Math.max(0, Math.min(255, Math.round(g / af)));
        b = Math.max(0, Math.min(255, Math.round(b / af)));
      } else if (options.alphaCleanup === 'premultiply') {
        r = Math.round(r * af);
        g = Math.round(g * af);
        b = Math.round(b * af);
      }
    }

    if (hasCurves || hasGrad || hasAlphaClean) {
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
    }

    visiblePixels++;
    if (r >= 238 && g >= 238 && b >= 238 && a >= 180) {
      hotPixels++;
    }
  }

  if (hasCurves || hasGrad || hasAlphaClean) {
    ctx.putImageData(imgData, 0, 0);
  }

  return {
    overbrightRatio: visiblePixels > 0 ? hotPixels / visiblePixels : 0,
  };
}

export function applyGradientMapToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  settings: GradientMapSettings
): void {
  applyPixelPostProcessing(ctx, width, height, {
    curves: { shadows: 0, midtones: 0, highlights: 0 },
    gradientMap: settings,
    alphaCleanup: 'none',
  });
}
