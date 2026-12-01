const { app, BrowserWindow, ipcMain, shell, dialog, safeStorage, nativeImage } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

let mainWindow = null;
let saveQueue = Promise.resolve();
let lastBackupTime = 0;
let hasLoadedStore = false;

const BACKUP_INTERVAL_MS = 10 * 60 * 1000;

function getUserDataPaths() {
  const userData = app.getPath('userData');
  return {
    userData,
    workspacesFile: path.join(userData, 'workspaces.json'),
    secretsFile: path.join(userData, 'secrets.json'),
    thumbsDir: path.join(userData, 'thumbs'),
    backupFile: (index) => path.join(userData, `workspaces.bak${index}.json`),
  };
}

async function atomicWriteFile(targetPath, content) {
  const dir = path.dirname(targetPath);
  await fs.promises.mkdir(dir, { recursive: true });
  const tmpPath = `${targetPath}.tmp`;
  await fs.promises.writeFile(tmpPath, content, 'utf8');
  await fs.promises.rename(tmpPath, targetPath);
}

async function rotateBackupsIfDue(paths) {
  try {
    await fs.promises.access(paths.workspacesFile, fs.constants.F_OK);
  } catch {
    return;
  }

  if (lastBackupTime === 0) {
    try {
      const stat = await fs.promises.stat(paths.backupFile(1));
      lastBackupTime = stat.mtimeMs;
    } catch {
      lastBackupTime = 0;
    }
  }

  const now = Date.now();
  if (now - lastBackupTime < BACKUP_INTERVAL_MS) {
    return;
  }

  const bak1 = paths.backupFile(1);
  const bak2 = paths.backupFile(2);
  const bak3 = paths.backupFile(3);

  try {
    await fs.promises.access(bak2, fs.constants.F_OK);
    await fs.promises.copyFile(bak2, bak3);
  } catch {
    // bak2 does not exist yet
  }

  try {
    await fs.promises.access(bak1, fs.constants.F_OK);
    await fs.promises.copyFile(bak1, bak2);
  } catch {
    // bak1 does not exist yet
  }

  await fs.promises.copyFile(paths.workspacesFile, bak1);
  lastBackupTime = now;
}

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

// 1. Open local PC file directly in native application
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
      { name: 'All Documents', extensions: ['pdf', 'doc', 'docx', 'ppt', 'pptx', 'txt', 'md', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'avif', 'ico', 'heic', 'zip'] },
      { name: 'PDF Files', extensions: ['pdf'] },
      { name: 'Word Documents', extensions: ['doc', 'docx'] },
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico', 'heic'] },
      { name: 'All Files', extensions: ['*'] },
    ],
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
  else if (['.c', '.cpp', '.java', '.py', '.js', '.ts', '.tsx', '.jsx', '.html', '.css', '.json', '.sql', '.md'].includes(ext)) fileType = 'code';
  else if (['.png', '.jpg', '.jpeg', '.svg', '.gif', '.webp', '.bmp', '.heic', '.avif', '.ico'].includes(ext)) fileType = 'image';

  return {
    fileName,
    filePath: selectedPath,
    fileType,
  };
});

function isValidWorkspaceStoreObject(parsed) {
  return Boolean(parsed && typeof parsed === 'object' && Array.isArray(parsed.workspaces) && parsed.workspaces.length > 0);
}

// 4. File-based Workspace Store
ipcMain.handle('store:load', async () => {
  const paths = getUserDataPaths();
  try {
    const raw = await fs.promises.readFile(paths.workspacesFile, 'utf8');
    const parsed = JSON.parse(raw);
    if (!isValidWorkspaceStoreObject(parsed)) {
      throw new Error('Invalid workspace store structure');
    }
    hasLoadedStore = true;
    return parsed;
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      hasLoadedStore = true;
      return null;
    }

    // Read or parse error: try rolling backups workspaces.bak1..3.json in order
    for (const idx of [1, 2, 3]) {
      const bakPath = paths.backupFile(idx);
      try {
        const bakRaw = await fs.promises.readFile(bakPath, 'utf8');
        const bakParsed = JSON.parse(bakRaw);
        if (isValidWorkspaceStoreObject(bakParsed)) {
          hasLoadedStore = true;
          return {
            ...bakParsed,
            recoveredFrom: `workspaces.bak${idx}.json`,
          };
        }
      } catch {
        // Try next backup
      }
    }

    hasLoadedStore = false;
    return { error: true, filePath: paths.workspacesFile };
  }
});

