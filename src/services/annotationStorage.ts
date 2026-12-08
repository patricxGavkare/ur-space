import type {
  AnnoItem,
  AnnoPoint,
  AnnotationsStore,
  AnnoTool,
  ImageAnnotationDoc,
  ImageAnnotationPrefs,
  ImageAnnotationView,
  ShapeKind,
} from '../types/annotations';
import { createDefaultAnnotationsStore, DEFAULT_PEN_PREFS } from '../types/annotations';
import type { IpcSaveResult } from '../types/canvas';
import { roundAnnoCoord } from '../utils/annotationGeometry';
import { getElectronBridge, normalizeIpcSaveResult } from './storage';

const STORAGE_KEY_ANNOTATIONS = 'ur_space_annotations_v1';
const ANNOTATION_SAVE_DEBOUNCE_MS = 600;
export const ANNOTATIONS_UPDATED_EVENT = 'ur-space:annotations-updated';

export type LoadAnnotationsResult =
  | { store: AnnotationsStore; recoveredFrom?: string; recoveredDate?: string }
  | { error: true; filePath?: string; message?: string };

let hasLoadedSuccessfully = false;
let loadErrorState = false;
let recoveryPending = false;
let cachedStore: AnnotationsStore | null = null;
let inFlightLoadPromise: Promise<LoadAnnotationsResult> | null = null;
let pendingSaveTimer: number | null = null;
let hasPendingSave = false;
let isSaveInFlight = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function emitAnnotationsUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(ANNOTATIONS_UPDATED_EVENT));
  }
}

function normalizeAnnoPoint(raw: unknown): AnnoPoint | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const rx = roundAnnoCoord(x);
  const ry = roundAnnoCoord(y);
  if (raw.length >= 3 && raw[2] !== undefined && raw[2] !== null) {
    const p = Number(raw[2]);
    if (Number.isFinite(p)) {
      return [rx, ry, Math.round(Math.max(0.05, Math.min(1, p)) * 1000) / 1000];
    }
  }
  return [rx, ry];
}

function normalizeAnnoItem(raw: unknown): AnnoItem | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  const color = typeof raw.color === 'string' && raw.color.trim() ? raw.color.trim() : '#ef4444';
  const opacityNum = Number(raw.opacity);
  if (!id || !Number.isFinite(opacityNum)) {
    return null;
  }

  const normalizedOpacity = Math.max(0.05, Math.min(1, Math.round(opacityNum * 100) / 100));

  if (raw.kind === 'text') {
    const x = Number(raw.x);
    const y = Number(raw.y);
    const fontSize = Number(raw.fontSize);
    const text = typeof raw.text === 'string' ? raw.text.replace(/\r\n/g, '\n') : '';
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(fontSize) ||
      fontSize <= 0 ||
      !text.trim()
    ) {
      return null;
    }
    const wNum = Number(raw.width);
    const hNum = Number(raw.height);
    return {
      id,
      kind: 'text',
      x: roundAnnoCoord(x),
      y: roundAnnoCoord(y),
      text,
      color,
      fontSize: Math.max(6, Math.min(400, roundAnnoCoord(fontSize))),
      opacity: normalizedOpacity,
      ...(Number.isFinite(wNum) && wNum > 0 ? { width: roundAnnoCoord(wNum) } : {}),
      ...(Number.isFinite(hNum) && hNum > 0 ? { height: roundAnnoCoord(hNum) } : {}),
    };
  }

  const widthNum = Number(raw.width);
  if (!Number.isFinite(widthNum) || widthNum <= 0) {
    return null;
  }
  const normalizedWidth = Math.max(0.2, Math.min(400, roundAnnoCoord(widthNum)));

  if (
    raw.kind === 'line' ||
    raw.kind === 'arrow' ||
    raw.kind === 'rect' ||
    raw.kind === 'ellipse'
  ) {
    const x1 = Number(raw.x1);
    const y1 = Number(raw.y1);
    const x2 = Number(raw.x2);
    const y2 = Number(raw.y2);
    if (
      !Number.isFinite(x1) ||
      !Number.isFinite(y1) ||
      !Number.isFinite(x2) ||
      !Number.isFinite(y2)
    ) {
      return null;
    }
    return {
      id,
      kind: raw.kind,
      x1: roundAnnoCoord(x1),
      y1: roundAnnoCoord(y1),
      x2: roundAnnoCoord(x2),
      y2: roundAnnoCoord(y2),
      color,
      width: normalizedWidth,
      opacity: normalizedOpacity,
      ...(typeof raw.fill === 'boolean' ? { fill: raw.fill } : {}),
    };
  }

  const kind = raw.kind === 'highlighter' ? 'highlighter' : raw.kind === 'pen' ? 'pen' : null;
  if (!kind) return null;

  const rawPoints = Array.isArray(raw.points) ? raw.points : [];
  const points: AnnoPoint[] = [];
  for (const ptRaw of rawPoints) {
    const pt = normalizeAnnoPoint(ptRaw);
    if (pt) points.push(pt);
  }
  if (points.length === 0) return null;

  return {
    id,
    kind,
    color,
    width: normalizedWidth,
    opacity: normalizedOpacity,
    points,
  };
}

