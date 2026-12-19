import type { IpcSaveResult } from '../types/canvas';
import {
  createDefaultDsaStore,
  DEFAULT_DSA_CONFIG,
  type DsaAttemptType,
  type DsaConfig,
  type DsaConfidence,
  type DsaDifficulty,
  type DsaProblemEntry,
  type DsaResult,
  type DsaAiTool,
  type DsaAppliedPrevious,
  type DsaImproveItem,
  type DsaStore,
} from '../types/dsa';
import { emitSourceStoresUpdated, getElectronBridge, normalizeIpcSaveResult } from './storage';

const STORAGE_KEY_DSA = 'ur_space_dsa_v1';
const DSA_SAVE_DEBOUNCE_MS = 800;

export type LoadDsaResult =
  | { store: DsaStore; recoveredFrom?: string; recoveredDate?: string }
  | { error: true; filePath?: string; message?: string };

let hasLoadedSuccessfully = false;
let loadErrorState = false;
let recoveryPending = false;
let cachedStore: DsaStore | null = null;
let pendingSaveTimer: number | null = null;
let hasPendingSave = false;
let isSaveInFlight = false;

export function getCachedDsaStore(): DsaStore | null {
  return cachedStore;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function normalizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        out.push(trimmed);
      }
    }
  }
  return out;
}

function normalizeImproveItems(raw: unknown): DsaImproveItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => isRecord(item) && typeof item.text === 'string')
    .map((item, idx) => ({
      id: typeof item.id === 'string' && item.id ? item.id : `imp-${idx}`,
      text: String(item.text),
      done: Boolean(item.done),
    }));
}

function normalizeEntry(raw: unknown, fallbackDateKey: string): DsaProblemEntry | null {
  if (!isRecord(raw)) return null;
  const date = typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date)
    ? raw.date
    : fallbackDateKey;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

  const difficulty: DsaDifficulty | undefined =
    raw.difficulty === 'Easy' || raw.difficulty === 'Medium' || raw.difficulty === 'Hard'
      ? raw.difficulty
      : undefined;
  const attemptType: DsaAttemptType = raw.attemptType === 'revision' ? 'revision' : 'first';
  const result: DsaResult | undefined =
    raw.result === 'alone' ||
    raw.result === 'hint' ||
    raw.result === 'solution' ||
    raw.result === 'failed'
      ? raw.result
      : undefined;
  const confidenceRaw = Number(raw.confidence);
  const confidence: DsaConfidence | undefined =
    Number.isInteger(confidenceRaw) && confidenceRaw >= 1 && confidenceRaw <= 5
      ? (confidenceRaw as DsaConfidence)
      : undefined;
  const aiTool: DsaAiTool | undefined =
    raw.aiTool === 'chatgpt' ||
    raw.aiTool === 'gemini' ||
    raw.aiTool === 'claude' ||
    raw.aiTool === 'other'
      ? raw.aiTool
      : undefined;
  const appliedPrevious: DsaAppliedPrevious | undefined =
    raw.appliedPrevious === 'yes' ||
    raw.appliedPrevious === 'partly' ||
    raw.appliedPrevious === 'no'
      ? raw.appliedPrevious
      : undefined;

  const lcNumRaw = raw.lcNumber !== undefined && raw.lcNumber !== null && raw.lcNumber !== ''
    ? Number(raw.lcNumber)
    : undefined;
  const lcNumber =
    lcNumRaw !== undefined && Number.isFinite(lcNumRaw) && lcNumRaw > 0
      ? Math.round(lcNumRaw)
      : undefined;

  const minutesRaw = raw.minutes !== undefined && raw.minutes !== null && raw.minutes !== ''
    ? Number(raw.minutes)
    : undefined;
  const minutes =
    minutesRaw !== undefined && Number.isFinite(minutesRaw) && minutesRaw >= 0
      ? Math.round(minutesRaw)
      : undefined;

  const aiScoreRaw = raw.aiScore !== undefined && raw.aiScore !== null && raw.aiScore !== ''
    ? Number(raw.aiScore)
    : undefined;
  const aiScore =
    aiScoreRaw !== undefined && Number.isFinite(aiScoreRaw) && aiScoreRaw >= 0 && aiScoreRaw <= 10
      ? Math.round(aiScoreRaw * 10) / 10
      : undefined;

  const now = new Date().toISOString();

  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `dsa-${date}-${Math.random().toString(36).slice(2, 8)}`,
    date,
    ...(lcNumber !== undefined ? { lcNumber } : {}),
    title: typeof raw.title === 'string' ? raw.title : '',
    ...(typeof raw.url === 'string' && raw.url ? { url: raw.url } : {}),
    ...(difficulty ? { difficulty } : {}),
    topics: normalizeStringArray(raw.topics),
    attemptType,
    ...(result ? { result } : {}),
    ...(minutes !== undefined ? { minutes } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
    ...(typeof raw.claimedTime === 'string' && raw.claimedTime ? { claimedTime: raw.claimedTime } : {}),
    ...(typeof raw.claimedSpace === 'string' && raw.claimedSpace ? { claimedSpace: raw.claimedSpace } : {}),
    mistakeTags: normalizeStringArray(raw.mistakeTags),
    ...(typeof raw.audioFilePath === 'string' && raw.audioFilePath ? { audioFilePath: raw.audioFilePath } : {}),
    ...(aiTool ? { aiTool } : {}),
    aiReport: typeof raw.aiReport === 'string' ? raw.aiReport : '',
    ...(aiScore !== undefined ? { aiScore } : {}),
    improveNext: typeof raw.improveNext === 'string' ? raw.improveNext : '',
    improveItems: normalizeImproveItems(raw.improveItems),
    ...(appliedPrevious ? { appliedPrevious } : {}),
    ...(typeof raw.notes === 'string' && raw.notes ? { notes: raw.notes } : {}),
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : now,
  };
}

