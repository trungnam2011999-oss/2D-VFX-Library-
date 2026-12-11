// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsonAny = any;

const VALID_4X_SLOT_TIMELINES = new Set([
  'attachment',
  'rgba',
  'rgb',
  'alpha',
  'rgba2',
  'rgb2',
]);

const VALID_4X_BONE_TIMELINES = new Set([
  'rotate',
  'translate',
  'translatex',
  'translatey',
  'scale',
  'scalex',
  'scaley',
  'shear',
  'shearx',
  'sheary',
  'inherit',
]);

function extractNormalizedCurve(key: JsonAny): [number, number, number, number] | 'stepped' | null {
  if (!key || key.curve === undefined || key.curve === null || key.curve === 'linear') {
    return null;
  }
  if (key.curve === 'stepped') {
    return 'stepped';
  }
  if (typeof key.curve === 'number') {
    // Spine 3.8 format: curve: cx1, c2: cy1, c3: cx2, c4: cy2
    return [
      key.curve,
      typeof key.c2 === 'number' ? key.c2 : 0,
      typeof key.c3 === 'number' ? key.c3 : 1,
      typeof key.c4 === 'number' ? key.c4 : 1,
    ];
  }
  if (Array.isArray(key.curve) && key.curve.length === 4) {
    return [key.curve[0], key.curve[1], key.curve[2], key.curve[3]];
  }
  return null;
}

function clean3xCurveFields(key: JsonAny) {
  delete key.c2;
  delete key.c3;
  delete key.c4;
}

function convert1AxisTimeline3xTo4x(
  keys: JsonAny[],
  valueField: string,
  defaultValue: number
) {
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (valueField !== 'value' && k[valueField] !== undefined && k.value === undefined) {
      k.value = k[valueField];
      delete k[valueField];
    }
    const norm = extractNormalizedCurve(k);
    clean3xCurveFields(k);
    if (norm === 'stepped') {
      k.curve = 'stepped';
    } else if (norm && i + 1 < keys.length) {
      const next = keys[i + 1];
      const t1 = k.time ?? 0;
      const t2 = next.time ?? 0;
      const v1 = k.value ?? defaultValue;
      const v2 = (next.value ?? next[valueField]) ?? defaultValue;
      const dt = t2 - t1;
      const dv = v2 - v1;
      k.curve = [
        t1 + norm[0] * dt,
        v1 + norm[1] * dv,
        t1 + norm[2] * dt,
        v1 + norm[3] * dv,
      ];
    } else if (k.curve === 'linear' || typeof k.curve === 'number') {
      delete k.curve;
    }
  }
}

function convert2AxisTimeline3xTo4x(
  keys: JsonAny[],
  f1: string,
  f2: string,
  defaultValue: number
) {
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const norm = extractNormalizedCurve(k);
    clean3xCurveFields(k);
    if (norm === 'stepped') {
      k.curve = 'stepped';
    } else if (norm && i + 1 < keys.length) {
      const next = keys[i + 1];
      const t1 = k.time ?? 0;
      const t2 = next.time ?? 0;
      const x1 = k[f1] ?? defaultValue;
      const x2 = next[f1] ?? defaultValue;
      const y1 = k[f2] ?? defaultValue;
      const y2 = next[f2] ?? defaultValue;
      const dt = t2 - t1;
      const dx = x2 - x1;
      const dy = y2 - y1;
      k.curve = [
        t1 + norm[0] * dt,
        x1 + norm[1] * dx,
        t1 + norm[2] * dt,
        x1 + norm[3] * dx,
        t1 + norm[0] * dt,
        y1 + norm[1] * dy,
        t1 + norm[2] * dt,
        y1 + norm[3] * dy,
      ];
    } else if (k.curve === 'linear' || typeof k.curve === 'number') {
      delete k.curve;
    }
  }
}

function stripUnsupportedCurves(keys: JsonAny[]) {
  for (const k of keys) {
    clean3xCurveFields(k);
    if (k.curve === 'linear' || typeof k.curve === 'number') {
      delete k.curve;
    } else if (Array.isArray(k.curve) && k.curve.length < 4) {
      delete k.curve;
    }
  }
}

