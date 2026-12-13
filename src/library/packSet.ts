/**
 * Several imported pack folders shown as one library.
 *
 * The library code works on one root FileSystemDirectoryHandle and paths below it. With more than one pack,
 * the root is a MultiRoot: a stand-in handle whose entries are the imported packs (one top-level folder each),
 * so scanning, thumbnails, tags and folder operations below a pack work unchanged. The top level itself is
 * read-only: packs are added and removed in the Packs panel, never created, renamed or deleted as folders here.
 */

export interface PackMember {
  /** name shown as the top-level folder (the folder name; a number is added when two packs share it) */
  name: string;
  handle: FileSystemDirectoryHandle;
}

type Perm = 'granted' | 'denied' | 'prompt';
type PermHandle = FileSystemDirectoryHandle & {
  queryPermission?(o: { mode: 'read' | 'readwrite' }): Promise<Perm>;
  requestPermission?(o: { mode: 'read' | 'readwrite' }): Promise<Perm>;
};

const TOP_LEVEL = 'The top level lists the imported packs: add or remove packs in the Packs panel.';

function err(name: string, message: string): DOMException {
  return new DOMException(message, name);
}

/** True while the folder still exists (and can be listed). */
export async function isReachable(h: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    const it = (h as unknown as { keys(): AsyncIterator<string> }).keys();
    await it.next();
    return true;
  } catch {
    return false;
  }
}

export class MultiRoot {
  readonly kind = 'directory' as const;
  readonly isMultiRoot = true;

  constructor(
    readonly name: string,
    readonly members: PackMember[]
  ) {}

  private async live(): Promise<PackMember[]> {
    const ok = await Promise.all(this.members.map((m) => isReachable(m.handle)));
    return this.members.filter((_, i) => ok[i]);
  }

  async *entries(): AsyncGenerator<[string, FileSystemDirectoryHandle]> {
    for (const m of await this.live()) yield [m.name, m.handle];
  }

  async *values(): AsyncGenerator<FileSystemDirectoryHandle> {
    for (const m of await this.live()) yield m.handle;
  }

  async *keys(): AsyncGenerator<string> {
    for (const m of await this.live()) yield m.name;
  }

  [Symbol.asyncIterator]() {
    return this.entries();
  }

  async getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<FileSystemDirectoryHandle> {
    const m = this.members.find((x) => x.name === name);
    if (m) return m.handle;
    if (opts?.create) throw err('NotAllowedError', `Cannot create "${name}" here. ${TOP_LEVEL}`);
    throw err('NotFoundError', `"${name}" is not an imported pack.`);
  }

  async getFileHandle(name: string, opts?: { create?: boolean }): Promise<FileSystemFileHandle> {
    if (opts?.create) throw err('NotAllowedError', `Cannot create "${name}" here. ${TOP_LEVEL}`);
    throw err('NotFoundError', `"${name}" is not in the library.`);
  }

  async removeEntry(name: string): Promise<void> {
    throw err('NotAllowedError', `"${name}" cannot be deleted here. ${TOP_LEVEL}`);
  }

  async isSameEntry(other: unknown): Promise<boolean> {
    return other === this;
  }

  async resolve(child: FileSystemHandle): Promise<string[] | null> {
    for (const m of this.members) {
      const r = await (m.handle as unknown as { resolve(c: FileSystemHandle): Promise<string[] | null> }).resolve(child).catch(() => null);
      if (r) return [m.name, ...r];
    }
    return null;
  }

  private async every(f: (h: PermHandle) => Promise<Perm>): Promise<Perm> {
    let out: Perm = 'granted';
    for (const m of this.members) {
      const p = await f(m.handle as PermHandle).catch(() => 'denied' as Perm);
      if (p === 'denied') return 'denied';
      if (p === 'prompt') out = 'prompt';
    }
    return out;
  }

  queryPermission(o: { mode: 'read' | 'readwrite' }): Promise<Perm> {
    return this.every((h) => (h.queryPermission ? h.queryPermission(o) : Promise.resolve('granted')));
  }

  requestPermission(o: { mode: 'read' | 'readwrite' }): Promise<Perm> {
    return this.every(async (h) => {
      const q = h.queryPermission ? await h.queryPermission(o) : 'granted';
      if (q === 'granted' || !h.requestPermission) return q;
      return h.requestPermission(o);
    });
  }
}

export function isMultiRoot(h: unknown): h is MultiRoot {
  return !!h && (h as { isMultiRoot?: boolean }).isMultiRoot === true;
}

/** Display names for a list of pack handles: the folder name, with " (2)" etc. when names repeat. */
export function nameMembers(handles: FileSystemDirectoryHandle[]): PackMember[] {
  const used = new Set<string>();
  return handles.map((handle) => {
    let name = handle.name;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${handle.name} (${n})`;
    used.add(name.toLowerCase());
    return { name, handle };
  });
}

/** The handle the library opens: the pack itself when there is one, a MultiRoot otherwise. */
export function rootOf(handles: FileSystemDirectoryHandle[]): FileSystemDirectoryHandle | null {
  if (handles.length === 0) return null;
  if (handles.length === 1) return handles[0];
  return new MultiRoot('Library', nameMembers(handles)) as unknown as FileSystemDirectoryHandle;
}

/** Where a handle sits relative to the packs: the same folder, inside one, or holding one. */
export async function relationTo(
  h: FileSystemDirectoryHandle,
  packs: FileSystemDirectoryHandle[]
): Promise<{ kind: 'same' | 'inside' | 'contains'; pack: FileSystemDirectoryHandle } | null> {
  type R = { resolve(c: FileSystemHandle): Promise<string[] | null> };
  for (const p of packs) {
    if (await p.isSameEntry(h).catch(() => false)) return { kind: 'same', pack: p };
    if (await (p as unknown as R).resolve(h).catch(() => null)) return { kind: 'inside', pack: p };
    if (await (h as unknown as R).resolve(p).catch(() => null)) return { kind: 'contains', pack: p };
  }
  return null;
}
