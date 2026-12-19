import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { useNodeCtrlWheelZoom, useZoomToCard } from '../../utils/canvasWheelZoom';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Calendar,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Flame,
  History,
  Lock,
  Maximize2,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  Unlock,
  X,
} from 'lucide-react';
import type { JournalNodeData, NodeCallbacks } from '../../types/canvas';
import type { JournalConfig, JournalEntry, JournalStore } from '../../types/journal';
import {
  acceptJournalRecoveryAsync,
  loadJournalStoreAsync,
  loadSavedJournalDrafts,
  persistJournalDrafts,
  saveJournalStoreDetailedAsync,
  scheduleJournalSave,
} from '../../services/journalStorage';
import { JournalHistoryModal } from '../JournalHistoryModal';
import { ExportStatementDialog } from '../ExportStatementDialog';
import { CardPositionLockButton, LOCKED_CARD_RING_CLASS } from './CardPositionLockButton';
import {
  applyHabitsForDateForward,
  computeConsistency30Days,
  computeCurrentStreak,
  computeLongestStreak,
  detectMatchingPillarIds,
  formatMonthYearLabel,
  formatReadableDate,
  formatShortDate,
  getHabitsForDate,
  getLast7DaysTrend,
  getMonthCalendarCells,
  getRecentLoggedEntries,
  getTodayDateKey,
  getTotalLoggedEntriesCount,
  parseDateKey,
  shiftDateKey,
  type HeatmapLevel,
} from '../../utils/journalAnalytics';

type JournalPropsData = JournalNodeData & NodeCallbacks;

interface JournalDraft {
  answers: Record<string, string>;
  habits: Record<string, boolean>;
  pillars: Record<string, boolean>;
  autoPillars: Record<string, boolean>;
  dismissedAutoPillars: Record<string, boolean>;
}

const HEATMAP_CELL_CLASSES: Record<HeatmapLevel, string> = {
  none: 'bg-slate-100 dark:bg-slate-800/70 text-slate-500 dark:text-slate-300 border-slate-200/70 dark:border-slate-700/60',
  partial: 'bg-emerald-200/80 dark:bg-emerald-950/80 text-emerald-900 dark:text-emerald-200 border-emerald-300/80 dark:border-emerald-800',
  good: 'bg-emerald-400/90 dark:bg-emerald-700/80 text-white border-emerald-500/80 dark:border-emerald-600',
  great: 'bg-emerald-600 dark:bg-emerald-500 text-white border-emerald-700 dark:border-emerald-400',
};

const WEEKDAY_HEADERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;

const WASTE_TIME_QUICK_CHIPS = ['Scrolling', 'Gaming', 'Movies', 'Oversleeping'] as const;

function appendQuickChipText(current: string, chip: string, maxChars: number): string {
  const trimmed = current.trim();
  if (trimmed.length === 0) {
    return chip.slice(0, maxChars);
  }
  const base = current.replace(/\s+$/, '');
  const sep = base.endsWith(',') ? ' ' : ', ';
  const next = `${base}${sep}${chip}`;
  return next.length <= maxChars ? next : current;
}

function getCharCounterClass(count: number, maxChars: number): string {
  const amberThreshold = maxChars >= 500 ? 450 : Math.floor(maxChars * 0.9);
  if (count >= maxChars) {
    return 'text-rose-500';
  }
  if (count >= amberThreshold) {
    return 'text-amber-500';
  }
  return 'text-slate-600 dark:text-slate-300';
}

// Editable short writing hints per journal question (by id / order)
const JOURNAL_QUESTION_HINTS: Array<{ id: string; hint: string }> = [
  { id: 'q-accomplish', hint: 'Name the concrete things you finished.' },
  { id: 'q-wasted', hint: 'Be specific and honest: name the thing and roughly how long.' },
  { id: 'q-learned', hint: 'One thing you understood better today, in your own words.' },
  { id: 'q-how', hint: 'One or two sentences on energy and mood.' },
  { id: 'q-priorities', hint: 'Three small, doable things for tomorrow.' },
];

function getJournalQuestionHint(questionId: string, index: number, maxChars: number): string {
  const byId = JOURNAL_QUESTION_HINTS.find((item) => item.id === questionId);
  if (byId) return byId.hint;
  const byIndex = JOURNAL_QUESTION_HINTS[index];
  if (byIndex) return byIndex.hint;
  return `Write your reflection (${maxChars} chars max).`;
}

function entryToDraft(entry?: JournalEntry): JournalDraft {
  return {
    answers: { ...(entry?.answers ?? {}) },
    habits: { ...(entry?.habits ?? {}) },
    pillars: { ...(entry?.pillars ?? {}) },
    autoPillars: { ...(entry?.autoPillars ?? {}) },
    dismissedAutoPillars: { ...(entry?.dismissedAutoPillars ?? {}) },
  };
}

