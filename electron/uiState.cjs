const fs = require('fs');
const path = require('path');

const KIND_TO_KEY = {
  files: 'lastFilesDir',
  audio: 'lastAudioDir',
  export: 'lastExportDir',
};

const ALLOWED_KEYS = Object.values(KIND_TO_KEY);

function createUiStateManager({ getFilePath, getDocumentsDir, fsApi = fs, logger } = {}) {
  function isExistingDir(dirPath) {
    if (typeof dirPath !== 'string' || !dirPath.trim()) return false;
    try {
      return fsApi.statSync(dirPath).isDirectory();
    } catch {
      return false;
    }
  }

  function sanitizeState(raw) {
    const clean = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return clean;
    }
    for (const key of ALLOWED_KEYS) {
      const val = raw[key];
      if (typeof val === 'string' && val.trim()) {
        clean[key] = path.resolve(val.trim());
      }
    }
    return clean;
  }

  function readState() {
    try {
      const filePath = getFilePath();
      if (!filePath || !fsApi.existsSync(filePath)) {
        return {};
      }
      const raw = fsApi.readFileSync(filePath, 'utf8');
      if (!raw || !raw.trim()) {
        return {};
      }
      const parsed = JSON.parse(raw);
      return sanitizeState(parsed);
    } catch (err) {
      logger?.warn?.(`[ui-state] ignoring unreadable ui-state.json: ${err && err.message ? err.message : String(err)}`);
      return {};
    }
  }

  function writeStateAtomic(nextState) {
    const filePath = getFilePath();
    if (!filePath) return false;
    const sanitized = sanitizeState(nextState);
    const dir = path.dirname(filePath);
    const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    try {
      fsApi.mkdirSync(dir, { recursive: true });
      fsApi.writeFileSync(tmpPath, JSON.stringify(sanitized, null, 2) + '\n', 'utf8');
      fsApi.renameSync(tmpPath, filePath);
      return true;
    } catch (err) {
      logger?.warn?.(`[ui-state] failed to save ui-state.json: ${err && err.message ? err.message : String(err)}`);
      try {
        if (fsApi.existsSync(tmpPath)) fsApi.unlinkSync(tmpPath);
      } catch {
        // Ignore temp cleanup errors
      }
      return false;
    }
  }

  function resolveNearestExistingDir(rawPath) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) return null;
    try {
      let current = path.resolve(rawPath.trim());
      for (let depth = 0; depth < 64; depth++) {
        if (isExistingDir(current)) {
          return current;
        }
        const parent = path.dirname(current);
        if (!parent || parent === current) {
          break;
        }
        current = parent;
      }
      return null;
    } catch {
      return null;
    }
  }

  function resolveDocumentsFallback() {
    try {
      const docs = typeof getDocumentsDir === 'function' ? getDocumentsDir() : undefined;
      if (typeof docs === 'string' && docs.trim()) {
        const resolved = path.resolve(docs.trim());
        if (isExistingDir(resolved)) {
          return resolved;
        }
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  function getDialogDefaultPath(kind) {
    const key = KIND_TO_KEY[kind];
    if (!key) return resolveDocumentsFallback();
    try {
      const state = readState();
      const saved = state[key];
      const existing = resolveNearestExistingDir(saved);
      if (existing) {
        return existing;
      }
      return resolveDocumentsFallback();
    } catch {
      return resolveDocumentsFallback();
    }
  }

  function rememberDialogDir(kind, pickedPath) {
    const key = KIND_TO_KEY[kind];
    if (!key || typeof pickedPath !== 'string' || !pickedPath.trim()) {
      return false;
    }
    try {
      const resolved = path.resolve(pickedPath.trim());
      const targetDir = isExistingDir(resolved) ? resolved : path.dirname(resolved);
      if (!isExistingDir(targetDir)) {
        return false;
      }
      const prev = readState();
      return writeStateAtomic({
        ...prev,
        [key]: targetDir,
      });
    } catch {
      return false;
    }
  }

  function rememberExistingDir(kind, dirPath) {
    const key = KIND_TO_KEY[kind];
    if (!key || typeof dirPath !== 'string' || !dirPath.trim()) {
      return false;
    }
    try {
      const resolved = path.resolve(dirPath.trim());
      if (!isExistingDir(resolved)) {
        return false;
      }
      const prev = readState();
      return writeStateAtomic({
        ...prev,
        [key]: resolved,
      });
    } catch {
      return false;
    }
  }

  return {
    getDialogDefaultPath,
    rememberDialogDir,
    rememberExistingDir,
    readState,
    getDocumentsDir,
    isExistingDir,
  };
}

module.exports = {
  createUiStateManager,
  KIND_TO_KEY,
  ALLOWED_KEYS,
};
