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
  /** Absolute path of a folder from its name and a few entry names (null if not found). */
  locateFolder: (name, sample, hints) => ipcRenderer.invoke('native:locate-folder', name, sample, hints),
  /** Shared library file next to the project (library-data/library.json). */
  libraryRead: (kind) => ipcRenderer.invoke('library:read', kind),
  libraryWrite: (kind, text) => ipcRenderer.invoke('library:write', kind, text),
  libraryPath: () => ipcRenderer.invoke('library:path'),
  /** Import to Spine: tool check, file info (version, skeletons), import job, its log lines and cancel. */
  spineEnv: (spineExe) => ipcRenderer.invoke('spine:env', spineExe),
  spineInfo: (file, spineExe) => ipcRenderer.invoke('spine:info', file, spineExe),
  spineImport: (opts, spineExe) => ipcRenderer.invoke('spine:import', opts, spineExe),
  spineCancel: () => ipcRenderer.invoke('spine:cancel'),
  pickSpineFile: (kind) => ipcRenderer.invoke('spine:pick-file', kind),
  onSpineLog: (cb) => {
    const h = (_e, line) => cb(line);
    ipcRenderer.on('spine:log', h);
    return () => ipcRenderer.removeListener('spine:log', h);
  },
});