function normalizeConfig(rawConfig: unknown): DsaConfig {
  if (!isRecord(rawConfig)) {
    return {
      weeklyGoal: DEFAULT_DSA_CONFIG.weeklyGoal,
      customTopics: [],
      reviewIntervals: [...DEFAULT_DSA_CONFIG.reviewIntervals],
    };
  }
  const weeklyGoalRaw = Number(rawConfig.weeklyGoal);
  const weeklyGoal =
    Number.isFinite(weeklyGoalRaw) && weeklyGoalRaw >= 1
      ? Math.min(100, Math.round(weeklyGoalRaw))
      : DEFAULT_DSA_CONFIG.weeklyGoal;
  const customTopics = normalizeStringArray(rawConfig.customTopics);
  const reviewIntervals = Array.isArray(rawConfig.reviewIntervals)
    ? rawConfig.reviewIntervals
        .map((n) => Number(n))
        .filter((n) => Number.isFinite(n) && n > 0)
        .map((n) => Math.round(n))
    : [...DEFAULT_DSA_CONFIG.reviewIntervals];

  return {
    weeklyGoal,
    customTopics,
    reviewIntervals: reviewIntervals.length > 0 ? reviewIntervals : [...DEFAULT_DSA_CONFIG.reviewIntervals],
  };
}

export function normalizeDsaStore(raw: unknown): DsaStore | null {
  if (!isRecord(raw) || !isRecord(raw.entries) || Array.isArray(raw.entries)) {
    return null;
  }
  if (!isRecord(raw.config)) return null;

  const entries: Record<string, DsaProblemEntry[]> = {};
  for (const [dateKey, list] of Object.entries(raw.entries)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !Array.isArray(list)) continue;
    const cleaned = list
      .map((item) => normalizeEntry(item, dateKey))
      .filter((item): item is DsaProblemEntry => item !== null);
    if (cleaned.length > 0) {
      entries[dateKey] = cleaned;
    }
  }

  return {
    config: normalizeConfig(raw.config),
    entries,
  };
}

function readLocalStorageDsaStore(): {
  found: boolean;
  store?: DsaStore;
  corrupt?: boolean;
} {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DSA);
    if (!raw) return { found: false };
    const parsed = JSON.parse(raw) as unknown;
    const normalized = normalizeDsaStore(parsed);
    if (!normalized) return { found: true, corrupt: true };
    return { found: true, store: normalized };
  } catch {
    return { found: true, corrupt: true };
  }
}

function writeLocalStorageDsaStore(store: DsaStore): boolean {
  try {
    localStorage.setItem(STORAGE_KEY_DSA, JSON.stringify(store));
    return true;
  } catch (err) {
    console.warn('Failed to persist DSA store to localStorage:', err);
    return false;
  }
}

