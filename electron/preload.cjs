const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('electron', {
  openPath: (filePath) => ipcRenderer.invoke('open-file-path', filePath),
  showItemInFolder: (filePath) => ipcRenderer.invoke('show-item-in-folder', filePath),
  selectFile: () => ipcRenderer.invoke('select-file'),
  getPathForFile: (file) => webUtils.getPathForFile(file),
  storeLoad: () => ipcRenderer.invoke('store:load'),
  storeSave: (data) => ipcRenderer.invoke('store:save', data),
  storeSaveSync: (data) => ipcRenderer.sendSync('store:save-sync', data),
  journalLoad: () => ipcRenderer.invoke('journal:load'),
  journalSave: (data) => ipcRenderer.invoke('journal:save', data),
  journalSaveSync: (data) => ipcRenderer.sendSync('journal:save-sync', data),
  sleepLoad: () => ipcRenderer.invoke('sleep:load'),
  sleepSave: (data) => ipcRenderer.invoke('sleep:save', data),
  sleepSaveSync: (data) => ipcRenderer.sendSync('sleep:save-sync', data),
  secretSet: (name, value) => ipcRenderer.invoke('secret:set', name, value),
  secretGet: (name) => ipcRenderer.invoke('secret:get', name),
  fileExists: (filePath) => ipcRenderer.invoke('file:exists', filePath),
  fileThumbnail: (filePath, size) => ipcRenderer.invoke('file:thumbnail', filePath, size),
  fileReadImage: (filePath) => ipcRenderer.invoke('file:read-image', filePath),
  isDesktop: true,
});
