import type { Edge, Node } from '@xyflow/react';
import type {
  ActivityLog,
  ElectronBridge,
  IpcSaveResult,
  Workspace,
  WorkspaceStore,
} from '../types/canvas';

const STORAGE_KEY_WORKSPACES = 'ur_space_workspaces_v1';
const STORAGE_KEY_THEME = 'ur_space_dark_mode';

export const SOURCE_STORES_UPDATED_EVENT = 'ur-space:source-stores-updated';

let cachedWorkspaceStore: WorkspaceStore | null = null;

export function emitSourceStoresUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(SOURCE_STORES_UPDATED_EVENT));
  }
}

export function getCachedWorkspaceStore(): WorkspaceStore | null {
  return cachedWorkspaceStore;
}
const STORAGE_KEY_GEMINI_KEY = 'ur_space_gemini_key';
const STORAGE_KEY_USER_NAME = 'ur_space_user_name';
const STORAGE_KEY_CANVAS_WHEEL_MODE = 'ur_space_canvas_wheel_mode_v1';
const SECRET_GEMINI_KEY_NAME = 'gemini_api_key';

export type CanvasWheelMode = 'zoom' | 'pan';

// Legacy v1/v2 keys for seamless one-time migration
const LEGACY_NODES_KEY = 'ur_space_nodes_v2';
const LEGACY_EDGES_KEY = 'ur_space_edges_v2';
const LEGACY_LOGS_KEY = 'ur_space_logs_v1';

export function getElectronBridge(): ElectronBridge | undefined {
  return (window as unknown as { electron?: ElectronBridge }).electron;
}

export function createStarterNodes(): Node[] {
  return [
    {
      id: 'zone-starter',
      type: 'groupZone',
      position: { x: 60, y: 110 },
      data: { label: 'Main Workspace', color: '#6366f1' },
      style: { zIndex: -1, width: 620, height: 420 },
    },
    {
      id: 'sticky-starter',
      type: 'sticky',
      parentId: 'zone-starter',
      position: { x: 30, y: 65 },
      style: { width: 256, height: 210 },
      data: {
        title: 'Quick Notes',
        content: 'Welcome to UR_SPACE!\n• Drag cards inside any Zone to group them\n• Click a card to resize from any corner\n• Press Ctrl+Z / Ctrl+Y to undo or redo',
        color: 'yellow',
      },
    },
    {
      id: 'todo-starter',
      type: 'todo',
      parentId: 'zone-starter',
      position: { x: 310, y: 65 },
      style: { width: 280, height: 260 },
      data: {
        title: 'Today’s Checklist',
        items: [
          { id: '1', text: 'Organize study notes into zones', completed: false },
          { id: '2', text: 'Pin important local PDFs', completed: false },
        ],
      },
    },
    {
      id: 'habit-starter',
      type: 'habit',
      position: { x: 740, y: 120 },
      style: { width: 340, height: 250 },
      data: {
        title: 'Personal Habit Tracker',
        habits: [
          { id: 'h1', name: 'Deep Focus (1 hr)', days: {}, streak: 0 },
          { id: 'h2', name: 'Daily Exercise', days: {}, streak: 0 },
        ],
      },
    },
  ];
}

