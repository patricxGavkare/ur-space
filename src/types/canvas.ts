import type { Edge, Node } from '@xyflow/react';
import type { AnnotationsLoadResponse, AnnotationsStore } from './annotations';
import type { DailyChecklistLoadResponse, DailyChecklistStore } from './dailyChecklist';
import type { DsaLoadResponse, DsaStore } from './dsa';
import type { JournalLoadResponse, JournalStore } from './journal';
import type { SleepLoadResponse, SleepStore } from './sleep';

export type NodeType =
  | 'sticky'
  | 'todo'
  | 'habit'
  | 'fileLink'
  | 'groupZone'
  | 'sketch'
  | 'journal'
  | 'sleep'
  | 'dsa'
  | 'dailyChecklist';

export type StickyColor = 'yellow' | 'blue' | 'green' | 'purple' | 'pink';

export interface NodeCallbacks {
  onDelete?: (id: string) => void;
  onUpdate?: (id: string, patch: Record<string, unknown>, recordHistory?: boolean) => void;
  onTogglePositionLock?: (id: string) => void;
  onActivity?: (action: string, targetNodeId?: string) => void;
  onEditSketch?: (id: string) => void;
  onToast?: (message: string) => void;
  onAddSubZone?: (parentZoneId: string) => void;
  onImageMetrics?: (id: string, aspect: number, width: number, height: number) => void;
  onTidyImages?: (zoneId: string) => void;
  onFitZoneToContents?: (zoneId: string) => void;
  consumeZoneAutoFocus?: (zoneId: string) => boolean;
}

export interface StickyData extends Record<string, unknown> {
  title: string;
  content: string;
  color: StickyColor;
  font?: 'hand' | 'clean';
  positionLocked?: boolean;
  updatedAt?: string;
}

export interface TodoItem {
  id: string;
  text: string;
  completed: boolean;
}

export interface TodoData extends Record<string, unknown> {
  title: string;
  items: TodoItem[];
  positionLocked?: boolean;
  updatedAt?: string;
}

export type HabitFrequency = 'daily' | 'weekdays' | 'weekly_target';

export interface HabitItem {
  id: string;
  name: string;
  days: Record<string, boolean>; // YYYY-MM-DD -> completed
  counts?: Record<string, number>; // YYYY-MM-DD -> completed count (when targetCount > 1)
  frozenDays?: Record<string, boolean>; // YYYY-MM-DD -> planned skip / streak freeze
  color?: string;
  frequency?: HabitFrequency;
  weeklyTarget?: number;
  targetCount?: number;
  unit?: string;
  streak: number;
  createdAt?: string;
}

export interface HabitData extends Record<string, unknown> {
  title: string;
  habits: HabitItem[];
  showHeatmap?: boolean;
  positionLocked?: boolean;
  updatedAt?: string;
}

export interface FileLinkData extends Record<string, unknown> {
  fileName: string;
  filePath: string;
  fileType: 'pdf' | 'word' | 'code' | 'image' | 'generic';
  fileId?: string | null;
  size?: number;
  mtimeMs?: number;
  lastDir?: string;
  note?: string;
  imageAspect?: number;
  manuallyResized?: boolean;
  positionLocked?: boolean;
  updatedAt?: string;
}

export interface GroupZoneData extends Record<string, unknown> {
  label: string;
  description?: string;
  color: string;
  fontSize?: number;
  controlsCollapsed?: boolean;
  positionLocked?: boolean;
}

export interface SketchStroke {
  color: string;
  width: number;
  points: [number, number][];
}

export interface SketchData extends Record<string, unknown> {
  title: string;
  strokes: SketchStroke[];
  canvasW: number;
  canvasH: number;
  positionLocked?: boolean;
  updatedAt?: string;
}

export interface JournalNodeData extends Record<string, unknown> {
  title?: string;
  positionLocked?: boolean;
  updatedAt?: string;
}

export interface SleepNodeData extends Record<string, unknown> {
  title?: string;
  positionLocked?: boolean;
  updatedAt?: string;
}

export interface DsaNodeData extends Record<string, unknown> {
  title?: string;
  positionLocked?: boolean;
  updatedAt?: string;
}

export interface DailyChecklistNodeData extends Record<string, unknown> {
  title?: string;
  positionLocked?: boolean;
  updatedAt?: string;
}

export interface ActivityLog {
  id: string;
  timestamp: string;
  action: string;
  targetNodeId?: string;
}

export interface CanvasSnapshot {
  nodes: Node[];
  edges: Edge[];
}

