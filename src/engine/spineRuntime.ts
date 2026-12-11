import * as spineLocal from '@esotericsoftware/spine-webgl';
import { normalizeSpineJsonFor4x } from '../utils/spineJsonCompat';
import { createPixiSpineInstance, type PixiSpineVersion } from './pixiSpineAdapter';
import type {
  DebugOverlayOptions,
  PmaMode,
  SpineAnimationInfo,
  SpineBundleFiles,
  SpineVersionTag,
} from '../types/spine';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SpineModule = any;

const runtimeCache = new Map<string, SpineModule>();
runtimeCache.set('4.3', spineLocal);

const RUNTIME_CDN_URLS: Record<string, string[]> = {
  '4.2': [
    'https://unpkg.com/@esotericsoftware/spine-webgl@4.2.92/dist/iife/spine-webgl.js',
    'https://cdn.jsdelivr.net/npm/@esotericsoftware/spine-webgl@4.2.92/dist/iife/spine-webgl.js',
  ],
};

function loadScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => {
      script.remove();
      resolve();
    };
    script.onerror = () => {
      script.remove();
      reject(new Error(`Unable to load runtime from ${url}`));
    };
    document.head.appendChild(script);
  });
}

let loadingQueue: Promise<unknown> = Promise.resolve();

export function resolveMajorMinor(versionStr: string): Exclude<SpineVersionTag, 'auto'> {
  const match = versionStr.match(/^(\d+)\.(\d+)/);
  if (!match) return '4.3';
  const mm = `${match[1]}.${match[2]}`;
  if (mm === '4.3' || mm === '4.2' || mm === '4.1' || mm === '4.0' || mm === '3.8') {
    return mm;
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major <= 2) return '3.7';
  if (major === 3 && minor <= 7) return '3.7';
  if (major === 3) return '3.8';
  if (major === 4 && minor > 3) return '4.3';
  return '4.3';
}

export function resolveTargetVersion(
  versionPref: SpineVersionTag,
  detectedVersion: string
): Exclude<SpineVersionTag, 'auto'> {
  return versionPref === 'auto' ? resolveMajorMinor(detectedVersion) : versionPref;
}

export function willUsePixiBackend(
  versionPref: SpineVersionTag,
  detectedVersion: string
): boolean {
  const target = resolveTargetVersion(versionPref, detectedVersion);
  return target === '3.7' || target === '3.8' || target === '4.0' || target === '4.1';
}

export async function getSpineRuntime(
  versionPref: SpineVersionTag,
  detectedVersion: string
): Promise<{ mod: SpineModule; activeVersion: string; fallbackNotice?: string }> {
  const target = versionPref === 'auto' ? resolveMajorMinor(detectedVersion) : versionPref;

  if (runtimeCache.has(target)) {
    return { mod: runtimeCache.get(target), activeVersion: target };
  }

  const urls = RUNTIME_CDN_URLS[target];
  if (!urls || urls.length === 0) {
    return {
      mod: spineLocal,
      activeVersion: '4.3',
      fallbackNotice: `Using built-in 4.3 runtime for Spine ${detectedVersion || target}.`,
    };
  }

  // Serialize IIFE script injections so window.spine never races
  const nextPromise: Promise<{
    mod: SpineModule;
    activeVersion: string;
    fallbackNotice?: string;
  }> = loadingQueue.then(async () => {
    if (runtimeCache.has(target)) {
      return { mod: runtimeCache.get(target), activeVersion: target };
    }

    const win = window as unknown as { spine?: SpineModule };
    const previousSpine = win.spine;

    for (const url of urls) {
      try {
        delete win.spine;
        await loadScript(url);
        if (win.spine) {
          const loaded = win.spine;
          runtimeCache.set(target, loaded);
          if (previousSpine) {
            win.spine = previousSpine;
          } else {
            delete win.spine;
          }
          return { mod: loaded, activeVersion: target };
        }
      } catch {
        // Try next mirror
      }
    }

    if (previousSpine) {
      win.spine = previousSpine;
    }

    return {
      mod: spineLocal,
      activeVersion: '4.3',
      fallbackNotice: `Failed to load Spine ${target} runtime from CDN; falling back to built-in 4.3 runtime.`,
    };
  });

  loadingQueue = nextPromise.catch(() => undefined);
  return nextPromise;
}