export function createWorkspace(name: string, withStarterCards = false): Workspace {
  const now = new Date().toISOString();
  return {
    id: `ws-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || 'Untitled Space',
    nodes: withStarterCards ? createStarterNodes() : [],
    edges: [],
    activityLogs: [
      {
        id: `log-${Date.now()}`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        action: `Created workspace "${name.trim() || 'Untitled Space'}"`,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

function safeParse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function normalizeStore(candidate: WorkspaceStore | null): WorkspaceStore | null {
  if (!candidate || !Array.isArray(candidate.workspaces) || candidate.workspaces.length === 0) {
    return null;
  }
  const hasActive = candidate.workspaces.some((w) => w.id === candidate.activeWorkspaceId);
  return {
    activeWorkspaceId: hasActive ? candidate.activeWorkspaceId : candidate.workspaces[0].id,
    workspaces: candidate.workspaces,
  };
}

function readLocalStorageWorkspaceStore(): WorkspaceStore | null {
  const existing = normalizeStore(
    safeParse<WorkspaceStore>(localStorage.getItem(STORAGE_KEY_WORKSPACES))
  );
  if (existing) return existing;

  const legacyNodes = safeParse<Node[]>(localStorage.getItem(LEGACY_NODES_KEY));
  const legacyEdges = safeParse<Edge[]>(localStorage.getItem(LEGACY_EDGES_KEY));
  const legacyLogs = safeParse<ActivityLog[]>(localStorage.getItem(LEGACY_LOGS_KEY));

  if (legacyNodes && Array.isArray(legacyNodes)) {
    const migrated: Workspace = {
      id: 'ws-default',
      name: 'My Space',
      nodes: legacyNodes,
      edges: Array.isArray(legacyEdges) ? legacyEdges : [],
      activityLogs: Array.isArray(legacyLogs) ? legacyLogs : [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    return {
      activeWorkspaceId: migrated.id,
      workspaces: [migrated],
    };
  }

  return null;
}

export function loadWorkspaceStore(): WorkspaceStore {
  const fromLocal = readLocalStorageWorkspaceStore();
  if (fromLocal) return fromLocal;

  const starter = createWorkspace('My Space', true);
  const store: WorkspaceStore = {
    activeWorkspaceId: starter.id,
    workspaces: [starter],
  };
  saveWorkspaceStore(store);
  return store;
}

export function saveWorkspaceStore(store: WorkspaceStore): boolean {
  cachedWorkspaceStore = store;
  try {
    localStorage.setItem(STORAGE_KEY_WORKSPACES, JSON.stringify(store));
    emitSourceStoresUpdated();
    return true;
  } catch (err) {
    console.warn('Failed to persist workspace store to localStorage:', err);
    return false;
  }
}

export type LoadWorkspaceResult =
  | { store: WorkspaceStore; recoveredFrom?: string; recoveredDate?: string }
  | { error: true; filePath?: string };

export async function loadWorkspaceStoreAsync(): Promise<LoadWorkspaceResult> {
  const electron = getElectronBridge();

  if (electron?.storeLoad && electron?.storeSave) {
    const raw = await electron.storeLoad();

    if (raw && typeof raw === 'object' && 'error' in raw && raw.error === true) {
      return { error: true, filePath: raw.filePath };
    }

    if (raw === null) {
      // File truly missing (ENOENT): migrate localStorage or seed starter workspace
      const fromLocal = readLocalStorageWorkspaceStore();
      if (fromLocal) {
        await electron.storeSave(fromLocal);
        cachedWorkspaceStore = fromLocal;
        emitSourceStoresUpdated();
        return { store: fromLocal };
      }

      const starter = createWorkspace('My Space', true);
      const freshStore: WorkspaceStore = {
        activeWorkspaceId: starter.id,
        workspaces: [starter],
      };
      await electron.storeSave(freshStore);
      cachedWorkspaceStore = freshStore;
      emitSourceStoresUpdated();
      return { store: freshStore };
    }

    const recoveredFrom =
      raw && typeof raw === 'object' && 'recoveredFrom' in raw && typeof raw.recoveredFrom === 'string'
        ? raw.recoveredFrom
        : undefined;
    const recoveredDate =
      raw && typeof raw === 'object' && 'recoveredDate' in raw && typeof raw.recoveredDate === 'string'
        ? raw.recoveredDate
        : undefined;

    const fromFile = normalizeStore(raw as WorkspaceStore);
    if (fromFile) {
      cachedWorkspaceStore = fromFile;
      emitSourceStoresUpdated();
      return { store: fromFile, recoveredFrom, recoveredDate };
    }

    return { error: true };
  }

  const localStore = loadWorkspaceStore();
  cachedWorkspaceStore = localStore;
  return { store: localStore };
}

export async function acceptWorkspaceRecoveryAsync(): Promise<boolean> {
  const electron = getElectronBridge();
  if (electron?.storeAcceptRecovery) {
    return await electron.storeAcceptRecovery();
  }
  return true;
}

export function normalizeIpcSaveResult(raw: unknown): IpcSaveResult {
  if (typeof raw === 'boolean') {
    return { ok: raw, reason: raw ? undefined : 'error' };
  }
  if (raw && typeof raw === 'object' && 'ok' in raw) {
    const r = raw as IpcSaveResult;
    return {
      ok: Boolean(r.ok),
      reason: r.reason,
      mtimeMs: r.mtimeMs,
    };
  }
  return { ok: false, reason: 'error' };
}

export async function saveWorkspaceStoreDetailedAsync(
  store: WorkspaceStore,
  options?: { force?: boolean }
): Promise<IpcSaveResult> {
  cachedWorkspaceStore = store;
  const electron = getElectronBridge();
  if (electron?.storeSave) {
    try {
      const res = await electron.storeSave(store, options);
      const normalized = normalizeIpcSaveResult(res);
      if (normalized.ok) emitSourceStoresUpdated();
      return normalized;
    } catch (err) {
      console.error('Failed to persist workspace store via Electron IPC:', err);
      return { ok: false, reason: 'error' };
    }
  }
  const ok = saveWorkspaceStore(store);
  return { ok, reason: ok ? undefined : 'error' };
}

export async function saveWorkspaceStoreAsync(
  store: WorkspaceStore,
  options?: { force?: boolean }
): Promise<boolean> {
  const res = await saveWorkspaceStoreDetailedAsync(store, options);
  return res.ok;
}

export function saveWorkspaceStoreSync(store: WorkspaceStore): void {
  const electron = getElectronBridge();
  if (electron?.storeSaveSync) {
    electron.storeSaveSync(store);
    return;
  }
  saveWorkspaceStore(store);
}

export function loadThemePreference(): boolean {
  const saved = safeParse<boolean>(localStorage.getItem(STORAGE_KEY_THEME));
  return saved !== null ? saved : true;
}

export function saveThemePreference(darkMode: boolean): void {
  localStorage.setItem(STORAGE_KEY_THEME, JSON.stringify(darkMode));
}

export function loadGeminiApiKey(): string {
  return localStorage.getItem(STORAGE_KEY_GEMINI_KEY) || '';
}

export function saveGeminiApiKey(key: string): void {
  localStorage.setItem(STORAGE_KEY_GEMINI_KEY, key.trim());
}

export async function loadGeminiApiKeyAsync(): Promise<string> {
  const electron = getElectronBridge();
  if (electron?.secretGet && electron?.secretSet) {
    const storedSecret = await electron.secretGet(SECRET_GEMINI_KEY_NAME);
    const legacyLocalKey = localStorage.getItem(STORAGE_KEY_GEMINI_KEY);

    if (legacyLocalKey) {
      if (!storedSecret) {
        await electron.secretSet(SECRET_GEMINI_KEY_NAME, legacyLocalKey.trim());
      }
      localStorage.removeItem(STORAGE_KEY_GEMINI_KEY);
      return storedSecret || legacyLocalKey.trim();
    }

    return storedSecret || '';
  }

  return loadGeminiApiKey();
}

export async function saveGeminiApiKeyAsync(key: string): Promise<void> {
  const trimmed = key.trim();
  const electron = getElectronBridge();
  if (electron?.secretSet) {
    await electron.secretSet(SECRET_GEMINI_KEY_NAME, trimmed);
    localStorage.removeItem(STORAGE_KEY_GEMINI_KEY);
    return;
  }
  saveGeminiApiKey(trimmed);
}

export function loadUserName(): string {
  return localStorage.getItem(STORAGE_KEY_USER_NAME) || '';
}

export function saveUserName(name: string): void {
  localStorage.setItem(STORAGE_KEY_USER_NAME, name.trim());
}

export function loadCanvasWheelMode(): CanvasWheelMode {
  try {
    return localStorage.getItem(STORAGE_KEY_CANVAS_WHEEL_MODE) === 'pan' ? 'pan' : 'zoom';
  } catch {
    return 'zoom';
  }
}

export function saveCanvasWheelMode(mode: CanvasWheelMode): void {
  try {
    localStorage.setItem(STORAGE_KEY_CANVAS_WHEEL_MODE, mode);
  } catch {
    // Ignore localStorage failures
  }
}

export function exportWorkspaceStoreJson(store: WorkspaceStore): string {
  return JSON.stringify(
    {
      app: 'UR_SPACE',
      version: 2,
      exportedAt: new Date().toISOString(),
      store,
    },
    null,
    2
  );
}

export function parseImportedWorkspaceStore(jsonText: string): WorkspaceStore {
  const parsed = JSON.parse(jsonText) as { store?: WorkspaceStore; workspaces?: Workspace[]; activeWorkspaceId?: string };
  const candidate = parsed.store ?? parsed;
  if (!candidate || !Array.isArray(candidate.workspaces) || candidate.workspaces.length === 0) {
    throw new Error('Invalid UR_SPACE backup file: no workspaces found.');
  }

  const normalizedWorkspaces: Workspace[] = candidate.workspaces.map((w, idx) => ({
    id: w.id || `ws-imported-${Date.now()}-${idx}`,
    name: w.name || `Imported Space ${idx + 1}`,
    nodes: Array.isArray(w.nodes) ? w.nodes : [],
    edges: Array.isArray(w.edges) ? w.edges : [],
    ...(w.viewport &&
    typeof w.viewport.x === 'number' &&
    typeof w.viewport.y === 'number' &&
    typeof w.viewport.zoom === 'number'
      ? { viewport: { x: w.viewport.x, y: w.viewport.y, zoom: w.viewport.zoom } }
      : {}),
    activityLogs: Array.isArray(w.activityLogs) ? w.activityLogs : [],
    createdAt: w.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }));

  const activeId = normalizedWorkspaces.some((w) => w.id === candidate.activeWorkspaceId)
    ? (candidate.activeWorkspaceId as string)
    : normalizedWorkspaces[0].id;

  return {
    activeWorkspaceId: activeId,
    workspaces: normalizedWorkspaces,
  };
}
