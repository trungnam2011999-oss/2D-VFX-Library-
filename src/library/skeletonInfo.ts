import { createSpineInstance } from '../engine/spineRuntime';
import type { SpineBundleFiles, SpineVersionTag } from '../types/spine';

export interface SkeletonInfo {
  animations: { name: string; duration?: number }[];
  skins: string[];
  /** From the JSON `skeleton` block when present (Spine editor fps, bounds). */
  fps?: number;
  width?: number;
  height?: number;
  version?: string;
}

const cache = new Map<string, SkeletonInfo>();

/** Largest "time" value anywhere in a JSON animation: its length in seconds. */
function jsonDuration(anim: unknown): number {
  let max = 0;
  const walk = (v: unknown) => {
    if (Array.isArray(v)) {
      for (const x of v) walk(x);
    } else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (k === 'time' && typeof x === 'number') max = Math.max(max, x);
        else walk(x);
      }
    }
  };
  walk(anim);
  return max;
}

function fromJson(text: string): SkeletonInfo | null {
  try {
    const root = JSON.parse(text) as {
      animations?: Record<string, unknown>;
      skins?: unknown;
      skeleton?: { fps?: unknown; width?: unknown; height?: unknown; spine?: unknown };
    };
    const animations = Object.entries(root.animations ?? {}).map(([name, a]) => ({ name, duration: jsonDuration(a) }));
    let skins: string[] = [];
    if (Array.isArray(root.skins)) {
      // Spine 3.8+: [{ name, attachments }]
      skins = root.skins.map((s) => (s && typeof s === 'object' ? String((s as { name?: unknown }).name ?? '') : '')).filter(Boolean);
    } else if (root.skins && typeof root.skins === 'object') {
      // Spine <= 3.7: { skinName: { ... } }
      skins = Object.keys(root.skins);
    }
    const sk = root.skeleton ?? {};
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
    return {
      animations,
      skins,
      fps: num(sk.fps),
      width: num(sk.width),
      height: num(sk.height),
      version: typeof sk.spine === 'string' ? sk.spine : undefined,
    };
  } catch {
    return null;
  }
}

async function fromRuntime(bundle: SpineBundleFiles, versionPref: SpineVersionTag): Promise<SkeletonInfo> {
  const canvas = document.createElement('canvas');
  canvas.width = 2;
  canvas.height = 2;
  const inst = await createSpineInstance(canvas, bundle, { versionPref, pmaMode: 'auto' });
  try {
    return {
      animations: inst.animations.map((a) => ({ name: a.name, duration: a.duration })),
      skins: [...inst.skins],
    };
  } finally {
    try {
      inst.dispose();
    } catch {
      // ignore
    }
    try {
      inst.gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // ignore
    }
  }
}

/** Animation names (and lengths) and skins of a skeleton without putting it on the stage. Cached per bundle. */
export async function readSkeletonInfo(bundle: SpineBundleFiles, versionPref: SpineVersionTag): Promise<SkeletonInfo> {
  const hit = cache.get(bundle.id);
  if (hit) return hit;
  const info =
    (!bundle.isBinary && typeof bundle.skeletonData === 'string' ? fromJson(bundle.skeletonData) : null) ??
    (await fromRuntime(bundle, versionPref));
  cache.set(bundle.id, info);
  return info;
}

/** Same rule as the JSON Preview stage: the first named skin, else the only one. */
export function preferredSkin(skins: string[]): string {
  return skins.find((s) => s !== 'default') || skins[0] || 'default';
}
