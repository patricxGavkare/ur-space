import type { IpcSaveResult } from '../types/canvas';
import {
  createDefaultJournalStore,
  DEFAULT_JOURNAL_CONFIG,
  type JournalConfig,
  type JournalEntry,
  type JournalStore,
} from '../types/journal';
import { emitSourceStoresUpdated, getElectronBridge, normalizeIpcSaveResult } from './storage';

const STORAGE_KEY_JOURNAL = 'ur_space_journal_v1';
const STORAGE_KEY_JOURNAL_DRAFTS = 'ur_space_journal_drafts_v1';
const JOURNAL_SAVE_DEBOUNCE_MS = 800;

export type LoadJournalResult =
  | { store: JournalStore; recoveredFrom?: string; recoveredDate?: string }
  | { error: true; filePath?: string };

let hasLoadedSuccessfully = false;
let loadErrorState = false;
let recoveryPending = false;
let cachedStore: JournalStore | null = null;
let pendingSaveTimer: number | null = null;
let hasPendingSave = false;
let isSaveInFlight = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function normalizeConfig(rawConfig: unknown): JournalConfig | null {
  if (!isRecord(rawConfig)) return null;
  if (
    !Array.isArray(rawConfig.questions) ||
    !Array.isArray(rawConfig.habits) ||
    !Array.isArray(rawConfig.pillars)
  ) {
    return null;
  }

  const rawVersions = Array.isArray(rawConfig.habitVersions)
    ? rawConfig.habitVersions
        .filter((v) => isRecord(v) && typeof v.effectiveFrom === 'string' && Array.isArray(v.habits))
        .map((v) => ({
          effectiveFrom: String((v as { effectiveFrom: unknown }).effectiveFrom),
          habits: ((v as { habits: unknown[] }).habits).map((h) => ({
            id: String((h as { id?: unknown }).id ?? ''),
            name: String((h as { name?: unknown }).name ?? ''),
          })),
        }))
        .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
    : undefined;

  return {
    questions: rawConfig.questions.map((q) => ({
      id: String((q as { id?: unknown }).id ?? ''),
      title: String((q as { title?: unknown }).title ?? ''),
      maxChars: Number((q as { maxChars?: unknown }).maxChars) || 500,
    })),
    habits: rawConfig.habits.map((h) => ({
      id: String((h as { id?: unknown }).id ?? ''),
      name: String((h as { name?: unknown }).name ?? ''),
    })),
    ...(rawVersions && rawVersions.length > 0 ? { habitVersions: rawVersions } : {}),
    // Pillars are intentionally fixed to the canonical 8 engineering pillars
    pillars: DEFAULT_JOURNAL_CONFIG.pillars.map((p) => ({
      ...p,
      keywords: [...p.keywords],
    })),
  };
}

const LEGACY_PILLAR_ID_MAP: Record<string, string> = {
  'p-college': 'p-core-cs',
  'p-reading': 'p-tools',
  'p-others': 'p-internship',
  'p-fitness': 'p-perf',
};

function remapLegacyPillarBooleans(
  raw: Record<string, unknown> | undefined
): Record<string, boolean> {
  if (!raw) return {};
  const mapped: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(raw)) {
    const targetKey = LEGACY_PILLAR_ID_MAP[k] ?? k;
    mapped[targetKey] = Boolean(mapped[targetKey] || v);
  }
  return mapped;
}

function normalizeJournalStore(candidate: unknown): JournalStore | null {
  if (!isRecord(candidate)) return null;
  const config = normalizeConfig(candidate.config);
  if (!config || !isRecord(candidate.entries)) return null;

  const entries: Record<string, JournalEntry> = {};
  for (const [dateKey, rawEntry] of Object.entries(candidate.entries)) {
    if (!isRecord(rawEntry)) continue;
    entries[dateKey] = {
      date: typeof rawEntry.date === 'string' ? rawEntry.date : dateKey,
      answers: isRecord(rawEntry.answers)
        ? Object.fromEntries(
            Object.entries(rawEntry.answers).map(([k, v]) => [k, String(v ?? '')])
          )
        : {},
      habits: isRecord(rawEntry.habits)
        ? Object.fromEntries(
            Object.entries(rawEntry.habits).map(([k, v]) => [k, Boolean(v)])
          )
        : {},
      pillars: isRecord(rawEntry.pillars)
        ? remapLegacyPillarBooleans(rawEntry.pillars)
        : {},
      autoPillars: isRecord(rawEntry.autoPillars)
        ? remapLegacyPillarBooleans(rawEntry.autoPillars)
        : undefined,
      dismissedAutoPillars: isRecord(rawEntry.dismissedAutoPillars)
        ? remapLegacyPillarBooleans(rawEntry.dismissedAutoPillars)
        : undefined,
      locked: typeof rawEntry.locked === 'boolean' ? rawEntry.locked : undefined,
      updatedAt: typeof rawEntry.updatedAt === 'string' ? rawEntry.updatedAt : '',
    };
  }

  return { config, entries };
}

function readLocalStorageJournalStore(): {
  found: boolean;
  store?: JournalStore;
  corrupt?: boolean;
} {
  const raw = localStorage.getItem(STORAGE_KEY_JOURNAL);
  if (!raw) {
    return { found: false };
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    const normalized = normalizeJournalStore(parsed);
    if (!normalized) {
      return { found: true, corrupt: true };
    }
    return { found: true, store: normalized };
  } catch {
    return { found: true, corrupt: true };
  }
}

