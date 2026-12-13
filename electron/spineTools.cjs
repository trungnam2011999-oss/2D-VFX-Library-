// Import to Spine: runs tools/spine_merge.py (Python) with the Spine CLI, one job at a time.
// The script prints its progress and a final "@@RESULT {json}" line; progress lines are sent to the window.
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const SPINE_CANDIDATES =
  process.platform === 'win32'
    ? ['C:\\Program Files\\Spine\\Spine.com', 'C:\\Program Files (x86)\\Spine\\Spine.com']
    : ['/Applications/Spine.app/Contents/MacOS/Spine'];

/** tools/spine_merge.py: the project copy (next to library-data) first, then the copy shipped with the app. */
function findScript(projectDir) {
  const c = [];
  if (projectDir) c.push(path.join(projectDir, 'tools', 'spine_merge.py'));
  if (process.resourcesPath) c.push(path.join(process.resourcesPath, 'tools', 'spine_merge.py'));
  c.push(path.join(__dirname, '..', 'tools', 'spine_merge.py'));
  return c.find((p) => fs.existsSync(p)) || null;
}

let pythonCache;
/** A Python 3 launcher: ['py', '-3'] or ['python'] (null when none works). */
function findPython() {
  if (pythonCache !== undefined) return pythonCache;
  const tries = process.platform === 'win32' ? [['py', '-3'], ['python'], ['python3']] : [['python3'], ['python']];
  pythonCache = null;
  for (const t of tries) {
    try {
      const r = spawnSync(t[0], [...t.slice(1), '-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf8', timeout: 15000, windowsHide: true });
      if (r.status === 0 && String(r.stdout).trim() === '3') {
        pythonCache = t;
        break;
      }
    } catch {
      /* next */
    }
  }
  return pythonCache;
}

function findSpine(preferred) {
  if (preferred && fs.existsSync(preferred)) return preferred;
  return SPINE_CANDIDATES.find((p) => fs.existsSync(p)) || null;
}

function env(projectDir, spineExe) {
  const py = findPython();
  return { python: py ? py.join(' ') : null, script: findScript(projectDir), spine: findSpine(spineExe) };
}

let current = null;

/**
 * Runs the script. args: script arguments. onLine(line) gets each progress line.
 * Resolves with the parsed @@RESULT (or {ok:false, error}).
 */
function runScript(projectDir, spineExe, args, onLine, exclusive = true) {
  const e = env(projectDir, spineExe);
  if (!e.python) return Promise.resolve({ ok: false, error: 'Python 3 was not found. Install Python 3 (python.org) and try again.' });
  if (!e.script) return Promise.resolve({ ok: false, error: 'tools/spine_merge.py was not found next to the app.' });
  if (!e.spine) return Promise.resolve({ ok: false, error: 'Spine was not found. Install Spine or pick Spine.com in the dialog.' });
  if (exclusive && current) return Promise.resolve({ ok: false, error: 'Another Spine import is still running.' });
  const py = findPython();
  return new Promise((resolve) => {
    const child = spawn(py[0], [...py.slice(1), '-I', e.script, ...args, '--spine-exe', e.spine, '--result-json'], {
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    });
    if (exclusive) current = child;
    let result = null;
    let tail = [];
    const feed = (buf, rest) => {
      const text = rest.value + buf.toString('utf8');
      const lines = text.split(/\r?\n/);
      rest.value = lines.pop() ?? '';
      for (const l of lines) {
        if (l.startsWith('@@RESULT ')) {
          try {
            result = JSON.parse(l.slice(9));
          } catch {
            /* ignore */
          }
          continue;
        }
        // Spine prints the license owner: keep it out of the log
        if (!l.trim() || /licen[cs]e|registered to|@/i.test(l)) continue;
        tail.push(l);
        if (tail.length > 40) tail = tail.slice(-40);
        onLine(l);
      }
    };
    const out = { value: '' };
    const err = { value: '' };
    child.stdout.on('data', (b) => feed(b, out));
    child.stderr.on('data', (b) => feed(b, err));
    child.on('error', (x) => {
      if (exclusive) current = null;
      resolve({ ok: false, error: String(x && x.message ? x.message : x) });
    });
    child.on('close', (code) => {
      if (exclusive) current = null;
      if (result) resolve(result);
      else if (child.killedByUser) resolve({ ok: false, error: 'Cancelled.' });
      else resolve({ ok: false, error: `The import stopped (exit ${code}).\n${tail.slice(-8).join('\n')}` });
    });
  });
}

/** Stops the running job and the Spine processes it started. */
function cancel() {
  if (!current) return false;
  current.killedByUser = true;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(current.pid), '/T', '/F'], { windowsHide: true });
  else current.kill('SIGTERM');
  return true;
}

module.exports = { env, runScript, cancel, findScript, findSpine };
