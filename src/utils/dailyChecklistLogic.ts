import type { HabitItem, WorkspaceStore } from '../types/canvas';
import type { ExportedHabitTrackerEntry } from '../services/fullBackup';
import type { DsaProblemEntry, DsaStore } from '../types/dsa';
import type { JournalStore } from '../types/journal';
import type { SleepStore } from '../types/sleep';
import {
  ALL_WEEKDAYS,
  createDailyChecklistId,
  type AutoLink,
  type AutoLinkKind,
  type DailyChecklistSettings,
  type DailyChecklistStore,
  type DayList,
  type DayTask,
  type TaskPriority,
  type TaskTimeOfDay,
  type TemplateTask,
} from '../types/dailyChecklist';
import { isEntryLogged } from './journalAnalytics';
import { isSleepEntryLogged } from './sleepAnalytics';
import { computeTodaySummary } from './habitAnalytics';

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function formatLocalDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return dateKey;
  const utc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays);
  const dt = new Date(utc);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Returns local YYYY-MM-DD shifted by `dayStartHour` (0..6):
 * e.g. with dayStartHour=4, 02:00 local time still counts as yesterday.
 */
export function getEffectiveDateKey(now: Date = new Date(), dayStartHour = 0): string {
  const clampedHour = Number.isFinite(dayStartHour)
    ? Math.max(0, Math.min(6, Math.round(dayStartHour)))
    : 0;
  const calendarKey = formatLocalDateKey(now);
  if (clampedHour > 0 && now.getHours() < clampedHour) {
    return shiftDateKey(calendarKey, -1);
  }
  return calendarKey;
}

/** Returns 0 (Sun) - 6 (Sat) for a YYYY-MM-DD string, independent of DST. */
export function getWeekdayFromDateKey(dateKey: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return 0;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
}

/** Formats "2026-12-19" -> "19 Dec". */
export function formatChecklistHeadingDate(dateKey: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return dateKey;
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  const monthName = MONTHS_SHORT[monthIdx] ?? m[2];
  return `${day} ${monthName}`;
}

export interface EnsureDayResult {
  store: DailyChecklistStore;
  created: boolean;
  dateKey: string;
  carriedCount: number;
}

/**
 * Creates a DayList for `dateKey` (or today's effective date) if it does not already exist.
 * Never back-fills skipped days. If `settings.carryOver` is enabled, moves unfinished one-off
 * tasks from the most recent earlier existing day into the newly created day with `carried: true`.
 */
export function ensureDay(
  store: DailyChecklistStore,
  dateKey?: string,
  now: Date = new Date()
): EnsureDayResult {
  const targetDate =
    dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey)
      ? dateKey
      : getEffectiveDateKey(now, store.settings.dayStartHour);

  if (store.days[targetDate]) {
    return {
      store,
      created: false,
      dateKey: targetDate,
      carriedCount: 0,
    };
  }

  const weekday = getWeekdayFromDateKey(targetDate);
  const templateTasks: DayTask[] = store.template
    .filter((tpl) => tpl.weekdays.includes(weekday))
    .map((tpl) => ({
      id: createDailyChecklistId('dt'),
      templateId: tpl.id,
      text: tpl.text,
      done: false,
      doneBy: null,
      oneOff: false,
      manualOverride: false,
      ...(tpl.priority ? { priority: tpl.priority } : {}),
      ...(tpl.timeOfDay ? { timeOfDay: tpl.timeOfDay } : {}),
    }));

  const nextDays: Record<string, DayList> = { ...store.days };
  let carriedTasks: DayTask[] = [];

  if (store.settings.carryOver) {
    const prevKey = Object.keys(store.days)
      .filter((k) => k < targetDate)
      .sort()
      .pop();

    if (prevKey) {
      const prevDay = store.days[prevKey];
      const toMove = prevDay.tasks.filter((t) => t.oneOff && !t.done);
      if (toMove.length > 0) {
        carriedTasks = toMove.map((t) => ({
          ...t,
          id: createDailyChecklistId('dt'),
          done: false,
          doneBy: null,
          oneOff: true,
          manualOverride: false,
          carried: true,
        }));
        nextDays[prevKey] = {
          ...prevDay,
          tasks: prevDay.tasks.filter((t) => !(t.oneOff && !t.done)),
          updatedAt: new Date().toISOString(),
        };
      }
    }
  }

  nextDays[targetDate] = {
    date: targetDate,
    tasks: [...templateTasks, ...carriedTasks],
    updatedAt: new Date().toISOString(),
  };

  return {
    store: {
      ...store,
      days: nextDays,
    },
    created: true,
    dateKey: targetDate,
    carriedCount: carriedTasks.length,
  };
}

export const AUTO_LINK_OPTIONS: Array<{
  kind: AutoLinkKind;
  label: string;
  hasMin: boolean;
  defaultMin?: number;
  unitLabel?: string;
}> = [
  { kind: 'dsaFirstSolves', label: 'New DSA solves >=', hasMin: true, defaultMin: 1 },
  { kind: 'dsaRevisions', label: 'Old DSA revisions >=', hasMin: true, defaultMin: 1 },
  { kind: 'dsaAudioRecorded', label: 'DSA voice record >=', hasMin: true, defaultMin: 1 },
  { kind: 'dsaAny', label: 'Any DSA logged >=', hasMin: true, defaultMin: 1 },
  { kind: 'journalSaved', label: 'Journal saved', hasMin: false },
  { kind: 'sleepLogged', label: 'Sleep logged', hasMin: false },
  { kind: 'habitsAllDone', label: 'All habits done', hasMin: false },
  { kind: 'habitsPercent', label: 'Habits done >= %', hasMin: true, defaultMin: 80, unitLabel: '%' },
];