export interface LoadedSpineInstance {
  runtime: SpineModule;
  activeRuntimeVersion: string;
  fallbackNotice?: string;
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  context: SpineModule;
  renderer: SpineModule;
  atlas: SpineModule;
  skeletonData: SpineModule;
  skeleton: SpineModule;
  state: SpineModule;
  stateData: SpineModule;
  textures: SpineModule[];
  animations: SpineAnimationInfo[];
  skins: string[];
  bonesCount: number;
  slotsCount: number;
  spineVersion: string;
  defaultPma: boolean;
  setSkin: (skinName: string | null) => void;
  setAnimation: (animName: string, loop: boolean, mixDuration?: number) => void;
  getCurrentTrack: () => SpineModule | null;
  update: (delta: number) => void;
  seek: (animName: string, time: number, loop: boolean) => void;
  applySetupPose: () => void;
  draw: (
    bgRgba: [number, number, number, number] | null,
    debugOptions?: DebugOverlayOptions,
    originCrosshair?: boolean
  ) => void;
  getBounds: () => { x: number; y: number; width: number; height: number };
  dispose: () => void;
}

function getNs(mod: SpineModule) {
  // Spine 3.8 nests WebGL classes under spine.webgl while keeping core under spine
  if (mod.webgl && !mod.SceneRenderer) {
    return {
      core: mod,
      webgl: mod.webgl,
      isLegacy38: true,
    };
  }
  return {
    core: mod,
    webgl: mod,
    isLegacy38: false,
  };
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Unable to load texture image: ${url}`));
    img.src = url;
  });
}

function findMatchingTextureEntry(
  pageName: string,
  textures: SpineBundleFiles['textures']
): { url: string; fileName: string } | null {
  const norm = pageName.replace(/\\/g, '/').toLowerCase();
  const base = norm.split('/').pop() || norm;

  if (textures[norm]) return textures[norm];
  if (textures[base]) return textures[base];

  for (const [key, val] of Object.entries(textures)) {
    const kNorm = key.replace(/\\/g, '/').toLowerCase();
    const kBase = kNorm.split('/').pop() || kNorm;
    if (kNorm === norm || kBase === base) {
      return val;
    }
  }
  return null;
}

export function createPlaceholderTextureCanvas(width = 64, height = 64): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(249, 115, 22, 0.25)';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(249, 115, 22, 0.6)';
    ctx.strokeRect(1, 1, width - 2, height - 2);
  }
  return c;
}

export async function createSpineInstance(
  canvas: HTMLCanvasElement,
  bundle: SpineBundleFiles,
  options: {
    versionPref?: SpineVersionTag;
    pmaMode?: PmaMode;
    preserveDrawingBuffer?: boolean;
    isCancelled?: () => boolean;
  } = {}
): Promise<LoadedSpineInstance> {
  const targetVersion = resolveTargetVersion(
    options.versionPref || 'auto',
    bundle.detectedVersion
  );

  if (
    targetVersion === '3.7' ||
    targetVersion === '3.8' ||
    targetVersion === '4.0' ||
    targetVersion === '4.1'
  ) {
    return createPixiSpineInstance(canvas, bundle, targetVersion as PixiSpineVersion, {
      pmaMode: options.pmaMode,
      preserveDrawingBuffer: options.preserveDrawingBuffer,
      isCancelled: options.isCancelled,
    });
  }

  const { mod, activeVersion, fallbackNotice } = await getSpineRuntime(
    options.versionPref || 'auto',
    bundle.detectedVersion
  );
  if (options.isCancelled?.()) {
    throw new DOMException('Cancelled', 'AbortError');
  }
  const { core, webgl, isLegacy38 } = getNs(mod);

  // Preload all available texture images upfront before allocating WebGL context
  const preloadedByUrl = new Map<string, HTMLImageElement>();
  const uniqueUrls = Array.from(new Set(Object.values(bundle.textures).map((t) => t.url)));
  await Promise.all(
    uniqueUrls.map(async (url) => {
      try {
        const img = await loadImage(url);
        preloadedByUrl.set(url, img);
      } catch {
        // Fallback placeholder will be used if image fails to load
      }
    })
  );

  if (options.isCancelled?.()) {
    throw new DOMException('Cancelled', 'AbortError');
  }

  const context = new webgl.ManagedWebGLRenderingContext(canvas, {
    alpha: true,
    premultipliedAlpha: true,
    preserveDrawingBuffer: options.preserveDrawingBuffer ?? true,
    antialias: true,
  });
  const gl: WebGLRenderingContext = context.gl;

  const renderer = new webgl.SceneRenderer(canvas, context, true);
  if (renderer.skeletonRenderer && 'pmaAdditiveBatching' in renderer.skeletonRenderer) {
    // Preserve clean alpha when exporting transparent PNGs
    renderer.skeletonRenderer.pmaAdditiveBatching = false;
  }

  const loadedGlTextures: SpineModule[] = [];
  let defaultPma = false;

  const resolveImageForPage = (pageName: string): HTMLImageElement | HTMLCanvasElement => {
    const match = findMatchingTextureEntry(pageName, bundle.textures);
    if (match) {
      const loaded = preloadedByUrl.get(match.url);
      if (loaded) return loaded;
    }
    return createPlaceholderTextureCanvas(256, 256);
  };

  // Spine 3.8 / 4.0 requires a synchronous textureLoader callback as 2nd argument;
  // Spine 4.1+ ignores the 2nd argument and expects page.setTexture() afterward.
  const textureLoader = (pagePath: string) => {
    const imageSource = resolveImageForPage(pagePath);
    const usePma = options.pmaMode === 'on';
    const glTex = isLegacy38
      ? new webgl.GLTexture(context, imageSource, false)
      : new webgl.GLTexture(context, imageSource, usePma, false);
    loadedGlTextures.push(glTex);
    return glTex;
  };

  const atlas = new core.TextureAtlas(bundle.atlasText, textureLoader);

  for (const page of atlas.pages) {
    if (page.pma) defaultPma = true;
    const usePma =
      options.pmaMode === 'on' ? true : options.pmaMode === 'off' ? false : Boolean(page.pma);

    let glTex: SpineModule = page.texture;
    if (!glTex) {
      const match = findMatchingTextureEntry(page.name, bundle.textures);
      const imageSource = match
        ? preloadedByUrl.get(match.url) || createPlaceholderTextureCanvas(page.width || 256, page.height || 256)
        : createPlaceholderTextureCanvas(page.width || 256, page.height || 256);

      if (isLegacy38) {
        glTex = new webgl.GLTexture(context, imageSource, false);
      } else {
        glTex = new webgl.GLTexture(context, imageSource, usePma, false);
      }

      if (typeof page.setTexture === 'function') {
        page.setTexture(glTex);
      } else {
        page.texture = glTex;
      }
      loadedGlTextures.push(glTex);
    } else if (!isLegacy38 && options.pmaMode !== 'auto') {
      // Recreate GLTexture if PMA mode was explicitly overridden
      const match = findMatchingTextureEntry(page.name, bundle.textures);
      const imageSource = match
        ? preloadedByUrl.get(match.url) || createPlaceholderTextureCanvas(page.width || 256, page.height || 256)
        : createPlaceholderTextureCanvas(page.width || 256, page.height || 256);
      glTex.dispose?.();
      glTex = new webgl.GLTexture(context, imageSource, usePma, false);
      if (typeof page.setTexture === 'function') {
        page.setTexture(glTex);
      } else {
        page.texture = glTex;
      }
      loadedGlTextures.push(glTex);
    }

    if (typeof glTex.setFilters === 'function' && page.minFilter !== undefined && page.magFilter !== undefined) {
      glTex.setFilters(page.minFilter, page.magFilter);
    }
    if (typeof glTex.setWraps === 'function' && page.uWrap !== undefined && page.vWrap !== undefined) {
      glTex.setWraps(page.uWrap, page.vWrap);
    }

    if (Array.isArray(page.regions)) {
      for (const region of page.regions) {
        if (!region.texture) region.texture = glTex;
      }
    }
  }

  const atlasLoader = new core.AtlasAttachmentLoader(atlas);
  let skeletonData: SpineModule;
  if (bundle.isBinary) {
    const binary = new core.SkeletonBinary(atlasLoader);
    const bytes =
      bundle.skeletonData instanceof ArrayBuffer
        ? new Uint8Array(bundle.skeletonData)
        : new Uint8Array(0);
    skeletonData = binary.readSkeletonData(bytes);
  } else {
    const json = new core.SkeletonJson(atlasLoader);
    const rawText =
      typeof bundle.skeletonData === 'string'
        ? bundle.skeletonData
        : new TextDecoder().decode(bundle.skeletonData);
    const preparedText = isLegacy38 ? rawText : normalizeSpineJsonFor4x(rawText);
    skeletonData = json.readSkeletonData(preparedText);
  }

  const skeleton = new core.Skeleton(skeletonData);
  const updateWorld = () => {
    if (core.Physics && core.Physics.update !== undefined) {
      skeleton.updateWorldTransform(core.Physics.update);
    } else {
      skeleton.updateWorldTransform();
    }
  };

  const applySetupPose = () => {
    if (typeof skeleton.setupPose === 'function') {
      skeleton.setupPose();
    } else if (typeof skeleton.setToSetupPose === 'function') {
      skeleton.setToSetupPose();
    }
    updateWorld();
  };

  applySetupPose();

  const stateData = new core.AnimationStateData(skeletonData);
  stateData.defaultMix = 0.2;
  const state = new core.AnimationState(stateData);

  const animations: SpineAnimationInfo[] = (skeletonData.animations || []).map(
    (a: { name: string; duration: number }) => ({
      name: a.name,
      duration: a.duration || 0,
    })
  );

  const skins: string[] = (skeletonData.skins || []).map((s: { name: string }) => s.name);

  if (animations.length > 0) {
    state.setAnimation(0, animations[0].name, true);
    state.update(0);
    state.apply(skeleton);
    updateWorld();
  }

  const setSkin = (skinName: string | null) => {
    if (!skinName) {
      skeleton.setSkin(null);
    } else if (typeof skeleton.setSkinByName === 'function') {
      skeleton.setSkinByName(skinName);
    } else {
      skeleton.setSkin(skinName);
    }
    if (typeof skeleton.setupPoseSlots === 'function') {
      skeleton.setupPoseSlots();
    } else if (typeof skeleton.setSlotsToSetupPose === 'function') {
      skeleton.setSlotsToSetupPose();
    }
    state.apply(skeleton);
    updateWorld();
  };

  const setAnimation = (animName: string, loop: boolean, mixDuration = 0.2) => {
    stateData.defaultMix = mixDuration;
    state.setAnimation(0, animName, loop);
    state.apply(skeleton);
    updateWorld();
  };

  const getCurrentTrack = () => {
    if (typeof state.getTrack === 'function') {
      return state.getTrack(0);
    }
    if (typeof state.getCurrent === 'function') {
      return state.getCurrent(0);
    }
    return state.tracks?.[0] ?? null;
  };

  const update = (delta: number) => {
    state.update(delta);
    state.apply(skeleton);
    if (typeof skeleton.update === 'function') {
      skeleton.update(delta);
    }
    updateWorld();
  };

  const seek = (animName: string, time: number, loop: boolean) => {
    applySetupPose();
    if (typeof state.clearTracks === 'function') {
      state.clearTracks();
    }
    const entry = state.setAnimation(0, animName, loop);
    if (entry) {
      entry.trackTime = time;
    }
    state.update(0);
    state.apply(skeleton);
    updateWorld();
  };

  const getBounds = () => {
    const offset = new core.Vector2();
    const size = new core.Vector2();
    const clipper = renderer.skeletonRenderer?.getSkeletonClipping?.() || null;
    if (typeof skeleton.getBounds === 'function') {
      skeleton.getBounds(offset, size, [], clipper);
    }
    const w = Number.isFinite(size.x) && size.x > 0 ? size.x : skeletonData.width || 300;
    const h = Number.isFinite(size.y) && size.y > 0 ? size.y : skeletonData.height || 300;
    const x = Number.isFinite(offset.x) ? offset.x : -w / 2;
    const y = Number.isFinite(offset.y) ? offset.y : 0;
    return { x, y, width: w, height: h };
  };

  const draw = (
    bgRgba: [number, number, number, number] | null,
    debugOptions?: DebugOverlayOptions,
    originCrosshair = false
  ) => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    if (bgRgba) {
      gl.clearColor(bgRgba[0], bgRgba[1], bgRgba[2], bgRgba[3]);
    } else {
      gl.clearColor(0, 0, 0, 0);
    }
    gl.clear(gl.COLOR_BUFFER_BIT);

    renderer.camera.viewportWidth = canvas.width;
    renderer.camera.viewportHeight = canvas.height;
    renderer.camera.update();

    renderer.begin();
    if (isLegacy38) {
      const legacyPma =
        options.pmaMode === 'on' ? true : options.pmaMode === 'off' ? false : defaultPma;
      renderer.drawSkeleton(skeleton, legacyPma);
    } else {
      renderer.drawSkeleton(skeleton);
    }

    if (debugOptions && renderer.skeletonDebugRenderer) {
      const dbg = renderer.skeletonDebugRenderer;
      const anyDebug =
        debugOptions.bones ||
        debugOptions.regions ||
        debugOptions.meshes ||
        debugOptions.bounds;

      if (anyDebug) {
        dbg.drawBones = debugOptions.bones;
        dbg.drawRegionAttachments = debugOptions.regions;
        dbg.drawMeshHull = debugOptions.meshes;
        dbg.drawMeshTriangles = debugOptions.meshes;
        dbg.drawBoundingBoxes = debugOptions.bounds;
        dbg.drawPaths = debugOptions.bones;
        dbg.drawClipping = debugOptions.bounds;
        dbg.drawSkeletonXY = debugOptions.origin;
        dbg.scale = Math.max(0.5, renderer.camera.zoom || 1);
        if (typeof renderer.drawSkeletonDebug === 'function') {
          renderer.drawSkeletonDebug(skeleton);
        }
      }
    }

    if (originCrosshair && typeof renderer.line === 'function') {
      const crossColor = new core.Color(0.97, 0.45, 0.08, 0.75);
      const axisSize = 24 * (renderer.camera.zoom || 1);
      renderer.line(-axisSize, 0, axisSize, 0, crossColor);
      renderer.line(0, -axisSize, 0, axisSize, crossColor);
    }

    renderer.end();
  };

  const dispose = () => {
    for (const tex of loadedGlTextures) {
      try {
        tex.dispose?.();
      } catch {
        // ignore
      }
    }
    try {
      atlas.dispose?.();
    } catch {
      // ignore
    }
    try {
      renderer.dispose?.();
    } catch {
      // ignore
    }
  };

  return {
    runtime: mod,
    activeRuntimeVersion: activeVersion,
    fallbackNotice,
    canvas,
    gl,
    context,
    renderer,
    atlas,
    skeletonData,
    skeleton,
    state,
    stateData,
    textures: loadedGlTextures,
    animations,
    skins,
    bonesCount: skeletonData.bones?.length || 0,
    slotsCount: skeletonData.slots?.length || 0,
    spineVersion: skeletonData.version || bundle.detectedVersion || activeVersion,
    defaultPma,
    setSkin,
    setAnimation,
    getCurrentTrack,
    update,
    seek,
    applySetupPose,
    draw,
    getBounds,
    dispose,
  };
}
