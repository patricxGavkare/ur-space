const fs = require('fs');

/**
 * Returns { fileId, size, mtimeMs } for an existing regular file without reading contents.
 * If inode is 0n or missing (e.g. FAT/exFAT/network drives), fileId is null.
 */
async function getFileIdentity(filePath, fsApi = fs) {
  if (!filePath || typeof filePath !== 'string' || !filePath.trim()) {
    return null;
  }
  try {
    const stat = await fsApi.promises.stat(filePath, { bigint: true });
    if (!stat.isFile()) return null;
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

module.exports = {
  getFileIdentity,
};