ipcMain.handle('store:save', async (_event, payload) => {
  if (!hasLoadedStore) {
    return false;
  }
  const paths = getUserDataPaths();
  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);

  saveQueue = saveQueue
    .catch(() => undefined)
    .then(async () => {
      await rotateBackupsIfDue(paths);
      await atomicWriteFile(paths.workspacesFile, serialized);
    });

  await saveQueue;
  return true;
});

ipcMain.on('store:save-sync', (event, payload) => {
  if (!hasLoadedStore) {
    event.returnValue = false;
    return;
  }
  const paths = getUserDataPaths();
  try {
    const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
    fs.mkdirSync(paths.userData, { recursive: true });
    const tmpPath = `${paths.workspacesFile}.tmp`;
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    fs.renameSync(tmpPath, paths.workspacesFile);
    event.returnValue = true;
  } catch {
    event.returnValue = false;
  }
});

// 5. Encrypted Secret Store via Electron safeStorage
ipcMain.handle('secret:set', async (_event, name, value) => {
  if (!name || typeof name !== 'string') return false;
  const paths = getUserDataPaths();
  let secrets = {};
  try {
    const raw = await fs.promises.readFile(paths.secretsFile, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') secrets = parsed;
  } catch {
    secrets = {};
  }

  if (!value) {
    delete secrets[name];
  } else if (safeStorage.isEncryptionAvailable()) {
    const encryptedBuf = safeStorage.encryptString(String(value));
    secrets[name] = { encrypted: true, data: encryptedBuf.toString('base64') };
  } else {
    secrets[name] = { encrypted: false, data: Buffer.from(String(value), 'utf8').toString('base64') };
  }

  await atomicWriteFile(paths.secretsFile, JSON.stringify(secrets, null, 2));
  return true;
});

ipcMain.handle('secret:get', async (_event, name) => {
  if (!name || typeof name !== 'string') return null;
  const paths = getUserDataPaths();
  try {
    const raw = await fs.promises.readFile(paths.secretsFile, 'utf8');
    const secrets = JSON.parse(raw);
    const entry = secrets?.[name];
    if (!entry || typeof entry.data !== 'string') return null;

    const buf = Buffer.from(entry.data, 'base64');
    if (entry.encrypted) {
      if (!safeStorage.isEncryptionAvailable()) return null;
      return safeStorage.decryptString(buf);
    }
    return buf.toString('utf8');
  } catch {
    return null;
  }
});

// 6. File Existence & Cached Native Thumbnails
ipcMain.handle('file:exists', async (_event, filePath) => {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    await fs.promises.access(filePath, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
});

const MAX_IMAGE_FALLBACK_BYTES = 15 * 1024 * 1024;

const IMAGE_FALLBACK_MIME_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
};

async function readImageAsDataUrl(filePath) {
  if (!filePath || typeof filePath !== 'string') return null;
  try {
    const ext = path.extname(filePath).toLowerCase();
    const mime = IMAGE_FALLBACK_MIME_TYPES[ext];
    if (!mime) return null; // Skips non-images and .heic

    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_IMAGE_FALLBACK_BYTES) {
      return null;
    }

    const buf = await fs.promises.readFile(filePath);
    if (!buf || buf.length === 0) return null;
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

ipcMain.handle('file:read-image', async (_event, filePath) => {
  return readImageAsDataUrl(filePath);
});

ipcMain.handle('file:thumbnail', async (_event, filePath, size = 256) => {
  if (!filePath || typeof filePath !== 'string') return null;
  const targetSize = typeof size === 'number' && Number.isFinite(size) && size > 0
    ? Math.round(size)
    : 256;

  try {
    const stat = await fs.promises.stat(filePath);
    const hash = crypto
      .createHash('sha256')
      .update(`${filePath}|${stat.mtimeMs}|${targetSize}`)
      .digest('hex');

    const paths = getUserDataPaths();
    const cachedPngPath = path.join(paths.thumbsDir, `${hash}.png`);

    try {
      const cachedBuf = await fs.promises.readFile(cachedPngPath);
      if (cachedBuf.length > 0) {
        return `data:image/png;base64,${cachedBuf.toString('base64')}`;
      }
    } catch {
      // Cache miss; generate below
    }

    try {
      const image = await nativeImage.createThumbnailFromPath(filePath, {
        width: targetSize,
        height: targetSize,
      });
      if (image && !image.isEmpty()) {
        const pngBuf = image.toPNG();
        if (pngBuf && pngBuf.length > 0) {
          await fs.promises.mkdir(paths.thumbsDir, { recursive: true });
          await fs.promises.writeFile(cachedPngPath, pngBuf);
          return `data:image/png;base64,${pngBuf.toString('base64')}`;
        }
      }
    } catch {
      // Fall through to raw image data URL fallback if eligible
    }

    return await readImageAsDataUrl(filePath);
  } catch {
    return null;
  }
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