function normalizeView(raw: unknown): ImageAnnotationView | undefined {
  if (!isRecord(raw)) return undefined;
  const zoom = Number(raw.zoom);
  const panX = Number(raw.panX);
  const panY = Number(raw.panY);
  if (!Number.isFinite(zoom) || zoom <= 0 || !Number.isFinite(panX) || !Number.isFinite(panY)) {
    return undefined;
  }
  return {
    zoom: Math.max(0.1, Math.min(16, zoom)),
    panX,
    panY,
  };
}

function normalizePrefs(raw: unknown): ImageAnnotationPrefs | undefined {
  if (!isRecord(raw)) return undefined;
  const validTools: AnnoTool[] = ['hand', 'select', 'pen', 'highlighter', 'shape', 'text', 'eraser'];
  const validShapes: ShapeKind[] = ['line', 'arrow', 'rect', 'ellipse'];
  const tool = validTools.includes(raw.tool as AnnoTool) ? (raw.tool as AnnoTool) : 'pen';
  const color =
    typeof raw.color === 'string' && raw.color.trim() ? raw.color.trim() : DEFAULT_PEN_PREFS.color;
  const widthNum = Number(raw.width);
  const opacityNum = Number(raw.opacity);
  const recentRaw = Array.isArray(raw.recentColors) ? raw.recentColors : [];
  const recentColors: string[] = [];
  for (const c of recentRaw) {
    if (typeof c === 'string' && c.trim() && !recentColors.includes(c.trim())) {
      recentColors.push(c.trim());
    }
  }
  const shapeKind = validShapes.includes(raw.shapeKind as ShapeKind)
    ? (raw.shapeKind as ShapeKind)
    : undefined;
  const shapeWidthNum = Number(raw.shapeWidth);
  const shapeOpacityNum = Number(raw.shapeOpacity);
  const textSizeNum = Number(raw.textSize);
  const textOpacityNum = Number(raw.textOpacity);
  const penWidthNum = Number(raw.penWidth);
  const penOpacityNum = Number(raw.penOpacity);
  const highlighterWidthNum = Number(raw.highlighterWidth);
  const highlighterOpacityNum = Number(raw.highlighterOpacity);
  return {
    tool,
    color,
    width:
      Number.isFinite(widthNum) && widthNum >= 1 && widthNum <= 80
        ? Math.round(widthNum)
        : DEFAULT_PEN_PREFS.width,
    opacity:
      Number.isFinite(opacityNum) && opacityNum >= 0.05 && opacityNum <= 1
        ? Math.round(opacityNum * 100) / 100
        : DEFAULT_PEN_PREFS.opacity,
    recentColors: recentColors.slice(0, 8),
    ...(typeof raw.penColor === 'string' && raw.penColor.trim()
      ? { penColor: raw.penColor.trim() }
      : {}),
    ...(Number.isFinite(penWidthNum) && penWidthNum >= 1 && penWidthNum <= 80
      ? { penWidth: Math.round(penWidthNum) }
      : {}),
    ...(Number.isFinite(penOpacityNum) && penOpacityNum >= 0.05 && penOpacityNum <= 1
      ? { penOpacity: Math.round(penOpacityNum * 100) / 100 }
      : {}),
    ...(typeof raw.highlighterColor === 'string' && raw.highlighterColor.trim()
      ? { highlighterColor: raw.highlighterColor.trim() }
      : {}),
    ...(Number.isFinite(highlighterWidthNum) && highlighterWidthNum >= 1 && highlighterWidthNum <= 80
      ? { highlighterWidth: Math.round(highlighterWidthNum) }
      : {}),
    ...(Number.isFinite(highlighterOpacityNum) && highlighterOpacityNum >= 0.05 && highlighterOpacityNum <= 1
      ? { highlighterOpacity: Math.round(highlighterOpacityNum * 100) / 100 }
      : {}),
    ...(shapeKind ? { shapeKind } : {}),
    ...(typeof raw.shapeFill === 'boolean' ? { shapeFill: raw.shapeFill } : {}),
    ...(typeof raw.shapeColor === 'string' && raw.shapeColor.trim()
      ? { shapeColor: raw.shapeColor.trim() }
      : {}),
    ...(Number.isFinite(shapeWidthNum) && shapeWidthNum >= 1 && shapeWidthNum <= 80
      ? { shapeWidth: Math.round(shapeWidthNum) }
      : {}),
    ...(Number.isFinite(shapeOpacityNum) && shapeOpacityNum >= 0.05 && shapeOpacityNum <= 1
      ? { shapeOpacity: Math.round(shapeOpacityNum * 100) / 100 }
      : {}),
    ...(typeof raw.textColor === 'string' && raw.textColor.trim()
      ? { textColor: raw.textColor.trim() }
      : {}),
    ...(Number.isFinite(textSizeNum) && textSizeNum >= 10 && textSizeNum <= 96
      ? { textSize: Math.round(textSizeNum) }
      : {}),
    ...(Number.isFinite(textOpacityNum) && textOpacityNum >= 0.05 && textOpacityNum <= 1
      ? { textOpacity: Math.round(textOpacityNum * 100) / 100 }
      : {}),
  };
}

