/**
 * Lists the PNG sequences of a library folder with the app's own sequence splitting, so the ids match the ones
 * the Library uses for tags (seq::<folder>::<name>::<ext>).
 * Only "standalone" sequences: neither their folder nor any parent folder up to the root holds a .json, .skel or
 * .atlas file (that leaves out the images folders of spine exports). Build + run: see tools/vfx_seq.py.
 *   node scan_seqs.cjs <root> <out.json> [--skip name ...]
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { splitFolderFilesIntoSequences, isSupportedImage } from '../../src/vfxStudio/utils/fileSystemStream';

const [root, outFile, ...rest] = process.argv.slice(2);
const skip = new Set(['node_modules', '__MACOSX', '_thumbs', '_library']);
for (let i = 0; i < rest.length; i++) if (rest[i] === '--skip' && rest[i + 1]) skip.add(rest[++i]);
const out: Array<{ id: string; folder: string; name: string; frames: string[] }> = [];
let spineFolders = 0;

function walk(dir: string, rel: string[], spineAbove: boolean) {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  const spineHere = entries.some((e) => e.isFile() && /\.(json|skel|atlas)$/i.test(e.name));
  const spine = spineAbove || spineHere;
  if (spine) spineFolders++;
  if (!spine) {
    const raws = entries.filter((e) => e.isFile() && isSupportedImage(e.name)).map((e) => ({ name: e.name }));
    if (raws.length > 0) {
      const folderPath = rel.join('/');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const seq of splitFolderFilesIntoSequences(folderPath, rel[rel.length - 1] ?? path.basename(root), raws as any)) {
        out.push({ id: `seq::${seq.id}`, folder: folderPath, name: seq.name, frames: seq.frames.map((f) => f.name) });
      }
    }
  }
  for (const e of entries) {
    if (e.isDirectory() && !e.name.startsWith('.') && !skip.has(e.name)) walk(path.join(dir, e.name), [...rel, e.name], spine);
  }
}

walk(root, [], false);
fs.writeFileSync(outFile, JSON.stringify(out));
console.log(`${out.length} image sequences/single images outside spine folders (${spineFolders} spine folders skipped)`);
