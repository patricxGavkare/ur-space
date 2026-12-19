import type { IpcSaveResult } from '../types/canvas';
import {
  ALL_WEEKDAYS,
  createDefaultDailyChecklistStore,
  DEFAULT_DAILY_CHECKLIST_SETTINGS,
  type AutoLink,
  type AutoLinkKind,
  type DailyChecklistSettings,
  type DailyChecklistStore,
  type DayList,
  type DayTask,
  type DayTaskDoneBy,
  type TaskPriority,
  type TaskTimeOfDay,
  type TemplateTask,
} from '../types/dailyChecklist';
import { getElectronBridge, normalizeIpcSaveResult } from './storage';

const STORAGE_KEY_DAILY_CHECKLIST = 'ur_space_daily_checklist_v1';
const DAILY_CHECKLIST_SAVE_DEBOUNCE_MS = 800;

export const DAILY_CHECKLIST_UPDATED_EVENT = 'ur-space:daily-checklist-updated';

export type LoadDailyChecklistResult =
  | { store: DailyChecklistStore; recoveredFrom?: string; recoveredDate?: string }
  | { error: true; filePath?: string; message?: string };

const VALID_LINK_KINDS = new Set<AutoLinkKind>([
  'dsaFirstSolves',
  'dsaRevisions',
  'dsaAudioRecorded',
  'dsaAny',
  'journalSaved',
  'sleepLogged',
  'habitsAllDone',
  'habitsPercent',
]);

let hasLoadedSuccessfully = false;
let loadErrorState = false;
let recoveryPending = false;
let cachedStore: DailyChecklistStore | null = null;
let pendingSaveTimer: number | null = null;
let hasPendingSave = false;
let isSaveInFlight = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function emitDailyChecklistUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(DAILY_CHECKLIST_UPDATED_EVENT));
  }
}