export function normalizeAnnotationDoc(
  raw: unknown,
  fallbackCardId?: string
): ImageAnnotationDoc | null {
  if (!isRecord(raw)) return null;
  const cardId =
    typeof raw.cardId === 'string' && raw.cardId.trim()
      ? raw.cardId.trim()
      : fallbackCardId ?? '';
  if (!cardId) return null;

  const imgW = Number(raw.imageWidth);
  const imgH = Number(raw.imageHeight);
  const imageWidth = Number.isFinite(imgW) && imgW > 0 ? Math.round(imgW) : 0;
  const imageHeight = Number.isFinite(imgH) && imgH > 0 ? Math.round(imgH) : 0;

  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items: AnnoItem[] = [];
  for (const itemRaw of rawItems) {
    const item = normalizeAnnoItem(itemRaw);
    if (item) items.push(item);
  }

  const view = normalizeView(raw.view);
  const prefs = normalizePrefs(raw.prefs);
  const updatedAt =
    typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
      ? raw.updatedAt
      : new Date().toISOString();

  return {
    cardId,
    imageWidth,
    imageHeight,
    items,
    ...(typeof raw.locked === 'boolean' ? { locked: raw.locked } : {}),
    ...(view ? { view } : {}),
    ...(prefs ? { prefs } : {}),
    updatedAt,
  };
}

export function normalizeAnnotationsStore(raw: unknown): AnnotationsStore | null {
  if (!isRecord(raw) || !isRecord(raw.docs)) return null;
  const version = typeof raw.version === 'number' && Number.isFinite(raw.version) ? raw.version : 1;
  const docs: Record<string, ImageAnnotationDoc> = {};

  for (const [cardId, rawDoc] of Object.entries(raw.docs)) {
    const normalized = normalizeAnnotationDoc(rawDoc, cardId);
    if (normalized) {
      docs[normalized.cardId] = normalized;
    }
  }

  return { version, docs };
}

function readLocalStorageAnnotationsStore(): {
  store: AnnotationsStore | null;
  corrupt: boolean;
} {
  try {
    if (typeof localStorage === 'undefined') return { store: null, corrupt: false };
    const raw = localStorage.getItem(STORAGE_KEY_ANNOTATIONS);
    if (!raw) return { store: null, corrupt: false };
    const parsed = JSON.parse(raw) as unknown;
    const normalized = normalizeAnnotationsStore(parsed);
    if (!normalized) return { store: null, corrupt: true };
    return { store: normalized, corrupt: false };
  } catch {
    return { store: null, corrupt: true };
  }
}

function writeLocalStorageAnnotationsStore(store: AnnotationsStore): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(STORAGE_KEY_ANNOTATIONS, JSON.stringify(store));
    return true;
  } catch (err) {
    console.warn('Failed to persist annotations store to localStorage:', err);
    return false;
  }
}

