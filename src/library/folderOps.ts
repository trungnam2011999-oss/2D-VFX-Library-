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
