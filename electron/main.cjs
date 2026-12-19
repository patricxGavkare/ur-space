const { app, BrowserWindow, ipcMain, screen, shell, dialog, safeStorage, nativeImage, session } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { createLogger } = require('./logger.cjs');
const { atomicWriteFile, registerJsonFileStore } = require('./storeManager.cjs');
const { createUiStateManager } = require('./uiState.cjs');
const { getFileIdentity, resolveMovedFile } = require('./fileRelink.cjs');

let mainWindow = null;

function parseAllowedExternalHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

const logger = createLogger({
  getLogsDir: () => path.join(app.getPath('userData'), 'logs'),
});

process.on('uncaughtException', (err) => {
  logger.error(`uncaughtException: ${err && err.stack ? err.stack : String(err)}`);
});

process.on('unhandledRejection', (reason) => {
  logger.error(
    `unhandledRejection: ${reason && reason.stack ? reason.stack : String(reason)}`
  );
});

function getUserDataPaths() {
  const userData = app.getPath('userData');
  return {
    userData,
    secretsFile: path.join(userData, 'secrets.json'),
    thumbsDir: path.join(userData, 'thumbs'),
    uiStateFile: path.join(userData, 'ui-state.json'),
  };
}

const uiStateManager = createUiStateManager({
  getFilePath: () => getUserDataPaths().uiStateFile,
  getDocumentsDir: () => {
    try {
      return app.getPath('documents');
    } catch {
      return undefined;
    }
  },
  logger,
});

function getDialogDefaultPath(kind) {
  return uiStateManager.getDialogDefaultPath(kind);
}

function rememberDialogDir(kind, pickedPath) {
  return uiStateManager.rememberDialogDir(kind, pickedPath);
}

