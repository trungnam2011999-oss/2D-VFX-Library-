/**
 * One shared library for every folder the app opens.
 *
 * - Tags, tag folders and which item has which tag live in ONE file: `<project>/library-data/library.json`
 *   (read and written by the Electron main process, or by the Vite dev server for the browser preview).
 * - Each pack folder (a big folder of VFX) has `_library/vfx-meta.json`: its id and, for every sorted item in it,
 *   the tags by name ("Folder/Tag"). When the library opens a folder it reads these files, so items sorted
 *   elsewhere (or a pack copied from another machine) show up with their tags. The app rewrites them on every save.
 *
 * Ids: spine items use the asset id from `_thumbs/meta.json` (a UUID, the same from any root). PNG sequence ids
 * hold their folder path, which depends on the opened root, so the shared file stores them relative to their pack:
 * `seq::@<packId>/<path in pack>::<name>::<ext>`. In memory the app keeps root-relative ids, as before.
 */
import { getNative } from './native';
import { isMultiRoot } from './packSet';
import { LIBRARY_DIR, LIBRARY_FILE, readJson, writeBlob } from './thumbFs';
import type { LibraryData, LibraryKind, LibraryTag, LibraryTagGroup } from './types';
import { TAG_COLORS } from './types';

export const PACK_META_FILE = 'vfx-meta.json';
const LEGACY_DONE_FILE = 'library.pre-shared.json';
const SKIP = new Set(['_library', '_thumbs', '__MACOSX', 'node_modules']);

interface PackMeta {
  version: 1;
  packId: string;
  name?: string;
  /** item id inside the pack -> "Folder/Tag" names */
  items: Record<string, string[]>;
  labels?: Record<string, string>;
}

interface Pack {
  /** folder path from the opened root ('' = the root itself) */
  rel: string;
  dir: FileSystemDirectoryHandle;
  meta: PackMeta;
  /** last text written or read, to skip unchanged files */
  written: string;
  isNew: boolean;
}

export interface Backend {
  where: string;
  read(kind: LibraryKind): Promise<string | null>;
  write(kind: LibraryKind, text: string): Promise<void>;
}

const EMPTY = (): LibraryData => ({ version: 1, tags: [], items: {}, labels: {} });

let backendPromise: Promise<Backend | null> | null = null;

/** Forget the cached backend (the shared file moved: Library folder changed). */
export function resetBackend(): void {
  backendPromise = null;
}

/** The shared store, or null (plain static page / tests): then each root keeps its own _library/library.json. */
export function getBackend(): Promise<Backend | null> {
  if (backendPromise) return backendPromise;
  backendPromise = (async () => {
    const q = new URLSearchParams(window.location.search);
    if (q.get('testRoot') && !q.get('sharedTest')) return null;
    const native = getNative();
    if (native?.libraryRead && native.libraryWrite) {
      const where = (await native.libraryPath?.()) ?? 'library-data/library.json';
      return {
        where,
        read: (kind) => native.libraryRead!(kind),
        write: async (kind, text) => {
          await native.libraryWrite!(kind, text);
        },
      };
    }
    try {
      const r = await fetch('./api/library?kind=vfx', { cache: 'no-store' });
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return null;
      const j = (await r.json()) as { path?: string };
      if (!j.path) return null;
      return {
        where: j.path,
        read: async (kind) => {
          const res = await fetch(`./api/library?kind=${kind}`, { cache: 'no-store' });
          const body = (await res.json()) as { text: string | null };
          return body.text;
        },
        write: async (kind, text) => {
          const res = await fetch(`./api/library?kind=${kind}`, { method: 'PUT', body: text });
          if (!res.ok) throw new Error(await res.text());
        },
      };
    } catch {
      return null;
    }
  })();
  return backendPromise;
}

function parseData(text: string | null): LibraryData {
  if (!text) return EMPTY();
  try {
    const d = JSON.parse(text) as LibraryData;
    if (d && d.version === 1 && Array.isArray(d.tags) && d.items) return { ...d, labels: d.labels ?? {} };
  } catch {
    /* fall through */
  }
  return EMPTY();
}