function normalizeWeekdays(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [...ALL_WEEKDAYS];
  const seen = new Set<number>();
  const out: number[] = [];
  for (const item of raw) {
    const n = Number(item);
    if (Number.isInteger(n) && n >= 0 && n <= 6 && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

function normalizeLinks(raw: unknown): AutoLink[] {
  if (!Array.isArray(raw)) return [];
  const out: AutoLink[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.kind !== 'string') continue;
    if (!VALID_LINK_KINDS.has(item.kind as AutoLinkKind)) continue;
    const kind = item.kind as AutoLinkKind;
    let min: number | undefined;
    if (item.min !== undefined && item.min !== null) {
      const n = Number(item.min);
      if (Number.isFinite(n) && n >= 0) {
        min = kind === 'habitsPercent' ? Math.max(1, Math.min(100, Math.round(n))) : Math.max(1, Math.round(n));
      }
    }
    out.push(min !== undefined ? { kind, min } : { kind });
  }
  return out;
}

const VALID_TIMES_OF_DAY = new Set<TaskTimeOfDay>(['morning', 'study', 'evening', 'anytime']);

function normalizePriority(raw: unknown): TaskPriority | undefined {
  return raw === 'high' ? 'high' : raw === 'normal' ? 'normal' : undefined;
}

function normalizeTimeOfDay(raw: unknown): TaskTimeOfDay | undefined {
  return typeof raw === 'string' && VALID_TIMES_OF_DAY.has(raw as TaskTimeOfDay)
    ? (raw as TaskTimeOfDay)
    : undefined;
}

function normalizeTemplateTask(raw: unknown, idx: number): TemplateTask | null {
  if (!isRecord(raw) || typeof raw.text !== 'string') return null;
  const text = raw.text.trim();
  if (!text) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `tpl-${idx}`;
  const priority = normalizePriority(raw.priority);
  const timeOfDay = normalizeTimeOfDay(raw.timeOfDay);
  return {
    id,
    text,
    weekdays: normalizeWeekdays(raw.weekdays),
    links: normalizeLinks(raw.links),
    ...(priority ? { priority } : {}),
    ...(timeOfDay ? { timeOfDay } : {}),
  };
}

function normalizeDoneBy(raw: unknown, done: boolean): DayTaskDoneBy {
  if (raw === 'manual' || raw === 'auto') return done ? raw : null;
  return done ? 'manual' : null;
}

function normalizeDayTask(raw: unknown, idx: number): DayTask | null {
  if (!isRecord(raw) || typeof raw.text !== 'string') return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `task-${idx}`;
  const done = Boolean(raw.done);
  const priority = normalizePriority(raw.priority);
  const timeOfDay = normalizeTimeOfDay(raw.timeOfDay);
  return {
    id,
    ...(typeof raw.templateId === 'string' && raw.templateId.trim()
      ? { templateId: raw.templateId.trim() }
      : {}),
    text: raw.text,
    done,
    doneBy: normalizeDoneBy(raw.doneBy, done),
    oneOff: Boolean(raw.oneOff),
    manualOverride: Boolean(raw.manualOverride),
    ...(raw.carried === true ? { carried: true } : {}),
    ...(priority ? { priority } : {}),
    ...(timeOfDay ? { timeOfDay } : {}),
  };
}

export function normalizeDailyChecklistSettings(raw: unknown): DailyChecklistSettings {
  if (!isRecord(raw)) return { ...DEFAULT_DAILY_CHECKLIST_SETTINGS };
  const rawHour = Number(raw.dayStartHour);
  const dayStartHour =
    Number.isFinite(rawHour) ? Math.max(0, Math.min(6, Math.round(rawHour))) : 0;
  const carryOver = Boolean(raw.carryOver);
  const rawPct = Number(raw.streakThresholdPct);
  const streakThresholdPct =
    Number.isFinite(rawPct) && rawPct > 0
      ? Math.max(1, Math.min(100, Math.round(rawPct)))
      : DEFAULT_DAILY_CHECKLIST_SETTINGS.streakThresholdPct;
  return {
    dayStartHour,
    carryOver,
    streakThresholdPct,
    ...(typeof raw.hideCompleted === 'boolean' ? { hideCompleted: raw.hideCompleted } : {}),
    ...(typeof raw.sortCompletedBottom === 'boolean'
      ? { sortCompletedBottom: raw.sortCompletedBottom }
      : {}),
    ...(typeof raw.groupByTime === 'boolean' ? { groupByTime: raw.groupByTime } : {}),
  };
}

export function normalizeDailyChecklistStore(raw: unknown): DailyChecklistStore | null {
  if (!isRecord(raw) || !Array.isArray(raw.template)) return null;
  if (!isRecord(raw.settings) || Array.isArray(raw.settings)) return null;
  if (!isRecord(raw.days) || Array.isArray(raw.days)) return null;

  const template: TemplateTask[] = [];
  const seenTemplateIds = new Set<string>();
  raw.template.forEach((item, idx) => {
    const t = normalizeTemplateTask(item, idx);
    if (t && !seenTemplateIds.has(t.id)) {
      seenTemplateIds.add(t.id);
      template.push(t);
    }
  });

  const days: Record<string, DayList> = {};
  for (const [dateKey, dayRaw] of Object.entries(raw.days)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !isRecord(dayRaw) || !Array.isArray(dayRaw.tasks)) {
      continue;
    }
    const tasks: DayTask[] = [];
    dayRaw.tasks.forEach((item, idx) => {
      const task = normalizeDayTask(item, idx);
      if (task) tasks.push(task);
    });
    days[dateKey] = {
      date: dateKey,
      tasks,
      ...(dayRaw.editedPast === true ? { editedPast: true } : {}),
      ...(typeof dayRaw.updatedAt === 'string' && dayRaw.updatedAt ? { updatedAt: dayRaw.updatedAt } : {}),
    };
  }

  return {
    template,
    settings: normalizeDailyChecklistSettings(raw.settings),
    days,
  };
}

function readLocalStorageDailyChecklistStore(): {
  found: boolean;
  store?: DailyChecklistStore;
  corrupt?: boolean;
} {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DAILY_CHECKLIST);
    if (!raw) return { found: false };
    const parsed = JSON.parse(raw) as unknown;
    const normalized = normalizeDailyChecklistStore(parsed);
    if (!normalized) return { found: true, corrupt: true };
    return { found: true, store: normalized };
  } catch {
    return { found: true, corrupt: true };
  }
}

function writeLocalStorageDailyChecklistStore(store: DailyChecklistStore): boolean {
  try {
    localStorage.setItem(STORAGE_KEY_DAILY_CHECKLIST, JSON.stringify(store));
    return true;
  } catch (err) {
    console.warn('Failed to persist Daily Checklist store to localStorage:', err);
    return false;
  }
}

export function getCachedDailyChecklistStore(): DailyChecklistStore | null {
  return cachedStore;
}

