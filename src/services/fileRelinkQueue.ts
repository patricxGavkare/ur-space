import { getElectronBridge } from './storage';
import type { ResolveMovedRequest, ResolveMovedResponse } from '../types/canvas';

export const RECHECK_MISSING_FILES_EVENT = 'ur-space:recheck-missing-files';

interface QueueItem {
  key: string;
  request: ResolveMovedRequest;
  resolvers: Array<{
    resolve: (res: ResolveMovedResponse) => void;
    reject: (err: unknown) => void;
  }>;
}

const queue: QueueItem[] = [];
const pendingByKey = new Map<string, QueueItem>();
let activePromise: Promise<ResolveMovedResponse> | null = null;
let activeKey: string | null = null;

async function drainQueue(): Promise<void> {
  if (activePromise) return;

  while (queue.length > 0) {
    const item = queue.shift()!;
    pendingByKey.delete(item.key);
    activeKey = item.key;

    const bridge = getElectronBridge();
    const run = async (): Promise<ResolveMovedResponse> => {
      if (!bridge?.fileResolveMoved || !item.request.filePath) {
        return { status: 'none', matches: [] };
      }
      return bridge.fileResolveMoved(item.request);
    };

    activePromise = run();
    try {
      const result = await activePromise;
      for (const r of item.resolvers) r.resolve(result);
    } catch (err) {
      for (const r of item.resolvers) r.reject(err);
    } finally {
      activePromise = null;
      activeKey = null;
    }
  }
}

/**
 * Sequential queue for moved-file checks: processes one card/path at a time
 * and coalesces duplicate queued requests for the same key.
 */
export function enqueueFileResolve(
  key: string,
  request: ResolveMovedRequest
): Promise<ResolveMovedResponse> {
  if (activeKey === key && activePromise) {
    return activePromise;
  }

  const existing = pendingByKey.get(key);
  if (existing) {
    existing.request = request;
    return new Promise((resolve, reject) => {
      existing.resolvers.push({ resolve, reject });
    });
  }

  return new Promise((resolve, reject) => {
    const item: QueueItem = {
      key,
      request,
      resolvers: [{ resolve, reject }],
    };
    queue.push(item);
    pendingByKey.set(key, item);
    void drainQueue();
  });
}

/** Reusable helper for resolving a missing file or audio path via the sequential queue. */
export function resolveMissingFilePath(
  key: string,
  request: ResolveMovedRequest
): Promise<ResolveMovedResponse> {
  return enqueueFileResolve(key, request);
}

export function emitAutoRelinkToast(
  oldName: string,
  newName: string,
  onUndo: () => void
): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('ur-space:toast', {
      detail: {
        message: `Relinked automatically: ${oldName} -> ${newName}`,
        actionLabel: 'Undo',
        onAction: onUndo,
      },
    })
  );
}
