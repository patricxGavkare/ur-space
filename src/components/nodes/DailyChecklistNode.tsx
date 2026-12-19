import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Handle, NodeResizer, Position, useReactFlow, type NodeProps } from '@xyflow/react';
import confetti from 'canvas-confetti';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  Download,
  Eye,
  EyeOff,
  Flame,
  GripVertical,
  History,
  ListFilter,
  Lock,
  Pencil,
  Plus,
  Repeat,
  Settings2,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { DailyChecklistNodeData, HabitItem, NodeCallbacks } from '../../types/canvas';
import {
  ALL_WEEKDAYS,
  type AutoLink,
  type AutoLinkKind,
  type DailyChecklistStore,
  type DayTask,
  type TaskTimeOfDay,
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
import { getAbsolutePosition, getNodeDimensions } from '../../utils/canvasLayout';
import { formatReadableDate } from '../../utils/journalAnalytics';
import {
  addOneOffTask,
  addTemplateTask,
  applyStarterBundle,
  AUTO_LINK_OPTIONS,
  computeDailyChecklistHistory,
  deleteOneOffTask,
  describeAutoLinkProgress,
  ensureDay,
  evaluateDayInStore,
  extractHabitItemsFromInput,
  formatChecklistHeadingDate,
  getDayAutoMetrics,
  getEffectiveDateKey,
  moveOneOffToDate,
  promoteOneOffToRoutine,
  removeTemplateTask,
  renameDayTask,
  renameTemplateTask,
  reorderTemplateTasks,
  ROUTINE_PRESETS,
  shiftDateKey,
  STARTER_ROUTINE_BUNDLES,
  toggleDayTask,
  toggleDayTaskPriority,
  updateChecklistSettings,
  updateTemplateTaskLinks,
  updateTemplateTaskMeta,
  updateTemplateTaskWeekdays,
  type DayAutoMetrics,
  type LinkedCardTargetType,
} from '../../utils/dailyChecklistLogic';
import { useNodeCtrlWheelZoom, useZoomToCard } from '../../utils/canvasWheelZoom';
import { DailyChecklistHistoryModal } from '../DailyChecklistHistoryModal';
import { ExportStatementDialog } from '../ExportStatementDialog';
import { CardPositionLockButton, LOCKED_CARD_RING_CLASS } from './CardPositionLockButton';

type DailyChecklistCardData = DailyChecklistNodeData & NodeCallbacks;

const WEEKDAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const TIME_GROUPS: Array<{ key: TaskTimeOfDay; label: string }> = [
  { key: 'morning', label: 'Morning' },
  { key: 'study', label: 'Study' },
  { key: 'evening', label: 'Evening' },
  { key: 'anytime', label: 'Anytime' },
];

const TARGET_CARD_LABELS: Record<LinkedCardTargetType, string> = {
  dsa: 'DSA Journal',
  journal: 'Daily Journal',
  sleep: 'Sleep & Energy',
  habit: 'Habit Tracker',
};

export const DailyChecklistNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const handleCtrlWheelZoom = useNodeCtrlWheelZoom();
  const handleZoomToCard = useZoomToCard(id);
  const { getNodes, setCenter, setNodes } = useReactFlow();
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
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTaskDraft, setEditingTaskDraft] = useState('');
  const [liveMetrics, setLiveMetrics] = useState<DayAutoMetrics | null>(null);

  const dateInputRef = useRef<HTMLInputElement | null>(null);
  const storeRef = useRef<DailyChecklistStore | null>(null);
  const activeDateRef = useRef<string>(activeDate);
  const todayKeyRef = useRef<string>(todayKey);

  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  useEffect(() => {
    activeDateRef.current = activeDate;
  }, [activeDate]);

  useEffect(() => {
    todayKeyRef.current = todayKey;
  }, [todayKey]);

  const fireCompletionConfettiIfFinished = useCallback(
    (prevStore: DailyChecklistStore | null, nextStore: DailyChecklistStore, dateKey: string) => {
      const prevTasks = prevStore?.days[dateKey]?.tasks ?? [];
      const nextTasks = nextStore.days[dateKey]?.tasks ?? [];
      if (nextTasks.length === 0) return;
      const prevDone = prevTasks.filter((t) => t.done).length;
      const nextDone = nextTasks.filter((t) => t.done).length;
      if (prevDone < prevTasks.length && nextDone === nextTasks.length) {
        confetti({ particleCount: 28, spread: 60, origin: { y: 0.7 } });
      }
    },
    []
  );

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

  const runAutoEvaluateRef = useRef<
    ((targetStore?: DailyChecklistStore, immediateSave?: boolean) => Promise<void>) | null
  >(null);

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

      const currentTodayKey = getEffectiveDateKey(new Date(), current.settings.dayStartHour);
      const { journal, sleep, habitInput, dsa } = await readSourceSnapshotsReadOnly();
      const viewedDate = activeDateRef.current || currentTodayKey;
      const metricsForView = getDayAutoMetrics(
        viewedDate,
        journal,
        sleep,
        habitInput,
        dsa
      );
      setLiveMetrics(metricsForView);

      const hasAnyLinks = current.template.some((t) => t.links.length > 0);
      if (!hasAnyLinks) return;

      const latest = storeRef.current ?? current;
      const res = evaluateDayInStore(latest, currentTodayKey, journal, sleep, habitInput, dsa);
      if (!res.changed) return;

      fireCompletionConfettiIfFinished(latest, res.store, currentTodayKey);
      if (immediateSave) {
        setStore(res.store);
        storeRef.current = res.store;
        await saveDailyChecklistStoreAsync(res.store);
      } else {
        persistStore(res.store);
      }
    },
    [fireCompletionConfettiIfFinished, persistStore, readSourceSnapshotsReadOnly, recoveredInfo]
  );

  useEffect(() => {
    runAutoEvaluateRef.current = evaluateTodayLinks;
  }, [evaluateTodayLinks]);

  // Refresh live metrics whenever viewed date switches cleanly
  useEffect(() => {
    let active = true;
    const refreshViewMetrics = async () => {
      if (!storeRef.current) return;
      const { journal, sleep, habitInput, dsa } = await readSourceSnapshotsReadOnly();
      if (!active) return;
      setLiveMetrics(getDayAutoMetrics(activeDate, journal, sleep, habitInput, dsa));
    };
    void refreshViewMetrics();
    return () => {
      active = false;
    };
  }, [activeDate, readSourceSnapshotsReadOnly]);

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

  const historySummary = useMemo(
    () => (store ? computeDailyChecklistHistory(store, todayKey) : null),
    [store, todayKey]
  );

  const isViewingToday = activeDate === todayKey;
  const currentDay = store?.days[activeDate];
  const tasks = useMemo(() => currentDay?.tasks ?? [], [currentDay]);
  const doneCount = tasks.filter((t) => t.done).length;
  const progressPct = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;
  const isReadOnlyPast = !isViewingToday && unlockedPastDate !== activeDate;
  const canEditViewedDay = Boolean(currentDay) && !isReadOnlyPast;

  const hideCompleted = Boolean(store?.settings.hideCompleted);
  const sortCompletedBottom = Boolean(store?.settings.sortCompletedBottom);
  const groupByTime = Boolean(store?.settings.groupByTime);

  const templateMap = useMemo(
    () => new Map((store?.template ?? []).map((t) => [t.id, t])),
    [store?.template]
  );

  const displayedTasks = useMemo(() => {
    let list = [...tasks];
    if (hideCompleted) {
      list = list.filter((t) => !t.done);
    }
    if (sortCompletedBottom) {
      list.sort((a, b) => {
        if (a.done !== b.done) return a.done ? 1 : -1;
        const aPrio = a.priority === 'high' ? 0 : 1;
        const bPrio = b.priority === 'high' ? 0 : 1;
        return aPrio - bPrio;
      });
    }
    return list;
  }, [hideCompleted, sortCompletedBottom, tasks]);

  const navigateToDate = (nextDate: string) => {
    setUnlockedPastDate(null);
    setEditingTaskId(null);
    setActiveDate(nextDate > todayKey ? todayKey : nextDate);
  };

  const handleOpenDatePicker = () => {
    const input = dateInputRef.current;
    if (!input) return;
    if (typeof (input as HTMLInputElement & { showPicker?: () => void }).showPicker === 'function') {
      try {
        (input as HTMLInputElement & { showPicker: () => void }).showPicker();
        return;
      } catch {
        // Fallback below
      }
    }
    input.focus();
    input.click();
  };

  const handleJumpToLinkedCard = (targetType: LinkedCardTargetType) => {
    const allNodes = getNodes();
    const target = allNodes.find((n) => n.type === targetType);
    if (!target) {
      nodeData.onToast?.(
        `No ${TARGET_CARD_LABELS[targetType]} card on this workspace yet.`
      );
      return;
    }
    const nodeMap = new Map(allNodes.map((n) => [n.id, n]));
    const abs = getAbsolutePosition(target, nodeMap);
    const size = getNodeDimensions(target);
    const zoom = targetType === 'habit' ? 1.0 : 0.85;
    setCenter(abs.x + size.width / 2, abs.y + size.height / 2, {
      zoom,
      duration: 500,
    });
    setNodes((nds) => nds.map((n) => ({ ...n, selected: n.id === target.id })));
  };

  const handleToggleTask = (taskId: string) => {
    if (!store || !canEditViewedDay) return;
    const prevTask = currentDay?.tasks.find((t) => t.id === taskId);
    const next = toggleDayTask(store, activeDate, taskId);
    if (isViewingToday) {
      fireCompletionConfettiIfFinished(store, next, activeDate);
    }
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

  const handleStartRenameTask = (task: DayTask) => {
    if (!canEditViewedDay || !task.oneOff) return;
    setEditingTaskId(task.id);
    setEditingTaskDraft(task.text);
  };

  const handleCommitRenameTask = () => {
    if (!store || !editingTaskId) {
      setEditingTaskId(null);
      return;
    }
    const trimmed = editingTaskDraft.trim();
    if (trimmed) {
      persistStore(renameDayTask(store, activeDate, editingTaskId, trimmed));
    }
    setEditingTaskId(null);
  };

  const handlePromoteOneOff = (task: DayTask) => {
    if (!store || !canEditViewedDay || !task.oneOff) return;
    const next = promoteOneOffToRoutine(store, activeDate, task.id);
    persistStore(next);
    nodeData.onToast?.(`Added "${task.text}" to your daily routine`);
  };

  const handleMoveToTomorrow = (task: DayTask) => {
    if (!store || !canEditViewedDay || !task.oneOff || task.done) return;
    const tomorrowKey = shiftDateKey(activeDate, 1);
    const next = moveOneOffToDate(store, activeDate, task.id, tomorrowKey);
    persistStore(next);
    nodeData.onToast?.(`Moved "${task.text}" to ${formatChecklistHeadingDate(tomorrowKey)}`);
  };

  const handleLoadStarterBundle = (bundleId: string) => {
    if (!store) return;
    const next = applyStarterBundle(store, bundleId, todayKey);
    persistStore(next);
    void evaluateTodayLinks(next);
    nodeData.onToast?.('Loaded starter routine');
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

  const renderTaskRow = (task: DayTask) => {
    const tpl = task.templateId ? templateMap.get(task.templateId) : undefined;
    const hasAutoLinks = Boolean(tpl && tpl.links.length > 0);
    const liveStatus =
      !task.done && hasAutoLinks && tpl
        ? describeAutoLinkProgress(tpl.links, isViewingToday ? liveMetrics : null)
        : null;
    const isHighPriority = task.priority === 'high';
    const isEditingThis = editingTaskId === task.id;

    return (
      <div
        key={task.id}
        className={`group flex items-start justify-between gap-1.5 p-1.5 rounded-lg hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition text-xs ${
          isHighPriority && !task.done
            ? 'border-l-2 border-amber-400 pl-2 bg-amber-500/[0.04]'
            : ''
        }`}
      >
        <div className="flex items-start gap-2 flex-1 min-w-0">
          <button
            type="button"
            disabled={!canEditViewedDay}
            onClick={() => handleToggleTask(task.id)}
            className={`mt-0.5 shrink-0 ${canEditViewedDay ? '' : 'cursor-default opacity-85'}`}
            aria-label={task.done ? `Mark "${task.text}" incomplete` : `Mark "${task.text}" done`}
          >
            {task.done ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            ) : (
              <Circle className="w-4 h-4 text-slate-400 dark:text-slate-300" />
            )}
          </button>

          <div className="flex-1 min-w-0">
            {isEditingThis ? (
              <input
                type="text"
                autoFocus
                value={editingTaskDraft}
                onChange={(e) => setEditingTaskDraft(e.target.value)}
                onBlur={handleCommitRenameTask}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleCommitRenameTask();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setEditingTaskId(null);
                  }
                }}
                className="nodrag w-full bg-white dark:bg-slate-950 border border-indigo-500 rounded px-1.5 py-0.5 text-xs outline-none"
              />
            ) : (
              <div
                onDoubleClick={() => {
                  if (task.oneOff && canEditViewedDay) {
                    handleStartRenameTask(task);
                  }
                }}
                title={
                  task.oneOff && canEditViewedDay
                    ? 'Double-click to rename'
                    : undefined
                }
                className="flex flex-wrap items-center gap-1"
              >
                <span
                  onClick={() => {
                    if (canEditViewedDay && !task.oneOff) handleToggleTask(task.id);
                  }}
                  className={`break-words ${
                    canEditViewedDay && !task.oneOff ? 'cursor-pointer' : ''
                  } ${task.done ? 'line-through text-slate-500 dark:text-slate-400' : ''}`}
                >
                  {task.text}
                </span>
                {task.done && task.doneBy === 'auto' && (
                  <span className="px-1.5 py-0.2 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-[10px] font-semibold shrink-0">
                    auto
                  </span>
                )}
                {task.carried && (
                  <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-semibold shrink-0">
                    carried
                  </span>
                )}
              </div>
            )}

            {liveStatus && (
              <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                <span className="truncate">{liveStatus.hintText}</span>
                <button
                  type="button"
                  onClick={() => handleJumpToLinkedCard(liveStatus.targetType)}
                  className="inline-flex items-center gap-0.5 text-indigo-500 dark:text-indigo-300 hover:underline shrink-0"
                  title={`Open ${TARGET_CARD_LABELS[liveStatus.targetType]} card`}
                >
                  <span>Go</span>
                  <ArrowUpRight className="w-2.5 h-2.5" />
                </button>
              </div>
            )}
          </div>
        </div>

        {canEditViewedDay && (
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => store && persistStore(toggleDayTaskPriority(store, activeDate, task.id))}
              title={isHighPriority ? 'Remove high priority' : 'Mark high priority'}
              className={`p-0.5 rounded transition ${
                isHighPriority
                  ? 'text-amber-400 opacity-100'
                  : 'opacity-0 group-hover:opacity-100 text-slate-400 hover:text-amber-400'
              }`}
            >
              <Star className={`w-3 h-3 ${isHighPriority ? 'fill-amber-400' : ''}`} />
            </button>

            {task.oneOff && (
              <>
                <button
                  type="button"
                  onClick={() => handleStartRenameTask(task)}
                  className="opacity-0 group-hover:opacity-100 p-0.5 text-slate-400 hover:text-indigo-400 transition"
                  title="Rename task"
                >
                  <Pencil className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => handlePromoteOneOff(task)}
                  className="opacity-0 group-hover:opacity-100 p-0.5 text-slate-400 hover:text-emerald-400 transition"
                  title="Make this part of your daily routine"
                >
                  <Repeat className="w-3 h-3" />
                </button>
                {!task.done && isViewingToday && (
                  <button
                    type="button"
                    onClick={() => handleMoveToTomorrow(task)}
                    className="opacity-0 group-hover:opacity-100 p-0.5 text-slate-400 hover:text-sky-400 transition"
                    title="Move to tomorrow"
                  >
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDeleteOneOff(task.id)}
                  className="opacity-0 group-hover:opacity-100 p-0.5 text-slate-400 hover:text-red-500 transition"
                  title="Remove task"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      onWheelCapture={handleCtrlWheelZoom}
      className={`group/card bg-white/95 dark:bg-slate-900/92 backdrop-blur-xl border-2 border-slate-200/90 dark:border-slate-700/80 rounded-2xl shadow-xl p-4 w-full h-full min-w-[310px] min-h-[340px] flex flex-col text-slate-800 dark:text-slate-100 transition-all ${
        selected ? 'ring-2 ring-indigo-500/80 shadow-2xl' : positionLocked ? LOCKED_CARD_RING_CLASS : ''
      }`}
    >
      <NodeResizer
        minWidth={310}
        minHeight={340}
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

      {/* Card Header */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800 mb-2 shrink-0">
        <div
          onDoubleClick={handleZoomToCard}
          title="Double-click to zoom canvas to this card"
          className="nodrag cursor-default font-semibold tracking-[-0.02em] text-sm truncate mr-1.5 flex items-center gap-1.5"
        >
          <span className="truncate">
            {editingRoutine
              ? 'Edit Routine'
              : `Checklist for ${formatChecklistHeadingDate(activeDate)}`}
          </span>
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
            <span>{editingRoutine ? 'Done' : 'Routine'}</span>
          </button>
          <span className="w-px h-3.5 bg-slate-200 dark:bg-slate-700/80 mx-1" aria-hidden="true" />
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
                    <div className="flex items-center gap-1">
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
                        onClick={() =>
                          persistStore(
                            updateTemplateTaskMeta(
                              store,
                              tpl.id,
                              { priority: tpl.priority === 'high' ? 'normal' : 'high' },
                              todayKey
                            )
                          )
                        }
                        title={tpl.priority === 'high' ? 'Normal priority' : 'High priority'}
                        className={`p-0.5 rounded transition ${
                          tpl.priority === 'high'
                            ? 'text-amber-400'
                            : 'text-slate-400 hover:text-amber-400'
                        }`}
                      >
                        <Star className={`w-3 h-3 ${tpl.priority === 'high' ? 'fill-amber-400' : ''}`} />
                      </button>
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

                    <div className="flex items-center justify-between gap-1.5 flex-wrap">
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

                      <select
                        value={tpl.timeOfDay ?? 'anytime'}
                        onChange={(e) =>
                          persistStore(
                            updateTemplateTaskMeta(
                              store,
                              tpl.id,
                              { timeOfDay: e.target.value as TaskTimeOfDay },
                              todayKey
                            )
                          )
                        }
                        aria-label="Time of day section"
                        className="nodrag bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md px-1.5 py-0.5 text-[11px] text-slate-600 dark:text-slate-300 outline-none"
                      >
                        {TIME_GROUPS.map((g) => (
                          <option key={g.key} value={g.key}>
                            {g.label}
                          </option>
                        ))}
                      </select>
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
          {/* Journal-Style Date Navigator Capsule */}
          <div className="nodrag flex items-center justify-between gap-1.5 mb-2.5 shrink-0">
            <div className="flex items-center gap-0.5 bg-slate-50 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-xl px-1.5 py-0.5 shadow-xs flex-1 min-w-0 justify-between">
              <button
                type="button"
                onClick={() => navigateToDate(shiftDateKey(activeDate, -1))}
                className="p-1 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition shrink-0"
                title="Previous day"
                aria-label="Previous day"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              <div className="relative flex items-center justify-center min-w-0 flex-1">
                <button
                  type="button"
                  onClick={handleOpenDatePicker}
                  title="Pick a date"
                  className="flex items-center gap-1.5 px-1.5 py-0.5 rounded-lg hover:bg-slate-200/50 dark:hover:bg-slate-700/60 transition min-w-0"
                >
                  <Calendar className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                  <span className="text-[11px] font-semibold tracking-tight truncate">
                    {formatReadableDate(activeDate)}
                  </span>
                </button>
                <input
                  ref={dateInputRef}
                  type="date"
                  max={todayKey}
                  value={activeDate}
                  onChange={(e) => {
                    if (e.target.value) navigateToDate(e.target.value);
                  }}
                  aria-label="Jump to date"
                  className="sr-only"
                />
              </div>

              <button
                type="button"
                disabled={activeDate >= todayKey}
                onClick={() => navigateToDate(shiftDateKey(activeDate, 1))}
                className="p-1 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 disabled:opacity-35 transition shrink-0"
                title="Next day"
                aria-label="Next day"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>

              <div className="w-[1px] h-3.5 bg-slate-200 dark:bg-slate-700 mx-0.5 shrink-0" />

              <button
                type="button"
                onClick={() => navigateToDate(todayKey)}
                disabled={isViewingToday}
                className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold transition shrink-0 ${
                  isViewingToday
                    ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 cursor-default'
                    : 'hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200'
                }`}
              >
                Today
              </button>
            </div>

            {!isViewingToday && currentDay && (
              <button
                type="button"
                onClick={() =>
                  setUnlockedPastDate((prev) => (prev === activeDate ? null : activeDate))
                }
                className={`px-2 py-1 rounded-xl text-[11px] font-semibold flex items-center gap-1 transition shrink-0 ${
                  isReadOnlyPast
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25'
                    : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {isReadOnlyPast && <Lock className="w-3 h-3" />}
                <span>{isReadOnlyPast ? 'Edit' : 'Editing'}</span>
              </button>
            )}
          </div>

          {/* Progress + Streak + View Filters */}
          <div className="mb-2.5 shrink-0 space-y-1.5">
            <div className="flex items-center justify-between text-xs gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-slate-600 dark:text-slate-300 font-medium">Progress</span>
                {historySummary && (
                  <span
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-orange-500/10 text-orange-600 dark:text-orange-300 text-[10px] font-semibold"
                    title={`Best streak: ${historySummary.bestStreak}d`}
                  >
                    <Flame className="w-2.5 h-2.5" />
                    {historySummary.currentStreak}d
                  </span>
                )}
                {tasks.length > 0 && doneCount === tasks.length && (
                  <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 text-[10px] font-semibold">
                    All done
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-slate-700 dark:text-slate-200 font-semibold">
                  {doneCount}/{tasks.length} ({progressPct}%)
                </span>
                {store && tasks.length > 0 && (
                  <div className="nodrag flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        persistStore(
                          updateChecklistSettings(store, { hideCompleted: !hideCompleted })
                        )
                      }
                      title={hideCompleted ? 'Show completed' : 'Hide completed'}
                      className={`p-0.5 rounded transition ${
                        hideCompleted
                          ? 'text-indigo-500 bg-indigo-500/15'
                          : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-200'
                      }`}
                    >
                      {hideCompleted ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        persistStore(
                          updateChecklistSettings(store, {
                            sortCompletedBottom: !sortCompletedBottom,
                          })
                        )
                      }
                      title={sortCompletedBottom ? 'Routine order' : 'Move completed to bottom'}
                      className={`p-0.5 rounded transition ${
                        sortCompletedBottom
                          ? 'text-indigo-500 bg-indigo-500/15'
                          : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-200'
                      }`}
                    >
                      <ListFilter className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        persistStore(
                          updateChecklistSettings(store, { groupByTime: !groupByTime })
                        )
                      }
                      title={groupByTime ? 'Flat list' : 'Group by time of day'}
                      className={`p-0.5 rounded transition ${
                        groupByTime
                          ? 'text-indigo-500 bg-indigo-500/15'
                          : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-200'
                      }`}
                    >
                      <Clock className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            </div>
            <div className="w-full bg-slate-100 dark:bg-slate-800 h-1.5 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 rounded-full ${
                  tasks.length > 0 && doneCount === tasks.length
                    ? 'bg-emerald-500'
                    : 'bg-indigo-500'
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          <div
            className="nodrag nowheel space-y-1 flex-1 overflow-y-auto pr-1 mb-2.5 min-h-[60px]"
            style={{ overscrollBehavior: 'contain' }}
          >
            {!currentDay ? (
              <p className="text-xs text-slate-500 dark:text-slate-300 italic text-center py-6">
                {`No checklist was logged for ${formatChecklistHeadingDate(activeDate)}.`}
              </p>
            ) : tasks.length === 0 ? (
              isViewingToday ? (
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/40 p-3 text-center space-y-2.5 my-1">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Set up your daily routine
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Auto-tick tasks as you solve DSA, save Journal, log Sleep, or complete Habits.
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {STARTER_ROUTINE_BUNDLES.map((bundle) => (
                      <button
                        key={bundle.id}
                        type="button"
                        onClick={() => handleLoadStarterBundle(bundle.id)}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition flex items-center justify-center gap-1.5 shadow-sm"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Load {bundle.label}</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setEditingRoutine(true)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition"
                    >
                      Open Edit routine
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-300 italic text-center py-4">
                  No tasks recorded for this day.
                </p>
              )
            ) : displayedTasks.length === 0 ? (
              <p className="text-xs text-emerald-600 dark:text-emerald-400 italic text-center py-6">
                All tasks done — click the eye icon above to show completed items.
              </p>
            ) : groupByTime ? (
              <div className="space-y-2.5">
                {TIME_GROUPS.map((grp) => {
                  const groupTasks = displayedTasks.filter(
                    (t) => (t.timeOfDay ?? 'anytime') === grp.key
                  );
                  if (groupTasks.length === 0) return null;
                  return (
                    <div key={grp.key} className="space-y-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-400 px-1">
                        {grp.label}
                      </div>
                      {groupTasks.map(renderTaskRow)}
                    </div>
                  );
                })}
              </div>
            ) : (
              displayedTasks.map(renderTaskRow)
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
