/** Extracts the parent folder of a file path without Node path dependency. */
export function extractParentDir(filePath: string): string | undefined {
  if (!filePath || typeof filePath !== 'string') return undefined;
  const trimmed = filePath.trim();
  const lastSep = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  if (lastSep < 0) return undefined;
  if (lastSep === 0) return '/';
  if (lastSep === 2 && trimmed[1] === ':') return trimmed.slice(0, 3);
  return trimmed.slice(0, lastSep);
}

/** Extracts the basename (file name + extension) from a file path. */
export function getPathBasename(filePath: string): string {
  if (!filePath || typeof filePath !== 'string') return '';
  const trimmed = filePath.trim();
  const parts = trimmed.split(/[/\\]/);
  return parts[parts.length - 1] || trimmed;
}
