const fs = require('fs');
const path = require('path');

const DEFAULT_BACKUP_INTERVAL_MS = 10 * 60 * 1000;
const DEFAULT_RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const MAX_READ_RETRIES = 5;
const READ_RETRY_DELAY_MS = 150;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function renameWithRetry(tmpPath, targetPath, fsApi = fs) {
  const delays = [25, 50, 100];
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      await fsApi.promises.rename(tmpPath, targetPath);
      return;
    } catch (err) {
      if (!err || !DEFAULT_RETRYABLE_RENAME_CODES.has(err.code) || attempt === delays.length) {
        throw err;
      }
      await sleep(delays[attempt]);
    }
  }
}

async function atomicWriteFile(targetPath, content, fsApi = fs, tempState = { count: 0 }) {
  const dir = path.dirname(targetPath);
  await fsApi.promises.mkdir(dir, { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${++tempState.count}.tmp`;
  try {
    await fsApi.promises.writeFile(tmpPath, content, 'utf8');
    await renameWithRetry(tmpPath, targetPath, fsApi);
  } catch (err) {
    try {
      await fsApi.promises.unlink(tmpPath);
    } catch {
      // Ignore cleanup error
    }
    throw err;
  }
}

/**
 * Extracts the newest ISO updatedAt timestamp (ms) found anywhere inside a store payload
 * (top-level updatedAt, workspaces[*].updatedAt, or entries[*].updatedAt).
 */
function extractStoreUpdatedAtMs(parsed) {
  if (!parsed || typeof parsed !== 'object') return 0;
  let newest = 0;

  const inspectIso = (val) => {
    if (typeof val !== 'string' || !val) return;
    const ms = Date.parse(val);
    if (Number.isFinite(ms) && ms > newest) {
      newest = ms;
    }
  };

  inspectIso(parsed.updatedAt);

  if (Array.isArray(parsed.workspaces)) {
    for (const ws of parsed.workspaces) {
      inspectIso(ws && ws.updatedAt);
    }
  }

  if (parsed.entries && typeof parsed.entries === 'object' && !Array.isArray(parsed.entries)) {
    for (const entry of Object.values(parsed.entries)) {
      inspectIso(entry && entry.updatedAt);
    }
  }

  return newest;
}

function makeFileSafeTimestamp(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

/**
 * Registers `<channelPrefix>:load`, `<channelPrefix>:save`, and `<channelPrefix>:save-sync`
 * with load retries, corrupt quarantine, newest-by-updatedAt backup recovery, and atomic writes.
 */
function registerJsonFileStore({
  ipcMain,
  getUserDataDir,
  channelPrefix,
  filePrefix,
  isValid,
  fsApi = fs,
  retryDelayMs = READ_RETRY_DELAY_MS,
  backupIntervalMs = DEFAULT_BACKUP_INTERVAL_MS,
}) {
  let saveQueue = Promise.resolve();
  let lastBackupTime = 0;
  let hasLoaded = false;
  let recoveryPending = false;
  let rememberedMtimeMs = null;
  let latestWriteSeq = 0;
  const tempState = { count: 0 };

  const readStatMtimeMs = async (filePath) => {
    try {
      const stat = await fsApi.promises.stat(filePath);
      return stat.mtimeMs;
    } catch (err) {
      if (err && err.code === 'ENOENT') return null;
      throw err;
    }
  };

  const readStatMtimeMsSync = (filePath) => {
    try {
      if (!fsApi.existsSync(filePath)) return null;
      return fsApi.statSync(filePath).mtimeMs;
    } catch {
      return null;
    }
  };

  const isMtimeConflict = (diskMtimeMs) => {
    if (rememberedMtimeMs === null) {
      return diskMtimeMs !== null;
    }
    if (diskMtimeMs === null) {
      return true;
    }
    return Math.abs(diskMtimeMs - rememberedMtimeMs) > 0.5;
  };

  const getStorePaths = () => {
    const userData = getUserDataDir();
    return {
      userData,
      mainFile: path.join(userData, `${filePrefix}.json`),
      backupFile: (index) => path.join(userData, `${filePrefix}.bak${index}.json`),
    };
  };

  const rotateBackupsIfDue = async (storePaths) => {
    try {
      await fsApi.promises.access(storePaths.mainFile, fsApi.constants.F_OK);
    } catch {
      return;
    }

    if (lastBackupTime === 0) {
      try {
        const stat = await fsApi.promises.stat(storePaths.backupFile(1));
        lastBackupTime = stat.mtimeMs;
      } catch {
        lastBackupTime = 0;
      }
    }

    const now = Date.now();
    if (now - lastBackupTime < backupIntervalMs) {
      return;
    }

    const bak1 = storePaths.backupFile(1);
    const bak2 = storePaths.backupFile(2);
    const bak3 = storePaths.backupFile(3);

    try {
      await fsApi.promises.access(bak2, fsApi.constants.F_OK);
      await fsApi.promises.copyFile(bak2, bak3);
    } catch {
      // bak2 does not exist yet
    }

    try {
      await fsApi.promises.access(bak1, fsApi.constants.F_OK);
      await fsApi.promises.copyFile(bak1, bak2);
    } catch {
      // bak1 does not exist yet
    }

    await fsApi.promises.copyFile(storePaths.mainFile, bak1);
    lastBackupTime = now;
  };

  const rotateBackupsSyncIfDue = (storePaths) => {
    if (!fsApi.existsSync(storePaths.mainFile)) return;
    const bak1 = storePaths.backupFile(1);
    const bak2 = storePaths.backupFile(2);
    const bak3 = storePaths.backupFile(3);

    if (lastBackupTime === 0 && fsApi.existsSync(bak1)) {
      try {
        lastBackupTime = fsApi.statSync(bak1).mtimeMs;
      } catch {
        lastBackupTime = 0;
      }
    }

    const now = Date.now();
    if (now - lastBackupTime < backupIntervalMs) return;

    if (fsApi.existsSync(bak2)) fsApi.copyFileSync(bak2, bak3);
    if (fsApi.existsSync(bak1)) fsApi.copyFileSync(bak1, bak2);
    fsApi.copyFileSync(storePaths.mainFile, bak1);
    lastBackupTime = now;
  };

  const quarantineCorruptFile = async (storePaths) => {
    const corruptName = `${filePrefix}.corrupt-${makeFileSafeTimestamp()}.json`;
    const corruptPath = path.join(storePaths.userData, corruptName);
    try {
      await fsApi.promises.copyFile(storePaths.mainFile, corruptPath);
      return corruptName;
    } catch {
      return null;
    }
  };

  const findBestBackupCandidate = async (storePaths) => {
    const candidateNames = new Set(['1', '2', '3'].map((idx) => `${filePrefix}.bak${idx}.json`));
    try {
      const entries = await fsApi.promises.readdir(storePaths.userData);
      for (const name of entries) {
        if (name.startsWith(`${filePrefix}.bak`) && name.endsWith('.json')) {
          candidateNames.add(name);
        }
      }
    } catch {
      // Ignore directory listing failure
    }

    let best = null;
    for (const fileName of candidateNames) {
      const bakPath = path.join(storePaths.userData, fileName);
      try {
        const bakRaw = await fsApi.promises.readFile(bakPath, 'utf8');
        const bakParsed = JSON.parse(bakRaw);
        if (!isValid(bakParsed)) continue;

        let fileMtimeMs = 0;
        try {
          const stat = await fsApi.promises.stat(bakPath);
          fileMtimeMs = stat.mtimeMs;
        } catch {
          fileMtimeMs = 0;
        }

        const updatedAtMs = extractStoreUpdatedAtMs(bakParsed);
        const sortScore = updatedAtMs > 0 ? updatedAtMs : fileMtimeMs;

        if (!best || sortScore > best.sortScore) {
          best = {
            fileName,
            parsed: bakParsed,
            updatedAtMs,
            fileMtimeMs,
            sortScore,
          };
        }
      } catch {
        // Ignore invalid or unreadable candidate backup
      }
    }

    return best;
  };

  ipcMain.handle(`${channelPrefix}:load`, async () => {
    const storePaths = getStorePaths();
    let raw = null;

    // Step 1: Read main file with up to 5 retries (150ms delay) on non-ENOENT I/O failures.
    for (let attempt = 0; attempt <= MAX_READ_RETRIES; attempt++) {
      try {
        raw = await fsApi.promises.readFile(storePaths.mainFile, 'utf8');
        break;
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          hasLoaded = true;
          recoveryPending = false;
          rememberedMtimeMs = null;
          return null;
        }
        if (attempt === MAX_READ_RETRIES) {
          // I/O read failure persisted after retries; do not falsely quarantine as corrupt.
          hasLoaded = false;
          recoveryPending = false;
          return { error: true, filePath: storePaths.mainFile };
        }
        if (retryDelayMs > 0) {
          await sleep(retryDelayMs);
        }
      }
    }

    // Step 2: Only treat as corrupt if JSON.parse or validation fails on a successful read.
    try {
      const parsed = JSON.parse(raw);
      if (!isValid(parsed)) {
        throw new Error(`Invalid ${filePrefix} store structure`);
      }
      rememberedMtimeMs = await readStatMtimeMs(storePaths.mainFile);
      hasLoaded = true;
      recoveryPending = false;
      return parsed;
    } catch {
      await quarantineCorruptFile(storePaths);

      const bestBackup = await findBestBackupCandidate(storePaths);
      if (bestBackup) {
        // Keep hasLoaded = false until renderer explicitly accepts recovery!
        hasLoaded = false;
        recoveryPending = true;
        return {
          ...bestBackup.parsed,
          recoveredFrom: bestBackup.fileName,
          recoveredDate: new Date(
            bestBackup.updatedAtMs > 0 ? bestBackup.updatedAtMs : bestBackup.fileMtimeMs || Date.now()
          ).toISOString(),
        };
      }

      hasLoaded = false;
      recoveryPending = false;
      return { error: true, filePath: storePaths.mainFile };
    }
  });

  ipcMain.handle(`${channelPrefix}:accept-recovery`, async () => {
    const storePaths = getStorePaths();
    rememberedMtimeMs = await readStatMtimeMs(storePaths.mainFile).catch(() => null);
    recoveryPending = false;
    hasLoaded = true;
    return true;
  });

  ipcMain.handle(`${channelPrefix}:save`, async (_event, payload, options) => {
    const force = Boolean(options && options.force);
    if (!hasLoaded || recoveryPending) {
      return {
        ok: false,
        reason: recoveryPending ? 'recovery-pending' : 'not-loaded',
      };
    }

    const storePaths = getStorePaths();
    const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
    const writeSeq = ++latestWriteSeq;
    let saveOutcome = { ok: true };

    saveQueue = saveQueue
      .catch(() => undefined)
      .then(async () => {
        if (!force && writeSeq !== latestWriteSeq) {
          return;
        }
        try {
          if (!force) {
            const diskMtimeMs = await readStatMtimeMs(storePaths.mainFile);
            if (isMtimeConflict(diskMtimeMs)) {
              console.warn(
                `[UR_SPACE] Stale-write guard refused save for ${filePrefix}: expected mtime ${rememberedMtimeMs}, got ${diskMtimeMs}`
              );
              saveOutcome = {
                ok: false,
                reason: 'conflict',
                diskMtimeMs,
                rememberedMtimeMs,
              };
              return;
            }
          }

          await rotateBackupsIfDue(storePaths);
          await atomicWriteFile(storePaths.mainFile, serialized, fsApi, tempState);
          rememberedMtimeMs = await readStatMtimeMs(storePaths.mainFile);
          saveOutcome = { ok: true, mtimeMs: rememberedMtimeMs };
        } catch (err) {
          console.error(`[UR_SPACE] Failed to save ${filePrefix}:`, err);
          saveOutcome = { ok: false, reason: 'error', error: err && err.message };
        }
      });

    await saveQueue;
    return saveOutcome;
  });

  ipcMain.on(`${channelPrefix}:save-sync`, (event, payload, options) => {
    const force = Boolean(options && options.force);
    if (!hasLoaded || recoveryPending) {
      event.returnValue = false;
      return;
    }
    const storePaths = getStorePaths();
    ++latestWriteSeq;
    const tmpPath = `${storePaths.mainFile}.${process.pid}.${++tempState.count}.tmp`;
    try {
      if (!force) {
        const diskMtimeMs = readStatMtimeMsSync(storePaths.mainFile);
        if (isMtimeConflict(diskMtimeMs)) {
          console.warn(
            `[UR_SPACE] Stale-write guard refused sync save for ${filePrefix}: expected mtime ${rememberedMtimeMs}, got ${diskMtimeMs}`
          );
          event.returnValue = false;
          return;
        }
      }

      const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
      fsApi.mkdirSync(storePaths.userData, { recursive: true });
      rotateBackupsSyncIfDue(storePaths);
      fsApi.writeFileSync(tmpPath, serialized, 'utf8');
      fsApi.renameSync(tmpPath, storePaths.mainFile);
      rememberedMtimeMs = readStatMtimeMsSync(storePaths.mainFile);
      event.returnValue = true;
    } catch (err) {
      console.error(`[UR_SPACE] Failed sync save for ${filePrefix}:`, err);
      try {
        if (fsApi.existsSync(tmpPath)) fsApi.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
      event.returnValue = false;
    }
  });
}

module.exports = {
  atomicWriteFile,
  extractStoreUpdatedAtMs,
  makeFileSafeTimestamp,
  registerJsonFileStore,
};
