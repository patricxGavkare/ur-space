const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const fs = require('fs');
const path = require('path');

let mainWindow = null;

function createWindow() {
  const iconPath = path.join(__dirname, 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#020617',
    title: 'UR_SPACE - Infinite Visual Desktop',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
    },
    autoHideMenuBar: true,
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';

  if (process.env.NODE_ENV === 'development') {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// 1. Open local PC file directly in native application (Acrobat, MS Word, Notepad, etc.)
ipcMain.handle('open-file-path', async (_event, filePath) => {
  if (!filePath) return { success: false, error: 'No path provided' };
  try {
    const error = await shell.openPath(filePath);
    if (error) {
      return { success: false, error };
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// 2. Reveal file in Windows Explorer
ipcMain.handle('show-item-in-folder', async (_event, filePath) => {
  if (!filePath) return;
  shell.showItemInFolder(filePath);
});

// 3. Native Windows File Picker
ipcMain.handle('select-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select a document to pin to UR_SPACE',
    properties: ['openFile'],
    filters: [
      { name: 'All Documents', extensions: ['pdf', 'doc', 'docx', 'ppt', 'pptx', 'txt', 'md', 'png', 'jpg', 'jpeg', 'zip'] },
      { name: 'PDF Files', extensions: ['pdf'] },
      { name: 'Word Documents', extensions: ['doc', 'docx'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  const selectedPath = result.filePaths[0];
  const fileName = path.basename(selectedPath);
  const ext = path.extname(selectedPath).toLowerCase();
  
  let fileType = 'generic';
  if (ext === '.pdf') fileType = 'pdf';
  else if (ext === '.doc' || ext === '.docx') fileType = 'word';
  else if (['.c', '.cpp', '.java', '.py', '.js', '.ts', '.html', '.css'].includes(ext)) fileType = 'code';
  else if (['.png', '.jpg', '.jpeg', '.svg', '.gif'].includes(ext)) fileType = 'image';

  return {
    fileName,
    filePath: selectedPath,
    fileType
  };
});

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
