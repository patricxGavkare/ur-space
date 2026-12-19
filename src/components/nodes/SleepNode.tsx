import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { useNodeCtrlWheelZoom, useZoomToCard } from '../../utils/canvasWheelZoom';
import {
  AlertTriangle,
  BedDouble,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  HelpCircle,
  History,
  Lock,
  Maximize2,
  Minus,
  Moon,
  Plus,
  RefreshCw,
  Sparkles,
  Sun,
  Sunrise,
  Sunset,
  Trash2,
  Unlock,
  X,
  Zap,
} from 'lucide-react';
import type { NodeCallbacks, SleepNodeData } from '../../types/canvas';
import { CardPositionLockButton, LOCKED_CARD_RING_CLASS } from './CardPositionLockButton';
import type { JournalStore } from '../../types/journal';
import {
  DEFAULT_SLEEP_TRIGGERS,
  type SleepConfig,
  type SleepEnergyRatings,
  type SleepEntry,
  type SleepStore,
  type SleepTriggers,
} from '../../types/sleep';
import { getCachedJournalStore, loadJournalStoreAsync } from '../../services/journalStorage';
import {
  acceptSleepRecoveryAsync,
  loadSavedSleepDrafts,
  loadSleepStoreAsync,
  persistSleepDrafts,
  saveSleepStoreDetailedAsync,
  scheduleSleepSave,
} from '../../services/sleepStorage';
import {
  formatReadableDate,
  getTodayDateKey,
  shiftDateKey,
} from '../../utils/journalAnalytics';
import {
  applyGoalMinutesForward,
  compute7DaySleepDebt,
  computeSleepCurrentStreak,
  computeSleepEntryMetrics,
  formatDurationMinutes,
  formatSignedDurationMinutes,
  formatSleepNightSpan,
  formatTime12Hour,
  getGoalMinutesForDate,
  isSleepEntryLogged,
  isValidSleepTimeString,
  type SleepSuggestionSeverity,
} from '../../utils/sleepAnalytics';
import { SleepHistoryModal } from '../SleepHistoryModal';
import { ExportStatementDialog } from '../ExportStatementDialog';

type SleepPropsData = SleepNodeData & NodeCallbacks;

interface SleepDraft {
  sleepAt: string;
  wakeAt: string;
  napEnabled: boolean;
  napStart: string;
  napEnd: string;
  energy: SleepEnergyRatings;
  sleepLatencyMinutes?: number;
  nightWakeCount?: number;
  nightAwakeMinutes?: number;
  restedRating?: number;
  triggers: SleepTriggers;
  customTrigger: string;
}

const TRIGGER_OPTIONS: Array<{
  key: keyof SleepTriggers;
  label: string;
  hint: string;
}> = [
  { key: 'lateCaffeine', label: 'Caffeine >2 PM', hint: 'Tea / coffee / cola after 2:00 PM' },
  { key: 'screensBeforeBed', label: 'Screens <1h', hint: 'Phone / laptop within 1h of bed' },
  { key: 'lateWorkout', label: 'Late workout', hint: 'Heavy exercise within 2h of bed' },
  { key: 'heavyLateMeal', label: 'Heavy meal', hint: 'Large or spicy late dinner' },
];

const SUGGESTION_STYLES: Record<
  SleepSuggestionSeverity,
  { card: string; badge: string; action: string }
> = {
  critical: {
    card: 'border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30',
    badge: 'bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-200',
    action: 'text-rose-700 dark:text-rose-300',
  },
  warn: {
    card: 'border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/25',
    badge: 'bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200',
    action: 'text-amber-800 dark:text-amber-300',
  },
  tip: {
    card: 'border-indigo-200 dark:border-indigo-900/70 bg-indigo-50/60 dark:bg-indigo-950/25',
    badge: 'bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-200',
    action: 'text-indigo-700 dark:text-indigo-300',
  },
  good: {
    card: 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/25',
    badge: 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-200',
    action: 'text-emerald-700 dark:text-emerald-300',
  },
};

const ENERGY_SLOTS: Array<{
  key: keyof SleepEnergyRatings;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  iconColor: string;
}> = [
  { key: 'morning', label: 'Morning', icon: Sunrise, iconColor: 'text-amber-400' },
  { key: 'afternoon', label: 'Afternoon', icon: Sun, iconColor: 'text-yellow-400' },
  { key: 'evening', label: 'Evening', icon: Sunset, iconColor: 'text-orange-400' },
  { key: 'night', label: 'Night', icon: Moon, iconColor: 'text-violet-400' },
];

function getBarColorClass(score0to10: number, key: keyof SleepEnergyRatings): string {
  if (key === 'night' && score0to10 >= 4 && score0to10 <= 6) return 'bg-violet-500';
  if (score0to10 >= 6) return 'bg-emerald-500';
  if (score0to10 >= 4) return 'bg-amber-400';
  return 'bg-rose-500';
}

function entryToDraft(entry?: SleepEntry): SleepDraft {
  return {
    sleepAt: entry?.sleepAt ?? '',
    wakeAt: entry?.wakeAt ?? '',
    napEnabled: entry?.napEnabled ?? false,
    napStart: entry?.napStart ?? '',
    napEnd: entry?.napEnd ?? '',
    energy: {
      morning: entry?.energy.morning ?? 5,
      afternoon: entry?.energy.afternoon ?? 5,
      evening: entry?.energy.evening ?? 5,
      night: entry?.energy.night ?? 5,
    },
    sleepLatencyMinutes: entry?.sleepLatencyMinutes,
    nightWakeCount: entry?.nightWakeCount,
    nightAwakeMinutes: entry?.nightAwakeMinutes,
    restedRating: entry?.restedRating,
    triggers: {
      lateCaffeine: Boolean(entry?.triggers?.lateCaffeine),
      screensBeforeBed: Boolean(entry?.triggers?.screensBeforeBed),
      lateWorkout: Boolean(entry?.triggers?.lateWorkout),
      heavyLateMeal: Boolean(entry?.triggers?.heavyLateMeal),
    },
    customTrigger: entry?.customTrigger ?? '',
  };
}

function normalizeDraftWithBaseline(
  savedEntry: SleepEntry | undefined,
  rawDraft: Partial<SleepDraft> | undefined
): SleepDraft {
  const baseline = entryToDraft(savedEntry);
  if (!rawDraft) return baseline;
  return {
    ...baseline,
    ...rawDraft,
    energy: {
      ...baseline.energy,
      ...rawDraft.energy,
    },
    triggers: {
      ...DEFAULT_SLEEP_TRIGGERS,
      ...baseline.triggers,
      ...rawDraft.triggers,
    },
    customTrigger: typeof rawDraft.customTrigger === 'string' ? rawDraft.customTrigger : baseline.customTrigger,
  };
}

function isSleepDraftDirty(
  savedEntry: SleepEntry | undefined,
  rawDraft: Partial<SleepDraft> | undefined
): boolean {
  if (!rawDraft) return false;
  const baseline = entryToDraft(savedEntry);
  const draft = normalizeDraftWithBaseline(savedEntry, rawDraft);
  return (
    draft.sleepAt !== baseline.sleepAt ||
    draft.wakeAt !== baseline.wakeAt ||
    draft.napEnabled !== baseline.napEnabled ||
    draft.napStart !== baseline.napStart ||
    draft.napEnd !== baseline.napEnd ||
    draft.energy.morning !== baseline.energy.morning ||
    draft.energy.afternoon !== baseline.energy.afternoon ||
    draft.energy.evening !== baseline.energy.evening ||
    draft.energy.night !== baseline.energy.night ||
    draft.sleepLatencyMinutes !== baseline.sleepLatencyMinutes ||
    draft.nightWakeCount !== baseline.nightWakeCount ||
    draft.nightAwakeMinutes !== baseline.nightAwakeMinutes ||
    draft.restedRating !== baseline.restedRating ||
    draft.triggers.lateCaffeine !== baseline.triggers.lateCaffeine ||
    draft.triggers.screensBeforeBed !== baseline.triggers.screensBeforeBed ||
    draft.triggers.lateWorkout !== baseline.triggers.lateWorkout ||
    draft.triggers.heavyLateMeal !== baseline.triggers.heavyLateMeal ||
    draft.customTrigger.trim() !== baseline.customTrigger.trim()
  );
}