async function performAnnotationsLoadAsync(): Promise<LoadAnnotationsResult> {
  const electron = getElectronBridge();

  if (electron?.annotationsLoad && electron?.annotationsSave) {
    let raw: unknown;
    try {
      raw = await electron.annotationsLoad();
    } catch (err) {
      hasLoadedSuccessfully = false;
      loadErrorState = true;
      cachedStore = null;
      const errText = err instanceof Error ? err.message : String(err);
      return {
        error: true,
        message: `Failed to load image annotations: ${errText}`,
      };
    }

    if (raw && typeof raw === 'object' && 'error' in raw && raw.error === true) {
      hasLoadedSuccessfully = false;
      loadErrorState = true;
      cachedStore = null;
      const filePath = 'filePath' in raw && typeof raw.filePath === 'string' ? raw.filePath : undefined;
      return { error: true, filePath };
    }

    if (raw === null) {
      const fromLocal = readLocalStorageAnnotationsStore();
      if (fromLocal.corrupt) {
        hasLoadedSuccessfully = false;
        loadErrorState = true;
        cachedStore = null;
        return { error: true, filePath: 'localStorage:' + STORAGE_KEY_ANNOTATIONS };
      }

      const initialStore = fromLocal.store ?? createDefaultAnnotationsStore();
      hasLoadedSuccessfully = true;
      loadErrorState = false;
      recoveryPending = false;
      cachedStore = initialStore;
      await electron.annotationsSave(initialStore);
      return { store: initialStore };
    }

    const recoveredFrom =
      raw &&
      typeof raw === 'object' &&
      'recoveredFrom' in raw &&
      typeof raw.recoveredFrom === 'string'
        ? raw.recoveredFrom
        : undefined;
    const recoveredDate =
      raw &&
      typeof raw === 'object' &&
      'recoveredDate' in raw &&
      typeof raw.recoveredDate === 'string'
        ? raw.recoveredDate
        : undefined;

    const normalized = normalizeAnnotationsStore(raw);
    if (!normalized) {
      hasLoadedSuccessfully = false;
      loadErrorState = true;
      recoveryPending = false;
      cachedStore = null;
      return { error: true };
    }

    hasLoadedSuccessfully = true;
    loadErrorState = false;
    recoveryPending = Boolean(recoveredFrom);
    cachedStore = normalized;
    emitAnnotationsUpdated();
    return { store: normalized, recoveredFrom, recoveredDate };
  }

  const fromLocal = readLocalStorageAnnotationsStore();
  if (fromLocal.corrupt) {
    hasLoadedSuccessfully = false;
    loadErrorState = true;
    recoveryPending = false;
    cachedStore = null;
    return { error: true, filePath: 'localStorage:' + STORAGE_KEY_ANNOTATIONS };
  }

  if (fromLocal.store) {
    hasLoadedSuccessfully = true;
    loadErrorState = false;
    recoveryPending = false;
    cachedStore = fromLocal.store;
    emitAnnotationsUpdated();
    return { store: fromLocal.store };
  }

  const fresh = createDefaultAnnotationsStore();
  hasLoadedSuccessfully = true;
  loadErrorState = false;
  recoveryPending = false;
  cachedStore = fresh;
  writeLocalStorageAnnotationsStore(fresh);
  return { store: fresh };
}

export async function loadAnnotationsStoreAsync(
  forceReload = false
): Promise<LoadAnnotationsResult> {
  if (!forceReload && hasLoadedSuccessfully && cachedStore && !loadErrorState) {
    return { store: cachedStore };
  }
  if (!inFlightLoadPromise) {
    inFlightLoadPromise = performAnnotationsLoadAsync().finally(() => {
      inFlightLoadPromise = null;
    });
  }
  return inFlightLoadPromise;
}

export async function acceptAnnotationsRecoveryAsync(store: AnnotationsStore): Promise<boolean> {
  const electron = getElectronBridge();
  if (electron?.annotationsAcceptRecovery) {
    const accepted = await electron.annotationsAcceptRecovery();
    if (!accepted) return false;
  }
  recoveryPending = false;
  return saveAnnotationsStoreAsync(store);
}

