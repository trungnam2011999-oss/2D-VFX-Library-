import {
  ALPHA_MODES,
  BaseTexture,
  Container,
  Graphics,
  Renderer,
} from 'pixi.js';
import {
  BinaryInput,
  SpineDebugRenderer,
  TextureAtlas,
  Vector2,
  type SpineBase,
} from '@pixi-spine/base';
import * as runtime37 from '@pixi-spine/runtime-3.7';
import * as runtime38 from '@pixi-spine/runtime-3.8';
import * as runtime40 from '@pixi-spine/runtime-4.0';
import * as runtime41 from '@pixi-spine/runtime-4.1';
import { SkeletonBinary37 } from './skeletonBinary37';
import type { LoadedSpineInstance } from './spineRuntime';
import type {
  DebugOverlayOptions,
  PmaMode,
  SpineAnimationInfo,
  SpineBundleFiles,
} from '../types/spine';

export type PixiSpineVersion = '3.7' | '3.8' | '4.0' | '4.1';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnySpineObj = SpineBase<any, any, any, any> & Record<string, any>;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Unable to load texture image: ${url}`));
    img.src = url;
  });
}

function createPlaceholderTextureCanvas(width = 256, height = 256): HTMLCanvasElement {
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

function getRuntimeModules(version: PixiSpineVersion) {
  switch (version) {
    case '3.7':
      return runtime37;
    case '3.8':
      return runtime38;
    case '4.0':
      return runtime40;
    case '4.1':
    default:
      return runtime41;
  }
}

export async function createPixiSpineInstance(
  canvas: HTMLCanvasElement,
  bundle: SpineBundleFiles,
  targetVersion: PixiSpineVersion,
  options: {
    pmaMode?: PmaMode;
    preserveDrawingBuffer?: boolean;
    fallbackNotice?: string;
    isCancelled?: () => boolean;
  } = {}
): Promise<LoadedSpineInstance> {
  // Preload all texture images upfront BEFORE allocating any WebGL context
  const preloadedByUrl = new Map<string, HTMLImageElement>();
  const uniqueUrls = Array.from(new Set(Object.values(bundle.textures).map((t) => t.url)));
  await Promise.all(
    uniqueUrls.map(async (url) => {
      try {
        const img = await loadImage(url);
        preloadedByUrl.set(url, img);
      } catch {
        // Fallback placeholder canvas will be used
      }
    })
  );

  if (options.isCancelled?.()) {
    throw new DOMException('Cancelled', 'AbortError');
  }

  const createdBaseTextures: BaseTexture[] = [];

  const cleanupTextures = () => {
    for (const bt of createdBaseTextures) {
      try {
        bt.destroy();
      } catch {
        // ignore
      }
    }
  };

  let atlas: TextureAtlas;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let skeletonData: any;
  let defaultPma = false;
  let spineObj: AnySpineObj;
  const rt = getRuntimeModules(targetVersion);

  try {
    atlas = await new Promise<TextureAtlas>((resolve, reject) => {
      try {
        new TextureAtlas(
          bundle.atlasText,
          (pageName, callback) => {
            const match = findMatchingTextureEntry(pageName, bundle.textures);
            const source =
              (match ? preloadedByUrl.get(match.url) : null) ||
              createPlaceholderTextureCanvas(256, 256);

            const initialAlphaMode =
              options.pmaMode === 'on' ? ALPHA_MODES.PMA : ALPHA_MODES.NPM;
            // Construct an isolated BaseTexture directly so disposing one Spine asset
            // never invalidates Pixi's global BaseTextureCache across multiple bundles.
            const baseTex = new BaseTexture(source, {
              alphaMode: initialAlphaMode,
            });
            createdBaseTextures.push(baseTex);
            callback(baseTex);
          },
          (parsedAtlas) => {
            if (!parsedAtlas) {
              reject(new Error('Failed to parse .atlas file.'));
              return;
            }
            resolve(parsedAtlas);
          }
        );
      } catch (err) {
        reject(err);
      }
    });

    for (const page of atlas.pages) {
      const pagePma = Boolean((page as unknown as { pma?: boolean }).pma);
      if (pagePma) defaultPma = true;
      const baseTex = page.baseTexture;
      if (baseTex) {
        if (options.pmaMode === 'on') {
          baseTex.alphaMode = ALPHA_MODES.PMA;
          baseTex.update();
        } else if (options.pmaMode === 'off') {
          baseTex.alphaMode = ALPHA_MODES.NPM;
          baseTex.update();
        }
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const atlasLoader = new (rt.AtlasAttachmentLoader as any)(atlas);

    if (bundle.isBinary) {
      const rawBytes =
        bundle.skeletonData instanceof ArrayBuffer
          ? new Uint8Array(bundle.skeletonData)
          : new Uint8Array(0);
      if (targetVersion === '3.7') {
        const binary37 = new SkeletonBinary37(atlasLoader);
        skeletonData = binary37.readSkeletonData(rawBytes);
      } else {
        let bytesToRead = rawBytes;
        let originalBinaryVersion: string | null = null;
        if (targetVersion === '3.8') {
          try {
            const probe = new BinaryInput(rawBytes);
            probe.readString(); // hash
            const verBytesLen = probe.readInt(true);
            const verCharsStart = (probe as unknown as { index: number }).index;
            if (verBytesLen === 7 && verCharsStart + 6 <= rawBytes.length) {
              const verStr = String.fromCharCode(
                ...rawBytes.slice(verCharsStart, verCharsStart + 6)
              );
              if (verStr === '3.8.75') {
                originalBinaryVersion = '3.8.75';
                const patched = new Uint8Array(rawBytes);
                patched[verCharsStart + 5] = 0x36; // '3.8.76'
                bytesToRead = patched;
              }
            }
          } catch {
            // Fall back to rawBytes if header probing fails
          }
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const BinaryCls = (rt as any).SkeletonBinary;
        const binary = new BinaryCls(atlasLoader);
        skeletonData = binary.readSkeletonData(bytesToRead);
        if (originalBinaryVersion) {
          skeletonData.version = originalBinaryVersion;
        }
      }
    } else {
      const rawText =
        typeof bundle.skeletonData === 'string'
          ? bundle.skeletonData
          : new TextDecoder().decode(bundle.skeletonData);
      const jsonData = JSON.parse(rawText);
      const originalJsonVersion: string | undefined = jsonData?.skeleton?.spine;
      if (
        jsonData?.skeleton &&
        typeof jsonData.skeleton.spine === 'string' &&
        (jsonData.skeleton.spine === '3.8.75' ||
          (targetVersion !== '3.7' && !jsonData.skeleton.spine.startsWith(targetVersion)))
      ) {
        jsonData.skeleton.spine =
          targetVersion === '3.8' ? '3.8.76' : `${targetVersion}.0`;
      }
      const jsonParser = new rt.SkeletonJson(atlasLoader);
      skeletonData = jsonParser.readSkeletonData(jsonData);
      if (originalJsonVersion) {
        skeletonData.version = originalJsonVersion;
      }
    }

    if (options.isCancelled?.()) {
      throw new DOMException('Cancelled', 'AbortError');
    }

    spineObj = new rt.Spine(skeletonData) as unknown as AnySpineObj;
    spineObj.autoUpdate = false;
  } catch (err) {
    cleanupTextures();
    throw err;
  }

  if (options.isCancelled?.()) {
    try {
      spineObj.destroy({ children: true });
      atlas.dispose();
    } catch {
      // ignore
    }
    cleanupTextures();
    throw new DOMException('Cancelled', 'AbortError');
  }

  const pixiRenderer = new Renderer({
    view: canvas,
    width: Math.max(1, canvas.width),
    height: Math.max(1, canvas.height),
    resolution: 1,
    autoDensity: false,
    backgroundAlpha: 0,
    preserveDrawingBuffer: options.preserveDrawingBuffer ?? true,
    antialias: true,
  });

  // Size the Pixi renderer was last told about. pixiRenderer.width/height read the canvas element
  // itself, so they always match canvas.width/height once the caller has resized the canvas and can
  // not be used to detect a resize (the renderer would keep its old projection and crop/shift the image).
  let appliedWidth = Math.max(1, canvas.width);
  let appliedHeight = Math.max(1, canvas.height);

  const stage = new Container();
  const originGraphic = new Graphics();
  stage.addChild(spineObj);
  stage.addChild(originGraphic);

  let debugRenderer: SpineDebugRenderer | null = null;

  const skeleton = spineObj.skeleton;
  const state = spineObj.state;
  const stateData = spineObj.stateData;
  stateData.defaultMix = 0.2;

  const animations: SpineAnimationInfo[] = (skeletonData.animations || []).map(
    (a: { name: string; duration: number }) => ({
      name: a.name,
      duration: a.duration || 0,
    })
  );

  const skins: string[] = (skeletonData.skins || []).map((s: { name: string }) => s.name);

  if (animations.length > 0) {
    state.setAnimation(0, animations[0].name, true);
    spineObj.update(0);
  }

  const camera = {
    position: { x: 0, y: 120 },
    zoom: 1,
    viewportWidth: canvas.width,
    viewportHeight: canvas.height,
    update: () => {
      // Camera coordinates are applied directly in draw()
    },
  };

  const applySetupPose = () => {
    if (typeof skeleton.setToSetupPose === 'function') {
      skeleton.setToSetupPose();
    }
    if (typeof skeleton.updateWorldTransform === 'function') {
      skeleton.updateWorldTransform();
    }
  };

  const setSkin = (skinName: string | null) => {
    if (!skinName) {
      skeleton.setSkin(null);
    } else if (typeof skeleton.setSkinByName === 'function') {
      skeleton.setSkinByName(skinName);
    } else {
      const found = skeletonData.findSkin?.(skinName) ?? null;
      skeleton.setSkin(found);
    }
    if (typeof skeleton.setSlotsToSetupPose === 'function') {
      skeleton.setSlotsToSetupPose();
    }
    state.apply(skeleton);
    spineObj.update(0);
  };

  const setAnimation = (animName: string, loop: boolean, mixDuration = 0.2) => {
    stateData.defaultMix = mixDuration;
    state.setAnimation(0, animName, loop);
    spineObj.update(0);
  };

  const getCurrentTrack = () => {
    if (typeof state.getCurrent === 'function') {
      return state.getCurrent(0);
    }
    return state.tracks?.[0] ?? null;
  };

  const update = (delta: number) => {
    spineObj.update(delta);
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
    spineObj.update(0);
  };

  const getBounds = () => {
    // pixi-spine (Spine 3.7 – 4.1) only fills in a RegionAttachment's vertex offsets when it renders, so
    // skeleton.getBounds() sees empty geometry and the fallback below (the skeleton header size) is
    // usually wrong for VFX, which pushes the camera off the effect and crops it. The bounds of the
    // display objects pixi-spine actually builds are exact, so prefer those.
    try {
      const r = spineObj.getLocalBounds();
      if (
        r &&
        Number.isFinite(r.x) &&
        Number.isFinite(r.y) &&
        r.width > 0 &&
        r.height > 0
      ) {
        // pixi is y-down (settings.yDown), Spine bounds are y-up, so flip to the bottom edge.
        return { x: r.x, y: -(r.y + r.height), width: r.width, height: r.height };
      }
    } catch {
      // fall through to the skeleton based measurement
    }

    const offset = new Vector2();
    const size = new Vector2();
    if (typeof skeleton.getBounds === 'function') {
      skeleton.getBounds(offset, size, []);
    }
    const w = Number.isFinite(size.x) && size.x > 0 ? size.x : skeletonData.width || 300;
    const h = Number.isFinite(size.y) && size.y > 0 ? size.y : skeletonData.height || 300;
    const x = Number.isFinite(offset.x) ? offset.x : -w / 2;
    // @pixi-spine runs with settings.yDown = true, so pixiMinY = -spineMaxY.
    // Convert back to Spine Y-up bottom edge: y = -(offset.y + size.y)
    const y = Number.isFinite(offset.y) ? -(offset.y + h) : 0;
    return { x, y, width: w, height: h };
  };

  const draw = (
    bgRgba: [number, number, number, number] | null,
    debugOptions?: DebugOverlayOptions,
    originCrosshair = false
  ) => {
    const cw = Math.max(1, canvas.width);
    const ch = Math.max(1, canvas.height);
    if (appliedWidth !== cw || appliedHeight !== ch) {
      pixiRenderer.resize(cw, ch);
      appliedWidth = cw;
      appliedHeight = ch;
    }

    if (bgRgba) {
      const hex =
        ((Math.round(bgRgba[0] * 255) & 0xff) << 16) |
        ((Math.round(bgRgba[1] * 255) & 0xff) << 8) |
        (Math.round(bgRgba[2] * 255) & 0xff);
      pixiRenderer.background.color = hex;
      pixiRenderer.background.alpha = bgRgba[3];
    } else {
      pixiRenderer.background.alpha = 0;
    }

    const pixelScale = 1 / (camera.zoom || 1);
    spineObj.scale.set(pixelScale, pixelScale);
    spineObj.x = cw / 2 - camera.position.x * pixelScale;
    spineObj.y = ch / 2 + camera.position.y * pixelScale;

    const anyDebug = Boolean(
      debugOptions &&
        (debugOptions.bones ||
          debugOptions.regions ||
          debugOptions.meshes ||
          debugOptions.bounds)
    );

    if (anyDebug && debugOptions) {
      if (!debugRenderer) {
        debugRenderer = new SpineDebugRenderer();
      }
      if (spineObj.debug !== debugRenderer) {
        spineObj.debug = debugRenderer;
      }
      debugRenderer.drawBones = debugOptions.bones;
      debugRenderer.drawPaths = debugOptions.bones;
      debugRenderer.drawRegionAttachments = debugOptions.regions;
      debugRenderer.drawMeshHull = debugOptions.meshes;
      debugRenderer.drawMeshTriangles = debugOptions.meshes;
      debugRenderer.drawBoundingBoxes = debugOptions.bounds;
      debugRenderer.drawClipping = debugOptions.bounds;
      debugRenderer.renderDebug(spineObj);
    } else if (spineObj.debug) {
      spineObj.debug = null as unknown as SpineDebugRenderer;
    }

    originGraphic.clear();
    if (originCrosshair) {
      const ox = spineObj.x;
      const oy = spineObj.y;
      const arm = 24;
      originGraphic.lineStyle(1.5, 0xf77314, 0.85);
      originGraphic.moveTo(ox - arm, oy);
      originGraphic.lineTo(ox + arm, oy);
      originGraphic.moveTo(ox, oy - arm);
      originGraphic.lineTo(ox, oy + arm);
    }

    pixiRenderer.render(stage);
  };

  const dispose = () => {
    try {
      spineObj.debug = null as unknown as SpineDebugRenderer;
      spineObj.destroy({ children: true });
    } catch {
      // ignore
    }
    try {
      originGraphic.destroy();
      stage.destroy({ children: false });
    } catch {
      // ignore
    }
    try {
      atlas.dispose();
    } catch {
      // ignore
    }
    for (const bt of createdBaseTextures) {
      try {
        bt.destroy();
      } catch {
        // ignore
      }
    }
    try {
      pixiRenderer.destroy(false);
    } catch {
      // ignore
    }
  };

  return {
    runtime: rt,
    activeRuntimeVersion: targetVersion,
    fallbackNotice: options.fallbackNotice,
    canvas,
    gl: pixiRenderer.gl as WebGLRenderingContext,
    context: pixiRenderer,
    renderer: { camera },
    atlas,
    skeletonData,
    skeleton,
    state,
    stateData,
    textures: createdBaseTextures,
    animations,
    skins,
    bonesCount: skeletonData.bones?.length || 0,
    slotsCount: skeletonData.slots?.length || 0,
    spineVersion: skeletonData.version || bundle.detectedVersion || targetVersion,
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
