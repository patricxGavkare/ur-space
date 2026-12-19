const fs = require('fs');
const path = require('path');

const DEFAULT_MAX_ENTRIES = 6000;
const DEFAULT_MAX_DURATION_MS = 2000;
const DEFAULT_MAX_DEPTH = 3;

const SKIP_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  'system volume information',
  'recovery',
  '$recycle.bin',
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
]);

function normalizePathForCompare(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function getPathRootLower(targetPath) {
  try {
    return path.parse(path.resolve(targetPath)).root.toLowerCase();
  } catch {
    return '';
  }
}

function isSameDriveRoot(dirPath, rootLower) {
  if (!rootLower) return true;
  return getPathRootLower(dirPath) === rootLower;
}

function shouldSkipDirName(dirName) {
  if (!dirName) return true;
  const lower = dirName.toLowerCase();
  if (lower.startsWith('.') || lower.startsWith('$')) return true;
  return SKIP_DIR_NAMES.has(lower);
}

function normalizeComparableBaseName(baseName) {
  if (!baseName || typeof baseName !== 'string') return '';
  let cleaned = baseName.toLowerCase().trim();
  // Repeatedly strip common duplicate/copy suffixes like " (1)", " (2)", " - copy"
  let prev = '';
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned
      .replace(/\s*\(\d+\)\s*$/i, '')
      .replace(/\s*-\s*copy(?:\s*\(\d+\))?\s*$/i, '')
      .replace(/\s+copy(?:\s+\d+)?\s*$/i, '')
      .trim();
  }
  return cleaned.replace(/[\s_-]+/g, ' ').trim();
}

function areBaseNamesSimilar(baseA, baseB) {
  const a = normalizeComparableBaseName(baseA);
  const b = normalizeComparableBaseName(baseB);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) {
    return true;
  }
  return false;
}

async function isExistingDirectory(dirPath, fsApi = fs) {
  if (!dirPath || typeof dirPath !== 'string') return false;
  try {
    const st = await fsApi.promises.lstat(dirPath);
    return !st.isSymbolicLink() && st.isDirectory();
  } catch {
    return false;
  }
}

async function resolveNearestExistingAncestor(dirPath, fsApi = fs) {
  if (!dirPath || typeof dirPath !== 'string') return null;
  let current = path.resolve(dirPath);
  for (let depth = 0; depth < 64; depth++) {
    if (await isExistingDirectory(current, fsApi)) {
      return current;
    }
    const parent = path.dirname(current);
    if (!parent || parent === current) {
      break;
    }
    current = parent;
  }
  return null;
}

/**
 * Returns { fileId, size, mtimeMs } for an existing regular file without reading contents.
 * Never follows symlinks. If ino is 0n or missing (FAT/exFAT/network), fileId is null.
 */
async function getFileIdentity(filePath, fsApi = fs) {
  if (!filePath || typeof filePath !== 'string' || !filePath.trim()) {
    return null;
  }
  try {
    const stat = await fsApi.promises.lstat(filePath, { bigint: true });
    if (stat.isSymbolicLink() || !stat.isFile()) return null;
    const ino = stat.ino;
    const hasIno = typeof ino === 'bigint' ? ino > 0n : Number(ino) > 0;
    const fileId = hasIno ? `${String(stat.dev)}:${String(ino)}` : null;
    return {
      fileId,
      size: Number(stat.size),
      mtimeMs: Number(stat.mtimeMs),
    };
  } catch {
    return null;
  }
}

/**
 * Searches ordered candidate locations for a missing file using stat/readdir metadata only.
 * Never reads file contents, never writes/deletes/renames, never follows symlinks.
 */
