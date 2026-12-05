import React, { useEffect, useMemo, useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  AlertTriangle,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  Flame,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react';
import {
  acceptDsaRecoveryAsync,
  loadDsaStoreAsync,
  saveDsaStoreDetailedAsync,
  scheduleDsaSave,
} from '../../services/dsaStorage';
import type { DsaNodeData, NodeCallbacks } from '../../types/canvas';
import {
  createEmptyDsaProblemEntry,
  type DsaProblemEntry,
  type DsaStore,
} from '../../types/dsa';
import {
  formatReadableDate,
  getTodayDateKey,
  shiftDateKey,
} from '../../utils/journalAnalytics';

export const DsaNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = data as DsaNodeData & NodeCallbacks;
  const todayKey = getTodayDateKey();

  const [selectedDate, setSelectedDate] = useState<string>(todayKey);
  const [dsaStore, setDsaStore] = useState<DsaStore | null>(null);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [loadError, setLoadError] = useState<{ filePath?: string } | null>(null);
  const [recoveredInfo, setRecoveredInfo] = useState<{ file: string; date?: string } | null>(null);
  const [pendingConflictStore, setPendingConflictStore] = useState<DsaStore | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error' | 'conflict'>(
    'idle'
  );

  useEffect(() => {
    let cancelled = false;
    const loadData = async () => {
      try {
        const result = await loadDsaStoreAsync();
        if (cancelled) return;
        if ('error' in result && result.error) {
          setLoadError({ filePath: result.filePath });
          return;
        }
        if ('store' in result) {
          setLoadError(null);
          setDsaStore(result.store);
          setSaveState('saved');
          if (result.recoveredFrom) {
            setRecoveredInfo({
              file: result.recoveredFrom,
              date: result.recoveredDate,
            });
          } else {
            setRecoveredInfo(null);
          }
        }
      } catch {
        if (!cancelled) setLoadError({});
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

  const dayEntries = useMemo(
    () => dsaStore?.entries[selectedDate] ?? [],
    [dsaStore, selectedDate]
  );

  const selectedEntry: DsaProblemEntry | null = useMemo(() => {
    if (dayEntries.length === 0) return null;
    if (selectedEntryId) {
      const match = dayEntries.find((e) => e.id === selectedEntryId);
      if (match) return match;
    }
    return dayEntries[0];
  }, [dayEntries, selectedEntryId]);

  const commitStoreUpdate = (updater: (prev: DsaStore) => DsaStore) => {
    setDsaStore((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      scheduleDsaSave(next, (status) => {
        if (status === 'conflict') {
          setPendingConflictStore(next);
        } else if (status === 'saved') {
          setPendingConflictStore(null);
        }
        setSaveState(status);
      });
      return next;
    });
  };

  const handleAddProblem = () => {
    if (!dsaStore) return;
    const newEntry = createEmptyDsaProblemEntry(selectedDate);
    commitStoreUpdate((prev) => ({
      ...prev,
      entries: {
        ...prev.entries,
        [selectedDate]: [...(prev.entries[selectedDate] ?? []), newEntry],
      },
    }));
    setSelectedEntryId(newEntry.id);
    nodeData.onActivity?.(`Added DSA problem on ${selectedDate}`, id);
  };

  const totalSavedProblems = useMemo(() => {
    if (!dsaStore) return 0;
    return Object.values(dsaStore.entries).reduce((sum, list) => sum + list.length, 0);
  }, [dsaStore]);

  const todaySummary = useMemo(() => {
    const count = dayEntries.length;
    const totalMinutes = dayEntries.reduce((sum, e) => sum + (e.minutes ?? 0), 0);
    const confValues = dayEntries
      .map((e) => e.confidence)
      .filter((c): c is NonNullable<DsaProblemEntry['confidence']> => c !== undefined);
    const avgConfidence =
      confValues.length > 0
        ? (confValues.reduce((s, c) => s + c, 0) / confValues.length).toFixed(1)
        : null;
    return { count, totalMinutes, avgConfidence };
  }, [dayEntries]);

  const isToday = selectedDate === todayKey;

  const chipLabel = (entry: DsaProblemEntry) => {
    const prefix = entry.lcNumber !== undefined ? `#${entry.lcNumber} ` : '';
    const name = entry.title.trim() || 'Untitled problem';
    return `${prefix}${name}`;
  };

  return (
    <div
      className={`group/card bg-white dark:bg-slate-900 border-2 rounded-2xl shadow-xl w-[1000px] min-w-[1000px] max-w-[1000px] h-[720px] min-h-[720px] max-h-[720px] flex flex-col overflow-hidden text-slate-800 dark:text-slate-100 transition-all ${
        selected
          ? 'border-amber-500 ring-2 ring-amber-500/80 shadow-2xl'
          : 'border-slate-200 dark:border-slate-700/80 hover:border-amber-400'
      }`}
    >
      <Handle
        type="target"
        position={Position.Top}
        className={`!w-2.5 !h-2.5 !bg-amber-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />

      {/* Top Header + Date Navigator + Save Indicator */}
      <div className="flex items-center justify-between gap-4 px-5 py-3 border-b border-slate-100 dark:border-slate-800 shrink-0 bg-slate-50/80 dark:bg-slate-900/95">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Code2 className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="font-semibold tracking-[-0.02em] text-base leading-tight">
                {nodeData.title || 'DSA Journal'}
              </h3>
              {saveState === 'error' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300 text-[11px] font-semibold">
                  Save Error
                </span>
              ) : saveState === 'saving' ? (
                <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  Saving...
                </span>
              ) : saveState === 'saved' ? (
                <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                  Saved
                </span>
              ) : null}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-300">
              {dsaStore
                ? `${totalSavedProblems} saved ${totalSavedProblems === 1 ? 'problem' : 'problems'}`
                : 'Personal offline DSA tracker'}
            </p>
          </div>
        </div>

        {/* Date Navigator */}
        <div className="nodrag flex items-center gap-1.5 bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-xl px-2 py-1 shadow-xs">
          <button
            type="button"
            onClick={() => {
              setSelectedDate(shiftDateKey(selectedDate, -1));
              setSelectedEntryId(null);
            }}
            className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
            title="Previous day"
            aria-label="Previous day"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-1.5 px-2 min-w-[175px] justify-center">
            <Calendar className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span className="text-xs font-semibold tracking-tight">
              {formatReadableDate(selectedDate)}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              setSelectedDate(shiftDateKey(selectedDate, 1));
              setSelectedEntryId(null);
            }}
            className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
            title="Next day"
            aria-label="Next day"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <div className="w-[1px] h-4 bg-slate-200 dark:bg-slate-700 mx-0.5" />

          <button
            type="button"
            onClick={() => {
              setSelectedDate(todayKey);
              setSelectedEntryId(null);
            }}
            disabled={isToday}
            className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition ${
              isToday
                ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-300 cursor-default'
                : 'hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200'
            }`}
          >
            Today
          </button>
        </div>

        {/* Delete Card (Layout only) */}
        <div className="nodrag flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => nodeData.onDelete?.(id)}
            className="p-1.5 hover:bg-red-500/10 text-red-500 rounded-lg transition"
            title="Remove DSA card (problems stay saved)"
            aria-label="Remove DSA card"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Body */}
      <div className="flex-1 min-h-0 p-4 overflow-hidden flex flex-col">
        {saveState === 'conflict' && dsaStore && (
          <div className="nodrag mb-2.5 shrink-0 rounded-xl border border-red-400/80 bg-red-50/90 dark:bg-red-950/60 px-3 py-2 flex items-center justify-between gap-2 text-xs text-red-900 dark:text-red-100">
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
                className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-red-300 dark:border-red-700 text-[11px] font-semibold transition"
              >
                Reload
              </button>
              <button
                type="button"
                onClick={() => {
                  void (async () => {
                    const target = pendingConflictStore ?? dsaStore;
                    const res = await saveDsaStoreDetailedAsync(target, { force: true });
                    if (res.ok) {
                      setDsaStore(target);
                      setPendingConflictStore(null);
                      setSaveState('saved');
                      nodeData.onToast?.('Overwrote disk DSA data with current changes.');
                    } else {
                      setSaveState('error');
                    }
                  })();
                }}
                className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold transition"
              >
                Overwrite
              </button>
            </div>
          </div>
        )}

        {recoveredInfo && dsaStore && (
          <div className="nodrag mb-2.5 shrink-0 rounded-xl border border-amber-400/70 bg-amber-50/90 dark:bg-amber-950/60 px-3 py-2 flex items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-100">
            <span className="truncate">
              <strong>Recovered from backup, not saved yet:</strong> {recoveredInfo.file}
              {recoveredInfo.date ? ` (${new Date(recoveredInfo.date).toLocaleString()})` : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                void (async () => {
                  const ok = await acceptDsaRecoveryAsync(dsaStore);
                  if (ok) {
                    setRecoveredInfo(null);
                    setSaveState('saved');
                    nodeData.onToast?.('Recovered DSA log confirmed and saved.');
                  } else {
                    setSaveState('error');
                  }
                })();
              }}
              className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold shrink-0 transition"
            >
              Continue with recovered data
            </button>
          </div>
        )}

        {loadError ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="max-w-md w-full rounded-2xl border-2 border-red-400/60 dark:border-red-500/50 bg-red-50/70 dark:bg-red-950/30 p-5 space-y-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                <div>
                  <h4 className="font-semibold text-sm text-red-700 dark:text-red-300">
                    Unable to Load DSA File
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                    UR_SPACE refused to overwrite your DSA logs because the file and backups could not be parsed cleanly.
                  </p>
                </div>
              </div>
              {loadError.filePath && (
                <p className="text-[11px] font-mono bg-white/80 dark:bg-slate-900 p-2 rounded-lg border border-slate-200 dark:border-slate-700 break-all select-text">
                  {loadError.filePath}
                </p>
              )}
              <button
                type="button"
                onClick={() => setReloadTick((t) => t + 1)}
                className="nodrag inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Load
              </button>
            </div>
          </div>
        ) : !dsaStore ? (
          <div className="flex-1 flex items-center justify-center text-xs font-medium text-slate-500 dark:text-slate-300">
            Loading DSA journal...
          </div>
        ) : (
          <div className="flex-1 min-h-0 grid grid-cols-12 gap-3.5">
            {/* Left Column (8 cols): Problem chips + Selected Problem Editor */}
            <section className="col-span-8 min-h-0 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5">
              {/* Day Problem Chips */}
              <div className="nodrag flex items-center gap-1.5 flex-wrap pb-2.5 mb-2.5 border-b border-slate-200/70 dark:border-slate-800 shrink-0">
                {dayEntries.map((entry) => {
                  const isActive = selectedEntry?.id === entry.id;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => setSelectedEntryId(entry.id)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition max-w-[200px] truncate ${
                        isActive
                          ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-amber-400'
                      }`}
                      title={chipLabel(entry)}
                    >
                      {chipLabel(entry)}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={handleAddProblem}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border border-dashed border-amber-500/60 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add problem
                </button>
              </div>

              {/* Editor Panel (Scrollable internally) */}
              <div className="nodrag flex-1 min-h-0 overflow-y-auto pr-1">
                {!selectedEntry ? (
                  <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-2.5">
                    <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                      <Code2 className="w-5 h-5" />
                    </div>
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      No DSA problems logged for {formatReadableDate(selectedDate)}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs">
                      Click &ldquo;+ Add problem&rdquo; to log a first solve or revision entry with audio analysis.
                    </p>
                    <button
                      type="button"
                      onClick={handleAddProblem}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-xs transition"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add problem
                    </button>
                  </div>
                ) : (
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        {chipLabel(selectedEntry)}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {selectedEntry.attemptType === 'revision' ? 'Revision' : 'First solve'}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Right Column (4 cols): Today Summary + Phase 2 Placeholders */}
            <div className="nodrag col-span-4 min-h-0 overflow-y-auto space-y-3 pr-0.5">
              {/* Today Summary */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5 space-y-2.5">
                <h4 className="font-semibold tracking-[-0.02em] text-sm flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-amber-500" />
                  Today Summary
                </h4>
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-2 text-center">
                    <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                      Problems
                    </p>
                    <p className="text-sm font-bold text-slate-800 dark:text-slate-100 mt-0.5">
                      {todaySummary.count}
                    </p>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-2 text-center">
                    <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-center gap-0.5">
                      <Clock className="w-2.5 h-2.5" /> Minutes
                    </p>
                    <p className="text-sm font-bold text-slate-800 dark:text-slate-100 mt-0.5">
                      {todaySummary.totalMinutes}
                    </p>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-2 text-center">
                    <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                      Avg Conf.
                    </p>
                    <p className="text-sm font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                      {todaySummary.avgConfidence ?? '—'}
                    </p>
                  </div>
                </div>
              </section>

              {/* Phase 2 Placeholders */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="font-semibold tracking-[-0.02em] text-xs flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                    <RotateCcw className="w-3.5 h-3.5 text-sky-500" />
                    Due for revision
                  </h4>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400 font-medium">
                    Phase 2
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Spaced repetition queue ({dsaStore.config.reviewIntervals.join(', ')}d intervals) coming in Phase 2.
                </p>
              </section>

              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="font-semibold tracking-[-0.02em] text-xs flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                    <Target className="w-3.5 h-3.5 text-rose-500" />
                    Weak topics
                  </h4>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400 font-medium">
                    Phase 2
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Topic accuracy, mistake frequency, and drill focus coming in Phase 2.
                </p>
              </section>

              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="font-semibold tracking-[-0.02em] text-xs flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                    <Flame className="w-3.5 h-3.5 text-emerald-500" />
                    Streak &amp; goal
                  </h4>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400 font-medium">
                    Phase 2
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Weekly goal: {dsaStore.config.weeklyGoal} problems/week. Streak &amp; weekly velocity coming in Phase 2.
                </p>
              </section>
            </div>
          </div>
        )}
      </div>

      <Handle
        type="source"
        position={Position.Bottom}
        className={`!w-2.5 !h-2.5 !bg-amber-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />
    </div>
  );
};
