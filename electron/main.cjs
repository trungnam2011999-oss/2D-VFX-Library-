const { app, BrowserWindow, Menu, dialog, ipcMain, shell, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const { findDataDir, createStore } = require('./libraryStore.cjs');
const { locateFolder } = require('./locateFolder.cjs');

// The shared library: library-data/library.json in the project folder that holds this app (see libraryStore.cjs).
let store = null;
const getStore = () =>
  store || (store = createStore(findDataDir([path.dirname(process.execPath), app.getAppPath()])));
ipcMain.handle('library:path', () => getStore().file);
ipcMain.handle('library:read', (_e, kind) => getStore().read(kind));
ipcMain.handle('library:write', (_e, kind, text) => getStore().write(kind, text));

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
