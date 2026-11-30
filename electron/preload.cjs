const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electron', {
  openPath: (filePath) => ipcRenderer.invoke('open-file-path', filePath),
  showItemInFolder: (filePath) => ipcRenderer.invoke('show-item-in-folder', filePath),
  selectFile: () => ipcRenderer.invoke('select-file'),
  isDesktop: true,
});