export const ROUTINE_PRESETS: Array<{ label: string; text: string; links: AutoLink[] }> = [
  {
    label: '1 new + 1 old DSA',
    text: '1 new DSA question + 1 old DSA question',
    links: [
      { kind: 'dsaFirstSolves', min: 1 },
      { kind: 'dsaRevisions', min: 1 },
    ],
  },
  {
    label: 'Voice record done',
    text: 'Voice record done',
    links: [{ kind: 'dsaAudioRecorded', min: 1 }],
  },
  {
    label: 'Journal saved',
    text: 'Journal saved',
    links: [{ kind: 'journalSaved' }],
  },
  {
    label: 'Sleep logged',
    text: 'Sleep logged',
    links: [{ kind: 'sleepLogged' }],
  },
  {
    label: 'All habits done',
    text: 'All habits done',
    links: [{ kind: 'habitsAllDone' }],
  },
];

export function formatAutoLinkSummary(links: AutoLink[]): string {
  if (!links || links.length === 0) return '';
  return links
    .map((l) => {
      const n = Math.max(1, Math.round(l.min ?? 1));
      switch (l.kind) {
        case 'dsaFirstSolves':
          return `${n} new DSA`;
        case 'dsaRevisions':
          return `${n} old DSA`;
        case 'dsaAudioRecorded':
          return `${n} DSA voice`;
        case 'dsaAny':
          return `${n} DSA`;
        case 'journalSaved':
          return 'Journal';
        case 'sleepLogged':
          return 'Sleep';
        case 'habitsAllDone':
          return 'All habits';
        case 'habitsPercent':
          return `Habits ${Math.min(100, n)}%`;
      }
    })
    .join(' + ');
}

function sanitizeWeekdays(weekdays: number[]): number[] {
  const valid = weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  return Array.from(new Set(valid)).sort((a, b) => a - b);
}

/**
 * Adds a template task and appends it unticked to `todayKey` (if `todayKey` exists and matches weekdays).
 * Past days are never modified.
 */
export function addTemplateTask(
  store: DailyChecklistStore,
  text: string,
  todayKey: string,
  weekdays: number[] = ALL_WEEKDAYS,
  links: AutoLink[] = [],
  meta?: { priority?: TaskPriority; timeOfDay?: TaskTimeOfDay }
): DailyChecklistStore {
  const trimmed = text.trim();
  if (!trimmed) return store;
  const cleanWeekdays = weekdays.length > 0 ? sanitizeWeekdays(weekdays) : [...ALL_WEEKDAYS];
  const newTpl: TemplateTask = {
    id: createDailyChecklistId('tpl'),
    text: trimmed,
    weekdays: cleanWeekdays,
    links: links.map((l) => ({ ...l })),
    ...(meta?.priority ? { priority: meta.priority } : {}),
    ...(meta?.timeOfDay ? { timeOfDay: meta.timeOfDay } : {}),
  };

  const nextDays = { ...store.days };
  const todayList = nextDays[todayKey];
  if (todayList && cleanWeekdays.includes(getWeekdayFromDateKey(todayKey))) {
    nextDays[todayKey] = {
      ...todayList,
      tasks: [
        ...todayList.tasks,
        {
          id: createDailyChecklistId('dt'),
          templateId: newTpl.id,
          text: newTpl.text,
          done: false,
          doneBy: null,
          oneOff: false,
          manualOverride: false,
          ...(newTpl.priority ? { priority: newTpl.priority } : {}),
          ...(newTpl.timeOfDay ? { timeOfDay: newTpl.timeOfDay } : {}),
        },
      ],
      updatedAt: new Date().toISOString(),
    };
  }

  return {
    ...store,
    template: [...store.template, newTpl],
    days: nextDays,
  };
}

/**
 * Renames a template task and updates matching tasks in `todayKey` only. Past days stay untouched.
 */
export function renameTemplateTask(
  store: DailyChecklistStore,
  templateId: string,
  newText: string,
  todayKey: string
): DailyChecklistStore {
  const trimmed = newText.trim();
  if (!trimmed) return store;

  const nextTemplate = store.template.map((t) =>
    t.id === templateId ? { ...t, text: trimmed } : t
  );
  const nextDays = { ...store.days };
  const todayList = nextDays[todayKey];
  if (todayList) {
    nextDays[todayKey] = {
      ...todayList,
      tasks: todayList.tasks.map((task) =>
        task.templateId === templateId ? { ...task, text: trimmed } : task
      ),
      updatedAt: new Date().toISOString(),
    };
  }

  return {
    ...store,
    template: nextTemplate,
    days: nextDays,
  };
}

/**
 * Updates weekday filter for a template task. Syncs `todayKey` (adds if missing & due today,
 * removes if no longer due and unticked). Past days are never changed.
 */