function createWindow() {
  const iconPath = path.join(__dirname, 'icon.ico');
  const { workAreaSize } = screen.getPrimaryDisplay();
  const initialWidth = Math.min(1400, Math.max(1024, workAreaSize.width - 40));
  const initialHeight = Math.min(820, Math.max(700, workAreaSize.height - 40));

  mainWindow = new BrowserWindow({
    width: initialWidth,
    height: initialHeight,
    minWidth: 1024,
    minHeight: 700,
    show: false,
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

  mainWindow.once('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.maximize();
    mainWindow.show();
    mainWindow.focus();
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
  const distIndexPath = path.join(__dirname, '../dist/index.html');
  const packagedAppUrl = pathToFileURL(distIndexPath).href;
  let devBaseUrl = 'http://localhost:5173';
  try {
    const devParsed = new URL(devUrl);
    devBaseUrl = `${devParsed.origin}${devParsed.pathname}`.replace(/\/$/, '').toLowerCase();
  } catch {
    devBaseUrl = 'http://localhost:5173';
  }

  const isAllowedAppNavigationUrl = (targetUrl) => {
    if (!targetUrl || typeof targetUrl !== 'string') return false;
    try {
      const parsed = new URL(targetUrl);
      const normalized = `${parsed.origin}${parsed.pathname}`.replace(/\/$/, '').toLowerCase();
      if (process.env.NODE_ENV === 'development') {
        return normalized === devBaseUrl;
      }
      // file:// URLs have origin "null", so compare href without query/hash
      const strippedFileHref = parsed.href.split('#')[0].split('?')[0].toLowerCase();
      return parsed.protocol === 'file:' && strippedFileHref === packagedAppUrl.toLowerCase();
    } catch {
      return false;
    }
  };

  // Security hardening on mainWindow WebContents & default session
  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    if (!isAllowedAppNavigationUrl(navigationUrl)) {
      event.preventDefault();
      logger.warn(`Blocked mainWindow navigation to disallowed URL: ${navigationUrl}`);
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const safeHttpUrl = parseAllowedExternalHttpUrl(url);
    if (safeHttpUrl) {
      void shell.openExternal(safeHttpUrl).catch((err) => {
        logger.warn(`Failed to open external URL (${safeHttpUrl}): ${err && err.message}`);
      });
    } else {
      logger.warn(`Blocked window.open for disallowed URL: ${url}`);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
    logger.warn('Blocked attempt to attach a <webview>');
  });

  mainWindow.webContents.session.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'clipboard-sanitized-write');
  });

  if (process.env.NODE_ENV === 'development') {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(distIndexPath);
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

// 1b. Open external http/https URL safely
ipcMain.handle('open-external-url', async (_event, rawUrl) => {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { success: false, error: 'No URL provided' };
  }
  const safeHttpUrl = parseAllowedExternalHttpUrl(rawUrl);
  if (!safeHttpUrl) {
    return { success: false, error: 'Only http:// and https:// URLs are allowed.' };
  }
  try {
    await shell.openExternal(safeHttpUrl);
    return { success: true };
  } catch {
    return { success: false, error: 'Failed to open external URL.' };
  }
});

// 2. Reveal file in Windows Explorer
ipcMain.handle('show-item-in-folder', async (_event, filePath) => {
  if (!filePath) return;
  shell.showItemInFolder(filePath);
});

const FILE_PICKER_FILTERS = [
  { name: 'All Documents', extensions: ['pdf', 'doc', 'docx', 'ppt', 'pptx', 'txt', 'md', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'avif', 'ico', 'heic', 'zip'] },
  { name: 'PDF Files', extensions: ['pdf'] },
  { name: 'Word Documents', extensions: ['doc', 'docx'] },
  { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico', 'heic'] },
  { name: 'All Files', extensions: ['*'] },
];

function buildPickedFileEntry(selectedPath) {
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
}

// 3. Native Windows File Picker (single & multi-select)
function showOpenDialogSafe(options) {
  return mainWindow && !mainWindow.isDestroyed()
    ? dialog.showOpenDialog(mainWindow, options)
    : dialog.showOpenDialog(options);
}

function showSaveDialogSafe(options) {
  return mainWindow && !mainWindow.isDestroyed()
    ? dialog.showSaveDialog(mainWindow, options)
    : dialog.showSaveDialog(options);
}

function showMessageBoxSafe(options) {
  return mainWindow && !mainWindow.isDestroyed()
    ? dialog.showMessageBox(mainWindow, options)
    : dialog.showMessageBox(options);
}

ipcMain.handle('select-file', async (_event, options) => {
  let startDefaultPath;
  const rawStart = options && typeof options === 'object' ? options.startPath : undefined;
  if (typeof rawStart === 'string' && rawStart.trim()) {
    try {
      const resolvedStart = path.resolve(rawStart.trim());
      const startDir = uiStateManager.isExistingDir(resolvedStart)
        ? resolvedStart
        : path.dirname(resolvedStart);
      startDefaultPath = uiStateManager.resolveNearestExistingDir(startDir) || undefined;
    } catch {
      startDefaultPath = undefined;
    }
  }
  const defaultPath = startDefaultPath || getDialogDefaultPath('files');
  const result = await showOpenDialogSafe({
    title: 'Select a document to pin to UR_SPACE',
    ...(defaultPath ? { defaultPath } : {}),
    properties: ['openFile'],
    filters: FILE_PICKER_FILTERS,
  });

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  rememberDialogDir('files', result.filePaths[0]);
  return buildPickedFileEntry(result.filePaths[0]);
});

ipcMain.handle('select-files', async () => {
  const defaultPath = getDialogDefaultPath('files');
  const result = await showOpenDialogSafe({
    title: 'Select one or more documents to pin to UR_SPACE',
    ...(defaultPath ? { defaultPath } : {}),
    properties: ['openFile', 'multiSelections'],
    filters: FILE_PICKER_FILTERS,
  });

  if (result.canceled || result.filePaths.length === 0) {
    return [];
  }

  rememberDialogDir('files', result.filePaths[0]);
  return result.filePaths.map(buildPickedFileEntry);
});

ipcMain.handle('select-audio-file', async () => {
  const defaultPath = getDialogDefaultPath('audio');
  const result = await showOpenDialogSafe({
    title: 'Select explanation audio recording',
    ...(defaultPath ? { defaultPath } : {}),
    properties: ['openFile'],
    filters: [
      { name: 'Audio Files', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'webm', 'opus'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  rememberDialogDir('audio', result.filePaths[0]);
  return result.filePaths[0];
});

ipcMain.handle('ui:remember-dir', async (_event, dirPath) => {
  return uiStateManager.rememberExistingDir('files', dirPath);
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

function isValidDsaStoreObject(parsed) {
  return Boolean(
    parsed &&
      typeof parsed === 'object' &&
      parsed.config &&
      typeof parsed.config === 'object' &&
      typeof parsed.config.weeklyGoal === 'number' &&
      parsed.entries &&
      typeof parsed.entries === 'object' &&
      !Array.isArray(parsed.entries)
  );
}

function isValidAnnotationsStoreObject(parsed) {
  return Boolean(
    parsed &&
      typeof parsed === 'object' &&
      parsed.docs &&
      typeof parsed.docs === 'object' &&
      !Array.isArray(parsed.docs)
  );
}

function isValidDailyChecklistStoreObject(parsed) {
  return Boolean(
    parsed &&
      typeof parsed === 'object' &&
      Array.isArray(parsed.template) &&
      parsed.settings &&
      typeof parsed.settings === 'object' &&
      !Array.isArray(parsed.settings) &&
      parsed.days &&
      typeof parsed.days === 'object' &&
      !Array.isArray(parsed.days)
  );
}

// 4. File-based Workspace, Journal, Sleep, DSA, Annotations & Daily Checklist Stores
const storeHandles = [
  registerJsonFileStore({
    ipcMain,
    getUserDataDir: () => app.getPath('userData'),
    channelPrefix: 'store',
    filePrefix: 'workspaces',
    isValid: isValidWorkspaceStoreObject,
    logger,
  }),
  registerJsonFileStore({
    ipcMain,
    getUserDataDir: () => app.getPath('userData'),
    channelPrefix: 'journal',
    filePrefix: 'journal',
    isValid: isValidJournalStoreObject,
    logger,
  }),
  registerJsonFileStore({
    ipcMain,
    getUserDataDir: () => app.getPath('userData'),
    channelPrefix: 'sleep',
    filePrefix: 'sleep',
    isValid: isValidSleepStoreObject,
    logger,
  }),
  registerJsonFileStore({
    ipcMain,
    getUserDataDir: () => app.getPath('userData'),
    channelPrefix: 'dsa',
    filePrefix: 'dsa',
    isValid: isValidDsaStoreObject,
    logger,
  }),
  registerJsonFileStore({
    ipcMain,
    getUserDataDir: () => app.getPath('userData'),
    channelPrefix: 'annotations',
    filePrefix: 'annotations',
    isValid: isValidAnnotationsStoreObject,
    logger,
  }),
  registerJsonFileStore({
    ipcMain,
    getUserDataDir: () => app.getPath('userData'),
    channelPrefix: 'dailyChecklist',
    filePrefix: 'dailyChecklist',
    isValid: isValidDailyChecklistStoreObject,
    logger,
  }),
];

ipcMain.handle('app:open-logs-folder', async () => {
  const logsDir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  const err = await shell.openPath(logsDir);
  if (err) {
    logger.warn(`Failed to open logs folder: ${err}`);
    return { success: false, error: err };
  }
  return { success: true, logsDir };
});

ipcMain.handle('app:backup-all-now', () => {
  const backups = [];
  for (const handle of storeHandles) {
    const name = handle.takeBackupNowSync('pre-import');
    if (name) backups.push(name);
  }
  return { ok: true, backups };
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

// 6.5 Statement Export (Native Save Dialog, Folder Export, Offline Print-to-PDF)
function toBuffer(bytes) {
  if (typeof bytes === 'string') {
    return Buffer.from(bytes, 'utf8');
  }
  if (Buffer.isBuffer(bytes)) {
    return bytes;
  }
  if (ArrayBuffer.isView(bytes)) {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  if (bytes instanceof ArrayBuffer) {
    return Buffer.from(bytes);
  }
  if (Array.isArray(bytes)) {
    return Buffer.from(bytes);
  }
  throw new Error('Unsupported byte payload for export.');
}

ipcMain.handle('export:save-file', async (_event, payload) => {
  const { defaultName, from, to, ext, formatLabel, bytes, title, originalFilePath } = payload || {};
  const safeExt = String(ext || 'bin').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'bin';
  const fallbackName =
    from && to
      ? `UR_SPACE_Report_${from}_to_${to}.${safeExt}`
      : `UR_SPACE_Report.${safeExt}`;
  const suggestedName = typeof defaultName === 'string' && defaultName.trim() ? defaultName.trim() : fallbackName;

  const filterMap = {
    pdf: [{ name: 'PDF Document', extensions: ['pdf'] }],
    xlsx: [{ name: 'Excel Workbook', extensions: ['xlsx'] }],
    csv: [{ name: 'CSV File', extensions: ['csv'] }],
    md: [{ name: 'Markdown Document', extensions: ['md'] }],
    png: [{ name: 'PNG Image', extensions: ['png'] }],
  };

  const exportDir = getDialogDefaultPath('export');
  const defaultSavePath = exportDir
    ? path.join(exportDir, path.basename(suggestedName))
    : suggestedName;

  const result = await showSaveDialogSafe({
    title: typeof title === 'string' && title.trim() ? title.trim() : 'Save UR_SPACE Report',
    defaultPath: defaultSavePath,
    filters: filterMap[safeExt] || [{ name: 'All Files', extensions: ['*'] }],
  });

  if (result.canceled || !result.filePath) {
    return null;
  }

  if (typeof originalFilePath === 'string' && originalFilePath.trim()) {
    try {
      const chosenResolved = path.resolve(result.filePath).toLowerCase();
      const origResolved = path.resolve(originalFilePath).toLowerCase();
      if (chosenResolved === origResolved) {
        const confirmRes = await showMessageBoxSafe({
          type: 'warning',
          buttons: ['Cancel', 'Overwrite Original'],
          defaultId: 0,
          cancelId: 0,
          title: 'Overwrite Original Image?',
          message: 'You selected the original image file.',
          detail:
            'By default, exports are saved as a separate copy so your original image is preserved. Do you still want to overwrite the original file?',
        });
        if (confirmRes.response !== 1) {
          return null;
        }
      }
    } catch {
      // Ignore path comparison errors on malformed inputs
    }
  }

  const buffer = toBuffer(bytes);
  await fs.promises.mkdir(path.dirname(result.filePath), { recursive: true });
  await fs.promises.writeFile(result.filePath, buffer);
  rememberDialogDir('export', result.filePath);
  logger.info(
    `Export saved: format=${formatLabel || safeExt} range=${from || 'n/a'}..${to || 'n/a'} path=${result.filePath}`
  );
  return { path: result.filePath };
});

ipcMain.handle('export:save-folder', async (_event, payload) => {
  const { from, to, files } = payload || {};
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('No CSV files provided for folder export.');
  }

  const exportDir = getDialogDefaultPath('export');
  const result = await showOpenDialogSafe({
    title: 'Choose Folder for CSV Report Files',
    ...(exportDir ? { defaultPath: exportDir } : {}),
    properties: ['openDirectory', 'createDirectory'],
  });

  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return null;
  }

  const folderPath = result.filePaths[0];
  rememberDialogDir('export', folderPath);
  const savedFiles = [];
  for (const file of files) {
    const safeName = path.basename(String(file?.name || 'export.csv'));
    const fullPath = path.join(folderPath, safeName);
    await fs.promises.writeFile(fullPath, toBuffer(file?.bytes ?? ''));
    savedFiles.push(fullPath);
  }

  logger.info(
    `Export saved: format=csv range=${from || 'n/a'}..${to || 'n/a'} path=${folderPath} files=${savedFiles.length}`
  );
  return {
    path: folderPath,
    firstFilePath: savedFiles[0] || folderPath,
    files: savedFiles,
  };
});

ipcMain.handle('export:pdf', async (_event, payload) => {
  const html = typeof payload === 'string' ? payload : payload?.html;
  const statementId =
    typeof payload === 'object' && payload?.statementId
      ? String(payload.statementId).replace(/[^a-zA-Z0-9_-]/g, '')
      : 'report';

  if (typeof html !== 'string' || !html.trim()) {
    throw new Error('Empty HTML content for PDF export.');
  }

  // Isolated session blocking every external network request
  const pdfSession = session.fromPartition('export-pdf-isolated');
  if (!pdfSession.__urSpaceConfigured) {
    pdfSession.__urSpaceConfigured = true;
    pdfSession.webRequest.onBeforeRequest((details, callback) => {
      const allowed =
        details.url.startsWith('data:') || details.url.startsWith('about:');
      callback({ cancel: !allowed });
    });
    pdfSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
      callback(false);
    });
  }

  const pdfWindow = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: {
      session: pdfSession,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      javascript: false,
    },
  });

  try {
    await pdfWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    const pdfBuffer = await pdfWindow.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      landscape: false,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: `<div style="width:100%;font-size:8px;font-family:sans-serif;color:#64748b;padding:0 20px;display:flex;justify-content:space-between;align-items:center;"><span>UR_SPACE · Report ${statementId}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
      margins: { top: 0.45, bottom: 0.55, left: 0.35, right: 0.35 },
    });
    return new Uint8Array(pdfBuffer);
  } finally {
    if (!pdfWindow.isDestroyed()) {
      pdfWindow.destroy();
    }
  }
});

// 6. File Existence & Cached Native Thumbnails
ipcMain.handle('file:identity', async (_event, filePath) => {
  return getFileIdentity(filePath);
});

ipcMain.handle('file:resolve-moved', async (_event, payload) => {
  const input = payload && typeof payload === 'object' ? payload : {};
  const persistedRecent = uiStateManager.getRecentDirs();
  const payloadRecent = Array.isArray(input.recentDirs) ? input.recentDirs : [];
  const mergedRecent = Array.from(new Set([...payloadRecent, ...persistedRecent])).slice(0, 10);

  return resolveMovedFile(
    {
      filePath: input.filePath,
      fileId: input.fileId ?? null,
      size: input.size,
      mtimeMs: input.mtimeMs,
      recentDirs: mergedRecent,
    },
    {
      getSystemDirs: () => {
        const dirs = [];
        for (const key of ['desktop', 'documents', 'downloads']) {
          try {
            const p = app.getPath(key);
            if (p) dirs.push(p);
          } catch {
            // Ignore missing OS folder
          }
        }
        return dirs;
      },
    }
  );
});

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

const DIRECT_IMAGE_THUMB_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);

function hasImageTransparency(img, ext) {
  if (ext === '.jpg' || ext === '.jpeg' || ext === '.bmp') return false;
  try {
    const bitmap = img.toBitmap();
    for (let i = 3; i < bitmap.length; i += 4) {
      if (bitmap[i] < 255) return true;
    }
  } catch {
    // Ignore bitmap inspection failure and treat as opaque
  }
  return false;
}

ipcMain.handle('file:thumbnail', async (_event, filePath, size) => {
  if (!filePath || typeof filePath !== 'string') return null;
  const ext = path.extname(filePath).toLowerCase();
  const isDirectImage = DIRECT_IMAGE_THUMB_EXTS.has(ext);
  const targetSize =
    typeof size === 'number' && Number.isFinite(size) && size > 0
      ? Math.round(size)
      : isDirectImage
        ? 1024
        : 256;

  try {
    const stat = await fs.promises.stat(filePath);
    const hash = crypto
      .createHash('sha256')
      .update(`${filePath}|${stat.mtimeMs}|${stat.size}|${targetSize}`)
      .digest('hex');

    const paths = getUserDataPaths();
    const cachedMetaPath = path.join(paths.thumbsDir, `${hash}.meta.json`);

    try {
      const metaRaw = await fs.promises.readFile(cachedMetaPath, 'utf8');
      const meta = JSON.parse(metaRaw);
      const cachedImgPath = path.join(paths.thumbsDir, `${hash}.${meta.ext === 'jpg' ? 'jpg' : 'png'}`);
      const cachedBuf = await fs.promises.readFile(cachedImgPath);
      if (cachedBuf.length > 0 && typeof meta.width === 'number' && typeof meta.height === 'number') {
        const mime = meta.ext === 'jpg' ? 'image/jpeg' : 'image/png';
        return {
          dataUrl: `data:${mime};base64,${cachedBuf.toString('base64')}`,
          width: meta.width,
          height: meta.height,
        };
      }
    } catch {
      // Cache miss; generate below
    }

    if (isDirectImage) {
      try {
        const image = nativeImage.createFromPath(filePath);
        if (image && !image.isEmpty()) {
          const origSize = image.getSize();
          const origW = origSize.width || 0;
          const origH = origSize.height || 0;
          const longest = Math.max(origW, origH);
          let resized = image;
          if (longest > targetSize && origW > 0 && origH > 0) {
            resized =
              origW >= origH
                ? image.resize({ width: targetSize, quality: 'better' })
                : image.resize({ height: targetSize, quality: 'better' });
          }
          const transparent = hasImageTransparency(resized, ext);
          const thumbExt = transparent ? 'png' : 'jpg';
          const mime = transparent ? 'image/png' : 'image/jpeg';
          const outBuf = transparent ? resized.toPNG() : resized.toJPEG(85);
          if (outBuf && outBuf.length > 0) {
            const cachedImgPath = path.join(paths.thumbsDir, `${hash}.${thumbExt}`);
            await fs.promises.mkdir(paths.thumbsDir, { recursive: true });
            await fs.promises.writeFile(cachedImgPath, outBuf);
            await fs.promises.writeFile(
              cachedMetaPath,
              JSON.stringify({ ext: thumbExt, width: origW, height: origH })
            );
            return {
              dataUrl: `data:${mime};base64,${outBuf.toString('base64')}`,
              width: origW,
              height: origH,
            };
          }
        }
      } catch {
        // Fall through to OS thumbnail or raw data URL fallback
      }
    }

    try {
      const image = await nativeImage.createThumbnailFromPath(filePath, {
        width: targetSize,
        height: targetSize,
      });
      if (image && !image.isEmpty()) {
        const thumbSize = image.getSize();
        const pngBuf = image.toPNG();
        if (pngBuf && pngBuf.length > 0) {
          const cachedPngPath = path.join(paths.thumbsDir, `${hash}.png`);
          await fs.promises.mkdir(paths.thumbsDir, { recursive: true });
          await fs.promises.writeFile(cachedPngPath, pngBuf);
          await fs.promises.writeFile(
            cachedMetaPath,
            JSON.stringify({ ext: 'png', width: thumbSize.width || 0, height: thumbSize.height || 0 })
          );
          return {
            dataUrl: `data:image/png;base64,${pngBuf.toString('base64')}`,
            width: thumbSize.width || 0,
            height: thumbSize.height || 0,
          };
        }
      }
    } catch {
      // Fall through to raw image data URL fallback if eligible
    }

    const fallbackUrl = await readImageAsDataUrl(filePath);
    if (!fallbackUrl) return null;
    let fbWidth = 0;
    let fbHeight = 0;
    try {
      const fbImg = nativeImage.createFromDataURL(fallbackUrl);
      if (fbImg && !fbImg.isEmpty()) {
        const sz = fbImg.getSize();
        fbWidth = sz.width || 0;
        fbHeight = sz.height || 0;
      }
    } catch {
      // Ignore dimension probe errors on SVG/unsupported formats
    }
    return {
      dataUrl: fallbackUrl,
      width: fbWidth,
      height: fbHeight,
    };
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
    logger.info(`App started (version=${app.getVersion()}, env=${process.env.NODE_ENV || 'production'})`);
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('before-quit', () => {
  logger.info('App quitting — running pre-quit backup');
  for (const handle of storeHandles) {
    handle.takeBackupNowSync('quit');
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
