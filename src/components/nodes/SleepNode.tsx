import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  AlertTriangle,
  BedDouble,
  Check,
  ChevronLeft,
  ChevronRight,
  History,
  Lock,
  Minus,
  Moon,
  Plus,
  RefreshCw,
  Sun,
  Sunrise,
  Sunset,
  Trash2,
  Zap,
} from 'lucide-react';
import type { NodeCallbacks, SleepNodeData } from '../../types/canvas';
import type { SleepConfig, SleepEnergyRatings, SleepEntry, SleepStore } from '../../types/sleep';
import {
  loadSavedSleepDrafts,
  loadSleepStoreAsync,
  persistSleepDrafts,
  saveSleepStoreAsync,
  scheduleSleepSave,
} from '../../services/sleepStorage';
import {
  formatReadableDate,
  getTodayDateKey,
  shiftDateKey,
} from '../../utils/journalAnalytics';
import {
  applyGoalMinutesForward,
  computeSleepCurrentStreak,
  computeSleepEntryMetrics,
  formatDurationMinutes,
  formatSignedDurationMinutes,
  getGoalMinutesForDate,
} from '../../utils/sleepAnalytics';
import { SleepHistoryModal } from '../SleepHistoryModal';

type SleepPropsData = SleepNodeData & NodeCallbacks;

interface SleepDraft {
  sleepAt: string;
  wakeAt: string;
  napEnabled: boolean;
  napStart: string;
  napEnd: string;
  energy: SleepEnergyRatings;
}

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

function entryToDraft(config: SleepConfig, entry?: SleepEntry): SleepDraft {
  return {
    sleepAt: entry?.sleepAt ?? config.defaultSleepAt,
    wakeAt: entry?.wakeAt ?? config.defaultWakeAt,
    napEnabled: entry?.napEnabled ?? false,
    napStart: entry?.napStart ?? config.defaultNapStart,
    napEnd: entry?.napEnd ?? config.defaultNapEnd,
    energy: {
      morning: entry?.energy.morning ?? 6,
      afternoon: entry?.energy.afternoon ?? 5,
      evening: entry?.energy.evening ?? 6,
      night: entry?.energy.night ?? 5,
    },
  };
}

function isSleepDraftDirty(
  config: SleepConfig,
  savedEntry: SleepEntry | undefined,
  draft: SleepDraft | undefined
): boolean {
  if (!draft) return false;
  const baseline = entryToDraft(config, savedEntry);
  return (
    draft.sleepAt !== baseline.sleepAt ||
    draft.wakeAt !== baseline.wakeAt ||
    draft.napEnabled !== baseline.napEnabled ||
    draft.napStart !== baseline.napStart ||
    draft.napEnd !== baseline.napEnd ||
    draft.energy.morning !== baseline.energy.morning ||
    draft.energy.afternoon !== baseline.energy.afternoon ||
    draft.energy.evening !== baseline.energy.evening ||
    draft.energy.night !== baseline.energy.night
  );
}