export function updateTemplateTaskWeekdays(
  store: DailyChecklistStore,
  templateId: string,
  weekdays: number[],
  todayKey: string
): DailyChecklistStore {
  const cleanWeekdays = sanitizeWeekdays(weekdays);
  const nextTemplate = store.template.map((t) =>
    t.id === templateId ? { ...t, weekdays: cleanWeekdays } : t
  );

  const nextDays = { ...store.days };
  const todayList = nextDays[todayKey];
  const tpl = nextTemplate.find((t) => t.id === templateId);
  if (todayList && tpl) {
    const dueToday = cleanWeekdays.includes(getWeekdayFromDateKey(todayKey));
    const existing = todayList.tasks.find((t) => t.templateId === templateId);
    if (!dueToday && existing && !existing.done) {
      nextDays[todayKey] = {
        ...todayList,
        tasks: todayList.tasks.filter((t) => t.templateId !== templateId),
        updatedAt: new Date().toISOString(),
      };
    } else if (dueToday && !existing) {
      nextDays[todayKey] = {
        ...todayList,
        tasks: [
          ...todayList.tasks,
          {
            id: createDailyChecklistId('dt'),
            templateId: tpl.id,
            text: tpl.text,
            done: false,
            doneBy: null,
            oneOff: false,
            manualOverride: false,
          },
        ],
        updatedAt: new Date().toISOString(),
      };
    }
  }

  return {
    ...store,
    template: nextTemplate,
    days: nextDays,
  };
}

export function updateTemplateTaskLinks(
  store: DailyChecklistStore,
  templateId: string,
  links: AutoLink[]
): DailyChecklistStore {
  return {
    ...store,
    template: store.template.map((t) =>
      t.id === templateId ? { ...t, links: links.map((l) => ({ ...l })) } : t
    ),
  };
}

/**
 * Removes a template task. From `todayKey` ONLY, removes it if NOT ticked; past days are never changed.
 */
export function removeTemplateTask(
  store: DailyChecklistStore,
  templateId: string,
  todayKey: string
): DailyChecklistStore {
  const nextTemplate = store.template.filter((t) => t.id !== templateId);
  const nextDays = { ...store.days };
  const todayList = nextDays[todayKey];
  if (todayList) {
    nextDays[todayKey] = {
      ...todayList,
      tasks: todayList.tasks.filter((t) => !(t.templateId === templateId && !t.done)),
      updatedAt: new Date().toISOString(),
    };
  }

  return {
    ...store,
    template: nextTemplate,
    days: nextDays,
  };
}

/**
 * Reorders template tasks and mirrors that order among template-derived tasks in `todayKey` only.
 */
export function reorderTemplateTasks(
  store: DailyChecklistStore,
  fromIndex: number,
  toIndex: number,
  todayKey: string
): DailyChecklistStore {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= store.template.length ||
    toIndex >= store.template.length ||
    fromIndex === toIndex
  ) {
    return store;
  }

  const nextTemplate = [...store.template];
  const [moved] = nextTemplate.splice(fromIndex, 1);
  nextTemplate.splice(toIndex, 0, moved);

  const nextDays = { ...store.days };
  const todayList = nextDays[todayKey];
  if (todayList) {
    const orderMap = new Map(nextTemplate.map((t, idx) => [t.id, idx]));
    const templateDerived = todayList.tasks
      .filter((t) => t.templateId && orderMap.has(t.templateId))
      .sort((a, b) => (orderMap.get(a.templateId!) ?? 0) - (orderMap.get(b.templateId!) ?? 0));
    const others = todayList.tasks.filter((t) => !t.templateId || !orderMap.has(t.templateId));
    nextDays[todayKey] = {
      ...todayList,
      tasks: [...templateDerived, ...others],
      updatedAt: new Date().toISOString(),
    };
  }

  return {
    ...store,
    template: nextTemplate,
    days: nextDays,
  };
}

export function updateChecklistSettings(
  store: DailyChecklistStore,
  patch: Partial<DailyChecklistSettings>
): DailyChecklistStore {
  const nextSettings: DailyChecklistSettings = {
    dayStartHour:
      patch.dayStartHour !== undefined
        ? Math.max(0, Math.min(6, Math.round(patch.dayStartHour)))
        : store.settings.dayStartHour,
    carryOver: patch.carryOver !== undefined ? Boolean(patch.carryOver) : store.settings.carryOver,
    streakThresholdPct:
      patch.streakThresholdPct !== undefined
        ? Math.max(1, Math.min(100, Math.round(patch.streakThresholdPct)))
        : store.settings.streakThresholdPct ?? 80,
    ...(patch.hideCompleted !== undefined
      ? { hideCompleted: Boolean(patch.hideCompleted) }
      : store.settings.hideCompleted !== undefined
        ? { hideCompleted: store.settings.hideCompleted }
        : {}),
    ...(patch.sortCompletedBottom !== undefined
      ? { sortCompletedBottom: Boolean(patch.sortCompletedBottom) }
      : store.settings.sortCompletedBottom !== undefined
        ? { sortCompletedBottom: store.settings.sortCompletedBottom }
        : {}),
    ...(patch.groupByTime !== undefined
      ? { groupByTime: Boolean(patch.groupByTime) }
      : store.settings.groupByTime !== undefined
        ? { groupByTime: store.settings.groupByTime }
        : {}),
  };
  return {
    ...store,
    settings: nextSettings,
  };
}

/**
 * Manually toggles a task on `dateKey`. Unticking an auto-linked or auto-completed task
 * sets `manualOverride = true` so evaluateLinks will not auto-tick it again that day.
 */