export async function saveAnnotationsStoreDetailedAsync(
  store: AnnotationsStore,
  options?: { force?: boolean }
): Promise<IpcSaveResult> {
  if (!hasLoadedSuccessfully || loadErrorState || recoveryPending) {
    return {
      ok: false,
      reason: recoveryPending ? 'recovery-pending' : 'not-loaded',
    };
  }

  if (pendingSaveTimer !== null) {
    window.clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  hasPendingSave = false;
  cachedStore = store;

  const electron = getElectronBridge();
  if (electron?.annotationsSave) {
    isSaveInFlight = true;
    try {
      const res = await electron.annotationsSave(store, options);
      return normalizeIpcSaveResult(res);
    } catch (err) {
      console.error('Failed to persist annotations store via Electron IPC:', err);
      return { ok: false, reason: 'error' };
    } finally {
      isSaveInFlight = false;
    }
  }

  const ok = writeLocalStorageAnnotationsStore(store);
  return { ok, reason: ok ? undefined : 'error' };
}

export async function saveAnnotationsStoreAsync(
  store: AnnotationsStore,
  options?: { force?: boolean }
): Promise<boolean> {
  const res = await saveAnnotationsStoreDetailedAsync(store, options);
  return res.ok;
}

export function scheduleAnnotationsSave(
  store: AnnotationsStore,
  onStatusChange?: (status: 'saving' | 'saved' | 'error' | 'conflict') => void
): void {
  if (!hasLoadedSuccessfully || loadErrorState || recoveryPending) {
    onStatusChange?.('error');
    return;
  }

  cachedStore = store;
  hasPendingSave = true;
  onStatusChange?.('saving');

  if (pendingSaveTimer !== null) {
    window.clearTimeout(pendingSaveTimer);
  }

  pendingSaveTimer = window.setTimeout(() => {
    pendingSaveTimer = null;
    hasPendingSave = false;
    const latest = cachedStore;
    if (!latest) return;

    void saveAnnotationsStoreDetailedAsync(latest)
      .then((res) => {
        if (!hasPendingSave) {
          if (res.reason === 'conflict') {
            onStatusChange?.('conflict');
          } else {
            onStatusChange?.(res.ok ? 'saved' : 'error');
          }
        }
      })
      .catch(() => {
        if (!hasPendingSave) {
          onStatusChange?.('error');
        }
      });
  }, ANNOTATION_SAVE_DEBOUNCE_MS);
}

export function flushAnnotationsSaveSync(): void {
  if (!hasLoadedSuccessfully || loadErrorState || recoveryPending || !cachedStore) {
    return;
  }

  if (pendingSaveTimer !== null) {
    window.clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }

  if (!hasPendingSave && !isSaveInFlight) {
    return;
  }

  hasPendingSave = false;
  const electron = getElectronBridge();
  if (electron?.annotationsSaveSync) {
    electron.annotationsSaveSync(cachedStore);
    return;
  }
  writeLocalStorageAnnotationsStore(cachedStore);
}

export function getCachedAnnotationDoc(cardId: string): ImageAnnotationDoc | null {
  if (!cachedStore) return null;
  return cachedStore.docs[cardId] ?? null;
}

export function getCachedAnnotationCount(cardId: string): number {
  const doc = getCachedAnnotationDoc(cardId);
  return doc ? doc.items.length : 0;
}

export function upsertAnnotationDocAndScheduleSave(
  doc: ImageAnnotationDoc,
  onStatusChange?: (status: 'saving' | 'saved' | 'error' | 'conflict') => void
): boolean {
  if (!hasLoadedSuccessfully || loadErrorState || recoveryPending || !cachedStore) {
    return false;
  }
  const nextStore: AnnotationsStore = {
    version: cachedStore.version || 1,
    docs: {
      ...cachedStore.docs,
      [doc.cardId]: doc,
    },
  };
  cachedStore = nextStore;
  emitAnnotationsUpdated();
  scheduleAnnotationsSave(nextStore, onStatusChange);
  return true;
}

export async function acceptAnnotationRecoveryWithDocAsync(
  doc?: ImageAnnotationDoc
): Promise<boolean> {
  if (!cachedStore) return false;
  const nextStore: AnnotationsStore = doc
    ? {
        version: cachedStore.version || 1,
        docs: {
          ...cachedStore.docs,
          [doc.cardId]: doc,
        },
      }
    : cachedStore;
  cachedStore = nextStore;
  const ok = await acceptAnnotationsRecoveryAsync(nextStore);
  if (ok) emitAnnotationsUpdated();
  return ok;
}