export const SleepNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = data as unknown as SleepPropsData;
  const [sleepStore, setSleepStore] = useState<SleepStore | null>(null);
  const [loadError, setLoadError] = useState<{ filePath?: string } | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayDateKey());
  const [draftsByDate, setDraftsByDate] = useState<Record<string, SleepDraft>>(() =>
    loadSavedSleepDrafts<Record<string, SleepDraft>>()
  );
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [isSubmitConfirmOpen, setIsSubmitConfirmOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const onToastRef = useRef(nodeData.onToast);

  useEffect(() => {
    onToastRef.current = nodeData.onToast;
  });

  useEffect(() => {
    persistSleepDrafts(draftsByDate);
  }, [draftsByDate]);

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
          if (result.recoveredFrom) {
            onToastRef.current?.(`Recovered sleep logs from ${result.recoveredFrom}`);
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
    if (!isSubmitConfirmOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setIsSubmitConfirmOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isSubmitConfirmOpen]);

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
    ? entryToDraft(fallbackConfig, savedEntry)
    : draftsByDate[selectedDate] ?? entryToDraft(fallbackConfig, savedEntry);

  const hasUnsavedChanges =
    !isLocked && sleepStore
      ? isSleepDraftDirty(sleepStore.config, savedEntry, draftsByDate[selectedDate])
      : false;

  const activeGoalMinutes = sleepStore
    ? getGoalMinutesForDate(sleepStore.config, selectedDate)
    : fallbackConfig.goalMinutes;

  const metrics = computeSleepEntryMetrics(activeDraft, activeGoalMinutes);
  const currentStreak = sleepStore ? computeSleepCurrentStreak(sleepStore, todayKey) : 0;

  const updateCurrentDraft = (updater: (prev: SleepDraft) => SleepDraft) => {
    if (isLocked || !sleepStore) return;
    setDraftsByDate((prev) => {
      const base = prev[selectedDate] ?? entryToDraft(sleepStore.config, savedEntry);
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

  const handleSaveEntry = async (shouldLock: boolean) => {
    if (!sleepStore || isLocked) return;
    const targetDate = selectedDate;

    const nextEntry: SleepEntry = {
      date: targetDate,
      sleepAt: activeDraft.sleepAt,
      wakeAt: activeDraft.wakeAt,
      napEnabled: activeDraft.napEnabled,
      napStart: activeDraft.napStart,
      napEnd: activeDraft.napEnd,
      energy: { ...activeDraft.energy },
      locked: shouldLock,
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
    const ok = await saveSleepStoreAsync(nextStore);
    if (!ok) {
      setSaveState('error');
      nodeData.onToast?.('Error: Failed to save sleep log to disk!');
      return;
    }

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

  // SVG progress ring geometry for 0-100 Score (r = 26)
  const ringRadius = 26;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - metrics.score / 100);
  const ringStrokeClass =
    metrics.score >= 75
      ? 'stroke-emerald-500'
      : metrics.score >= 50
        ? 'stroke-violet-500'
        : 'stroke-amber-500';

  return (
    <div
      className={`group/card bg-white dark:bg-slate-900 border-2 rounded-2xl shadow-xl w-[680px] min-w-[680px] max-w-[680px] h-[420px] min-h-[420px] max-h-[420px] flex flex-col overflow-hidden text-slate-800 dark:text-slate-100 transition-all ${
        selected
          ? 'border-violet-500 ring-2 ring-violet-500/80 shadow-2xl'
          : 'border-slate-200 dark:border-slate-700/80 hover:border-violet-400'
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
          <h3 className="font-semibold tracking-[-0.02em] text-sm leading-tight truncate">
            {nodeData.title || 'Sleep & Energy'}
          </h3>
          {isLocked ? (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold shrink-0"
              title="Submitted and locked — read-only"
            >
              <Lock className="w-2.5 h-2.5" />
              Locked
            </span>
          ) : (
            hasUnsavedChanges && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-[10px] font-semibold shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                Unsaved
              </span>
            )
          )}
          {saveState === 'error' && (
            <span className="px-1.5 py-0.5 rounded-full bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300 text-[10px] font-semibold shrink-0">
              Error
            </span>
          )}
        </div>

        {/* Date Navigator */}
        <div className="nodrag flex items-center gap-1 bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-xl px-1.5 py-0.5">
          <button
            type="button"
            onClick={() => setSelectedDate((d) => shiftDateKey(d, -1))}
            className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
            title="Previous day"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-semibold px-1.5 min-w-[125px] text-center">
            {formatReadableDate(selectedDate)}
          </span>
          <button
            type="button"
            onClick={() => setSelectedDate((d) => shiftDateKey(d, 1))}
            className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
            title="Next day"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setSelectedDate(todayKey)}
            disabled={isToday}
            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold transition ${
              isToday
                ? 'bg-violet-50 dark:bg-violet-950/60 text-violet-600 dark:text-violet-300 cursor-default'
                : 'hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200'
            }`}
          >
            Today
          </button>
        </div>

        <div className="nodrag flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setIsHistoryOpen(true)}
            disabled={!sleepStore}
            className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition disabled:opacity-50"
            title="Sleep History & Report"
          >
            <History className="w-3.5 h-3.5" />
          </button>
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
      <div className="flex-1 min-h-0 p-3 overflow-hidden flex flex-col">
        {loadError ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="max-w-md w-full rounded-xl border-2 border-red-400/60 bg-red-50/70 dark:bg-red-950/30 p-4 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                <div>
                  <h4 className="font-semibold text-xs text-red-700 dark:text-red-300">
                    Unable to Load Sleep Data
                  </h4>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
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
          <div className="flex-1 min-h-0 grid grid-cols-12 gap-3">
            {/* Left Column (6 cols): Sleep Times, Nap, Summary, Save */}
            <div className="col-span-6 min-h-0 flex flex-col gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-2.5">
              {/* Sleep at */}
              <div className="nodrag flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shrink-0">
                <span className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                  <Moon className="w-3.5 h-3.5 text-violet-500" />
                  Sleep at
                </span>
                <input
                  type="time"
                  value={activeDraft.sleepAt}
                  disabled={isLocked}
                  onChange={(e) =>
                    updateCurrentDraft((prev) => ({ ...prev, sleepAt: e.target.value || '00:00' }))
                  }
                  className="bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-0.5 text-xs font-semibold outline-none disabled:opacity-75"
                />
              </div>

              {/* Wake up at */}
              <div className="nodrag flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shrink-0">
                <span className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                  Wake up at
                </span>
                <input
                  type="time"
                  value={activeDraft.wakeAt}
                  disabled={isLocked}
                  onChange={(e) =>
                    updateCurrentDraft((prev) => ({ ...prev, wakeAt: e.target.value || '07:00' }))
                  }
                  className="bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-0.5 text-xs font-semibold outline-none disabled:opacity-75"
                />
              </div>

              {/* Nap (Afternoon) */}
              <div className="nodrag flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shrink-0">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-200 shrink-0">
                  Nap
                </span>
                <div className="flex items-center gap-1 min-w-0">
                  <input
                    type="time"
                    value={activeDraft.napStart}
                    disabled={isLocked || !activeDraft.napEnabled}
                    onChange={(e) =>
                      updateCurrentDraft((prev) => ({ ...prev, napStart: e.target.value || '13:00' }))
                    }
                    className="w-[74px] bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-1 py-0.5 text-[11px] font-semibold outline-none disabled:opacity-45"
                  />
                  <span className="text-[11px] text-slate-400">–</span>
                  <input
                    type="time"
                    value={activeDraft.napEnd}
                    disabled={isLocked || !activeDraft.napEnabled}
                    onChange={(e) =>
                      updateCurrentDraft((prev) => ({ ...prev, napEnd: e.target.value || '13:45' }))
                    }
                    className="w-[74px] bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-1 py-0.5 text-[11px] font-semibold outline-none disabled:opacity-45"
                  />
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={activeDraft.napEnabled}
                  aria-label="Toggle afternoon nap"
                  disabled={isLocked}
                  onClick={() =>
                    updateCurrentDraft((prev) => ({ ...prev, napEnabled: !prev.napEnabled }))
                  }
                  className={`w-9 h-5 rounded-full p-0.5 transition flex items-center shrink-0 disabled:opacity-65 ${
                    activeDraft.napEnabled ? 'bg-emerald-500 justify-end' : 'bg-slate-300 dark:bg-slate-700 justify-start'
                  }`}
                >
                  <span className="w-4 h-4 rounded-full bg-white shadow-sm block" />
                </button>
              </div>

              {/* Sleep Summary (Total / Goal / Deficit) */}
              <div className="flex-1 min-h-0 flex flex-col justify-center rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-3 py-2">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1">
                    <BedDouble className="w-3.5 h-3.5 text-violet-500" />
                    Sleep Summary
                  </span>
                  {activeDraft.napEnabled && (
                    <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                      incl. {formatDurationMinutes(metrics.napMinutes)} nap
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 text-center items-center">
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white leading-tight">
                      {formatDurationMinutes(metrics.totalMinutes)}
                    </p>
                    <p className="text-[10px] font-medium text-slate-500 dark:text-slate-300">
                      Total
                    </p>
                  </div>

                  <div>
                    <div className="flex items-center justify-center gap-1">
                      {!isLocked && (
                        <button
                          type="button"
                          onClick={() => handleAdjustGoal(-15)}
                          className="nodrag p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                          title="Decrease sleep goal by 15m (from today forward)"
                        >
                          <Minus className="w-2.5 h-2.5" />
                        </button>
                      )}
                      <p className="text-sm font-bold text-slate-900 dark:text-white leading-tight">
                        {formatDurationMinutes(metrics.goalMinutes)}
                      </p>
                      {!isLocked && (
                        <button
                          type="button"
                          onClick={() => handleAdjustGoal(15)}
                          className="nodrag p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                          title="Increase sleep goal by 15m (from today forward)"
                        >
                          <Plus className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </div>
                    <p className="text-[10px] font-medium text-slate-500 dark:text-slate-300">
                      Goal
                    </p>
                  </div>

                  <div>
                    <p
                      className={`text-sm font-bold leading-tight ${
                        metrics.deficitMinutes < 0
                          ? 'text-rose-500'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {formatSignedDurationMinutes(metrics.deficitMinutes)}
                    </p>
                    <p className="text-[10px] font-medium text-slate-500 dark:text-slate-300">
                      {metrics.deficitMinutes < 0 ? 'Deficit' : 'Surplus'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Save / Submit Button or Locked Pill */}
              {isLocked ? (
                <div className="h-8 shrink-0 flex items-center justify-center gap-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold">
                  <Lock className="w-3.5 h-3.5" />
                  Submitted &amp; Locked
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsSubmitConfirmOpen(true)}
                  className="nodrag h-8 shrink-0 w-full flex items-center justify-center gap-1.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold shadow-sm transition"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Save Today&apos;s Sleep</span>
                </button>
              )}
            </div>

            {/* Right Column (6 cols): Energy Level (0-10) + Today's Score */}
            <div className="col-span-6 min-h-0 flex flex-col gap-2.5">
              {/* Energy Level (0 - 10) */}
              <div className="flex-1 min-h-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-2.5 flex flex-col justify-between">
                <h4 className="font-semibold tracking-[-0.02em] text-xs flex items-center gap-1.5 shrink-0">
                  <Zap className="w-3.5 h-3.5 text-amber-400" />
                  Energy Level (0 - 10)
                </h4>

                <div className="space-y-2 my-auto">
                  {ENERGY_SLOTS.map(({ key, label, icon: Icon, iconColor }) => {
                    const value = activeDraft.energy[key];
                    const barColor = getBarColorClass(value, key);
                    return (
                      <div key={key} className="nodrag flex items-center gap-2">
                        <div className="flex items-center gap-1.5 w-[82px] shrink-0">
                          <Icon className={`w-3.5 h-3.5 ${iconColor} shrink-0`} />
                          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200">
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

                        <span className="w-10 text-center text-[11px] font-semibold px-1 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shrink-0">
                          {value}/10
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Today's Score */}
              <div className="h-[118px] shrink-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-2.5 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2 shrink-0">
                  <h4 className="font-semibold tracking-[-0.02em] text-xs flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 text-amber-400" />
                    Today&apos;s Score
                  </h4>
                  <span className="text-[10px] font-medium text-slate-500 dark:text-slate-300">
                    Streak: {currentStreak}d
                  </span>
                </div>

                <div className="flex items-center gap-3 my-auto">
                  <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
                    <svg className="w-16 h-16 -rotate-90" viewBox="0 0 64 64">
                      <circle
                        cx="32"
                        cy="32"
                        r={ringRadius}
                        fill="none"
                        strokeWidth="6"
                        className="stroke-slate-200 dark:stroke-slate-800"
                      />
                      <circle
                        cx="32"
                        cy="32"
                        r={ringRadius}
                        fill="none"
                        strokeWidth="6"
                        strokeLinecap="round"
                        strokeDasharray={ringCircumference}
                        strokeDashoffset={ringDashOffset}
                        className={`${ringStrokeClass} transition-all duration-300`}
                      />
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        {metrics.score}
                      </span>
                      <span className="text-[9px] font-medium text-slate-500 dark:text-slate-300">
                        /100
                      </span>
                    </div>
                  </div>

                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center justify-between px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-[11px]">
                      <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                        <BedDouble className="w-3.5 h-3.5 text-violet-500" />
                        Sleep
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {formatDurationMinutes(metrics.totalMinutes)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-[11px]">
                      <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                        <Zap className="w-3.5 h-3.5 text-amber-400" />
                        Avg. Energy
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {metrics.avgEnergy}/10
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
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
                    Once locked, sleep times, nap, goal, and energy ratings for{' '}
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {selectedDate}
                    </span>{' '}
                    cannot be edited again.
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
    </div>
  );
};