export function toggleDayTask(
  store: DailyChecklistStore,
  dateKey: string,
  taskId: string
): DailyChecklistStore {
  const day = store.days[dateKey];
  if (!day) return store;

  let changed = false;
  const tplMap = new Map(store.template.map((t) => [t.id, t]));
  const nextTasks = day.tasks.map((task) => {
    if (task.id !== taskId) return task;
    changed = true;
    const nextDone = !task.done;
    const tpl = task.templateId ? tplMap.get(task.templateId) : undefined;
    const hasAutoLinks = Boolean(tpl && tpl.links.length > 0);
    const shouldOverride = !nextDone && (task.doneBy === 'auto' || hasAutoLinks);
    return {
      ...task,
      done: nextDone,
      doneBy: nextDone ? ('manual' as const) : null,
      manualOverride: nextDone ? false : shouldOverride,
    };
  });

  if (!changed) return store;
  return {
    ...store,
    days: {
      ...store.days,
      [dateKey]: {
        ...day,
        tasks: nextTasks,
        updatedAt: new Date().toISOString(),
      },
    },
  };
}

/** Adds a one-off task to `dateKey` ONLY (does not modify template). */
export function addOneOffTask(
  store: DailyChecklistStore,
  dateKey: string,
  text: string
): DailyChecklistStore {
  const trimmed = text.trim();
  if (!trimmed) return store;
  const ensured = store.days[dateKey] ? store : ensureDay(store, dateKey).store;
  const day = ensured.days[dateKey];
  if (!day) return store;

  return {
    ...ensured,
    days: {
      ...ensured.days,
      [dateKey]: {
        ...day,
        tasks: [
          ...day.tasks,
          {
            id: createDailyChecklistId('dt'),
            text: trimmed,
            done: false,
            doneBy: null,
            oneOff: true,
            manualOverride: false,
          },
        ],
        updatedAt: new Date().toISOString(),
      },
    },
  };
}

/** Deletes a one-off task on `dateKey`. Routine tasks are deleted from Edit routine. */
export function deleteOneOffTask(
  store: DailyChecklistStore,
  dateKey: string,
  taskId: string
): DailyChecklistStore {
  const day = store.days[dateKey];
  if (!day) return store;
  const filtered = day.tasks.filter((t) => !(t.id === taskId && t.oneOff));
  if (filtered.length === day.tasks.length) return store;

  return {
    ...store,
    days: {
      ...store.days,
      [dateKey]: {
        ...day,
        tasks: filtered,
        updatedAt: new Date().toISOString(),
      },
    },
  };
}

/** Deletes any task (one-off or routine instance) from `dateKey`. */
export function deleteDayTask(
  store: DailyChecklistStore,
  dateKey: string,
  taskId: string
): DailyChecklistStore {
  const day = store.days[dateKey];
  if (!day) return store;
  const filtered = day.tasks.filter((t) => t.id !== taskId);
  if (filtered.length === day.tasks.length) return store;

  return {
    ...store,
    days: {
      ...store.days,
      [dateKey]: {
        ...day,
        tasks: filtered,
        updatedAt: new Date().toISOString(),
      },
    },
  };
}

export type HabitStoreInput =
  | HabitItem[]
  | ExportedHabitTrackerEntry[]
  | WorkspaceStore
  | { habits: HabitItem[] }
  | null
  | undefined;

export interface DayAutoMetrics {
  dsaFirstSolves: number;
  dsaRevisions: number;
  dsaAudioRecorded: number;
  dsaAny: number;
  journalSaved: boolean;
  sleepLogged: boolean;
  habitsDoneCount: number;
  habitsDueCount: number;
  habitsPct: number;
}

export function isNonBlankDsaEntry(entry: DsaProblemEntry | null | undefined): boolean {
  if (!entry) return false;
  const hasTitle = typeof entry.title === 'string' && entry.title.trim().length > 0;
  const hasLcNumber =
    typeof entry.lcNumber === 'number' && Number.isFinite(entry.lcNumber) && entry.lcNumber > 0;
  return hasTitle || hasLcNumber;
}

export function extractHabitItemsFromInput(habitStore: HabitStoreInput): HabitItem[] {
  if (!habitStore) return [];
  if (Array.isArray(habitStore)) {
    if (habitStore.length === 0) return [];
    const first = habitStore[0] as unknown;
    if (
      first &&
      typeof first === 'object' &&
      'habits' in first &&
      Array.isArray((first as ExportedHabitTrackerEntry).habits)
    ) {
      return (habitStore as ExportedHabitTrackerEntry[]).flatMap((entry) => entry.habits || []);
    }
    return habitStore as HabitItem[];
  }
  if (typeof habitStore === 'object') {
    if ('workspaces' in habitStore && Array.isArray((habitStore as WorkspaceStore).workspaces)) {
      const wsStore = habitStore as WorkspaceStore;
      const out: HabitItem[] = [];
      for (const ws of wsStore.workspaces) {
        for (const node of ws.nodes) {
          if (node.type !== 'habit') continue;
          const d = (node.data || {}) as Record<string, unknown>;
          if (Array.isArray(d.habits)) {
            out.push(...(d.habits as HabitItem[]));
          }
        }
      }
      return out;
    }
    if ('habits' in habitStore && Array.isArray((habitStore as { habits: HabitItem[] }).habits)) {
      return (habitStore as { habits: HabitItem[] }).habits;
    }
  }
  return [];
}

