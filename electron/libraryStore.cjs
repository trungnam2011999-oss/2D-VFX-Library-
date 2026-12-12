// The one shared library file: <repo>/library-data/library.json.
// Used by the Electron main process and by the Vite dev server (so the browser preview edits the same file).
const fs = require('fs');
const path = require('path');

const DIR_NAME = 'library-data';
const FILE_NAME = 'library.json';
const KEEP_BACKUPS = 30;

function isRepoRoot(dir) {
  if (/\.asar([\\/]|$)/i.test(dir)) return false; // the packaged app's own package.json is not the project
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    return pkg && pkg.name === 'spinestage-studio';
  } catch {
    return false;
  }
}

/**
 * Folder of the shared library. Walks up from each start folder: the first folder that already has library-data/
 * wins, then the project folder (package.json of this app), so every build unpacked inside the project uses the
 * same file. Falls back to library-data/ next to the first start folder.
 */
function findDataDir(starts) {
  if (process.env.SPINESTAGE_LIBRARY_DIR) return path.resolve(process.env.SPINESTAGE_LIBRARY_DIR); // tests
  const ups = (start) => {
    const out = [];
    let d = path.resolve(start);
    for (;;) {
      out.push(d);
      const p = path.dirname(d);
      if (p === d) break;
      d = p;
    }
    return out;
  };
  const all = starts.filter(Boolean).map(ups);
  for (const list of all) {
    for (const d of list) {
      if (!/\.asar([\\/]|$)/i.test(d) && fs.existsSync(path.join(d, DIR_NAME, FILE_NAME))) return path.join(d, DIR_NAME);
    }
  }
  for (const list of all) for (const d of list) if (isRepoRoot(d)) return path.join(d, DIR_NAME);
  return path.join(path.resolve(starts.filter(Boolean)[0] || '.'), DIR_NAME);
}

/**
 * library.json holds one section per library kind: { version: 1, libraries: { vfx: {...}, animation: {...} } }.
 * Every write is atomic and the first write of a session keeps a copy in library-data/backups/.
 */
function createStore(dataDir) {
  const file = path.join(dataDir, FILE_NAME);
  let backedUp = false;
  const load = () => {
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (j && j.libraries && typeof j.libraries === 'object') return j;
    } catch {
      /* missing or unreadable */
    }
    return { version: 1, libraries: {} };
  };
  const okKind = (kind) => typeof kind === 'string' && /^[a-z]{1,20}$/.test(kind);
  return {
    file,
    /** The section of one kind as JSON text, or null. */
    read(kind) {
      if (!okKind(kind)) return null;
      const sec = load().libraries[kind];
      return sec ? JSON.stringify(sec) : null;
    },
    write(kind, text) {
      if (!okKind(kind)) throw new Error('bad library kind');
      const sec = JSON.parse(text); // never store something that does not parse
      if (!sec || sec.version !== 1 || !Array.isArray(sec.tags) || typeof sec.items !== 'object') throw new Error('not a library');
      const all = load();
      all.libraries[kind] = sec;
      fs.mkdirSync(dataDir, { recursive: true });
      if (!backedUp && fs.existsSync(file)) {
        const dir = path.join(dataDir, 'backups');
        fs.mkdirSync(dir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
        fs.copyFileSync(file, path.join(dir, `library-${stamp}.json`));
        const old = fs.readdirSync(dir).filter((f) => /^library-.*\.json$/.test(f)).sort();
        for (const f of old.slice(0, Math.max(0, old.length - KEEP_BACKUPS))) fs.rmSync(path.join(dir, f), { force: true });
        backedUp = true;
      }
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(all, null, 1), 'utf8');
      fs.renameSync(tmp, file);
      return true;
    },
  };
}

module.exports = { findDataDir, createStore };
