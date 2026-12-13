const { app, BrowserWindow, Menu, dialog, ipcMain, shell, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const { findDataDir, createStore, resolveLibraryFile, setLibraryHome } = require('./libraryStore.cjs');
const { locateFolder } = require('./locateFolder.cjs');
const spineTools = require('./spineTools.cjs');
const spineOpen = require('./spineOpen.cjs');

// Same app data folder for every build (packaged builds already use the product name).
app.setPath('userData', process.env.SPINESTAGE_USER_DATA || path.join(app.getPath('appData'), 'SpineStage Studio')); // env: tests only

// The shared library: <Library>/_library/spinestage-library.json (see libraryStore.cjs).
const starts = () => [path.dirname(process.execPath), app.getAppPath()];
let store = null;
let storeWhere = null;
const getStore = () => {
  if (!store) {
    storeWhere = resolveLibraryFile(starts());
    store = createStore(storeWhere.file);
  }
  return store;
};
ipcMain.handle('library:path', () => getStore().file);
ipcMain.handle('library:home', () => {
  getStore();
  return storeWhere.home;
});
/** Pick (or pass) the Library folder; the shared file moves there (copied once). */
ipcMain.handle('library:set-home', async (e, given) => {
  let home = typeof given === 'string' && path.isAbsolute(given) ? given : null;
  if (!home) {
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await dialog.showOpenDialog(win, { title: 'Choose the Library folder (it holds the packs)', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    home = r.filePaths[0];
  }
  const res = setLibraryHome(home, starts());
  store = null;
  getStore();
  return res;
});
ipcMain.handle('library:read', (_e, kind) => getStore().read(kind));
ipcMain.handle('library:write', (_e, kind, text) => getStore().write(kind, text));

// ---------- Add pack (into the Library folder) ----------
const packOps = require('./packOps.cjs');
const homeNow = () => {
  getStore();
  return storeWhere.home;
};
ipcMain.handle('library:next-pack-name', () => (homeNow() ? packOps.nextPackName(homeNow()) : null));
ipcMain.handle('library:pick-source', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, { title: 'Folder of VFX to add as a pack', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  return { path: p, name: path.basename(p), ...packOps.countSkeletons(p) };
});
// A folder dropped on the Add pack dialog: same summary as the picker gives.
ipcMain.handle('library:inspect-source', (_e, p) => {
  if (!isAbs(p) || !fs.existsSync(p) || !fs.statSync(p).isDirectory()) return null;
  return { path: p, name: path.basename(p), ...packOps.countSkeletons(p) };
});
ipcMain.handle('library:add-pack', async (e, o) => {
  const home = homeNow();
  if (!home) return { ok: false, error: 'Choose the Library folder first.' };
  if (!o || !isAbs(o.source) || !fs.existsSync(o.source)) return { ok: false, error: 'Pick the folder to add.' };
  try {
    const r = await packOps.addPack(home, o, (p) => {
      if (!e.sender.isDestroyed()) e.sender.send('library:add-progress', p);
    });
    if (r.movedAcrossDrives) await shell.trashItem(path.resolve(o.source));
    return { ok: true, ...r };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
});

// ---------- Import to Spine (tools/spine_merge.py + Spine CLI) ----------
// The project folder (with tools/) when the app runs from inside it; the packaged copy is used otherwise.
const projectDir = () => path.dirname(findDataDir(starts()));
const isAbs = (p) => typeof p === 'string' && path.isAbsolute(p);
ipcMain.handle('spine:env', (_e, spineExe) => spineTools.env(projectDir(), spineExe));
ipcMain.handle('spine:info', (e, file, spineExe) => {
  if (!isAbs(file) || !fs.existsSync(file)) return { ok: false, error: 'File not found.' };
  return spineTools.runScript(projectDir(), spineExe, ['--info', file], () => undefined, false);
});
ipcMain.handle('spine:open-project', () => spineOpen.openProject());
// Gets the FX and the project ready in the background while the dialog is open (cached): Import then starts Spine once.
ipcMain.handle('spine:prepare', (_e, o, spineExe) => {
  if (!o || !isAbs(o.source) || !isAbs(o.target) || !o.version) return { ok: false, error: 'Missing file paths.' };
  const args = ['--prepare', '--source', o.source, '--target', o.target, '--spine-version', String(o.version)];
  if (Array.isArray(o.targetSkeletons)) args.push('--target-skeletons-json', JSON.stringify(o.targetSkeletons));
  return spineTools.runScript(projectDir(), spineExe, args, () => undefined, false);
});
ipcMain.handle('spine:open-in-spine', (_e, file, spineExe) => {
  if (!isAbs(file) || !fs.existsSync(file)) return false;
  return spineOpen.openInSpine(spineTools.findSpine(spineExe), file);
});

// In place: the result is written to a temporary file next to the project, then replaces the project once the
// project file is unchanged since the start (the user did not save in between). The old file is kept in
// %APPDATA%/SpineStage Studio/spine-backups. Spine is then asked to open the project again.
const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};
async function importInPlace(e, o, spineExe, args) {
  const target = o.target;
  const before = fs.statSync(target);
  const tmp = path.join(path.dirname(target), `~${path.basename(target, '.spine')}.spinestage-import.spine`);
  try {
    fs.rmSync(tmp, { force: true });
  } catch {
    /* ignore */
  }
  const i = args.indexOf('--output');
  args.splice(i, 2, '--output', tmp);
  const j = args.indexOf('--auto-output');
  if (j >= 0) args.splice(j, 1);
  const r = await spineTools.runScript(projectDir(), spineExe, args, (line) => {
    if (!e.sender.isDestroyed()) e.sender.send('spine:log', line);
  });
  const drop = () => {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* ignore */
    }
  };
  if (!r || !r.ok) return drop(), r;
  const now = fs.statSync(target);
  if (now.mtimeMs !== before.mtimeMs || now.size !== before.size) {
    drop();
    return { ok: false, error: `${path.basename(target)} was saved in Spine during the import. Nothing was changed: import again.` };
  }
  const backups = path.join(app.getPath('userData'), 'spine-backups');
  fs.mkdirSync(backups, { recursive: true });
  const backup = path.join(backups, `${path.basename(target, '.spine')}-${stamp()}.spine`);
  fs.copyFileSync(target, backup);
  try {
    fs.renameSync(tmp, target);
  } catch (x) {
    drop();
    return { ok: false, error: `Could not write ${path.basename(target)}: ${x.message}. The project is unchanged.` };
  }
  // Reload in Spine only when Spine shows this project with nothing unsaved
  const open = await spineOpen.openProject();
  const same = open.running && open.path && path.resolve(open.path).toLowerCase() === path.resolve(target).toLowerCase();
  const reloaded = !!(same && !open.dirty && spineOpen.openInSpine(spineTools.findSpine(spineExe), target));
  return { ...r, output: target, backup, inPlace: true, reloaded };
}

ipcMain.handle('spine:import', (e, o, spineExe) => {
  if (!o || !isAbs(o.source) || !isAbs(o.target) || (!o.inPlace && !isAbs(o.output))) return { ok: false, error: 'Missing file paths.' };
  const args = ['--source', o.source, '--target', o.target, '--output', o.inPlace ? o.target : o.output, '--auto-output', '--mode', o.mode === 'skeleton' ? 'skeleton' : 'merge'];
  if (o.version) args.push('--spine-version', String(o.version));
  if (o.prepared && isAbs(o.prepared)) args.push('--prepared', o.prepared);
  if (o.version && Array.isArray(o.targetSkeletons)) args.push('--target-skeletons-json', JSON.stringify(o.targetSkeletons));
  if (o.mode !== 'skeleton') {
    args.push(o.replace ? '--replace' : '--keep-target');
    if (o.targetSkeleton) args.push('--target-skeleton', String(o.targetSkeleton));
    if (o.wrapBone) args.push('--wrap-bone', String(o.wrapBone));
    if (o.mergeAnims) args.push('--merge-anims');
  } else if (o.skeletonName) {
    args.push('--skeleton-name', String(o.skeletonName));
  }
  if (o.inPlace) return importInPlace(e, o, spineExe, args);
  return spineTools.runScript(projectDir(), spineExe, args, (line) => {
    if (!e.sender.isDestroyed()) e.sender.send('spine:log', line);
  });
});
ipcMain.handle('spine:cancel', () => spineTools.cancel());
ipcMain.handle('spine:pick-file', async (e, kind) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const filters = kind === 'exe' ? [{ name: 'Spine', extensions: ['com', 'exe'] }] : [{ name: 'Spine project', extensions: ['spine'] }];
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});

function createWindow(targetUrl) {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#0B0D11',
    title: 'FXStack',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  Menu.setApplicationMenu(null);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('file://') || url.startsWith('http://localhost:')) {
      createWindow(url);
    }
    return { action: 'deny' };
  });

  if (targetUrl) {
    win.loadURL(targetUrl);
  } else {
    const distIndex = path.join(__dirname, '..', 'dist', 'index.html');
    // Test only: --test-root=<folder in the private file system> --test-tab=spine|library
    const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').slice(k.length + 3);
    const query = {};
    if (arg('test-root')) query.testRoot = arg('test-root');
    if (arg('test-tab')) query.tab = arg('test-tab');
    win.loadFile(distIndex, Object.keys(query).length ? { query } : undefined);
  }
}

