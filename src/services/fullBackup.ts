import type { AnnotationsStore } from '../types/annotations';
import type { HabitItem, Workspace, WorkspaceStore } from '../types/canvas';
import type { DailyChecklistStore } from '../types/dailyChecklist';
import type { DsaStore } from '../types/dsa';
import type { JournalStore } from '../types/journal';
import type { SleepStore } from '../types/sleep';

export interface ExportedHabitTrackerEntry {
  workspaceId: string;
  workspaceName: string;
  nodeId: string;
  title: string;
  habits: HabitItem[];
  showHeatmap?: boolean;
}

export interface FullBackupPayload {
  app: 'UR_SPACE';
  version: number;
  exportedAt: string;
  workspaces: WorkspaceStore;
  journal: JournalStore | null;
  sleep: SleepStore | null;
  dsa?: DsaStore | null;
  annotations?: AnnotationsStore | null;
  dailyChecklist?: DailyChecklistStore | null;
  habitData: ExportedHabitTrackerEntry[];
}

export interface FullBackupRestoreSummary {
  workspaceCount: number;
  nodeCount: number;
  preservedViewports: number;
  journalEntryCount: number;
  sleepEntryCount: number;
  dsaEntryCount: number;
  annotationDocCount: number;
  annotationItemCount: number;
  dailyChecklistDayCount: number;
  dailyChecklistTemplateCount: number;
  habitTrackerCount: number;
  totalHabits: number;
}

export interface ValidatedFullBackup {
  workspaces: WorkspaceStore;
  journal: JournalStore | null;
  sleep: SleepStore | null;
  dsa: DsaStore | null;
  annotations: AnnotationsStore | null;
  dailyChecklist: DailyChecklistStore | null;
  summary: FullBackupRestoreSummary;
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function normalizeViewport(raw: unknown): Workspace['viewport'] | undefined {
  if (!isRecord(raw)) return undefined;
  const x = Number(raw.x);
  const y = Number(raw.y);
  const zoom = Number(raw.zoom);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom) || zoom <= 0) {
    return undefined;
  }
  return { x, y, zoom };
}

export function extractHabitDataFromWorkspaces(store: WorkspaceStore): ExportedHabitTrackerEntry[] {
  const result: ExportedHabitTrackerEntry[] = [];
  for (const ws of store.workspaces) {
    for (const node of ws.nodes) {
      if (node.type !== 'habit') continue;
      const d = (node.data || {}) as Record<string, unknown>;
      const habits = Array.isArray(d.habits) ? (d.habits as HabitItem[]) : [];
      result.push({
        workspaceId: ws.id,
        workspaceName: ws.name,
        nodeId: node.id,
        title: typeof d.title === 'string' ? d.title : 'Habit Tracker',
        habits,
        ...(typeof d.showHeatmap === 'boolean' ? { showHeatmap: d.showHeatmap } : {}),
      });
    }
  }
  return result;
}

export function exportAllDataJson(
  workspaceStore: WorkspaceStore,
  journalStore: JournalStore | null,
  sleepStore: SleepStore | null,
  dsaStore: DsaStore | null = null,
  annotationsStore: AnnotationsStore | null = null,
  dailyChecklistStore: DailyChecklistStore | null = null
): string {
  const payload: FullBackupPayload = {
    app: 'UR_SPACE',
    version: 3,
    exportedAt: new Date().toISOString(),
    workspaces: workspaceStore,
    journal: journalStore,
    sleep: sleepStore,
    dsa: dsaStore,
    annotations: annotationsStore,
    dailyChecklist: dailyChecklistStore,
    habitData: extractHabitDataFromWorkspaces(workspaceStore),
  };
  return JSON.stringify(payload, null, 2);
}

function validateWorkspaceStore(raw: unknown): WorkspaceStore {
  if (!isRecord(raw) || !Array.isArray(raw.workspaces) || raw.workspaces.length === 0) {
    throw new Error('Invalid backup: missing valid workspaces list.');
  }

  const normalizedWorkspaces: Workspace[] = raw.workspaces.map((item, idx) => {
    if (!isRecord(item) || !Array.isArray(item.nodes) || !Array.isArray(item.edges)) {
      throw new Error(`Invalid backup: workspace #${idx + 1} is malformed.`);
    }
    const viewport = normalizeViewport(item.viewport);
    return {
      id: typeof item.id === 'string' && item.id ? item.id : `ws-imported-${Date.now()}-${idx}`,
      name: typeof item.name === 'string' && item.name ? item.name : `Imported Space ${idx + 1}`,
      nodes: item.nodes as Workspace['nodes'],
      edges: item.edges as Workspace['edges'],
      ...(viewport ? { viewport } : {}),
      activityLogs: Array.isArray(item.activityLogs)
        ? (item.activityLogs as Workspace['activityLogs'])
        : [],
      createdAt:
        typeof item.createdAt === 'string' && item.createdAt
          ? item.createdAt
          : new Date().toISOString(),
      updatedAt:
        typeof item.updatedAt === 'string' && item.updatedAt
          ? item.updatedAt
          : new Date().toISOString(),
    };
  });

  const activeWorkspaceId =
    typeof raw.activeWorkspaceId === 'string' &&
    normalizedWorkspaces.some((w) => w.id === raw.activeWorkspaceId)
      ? raw.activeWorkspaceId
      : normalizedWorkspaces[0].id;

  return {
    activeWorkspaceId,
    workspaces: normalizedWorkspaces,
  };
}

