import type { IpcSaveResult } from '../types/canvas';
import {
  createDefaultSleepStore,
  DEFAULT_SLEEP_CONFIG,
  DEFAULT_SLEEP_TRIGGERS,
  type SleepConfig,
  type SleepEntry,
  type SleepStore,
  type SleepTriggers,
} from '../types/sleep';
import { emitSourceStoresUpdated, getElectronBridge, normalizeIpcSaveResult } from './storage';

const STORAGE_KEY_SLEEP = 'ur_space_sleep_v1';
const STORAGE_KEY_SLEEP_DRAFTS = 'ur_space_sleep_drafts_v1';
const SLEEP_SAVE_DEBOUNCE_MS = 800;

export type LoadSleepResult =
  | { store: SleepStore; recoveredFrom?: string; recoveredDate?: string }
  | { error: true; filePath?: string };

let hasLoadedSuccessfully = false;
let loadErrorState = false;
let recoveryPending = false;
let cachedStore: SleepStore | null = null;
let pendingSaveTimer: number | null = null;
let hasPendingSave = false;
let isSaveInFlight = false;

export function getCachedSleepStore(): SleepStore | null {
  return cachedStore;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function clampEnergy(val: unknown, fallback = 5): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(10, Math.round(num)));
}

function normalizeOptionalInt(val: unknown, min: number, max: number): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const num = Number(val);
  if (!Number.isFinite(num)) return undefined;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function normalizeTimeString(val: unknown, fallback: string): string {
  return typeof val === 'string' && /^\d{2}:\d{2}$/.test(val) ? val : fallback;
}

function normalizeTriggers(rawTriggers: unknown): SleepTriggers {
  if (!isRecord(rawTriggers)) {
    return { ...DEFAULT_SLEEP_TRIGGERS };
  }
  return {
    lateCaffeine: Boolean(rawTriggers.lateCaffeine),
    screensBeforeBed: Boolean(rawTriggers.screensBeforeBed),
    lateWorkout: Boolean(rawTriggers.lateWorkout),
    heavyLateMeal: Boolean(rawTriggers.heavyLateMeal),
  };
}

function normalizeConfig(rawConfig: unknown): SleepConfig | null {
  if (!isRecord(rawConfig)) return null;
  const goalMinutes = Number(rawConfig.goalMinutes);
  if (!Number.isFinite(goalMinutes) || goalMinutes <= 0) return null;

  const rawVersions = Array.isArray(rawConfig.goalVersions)
    ? rawConfig.goalVersions
        .filter(
          (v) =>
            isRecord(v) &&
            typeof v.effectiveFrom === 'string' &&
            Number.isFinite(Number(v.goalMinutes)) &&
            Number(v.goalMinutes) > 0
        )
        .map((v) => ({
          effectiveFrom: String((v as { effectiveFrom: unknown }).effectiveFrom),
          goalMinutes: Math.round(Number((v as { goalMinutes: unknown }).goalMinutes)),
        }))
        .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
    : undefined;

  const parsedTargetWake = normalizeTimeString(rawConfig.targetWakeTime, '');

  return {
    defaultSleepAt: normalizeTimeString(
      rawConfig.defaultSleepAt,
      DEFAULT_SLEEP_CONFIG.defaultSleepAt
    ),
    defaultWakeAt: normalizeTimeString(
      rawConfig.defaultWakeAt,
      DEFAULT_SLEEP_CONFIG.defaultWakeAt
    ),
    defaultNapStart: normalizeTimeString(
      rawConfig.defaultNapStart,
      DEFAULT_SLEEP_CONFIG.defaultNapStart
    ),
    defaultNapEnd: normalizeTimeString(
      rawConfig.defaultNapEnd,
      DEFAULT_SLEEP_CONFIG.defaultNapEnd
    ),
    goalMinutes: Math.round(goalMinutes),
    ...(parsedTargetWake ? { targetWakeTime: parsedTargetWake } : {}),
    ...(rawVersions && rawVersions.length > 0 ? { goalVersions: rawVersions } : {}),
  };
}