ipcMain.handle('native:pick-folder', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});
// The absolute path of a folder opened through the File System Access API (its handle has only a name).
ipcMain.handle('native:locate-folder', (_e, name, sample, hints) => locateFolder(name, sample, hints));
const asPath = (p) => (typeof p === 'string' && path.isAbsolute(p) ? p : null);
ipcMain.handle('native:show-item', (_e, p) => {
  const a = asPath(p);
  if (!a || !fs.existsSync(a)) return false;
  shell.showItemInFolder(a);
  return true;
});
// A new Explorer window with the item selected (shell.showItemInFolder may reuse a window that is already open).
ipcMain.handle('native:reveal-new', (_e, p) => {
  const a = asPath(p);
  if (!a || !fs.existsSync(a)) return false;
  if (process.platform !== 'win32') {
    shell.showItemInFolder(a);
    return true;
  }
  const { spawn } = require('child_process');
  // Absolute, existing Windows path (it cannot contain quotes): passed verbatim so Explorer gets /select,"<path>".
  spawn('explorer.exe', [`/select,"${path.normalize(a)}"`], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore' }).unref();
  return true;
});
ipcMain.handle('native:open-path', async (_e, p) => {
  const a = asPath(p);
  if (!a || !fs.existsSync(a)) return false;
  return (await shell.openPath(a)) === '';
});
ipcMain.handle('native:trash', async (_e, p) => {
  const a = asPath(p);
  if (!a || !fs.existsSync(a)) return false;
  await shell.trashItem(a);
  return true;
});
ipcMain.handle('native:exists', (_e, p) => {
  const a = asPath(p);
  return !!a && fs.existsSync(a);
});
ipcMain.on('native:start-drag', (e, p) => {
  const a = asPath(p);
  if (!a || !fs.existsSync(a)) return;
  e.sender.startDrag({ file: a, icon: nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAFElEQVR4nGP8z8Dwn4EIwDiqkL4KAQBKIQoRq6Ex7wAAAABJRU5ErkJggg==') });
});

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
