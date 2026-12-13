// The one shared library file (tags of every pack).
// It lives in the Library folder, next to the packs: <Library>/_library/spinestage-library.json, so the tags stay
// when the app is reinstalled and travel with the Library folder. The Library folder is kept in the settings file
// %APPDATA%/SpineStage Studio/spinestage-settings.json. Until one is chosen, the older file
// <project>/library-data/library.json is used.
// Used by the Electron main process, the Vite dev server and tools/shared_library.py (same rules).
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIR_NAME = 'library-data';
const FILE_NAME = 'library.json';
const HOME_DIR = '_library';
const HOME_FILE = 'spinestage-library.json';
const KEEP_BACKUPS = 30;
const APP_DIR = 'SpineStage Studio';

function appDataDir() {
  if (process.platform === 'win32') return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support');
  return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
}
const settingsFile = () => path.join(appDataDir(), APP_DIR, 'spinestage-settings.json');

function readSettings() {
  try {
    const j = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}
function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 1), 'utf8');
  return next;
}
/** The Library folder (absolute) or '' when none is set or it is gone. */
function libraryHome() {
  const h = readSettings().libraryHome;
  return typeof h === 'string' && path.isAbsolute(h) && fs.existsSync(h) ? h : '';
}
const homeFileOf = (home) => path.join(home, HOME_DIR, HOME_FILE);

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
 * Where the shared file is: { file, home } (home '' while the older project file is used).
 * starts: folders to walk up from to find the older <project>/library-data (exe folder, app path).
 */
function resolveLibraryFile(starts) {
  if (process.env.SPINESTAGE_LIBRARY_DIR) return { file: path.join(path.resolve(process.env.SPINESTAGE_LIBRARY_DIR), FILE_NAME), home: '' };
  const home = libraryHome();
  if (home) return { file: homeFileOf(home), home };
  return { file: path.join(findDataDir(starts), FILE_NAME), home: '' };
}

/**
 * Makes `home` the Library folder. Its _library/spinestage-library.json is used as it is; when it does not exist
 * yet, the file in use until now is copied there first (nothing is lost, the old file stays where it was).
 */
function setLibraryHome(home, starts) {
  if (typeof home !== 'string' || !path.isAbsolute(home) || !fs.statSync(home).isDirectory()) throw new Error('Not a folder.');
  const before = resolveLibraryFile(starts).file;
  const target = homeFileOf(home);
  let copied = false;
  if (!fs.existsSync(target) && fs.existsSync(before) && path.resolve(before) !== path.resolve(target)) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(before, target);
    copied = true;
  }
  writeSettings({ libraryHome: home });
  return { file: target, home, copiedFrom: copied ? before : null };
}

/**
 * The file holds one section per library kind: { version: 1, libraries: { vfx: {...}, animation: {...} } }.
 * Every write is atomic and the first write of a session keeps a copy in backups/ next to the file.
 */
function createStore(fileOrDir) {
  const file = /\.json$/i.test(fileOrDir) ? fileOrDir : path.join(fileOrDir, FILE_NAME);
  const dataDir = path.dirname(file);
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

module.exports = { findDataDir, createStore, resolveLibraryFile, setLibraryHome, libraryHome, readSettings, writeSettings, settingsFile };