export function getDayAutoMetrics(
  dateKey: string,
  journalStore: JournalStore | null | undefined,
  sleepStore: SleepStore | null | undefined,
  habitStore: HabitStoreInput,
  dsaStore: DsaStore | null | undefined
): DayAutoMetrics {
  const rawDsaList = dsaStore?.entries?.[dateKey] ?? [];
  const dsaList = Array.isArray(rawDsaList) ? rawDsaList.filter(isNonBlankDsaEntry) : [];

  let dsaFirstSolves = 0;
  let dsaRevisions = 0;
  let dsaAudioRecorded = 0;
  for (const entry of dsaList) {
    if (entry.attemptType === 'revision') {
      dsaRevisions += 1;
    } else {
      dsaFirstSolves += 1;
    }
    if (typeof entry.audioFilePath === 'string' && entry.audioFilePath.trim().length > 0) {
      dsaAudioRecorded += 1;
    }
  }

  const journalSaved = isEntryLogged(journalStore?.entries?.[dateKey]);
  const sleepLogged = isSleepEntryLogged(sleepStore?.entries?.[dateKey]);

  const allHabits = extractHabitItemsFromInput(habitStore);
  const habitSummary = computeTodaySummary(allHabits, dateKey);
  const habitsDueCount = habitSummary.dueCount;
  const habitsDoneCount = habitSummary.doneCount;
  const habitsPct = habitsDueCount > 0 ? habitSummary.pct : 0;

  return {
    dsaFirstSolves,
    dsaRevisions,
    dsaAudioRecorded,
    dsaAny: dsaList.length,
    journalSaved,
    sleepLogged,
    habitsDoneCount,
    habitsDueCount,
    habitsPct,
  };
}

export function isAutoLinkSatisfied(link: AutoLink, metrics: DayAutoMetrics): boolean {
  const minCount = Math.max(1, Math.round(link.min ?? 1));
  switch (link.kind) {
    case 'dsaFirstSolves':
      return metrics.dsaFirstSolves >= minCount;
    case 'dsaRevisions':
      return metrics.dsaRevisions >= minCount;
    case 'dsaAudioRecorded':
      return metrics.dsaAudioRecorded >= minCount;
    case 'dsaAny':
      return metrics.dsaAny >= minCount;
    case 'journalSaved':
      return metrics.journalSaved;
    case 'sleepLogged':
      return metrics.sleepLogged;
    case 'habitsAllDone':
      return metrics.habitsDueCount > 0 && metrics.habitsDoneCount >= metrics.habitsDueCount;
    case 'habitsPercent': {
      const targetPct = Math.max(1, Math.min(100, Math.round(link.min ?? 100)));
      return metrics.habitsDueCount > 0 && metrics.habitsPct >= targetPct;
    }
  }
}

export interface EvaluateLinksResult {
  day: DayList;
  changed: boolean;
  autoTickedIds: string[];
}

/**
 * Evaluates auto-tick links against read-only snapshots of Journal, Sleep, Habit, and DSA stores.
 * - Never auto-ticks a task with `manualOverride === true` or `done === true`.
 * - Never auto-unticks a task if underlying data later becomes false.
 * - ALL links on a task must be satisfied for it to auto-tick.
 */
export function evaluateLinks(
  day: DayList,
  journalStore: JournalStore | null | undefined,
  sleepStore: SleepStore | null | undefined,
  habitStore: HabitStoreInput,
  dsaStore: DsaStore | null | undefined,
  template: TemplateTask[] = []
): EvaluateLinksResult {
  const tplMap = new Map(template.map((t) => [t.id, t]));
  const metrics = getDayAutoMetrics(day.date, journalStore, sleepStore, habitStore, dsaStore);

  let changed = false;
  const autoTickedIds: string[] = [];

  const nextTasks = day.tasks.map((task) => {
    if (task.done || task.manualOverride) return task;
    if (!task.templateId) return task;
    const tpl = tplMap.get(task.templateId);
    if (!tpl || tpl.links.length === 0) return task;

    const satisfied = tpl.links.every((link) => isAutoLinkSatisfied(link, metrics));
    if (!satisfied) return task;

    changed = true;
    autoTickedIds.push(task.id);
    return {
      ...task,
      done: true,
      doneBy: 'auto' as const,
      manualOverride: false,
    };
  });

  if (!changed) {
    return { day, changed: false, autoTickedIds: [] };
  }

  return {
    day: {
      ...day,
      tasks: nextTasks,
      updatedAt: new Date().toISOString(),
    },
    changed: true,
    autoTickedIds,
  };
}

export function evaluateDayInStore(
  store: DailyChecklistStore,
  dateKey: string,
  journalStore: JournalStore | null | undefined,
  sleepStore: SleepStore | null | undefined,
  habitStore: HabitStoreInput,
  dsaStore: DsaStore | null | undefined
): { store: DailyChecklistStore; changed: boolean; autoTickedIds: string[] } {
  const day = store.days[dateKey];
  if (!day) return { store, changed: false, autoTickedIds: [] };
  const evalRes = evaluateLinks(day, journalStore, sleepStore, habitStore, dsaStore, store.template);
  if (!evalRes.changed) return { store, changed: false, autoTickedIds: [] };
  return {
    store: {
      ...store,
      days: {
        ...store.days,
        [dateKey]: evalRes.day,
      },
    },
    changed: true,
    autoTickedIds: evalRes.autoTickedIds,
  };
}

