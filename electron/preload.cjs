const { contextBridge, ipcRenderer } = require('electron');

// Narrow, explicit bridge: the renderer never gets Node access.
contextBridge.exposeInMainWorld('spinestageNative', {
  /** Native folder dialog; returns the absolute path or null. */
  pickFolderPath: () => ipcRenderer.invoke('native:pick-folder'),
  /** Reveal a file/folder in Windows Explorer (Finder on macOS). */
  showItemInFolder: (p) => ipcRenderer.invoke('native:show-item', p),
  revealInNewWindow: (p) => ipcRenderer.invoke('native:reveal-new', p),
  /** Open a folder in the file manager. */
  openPath: (p) => ipcRenderer.invoke('native:open-path', p),
  /** Move to Recycle Bin. */
  trashItem: (p) => ipcRenderer.invoke('native:trash', p),
  /** Start a native OS file drag (e.g. onto the Spine window). Call from a dragstart handler. */
  startDrag: (p) => ipcRenderer.send('native:start-drag', p),
  exists: (p) => ipcRenderer.invoke('native:exists', p),
  /** Shared library file next to the project (library-data/library.json). */
  libraryRead: (kind) => ipcRenderer.invoke('library:read', kind),
  libraryWrite: (kind, text) => ipcRenderer.invoke('library:write', kind, text),
  libraryPath: () => ipcRenderer.invoke('library:path'),
});
