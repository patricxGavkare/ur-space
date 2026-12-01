import type { Edge, Node } from '@xyflow/react';
import type { ActivityLog, Workspace, WorkspaceStore } from '../types/canvas';

const STORAGE_KEY_WORKSPACES = 'ur_space_workspaces_v1';
const STORAGE_KEY_THEME = 'ur_space_dark_mode';
const STORAGE_KEY_GEMINI_KEY = 'ur_space_gemini_key';
const STORAGE_KEY_USER_NAME = 'ur_space_user_name';

// Legacy v1/v2 keys for seamless one-time migration
const LEGACY_NODES_KEY = 'ur_space_nodes_v2';
const LEGACY_EDGES_KEY = 'ur_space_edges_v2';
const LEGACY_LOGS_KEY = 'ur_space_logs_v1';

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

export function loadWorkspaceStore(): WorkspaceStore {
  const existing = safeParse<WorkspaceStore>(localStorage.getItem(STORAGE_KEY_WORKSPACES));
  if (existing && Array.isArray(existing.workspaces) && existing.workspaces.length > 0) {
    const hasActive = existing.workspaces.some((w) => w.id === existing.activeWorkspaceId);
    return {
      activeWorkspaceId: hasActive ? existing.activeWorkspaceId : existing.workspaces[0].id,
      workspaces: existing.workspaces,
    };
  }

  // Migrate legacy single-board storage if present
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
    const store: WorkspaceStore = {
      activeWorkspaceId: migrated.id,
      workspaces: [migrated],
    };
    saveWorkspaceStore(store);
    return store;
  }

  // Fresh install starter workspace
  const starter = createWorkspace('My Space', true);
  const store: WorkspaceStore = {
    activeWorkspaceId: starter.id,
    workspaces: [starter],
  };
  saveWorkspaceStore(store);
  return store;
}

export function saveWorkspaceStore(store: WorkspaceStore): void {
  try {
    localStorage.setItem(STORAGE_KEY_WORKSPACES, JSON.stringify(store));
  } catch (err) {
    console.warn('Failed to persist workspace store:', err);
  }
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

export function loadUserName(): string {
  return localStorage.getItem(STORAGE_KEY_USER_NAME) || '';
}

export function saveUserName(name: string): void {
  localStorage.setItem(STORAGE_KEY_USER_NAME, name.trim());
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