function writeLocalStorageJournalStore(store: JournalStore): boolean {
  try {
    localStorage.setItem(STORAGE_KEY_JOURNAL, JSON.stringify(store));
    return true;
  } catch (err) {
    console.warn('Failed to persist journal store to localStorage:', err);
    return false;
  }
}

export async function loadJournalStoreAsync(): Promise<LoadJournalResult> {
  const electron = getElectronBridge();

  if (electron?.journalLoad && electron?.journalSave) {
    const raw = await electron.journalLoad();

    if (raw && typeof raw === 'object' && 'error' in raw && raw.error === true) {
      hasLoadedSuccessfully = false;
      loadErrorState = true;
      cachedStore = null;
      return { error: true, filePath: raw.filePath };
    }

    if (raw === null) {
      const fromLocal = readLocalStorageJournalStore();
      if (fromLocal.corrupt) {
        hasLoadedSuccessfully = false;
        loadErrorState = true;
        cachedStore = null;
        return { error: true, filePath: 'localStorage:' + STORAGE_KEY_JOURNAL };
      }

      const initialStore = fromLocal.store ?? createDefaultJournalStore();
      hasLoadedSuccessfully = true;
      loadErrorState = false;
      cachedStore = initialStore;
      await electron.journalSave(initialStore);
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

    const normalized = normalizeJournalStore(raw);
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

  // Browser fallback using localStorage
  const fromLocal = readLocalStorageJournalStore();
  if (fromLocal.corrupt) {
    hasLoadedSuccessfully = false;
    loadErrorState = true;
    recoveryPending = false;
    cachedStore = null;
    return { error: true, filePath: 'localStorage:' + STORAGE_KEY_JOURNAL };
  }

  if (fromLocal.store) {
    hasLoadedSuccessfully = true;
    loadErrorState = false;
    recoveryPending = false;
    cachedStore = fromLocal.store;
    return { store: fromLocal.store };
  }

  const fresh = createDefaultJournalStore();
  hasLoadedSuccessfully = true;
  loadErrorState = false;
  recoveryPending = false;
  cachedStore = fresh;
  writeLocalStorageJournalStore(fresh);
  return { store: fresh };
}

export async function acceptJournalRecoveryAsync(store: JournalStore): Promise<boolean> {
  const electron = getElectronBridge();
  if (electron?.journalAcceptRecovery) {
    const accepted = await electron.journalAcceptRecovery();
    if (!accepted) return false;
  }
  recoveryPending = false;
  return saveJournalStoreAsync(store);
}

export async function saveJournalStoreDetailedAsync(
  store: JournalStore,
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
  if (electron?.journalSave) {
    isSaveInFlight = true;
    try {
      const res = await electron.journalSave(store, options);
      const normalized = normalizeIpcSaveResult(res);
      if (normalized.ok) emitSourceStoresUpdated();
      return normalized;
    } catch (err) {
      console.error('Failed to persist journal store via Electron IPC:', err);
      return { ok: false, reason: 'error' };
    } finally {
      isSaveInFlight = false;
    }
  }

  const ok = writeLocalStorageJournalStore(store);
  if (ok) emitSourceStoresUpdated();
  return { ok, reason: ok ? undefined : 'error' };
}

export async function saveJournalStoreAsync(
  store: JournalStore,
  options?: { force?: boolean }
): Promise<boolean> {
  const res = await saveJournalStoreDetailedAsync(store, options);
  return res.ok;
}

export function loadSavedJournalDrafts<T extends Record<string, unknown>>(): T {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_JOURNAL_DRAFTS);
    if (!raw) return {} as T;
    const parsed = JSON.parse(raw) as unknown;
    return isRecord(parsed) ? (parsed as T) : ({} as T);
  } catch {
    return {} as T;
  }
}

export function persistJournalDrafts(drafts: Record<string, unknown>): void {
  try {
    const keys = Object.keys(drafts);
    if (keys.length === 0) {
      localStorage.removeItem(STORAGE_KEY_JOURNAL_DRAFTS);
      return;
    }
    localStorage.setItem(STORAGE_KEY_JOURNAL_DRAFTS, JSON.stringify(drafts));
  } catch (err) {
    console.warn('Failed to persist unsaved journal draft backup:', err);
  }
}

export function scheduleJournalSave(
  store: JournalStore,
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

    void saveJournalStoreDetailedAsync(latest)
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
  }, JOURNAL_SAVE_DEBOUNCE_MS);
}

export function flushJournalSaveSync(): void {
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
  if (electron?.journalSaveSync) {
    electron.journalSaveSync(cachedStore);
    return;
  }
  writeLocalStorageJournalStore(cachedStore);
}

export function getCachedJournalStore(): JournalStore | null {
  return cachedStore;
}

export function getJournalSummaryCounts(): {
  entryCount: number;
  questionCount: number;
  habitCount: number;
  pillarCount: number;
} {
  if (!cachedStore) {
    return {
      entryCount: 0,
      questionCount: DEFAULT_JOURNAL_CONFIG.questions.length,
      habitCount: DEFAULT_JOURNAL_CONFIG.habits.length,
      pillarCount: DEFAULT_JOURNAL_CONFIG.pillars.length,
    };
  }

  return {
    entryCount: Object.keys(cachedStore.entries).length,
    questionCount: cachedStore.config.questions.length,
    habitCount: cachedStore.config.habits.length,
    pillarCount: cachedStore.config.pillars.length,
  };
}
