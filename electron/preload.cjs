const { contextBridge, ipcRenderer, webUtils } = require('electron');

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
  /** The Library folder ('' until chosen) and choosing it (the shared file moves into it). */
  libraryHome: () => ipcRenderer.invoke('library:home'),
  setLibraryHome: (p) => ipcRenderer.invoke('library:set-home', p),
  /** Add pack: next free Pack_NN name, pick the source folder, copy/move it into the Library folder. */
  nextPackName: () => ipcRenderer.invoke('library:next-pack-name'),
  pickPackSource: () => ipcRenderer.invoke('library:pick-source'),
  addPack: (o) => ipcRenderer.invoke('library:add-pack', o),
  /** A dropped folder: its absolute path, then the same summary as pickPackSource. */
  pathForFile: (f) => {
    try {
      return webUtils.getPathForFile(f) || '';
    } catch {
      return '';
    }
  },
  inspectPackSource: (p) => ipcRenderer.invoke('library:inspect-source', p),
  onAddPackProgress: (cb) => {
    const h = (_e, p) => cb(p);
    ipcRenderer.on('library:add-progress', h);
    return () => ipcRenderer.removeListener('library:add-progress', h);
  },
  /** Import to Spine: tool check, file info (version, skeletons), import job, its log lines and cancel. */
  spineEnv: (spineExe) => ipcRenderer.invoke('spine:env', spineExe),
  spineInfo: (file, spineExe) => ipcRenderer.invoke('spine:info', file, spineExe),
  spineImport: (opts, spineExe) => ipcRenderer.invoke('spine:import', opts, spineExe),
  spineCancel: () => ipcRenderer.invoke('spine:cancel'),
  spinePrepare: (opts, spineExe) => ipcRenderer.invoke('spine:prepare', opts, spineExe),
  spineOpenProject: () => ipcRenderer.invoke('spine:open-project'),
  openInSpine: (file, spineExe) => ipcRenderer.invoke('spine:open-in-spine', file, spineExe),
  pickSpineFile: (kind) => ipcRenderer.invoke('spine:pick-file', kind),
  onSpineLog: (cb) => {
    const h = (_e, line) => cb(line);
    ipcRenderer.on('spine:log', h);
    return () => ipcRenderer.removeListener('spine:log', h);
  },
});
