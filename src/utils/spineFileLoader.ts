import JSZip from 'jszip';
import { BinaryInput } from '@pixi-spine/base';
import type {
  SpineBundleFiles,
  WorkspaceFileItem,
  WorkspaceFileKind,
  WorkspaceFolderNode,
} from '../types/spine';

export interface RawVirtualFile {
  path: string;
  name: string;
  ext: string;
  size?: number;
  getText: () => Promise<string>;
  getArrayBuffer: () => Promise<ArrayBuffer>;
  getBlob: () => Promise<Blob>;
  getBlobUrl: () => Promise<string>;
}

export interface ParsedSkeletonCandidate {
  bundle: SpineBundleFiles;
}

const NAME_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function getExt(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.atlas.txt')) return '.atlas.txt';
  if (lower.endsWith('.skel.bytes')) return '.skel.bytes';
  const dot = lower.lastIndexOf('.');
  return dot >= 0 ? lower.slice(dot) : '';
}

function stripExt(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.atlas.txt')) return name.slice(0, -10);
  if (lower.endsWith('.skel.bytes')) return name.slice(0, -11);
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(0, dot) : name;
}

export function parseAtlasRequiredPages(atlasText: string): string[] {
  const pages: string[] = [];
  const lines = atlasText.split(/\r?\n/);
  let expectPage = true;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      expectPage = true;
      continue;
    }
    if (expectPage) {
      if (!line.includes(':')) {
        pages.push(line);
        expectPage = false;
      }
    }
  }
  return pages;
}

export function detectSpineVersionFromJson(jsonText: string): string {
  try {
    const parsed = JSON.parse(jsonText);
    if (parsed?.skeleton?.spine && typeof parsed.skeleton.spine === 'string') {
      return parsed.skeleton.spine;
    }
  } catch {
    // ignore
  }
  return '';
}

export function detectSpineVersionFromBinary(buffer: ArrayBuffer): string {
  const versionPattern = /^([234]\.\d+\.\d+(?:-[a-zA-Z0-9]+)?)/;
  try {
    const bytes = new Uint8Array(buffer);
    // 1. Spine 3.x header: hash (string) followed by version (string)
    try {
      const input3 = new BinaryInput(bytes);
      input3.readString();
      const v3 = input3.readString();
      if (v3 && versionPattern.test(v3)) {
        return v3;
      }
    } catch {
      // ignore
    }

    // 2. Spine 4.x header: lowHash (int32), highHash (int32), version (string)
    try {
      const input4 = new BinaryInput(bytes);
      input4.readInt32();
      input4.readInt32();
      const v4 = input4.readString();
      if (v4 && versionPattern.test(v4)) {
        return v4;
      }
    } catch {
      // ignore
    }

    // 3. Fallback byte scan
    const slice = new Uint8Array(buffer.slice(0, 192));
    const text = new TextDecoder('latin1').decode(slice);
    const match = text.match(/([234]\.\d+\.\d+(?:-[a-zA-Z0-9]+)?)/);
    if (match) return match[1];
  } catch {
    // ignore
  }
  return '';
}

async function readFileEntryRecursive(
  entry: FileSystemEntry,
  prefix = ''
): Promise<File[]> {
  if (entry.isFile) {
    return new Promise((resolve) => {
      (entry as FileSystemFileEntry).file(
        (file) => {
          Object.defineProperty(file, 'webkitRelativePath', {
            value: prefix ? `${prefix}/${file.name}` : file.name,
            configurable: true,
          });
          resolve([file]);
        },
        () => resolve([])
      );
    });
  }
  if (entry.isDirectory) {
    if (
      entry.name === '__MACOSX' ||
      entry.name === '.git' ||
      entry.name === 'node_modules'
    ) {
      return [];
    }
    const dirReader = (entry as FileSystemDirectoryEntry).createReader();
    const allEntries: FileSystemEntry[] = [];
    const readBatch = (): Promise<FileSystemEntry[]> =>
      new Promise((resolve) => {
        dirReader.readEntries(
          (entries) => resolve(entries),
          () => resolve([])
        );
      });

    let batch = await readBatch();
    while (batch.length > 0) {
      allEntries.push(...batch);
      batch = await readBatch();
    }

    const nested = await Promise.all(
      allEntries.map((child) =>
        readFileEntryRecursive(child, prefix ? `${prefix}/${entry.name}` : entry.name)
      )
    );
    return nested.flat();
  }
  return [];
}