export interface ChecklistHeatCell {
  date: string;
  heading: string;
  hasEntry: boolean;
  done: number;
  total: number;
  pct: number;
  missedTexts: string[];
}

export interface ChecklistDaySummary {
  date: string;
  heading: string;
  done: number;
  total: number;
  pct: number;
  missedTexts: string[];
  tasks: DayTask[];
}

export interface ChecklistSkippedTaskStat {
  key: string;
  text: string;
  totalCount: number;
  missedCount: number;
  missRatePct: number;
}

export interface DailyChecklistHistorySummary {
  thresholdPct: number;
  currentStreak: number;
  bestStreak: number;
  totalLoggedDays: number;
  avgCompletionPct: number;
  heat30Days: ChecklistHeatCell[];
  days: ChecklistDaySummary[];
  topSkipped: ChecklistSkippedTaskStat[];
}

function summarizeDayStats(day: DayList | undefined): {
  done: number;
  total: number;
  pct: number;
  missedTexts: string[];
} {
  if (!day || !Array.isArray(day.tasks) || day.tasks.length === 0) {
    return { done: 0, total: 0, pct: 0, missedTexts: [] };
  }
  let done = 0;
  const missedTexts: string[] = [];
  for (const t of day.tasks) {
    if (t.done) {
      done += 1;
    } else {
      missedTexts.push(t.text);
    }
  }
  const total = day.tasks.length;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return { done, total, pct, missedTexts };
}

/**
 * Computes streaks (days >= thresholdPct), 30-day heat strip, per-day list with missed items,
 * and top 5 most-skipped tasks. Skipped calendar days without a DayList count as no data (never 0%).
 */
export function computeDailyChecklistHistory(
  store: DailyChecklistStore,
  todayKey: string
): DailyChecklistHistorySummary {
  const rawThreshold = Number(store.settings.streakThresholdPct ?? 80);
  const thresholdPct = Number.isFinite(rawThreshold)
    ? Math.max(1, Math.min(100, Math.round(rawThreshold)))
    : 80;

  const validDatesAsc = Object.keys(store.days)
    .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k) && k <= todayKey)
    .sort();

  const qualifies = (dateKey: string): boolean => {
    const day = store.days[dateKey];
    if (!day || day.tasks.length === 0) return false;
    const { pct } = summarizeDayStats(day);
    return pct >= thresholdPct;
  };

  let bestStreak = 0;
  let running = 0;
  let prevQualifyingDate: string | null = null;
  for (const dateKey of validDatesAsc) {
    if (qualifies(dateKey)) {
      if (prevQualifyingDate && shiftDateKey(prevQualifyingDate, 1) === dateKey) {
        running += 1;
      } else {
        running = 1;
      }
      prevQualifyingDate = dateKey;
      if (running > bestStreak) bestStreak = running;
    } else {
      running = 0;
      prevQualifyingDate = null;
    }
  }

  let currentStreak = 0;
  let cursor = qualifies(todayKey) ? todayKey : shiftDateKey(todayKey, -1);
  while (qualifies(cursor)) {
    currentStreak += 1;
    cursor = shiftDateKey(cursor, -1);
  }

  const heat30Days: ChecklistHeatCell[] = [];
  for (let i = 29; i >= 0; i--) {
    const dKey = shiftDateKey(todayKey, -i);
    const day = store.days[dKey];
    if (!day) {
      heat30Days.push({
        date: dKey,
        heading: formatChecklistHeadingDate(dKey),
        hasEntry: false,
        done: 0,
        total: 0,
        pct: 0,
        missedTexts: [],
      });
    } else {
      const stats = summarizeDayStats(day);
      heat30Days.push({
        date: dKey,
        heading: formatChecklistHeadingDate(dKey),
        hasEntry: true,
        ...stats,
      });
    }
  }

  const tplNameMap = new Map(store.template.map((t) => [t.id, t.text]));
  const taskTotals = new Map<string, { text: string; totalCount: number; missedCount: number }>();
  const daysDesc: ChecklistDaySummary[] = [];
  let pctSum = 0;
  let pctDays = 0;

  for (let i = validDatesAsc.length - 1; i >= 0; i--) {
    const dKey = validDatesAsc[i];
    const day = store.days[dKey];
    if (!day) continue;
    const stats = summarizeDayStats(day);
    if (stats.total > 0) {
      pctSum += stats.pct;
      pctDays += 1;
    }
    daysDesc.push({
      date: dKey,
      heading: formatChecklistHeadingDate(dKey),
      ...stats,
      tasks: day.tasks,
    });

    for (const task of day.tasks) {
      const key = task.templateId ? `tpl:${task.templateId}` : `txt:${task.text.trim().toLowerCase()}`;
      const displayText =
        (task.templateId ? tplNameMap.get(task.templateId) : undefined) || task.text;
      const existing = taskTotals.get(key) ?? {
        text: displayText,
        totalCount: 0,
        missedCount: 0,
      };
      existing.totalCount += 1;
      if (!task.done) existing.missedCount += 1;
      taskTotals.set(key, existing);
    }
  }

  const topSkipped: ChecklistSkippedTaskStat[] = Array.from(taskTotals.entries())
    .map(([key, item]) => ({
      key,
      text: item.text,
      totalCount: item.totalCount,
      missedCount: item.missedCount,
      missRatePct:
        item.totalCount > 0 ? Math.round((item.missedCount / item.totalCount) * 100) : 0,
    }))
    .filter((s) => s.missedCount > 0 && s.totalCount > 0)
    .sort((a, b) => {
      if (b.missRatePct !== a.missRatePct) return b.missRatePct - a.missRatePct;
      if (b.missedCount !== a.missedCount) return b.missedCount - a.missedCount;
      return b.totalCount - a.totalCount;
    })
    .slice(0, 5);

  return {
    thresholdPct,
    currentStreak,
    bestStreak,
    totalLoggedDays: validDatesAsc.length,
    avgCompletionPct: pctDays > 0 ? Math.round(pctSum / pctDays) : 0,
    heat30Days,
    days: daysDesc,
    topSkipped,
  };
}

