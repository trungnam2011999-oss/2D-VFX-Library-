/** Folder operations on a File System Access directory tree (paths relative to the library root). */

async function getDir(
  root: FileSystemDirectoryHandle,
  segs: string[],
  create = false
): Promise<FileSystemDirectoryHandle> {
  let cur = root;
  for (const s of segs) cur = await cur.getDirectoryHandle(s, { create });
  return cur;
}

async function copyDir(src: FileSystemDirectoryHandle, dst: FileSystemDirectoryHandle): Promise<void> {
  const iter = (src as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries();
  for await (const [name, h] of iter) {
    if (h.kind === 'directory') {
      await copyDir(h as FileSystemDirectoryHandle, await dst.getDirectoryHandle(name, { create: true }));
    } else {
      const file = await (h as FileSystemFileHandle).getFile();
      const out = await (await dst.getFileHandle(name, { create: true })).createWritable();
      await out.write(file);
      await out.close();
    }
  }
}

export async function renameFolder(
  root: FileSystemDirectoryHandle,
  relPath: string,
  newName: string
): Promise<string> {
  const segs = relPath.split('/').filter(Boolean);
  if (segs.length === 0) throw new Error('The root folder cannot be renamed here.');
  const name = newName.trim();
  if (!name || /[\\/:*?"<>|]/.test(name)) throw new Error('Invalid folder name.');
  const parent = await getDir(root, segs.slice(0, -1));
  try {
    await parent.getDirectoryHandle(name);
    throw new Error(`A folder named "${name}" already exists.`);
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('A folder')) throw e;
  }
  const src = await parent.getDirectoryHandle(segs[segs.length - 1]);
  const dst = await parent.getDirectoryHandle(name, { create: true });
  await copyDir(src, dst);
  await parent.removeEntry(segs[segs.length - 1], { recursive: true });
  return [...segs.slice(0, -1), name].join('/');
}

/** Permanent delete (used when the Recycle Bin is not reachable). */
export async function deleteFolderPermanently(
  root: FileSystemDirectoryHandle,
  relPath: string
): Promise<void> {
  const segs = relPath.split('/').filter(Boolean);
  if (segs.length === 0) throw new Error('The root folder cannot be deleted.');
  const parent = await getDir(root, segs.slice(0, -1));
  await parent.removeEntry(segs[segs.length - 1], { recursive: true });
}

export async function createSubfolder(
  root: FileSystemDirectoryHandle,
  relPath: string,
  name: string
): Promise<void> {
  const n = name.trim();
  if (!n || /[\\/:*?"<>|]/.test(n)) throw new Error('Invalid folder name.');
  const parent = await getDir(root, relPath.split('/').filter(Boolean));
  await parent.getDirectoryHandle(n, { create: true });
}

async function exists(dir: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await dir.getDirectoryHandle(name);
    return true;
  } catch {
    /* not a folder */
  }
  try {
    await dir.getFileHandle(name);
    return true;
  } catch {
    return false;
  }
}

/** `name`, or `name (2)`, `name (3)`… for the first one that does not exist in `dir` (for files: before the extension). */
export async function freeName(dir: FileSystemDirectoryHandle, name: string, isFile = false): Promise<string> {
  if (!(await exists(dir, name))) return name;
  const dot = isFile ? name.lastIndexOf('.') : -1;
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 2; n < 1000; n++) {
    const candidate = `${stem} (${n})${ext}`;
    if (!(await exists(dir, candidate))) return candidate;
  }
  throw new Error(`No free name for "${name}".`);
}

/** Folder name safe on Windows. */
export function safeFolderName(name: string, fallback = 'Untagged'): string {
  const n = name.replace(/[\\/:*?"<>|]/g, '_').replace(/[. ]+$/, '').trim();
  return n || fallback;
}

/**
 * Moves the folder `src` into `dstParent` (created when missing), keeping its name or `name (2)`… when taken.
 * Copies, then removes the original (the File System Access API has no folder move). Returns the new path segments.
 */
export async function moveFolderInto(
  root: FileSystemDirectoryHandle,
  src: string[],
  dstParent: string[]
): Promise<string[]> {
  if (src.length === 0) throw new Error('The library root cannot be moved.');
  const srcKey = src.join('/');
  const dstKey = dstParent.join('/');
  if (dstKey === srcKey || dstKey.startsWith(`${srcKey}/`)) throw new Error('A folder cannot be moved into itself.');
  const parent = await getDir(root, src.slice(0, -1));
  const srcDir = await parent.getDirectoryHandle(src[src.length - 1]);
  const dstDirParent = await getDir(root, dstParent, true);
  const name = await freeName(dstDirParent, src[src.length - 1]);
  await copyDir(srcDir, await dstDirParent.getDirectoryHandle(name, { create: true }));
  await parent.removeEntry(src[src.length - 1], { recursive: true });
  return [...dstParent, name];
}

/**
 * Moves files of the folder `src` into the folder `dst` (created when missing). A name that is taken in `dst` gets
 * ` (2)`… before the extension. All files are copied before any original is removed. Returns old name -> new name.
 */
export async function moveFilesInto(
  root: FileSystemDirectoryHandle,
  src: string[],
  names: string[],
  dst: string[]
): Promise<Map<string, string>> {
  const srcDir = await getDir(root, src);
  const dstDir = await getDir(root, dst, true);
  const renamed = new Map<string, string>();
  if (src.join('/') === dst.join('/')) {
    for (const n of names) renamed.set(n, n);
    return renamed;
  }
  for (const n of names) {
    const file = await (await srcDir.getFileHandle(n)).getFile();
    const target = await freeName(dstDir, n, true);
    const out = await (await dstDir.getFileHandle(target, { create: true })).createWritable();
    await out.write(file);
    await out.close();
    renamed.set(n, target);
  }
  for (const n of names) await srcDir.removeEntry(n);
  return renamed;
}

/** Image file names of one folder. */
export async function listFileNames(root: FileSystemDirectoryHandle, rel: string[]): Promise<string[]> {
  const dir = await getDir(root, rel);
  const out: string[] = [];
  for await (const [name, h] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
    if (h.kind === 'file') out.push(name);
  }
  return out;
}