export async function extractFilesFromDataTransfer(
  dataTransfer: DataTransfer
): Promise<File[]> {
  const items = Array.from(dataTransfer.items || []);
  const hasEntries = items.some((item) => typeof item.webkitGetAsEntry === 'function');
  if (hasEntries) {
    const collected: File[] = [];
    for (const item of items) {
      const entry = item.webkitGetAsEntry?.();
      if (entry) {
        const files = await readFileEntryRecursive(entry);
        collected.push(...files);
      }
    }
    if (collected.length > 0) return collected;
  }
  return Array.from(dataTransfer.files || []);
}

async function expandToVirtualFiles(inputFiles: File[]): Promise<RawVirtualFile[]> {
  const vFiles: RawVirtualFile[] = [];

  for (let i = 0; i < inputFiles.length; i += 1) {
    const file = inputFiles[i];
    const ext = getExt(file.name);
    if (ext === '.zip') {
      const buf = await file.arrayBuffer();
      const zip = await JSZip.loadAsync(buf);
      let zipCount = 0;
      for (const [zipPath, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        if (zipPath.includes('__MACOSX') || zipPath.split('/').pop()?.startsWith('._')) {
          continue;
        }
        const normZipPath = zipPath.replace(/\\/g, '/').replace(/^\/+/, '');
        const name = normZipPath.split('/').pop() || normZipPath;
        const entryExt = getExt(name);
        let cachedUrl: string | null = null;
        let urlPromise: Promise<string> | null = null;
        vFiles.push({
          path: normZipPath,
          name,
          ext: entryExt,
          getText: () => entry.async('string'),
          getArrayBuffer: () => entry.async('arraybuffer'),
          getBlob: () => entry.async('blob'),
          getBlobUrl: () => {
            if (cachedUrl) return Promise.resolve(cachedUrl);
            if (!urlPromise) {
              urlPromise = entry.async('blob').then((blob) => {
                cachedUrl = URL.createObjectURL(blob);
                return cachedUrl;
              });
            }
            return urlPromise;
          },
        });
        zipCount += 1;
        if (zipCount % 500 === 0) await yieldToMain();
      }
    } else {
      const relPath = (
        (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
      )
        .replace(/\\/g, '/')
        .replace(/^\/+/, '');
      if (
        relPath.includes('/__MACOSX/') ||
        relPath.includes('/.git/') ||
        relPath.includes('/node_modules/') ||
        file.name.startsWith('._')
      ) {
        continue;
      }
      let cachedUrl: string | null = null;
      vFiles.push({
        path: relPath,
        name: file.name,
        ext,
        size: file.size,
        getText: () => file.text(),
        getArrayBuffer: () => file.arrayBuffer(),
        getBlob: async () => file,
        getBlobUrl: async () => {
          if (!cachedUrl) {
            cachedUrl = URL.createObjectURL(file);
          }
          return cachedUrl;
        },
      });
      if (i > 0 && i % 600 === 0) {
        await yieldToMain();
      }
    }
  }

  return vFiles;
}

const IMAGE_EXTS = new Set(['.png', '.webp', '.jpg', '.jpeg']);

function parseSpineJsonFast(text: string): { isSpine: boolean; version: string } {
  // Fast signature check skips JSON.parse on non-Spine .json config/manifest files
  if (
    !text.includes('"skeleton"') &&
    !text.includes('"bones"') &&
    !text.includes('"animations"')
  ) {
    return { isSpine: false, version: '' };
  }
  try {
    const obj = JSON.parse(text);
    const isSpine = Boolean(
      obj && typeof obj === 'object' && (obj.skeleton || obj.bones || obj.animations)
    );
    const version =
      isSpine && typeof obj?.skeleton?.spine === 'string' ? obj.skeleton.spine : '';
    return { isSpine, version };
  } catch {
    return { isSpine: false, version: '' };
  }
}

function getDir(filePath: string): string {
  const norm = filePath.replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(0, idx) : '';
}

const KIND_ORDER: Record<WorkspaceFileKind, number> = {
  'spine-binary': 0,
  'spine-json': 1,
  atlas: 2,
  image: 3,
  other: 4,
};

function sortTreeRecursive(node: WorkspaceFolderNode): void {
  node.folders.sort((a, b) => NAME_COLLATOR.compare(a.name, b.name));
  node.files.sort((a, b) => {
    const kDiff = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    if (kDiff !== 0) return kDiff;
    return NAME_COLLATOR.compare(a.name, b.name);
  });
  let skelCount = node.files.filter((f) => Boolean(f.bundleId)).length;
  let totalCount = node.files.length;
  for (const sub of node.folders) {
    sortTreeRecursive(sub);
    skelCount += sub.skeletonCount;
    totalCount += sub.totalFileCount;
  }
  node.skeletonCount = skelCount;
  node.totalFileCount = totalCount;
}

export function createEmptyWorkspaceTree(): WorkspaceFolderNode {
  return {
    id: 'workspace-root',
    name: 'Project Root',
    path: '',
    folders: [],
    files: [],
    skeletonCount: 0,
    totalFileCount: 0,
  };
}

interface IndexedImageEntry {
  normPath: string;
  dir: string;
  baseName: string;
  file: RawVirtualFile;
}

/** Folder tree of every file. Skeleton files get their bundle when it is known (bundleByPath). */
async function buildFileTree(
  vFiles: RawVirtualFile[],
  validJsonPathSet: Set<string>,
  bundleByPath: Map<string, SpineBundleFiles>
): Promise<WorkspaceFolderNode> {
  const rootTree: WorkspaceFolderNode = {
    id: 'workspace-root',
    name: 'Project Root',
    path: '',
    folders: [],
    files: [],
    skeletonCount: 0,
    totalFileCount: 0,
  };
  const folderLookup = new Map<string, WorkspaceFolderNode>();
  folderLookup.set('', rootTree);

  const ensureFolder = (folderPath: string): WorkspaceFolderNode => {
    if (!folderPath) return rootTree;
    const existing = folderLookup.get(folderPath);
    if (existing) return existing;

    const parts = folderPath.split('/').filter(Boolean);
    let currentPath = '';
    let parent = rootTree;
    for (const part of parts) {
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      let node = folderLookup.get(currentPath);
      if (!node) {
        node = {
          id: `dir-${currentPath}`,
          name: part,
          path: currentPath,
          folders: [],
          files: [],
          skeletonCount: 0,
          totalFileCount: 0,
        };
        folderLookup.set(currentPath, node);
        parent.folders.push(node);
      }
      parent = node;
    }
    return parent;
  };

  for (let i = 0; i < vFiles.length; i += 1) {
    const vf = vFiles[i];
    const baseLower = vf.name.toLowerCase();
    if (baseLower === '.ds_store' || baseLower === 'thumbs.db') continue;

    const folderPath = getDir(vf.path);
    const parentNode = ensureFolder(folderPath);
    const matchedBundle = bundleByPath.get(vf.path);

    let kind: WorkspaceFileKind = 'other';
    if (vf.ext === '.skel' || vf.ext === '.skel.bytes') {
      kind = 'spine-binary';
    } else if (validJsonPathSet.has(vf.path)) {
      kind = 'spine-json';
    } else if (vf.ext === '.atlas' || vf.ext === '.atlas.txt') {
      kind = 'atlas';
    } else if (IMAGE_EXTS.has(vf.ext)) {
      kind = 'image';
    }

    const canPreviewText =
      kind === 'atlas' ||
      kind === 'spine-json' ||
      vf.ext === '.json' ||
      vf.ext === '.txt' ||
      vf.ext === '.manifest' ||
      vf.ext === '.md';

    parentNode.files.push({
      id: `file-${vf.path}`,
      name: vf.name,
      path: vf.path,
      folderPath,
      ext: vf.ext,
      kind,
      size: vf.size,
      bundleId: matchedBundle?.id,
      detectedVersion: matchedBundle?.detectedVersion,
      hasMissingTextures: matchedBundle ? matchedBundle.missingPages.length > 0 : false,
      getUrl: kind === 'image' ? vf.getBlobUrl : undefined,
      getBlob: vf.getBlob,
      getTextPreview: canPreviewText ? vf.getText : undefined,
    });

    if (i > 0 && i % 1500 === 0) {
      await yieldToMain();
    }
  }

  sortTreeRecursive(rootTree);
  return rootTree;
}

export interface ParseProgressOptions {
  /** Skeleton files checked so far / to check, and the one being read. */
  onProgress?: (done: number, total: number, current: string) => void;
  /** Return true to stop reading more skeletons; what was read so far is kept. */
  shouldStop?: () => boolean;
  /**
   * Called once the files are listed, before the (slow) skeleton reading: a tree of every folder,
   * image and PNG sequence, without skeletons yet, so the explorer can show them right away.
   */
  onPreviewTree?: (tree: WorkspaceFolderNode) => void;
}

export async function parseSpineFilesInput(inputFiles: File[], opts: ParseProgressOptions = {}): Promise<{
  bundles: SpineBundleFiles[];
  tree: WorkspaceFolderNode;
  warnings: string[];
}> {
  const vFiles = await expandToVirtualFiles(inputFiles);
  const warnings: string[] = [];

  const atlasFiles: RawVirtualFile[] = [];
  const skelBinaryFiles: RawVirtualFile[] = [];
  const jsonFiles: RawVirtualFile[] = [];
  const imageFiles: RawVirtualFile[] = [];

  for (const vf of vFiles) {
    if (vf.ext === '.atlas' || vf.ext === '.atlas.txt') {
      atlasFiles.push(vf);
    } else if (vf.ext === '.skel' || vf.ext === '.skel.bytes') {
      skelBinaryFiles.push(vf);
    } else if (vf.ext === '.json') {
      jsonFiles.push(vf);
    } else if (IMAGE_EXTS.has(vf.ext)) {
      imageFiles.push(vf);
    }
  }

  if (opts.onPreviewTree && jsonFiles.length > 0) {
    opts.onPreviewTree(await buildFileTree(vFiles, new Set(), new Map()));
  }

  // Concurrent batched JSON skeleton detection (avoids serial await freeze)
  const validJsonSkeletons: Array<{ file: RawVirtualFile; text: string; version: string }> = [];
  const validJsonPathSet = new Set<string>();
  const JSON_BATCH = 20;
  for (let i = 0; i < jsonFiles.length; i += JSON_BATCH) {
    if (opts.shouldStop?.()) break;
    const slice = jsonFiles.slice(i, i + JSON_BATCH);
    opts.onProgress?.(i, jsonFiles.length, slice[0].path);
    const results = await Promise.all(
      slice.map(async (jf) => {
        try {
          const text = await jf.getText();
          const parsed = parseSpineJsonFast(text);
          if (parsed.isSpine) {
            return { file: jf, text, version: parsed.version };
          }
        } catch {
          // ignore unreadable json
        }
        return null;
      })
    );
    for (const item of results) {
      if (item) {
        validJsonPathSet.add(item.file.path);
        validJsonSkeletons.push(item);
      }
    }
    if (jsonFiles.length > JSON_BATCH) await yieldToMain();
  }
  opts.onProgress?.(jsonFiles.length, jsonFiles.length, '');

  // O(1) image indexes WITHOUT eagerly allocating Blob URLs for thousands of unrelated PNGs
  const imageByNormPath = new Map<string, IndexedImageEntry>();
  const imagesByDir = new Map<string, IndexedImageEntry[]>();
  const imagesByBaseName = new Map<string, IndexedImageEntry[]>();

  for (let i = 0; i < imageFiles.length; i += 1) {
    const imgFile = imageFiles[i];
    const normPath = imgFile.path.replace(/\\/g, '/').toLowerCase();
    const baseName = imgFile.name.toLowerCase();
    const dir = getDir(normPath);
    const entry: IndexedImageEntry = {
      normPath,
      dir,
      baseName,
      file: imgFile,
    };
    imageByNormPath.set(normPath, entry);

    const dirList = imagesByDir.get(dir);
    if (dirList) dirList.push(entry);
    else imagesByDir.set(dir, [entry]);

    const baseList = imagesByBaseName.get(baseName);
    if (baseList) baseList.push(entry);
    else imagesByBaseName.set(baseName, [entry]);
  }

  // Only resolve Blob URLs for the exact atlas pages (and local skeleton/atlas dir images)
  // needed by each Spine bundle — NEVER clone all global images into every bundle!
  const buildScopedTextures = async (
    skelPath: string,
    atlasPath: string,
    requiredPages: string[]
  ): Promise<{
    textures: SpineBundleFiles['textures'];
    missingPages: string[];
  }> => {
    const skelDir = getDir(skelPath.toLowerCase());
    const atlasDir = getDir(atlasPath.toLowerCase());
    const scoped: SpineBundleFiles['textures'] = {};
    const missingPages: string[] = [];

    for (const page of requiredPages) {
      const pLower = page.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
      const pBase = pLower.split('/').pop() || pLower;

      const candidatePaths = [
        atlasDir ? `${atlasDir}/${pLower}` : pLower,
        skelDir ? `${skelDir}/${pLower}` : pLower,
        atlasDir ? `${atlasDir}/${pBase}` : pBase,
        skelDir ? `${skelDir}/${pBase}` : pBase,
        pLower,
      ];

      let resolved: IndexedImageEntry | undefined;
      for (const cp of candidatePaths) {
        const hit = imageByNormPath.get(cp);
        if (hit) {
          resolved = hit;
          break;
        }
      }

      if (!resolved) {
        const baseMatches = imagesByBaseName.get(pBase);
        if (baseMatches && baseMatches.length > 0) {
          resolved =
            baseMatches.find((m) => m.dir === atlasDir || m.dir === skelDir) ||
            (atlasDir
              ? baseMatches.find(
                  (m) =>
                    m.dir.startsWith(`${atlasDir}/`) || atlasDir.startsWith(`${m.dir}/`)
                )
              : undefined) ||
            baseMatches[0];
        }
      }

      if (resolved) {
        const url = await resolved.file.getBlobUrl();
        const texEntry = { url, fileName: resolved.file.name };
        scoped[pLower] = texEntry;
        scoped[pBase] = texEntry;
        scoped[resolved.normPath] = texEntry;
      } else {
        missingPages.push(page);
      }
    }

    // Fallback if an atlas declared 0 pages or only referenced relative dir assets
    if (requiredPages.length === 0) {
      const localImages = imagesByDir.get(atlasDir) || imagesByDir.get(skelDir) || [];
      for (const img of localImages.slice(0, 16)) {
        const url = await img.file.getBlobUrl();
        scoped[img.baseName] = { url, fileName: img.file.name };
      }
    }

    return { textures: scoped, missingPages };
  };

  // Index and read atlas files concurrently
  const atlasCache = new Map<RawVirtualFile, string>();
  const atlasByDir = new Map<string, RawVirtualFile[]>();
  const atlasByBase = new Map<string, RawVirtualFile[]>();

  for (const af of atlasFiles) {
    const dir = getDir(af.path).toLowerCase();
    const base = stripExt(af.name).toLowerCase();
    const dl = atlasByDir.get(dir);
    if (dl) dl.push(af);
    else atlasByDir.set(dir, [af]);
    const bl = atlasByBase.get(base);
    if (bl) bl.push(af);
    else atlasByBase.set(base, [af]);
  }

  const ATLAS_BATCH = 24;
  for (let i = 0; i < atlasFiles.length; i += ATLAS_BATCH) {
    const slice = atlasFiles.slice(i, i + ATLAS_BATCH);
    await Promise.all(
      slice.map(async (af) => {
        try {
          atlasCache.set(af, await af.getText());
        } catch {
          atlasCache.set(af, '');
        }
      })
    );
  }

  const pickAtlasForSkeleton = (skelFile: RawVirtualFile): RawVirtualFile | null => {
    if (atlasFiles.length === 0) return null;
    if (atlasFiles.length === 1) return atlasFiles[0];

    const skelDir = getDir(skelFile.path).toLowerCase();
    const skelBase = stripExt(skelFile.name).toLowerCase();

    // 1. Same directory + same base name
    const sameDirList = atlasByDir.get(skelDir);
    if (sameDirList && sameDirList.length > 0) {
      const exact = sameDirList.find((af) => stripExt(af.name).toLowerCase() === skelBase);
      return exact || sameDirList[0];
    }

    // 2. Ancestor or child directory
    if (skelDir) {
      const bySubtree = atlasFiles
        .filter((af) => {
          const afDir = getDir(af.path).toLowerCase();
          if (!afDir) return false;
          return skelDir.startsWith(`${afDir}/`) || afDir.startsWith(`${skelDir}/`);
        })
        .sort((a, b) => getDir(b.path).length - getDir(a.path).length)[0];
      if (bySubtree) return bySubtree;
    }

    // 3. Same base name anywhere
    const sameBaseList = atlasByBase.get(skelBase);
    if (sameBaseList && sameBaseList.length > 0) {
      return sameBaseList[0];
    }

    return atlasFiles[0];
  };

  const bundles: SpineBundleFiles[] = [];
  const bundleByPath = new Map<string, SpineBundleFiles>();

  // Process binary skeletons in batches
  const SKEL_BATCH = 16;
  for (let i = 0; i < skelBinaryFiles.length; i += SKEL_BATCH) {
    const slice = skelBinaryFiles.slice(i, i + SKEL_BATCH);
    const built = await Promise.all(
      slice.map(async (skelFile) => {
        const atlasFile = pickAtlasForSkeleton(skelFile);
        if (!atlasFile) {
          warnings.push(`Missing .atlas file for ${skelFile.name}`);
          return null;
        }
        const atlasText = atlasCache.get(atlasFile) || '';
        const buf = await skelFile.getArrayBuffer();
        const requiredPages = parseAtlasRequiredPages(atlasText);
        const { textures: scopedTextures, missingPages } = await buildScopedTextures(
          skelFile.path,
          atlasFile.path,
          requiredPages
        );

        const bundle: SpineBundleFiles = {
          id: `${skelFile.name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: stripExt(skelFile.name),
          skeletonFileName: skelFile.name,
          sourcePath: skelFile.path,
          folderPath: getDir(skelFile.path),
          isBinary: true,
          skeletonData: buf,
          atlasFileName: atlasFile.name,
          atlasText,
          textures: scopedTextures,
          requiredPages,
          missingPages,
          detectedVersion: detectSpineVersionFromBinary(buf),
        };
        return bundle;
      })
    );
    for (const bundle of built) {
      if (bundle) {
        bundles.push(bundle);
        if (bundle.sourcePath) bundleByPath.set(bundle.sourcePath, bundle);
      }
    }
    if (skelBinaryFiles.length > SKEL_BATCH) await yieldToMain();
  }

  for (let i = 0; i < validJsonSkeletons.length; i += SKEL_BATCH) {
    const slice = validJsonSkeletons.slice(i, i + SKEL_BATCH);
    const built = await Promise.all(
      slice.map(async (item) => {
        const atlasFile = pickAtlasForSkeleton(item.file);
        if (!atlasFile) {
          warnings.push(`Missing .atlas file for ${item.file.name}`);
          return null;
        }
        const atlasText = atlasCache.get(atlasFile) || '';
        const requiredPages = parseAtlasRequiredPages(atlasText);
        const { textures: scopedTextures, missingPages } = await buildScopedTextures(
          item.file.path,
          atlasFile.path,
          requiredPages
        );

        const bundle: SpineBundleFiles = {
          id: `${item.file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: stripExt(item.file.name),
          skeletonFileName: item.file.name,
          sourcePath: item.file.path,
          folderPath: getDir(item.file.path),
          isBinary: false,
          skeletonData: item.text,
          atlasFileName: atlasFile.name,
          atlasText,
          textures: scopedTextures,
          requiredPages,
          missingPages,
          detectedVersion: item.version,
        };
        return bundle;
      })
    );
    for (const bundle of built) {
      if (bundle) {
        bundles.push(bundle);
        if (bundle.sourcePath) bundleByPath.set(bundle.sourcePath, bundle);
      }
    }
    if (validJsonSkeletons.length > SKEL_BATCH) await yieldToMain();
  }

  // Sort bundles deterministically
  bundles.sort((a, b) =>
    NAME_COLLATOR.compare(a.sourcePath || a.name, b.sourcePath || b.name)
  );

  const rootTree = await buildFileTree(vFiles, validJsonPathSet, bundleByPath);

  if (bundles.length === 0 && warnings.length === 0) {
    if (atlasFiles.length === 0 && (skelBinaryFiles.length > 0 || validJsonSkeletons.length > 0)) {
      warnings.push('Missing accompanying .atlas file for skeleton.');
    } else if (skelBinaryFiles.length === 0 && validJsonSkeletons.length === 0) {
      warnings.push(
        'No valid Spine 2D skeleton (.json or .skel) found. Select matching .json/.skel + .atlas + .png files, a folder, or a .zip archive.'
      );
    }
  }

  return { bundles, tree: rootTree, warnings };
}
