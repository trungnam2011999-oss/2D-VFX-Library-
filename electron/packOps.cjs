// Add pack: copies (or moves) a folder of VFX into the Library folder as one pack, with its _library/vfx-meta.json.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SKIP = new Set(['_thumbs', '_library', '__MACOSX', 'node_modules']);

/** Next free "Pack_NN" name in the Library folder. */
function nextPackName(home) {
  let max = 0;
  for (const e of fs.readdirSync(home, { withFileTypes: true })) {
    const m = e.isDirectory() && /^Pack_(\d+)$/i.exec(e.name);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `Pack_${String(max + 1).padStart(2, '0')}`;
}

/** Skeleton folders (an .atlas next to a .json/.skel) and how many have no thumbnails yet. */
function countSkeletons(dir) {
  let skeletons = 0;
  let missing = 0;
  let files = 0;
  let bytes = 0;
  /** Folders (relative to dir, '/' separated) of the skeletons without thumbnails: for "Render missing thumbnails". */
  const missingDirs = [];
  const walk = (d) => {
    let list;
    try {
      list = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    let atlas = false;
    let data = false;
    let thumbs = false;
    for (const e of list) {
      if (e.isDirectory()) {
        if (e.name === '_thumbs') thumbs = fs.existsSync(path.join(d, e.name, 'meta.json'));
        if (!SKIP.has(e.name) && !e.name.startsWith('.')) walk(path.join(d, e.name));
      } else {
        files++;
        try {
          bytes += fs.statSync(path.join(d, e.name)).size;
        } catch {
          /* ignore */
        }
        if (/\.atlas$/i.test(e.name)) atlas = true;
        if (/\.(json|skel)$/i.test(e.name)) data = true;
      }
    }
    if (atlas && data) {
      skeletons++;
      if (!thumbs) {
        missing++;
        if (missingDirs.length < 5000) missingDirs.push(path.relative(dir, d).split(path.sep).join('/'));
      }
    }
  };
  walk(dir);
  return { skeletons, missing, files, bytes, missingDirs };
}

const sameDrive = (a, b) => path.parse(path.resolve(a)).root.toLowerCase() === path.parse(path.resolve(b)).root.toLowerCase();

/**
 * @param {string} home Library folder
 * @param {{source: string, name?: string, move?: boolean}} o
 * @param {(p: {done: number, total: number}) => void} progress
 */
async function addPack(home, o, progress) {
  const source = path.resolve(o.source);
  if (!fs.statSync(source).isDirectory()) throw new Error('The source is not a folder.');
  const rel = path.relative(source, home);
  if (!rel || (!rel.startsWith('..') && !path.isAbsolute(rel))) throw new Error('The Library folder is inside this folder: pick a folder of VFX instead.');
  if (path.dirname(source).toLowerCase() === path.resolve(home).toLowerCase()) throw new Error('This folder is already a pack in the Library.');
  const name = (o.name || '').trim() || nextPackName(home);
  if (/[\\/:*?"<>|]/.test(name) || name.startsWith('_') || name.startsWith('.')) throw new Error(`"${name}" cannot be used as a pack name.`);
  const dest = path.join(home, name);
  if (fs.existsSync(dest)) throw new Error(`The Library already has a folder named "${name}".`);
  const stats = countSkeletons(source);
  if (o.move && sameDrive(source, home)) {
    fs.renameSync(source, dest); // same drive: instant, nothing is copied
  } else {
    let done = 0;
    const total = stats.files;
    await fs.promises.cp(source, dest, {
      recursive: true,
      errorOnExist: true,
      force: false,
      filter: (src) => {
        if (fs.statSync(src).isFile()) {
          done++;
          if (done % 50 === 0 || done === total) progress({ done, total });
        }
        return true;
      },
    });
    progress({ done: total, total });
    if (o.move) {
      // moved across drives: the copy is checked file by file (size) before the source goes to the Recycle Bin
      const after = countSkeletons(dest);
      if (after.files !== stats.files || after.bytes !== stats.bytes) throw new Error('The copy does not match the source: the source was kept.');
    }
  }
  const lib = path.join(dest, '_library');
  const metaFile = path.join(lib, 'vfx-meta.json');
  let meta = null;
  try {
    meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  } catch {
    /* none yet */
  }
  if (!meta || meta.version !== 1 || typeof meta.packId !== 'string') {
    fs.mkdirSync(lib, { recursive: true });
    fs.writeFileSync(metaFile, JSON.stringify({ version: 1, packId: crypto.randomUUID(), name, items: {}, labels: {} }, null, 1), 'utf8');
  }
  return { name, path: dest, skeletons: stats.skeletons, missingThumbs: stats.missing, files: stats.files, bytes: stats.bytes, movedAcrossDrives: !!o.move && !sameDrive(source, home) };
}

module.exports = { addPack, nextPackName, countSkeletons };
