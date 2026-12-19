const fs = require('fs');
const path = require('path');

const KIND_TO_KEY = {
  files: 'lastFilesDir',
  audio: 'lastAudioDir',
  export: 'lastExportDir',
};

const ALLOWED_KEYS = [...Object.values(KIND_TO_KEY), 'recentDirs'];
const MAX_RECENT_DIRS = 10;

function createUiStateManager({ getFilePath, getDocumentsDir, fsApi = fs, logger } = {}) {
  function isExistingDir(dirPath) {
    if (typeof dirPath !== 'string' || !dirPath.trim()) return false;
    try {
      return fsApi.statSync(dirPath).isDirectory();
    } catch {
      return false;
    }
  }

  function sanitizeRecentDirs(rawList) {
    if (!Array.isArray(rawList)) return [];
    const seen = new Set();
    const out = [];
    for (const item of rawList) {
      if (typeof item !== 'string' || !item.trim()) continue;
      const resolved = path.resolve(item.trim());
      const norm = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
      if (seen.has(norm)) continue;
      seen.add(norm);
      out.push(resolved);
      if (out.length >= MAX_RECENT_DIRS) break;
    }
    return out;
  }

  function sanitizeState(raw) {
    const clean = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return clean;
    }
    for (const key of Object.values(KIND_TO_KEY)) {
      const val = raw[key];
      if (typeof val === 'string' && val.trim()) {
        clean[key] = path.resolve(val.trim());
      }
    }
    const recent = sanitizeRecentDirs(raw.recentDirs);
    if (recent.length > 0) {
      clean.recentDirs = recent;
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

  function persistDirForKey(key, dirPath) {
    if (!key || !isExistingDir(dirPath)) {
      return false;
    }
    const resolvedDir = path.resolve(dirPath);
    const prev = readState();
    const shouldTrackRecent = key === KIND_TO_KEY.files || key === KIND_TO_KEY.audio;
    const nextRecent = shouldTrackRecent
      ? sanitizeRecentDirs([resolvedDir, ...(Array.isArray(prev.recentDirs) ? prev.recentDirs : [])])
      : prev.recentDirs;
    const next = sanitizeState({
      ...prev,
      [key]: resolvedDir,
      ...(nextRecent && nextRecent.length > 0 ? { recentDirs: nextRecent } : {}),
    });
    return writeStateAtomic(next);
  }

  function getRecentDirs() {
    const state = readState();
    const list = Array.isArray(state.recentDirs) ? state.recentDirs : [];
    return list.filter((dir) => isExistingDir(dir));
  }

  function rememberDialogDir(kind, pickedPath) {
    const key = KIND_TO_KEY[kind];
    if (!key || typeof pickedPath !== 'string' || !pickedPath.trim()) {
      return false;
    }
    try {
      const resolved = path.resolve(pickedPath.trim());
      const targetDir = isExistingDir(resolved) ? resolved : path.dirname(resolved);
      return persistDirForKey(key, targetDir);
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
      return persistDirForKey(key, path.resolve(dirPath.trim()));
    } catch {
      return false;
    }
  }

  return {
    getDialogDefaultPath,
    rememberDialogDir,
    rememberExistingDir,
    readState,
    getRecentDirs,
    resolveNearestExistingDir,
    getDocumentsDir,
    isExistingDir,
  };
}

module.exports = {
  createUiStateManager,
  KIND_TO_KEY,
  ALLOWED_KEYS,
};
