import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Handle, NodeResizer, Position, useReactFlow, type NodeProps } from '@xyflow/react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Download,
  GripVertical,
  History,
  Lock,
  Plus,
  Settings2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { DailyChecklistNodeData, HabitItem, NodeCallbacks } from '../../types/canvas';
import {
  ALL_WEEKDAYS,
  type AutoLink,
  type AutoLinkKind,
  type DailyChecklistStore,
} from '../../types/dailyChecklist';
import {
  acceptDailyChecklistRecoveryAsync,
  DAILY_CHECKLIST_UPDATED_EVENT,
  loadDailyChecklistStoreAsync,
  saveDailyChecklistStoreAsync,
  scheduleDailyChecklistSave,
} from '../../services/dailyChecklistStorage';
import { getCachedJournalStore, loadJournalStoreAsync } from '../../services/journalStorage';
import { getCachedSleepStore, loadSleepStoreAsync } from '../../services/sleepStorage';
import { getCachedDsaStore, loadDsaStoreAsync } from '../../services/dsaStorage';
import {
  getCachedWorkspaceStore,
  loadWorkspaceStoreAsync,
  SOURCE_STORES_UPDATED_EVENT,
} from '../../services/storage';
import {
  addOneOffTask,
  addTemplateTask,
  AUTO_LINK_OPTIONS,
  deleteOneOffTask,
  ensureDay,
  evaluateDayInStore,
  extractHabitItemsFromInput,
  formatChecklistHeadingDate,
  getEffectiveDateKey,
  removeTemplateTask,
  renameTemplateTask,
  reorderTemplateTasks,
  ROUTINE_PRESETS,
  shiftDateKey,
  toggleDayTask,
  updateChecklistSettings,
  updateTemplateTaskLinks,
  updateTemplateTaskWeekdays,
} from '../../utils/dailyChecklistLogic';
import { useNodeCtrlWheelZoom, useZoomToCard } from '../../utils/canvasWheelZoom';
import { CardPositionLockButton, LOCKED_CARD_RING_CLASS } from './CardPositionLockButton';
import { DailyChecklistHistoryModal } from '../DailyChecklistHistoryModal';
import { ExportStatementDialog } from '../ExportStatementDialog';

type DailyChecklistCardData = DailyChecklistNodeData & NodeCallbacks;

const WEEKDAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export const DailyChecklistNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const handleCtrlWheelZoom = useNodeCtrlWheelZoom();
  const handleZoomToCard = useZoomToCard(id);
  const { getNodes } = useReactFlow();
  const nodeData = data as unknown as DailyChecklistCardData;
  const positionLocked = Boolean(nodeData.positionLocked);

  const [store, setStore] = useState<DailyChecklistStore | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [recoveredInfo, setRecoveredInfo] = useState<{ from: string; date?: string } | null>(null);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'error' | 'conflict'>('saved');
  const [todayKey, setTodayKey] = useState<string>(() => getEffectiveDateKey(new Date(), 0));
  const [activeDate, setActiveDate] = useState<string>(() => getEffectiveDateKey(new Date(), 0));
  const [unlockedPastDate, setUnlockedPastDate] = useState<string | null>(null);
  const [editingRoutine, setEditingRoutine] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [newOneOffText, setNewOneOffText] = useState('');
  const [newRoutineText, setNewRoutineText] = useState('');
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const storeRef = useRef<DailyChecklistStore | null>(null);
  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  const persistStore = useCallback((nextStore: DailyChecklistStore) => {
    setStore(nextStore);
    storeRef.current = nextStore;
    scheduleDailyChecklistSave(nextStore, (status) => {
      setSaveStatus(status);
    });
  }, []);

  const runEnsureToday = useCallback(
    (sourceStore: DailyChecklistStore, persistIfCreated: boolean) => {
      const res = ensureDay(sourceStore, undefined, new Date());
      setTodayKey((prev) => (prev === res.dateKey ? prev : res.dateKey));
      setActiveDate((prev) => (prev === res.dateKey ? prev : res.dateKey));
      if (res.created) {
        if (persistIfCreated) {
          persistStore(res.store);
        } else {
          setStore(res.store);
          storeRef.current = res.store;
        }
      }
      return res;
    },
    [persistStore]
  );

  const runAutoEvaluateRef = useRef<((targetStore?: DailyChecklistStore, immediateSave?: boolean) => Promise<void>) | null>(null);

  const readSourceSnapshotsReadOnly = useCallback(async () => {
    let journal = getCachedJournalStore();
    if (!journal) {
      const res = await loadJournalStoreAsync();
      if ('store' in res) journal = res.store;
    }

    let sleep = getCachedSleepStore();
    if (!sleep) {
      const res = await loadSleepStoreAsync();
      if ('store' in res) sleep = res.store;
    }

    let dsa = getCachedDsaStore();
    if (!dsa) {
      const res = await loadDsaStoreAsync();
      if ('store' in res) dsa = res.store;
    }

    const activeHabitItems: HabitItem[] = [];
    for (const node of getNodes()) {
      if (node.type !== 'habit') continue;
      const d = (node.data || {}) as Record<string, unknown>;
      if (Array.isArray(d.habits)) {
        activeHabitItems.push(...(d.habits as HabitItem[]));
      }
    }

    let habitInput: HabitItem[] | ReturnType<typeof extractHabitItemsFromInput> = activeHabitItems;
    if (habitInput.length === 0) {
      let wsStore = getCachedWorkspaceStore();
      if (!wsStore) {
        const res = await loadWorkspaceStoreAsync();
        if ('store' in res) wsStore = res.store;
      }
      habitInput = extractHabitItemsFromInput(wsStore);
    }

    return { journal, sleep, habitInput, dsa };
  }, [getNodes]);

  const evaluateTodayLinks = useCallback(
    async (explicitStore?: DailyChecklistStore, immediateSave = false) => {
      const current = explicitStore ?? storeRef.current;
      if (!current || recoveredInfo) return;
      const hasAnyLinks = current.template.some((t) => t.links.length > 0);
      if (!hasAnyLinks) return;

      const currentTodayKey = getEffectiveDateKey(new Date(), current.settings.dayStartHour);
      const { journal, sleep, habitInput, dsa } = await readSourceSnapshotsReadOnly();
      const latest = storeRef.current ?? current;
      const res = evaluateDayInStore(latest, currentTodayKey, journal, sleep, habitInput, dsa);
      if (!res.changed) return;

      if (immediateSave) {
        setStore(res.store);
        storeRef.current = res.store;
        await saveDailyChecklistStoreAsync(res.store);
      } else {
        persistStore(res.store);
      }
    },
    [persistStore, readSourceSnapshotsReadOnly, recoveredInfo]
  );

  useEffect(() => {
    runAutoEvaluateRef.current = evaluateTodayLinks;
  }, [evaluateTodayLinks]);

  useEffect(() => {
    let cancelled = false;
    const loadInitial = async () => {
      const res = await loadDailyChecklistStoreAsync();
      if (cancelled) return;
      if ('error' in res) {
        setLoadError(
          res.message ||
            `Could not load dailyChecklist.json${res.filePath ? ` (${res.filePath})` : ''}.`
        );
        return;
      }
      setLoadError(null);
      if (res.recoveredFrom) {
        setRecoveredInfo({ from: res.recoveredFrom, date: res.recoveredDate });
        const ensured = ensureDay(res.store, undefined, new Date());
        setStore(ensured.store);
        storeRef.current = ensured.store;
        setTodayKey(ensured.dateKey);
        setActiveDate(ensured.dateKey);
        return;
      }
      setRecoveredInfo(null);
      const ensured = ensureDay(res.store, undefined, new Date());
      setStore(ensured.store);
      storeRef.current = ensured.store;
      setTodayKey(ensured.dateKey);
      setActiveDate(ensured.dateKey);
      if (ensured.created) {
        await saveDailyChecklistStoreAsync(ensured.store);
      }
      await runAutoEvaluateRef.current?.(ensured.store, true);
    };

    void loadInitial();
    const handleImported = () => {
      void loadInitial();
    };
    const handleExternalUpdate = () => {
      // Handled when store reload is needed
    };
    window.addEventListener('ur-space:stores-imported', handleImported);
    window.addEventListener(DAILY_CHECKLIST_UPDATED_EVENT, handleExternalUpdate);
    return () => {
      cancelled = true;
      window.removeEventListener('ur-space:stores-imported', handleImported);
      window.removeEventListener(DAILY_CHECKLIST_UPDATED_EVENT, handleExternalUpdate);
    };
  }, []);

  useEffect(() => {
    const checkRollover = () => {
      const current = storeRef.current;
      if (!current || recoveredInfo) return;
      const nextToday = getEffectiveDateKey(new Date(), current.settings.dayStartHour);
      setTodayKey((prev) => (prev === nextToday ? prev : nextToday));
      if (!current.days[nextToday]) {
        const res = runEnsureToday(current, true);
        void runAutoEvaluateRef.current?.(res.store, false);
      }
    };
    const handleFocus = () => {
      checkRollover();
      void runAutoEvaluateRef.current?.();
    };
    const handleSourceStoreUpdate = () => {
      void runAutoEvaluateRef.current?.();
    };
    window.addEventListener('focus', handleFocus);
    window.addEventListener(SOURCE_STORES_UPDATED_EVENT, handleSourceStoreUpdate);

    const rolloverTimer = window.setInterval(checkRollover, 60_000);
    const evalTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void runAutoEvaluateRef.current?.();
    }, 30_000);

    return () => {
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener(SOURCE_STORES_UPDATED_EVENT, handleSourceStoreUpdate);
      window.clearInterval(rolloverTimer);
      window.clearInterval(evalTimer);
    };
  }, [recoveredInfo, runEnsureToday]);

  const isViewingToday = activeDate === todayKey;
  const currentDay = store?.days[activeDate];
  const tasks = currentDay?.tasks ?? [];
  const doneCount = tasks.filter((t) => t.done).length;
  const progressPct = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;
  const isReadOnlyPast = !isViewingToday && unlockedPastDate !== activeDate;
  const canEditViewedDay = Boolean(currentDay) && !isReadOnlyPast;

  const navigateToDate = (nextDate: string) => {
    setUnlockedPastDate(null);
    setActiveDate(nextDate > todayKey ? todayKey : nextDate);
  };

  const handleToggleTask = (taskId: string) => {
    if (!store || !canEditViewedDay) return;
    const prevTask = currentDay?.tasks.find((t) => t.id === taskId);
    const next = toggleDayTask(store, activeDate, taskId);
    persistStore(next);
    if (prevTask && !prevTask.done) {
      nodeData.onActivity?.(`Checked off "${prevTask.text}"`, id);
    }
  };

  const handleAddOneOff = (e: React.FormEvent) => {
    e.preventDefault();
    if (!store || !canEditViewedDay) return;
    const trimmed = newOneOffText.trim();
    if (!trimmed) return;
    const next = addOneOffTask(store, activeDate, trimmed);
    setNewOneOffText('');
    persistStore(next);
    nodeData.onActivity?.(`Added daily task "${trimmed}"`, id);
  };

  const handleDeleteOneOff = (taskId: string) => {
    if (!store || !canEditViewedDay) return;
    persistStore(deleteOneOffTask(store, activeDate, taskId));
  };

  const handleAddTemplate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!store) return;
    const trimmed = newRoutineText.trim();
    if (!trimmed) return;
    const ensured = ensureDay(store, todayKey, new Date()).store;
    const next = addTemplateTask(ensured, trimmed, todayKey, ALL_WEEKDAYS, []);
    setNewRoutineText('');
    persistStore(next);
    nodeData.onActivity?.(`Added routine task: "${trimmed}"`, id);
  };

  const handleAddPreset = (preset: (typeof ROUTINE_PRESETS)[number]) => {
    if (!store) return;
    const ensured = ensureDay(store, todayKey, new Date()).store;
    const next = addTemplateTask(ensured, preset.text, todayKey, ALL_WEEKDAYS, preset.links);
    persistStore(next);
    void evaluateTodayLinks(next);
    nodeData.onActivity?.(`Added routine preset: "${preset.text}"`, id);
  };

  const handleToggleWeekday = (templateId: string, dayIdx: number) => {
    if (!store) return;
    const tpl = store.template.find((t) => t.id === templateId);
    if (!tpl) return;
    const exists = tpl.weekdays.includes(dayIdx);
    const nextWeekdays = exists
      ? tpl.weekdays.filter((d) => d !== dayIdx)
      : [...tpl.weekdays, dayIdx];
    const next = updateTemplateTaskWeekdays(store, templateId, nextWeekdays, todayKey);
    persistStore(next);
  };

  const handleAddLink = (templateId: string, kind: AutoLinkKind) => {
    if (!store) return;
    const tpl = store.template.find((t) => t.id === templateId);
    if (!tpl) return;
    if (tpl.links.some((l) => l.kind === kind)) return;
    const meta = AUTO_LINK_OPTIONS.find((o) => o.kind === kind);
    const newLink: AutoLink = meta?.hasMin
      ? { kind, min: meta.defaultMin ?? 1 }
      : { kind };
    const next = updateTemplateTaskLinks(store, templateId, [...tpl.links, newLink]);
    persistStore(next);
    void evaluateTodayLinks(next);
  };

  const handleUpdateLinkMin = (templateId: string, kind: AutoLinkKind, rawValue: string) => {
    if (!store) return;
    const tpl = store.template.find((t) => t.id === templateId);
    if (!tpl) return;
    const parsed = Number(rawValue);
    const clamped =
      kind === 'habitsPercent'
        ? Math.max(1, Math.min(100, Number.isFinite(parsed) ? Math.round(parsed) : 80))
        : Math.max(1, Number.isFinite(parsed) ? Math.round(parsed) : 1);
    const next = updateTemplateTaskLinks(
      store,
      templateId,
      tpl.links.map((l) => (l.kind === kind ? { ...l, min: clamped } : l))
    );
    persistStore(next);
  };

  const handleRemoveLink = (templateId: string, kind: AutoLinkKind) => {
    if (!store) return;
    const tpl = store.template.find((t) => t.id === templateId);
    if (!tpl) return;
    const next = updateTemplateTaskLinks(
      store,
      templateId,
      tpl.links.filter((l) => l.kind !== kind)
    );
    persistStore(next);
  };

  return (
    <div
      onWheelCapture={handleCtrlWheelZoom}
      className={`group/card bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-700/80 rounded-2xl shadow-xl p-4 w-full h-full min-w-[290px] min-h-[320px] flex flex-col text-slate-800 dark:text-slate-100 transition-all ${
        selected ? 'ring-2 ring-indigo-500/80 shadow-2xl' : positionLocked ? LOCKED_CARD_RING_CLASS : ''
      }`}
    >
      <NodeResizer
        minWidth={290}
        minHeight={320}
        isVisible={selected && !positionLocked}
        lineClassName="!border-indigo-400 !border-dashed"
        handleClassName="!w-3 !h-3 !bg-white !border-2 !border-indigo-600 !rounded-full shadow-md"
      />

      <Handle
        type="target"
        position={Position.Top}
        className={`!w-2.5 !h-2.5 !bg-indigo-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />

      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800 mb-2 shrink-0">
        <div
          onDoubleClick={handleZoomToCard}
          title="Double-click to zoom canvas to this card"
          className="nodrag cursor-default font-semibold tracking-[-0.02em] text-sm truncate mr-2"
        >
          {editingRoutine ? 'Edit Routine' : `Checklist for ${formatChecklistHeadingDate(activeDate)}`}
        </div>
        <div className="nodrag flex items-center gap-0.5 shrink-0">
          {saveStatus === 'saving' && (
            <span className="text-[11px] text-slate-400 dark:text-slate-300 mr-1">Saving</span>
          )}
          <button
            type="button"
            onClick={() => setIsExportOpen(true)}
            title="Export report"
            aria-label="Export report"
            className="p-1 text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded transition"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setIsHistoryOpen(true)}
            title="View checklist history"
            aria-label="Checklist history"
            className="p-1 text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded transition"
          >
            <History className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setEditingRoutine((prev) => !prev)}
            aria-expanded={editingRoutine}
            title={editingRoutine ? 'Back to checklist' : 'Edit routine'}
            className={`px-2 py-1 rounded-lg text-xs font-medium flex items-center gap-1 transition ${
              editingRoutine
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>{editingRoutine ? 'Done' : 'Edit routine'}</span>
          </button>
          <CardPositionLockButton
            locked={positionLocked}
            onToggle={() => nodeData.onTogglePositionLock?.(id)}
          />
          <button
            type="button"
            onClick={() => nodeData.onDelete?.(id)}
            className="p-1 hover:bg-red-500/10 text-red-500 rounded transition opacity-70 hover:opacity-100"
            title="Delete Daily Checklist card"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {loadError ? (
        <div className="nodrag flex-1 flex flex-col items-center justify-center text-center gap-2 p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-300">
          <AlertTriangle className="w-5 h-5" />
          <p>{loadError}</p>
        </div>
      ) : recoveredInfo && store ? (
        <div className="nodrag mb-3 p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-xs space-y-2 shrink-0">
          <p className="font-medium text-amber-800 dark:text-amber-200">
            Recovered daily checklist from {recoveredInfo.from}. Review before saving new changes.
          </p>
          <button
            type="button"
            onClick={() => {
              void acceptDailyChecklistRecoveryAsync(store).then((ok) => {
                if (ok) {
                  setRecoveredInfo(null);
                  nodeData.onToast?.('Accepted recovered Daily Checklist data');
                }
              });
            }}
            className="px-2.5 py-1 rounded-lg bg-amber-500 text-white font-semibold text-xs hover:bg-amber-600 transition"
          >
            Accept Recovery
          </button>
        </div>
      ) : null}

      {editingRoutine && store ? (
        <div className="nodrag flex-1 flex flex-col min-h-0">
          <div
            className="nodrag nowheel flex-1 overflow-y-auto pr-1 space-y-2.5 min-h-[80px]"
            style={{ overscrollBehavior: 'contain' }}
          >
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 p-2">
              <div className="text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5 flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                <span>Quick presets (auto-linked)</span>
              </div>
              <div className="flex flex-wrap gap-1">
                {ROUTINE_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => handleAddPreset(preset)}
                    className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-indigo-400 text-xs text-slate-700 dark:text-slate-200 transition"
                  >
                    + {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {store.template.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-300 italic text-center py-4">
                No routine tasks yet. Add one below or pick a preset above.
              </p>
            ) : (
              <div className="space-y-2">
                {store.template.map((tpl, idx) => (
                  <div
                    key={tpl.id}
                    draggable
                    onDragStart={(e) => {
                      e.stopPropagation();
                      setDragIndex(idx);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', tpl.id);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (dragIndex !== null && dragIndex !== idx) {
                        persistStore(reorderTemplateTasks(store, dragIndex, idx, todayKey));
                      }
                      setDragIndex(null);
                    }}
                    onDragEnd={() => setDragIndex(null)}
                    className={`rounded-xl border p-2 space-y-1.5 transition ${
                      dragIndex === idx
                        ? 'border-indigo-500 bg-indigo-500/10'
                        : 'border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        title="Drag to reorder"
                        className="cursor-grab text-slate-400 dark:text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 shrink-0"
                      >
                        <GripVertical className="w-3.5 h-3.5" />
                      </span>
                      <input
                        type="text"
                        value={tpl.text}
                        onChange={(e) =>
                          persistStore(renameTemplateTask(store, tpl.id, e.target.value, todayKey))
                        }
                        aria-label="Routine task text"
                        className="nodrag flex-1 bg-transparent text-xs font-medium outline-none border-b border-transparent focus:border-indigo-500 px-0.5 py-0.5 text-slate-800 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => persistStore(reorderTemplateTasks(store, idx, idx - 1, todayKey))}
                        title="Move up"
                        className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === store.template.length - 1}
                        onClick={() => persistStore(reorderTemplateTasks(store, idx, idx + 1, todayKey))}
                        title="Move down"
                        className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => persistStore(removeTemplateTask(store, tpl.id, todayKey))}
                        title="Delete routine task"
                        className="p-1 text-slate-400 hover:text-red-500 rounded transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1" aria-label="Active weekdays">
                        {WEEKDAY_LABELS.map((label, dayIdx) => {
                          const active = tpl.weekdays.includes(dayIdx);
                          return (
                            <button
                              key={dayIdx}
                              type="button"
                              onClick={() => handleToggleWeekday(tpl.id, dayIdx)}
                              aria-pressed={active}
                              className={`w-5 h-5 rounded text-[11px] font-semibold transition ${
                                active
                                  ? 'bg-indigo-600 text-white'
                                  : 'bg-slate-200/80 dark:bg-slate-700/80 text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-1 pt-0.5">
                      {tpl.links.length > 0 && (
                        <div className="flex flex-wrap gap-1 items-center">
                          {tpl.links.map((link) => {
                            const meta = AUTO_LINK_OPTIONS.find((o) => o.kind === link.kind);
                            return (
                              <div
                                key={link.kind}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300"
                              >
                                <span>{meta?.label ?? link.kind}</span>
                                {meta?.hasMin && (
                                  <input
                                    type="number"
                                    min={1}
                                    max={link.kind === 'habitsPercent' ? 100 : 99}
                                    value={link.min ?? meta.defaultMin ?? 1}
                                    onChange={(e) =>
                                      handleUpdateLinkMin(tpl.id, link.kind, e.target.value)
                                    }
                                    aria-label={`${meta.label} minimum value`}
                                    className="nodrag w-10 bg-white/80 dark:bg-slate-900/80 border border-emerald-500/30 rounded px-1 text-center text-xs outline-none"
                                  />
                                )}
                                {meta?.unitLabel && <span>{meta.unitLabel}</span>}
                                <button
                                  type="button"
                                  onClick={() => handleRemoveLink(tpl.id, link.kind)}
                                  aria-label={`Remove ${meta?.label ?? link.kind} rule`}
                                  className="hover:text-red-500"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            );
                          })}
                          {tpl.links.length > 1 && (
                            <span className="text-[11px] text-slate-500 dark:text-slate-300">
                              (all must match)
                            </span>
                          )}
                        </div>
                      )}

                      <select
                        value=""
                        onChange={(e) => {
                          const val = e.target.value as AutoLinkKind | '';
                          if (val) handleAddLink(tpl.id, val);
                        }}
                        aria-label="Auto-tick when"
                        className="nodrag w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-xs text-slate-700 dark:text-slate-200 outline-none focus:border-indigo-500"
                      >
                        <option value="">Auto-tick when...</option>
                        {AUTO_LINK_OPTIONS.filter(
                          (opt) => !tpl.links.some((l) => l.kind === opt.kind)
                        ).map((opt) => (
                          <option key={opt.kind} value={opt.kind}>
                            {opt.label}
                            {opt.hasMin ? ` ${opt.defaultMin ?? 1}${opt.unitLabel ?? ''}` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 p-2.5 space-y-2 text-xs">
              <div className="font-medium text-slate-700 dark:text-slate-200">Settings</div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={`dc-start-hour-${id}`} className="text-slate-600 dark:text-slate-300">
                  Day starts at
                </label>
                <select
                  id={`dc-start-hour-${id}`}
                  value={store.settings.dayStartHour}
                  onChange={(e) => {
                    const nextHour = Number(e.target.value);
                    const nextStore = updateChecklistSettings(store, { dayStartHour: nextHour });
                    const nextToday = getEffectiveDateKey(new Date(), nextStore.settings.dayStartHour);
                    setTodayKey(nextToday);
                    setActiveDate(nextToday);
                    persistStore(ensureDay(nextStore, nextToday, new Date()).store);
                  }}
                  className="nodrag bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-0.5 text-xs outline-none"
                >
                  {[0, 1, 2, 3, 4, 5, 6].map((h) => (
                    <option key={h} value={h}>
                      {h === 0 ? '12:00 AM' : `${h}:00 AM`}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="text-slate-600 dark:text-slate-300">Carry over unfinished one-offs</span>
                <input
                  type="checkbox"
                  checked={store.settings.carryOver}
                  onChange={(e) =>
                    persistStore(updateChecklistSettings(store, { carryOver: e.target.checked }))
                  }
                  className="nodrag accent-indigo-600"
                />
              </label>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={`dc-streak-pct-${id}`} className="text-slate-600 dark:text-slate-300">
                  Streak threshold (%)
                </label>
                <input
                  id={`dc-streak-pct-${id}`}
                  type="number"
                  min={1}
                  max={100}
                  value={store.settings.streakThresholdPct ?? 80}
                  onChange={(e) =>
                    persistStore(
                      updateChecklistSettings(store, {
                        streakThresholdPct: Number(e.target.value),
                      })
                    )
                  }
                  className="nodrag w-14 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-0.5 text-center text-xs outline-none"
                />
              </div>
            </div>
          </div>

          <form
            onSubmit={handleAddTemplate}
            className="nodrag flex gap-1.5 shrink-0 pt-2 mt-2 border-t border-slate-100 dark:border-slate-800"
          >
            <input
              type="text"
              value={newRoutineText}
              onChange={(e) => setNewRoutineText(e.target.value)}
              placeholder="New daily task..."
              className="nodrag flex-1 bg-slate-100 dark:bg-slate-800 rounded-xl px-3 py-1.5 text-xs outline-none focus:ring-2 focus:ring-indigo-500/50 transition placeholder:text-slate-500 dark:placeholder:text-slate-400"
            />
            <button
              type="submit"
              className="p-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl transition shadow-md flex items-center justify-center"
              title="Add routine task"
            >
              <Plus className="w-4 h-4" />
            </button>
          </form>
        </div>
      ) : (
        <>
          <div className="nodrag flex items-center justify-between gap-1.5 mb-2.5 shrink-0">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => navigateToDate(shiftDateKey(activeDate, -1))}
                aria-label="Previous day"
                title="Previous day"
                className="p-1 rounded-lg border border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => navigateToDate(todayKey)}
                disabled={isViewingToday}
                className={`px-2 py-0.5 rounded-lg text-xs font-medium transition ${
                  isViewingToday
                    ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 cursor-default'
                    : 'border border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                Today
              </button>
              <button
                type="button"
                disabled={activeDate >= todayKey}
                onClick={() => navigateToDate(shiftDateKey(activeDate, 1))}
                aria-label="Next day"
                title="Next day"
                className="p-1 rounded-lg border border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 transition"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {!isViewingToday && currentDay && (
              <button
                type="button"
                onClick={() =>
                  setUnlockedPastDate((prev) => (prev === activeDate ? null : activeDate))
                }
                className={`px-2 py-0.5 rounded-lg text-xs font-medium flex items-center gap-1 transition ${
                  isReadOnlyPast
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25'
                    : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {isReadOnlyPast && <Lock className="w-3 h-3" />}
                <span>{isReadOnlyPast ? 'Edit this day' : 'Editing'}</span>
              </button>
            )}
          </div>

          <div className="mb-3 shrink-0">
            <div className="flex justify-between text-xs text-slate-600 dark:text-slate-300 mb-1 font-medium">
              <span>Progress</span>
              <span>
                {doneCount}/{tasks.length} ({progressPct}%)
              </span>
            </div>
            <div className="w-full bg-slate-100 dark:bg-slate-800 h-1.5 rounded-full overflow-hidden">
              <div
                className="bg-indigo-500 h-full transition-all duration-300 rounded-full"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          <div
            className="nodrag nowheel space-y-1.5 flex-1 overflow-y-auto pr-1 mb-3 min-h-[60px]"
            style={{ overscrollBehavior: 'contain' }}
          >
            {!currentDay ? (
              <p className="text-xs text-slate-500 dark:text-slate-300 italic text-center py-4">
                {isViewingToday
                  ? 'No routine tasks yet. Click "Edit routine" to add tasks.'
                  : `No checklist was logged for ${formatChecklistHeadingDate(activeDate)}.`}
              </p>
            ) : tasks.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-300 italic text-center py-4">
                {isViewingToday
                  ? 'No tasks yet. Add a one-off below or set up "Edit routine".'
                  : 'No tasks recorded for this day.'}
              </p>
            ) : (
              tasks.map((task) => (
                <div
                  key={task.id}
                  className="group flex items-center justify-between gap-2 p-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/60 transition text-xs"
                >
                  <button
                    type="button"
                    disabled={!canEditViewedDay}
                    onClick={() => handleToggleTask(task.id)}
                    className={`flex items-center gap-2 flex-1 text-left ${
                      canEditViewedDay ? '' : 'cursor-default opacity-85'
                    }`}
                  >
                    {task.done ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    ) : (
                      <Circle className="w-4 h-4 text-slate-400 dark:text-slate-300 shrink-0" />
                    )}
                    <span
                      className={`break-words ${
                        task.done ? 'line-through text-slate-500 dark:text-slate-300/80' : ''
                      }`}
                    >
                      {task.text}
                    </span>
                    {task.done && task.doneBy === 'auto' && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-[10px] font-medium shrink-0">
                        auto
                      </span>
                    )}
                    {task.carried && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-medium shrink-0">
                        carried
                      </span>
                    )}
                  </button>
                  {task.oneOff && canEditViewedDay && (
                    <button
                      type="button"
                      onClick={() => handleDeleteOneOff(task.id)}
                      className="opacity-0 group-hover:opacity-100 p-1 hover:text-red-500 transition text-slate-400 dark:text-slate-300"
                      title="Remove task"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          {canEditViewedDay && (
            <form onSubmit={handleAddOneOff} className="nodrag flex gap-1.5 shrink-0">
              <input
                type="text"
                value={newOneOffText}
                onChange={(e) => setNewOneOffText(e.target.value)}
                placeholder="New task..."
                className="nodrag flex-1 bg-slate-100 dark:bg-slate-800 rounded-xl px-3 py-1.5 text-xs outline-none focus:ring-2 focus:ring-indigo-500/50 transition placeholder:text-slate-500 dark:placeholder:text-slate-400"
              />
              <button
                type="submit"
                className="p-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl transition shadow-md flex items-center justify-center"
                title="Add task for today"
              >
                <Plus className="w-4 h-4" />
              </button>
            </form>
          )}
        </>
      )}

      <Handle
        type="source"
        position={Position.Bottom}
        className={`!w-2.5 !h-2.5 !bg-indigo-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />

      {isHistoryOpen && store && (
        <DailyChecklistHistoryModal
          store={store}
          todayKey={todayKey}
          onClose={() => setIsHistoryOpen(false)}
        />
      )}

      {isExportOpen && (
        <ExportStatementDialog
          origin="dailyChecklist"
          initialPreset="last_30"
          initialInclude={{ dailyChecklist: true }}
          initialDailyChecklistStore={store}
          onClose={() => setIsExportOpen(false)}
        />
      )}
    </div>
  );
};