export async function loadDsaStoreAsync(): Promise<LoadDsaResult> {
  const electron = getElectronBridge();

  if (electron?.dsaLoad && electron?.dsaSave) {
    let raw: unknown;
    try {
      raw = await electron.dsaLoad();
    } catch (err) {
      hasLoadedSuccessfully = false;
      loadErrorState = true;
      cachedStore = null;
      const errText = err instanceof Error ? err.message : String(err);
      const needsRestart = errText.includes('No handler registered');
      return {
        error: true,
        message: needsRestart
          ? 'The desktop app backend is still running an older session without DSA storage support. Fully close and reopen UR_SPACE to activate dsa.json persistence.'
          : `Failed to communicate with desktop DSA storage: ${errText}`,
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
      const fromLocal = readLocalStorageDsaStore();
      if (fromLocal.corrupt) {
        hasLoadedSuccessfully = false;
        loadErrorState = true;
        cachedStore = null;
        return { error: true, filePath: 'localStorage:' + STORAGE_KEY_DSA };
      }

      const initialStore = fromLocal.store ?? createDefaultDsaStore();
      hasLoadedSuccessfully = true;
      loadErrorState = false;
      recoveryPending = false;
      cachedStore = initialStore;
      await electron.dsaSave(initialStore);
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

    const normalized = normalizeDsaStore(raw);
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

  const fromLocal = readLocalStorageDsaStore();
  if (fromLocal.corrupt) {
    hasLoadedSuccessfully = false;
    loadErrorState = true;
    recoveryPending = false;
    cachedStore = null;
    return { error: true, filePath: 'localStorage:' + STORAGE_KEY_DSA };
  }

  if (fromLocal.store) {
    hasLoadedSuccessfully = true;
    loadErrorState = false;
    recoveryPending = false;
    cachedStore = fromLocal.store;
    return { store: fromLocal.store };
  }

  const fresh = createDefaultDsaStore();
  hasLoadedSuccessfully = true;
  loadErrorState = false;
  recoveryPending = false;
  cachedStore = fresh;
  writeLocalStorageDsaStore(fresh);
  return { store: fresh };
}

export async function acceptDsaRecoveryAsync(store: DsaStore): Promise<boolean> {
  const electron = getElectronBridge();
  if (electron?.dsaAcceptRecovery) {
    const accepted = await electron.dsaAcceptRecovery();
    if (!accepted) return false;
  }
  recoveryPending = false;
  return saveDsaStoreAsync(store);
}

export async function saveDsaStoreDetailedAsync(
  store: DsaStore,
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
  if (electron?.dsaSave) {
    isSaveInFlight = true;
    try {
      const res = await electron.dsaSave(store, options);
      const normalized = normalizeIpcSaveResult(res);
      if (normalized.ok) emitSourceStoresUpdated();
      return normalized;
    } catch (err) {
      console.error('Failed to persist DSA store via Electron IPC:', err);
      return { ok: false, reason: 'error' };
    } finally {
      isSaveInFlight = false;
    }
  }

  const ok = writeLocalStorageDsaStore(store);
  if (ok) emitSourceStoresUpdated();
  return { ok, reason: ok ? undefined : 'error' };
}

export async function saveDsaStoreAsync(
  store: DsaStore,
  options?: { force?: boolean }
): Promise<boolean> {
  const res = await saveDsaStoreDetailedAsync(store, options);
  return res.ok;
}

export function scheduleDsaSave(
  store: DsaStore,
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

    void saveDsaStoreDetailedAsync(latest)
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
  }, DSA_SAVE_DEBOUNCE_MS);
}

export function flushDsaSaveSync(): void {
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
  if (electron?.dsaSaveSync) {
    electron.dsaSaveSync(cachedStore);
    return;
  }
  writeLocalStorageDsaStore(cachedStore);
}

export function getDsaSummaryCounts(): {
  entryCount: number;
  dayCount: number;
  weeklyGoal: number;
} {
  if (!cachedStore) {
    return {
      entryCount: 0,
      dayCount: 0,
      weeklyGoal: DEFAULT_DSA_CONFIG.weeklyGoal,
    };
  }
  const dayKeys = Object.keys(cachedStore.entries);
  const entryCount = dayKeys.reduce((sum, k) => sum + (cachedStore!.entries[k]?.length ?? 0), 0);
  return {
    entryCount,
    dayCount: dayKeys.length,
    weeklyGoal: cachedStore.config.weeklyGoal,
  };
}