export async function loadDailyChecklistStoreAsync(): Promise<LoadDailyChecklistResult> {
  const electron = getElectronBridge();

  if (electron?.dailyChecklistLoad && electron?.dailyChecklistSave) {
    let raw: unknown;
    try {
      raw = await electron.dailyChecklistLoad();
    } catch (err) {
      hasLoadedSuccessfully = false;
      loadErrorState = true;
      cachedStore = null;
      const errText = err instanceof Error ? err.message : String(err);
      const needsRestart = errText.includes('No handler registered');
      return {
        error: true,
        message: needsRestart
          ? 'The desktop app backend is still running an older session without Daily Checklist storage support. Fully close and reopen UR_SPACE to activate dailyChecklist.json persistence.'
          : `Failed to communicate with desktop Daily Checklist storage: ${errText}`,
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
      const fromLocal = readLocalStorageDailyChecklistStore();
      if (fromLocal.corrupt) {
        hasLoadedSuccessfully = false;
        loadErrorState = true;
        cachedStore = null;
        return { error: true, filePath: 'localStorage:' + STORAGE_KEY_DAILY_CHECKLIST };
      }

      const initialStore = fromLocal.store ?? createDefaultDailyChecklistStore();
      hasLoadedSuccessfully = true;
      loadErrorState = false;
      recoveryPending = false;
      cachedStore = initialStore;
      await electron.dailyChecklistSave(initialStore);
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

    const normalized = normalizeDailyChecklistStore(raw);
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
    return { store: normalized, recoveredFrom, recoveredDate };
  }

  const fromLocal = readLocalStorageDailyChecklistStore();
  if (fromLocal.corrupt) {
    hasLoadedSuccessfully = false;
    loadErrorState = true;
    recoveryPending = false;
    cachedStore = null;
    return { error: true, filePath: 'localStorage:' + STORAGE_KEY_DAILY_CHECKLIST };
  }

  if (fromLocal.store) {
    hasLoadedSuccessfully = true;
    loadErrorState = false;
    recoveryPending = false;
    cachedStore = fromLocal.store;
    return { store: fromLocal.store };
  }

  const fresh = createDefaultDailyChecklistStore();
  hasLoadedSuccessfully = true;
  loadErrorState = false;
  recoveryPending = false;
  cachedStore = fresh;
  writeLocalStorageDailyChecklistStore(fresh);
  return { store: fresh };
}

export async function acceptDailyChecklistRecoveryAsync(
  store: DailyChecklistStore
): Promise<boolean> {
  const electron = getElectronBridge();
  if (electron?.dailyChecklistAcceptRecovery) {
    const accepted = await electron.dailyChecklistAcceptRecovery();
    if (!accepted) return false;
  }
  recoveryPending = false;
  return saveDailyChecklistStoreAsync(store);
}

export async function saveDailyChecklistStoreDetailedAsync(
  store: DailyChecklistStore,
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
  if (electron?.dailyChecklistSave) {
    isSaveInFlight = true;
    try {
      const res = await electron.dailyChecklistSave(store, options);
      const normalized = normalizeIpcSaveResult(res);
      if (normalized.ok) emitDailyChecklistUpdated();
      return normalized;
    } catch (err) {
      console.error('Failed to persist Daily Checklist store via Electron IPC:', err);
      return { ok: false, reason: 'error' };
    } finally {
      isSaveInFlight = false;
    }
  }

  const ok = writeLocalStorageDailyChecklistStore(store);
  if (ok) emitDailyChecklistUpdated();
  return { ok, reason: ok ? undefined : 'error' };
}

export async function saveDailyChecklistStoreAsync(
  store: DailyChecklistStore,
  options?: { force?: boolean }
): Promise<boolean> {
  const res = await saveDailyChecklistStoreDetailedAsync(store, options);
  return res.ok;
}

export function scheduleDailyChecklistSave(
  store: DailyChecklistStore,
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

    void saveDailyChecklistStoreDetailedAsync(latest)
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
  }, DAILY_CHECKLIST_SAVE_DEBOUNCE_MS);
}

export function flushDailyChecklistSaveSync(): void {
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
  if (electron?.dailyChecklistSaveSync) {
    electron.dailyChecklistSaveSync(cachedStore);
    return;
  }
  writeLocalStorageDailyChecklistStore(cachedStore);
}

export function getDailyChecklistSummaryCounts(): {
  templateCount: number;
  dayCount: number;
} {
  if (!cachedStore) {
    return { templateCount: 0, dayCount: 0 };
  }
  return {
    templateCount: cachedStore.template.length,
    dayCount: Object.keys(cachedStore.days).length,
  };
}