function validateJournalStore(raw: unknown): JournalStore {
  if (!isRecord(raw) || !isRecord(raw.config) || !isRecord(raw.entries)) {
    throw new Error('Invalid backup: journal section is malformed.');
  }
  if (
    !Array.isArray(raw.config.questions) ||
    !Array.isArray(raw.config.habits) ||
    !Array.isArray(raw.config.pillars)
  ) {
    throw new Error('Invalid backup: journal config arrays are missing.');
  }
  return raw as unknown as JournalStore;
}

function validateSleepStore(raw: unknown): SleepStore {
  if (!isRecord(raw) || !isRecord(raw.config) || !isRecord(raw.entries)) {
    throw new Error('Invalid backup: sleep section is malformed.');
  }
  if (typeof raw.config.goalMinutes !== 'number' || raw.config.goalMinutes <= 0) {
    throw new Error('Invalid backup: sleep config.goalMinutes is invalid.');
  }
  return raw as unknown as SleepStore;
}

function validateDsaStore(raw: unknown): DsaStore {
  if (!isRecord(raw) || !isRecord(raw.config) || !isRecord(raw.entries)) {
    throw new Error('Invalid backup: dsa section is malformed.');
  }
  if (typeof raw.config.weeklyGoal !== 'number' || raw.config.weeklyGoal <= 0) {
    throw new Error('Invalid backup: dsa config.weeklyGoal is invalid.');
  }
  return raw as unknown as DsaStore;
}

function validateAnnotationsStore(raw: unknown): AnnotationsStore {
  if (!isRecord(raw) || !isRecord(raw.docs)) {
    throw new Error('Invalid backup: annotations section is malformed.');
  }
  return raw as unknown as AnnotationsStore;
}

function validateDailyChecklistStore(raw: unknown): DailyChecklistStore {
  if (!isRecord(raw) || !Array.isArray(raw.template) || !isRecord(raw.settings) || !isRecord(raw.days)) {
    throw new Error('Invalid backup: dailyChecklist section is malformed.');
  }
  return raw as unknown as DailyChecklistStore;
}

export function parseAndValidateFullBackup(jsonText: string): ValidatedFullBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Invalid JSON file: could not parse backup.');
  }

  if (!isRecord(parsed)) {
    throw new Error('Invalid backup file: root must be a JSON object.');
  }

  // Support v3 full backup (`workspaces` key) and legacy v2 workspace-only backup (`store` or `workspaces` key)
  const rawWorkspaces = parsed.workspaces ?? parsed.store ?? parsed;
  const workspaces = validateWorkspaceStore(rawWorkspaces);

  let journal: JournalStore | null = null;
  if (parsed.journal !== undefined && parsed.journal !== null) {
    journal = validateJournalStore(parsed.journal);
  }

  let sleep: SleepStore | null = null;
  if (parsed.sleep !== undefined && parsed.sleep !== null) {
    sleep = validateSleepStore(parsed.sleep);
  }

  let dsa: DsaStore | null = null;
  if (parsed.dsa !== undefined && parsed.dsa !== null) {
    dsa = validateDsaStore(parsed.dsa);
  }

  let annotations: AnnotationsStore | null = null;
  if (parsed.annotations !== undefined && parsed.annotations !== null) {
    annotations = validateAnnotationsStore(parsed.annotations);
  }

  let dailyChecklist: DailyChecklistStore | null = null;
  if (parsed.dailyChecklist !== undefined && parsed.dailyChecklist !== null) {
    dailyChecklist = validateDailyChecklistStore(parsed.dailyChecklist);
  }

  if (parsed.habitData !== undefined && parsed.habitData !== null) {
    if (!Array.isArray(parsed.habitData)) {
      throw new Error('Invalid backup: habitData must be an array.');
    }
    for (const item of parsed.habitData) {
      if (!isRecord(item) || !Array.isArray(item.habits)) {
        throw new Error('Invalid backup: an entry in habitData is malformed.');
      }
    }
  }

  const extractedHabits = extractHabitDataFromWorkspaces(workspaces);
  const totalNodes = workspaces.workspaces.reduce((acc, w) => acc + w.nodes.length, 0);
  const preservedViewports = workspaces.workspaces.filter((w) => Boolean(w.viewport)).length;
  const totalHabits = extractedHabits.reduce((acc, t) => acc + t.habits.length, 0);
  const dsaEntryCount = dsa
    ? Object.values(dsa.entries).reduce((acc, list) => acc + (Array.isArray(list) ? list.length : 0), 0)
    : 0;
  const annotationDocCount = annotations ? Object.keys(annotations.docs).length : 0;
  const annotationItemCount = annotations
    ? Object.values(annotations.docs).reduce(
        (acc, doc) => acc + (Array.isArray(doc?.items) ? doc.items.length : 0),
        0
      )
    : 0;
  const dailyChecklistDayCount = dailyChecklist ? Object.keys(dailyChecklist.days).length : 0;
  const dailyChecklistTemplateCount = dailyChecklist ? dailyChecklist.template.length : 0;

  return {
    workspaces,
    journal,
    sleep,
    dsa,
    annotations,
    dailyChecklist,
    summary: {
      workspaceCount: workspaces.workspaces.length,
      nodeCount: totalNodes,
      preservedViewports,
      journalEntryCount: journal ? Object.keys(journal.entries).length : 0,
      sleepEntryCount: sleep ? Object.keys(sleep.entries).length : 0,
      dsaEntryCount,
      annotationDocCount,
      annotationItemCount,
      dailyChecklistDayCount,
      dailyChecklistTemplateCount,
      habitTrackerCount: extractedHabits.length,
      totalHabits,
    },
  };
}
