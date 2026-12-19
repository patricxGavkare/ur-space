import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Calendar,
  Check,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  History,
  Lock,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  buildStatement,
  enumerateDateKeys,
  formatStatementDateRangeLabel,
  isDsaProblemEntryNonBlank,
  type Statement,
  type StatementInclude,
} from '../export/statementData';
import { runStatementExports } from '../export/exportFiles';
import {
  loadStatementExportHistory,
  type StatementExportHistoryItem,
} from '../export/statementHistory';
import {
  extractHabitDataFromWorkspaces,
  type ExportedHabitTrackerEntry,
} from '../services/fullBackup';
import { loadDsaStoreAsync } from '../services/dsaStorage';
import { loadDailyChecklistStoreAsync } from '../services/dailyChecklistStorage';
import { loadJournalStoreAsync } from '../services/journalStorage';
import { loadSleepStoreAsync } from '../services/sleepStorage';
import { getElectronBridge, loadWorkspaceStoreAsync } from '../services/storage';
import type { DailyChecklistStore } from '../types/dailyChecklist';
import type { DsaStore } from '../types/dsa';
import type { JournalStore } from '../types/journal';
import type { SleepStore } from '../types/sleep';
import { isEntryLogged, getTodayDateKey, parseDateKey, shiftDateKey } from '../utils/journalAnalytics';
import { isSleepEntryLogged } from '../utils/sleepAnalytics';

export type StatementOrigin = 'sleep' | 'journal' | 'habit' | 'dsa' | 'dailyChecklist';

export type StatementDatePreset =
  | 'this_month'
  | 'last_month'
  | 'last_7'
  | 'last_30'
  | 'last_90'
  | 'this_year'
  | 'all_time'
  | 'custom';

export interface StatementFormatSelection {
  pdf: boolean;
  excel: boolean;
  csv: boolean;
  markdown: boolean;
}

export interface ExportStatementDialogProps {
  origin: StatementOrigin;
  initialPreset?: StatementDatePreset;
  initialInclude?: Partial<StatementInclude>;
  initialSleepStore?: SleepStore | null;
  initialJournalStore?: JournalStore | null;
  initialHabitData?: ExportedHabitTrackerEntry[] | null;
  initialDsaStore?: DsaStore | null;
  initialDailyChecklistStore?: DailyChecklistStore | null;
  onClose: () => void;
  onExportComplete?: (statement: Statement, formats: StatementFormatSelection) => Promise<void> | void;
}

interface StoredStatementPrefs {
  include?: Partial<StatementInclude>;
  preset?: StatementDatePreset;
  customFrom?: string;
  customTo?: string;
  includeEmptyDays?: boolean;
  shareSafe?: boolean;
  formats?: Partial<StatementFormatSelection>;
}

const PREFS_STORAGE_KEY = 'ur_space_statement_prefs_v1';

const PRESET_OPTIONS: Array<{ value: StatementDatePreset; label: string }> = [
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'last_7', label: 'Last 7 days' },
  { value: 'last_30', label: 'Last 30 days' },
  { value: 'last_90', label: 'Last 90 days' },
  { value: 'this_year', label: 'This year' },
  { value: 'all_time', label: 'All time' },
  { value: 'custom', label: 'Custom' },
];

function loadSavedPrefs(): StoredStatementPrefs {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as StoredStatementPrefs) : {};
  } catch {
    return {};
  }
}

function savePrefs(prefs: StoredStatementPrefs): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore localStorage quota / private browsing errors
  }
}

function formatMonthKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function resolvePresetRange(
  preset: StatementDatePreset,
  todayKey: string,
  earliestLogged: string | null,
  customFrom: string,
  customTo: string
): { from: string; to: string } {
  const today = parseDateKey(todayKey) ?? new Date();
  switch (preset) {
    case 'this_month': {
      const start = new Date(today.getFullYear(), today.getMonth(), 1);
      return { from: formatMonthKey(start), to: todayKey };
    }
    case 'last_month': {
      const start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      const end = new Date(today.getFullYear(), today.getMonth(), 0);
      return { from: formatMonthKey(start), to: formatMonthKey(end) };
    }
    case 'last_7':
      return { from: shiftDateKey(todayKey, -6), to: todayKey };
    case 'last_30':
      return { from: shiftDateKey(todayKey, -29), to: todayKey };
    case 'last_90':
      return { from: shiftDateKey(todayKey, -89), to: todayKey };
    case 'this_year':
      return { from: `${today.getFullYear()}-01-01`, to: todayKey };
    case 'all_time':
      return { from: earliestLogged ?? todayKey, to: todayKey };
    case 'custom':
    default:
      return { from: customFrom, to: customTo };
  }
}

