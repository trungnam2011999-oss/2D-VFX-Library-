const { app, BrowserWindow, Menu, dialog, ipcMain, shell, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const { findDataDir, createStore } = require('./libraryStore.cjs');
const { locateFolder } = require('./locateFolder.cjs');
const spineTools = require('./spineTools.cjs');

// The shared library: library-data/library.json in the project folder that holds this app (see libraryStore.cjs).
let store = null;
const getStore = () =>
  store || (store = createStore(findDataDir([path.dirname(process.execPath), app.getAppPath()])));
ipcMain.handle('library:path', () => getStore().file);
ipcMain.handle('library:read', (_e, kind) => getStore().read(kind));
ipcMain.handle('library:write', (_e, kind, text) => getStore().write(kind, text));

// ---------- Import to Spine (tools/spine_merge.py + Spine CLI) ----------
// library-data/library.json -> the project folder that holds tools/
const projectDir = () => path.dirname(path.dirname(getStore().file));
const isAbs = (p) => typeof p === 'string' && path.isAbsolute(p);
ipcMain.handle('spine:env', (_e, spineExe) => spineTools.env(projectDir(), spineExe));
ipcMain.handle('spine:info', (e, file, spineExe) => {
  if (!isAbs(file) || !fs.existsSync(file)) return { ok: false, error: 'File not found.' };
  return spineTools.runScript(projectDir(), spineExe, ['--info', file], () => undefined, false);
});
ipcMain.handle('spine:import', (e, o, spineExe) => {
  if (!o || !isAbs(o.source) || !isAbs(o.target) || !isAbs(o.output)) return { ok: false, error: 'Missing file paths.' };
  const args = ['--source', o.source, '--target', o.target, '--output', o.output, '--auto-output', '--mode', o.mode === 'skeleton' ? 'skeleton' : 'merge'];
  if (o.version) args.push('--spine-version', String(o.version));
  if (o.mode !== 'skeleton') {
    args.push('--keep-target');
    if (o.targetSkeleton) args.push('--target-skeleton', String(o.targetSkeleton));
    if (o.wrapBone) args.push('--wrap-bone', String(o.wrapBone));
    if (o.mergeAnims) args.push('--merge-anims');
  } else if (o.skeletonName) {
    args.push('--skeleton-name', String(o.skeletonName));
  }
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
    title: 'SpineStage Studio',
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