function normalizeSleepStore(candidate: unknown): SleepStore | null {
  if (!isRecord(candidate)) return null;
  const config = normalizeConfig(candidate.config);
  if (!config || !isRecord(candidate.entries)) return null;

  const entries: Record<string, SleepEntry> = {};
  for (const [dateKey, rawEntry] of Object.entries(candidate.entries)) {
    if (!isRecord(rawEntry)) continue;
    const rawEnergy = isRecord(rawEntry.energy) ? rawEntry.energy : {};
    const trimmedCustomTrigger =
      typeof rawEntry.customTrigger === 'string' ? rawEntry.customTrigger.trim() : '';
    const sleepLatencyMinutes = normalizeOptionalInt(rawEntry.sleepLatencyMinutes, 0, 300);
    const nightWakeCount = normalizeOptionalInt(rawEntry.nightWakeCount, 0, 30);
    const nightAwakeMinutes = normalizeOptionalInt(rawEntry.nightAwakeMinutes, 0, 480);
    const restedRating = normalizeOptionalInt(rawEntry.restedRating, 1, 5);
    entries[dateKey] = {
      date: typeof rawEntry.date === 'string' ? rawEntry.date : dateKey,
      sleepAt: normalizeTimeString(rawEntry.sleepAt, ''),
      wakeAt: normalizeTimeString(rawEntry.wakeAt, ''),
      napEnabled: Boolean(rawEntry.napEnabled),
      napStart: normalizeTimeString(rawEntry.napStart, ''),
      napEnd: normalizeTimeString(rawEntry.napEnd, ''),
      energy: {
        morning: clampEnergy(rawEnergy.morning),
        afternoon: clampEnergy(rawEnergy.afternoon),
        evening: clampEnergy(rawEnergy.evening),
        night: clampEnergy(rawEnergy.night),
      },
      ...(sleepLatencyMinutes !== undefined ? { sleepLatencyMinutes } : {}),
      ...(nightWakeCount !== undefined ? { nightWakeCount } : {}),
      ...(nightAwakeMinutes !== undefined ? { nightAwakeMinutes } : {}),
      ...(restedRating !== undefined ? { restedRating } : {}),
      triggers: normalizeTriggers(rawEntry.triggers),
      ...(trimmedCustomTrigger ? { customTrigger: trimmedCustomTrigger } : {}),
      locked: typeof rawEntry.locked === 'boolean' ? rawEntry.locked : undefined,
      ...(typeof rawEntry.scoreVersion === 'number' && Number.isFinite(rawEntry.scoreVersion)
        ? { scoreVersion: Math.round(rawEntry.scoreVersion) }
        : {}),
      updatedAt: typeof rawEntry.updatedAt === 'string' ? rawEntry.updatedAt : '',
    };
  }

  return { config, entries };
}

function readLocalStorageSleepStore(): {
  found: boolean;
  store?: SleepStore;
  corrupt?: boolean;
} {
  const raw = localStorage.getItem(STORAGE_KEY_SLEEP);
  if (!raw) return { found: false };
  try {
    const parsed = JSON.parse(raw) as unknown;
    const normalized = normalizeSleepStore(parsed);
    if (!normalized) return { found: true, corrupt: true };
    return { found: true, store: normalized };
  } catch {
    return { found: true, corrupt: true };
  }
}

function writeLocalStorageSleepStore(store: SleepStore): boolean {
  try {
    localStorage.setItem(STORAGE_KEY_SLEEP, JSON.stringify(store));
    return true;
  } catch (err) {
    console.warn('Failed to persist sleep store to localStorage:', err);
    return false;
  }
}

