import type { AlphaCleanupMode, ColorAdjustments, SavedToolPreset } from '../vfxStudio/types/vfx';
import { applyPixelPostProcessing, createDefaultGradientMap } from '../vfxStudio/utils/gradientMap';
import type { SpineBundleFiles } from '../types/spine';
import type { LibraryAsset } from './types';

/** Effects of the VFX edit screen. Each section has an on/off switch (spec 9): off = not applied, not saved. */
export interface VfxFx {
  colorOn: boolean;
  gradientOn: boolean;
  alphaOn: boolean;
  color: ColorAdjustments;
  alphaCleanup: AlphaCleanupMode;
}

export const defaultColor = (): ColorAdjustments => ({
  hue: 0,
  saturation: 100,
  brightness: 100,
  contrast: 100,
  tintColor: '#F97316',
  tintOpacity: 0,
  tintBlendMode: 'tint',
  curves: { shadows: 0, midtones: 0, highlights: 0 },
  gradientMap: { ...createDefaultGradientMap(), enabled: true, strength: 0 },
});

export const defaultFx = (): VfxFx => ({ colorOn: true, gradientOn: true, alphaOn: true, color: defaultColor(), alphaCleanup: 'none' });

export function colorChanged(c: ColorAdjustments): boolean {
  return (
    c.hue !== 0 ||
    c.saturation !== 100 ||
    c.brightness !== 100 ||
    c.contrast !== 100 ||
    c.tintOpacity > 0 ||
    c.curves.shadows !== 0 ||
    c.curves.midtones !== 0 ||
    c.curves.highlights !== 0
  );
}
export const gradientChanged = (c: ColorAdjustments) => c.gradientMap.enabled && c.gradientMap.strength > 0 && c.gradientMap.stops.length >= 2;

/** True when the effects change any pixel. */
export function fxActive(fx: VfxFx): boolean {
  return (fx.colorOn && colorChanged(fx.color)) || (fx.gradientOn && gradientChanged(fx.color)) || (fx.alphaOn && fx.alphaCleanup !== 'none');
}

/** Names of the steps an export runs (for the progress line). */
export function fxSteps(fx: VfxFx): string[] {
  const s: string[] = [];
  if (fx.colorOn && colorChanged(fx.color)) s.push('Change Color');
  if (fx.gradientOn && gradientChanged(fx.color)) s.push('Gradient Remap');
  if (fx.alphaOn && fx.alphaCleanup !== 'none') s.push('Alpha Edge');
  return s;
}

export const fxKey = (fx: VfxFx) => JSON.stringify(fx);

function cssFilter(c: ColorAdjustments): string {
  const p: string[] = [];
  if (c.hue !== 0) p.push(`hue-rotate(${c.hue}deg)`);
  if (c.saturation !== 100) p.push(`saturate(${c.saturation}%)`);
  if (c.brightness !== 100) p.push(`brightness(${c.brightness}%)`);
  if (c.contrast !== 100) p.push(`contrast(${c.contrast}%)`);
  return p.length ? p.join(' ') : 'none';
}

/** Same pipeline as the PNG sequence editor (PreviewPanel): CSS colour filter, tint, then curves / gradient / alpha edge. */
export function processImage(src: CanvasImageSource & { width: number; height: number }, fx: VfxFx): HTMLCanvasElement {
  const w = Math.max(1, src.width);
  const h = Math.max(1, src.height);
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d', { willReadFrequently: true })!;
  const c = fx.color;
  if (fx.colorOn) ctx.filter = cssFilter(c);
  ctx.drawImage(src, 0, 0, w, h);
  ctx.filter = 'none';
  if (fx.colorOn && c.tintOpacity > 0) {
    const temp = document.createElement('canvas');
    temp.width = w;
    temp.height = h;
    const t = temp.getContext('2d')!;
    t.drawImage(out, 0, 0);
    t.globalCompositeOperation = 'source-atop';
    t.fillStyle = c.tintColor;
    t.fillRect(0, 0, w, h);
    ctx.save();
    ctx.globalAlpha = c.tintOpacity / 100;
    ctx.globalCompositeOperation = c.tintBlendMode === 'multiply' ? 'multiply' : c.tintBlendMode === 'screen' ? 'screen' : 'source-atop';
    ctx.drawImage(temp, 0, 0);
    ctx.restore();
  }
  const curves = fx.colorOn ? c.curves : { shadows: 0, midtones: 0, highlights: 0 };
  const gradientMap = fx.gradientOn ? c.gradientMap : { ...c.gradientMap, enabled: false };
  const alphaCleanup = fx.alphaOn ? fx.alphaCleanup : 'none';
  if (curves.shadows || curves.midtones || curves.highlights || (gradientMap.enabled && gradientMap.strength > 0) || alphaCleanup !== 'none') {
    applyPixelPostProcessing(ctx, w, h, { curves, gradientMap, alphaCleanup });
  }
  return out;
}

