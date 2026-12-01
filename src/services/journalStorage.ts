import {
  createDefaultJournalStore,
  DEFAULT_JOURNAL_CONFIG,
  type JournalConfig,
  type JournalEntry,
  type JournalStore,
} from '../types/journal';
import { getElectronBridge } from './storage';

const STORAGE_KEY_JOURNAL = 'ur_space_journal_v1';
const JOURNAL_SAVE_DEBOUNCE_MS = 800;

export type LoadJournalResult =
  | { store: JournalStore; recoveredFrom?: string }
  | { error: true; filePath?: string };

let hasLoadedSuccessfully = false;
let loadErrorState = false;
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
    pillars: rawConfig.pillars.map((p) => ({
      id: String((p as { id?: unknown }).id ?? ''),
      name: String((p as { name?: unknown }).name ?? ''),
      keywords: Array.isArray((p as { keywords?: unknown }).keywords)
        ? ((p as { keywords: unknown[] }).keywords.map((k) => String(k)))
        : [],
    })),
  };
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
        ? Object.fromEntries(
            Object.entries(rawEntry.pillars).map(([k, v]) => [k, Boolean(v)])
          )
        : {},
      autoPillars: isRecord(rawEntry.autoPillars)
        ? Object.fromEntries(
            Object.entries(rawEntry.autoPillars).map(([k, v]) => [k, Boolean(v)])
          )
        : undefined,
      dismissedAutoPillars: isRecord(rawEntry.dismissedAutoPillars)
        ? Object.fromEntries(
            Object.entries(rawEntry.dismissedAutoPillars).map(([k, v]) => [k, Boolean(v)])
          )
        : undefined,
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

    const normalized = normalizeJournalStore(raw);
    if (!normalized) {
      hasLoadedSuccessfully = false;
      loadErrorState = true;
      cachedStore = null;
      return { error: true };
    }

    hasLoadedSuccessfully = true;
    loadErrorState = false;
    cachedStore = normalized;
    return { store: normalized, recoveredFrom };
  }

  // Browser fallback using localStorage
  const fromLocal = readLocalStorageJournalStore();
  if (fromLocal.corrupt) {
    hasLoadedSuccessfully = false;
    loadErrorState = true;
    cachedStore = null;
    return { error: true, filePath: 'localStorage:' + STORAGE_KEY_JOURNAL };
  }

  if (fromLocal.store) {
    hasLoadedSuccessfully = true;
    loadErrorState = false;
    cachedStore = fromLocal.store;
    return { store: fromLocal.store };
  }

  const fresh = createDefaultJournalStore();
  hasLoadedSuccessfully = true;
  loadErrorState = false;
  cachedStore = fresh;
  writeLocalStorageJournalStore(fresh);
  return { store: fresh };
}

export async function saveJournalStoreAsync(store: JournalStore): Promise<boolean> {
  if (!hasLoadedSuccessfully || loadErrorState) {
    return false;
  }

  cachedStore = store;
  const electron = getElectronBridge();
  if (electron?.journalSave) {
    isSaveInFlight = true;
    try {
      return await electron.journalSave(store);
    } finally {
      isSaveInFlight = false;
    }
  }

  return writeLocalStorageJournalStore(store);
}

export function scheduleJournalSave(
  store: JournalStore,
  onStatusChange?: (status: 'saving' | 'saved' | 'error') => void
): void {
  if (!hasLoadedSuccessfully || loadErrorState) {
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

    void saveJournalStoreAsync(latest)
      .then((ok) => {
        if (!hasPendingSave) {
          onStatusChange?.(ok ? 'saved' : 'error');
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
  if (!hasLoadedSuccessfully || loadErrorState || !cachedStore) {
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