function findEarliestLoggedDate(args: {
  sleepStore: SleepStore | null;
  journalStore: JournalStore | null;
  habitData: ExportedHabitTrackerEntry[] | null;
  dsaStore: DsaStore | null;
  dailyChecklistStore: DailyChecklistStore | null;
  include: StatementInclude;
}): string | null {
  const dates: string[] = [];

  if (args.include.sleep && args.sleepStore) {
    for (const [key, entry] of Object.entries(args.sleepStore.entries)) {
      if (parseDateKey(key) && isSleepEntryLogged(entry)) {
        dates.push(key);
      }
    }
  }

  if (args.include.journal && args.journalStore) {
    for (const [key, entry] of Object.entries(args.journalStore.entries)) {
      if (parseDateKey(key) && isEntryLogged(entry)) {
        dates.push(key);
      }
    }
  }

  if (args.include.habits && args.habitData) {
    for (const tracker of args.habitData) {
      for (const habit of tracker.habits) {
        for (const [k, v] of Object.entries(habit.days ?? {})) {
          if (v && parseDateKey(k)) dates.push(k);
        }
        for (const [k, v] of Object.entries(habit.counts ?? {})) {
          if ((v ?? 0) > 0 && parseDateKey(k)) dates.push(k);
        }
        for (const [k, v] of Object.entries(habit.frozenDays ?? {})) {
          if (v && parseDateKey(k)) dates.push(k);
        }
      }
    }
  }

  if (args.include.dsa && args.dsaStore) {
    for (const [key, list] of Object.entries(args.dsaStore.entries)) {
      if (parseDateKey(key) && (list ?? []).some((e) => isDsaProblemEntryNonBlank(e))) {
        dates.push(key);
      }
    }
  }

  if (args.include.dailyChecklist && args.dailyChecklistStore) {
    for (const key of Object.keys(args.dailyChecklistStore.days)) {
      if (parseDateKey(key)) {
        dates.push(key);
      }
    }
  }

  if (dates.length === 0) return null;
  dates.sort((a, b) => a.localeCompare(b));
  return dates[0];
}