function createHabitItem(name: string) {
  return {
    id: `h-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    name,
  };
}

function isDraftDifferent(
  config: JournalConfig,
  dateKey: string,
  savedEntry: JournalEntry | undefined,
  draft: JournalDraft | undefined
): boolean {
  if (!draft) return false;

  for (const q of config.questions) {
    const a = draft.answers[q.id] ?? '';
    const b = savedEntry?.answers[q.id] ?? '';
    if (a !== b) return true;
  }
  const activeHabits = getHabitsForDate(config, dateKey);
  for (const h of activeHabits) {
    const a = Boolean(draft.habits[h.id]);
    const b = Boolean(savedEntry?.habits[h.id]);
    if (a !== b) return true;
  }
  for (const p of config.pillars) {
    const a = Boolean(draft.pillars[p.id]);
    const b = Boolean(savedEntry?.pillars[p.id]);
    if (a !== b) return true;
  }
  return false;
}

export const JournalNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const handleCtrlWheelZoom = useNodeCtrlWheelZoom();
  const handleZoomToCard = useZoomToCard(id);
  const nodeData = data as unknown as JournalPropsData;
  const positionLocked = Boolean(nodeData.positionLocked);
  const [journalStore, setJournalStore] = useState<JournalStore | null>(null);
  const [recoveredInfo, setRecoveredInfo] = useState<{ file: string; date?: string } | null>(null);
  const [loadError, setLoadError] = useState<{ filePath?: string } | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayDateKey());
  const [viewMonth, setViewMonth] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [draftsByDate, setDraftsByDate] = useState<Record<string, JournalDraft>>(() =>
    loadSavedJournalDrafts<Record<string, JournalDraft>>()
  );
  const [newHabitName, setNewHabitName] = useState('');
  const [habitToDelete, setHabitToDelete] = useState<{ id: string; name: string } | null>(null);
  const [isSubmitConfirmOpen, setIsSubmitConfirmOpen] = useState(false);
  const [isUnlockConfirmOpen, setIsUnlockConfirmOpen] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error' | 'conflict'>('idle');
  const [pendingConflictStore, setPendingConflictStore] = useState<JournalStore | null>(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isCardFocusModeOpen, setIsCardFocusModeOpen] = useState(false);
  const [isFocusModeOpen, setIsFocusModeOpen] = useState(false);
  const [expandedQuestionByDate, setExpandedQuestionByDate] = useState<Record<string, string>>({});
  const textareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const focusTextareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const autoDetectTimerRef = useRef<number | null>(null);
  const onToastRef = useRef(nodeData.onToast);

  useEffect(() => {
    onToastRef.current = nodeData.onToast;
  });

  useEffect(() => {
    persistJournalDrafts(draftsByDate);
  }, [draftsByDate]);

  useEffect(() => {
    return () => {
      if (autoDetectTimerRef.current !== null) {
        window.clearTimeout(autoDetectTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!habitToDelete && !isSubmitConfirmOpen && !isUnlockConfirmOpen && !isFocusModeOpen && !isCardFocusModeOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (habitToDelete || isSubmitConfirmOpen || isUnlockConfirmOpen) {
          e.preventDefault();
          e.stopPropagation();
          setHabitToDelete(null);
          setIsSubmitConfirmOpen(false);
          setIsUnlockConfirmOpen(false);
          return;
        }
        if (isFocusModeOpen) {
          e.preventDefault();
          e.stopPropagation();
          setIsFocusModeOpen(false);
          return;
        }
        if (isCardFocusModeOpen) {
          e.preventDefault();
          e.stopPropagation();
          setIsCardFocusModeOpen(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [habitToDelete, isSubmitConfirmOpen, isUnlockConfirmOpen, isFocusModeOpen, isCardFocusModeOpen]);

  const todayKey = getTodayDateKey();
  const isToday = selectedDate === todayKey;

  const handleOpenCardFocusMode = () => {
    nodeData.onActivity?.('Opened Full Focus Mode (Journal)', id);
    setIsCardFocusModeOpen(true);
  };

  const handleOpenFocusMode = () => {
    if (activeQuestionId) {
      setExpandedQuestionByDate((prev) =>
        prev[selectedDate] === activeQuestionId ? prev : { ...prev, [selectedDate]: activeQuestionId }
      );
    }
    nodeData.onActivity?.('Opened Question Focus Mode (Journal)', id);
    setIsFocusModeOpen(true);
  };

  const selectDateAndSyncMonth = (nextDate: string) => {
    setSelectedDate(nextDate);
    const parsed = parseDateKey(nextDate);
    if (parsed) {
      setViewMonth({ year: parsed.getFullYear(), month: parsed.getMonth() });
    }
  };

  const shiftViewMonth = (delta: number) => {
    setViewMonth((prev) => {
      const shifted = new Date(prev.year, prev.month + delta, 1);
      return { year: shifted.getFullYear(), month: shifted.getMonth() };
    });
  };

  useEffect(() => {
    let cancelled = false;

    const loadData = async () => {
      try {
        const result = await loadJournalStoreAsync();
        if (cancelled) return;

        if ('error' in result && result.error) {
          setLoadError({ filePath: result.filePath });
          setJournalStore(null);
          return;
        }

        if ('store' in result) {
          setLoadError(null);
          setJournalStore(result.store);
          setSaveState('idle');
          setPendingConflictStore(null);
          if (result.recoveredFrom) {
            setRecoveredInfo({ file: result.recoveredFrom, date: result.recoveredDate });
            onToastRef.current?.(`Recovered journal from ${result.recoveredFrom} — not saved yet`);
          } else {
            setRecoveredInfo(null);
          }
        }
      } catch (err) {
        console.error('Failed to load journal store:', err);
        if (!cancelled) {
          setLoadError({ filePath: undefined });
          setJournalStore(null);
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

  const savedEntry = journalStore?.entries[selectedDate];
  const isLocked = Boolean(savedEntry?.locked);
  const activeDraft: JournalDraft = isLocked
    ? entryToDraft(savedEntry)
    : draftsByDate[selectedDate] ?? entryToDraft(savedEntry);
  const configuredQuestions = journalStore?.config.questions ?? [];
  const defaultExpandedQuestionId =
    configuredQuestions.find((q) => (activeDraft.answers[q.id] ?? '').trim().length === 0)?.id ??
    configuredQuestions[0]?.id ??
    '';
  const storedExpandedQuestionId = expandedQuestionByDate[selectedDate];
  const activeQuestionId = configuredQuestions.some((q) => q.id === storedExpandedQuestionId)
    ? storedExpandedQuestionId
    : defaultExpandedQuestionId;

  const setExpandedQuestion = (questionId: string) => {
    setExpandedQuestionByDate((prev) => ({
      ...prev,
      [selectedDate]: questionId,
    }));
  };

  useEffect(() => {
    const el = textareaRefs.current[activeQuestionId];
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(200, el.scrollHeight)}px`;
  }, [activeQuestionId, selectedDate, activeDraft.answers]);
  const habitsForDate = journalStore ? getHabitsForDate(journalStore.config, selectedDate) : [];
  const hasUnsavedChanges =
    !isLocked && journalStore
      ? isDraftDifferent(journalStore.config, selectedDate, savedEntry, draftsByDate[selectedDate])
      : false;

  const updateCurrentDraft = (updater: (prev: JournalDraft) => JournalDraft) => {
    if (isLocked) return;
    setDraftsByDate((prev) => {
      const base = prev[selectedDate] ?? entryToDraft(journalStore?.entries[selectedDate]);
      return {
        ...prev,
        [selectedDate]: updater(base),
      };
    });
  };

  const handleAnswerChange = (questionId: string, value: string, maxChars: number) => {
    if (isLocked) return;
    const clipped = value.slice(0, maxChars);
    const targetDate = selectedDate;

    setExpandedQuestionByDate((prev) =>
      prev[targetDate] === questionId ? prev : { ...prev, [targetDate]: questionId }
    );

    setDraftsByDate((prev) => {
      const base = prev[targetDate] ?? entryToDraft(journalStore?.entries[targetDate]);
      return {
        ...prev,
        [targetDate]: {
          ...base,
          answers: {
            ...base.answers,
            [questionId]: clipped,
          },
        },
      };
    });

    if (!journalStore) return;
    const configuredPillars = journalStore.config.pillars;
    const savedTargetEntry = journalStore.entries[targetDate];

    if (autoDetectTimerRef.current !== null) {
      window.clearTimeout(autoDetectTimerRef.current);
    }

    autoDetectTimerRef.current = window.setTimeout(() => {
      autoDetectTimerRef.current = null;
      setDraftsByDate((prev) => {
        const current = prev[targetDate] ?? entryToDraft(savedTargetEntry);
        const matchedSet = new Set(detectMatchingPillarIds(current.answers, configuredPillars));

        const nextPillars = { ...current.pillars };
        const nextAuto = { ...current.autoPillars };
        let changed = false;

        for (const pillar of configuredPillars) {
          const isMatched = matchedSet.has(pillar.id);
          const isDismissed = Boolean(current.dismissedAutoPillars[pillar.id]);
          const isCurrentlyTicked = Boolean(nextPillars[pillar.id]);
          const isCurrentlyAuto = Boolean(nextAuto[pillar.id]);

          if (isMatched) {
            if (!isCurrentlyTicked && !isDismissed) {
              nextPillars[pillar.id] = true;
              nextAuto[pillar.id] = true;
              changed = true;
            }
          } else if (isCurrentlyAuto) {
            // Only remove ticks added automatically; manual ticks stay untouched
            nextPillars[pillar.id] = false;
            nextAuto[pillar.id] = false;
            changed = true;
          }
        }

        if (!changed) return prev;
        return {
          ...prev,
          [targetDate]: {
            ...current,
            pillars: nextPillars,
            autoPillars: nextAuto,
          },
        };
      });
    }, 500);
  };

  const handleAppendQuickChip = (
    questionId: string,
    chip: string,
    maxChars: number,
    refMap: Record<string, HTMLTextAreaElement | null>
  ) => {
    if (isLocked) return;
    const current = activeDraft.answers[questionId] ?? '';
    const next = appendQuickChipText(current, chip, maxChars);
    if (next !== current) {
      handleAnswerChange(questionId, next, maxChars);
    } else if (current.length < maxChars) {
      refMap[questionId]?.focus();
    }
  };

  const handleFocusOwnChip = (
    questionId: string,
    refMap: Record<string, HTMLTextAreaElement | null>
  ) => {
    const el = refMap[questionId];
    if (!el) return;
    el.focus();
    const len = el.value.length;
    el.setSelectionRange(len, len);
  };

  const handleQuestionTextareaKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
    questionIndex: number,
    refMap: Record<string, HTMLTextAreaElement | null>,
    blurOnEscape = true
  ) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (!isLocked && journalStore) {
        setIsSubmitConfirmOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      if (!blurOnEscape) return;
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.blur();
      return;
    }

    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const targetIdx = e.shiftKey ? questionIndex - 1 : questionIndex + 1;
      if (targetIdx >= 0 && targetIdx < configuredQuestions.length) {
        e.preventDefault();
        const nextQuestion = configuredQuestions[targetIdx];
        setExpandedQuestion(nextQuestion.id);
        window.requestAnimationFrame(() => {
          const nextEl = refMap[nextQuestion.id];
          if (nextEl) {
            nextEl.focus();
            const len = nextEl.value.length;
            nextEl.setSelectionRange(len, len);
          }
        });
      }
    }
  };

  const handleToggleHabit = (habitId: string) => {
    if (isLocked) return;
    updateCurrentDraft((prev) => ({
      ...prev,
      habits: {
        ...prev.habits,
        [habitId]: !prev.habits[habitId],
      },
    }));
  };

  const handleRenameHabit = (habitId: string, nextName: string) => {
    if (!journalStore || isLocked) return;
    const nextHabits = habitsForDate.map((h) =>
      h.id === habitId ? { ...h, name: nextName } : h
    );
    const nextStore = applyHabitsForDateForward(journalStore, selectedDate, nextHabits);
    setJournalStore(nextStore);
    scheduleJournalSave(nextStore, (status) => setSaveState(status));
  };

  const handleAddHabit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!journalStore || isLocked) return;
    const trimmed = newHabitName.trim();
    if (!trimmed) return;
    const createdHabit = createHabitItem(trimmed);
    const nextStore = applyHabitsForDateForward(journalStore, selectedDate, [
      ...habitsForDate,
      createdHabit,
    ]);
    setJournalStore(nextStore);
    setNewHabitName('');
    scheduleJournalSave(nextStore, (status) => setSaveState(status));
    nodeData.onToast?.(`Added habit "${trimmed}" from ${selectedDate} onward`);
  };

  const handleConfirmRemoveHabit = () => {
    if (!journalStore || !habitToDelete || isLocked) return;
    const nextHabits = habitsForDate.filter((h) => h.id !== habitToDelete.id);
    const nextStore = applyHabitsForDateForward(journalStore, selectedDate, nextHabits);
    setJournalStore(nextStore);
    scheduleJournalSave(nextStore, (status) => setSaveState(status));
    nodeData.onToast?.(`Removed "${habitToDelete.name || 'habit'}" from ${selectedDate} onward`);
    setHabitToDelete(null);
  };

  const handleTogglePillar = (pillarId: string) => {
    if (isLocked) return;
    updateCurrentDraft((prev) => {
      const wasChecked = Boolean(prev.pillars[pillarId]);
      if (wasChecked) {
        const wasAuto = Boolean(prev.autoPillars[pillarId]);
        return {
          ...prev,
          pillars: {
            ...prev.pillars,
            [pillarId]: false,
          },
          autoPillars: {
            ...prev.autoPillars,
            [pillarId]: false,
          },
          dismissedAutoPillars: wasAuto
            ? { ...prev.dismissedAutoPillars, [pillarId]: true }
            : prev.dismissedAutoPillars,
        };
      }

      return {
        ...prev,
        pillars: {
          ...prev.pillars,
          [pillarId]: true,
        },
        autoPillars: {
          ...prev.autoPillars,
          [pillarId]: false,
        },
      };
    });
  };

  const handleUnlockEntry = async () => {
    if (!journalStore || !savedEntry || !savedEntry.locked) return;
    const targetDate = selectedDate;
    const nextEntry: JournalEntry = {
      ...savedEntry,
      locked: false,
      updatedAt: new Date().toISOString(),
    };
    const nextStore: JournalStore = {
      ...journalStore,
      entries: {
        ...journalStore.entries,
        [targetDate]: nextEntry,
      },
    };

    setIsUnlockConfirmOpen(false);
    setSaveState('saving');
    const res = await saveJournalStoreDetailedAsync(nextStore);
    if (!res.ok) {
      if (res.reason === 'conflict') {
        setPendingConflictStore(nextStore);
        setSaveState('conflict');
        nodeData.onToast?.('Data changed on disk by another process - reload');
      } else {
        setSaveState('error');
        nodeData.onToast?.('Error: Failed to unlock journal entry on disk!');
      }
      return;
    }

    setPendingConflictStore(null);
    setSaveState('saved');
    setJournalStore(nextStore);
    setDraftsByDate((prev) => {
      if (!(targetDate in prev)) return prev;
      const next = { ...prev };
      delete next[targetDate];
      return next;
    });
    nodeData.onToast?.(`Unlocked journal for ${targetDate}`);
    nodeData.onActivity?.(`Unlocked journal (${targetDate})`, id);
  };

  const handleSaveEntry = async (shouldLock: boolean) => {
    if (!journalStore || isLocked) return;
    const targetDate = selectedDate;

    const nextEntry: JournalEntry = {
      date: targetDate,
      answers: { ...activeDraft.answers },
      habits: { ...activeDraft.habits },
      pillars: { ...activeDraft.pillars },
      autoPillars: { ...activeDraft.autoPillars },
      dismissedAutoPillars: { ...activeDraft.dismissedAutoPillars },
      locked: shouldLock,
      updatedAt: new Date().toISOString(),
    };

    const nextStore: JournalStore = {
      ...journalStore,
      entries: {
        ...journalStore.entries,
        [targetDate]: nextEntry,
      },
    };

    setIsSubmitConfirmOpen(false);
    setSaveState('saving');
    const res = await saveJournalStoreDetailedAsync(nextStore);
    if (!res.ok) {
      if (res.reason === 'conflict') {
        setPendingConflictStore(nextStore);
        setSaveState('conflict');
        nodeData.onToast?.('Data changed on disk by another process - reload');
      } else {
        setSaveState('error');
        nodeData.onToast?.('Error: Failed to save journal entry to disk!');
      }
      return;
    }

    setPendingConflictStore(null);
    setSaveState('saved');
    setJournalStore(nextStore);
    setDraftsByDate((prev) => {
      const next = { ...prev };
      delete next[targetDate];
      return next;
    });

    nodeData.onToast?.(
      shouldLock
        ? `Submitted & locked journal for ${targetDate}`
        : `Saved journal draft for ${targetDate}`
    );
    nodeData.onActivity?.(
      shouldLock
        ? `Submitted & locked journal (${targetDate})`
        : `Saved journal entry (${targetDate})`,
      id
    );
  };

  const totalPillars = journalStore?.config.pillars.length ?? 8;
  const pillarsDone = journalStore
    ? journalStore.config.pillars.filter((p) => Boolean(activeDraft.pillars[p.id])).length
    : 0;
  const habitsDone = journalStore
    ? habitsForDate.filter((h) => Boolean(activeDraft.habits[h.id])).length
    : 0;

  // SVG progress ring geometry (r = 30)
  const ringRadius = 30;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringRatio = totalPillars > 0 ? pillarsDone / totalPillars : 0;
  const ringDashOffset = ringCircumference * (1 - ringRatio);

  const gradientId = useId();
  const monthCells = journalStore
    ? getMonthCalendarCells(viewMonth.year, viewMonth.month, journalStore, todayKey)
    : [];
  const totalLoggedEntries = journalStore ? getTotalLoggedEntriesCount(journalStore) : 0;
  const currentStreak = journalStore ? computeCurrentStreak(journalStore, todayKey) : 0;
  const longestStreak = journalStore ? computeLongestStreak(journalStore) : 0;
  const consistencyPct = journalStore ? computeConsistency30Days(journalStore, todayKey) : 0;
  const trendPoints = journalStore ? getLast7DaysTrend(journalStore, todayKey) : [];
  const recentEntries = journalStore ? getRecentLoggedEntries(journalStore, 5) : [];

  // SVG 7-day trend geometry (260 x 118 coordinate space)
  const chartW = 260;
  const chartH = 118;
  const padL = 18;
  const padR = 14;
  const padT = 12;
  const padB = 22;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const maxTrendY = Math.max(1, totalPillars);
  const svgPoints = trendPoints.map((pt, idx) => {
    const x =
      trendPoints.length > 1
        ? padL + (idx / (trendPoints.length - 1)) * plotW
        : padL + plotW / 2;
    const y = padT + plotH - (pt.pillarsDone / maxTrendY) * plotH;
    return { ...pt, x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });
  const linePath =
    svgPoints.length > 0
      ? svgPoints.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ')
      : '';
  const areaPath =
    svgPoints.length > 1
      ? `${linePath} L ${svgPoints[svgPoints.length - 1].x} ${padT + plotH} L ${svgPoints[0].x} ${
          padT + plotH
        } Z`
      : '';

  const renderLockedUnlockBar = (compact = false) => (
    <div
      className={`nodrag shrink-0 flex items-center gap-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/80 text-xs font-semibold ${
        compact ? 'px-2.5 py-1' : 'px-2.5 py-1.5'
      }`}
      title="This day has been submitted and locked"
    >
      <span className="inline-flex items-center gap-1.5">
        <Lock className="w-3.5 h-3.5 shrink-0" />
        <span>Submitted &amp; Locked</span>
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
  );

  const renderJournalWorkspace = () =>
    journalStore ? (
      <div className="flex-1 min-h-0 grid grid-cols-12 gap-3.5">
        {/* Left Column (5 cols): Today's Journal Prompts */}
        <section className="col-span-5 min-h-0 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5">
          <div className="pb-2.5 mb-2.5 border-b border-slate-200/70 dark:border-slate-800 shrink-0 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-semibold tracking-[-0.02em] text-sm flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-indigo-500" />
                Today&apos;s Journal
              </h4>
              <div className="nodrag flex items-center gap-2 shrink-0">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {
                    configuredQuestions.filter(
                      (q) => (activeDraft.answers[q.id] ?? '').trim().length > 0
                    ).length
                  }{' '}
                  of {configuredQuestions.length} answered
                </span>
                <button
                  type="button"
                  onClick={handleOpenFocusMode}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:border-indigo-400 text-xs font-semibold text-slate-700 dark:text-slate-200 transition"
                  title="Open large full-screen Focus Mode"
                >
                  <Maximize2 className="w-3 h-3 text-indigo-500 dark:text-indigo-400" />
                  Focus
                </button>
              </div>
            </div>
            <div
              className="nodrag flex items-center gap-1.5"
              aria-label="Journal completion progress"
            >
              {configuredQuestions.map((q, idx) => {
                const filled = (activeDraft.answers[q.id] ?? '').trim().length > 0;
                const isActive = q.id === activeQuestionId;
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setExpandedQuestion(q.id)}
                    title={`Question ${idx + 1}: ${q.title}`}
                    className={`h-1.5 flex-1 rounded-full transition-all ${
                      filled
                        ? 'bg-emerald-500 dark:bg-emerald-400'
                        : isActive
                          ? 'bg-indigo-400/50 dark:bg-indigo-500/45'
                          : 'bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700'
                    }`}
                  />
                );
              })}
            </div>
          </div>

          <div className="nowheel flex-1 min-h-0 overflow-y-auto space-y-2 pr-1">
            {journalStore.config.questions.map((q, idx) => {
              const value = activeDraft.answers[q.id] ?? '';
              const trimmed = value.trim();
              const isAnswered = trimmed.length > 0;
              const count = value.length;
              const counterColorClass = getCharCounterClass(count, q.maxChars);
              const isExpanded = q.id === activeQuestionId;

              if (!isExpanded) {
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setExpandedQuestion(q.id)}
                    className={`nodrag w-full text-left rounded-xl bg-white/80 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-800 px-3 py-2.5 flex items-center gap-2.5 transition ${
                      isLocked
                        ? 'opacity-90'
                        : 'hover:bg-white dark:hover:bg-slate-800/80 hover:border-indigo-300 dark:hover:border-indigo-500/50'
                    }`}
                  >
                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${
                        isAnswered
                          ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/40'
                          : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {isAnswered ? <Check className="w-3 h-3" /> : idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-800 dark:text-[#f1f4ff] truncate">
                        {q.title}
                      </div>
                      <div
                        className={`text-xs truncate ${
                          isAnswered
                            ? 'text-slate-600 dark:text-slate-200'
                            : 'text-slate-500 dark:text-slate-300/85 italic'
                        }`}
                      >
                        {isAnswered ? trimmed : 'Not answered yet'}
                      </div>
                    </div>
                    <span
                      className={`text-xs font-semibold font-mono shrink-0 ${counterColorClass}`}
                    >
                      {count}/{q.maxChars}
                    </span>
                    <ChevronDown className="w-3.5 h-3.5 text-slate-500 dark:text-slate-300 shrink-0" />
                  </button>
                );
              }

              return (
                <div
                  key={q.id}
                  className={`rounded-xl p-3 space-y-2 transition-all border ${
                    isLocked
                      ? 'bg-slate-100/70 dark:bg-slate-900/75 border-slate-200/90 dark:border-slate-800'
                      : 'bg-white dark:bg-slate-800/70 border-indigo-400/90 dark:border-indigo-400/80 ring-1 ring-indigo-500/35 shadow-[0_0_20px_-4px_rgba(99,102,241,0.4)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <span
                        className={`w-5 h-5 mt-0.5 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${
                          isAnswered
                            ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/40'
                            : 'bg-indigo-500/20 text-indigo-600 dark:text-indigo-300'
                        }`}
                      >
                        {isAnswered ? <Check className="w-3 h-3" /> : idx + 1}
                      </span>
                      <div className="min-w-0">
                        <label
                          htmlFor={`journal-${id}-${q.id}`}
                          className="block text-[14px] font-semibold leading-snug text-slate-800 dark:text-[#f1f4ff]"
                        >
                          {q.title}
                        </label>
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                          {getJournalQuestionHint(q.id, idx, q.maxChars)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isLocked && (
                        <span title="Locked — read-only" className="inline-flex items-center">
                          <Lock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        </span>
                      )}
                      <span
                        className={`text-xs font-semibold font-mono ${counterColorClass}`}
                      >
                        {count}/{q.maxChars}
                      </span>
                    </div>
                  </div>
                  <textarea
                    ref={(el) => {
                      textareaRefs.current[q.id] = el;
                    }}
                    id={`journal-${id}-${q.id}`}
                    maxLength={q.maxChars}
                    readOnly={isLocked}
                    value={value}
                    onChange={(e) => {
                      e.currentTarget.style.height = 'auto';
                      e.currentTarget.style.height = `${Math.max(200, e.currentTarget.scrollHeight)}px`;
                      handleAnswerChange(q.id, e.target.value, q.maxChars);
                    }}
                    onFocus={() => setExpandedQuestion(q.id)}
                    onKeyDown={(e) => handleQuestionTextareaKeyDown(e, idx, textareaRefs.current)}
                    placeholder={isLocked ? 'No response recorded.' : 'Write your reflection...'}
                    style={{ minHeight: '200px', fontSize: '13.5px', lineHeight: 1.6 }}
                    className={`nodrag nowheel w-full min-h-[200px] max-h-[340px] resize-none overflow-y-auto bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-700/80 rounded-lg px-3 py-2 text-[13.5px] leading-[1.6] text-slate-800 dark:text-[#f1f4ff] placeholder:text-slate-500/60 dark:placeholder:text-[#f1f4ff]/60 outline-none transition ${
                      isLocked
                        ? 'opacity-90 cursor-default'
                        : 'focus:border-indigo-400 dark:focus:border-indigo-400'
                    }`}
                  />
                  {(q.id === 'q-wasted' || idx === 1) && !isLocked && (
                    <div className="nodrag flex items-center flex-wrap gap-1.5 pt-0.5">
                      {WASTE_TIME_QUICK_CHIPS.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() =>
                            handleAppendQuickChip(q.id, chip, q.maxChars, textareaRefs.current)
                          }
                          className="px-2 py-0.5 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-900/80 hover:border-indigo-400 dark:hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 text-xs font-medium text-slate-600 dark:text-slate-200 transition"
                        >
                          {chip}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => handleFocusOwnChip(q.id, textareaRefs.current)}
                        className="px-2 py-0.5 rounded-full border border-dashed border-indigo-300 dark:border-indigo-700 bg-indigo-50/60 dark:bg-indigo-950/40 hover:border-indigo-400 text-xs font-semibold text-indigo-600 dark:text-indigo-300 transition"
                      >
                        + Own
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Right Column (7 cols): Habits + Today at a Glance + Phase B Dashboard */}
        <div className="col-span-7 min-h-0 flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3 h-[300px] shrink-0">
            {/* Habit Tracker (Today) — typeable inline & addable (applies selectedDate -> forward) */}
            <section className="min-h-0 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5">
              <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-200/70 dark:border-slate-800 shrink-0">
                <h4 className="font-semibold tracking-[-0.02em] text-sm flex items-center gap-1.5">
                  <Flame className="w-4 h-4 text-orange-500" />
                  Habit Tracker (Today)
                </h4>
                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  {habitsDone}/{habitsForDate.length} done
                </span>
              </div>

              <div className="nowheel flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-1">
                {habitsForDate.map((habit) => {
                  const checked = Boolean(activeDraft.habits[habit.id]);
                  return (
                    <div
                      key={habit.id}
                      className={`group/habit flex items-center gap-2 px-2.5 py-1.5 rounded-xl border transition ${
                        checked
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300/80 dark:border-emerald-700/60 text-emerald-900 dark:text-emerald-200'
                          : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={isLocked}
                        onClick={() => handleToggleHabit(habit.id)}
                        aria-label={`Toggle ${habit.name || 'habit'}`}
                        className={`nodrag w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition ${
                          checked
                            ? 'bg-emerald-500 border-emerald-500 text-white'
                            : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                        } ${isLocked ? 'opacity-85 cursor-default' : ''}`}
                      >
                        {checked && <Check className="w-3 h-3 stroke-[3]" />}
                      </button>

                      <input
                        type="text"
                        value={habit.name}
                        readOnly={isLocked}
                        disabled={isLocked}
                        onChange={(e) => handleRenameHabit(habit.id, e.target.value)}
                        onBlur={(e) => {
                          if (isLocked) return;
                          const trimmed = e.target.value.trim();
                          if (!trimmed) {
                            handleRenameHabit(habit.id, 'Untitled Habit');
                          } else if (trimmed !== e.target.value) {
                            handleRenameHabit(habit.id, trimmed);
                          }
                        }}
                        placeholder="Habit name..."
                        className={`nodrag flex-1 min-w-0 bg-transparent text-xs font-medium leading-snug outline-none placeholder:text-slate-400 ${
                          isLocked ? 'cursor-default opacity-90' : ''
                        }`}
                      />

                      {!isLocked && (
                        <button
                          type="button"
                          onClick={() =>
                            setHabitToDelete({
                              id: habit.id,
                              name: habit.name.trim() || 'Untitled Habit',
                            })
                          }
                          title={`Remove habit from ${selectedDate} onward`}
                          aria-label={`Remove ${habit.name || 'habit'}`}
                          className="nodrag opacity-0 group-hover/habit:opacity-100 focus:opacity-100 p-0.5 rounded hover:bg-red-500/15 text-slate-400 hover:text-red-500 transition shrink-0"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {isLocked ? (
                <div className="mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-800 shrink-0 flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                  <Lock className="w-3 h-3 shrink-0" />
                  <span>Day submitted — habits are read-only</span>
                </div>
              ) : (
                <form
                  onSubmit={handleAddHabit}
                  className="nodrag flex items-center gap-1.5 mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-800 shrink-0"
                >
                  <input
                    type="text"
                    value={newHabitName}
                    onChange={(e) => setNewHabitName(e.target.value)}
                    placeholder="Add new habit..."
                    className="flex-1 min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1 text-xs outline-none focus:border-indigo-400 dark:focus:border-indigo-500 transition"
                  />
                  <button
                    type="submit"
                    disabled={!newHabitName.trim() || !journalStore}
                    className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1 transition shrink-0"
                    title={`Add habit from ${selectedDate} onward`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </form>
              )}
            </section>

            {/* Today at a Glance (Ring + Pillar Checklist) */}
            <section className="min-h-0 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5">
              <div className="flex items-center justify-between gap-2 pb-2 mb-2.5 border-b border-slate-200/70 dark:border-slate-800 shrink-0">
                <h4 className="font-semibold tracking-[-0.02em] text-sm flex items-center gap-1.5">
                  <Target className="w-4 h-4 text-indigo-500" />
                  Today at a Glance
                </h4>
                <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-300">
                  {pillarsDone}/{totalPillars} pillars
                </span>
              </div>

              {/* Ring summary */}
              <div className="flex items-center gap-3 mb-2 px-2 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shrink-0">
                <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
                  <svg className="w-16 h-16 -rotate-90" viewBox="0 0 72 72">
                    <circle
                      cx="36"
                      cy="36"
                      r={ringRadius}
                      fill="none"
                      strokeWidth="6"
                      className="stroke-slate-200 dark:stroke-slate-800"
                    />
                    <circle
                      cx="36"
                      cy="36"
                      r={ringRadius}
                      fill="none"
                      strokeWidth="6"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringDashOffset}
                      className="stroke-indigo-500 transition-all duration-300"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      {pillarsDone}/{totalPillars}
                    </span>
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300 mt-0.5">
                      pillars
                    </span>
                  </div>
                </div>

                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    Daily Life Pillars
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">
                    {pillarsDone === totalPillars
                      ? 'All pillars covered for this day!'
                      : `Check off the pillars you invested time in on ${selectedDate}.`}
                  </p>
                </div>
              </div>

              {/* Pillar Checklist */}
              <div className="nowheel flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-1">
                {journalStore.config.pillars.map((pillar) => {
                  const checked = Boolean(activeDraft.pillars[pillar.id]);
                  const isAuto = checked && Boolean(activeDraft.autoPillars[pillar.id]);
                  return (
                    <button
                      key={pillar.id}
                      type="button"
                      disabled={isLocked}
                      onClick={() => handleTogglePillar(pillar.id)}
                      className={`nodrag w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left transition ${
                        checked
                          ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-300/80 dark:border-indigo-700/60 text-indigo-900 dark:text-indigo-200'
                          : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 text-slate-700 dark:text-slate-200'
                      } ${isLocked ? 'opacity-90 cursor-default' : ''}`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 transition ${
                            checked
                              ? 'bg-indigo-500 border-indigo-500 text-white'
                              : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                          }`}
                        >
                          {checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                        </span>
                        <span className="text-xs font-medium truncate">{pillar.name}</span>
                      </div>

                      {isAuto && (
                        <span
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900/70 text-indigo-700 dark:text-indigo-300 text-xs font-semibold shrink-0"
                          title="Auto-detected from your journal answers"
                        >
                          <Sparkles className="w-2.5 h-2.5" />
                          auto
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Phase B Analytics Grid */}
          <div className="flex-1 min-h-0 grid grid-cols-2 gap-3">
            {/* Left Bottom Column: Monthly Overview + Recent Entries */}
            <div className="min-h-0 flex flex-col gap-3">
              {/* 1. Monthly Overview Heatmap */}
              <section className="shrink-0 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3">
                <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-slate-200/70 dark:border-slate-800">
                  <h4 className="font-semibold tracking-[-0.02em] text-xs flex items-center gap-1.5">
                    <CalendarDays className="w-3.5 h-3.5 text-emerald-500" />
                    Monthly Overview
                  </h4>
                  <div className="nodrag flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => shiftViewMonth(-1)}
                      className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
                      title="Previous month"
                      aria-label="Previous month"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-xs font-semibold min-w-[92px] text-center text-slate-700 dark:text-slate-200">
                      {formatMonthYearLabel(viewMonth.year, viewMonth.month)}
                    </span>
                    <button
                      type="button"
                      onClick={() => shiftViewMonth(1)}
                      className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
                      title="Next month"
                      aria-label="Next month"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Weekday header (Mon-Sun) */}
                <div className="grid grid-cols-7 gap-1 mb-1">
                  {WEEKDAY_HEADERS.map((label, idx) => (
                    <div
                      key={`${label}-${idx}`}
                      className="text-center text-xs font-semibold text-slate-600 dark:text-slate-300"
                    >
                      {label}
                    </div>
                  ))}
                </div>

                {/* Calendar cells */}
                <div className="grid grid-cols-7 gap-1">
                  {monthCells.map((cell, idx) => {
                    if (!cell.dateKey || cell.dayOfMonth === null) {
                      return <div key={`empty-${idx}`} className="h-[22px] rounded" />;
                    }
                    const isSelectedCell = cell.dateKey === selectedDate;
                    const cellDateKey = cell.dateKey;
                    return (
                      <button
                        key={cellDateKey}
                        type="button"
                        onClick={() => selectDateAndSyncMonth(cellDateKey)}
                        title={`${cellDateKey}: ${
                          cell.isLogged
                            ? `${cell.pillarsDone}/${cell.totalPillars} pillars (${cell.level})`
                            : 'No Log'
                        }`}
                        className={`nodrag h-[22px] rounded border text-xs font-semibold flex items-center justify-center transition ${
                          HEATMAP_CELL_CLASSES[cell.level]
                        } ${
                          isSelectedCell
                            ? 'ring-2 ring-indigo-500 ring-offset-1 dark:ring-offset-slate-900 z-10'
                            : cell.isToday
                              ? 'ring-1 ring-amber-500'
                              : 'hover:opacity-85'
                        }`}
                      >
                        {cell.dayOfMonth}
                      </button>
                    );
                  })}
                </div>

                {/* Legend */}
                <div className="flex items-center justify-end gap-2.5 mt-2 pt-1 border-t border-slate-200/60 dark:border-slate-800/80 text-xs text-slate-600 dark:text-slate-300">
                  {(
                    [
                      ['none', 'No Log'],
                      ['partial', 'Partial'],
                      ['good', 'Good'],
                      ['great', 'Great'],
                    ] as const
                  ).map(([level, label]) => (
                    <span key={level} className="inline-flex items-center gap-1">
                      <span
                        className={`w-2.5 h-2.5 rounded-xs border ${HEATMAP_CELL_CLASSES[level]}`}
                      />
                      {label}
                    </span>
                  ))}
                </div>
              </section>

              {/* 3. Recent Entries (5 latest logged days) */}
              <section className="flex-1 min-h-0 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3">
                <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-slate-200/70 dark:border-slate-800 shrink-0">
                  <h4 className="font-semibold tracking-[-0.02em] text-xs flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-indigo-500" />
                    Recent Entries
                  </h4>
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    Latest {Math.min(5, recentEntries.length)}
                  </span>
                </div>

                {recentEntries.length === 0 ? (
                  <div className="flex-1 flex items-center justify-center text-xs text-slate-600 dark:text-slate-300">
                    Save an entry to see recent logs here.
                  </div>
                ) : (
                  <div className="nowheel flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-0.5">
                    {recentEntries.map((item) => {
                      const isSelectedItem = item.dateKey === selectedDate;
                      return (
                        <button
                          key={item.dateKey}
                          type="button"
                          onClick={() => selectDateAndSyncMonth(item.dateKey)}
                          className={`nodrag w-full flex items-center gap-2 px-2 py-1 rounded-lg border text-left transition ${
                            isSelectedItem
                              ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-300 dark:border-indigo-700'
                              : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-slate-700'
                          }`}
                        >
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 shrink-0 w-[48px]">
                            {formatShortDate(item.dateKey)}
                          </span>
                          <span className="text-xs text-slate-600 dark:text-slate-300 truncate flex-1 min-w-0">
                            {item.summary}
                          </span>
                          <span className="text-xs font-semibold px-1.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-300 shrink-0">
                            {item.pillarsDone}/{item.totalPillars}
                          </span>
                          <ChevronRight className="w-3.5 h-3.5 text-slate-500 dark:text-slate-300 shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>

            {/* Right Bottom Column: Streaks & Stats + Trend (Last 7 Days) */}
            <section className="min-h-0 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3">
              <div className="flex items-center justify-between gap-2 pb-1.5 mb-2.5 border-b border-slate-200/70 dark:border-slate-800 shrink-0">
                <h4 className="font-semibold tracking-[-0.02em] text-xs flex items-center gap-1.5">
                  <BarChart3 className="w-3.5 h-3.5 text-indigo-500" />
                  Streaks &amp; Stats
                </h4>
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Best: {longestStreak}d
                </span>
              </div>

              {/* Three KPI tiles: Day Streak, Entries (total), Consistency % */}
              <div className="grid grid-cols-3 gap-2 mb-3 shrink-0">
                <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-2.5 py-2">
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
                    Day Streak
                  </p>
                  <p className="text-base font-bold text-orange-500 leading-tight mt-0.5">
                    {currentStreak}d
                  </p>
                </div>
                <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-2.5 py-2">
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
                    Entries
                  </p>
                  <p className="text-base font-bold text-indigo-600 dark:text-indigo-400 leading-tight mt-0.5">
                    {totalLoggedEntries}
                  </p>
                </div>
                <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-2.5 py-2">
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
                    Consistency
                  </p>
                  <p className="text-base font-bold text-emerald-600 dark:text-emerald-400 leading-tight mt-0.5">
                    {consistencyPct}%
                  </p>
                </div>
              </div>

              {/* Trend (Last 7 Days) SVG line/area chart */}
              <div className="flex-1 min-h-0 flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-2.5">
                <div className="flex items-center justify-between gap-2 mb-1 shrink-0">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1">
                    <TrendingUp className="w-3.5 h-3.5 text-indigo-500" />
                    Trend (Last 7 Days)
                  </span>
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    Pillars / {totalPillars}
                  </span>
                </div>

                <div className="flex-1 min-h-0 flex items-center justify-center">
                  <svg
                    viewBox={`0 0 ${chartW} ${chartH}`}
                    className="w-full h-full overflow-visible"
                    role="img"
                    aria-label="Pillars trend over last 7 days"
                  >
                    <defs>
                      <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#6366f1" stopOpacity="0.32" />
                        <stop offset="100%" stopColor="#6366f1" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>

                    {/* Horizontal guide lines */}
                    {[0, 0.5, 1].map((frac) => {
                      const gy = Number((padT + plotH * (1 - frac)).toFixed(1));
                      const labelVal = Math.round(maxTrendY * frac);
                      return (
                        <g key={frac}>
                          <line
                            x1={padL}
                            y1={gy}
                            x2={chartW - padR}
                            y2={gy}
                            className="stroke-slate-200 dark:stroke-slate-800"
                            strokeWidth="1"
                            strokeDasharray={frac === 0 ? undefined : '3 3'}
                          />
                          <text
                            x={padL - 5}
                            y={gy + 3}
                            textAnchor="end"
                            className="fill-slate-600 dark:fill-slate-300 text-xs font-mono"
                          >
                            {labelVal}
                          </text>
                        </g>
                      );
                    })}

                    {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}
                    {linePath && (
                      <path
                        d={linePath}
                        fill="none"
                        stroke="#6366f1"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    )}

                    {svgPoints.map((pt) => {
                      const active = pt.dateKey === selectedDate;
                      return (
                        <g key={pt.dateKey}>
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r={active ? 4.2 : 3}
                            className={`cursor-pointer transition-all ${
                              active
                                ? 'fill-amber-400 stroke-indigo-600'
                                : pt.isLogged
                                  ? 'fill-indigo-500 stroke-white dark:stroke-slate-900'
                                  : 'fill-slate-300 dark:fill-slate-700 stroke-white dark:stroke-slate-900'
                            }`}
                            strokeWidth="1.5"
                            onClick={() => selectDateAndSyncMonth(pt.dateKey)}
                          >
                            <title>
                              {pt.dayLabel} ({pt.dateKey}): {pt.pillarsDone}/{pt.totalPillars} pillars
                            </title>
                          </circle>
                          <text
                            x={pt.x}
                            y={chartH - 5}
                            textAnchor="middle"
                            className={`text-xs font-semibold ${
                              active
                                ? 'fill-indigo-600 dark:fill-indigo-300'
                                : 'fill-slate-600 dark:fill-slate-300'
                            }`}
                          >
                            {pt.dayLabel}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    ) : null;

  return (
    <div
      onWheelCapture={handleCtrlWheelZoom}
      className={`group/card bg-white dark:bg-slate-900 border-2 rounded-2xl shadow-xl w-[1100px] min-w-[1100px] max-w-[1100px] h-[760px] min-h-[760px] max-h-[760px] flex flex-col overflow-hidden text-slate-800 dark:text-slate-100 transition-all ${
        selected
          ? 'border-indigo-500 ring-2 ring-indigo-500/80 shadow-2xl'
          : `border-slate-200 dark:border-slate-700/80 hover:border-indigo-400 ${positionLocked ? LOCKED_CARD_RING_CLASS : ''}`
      }`}
    >
      <Handle
        type="target"
        position={Position.Top}
        className={`!w-2.5 !h-2.5 !bg-indigo-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />

      {/* Top Header + Date Navigator + Save Button */}
      <div className="flex items-center justify-between gap-4 px-5 py-3 border-b border-slate-100 dark:border-slate-800 shrink-0 bg-slate-50/80 dark:bg-slate-900/95">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <BookOpen className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3
                onDoubleClick={handleZoomToCard}
                title="Double-click to zoom canvas to this card"
                className="font-semibold tracking-[-0.02em] text-base leading-tight cursor-pointer"
              >
                {nodeData.title || 'Daily Journal'}
              </h3>
              {isLocked ? (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-xs font-semibold"
                  title="Submitted and locked — read-only"
                >
                  <Lock className="w-3 h-3" />
                  Locked
                </span>
              ) : (
                hasUnsavedChanges && (
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-xs font-semibold"
                    title="Unsaved changes on this date"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                    Unsaved
                  </span>
                )
              )}
              {saveState === 'error' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300 text-xs font-semibold">
                  Save Error
                </span>
              ) : !hasUnsavedChanges && saveState === 'saving' ? (
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Saving...
                </span>
              ) : null}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {journalStore
                ? `${totalLoggedEntries} saved ${totalLoggedEntries === 1 ? 'entry' : 'entries'}`
                : 'Personal offline journal'}
            </p>
          </div>
        </div>

        {/* Date Navigator */}
        <div className="nodrag flex items-center gap-1.5 bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-xl px-2 py-1 shadow-xs">
          <button
            type="button"
            onClick={() => selectDateAndSyncMonth(shiftDateKey(selectedDate, -1))}
            className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
            title="Previous day"
            aria-label="Previous day"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-1.5 px-2 min-w-[175px] justify-center">
            <Calendar className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
            <span className="text-xs font-semibold tracking-tight">
              {formatReadableDate(selectedDate)}
            </span>
          </div>

          <button
            type="button"
            onClick={() => selectDateAndSyncMonth(shiftDateKey(selectedDate, 1))}
            className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
            title="Next day"
            aria-label="Next day"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <div className="w-[1px] h-4 bg-slate-200 dark:bg-slate-700 mx-0.5" />

          <button
            type="button"
            onClick={() => selectDateAndSyncMonth(todayKey)}
            disabled={isToday}
            className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition ${
              isToday
                ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 cursor-default'
                : 'hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200'
            }`}
          >
            Today
          </button>
        </div>

        {/* Export + Focus + History + Save + Delete */}
        <div className="nodrag flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              nodeData.onActivity?.('Opened Export report (Journal)', id);
              setIsExportOpen(true);
            }}
            disabled={!journalStore}
            className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition disabled:opacity-50"
            title="Export report"
            aria-label="Export report"
          >
            <Download className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleOpenCardFocusMode}
            disabled={!journalStore}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:border-indigo-400/60 text-indigo-600 dark:text-indigo-300 text-xs font-semibold transition disabled:opacity-50"
            title="Open full Daily Journal Focus Mode"
            aria-label="Open full Daily Journal Focus Mode"
          >
            <Maximize2 className="w-4 h-4" />
            <span>Focus</span>
          </button>

          <button
            type="button"
            onClick={() => setIsHistoryOpen(true)}
            disabled={!journalStore}
            className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition disabled:opacity-50"
            title="Journal History & Report"
            aria-label="Journal History & Report"
          >
            <History className="w-4 h-4" />
          </button>

          {isLocked ? (
            renderLockedUnlockBar(false)
          ) : (
            <button
              type="button"
              onClick={() => setIsSubmitConfirmOpen(true)}
              disabled={!journalStore}
              className={`relative flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold shadow-sm transition disabled:opacity-50 ${
                hasUnsavedChanges
                  ? 'bg-indigo-600 hover:bg-indigo-700 text-white ring-2 ring-amber-400/70'
                  : 'bg-indigo-600 hover:bg-indigo-700 text-white'
              }`}
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Today&apos;s Journal</span>
              {hasUnsavedChanges && (
                <span
                  className="w-2 h-2 rounded-full bg-amber-300 shrink-0"
                  aria-label="Unsaved changes"
                />
              )}
            </button>
          )}

          <CardPositionLockButton
            locked={positionLocked}
            onToggle={() => nodeData.onTogglePositionLock?.(id)}
          />

          <button
            type="button"
            onClick={() => nodeData.onDelete?.(id)}
            className="p-1.5 hover:bg-red-500/10 text-red-500 rounded-lg transition"
            title="Remove journal card (entries stay saved)"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Body */}
      <div className="flex-1 min-h-0 p-4 overflow-hidden flex flex-col">
        {saveState === 'conflict' && journalStore && (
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
                    const target = pendingConflictStore ?? journalStore;
                    const res = await saveJournalStoreDetailedAsync(target, { force: true });
                    if (res.ok) {
                      setJournalStore(target);
                      setPendingConflictStore(null);
                      setSaveState('saved');
                      nodeData.onToast?.('Overwrote disk journal with current changes.');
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
        {recoveredInfo && journalStore && (
          <div className="nodrag mb-2.5 shrink-0 rounded-xl border border-amber-400/70 bg-amber-50/90 dark:bg-amber-950/60 px-3 py-2 flex items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-100">
            <span className="truncate">
              <strong>Recovered from backup, not saved yet:</strong> {recoveredInfo.file}
              {recoveredInfo.date ? ` (${new Date(recoveredInfo.date).toLocaleString()})` : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                void (async () => {
                  const ok = await acceptJournalRecoveryAsync(journalStore);
                  if (ok) {
                    setRecoveredInfo(null);
                    setSaveState('saved');
                    nodeData.onToast?.('Recovered journal confirmed and saved.');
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
                    Unable to Load Journal File
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                    UR_SPACE refused to overwrite your journal because the file and backups could not be parsed cleanly.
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
                className="nodrag inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Load
              </button>
            </div>
          </div>
        ) : !journalStore ? (
          <div className="flex-1 flex items-center justify-center text-xs font-medium text-slate-500 dark:text-slate-300">
            Loading journal entries...
          </div>
        ) : isCardFocusModeOpen ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 text-center">
            <div className="w-10 h-10 rounded-2xl bg-indigo-500/15 text-indigo-500 dark:text-indigo-400 flex items-center justify-center">
              <Maximize2 className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              Editing in Daily Journal Focus Mode...
            </p>
            <button
              type="button"
              onClick={() => setIsCardFocusModeOpen(false)}
              className="nodrag px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition"
            >
              Return to Card
            </button>
          </div>
        ) : (
          renderJournalWorkspace()
        )}
      </div>

      <Handle
        type="source"
        position={Position.Bottom}
        className={`!w-2.5 !h-2.5 !bg-indigo-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />

      {isHistoryOpen && journalStore && (
        <JournalHistoryModal
          store={journalStore}
          onClose={() => setIsHistoryOpen(false)}
          onOpenDateInCard={(dateKey) => selectDateAndSyncMonth(dateKey)}
        />
      )}

      {isExportOpen && journalStore && (
        <ExportStatementDialog
          origin="journal"
          initialPreset="last_30"
          initialInclude={{ sleep: false, journal: true, habits: false }}
          initialJournalStore={journalStore}
          onClose={() => setIsExportOpen(false)}
        />
      )}

      {isCardFocusModeOpen &&
        journalStore &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Daily Journal Focus Mode"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setIsCardFocusModeOpen(false);
              }
            }}
            className="fixed inset-0 z-[105] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[1180px] h-[90vh] rounded-2xl bg-white dark:bg-slate-900/95 border border-indigo-400/70 dark:border-indigo-400/60 ring-1 ring-indigo-500/30 shadow-[0_0_40px_-8px_rgba(99,102,241,0.45)] flex flex-col overflow-hidden text-slate-800 dark:text-slate-100"
            >
              {/* Focus Header */}
              <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 flex items-center justify-between gap-3 flex-wrap shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                    <BookOpen className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold tracking-[-0.02em] text-sm">
                        Focus Mode · Daily Journal · {formatReadableDate(selectedDate)}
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
                      {totalLoggedEntries} saved {totalLoggedEntries === 1 ? 'entry' : 'entries'}
                    </p>
                  </div>
                </div>

                {/* Date Switcher */}
                <div className="flex items-center gap-1 bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-xl px-1.5 py-0.5">
                  <button
                    type="button"
                    onClick={() => selectDateAndSyncMonth(shiftDateKey(selectedDate, -1))}
                    className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
                    title="Previous day"
                    aria-label="Previous day"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => selectDateAndSyncMonth(todayKey)}
                    disabled={isToday}
                    className={`px-2 py-0.5 rounded text-xs font-semibold transition ${
                      isToday
                        ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 cursor-default'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200'
                    }`}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => selectDateAndSyncMonth(shiftDateKey(selectedDate, 1))}
                    className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
                    title="Next day"
                    aria-label="Next day"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {isLocked ? (
                    renderLockedUnlockBar(true)
                  ) : (
                    <button
                      type="button"
                      onClick={() => setIsSubmitConfirmOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm transition"
                    >
                      <Save className="w-3.5 h-3.5" />
                      Save Today&apos;s Journal
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsCardFocusModeOpen(false)}
                    className="p-1.5 rounded-xl hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300 transition"
                    title="Exit Focus Mode (Esc)"
                    aria-label="Close Daily Journal Focus Mode"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Focus Body */}
              <div className="flex-1 min-h-0 p-5 overflow-hidden flex flex-col">
                {renderJournalWorkspace()}
              </div>

              {/* Focus Footer */}
              <div className="px-6 py-3 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 shrink-0">
                <span>All changes sync live with your Daily Journal card · Esc to close</span>
                <button
                  type="button"
                  onClick={() => setIsCardFocusModeOpen(false)}
                  className="px-3 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-indigo-400 text-xs font-semibold text-slate-700 dark:text-slate-200 transition"
                >
                  Done
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {habitToDelete &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm remove habit"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setHabitToDelete(null);
              }
            }}
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-5 max-w-sm w-full text-slate-800 dark:text-slate-100"
            >
              <div className="flex items-start gap-3 mb-4">
                <div className="w-10 h-10 rounded-xl bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm">Delete this habit?</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-300 mt-1 leading-relaxed">
                    Are you sure you want to remove{' '}
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      &ldquo;{habitToDelete.name}&rdquo;
                    </span>{' '}
                    from {selectedDate} and future days? Earlier saved days will keep it untouched.
                  </p>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setHabitToDelete(null)}
                  className="px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmRemoveHabit}
                  className="px-3.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold shadow-md transition flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Yes, Delete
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
            aria-label="Confirm submit and lock day"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setIsSubmitConfirmOpen(false);
              }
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
                  <h3 className="font-bold text-sm">
                    Submit &amp; lock {selectedDate}?
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-300 mt-1 leading-relaxed">
                    Once locked, answers, habits, and pillars for{' '}
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {selectedDate}
                    </span>{' '}
                    become read-only until you choose to unlock this day (you can still view and
                    export them).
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
            aria-label="Confirm unlock journal entry"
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
                    editable again so you can update answers, habits, or pillars.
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
      {isFocusModeOpen &&
        journalStore &&
        (() => {
          const activeIndex = Math.max(
            0,
            configuredQuestions.findIndex((q) => q.id === activeQuestionId)
          );
          const focusQ = configuredQuestions[activeIndex];
          if (!focusQ) return null;

          const focusVal = activeDraft.answers[focusQ.id] ?? '';
          const focusAnswered = focusVal.trim().length > 0;
          const focusCount = focusVal.length;
          const focusCounterColor = getCharCounterClass(focusCount, focusQ.maxChars);
          const answeredCount = configuredQuestions.filter(
            (q) => (activeDraft.answers[q.id] ?? '').trim().length > 0
          ).length;

          const goFocusQuestion = (nextIdx: number) => {
            if (nextIdx < 0 || nextIdx >= configuredQuestions.length) return;
            const targetQ = configuredQuestions[nextIdx];
            setExpandedQuestion(targetQ.id);
            window.requestAnimationFrame(() => {
              const el = focusTextareaRefs.current[targetQ.id];
              if (el) {
                el.focus();
                const len = el.value.length;
                el.setSelectionRange(len, len);
              }
            });
          };

          return createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Journal Focus Mode"
              onClick={(e) => {
                if (e.target === e.currentTarget) {
                  setIsFocusModeOpen(false);
                }
              }}
              className="fixed inset-0 z-[106] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-[760px] rounded-2xl bg-white dark:bg-slate-900/95 border border-indigo-400/70 dark:border-indigo-400/60 ring-1 ring-indigo-500/30 shadow-[0_0_40px_-8px_rgba(99,102,241,0.45)] flex flex-col overflow-hidden text-slate-800 dark:text-slate-100"
              >
                {/* Focus Header */}
                <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                        <BookOpen className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="font-semibold tracking-[-0.02em] text-sm">
                            Focus Mode · {formatReadableDate(selectedDate)}
                          </h3>
                          {isLocked ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold">
                              <Lock className="w-3 h-3" />
                              Locked
                            </span>
                          ) : (
                            hasUnsavedChanges && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-[11px] font-semibold">
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                                Unsaved
                              </span>
                            )
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-300">
                          {answeredCount} of {configuredQuestions.length} answered
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isLocked ? (
                        renderLockedUnlockBar(true)
                      ) : (
                        <button
                          type="button"
                          onClick={() => setIsSubmitConfirmOpen(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm transition"
                        >
                          <Save className="w-3.5 h-3.5" />
                          Save Today&apos;s Journal
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setIsFocusModeOpen(false)}
                        className="p-1.5 rounded-xl hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300 transition"
                        title="Exit Focus Mode (Esc)"
                        aria-label="Close Focus Mode"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* 5-segment Progress Bar */}
                  <div className="flex items-center gap-2" aria-label="Focus completion progress">
                    {configuredQuestions.map((q, idx) => {
                      const filled = (activeDraft.answers[q.id] ?? '').trim().length > 0;
                      const isActive = q.id === focusQ.id;
                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => goFocusQuestion(idx)}
                          title={`Question ${idx + 1}: ${q.title}`}
                          className={`h-2 flex-1 rounded-full transition-all ${
                            filled
                              ? 'bg-emerald-500 dark:bg-emerald-400'
                              : isActive
                                ? 'bg-indigo-400/70 dark:bg-indigo-400/60'
                                : 'bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>

                {/* Focus Body */}
                <div className="p-6 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className={`w-6 h-6 mt-0.5 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${
                          focusAnswered
                            ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/40'
                            : 'bg-indigo-500/20 text-indigo-600 dark:text-indigo-300'
                        }`}
                      >
                        {focusAnswered ? <Check className="w-3.5 h-3.5" /> : activeIndex + 1}
                      </span>
                      <div className="min-w-0">
                        <label
                          htmlFor={`journal-focus-${id}-${focusQ.id}`}
                          className="block text-base font-semibold text-slate-900 dark:text-[#f1f4ff]"
                        >
                          {focusQ.title}
                        </label>
                        <p className="text-xs text-slate-500 dark:text-[#f1f4ff]/65 mt-0.5">
                          {getJournalQuestionHint(focusQ.id, activeIndex, focusQ.maxChars)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isLocked && (
                        <span title="Locked — read-only" className="inline-flex items-center">
                          <Lock className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        </span>
                      )}
                      <span
                        className={`text-xs font-semibold font-mono ${focusCounterColor}`}
                      >
                        {focusCount}/{focusQ.maxChars}
                      </span>
                    </div>
                  </div>

                  <textarea
                    ref={(el) => {
                      focusTextareaRefs.current[focusQ.id] = el;
                    }}
                    id={`journal-focus-${id}-${focusQ.id}`}
                    maxLength={focusQ.maxChars}
                    readOnly={isLocked}
                    value={focusVal}
                    onFocus={() => setExpandedQuestion(focusQ.id)}
                    onChange={(e) => handleAnswerChange(focusQ.id, e.target.value, focusQ.maxChars)}
                    onKeyDown={(e) =>
                      handleQuestionTextareaKeyDown(e, activeIndex, focusTextareaRefs.current, false)
                    }
                    placeholder={isLocked ? 'No response recorded.' : 'Write your reflection...'}
                    style={{ fontSize: '16px', lineHeight: 1.6 }}
                    className={`nowheel w-full min-h-[280px] max-h-[50vh] resize-y bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-700/80 rounded-xl px-4 py-3 text-[16px] leading-[1.6] text-slate-800 dark:text-[#f1f4ff] placeholder:text-slate-500/60 dark:placeholder:text-[#f1f4ff]/60 outline-none transition ${
                      isLocked
                        ? 'opacity-90 cursor-default'
                        : 'focus:border-indigo-400 dark:focus:border-indigo-400'
                    }`}
                  />

                  {(focusQ.id === 'q-wasted' || activeIndex === 1) && !isLocked && (
                    <div className="flex items-center flex-wrap gap-2">
                      {WASTE_TIME_QUICK_CHIPS.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() =>
                            handleAppendQuickChip(
                              focusQ.id,
                              chip,
                              focusQ.maxChars,
                              focusTextareaRefs.current
                            )
                          }
                          className="px-2.5 py-1 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/80 hover:border-indigo-400 dark:hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 text-xs font-medium text-slate-600 dark:text-slate-200 transition"
                        >
                          {chip}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          handleFocusOwnChip(focusQ.id, focusTextareaRefs.current)
                        }
                        className="px-2.5 py-1 rounded-full border border-dashed border-indigo-300 dark:border-indigo-700 bg-indigo-50/60 dark:bg-indigo-950/40 hover:border-indigo-400 text-xs font-semibold text-indigo-600 dark:text-indigo-300 transition"
                      >
                        + Own
                      </button>
                    </div>
                  )}
                </div>

                {/* Focus Footer Controls */}
                <div className="px-6 py-3.5 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => goFocusQuestion(activeIndex - 1)}
                    disabled={activeIndex <= 0}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Previous
                  </button>

                  <span className="text-xs text-slate-600 dark:text-slate-300 hidden sm:inline">
                    Question {activeIndex + 1} of {configuredQuestions.length} · Tab next · Shift+Tab back · Ctrl+Enter save · Esc close
                  </span>

                  <button
                    type="button"
                    onClick={() => goFocusQuestion(activeIndex + 1)}
                    disabled={activeIndex >= configuredQuestions.length - 1}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>,
            document.body
          );
        })()}
    </div>
  );
};