const toBlob = (c: HTMLCanvasElement) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not encode PNG'))), 'image/png'));

async function loadBitmap(url: string): Promise<ImageBitmap> {
  const blob = await (await fetch(url)).blob();
  return createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}

/** Unique atlas page textures of a bundle: page name (as written in the atlas) -> texture url. */
export function bundlePages(bundle: SpineBundleFiles): Array<{ page: string; url: string }> {
  const out: Array<{ page: string; url: string }> = [];
  const base = (s: string) => s.split('/').pop()!.toLowerCase();
  for (const page of bundle.requiredPages) {
    const hit =
      bundle.textures[page] ??
      Object.values(bundle.textures).find((t) => base(t.fileName) === base(page));
    if (hit) out.push({ page, url: hit.url });
  }
  return out;
}

/** A copy of the bundle whose page textures have the effects baked in (preview). Caller revokes `urls`. */
export async function bakeBundle(bundle: SpineBundleFiles, fx: VfxFx): Promise<{ bundle: SpineBundleFiles; urls: string[] }> {
  if (!fxActive(fx)) return { bundle, urls: [] };
  const urls: string[] = [];
  const textures = { ...bundle.textures };
  const byUrl = new Map<string, string>();
  for (const [key, t] of Object.entries(bundle.textures)) {
    let next = byUrl.get(t.url);
    if (!next) {
      const bmp = await loadBitmap(t.url);
      const blob = await toBlob(processImage(bmp, fx));
      bmp.close();
      next = URL.createObjectURL(blob);
      urls.push(next);
      byUrl.set(t.url, next);
    }
    textures[key] = { ...t, url: next };
  }
  return { bundle: { ...bundle, textures }, urls };
}

/** Converts the switches + values to the shared preset format (off sections are saved neutral). */
export function fxToPreset(fx: VfxFx, name: string): SavedToolPreset {
  const neutral = defaultColor();
  const c = fx.color;
  return {
    id: `p_${Date.now()}`,
    name,
    createdAt: Date.now(),
    color: {
      ...(fx.colorOn ? c : neutral),
      gradientMap: fx.gradientOn ? c.gradientMap : { ...c.gradientMap, enabled: false, strength: 0 },
    },
    scalePercent: 100,
    alphaCleanup: fx.alphaOn ? fx.alphaCleanup : 'none',
    resampleFilter: 'lanczos',
  };
}

export function presetToFx(p: SavedToolPreset): VfxFx {
  return {
    colorOn: true,
    gradientOn: true,
    alphaOn: true,
    color: { ...defaultColor(), ...p.color, curves: { ...defaultColor().curves, ...p.color.curves } },
    alphaCleanup: p.alphaCleanup ?? 'none',
  };
}

// ---------------- writing to disk ----------------

async function dirAt(dir: FileSystemDirectoryHandle, parts: string[], create: boolean): Promise<FileSystemDirectoryHandle> {
  let d = dir;
  for (const p of parts) if (p) d = await d.getDirectoryHandle(p, { create });
  return d;
}

async function writeFile(dir: FileSystemDirectoryHandle, path: string, data: Blob | string): Promise<void> {
  const parts = path.split('/').filter(Boolean);
  const name = parts.pop()!;
  const d = await dirAt(dir, parts, true);
  const fh = await d.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(data);
  await w.close();
}

async function readFile(dir: FileSystemDirectoryHandle, path: string): Promise<File | null> {
  try {
    const parts = path.split('/').filter(Boolean);
    const name = parts.pop()!;
    const d = await dirAt(dir, parts, false);
    return await (await d.getFileHandle(name)).getFile();
  } catch {
    return null;
  }
}

