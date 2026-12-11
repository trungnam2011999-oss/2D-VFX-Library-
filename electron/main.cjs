const { app, BrowserWindow, Menu } = require('electron');
const path = require('path');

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
    win.loadFile(distIndex);
  }
}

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
