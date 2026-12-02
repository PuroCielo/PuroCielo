const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('PuroDesktop', {
  onAlignmentProgress: callback => { const listener = (_event, data) => callback(data); ipcRenderer.on('alignment-progress', listener); return () => ipcRenderer.removeListener('alignment-progress', listener); },
  onVisibility: callback => { if (typeof callback === 'function') ipcRenderer.on('window-visibility', (_event, visible) => callback(visible)); },
  storageInfo: () => ipcRenderer.invoke('storage-info'),
  clearCache: category => ipcRenderer.invoke('clear-cache', category),
  checkUpdate: () => ipcRenderer.invoke('check-update'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  forceAlign: payload => ipcRenderer.invoke('force-align', payload),
  alignLyrics: payload => ipcRenderer.invoke('align-lyrics', payload),
  cancelAlignment: () => ipcRenderer.invoke('cancel-alignment'),
  fetchText: url => ipcRenderer.invoke('fetch-text', url),
});