const stamp = () => {
  const n = new Date();
  const p = (x: number) => String(x).padStart(2, '0');
  return `${n.getFullYear()}${p(n.getMonth() + 1)}${p(n.getDate())}_${p(n.getHours())}${p(n.getMinutes())}${p(n.getSeconds())}`;
};

export interface ExportProgressInfo {
  step: string;
  pct: number;
}

export class ExportCancelled extends Error {}

/**
 * Bakes the effects into a VFX.
 * - overwrite: page images are replaced; the originals go to `<folder>/.vfx_backup/<skeleton>_<stamp>/`.
 * - newName: skeleton, atlas and page images are copied under the new name (images/ is shared).
 * Returns the skeleton file name written.
 */
export async function exportVfx(opts: {
  asset: LibraryAsset;
  bundle: SpineBundleFiles;
  fx: VfxFx;
  newName?: string;
  backup?: boolean;
  onProgress?: (p: ExportProgressInfo) => void;
  signal?: { cancelled: boolean };
}): Promise<string> {
  const { asset, bundle, fx, newName, onProgress, signal } = opts;
  const dir = asset.dir;
  const check = () => {
    if (signal?.cancelled) throw new ExportCancelled('Cancelled');
  };
  const pages = bundlePages(bundle);
  if (pages.length === 0) throw new Error('No atlas page image found for this skeleton.');
  onProgress?.({ step: 'Reading skeleton', pct: 5 });
  const skelExt = bundle.skeletonFileName.match(/\.(skel\.bytes|json|skel|bytes)$/i)?.[0] ?? '.json';
  const atlasExt = bundle.atlasFileName.match(/\.atlas(\.txt)?$/i)?.[0] ?? '.atlas';
  const steps = fxSteps(fx);

  // 1. Process every page in memory first, so a cancel writes nothing.
  const processed: Array<{ page: string; blob: Blob }> = [];
  for (let i = 0; i < pages.length; i++) {
    check();
    const step = steps.length ? `Applying ${steps[Math.min(steps.length - 1, Math.floor((i / pages.length) * steps.length))]}` : 'Copying images';
    onProgress?.({ step, pct: 10 + Math.round((i / pages.length) * 50) });
    const bmp = await loadBitmap(pages[i].url);
    processed.push({ page: pages[i].page, blob: await toBlob(processImage(bmp, fx)) });
    bmp.close();
    await new Promise((r) => setTimeout(r, 0));
  }
  check();

  if (!newName) {
    if (opts.backup !== false) {
      onProgress?.({ step: 'Backing up originals to .vfx_backup/', pct: 65 });
      const base = `.vfx_backup/${bundle.skeletonFileName.replace(skelExt, '')}_${stamp()}`;
      for (const p of processed) {
        const f = await readFile(dir, p.page);
        if (f) await writeFile(dir, `${base}/${p.page}`, f);
      }
    }
    onProgress?.({ step: 'Saving images', pct: 80 });
    for (const p of processed) await writeFile(dir, p.page, p.blob);
    onProgress?.({ step: 'Done', pct: 100 });
    return bundle.skeletonFileName;
  }

  // Save as new: rename the pages after the new skeleton.
  const pageExt = (p: string) => p.match(/\.[a-z0-9]+$/i)?.[0] ?? '.png';
  const renamed = new Map<string, string>();
  processed.forEach((p, i) => renamed.set(p.page, `${newName}${processed.length > 1 ? `_${i + 1}` : ''}${pageExt(p.page)}`));
  onProgress?.({ step: 'Writing atlas', pct: 70 });
  const atlas = bundle.atlasText
    .split(/\r?\n/)
    .map((line) => renamed.get(line.trim()) ?? line)
    .join('\n');
  await writeFile(dir, `${newName}${atlasExt}`, atlas);
  onProgress?.({ step: 'Saving images', pct: 80 });
  for (const p of processed) await writeFile(dir, renamed.get(p.page)!, p.blob);
  onProgress?.({ step: 'Saving JSON', pct: 92 });
  const skel = typeof bundle.skeletonData === 'string' ? bundle.skeletonData : new Blob([bundle.skeletonData]);
  await writeFile(dir, `${newName}${skelExt}`, skel);
  onProgress?.({ step: 'Done', pct: 100 });
  return `${newName}${skelExt}`;
}