export interface Workspace {
  id: string;
  name: string;
  nodes: Node[];
  edges: Edge[];
  viewport?: { x: number; y: number; zoom: number };
  activityLogs: ActivityLog[];
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceStore {
  activeWorkspaceId: string;
  workspaces: Workspace[];
}

export interface GeneratedWorkspacePlan {
  zoneTitle: string;
  notes: Array<{
    title: string;
    content: string;
    color: StickyColor;
  }>;
  todoTitle: string;
  todoItems: string[];
  habitTitle: string;
  habits: string[];
}

export type StoreLoadResponse =
  | (WorkspaceStore & { recoveredFrom?: string; recoveredDate?: string })
  | { error: true; filePath?: string }
  | null;

export interface IpcSaveResult {
  ok: boolean;
  reason?: 'not-loaded' | 'recovery-pending' | 'conflict' | 'error';
  mtimeMs?: number | null;
}

export interface SelectedFileInfo extends Record<string, unknown> {
  fileName: string;
  filePath: string;
  fileType: FileLinkData['fileType'];
}

export interface FileIdentityResult {
  fileId: string | null;
  size: number;
  mtimeMs: number;
}

export interface ResolveMovedRequest {
  filePath: string;
  fileId?: string | null;
  size?: number;
  mtimeMs?: number;
  recentDirs?: string[];
}

export interface ResolvedFileMatch {
  path: string;
  confidence: 'high' | 'medium';
  reason: string;
}

export interface ResolveMovedResponse {
  status: 'found' | 'candidates' | 'none';
  matches: ResolvedFileMatch[];
}

export interface FileThumbnailResult {
  dataUrl: string;
  width: number;
  height: number;
}

export interface ElectronBridge {
  openPath?: (filePath: string) => Promise<{ success: boolean; error?: string }>;
  openExternalUrl?: (url: string) => Promise<{ success: boolean; error?: string }>;
  showItemInFolder?: (filePath: string) => Promise<void>;
  selectFile?: (options?: { startPath?: string }) => Promise<SelectedFileInfo | null>;
  selectFiles?: () => Promise<SelectedFileInfo[]>;
  selectAudioFile?: () => Promise<string | null>;
  getPathForFile?: (file: File) => string;
  rememberDir?: (dirPath: string) => Promise<boolean>;
  storeLoad?: () => Promise<StoreLoadResponse>;
  storeSave?: (data: WorkspaceStore, options?: { force?: boolean }) => Promise<boolean | IpcSaveResult>;
  storeSaveSync?: (data: WorkspaceStore, options?: { force?: boolean }) => boolean;
  storeAcceptRecovery?: () => Promise<boolean>;
  journalLoad?: () => Promise<JournalLoadResponse>;
  journalSave?: (data: JournalStore, options?: { force?: boolean }) => Promise<boolean | IpcSaveResult>;
  journalSaveSync?: (data: JournalStore, options?: { force?: boolean }) => boolean;
  journalAcceptRecovery?: () => Promise<boolean>;
  sleepLoad?: () => Promise<SleepLoadResponse>;
  sleepSave?: (data: SleepStore, options?: { force?: boolean }) => Promise<boolean | IpcSaveResult>;
  sleepSaveSync?: (data: SleepStore, options?: { force?: boolean }) => boolean;
  sleepAcceptRecovery?: () => Promise<boolean>;
  dsaLoad?: () => Promise<DsaLoadResponse>;
  dsaSave?: (data: DsaStore, options?: { force?: boolean }) => Promise<boolean | IpcSaveResult>;
  dsaSaveSync?: (data: DsaStore, options?: { force?: boolean }) => boolean;
  dsaAcceptRecovery?: () => Promise<boolean>;
  annotationsLoad?: () => Promise<AnnotationsLoadResponse>;
  annotationsSave?: (
    data: AnnotationsStore,
    options?: { force?: boolean }
  ) => Promise<boolean | IpcSaveResult>;
  annotationsSaveSync?: (data: AnnotationsStore, options?: { force?: boolean }) => boolean;
  annotationsAcceptRecovery?: () => Promise<boolean>;
  dailyChecklistLoad?: () => Promise<DailyChecklistLoadResponse>;
  dailyChecklistSave?: (
    data: DailyChecklistStore,
    options?: { force?: boolean }
  ) => Promise<boolean | IpcSaveResult>;
  dailyChecklistSaveSync?: (data: DailyChecklistStore, options?: { force?: boolean }) => boolean;
  dailyChecklistAcceptRecovery?: () => Promise<boolean>;
  secretSet?: (name: string, value: string) => Promise<boolean>;
  secretGet?: (name: string) => Promise<string | null>;
  fileIdentity?: (filePath: string) => Promise<FileIdentityResult | null>;
  fileResolveMoved?: (payload: ResolveMovedRequest) => Promise<ResolveMovedResponse>;
  fileExists?: (filePath: string) => Promise<boolean>;
  fileThumbnail?: (filePath: string, size?: number) => Promise<FileThumbnailResult | string | null>;
  fileReadImage?: (filePath: string) => Promise<string | null>;
  openLogsFolder?: () => Promise<{ success: boolean; logsDir?: string; error?: string }>;
  backupAllNow?: () => Promise<{ ok: boolean; backups: string[] }>;
  exportSaveFile?: (payload: {
    defaultName: string;
    from: string;
    to: string;
    ext: string;
    formatLabel: string;
    bytes: Uint8Array | string;
    title?: string;
    originalFilePath?: string;
  }) => Promise<{ path: string } | null>;
  exportSaveFolder?: (payload: {
    from: string;
    to: string;
    files: Array<{ name: string; bytes: Uint8Array | string }>;
  }) => Promise<{ path: string; firstFilePath?: string; files: string[] } | null>;
  exportPdf?: (payload: { html: string; statementId: string }) => Promise<Uint8Array>;
  isDesktop?: boolean;
}

