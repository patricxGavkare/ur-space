const { app, BrowserWindow, ipcMain, shell, dialog, safeStorage, nativeImage } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

let mainWindow = null;
let tempWriteCounter = 0;

const BACKUP_INTERVAL_MS = 10 * 60 * 1000;
const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

function getUserDataPaths() {
  const userData = app.getPath('userData');
  return {
    userData,
    secretsFile: path.join(userData, 'secrets.json'),
    thumbsDir: path.join(userData, 'thumbs'),
  };
}

async function renameWithRetry(tmpPath, targetPath) {
  const delays = [25, 50, 100];
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      await fs.promises.rename(tmpPath, targetPath);
      return;
    } catch (err) {
      if (!err || !RETRYABLE_RENAME_CODES.has(err.code) || attempt === delays.length) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
}

async function atomicWriteFile(targetPath, content) {
  const dir = path.dirname(targetPath);
  await fs.promises.mkdir(dir, { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${++tempWriteCounter}.tmp`;
  try {
    await fs.promises.writeFile(tmpPath, content, 'utf8');
    await renameWithRetry(tmpPath, targetPath);
  } catch (err) {
    try {
      await fs.promises.unlink(tmpPath);
    } catch {
      // Ignore cleanup error
    }
    throw err;
  }
}

/**
 * Registers `<channelPrefix>:load`, `<channelPrefix>:save`, and `<channelPrefix>:save-sync`
 * with atomic writes, 3 rolling 10-minute backups, write-sequence ordering, and corrupted-file recovery.
 */
function registerJsonFileStore({ channelPrefix, filePrefix, isValid }) {
  let saveQueue = Promise.resolve();
  let lastBackupTime = 0;
  let hasLoaded = false;
  let latestWriteSeq = 0;

  const getStorePaths = () => {
    const userData = app.getPath('userData');
    return {
      userData,
      mainFile: path.join(userData, `${filePrefix}.json`),
      backupFile: (index) => path.join(userData, `${filePrefix}.bak${index}.json`),
    };
  };

  const rotateBackupsIfDue = async (storePaths) => {
    try {
      await fs.promises.access(storePaths.mainFile, fs.constants.F_OK);
    } catch {
      return;
    }

    if (lastBackupTime === 0) {
      try {
        const stat = await fs.promises.stat(storePaths.backupFile(1));
        lastBackupTime = stat.mtimeMs;
      } catch {
        lastBackupTime = 0;
      }
    }

    const now = Date.now();
    if (now - lastBackupTime < BACKUP_INTERVAL_MS) {
      return;
    }

    const bak1 = storePaths.backupFile(1);
    const bak2 = storePaths.backupFile(2);
    const bak3 = storePaths.backupFile(3);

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

    await fs.promises.copyFile(storePaths.mainFile, bak1);
    lastBackupTime = now;
  };

  const rotateBackupsSyncIfDue = (storePaths) => {
    if (!fs.existsSync(storePaths.mainFile)) return;
    const bak1 = storePaths.backupFile(1);
    const bak2 = storePaths.backupFile(2);
    const bak3 = storePaths.backupFile(3);

    if (lastBackupTime === 0 && fs.existsSync(bak1)) {
      try {
        lastBackupTime = fs.statSync(bak1).mtimeMs;
      } catch {
        lastBackupTime = 0;
      }
    }

    const now = Date.now();
    if (now - lastBackupTime < BACKUP_INTERVAL_MS) return;

    if (fs.existsSync(bak2)) fs.copyFileSync(bak2, bak3);
    if (fs.existsSync(bak1)) fs.copyFileSync(bak1, bak2);
    fs.copyFileSync(storePaths.mainFile, bak1);
    lastBackupTime = now;
  };

  ipcMain.handle(`${channelPrefix}:load`, async () => {
    const storePaths = getStorePaths();
    try {
      const raw = await fs.promises.readFile(storePaths.mainFile, 'utf8');
      const parsed = JSON.parse(raw);
      if (!isValid(parsed)) {
        throw new Error(`Invalid ${filePrefix} store structure`);
      }
      hasLoaded = true;
      return parsed;
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        hasLoaded = true;
        return null;
      }

      for (const idx of [1, 2, 3]) {
        const bakPath = storePaths.backupFile(idx);
        try {
          const bakRaw = await fs.promises.readFile(bakPath, 'utf8');
          const bakParsed = JSON.parse(bakRaw);
          if (isValid(bakParsed)) {
            hasLoaded = true;
            return {
              ...bakParsed,
              recoveredFrom: `${filePrefix}.bak${idx}.json`,
            };
          }
        } catch {
          // Try next backup
        }
      }

      hasLoaded = false;
      return { error: true, filePath: storePaths.mainFile };
    }
  });

  ipcMain.handle(`${channelPrefix}:save`, async (_event, payload) => {
    if (!hasLoaded) {
      return false;
    }
    const storePaths = getStorePaths();
    const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
    const writeSeq = ++latestWriteSeq;
    let writeSucceeded = true;

    saveQueue = saveQueue
      .catch(() => undefined)
      .then(async () => {
        if (writeSeq !== latestWriteSeq) {
          return;
        }
        try {
          await rotateBackupsIfDue(storePaths);
          await atomicWriteFile(storePaths.mainFile, serialized);
        } catch (err) {
          console.error(`[UR_SPACE] Failed to save ${filePrefix}:`, err);
          writeSucceeded = false;
        }
      });

    await saveQueue;
    return writeSucceeded;
  });

  ipcMain.on(`${channelPrefix}:save-sync`, (event, payload) => {
    if (!hasLoaded) {
      event.returnValue = false;
      return;
    }
    const storePaths = getStorePaths();
    ++latestWriteSeq;
    const tmpPath = `${storePaths.mainFile}.${process.pid}.${++tempWriteCounter}.tmp`;
    try {
      const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
      fs.mkdirSync(storePaths.userData, { recursive: true });
      rotateBackupsSyncIfDue(storePaths);
      fs.writeFileSync(tmpPath, serialized, 'utf8');
      fs.renameSync(tmpPath, storePaths.mainFile);
      event.returnValue = true;
    } catch (err) {
      console.error(`[UR_SPACE] Failed sync save for ${filePrefix}:`, err);
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
      event.returnValue = false;
    }
  });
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

function isValidJournalStoreObject(parsed) {
  return Boolean(
    parsed &&
      typeof parsed === 'object' &&
      parsed.config &&
      typeof parsed.config === 'object' &&
      Array.isArray(parsed.config.questions) &&
      Array.isArray(parsed.config.habits) &&
      Array.isArray(parsed.config.pillars) &&
      parsed.entries &&
      typeof parsed.entries === 'object' &&
      !Array.isArray(parsed.entries)
  );
}

function isValidSleepStoreObject(parsed) {
  return Boolean(
    parsed &&
      typeof parsed === 'object' &&
      parsed.config &&
      typeof parsed.config === 'object' &&
      typeof parsed.config.goalMinutes === 'number' &&
      parsed.entries &&
      typeof parsed.entries === 'object' &&
      !Array.isArray(parsed.entries)
  );
}

// 4. File-based Workspace, Journal & Sleep Stores
registerJsonFileStore({
  channelPrefix: 'store',
  filePrefix: 'workspaces',
  isValid: isValidWorkspaceStoreObject,
});

registerJsonFileStore({
  channelPrefix: 'journal',
  filePrefix: 'journal',
  isValid: isValidJournalStoreObject,
});

registerJsonFileStore({
  channelPrefix: 'sleep',
  filePrefix: 'sleep',
  isValid: isValidSleepStoreObject,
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

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
