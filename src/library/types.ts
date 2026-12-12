export type LibraryKind = 'vfx' | 'animation';

/** One rendered thumbnail (animation + skin) stored as a WebM inside `<spine folder>/_thumbs/`. */
export interface ThumbEntry {
  animation: string;
  /** Skin name used for the render ('default' when the skeleton has no named skin). */
  skin: string;
  /** File name inside the `_thumbs` folder. */
  file: string;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  bytes: number;
  renderedAt: number;
  /** lastModified of the skeleton file when the thumbnail was rendered (used for stale detection). */
  sourceModified: number;
}

/** Thumbnails of one skeleton file, with a stable asset id that survives renaming/moving the folder. */
export interface ThumbAssetMeta {
  assetId: string;
  skeletonFile: string;
  thumbs: ThumbEntry[];
}

/** `_thumbs/meta.json` – normally one asset, several if a folder holds multiple skeleton files. */
export interface ThumbMeta {
  version: 1;
  assets: ThumbAssetMeta[];
}

/** An animation + skin ticked in JSON Preview to be rendered as a thumbnail. */
export interface RenderMark {
  /** Unique key: bundleKey::skin::animation */
  key: string;
  /** folderPath/skeletonFileName – stable across sessions, unlike bundle.id */
  bundleKey: string;
  bundleName: string;
  folderPath: string;
  skeletonFileName: string;
  animation: string;
  skin: string;
}

export type RenderStatus = 'pending' | 'rendering' | 'done' | 'stale' | 'error' | 'unavailable';

/** A skeleton with thumbnails found while scanning a library root. */
export interface LibraryAsset extends ThumbAssetMeta {
  /** Path segments from the library root to the spine folder (empty for the root itself). */
  relPath: string[];
  dir: FileSystemDirectoryHandle;
}

/** One card in the library grid. */
export interface LibraryItem {
  /** Stable id used for tags: assetId::skin::animation */
  id: string;
  asset: LibraryAsset;
  entry: ThumbEntry;
  /** Display name, e.g. "Fire_Hit / idle" */
  label: string;
}

export interface LibraryTag {
  id: string;
  name: string;
  /** Hex colour of the tag chip (optional for tags created before colours existed). */
  color?: string;
  /** Id of the tag folder (LibraryData.tagGroups) the tag sits in; none = top level. */
  group?: string;
  /** Set by tools/vfx_sort.py on the tags it manages; kept as-is by the app. */
  key?: string;
}

/** A folder in the Tag column. Folders only group tags: items are tagged with the tags inside, never the folder. */
export interface LibraryTagGroup {
  id: string;
  name: string;
  color?: string;
  key?: string;
}

export const TAG_COLORS = [
  '#F97316',
  '#EF4444',
  '#F59E0B',
  '#EAB308',
  '#84CC16',
  '#4ADE80',
  '#14B8A6',
  '#38BDF8',
  '#3B82F6',
  '#8B5CF6',
  '#C084FC',
  '#EC4899',
];

/** `<root>/_library/library.json` */
export interface LibraryData {
  version: 1;
  tags: LibraryTag[];
  /** Folders of the Tag column, in display order. */
  tagGroups?: LibraryTagGroup[];
  /** item id -> tag ids */
  items: Record<string, string[]>;
  /** item id -> display name chosen by the user (double-click rename). Files on disk are never renamed. */
  labels?: Record<string, string>;
  /** PNG sequence id -> frame count, to find a tagged sequence again after it was moved in Explorer. */
  seqFrames?: Record<string, number>;
}

/** Stable key of a loaded bundle (bundle.id changes every session). */
export function getBundleKey(bundle: {
  folderPath?: string;
  skeletonFileName: string;
}): string {
  return `${bundle.folderPath ?? ''}/${bundle.skeletonFileName}`;
}

export function makeMarkKey(bundleKey: string, skin: string, animation: string): string {
  return `${bundleKey}::${skin}::${animation}`;
}

export function makeItemId(assetId: string, skin: string, animation: string): string {
  return `${assetId}::${skin}::${animation}`;
}

/** A PNG/WebP image sequence found in the library root (shown next to the spine thumbnails). */
export interface SeqItem {
  kind: 'seq';
  /** Stable id used for tags: seq::<folderPath>::<name>::<ext> */
  id: string;
  seq: import('../vfxStudio/types/vfx').VfxSequence;
  relPath: string[];
  label: string;
}

export type AnyItem = LibraryItem | SeqItem;

export function isSeqItem(it: AnyItem): it is SeqItem {
  return (it as SeqItem).kind === 'seq';
}