export function hasLegacy3xTimelineSyntax(root: JsonAny): boolean {
  if (!root || typeof root !== 'object') return false;
  if (root.skins && !Array.isArray(root.skins) && typeof root.skins === 'object') {
    return true;
  }
  const anims = root.animations;
  if (anims && typeof anims === 'object') {
    for (const anim of Object.values(anims) as JsonAny[]) {
      if (anim?.slots && typeof anim.slots === 'object') {
        for (const slotMap of Object.values(anim.slots) as JsonAny[]) {
          if (slotMap && (slotMap.color || slotMap.twoColor)) {
            return true;
          }
        }
      }
      if (anim?.bones && typeof anim.bones === 'object') {
        for (const boneMap of Object.values(anim.bones) as JsonAny[]) {
          if (Array.isArray(boneMap?.rotate)) {
            for (const key of boneMap.rotate) {
              if (key && key.angle !== undefined && key.value === undefined) {
                return true;
              }
            }
          }
        }
      }
    }
  }
  return false;
}

/**
 * Normalizes a Spine JSON skeleton object/string so it can be safely parsed by
 * a Spine 4.x runtime (fixing 3.8 timelines, legacy skins maps, numeric curves,
 * or non-standard slot/bone timeline keys).
 */
export function normalizeSpineJsonFor4x(jsonText: string): string {
  let root: JsonAny;
  try {
    root = JSON.parse(jsonText);
  } catch {
    return jsonText;
  }
  if (!root || typeof root !== 'object') return jsonText;

  const isLegacy3x = hasLegacy3xTimelineSyntax(root);

  // 1. Convert legacy skins map -> 4.x array
  if (root.skins && !Array.isArray(root.skins) && typeof root.skins === 'object') {
    root.skins = Object.entries(root.skins).map(([name, attachments]) => ({
      name,
      attachments,
    }));
  }

  // 2. Normalize animations
  if (root.animations && typeof root.animations === 'object') {
    for (const anim of Object.values(root.animations) as JsonAny[]) {
      if (!anim || typeof anim !== 'object') continue;

      // Slots
      if (anim.slots && typeof anim.slots === 'object') {
        for (const slotMap of Object.values(anim.slots) as JsonAny[]) {
          if (!slotMap || typeof slotMap !== 'object') continue;

          if (slotMap.color && !slotMap.rgba) {
            slotMap.rgba = slotMap.color;
            delete slotMap.color;
          }
          if (slotMap.twoColor && !slotMap.rgba2) {
            slotMap.rgba2 = slotMap.twoColor;
            delete slotMap.twoColor;
          }

          for (const timelineName of Object.keys(slotMap)) {
            if (!VALID_4X_SLOT_TIMELINES.has(timelineName)) {
              delete slotMap[timelineName];
              continue;
            }
            const keys = slotMap[timelineName];
            if (!Array.isArray(keys)) {
              delete slotMap[timelineName];
              continue;
            }
            if (timelineName === 'rgba') {
              for (const k of keys) {
                if (k && typeof k === 'object' && !k.color) k.color = 'ffffffff';
              }
            } else if (timelineName === 'rgba2') {
              for (const k of keys) {
                if (k && typeof k === 'object') {
                  if (!k.light) k.light = 'ffffffff';
                  if (!k.dark) k.dark = '000000';
                }
              }
            }
            if (isLegacy3x) {
              stripUnsupportedCurves(keys);
            } else {
              for (const k of keys) {
                if (k && k.curve === 'linear') delete k.curve;
              }
            }
          }
        }
      }

      // Bones
      if (anim.bones && typeof anim.bones === 'object') {
        for (const boneMap of Object.values(anim.bones) as JsonAny[]) {
          if (!boneMap || typeof boneMap !== 'object') continue;

          for (const timelineName of Object.keys(boneMap)) {
            if (!VALID_4X_BONE_TIMELINES.has(timelineName)) {
              delete boneMap[timelineName];
              continue;
            }
            const keys = boneMap[timelineName];
            if (!Array.isArray(keys)) {
              delete boneMap[timelineName];
              continue;
            }

            if (isLegacy3x) {
              if (timelineName === 'rotate') {
                convert1AxisTimeline3xTo4x(keys, 'angle', 0);
              } else if (timelineName === 'translate') {
                convert2AxisTimeline3xTo4x(keys, 'x', 'y', 0);
              } else if (timelineName === 'scale') {
                convert2AxisTimeline3xTo4x(keys, 'x', 'y', 1);
              } else if (timelineName === 'shear') {
                convert2AxisTimeline3xTo4x(keys, 'x', 'y', 0);
              } else {
                stripUnsupportedCurves(keys);
              }
            } else {
              for (const k of keys) {
                if (k && k.curve === 'linear') delete k.curve;
              }
            }
          }
        }
      }
    }
  }

  return JSON.stringify(root);
}