export interface StarterRoutineBundle {
  id: string;
  label: string;
  description: string;
  items: Array<{
    text: string;
    links: AutoLink[];
    priority?: TaskPriority;
    timeOfDay?: TaskTimeOfDay;
  }>;
}

export const STARTER_ROUTINE_BUNDLES: StarterRoutineBundle[] = [
  {
    id: 'engineering-dsa',
    label: 'Daily Engineering & DSA',
    description: 'Auto-synced with DSA, Journal, Sleep & Habits',
    items: [
      {
        text: '1 new DSA question + 1 old DSA question',
        links: [
          { kind: 'dsaFirstSolves', min: 1 },
          { kind: 'dsaRevisions', min: 1 },
        ],
        priority: 'high',
        timeOfDay: 'study',
      },
      {
        text: 'Voice record explanation done',
        links: [{ kind: 'dsaAudioRecorded', min: 1 }],
        timeOfDay: 'study',
      },
      {
        text: 'All daily habits done',
        links: [{ kind: 'habitsAllDone' }],
        timeOfDay: 'anytime',
      },
      {
        text: 'Sleep logged',
        links: [{ kind: 'sleepLogged' }],
        timeOfDay: 'morning',
      },
      {
        text: 'Daily reflection saved in Journal',
        links: [{ kind: 'journalSaved' }],
        timeOfDay: 'evening',
      },
    ],
  },
];

export function applyStarterBundle(
  store: DailyChecklistStore,
  bundleId: string,
  todayKey: string
): DailyChecklistStore {
  const bundle = STARTER_ROUTINE_BUNDLES.find((b) => b.id === bundleId);
  if (!bundle) return store;
  let next = ensureDay(store, todayKey).store;
  const existingTexts = new Set(next.template.map((t) => t.text.trim().toLowerCase()));
  for (const item of bundle.items) {
    if (existingTexts.has(item.text.trim().toLowerCase())) continue;
    next = addTemplateTask(next, item.text, todayKey, ALL_WEEKDAYS, item.links, {
      priority: item.priority,
      timeOfDay: item.timeOfDay,
    });
    existingTexts.add(item.text.trim().toLowerCase());
  }
  return next;
}

export type LinkedCardTargetType = 'dsa' | 'journal' | 'sleep' | 'habit';

export interface AutoLinkLiveStatus {
  hintText: string;
  targetType: LinkedCardTargetType;
}

export function describeAutoLinkProgress(
  links: AutoLink[],
  metrics: DayAutoMetrics | null
): AutoLinkLiveStatus | null {
  if (!links || links.length === 0) return null;
  const firstKind = links[0].kind;
  const targetType: LinkedCardTargetType =
    firstKind === 'journalSaved'
      ? 'journal'
      : firstKind === 'sleepLogged'
        ? 'sleep'
        : firstKind === 'habitsAllDone' || firstKind === 'habitsPercent'
          ? 'habit'
          : 'dsa';

  if (!metrics) {
    return {
      hintText: formatAutoLinkSummary(links),
      targetType,
    };
  }

  const parts: string[] = [];
  for (const link of links) {
    const req = Math.max(1, Math.round(link.min ?? 1));
    switch (link.kind) {
      case 'dsaFirstSolves':
        parts.push(`${Math.min(metrics.dsaFirstSolves, req)}/${req} new`);
        break;
      case 'dsaRevisions':
        parts.push(`${Math.min(metrics.dsaRevisions, req)}/${req} rev`);
        break;
      case 'dsaAudioRecorded':
        parts.push(`${Math.min(metrics.dsaAudioRecorded, req)}/${req} voice`);
        break;
      case 'dsaAny':
        parts.push(`${Math.min(metrics.dsaAny, req)}/${req} DSA`);
        break;
      case 'journalSaved':
        parts.push(metrics.journalSaved ? 'Journal ✓' : 'Journal pending');
        break;
      case 'sleepLogged':
        parts.push(metrics.sleepLogged ? 'Sleep ✓' : 'Sleep pending');
        break;
      case 'habitsAllDone':
        parts.push(
          metrics.habitsDueCount > 0
            ? `${metrics.habitsDoneCount}/${metrics.habitsDueCount} habits`
            : 'No due habits'
        );
        break;
      case 'habitsPercent': {
        const targetPct = Math.max(1, Math.min(100, Math.round(link.min ?? 100)));
        parts.push(`${metrics.habitsPct}%/${targetPct}% habits`);
        break;
      }
    }
  }

  return {
    hintText: parts.join(' · '),
    targetType,
  };
}