async function readPackMeta(dir: FileSystemDirectoryHandle): Promise<{ meta: PackMeta; text: string } | null> {
  try {
    const lib = await dir.getDirectoryHandle(LIBRARY_DIR);
    const meta = await readJson<PackMeta>(lib, PACK_META_FILE);
    if (meta && meta.version === 1 && typeof meta.packId === 'string' && meta.items) {
      return { meta, text: JSON.stringify(meta, null, 1) };
    }
  } catch {
    /* no meta */
  }
  return null;
}

async function subDirs(dir: FileSystemDirectoryHandle): Promise<FileSystemDirectoryHandle[]> {
  const out: FileSystemDirectoryHandle[] = [];
  const it = (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values();
  for await (const h of it) {
    if (h.kind === 'directory' && !SKIP.has(h.name) && !h.name.startsWith('.')) out.push(h as FileSystemDirectoryHandle);
  }
  return out;
}

/** Pack folders: the root and folders up to four levels down that have _library/vfx-meta.json. */
async function discoverPacks(root: FileSystemDirectoryHandle): Promise<Pack[]> {
  const packs: Pack[] = [];
  const visit = async (dir: FileSystemDirectoryHandle, rel: string, depth: number) => {
    const m = await readPackMeta(dir);
    if (m) packs.push({ rel, dir, meta: m.meta, written: m.text, isNew: false });
    // skeleton folders (with _thumbs) hold no packs
    if (depth >= 4 || (await dir.getDirectoryHandle('_thumbs').then(() => true, () => false))) return;
    const kids = await subDirs(dir).catch(() => []);
    await Promise.all(kids.map((k) => visit(k, rel ? `${rel}/${k.name}` : k.name, depth + 1)));
  };
  await visit(root, '', 0);
  return packs;
}

const tagRef = (data: LibraryData, tagId: string): string | null => {
  const t = data.tags.find((x) => x.id === tagId);
  if (!t) return null;
  const g = t.group ? (data.tagGroups ?? []).find((x) => x.id === t.group) : undefined;
  return g ? `${g.name}/${t.name}` : t.name;
};

/** Tag id for a "Folder/Tag" name, creating the folder and the tag when they do not exist. */
function resolveRef(data: LibraryData, ref: string): string {
  const slash = ref.indexOf('/');
  const gName = slash >= 0 ? ref.slice(0, slash) : null;
  const tName = slash >= 0 ? ref.slice(slash + 1) : ref;
  let group: LibraryTagGroup | undefined;
  if (gName) {
    data.tagGroups = data.tagGroups ?? [];
    group = data.tagGroups.find((g) => g.name.toLowerCase() === gName.toLowerCase());
    if (!group) {
      group = { id: crypto.randomUUID(), name: gName, color: TAG_COLORS[data.tagGroups.length % TAG_COLORS.length] };
      data.tagGroups.push(group);
    }
  }
  const same = (t: LibraryTag) => t.name.toLowerCase() === tName.toLowerCase();
  let tag = data.tags.find((t) => same(t) && (t.group ?? null) === (group?.id ?? null)) ?? data.tags.find(same);
  if (!tag) {
    tag = { id: crypto.randomUUID(), name: tName, color: group?.color ?? TAG_COLORS[data.tags.length % TAG_COLORS.length] };
    if (group) tag.group = group.id;
    data.tags.push(tag);
  }
  return tag.id;
}

const isSeq = (id: string) => id.startsWith('seq::');

/** seq::<folder>::<name>::<ext> -> folder */
const seqFolder = (id: string) => id.split('::')[1] ?? '';

const within = (folder: string, rel: string) => rel === '' || folder === rel || folder.startsWith(`${rel}/`);

export interface ItemLocator {
  /** folder path from the root of a scanned item id, or null when the item is not known (yet) */
  folderOf(id: string): string | null;
}

export class SharedLibrary {
  private packs: Pack[] = [];

  private constructor(
    readonly backend: Backend,
    readonly kind: LibraryKind,
    private readonly root: FileSystemDirectoryHandle
  ) {}

  get where() {
    return this.backend.where;
  }

  /** Loads the shared library for this root: ids translated to the root, tags from pack metas and old files merged in. */
  static async open(
    backend: Backend,
    kind: LibraryKind,
    root: FileSystemDirectoryHandle
  ): Promise<{ lib: SharedLibrary; data: LibraryData; imported: number }> {
    const lib = new SharedLibrary(backend, kind, root);
    const [text, packs] = await Promise.all([backend.read(kind), discoverPacks(root)]);
    lib.packs = packs;
    const data = lib.toLocal(parseData(text));
    let imported = 0;
    // pack metas: items the shared file does not know yet
    for (const p of packs) {
      for (const [rid, refs] of Object.entries(p.meta.items)) {
        const id = lib.packToLocal(p, rid);
        if (data.items[id]?.length || !refs.length) continue;
        data.items[id] = [...new Set(refs.map((r) => resolveRef(data, r)))];
        imported++;
      }
      for (const [rid, name] of Object.entries(p.meta.labels ?? {})) {
        const id = lib.packToLocal(p, rid);
        if (!data.labels![id]) data.labels![id] = name;
      }
    }
    // an old per-folder library.json at the root: merged once, then renamed
    try {
      const dir = await root.getDirectoryHandle(LIBRARY_DIR);
      const old = await readJson<LibraryData>(dir, LIBRARY_FILE);
      if (old && old.version === 1 && Array.isArray(old.tags) && old.items) {
        for (const [id, tagIds] of Object.entries(old.items)) {
          if (data.items[id]?.length) continue;
          const refs = tagIds.map((t) => tagRef(old, t)).filter((r): r is string => !!r);
          if (!refs.length) continue;
          data.items[id] = [...new Set(refs.map((r) => resolveRef(data, r)))];
          imported++;
        }
        for (const [id, name] of Object.entries(old.labels ?? {})) if (!data.labels![id]) data.labels![id] = name;
        await lib.save(data, { folderOf: () => null });
        const raw = await (await (await dir.getFileHandle(LIBRARY_FILE)).getFile()).text();
        await writeBlob(dir, LEGACY_DONE_FILE, raw);
        await dir.removeEntry(LIBRARY_FILE);
      }
    } catch {
      /* no old file */
    }
    return { lib, data, imported };
  }

  private packOf(folder: string): Pack | null {
    let best: Pack | null = null;
    for (const p of this.packs) if (within(folder, p.rel) && (!best || p.rel.length > best.rel.length)) best = p;
    return best;
  }

  private packToLocal(p: Pack, rid: string): string {
    if (!isSeq(rid)) return rid;
    const parts = rid.split('::');
    const inner = parts[1] ?? '';
    parts[1] = p.rel && inner ? `${p.rel}/${inner}` : p.rel || inner;
    return parts.join('::');
  }

  private localToPack(p: Pack, id: string): string {
    if (!isSeq(id)) return id;
    const parts = id.split('::');
    const f = parts[1] ?? '';
    parts[1] = p.rel === '' ? f : f === p.rel ? '' : f.slice(p.rel.length + 1);
    return parts.join('::');
  }

  /** shared id -> root id (seq ids of packs under this root only) */
  private idToLocal(id: string): string {
    if (!id.startsWith('seq::@')) return id;
    const parts = id.split('::');
    const at = parts[1].slice(1);
    const slash = at.indexOf('/');
    const packId = slash >= 0 ? at.slice(0, slash) : at;
    const p = this.packs.find((x) => x.meta.packId === packId);
    if (!p) return id;
    parts[1] = slash >= 0 ? at.slice(slash + 1) : '';
    return this.packToLocal(p, parts.join('::'));
  }

  /** root id -> shared id; a sequence outside every pack makes the opened folder a pack. */
  private idToShared(id: string): string {
    if (!isSeq(id) || id.startsWith('seq::@')) return id;
    const folder = seqFolder(id);
    const p = this.packOf(folder) ?? this.newPack(folder);
    const inner = this.localToPack(p, id).split('::');
    inner[1] = `@${p.meta.packId}${inner[1] ? `/${inner[1]}` : ''}`;
    return inner.join('::');
  }

  /**
   * The opened folder becomes a pack when items are outside every pack (never a skeleton folder inside it:
   * opening a part of a bigger pack must not leave a meta in each of its folders). With several imported
   * packs the opened root is not a real folder: the imported pack (top-level folder) holding the item does.
   */
  private newPack(folder: string): Pack {
    const rel = isMultiRoot(this.root) ? (folder.split('/')[0] ?? '') : '';
    const have = this.packs.find((x) => x.rel === rel);
    if (have) return have;
    const name = rel ? rel : this.root.name;
    const p: Pack = {
      rel,
      dir: this.root,
      meta: { version: 1, packId: crypto.randomUUID(), name, items: {}, labels: {} },
      written: '',
      isNew: true,
    };
    this.packs.push(p);
    return p;
  }

  /** Packs found under the opened root (path from the root, pack name, tagged items in its meta). */
  packList(): Array<{ rel: string; name: string; packId: string }> {
    return this.packs.map((p) => ({ rel: p.rel, name: p.meta.name ?? p.dir.name, packId: p.meta.packId }));
  }

  private mapIds(data: LibraryData, f: (id: string) => string): LibraryData {
    const items: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(data.items)) items[f(k)] = v;
    const labels: Record<string, string> = {};
    for (const [k, v] of Object.entries(data.labels ?? {})) labels[f(k)] = v;
    const seqFrames: Record<string, number> = {};
    for (const [k, v] of Object.entries(data.seqFrames ?? {})) seqFrames[f(k)] = v;
    return { ...data, items, labels, seqFrames };
  }

  private toLocal(data: LibraryData) {
    return this.mapIds(data, (id) => this.idToLocal(id));
  }

  private toShared(data: LibraryData) {
    return this.mapIds(data, (id) => this.idToShared(id));
  }

  /** Writes the shared file, then the meta of every pack whose items changed. */
  async save(data: LibraryData, locate: ItemLocator): Promise<void> {
    // spine items found by the scan that are outside every pack get one too
    for (const id of Object.keys(data.items)) {
      const f = isSeq(id) ? null : locate.folderOf(id);
      if (f !== null && !this.packOf(f)) this.newPack(f);
    }
    await this.backend.write(this.kind, JSON.stringify(this.toShared(data), null, 1));
    for (const p of this.packs) {
      const items: Record<string, string[]> = {};
      const labels: Record<string, string> = {};
      // items of this pack that the scan has not reached keep what the meta had
      for (const [rid, refs] of Object.entries(p.meta.items)) {
        const id = this.packToLocal(p, rid);
        const f = isSeq(id) ? seqFolder(id) : locate.folderOf(id);
        if (f === null && !(id in data.items)) items[rid] = refs;
      }
      for (const [rid, name] of Object.entries(p.meta.labels ?? {})) {
        const id = this.packToLocal(p, rid);
        const f = isSeq(id) ? seqFolder(id) : locate.folderOf(id);
        if (f === null && !(id in (data.labels ?? {}))) labels[rid] = name;
      }
      const mine = (id: string) => {
        const f = isSeq(id) ? (id.startsWith('seq::@') ? null : seqFolder(id)) : locate.folderOf(id);
        return f !== null && this.packOf(f) === p;
      };
      for (const [id, tagIds] of Object.entries(data.items)) {
        if (!tagIds.length || !mine(id)) continue;
        const refs = tagIds.map((t) => tagRef(data, t)).filter((r): r is string => !!r);
        if (refs.length) items[this.localToPack(p, id)] = refs;
      }
      for (const [id, name] of Object.entries(data.labels ?? {})) if (mine(id)) labels[this.localToPack(p, id)] = name;
      const meta: PackMeta = { ...p.meta, items, labels };
      const text = JSON.stringify(meta, null, 1);
      if (text === p.written) continue;
      if (p.isNew && !Object.keys(items).length && !Object.keys(labels).length) continue;
      try {
        let dir = this.root;
        for (const part of p.rel ? p.rel.split('/') : []) dir = await dir.getDirectoryHandle(part);
        const lib = await dir.getDirectoryHandle(LIBRARY_DIR, { create: true });
        await writeBlob(lib, PACK_META_FILE, text);
        p.dir = dir;
        p.meta = meta;
        p.written = text;
        p.isNew = false;
      } catch {
        /* folder gone or read-only: the shared file still has the tags */
      }
    }
  }
}