export const ExportStatementDialog: React.FC<ExportStatementDialogProps> = ({
  origin,
  initialPreset,
  initialInclude,
  initialSleepStore = null,
  initialJournalStore = null,
  initialHabitData = null,
  initialDsaStore = null,
  initialDailyChecklistStore = null,
  onClose,
  onExportComplete,
}) => {
  const todayKey = getTodayDateKey();
  const initialPrefs = useMemo(() => loadSavedPrefs(), []);

  const [sleepStore, setSleepStore] = useState<SleepStore | null>(initialSleepStore);
  const [journalStore, setJournalStore] = useState<JournalStore | null>(initialJournalStore);
  const [habitData, setHabitData] = useState<ExportedHabitTrackerEntry[] | null>(initialHabitData);
  const [dsaStore, setDsaStore] = useState<DsaStore | null>(initialDsaStore);
  const [dailyChecklistStore, setDailyChecklistStore] = useState<DailyChecklistStore | null>(
    initialDailyChecklistStore
  );
  const [isLoadingStores, setIsLoadingStores] = useState(true);

  const [include, setInclude] = useState<StatementInclude>(() => ({
    sleep: initialInclude?.sleep ?? (origin === 'sleep' ? true : Boolean(initialPrefs.include?.sleep)),
    journal: initialInclude?.journal ?? (origin === 'journal' ? true : Boolean(initialPrefs.include?.journal)),
    habits: initialInclude?.habits ?? (origin === 'habit' ? true : Boolean(initialPrefs.include?.habits)),
    dsa: initialInclude?.dsa ?? (origin === 'dsa' ? true : Boolean(initialPrefs.include?.dsa)),
    dailyChecklist:
      initialInclude?.dailyChecklist ??
      (origin === 'dailyChecklist' ? true : Boolean(initialPrefs.include?.dailyChecklist)),
  }));

  const [preset, setPreset] = useState<StatementDatePreset>(() =>
    initialPreset
      ? initialPreset
      : initialPrefs.preset && PRESET_OPTIONS.some((p) => p.value === initialPrefs.preset)
        ? initialPrefs.preset
        : 'last_30'
  );

  const [customFrom, setCustomFrom] = useState<string>(
    () => initialPrefs.customFrom || shiftDateKey(todayKey, -29)
  );
  const [customTo, setCustomTo] = useState<string>(() => initialPrefs.customTo || todayKey);
  const [includeEmptyDays, setIncludeEmptyDays] = useState<boolean>(
    () => initialPrefs.includeEmptyDays ?? true
  );
  const [shareSafe, setShareSafe] = useState<boolean>(() => initialPrefs.shareSafe ?? false);
  const [formats, setFormats] = useState<StatementFormatSelection>(() => ({
    pdf: initialPrefs.formats?.pdf ?? false,
    excel: initialPrefs.formats?.excel ?? true,
    csv: initialPrefs.formats?.csv ?? false,
    markdown: initialPrefs.formats?.markdown ?? false,
  }));

  const [dateError, setDateError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportHistory, setExportHistory] = useState<StatementExportHistoryItem[]>(() =>
    loadStatementExportHistory()
  );

  useEffect(() => {
    const refresh = () => setExportHistory(loadStatementExportHistory());
    window.addEventListener('ur-space:export-history-updated', refresh);
    return () => window.removeEventListener('ur-space:export-history-updated', refresh);
  }, []);

  // Load any stores not supplied by the opener modal
  useEffect(() => {
    let active = true;
    async function loadMissingStores() {
      try {
        const [sleepRes, journalRes, dsaRes, dcRes, wsRes] = await Promise.all([
          initialSleepStore ? Promise.resolve(null) : loadSleepStoreAsync(),
          initialJournalStore ? Promise.resolve(null) : loadJournalStoreAsync(),
          initialDsaStore ? Promise.resolve(null) : loadDsaStoreAsync(),
          initialDailyChecklistStore ? Promise.resolve(null) : loadDailyChecklistStoreAsync(),
          loadWorkspaceStoreAsync(),
        ]);
        if (!active) return;

        if (!initialSleepStore && sleepRes && 'store' in sleepRes) {
          setSleepStore(sleepRes.store);
        }
        if (!initialJournalStore && journalRes && 'store' in journalRes) {
          setJournalStore(journalRes.store);
        }
        if (!initialDsaStore && dsaRes && 'store' in dsaRes) {
          setDsaStore(dsaRes.store);
        }
        if (!initialDailyChecklistStore && dcRes && 'store' in dcRes) {
          setDailyChecklistStore(dcRes.store);
        }
        if ('store' in wsRes) {
          const extracted = extractHabitDataFromWorkspaces(wsRes.store);
          if (extracted.length > 0) {
            setHabitData(extracted);
          } else if (initialHabitData) {
            setHabitData(initialHabitData);
          }
        }
      } finally {
        if (active) setIsLoadingStores(false);
      }
    }
    void loadMissingStores();
    return () => {
      active = false;
    };
  }, [
    initialSleepStore,
    initialJournalStore,
    initialDsaStore,
    initialDailyChecklistStore,
    initialHabitData,
  ]);

  // Persist user choices in localStorage
  useEffect(() => {
    savePrefs({
      include,
      preset,
      customFrom,
      customTo,
      includeEmptyDays,
      shareSafe,
      formats,
    });
  }, [include, preset, customFrom, customTo, includeEmptyDays, shareSafe, formats]);

  // Esc closes this dialog without closing parent history modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose]);

  const earliestLogged = useMemo(
    () =>
      findEarliestLoggedDate({
        sleepStore,
        journalStore,
        habitData,
        dsaStore,
        dailyChecklistStore,
        include,
      }),
    [sleepStore, journalStore, habitData, dsaStore, dailyChecklistStore, include]
  );

  // Clamp custom inputs into [earliestLogged .. todayKey]
  const clampDate = (val: string): string => {
    if (!parseDateKey(val)) return todayKey;
    let next = val > todayKey ? todayKey : val;
    if (earliestLogged && next < earliestLogged) {
      next = earliestLogged;
    }
    return next;
  };

  const resolvedRange = useMemo(() => {
    const raw = resolvePresetRange(preset, todayKey, earliestLogged, customFrom, customTo);
    const clampedTo = raw.to > todayKey ? todayKey : raw.to;
    let clampedFrom = raw.from > todayKey ? todayKey : raw.from;
    if (preset === 'custom' && earliestLogged && clampedFrom < earliestLogged) {
      clampedFrom = earliestLogged;
    }
    return { from: clampedFrom, to: clampedTo };
  }, [preset, todayKey, earliestLogged, customFrom, customTo]);

  const isRangeOrderValid =
    Boolean(parseDateKey(resolvedRange.from)) &&
    Boolean(parseDateKey(resolvedRange.to)) &&
    resolvedRange.from <= resolvedRange.to;

  const summaryStats = useMemo(() => {
    if (!isRangeOrderValid) {
      return { totalDays: 0, loggedDays: 0, emptyDays: 0, label: 'Invalid date range' };
    }
    const keys = enumerateDateKeys(resolvedRange.from, resolvedRange.to);
    const allHabits = (habitData ?? []).flatMap((t) => t.habits);
    let loggedDays = 0;

    for (const dateKey of keys) {
      const sleepOk = include.sleep && isSleepEntryLogged(sleepStore?.entries[dateKey]);
      const journalOk = include.journal && isEntryLogged(journalStore?.entries[dateKey]);
      const habitsOk =
        include.habits &&
        allHabits.some(
          (h) =>
            Boolean(h.days?.[dateKey]) ||
            (h.counts?.[dateKey] ?? 0) > 0 ||
            Boolean(h.frozenDays?.[dateKey])
        );
      const dsaOk =
        Boolean(include.dsa) &&
        Boolean(dsaStore?.entries[dateKey]?.some((e) => isDsaProblemEntryNonBlank(e)));
      const dcOk =
        Boolean(include.dailyChecklist) && Boolean(dailyChecklistStore?.days[dateKey]);
      if (sleepOk || journalOk || habitsOk || dsaOk || dcOk) {
        loggedDays += 1;
      }
    }

    const totalDays = keys.length;
    const emptyDays = Math.max(0, totalDays - loggedDays);
    const label = formatStatementDateRangeLabel(resolvedRange.from, resolvedRange.to);
    return { totalDays, loggedDays, emptyDays, label };
  }, [
    isRangeOrderValid,
    resolvedRange,
    include,
    sleepStore,
    journalStore,
    habitData,
    dsaStore,
    dailyChecklistStore,
  ]);

  const anySectionSelected =
    include.sleep ||
    include.journal ||
    include.habits ||
    Boolean(include.dsa) ||
    Boolean(include.dailyChecklist);
  const anyFormatSelected = formats.pdf || formats.excel || formats.csv || formats.markdown;
  const hasLoggedDataInRange = summaryStats.loggedDays > 0;

  const canExport =
    !isLoadingStores &&
    !isExporting &&
    isRangeOrderValid &&
    !dateError &&
    anySectionSelected &&
    anyFormatSelected &&
    hasLoggedDataInRange;

  const handleCustomFromChange = (nextVal: string) => {
    setPreset('custom');
    const clamped = clampDate(nextVal);
    if (clamped > customTo) {
      setDateError('Start date cannot be later than end date.');
      setCustomFrom(nextVal);
      return;
    }
    setDateError(null);
    setCustomFrom(clamped);
  };

  const handleCustomToChange = (nextVal: string) => {
    setPreset('custom');
    const clamped = clampDate(nextVal);
    if (clamped < customFrom) {
      setDateError('End date cannot be earlier than start date.');
      setCustomTo(nextVal);
      return;
    }
    setDateError(null);
    setCustomTo(clamped);
  };

  const handlePresetSelect = (nextPreset: StatementDatePreset) => {
    setDateError(null);
    setPreset(nextPreset);
    if (nextPreset === 'custom') {
      const resolved = resolvePresetRange(preset, todayKey, earliestLogged, customFrom, customTo);
      const safeFrom = clampDate(resolved.from);
      const safeTo = clampDate(resolved.to);
      setCustomFrom(safeFrom <= safeTo ? safeFrom : safeTo);
      setCustomTo(safeTo);
    }
  };

  const handleExport = async () => {
    if (!canExport) return;
    setIsExporting(true);
    setExportError(null);
    setExportNotice(null);
    try {
      const statement = await buildStatement({
        sleepStore,
        journalStore,
        habitData,
        dsaStore,
        dailyChecklistStore,
        from: resolvedRange.from,
        to: resolvedRange.to,
        include,
        includeEmptyDays,
        shareSafe,
      });

      if (onExportComplete) {
        await onExportComplete(statement, formats);
        onClose();
      } else {
        const outcome = await runStatementExports(statement, formats);
        if (outcome.savedPaths.length > 0 || outcome.browserDownloadedCount > 0) {
          onClose();
        } else {
          setExportNotice('Export cancelled.');
        }
      }
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Failed to build report.');
    } finally {
      setIsExporting(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Download Report"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[120] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-slate-800 dark:text-slate-100"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/95">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-semibold tracking-[-0.02em] text-base leading-tight">
                Download Report
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-300">
                Personal summary, daily log, rollups &amp; period comparison
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300 transition"
            title="Close (Esc)"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Sections */}
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
              Include Sections
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {[
                { key: 'sleep' as const, label: 'Sleep' },
                { key: 'journal' as const, label: 'Journal' },
                { key: 'habits' as const, label: 'Habits' },
                { key: 'dsa' as const, label: 'DSA' },
                { key: 'dailyChecklist' as const, label: 'Daily Checklist' },
              ].map((sec) => {
                const checked = Boolean(include[sec.key]);
                return (
                  <button
                    key={sec.key}
                    type="button"
                    onClick={() =>
                      setInclude((prev) => ({ ...prev, [sec.key]: !prev[sec.key] }))
                    }
                    className={`flex items-center justify-between px-3 py-2 rounded-xl border text-xs font-semibold transition ${
                      checked
                        ? 'border-indigo-500 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <span>{sec.label}</span>
                    <span
                      className={`w-4 h-4 rounded flex items-center justify-center border ${
                        checked
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" />}
                    </span>
                  </button>
                );
              })}
            </div>
            {!anySectionSelected && (
              <p className="text-[11px] text-rose-500 mt-1.5">
                Select at least one section to generate a report.
              </p>
            )}
          </div>

          {/* Date Presets */}
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
              Report Period
            </p>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handlePresetSelect(opt.value)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition ${
                    preset === opt.value
                      ? 'border-indigo-500 bg-indigo-600 text-white shadow-xs'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {preset === 'custom' && (
              <div className="mt-3 grid grid-cols-2 gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
                <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  From
                  <input
                    type="date"
                    value={customFrom}
                    min={earliestLogged ?? undefined}
                    max={todayKey}
                    onChange={(e) => handleCustomFromChange(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  To
                  <input
                    type="date"
                    value={customTo}
                    min={earliestLogged ?? undefined}
                    max={todayKey}
                    onChange={(e) => handleCustomToChange(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </label>
              </div>
            )}

            {(dateError || !isRangeOrderValid) && (
              <p className="text-[11px] text-rose-500 mt-1.5">
                {dateError || 'Invalid date range: start date must not be after end date.'}
              </p>
            )}
          </div>

          {/* Toggles */}
          <div className="space-y-2">
            <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 cursor-pointer">
              <div className="flex items-center gap-2.5">
                <Calendar className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                <div>
                  <p className="text-xs font-semibold">Include days with no log</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Show gap dates as &ldquo;No log&rdquo; rows in the daily log
                  </p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={includeEmptyDays}
                onChange={(e) => setIncludeEmptyDays(e.target.checked)}
                className="w-4 h-4 accent-indigo-600 rounded"
              />
            </label>

            <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 cursor-pointer">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                <div>
                  <p className="text-xs font-semibold">Share-safe mode (numbers only, no text)</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Strips all journal answers, sleep custom triggers, habit notes, and DSA free text
                  </p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={shareSafe}
                onChange={(e) => setShareSafe(e.target.checked)}
                className="w-4 h-4 accent-emerald-600 rounded"
              />
            </label>
          </div>

          {/* Formats */}
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
              Export Formats
            </p>
            <div className="grid grid-cols-4 gap-2">
              {[
                { key: 'pdf' as const, label: 'PDF' },
                { key: 'excel' as const, label: 'Excel' },
                { key: 'csv' as const, label: 'CSV' },
                { key: 'markdown' as const, label: 'Markdown' },
              ].map((fmt) => {
                const checked = formats[fmt.key];
                return (
                  <button
                    key={fmt.key}
                    type="button"
                    onClick={() =>
                      setFormats((prev) => ({ ...prev, [fmt.key]: !prev[fmt.key] }))
                    }
                    className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-semibold transition ${
                      checked
                        ? 'border-indigo-500 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    {fmt.label}
                  </button>
                );
              })}
            </div>
            {!anyFormatSelected && (
              <p className="text-[11px] text-rose-500 mt-1.5">
                Choose at least one export format.
              </p>
            )}
          </div>

          {/* Live Summary Line + Empty Warning */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3.5 py-2.5 space-y-1.5">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              {isLoadingStores
                ? 'Loading report data...'
                : `${summaryStats.label} · ${summaryStats.totalDays} ${
                    summaryStats.totalDays === 1 ? 'day' : 'days'
                  } · ${summaryStats.loggedDays} logged · ${summaryStats.emptyDays} empty`}
            </p>
            {!isLoadingStores && !hasLoggedDataInRange && isRangeOrderValid && (
              <div className="flex items-center gap-2 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Nothing is logged in this range. Export is disabled.</span>
              </div>
            )}
            {shareSafe && (
              <div className="flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
                <Lock className="w-3 h-3 shrink-0" />
                <span>Share-safe active: private text will be omitted.</span>
              </div>
            )}
          </div>

          {exportError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
              {exportError}
            </div>
          )}
          {exportNotice && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
              {exportNotice}
            </div>
          )}

          {/* Last 10 Exports */}
          <div>
            <div className="flex items-center gap-1.5 mb-2">
              <History className="w-3.5 h-3.5 text-slate-400" />
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Recent Exports (Last 10)
              </p>
            </div>
            {exportHistory.length === 0 ? (
              <p className="text-[11px] text-slate-400 dark:text-slate-500 italic">
                No reports exported yet.
              </p>
            ) : (
              <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30">
                {exportHistory.map((item) => {
                  const dateLabel = new Date(item.exportedAt).toLocaleString('en-US', {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  const canReveal = Boolean(item.path && getElectronBridge()?.showItemInFolder);
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-[11px]"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-semibold shrink-0">
                          {item.format}
                        </span>
                        <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                          {item.rangeLabel}
                        </span>
                        <span className="text-slate-400 shrink-0">{dateLabel}</span>
                      </div>
                      {canReveal && (
                        <button
                          type="button"
                          onClick={() => void getElectronBridge()?.showItemInFolder?.(item.path!)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-[10px] font-semibold text-slate-700 dark:text-slate-200 shrink-0 transition"
                        >
                          <FolderOpen className="w-3 h-3" />
                          Show in folder
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/95">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canExport}
            onClick={() => void handleExport()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 disabled:pointer-events-none text-white text-xs font-semibold shadow-sm transition"
          >
            <Download className="w-3.5 h-3.5" />
            {isExporting ? 'Exporting...' : 'Download report'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