export function renameDayTask(
  store: DailyChecklistStore,
  dateKey: string,
  taskId: string,
  newText: string
): DailyChecklistStore {
  const trimmed = newText.trim();
  if (!trimmed) return store;
  const day = store.days[dateKey];
  if (!day) return store;
  let changed = false;
  const nextTasks = day.tasks.map((t) => {
    if (t.id !== taskId) return t;
    if (t.text === trimmed) return t;
    changed = true;
    return { ...t, text: trimmed };
  });
  if (!changed) return store;
  return {
    ...store,
    days: {
      ...store.days,
      [dateKey]: {
        ...day,
        tasks: nextTasks,
        updatedAt: new Date().toISOString(),
      },
    },
  };
}

export function toggleDayTaskPriority(
  store: DailyChecklistStore,
  dateKey: string,
  taskId: string
): DailyChecklistStore {
  const day = store.days[dateKey];
  if (!day) return store;
  let changed = false;
  const nextTasks = day.tasks.map((t) => {
    if (t.id !== taskId) return t;
    changed = true;
    const nextPriority: TaskPriority = t.priority === 'high' ? 'normal' : 'high';
    return { ...t, priority: nextPriority };
  });
  if (!changed) return store;
  return {
    ...store,
    days: {
      ...store.days,
      [dateKey]: {
        ...day,
        tasks: nextTasks,
        updatedAt: new Date().toISOString(),
      },
    },
  };
}

export function updateTemplateTaskMeta(
  store: DailyChecklistStore,
  templateId: string,
  meta: { priority?: TaskPriority; timeOfDay?: TaskTimeOfDay },
  todayKey: string
): DailyChecklistStore {
  const nextTemplate = store.template.map((t) => {
    if (t.id !== templateId) return t;
    return {
      ...t,
      ...(meta.priority !== undefined ? { priority: meta.priority } : {}),
      ...(meta.timeOfDay !== undefined ? { timeOfDay: meta.timeOfDay } : {}),
    };
  });
  const nextDays = { ...store.days };
  const todayList = nextDays[todayKey];
  if (todayList) {
    nextDays[todayKey] = {
      ...todayList,
      tasks: todayList.tasks.map((t) => {
        if (t.templateId !== templateId) return t;
        return {
          ...t,
          ...(meta.priority !== undefined ? { priority: meta.priority } : {}),
          ...(meta.timeOfDay !== undefined ? { timeOfDay: meta.timeOfDay } : {}),
        };
      }),
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    ...store,
    template: nextTemplate,
    days: nextDays,
  };
}

/**
 * Promotes an existing one-off task to the repeating routine template (daily weekdays),
 * linking the current day's task to the created or existing template item.
 */
export function promoteOneOffToRoutine(
  store: DailyChecklistStore,
  dateKey: string,
  taskId: string
): DailyChecklistStore {
  const day = store.days[dateKey];
  if (!day) return store;
  const target = day.tasks.find((t) => t.id === taskId && t.oneOff);
  if (!target) return store;

  const trimmed = target.text.trim();
  if (!trimmed) return store;

  const existingTpl = store.template.find(
    (tpl) => tpl.text.trim().toLowerCase() === trimmed.toLowerCase()
  );
  const tplId = existingTpl ? existingTpl.id : createDailyChecklistId('tpl');
  const nextTemplate = existingTpl
    ? store.template
    : [
        ...store.template,
        {
          id: tplId,
          text: trimmed,
          weekdays: [...ALL_WEEKDAYS],
          links: [],
          ...(target.priority ? { priority: target.priority } : {}),
          ...(target.timeOfDay ? { timeOfDay: target.timeOfDay } : {}),
        },
      ];

  return {
    ...store,
    template: nextTemplate,
    days: {
      ...store.days,
      [dateKey]: {
        ...day,
        tasks: day.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                oneOff: false,
                carried: undefined,
                templateId: tplId,
              }
            : t
        ),
        updatedAt: new Date().toISOString(),
      },
    },
  };
}

/**
 * Moves a specific unfinished one-off task from `fromDateKey` to `targetDateKey`
 * (creating `targetDateKey` cleanly via `ensureDay` if missing and marking `carried: true`).
 */
export function moveOneOffToDate(
  store: DailyChecklistStore,
  fromDateKey: string,
  taskId: string,
  targetDateKey: string = shiftDateKey(fromDateKey, 1)
): DailyChecklistStore {
  if (!targetDateKey || targetDateKey === fromDateKey) return store;
  const sourceDay = store.days[fromDateKey];
  if (!sourceDay) return store;
  const targetTask = sourceDay.tasks.find((t) => t.id === taskId && t.oneOff);
  if (!targetTask) return store;

  const withoutTask = {
    ...store,
    days: {
      ...store.days,
      [fromDateKey]: {
        ...sourceDay,
        tasks: sourceDay.tasks.filter((t) => t.id !== taskId),
        updatedAt: new Date().toISOString(),
      },
    },
  };

  const ensured = ensureDay(withoutTask, targetDateKey).store;
  const destDay = ensured.days[targetDateKey];
  if (!destDay) return store;

  return {
    ...ensured,
    days: {
      ...ensured.days,
      [targetDateKey]: {
        ...destDay,
        tasks: [
          ...destDay.tasks,
          {
            ...targetTask,
            id: createDailyChecklistId('dt'),
            done: false,
            doneBy: null,
            oneOff: true,
            manualOverride: false,
            carried: true,
          },
        ],
        updatedAt: new Date().toISOString(),
      },
    },
  };
}




