// Which project is open in the Spine editor, and is it saved?
// The Spine window title is "Spine - <project name>", with a "*" before the name while there are unsaved changes.
// The title has no folder, so the full path comes from Spine's list of recent projects (~/Spine/settings/recent-*.json
// for Spine 4, ~/Spine/recent.json for Spine 3): the most recent entry with that file name.
// Nothing is changed in Spine: this only reads the window titles and the recent list.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

/** Window titles of the running Spine editors: [{pid, title}]. */
function spineWindows() {
  if (process.platform !== 'win32') return Promise.resolve([]);
  const ps =
    "Get-Process | Where-Object { $_.MainWindowTitle -and ($_.ProcessName -like 'Spine*' -or $_.ProcessName -like 'java*') } | " +
    "ForEach-Object { [string]$_.Id + [char]9 + $_.ProcessName + [char]9 + $_.MainWindowTitle }";
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ' + ps], { windowsHide: true, timeout: 8000, encoding: 'utf8' }, (err, out) => {
      if (err && !out) return resolve([]);
      const rows = String(out || '')
        .split(/\r?\n/)
        .map((l) => l.split('\t'))
        .filter((c) => c.length >= 3)
        .map(([pid, name, ...t]) => ({ pid: Number(pid), process: name, title: t.join('\t').trim() }))
        // SpineStage itself is not the Spine editor
        .filter((w) => /^Spine\b/.test(w.title) && !/^SpineStage/i.test(w.process) && !/^SpineStage/i.test(w.title));
      resolve(rows);
    });
  });
}

/** "Spine - *My project" -> {name: 'My project', dirty: true}; "Spine" -> {name: null}. */
function parseTitle(title) {
  const m = /^Spine(?:\s+[\d.]+)?\s*[-–—]\s*(\*)?\s*(.+?)\s*$/.exec(title);
  if (!m) return { name: null, dirty: false };
  return { name: m[2].replace(/\.spine$/i, ''), dirty: !!m[1] };
}

/** Project files in Spine's recent lists: [{path, time}], newest first. */
function recentProjects(home = os.homedir()) {
  const dir = path.join(home, 'Spine');
  const files = [];
  try {
    for (const f of fs.readdirSync(path.join(dir, 'settings'))) if (/^recent-\d+\.json$/.test(f)) files.push(path.join(dir, 'settings', f));
  } catch {
    /* no Spine 4 settings */
  }
  files.push(path.join(dir, 'recent.json'));
  const out = [];
  for (const f of files) {
    let s;
    try {
      s = fs.readFileSync(f, 'utf8');
    } catch {
      continue;
    }
    // libGDX JSON: keys are not quoted; a value is quoted only when it holds special characters
    const i = s.indexOf('projectFile:');
    if (i < 0) continue;
    const end = s.indexOf(']', s.indexOf('paths:[', i));
    const block = s.slice(i, end < 0 ? undefined : end);
    const re = /path:\s*(?:"((?:[^"\\]|\\.)*)"|([^,}\]]*?))\s*,\s*time:\s*(\d+)/g;
    let m;
    while ((m = re.exec(block))) {
      const p = m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2];
      out.push({ path: path.normalize(p.trim()), time: Number(m[3]) });
    }
  }
  return out.sort((a, b) => b.time - a.time);
}

/**
 * The project open in Spine:
 * {running:false} | {running:true, name:null} (no project) | {running:true, name, dirty, path|null, mtime, size}
 */
async function openProject() {
  if (process.platform !== 'win32') return { supported: false, running: false };
  const wins = await spineWindows();
  if (!wins.length) return { supported: true, running: false };
  const w = wins[0];
  const { name, dirty } = parseTitle(w.title);
  if (!name) return { supported: true, running: true, name: null, title: w.title, pid: w.pid };
  const want = name.toLowerCase();
  const hit = recentProjects().find((r) => path.basename(r.path).replace(/\.spine$/i, '').toLowerCase() === want && fs.existsSync(r.path));
  let st = null;
  try {
    st = hit ? fs.statSync(hit.path) : null;
  } catch {
    st = null;
  }
  return { supported: true, running: true, pid: w.pid, title: w.title, name, dirty, path: hit ? hit.path : null, mtime: st ? st.mtimeMs : 0, size: st ? st.size : 0, windows: wins.length };
}

/** Asks Spine to open a project: with Spine already running, the launcher hands the file to that window. */
function openInSpine(spineCom, file) {
  const exe = spineCom && /\.com$/i.test(spineCom) && fs.existsSync(spineCom.replace(/\.com$/i, '.exe')) ? spineCom.replace(/\.com$/i, '.exe') : spineCom;
  if (!exe || !fs.existsSync(exe)) return false;
  const child = spawn(exe, [file], { detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', () => undefined);
  child.unref();
  return true;
}

module.exports = { openProject, parseTitle, recentProjects, spineWindows, openInSpine };