interface Time12HourInputProps {
  value: string;
  disabled?: boolean;
  ariaLabel: string;
  onChange: (next24h: string) => void;
}

const TWELVE_HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const SIXTY_MINUTES = Array.from({ length: 60 }, (_, i) => i);

function to12HourParts(hhmm: string): { hour12: number; minute: number; period: 'AM' | 'PM' } {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm);
  const h24 = match ? Math.max(0, Math.min(23, Number(match[1]))) : 13;
  const minute = match ? Math.max(0, Math.min(59, Number(match[2]))) : 0;
  const period: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
  const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { hour12, minute, period };
}

function to24HourString(hour12: number, minute: number, period: 'AM' | 'PM'): string {
  const base12 = hour12 % 12;
  const h24 = period === 'PM' ? base12 + 12 : base12;
  return `${String(h24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

const Time12HourInput: React.FC<Time12HourInputProps> = ({
  value,
  disabled,
  ariaLabel,
  onChange,
}) => {
  const parts = to12HourParts(value || '13:00');
  const isBlank = !isValidSleepTimeString(value);

  return (
    <div
      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold ${
        disabled ? 'opacity-45' : ''
      }`}
    >
      <select
        aria-label={`${ariaLabel} hour`}
        disabled={disabled}
        value={isBlank ? '' : parts.hour12}
        onChange={(e) => {
          const nextH = Number(e.target.value);
          if (!Number.isFinite(nextH)) return;
          onChange(to24HourString(nextH, isBlank ? 0 : parts.minute, isBlank ? 'PM' : parts.period));
        }}
        className="bg-transparent outline-none cursor-pointer text-slate-800 dark:text-slate-100"
      >
        {isBlank && <option value="">--</option>}
        {TWELVE_HOURS.map((h) => (
          <option key={h} value={h} className="bg-white dark:bg-slate-900">
            {String(h).padStart(2, '0')}
          </option>
        ))}
      </select>
      <span className="text-slate-500 dark:text-slate-300">:</span>
      <select
        aria-label={`${ariaLabel} minute`}
        disabled={disabled}
        value={isBlank ? '' : parts.minute}
        onChange={(e) => {
          const nextM = Number(e.target.value);
          if (!Number.isFinite(nextM)) return;
          onChange(to24HourString(isBlank ? 1 : parts.hour12, nextM, isBlank ? 'PM' : parts.period));
        }}
        className="bg-transparent outline-none cursor-pointer text-slate-800 dark:text-slate-100"
      >
        {isBlank && <option value="">--</option>}
        {SIXTY_MINUTES.map((m) => (
          <option key={m} value={m} className="bg-white dark:bg-slate-900">
            {String(m).padStart(2, '0')}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={disabled}
        aria-label={`${ariaLabel} AM/PM`}
        onClick={() =>
          onChange(
            to24HourString(
              isBlank ? 1 : parts.hour12,
              isBlank ? 0 : parts.minute,
              parts.period === 'AM' ? 'PM' : 'AM'
            )
          )
        }
        className="ml-0.5 px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-violet-600 dark:text-violet-300 hover:border-violet-400 disabled:cursor-not-allowed"
      >
        {isBlank ? 'PM' : parts.period}
      </button>
    </div>
  );
};

export const SleepNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const handleCtrlWheelZoom = useNodeCtrlWheelZoom();
  const handleZoomToCard = useZoomToCard(id);
  const nodeData = data as unknown as SleepPropsData;
  const [sleepStore, setSleepStore] = useState<SleepStore | null>(null);
  const [recoveredInfo, setRecoveredInfo] = useState<{ file: string; date?: string } | null>(null);
  const [journalStore, setJournalStore] = useState<JournalStore | null>(() =>
    getCachedJournalStore()
  );
  const [loadError, setLoadError] = useState<{ filePath?: string } | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayDateKey());
  const [draftsByDate, setDraftsByDate] = useState<Record<string, Partial<SleepDraft>>>(() =>
    loadSavedSleepDrafts<Record<string, Partial<SleepDraft>>>()
  );
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error' | 'conflict'>('idle');
  const [pendingConflictStore, setPendingConflictStore] = useState<SleepStore | null>(null);
  const [isSubmitConfirmOpen, setIsSubmitConfirmOpen] = useState(false);
  const [isUnlockConfirmOpen, setIsUnlockConfirmOpen] = useState(false);
  const [isScoreInfoOpen, setIsScoreInfoOpen] = useState(false);
  const [expandedInsightIds, setExpandedInsightIds] = useState<Record<string, boolean>>({});
  const [showAllInsights, setShowAllInsights] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isFocusModeOpen, setIsFocusModeOpen] = useState(false);
  const onToastRef = useRef(nodeData.onToast);

  useEffect(() => {
    onToastRef.current = nodeData.onToast;
  });

  useEffect(() => {
    persistSleepDrafts(draftsByDate);
  }, [draftsByDate]);

  useEffect(() => {
    if (getCachedJournalStore()) return;
    let cancelled = false;
    void loadJournalStoreAsync()
      .then((res) => {
        if (!cancelled && 'store' in res) {
          setJournalStore(res.store);
        }
      })
      .catch(() => {
        // Offline cross-insights are optional; ignore if journal data is absent.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadData = async () => {
      try {
        const result = await loadSleepStoreAsync();
        if (cancelled) return;

        if ('error' in result && result.error) {
          setLoadError({ filePath: result.filePath });
          setSleepStore(null);
          return;
        }

        if ('store' in result) {
          setLoadError(null);
          setSleepStore(result.store);
          setSaveState('idle');
          setPendingConflictStore(null);
          if (result.recoveredFrom) {
            setRecoveredInfo({ file: result.recoveredFrom, date: result.recoveredDate });
            onToastRef.current?.(`Recovered sleep logs from ${result.recoveredFrom} — not saved yet`);
          } else {
            setRecoveredInfo(null);
          }
        }
      } catch (err) {
        console.error('Failed to load sleep logs:', err);
        if (!cancelled) {
          setLoadError({ filePath: undefined });
          setSleepStore(null);
        }
      }
    };

    void loadData();
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  useEffect(() => {
    const handleImported = () => setReloadTick((t) => t + 1);
    window.addEventListener('ur-space:stores-imported', handleImported);
    return () => window.removeEventListener('ur-space:stores-imported', handleImported);
  }, []);

  useEffect(() => {
    if (!isSubmitConfirmOpen && !isUnlockConfirmOpen && !isScoreInfoOpen && !isFocusModeOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isSubmitConfirmOpen || isUnlockConfirmOpen || isScoreInfoOpen) {
          e.preventDefault();
          e.stopPropagation();
          setIsSubmitConfirmOpen(false);
          setIsUnlockConfirmOpen(false);
          setIsScoreInfoOpen(false);
          return;
        }
        if (isFocusModeOpen) {
          e.preventDefault();
          e.stopPropagation();
          setIsFocusModeOpen(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isSubmitConfirmOpen, isUnlockConfirmOpen, isScoreInfoOpen, isFocusModeOpen]);

  const todayKey = getTodayDateKey();
  const isToday = selectedDate === todayKey;
  const savedEntry = sleepStore?.entries[selectedDate];
  const isLocked = Boolean(savedEntry?.locked);

  const fallbackConfig: SleepConfig = sleepStore?.config ?? {
    defaultSleepAt: '00:30',
    defaultWakeAt: '08:00',
    defaultNapStart: '13:00',
    defaultNapEnd: '13:45',
    goalMinutes: 450,
  };

  const activeDraft: SleepDraft = isLocked
    ? entryToDraft(savedEntry)
    : normalizeDraftWithBaseline(savedEntry, draftsByDate[selectedDate]);

  const hasExplicitTimes =
    isValidSleepTimeString(activeDraft.sleepAt) && isValidSleepTimeString(activeDraft.wakeAt);

  const yesterdayEntry = sleepStore?.entries[shiftDateKey(selectedDate, -1)];
  const hasYesterdayEntry = isSleepEntryLogged(yesterdayEntry);

  const hasUnsavedChanges =
    !isLocked && sleepStore
      ? isSleepDraftDirty(savedEntry, draftsByDate[selectedDate])
      : false;

  const activeGoalMinutes = sleepStore
    ? getGoalMinutesForDate(sleepStore.config, selectedDate)
    : fallbackConfig.goalMinutes;

  const activeJournalEntry =
    getCachedJournalStore()?.entries[selectedDate] ?? journalStore?.entries[selectedDate];

  const metrics = computeSleepEntryMetrics(activeDraft, activeGoalMinutes, {
    dateKey: selectedDate,
    storeEntries: sleepStore?.entries,
    config: sleepStore?.config ?? fallbackConfig,
    journalEntry: activeJournalEntry,
  });
  const currentStreak = sleepStore ? computeSleepCurrentStreak(sleepStore, todayKey) : 0;
  const sevenDayDebt = sleepStore
    ? compute7DaySleepDebt(sleepStore, selectedDate)
    : { debtMinutes: 0, loggedDays: 0, isCapped: false, capMinutes: 900 };

  const updateCurrentDraft = (updater: (prev: SleepDraft) => SleepDraft) => {
    if (isLocked || !sleepStore) return;
    setDraftsByDate((prev) => {
      const base = normalizeDraftWithBaseline(savedEntry, prev[selectedDate]);
      return {
        ...prev,
        [selectedDate]: updater(base),
      };
    });
  };

  const handleAdjustGoal = (deltaMinutes: number) => {
    if (!sleepStore || isLocked) return;
    const nextGoal = Math.max(60, Math.min(960, activeGoalMinutes + deltaMinutes));
    if (nextGoal === activeGoalMinutes) return;
    const nextStore = applyGoalMinutesForward(sleepStore, selectedDate, nextGoal);
    setSleepStore(nextStore);
    scheduleSleepSave(nextStore, (status) => setSaveState(status));
  };

  const handleSetTargetWakeTime = (nextTime: string | undefined) => {
    if (!sleepStore) return;
    const cleaned = nextTime && isValidSleepTimeString(nextTime) ? nextTime : undefined;
    const nextConfig: SleepConfig = { ...sleepStore.config };
    if (cleaned) {
      nextConfig.targetWakeTime = cleaned;
    } else {
      delete nextConfig.targetWakeTime;
    }
    const nextStore: SleepStore = {
      ...sleepStore,
      config: nextConfig,
    };
    setSleepStore(nextStore);
    scheduleSleepSave(nextStore, (status) => setSaveState(status));
  };

  const handleUnlockEntry = async () => {
    if (!sleepStore || !savedEntry || !savedEntry.locked) return;
    const targetDate = selectedDate;
    const nextEntry: SleepEntry = {
      ...savedEntry,
      locked: false,
      updatedAt: new Date().toISOString(),
    };
    const nextStore: SleepStore = {
      ...sleepStore,
      entries: {
        ...sleepStore.entries,
        [targetDate]: nextEntry,
      },
    };

    setIsUnlockConfirmOpen(false);
    setSaveState('saving');
    const res = await saveSleepStoreDetailedAsync(nextStore);
    if (!res.ok) {
      if (res.reason === 'conflict') {
        setPendingConflictStore(nextStore);
        setSaveState('conflict');
        nodeData.onToast?.('Data changed on disk by another process - reload');
      } else {
        setSaveState('error');
        nodeData.onToast?.('Error: Failed to unlock sleep log on disk!');
      }
      return;
    }

    setPendingConflictStore(null);
    setSaveState('saved');
    setSleepStore(nextStore);
    nodeData.onToast?.(`Unlocked sleep log for ${targetDate}`);
    nodeData.onActivity?.(`Unlocked sleep (${targetDate})`, id);
  };

  const handleSaveEntry = async (shouldLock: boolean) => {
    if (!sleepStore || isLocked) return;
    if (!isValidSleepTimeString(activeDraft.sleepAt) || !isValidSleepTimeString(activeDraft.wakeAt)) {
      nodeData.onToast?.('Set both Sleep at and Wake up at times before saving.');
      return;
    }
    const targetDate = selectedDate;
    const trimmedCustom = activeDraft.customTrigger.trim();

    const nextEntry: SleepEntry = {
      date: targetDate,
      sleepAt: activeDraft.sleepAt,
      wakeAt: activeDraft.wakeAt,
      napEnabled: activeDraft.napEnabled,
      napStart: activeDraft.napStart,
      napEnd: activeDraft.napEnd,
      energy: { ...activeDraft.energy },
      ...(activeDraft.sleepLatencyMinutes !== undefined
        ? { sleepLatencyMinutes: activeDraft.sleepLatencyMinutes }
        : {}),
      ...(activeDraft.nightWakeCount !== undefined
        ? { nightWakeCount: activeDraft.nightWakeCount }
        : {}),
      ...(activeDraft.nightAwakeMinutes !== undefined
        ? { nightAwakeMinutes: activeDraft.nightAwakeMinutes }
        : {}),
      ...(activeDraft.restedRating !== undefined
        ? { restedRating: activeDraft.restedRating }
        : {}),
      triggers: { ...activeDraft.triggers },
      ...(trimmedCustom ? { customTrigger: trimmedCustom } : {}),
      locked: shouldLock,
      scoreVersion: 2,
      updatedAt: new Date().toISOString(),
    };

    const nextStore: SleepStore = {
      ...sleepStore,
      entries: {
        ...sleepStore.entries,
        [targetDate]: nextEntry,
      },
    };

    setIsSubmitConfirmOpen(false);
    setSaveState('saving');
    const res = await saveSleepStoreDetailedAsync(nextStore);
    if (!res.ok) {
      if (res.reason === 'conflict') {
        setPendingConflictStore(nextStore);
        setSaveState('conflict');
        nodeData.onToast?.('Data changed on disk by another process - reload');
      } else {
        setSaveState('error');
        nodeData.onToast?.('Error: Failed to save sleep log to disk!');
      }
      return;
    }

    setPendingConflictStore(null);
    setSaveState('saved');
    setSleepStore(nextStore);
    setDraftsByDate((prev) => {
      const next = { ...prev };
      delete next[targetDate];
      return next;
    });

    nodeData.onToast?.(
      shouldLock
        ? `Submitted & locked sleep for ${targetDate}`
        : `Saved sleep draft for ${targetDate}`
    );
    nodeData.onActivity?.(
      shouldLock
        ? `Submitted & locked sleep (${targetDate})`
        : `Saved sleep log (${targetDate})`,
      id
    );
  };

  // SVG progress ring geometry for 0-100 Score (r = 22)
  const ringRadius = 22;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - metrics.score / 100);
  const ringStrokeClass =
    metrics.score >= 75
      ? 'stroke-emerald-500'
      : metrics.score >= 50
        ? 'stroke-violet-500'
        : 'stroke-amber-500';

  const handleOpenFocusMode = () => {
    nodeData.onActivity?.('Opened Focus Mode (Sleep)', id);
    setIsFocusModeOpen(true);
  };

  const renderSleepLoggingGrid = (focusLayout = false) => {
    if (!sleepStore) return null;
    return (
      <div className={`shrink-0 grid grid-cols-12 items-stretch ${focusLayout ? 'gap-4' : 'gap-2.5'}`}>
        {/* Left Column (6 cols): Times, Nap, Summary, Daily Factors, Save */}
        <div
          className={`col-span-6 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 ${
            focusLayout ? 'gap-2.5 p-3.5' : 'gap-1.5 p-2'
          }`}
        >
          {!isLocked && (
            <div className="nodrag flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={!hasYesterdayEntry}
                onClick={() => {
                  if (!yesterdayEntry) return;
                  updateCurrentDraft((prev) => ({
                    ...prev,
                    sleepAt: yesterdayEntry.sleepAt,
                    wakeAt: yesterdayEntry.wakeAt,
                  }));
                }}
                title={
                  hasYesterdayEntry
                    ? "Copy yesterday's sleep & wake times"
                    : 'No logged sleep for yesterday'
                }
                className="flex-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-violet-400 text-xs font-semibold text-slate-700 dark:text-slate-200 transition disabled:opacity-45 disabled:cursor-not-allowed truncate"
              >
                Same as yesterday
              </button>
              <button
                type="button"
                onClick={() =>
                  updateCurrentDraft((prev) => ({
                    ...prev,
                    sleepAt: fallbackConfig.defaultSleepAt,
                    wakeAt: fallbackConfig.defaultWakeAt,
                  }))
                }
                title="Fill usual sleep & wake times from config"
                className="flex-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-violet-400 text-xs font-semibold text-slate-700 dark:text-slate-200 transition truncate"
              >
                My usual times
              </button>
            </div>
          )}

          {/* Sleep at */}
          <div className="nodrag flex items-center justify-between gap-2 px-2.5 py-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shrink-0">
            <span className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
              <Moon className="w-3.5 h-3.5 text-violet-500" />
              Sleep at
            </span>
            <input
              type="time"
              value={activeDraft.sleepAt}
              disabled={isLocked}
              onChange={(e) =>
                updateCurrentDraft((prev) => ({ ...prev, sleepAt: e.target.value }))
              }
              className="bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-0.5 text-xs font-semibold outline-none disabled:opacity-75"
            />
          </div>

          {/* Wake up at */}
          <div className="nodrag flex items-center justify-between gap-2 px-2.5 py-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shrink-0">
            <span className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
              <Sun className="w-3.5 h-3.5 text-amber-400" />
              Wake up at
            </span>
            <input
              type="time"
              value={activeDraft.wakeAt}
              disabled={isLocked}
              onChange={(e) =>
                updateCurrentDraft((prev) => ({ ...prev, wakeAt: e.target.value }))
              }
              className="bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-0.5 text-xs font-semibold outline-none disabled:opacity-75"
            />
          </div>

          {/* Nap (12-hour AM/PM controls, spacious 2-row layout) */}
          <div className="nodrag flex flex-col gap-1 px-2.5 py-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                Nap
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={activeDraft.napEnabled}
                aria-label="Toggle afternoon nap"
                disabled={isLocked}
                onClick={() =>
                  updateCurrentDraft((prev) => ({
                    ...prev,
                    napEnabled: !prev.napEnabled,
                    napStart:
                      !prev.napEnabled && !prev.napStart
                        ? fallbackConfig.defaultNapStart || '13:00'
                        : prev.napStart,
                    napEnd:
                      !prev.napEnabled && !prev.napEnd
                        ? fallbackConfig.defaultNapEnd || '13:45'
                        : prev.napEnd,
                  }))
                }
                className={`w-9 h-5 rounded-full p-0.5 transition flex items-center shrink-0 disabled:opacity-65 ${
                  activeDraft.napEnabled ? 'bg-emerald-500 justify-end' : 'bg-slate-300 dark:bg-slate-700 justify-start'
                }`}
              >
                <span className="w-4 h-4 rounded-full bg-white shadow-sm block" />
              </button>
            </div>
            <div className="flex items-center justify-between gap-1.5">
              <Time12HourInput
                ariaLabel="Nap start"
                value={activeDraft.napStart}
                disabled={isLocked || !activeDraft.napEnabled}
                onChange={(next24h) =>
                  updateCurrentDraft((prev) => ({ ...prev, napStart: next24h }))
                }
              />
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-300">→</span>
              <Time12HourInput
                ariaLabel="Nap end"
                value={activeDraft.napEnd}
                disabled={isLocked || !activeDraft.napEnabled}
                onChange={(next24h) =>
                  updateCurrentDraft((prev) => ({ ...prev, napEnd: next24h }))
                }
              />
            </div>
          </div>

          {/* Sleep Summary (Total / Goal / Deficit) */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-2.5 py-1.5 shrink-0">
            <div className="flex items-center justify-between mb-1 gap-1">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1 truncate">
                <BedDouble className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                {hasExplicitTimes ? (
                  <>
                    In bed {formatDurationMinutes(metrics.timeInBedMinutes)} · Asleep{' '}
                    {formatDurationMinutes(metrics.timeAsleepMinutes)}
                  </>
                ) : (
                  <>In bed -- · Asleep --</>
                )}
              </span>
              {activeDraft.napEnabled && (
                <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300 shrink-0">
                  +{formatDurationMinutes(metrics.napMinutes)} nap
                </span>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-center items-center">
              <div>
                <p className="text-xs font-bold text-slate-900 dark:text-white leading-tight">
                  {hasExplicitTimes ? formatDurationMinutes(metrics.totalMinutes) : '--'}
                </p>
                <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Total
                </p>
              </div>

              <div>
                <div className="flex items-center justify-center gap-0.5">
                  {!isLocked && (
                    <button
                      type="button"
                      onClick={() => handleAdjustGoal(-15)}
                      className="nodrag p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                      title="Decrease sleep goal by 15m (from today forward)"
                    >
                      <Minus className="w-2.5 h-2.5" />
                    </button>
                  )}
                  <p className="text-xs font-bold text-slate-900 dark:text-white leading-tight">
                    {formatDurationMinutes(metrics.goalMinutes)}
                  </p>
                  {!isLocked && (
                    <button
                      type="button"
                      onClick={() => handleAdjustGoal(15)}
                      className="nodrag p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                      title="Increase sleep goal by 15m (from today forward)"
                    >
                      <Plus className="w-2.5 h-2.5" />
                    </button>
                  )}
                </div>
                <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Goal
                </p>
              </div>

              <div>
                <p
                  className={`text-xs font-bold leading-tight ${
                    !hasExplicitTimes
                      ? 'text-slate-500 dark:text-slate-300'
                      : metrics.deficitMinutes < 0
                        ? 'text-rose-500 dark:text-rose-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {hasExplicitTimes ? formatSignedDurationMinutes(metrics.deficitMinutes) : '--'}
                </p>
                <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {!hasExplicitTimes || metrics.deficitMinutes >= 0 ? 'Surplus' : 'Deficit'}
                </p>
              </div>
            </div>
          </div>

          {/* Daily Sleep Factors: 4 quick toggles + 1 custom typeable tile */}
          <div className="nodrag rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-2.5 py-1.5 space-y-1.5 shrink-0">
            <div className="grid grid-cols-2 gap-1">
              {TRIGGER_OPTIONS.map(({ key, label, hint }) => {
                const active = activeDraft.triggers[key];
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={isLocked}
                    title={hint}
                    onClick={() =>
                      updateCurrentDraft((prev) => ({
                        ...prev,
                        triggers: {
                          ...prev.triggers,
                          [key]: !prev.triggers[key],
                        },
                      }))
                    }
                    className={`px-2 py-1 rounded-lg border text-xs font-semibold transition truncate text-left disabled:opacity-65 ${
                      active
                        ? 'bg-amber-100 dark:bg-amber-950/60 border-amber-400 dark:border-amber-700 text-amber-800 dark:text-amber-200'
                        : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 hover:border-violet-400'
                    }`}
                  >
                    {active ? '• ' : ''}
                    {label}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              maxLength={100}
              value={activeDraft.customTrigger}
              disabled={isLocked}
              placeholder="Other factor (e.g. exam stress, noisy room)..."
              onChange={(e) =>
                updateCurrentDraft((prev) => ({
                  ...prev,
                  customTrigger: e.target.value,
                }))
              }
              className="w-full px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 placeholder:text-slate-500 dark:placeholder:text-slate-300/75 outline-none focus:border-violet-500 disabled:opacity-65"
            />
          </div>

          {/* Save / Submit Button or Locked + Unlock Bar */}
          {isLocked ? (
            <div className="nodrag h-8 shrink-0 flex items-center justify-between gap-1.5 px-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold">
              <span className="inline-flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" />
                Submitted &amp; Locked
              </span>
              <button
                type="button"
                onClick={() => setIsUnlockConfirmOpen(true)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-amber-400 hover:text-amber-700 dark:hover:text-amber-300 transition"
              >
                <Unlock className="w-3 h-3" />
                Unlock this day
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={!hasExplicitTimes}
              onClick={() => setIsSubmitConfirmOpen(true)}
              title={
                hasExplicitTimes
                  ? 'Save sleep log'
                  : 'Set both Sleep at and Wake up at times first'
              }
              className="nodrag h-8 shrink-0 w-full flex items-center justify-center gap-1.5 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs font-semibold shadow-sm transition"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Save Today&apos;s Sleep</span>
            </button>
          )}
        </div>

        {/* Right Column (6 cols): Energy Level (0-10) + Today's Score */}
        <div className={`col-span-6 flex flex-col ${focusLayout ? 'gap-3.5' : 'gap-2'}`}>
          {/* Energy Level (0 - 10) */}
          <div
            className={`flex-1 min-h-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex flex-col justify-between ${
              focusLayout ? 'p-3.5' : 'p-2.5'
            }`}
          >
            <div className="flex items-center justify-between gap-2 shrink-0">
              <h4 className="font-semibold tracking-[-0.02em] text-xs flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-amber-400" />
                Energy (0-10) &amp; Quality
              </h4>
              <div className="nodrag flex items-center gap-1">
                <span className="text-xs text-slate-600 dark:text-slate-300">Rested:</span>
                {[1, 2, 3, 4, 5].map((rating) => {
                  const isSelected = activeDraft.restedRating === rating;
                  return (
                    <button
                      key={rating}
                      type="button"
                      disabled={isLocked}
                      title={`How rested do I feel? ${rating}/5 (click again to clear)`}
                      onClick={() =>
                        updateCurrentDraft((prev) => ({
                          ...prev,
                          restedRating: prev.restedRating === rating ? undefined : rating,
                        }))
                      }
                      className={`w-5 h-5 rounded text-xs font-bold transition disabled:opacity-60 ${
                        isSelected
                          ? 'bg-violet-600 text-white'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 hover:border-violet-400'
                      }`}
                    >
                      {rating}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5 my-1">
              {ENERGY_SLOTS.map(({ key, label, icon: Icon, iconColor }) => {
                const value = activeDraft.energy[key];
                const barColor = getBarColorClass(value, key);
                return (
                  <div key={key} className="nodrag flex items-center gap-2">
                    <div className="flex items-center gap-1.5 w-[88px] shrink-0">
                      <Icon className={`w-3.5 h-3.5 ${iconColor} shrink-0`} />
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                        {label}
                      </span>
                    </div>

                    <div className="relative flex-1 h-4 flex items-center">
                      <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden pointer-events-none">
                        <div
                          className={`h-full rounded-full transition-all ${barColor}`}
                          style={{ width: `${value * 10}%` }}
                        />
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={10}
                        step={1}
                        value={value}
                        disabled={isLocked}
                        aria-label={`${label} energy level`}
                        onChange={(e) => {
                          const nextVal = Number(e.target.value);
                          updateCurrentDraft((prev) => ({
                            ...prev,
                            energy: {
                              ...prev.energy,
                              [key]: nextVal,
                            },
                          }));
                        }}
                        className="absolute inset-0 w-full opacity-0 cursor-pointer disabled:cursor-default"
                      />
                    </div>

                    <span className="w-11 text-center text-xs font-semibold px-1 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shrink-0">
                      {value}/10
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="nodrag grid grid-cols-3 gap-1.5 pt-1 border-t border-slate-200/70 dark:border-slate-800/80 shrink-0">
              <label className="flex items-center justify-between gap-1 px-1.5 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs">
                <span className="text-slate-600 dark:text-slate-300 truncate" title="Minutes to fall asleep">
                  Fall asleep
                </span>
                <input
                  type="number"
                  min={0}
                  max={300}
                  placeholder="m"
                  value={activeDraft.sleepLatencyMinutes ?? ''}
                  disabled={isLocked}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateCurrentDraft((prev) => ({
                      ...prev,
                      sleepLatencyMinutes:
                        val === '' ? undefined : Math.max(0, Math.min(300, Math.round(Number(val)))),
                    }));
                  }}
                  className="w-9 text-right bg-transparent font-semibold text-slate-800 dark:text-slate-100 outline-none placeholder:text-slate-500 dark:placeholder:text-slate-300/75"
                />
              </label>
              <label className="flex items-center justify-between gap-1 px-1.5 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs">
                <span className="text-slate-600 dark:text-slate-300 truncate" title="Number of night wake-ups">
                  Wake-ups
                </span>
                <input
                  type="number"
                  min={0}
                  max={30}
                  placeholder="#"
                  value={activeDraft.nightWakeCount ?? ''}
                  disabled={isLocked}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateCurrentDraft((prev) => ({
                      ...prev,
                      nightWakeCount:
                        val === '' ? undefined : Math.max(0, Math.min(30, Math.round(Number(val)))),
                    }));
                  }}
                  className="w-8 text-right bg-transparent font-semibold text-slate-800 dark:text-slate-100 outline-none placeholder:text-slate-500 dark:placeholder:text-slate-300/75"
                />
              </label>
              <label className="flex items-center justify-between gap-1 px-1.5 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs">
                <span className="text-slate-600 dark:text-slate-300 truncate" title="Total minutes awake at night">
                  Awake
                </span>
                <input
                  type="number"
                  min={0}
                  max={480}
                  placeholder="m"
                  value={activeDraft.nightAwakeMinutes ?? ''}
                  disabled={isLocked}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateCurrentDraft((prev) => ({
                      ...prev,
                      nightAwakeMinutes:
                        val === '' ? undefined : Math.max(0, Math.min(480, Math.round(Number(val)))),
                    }));
                  }}
                  className="w-9 text-right bg-transparent font-semibold text-slate-800 dark:text-slate-100 outline-none placeholder:text-slate-500 dark:placeholder:text-slate-300/75"
                />
              </label>
            </div>
          </div>

          {/* Today's Score v2 */}
          <div
            className={`shrink-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex flex-col gap-1.5 ${
              focusLayout ? 'p-3.5' : 'p-2.5'
            }`}
          >
            <div className="flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1.5">
                <h4 className="font-semibold tracking-[-0.02em] text-xs flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-amber-400" />
                  Today&apos;s Score
                </h4>
                <button
                  type="button"
                  onClick={() => setIsScoreInfoOpen((v) => !v)}
                  className="nodrag inline-flex items-center gap-0.5 text-xs font-medium text-violet-600 dark:text-violet-300 hover:underline"
                  title="See Score v2 formula and point distribution"
                >
                  <HelpCircle className="w-3 h-3" />
                  How is this scored?
                </button>
              </div>
              <span
                className="text-xs font-medium text-slate-600 dark:text-slate-300"
                title="Rolling 7-day sleep debt (weekend catch-up only partly helps)"
              >
                Streak: {currentStreak}d · 7d debt: {formatDurationMinutes(sevenDayDebt.debtMinutes)}
                {sevenDayDebt.isCapped ? '+' : ''}
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <div className="relative w-14 h-14 shrink-0 flex items-center justify-center">
                <svg className="w-14 h-14 -rotate-90" viewBox="0 0 56 56">
                  <circle
                    cx="28"
                    cy="28"
                    r={ringRadius}
                    fill="none"
                    strokeWidth="5"
                    className="stroke-slate-200 dark:stroke-slate-800"
                  />
                  <circle
                    cx="28"
                    cy="28"
                    r={ringRadius}
                    fill="none"
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringDashOffset}
                    className={`${ringStrokeClass} transition-all duration-300`}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
                  <span className="text-sm font-bold text-slate-900 dark:text-white">
                    {hasExplicitTimes ? metrics.score : '--'}
                  </span>
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    /100
                  </span>
                </div>
              </div>

              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex items-center justify-between px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs">
                  <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                    <BedDouble className="w-3 h-3 text-violet-500" />
                    Sleep
                  </span>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {hasExplicitTimes ? formatDurationMinutes(metrics.totalMinutes) : '--'}
                  </span>
                </div>
                <div className="nodrag flex items-center justify-between gap-1 px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs">
                  <span className="text-slate-600 dark:text-slate-300 truncate">
                    Target wake
                  </span>
                  <div className="flex items-center gap-1">
                    <input
                      type="time"
                      value={sleepStore.config.targetWakeTime ?? ''}
                      onChange={(e) => handleSetTargetWakeTime(e.target.value || undefined)}
                      title="Optional target wake time (unset by default)"
                      className="bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-1 py-0 text-xs font-semibold outline-none w-[86px]"
                    />
                    {sleepStore.config.targetWakeTime && (
                      <button
                        type="button"
                        onClick={() => handleSetTargetWakeTime(undefined)}
                        title="Clear target wake time"
                        className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300 hover:text-slate-700 dark:hover:text-white"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Score v2 active breakdown */}
            <div className="flex flex-wrap gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
              <span className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800" title="Duration asleep (7-9h full marks)">
                Dur {metrics.scoreBreakdown.durationPts}/{metrics.scoreBreakdown.durationMax}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800" title="Schedule regularity + social jetlag">
                Reg {metrics.scoreBreakdown.regularityPts}/{metrics.scoreBreakdown.regularityMax}
              </span>
              {!metrics.scoreBreakdown.qualityRedistributed && (
                <span className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800" title="Sleep quality (latency, awake time, rested)">
                  Qual {metrics.scoreBreakdown.qualityPts}/{metrics.scoreBreakdown.qualityMax}
                </span>
              )}
              {!metrics.scoreBreakdown.wakeTargetRedistributed && (
                <span className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800" title="Wake target alignment">
                  Wake {metrics.scoreBreakdown.wakeTargetPts}/{metrics.scoreBreakdown.wakeTargetMax}
                </span>
              )}
              <span className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800" title="Daily habits & nap hygiene">
                Hab {metrics.scoreBreakdown.habitsPts}/{metrics.scoreBreakdown.habitsMax}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800" title="Daytime energy">
                En {metrics.scoreBreakdown.energyPts}/{metrics.scoreBreakdown.energyMax}
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      onWheelCapture={handleCtrlWheelZoom}
      className={`group/card bg-white dark:bg-slate-900 border-2 rounded-2xl shadow-xl w-[720px] min-w-[680px] max-w-[740px] h-[630px] min-h-[560px] max-h-[650px] flex flex-col overflow-hidden text-slate-800 dark:text-slate-100 transition-all ${
        selected
          ? 'border-violet-500 ring-2 ring-violet-500/80 shadow-2xl'
          : `border-slate-200 dark:border-slate-700/80 hover:border-violet-400 ${nodeData.positionLocked ? LOCKED_CARD_RING_CLASS : ''}`
      }`}
    >
      <Handle
        type="target"
        position={Position.Top}
        className={`!w-2.5 !h-2.5 !bg-violet-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />

      {/* Compact Rectangular Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 shrink-0 bg-slate-50/80 dark:bg-slate-900/95">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
            <BedDouble className="w-4 h-4" />
          </div>
          <h3
            onDoubleClick={handleZoomToCard}
            title="Double-click to zoom canvas to this card"
            className="font-semibold tracking-[-0.02em] text-sm leading-tight truncate cursor-pointer"
          >
            {nodeData.title || 'Sleep & Energy'}
          </h3>
          {isLocked ? (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-xs font-semibold shrink-0"
              title="Submitted and locked — read-only"
            >
              <Lock className="w-2.5 h-2.5" />
              Locked
            </span>
          ) : (
            hasUnsavedChanges && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-xs font-semibold shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                Unsaved
              </span>
            )
          )}
          {saveState === 'error' && (
            <span className="px-1.5 py-0.5 rounded-full bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300 text-xs font-semibold shrink-0">
              Error
            </span>
          )}
        </div>

        {/* Date Navigator */}
        <div className="nodrag flex flex-col items-center gap-0.5 shrink-0">
          <div className="flex items-center gap-1 bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-xl px-1.5 py-0.5">
            <button
              type="button"
              onClick={() => setSelectedDate((d) => shiftDateKey(d, -1))}
              className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
              title="Previous wake-up day"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span
              className="text-xs font-semibold px-1.5 min-w-[128px] text-center"
              title="Entry date is the wake-up date"
            >
              {formatReadableDate(selectedDate)}
            </span>
            <button
              type="button"
              onClick={() => setSelectedDate((d) => shiftDateKey(d, 1))}
              className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
              title="Next wake-up day"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(todayKey)}
              disabled={isToday}
              className={`px-1.5 py-0.5 rounded text-xs font-semibold transition ${
                isToday
                  ? 'bg-violet-50 dark:bg-violet-950/60 text-violet-600 dark:text-violet-300 cursor-default'
                  : 'hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200'
              }`}
            >
              Today
            </button>
          </div>
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300 leading-none">
            {formatSleepNightSpan(selectedDate)} (wake-up date)
          </span>
        </div>

        <div className="nodrag flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              nodeData.onActivity?.('Opened Export report (Sleep)', id);
              setIsExportOpen(true);
            }}
            disabled={!sleepStore}
            className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition disabled:opacity-50"
            title="Export report"
            aria-label="Export report"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleOpenFocusMode}
            disabled={!sleepStore}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-violet-50 dark:hover:bg-violet-950/50 hover:border-violet-400/60 text-violet-600 dark:text-violet-300 text-xs font-semibold transition disabled:opacity-50"
            title="Open Sleep Focus Mode"
            aria-label="Open Sleep Focus Mode"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>Focus</span>
          </button>
          <button
            type="button"
            onClick={() => setIsHistoryOpen(true)}
            disabled={!sleepStore}
            className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition disabled:opacity-50"
            title="Sleep History & Report"
          >
            <History className="w-3.5 h-3.5" />
          </button>
          <CardPositionLockButton
            locked={Boolean(nodeData.positionLocked)}
            onToggle={() => nodeData.onTogglePositionLock?.(id)}
          />
          <button
            type="button"
            onClick={() => nodeData.onDelete?.(id)}
            className="p-1.5 hover:bg-red-500/10 text-red-500 rounded-lg transition"
            title="Remove sleep card (data stays saved)"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="nowheel flex-1 min-h-0 p-2.5 overflow-y-auto flex flex-col gap-2">
        {saveState === 'conflict' && sleepStore && (
          <div className="nodrag shrink-0 rounded-xl border border-red-400/80 bg-red-50/90 dark:bg-red-950/60 px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs text-red-900 dark:text-red-100">
            <span className="font-semibold truncate">
              Data changed on disk by another process - reload
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setPendingConflictStore(null);
                  setSaveState('idle');
                  setReloadTick((t) => t + 1);
                }}
                className="px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-red-300 dark:border-red-700 text-xs font-semibold transition"
              >
                Reload
              </button>
              <button
                type="button"
                onClick={() => {
                  void (async () => {
                    const target = pendingConflictStore ?? sleepStore;
                    const res = await saveSleepStoreDetailedAsync(target, { force: true });
                    if (res.ok) {
                      setSleepStore(target);
                      setPendingConflictStore(null);
                      setSaveState('saved');
                      nodeData.onToast?.('Overwrote disk sleep file with current changes.');
                    } else {
                      setSaveState('error');
                    }
                  })();
                }}
                className="px-2 py-0.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition"
              >
                Overwrite
              </button>
            </div>
          </div>
        )}
        {recoveredInfo && sleepStore && (
          <div className="nodrag shrink-0 rounded-xl border border-amber-400/70 bg-amber-50/90 dark:bg-amber-950/60 px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-100">
            <span className="truncate">
              <strong>Recovered from backup, not saved yet:</strong> {recoveredInfo.file}
              {recoveredInfo.date ? ` (${new Date(recoveredInfo.date).toLocaleString()})` : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                void (async () => {
                  const ok = await acceptSleepRecoveryAsync(sleepStore);
                  if (ok) {
                    setRecoveredInfo(null);
                    setSaveState('saved');
                    nodeData.onToast?.('Recovered sleep logs confirmed and saved.');
                  } else {
                    setSaveState('error');
                  }
                })();
              }}
              className="px-2 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shrink-0 transition"
            >
              Continue with recovered data
            </button>
          </div>
        )}
        {loadError ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="max-w-md w-full rounded-xl border-2 border-red-400/60 bg-red-50/70 dark:bg-red-950/30 p-4 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                <div>
                  <h4 className="font-semibold text-xs text-red-700 dark:text-red-300">
                    Unable to Load Sleep Data
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    Refused to overwrite your sleep file because it could not be parsed cleanly.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReloadTick((t) => t + 1)}
                className="nodrag inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Load
              </button>
            </div>
          </div>
        ) : !sleepStore ? (
          <div className="flex-1 flex items-center justify-center text-xs text-slate-500 dark:text-slate-300">
            Loading sleep logs...
          </div>
        ) : (
          <>
            {isFocusModeOpen ? (
              <div className="shrink-0 rounded-xl border border-dashed border-violet-300/80 dark:border-violet-800/70 bg-violet-50/40 dark:bg-violet-950/20 py-14 text-center text-xs font-medium text-slate-500 dark:text-slate-300">
                Editing in Sleep Focus Mode...
              </div>
            ) : (
              renderSleepLoggingGrid(false)
            )}

            {/* Bottom Panel: Offline Sleep Guidance */}
            <div className="nodrag nowheel flex-1 min-h-0 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/45 p-2">
              <div className="flex items-center justify-between gap-2 mb-1 shrink-0">
                <h4 className="font-semibold tracking-[-0.02em] text-xs flex items-center gap-1.5 text-slate-800 dark:text-slate-100">
                  <Sparkles className="w-3.5 h-3.5 text-violet-500" />
                  Sleep Guidance
                </h4>
                <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                  <span>
                    {sleepStore.config.targetWakeTime
                      ? `Target ${formatTime12Hour(sleepStore.config.targetWakeTime)} · `
                      : ''}
                    {metrics.suggestions.length}{' '}
                    {metrics.suggestions.length === 1 ? 'insight' : 'insights'}
                  </span>
                  {metrics.suggestions.length > 3 && (
                    <button
                      type="button"
                      onClick={() => setShowAllInsights((v) => !v)}
                      className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-violet-600 dark:text-violet-300 font-semibold hover:border-violet-400 transition"
                    >
                      {showAllInsights ? 'Top 3' : `Show all (${metrics.suggestions.length})`}
                    </button>
                  )}
                </div>
              </div>

              <div className="nowheel flex-1 min-h-0 overflow-y-auto space-y-1 pr-1">
                {(showAllInsights ? metrics.suggestions : metrics.suggestions.slice(0, 3)).map((item) => {
                  const style = SUGGESTION_STYLES[item.severity];
                  const isExpanded = Boolean(expandedInsightIds[item.id]);
                  return (
                    <div
                      key={item.id}
                      className={`rounded-lg border overflow-hidden ${style.card}`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedInsightIds((prev) => ({
                            ...prev,
                            [item.id]: !prev[item.id],
                          }))
                        }
                        className="w-full flex items-center justify-between gap-1.5 px-2.5 py-1 text-left"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          {item.severity === 'good' && (
                            <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                          )}
                          <span
                            className={`px-1.5 py-0.5 rounded text-xs font-bold uppercase tracking-wide shrink-0 ${style.badge}`}
                          >
                            {item.tag}
                          </span>
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {item.title}
                          </span>
                        </div>
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-500 dark:text-slate-300 shrink-0" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-500 dark:text-slate-300 shrink-0" />
                        )}
                      </button>
                      {isExpanded && (
                        <div className="px-2.5 pb-1.5 space-y-0.5 border-t border-slate-200/50 dark:border-slate-800/50 pt-1">
                          <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug">
                            {item.reason}
                          </p>
                          <p className={`text-xs font-semibold leading-snug ${style.action}`}>
                            Next step: {item.action}
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 pt-1 shrink-0 leading-tight">
                General guidance, not medical advice. Ongoing trouble sleeping or heavy daytime sleepiness: see a doctor.
              </p>
            </div>
          </>
        )}
      </div>

      <Handle
        type="source"
        position={Position.Bottom}
        className={`!w-2.5 !h-2.5 !bg-violet-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />

      {isHistoryOpen && sleepStore && (
        <SleepHistoryModal
          store={sleepStore}
          onClose={() => setIsHistoryOpen(false)}
          onOpenDateInCard={(dateKey) => setSelectedDate(dateKey)}
        />
      )}

      {isExportOpen && sleepStore && (
        <ExportStatementDialog
          origin="sleep"
          initialPreset="last_30"
          initialInclude={{ sleep: true, journal: false, habits: false }}
          initialSleepStore={sleepStore}
          onClose={() => setIsExportOpen(false)}
        />
      )}

      {isFocusModeOpen &&
        sleepStore &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Sleep Focus Mode"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setIsFocusModeOpen(false);
              }
            }}
            className="fixed inset-0 z-[105] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[860px] max-h-[90vh] rounded-2xl bg-white dark:bg-slate-900/95 border border-violet-400/70 dark:border-violet-400/60 ring-1 ring-violet-500/30 shadow-[0_0_40px_-8px_rgba(139,92,246,0.45)] flex flex-col overflow-hidden text-slate-800 dark:text-slate-100"
            >
              {/* Focus Header */}
              <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 flex items-center justify-between gap-3 flex-wrap shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
                    <Moon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold tracking-[-0.02em] text-sm">
                        Focus Mode · Sleep · {formatReadableDate(selectedDate)}
                      </h3>
                      {isLocked ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">
                          <Lock className="w-3 h-3" />
                          Locked
                        </span>
                      ) : (
                        hasUnsavedChanges && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-xs font-semibold">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                            Unsaved
                          </span>
                        )
                      )}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {formatSleepNightSpan(selectedDate)} (wake-up date)
                    </p>
                  </div>
                </div>

                {/* Date Switcher */}
                <div className="flex items-center gap-1 bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-xl px-1.5 py-0.5">
                  <button
                    type="button"
                    onClick={() => setSelectedDate((d) => shiftDateKey(d, -1))}
                    className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
                    title="Previous wake-up day"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedDate(todayKey)}
                    disabled={isToday}
                    className={`px-2 py-0.5 rounded text-xs font-semibold transition ${
                      isToday
                        ? 'bg-violet-50 dark:bg-violet-950/60 text-violet-600 dark:text-violet-300 cursor-default'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200'
                    }`}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedDate((d) => shiftDateKey(d, 1))}
                    className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
                    title="Next wake-up day"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {!isLocked && (
                    <button
                      type="button"
                      disabled={!hasExplicitTimes}
                      onClick={() => setIsSubmitConfirmOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-semibold shadow-sm transition"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Save Today&apos;s Sleep
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsFocusModeOpen(false)}
                    className="p-1.5 rounded-xl hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300 transition"
                    title="Exit Focus Mode (Esc)"
                    aria-label="Close Sleep Focus Mode"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Focus Body */}
              <div className="flex-1 min-h-0 overflow-y-auto nowheel p-5">
                {renderSleepLoggingGrid(true)}
              </div>

              {/* Focus Footer */}
              <div className="px-6 py-3 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 shrink-0">
                <span>All changes sync live with your Sleep card · Esc to close</span>
                <button
                  type="button"
                  onClick={() => setIsFocusModeOpen(false)}
                  className="px-3 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-violet-400 text-xs font-semibold text-slate-700 dark:text-slate-200 transition"
                >
                  Done
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {isSubmitConfirmOpen &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm submit and lock sleep entry"
            onClick={(e) => {
              if (e.target === e.currentTarget) setIsSubmitConfirmOpen(false);
            }}
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-5 max-w-md w-full text-slate-800 dark:text-slate-100"
            >
              <div className="flex items-start gap-3 mb-4">
                <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm">Submit &amp; lock {selectedDate}?</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-300 mt-1 leading-relaxed">
                    Once locked, sleep times, nap, goal, quality, energy ratings, and logged factors for{' '}
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {selectedDate}
                    </span>{' '}
                    become read-only until you choose to unlock this day.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsSubmitConfirmOpen(false)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveEntry(false)}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition"
                >
                  Save Draft Only
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveEntry(true)}
                  className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-md transition flex items-center gap-1.5"
                >
                  <Lock className="w-3.5 h-3.5" />
                  Yes, Submit &amp; Lock
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {isUnlockConfirmOpen &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm unlock sleep entry"
            onClick={(e) => {
              if (e.target === e.currentTarget) setIsUnlockConfirmOpen(false);
            }}
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-5 max-w-md w-full text-slate-800 dark:text-slate-100"
            >
              <div className="flex items-start gap-3 mb-4">
                <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <Unlock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm">Unlock {selectedDate}?</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-300 mt-1 leading-relaxed">
                    Unlocking makes{' '}
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {selectedDate}
                    </span>{' '}
                    editable again so you can update sleep times, quality metrics, energy ratings, or
                    factors.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsUnlockConfirmOpen(false)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleUnlockEntry()}
                  className="px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-md transition flex items-center gap-1.5"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  Yes, Unlock Day
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {isScoreInfoOpen &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="How is this scored"
            onClick={(e) => {
              if (e.target === e.currentTarget) setIsScoreInfoOpen(false);
            }}
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-4 max-w-md w-full text-slate-800 dark:text-slate-100 space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm flex items-center gap-1.5">
                  <HelpCircle className="w-4 h-4 text-violet-500" />
                  How Sleep Score v2 works (0–100)
                </h3>
                <button
                  type="button"
                  onClick={() => setIsScoreInfoOpen(false)}
                  className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Scores are always recomputed dynamically from your logged values. Optional weights
                that you leave blank are redistributed proportionally across active categories instead
                of scoring zero.
              </p>
              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/70">
                  <span>
                    <strong>Duration (base 35)</strong> — 7–9h asleep gets full marks; tapers below 7h
                    and gently above 9.5h
                  </span>
                  <strong className="shrink-0 ml-2">
                    {metrics.scoreBreakdown.durationPts}/{metrics.scoreBreakdown.durationMax}
                  </strong>
                </div>
                <div className="flex justify-between px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/70">
                  <span>
                    <strong>Regularity (base 25)</strong> — bed/wake consistency over last 7 logged
                    days + weekday/weekend social jetlag
                  </span>
                  <strong className="shrink-0 ml-2">
                    {metrics.scoreBreakdown.regularityPts}/{metrics.scoreBreakdown.regularityMax}
                  </strong>
                </div>
                <div className="flex justify-between px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/70">
                  <span>
                    <strong>Sleep quality (base 15)</strong> — fall-asleep latency, awake time /
                    wake-ups, rested rating
                  </span>
                  <strong className="shrink-0 ml-2">
                    {metrics.scoreBreakdown.qualityRedistributed
                      ? 'Redistributed'
                      : `${metrics.scoreBreakdown.qualityPts}/${metrics.scoreBreakdown.qualityMax}`}
                  </strong>
                </div>
                <div className="flex justify-between px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/70">
                  <span>
                    <strong>Wake target (base 10)</strong> — alignment with your optional target wake
                    time
                  </span>
                  <strong className="shrink-0 ml-2">
                    {metrics.scoreBreakdown.wakeTargetRedistributed
                      ? 'Unset (skipped)'
                      : `${metrics.scoreBreakdown.wakeTargetPts}/${metrics.scoreBreakdown.wakeTargetMax}`}
                  </strong>
                </div>
                <div className="flex justify-between px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/70">
                  <span>
                    <strong>Habits (base 10)</strong> — caffeine, screens, late workout, heavy meal,
                    late/long nap
                  </span>
                  <strong className="shrink-0 ml-2">
                    {metrics.scoreBreakdown.habitsPts}/{metrics.scoreBreakdown.habitsMax}
                  </strong>
                </div>
                <div className="flex justify-between px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/70">
                  <span>
                    <strong>Energy (base 5)</strong> — average daytime energy rating
                  </span>
                  <strong className="shrink-0 ml-2">
                    {metrics.scoreBreakdown.energyPts}/{metrics.scoreBreakdown.energyMax}
                  </strong>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