export async function loadSleepStoreAsync(): Promise<LoadSleepResult> {
  const electron = getElectronBridge();

  if (electron?.sleepLoad && electron?.sleepSave) {
    const raw = await electron.sleepLoad();

    if (raw && typeof raw === 'object' && 'error' in raw && raw.error === true) {
      hasLoadedSuccessfully = false;
      loadErrorState = true;
      cachedStore = null;
      return { error: true, filePath: raw.filePath };
    }

    if (raw === null) {
      const fromLocal = readLocalStorageSleepStore();
      if (fromLocal.corrupt) {
        hasLoadedSuccessfully = false;
        loadErrorState = true;
        cachedStore = null;
        return { error: true, filePath: 'localStorage:' + STORAGE_KEY_SLEEP };
      }

      const initialStore = fromLocal.store ?? createDefaultSleepStore();
      hasLoadedSuccessfully = true;
      loadErrorState = false;
      cachedStore = initialStore;
      await electron.sleepSave(initialStore);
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

    const normalized = normalizeSleepStore(raw);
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

  const fromLocal = readLocalStorageSleepStore();
  if (fromLocal.corrupt) {
    hasLoadedSuccessfully = false;
    loadErrorState = true;
    recoveryPending = false;
    cachedStore = null;
    return { error: true, filePath: 'localStorage:' + STORAGE_KEY_SLEEP };
  }

  if (fromLocal.store) {
    hasLoadedSuccessfully = true;
    loadErrorState = false;
    recoveryPending = false;
    cachedStore = fromLocal.store;
    return { store: fromLocal.store };
  }

  const fresh = createDefaultSleepStore();
  hasLoadedSuccessfully = true;
  loadErrorState = false;
  recoveryPending = false;
  cachedStore = fresh;
  writeLocalStorageSleepStore(fresh);
  return { store: fresh };
}

export async function acceptSleepRecoveryAsync(store: SleepStore): Promise<boolean> {
  const electron = getElectronBridge();
  if (electron?.sleepAcceptRecovery) {
    const accepted = await electron.sleepAcceptRecovery();
    if (!accepted) return false;
  }
  recoveryPending = false;
  return saveSleepStoreAsync(store);
}

export async function saveSleepStoreDetailedAsync(
  store: SleepStore,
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
  if (electron?.sleepSave) {
    isSaveInFlight = true;
    try {
      const res = await electron.sleepSave(store, options);
      const normalized = normalizeIpcSaveResult(res);
      if (normalized.ok) emitSourceStoresUpdated();
      return normalized;
    } catch (err) {
      console.error('Failed to persist sleep store via Electron IPC:', err);
      return { ok: false, reason: 'error' };
    } finally {
      isSaveInFlight = false;
    }
  }

  const ok = writeLocalStorageSleepStore(store);
  if (ok) emitSourceStoresUpdated();
  return { ok, reason: ok ? undefined : 'error' };
}

export async function saveSleepStoreAsync(
  store: SleepStore,
  options?: { force?: boolean }
): Promise<boolean> {
  const res = await saveSleepStoreDetailedAsync(store, options);
  return res.ok;
}

export function scheduleSleepSave(
  store: SleepStore,
  onStatusChange?: (status: 'saving' | 'saved' | 'error' | 'conflict') => void
): void {
  if (!hasLoadedSuccessfully || loadErrorState || recoveryPending) {
    onStatusChange?.('error');
    return;
  }

  cachedStore = store;
  hasPendingSave = true;
  emitSourceStoresUpdated();
  onStatusChange?.('saving');

  if (pendingSaveTimer !== null) {
    window.clearTimeout(pendingSaveTimer);
  }

  pendingSaveTimer = window.setTimeout(() => {
    pendingSaveTimer = null;
    hasPendingSave = false;
    const latest = cachedStore;
    if (!latest) return;

    void saveSleepStoreDetailedAsync(latest)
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
  }, SLEEP_SAVE_DEBOUNCE_MS);
}

export function flushSleepSaveSync(): void {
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
  if (electron?.sleepSaveSync) {
    electron.sleepSaveSync(cachedStore);
    return;
  }
  writeLocalStorageSleepStore(cachedStore);
}

export function loadSavedSleepDrafts<T extends Record<string, unknown>>(): T {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SLEEP_DRAFTS);
    if (!raw) return {} as T;
    const parsed = JSON.parse(raw) as unknown;
    return isRecord(parsed) ? (parsed as T) : ({} as T);
  } catch {
    return {} as T;
  }
}

export function persistSleepDrafts(drafts: Record<string, unknown>): void {
  try {
    if (Object.keys(drafts).length === 0) {
      localStorage.removeItem(STORAGE_KEY_SLEEP_DRAFTS);
      return;
    }
    localStorage.setItem(STORAGE_KEY_SLEEP_DRAFTS, JSON.stringify(drafts));
  } catch (err) {
    console.warn('Failed to persist unsaved sleep draft backup:', err);
  }
}

export function getSleepSummaryCounts(): {
  entryCount: number;
  goalMinutes: number;
} {
  if (!cachedStore) {
    return {
      entryCount: 0,
      goalMinutes: DEFAULT_SLEEP_CONFIG.goalMinutes,
    };
  }
  return {
    entryCount: Object.keys(cachedStore.entries).length,
    goalMinutes: cachedStore.config.goalMinutes,
  };
}