async function resolveMovedFile(params, options = {}) {
  const {
    filePath,
    fileId = null,
    size,
    mtimeMs,
    recentDirs = [],
  } = params || {};

  if (!filePath || typeof filePath !== 'string' || !filePath.trim()) {
    return { status: 'none', matches: [] };
  }

  const fsApi = options.fsApi || fs;
  const maxEntries =
    typeof options.maxEntries === 'number' && options.maxEntries > 0
      ? options.maxEntries
      : DEFAULT_MAX_ENTRIES;
  const maxDurationMs =
    typeof options.maxDurationMs === 'number' && options.maxDurationMs > 0
      ? options.maxDurationMs
      : DEFAULT_MAX_DURATION_MS;
  const defaultMaxDepth =
    typeof options.maxDepth === 'number' && options.maxDepth >= 0
      ? options.maxDepth
      : DEFAULT_MAX_DEPTH;
  const systemDirs =
    typeof options.getSystemDirs === 'function'
      ? options.getSystemDirs()
      : Array.isArray(options.systemDirs)
        ? options.systemDirs
        : [];

  const hasValidFileId = typeof fileId === 'string' && fileId.trim().length > 0;
  const normalizedTargetFileId = hasValidFileId ? fileId.trim() : null;
  const hasValidSize = typeof size === 'number' && Number.isFinite(size) && size >= 0;
  const hasValidMtime = typeof mtimeMs === 'number' && Number.isFinite(mtimeMs) && mtimeMs > 0;

  // Without either a fileId or file size we cannot safely match (never match on name alone)
  if (!normalizedTargetFileId && !hasValidSize) {
    return { status: 'none', matches: [] };
  }

  const resolvedOldPath = path.resolve(filePath.trim());
  const oldNorm = normalizePathForCompare(resolvedOldPath);
  const oldDir = path.dirname(resolvedOldPath);
  const oldDriveRoot = getPathRootLower(resolvedOldPath);
  const oldExt = path.extname(resolvedOldPath).toLowerCase();
  const oldBase = path.basename(resolvedOldPath, path.extname(resolvedOldPath));

  const deadlineMs = Date.now() + maxDurationMs;
  let entriesScanned = 0;

  const visitedDirDepth = new Map();
  const seenCandidatePaths = new Set();
  const mediumMatches = [];
  let highMatch = null;

  function budgetExhausted() {
    return Boolean(highMatch) || entriesScanned >= maxEntries || Date.now() >= deadlineMs;
  }

  async function inspectCandidateFile(candidatePath, entryName) {
    const candNorm = normalizePathForCompare(candidatePath);
    if (candNorm === oldNorm || seenCandidatePaths.has(candNorm)) {
      return;
    }

    const candExt = path.extname(entryName).toLowerCase();
    // Skip stat calls when only MEDIUM matches are possible and extension cannot match
    if (!normalizedTargetFileId && candExt !== oldExt) {
      return;
    }

    const identity = await getFileIdentity(candidatePath, fsApi);
    if (!identity) return;

    if (normalizedTargetFileId && identity.fileId && identity.fileId === normalizedTargetFileId) {
      seenCandidatePaths.add(candNorm);
      highMatch = {
        path: candidatePath,
        confidence: 'high',
        reason: 'Same file identity (moved or renamed)',
      };
      return;
    }

    if (hasValidSize && candExt === oldExt && identity.size === size) {
      const mtimeWithin2s =
        hasValidMtime && Math.abs(identity.mtimeMs - mtimeMs) <= 2000;
      const candBase = path.basename(entryName, path.extname(entryName));
      const similarName = areBaseNamesSimilar(oldBase, candBase);

      if (mtimeWithin2s || similarName) {
        seenCandidatePaths.add(candNorm);
        let reason = 'Same size, extension, and similar name';
        if (mtimeWithin2s && similarName) {
          reason = 'Same size, extension, modified time, and similar name';
        } else if (mtimeWithin2s) {
          reason = 'Same size, extension, and modified time';
        }
        mediumMatches.push({
          path: candidatePath,
          confidence: 'medium',
          reason,
        });
      }
    }
  }

  async function scanDir(rootDir, maxDepth, { allowCrossDrive = false, excludedDirNorm = null } = {}) {
    if (budgetExhausted() || !rootDir) return;
    const resolvedRoot = path.resolve(rootDir);
    if (!allowCrossDrive && !isSameDriveRoot(resolvedRoot, oldDriveRoot)) {
      return;
    }
    if (!(await isExistingDirectory(resolvedRoot, fsApi))) {
      return;
    }

    const queue = [{ dir: resolvedRoot, depthRemaining: maxDepth }];

    while (queue.length > 0 && !budgetExhausted()) {
      const { dir, depthRemaining } = queue.shift();
      const dirNorm = normalizePathForCompare(dir);
      if (excludedDirNorm && dirNorm === excludedDirNorm) continue;

      const prevDepth = visitedDirDepth.get(dirNorm);
      if (prevDepth !== undefined && prevDepth >= depthRemaining) {
        continue;
      }
      visitedDirDepth.set(dirNorm, depthRemaining);

      if (!allowCrossDrive && !isSameDriveRoot(dir, oldDriveRoot)) {
        continue;
      }

      let entries;
      try {
        entries = await fsApi.promises.readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }

      const nextDirs = [];
      for (const entry of entries) {
        if (budgetExhausted()) break;
        entriesScanned += 1;

        if (entry.isSymbolicLink && entry.isSymbolicLink()) {
          continue;
        }

        const entryPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (depthRemaining > 0 && !shouldSkipDirName(entry.name)) {
            const subNorm = normalizePathForCompare(entryPath);
            if (!excludedDirNorm || subNorm !== excludedDirNorm) {
              nextDirs.push({ dir: entryPath, depthRemaining: depthRemaining - 1 });
            }
          }
          continue;
        }

        if (entry.isFile()) {
          await inspectCandidateFile(entryPath, entry.name);
          if (highMatch) return;
        }
      }

      for (const sub of nextDirs) {
        queue.push(sub);
      }
    }
  }

  const oldDirExists = await isExistingDirectory(oldDir, fsApi);
  const oldDirNorm = normalizePathForCompare(oldDir);

  // (a) Old folder (files directly inside it)
  if (oldDirExists) {
    await scanDir(oldDir, 0);
  }

  // (b) If old folder no longer exists, walk up to nearest existing ancestor and search below it
  if (!highMatch && !oldDirExists) {
    const ancestor = await resolveNearestExistingAncestor(oldDir, fsApi);
    if (ancestor && isSameDriveRoot(ancestor, oldDriveRoot)) {
      await scanDir(ancestor, defaultMaxDepth);
    }
  }

  // (c) Subfolders of the old folder (up to max depth 3 from oldDir)
  if (!highMatch && oldDirExists) {
    await scanDir(oldDir, defaultMaxDepth);
  }

  // (d) Old folder's parent and siblings (covers moving to parent or sibling folders)
  if (!highMatch) {
    const parentDir = path.dirname(oldDir);
    if (parentDir && parentDir !== oldDir && isSameDriveRoot(parentDir, oldDriveRoot)) {
      await scanDir(parentDir, 2, {
        excludedDirNorm: oldDirExists ? oldDirNorm : null,
      });
    }
  }

  // (e) recentDirs (up to last 10 folders user picked from; cross-drive permitted)
  if (!highMatch && Array.isArray(recentDirs)) {
    for (const recentDir of recentDirs.slice(0, 10)) {
      if (budgetExhausted()) break;
      if (typeof recentDir !== 'string' || !recentDir.trim()) continue;
      await scanDir(recentDir.trim(), 2, { allowCrossDrive: true });
    }
  }

  // (f) Desktop, Documents, Downloads at depth 2
  if (!highMatch && Array.isArray(systemDirs)) {
    for (const sysDir of systemDirs) {
      if (budgetExhausted()) break;
      if (typeof sysDir !== 'string' || !sysDir.trim()) continue;
      await scanDir(sysDir.trim(), 2, { allowCrossDrive: true });
    }
  }

  if (highMatch) {
    return { status: 'found', matches: [highMatch] };
  }
  if (mediumMatches.length === 1) {
    return { status: 'found', matches: [mediumMatches[0]] };
  }
  if (mediumMatches.length > 1) {
    return { status: 'candidates', matches: mediumMatches };
  }
  return { status: 'none', matches: [] };
}

module.exports = {
  getFileIdentity,
  resolveMovedFile,
  areBaseNamesSimilar,
  normalizeComparableBaseName,
  shouldSkipDirName,
};
