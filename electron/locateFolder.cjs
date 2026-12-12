// Find the absolute path of a folder the renderer opened with the File System Access API.
// A FileSystemDirectoryHandle carries only the folder's name, so we look for a folder with that
// name whose entries include the given sample names: first around the hint paths (folders linked
// or found before), then breadth-first over every drive, a few levels deep.
const fs = require('fs');
const path = require('path');

const SKIP = new Set(
  ['windows', 'program files', 'program files (x86)', 'programdata', '$recycle.bin', 'system volume information',
    'appdata', 'node_modules', '.git', '_thumbs', '_library', 'recovery', 'msocache', 'perflogs'],
);

async function entries(dir) {
  try {
    return await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** True when dir is named `name` and holds every one of `sample`. */
function matches(dir, name, sample) {
  if (path.basename(dir).toLowerCase() !== name.toLowerCase()) return false;
  try {
    if (!fs.statSync(dir).isDirectory()) return false;
  } catch {
    return false;
  }
  return sample.every((s) => fs.existsSync(path.join(dir, s)));
}

function drives() {
  if (process.platform !== 'win32') return ['/'];
  const out = [];
  for (let c = 67; c <= 90; c++) {
    const d = `${String.fromCharCode(c)}:\\`;
    if (fs.existsSync(d)) out.push(d);
  }
  return out;
}

/**
 * @param {string} name folder name (handle.name)
 * @param {string[]} sample a few entry names inside it
 * @param {string[]} hints absolute paths seen before (any folder near the target helps)
 * @param {{maxDepth?: number, maxDirs?: number, roots?: string[]}} [opt]
 * @returns {Promise<string|null>}
 */
async function locateFolder(name, sample, hints, opt = {}) {
  if (typeof name !== 'string' || !name) return null;
  sample = (Array.isArray(sample) ? sample : []).filter((s) => typeof s === 'string' && s && !/[\\/]/.test(s)).slice(0, 12);
  const seen = new Set();
  const tryDir = (d) => {
    const k = d.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return matches(d, name, sample);
  };

  // 1. Around the hints: the hint, its ancestors, and the children / grandchildren of each.
  for (const h of Array.isArray(hints) ? hints : []) {
    if (typeof h !== 'string' || !path.isAbsolute(h)) continue;
    let cur = path.normalize(h);
    for (let up = 0; up < 4 && cur; up++) {
      if (tryDir(cur)) return cur;
      for (const e of await entries(cur)) {
        if (!e.isDirectory()) continue;
        const c = path.join(cur, e.name);
        if (tryDir(c)) return c;
        if (e.name.toLowerCase() === name.toLowerCase()) continue;
        for (const g of await entries(c)) if (g.isDirectory() && tryDir(path.join(c, g.name))) return path.join(c, g.name);
      }
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }

  // 2. Breadth-first over the drives.
  const maxDepth = opt.maxDepth ?? 6;
  const maxDirs = opt.maxDirs ?? 60000;
  let queue = (opt.roots ?? drives()).map((d) => [d, 0]);
  let visited = 0;
  while (queue.length && visited < maxDirs) {
    const next = [];
    for (const [dir, depth] of queue) {
      if (++visited > maxDirs) break;
      for (const e of await entries(dir)) {
        if (!e.isDirectory() || e.name.startsWith('.')) continue;
        const c = path.join(dir, e.name);
        if (e.name.toLowerCase() === name.toLowerCase() && tryDir(c)) return c;
        if (depth + 1 < maxDepth && !SKIP.has(e.name.toLowerCase())) next.push([c, depth + 1]);
      }
    }
    queue = next;
  }
  return null;
}

module.exports = { locateFolder, matches };
